import { Injectable, inject, signal } from '@angular/core';
import { BehaviorSubject, Observable, Subscription, catchError, filter, map, of, switchMap } from 'rxjs';
import { EngineService } from '../../core/engine.service';
import {
  AutoDemande, AutoDemandeType, AutoJeton, AutoJetonCible, AutoPause, AutoState, EngineError, toAutoDemande, toAutoReglages, toAutoState, toEngineError,
} from '../../core/engine.client';
import { AUTO_TICK_MS, autoErrorText, refreshDue } from '../../core/auto.view';
import { whileVisible } from '../../core/relais.view';

type Fetched = { ok: true; state: AutoState } | { ok: false; error: EngineError };

/**
 * État des nuits partagé par les deux onglets de `/automatisation` (fourni par la page, une
 * instance par visite). Une seule lecture `GET /auto` à la fois ; relue toutes les 5 s tant
 * qu'une demande est en attente ou en cours, toutes les 60 s sinon, et jamais quand l'onglet du
 * navigateur est caché (`whileVisible`).
 */
@Injectable()
export class AutoStore {
  private engine = inject(EngineService);

  readonly loaded = signal(false);
  readonly state = signal<AutoState | null>(null);
  /** Dernière lecture en échec (message lisible) ; l'état précédent reste affiché. */
  readonly error = signal<string | null>(null);

  private lastMs: number | null = null;
  private visible$ = new BehaviorSubject<boolean>(document.visibilityState === 'visible');
  private onVisibility = (): void => this.visible$.next(document.visibilityState === 'visible');
  private sub?: Subscription;

  start(): void {
    if (this.sub) return;
    document.addEventListener('visibilitychange', this.onVisibility);
    this.sub = whileVisible(this.visible$, () => of(Date.now()), AUTO_TICK_MS).pipe(
      filter(now => refreshDue(this.state(), this.lastMs, now)),
      switchMap(() => this.fetch()),
    ).subscribe(r => this.apply(r));
  }

  stop(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.sub?.unsubscribe();
    this.sub = undefined;
  }

  refresh(): void { this.fetch().subscribe(r => this.apply(r)); }

  private fetch() {
    this.lastMs = Date.now();
    return this.engine.auto().pipe(
      map((raw): Fetched => ({ ok: true, state: toAutoState(raw) })),
      catchError(err => of<Fetched>({ ok: false, error: toEngineError(err) })),
    );
  }

  private apply(r: Fetched): void {
    this.loaded.set(true);
    if (r.ok) { this.state.set(r.state); this.error.set(null); } else { this.error.set(autoErrorText(r.error)); }
  }

  // Mises à jour locales après une action réussie (la réponse d'I5 fait foi) ─────────────
  private patch(f: (s: AutoState) => AutoState): void {
    const s = this.state();
    if (s) this.state.set(f(s));
  }
  setReglages(raw: unknown): void { this.patch(s => ({ ...s, reglages: toAutoReglages(raw) })); }
  setPause(pause: AutoPause | null): void { this.patch(s => ({ ...s, pause })); }
  setJeton(cible: AutoJetonCible, jeton: AutoJeton): void {
    this.patch(s => ({ ...s, jetons: { ...s.jetons, [cible]: jeton } }));
  }
  /** `POST /auto/demandes` ; en cas de succès, la demande est montrée tout de suite (et suivie à 5 s). */
  request(type: AutoDemandeType, tache?: string | null): Observable<string | null> {
    return this.engine.autoRequest(type, tache).pipe(
      map(r => { const d = toAutoDemande(r?.demande); if (d) this.setDemande(d); return null; }),
      catchError(err => {
        const e = toEngineError(err);
        if (e.code === 'demande_en_cours' || e.code === 'paused') this.refresh();
        return of(autoErrorText(e));
      }),
    );
  }

  setDemande(demande: AutoDemande): void {
    this.patch(s => ({ ...s, demande }));
    this.lastMs = Date.now();
  }
}
