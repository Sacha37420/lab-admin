/**
 * Campagne du relais (chantier « relais-campagne », contrat v1) — logique pure, sans Angular,
 * testée par `campagne.spec.ts` (`npm run test:engine`).
 *
 * - I1 : corps de `POST /relais/campaign` (budget, spécification App Builder remise par le
 *   navigateur — D5) ; les routes sont dans `engine.client.ts`.
 * - I2 : `orchestrator.campagne` de `GET /relais`, écrit par l'orchestrateur et relayé TEL QUEL par
 *   le moteur : chaque champ est lu avec prudence (un orchestrateur ancien n'a pas la clé).
 * - `campaign_request` de `GET /relais` : la demande pas encore prise par l'orchestrateur.
 */
import { CampaignBody, CampaignSpec, Delegation, EngineError } from './engine.client';
import { HandoffKit } from './handoff.client';

// ── Bornes (I1) ───────────────────────────────────────────────────────────────

export const CAMPAIGN_BUDGET_MIN = 1;
export const CAMPAIGN_BUDGET_MAX = 40;
export const CAMPAIGN_BUDGET_DEFAULT = 15;
/** Les deux textes de la spécification ensemble, en octets UTF-8. */
export const CAMPAIGN_SPEC_TEXT_MAX = 512 * 1024;
export const CAMPAIGN_SPEC_TITLE_MAX = 200;
const SPEC_ID_MAX = 64;
const FINGERPRINT_MAX = 128;
/** I2 : tailles maximales annoncées par l'orchestrateur (au-delà, on tronque à l'affichage). */
const TACHES_MAX = 40;
const ABSORBEES_MAX = 30;
const TITRE_MAX = 160;
const RAISON_MAX = 200;

// ── I2 : formes ───────────────────────────────────────────────────────────────

export type CampagneStatut =
  | 'preparation' | 'fusion' | 'inventaire' | 'travail' | 'finale' | 'pr'
  | 'finie' | 'rien_a_faire' | 'annulee' | 'echec';
export type CampagneArret = 'annuler' | 'terminer';

export interface CampagneAbsorbee {
  numero: number | null;
  titre: string;
  url: string | null;
  statut: 'absorbee' | 'conflit' | 'ecartee' | string;
}
export interface CampagneTache {
  n: number | null;
  titre: string;
  origine: string;
  statut: 'a_faire' | 'en_cours' | 'faite' | 'echec' | 'non_commencee' | string;
}
export interface Campagne {
  id: string;
  app: string;
  budget: number;
  sessions: number;
  statut: CampagneStatut | string;
  terminal: boolean;
  depuis: string;
  maj: string;
  branche: string;
  spec: boolean;
  arret_demande: CampagneArret | null;
  absorbees: CampagneAbsorbee[];
  taches: CampagneTache[];
  tests: string;
  essai_url: string | null;
  pr_url: string | null;
  raison: string | null;
}

/** `campaign_request` de `GET /relais` (sans les textes de la spécification). */
export interface CampaignRequest { app: string; budget: number | null; by: string; at: string; spec: boolean; }

/** Ce que l'onglet tire de `GET /relais` pour la campagne. */
export interface CampaignView {
  request: CampaignRequest | null;
  campagne: Campagne | null;
  /** L'orchestrateur publie-t-il la clé `campagne` (I2) ? `false` : orchestrateur ancien ou arrêté. */
  supported: boolean;
}

const TERMINAL: ReadonlySet<string> = new Set(['finie', 'rien_a_faire', 'annulee', 'echec']);

