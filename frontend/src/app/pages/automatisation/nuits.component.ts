import { Component, ViewChild, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { EngineService } from '../../core/engine.service';
import {
  AUTO_REASON_MAX, AUTO_ROTATION_MAX, AUTO_ROTATION_MIN, AutoDemandeType, AutoJournal, AutoPassage, AutoRotation,
  toAutoJournal, toEngineError,
} from '../../core/engine.client';
import {
  CalRow, autoErrorText, cronLabel, minutesLabel, calProblems, cibleLabel, ciblesLabel, fromCalRows, jourLabel, sameCalendar, statutLabel, toCalRows,
} from '../../core/auto.view';
import { isPrUrl } from '../../core/relais.view';
import { DATE_FORMAT } from '../../core/format';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { AutoStore } from './auto.store';
import { AutoJetonComponent } from './auto-jeton.component';
import { AutoDemandeComponent } from './auto-demande.component';

type JournalView = { loading: boolean; journal: AutoJournal | null; error: string };

/**
 * Onglet « Tâches planifiées » de `/automatisation` (chantier automatisation-ui, I6 v3) : état, demandes,
 * historique et journaux des passages, pause, calendrier, exclusions, rotations, jeton Claude.
 * Toutes les données viennent de `GET /auto` (AutoStore) ; chaque action est une route d'I5.
 */
@Component({
  selector: 'app-nuits',
  standalone: true,
  imports: [DatePipe, ConfirmDialogComponent, AutoJetonComponent, AutoDemandeComponent],
  templateUrl: './nuits.component.html',
  styleUrl: './automatisation.component.scss',
})
export class NuitsComponent {
  protected store = inject(AutoStore);
  private engine = inject(EngineService);
  @ViewChild(ConfirmDialogComponent) private confirmDialog?: ConfirmDialogComponent;

  readonly dateFormat = DATE_FORMAT;
  readonly reasonMax = AUTO_REASON_MAX;
  readonly rotationSizes = Array.from({ length: AUTO_ROTATION_MAX - AUTO_ROTATION_MIN + 1 }, (_, i) => i + AUTO_ROTATION_MIN);
  readonly statutLabel = statutLabel;
  readonly cronLabel = cronLabel;
  readonly minutesLabel = minutesLabel;
  readonly jourLabel = jourLabel;
  readonly cibleLabel = cibleLabel;
  readonly ciblesLabel = ciblesLabel;
  readonly isPrUrl = isPrUrl;

  readonly state = this.store.state;
  readonly reglages = computed(() => this.state()?.reglages ?? null);
  readonly paused = computed(() => this.state()?.pause ?? null);
  readonly pending = computed(() => !!this.state()?.demande);

  // ── Demandes ───────────────────────────────────────────────────────────────
  requestBusy = signal(false);
  requestError = signal('');
  requestMessage = signal('');
  launchTache = signal('');

  // ── Pause ──────────────────────────────────────────────────────────────────
  pauseReason = signal('');
  pauseBusy = signal(false);
  pauseError = signal('');

  // ── Journaux ───────────────────────────────────────────────────────────────
  journals = signal<Record<string, JournalView>>({});

  // ── Calendrier ─────────────────────────────────────────────────────────────
  /** `null` : pas de modification en cours, on affiche le calendrier effectif. */
  calDraft = signal<CalRow[] | null>(null);
  readonly calRows = computed(() => this.calDraft() ?? toCalRows(this.reglages()?.calendrier.jours ?? []));
  readonly calProblems = computed(() => {
    const r = this.reglages();
    return r ? calProblems(this.calRows(), r.calendrier.taches, r.cibles_fixes) : [];
  });
  readonly calDirty = computed(() => {
    const d = this.calDraft(), r = this.reglages();
    return !!d && !!r && !sameCalendar(fromCalRows(d), r.calendrier.jours);
  });
  calBusy = signal(false);
  calError = signal('');
  calMessage = signal('');

  // ── Exclusions ─────────────────────────────────────────────────────────────
  exclDraft = signal<string[] | null>(null);
  readonly exclus = computed(() => this.exclDraft() ?? this.reglages()?.exclus ?? []);
  readonly exclDirty = computed(() => {
    const d = this.exclDraft(), r = this.reglages();
    return !!d && !!r && [...d].sort().join(',') !== [...r.exclus].sort().join(',');
  });
  exclBusy = signal(false);
  exclError = signal('');
  exclMessage = signal('');

  // ── Rotations ──────────────────────────────────────────────────────────────
  rotChoice = signal<Record<string, string>>({});
  rotBusy = signal('');
  rotError = signal<Record<string, string>>({});

  // ── Demandes ───────────────────────────────────────────────────────────────

  ask(type: AutoDemandeType, tache?: string | null): void {
    if (this.requestBusy()) return;
    this.requestBusy.set(true);
    this.requestError.set('');
    this.requestMessage.set('');
    this.store.request(type, tache).subscribe(err => {
      this.requestBusy.set(false);
      if (err) this.requestError.set(err);
      else this.requestMessage.set('Demande déposée : elle sera traitée sur l\'hôte dans quelques secondes.');
    });
  }

  askLaunch(origin: HTMLElement, tache: string | null): void {
    const what = tache ? `la tâche « ${tache} »` : 'la tâche prévue aujourd\'hui par le calendrier';
    this.confirmDialog?.ask({
      title: 'Lancer un passage maintenant',
      text: `Claude relira ${what} et pourra ouvrir des PR testées (le dépôt racine ne reçoit qu'un rapport et une issue) ; rien n'est déployé. Le passage s'arrête de lui-même au bout de ${minutesLabel(this.reglages()?.planification?.duree_manuelle_min ?? 300)} au plus.`,
      confirmLabel: 'Lancer',
    }, origin, () => this.ask('lancer', tache));
  }

  // ── Pause ──────────────────────────────────────────────────────────────────

  setReason(v: string): void { this.pauseReason.set(v.slice(0, AUTO_REASON_MAX)); }

  pause(): void {
    if (this.pauseBusy()) return;
    this.pauseBusy.set(true);
    this.pauseError.set('');
    this.engine.autoPause(this.pauseReason()).subscribe({
      next: r => { this.pauseBusy.set(false); this.pauseReason.set(''); this.store.setPause(r?.pause ?? null); this.store.refresh(); },
      error: err => { this.pauseBusy.set(false); this.pauseError.set(autoErrorText(toEngineError(err))); },
    });
  }

  resume(): void {
    if (this.pauseBusy()) return;
    this.pauseBusy.set(true);
    this.pauseError.set('');
    this.engine.autoResume().subscribe({
      next: () => { this.pauseBusy.set(false); this.store.setPause(null); this.store.refresh(); },
      error: err => { this.pauseBusy.set(false); this.pauseError.set(autoErrorText(toEngineError(err))); },
    });
  }

  // ── Historique ─────────────────────────────────────────────────────────────


  journal(id: string): JournalView | null { return this.journals()[id] ?? null; }

  loadJournal(p: AutoPassage, n?: number): void {
    const id = p.passage;
    if (!id || this.journal(id)?.loading) return;
    this.journals.update(j => ({ ...j, [id]: { loading: true, journal: j[id]?.journal ?? null, error: '' } }));
    this.engine.autoJournal(id, n).subscribe({
      next: raw => this.journals.update(j => ({ ...j, [id]: { loading: false, journal: toAutoJournal(raw), error: '' } })),
      error: err => {
        const e = toEngineError(err);
        const text = e.code === 'not_found' ? 'Passage inconnu : son journal a peut-être été purgé.' : autoErrorText(e);
        this.journals.update(j => ({ ...j, [id]: { loading: false, journal: null, error: text } }));
      },
    });
  }

  hideJournal(id: string): void {
    this.journals.update(j => { const c = { ...j }; delete c[id]; return c; });
  }

  // ── Calendrier ─────────────────────────────────────────────────────────────

  private editRow(jour: number, f: (r: CalRow) => CalRow): void {
    const rows = this.calRows().map(r => r.jour === jour ? f({ ...r, cibles: [...r.cibles] }) : r);
    this.calDraft.set(rows);
    this.calMessage.set('');
  }
  setTache(jour: number, tache: string): void { this.editRow(jour, r => ({ ...r, tache })); }
  setMode(jour: number, mode: string): void {
    this.editRow(jour, r => ({ ...r, mode: mode === 'fixe' ? 'fixe' : 'rotation' }));
  }
  setN(jour: number, n: string): void { this.editRow(jour, r => ({ ...r, n: Number(n) })); }
  toggleCible(jour: number, cible: string, on: boolean): void {
    this.editRow(jour, r => ({ ...r, cibles: on ? [...r.cibles.filter(c => c !== cible), cible] : r.cibles.filter(c => c !== cible) }));
  }
  /** L'ordre des cibles fixes suit celui de `cibles_fixes` (le moteur trie déjà). */
  orderedCibles(row: CalRow): string[] {
    const all = this.reglages()?.cibles_fixes ?? [];
    return [...all.filter(c => row.cibles.includes(c)), ...row.cibles.filter(c => !all.includes(c))];
  }
  cancelCalendar(): void { this.calDraft.set(null); this.calError.set(''); }

  saveCalendar(): void {
    if (this.calBusy() || this.calProblems().length || !this.calDirty()) return;
    const rows = this.calRows();
    this.calBusy.set(true);
    this.calError.set('');
    this.calMessage.set('');
    this.reglagesCall(this.engine.autoCalendar(fromCalRows(rows.map(r => this.withOrdered(r)))),
      () => { this.calBusy.set(false); this.calDraft.set(null); this.calMessage.set('Calendrier enregistré : il sert dès le prochain passage.'); },
      e => { this.calBusy.set(false); this.calError.set(e); });
  }
  private withOrdered(r: CalRow): CalRow { return { ...r, cibles: this.orderedCibles(r) }; }

  askResetCalendar(origin: HTMLElement): void {
    this.confirmDialog?.ask({
      title: 'Revenir au calendrier du dépôt',
      text: 'Le calendrier réglé ici est supprimé ; les tâches planifiées suivront de nouveau automatisation/calendrier.conf.',
      confirmLabel: 'Revenir au dépôt',
      danger: true,
    }, origin, () => this.resetCalendar());
  }

  private resetCalendar(): void {
    if (this.calBusy()) return;
    this.calBusy.set(true);
    this.calError.set('');
    this.calMessage.set('');
    this.reglagesCall(this.engine.autoCalendarReset(),
      () => { this.calBusy.set(false); this.calDraft.set(null); this.calMessage.set('Calendrier du dépôt rétabli.'); },
      e => { this.calBusy.set(false); this.calError.set(e); });
  }

  // ── Exclusions ─────────────────────────────────────────────────────────────

  toggleExclu(app: string, on: boolean): void {
    const cur = this.exclus();
    this.exclDraft.set(on ? [...cur.filter(a => a !== app), app] : cur.filter(a => a !== app));
    this.exclMessage.set('');
  }

  saveExclus(): void {
    if (this.exclBusy() || !this.exclDirty()) return;
    const apps = [...this.exclus()].sort();
    this.exclBusy.set(true);
    this.exclError.set('');
    this.reglagesCall(this.engine.autoExclus(apps),
      () => { this.exclBusy.set(false); this.exclDraft.set(null); this.exclMessage.set('Exclusions enregistrées.'); },
      e => { this.exclBusy.set(false); this.exclError.set(e); });
  }
  cancelExclus(): void { this.exclDraft.set(null); this.exclError.set(''); }

  // ── Rotations ──────────────────────────────────────────────────────────────

  /** Apps qu'on peut placer en tête : la rotation sans les exclues (placer une exclue est refusé). */
  placeable(): string[] {
    const r = this.reglages();
    return r ? r.apps.filter(a => !r.exclus.includes(a)) : [];
  }
  rotSelected(rot: AutoRotation): string {
    return this.rotChoice()[rot.tache] ?? rot.prochaines[0] ?? this.placeable()[0] ?? '';
  }
  setRotChoice(tache: string, app: string): void { this.rotChoice.update(c => ({ ...c, [tache]: app })); }

  placeRotation(rot: AutoRotation): void {
    const app = this.rotSelected(rot);
    if (this.rotBusy() || !app) return;
    this.rotBusy.set(rot.tache);
    this.rotError.update(e => ({ ...e, [rot.tache]: '' }));
    this.reglagesCall(this.engine.autoRotation(rot.tache, app),
      () => { this.rotBusy.set(''); this.rotChoice.update(c => { const n = { ...c }; delete n[rot.tache]; return n; }); },
      e => { this.rotBusy.set(''); this.rotError.update(m => ({ ...m, [rot.tache]: e })); });
  }

  /** Une route qui rend les réglages (I5) : on les applique tels quels. */
  private reglagesCall(o: Observable<unknown>, ok: () => void, ko: (e: string) => void): void {
    o.subscribe({
      next: raw => { this.store.setReglages(raw); ok(); },
      error: err => ko(autoErrorText(toEngineError(err))),
    });
  }

  toneClass(tone: string): string { return tone ? `pj-${tone}` : ''; }
}
