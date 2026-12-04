/**
 * Page `/concevoir/<spec_id>` (chantier claude-code-app-builder, contrat v2, I4).
 *
 * App Builder ouvre cette page dans un nouvel onglet ; elle ouvre l'espace du
 * développeur EN CONCEPTION sur la spec (`POST /design/workspace`, I1), puis
 * remplace l'onglet par VS Code (`location.replace`). Le jeton MCP n'y passe
 * jamais : c'est le navigateur du titulaire, depuis App Builder, qui le remet à
 * son espace (I3).
 *
 * Toute la logique est ici, SANS Angular (rxjs seulement), pour être jouée
 * contre un moteur simulé par `npm run test:engine` (`design.spec.ts`) ; le
 * composant (`pages/concevoir/`) ne fait qu'afficher l'état et suivre l'URL.
 */
import { Observable, Subscription, TimeoutError, timeout } from 'rxjs';
import {
  DesignOpened, EngineClient, EngineError, Me, isWorkspaceTargetUrl, toEngineError, workspaceMode,
} from './engine.client';

/** I4 : délai client ≥ 90 s (le moteur attend l'éditeur ET le service `:8090`). */
export const DESIGN_TIMEOUT_MS = 120_000;

/**
 * `spec_id` de l'adresse : entier ≥ 1, écrit en chiffres décimaux sans zéro de
 * tête ni signe (« 12 » oui ; « 012 », « +12 », « 1e3 », « 12.0 », « 0 » non).
 * `null` ⇒ message fixe, AUCUN appel au moteur.
 */
export function parseSpecId(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,15}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

export type DesignState =
  /** `spec_id` refusé : aucun appel n'a été fait. */
  | { kind: 'invalid' }
  /** Lecture de `GET /me`. */
  | { kind: 'checking' }
  /** Un espace est ouvert sur un projet : Continuer ou Annuler. */
  | { kind: 'confirm'; app: string }
  /** L'utilisateur a annulé : rien n'a été fermé ni ouvert. */
  | { kind: 'cancelled'; app: string }
  /** `POST /design/workspace` en cours. */
  | { kind: 'opening'; replacing: string | null }
  /** Réponse 200 avec une URL valide : l'onglet part vers VS Code. */
  | { kind: 'redirect'; url: string }
  /** Refus ou panne : une phrase fixe. */
  | { kind: 'error'; code: string; text: string };

/** Une phrase fixe par code d'I1 (et pour les deux codes propres au client). */
export const DESIGN_ERROR_TEXT: Record<string, string> = {
  invalid: "Cette spécification n'a pas un numéro valide : relancez « Concevoir avec Claude Code » depuis App Builder.",
  workspace_limit: "Trop d'espaces de travail sont ouverts sur le lab en ce moment. Ils se ferment seuls après 30 minutes sans activité : réessayez un peu plus tard.",
  unauthorized: 'Votre session a expiré. Rechargez la page pour vous reconnecter.',
  forbidden: "Votre compte ne peut pas ouvrir d'espace de conception : il faut être développeur inscrit sur le lab.",
  not_initialized: "Votre espace sur le lab n'est pas encore prêt : passez d'abord par l'accueil de lab-admin, qui le prépare.",
  unavailable: "L'espace de travail est indisponible pour l'instant sur le lab. Réessayez plus tard ; si cela persiste, prévenez l'administrateur.",
  busy: "Votre espace est déjà en train de s'ouvrir ou de se fermer. Réessayez dans quelques secondes.",
  upstream: "Un service du lab n'a pas répondu pendant l'ouverture. Réessayez ; si cela persiste, prévenez l'administrateur.",
  failed: "L'ouverture de l'espace a échoué. Réessayez ; si cela persiste, prévenez l'administrateur.",
  no_engine: "Le lab ne répond pas pour l'instant. Réessayez dans un instant ; si cela persiste, prévenez l'administrateur.",
  timeout: "Le lab n'a pas rendu l'espace à temps. Réessayez : s'il était en train de démarrer, il sera prêt.",
  unexpected_url: "Le lab a rendu une adresse de VS Code inattendue : elle n'a pas été ouverte.",
};
const OTHER_ERROR = "L'espace de conception n'a pas pu être ouvert. Réessayez ; si cela persiste, prévenez l'administrateur.";