function isObj(v: unknown): v is Record<string, unknown> { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function text(v: unknown): string { return typeof v === 'string' ? v : ''; }
function strOrNull(v: unknown): string | null { return typeof v === 'string' && v !== '' ? v : null; }
function count(v: unknown): number { return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0; }
function intOrNull(v: unknown): number | null { return typeof v === 'number' && Number.isInteger(v) ? v : null; }
function clip(s: string, max: number): string { const a = Array.from(s); return a.length > max ? a.slice(0, max).join('') : s; }

function absorbee(v: unknown): CampagneAbsorbee | null {
  if (!isObj(v)) return null;
  return { numero: intOrNull(v['numero']), titre: clip(text(v['titre']), TITRE_MAX), url: strOrNull(v['url']), statut: text(v['statut']) };
}
function tache(v: unknown): CampagneTache | null {
  if (!isObj(v)) return null;
  return { n: intOrNull(v['n']), titre: clip(text(v['titre']), TITRE_MAX), origine: text(v['origine']), statut: text(v['statut']) };
}
function list<T>(v: unknown, f: (x: unknown) => T | null, max: number): T[] {
  return Array.isArray(v) ? v.map(f).filter((x): x is T => x !== null).slice(0, max) : [];
}

/**
 * `orchestrator.campagne` (I2). `null` (ou tout ce qui n'est pas un objet) ⇒ `null`. `terminal`
 * fait foi s'il est un booléen ; sinon il est déduit du statut (un statut inconnu n'est pas
 * terminal : la campagne est tenue pour en cours, on ne propose pas d'en relancer une).
 */
export function toCampagne(raw: unknown): Campagne | null {
  if (!isObj(raw)) return null;
  const statut = text(raw['statut']);
  const arret = raw['arret_demande'];
  const raison = strOrNull(raw['raison']);
  return {
    id: text(raw['id']),
    app: text(raw['app']),
    budget: count(raw['budget']),
    sessions: count(raw['sessions']),
    statut,
    terminal: typeof raw['terminal'] === 'boolean' ? raw['terminal'] : TERMINAL.has(statut),
    depuis: text(raw['depuis']),
    maj: text(raw['maj']),
    branche: text(raw['branche']),
    spec: raw['spec'] === true,
    arret_demande: arret === 'annuler' || arret === 'terminer' ? arret : null,
    absorbees: list(raw['absorbees'], absorbee, ABSORBEES_MAX),
    taches: list(raw['taches'], tache, TACHES_MAX),
    tests: text(raw['tests']),
    essai_url: strOrNull(raw['essai_url']),
    pr_url: strOrNull(raw['pr_url']),
    raison: raison === null ? null : clip(raison, RAISON_MAX),
  };
}

/** `campaign_request` ; sans `app` lisible ⇒ `null`. */
export function toCampaignRequest(raw: unknown): CampaignRequest | null {
  if (!isObj(raw) || !text(raw['app'])) return null;
  const b = raw['budget'];
  return {
    app: text(raw['app']),
    budget: typeof b === 'number' && Number.isInteger(b) && b > 0 ? b : null,
    by: text(raw['by']),
    at: text(raw['at']),
    spec: raw['spec'] === true,
  };
}

/** Lit la réponse brute de `GET /relais` (I1) ; n'échoue jamais. */
export function readCampaign(relais: unknown): CampaignView {
  const o = isObj(relais) ? relais : {};
  const orch = o['orchestrator'];
  return {
    request: toCampaignRequest(o['campaign_request']),
    campagne: isObj(orch) ? toCampagne(orch['campagne']) : null,
    supported: isObj(orch) && 'campagne' in orch,
  };
}

/** Une campagne est demandée ou tourne : on ne peut pas en lancer une autre (I1, 409). */
export function campaignBusy(v: Pick<CampaignView, 'request' | 'campagne'>): boolean {
  return v.request !== null || (v.campagne !== null && !v.campagne.terminal);
}

// ── Libellés ─────────────────────────────────────────────────────────────────

export type Tone = '' | 'ok' | 'warn' | 'ko';
export interface Labelled { label: string; tone: Tone; }

const STATUT_TEXT: Record<CampagneStatut, Labelled> = {
  preparation: { label: 'préparation (espace et branche)', tone: '' },
  fusion: { label: 'fusion des PR en attente', tone: '' },
  inventaire: { label: 'inventaire de ce qui reste à faire', tone: '' },
  travail: { label: 'réalisation des tâches', tone: '' },
  finale: { label: 'phase finale (tests et essai)', tone: '' },
  pr: { label: 'ouverture de la PR', tone: '' },
  finie: { label: 'terminée : PR ouverte, à fusionner', tone: 'ok' },
  rien_a_faire: { label: 'terminée : rien à faire', tone: '' },
  annulee: { label: 'annulée', tone: 'warn' },
  echec: { label: 'en échec', tone: 'ko' },
};
const ABSORBEE_TEXT: Record<string, Labelled> = {
  absorbee: { label: 'absorbée', tone: 'ok' },
  conflit: { label: 'conflit, laissée ouverte', tone: 'warn' },
  ecartee: { label: 'écartée (tests rouges), laissée ouverte', tone: 'ko' },
};
const TACHE_TEXT: Record<string, Labelled> = {
  a_faire: { label: 'à faire', tone: '' },
  en_cours: { label: 'en cours', tone: '' },
  faite: { label: 'faite', tone: 'ok' },
  echec: { label: 'en échec (annulée)', tone: 'ko' },
  non_commencee: { label: 'non commencée', tone: 'warn' },
};

function known(table: Record<string, Labelled>, v: string): Labelled {
  return Object.prototype.hasOwnProperty.call(table, v) ? table[v] : { label: v || 'inconnu', tone: 'warn' };
}
/** Statut d'une campagne (I2) ; une valeur inconnue est affichée telle quelle. */
export function campagneStatutLabel(statut: string): Labelled { return known(STATUT_TEXT, statut); }
export function absorbeeLabel(statut: string): Labelled { return known(ABSORBEE_TEXT, statut); }
export function tacheLabel(statut: string): Labelled { return known(TACHE_TEXT, statut); }

/** `taches[].origine` (I2). */
export function origineLabel(origine: string): string {
  if (origine === 'cahier') return 'cahier des charges';
  if (origine === 'spec') return 'spécification App Builder';
  if (origine === 'autre') return 'autre';
  const m = /^(feuille|todo|pr):(.+)$/.exec(origine);
  if (m) {
    if (m[1] === 'feuille') return `feuille de route, lot ${m[2]}`;
    if (m[1] === 'todo') return m[2];
    return `correction de la PR n° ${m[2]}`;
  }
  return origine || 'origine inconnue';
}

export function arretLabel(arret: CampagneArret | null): string {
  if (arret === 'annuler') return 'Annulation demandée : la session en cours est arrêtée, rien ne sera poussé.';
  if (arret === 'terminer') return 'Fin demandée : la session en cours va à son terme, puis tests, essai et PR avec ce qui est fait.';
  return '';
}

/** « 3 faites, 1 en échec, 2 non commencées » (résumé d'une campagne terminée). */
export function tachesSummary(taches: readonly CampagneTache[]): string {
  if (!taches.length) return 'aucune tâche';
  const n = (s: string) => taches.filter(t => t.statut === s).length;
  const parts: string[] = [];
  const add = (k: number, one: string, many: string) => { if (k) parts.push(`${k} ${k > 1 ? many : one}`); };
  add(n('faite'), 'faite', 'faites');
  add(n('echec'), 'en échec', 'en échec');
  add(n('non_commencee'), 'non commencée', 'non commencées');
  const other = taches.length - n('faite') - n('echec') - n('non_commencee');
  add(other, 'à faire ou en cours', 'à faire ou en cours');
  return parts.join(', ');
}

// ── Lancement (I1) ───────────────────────────────────────────────────────────

export type BudgetCheck = { ok: true; value: number } | { ok: false; message: string };
const BUDGET_MESSAGE = `Budget : un entier de ${CAMPAIGN_BUDGET_MIN} à ${CAMPAIGN_BUDGET_MAX} sessions.`;

/** Valeur du champ « budget » (nombre ou texte saisi). `null`/`undefined` ⇒ défaut (15). */
export function checkBudget(v: unknown): BudgetCheck {
  if (v === null || v === undefined) return { ok: true, value: CAMPAIGN_BUDGET_DEFAULT };
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= CAMPAIGN_BUDGET_MIN && n <= CAMPAIGN_BUDGET_MAX
    ? { ok: true, value: n } : { ok: false, message: BUDGET_MESSAGE };
}

function utf8Bytes(s: string): number { return new TextEncoder().encode(s).length; }

export type SpecCheck = { ok: true; spec: CampaignSpec } | { ok: false; message: string };

/**
 * Les cinq clés d'I1 tirées du kit de remise d'App Builder : `spec_id` = `spec.id` (en texte),
 * `fingerprint` = `spec.fingerprint` (`""` si App Builder n'en rend pas), `title` = `spec.name`,
 * les deux textes = `seed`. Trop grande (512 Kio) ⇒ refusée ici plutôt qu'au moteur.
 */
export function specFromKit(k: HandoffKit): SpecCheck {
  const spec: CampaignSpec = {
    spec_id: String(k.spec.id),
    fingerprint: k.spec.fingerprint ?? '',
    title: clip(k.spec.name, CAMPAIGN_SPEC_TITLE_MAX),
    cahier_des_charges_md: k.seed.cahier_des_charges_md,
    lots_md: k.seed.lots_md,
  };
  if (spec.spec_id.length > SPEC_ID_MAX || spec.fingerprint.length > FINGERPRINT_MAX) {
    return { ok: false, message: 'Spécification illisible (identifiant ou empreinte hors format).' };
  }
  const size = utf8Bytes(spec.cahier_des_charges_md) + utf8Bytes(spec.lots_md);
  if (size > CAMPAIGN_SPEC_TEXT_MAX) {
    return { ok: false, message: `Spécification trop grande pour une campagne (${Math.ceil(size / 1024)} Kio, 512 Kio au plus).` };
  }
  return { ok: true, spec };
}

/** Corps EXACT de `POST /relais/campaign` : `spec` toujours présent (`null` sans spécification). */
export function campaignBody(app: string, budget: number, spec: CampaignSpec | null): CampaignBody {
  return { app, budget, spec: spec ?? null };
}

/** Apps déléguées au relais (`uid` = `GET /relais` → `workspace.uid`), triées. */
export function relaisApps(delegations: readonly Delegation[], uid: string): string[] {
  if (!uid) return [];
  return [...new Set(delegations.filter(d => d.delegate === uid).map(d => d.app))].sort((a, b) => a.localeCompare(b));
}

/**
 * Erreur d'une route d'I1, affichée avec son `detail`. Un moteur antérieur au chantier ne
 * connaît pas la route : 404 sans corps JSON, que le client prend pour « moteur injoignable ».
 */
export function campaignErrorText(e: EngineError): string {
  if (e.code === 'no_engine' && e.status === 404) {
    return 'Le moteur en service ne connaît pas encore les campagnes : il doit être mis à jour.';
  }
  return e.detail || 'Erreur du moteur.';
}

/** État du déploiement automatique de l'app (`GET /projects/<app>` → `auto_deploy`). */
export function autoDeployText(a: { enabled: boolean; available: boolean } | null | undefined): Labelled {
  if (!a) return { label: 'état inconnu', tone: 'warn' };
  if (a.enabled) return { label: 'actif : après votre fusion, la nouvelle version est déployée et vérifiée', tone: 'ok' };
  return { label: 'inactif : après votre fusion, il faudra déployer depuis la page du projet', tone: 'warn' };
}

/** Lien d'essai (`/dev-relais`) cliquable seulement s'il est sur l'origine du lab. */
export function isEssaiUrl(url: unknown, origin: string): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === origin;
  } catch {
    return false;
  }
}
