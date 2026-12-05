/**
 * Page « Relais » (chantier « relais », I10) — logique pure, sans Angular, testée par
 * `relais.spec.ts` (`npm run test:engine`). Aucune forme du moteur ici : elles sont dans
 * `engine.client.ts`.
 */
import { EMPTY, Observable, exhaustMap, switchMap, timer } from 'rxjs';
import { DevSummary, Project, isWorkspaceUrl } from './engine.client';

/** Rafraîchissement de l'état (I10) : toutes les 10 s, tant que la page est visible. */
export const RELAIS_REFRESH_MS = 10_000;

/** Au-delà, l'état de l'orchestrateur est signalé comme non mis à jour (I10). */
export const RELAIS_STALE_S = 180;

/**
 * Appelle `fetch` tout de suite puis toutes les `periodMs` tant que `visible$` vaut `true` ;
 * rien tant qu'il vaut `false` ; au retour à `true`, un appel immédiat. Un seul appel à la
 * fois : un tic qui tombe pendant une réponse attendue est ignoré.
 */
export function whileVisible<T>(visible$: Observable<boolean>, fetch: () => Observable<T>,
                                periodMs = RELAIS_REFRESH_MS): Observable<T> {
  return visible$.pipe(
    switchMap(v => v ? timer(0, periodMs).pipe(exhaustMap(() => fetch())) : EMPTY),
  );
}

const MODE_TEXT: Record<string, { label: string; tone: '' | 'ok' | 'warn' | 'ko' }> = {
  actif: { label: 'actif', tone: 'ok' },
  pause: { label: 'en pause', tone: 'warn' },
  arrete: { label: 'arrêté', tone: 'ko' },
  hors_plage: { label: 'hors de sa plage horaire', tone: '' },
  auth: { label: 'en attente d\'un geste humain (jeton refusé)', tone: 'ko' },
};

/** Libellé du `mode` d'I6 ; une valeur inconnue est affichée telle quelle. */
export function modeLabel(mode: string): { label: string; tone: '' | 'ok' | 'warn' | 'ko' } {
  return MODE_TEXT[mode] ?? { label: mode || 'inconnu', tone: 'warn' };
}

const STEP_TEXT: Record<string, string> = {
  espace: 'ouverture de l\'espace',
  session: 'session de l\'agent',
  tests: 'tests',
  correction: 'correction',
  pr: 'ouverture de la PR',
  attente_fusion: 'attente de la fusion',
  suivi: 'suivi du déploiement',
};
export function stepLabel(step: string): string { return STEP_TEXT[step] ?? step; }

const SOURCE_TEXT: Record<string, string> = {
  pr_nuit: 'PR de nuit',
  decision: 'décision',
  propose: 'proposé',
};
export function sourceLabel(source: string): string { return SOURCE_TEXT[source] ?? source; }

/** Minutes écoulées si l'état a plus de 180 s, sinon `null` (rien à signaler). */
export function staleMinutes(ageS: number | null): number | null {
  return ageS !== null && ageS > RELAIS_STALE_S ? Math.floor(ageS / 60) : null;
}

/** Un lien de PR n'est rendu cliquable que vers GitHub, en https. */
export function isPrUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'github.com';
  } catch {
    return false;
  }
}

/** L'URL d'observation (I2) n'est ouverte que si elle est un espace du lab (`/ws/`, même origine, https). */
export function isObserveUrl(url: unknown, origin: string): url is string {
  return isWorkspaceUrl(url, origin);
}

/** Projets proposables à la délégation (I10) : `kind = application` seulement. */
export function delegableProjects(projects: Project[]): Project[] {
  return projects.filter(p => p.kind === 'application').sort((a, b) => a.name.localeCompare(b.name));
}

/** Délégués proposables : la liste `GET /devs`, triée. Le moteur décide de ce qu'il refuse. */
export function delegateChoices(devs: DevSummary[]): DevSummary[] {
  return [...devs].sort((a, b) => a.uid.localeCompare(b.uid));
}
