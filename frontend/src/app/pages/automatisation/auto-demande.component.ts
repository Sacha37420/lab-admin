import { Component, Input, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { DATE_FORMAT } from '../../core/format';
import { demandeLabel, resultLabel } from '../../core/auto.view';
import { AutoStore } from './auto.store';

/**
 * Demande en cours (`demande`) et résultat de la dernière (`derniere_demande`) de `GET /auto`.
 * `types` restreint l'affichage du dernier résultat (l'onglet Relais ne montre que
 * `verifier-relais`) ; la demande en cours est toujours montrée : il n'y en a qu'une à la fois.
 */
@Component({
  selector: 'app-auto-demande',
  standalone: true,
  imports: [DatePipe],
  template: `
    @if (store.state(); as s) {
      @if (s.demande; as d) {
        <div class="pj-job" role="status" data-testid="auto-demande">
          <div class="pj-job-head">
            <strong>{{ demandeLabel(d.type, d.tache) }}</strong>
            <span class="pj-badge pj-warn">{{ d.etat === 'en_cours' ? 'en cours' : 'en attente' }}</span>
          </div>
          <span class="pj-hint">Déposée par {{ d.by || '—' }}@if (d.at) { le {{ d.at | date: dateFormat }}}. La page se met à jour toute seule.</span>
          @if (d.etat !== 'en_cours') {
            <span class="pj-hint">Si elle reste en attente, le service de l'hôte qui traite les demandes n'est peut-être pas installé (<code>auto.sh planifier --check</code>).</span>
          }
        </div>
      }
      @if (last(); as r) {
        <div class="pj-job" [class.pj-ok]="resultLabel(r).tone === 'ok'" [class.pj-ko]="resultLabel(r).tone === 'ko'" data-testid="auto-resultat">
          <div class="pj-job-head">
            <strong>Dernière demande : {{ demandeLabel(r.type, r.tache) }}</strong>
            <span class="pj-badge" [class]="resultLabel(r).tone ? 'pj-' + resultLabel(r).tone : ''">{{ resultLabel(r).label }}</span>
          </div>
          <span class="pj-hint">Par {{ r.by || '—' }}@if (r.fin) {, finie le {{ r.fin | date: dateFormat }}}.</span>
          @if (r.sortie) {
            <details>
              <summary>Sortie</summary>
              <pre class="pj-pre">{{ r.sortie }}</pre>
            </details>
          }
        </div>
      }
    }
  `,
})
export class AutoDemandeComponent {
  protected store = inject(AutoStore);
  @Input() types: string[] | null = null;
  readonly dateFormat = DATE_FORMAT;
  readonly demandeLabel = demandeLabel;
  readonly resultLabel = resultLabel;
  readonly last = computed(() => {
    const r = this.store.state()?.derniere_demande ?? null;
    return r && (!this.types || this.types.includes(r.type)) ? r : null;
  });
}
