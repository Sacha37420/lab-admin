import { Component, ElementRef, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { BehaviorSubject, Observable, Subscription, catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { EngineService } from '../../core/engine.service';
import { HandoffService } from '../../core/handoff.service';
import { SpecLinkService } from '../../core/spec-link.service';
import {
  CampaignSpec, CampaignStopMode, EngineError, ProjectDetail, toEngineError, toRelaisState,
} from '../../core/engine.client';
import { toHandoffError } from '../../core/handoff.client';
import {
  CAMPAIGN_BUDGET_DEFAULT, CAMPAIGN_BUDGET_MAX, CAMPAIGN_BUDGET_MIN, CampaignView, absorbeeLabel, arretLabel, autoDeployText,
  campagneStatutLabel, campaignBody, campaignBusy, campaignErrorText, checkBudget, isEssaiUrl, origineLabel, readCampaign,
  relaisApps, specFromKit, tacheLabel, tachesSummary,
} from '../../core/campagne';
import { isPrUrl, whileVisible } from '../../core/relais.view';
import { DATE_FORMAT } from '../../core/format';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';

/** Lecture groupée : état du relais (brut, pour I2) et délégations. */
type Fetched =
  | { ok: true; view: CampaignView; uid: string; suspended: boolean; orchestrator: boolean; apps: string[] }
  | { ok: false; error: EngineError };

/** La spécification App Builder liée à l'app, dans la fenêtre de lancement (D5). */
type SpecState =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'ready'; spec: CampaignSpec }
  | { kind: 'error'; message: string };

/**
 * Onglet « Développeur IA » de `/automatisation`, partie « campagne » (chantier relais-campagne,
 * contrat v1) : un bouton « Lancer une campagne » par app déléguée au relais, la fenêtre de
 * lancement (budget, déploiement automatique, spécification App Builder liée) et le suivi de la
 * campagne en cours ou de la dernière terminée (I2).
 *
 * Tout passe par le navigateur du superutilisateur : moteur (`POST /relais/campaign`, `…/stop`,
 * `GET /relais`, `GET /delegations`, `GET|PUT /projects/<app>…`), lien projet ↔ spec de lab-admin et
 * kit de remise d'App Builder (lus ici, envoyés au moteur — ni le moteur ni l'orchestrateur
 * n'appellent App Builder). Relu toutes les 10 s tant que l'onglet est visible.
 */
@Component({
  selector: 'app-relais-campagne',
  standalone: true,
  imports: [DatePipe, ConfirmDialogComponent],
  template: `
    <section class="pj" aria-label="Campagnes du développeur IA">
      <div class="pj-card" data-testid="relais-campagne">
        <h2>Campagne sur une application</h2>
        <p class="pj-hint">Le développeur IA prend une application en entier : il relit et fusionne les PR en attente, fait l'inventaire de ce qui reste (feuille de route, <code>to_do</code>, cahier des charges, spécification App Builder), le réalise, teste tout, l'essaie sur <code>/dev-relais</code> et ouvre <strong>une</strong> PR que vous fusionnez.</p>

        @if (!loaded()) {
          <div class="pj-state">Chargement…</div>
        } @else {
          @if (error(); as e) { <p class="pj-error" role="alert">{{ e }}</p> }
          @if (suspended()) { <p class="pj-warn-text">Le relais est suspendu : reprenez-le (plus bas) avant de lancer une campagne.</p> }
          @if (orchestrator() && !view().supported) {
            <p class="pj-hint">L'orchestrateur en service ne publie pas encore l'état des campagnes : le suivi s'affichera après sa mise à jour.</p>
          }

          @if (!apps().length) {
            <p class="pj-hint">Aucune application n'est déléguée au développeur IA{{ uid() ? ' (' + uid() + ')' : '' }}. Déléguez-en une plus bas.</p>
          } @else {
            <ul class="pj-list" aria-label="Applications déléguées">
              @for (app of apps(); track app) {
                <li>
                  <span class="pj-item-name">{{ app }}</span>
                  <button #launchBtn type="button" class="btn-secondary" [disabled]="busy() || suspended()"
                          (click)="openLaunch(app, launchBtn)" [attr.data-testid]="'campagne-lancer-' + app">Lancer une campagne</button>
                </li>
              }
            </ul>
            @if (busy()) { <p class="pj-hint">Une campagne est déjà demandée ou en cours : une seule à la fois pour tout le lab.</p> }
          }
          @if (message()) { <p class="pj-success" role="status">{{ message() }}</p> }
        }
      </div>

      @if (view().request; as r) {
        <div class="pj-card" data-testid="campagne-demande">
          <div class="pj-row rc-head">
            <h2>Campagne demandée : {{ r.app }}</h2>
            <span class="pj-badge">en attente de l'orchestrateur</span>
          </div>
          <p class="pj-hint">
            Budget : {{ r.budget ?? '—' }} sessions · spécification App Builder : {{ r.spec ? 'jointe' : 'aucune' }}
            @if (r.by) { · demandée par {{ r.by }} }@if (r.at) { le {{ r.at | date: dateFormat }}}.
            L'orchestrateur la prendra dès qu'aucun élément n'est en cours.
          </p>
          <div class="pj-row">
            <button #cancelReqBtn type="button" class="pj-danger" [disabled]="stopBusy()" (click)="askStop('annuler', cancelReqBtn)"
                    data-testid="campagne-annuler-demande">Annuler la demande</button>
          </div>
          @if (stopError()) { <p class="pj-error" role="alert">{{ stopError() }}</p> }
        </div>
      }

      @if (view().campagne; as c) {
        <div class="pj-card" data-testid="campagne-suivi">
          <div class="pj-row rc-head">
            <h2>{{ c.terminal ? 'Dernière campagne' : 'Campagne en cours' }} : {{ c.app || '—' }}</h2>
            <span class="pj-badge" [class]="toneClass(statut(c.statut).tone)">{{ statut(c.statut).label }}</span>
          </div>
          <dl class="pj-dl">
            <dt>Sessions</dt><dd>{{ c.sessions }} sur {{ c.budget }}</dd>
            @if (c.depuis) { <dt>Depuis</dt><dd>{{ c.depuis | date: dateFormat }}</dd> }
            @if (c.maj) { <dt>Mise à jour</dt><dd>{{ c.maj | date: dateFormat }}</dd> }
            @if (c.branche) { <dt>Branche</dt><dd><code>{{ c.branche }}</code></dd> }
            <dt>Spécification</dt><dd>{{ c.spec ? 'App Builder jointe' : 'aucune' }}</dd>
            @if (c.terminal) { <dt>Tâches</dt><dd>{{ summary(c.taches) }}</dd> }
            @if (c.tests) { <dt>Tests</dt><dd>{{ c.tests }}</dd> }
            @if (c.essai_url) {
              <dt>Essai</dt>
              <dd>@if (isEssai(c.essai_url)) { <a class="rc-link" [href]="c.essai_url" target="_blank" rel="noopener">{{ c.essai_url }}</a> } @else { {{ c.essai_url }} }</dd>
            }
            @if (c.pr_url) {
              <dt>PR</dt>
              <dd>@if (isPr(c.pr_url)) { <a class="rc-link" [href]="c.pr_url" target="_blank" rel="noopener">{{ c.pr_url }}</a> } @else { {{ c.pr_url }} }</dd>
            }
            @if (c.raison) { <dt>Raison</dt><dd>{{ c.raison }}</dd> }
          </dl>
          @if (c.statut === 'finie') {
            <p class="pj-hint">Fusionnez la PR par <strong>merge commit</strong> (pas squash) : les PR absorbées seront alors marquées fusionnées.</p>
          }
          @if (c.arret_demande) { <p class="pj-warn-text" role="status">{{ arret(c.arret_demande) }}</p> }

          @if (c.absorbees.length) {
            <h3>PR absorbées</h3>
            <ul class="pj-list">
              @for (a of c.absorbees; track $index) {
                <li>
                  <span class="pj-item-main">
                    <span class="pj-item-name">
                      @if (isPr(a.url)) { <a class="rc-link" [href]="a.url" target="_blank" rel="noopener">#{{ a.numero ?? '?' }} {{ a.titre }}</a> }
                      @else { #{{ a.numero ?? '?' }} {{ a.titre }} }
                    </span>
                  </span>
                  <span class="pj-badge" [class]="toneClass(absorbee(a.statut).tone)">{{ absorbee(a.statut).label }}</span>
                </li>
              }
            </ul>
          }

          @if (c.taches.length) {
            <h3>Tâches</h3>
            <ul class="pj-list">
              @for (t of c.taches; track $index) {
                <li>
                  <span class="pj-item-main">
                    <span class="pj-item-name">@if (t.n !== null) { {{ t.n }}. }{{ t.titre || '—' }}</span>
                    <span class="pj-meta">{{ origine(t.origine) }}</span>
                  </span>
                  <span class="pj-badge" [class]="toneClass(tache(t.statut).tone)">{{ tache(t.statut).label }}</span>
                </li>
              }
            </ul>
          }

          @if (!c.terminal) {
            <div class="pj-row rc-actions">
              <button #finishBtn type="button" class="btn-secondary" [disabled]="stopBusy() || c.arret_demande !== null"
                      (click)="askStop('terminer', finishBtn)" data-testid="campagne-terminer">Terminer maintenant</button>
              <button #cancelBtn type="button" class="pj-danger" [disabled]="stopBusy() || c.arret_demande === 'annuler'"
                      (click)="askStop('annuler', cancelBtn)" data-testid="campagne-annuler">Annuler</button>
            </div>
            <p class="pj-hint">« Terminer maintenant » : la session en cours va à son terme, puis tests, essai et PR avec ce qui est fait. « Annuler » : la session est arrêtée, rien n'est poussé.</p>
          }
          @if (stopError()) { <p class="pj-error" role="alert">{{ stopError() }}</p> }
        </div>
      }
      @if (stopMessage()) { <p class="pj-success" role="status">{{ stopMessage() }}</p> }
    </section>

    <dialog #dlg class="pj-dialog rc-dialog" aria-labelledby="rc-dlg-title" (close)="onClosed()">
      @if (dlgApp(); as app) {
        <div class="pj-dialog-body">
          <h3 id="rc-dlg-title">Lancer une campagne : {{ app }}</h3>
          <p>Le développeur IA va, dans l'ordre :</p>
          <ol class="rc-steps">
            <li>relire les PR en attente et les fusionner sur une seule branche, testée ;</li>
            <li>faire l'inventaire de ce qui reste : feuille de route, fichiers <code>to_do</code>, cahier des charges, spécification App Builder ;</li>
            <li>le réaliser tâche par tâche, en testant après chacune ;</li>
            <li>l'essayer pour de vrai sur <code>/dev-relais</code> ;</li>
            <li>ouvrir <strong>une</strong> PR, que vous fusionnez (rien n'est fusionné sans vous) ; puis le déploiement automatique, s'il est actif.</li>
          </ol>

          <label class="pj-fld rc-budget">
            <span>Budget (sessions Claude, de {{ budgetMin }} à {{ budgetMax }})</span>
            <input type="text" inputmode="numeric" [value]="budgetText()" (input)="budgetText.set($any($event.target).value)"
                   [attr.aria-invalid]="!budgetOk()" aria-describedby="rc-budget-help" data-testid="campagne-budget" />
          </label>
          <p id="rc-budget-help" class="pj-hint">Toute session compte (fusion, inventaire, travail, correction), de jour comme de nuit, hors limite quotidienne.</p>
          @if (budgetError()) { <p class="pj-error" role="alert">{{ budgetError() }}</p> }

          <h3>Déploiement automatique</h3>
          @if (projectLoading()) {
            <p class="pj-hint">Lecture de l'état du projet…</p>
          } @else if (projectError()) {
            <p class="pj-error" role="alert">{{ projectError() }}</p>
          } @else if (project(); as p) {
            <p class="pj-row"><span class="pj-badge" [class]="toneClass(autoDeploy(p).tone)">{{ autoDeploy(p).label }}</span></p>
            @if (!p.auto_deploy.enabled) {
              <div class="pj-row">
                <button type="button" class="btn-secondary" [disabled]="autoBusy() || !p.auto_deploy.available"
                        (click)="enableAutoDeploy(app)" data-testid="campagne-auto-deploy">{{ autoBusy() ? 'Activation…' : 'Activer le déploiement automatique' }}</button>
              </div>
              @if (!p.auto_deploy.available) { <p class="pj-hint">Indisponible : l'origine du projet n'est pas un dépôt GitHub.</p> }
            }
          }
          @if (autoError(); as e) {
            <p class="pj-error" role="alert">{{ e.detail }}@if (e.connectUrl) { <a class="rc-link" [href]="e.connectUrl" target="_blank" rel="noopener">Relier GitHub</a> }</p>
          }

          <h3>Spécification App Builder</h3>
          @switch (spec().kind) {
            @case ('loading') { <p class="pj-hint">Recherche d'une spécification liée…</p> }
            @case ('none') { <p class="pj-hint">Aucune spécification App Builder n'est liée à ce projet : la campagne partira de la feuille de route, des <code>to_do</code> et du cahier des charges.</p> }
            @case ('ready') {
              <label class="pj-check">
                <input type="checkbox" [checked]="useSpec()" (change)="useSpec.set($any($event.target).checked)" data-testid="campagne-spec" />
                Joindre la spécification « {{ specTitle() }} »
              </label>
            }
            @case ('error') {
              <p class="pj-warn-text" role="alert">{{ specMessage() }}</p>
              <p class="pj-hint">Vous pouvez lancer la campagne sans la spécification.</p>
            }
          }

          @if (launchError()) { <p class="pj-error" role="alert">{{ launchError() }}</p> }
          <div class="pj-row pj-dialog-actions">
            <button type="button" class="btn-secondary" (click)="closeLaunch()">Fermer</button>
            <button type="button" class="btn-primary" [disabled]="launchBusy() || !budgetOk() || spec().kind === 'loading'"
                    (click)="launch(app)" data-testid="campagne-envoyer">{{ launchLabel() }}</button>
          </div>
        </div>
      }
    </dialog>
    <app-confirm />
  `,
  styles: [`
    :host { display: block; }
    .rc-head { justify-content: space-between; }
    .rc-link { display: inline-flex; align-items: center; min-height: 44px; overflow-wrap: anywhere; color: var(--accent); }
    .rc-steps { margin: 0; padding-left: var(--space-5); font-size: var(--text-sm); line-height: 1.6; color: var(--text); }
    .rc-budget { max-width: 320px; flex: 0 0 auto; }
    .rc-dialog { width: min(640px, calc(100vw - 2 * var(--space-4))); max-height: calc(100vh - 2 * var(--space-4)); overflow: auto; }
    .rc-dialog h3 + h3 { margin-top: var(--space-2); }
    @media (max-width: 899px) {
      .rc-actions > button, .pj-dialog-actions > button { flex: 1 1 100%; }
    }
  `],
})
export class RelaisCampagneComponent implements OnInit, OnDestroy {
  private engine = inject(EngineService);
  private handoff = inject(HandoffService);
  private specLinks = inject(SpecLinkService);
  @ViewChild('dlg') private dlg?: ElementRef<HTMLDialogElement>;
  @ViewChild(ConfirmDialogComponent) private confirmDialog?: ConfirmDialogComponent;

  readonly dateFormat = DATE_FORMAT;
  readonly budgetMin = CAMPAIGN_BUDGET_MIN;
  readonly budgetMax = CAMPAIGN_BUDGET_MAX;

  // ── État (GET /relais + GET /delegations) ──────────────────────────────────
  readonly loaded = signal(false);
  readonly error = signal('');
  readonly view = signal<CampaignView>({ request: null, campagne: null, supported: false });
  readonly uid = signal('');
  readonly suspended = signal(false);
  readonly orchestrator = signal(false);
  readonly apps = signal<string[]>([]);
  readonly busy = computed(() => campaignBusy(this.view()));
  readonly message = signal('');

  // ── Fenêtre de lancement ───────────────────────────────────────────────────
  readonly dlgApp = signal<string | null>(null);
  readonly budgetText = signal(String(CAMPAIGN_BUDGET_DEFAULT));
  private readonly budget = computed(() => checkBudget(this.budgetText()));
  readonly budgetOk = computed(() => this.budget().ok);
  readonly budgetError = computed(() => { const b = this.budget(); return b.ok ? '' : b.message; });
  readonly project = signal<ProjectDetail | null>(null);
  readonly projectLoading = signal(false);
  readonly projectError = signal('');
  readonly autoBusy = signal(false);
  readonly autoError = signal<EngineError | null>(null);
  readonly spec = signal<SpecState>({ kind: 'loading' });
  readonly specTitle = computed(() => { const s = this.spec(); return s.kind === 'ready' ? s.spec.title || `n° ${s.spec.spec_id}` : ''; });
  readonly specMessage = computed(() => { const s = this.spec(); return s.kind === 'error' ? s.message : ''; });
  readonly useSpec = signal(true);
  readonly launchBusy = signal(false);
  readonly launchError = signal('');
  readonly launchLabel = computed(() => {
    if (this.launchBusy()) return 'Envoi…';
    const s = this.spec();
    return s.kind === 'error' || (s.kind === 'ready' && !this.useSpec()) ? 'Lancer sans spécification' : 'Lancer la campagne';
  });
  private origin: HTMLElement | null = null;
  private dlgSub?: Subscription;

  // ── Arrêt ──────────────────────────────────────────────────────────────────
  readonly stopBusy = signal(false);
  readonly stopError = signal('');
  readonly stopMessage = signal('');

  private visible$ = new BehaviorSubject<boolean>(document.visibilityState === 'visible');
  private onVisibility = (): void => this.visible$.next(document.visibilityState === 'visible');
  private sub?: Subscription;

  ngOnInit(): void {
    document.addEventListener('visibilitychange', this.onVisibility);
    this.sub = whileVisible(this.visible$, () => this.fetch()).subscribe(r => this.apply(r));
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.sub?.unsubscribe();
    this.dlgSub?.unsubscribe();
  }

  private fetch(): Observable<Fetched> {
    return forkJoin({ raw: this.engine.relais(), deleg: this.engine.delegations() }).pipe(
      map(({ raw, deleg }): Fetched => {
        const s = toRelaisState(raw);
        const list = Array.isArray(deleg?.delegations) ? deleg.delegations : [];
        return {
          ok: true, view: readCampaign(raw), uid: s.workspace.uid, suspended: s.suspended !== null,
          orchestrator: s.orchestrator !== null, apps: relaisApps(list, s.workspace.uid),
        };
      }),
      catchError(err => of<Fetched>({ ok: false, error: toEngineError(err) })),
    );
  }

  private apply(r: Fetched): void {
    this.loaded.set(true);
    if (!r.ok) { this.error.set(campaignErrorText(r.error)); return; }
    this.error.set('');
    this.view.set(r.view);
    this.uid.set(r.uid);
    this.suspended.set(r.suspended);
    this.orchestrator.set(r.orchestrator);
    this.apps.set(r.apps);
  }

  private refresh(): void { this.fetch().subscribe(r => this.apply(r)); }

  // ── Lancement ──────────────────────────────────────────────────────────────

  openLaunch(app: string, origin: HTMLElement): void {
    const dialog = this.dlg?.nativeElement;
    if (!dialog || dialog.open) return;
    this.origin = origin;
    this.dlgApp.set(app);
    this.budgetText.set(String(CAMPAIGN_BUDGET_DEFAULT));
    this.project.set(null);
    this.projectError.set('');
    this.autoError.set(null);
    this.spec.set({ kind: 'loading' });
    this.useSpec.set(true);
    this.launchError.set('');
    this.message.set('');
    dialog.showModal();
    this.loadProject(app);
    this.dlgSub?.unsubscribe();
    this.dlgSub = this.loadSpec(app).subscribe(s => { if (this.dlgApp() === app) this.spec.set(s); });
  }

  closeLaunch(): void {
    const dialog = this.dlg?.nativeElement;
    if (dialog?.open) dialog.close();
  }

  /** Fermeture par bouton ou Échap : le focus revient au bouton d'origine. */
  onClosed(): void {
    this.dlgSub?.unsubscribe();
    this.dlgApp.set(null);
    const origin = this.origin;
    this.origin = null;
    setTimeout(() => origin?.focus());
  }

  private loadProject(app: string): void {
    this.projectLoading.set(true);
    this.engine.project(app).subscribe({
      next: p => { if (this.dlgApp() !== app) return; this.projectLoading.set(false); this.project.set(p); },
      error: err => {
        if (this.dlgApp() !== app) return;
        this.projectLoading.set(false);
        this.projectError.set(`État du déploiement automatique illisible : ${toEngineError(err).detail}`);
      },
    });
  }

  /** Lien projet ↔ spec (lab-admin), puis kit de remise d'App Builder (D5). N'échoue jamais. */
  private loadSpec(app: string): Observable<SpecState> {
    return this.specLinks.get(app).pipe(
      catchError(() => of<'bad-link'>('bad-link')),
      switchMap(link => {
        if (link === 'bad-link') return of<SpecState>({ kind: 'error', message: 'Le lien entre ce projet et une spécification App Builder est illisible.' });
        if (link === null) return of<SpecState>({ kind: 'none' });
        return this.handoff.kit(link.spec_id).pipe(
          map((k): SpecState => {
            const s = specFromKit(k);
            return s.ok ? { kind: 'ready', spec: s.spec } : { kind: 'error', message: s.message };
          }),
          catchError(err => of<SpecState>({
            kind: 'error', message: `Spécification n° ${link.spec_id} liée, mais illisible : ${toHandoffError(err).detail}`,
          })),
        );
      }),
    );
  }

  enableAutoDeploy(app: string): void {
    if (this.autoBusy()) return;
    this.autoBusy.set(true);
    this.autoError.set(null);
    this.engine.setAutoDeploy(app, true).subscribe({
      next: r => {
        this.autoBusy.set(false);
        this.project.update(p => p ? { ...p, auto_deploy: { enabled: r.enabled, available: r.available } } : p);
      },
      error: err => { this.autoBusy.set(false); this.autoError.set(toEngineError(err)); },
    });
  }

  launch(app: string): void {
    const b = this.budget();
    const s = this.spec();
    if (this.launchBusy() || !b.ok || s.kind === 'loading') return;
    const spec = s.kind === 'ready' && this.useSpec() ? s.spec : null;
    this.launchBusy.set(true);
    this.launchError.set('');
    this.engine.relaisCampaign(campaignBody(app, b.value, spec)).subscribe({
      next: r => {
        this.launchBusy.set(false);
        this.message.set(`Campagne demandée sur « ${r.app} » (budget : ${r.budget} sessions${r.spec ? ', spécification jointe' : ''}). L'orchestrateur la prend dès qu'il est libre.`);
        this.closeLaunch();
        this.refresh();
      },
      error: err => {
        this.launchBusy.set(false);
        this.launchError.set(campaignErrorText(toEngineError(err)));
        this.refresh();
      },
    });
  }

  // ── Arrêt ──────────────────────────────────────────────────────────────────

  askStop(mode: CampaignStopMode, origin: HTMLElement): void {
    const pending = this.view().request !== null && this.view().campagne?.terminal !== false;
    this.confirmDialog?.ask(mode === 'terminer' ? {
      title: 'Terminer la campagne maintenant',
      text: 'La session en cours va à son terme ; ensuite, tests, essai et une PR avec ce qui est fait. Les tâches restantes seront marquées non commencées.',
      confirmLabel: 'Terminer maintenant',
    } : {
      title: pending ? 'Annuler la demande de campagne' : 'Annuler la campagne',
      text: pending
        ? 'La demande est retirée : aucune campagne ne sera lancée.'
        : 'La session en cours est arrêtée. Rien n\'est poussé et aucune PR n\'est ouverte : le travail de cette campagne est abandonné.',
      confirmLabel: pending ? 'Annuler la demande' : 'Annuler la campagne',
      danger: true,
    }, origin, () => this.stop(mode));
  }

  private stop(mode: CampaignStopMode): void {
    if (this.stopBusy()) return;
    this.stopBusy.set(true);
    this.stopError.set('');
    this.stopMessage.set('');
    this.engine.relaisCampaignStop(mode).subscribe({
      next: r => {
        this.stopBusy.set(false);
        this.stopMessage.set(r.removed_request
          ? `Demande de campagne sur « ${r.app} » retirée : rien ne sera lancé.`
          : r.mode === 'terminer'
            ? `Fin demandée pour « ${r.app} » : la PR sera ouverte avec ce qui est fait.`
            : `Annulation demandée pour « ${r.app} » : rien ne sera poussé.`);
        this.refresh();
      },
      error: err => { this.stopBusy.set(false); this.stopError.set(campaignErrorText(toEngineError(err))); this.refresh(); },
    });
  }

  // ── Affichage ──────────────────────────────────────────────────────────────

  statut = campagneStatutLabel;
  absorbee = absorbeeLabel;
  tache = tacheLabel;
  origine = origineLabel;
  arret = arretLabel;
  summary = tachesSummary;
  isPr = isPrUrl;
  isEssai(url: string): boolean { return isEssaiUrl(url, window.location.origin); }
  autoDeploy(p: ProjectDetail) { return autoDeployText(p.auto_deploy); }
  toneClass(tone: string): string { return tone ? `pj-badge pj-${tone}` : 'pj-badge'; }
}
