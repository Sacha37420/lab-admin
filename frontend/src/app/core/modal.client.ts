/**
 * IA (Modal) — contrat modal-ia v5, I6 côté navigateur, I1.3 et I1.5 consommées telles qu'écrites.
 *
 * Fichier sans dépendance à Angular : testé sous Node (`modal.spec.ts`, `npm run test:engine`).
 *
 * Parcours « Modal dans mon espace » :
 *  1. `GET /ws/<uid>/_chat/api/modal-key` (même origine, SANS `Authorization`) : l'espace est-il
 *     ouvert, et déjà relié ? Si non joignable : on s'arrête AVANT de demander la clé ;
 *  2. `POST <oauth-hub-api>/api/ai/lab-workspace/key` avec le jeton de l'utilisateur (azp
 *     `lab-admin`, chemin exact de `tokenExactUrls()`) ; `409 not_ready` ⇒ lien vers « Mes IA » ;
 *  3. `POST /ws/<uid>/_chat/api/modal-key` `{endpoint_url, key_id, key_secret, model}`, même origine,
 *     SANS `Authorization` ;
 *  4. remise ≠ 201 (hors `409 already_set`) ⇒ `POST …/api/ai/lab-workspace/rotate` : la clé remise
 *     à moitié meurt.
 * Le secret ne vit que dans la fermeture de l'appel : jamais dans un signal ni un stockage.
 */

export const UID_RE = /^[a-z][a-z0-9]{1,30}$/;

/** I1.3 `GET /api/keys/` — une ligne par fournisseur à clés fixes. */
export interface KeyEntry {
  provider: string;
  display_name: string;
  credential_fields: string[];
  credential: { configured: boolean; label: string; updated_at: string | null };
  cost_month_usd: number | null;
  cost_at: string | null;
  cap_usd: number;
  credit_usd: number;
}

export interface AiService { name: string; kind: string; model: string; gpu: string }

export interface AiActivation {
  state: string;
  endpoints: Record<string, string>;
  key_id: string | null;
  updated_at: string | null;
  error_code: string | null;
  outdated: boolean;
}

/** I1.3 `GET /api/ai/` — une ligne par définition d'app connue. */
export interface AiEntry {
  app: string;
  provider: string;
  services: AiService[];
  activation: AiActivation | null;
}

/** I1.5 — réponse 200 de `POST /api/ai/<app>/key`. */
export interface ModalKey {
  app: string;
  auth_scheme: string;
  key_id: string;
  key_secret: string;
  endpoints: Record<string, string>;
}

/** Service de l'espace de travail : `chat` (I6, `lab-admin/backend/lab-ai.json`). */
export const WORKSPACE_SERVICE = 'chat';

export function workspaceModalUrl(uid: string): string {
  return `/ws/${uid}/_chat/api/modal-key`;
}

/** Liens vers les pages d'oauth-hub (I1.6), à partir de son adresse publique. */
export function hubLinks(oauthHubUrl: string, app: string): { keys: string; ai: string } {
  const base = oauthHubUrl.endsWith('/') ? oauthHubUrl : `${oauthHubUrl}/`;
  return { keys: `${base}keys`, ai: `${base}ai?app=${encodeURIComponent(app)}` };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Lignes lisibles de `GET /api/keys/` ; toute ligne mal formée est écartée. */
export function readKeys(body: unknown): KeyEntry[] {
  if (!Array.isArray(body)) return [];
  return body.filter((e): e is KeyEntry =>
    isObj(e) && typeof e['provider'] === 'string' && typeof e['display_name'] === 'string'
    && isObj(e['credential']) && typeof (e['credential'] as Record<string, unknown>)['configured'] === 'boolean');
}

/** Lignes lisibles de `GET /api/ai/`. */
export function readAi(body: unknown): AiEntry[] {
  if (!Array.isArray(body)) return [];
  return body.filter((e): e is AiEntry =>
    isObj(e) && typeof e['app'] === 'string' && Array.isArray(e['services'])
    && (e['activation'] === null || isObj(e['activation'])));
}

/** Modèle du service `chat` de l'app, lu dans `GET /api/ai/` ; `null` si inconnu. */
export function workspaceModel(entries: AiEntry[], app: string): string | null {
  const svc = entries.find(e => e.app === app)?.services.find(s => s?.name === WORKSPACE_SERVICE);
  return svc && typeof svc.model === 'string' && svc.model ? svc.model : null;
}

/** « x $ / 30 $ » ; `null` si la consommation n'est pas encore connue. */
export function costLabel(k: KeyEntry): string | null {
  if (typeof k.cost_month_usd !== 'number' || !Number.isFinite(k.cost_month_usd)) return null;
  const credit = typeof k.credit_usd === 'number' ? k.credit_usd : 30;
  return `${k.cost_month_usd.toFixed(2).replace('.', ',')} $ / ${credit} $`;
}

export type KeyOutcome =
  | { kind: 'ok'; key: ModalKey }
  | { kind: 'not_ready'; state: string | null }
  | { kind: 'budget' }
  | { kind: 'forbidden' }
  | { kind: 'failed' };

/** Lecture de la réponse de `POST /api/ai/lab-workspace/key` (I1.5). */
export function readKeyResponse(status: number, body: unknown): KeyOutcome {
  if (status === 200 && isObj(body)) {
    const ok = typeof body['key_id'] === 'string' && body['key_id']
      && typeof body['key_secret'] === 'string' && body['key_secret']
      && isObj(body['endpoints']);
    return ok ? { kind: 'ok', key: body as unknown as ModalKey } : { kind: 'failed' };
  }
  const code = isObj(body) ? body['code'] : undefined;
  if (status === 409 && code === 'not_ready') {
    const st = isObj(body) ? body['state'] : null;
    return { kind: 'not_ready', state: typeof st === 'string' ? st : null };
  }
  if (status === 409 && code === 'budget_reached') return { kind: 'budget' };
  if (status === 403) return { kind: 'forbidden' };
  return { kind: 'failed' };
}

/** Adresse `https://` du service de l'espace, sur un domaine de Modal (I6) ; `null` sinon. */
export function endpointOf(key: ModalKey, service = WORKSPACE_SERVICE): string | null {
  const raw = key.endpoints?.[service];
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (!(host.endsWith('.modal.run') || host.endsWith('.modal.direct'))) return null;
    return raw;
  } catch {
    return null;
  }
}

