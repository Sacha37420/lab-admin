import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { EngineService } from '../../core/engine.service';
import {
  Commits, EngineError, Job, Logs, Me, ProjectDetail, SqlCell, SqlResult,
  Ticket, WORKSPACE_TARGET_TEXT, WorkspaceOpened, WorkspaceTarget, isWorkspaceTargetUrl, repoPage, stateLabel,
  conceptionLabel, toEngineError, verdictLabel, workspaceMode,
} from '../../core/engine.client';
import { beginOpening } from '../../core/tool-tab';
import { JobSuiviComponent } from '../../shared/job-suivi/job-suivi.component';
import { EnvVarsComponent } from '../../shared/env-vars/env-vars.component';
import { DATE_FORMAT, shortSha } from '../../core/format';
import { MaBaseComponent } from '../../shared/ma-base/ma-base.component';
import { EmailProjetComponent } from '../../shared/email/email-projet.component';
import { EssaiProjetComponent } from '../../shared/essai/essai-projet.component';
import { SpecOrigineComponent } from '../../shared/spec-origine/spec-origine.component';

/**
 * Page d'un projet (`/projets/<app>`, contrat multi-dev I6) : tout ce qu'un
 * développeur fait sur son app SANS IA — déployer, lire les journaux, régler
 * les variables, lancer les tests, ouvrir un ticket, ouvrir l'éditeur, interroger
 * sa base. Chaque action est un appel au moteur ; c'est lui qui vérifie que le
 * projet appartient à l'appelant (sinon `404`, indistinct d'un projet inconnu).
 */
