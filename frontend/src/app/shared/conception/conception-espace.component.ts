import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { EngineService } from '../../core/engine.service';
import {
  WorkspaceInfo, conceptionLabel, isWorkspaceTargetUrl, toEngineError, workspaceMode,
} from '../../core/engine.client';
import { designErrorText } from '../../core/design';
import { beginOpening } from '../../core/tool-tab';

/**
 * Bloc « Conception (spec n° X) » (chantier claude-code-app-builder, I4).
 *
 * Rendu seulement quand l'espace DE L'APPELANT est ouvert en `conception`
 * (`workspaceMode()`, un `mode` absent se lit `projet` et ne rend rien).
 * Où il est posé (question §8, tranchée par le secteur) : l'accueil, la page
 * Projets (vue de soi, jamais en `?as=`) — les deux seuls endroits qui lisent
 * `GET /me` pour soi-même. La page d'un projet prévient par une phrase, la
 * liste des devs du superutilisateur porte la mention, sans bouton : ces
 * routes du moteur ne valent que pour soi.
 *
 *  - Ouvrir : rejoue `POST /design/workspace` avec la même spec (même espace,
 *    nouveau ticket), dans un onglet pré-ouvert comme l'éditeur d'un projet ;
 *  - Fermer : `DELETE /design/workspace`, puis `(changed)` pour relire `GET /me`.
 */
@Component({
  selector: 'app-conception-espace',
  standalone: true,
  template: `
    @if (specId(); as id) {
      <div class="pj-card" aria-live="polite">
        <h2>{{ label(id) }}</h2>
        <p class="pj-hint">Votre espace de travail est ouvert en conception sur une spécification d'App Builder : Claude y est relié à elle, avec votre abonnement.</p>
        <div class="pj-row">
          <button type="button" class="btn-primary" (click)="open(id)" [disabled]="busy()">{{ busy() === 'open' ? 'Démarrage…' : 'Ouvrir' }}</button>
          <button type="button" class="pj-danger" (click)="close()" [disabled]="busy()">{{ busy() === 'close' ? 'Fermeture…' : 'Fermer' }}</button>
        </div>
        @if (notice()) { <p class="pj-hint" role="status">{{ notice() }}</p> }
        @if (error()) { <p class="pj-error" role="alert">{{ error() }}</p> }
      </div>
    }
  `,
})
export class ConceptionEspaceComponent {
  private engine = inject(EngineService);

  private ws = signal<WorkspaceInfo | null>(null);
  @Input() set workspace(v: WorkspaceInfo | null | undefined) { this.ws.set(v ?? null); }
  /** Après une fermeture : le parent relit `GET /me`. */
  @Output() changed = new EventEmitter<void>();

  busy = signal<'' | 'open' | 'close'>('');
  notice = signal('');
  error = signal('');

  readonly label = conceptionLabel;

  specId(): number | null {
    const w = this.ws();
    return workspaceMode(w) === 'conception' ? (w?.spec_id ?? null) : null;
  }

  open(id: number): void {
    if (this.busy()) return;
    this.busy.set('open');
    this.notice.set(''); this.error.set('');
    // Même ouverture que la conversation d'un projet : même onglet sur téléphone.
    const opening = beginOpening("Ouverture de VS Code en conception… (jusqu'à une minute)", true);
    this.engine.designOpen(id).subscribe({
      next: opened => {
        this.busy.set('');
        if (!isWorkspaceTargetUrl(opened?.url, window.location.origin, 'conversation')) {
          opening.cancel();
          this.error.set(designErrorText('unexpected_url'));
          return;
        }
        if (opened.workspace) this.ws.set(opened.workspace);
        if (opening.deliver(opened.url) === 'blocked') {
          this.notice.set('Le navigateur a bloqué le nouvel onglet : autorisez les fenêtres surgissantes pour ce site, puis recommencez.');
        }
      },
      error: err => { this.busy.set(''); opening.cancel(); this.error.set(designErrorText(toEngineError(err).code)); },
    });
  }

  close(): void {
    if (this.busy()) return;
    this.busy.set('close');
    this.notice.set(''); this.error.set('');
    this.engine.designClose().subscribe({
      next: r => {
        this.busy.set('');
        if (r?.closed) this.ws.set({ open: false });
        else this.notice.set("L'espace n'était plus ouvert en conception.");
        this.changed.emit();
      },
      error: err => { this.busy.set(''); this.error.set(designErrorText(toEngineError(err).code)); },
    });
  }
}
