import { Component, Input, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { BehaviorSubject, Subscription, catchError, map, of } from 'rxjs';
import { EngineService } from '../../core/engine.service';
import {
  DevSummary, Delegation, EngineError, Project, RELAIS_REASON_MAX, RelaisState, RelaisSuspension, toEngineError, toRelaisState,
} from '../../core/engine.client';
import {
  delegableProjects, delegateChoices, isObserveUrl, isPrUrl, modeLabel, sourceLabel, staleMinutes, stepLabel, whileVisible,
} from '../../core/relais.view';
import { DATE_FORMAT } from '../../core/format';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';

type StateResult = { ok: true; state: RelaisState } | { ok: false; error: EngineError };

/**
 * Page « Relais » (onglet de `/automatisation` depuis le chantier automatisation-ui ; `/relais` y
 * redirige — chantier « relais », contrat v1, I10) : délégations de projets au
 * relais (et à tout développeur), état de l'orchestrateur, observation de l'espace du relais,
 * arrêt immédiat et reprise.
 *
 * Tout vient du moteur (`core/engine.client.ts`, routes d'I2) ; aucune vue backend de lab-admin.
 * Route sous `adminGuard`, mais les routes du moteur sont réservées au SUPERUTILISATEUR : un autre
 * admin reçoit `forbidden`, dont le `detail` est affiché tel quel.
 *
 * L'état est relu toutes les 10 s tant que l'onglet est visible (`whileVisible`), jamais en
 * arrière-plan.
 */
@Component({
  selector: 'app-relais',
  standalone: true,
  imports: [DatePipe, ConfirmDialogComponent],
  templateUrl: './relais.component.html',
  styleUrl: './relais.component.scss',
})
export class RelaisComponent implements OnInit, OnDestroy {
  private engine = inject(EngineService);
  @ViewChild(ConfirmDialogComponent) private confirmDialog?: ConfirmDialogComponent;
  /** Dans l'onglet « Relais » de `/automatisation` : pas d'en-tête de page (chantier automatisation-ui). */
  @Input() embedded = false;

  readonly dateFormat = DATE_FORMAT;
  readonly reasonMax = RELAIS_REASON_MAX;
  readonly modeLabel = modeLabel;
  readonly stepLabel = stepLabel;
  readonly sourceLabel = sourceLabel;
  readonly isPrUrl = isPrUrl;

  // ── État (GET /relais) ─────────────────────────────────────────────────────
  stateLoaded = signal(false);
  state = signal<RelaisState | null>(null);
  stateError = signal<EngineError | null>(null);
  stale = computed(() => staleMinutes(this.state()?.state_age_s ?? null));
  /** La suspension la plus récente connue : `GET /relais` ou `GET /delegations`, ou une action. */
  suspended = signal<RelaisSuspension | null>(null);

  // ── Délégations (GET /delegations) ─────────────────────────────────────────
  delegLoaded = signal(false);
  delegations = signal<Delegation[]>([]);
  delegError = signal<EngineError | null>(null);

  // ── Ajout ──────────────────────────────────────────────────────────────────
  projects = signal<Project[]>([]);
  devs = signal<DevSummary[]>([]);
  choicesError = signal<EngineError | null>(null);
  newApp = signal('');
  newUid = signal('');
  addBusy = signal(false);
  addError = signal<EngineError | null>(null);
  addMessage = signal('');

  // ── Retrait ────────────────────────────────────────────────────────────────
  removeBusy = signal('');
  removeError = signal<EngineError | null>(null);
  removeMessage = signal('');

  // ── Observer, arrêt, reprise ───────────────────────────────────────────────
  observeBusy = signal(false);
  observeError = signal<EngineError | null>(null);
  observeMessage = signal('');
  stopReason = signal('');
  stopBusy = signal(false);
  stopError = signal<EngineError | null>(null);
  stopMessage = signal('');
  resumeBusy = signal(false);
  resumeError = signal<EngineError | null>(null);

  private visible$ = new BehaviorSubject<boolean>(document.visibilityState === 'visible');
  private onVisibility = (): void => this.visible$.next(document.visibilityState === 'visible');
  private refreshSub?: Subscription;

  ngOnInit(): void {
    document.addEventListener('visibilitychange', this.onVisibility);
    this.refreshSub = whileVisible(this.visible$, () => this.fetchState()).subscribe(r => this.applyState(r));
    this.loadDelegations();
    this.loadChoices();
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.refreshSub?.unsubscribe();
  }

  private fetchState() {
    return this.engine.relais().pipe(
      map((raw): StateResult => ({ ok: true, state: toRelaisState(raw) })),
      catchError(err => of<StateResult>({ ok: false, error: toEngineError(err) })),
    );
  }

  private applyState(r: StateResult): void {
    this.stateLoaded.set(true);
    if (r.ok) {
      this.state.set(r.state);
      this.stateError.set(null);
      this.suspended.set(r.state.suspended);
    } else {
      this.stateError.set(r.error);
    }
  }

  refreshState(): void {
    this.fetchState().subscribe(r => this.applyState(r));
  }

  loadDelegations(): void {
    this.engine.delegations().subscribe({
      next: d => {
        this.delegLoaded.set(true);
        this.delegError.set(null);
        this.delegations.set(Array.isArray(d.delegations) ? d.delegations : []);
        this.suspended.set(d.suspended ?? null);
      },
      error: err => { this.delegLoaded.set(true); this.delegError.set(toEngineError(err)); },
    });
  }

  private loadChoices(): void {
    this.engine.projects().subscribe({
      next: r => {
        this.projects.set(delegableProjects(r.projects ?? []));
        if (!this.newApp() && this.projects().length) this.newApp.set(this.projects()[0].name);
      },
      error: err => this.choicesError.set(toEngineError(err)),
    });
    this.engine.devs().subscribe({
      next: r => {
        this.devs.set(delegateChoices(r.devs ?? []));
        if (!this.newUid() && this.devs().length) {
          const relais = this.devs().find(d => d.uid === 'relais');
          this.newUid.set((relais ?? this.devs()[0]).uid);
        }
      },
      error: err => this.choicesError.set(toEngineError(err)),
    });
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  add(): void {
    const app = this.newApp(), uid = this.newUid();
    if (this.addBusy() || !app || !uid) return;
    this.addBusy.set(true);
    this.addError.set(null);
    this.addMessage.set('');
    this.engine.delegationAdd(app, uid).subscribe({
      next: r => {
        this.addBusy.set(false);
        this.addMessage.set(r.created
          ? `« ${r.app} » est délégué à ${r.delegate}.`
          : `« ${r.app} » était déjà délégué à ${r.delegate}.`);
        this.loadDelegations();
      },
      error: err => { this.addBusy.set(false); this.addError.set(toEngineError(err)); },
    });
  }

  askRemove(d: Delegation, origin: HTMLElement, fallback: HTMLElement | null): void {
    this.confirmDialog?.ask({
      title: 'Retirer la délégation',
      text: `${d.delegate} ne pourra plus travailler sur « ${d.app} ». Si son espace est ouvert sur ce projet, il sera fermé, et son adresse d'essai arrêtée.`,
      confirmLabel: 'Retirer',
      danger: true,
    }, origin, () => this.remove(d), fallback);
  }

  private remove(d: Delegation): void {
    const key = `${d.app}:${d.delegate}`;
    if (this.removeBusy()) return;
    this.removeBusy.set(key);
    this.removeError.set(null);
    this.removeMessage.set('');
    this.engine.delegationRemove(d.app, d.delegate).subscribe({
      next: r => {
        this.removeBusy.set('');
        const what = r.removed ? `Délégation de « ${r.app} » à ${r.delegate} retirée.` : `« ${r.app} » n'était plus délégué à ${r.delegate}.`;
        this.removeMessage.set(r.workspace_closed ? `${what} Son espace de travail ouvert sur ce projet a été fermé.` : what);
        this.loadDelegations();
        this.refreshState();
      },
      error: err => { this.removeBusy.set(''); this.removeError.set(toEngineError(err)); },
    });
  }

  observe(): void {
    if (this.observeBusy()) return;
    this.observeBusy.set(true);
    this.observeError.set(null);
    this.observeMessage.set('');
    this.engine.relaisObserve().subscribe({
      next: r => {
        this.observeBusy.set(false);
        if (isObserveUrl(r.url, window.location.origin)) {
          window.open(r.url, '_blank', 'noopener');
        } else {
          this.observeMessage.set("Le moteur a rendu une adresse d'observation inattendue : elle n'a pas été ouverte.");
        }
      },
      error: err => {
        this.observeBusy.set(false);
        this.observeError.set(toEngineError(err));
        this.refreshState();
      },
    });
  }

  setReason(v: string): void { this.stopReason.set(v.slice(0, RELAIS_REASON_MAX)); }

  askStop(origin: HTMLElement): void {
    this.confirmDialog?.ask({
      title: 'Arrêter le relais maintenant',
      text: 'Toute délégation devient sans effet : la session en cours est interrompue, l\'espace de chaque délégué est fermé et leurs adresses d\'essai arrêtées. Rien n\'est supprimé ; « Reprendre » rétablit les délégations.',
      confirmLabel: 'Arrêter le relais',
      danger: true,
    }, origin, () => this.stop());
  }

  private stop(): void {
    if (this.stopBusy()) return;
    this.stopBusy.set(true);
    this.stopError.set(null);
    this.stopMessage.set('');
    this.engine.relaisStop(this.stopReason()).subscribe({
      next: r => {
        this.stopBusy.set(false);
        this.suspended.set(r.suspended ?? null);
        this.stopReason.set('');
        const closed = r.workspaces_closed ?? [], stopped = r.previews_stopped ?? [];
        this.stopMessage.set(`Relais arrêté. Espaces fermés : ${closed.length ? closed.join(', ') : 'aucun'}. Adresses d'essai arrêtées : ${stopped.length ? stopped.join(', ') : 'aucune'}.`);
        this.refreshState();
      },
      error: err => { this.stopBusy.set(false); this.stopError.set(toEngineError(err)); },
    });
  }

  resume(): void {
    if (this.resumeBusy()) return;
    this.resumeBusy.set(true);
    this.resumeError.set(null);
    this.engine.relaisResume().subscribe({
      next: () => {
        this.resumeBusy.set(false);
        this.suspended.set(null);
        this.stopMessage.set('');
        this.refreshState();
      },
      error: err => { this.resumeBusy.set(false); this.resumeError.set(toEngineError(err)); },
    });
  }

  toneClass(tone: string): string { return tone ? `pj-${tone}` : ''; }
  devLabel(d: DevSummary): string { return d.is_superuser ? `${d.uid} (superutilisateur)` : d.uid; }
}
