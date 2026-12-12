import { Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { DATE_FORMAT } from '../../core/format';
import { cronLabel, hourLabel, minutesLabel, plageLabel, relaisSourceLabel, secondsLabel } from '../../core/auto.view';
import { AutoStore } from './auto.store';

/**
 * En-tête de `/automatisation` (I6 v3) : rôle des tâches planifiées et du développeur IA, leur
 * enchaînement, et leur déclenchement d'après `reglages.planification` / `reglages.relais` (I10).
 * Lecture seule : ces réglages se changent sur l'hôte (`auto.sh planifier`, `relais.conf`).
 */
@Component({
  selector: 'app-automatisation-intro',
  standalone: true,
  imports: [DatePipe],
  template: `
    <section class="pj au-intro" aria-label="Rôle et déclenchement">
      <div class="pj-grid">
        <div class="pj-card" data-testid="intro-planifiees">
          <h2>Tâches planifiées</h2>
          <p>Elles <strong>améliorent une application</strong>. Claude relit le code d'une ou plusieurs applications (sécurité, logique métier et interface, services du cadriciel), corrige ce qui peut l'être et ouvre une <strong>PR testée</strong> par application. Les tests de la feuille de route sont joués avant chaque PR.</p>
          <p>Le <strong>dépôt racine</strong> (sso-lab) est hors de portée de l'automatisation : il ne reçoit qu'un <strong>rapport</strong> et une <strong>issue</strong>, à appliquer à la main.</p>
          <h3>Déclenchement</h3>
          @if (reglages(); as r) {
            @if (r.planification; as pl) {
              <ul class="au-facts">
                <li>Lancement {{ cronLabel(pl.lancer) }} ; arrêt de lui-même à {{ hourLabel(pl.fin) }}.</li>
                <li>Rattrapage {{ cronLabel(pl.rattraper) }} si le passage n'a pas fini (jusqu'à {{ hourLabel(pl.fin_rattrapage) }}).</li>
                <li>Un lancement depuis cette page dure {{ minutesLabel(pl.duree_manuelle_min) }} au plus.</li>
                <li>
                  @if (pl.unite_demande === true) { Les demandes de cette page sont traitées sur l'hôte par le service prévu. }
                  @else if (pl.unite_demande === false) { <span class="pj-warn-text">Le service de l'hôte qui traite les demandes de cette page n'est pas installé : elles resteraient en attente.</span> }
                  @else { État du service qui traite les demandes : inconnu. }
                </li>
                @if (pl.at) { <li class="pj-hint">Planification posée le {{ pl.at | date: dateFormat }}.</li> }
              </ul>
            } @else {
              <p class="pj-warn-text" data-testid="intro-non-planifie">Non planifiées : la planification n'est pas encore installée sur l'hôte (<code>auto.sh planifier</code>). Aucun passage ne partira de lui-même.</p>
            }
            <p class="pj-hint">Quelle tâche, quel jour, sur quelles applications : voir le calendrier de l'onglet « Tâches planifiées ».</p>
          } @else {
            <p class="pj-hint">@if (loaded()) { Réglages indisponibles pour l'instant (voir le message de l'onglet). } @else { Chargement… }</p>
          }
        </div>
        <div class="pj-card" data-testid="intro-relais">
          <h2>Développeur IA</h2>
          <p>Il <strong>reprend ce que laissent les tâches planifiées</strong>, sur les seuls projets qui lui sont délégués : il teste et corrige leurs PR, réalise les décisions et les propositions, puis, à défaut, le prochain lot de <code>FEUILLE_DE_ROUTE.md</code>, jusqu'à une application qui fonctionne sur le lab.</p>
          <p>Son avantage : des <strong>tests réels</strong>, puis une <strong>adresse d'essai</strong> (<code>/dev-relais</code>) où voir le résultat. Il ne pousse que sur une branche et ouvre une PR ; il ne déploie jamais.</p>
          <h3>Déclenchement</h3>
          @if (reglages(); as r) {
            <ul class="au-facts">
              <li>Actif {{ plageLabel(r.relais.plage) }} ; au plus {{ r.relais.limite_jour ?? '—' }} élément(s) par jour, {{ minutesLabel(r.relais.session_min) }} par session.</li>
              <li>Cherche du travail toutes les {{ secondsLabel(r.relais.scrutation_s) }}.</li>
              @if (r.relais.essai !== null) { <li>Adresse d'essai construite : {{ r.relais.essai ? 'oui' : 'non' }}.</li> }
            </ul>
            @if (r.relais.sources.length) {
              <p>Ordre de priorité :</p>
              <ol class="au-facts">
                @for (src of r.relais.sources; track src) { <li>{{ relaisSourceLabel(src, r.relais.label_decide) }}</li> }
              </ol>
            }
            <p class="pj-hint">Réglages lus dans <code>relais.conf</code> ; une surcharge par le service de l'hôte n'est pas visible ici.</p>
          } @else {
            <p class="pj-hint">@if (loaded()) { Réglages indisponibles pour l'instant (voir le message de l'onglet). } @else { Chargement… }</p>
          }
        </div>
      </div>
      <p class="pj-card au-chain" data-testid="intro-enchainement">
        <strong>Enchaînement :</strong> une tâche planifiée ouvre une PR ou fait une proposition → le développeur IA la reprend, la teste en réel et met à jour la PR → <strong>vous fusionnez</strong> (seule porte de mise en service) → le lab déploie.
      </p>
    </section>
  `,
  styleUrl: './automatisation.component.scss',
})
export class AutomatisationIntroComponent {
  private store = inject(AutoStore);
  readonly reglages = computed(() => this.store.state()?.reglages ?? null);
  readonly loaded = this.store.loaded;
  readonly dateFormat = DATE_FORMAT;
  readonly cronLabel = cronLabel;
  readonly hourLabel = hourLabel;
  readonly minutesLabel = minutesLabel;
  readonly plageLabel = plageLabel;
  readonly secondsLabel = secondsLabel;
  readonly relaisSourceLabel = relaisSourceLabel;
}