/** Corps de la remise à l'espace (I6) ; `null` si la clé ou le modèle ne s'y prêtent pas. */
export function handoffBody(key: ModalKey, model: string | null):
    { endpoint_url: string; key_id: string; key_secret: string; model: string } | null {
  const endpoint = endpointOf(key);
  if (!endpoint || !model) return null;
  return { endpoint_url: endpoint, key_id: key.key_id, key_secret: key.key_secret, model };
}

export type WorkspaceState = { kind: 'free' } | { kind: 'set'; keyId: string | null } | { kind: 'unreachable' };

/** Lecture de `GET …/modal-key` : `{"set": bool, "key_id": str|null}`. */
export function readWorkspace(status: number, body: unknown): WorkspaceState {
  if (status !== 200 || !isObj(body) || typeof body['set'] !== 'boolean') return { kind: 'unreachable' };
  if (!body['set']) return { kind: 'free' };
  const id = body['key_id'];
  return { kind: 'set', keyId: typeof id === 'string' ? id : null };
}

export type HandoffOutcome = { kind: 'linked'; keyId: string | null } | { kind: 'already'; keyId: string | null } | { kind: 'failed' };

/** Lecture de la réponse de `POST …/modal-key` (I6). `failed` ⇒ l'appelant fait tourner la clé. */
export function readHandoff(status: number, body: unknown): HandoffOutcome {
  const id = isObj(body) && typeof body['key_id'] === 'string' ? body['key_id'] as string : null;
  if (status === 201 && isObj(body) && body['ok'] === true) return { kind: 'linked', keyId: id };
  if (status === 409 && isObj(body) && body['error'] === 'already_set') return { kind: 'already', keyId: id };
  return { kind: 'failed' };
}

export const MESSAGES = {
  badUid: 'Votre identifiant ne permet pas d\'ouvrir un espace de travail du lab.',
  noWorkspace: 'Ouvrez d\'abord votre espace de travail (page d\'un projet, « Ouvrir l\'éditeur »), dans ce navigateur, puis réessayez.',
  alreadySet: 'Votre espace utilise déjà Modal.',
  notReady: 'L\'IA de l\'espace de travail n\'est pas encore activée pour votre compte : activez-la dans « Mes IA » (oauth-hub), puis réessayez.',
  budget: 'Crédit Modal du mois presque épuisé : la clé n\'est plus remise jusqu\'au mois prochain.',
  forbidden: 'oauth-hub refuse cette demande pour votre compte.',
  keyFailed: 'oauth-hub n\'a pas pu remettre la clé. Réessayez dans un instant.',
  noModel: 'La définition de l\'espace de travail n\'est pas encore connue d\'oauth-hub.',
  badKey: 'La clé rendue par oauth-hub n\'est pas utilisable par l\'espace (adresse inattendue) : rien n\'a été remis.',
  handoffFailed: 'L\'espace de travail a refusé la clé ; elle a été remplacée. Réessayez.',
  rotateFailed: 'L\'espace a refusé la clé, et elle n\'a pas pu être remplacée : utilisez « Changer la clé » dans « Mes IA ».',
  linked: 'Modal est relié à votre espace : choisissez-le dans Mistral Vibe.',
} as const;
