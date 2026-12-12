import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { AutoTab, tabFromQuery } from '../../core/auto.view';
import { RelaisComponent } from '../relais/relais.component';
import { AutoStore } from './auto.store';
import { NuitsComponent } from './nuits.component';
import { PromptsComponent } from './prompts.component';
import { AutomatisationIntroComponent } from './automatisation-intro.component';
import { RelaisAutoComponent } from './relais-auto.component';
import { RelaisCampagneComponent } from './relais-campagne.component';

/**
 * Page « Automatisation » (`/automatisation`, chantier automatisation-ui, I6 v3) : en-tête qui
 * explique les deux automatismes, puis onglets « Tâches planifiées » (`?onglet=planifiees`, alias
 * `nuits`), « Développeur IA » (`?onglet=relais` ; `/relais` redirige ici) et « Prompts ».
 * Garde `labGuard` + `adminGuard` ; les routes du moteur ne répondent qu'au SUPERUTILISATEUR, et
 * leur refus est affiché aux autres admins.
 */
@Component({
  selector: 'app-automatisation',
  standalone: true,
  imports: [NuitsComponent, RelaisComponent, RelaisAutoComponent, RelaisCampagneComponent, PromptsComponent, AutomatisationIntroComponent],
  providers: [AutoStore],
  template: `
    <div class="page au-page">
      <div class="page-header">
        <h1>Automatisation</h1>
        <p>Deux automatismes confiés à Claude : les tâches planifiées, qui relisent et améliorent les applications, et le développeur IA, qui reprend leur travail et le teste pour de vrai. Rien n'est mis en service sans votre fusion.</p>
      </div>
      <app-automatisation-intro />
      <div class="au-tabs" role="tablist" aria-label="Automatisation">
        @for (t of tabs; track t.key) {
          <button type="button" role="tab" class="au-tab" [id]="'au-tab-' + t.key"
                  [attr.aria-selected]="tab() === t.key" [attr.aria-controls]="'au-panel-' + t.key"
                  [attr.tabindex]="tab() === t.key ? 0 : -1"
                  (click)="select(t.key)" (keydown)="onKey($event)" [attr.data-testid]="'au-tab-' + t.key">{{ t.label }}</button>
        }
      </div>
      <div role="tabpanel" [id]="'au-panel-' + tab()" [attr.aria-labelledby]="'au-tab-' + tab()">
        @switch (tab()) {
          @case ('planifiees') { <app-nuits /> }
          @case ('relais') { <app-relais-auto /> <app-relais-campagne /> <app-relais [embedded]="true" /> }
          @case ('prompts') { <app-prompts /> }
        }
      </div>
    </div>
  `,
  styleUrl: './automatisation.component.scss',
})
export class AutomatisationComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private store = inject(AutoStore);
  private sub?: Subscription;

  readonly tabs: { key: AutoTab; label: string }[] = [
    { key: 'planifiees', label: 'Tâches planifiées' },
    { key: 'relais', label: 'Développeur IA' },
    { key: 'prompts', label: 'Prompts' },
  ];
  readonly tab = signal<AutoTab>('planifiees');

  ngOnInit(): void {
    this.sub = this.route.queryParamMap.subscribe(q => this.tab.set(tabFromQuery(q.get('onglet'))));
    this.store.start();
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    this.store.stop();
  }

  select(t: AutoTab): void {
    if (t === this.tab()) return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { onglet: t }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** Flèches gauche/droite entre onglets (motif ARIA « tabs »). */
  onKey(ev: KeyboardEvent): void {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
    ev.preventDefault();
    const i = this.tabs.findIndex(t => t.key === this.tab());
    const next = this.tabs[(i + (ev.key === 'ArrowRight' ? 1 : this.tabs.length - 1)) % this.tabs.length].key;
    this.select(next);
    setTimeout(() => document.getElementById(`au-tab-${next}`)?.focus());
  }
}
