import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { EngineService } from '../../core/engine.service';
import { DesignOpener, DesignState, parseSpecId } from '../../core/design';

/**
 * `/concevoir/<spec_id>` (chantier claude-code-app-builder, contrat v2, I4).
 *
 * Ouverte par App Builder (« Concevoir avec Claude Code ») dans un nouvel
 * onglet. Route SANS `adminGuard` — exception voulue : tout membre de la porte
 * (`admins,developers`, `labGuard`) y entre, et c'est le moteur qui décide
 * (dev inscrit, pour lui-même). Toute la logique est dans `core/design.ts`.
 *
 * Sur succès, l'onglet est REMPLACÉ par VS Code (`location.replace`) : le
 * bouton « Précédent » ne ramène pas ici (ce qui rouvrirait l'espace).
 */
@Component({
  selector: 'app-concevoir',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="page">
      <div class="page-header">
        <h1>Concevoir avec Claude Code</h1>
        @if (specId !== null) {
          <p>Spécification n° {{ specId }} d'App Builder, dans votre espace de travail du lab.</p>
        }
      </div>

      <section class="pj" aria-live="polite">
        @switch (state().kind) {
          @case ('invalid') {
            <div class="pj-card">
              <p class="pj-error" role="alert">Adresse incomplète : le numéro de spécification manque ou n'est pas valide. Relancez « Concevoir avec Claude Code » depuis App Builder.</p>
              <div class="pj-row"><a class="btn-secondary" routerLink="/">Aller à lab-admin</a></div>
            </div>
          }
          @case ('checking') {
            <div class="pj-state">Lecture de votre espace de travail…</div>
          }
          @case ('confirm') {
            <div class="pj-card">
              <h2>Remplacer l'espace ouvert ?</h2>
              <p>L'espace ouvert sur <strong>{{ confirmApp() }}</strong> va être fermé (ce qui n'est pas enregistré dans l'éditeur sera perdu).</p>
              <div class="pj-row">
                <button type="button" class="btn-primary" (click)="opener?.confirm()">Continuer</button>
                <button type="button" class="btn-secondary" (click)="opener?.cancel()">Annuler</button>
              </div>
            </div>
          }
          @case ('cancelled') {
            <div class="pj-card">
              <p>Rien n'a été fermé : l'espace reste ouvert sur <strong>{{ confirmApp() }}</strong>. Vous pouvez fermer cet onglet.</p>
              <div class="pj-row">
                <a class="btn-secondary" routerLink="/projets">Voir mes projets</a>
              </div>
            </div>
          }
          @case ('opening') {
            <div class="pj-state" role="status">
              Ouverture de VS Code en conception… (jusqu'à une minute, parfois un peu plus au premier démarrage)
            </div>
          }
          @case ('redirect') {
            <div class="pj-state" role="status">Ouverture de VS Code…</div>
          }
          @case ('error') {
            <div class="pj-card">
              <p class="pj-error" role="alert">{{ errorText() }}</p>
              <div class="pj-row">
                <button type="button" class="btn-primary" (click)="retry()">Réessayer</button>
                <a class="btn-secondary" routerLink="/">Aller à lab-admin</a>
              </div>
            </div>
          }
        }

        <div class="pj-card">
          <h2>Ce qui va se passer</h2>
          <ol class="pj-rules">
            <li>VS Code s'ouvre dans cet onglet, réduit à la conversation avec Claude, sur un dossier de conception (aucun projet n'y est monté).</li>
            <li>App Builder y relie votre spécification : gardez son onglet ouvert jusqu'au message « Relié ».</li>
            <li>La conversation avec Claude s'ouvre alors, avec votre abonnement, reliée à la spécification.</li>
          </ol>
        </div>
      </section>
    </div>
  `,
})
export class ConcevoirComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private engine = inject(EngineService);

  readonly specId = parseSpecId(this.route.snapshot.paramMap.get('spec_id'));
  state = signal<DesignState>({ kind: 'checking' });
  opener: DesignOpener | null = null;

  ngOnInit(): void {
    this.opener = new DesignOpener(
      this.engine,
      this.route.snapshot.paramMap.get('spec_id'),
      window.location.origin,
      s => {
        this.state.set(s);
        if (s.kind === 'redirect') window.location.replace(s.url);
      },
    );
    this.opener.start();
  }

  ngOnDestroy(): void { this.opener?.stop(); }

  confirmApp(): string {
    const s = this.state();
    return s.kind === 'confirm' || s.kind === 'cancelled' ? s.app : '';
  }

  errorText(): string {
    const s = this.state();
    return s.kind === 'error' ? s.text : '';
  }

  retry(): void { this.opener?.start(); }
}
