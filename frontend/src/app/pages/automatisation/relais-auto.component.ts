import { Component, computed, inject, signal } from '@angular/core';
import { AutoStore } from './auto.store';
import { AutoJetonComponent } from './auto-jeton.component';
import { AutoDemandeComponent } from './auto-demande.component';

/**
 * Onglet « Relais », partie propre au chantier automatisation-ui : dépôt du jeton Claude du relais
 * (`PUT /auto/jetons/relais`) et « Vérifier » (`POST /auto/demandes {type: "verifier-relais"}`).
 * Le reste de l'onglet est la page relais existante.
 */
@Component({
  selector: 'app-relais-auto',
  standalone: true,
  imports: [AutoJetonComponent, AutoDemandeComponent],
  template: `
    <section class="pj" aria-label="Jeton et vérification du relais">
      <div class="pj-card" data-testid="relais-auto">
        <h2>Jeton Claude du développeur IA</h2>
        @if (!store.loaded()) {
          <div class="pj-state">Chargement…</div>
        } @else {
          @if (store.error(); as e) { <p class="pj-error" role="alert">{{ e }}</p> }
          <app-auto-jeton cible="relais" title="Déposer un jeton" />
          <app-auto-demande [types]="['verifier-relais']" />
          <div class="pj-row">
            <button type="button" class="btn-secondary" (click)="verify()" [disabled]="busy() || pending()" data-testid="relais-verifier">
              {{ busy() ? 'Envoi…' : 'Vérifier' }}
            </button>
            <span class="pj-hint">Contrôle non interactif du développeur IA (jeton, compte, outils) sur l'hôte.</span>
          </div>
          @if (pending()) { <p class="pj-hint">Une demande est déjà en attente ou en cours.</p> }
          @if (message()) { <p class="pj-success" role="status">{{ message() }}</p> }
          @if (error()) { <p class="pj-error" role="alert">{{ error() }}</p> }
        }
      </div>
    </section>
  `,
})
export class RelaisAutoComponent {
  protected store = inject(AutoStore);
  readonly pending = computed(() => !!this.store.state()?.demande);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly error = signal('');

  verify(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.message.set('');
    this.error.set('');
    this.store.request('verifier-relais').subscribe(err => {
      this.busy.set(false);
      if (err) this.error.set(err);
      else this.message.set('Vérification demandée : le résultat s\'affiche ici dans quelques secondes.');
    });
  }
}