@Component({
  selector: 'app-projet',
  standalone: true,
  imports: [FormsModule, RouterLink, DatePipe, JobSuiviComponent, MaBaseComponent, EmailProjetComponent, EnvVarsComponent, EssaiProjetComponent, SpecOrigineComponent],
  templateUrl: './projet.component.html',
})
export class ProjetComponent implements OnInit {
  protected engine = inject(EngineService);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);

  readonly stateLabel = stateLabel;
  readonly verdictLabel = verdictLabel;
  readonly repoPage = repoPage;
  readonly dateFormat = DATE_FORMAT;
  readonly shortSha = shortSha;

  app = '';
  project = signal<ProjectDetail | null>(null);
  loading = signal(true);
  fatal = signal<EngineError | null>(null);
  /** Le compte connecté : « Ma base » n'agit que si le projet est le sien. */
  me = signal<Me | null>(null);

  // Déploiement
  commits = signal<Commits | null>(null);
  commitsLoading = signal(false);
  commitsError = signal<EngineError | null>(null);
  chosenSha = '';
  deployJobId = signal('');
  deployError = signal<EngineError | null>(null);
  launching = signal(false);

  // Tests
  testsJobId = signal('');
  testsError = signal<EngineError | null>(null);

  // Journaux
  logService = '';
  logTail = 200;
  logs = signal<Logs | null>(null);
  logsLoading = signal(false);
  logsError = signal('');

  // SQL
  query = '';
  sqlRunning = signal(false);
  sqlResult = signal<SqlResult | null>(null);
  sqlError = signal<EngineError | null>(null);

  // Ticket
  ticketTitle = '';
  ticketBody = '';
  ticketScope: 'app' | 'lab' = 'app';
  ticketBusy = signal(false);
  ticket = signal<Ticket | null>(null);
  ticketError = signal<EngineError | null>(null);

  // Déploiement automatique
  autoBusy = signal(false);
  autoError = signal<EngineError | null>(null);

  // Espace de travail
  wsBusy = signal(false);
  /** Laquelle des trois ouvertures est en cours (pour le libellé du bon bouton). */
  wsTarget = signal<WorkspaceTarget | null>(null);
  /** L'état de l'espace ouvert — sans son URL à ticket, qui n'est ni gardée ni affichée. */
  wsOpened = signal<WorkspaceOpened['workspace'] | null>(null);
  wsError = signal<EngineError | null>(null);
  wsNotice = signal('');

  ngOnInit(): void {
    this.engine.me().subscribe({ next: me => this.me.set(me), error: () => this.me.set(null) });
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.app = params.get('app') ?? '';
      this.reset();
      this.reload(true);
    });
  }

  private reset(): void {
    this.project.set(null); this.fatal.set(null); this.loading.set(true);
    this.commits.set(null); this.commitsError.set(null); this.chosenSha = '';
    this.deployJobId.set(''); this.deployError.set(null);
    this.testsJobId.set(''); this.testsError.set(null);
    this.logs.set(null); this.logsError.set(''); this.logService = '';
    this.sqlResult.set(null); this.sqlError.set(null);
    this.ticket.set(null); this.ticketError.set(null);
    this.wsOpened.set(null); this.wsError.set(null); this.wsNotice.set('');
  }

  /** Relit l'état réel du projet (seule source fiable, cf. API.md §4). */
  reload(first = false): void {
    this.engine.project(this.app).subscribe({
      next: p => { this.project.set(p); this.loading.set(false); },
      error: err => {
        // Un rafraîchissement raté ne doit pas faire disparaître la page.
        if (first || !this.project()) this.fatal.set(toEngineError(err));
        this.loading.set(false);
      },
    });
  }

  stateClass(state: string): string {
    return state === 'running' ? 'pj-ok' : state === 'partial' || state === 'unknown' ? 'pj-warn'
      : state === 'stopped' ? 'pj-ko' : '';
  }

  // ── Déploiement ────────────────────────────────────────────────────────────

  loadCommits(): void {
    this.commitsLoading.set(true);
    this.commitsError.set(null);
    this.engine.commits(this.app).subscribe({
      next: c => { this.commits.set(c); this.commitsLoading.set(false); },
      error: err => { this.commitsError.set(toEngineError(err)); this.commitsLoading.set(false); },
    });
  }

  deploy(): void {
    if (this.launching() || this.deployJobId()) return;
    this.launching.set(true);
    this.deployError.set(null);
    this.engine.deploy(this.app, this.chosenSha || null).subscribe({
      next: ticket => { this.launching.set(false); this.deployJobId.set(ticket.job_id); },
      error: err => this.onJobRefused(toEngineError(err), 'deploy'),
    });
  }

  /** `job_exists` : un job tourne déjà pour ce projet — on le suit, quel qu'il soit. */
  private onJobRefused(e: EngineError, wanted: 'deploy' | 'tests'): void {
    this.launching.set(false);
    (wanted === 'deploy' ? this.deployError : this.testsError).set(e);
    if (e.code === 'job_exists' && e.jobId) {
      (wanted === 'deploy' ? this.deployJobId : this.testsJobId).set(e.jobId);
    }
  }

  onDeployDone(_job: Job | null): void {
    this.reload();
    if (this.commits()) this.loadCommits();
  }

  // ── Tests ──────────────────────────────────────────────────────────────────

  /** Demande de lancement en cours : un double clic n'envoie qu'une demande. */
  testsStarting = signal(false);

  runTests(): void {
    if (this.testsJobId() || this.testsStarting()) return;
    this.testsStarting.set(true);
    this.testsError.set(null);
    this.engine.runTests(this.app).subscribe({
      next: ticket => { this.testsStarting.set(false); this.testsJobId.set(ticket.job_id); },
      error: err => { this.testsStarting.set(false); this.onJobRefused(toEngineError(err), 'tests'); },
    });
  }

  // ── Journaux ───────────────────────────────────────────────────────────────

  loadLogs(): void {
    this.logsLoading.set(true);
    this.logsError.set('');
    this.engine.logs(this.app, this.logService || null, Number(this.logTail)).subscribe({
      next: l => { this.logs.set(l); this.logsLoading.set(false); },
      error: err => { this.logs.set(null); this.logsError.set(toEngineError(err).detail); this.logsLoading.set(false); },
    });
  }

  // ── Console SQL ────────────────────────────────────────────────────────────

  runSql(): void {
    if (this.sqlRunning() || !this.query.trim()) return;
    this.sqlRunning.set(true);
    this.sqlError.set(null);
    this.engine.sql(this.app, this.query).subscribe({
      next: r => { this.sqlResult.set(r); this.sqlRunning.set(false); },
      error: err => { this.sqlResult.set(null); this.sqlError.set(toEngineError(err)); this.sqlRunning.set(false); },
    });
  }

  cell(value: SqlCell): string {
    if (value === null) return 'NULL';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  // ── Ticket ─────────────────────────────────────────────────────────────────

  sendTicket(): void {
    if (this.ticketBusy() || !this.ticketTitle.trim()) return;
    this.ticketBusy.set(true);
    this.ticketError.set(null);
    this.ticket.set(null);
    this.engine.openTicket(this.app, { title: this.ticketTitle.trim(), body: this.ticketBody, scope: this.ticketScope }).subscribe({
      next: t => { this.ticket.set(t); this.ticketBusy.set(false); this.ticketTitle = ''; this.ticketBody = ''; },
      error: err => { this.ticketError.set(toEngineError(err)); this.ticketBusy.set(false); },
    });
  }

  // ── Déploiement automatique ────────────────────────────────────────────────

  setAutoDeploy(enabled: boolean): void {
    if (this.autoBusy()) return;
    this.autoBusy.set(true);
    this.autoError.set(null);
    this.engine.setAutoDeploy(this.app, enabled).subscribe({
      next: r => {
        this.autoBusy.set(false);
        this.project.update(p => p ? { ...p, auto_deploy: { enabled: r.enabled, available: r.available } } : p);
      },
      error: err => { this.autoBusy.set(false); this.autoError.set(toEngineError(err)); this.reload(); },
    });
  }

  // ── Espace de travail (VS Code) ────────────────────────────────────────────

  /**
   * L'onglet est ouvert TOUT DE SUITE, dans le geste du clic (sinon le
   * navigateur le bloque : la réponse du moteur peut prendre ~30 s), puis
   * dirigé vers l'URL à ticket dès qu'elle arrive. Le ticket est à usage
   * unique et ne vit que 60 s : l'URL n'est ni gardée ni réaffichée.
   *
   * `target` : l'éditeur (défaut) ou une conversation seule (espace-chat I3) —
   * même appel, mêmes états, mêmes erreurs. Une conversation s'ouvre dans
   * l'onglet courant sur un petit écran (voir `beginOpening`).
   */
  openWorkspace(target: WorkspaceTarget = 'editor'): void {
    if (this.wsBusy()) return;
    this.wsBusy.set(true);
    this.wsTarget.set(target);
    this.wsError.set(null);
    this.wsNotice.set('');
    const text = WORKSPACE_TARGET_TEXT[target];
    const opening = beginOpening(text.opening, target !== 'editor');
    this.engine.workspaceOpen(this.app, target).subscribe({
      next: opened => {
        this.wsBusy.set(false);
        if (!isWorkspaceTargetUrl(opened.url, window.location.origin, target)) {
          opening.cancel();
          this.wsNotice.set(text.unexpected);
          return;
        }
        this.wsOpened.set(opened.workspace);
        if (this.me()?.uid === opened.uid) this.me.update(m => m ? { ...m, workspace: opened.workspace } : m);
        this.project.update(p => p ? { ...p, workspace: { open: true } } : p);
        if (opening.deliver(opened.url) === 'blocked') {
          this.wsNotice.set('Le navigateur a bloqué le nouvel onglet : autorisez les fenêtres surgissantes pour ce site, puis cliquez de nouveau.');
        }
      },
      error: err => {
        this.wsBusy.set(false);
        opening.cancel();
        this.wsError.set(toEngineError(err));
      },
    });
  }

  /**
   * Mon espace est ouvert en conception (claude-code-app-builder, I4) et ce projet est le mien :
   * l'ouvrir ici remplacera la conception. `null` sinon. Fermer la conception se fait sur
   * l'accueil ou la page Projets (bloc « Conception (spec n° X) »).
   */
  conceptionHint(owner: string): string | null {
    const me = this.me();
    if (!me?.uid || me.uid !== owner || workspaceMode(me.workspace) !== 'conception' || !me.workspace?.spec_id) return null;
    return `Votre espace est ouvert en ${conceptionLabel(me.workspace.spec_id).toLowerCase()} : ouvrir ce projet le remplacera.`;
  }

  /** Libellé d'un des trois boutons : l'attente s'affiche sur celui qui a été pressé. */
  wsLabel(target: WorkspaceTarget, idle: string): string {
    return this.wsBusy() && this.wsTarget() === target ? 'Démarrage… (jusqu\'à 30 s)' : idle;
  }

  closeWorkspace(): void {
    if (this.wsBusy()) return;
    this.wsBusy.set(true);
    this.wsError.set(null);
    this.engine.workspaceClose(this.app).subscribe({
      next: r => {
        this.wsBusy.set(false);
        this.wsOpened.set(null);
        this.wsNotice.set(r.closed ? 'Espace fermé. Rien n\'est perdu : sources et réglages sont sur disque.' : 'L\'espace n\'était pas ouvert sur ce projet.');
        this.project.update(p => p ? { ...p, workspace: { open: false } } : p);
      },
      error: err => { this.wsBusy.set(false); this.wsError.set(toEngineError(err)); },
    });
  }
}
