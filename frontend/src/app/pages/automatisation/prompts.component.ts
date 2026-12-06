import { Component, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { EngineService } from '../../core/engine.service';
import { AUTO_PROMPT_MAX, AutoFamille, AutoPrompt, AutoPrompts, toAutoPrompts, toEngineError } from '../../core/engine.client';
import {
  autoErrorText, familleLabel, previewValues, promptGroups, renderPrompt, roleLabel, splitMarkers, unknownMarkers,
} from '../../core/auto.view';
import { DATE_FORMAT } from '../../core/format';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog/confirm-dialog.component';
import { AutoStore } from './auto.store';

/**
 * Onglet « Prompts » de `/automatisation` (I6 v3, I7) : prompts des tâches planifiées et du
 * développeur IA, texte effectif éditable (`PUT /auto/prompts/<nom>`), retour au texte du dépôt
 * (`DELETE`), marqueurs `{{…}}` mis en évidence avec leur sens, aperçu rendu pour une application
 * (substitution faite ici, à titre indicatif : c'est auto.sh / le relais qui substituent pour de vrai).
 */
@Component({
  selector: 'app-prompts',
  standalone: true,
  imports: [DatePipe, ConfirmDialogComponent],
  templateUrl: './prompts.component.html',
  styleUrl: './automatisation.component.scss',
})
export class PromptsComponent implements OnInit {
  private engine = inject(EngineService);
  private store = inject(AutoStore);
  @ViewChild(ConfirmDialogComponent) private confirmDialog?: ConfirmDialogComponent;

  readonly dateFormat = DATE_FORMAT;
  readonly max = AUTO_PROMPT_MAX;
  readonly roleLabel = roleLabel;
  readonly familleLabel = familleLabel;

  loaded = signal(false);
  data = signal<AutoPrompts | null>(null);
  loadError = signal('');

  selected = signal<string>('');
  /** Brouillon du prompt sélectionné ; `null` ⇒ texte effectif, non modifié. */
  draft = signal<string | null>(null);
  previewApp = signal('');
  busy = signal(false);
  error = signal('');
  message = signal('');

  readonly groups = computed(() => promptGroups(this.data()?.prompts ?? []));
  readonly prompt = computed<AutoPrompt | null>(() => this.data()?.prompts.find(p => p.nom === this.selected()) ?? null);
  readonly text = computed(() => this.draft() ?? this.prompt()?.texte ?? '');
  readonly dirty = computed(() => { const p = this.prompt(), d = this.draft(); return !!p && d !== null && d !== p.texte; });
  readonly familyMarkers = computed(() => {
    const p = this.prompt();
    return p ? this.data()?.marqueurs[p.famille as AutoFamille] ?? [] : [];
  });
  readonly unknown = computed(() => unknownMarkers(this.text(), this.familyMarkers().map(m => m.nom)));
  readonly parts = computed(() => splitMarkers(this.text()));
  readonly problems = computed(() => {
    const out: string[] = [];
    const t = this.text();
    if (!t.trim()) out.push('Le texte ne peut pas être vide.');
    if (t.length > AUTO_PROMPT_MAX) out.push(`Le texte dépasse ${AUTO_PROMPT_MAX} caractères (${t.length}).`);
    if (this.unknown().length) out.push(`Marqueur(s) inconnu(s) pour cette famille : ${this.unknown().map(m => `{{${m}}}`).join(', ')}.`);
    return out;
  });
  readonly apps = computed(() => {
    const r = this.store.state()?.reglages;
    return r ? [...new Set([...r.apps, ...r.cibles_fixes])] : [];
  });
  readonly app = computed(() => this.previewApp() || this.apps()[0] || 'mon-app');
  readonly preview = computed(() => {
    const p = this.prompt();
    if (!p) return '';
    const today = new Date().toISOString().slice(0, 10);
    return renderPrompt(this.text(), previewValues(p, this.app(), this.store.state()?.reglages ?? null, today));
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.engine.autoPrompts().subscribe({
      next: raw => { this.apply(raw); this.loadError.set(''); },
      error: err => { this.loaded.set(true); this.loadError.set(autoErrorText(toEngineError(err))); },
    });
  }

  private apply(raw: unknown): void {
    const d = toAutoPrompts(raw);
    this.data.set(d);
    this.loaded.set(true);
    if (!d.prompts.some(p => p.nom === this.selected())) this.selected.set(d.prompts[0]?.nom ?? '');
  }

  select(nom: string, origin: HTMLElement): void {
    if (nom === this.selected()) return;
    if (this.dirty()) {
      this.confirmDialog?.ask({
        title: 'Modifications non enregistrées',
        text: `Le texte modifié de « ${this.selected()} » n'est pas enregistré. L'abandonner ?`,
        confirmLabel: 'Abandonner',
        danger: true,
      }, origin, () => this.doSelect(nom));
      return;
    }
    this.doSelect(nom);
  }

  private doSelect(nom: string): void {
    this.selected.set(nom);
    this.draft.set(null);
    this.error.set('');
    this.message.set('');
  }

  edit(v: string): void { this.draft.set(v); this.message.set(''); }
  cancel(): void { this.draft.set(null); this.error.set(''); }

  save(): void {
    const p = this.prompt();
    if (!p || this.busy() || !this.dirty() || this.problems().length) return;
    this.run(this.engine.autoPromptSave(p.nom, this.text()), 'Prompt enregistré : il sert dès le prochain passage.');
  }

  askReset(origin: HTMLElement): void {
    const p = this.prompt();
    if (!p) return;
    this.confirmDialog?.ask({
      title: 'Revenir au texte du dépôt',
      text: `Le texte modifié de « ${p.nom} » est supprimé ; le texte du dépôt (automatisation/prompts/${p.nom}) sert de nouveau.`,
      confirmLabel: 'Revenir au dépôt',
      danger: true,
    }, origin, () => this.run(this.engine.autoPromptReset(p.nom), 'Texte du dépôt rétabli.'));
  }

  private run(o: Observable<unknown>, ok: string): void {
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    o.subscribe({
      next: raw => { this.busy.set(false); this.apply(raw); this.draft.set(null); this.message.set(ok); },
      error: err => {
        this.busy.set(false);
        const e = toEngineError(err);
        this.error.set(e.code === 'not_found' ? 'Prompt inconnu : il n\'existe pas (ou plus) dans le dépôt.' : autoErrorText(e));
      },
    });
  }

  markerSense(nom: string): string {
    return this.familyMarkers().find(m => m.nom === nom)?.sens ?? 'marqueur inconnu pour cette famille';
  }
  isKnown(nom: string): boolean { return this.familyMarkers().some(m => m.nom === nom); }
}