export function designErrorText(code: string): string {
  return Object.prototype.hasOwnProperty.call(DESIGN_ERROR_TEXT, code) ? DESIGN_ERROR_TEXT[code] : OTHER_ERROR;
}

function errorState(err: unknown): DesignState {
  if (err instanceof TimeoutError) return { kind: 'error', code: 'timeout', text: designErrorText('timeout') };
  const e: EngineError = toEngineError(err);
  return { kind: 'error', code: e.code, text: designErrorText(e.code) };
}

/**
 * Le parcours d'I4 :
 *   id invalide → `invalid`, aucun appel ;
 *   `GET /me` → espace ouvert en `projet` ? `confirm` : `opening` ;
 *   `POST /design/workspace` → `redirect` (URL d'éditeur de l'origine du lab) | `error`.
 * Une erreur de `GET /me` est rendue telle quelle (même table de phrases).
 */
export class DesignOpener {
  /** Deux abonnements distincts : `GET /me` peut répondre de façon synchrone et lancer l'ouverture AVANT que son propre `subscribe` ait rendu la main. */
  private meSub: Subscription | null = null;
  private openSub: Subscription | null = null;
  private pending: string | null = null;
  state: DesignState = { kind: 'checking' };

  constructor(
    private readonly engine: Pick<EngineClient, 'me' | 'designOpen'>,
    private readonly rawSpecId: string | null,
    private readonly origin: string,
    private readonly onState: (s: DesignState) => void,
    private readonly timeoutMs = DESIGN_TIMEOUT_MS,
  ) {}

  /** L'id lu de l'adresse, ou `null`. */
  get specId(): number | null { return parseSpecId(this.rawSpecId); }

  private set(s: DesignState): void { this.state = s; this.onState(s); }

  start(): void {
    this.stop();
    const id = this.specId;
    if (id === null) { this.set({ kind: 'invalid' }); return; }
    this.set({ kind: 'checking' });
    this.meSub = (this.engine.me() as Observable<Me>).pipe(timeout(this.timeoutMs)).subscribe({
      next: me => {
        const ws = me?.workspace;
        if (workspaceMode(ws) === 'projet') {
          this.pending = typeof ws?.app === 'string' && ws.app ? ws.app : 'un projet';
          this.set({ kind: 'confirm', app: this.pending });
        } else {
          this.open(null);
        }
      },
      error: err => this.set(errorState(err)),
    });
  }

  /** « Continuer » de la confirmation. */
  confirm(): void {
    if (this.state.kind !== 'confirm') return;
    this.open(this.pending);
  }

  /** « Annuler » : rien n'est fermé ni ouvert. */
  cancel(): void {
    if (this.state.kind !== 'confirm') return;
    this.set({ kind: 'cancelled', app: this.state.app });
  }

  private open(replacing: string | null): void {
    const id = this.specId;
    if (id === null) { this.set({ kind: 'invalid' }); return; }
    this.set({ kind: 'opening', replacing });
    this.openSub?.unsubscribe();
    this.openSub = (this.engine.designOpen(id) as Observable<DesignOpened>).pipe(timeout(this.timeoutMs)).subscribe({
      next: opened => {
        // Suivie hors de l'assainissement d'Angular : origine du lab, https, forme `conversation` d'I1 (v3).
        if (!isWorkspaceTargetUrl(opened?.url, this.origin, 'conversation')) {
          this.set({ kind: 'error', code: 'unexpected_url', text: designErrorText('unexpected_url') });
          return;
        }
        this.set({ kind: 'redirect', url: opened.url });
      },
      error: err => this.set(errorState(err)),
    });
  }

  stop(): void {
    this.meSub?.unsubscribe(); this.meSub = null;
    this.openSub?.unsubscribe(); this.openSub = null;
  }
}
