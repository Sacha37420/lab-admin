/**
 * Client de l'API web du moteur du lab (`/mcp/api`, contrat multi-dev I5).
 *
 * SEUL endroit de lab-admin qui connaît les routes et les formes du moteur.
 * Description faisant foi : `lab-mcp/API.md` — chaque type ci-dessous en est la
 * transcription, section par section. Une forme qui bouge côté moteur se
 * corrige ici et nulle part ailleurs.
 *
 * Fichier SANS dépendance à Angular (rxjs seulement) : `EngineClient` reçoit
 * son transport HTTP, ce qui permet de le tester sous Node avec des réponses
 * conformes à API.md (`engine.client.spec.ts`, `npm run test:engine`).
 * Le service injectable est `engine.service.ts`.
 */
import { Observable, exhaustMap, takeWhile, timer } from 'rxjs';

// ── §2 Erreurs ────────────────────────────────────────────────────────────────

/** Codes de `error` (API.md §2). */
export type EngineErrorCode =
  | 'unauthorized' | 'forbidden' | 'not_initialized' | 'not_found' | 'invalid'
  | 'name_refused' | 'github_not_linked' | 'github_scope' | 'busy' | 'job_exists'
  | 'queue_full' | 'workspace_limit' | 'sql_error' | 'sql_timeout' | 'upstream'
  | 'unavailable' | 'failed'
  // I9 (contrat v7)
  | 'pg_trust_enabled' | 'pgadmin_limit'
  // I10 (contrat v9)
  | 'smtp_in_use' | 'smtp_error' | 'rate_limited'
  // lecture d'une variable d'environnement gérée par le lab
  | 'managed_key'
  // adresse d'essai (chantier essai-dev, I2)
  | 'no_workspace'
  // nuits (chantier automatisation-ui, I5 v2)
  | 'paused' | 'auto_unavailable' | 'demande_en_cours'
  // campagne du relais (chantier relais-campagne, I1 v1)
  | 'conflict';

/**
 * Erreur normalisée. `code` vaut un `EngineErrorCode`, ou l'un des deux codes
 * PROPRES À CE CLIENT (jamais rendus par le moteur) :
 *  - `no_engine` : pas de réponse JSON du moteur (réseau coupé, moteur non
 *    déployé — Caddy répond alors sa page 404 —, 502/504 du proxy) ;
 *  - `unexpected` : réponse d'erreur JSON sans champ `error` reconnaissable.
 */
export interface EngineError {
  status: number;
  code: EngineErrorCode | 'no_engine' | 'unexpected';
  /** Phrase affichable telle quelle. */
  detail: string;
  reasons: string[];
  /** `github_not_linked` / `github_scope`. */
  connectUrl: string | null;
  /** `job_exists`. */
  jobId: string | null;
  /** `sql_error`. */
  sqlstate: string | null;
  /** `upstream`. */
  service: string | null;
  /** `smtp_in_use` : les projets auxquels le profil est rattaché. */
  projects: string[];
  /** `workspace_limit`. */
  open: number | null;
  max: number | null;
  /** `invalid` : le champ refusé (`field`, I5 du chantier automatisation-ui), `null` sinon. */
  field: string | null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Normalise ce que le transport a levé (forme `HttpErrorResponse` : `{status, error}`). */
export function toEngineError(err: unknown): EngineError {
  const e = (err ?? {}) as { status?: unknown; error?: unknown };
  const status = typeof e.status === 'number' ? e.status : 0;
  const body = (e.error !== null && typeof e.error === 'object' ? e.error : {}) as Record<string, unknown>;
  const code = str(body['error']);
  const base = {
    status,
    reasons: Array.isArray(body['reasons']) ? body['reasons'].filter((r): r is string => typeof r === 'string') : [],
    projects: Array.isArray(body['projects']) ? body['projects'].filter((r): r is string => typeof r === 'string') : [],
    connectUrl: str(body['connect_url']),
    jobId: str(body['job_id']),
    sqlstate: str(body['sqlstate']),
    service: str(body['service']),
    open: num(body['open']),
    max: num(body['max']),
    field: str(body['field']),
  };
  if (code) {
    return { ...base, code: code as EngineErrorCode, detail: str(body['detail']) ?? `Erreur du moteur (${code}).` };
  }
  if (status === 0 || status === 404 || status === 502 || status === 503 || status === 504) {
    return {
      ...base, code: 'no_engine',
      detail: 'Le moteur du lab ne répond pas. Réessayez dans un instant ; si cela persiste, prévenez l\'administrateur.',
    };
  }
  return { ...base, code: 'unexpected', detail: `Réponse inattendue du moteur (HTTP ${status}).` };
}

// ── §3.1 Identité ─────────────────────────────────────────────────────────────

/** `workspace` de `GET /me`, `GET /devs` et de la réponse d'ouverture (§3.6). */
export interface WorkspaceInfo {
  open: boolean;
  /**
   * Chantier claude-code-app-builder, I1 (v2) : présent quand `open` vaut `true`.
   * ABSENT (moteur antérieur) ⇒ lu comme `projet` — passer par `workspaceMode()`.
   */
  mode?: WorkspaceMode;
  /** Le projet ouvert ; `null` en `conception`. */
  app?: string | null;
  /** En `conception` seulement : la spécification d'App Builder (une étiquette, jamais vérifiée par le moteur). */
  spec_id?: number;
  opened_by?: string;
  opened_at?: string;
  last_activity?: string;
  github_token?: boolean;
  git_identity?: boolean;
}

/** I1 (v2) : ce sur quoi l'espace est ouvert. */
export type WorkspaceMode = 'projet' | 'conception';

/**
 * Mode d'un objet `workspace` (`GET /me`, `GET /devs`, réponse d'ouverture).
 * `null` : espace fermé (ou objet absent). Un `mode` absent ou inconnu se lit
 * `projet` (I4) ; `conception` exige en plus un `spec_id` entier ≥ 1, sans
 * quoi on ne saurait ni l'afficher ni le rouvrir — lu `projet` aussi.
 */
export function workspaceMode(ws: WorkspaceInfo | null | undefined): WorkspaceMode | null {
  if (!ws || ws.open !== true) return null;
  if (ws.mode === 'conception' && isSpecId(ws.spec_id)) return 'conception';
  return 'projet';
}

/** Identifiant de spécification acceptable par I1 : entier ≥ 1 (jamais un booléen ni une chaîne). */
export function isSpecId(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
}

/** « Conception (spec n° 12) » — le libellé d'I4, un seul endroit. */
export function conceptionLabel(specId: number): string {
  return `Conception (spec n° ${specId})`;
}

export interface RemainingStep {
  step: 'init' | 'link_github' | string;
  detail: string;
  url?: string;
}

export interface GithubLink {
  account?: string;
  scope?: string;
  connect_url?: string;
  error?: string;
}

export interface DatabaseInfo {
  host: string;
  name: string;
  user: string;
  /** Présent dans le détail d'un projet seulement. */
  schema?: string;
}

export interface Me {
  username: string;
  uid: string | null;
  is_superuser: boolean;
  eligible: boolean;
  ineligible_reason: null | 'invalid_uid' | 'not_in_developers';
  initialized: boolean;
  github_linked: boolean | null;
  github: GithubLink | null;
  database: DatabaseInfo | null;
  mcp_url: string;
  oauth_hub_url: string;
  workspace: WorkspaceInfo | null;
  /** I9 (v7). Absent tant que le moteur en service ne le rend pas. */
  pgadmin?: { open: boolean } | null;
  scope_app: string | null;
  viewed_as: string | null;
  remaining: RemainingStep[];
}

export interface InitStep { name: string; done: boolean; detail: string; }
export interface MeInit extends Me { steps: InitStep[]; }

export interface Group { name: string; label: string; }
export interface DevSummary { uid: string; is_superuser: boolean; projects: number; workspace: WorkspaceInfo; }

/** Les quatre profils d'I6 (API.md §3.1). */
export type Profile = 'superuser' | 'dev' | 'admin_only' | 'none';

export function profileOf(me: Pick<Me, 'is_superuser' | 'eligible'>, isAdmin: boolean): Profile {
  if (me.is_superuser) return 'superuser';
  if (me.eligible) return 'dev';
  return isAdmin ? 'admin_only' : 'none';
}

// ── §3.2 Projets ──────────────────────────────────────────────────────────────

export type ProjectState = 'running' | 'partial' | 'stopped' | 'never_deployed' | 'unknown';
export type TestVerdict = 'ok' | 'ko' | 'absent' | 'non-lancé';
export interface DeployTests { backend: TestVerdict; cloisonnement: TestVerdict; }

/** Écart avec GitHub (contrat I5 v8). Vient d'un cache du moteur. */
export type GithubStatus = 'up_to_date' | 'behind' | 'not_deployed' | 'unknown' | 'unreachable' | 'no_repo';
export interface GithubGap {
  status: GithubStatus;
  head: string | null;
  behind: number | null;
  checked_at: string | null;
}

/** Nature d'un projet (I5 v10) : app déployée (`deploiement/`) ou service du cadriciel (racine). */
export type ProjectKind = 'application' | 'outil';

/** Chantier « relais », I3 (v1). */
export type ProjectAccess = 'owner' | 'delegate' | 'superuser';

export type CloisonnementVerdict = TestVerdict;
export interface CloisonnementCase { title: string; status: string; }
/** Dernier lancement du test de cloisonnement connu du moteur, quelle qu'en soit l'origine. */
export interface CloisonnementResult { verdict: CloisonnementVerdict; at: string | null; cases?: CloisonnementCase[] | null; }

export interface Project {
  /** L'app figure dans la vitrine publique. Absent tant que le moteur ne le rend pas. */
  showcased?: boolean;
  /** Sa description de vitrine. */
  description?: string | null;
  /** Dernier verdict de cloisonnement. Absent tant que le moteur ne le rend pas. */
  tests?: { cloisonnement?: CloisonnementResult | null } | null;
  /** Absent tant que le moteur en service ne le rend pas : la liste reste alors d'un seul tenant. */
  kind?: ProjectKind;
  /** Absent tant que le moteur en service ne le rend pas : à tolérer (« — »). */
  github?: GithubGap | null;
  /**
   * Chantier « relais », I3 (v1) : à quel titre l'appelant voit ce projet. Absent tant que le
   * moteur en service ne le rend pas.
   */
  access?: ProjectAccess;
  name: string;
  owner: string;
  repo_url: string | null;
  urls: { app: string | null; api: string | null };
  ports: { backend: number | null; frontend: number | null };
  state: ProjectState;
  deployed: { sha: string; at: string; tests: DeployTests | null } | null;
  workspace: { open: boolean };
}

export interface ServiceState {
  service: string;
  state: string;
  health: '' | 'healthy' | 'unhealthy' | 'starting';
  image: string;
}

/**
 * `smtp` du détail d'un projet (I10). `stale: true` = le profil a été modifié
 * depuis sa dernière application à ce projet. Champ facultatif ici : un moteur
 * qui ne le rend pas encore ne doit rien casser.
 */
export interface ProjectSmtp { profile: string | null; label: string | null; stale?: boolean; }

/**
 * Le profil rattaché est-il en retard sur sa définition ? Le moteur fait foi
 * dès qu'il rend `stale` ; `remembered` (ce que cette session a appris d'un
 * `stale_projects`) ne sert que de repli quand le champ est absent.
 */
export function smtpIsStale(smtp: ProjectSmtp | null | undefined, remembered: boolean): boolean {
  if (!smtp?.profile) return false;
  return typeof smtp.stale === 'boolean' ? smtp.stale : remembered;
}

export interface ProjectDetail extends Project {
  /** I10 (v9). Absent tant que le moteur en service ne le rend pas. */
  smtp?: ProjectSmtp | null;
  services: ServiceState[];
  database: DatabaseInfo;
  auto_deploy: { enabled: boolean; available: boolean };
  mcp_url: string;
}

export type ProjectType = 'django' | 'django-angular' | 'angular';
/**
 * Graine de création (chantier app-builder-lab, I2) : les lots métier de la
 * feuille de route et le cahier des charges, écrits par le moteur dans le
 * premier commit du projet. Deux clés, toutes deux obligatoires ; c'est le
 * moteur qui valide le contenu.
 */
export interface ProjectSeed {
  lots_md: string;
  cahier_des_charges_md: string;
}
export interface NewProject {
  name: string;
  type: ProjectType;
  visibility: 'private' | 'public';
  required_groups: string[];
  /** Facultatif (I2). Absent : création strictement comme avant. */
  seed?: ProjectSeed;
}
export interface NameCheck { ok: boolean; reasons: string[]; }

// ── §3.3 – §3.6 ───────────────────────────────────────────────────────────────

export type JobKind = 'create' | 'deploy' | 'tests' | 'tests_all' | 'preview' | 'modules';
export type JobState = 'queued' | 'running' | 'succeeded' | 'failed';
export interface JobTicket { job_id: string; kind: JobKind; app: string; state: JobState; jobs_ahead: number; }

export interface Commit { sha: string; message: string; author: string; date: string; deployed: boolean; }
export interface Commits { app: string; repository: string; branch: string; commits: Commit[]; }

export interface Logs { app: string; service: string | null; tail: number; truncated: boolean; lines: string[]; }

/**
 * Une variable telle que la liste la rend : son NOM, jamais sa valeur.
 * `has_value` manque dans l'ancienne forme du moteur (qui rendait `value`) :
 * `envRows()` la jette sans la regarder, et ce type ne déclare volontairement
 * aucun champ `value` — une valeur ne s'obtient qu'à la demande, par `envGet`.
 */
export interface EnvVar { key: string; managed: boolean; has_value?: boolean; }

/** Ligne d'affichage. `hasValue` : null = le moteur ne le dit pas (ancienne forme). */
export interface EnvRow { key: string; managed: boolean; hasValue: boolean | null; }

/**
 * Lignes à afficher à partir de la réponse de `GET …/env`, QUELLE QUE SOIT sa
 * forme : seuls `key`, `managed` et `has_value` sont repris. Une valeur
 * présente dans la réponse (ancienne forme du moteur) n'atteint ni l'écran ni
 * l'état de la page.
 */
export function envRows(variables: unknown): EnvRow[] {
  if (!Array.isArray(variables)) return [];
  const rows: EnvRow[] = [];
  for (const v of variables) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    if (typeof o['key'] !== 'string' || !o['key']) continue;
    rows.push({ key: o['key'], managed: o['managed'] === true, hasValue: typeof o['has_value'] === 'boolean' ? o['has_value'] : null });
  }
  return rows;
}

export type SqlCell = string | number | boolean | null | object;
export interface SqlResult {
  columns: string[];
  rows: SqlCell[][];
  truncated: boolean;
  row_count: number;
  status: string;
  database: string;
  role: string;
  schema: string;
}

export interface TicketRequest { title: string; body: string; scope: 'app' | 'lab'; }
export interface Ticket { repository: string; number: number; url: string; }
export interface AutoDeploy { app: string; enabled: boolean; available: boolean; }

/**
 * Ce qu'on ouvre dans l'espace (contrat espace-chat I3 ; claude-code-app-builder v3, I1/I6).
 * Absent côté moteur ⇒ `editor`. `conversation` : VS Code en disposition « conversation »
 * (Claude, extension officielle d'Anthropic). `chat-claude` n'existe plus (le moteur rend 400).
 */
export type WorkspaceTarget = 'editor' | 'conversation' | 'chat-vibe';

export interface WorkspaceOpened {
  url: string;
  /** La cible retenue par le moteur (I3) ; absente d'un moteur antérieur. */
  target?: WorkspaceTarget;
  uid: string;
  app: string;
  reused: boolean;
  ticket_expires_in: number;
  workspace: WorkspaceInfo;
}

/** `POST /design/workspace` (claude-code-app-builder, I1 v3). */
export interface DesignOpened {
  url: string;
  target?: 'conversation';
  workspace: WorkspaceInfo;
}

// ── I9 (contrat v7) : mot de passe de la base, pgAdmin par dev ───────────────

/**
 * `GET /me/database-password`. SECRET : ne vit que dans la mémoire du composant
 * qui l'affiche, le temps de l'affichage — jamais dans le stockage du
 * navigateur, une URL, un journal ou un état partagé.
 */
export interface DatabasePassword {
  database: { host: string; name: string; user: string };
  gis: { host: string; name: string; user: string } | null;
  password: string;
  gis_password: string | null;
}

export interface PgadminServer { name: string; host: string; database: string; user: string; }
export interface PgadminOpened { url: string; servers: PgadminServer[]; }

// ── I10 (contrat v9) : profils SMTP du développeur ───────────────────────────

export type SmtpSecurity = 'starttls' | 'ssl' | 'none';

/** Un profil tel que le moteur le rend : JAMAIS de mot de passe, seulement `has_password`. */
export interface SmtpProfile {
  id: string;
  label: string;
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string;
  from_email: string;
  has_password: boolean;
  projects: string[];
  /** Réponse de `PUT /me/smtp/<id>` seulement : projets qui tournent encore avec l'ancienne version. */
  stale_projects?: string[];
}

/**
 * Corps de création / modification. `password` est EN ÉCRITURE SEULE : il part
 * du formulaire vers le moteur et n'en revient jamais. En modification, la clé
 * absente veut dire « inchangé ».
 */
export interface SmtpInput {
  label: string;
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string;
  from_email: string;
  password?: string;
}

export interface SmtpAttach { app: string; profile: string | null; applied: boolean; }

/** Port habituel de chaque mode — sert à préremplir, jamais à imposer. */
export const SMTP_DEFAULT_PORT: Record<SmtpSecurity, number> = { starttls: 587, ssl: 465, none: 25 };

/**
 * Corps envoyé au moteur à partir du formulaire.
 *  - `security: "none"` : identifiant et mot de passe partent VIDES (le moteur
 *    refuse des identifiants en clair sur le réseau) ;
 *  - sinon, mot de passe vide = clé absente (création sans mot de passe, ou
 *    modification « inchangé ») ;
 *  - le mot de passe n'est ni rogné ni transformé.
 */
export function smtpBody(form: SmtpInput): SmtpInput {
  const body: SmtpInput = {
    label: form.label.trim(), host: form.host.trim(), port: Number(form.port),
    security: form.security, username: form.username.trim(), from_email: form.from_email.trim(),
  };
  if (form.security === 'none') {
    body.username = '';
    body.password = '';
  } else if (form.password) {
    body.password = form.password;
  }
  return body;
}

/** Contrôle de saisie avant envoi ; le moteur fait foi. Rend la liste des défauts, en clair. */
export function smtpProblems(form: SmtpInput): string[] {
  const out: string[] = [];
  if (!form.label.trim()) out.push('Donnez un nom à ce profil.');
  if (!form.host.trim() || /\s/.test(form.host.trim())) out.push("Indiquez l'adresse du serveur (par exemple smtp.exemple.fr).");
  const port = Number(form.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) out.push('Le port est un nombre entre 1 et 65535.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.from_email.trim())) out.push("Indiquez l'adresse d'expéditeur (celle qui apparaîtra dans les emails).");
  // Le moteur refuse identifiant et mot de passe hors ASCII imprimable (API.md §3.8) et le
  // formulaire efface alors le mot de passe : on le dit avant l'envoi. Sans sécurité, ils ne partent pas.
  if (form.security !== 'none') {
    if (!/^[\x20-\x7e]*$/.test(form.username.trim())) out.push("L'identifiant ne peut contenir ni accent ni caractère spécial hors ASCII.");
    if (!/^[\x20-\x7e]*$/.test(form.password ?? '')) out.push('Le mot de passe ne peut contenir ni accent ni caractère spécial hors ASCII.');
  }
  return out;
}

// ── Adresse d'essai (chantier essai-dev, contrat v1, I2) ─────────────────────

/** `absent` : jamais construit ou démonté · `degraded` : au moins un service ne tourne pas. */
export type PreviewState = 'absent' | 'running' | 'degraded' | 'stopped';
export interface PreviewService { service: string; state: 'running' | 'starting' | 'exited' | 'unhealthy' | string; }

/**
 * L'objet « essai » (I2), le même sur les trois routes et dans le résultat du
 * job. L'adresse appartient au PROPRIÉTAIRE du projet et ne montre qu'un projet
 * à la fois : `current` dit si c'est celui qu'on a demandé ; sinon `app` nomme
 * celui qu'elle montre (ou vaut `null` : elle ne montre rien).
 */
export interface Preview {
  state: PreviewState | string;
  current: boolean;
  app: string | null;
  /** `null` pour une app sans frontend. */
  url: string | null;
  /** `null` pour une app sans backend. */
  api_url: string | null;
  groups: string[];
  built_at: string | null;
  /** `built_at` + durée de vie ; `null` si `state` vaut `absent`. */
  expires_at: string | null;
  services: PreviewService[];
}

export interface PreviewStopped { app: string; stopped: boolean; }

function dateStr(v: unknown): string | null {
  return typeof v === 'string' && v !== '' && !Number.isNaN(Date.parse(v)) ? v : null;
}

/**
 * L'objet essai tel que la page l'affiche : SEULS les champs du contrat sont
 * repris, chacun au type attendu. Une réponse abîmée donne un essai `absent`
 * et jamais une exception ; `current` ne vaut `true` que sur un `true` exact
 * (une adresse n'est jamais présentée comme celle de ce projet par défaut).
 */
export function toPreview(raw: unknown): Preview {
  const o = (raw !== null && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const services: PreviewService[] = [];
  if (Array.isArray(o['services'])) {
    for (const s of o['services']) {
      if (!s || typeof s !== 'object') continue;
      const name = str((s as Record<string, unknown>)['service']);
      if (name) services.push({ service: name, state: str((s as Record<string, unknown>)['state']) ?? 'inconnu' });
    }
  }
  return {
    state: str(o['state']) ?? 'absent',
    current: o['current'] === true,
    app: str(o['app']),
    url: str(o['url']),
    api_url: str(o['api_url']),
    groups: Array.isArray(o['groups']) ? o['groups'].filter((g): g is string => typeof g === 'string' && g !== '') : [],
    built_at: dateStr(o['built_at']),
    expires_at: dateStr(o['expires_at']),
    services,
  };
}

/** L'adresse montre-t-elle un AUTRE projet du même propriétaire ? Rend son nom, sinon `null`. */
export function previewOtherApp(p: Preview): string | null {
  return !p.current && p.app && p.state !== 'absent' ? p.app : null;
}

/** L'adresse montre-t-elle ce projet (construit, quel que soit l'état de ses services) ? */
export function previewShowsThis(p: Preview): boolean {
  return p.current && p.state !== 'absent';
}

export function previewStateLabel(state: string): { label: string; tone: '' | 'ok' | 'warn' | 'ko' } {
  switch (state) {
    case 'running': return { label: 'en service', tone: 'ok' };
    case 'degraded': return { label: 'dégradé', tone: 'warn' };
    case 'stopped': return { label: 'arrêté', tone: 'ko' };
    case 'absent': return { label: 'aucun essai', tone: '' };
    default: return { label: state, tone: 'warn' };
  }
}

export function previewServiceTone(state: string): 'ok' | 'warn' | 'ko' {
  return state === 'running' ? 'ok' : state === 'starting' ? 'warn' : 'ko';
}

/**
 * Pourquoi le bloc n'a rien à proposer, quand ce n'est pas une panne :
 *  - `no_domain` : `503 unavailable` — le lab n'a pas de nom de domaine (pas
 *    d'essai en HTTP local) ou, depuis le contrat v2, le script d'essai n'y
 *    est pas installé : dans les deux cas, pas d'essai sur ce lab ;
 *  - `not_served` : `404` sur une route d'essai d'un projet QUI EXISTE (sa page
 *    est chargée) — le moteur en service ne connaît pas encore ces routes, que
 *    le 404 vienne de lui (`not_found`) ou du proxy (`no_engine`).
 * `null` : une vraie erreur, à afficher.
 */
export function previewUnavailable(e: EngineError): 'no_domain' | 'not_served' | null {
  if (e.code === 'unavailable') return 'no_domain';
  if (e.status === 404) return 'not_served';
  return null;
}

export const PREVIEW_UNAVAILABLE_TEXT: Record<'no_domain' | 'not_served', string> = {
  no_domain: "Pas d'adresse d'essai sur ce lab pour l'instant (lab sans nom de domaine, ou fonction pas encore installée).",
  not_served: "L'adresse d'essai n'est pas encore disponible sur ce lab.",
};

/**
 * Phrase d'un refus de construire ou d'arrêter. `no_workspace` : on dit quoi
 * faire ; `busy` (v2, `423` sur l'arrêt) : le lab est occupé, on réessaie.
 */
export function previewErrorText(e: EngineError): string {
  if (e.code === 'busy') {
    return "Le lab est occupé (un déploiement est en cours, ou un essai est en construction) : rien n'a été arrêté. Réessayez dans un instant.";
  }
  if (e.code === 'no_workspace') {
    return "Ce projet n'a pas encore de dossier de travail : ouvrez d'abord son espace (« Ouvrir dans VS Code », plus haut), puis construisez l'essai.";
  }
  return e.detail;
}

/**
 * Une adresse d'essai rendue par le moteur ne devient un lien que si elle est
 * en https ET sur l'origine du lab ; sinon elle est montrée en texte brut.
 */
export function isPreviewUrl(url: unknown, origin: string): url is string {
  if (typeof url !== 'string' || !url.startsWith('https://')) return false;
  return isLabToolUrl(url, origin, '/');
}

// ── §4 Jobs ───────────────────────────────────────────────────────────────────

export interface JobTestCase { title: string; status: 'PASSED' | 'FAILED' | 'ERROR'; message: string; duration_ms: number; }

/** Union des champs de `result` pour les trois `kind` (API.md §4) — tous facultatifs sauf `ok`. */
export interface JobResult {
  ok: boolean;
  step?: string;
  error?: string;
  exit_code?: number;
  reasons?: string[];
  sha?: string;
  at?: string;
  /** `deploy` : verdicts ; `tests` : liste des cas. */
  tests?: DeployTests | JobTestCase[];
  app?: string;
  repo_url?: string;
  auto_deploy_available?: boolean;
  rollback_complete?: boolean;
  rollback?: string[];
  /**
   * `tests_all` : un résultat par app testée ; `modules` (I4) : un résultat par
   * pas — forme différente, à lire par `modulesResult()`, jamais directement.
   */
  results?: TestsAllRow[] | unknown[];
  /** `modules` (I4) : pas sautés. À lire par `modulesResult()`. */
  skipped?: unknown[];
  found?: boolean;
  all_passed?: boolean;
  summary?: string;
  /** `preview` réussi : l'objet essai (essai-dev I2). À passer par `toPreview()`. */
  preview?: unknown;
}

export interface Job {
  job_id: string;
  kind: JobKind;
  app: string;
  state: JobState;
  terminal: boolean;
  step: string | null;
  launched_by: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  jobs_ahead: number;
  log_lines_total: number;
  log: string[];
  result: JobResult | null;
}

/** Une ligne de `results` d'un job `tests_all`. */
export interface TestsAllRow { app: string; verdict: CloisonnementVerdict | string; cases?: CloisonnementCase[]; }

/** `results` d'un job `tests_all` (ou de tout `kind` qui en rend, sauf `modules`), sinon `null`. */
export function testsAllResults(job: Pick<Job, 'kind' | 'result'> | null): TestsAllRow[] | null {
  if (!job || job.kind === 'modules') return null;
  const r = job.result?.results;
  return Array.isArray(r) ? r as TestsAllRow[] : null;
}

/** Verdicts d'un déploiement, ou null si `tests` est la liste des cas d'un job `tests`. */
export function deployVerdicts(result: JobResult | null): DeployTests | null {
  const t = result?.tests;
  return t && !Array.isArray(t) ? t : null;
}

/** Cas d'un job `tests`, ou [] . */
export function testCases(result: JobResult | null): JobTestCase[] {
  const t = result?.tests;
  return Array.isArray(t) ? t : [];
}

// ── Modules (chantier « modules », contrat v1, I4 — formes d'I2 rendues telles quelles) ──

export type ModuleCategory = 'socle' | 'cadriciel' | 'application';
export type ModuleState = 'installed' | 'stopped' | 'not_installed' | 'inaccessible' | 'absent' | 'invalid';
export type ModuleSource = 'module' | 'catalogue' | 'deduced';
export type ModuleAction = 'install' | 'reinstall' | 'keep';
export type ModuleBlockedCause =
  | 'unknown' | 'inaccessible' | 'absent' | 'invalid' | 'cycle' | 'no_autodeploy' | 'system'
  | 'domain' | 'interface' | 'socle' | 'engine_self' | 'dependency';

/**
 * Un réglage déclaré par un module : sa CLÉ et s'il est réglé, JAMAIS sa valeur.
 * Ce type ne déclare volontairement aucun champ de valeur, et `toModuleSetting`
 * ne recopie que ces cinq champs : une valeur égarée dans une réponse n'atteint
 * ni l'écran ni l'état de la page.
 */
export interface ModuleSetting { key: string; question: string; required: boolean; secret: boolean; set: boolean; }

export interface ModuleResources {
  build_ram_mb: number | null;
  disk_mb: number | null;
  build_minutes: number | null;
  heavy_build: boolean;
}

export interface ModuleRequirement { name: string; interface: string | null; }
export interface ModuleSystemRequirement { command: string; min_version: string | null; why: string | null; }

export interface ModuleItem {
  name: string;
  label: string;
  description: string;
  category: ModuleCategory | string;
  required: boolean;
  owner: string | null;
  path: string | null;
  source: ModuleSource | string;
  valid: boolean;
  errors: string[];
  state: ModuleState | string;
  containers: { running: number; total: number };
  no_autodeploy: boolean;
  selected: boolean;
  priority: number | null;
  provides: { interface: string | null };
  requires: { modules: ModuleRequirement[]; system: ModuleSystemRequirement[]; domain: boolean };
  resources: ModuleResources;
  settings: ModuleSetting[];
  groups: string[];
  install: { script: string; windows: string | null; timeout_s: number | null } | null;
  deployed: { sha: string | null; at: string | null } | null;
}

export interface ModuleSelection { memorized: boolean; modules: string[]; updated_at: string | null; by: string | null; }

/** `GET /modules` : `list --json` d'I2, plus `job` (le job `modules` en cours ou en file). */
export interface ModuleList { selection: ModuleSelection; modules: ModuleItem[]; job: string | null; }

export interface ModuleCheck {
  what: string;
  /** `null` : non vérifiable ici. */
  ok: boolean | null;
  detail: string;
  /** Sortie du script `--check` du module (`hook`), sinon []. */
  output: string[];
}

/** `GET /modules/{name}` ; `checks`/`ok` seulement avec `?check=1`. */
export interface ModuleDetail extends ModuleItem { checks: ModuleCheck[] | null; ok: boolean | null; }

export interface ModulePlanStep {
  module: string;
  action: ModuleAction | string;
  reason: string;
  hook: boolean;
  resources: ModuleResources;
  settings: ModuleSetting[];
}
export interface ModulePlanBlocked { module: string; cause: ModuleBlockedCause | string; reason: string; }
export interface ModuleSettingMissing { module: string; key: string; question: string; required: boolean; secret: boolean; }

/** `POST /modules/plan` : `plan --json --for-engine` d'I2, tel quel. */
export interface ModulePlan {
  ok: boolean;
  requested: string[];
  reinstall: boolean;
  with_deps: boolean;
  steps: ModulePlanStep[];
  blocked: ModulePlanBlocked[];
  settings_missing: ModuleSettingMissing[];
  warnings: string[];
}

/** Corps de `POST /modules/plan` et `/modules/install` (I4). */
export interface ModulePlanRequest { modules: string[]; reinstall: boolean; with_deps: boolean; }
/**
 * `POST /modules/install`. `settings` est EN ÉCRITURE SEULE : les valeurs
 * partent une fois, ne sont jamais relues ni rendues par le moteur.
 */
export interface ModuleInstallRequest extends ModulePlanRequest { settings?: Record<string, Record<string, string>>; }

/** Réponse de `POST /modules/install` : un ticket de job, plus le plan recalculé par le moteur. */
export interface ModuleInstallTicket { job_id: string; kind: 'modules'; app: ''; state: JobState; jobs_ahead: number; plan: ModulePlan; }

export interface ModuleStepResult {
  module: string;
  action: ModuleAction | string;
  ok: boolean;
  step: string | null;
  sha: string | null;
  error: string | null;
}
/** `result` d'un job `kind: "modules"` (I4). */
export interface ModulesResult {
  ok: boolean;
  step: string | null;
  results: ModuleStepResult[];
  skipped: { module: string; reason: string }[];
  error: string | null;
}

/** Règle d'I4 pour un nom de module. */
export const MODULE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
/** I4 : de 1 à 20 noms par demande. */
export const MODULES_MAX = 20;
/** I4 : une valeur de réglage fait au plus 4096 caractères. */
export const MODULE_SETTING_MAX = 4096;

function obj(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
}
function text(v: unknown): string { return typeof v === 'string' ? v : ''; }
function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : [];
}
function count(v: unknown): number { return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0; }

export function toModuleSetting(raw: unknown): ModuleSetting | null {
  const o = obj(raw);
  const key = str(o['key']);
  if (!key) return null;
  return { key, question: text(o['question']), required: o['required'] === true, secret: o['secret'] !== false, set: o['set'] === true };
}

function toSettings(raw: unknown): ModuleSetting[] {
  return Array.isArray(raw) ? raw.map(toModuleSetting).filter((s): s is ModuleSetting => s !== null) : [];
}

function toResources(raw: unknown): ModuleResources {
  const o = obj(raw);
  return { build_ram_mb: num(o['build_ram_mb']), disk_mb: num(o['disk_mb']), build_minutes: num(o['build_minutes']), heavy_build: o['heavy_build'] === true };
}

/**
 * Un module tel que la page l'affiche : seuls les champs d'I2 sont repris,
 * chacun au type attendu ; un champ absent prend une valeur neutre. Un
 * élément sans `name` est rejeté (`null`).
 */
export function toModuleItem(raw: unknown): ModuleItem | null {
  const o = obj(raw);
  const name = str(o['name']);
  if (!name) return null;
  const req = obj(o['requires']);
  const modules: ModuleRequirement[] = [];
  if (Array.isArray(req['modules'])) {
    for (const m of req['modules']) {
      const n = str(obj(m)['name']);
      if (n) modules.push({ name: n, interface: str(obj(m)['interface']) });
    }
  }
  const system: ModuleSystemRequirement[] = [];
  if (Array.isArray(req['system'])) {
    for (const m of req['system']) {
      const c = str(obj(m)['command']);
      if (c) system.push({ command: c, min_version: str(obj(m)['min_version']), why: str(obj(m)['why']) });
    }
  }
  const inst = o['install'] !== null && typeof o['install'] === 'object' ? obj(o['install']) : null;
  const dep = o['deployed'] !== null && typeof o['deployed'] === 'object' ? obj(o['deployed']) : null;
  const ctr = obj(o['containers']);
  return {
    name,
    label: str(o['label']) ?? name,
    description: text(o['description']),
    category: str(o['category']) ?? 'application',
    required: o['required'] === true,
    owner: str(o['owner']),
    path: str(o['path']),
    source: str(o['source']) ?? 'deduced',
    valid: o['valid'] !== false,
    errors: strList(o['errors']),
    state: str(o['state']) ?? 'unknown',
    containers: { running: count(ctr['running']), total: count(ctr['total']) },
    no_autodeploy: o['no_autodeploy'] === true,
    selected: o['selected'] === true,
    priority: num(o['priority']),
    provides: { interface: str(obj(o['provides'])['interface']) },
    requires: { modules, system, domain: req['domain'] === true },
    resources: toResources(o['resources']),
    settings: toSettings(o['settings']),
    groups: strList(o['groups']),
    install: inst && str(inst['script']) ? { script: str(inst['script'])!, windows: str(inst['windows']), timeout_s: num(inst['timeout_s']) } : null,
    deployed: dep ? { sha: str(dep['sha']), at: dateStr(dep['at']) } : null,
  };
}

/** `GET /modules`, quelle que soit la forme reçue. */
export function toModuleList(raw: unknown): ModuleList {
  const o = obj(raw);
  const sel = obj(o['selection']);
  const modules = Array.isArray(o['modules'])
    ? o['modules'].map(toModuleItem).filter((m): m is ModuleItem => m !== null) : [];
  return {
    selection: { memorized: sel['memorized'] === true, modules: strList(sel['modules']), updated_at: dateStr(sel['updated_at']), by: str(sel['by']) },
    modules,
    job: str(o['job']),
  };
}

/** `GET /modules/{name}[?check=1]`. `null` si la réponse ne décrit aucun module. */
export function toModuleDetail(raw: unknown): ModuleDetail | null {
  const item = toModuleItem(raw);
  if (!item) return null;
  const o = obj(raw);
  let checks: ModuleCheck[] | null = null;
  if (Array.isArray(o['checks'])) {
    checks = [];
    for (const c of o['checks']) {
      const co = obj(c);
      const what = str(co['what']);
      if (!what) continue;
      checks.push({ what, ok: typeof co['ok'] === 'boolean' ? co['ok'] : null, detail: text(co['detail']), output: strList(co['output']).slice(0, 200) });
    }
  }
  return { ...item, checks, ok: typeof o['ok'] === 'boolean' ? o['ok'] : null };
}

/**
 * Le plan tel que la page l'affiche. `ok` ne vaut `true` que sur un `true`
 * exact : un plan abîmé n'est jamais présenté comme installable.
 */
export function toModulePlan(raw: unknown): ModulePlan {
  const o = obj(raw);
  const steps: ModulePlanStep[] = [];
  if (Array.isArray(o['steps'])) {
    for (const s of o['steps']) {
      const so = obj(s);
      const module = str(so['module']);
      if (!module) continue;
      steps.push({ module, action: str(so['action']) ?? 'keep', reason: text(so['reason']), hook: so['hook'] === true,
                   resources: toResources(so['resources']), settings: toSettings(so['settings']) });
    }
  }
  const blocked: ModulePlanBlocked[] = [];
  if (Array.isArray(o['blocked'])) {
    for (const b of o['blocked']) {
      const bo = obj(b);
      const module = str(bo['module']);
      if (module) blocked.push({ module, cause: str(bo['cause']) ?? 'unknown', reason: str(bo['reason']) ?? `${module} est bloqué.` });
    }
  }
  const missing: ModuleSettingMissing[] = [];
  if (Array.isArray(o['settings_missing'])) {
    for (const m of o['settings_missing']) {
      const mo = obj(m);
      const module = str(mo['module']);
      const key = str(mo['key']);
      if (module && key) missing.push({ module, key, question: text(mo['question']), required: mo['required'] === true, secret: mo['secret'] !== false });
    }
  }
  return {
    ok: o['ok'] === true,
    requested: strList(o['requested']),
    reinstall: o['reinstall'] === true,
    with_deps: o['with_deps'] === true,
    steps, blocked, settings_missing: missing,
    warnings: strList(o['warnings']),
  };
}

/** `result` d'un job `modules` (I4), ou `null` si le job n'en est pas un ou n'a pas de résultat. */
export function modulesResult(job: Pick<Job, 'kind' | 'result'> | null): ModulesResult | null {
  if (!job || job.kind !== 'modules' || !job.result) return null;
  const o = obj(job.result);
  const results: ModuleStepResult[] = [];
  if (Array.isArray(o['results'])) {
    for (const r of o['results']) {
      const ro = obj(r);
      const module = str(ro['module']);
      if (!module) continue;
      results.push({ module, action: str(ro['action']) ?? 'install', ok: ro['ok'] === true, step: str(ro['step']),
                     sha: str(ro['sha']), error: str(ro['error']) });
    }
  }
  const skipped: { module: string; reason: string }[] = [];
  if (Array.isArray(o['skipped'])) {
    for (const s of o['skipped']) {
      const module = str(obj(s)['module']);
      if (module) skipped.push({ module, reason: text(obj(s)['reason']) });
    }
  }
  return { ok: o['ok'] === true, step: str(o['step']), results, skipped, error: str(o['error']) };
}

/** Corps de `plan` : noms sans doublon, dans l'ordre de la sélection, booléens stricts. */
export function moduleRequestBody(modules: string[], reinstall: boolean, withDeps: boolean): ModulePlanRequest {
  return { modules: [...new Set(modules)], reinstall: reinstall === true, with_deps: withDeps === true };
}

/**
 * Corps d'`install` : celui de `plan`, plus `settings` — seules les valeurs NON
 * VIDES des clés que le plan demande (`settings_missing`) partent ; un module
 * sans valeur saisie n'apparaît pas, et la clé `settings` est absente s'il n'y
 * a rien. Une valeur saisie pour une clé que le plan ne demande plus est jetée.
 */
export function moduleInstallBody(req: ModulePlanRequest, missing: ModuleSettingMissing[],
                                  values: Record<string, Record<string, string>>): ModuleInstallRequest {
  const body: ModuleInstallRequest = { ...moduleRequestBody(req.modules, req.reinstall, req.with_deps) };
  const settings: Record<string, Record<string, string>> = {};
  for (const m of missing) {
    const v = values[m.module]?.[m.key];
    if (typeof v !== 'string' || v === '') continue;
    (settings[m.module] ??= {})[m.key] = v;
  }
  if (Object.keys(settings).length) body.settings = settings;
  return body;
}

/** Défauts de saisie des réglages avant envoi ; le moteur fait foi. */
export function moduleSettingsProblems(missing: ModuleSettingMissing[], values: Record<string, Record<string, string>>): string[] {
  const out: string[] = [];
  for (const m of missing) {
    const v = values[m.module]?.[m.key] ?? '';
    if (m.required && v === '') out.push(`${m.module} : ${m.key} est requis.`);
    if (v.length > MODULE_SETTING_MAX) out.push(`${m.module} : ${m.key} dépasse ${MODULE_SETTING_MAX} caractères.`);
    if (/[\r\n]/.test(v)) out.push(`${m.module} : ${m.key} ne doit pas contenir de retour à la ligne.`);
  }
  return out;
}

export const MODULE_STATE_TEXT: Record<ModuleState, { label: string; tone: '' | 'ok' | 'warn' | 'ko' }> = {
  installed: { label: 'installé', tone: 'ok' },
  stopped: { label: 'arrêté', tone: 'ko' },
  not_installed: { label: 'non installé', tone: '' },
  inaccessible: { label: 'inaccessible', tone: 'warn' },
  absent: { label: 'absent', tone: 'warn' },
  invalid: { label: 'description invalide', tone: 'ko' },
};
export function moduleStateLabel(state: string): { label: string; tone: '' | 'ok' | 'warn' | 'ko' } {
  return (MODULE_STATE_TEXT as Record<string, { label: string; tone: '' | 'ok' | 'warn' | 'ko' }>)[state] ?? { label: state, tone: 'warn' };
}

/** Explication d'un état, pour le détail d'un module. */
export const MODULE_STATE_HINT: Record<ModuleState, string> = {
  installed: 'Au moins un de ses conteneurs est en service.',
  stopped: 'Ses conteneurs existent, aucun ne tourne.',
  not_installed: 'Son dossier est là, aucun conteneur n\'a été créé.',
  inaccessible: 'Sous-module déclaré mais non extrait (dossier vide) : son dépôt n\'est peut-être pas accessible.',
  absent: 'Décrit au catalogue du lab, mais son dossier n\'existe pas.',
  invalid: 'Sa description est refusée : corrigez-la avant toute installation.',
};

const CATEGORY_LABELS: Record<ModuleCategory, string> = { socle: 'Socle', cadriciel: 'Cadriciel', application: 'Application' };
export function moduleCategoryLabel(c: string): string { return (CATEGORY_LABELS as Record<string, string>)[c] ?? c; }

const SOURCE_LABELS: Record<ModuleSource, string> = {
  module: 'portée par le module (lab-module.json)',
  catalogue: 'catalogue du lab (modules/<nom>.json)',
  deduced: 'déduite (aucune description écrite)',
};
export function moduleSourceLabel(s: string): string { return (SOURCE_LABELS as Record<string, string>)[s] ?? s; }

const ACTION_LABELS: Record<ModuleAction, string> = { install: 'installation', reinstall: 'réinstallation', keep: 'inchangé' };
export function moduleActionLabel(a: string): string { return (ACTION_LABELS as Record<string, string>)[a] ?? a; }

/** Ressources de build en clair (« 1 500 Mo de mémoire · build lourd »), ou « — ». */
export function moduleResourcesLabel(r: ModuleResources): string {
  const parts: string[] = [];
  const n = (v: number) => v.toLocaleString('fr-FR');
  if (r.build_ram_mb !== null) parts.push(`${n(r.build_ram_mb)} Mo de mémoire`);
  if (r.build_minutes !== null) parts.push(`≈ ${n(r.build_minutes)} min`);
  if (r.disk_mb !== null) parts.push(`${n(r.disk_mb)} Mo de disque`);
  if (r.heavy_build) parts.push('build lourd');
  return parts.length ? parts.join(' · ') : '—';
}

/**
 * Le refus d'une route des modules, en clair. `forbidden` : réservé au
 * superutilisateur (D8) ; `not_found` sur la LISTE : le moteur en service ne
 * connaît pas encore ces routes.
 */
export function modulesErrorText(e: EngineError, where: 'list' | 'other' = 'other'): string {
  if (e.code === 'forbidden') return 'Réservé au superutilisateur du lab. Votre compte administre le lab, mais seul le superutilisateur installe des modules.';
  if (where === 'list' && (e.code === 'not_found' || e.code === 'no_engine') && e.status === 404) {
    return "Le moteur du lab en service ne propose pas encore la gestion des modules.";
  }
  return e.detail;
}

// ── Relais (chantier « relais », contrat v1 : I2 routes, I6 état de l'orchestrateur) ─

/** `suspended` d'I2 : présent tant que le fichier de suspension existe. */
export interface RelaisSuspension { by: string; at: string; reason: string; }

/** Une ligne de `.delegations` (I2). */
export interface Delegation { app: string; delegate: string; owner: string; }
/** `GET /delegations` : triée par app puis délégué ; `[]` si aucune. */
export interface Delegations { delegations: Delegation[]; suspended: RelaisSuspension | null; }
/** `PUT /delegations/{app}/{uid}` : `created: false` = la ligne existait déjà. */
export interface DelegationAdded { app: string; delegate: string; created: boolean; }
/** `DELETE /delegations/{app}/{uid}`. */
export interface DelegationRemoved { app: string; delegate: string; removed: boolean; workspace_closed: boolean; }
/** `POST /relais/stop` (idempotent : un second arrêt rend des listes vides). */
export interface RelaisStopped { suspended: RelaisSuspension; workspaces_closed: string[]; previews_stopped: string[]; }
/** `POST /relais/observe` : ticket d'observateur, usage unique. */
export interface RelaisObserve { url: string; app: string; }

/** I6 : `mode` de l'orchestrateur. */
export type OrchestratorMode = 'actif' | 'pause' | 'arrete' | 'hors_plage' | 'auth';
export type OrchestratorSource = 'pr_nuit' | 'decision' | 'propose';
export type OrchestratorStep = 'espace' | 'session' | 'tests' | 'correction' | 'pr' | 'attente_fusion' | 'suivi';
export interface OrchestratorItem { id: string; source: OrchestratorSource | string; app: string; titre: string; depuis: string; }
export interface OrchestratorCurrent {
  id: string; app: string; titre: string; etape: OrchestratorStep | string; depuis: string; pr_url: string | null;
}
/**
 * I6, clé `prs` : PR du relais pas encore en service. Toutes ont passé les tests backend (et
 * l'essai quand il existe) avant d'être ouvertes. `a_fusionner` : attend ta fusion ;
 * `suivi_deploiement` : fusionnée, le déploiement automatique est en cours ; `a_deployer` :
 * fusionnée, déploiement automatique coupé — bouton « Déployer ».
 */
export type RelaisPrEtat = 'a_fusionner' | 'suivi_deploiement' | 'a_deployer';
export interface RelaisPr {
  app: string; titre: string; numero: number; pr_url: string;
  ouverte_le: string; fusionnee_le: string | null; etat: RelaisPrEtat;
}
/** Libellé court et ton d'une PR du relais, pour la liste des projets. */
export function relaisPrLabel(etat: RelaisPrEtat): { label: string; tone: 'warn' | 'ok' | '' ; title: string } {
  switch (etat) {
    case 'a_fusionner': return { label: 'à fusionner', tone: 'warn', title: 'Tests passés ; attend ta fusion (merge commit) sur GitHub' };
    case 'a_deployer': return { label: 'à déployer', tone: 'warn', title: 'Fusionnée ; déploiement automatique coupé : bouton « Déployer »' };
    default: return { label: 'déploiement en cours', tone: '', title: 'Fusionnée ; le relais suit la mise en service automatique' };
  }
}

/** Les PR du relais rangées par app, dans l'ordre d'ouverture. */
export function relaisPrsByApp(prs: readonly RelaisPr[]): Map<string, RelaisPr[]> {
  const m = new Map<string, RelaisPr[]>();
  for (const p of [...prs].sort((x, y) => x.ouverte_le.localeCompare(y.ouverte_le))) {
    const l = m.get(p.app) ?? [];
    l.push(p);
    m.set(p.app, l);
  }
  return m;
}

export interface OrchestratorFailure { id: string; app: string; titre: string; etape: string; raison: string; at: string; }
/** I6 : le fichier `etat.json`, relayé TEL QUEL par le moteur (qui ne l'interprète pas). */
export interface OrchestratorState {
  version: number;
  updated_at: string;
  mode: OrchestratorMode | string;
  raison_mode: string;
  file: OrchestratorItem[];
  en_cours: OrchestratorCurrent | null;
  dernier_echec: OrchestratorFailure | null;
  /** Absent d'un orchestrateur antérieur : liste vide. */
  prs: RelaisPr[];
  faits_aujourdhui: number;
  limite_jour: number;
}

// ── Campagne du relais (chantier « relais-campagne », contrat v1, I1) ─────────
// Formes et lecture de l'état (I2) : `campagne.ts`.

/** `spec` d'I1 : les cinq clés, toutes chaînes. */
export interface CampaignSpec {
  spec_id: string; fingerprint: string; title: string; cahier_des_charges_md: string; lots_md: string;
}
/** Corps de `POST /relais/campaign` (I1). */
export interface CampaignBody { app: string; budget: number; spec: CampaignSpec | null; }
/** `202` de `POST /relais/campaign`. */
export interface CampaignStarted { app: string; budget: number; requested_at: string; spec: boolean; }
export type CampaignStopMode = 'annuler' | 'terminer';
/** `200` de `POST /relais/campaign/stop` ; `removed_request` : la campagne n'était que demandée. */
export interface CampaignStopped { app: string; mode: CampaignStopMode; requested_at: string; removed_request: boolean; }

/** `GET /relais` (I2), après `toRelaisState()`. */
export interface RelaisState {
  suspended: RelaisSuspension | null;
  workspace: { uid: string; open: boolean; app: string | null };
  orchestrator: OrchestratorState | null;
  state_age_s: number | null;
}

/** Longueur maximale de la raison d'un arrêt (I2). */
export const RELAIS_REASON_MAX = 200;

export function toSuspension(raw: unknown): RelaisSuspension | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  return { by: text(o['by']), at: text(o['at']), reason: text(o['reason']) };
}

function strOrNull(v: unknown): string | null { return typeof v === 'string' && v !== '' ? v : null; }
function isObj(v: unknown): v is Record<string, unknown> { return v !== null && typeof v === 'object' && !Array.isArray(v); }

/**
 * `orchestrator` vient d'un fichier écrit par l'orchestrateur et relayé sans contrôle de forme
 * (I2 : « s'il est un objet JSON valide ») : chaque champ est lu avec prudence. Un objet est
 * toujours rendu comme un état (jamais confondu avec « orchestrateur arrêté ») ; seul `null`
 * (ou une valeur qui n'est pas un objet) donne `null`.
 */
export function toOrchestrator(raw: unknown): OrchestratorState | null {
  if (!isObj(raw)) return null;
  const item = (v: unknown): OrchestratorItem | null => isObj(v) && typeof v['id'] === 'string'
    ? { id: v['id'], source: text(v['source']), app: text(v['app']), titre: text(v['titre']), depuis: text(v['depuis']) }
    : null;
  const cur = raw['en_cours'];
  const fail = raw['dernier_echec'];
  const ETATS: readonly string[] = ['a_fusionner', 'suivi_deploiement', 'a_deployer'];
  const pr = (v: unknown): RelaisPr | null => isObj(v) && typeof v['app'] === 'string' && v['app'] !== ''
      && typeof v['numero'] === 'number' && typeof v['pr_url'] === 'string' && v['pr_url'].startsWith('https://github.com/')
      && typeof v['etat'] === 'string' && ETATS.includes(v['etat'])
    ? { app: v['app'], titre: text(v['titre']), numero: v['numero'], pr_url: v['pr_url'],
        ouverte_le: text(v['ouverte_le']), fusionnee_le: strOrNull(v['fusionnee_le']), etat: v['etat'] as RelaisPrEtat }
    : null;
  return {
    version: typeof raw['version'] === 'number' ? raw['version'] : 0,
    updated_at: text(raw['updated_at']),
    mode: text(raw['mode']),
    raison_mode: text(raw['raison_mode']),
    file: Array.isArray(raw['file']) ? raw['file'].map(item).filter((i): i is OrchestratorItem => i !== null) : [],
    en_cours: isObj(cur) ? {
      id: text(cur['id']), app: text(cur['app']), titre: text(cur['titre']), etape: text(cur['etape']),
      depuis: text(cur['depuis']), pr_url: strOrNull(cur['pr_url']),
    } : null,
    dernier_echec: isObj(fail) ? {
      id: text(fail['id']), app: text(fail['app']), titre: text(fail['titre']), etape: text(fail['etape']),
      raison: text(fail['raison']), at: text(fail['at']),
    } : null,
    prs: Array.isArray(raw['prs']) ? raw['prs'].map(pr).filter((p): p is RelaisPr => p !== null) : [],
    faits_aujourdhui: count(raw['faits_aujourdhui']),
    limite_jour: count(raw['limite_jour']),
  };
}

/** `GET /relais` normalisé. */
export function toRelaisState(raw: unknown): RelaisState {
  const o = obj(raw);
  const ws = obj(o['workspace']);
  const age = o['state_age_s'];
  return {
    suspended: toSuspension(o['suspended']),
    workspace: { uid: text(ws['uid']), open: ws['open'] === true, app: strOrNull(ws['app']) },
    orchestrator: toOrchestrator(o['orchestrator']),
    state_age_s: typeof age === 'number' && Number.isFinite(age) ? age : null,
  };
}

// ── Tâches planifiées (« nuits ») et relais (chantier automatisation-ui, contrat v3, I5, I7, I10) ───────────────────────
//
// Routes superutilisateur seul : `GET /auto`, `GET /auto/passages/<id>/journal`, pause,
// calendrier, exclusions, rotation, jetons (écriture seule) et demandes. Les formes ci-dessous
// recopient I5 (et I2 pour `passages`, `reglages`, `journal`). Les lectures passent par
// `toAutoState()` / `toAutoReglages()` / `toAutoJournal()` : un champ manquant ou mal formé
// donne une valeur vide, jamais une exception dans la page.

/** Statuts vus dans `etat.json` (I2) — une valeur inconnue est gardée telle quelle. */
export type AutoStatut = 'en_cours' | 'fini' | 'refuse' | 'echec' | 'limite' | 'auth' | 'manque';

/** Un passage de nuit (I2 `etat --json`). */
export interface AutoPassage {
  tache: string; date: string; phase: string; statut: AutoStatut | string; session_id: string;
  debut: string; fin: string; pr: string[];
  /** v3 (I8) : issues ouvertes (dépôt racine) ; `[]` pour un ancien passage. */
  issues: string[];
  detail: string;
  /** Identifiant `AAAA-MM-JJ-<tache>[-essai]`, celui du journal. */
  passage: string;
}

export interface AutoPause { by: string; at: string; reason: string; }

/** Une ligne du calendrier (I2) : `tache` et `cibles` nulles ensemble ⇒ pas de passage ce jour. */
export interface AutoJour { jour: number; tache: string | null; cibles: string | null; }

export interface AutoRotation { tache: string; n: number; position: number; total: number; prochaines: string[]; }

/** I10 : planification posée par `auto.sh planifier` ; `null` ⇒ pas encore installée. */
export interface AutoPlanification {
  lancer: string; rattraper: string; fin: string; fin_rattrapage: string;
  duree_manuelle_min: number | null; unite_demande: boolean | null; at: string;
}
/** I10 : réglages du relais (`relais.conf`, sans la surcharge éventuelle de l'unité). */
export interface AutoRelaisReglages {
  plage: string; limite_jour: number | null; session_min: number | null; scrutation_s: number | null;
  essai: boolean | null; propose_jours: number | null; propose_couts: string[]; label_decide: string; sources: string[];
}

/** I2 `reglages --json` sans `pause` ni `pause_journal` (I5). */
export interface AutoReglages {
  calendrier: { source: 'depot' | 'reglage' | string; jours: AutoJour[]; taches: string[] };
  apps: string[];
  cibles_fixes: string[];
  exclus: string[];
  rotations: AutoRotation[];
  /** v3 (I10). */
  planification: AutoPlanification | null;
  relais: AutoRelaisReglages;
}

export interface AutoJeton { present: boolean; depose_le: string | null; }
export type AutoJetonCible = 'nuits' | 'relais';

export type AutoDemandeType = 'lancer' | 'rattraper' | 'verifier' | 'verifier-relais';
export interface AutoDemande {
  id: string; type: AutoDemandeType | string; tache: string | null; by: string; at: string;
  etat: 'en_attente' | 'en_cours' | string;
}
/** `A/demande-resultat.json` (I3), rendu tel quel par I5. */
export interface AutoDemandeResultat {
  id: string; type: AutoDemandeType | string; tache: string | null; by: string; at: string;
  debut: string; fin: string; code: number | null; sortie: string;
}

/** `GET /auto` (I5), après `toAutoState()`. */
export interface AutoState {
  pause: AutoPause | null;
  passages: AutoPassage[];
  reglages: AutoReglages;
  pause_journal: string[];
  jetons: Record<AutoJetonCible, AutoJeton>;
  demande: AutoDemande | null;
  derniere_demande: AutoDemandeResultat | null;
  consommateur: string;
}

/** `GET /auto/passages/<id>/journal` (I2). */
export interface AutoJournal { passage: string; lignes: string[]; tronque: boolean; }

/** Longueur maximale de la raison d'une pause (I1, I5). */
export const AUTO_REASON_MAX = 200;
/** Bornes de `n` du journal (I5). */
export const AUTO_JOURNAL_MAX = 2000;
/** Bornes de `rotation:N` (I2). */
export const AUTO_ROTATION_MIN = 1;
export const AUTO_ROTATION_MAX = 5;

function textList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}
function intOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) ? v : null;
}

export function toAutoPause(raw: unknown): AutoPause | null {
  if (!isObj(raw)) return null;
  return { by: text(raw['by']), at: text(raw['at']), reason: text(raw['reason']) };
}

export function toAutoPassage(raw: unknown): AutoPassage | null {
  if (!isObj(raw)) return null;
  return {
    tache: text(raw['tache']), date: text(raw['date']), phase: text(raw['phase']), statut: text(raw['statut']),
    session_id: text(raw['session_id']), debut: text(raw['debut']), fin: text(raw['fin']),
    pr: strList(raw['pr']), issues: strList(raw['issues']), detail: text(raw['detail']), passage: text(raw['passage']),
  };
}

/** Toujours sept jours, du lundi (1) au dimanche (7) : un jour absent est « pas de passage ». */
export function toAutoJours(raw: unknown): AutoJour[] {
  const byDay = new Map<number, AutoJour>();
  for (const j of Array.isArray(raw) ? raw : []) {
    if (!isObj(j)) continue;
    const jour = intOrNull(j['jour']);
    if (jour === null || jour < 1 || jour > 7 || byDay.has(jour)) continue;
    const tache = strOrNull(j['tache']), cibles = strOrNull(j['cibles']);
    byDay.set(jour, tache && cibles ? { jour, tache, cibles } : { jour, tache: null, cibles: null });
  }
  return [1, 2, 3, 4, 5, 6, 7].map(jour => byDay.get(jour) ?? { jour, tache: null, cibles: null });
}

function boolOrNull(v: unknown): boolean | null { return typeof v === 'boolean' ? v : null; }
function numOrNull(v: unknown): number | null { return typeof v === 'number' && Number.isFinite(v) ? v : null; }

export function toAutoPlanification(raw: unknown): AutoPlanification | null {
  if (!isObj(raw)) return null;
  return {
    lancer: text(raw['lancer']), rattraper: text(raw['rattraper']), fin: text(raw['fin']),
    fin_rattrapage: text(raw['fin_rattrapage']), duree_manuelle_min: numOrNull(raw['duree_manuelle_min']),
    unite_demande: boolOrNull(raw['unite_demande']), at: text(raw['at']),
  };
}

export function toAutoRelaisReglages(raw: unknown): AutoRelaisReglages {
  const o = obj(raw);
  return {
    plage: text(o['plage']), limite_jour: numOrNull(o['limite_jour']), session_min: numOrNull(o['session_min']),
    scrutation_s: numOrNull(o['scrutation_s']), essai: boolOrNull(o['essai']), propose_jours: numOrNull(o['propose_jours']),
    propose_couts: strList(o['propose_couts']), label_decide: text(o['label_decide']), sources: strList(o['sources']),
  };
}

export function toAutoReglages(raw: unknown): AutoReglages {
  const o = obj(raw);
  const cal = obj(o['calendrier']);
  return {
    calendrier: { source: text(cal['source']) || 'depot', jours: toAutoJours(cal['jours']), taches: strList(cal['taches']) },
    apps: strList(o['apps']),
    cibles_fixes: strList(o['cibles_fixes']),
    exclus: strList(o['exclus']),
    rotations: (Array.isArray(o['rotations']) ? o['rotations'] : []).filter(isObj).map(r => ({
      tache: text(r['tache']), n: count(r['n']), position: count(r['position']), total: count(r['total']),
      prochaines: strList(r['prochaines']),
    })),
    planification: toAutoPlanification(o['planification']),
    relais: toAutoRelaisReglages(o['relais']),
  };
}

function toAutoJeton(raw: unknown): AutoJeton {
  const o = obj(raw);
  return { present: o['present'] === true, depose_le: strOrNull(o['depose_le']) };
}

export function toAutoDemande(raw: unknown): AutoDemande | null {
  if (!isObj(raw)) return null;
  return {
    id: text(raw['id']), type: text(raw['type']), tache: strOrNull(raw['tache']), by: text(raw['by']),
    at: text(raw['at']), etat: text(raw['etat']),
  };
}

export function toAutoDemandeResultat(raw: unknown): AutoDemandeResultat | null {
  if (!isObj(raw)) return null;
  return {
    id: text(raw['id']), type: text(raw['type']), tache: strOrNull(raw['tache']), by: text(raw['by']),
    at: text(raw['at']), debut: text(raw['debut']), fin: text(raw['fin']), code: intOrNull(raw['code']),
    sortie: text(raw['sortie']),
  };
}

/** `GET /auto` normalisé. */
export function toAutoState(raw: unknown): AutoState {
  const o = obj(raw);
  const jetons = obj(o['jetons']);
  return {
    pause: toAutoPause(o['pause']),
    passages: (Array.isArray(o['passages']) ? o['passages'] : []).map(toAutoPassage)
      .filter((p): p is AutoPassage => p !== null),
    reglages: toAutoReglages(o['reglages']),
    pause_journal: textList(o['pause_journal']),
    jetons: { nuits: toAutoJeton(jetons['nuits']), relais: toAutoJeton(jetons['relais']) },
    demande: toAutoDemande(o['demande']),
    derniere_demande: toAutoDemandeResultat(o['derniere_demande']),
    consommateur: text(o['consommateur']) || 'inconnu',
  };
}

// ── Prompts (I7, v3) ──

export type AutoFamille = 'nuits' | 'relais';
export type AutoPromptRole = 'commun' | 'tache' | 'suite' | 'correction' | 'reprise'
  | 'relais-commun' | 'relais-source' | 'relais-correction';
export interface AutoMarqueur { nom: string; sens: string; }
export interface AutoPrompt {
  nom: string; famille: AutoFamille | string; role: AutoPromptRole | string; tache: string | null;
  source_relais: string | null; origine: 'depot' | 'reglage' | string; texte: string; texte_depot: string;
  marqueurs: string[]; modifie_le: string | null; par: string | null;
}
/** `GET /auto/prompts` (et réponse de PUT/DELETE), après `toAutoPrompts()`. */
export interface AutoPrompts { marqueurs: Record<AutoFamille, AutoMarqueur[]>; prompts: AutoPrompt[]; }

/** Longueur maximale d'un prompt (I7). */
export const AUTO_PROMPT_MAX = 60_000;

function toMarqueurs(v: unknown): AutoMarqueur[] {
  return (Array.isArray(v) ? v : []).filter(isObj).filter(m => typeof m['nom'] === 'string' && m['nom'] !== '')
    .map(m => ({ nom: text(m['nom']), sens: text(m['sens']) }));
}

export function toAutoPrompts(raw: unknown): AutoPrompts {
  const o = obj(raw);
  const m = obj(o['marqueurs']);
  return {
    marqueurs: { nuits: toMarqueurs(m['nuits']), relais: toMarqueurs(m['relais']) },
    prompts: (Array.isArray(o['prompts']) ? o['prompts'] : []).filter(isObj)
      .filter(p => typeof p['nom'] === 'string' && p['nom'] !== '')
      .map(p => ({
        nom: text(p['nom']), famille: text(p['famille']), role: text(p['role']), tache: strOrNull(p['tache']),
        source_relais: strOrNull(p['source_relais']), origine: text(p['origine']) || 'depot', texte: text(p['texte']),
        texte_depot: text(p['texte_depot']), marqueurs: strList(p['marqueurs']), modifie_le: strOrNull(p['modifie_le']),
        par: strOrNull(p['par']),
      })),
  };
}

export function toAutoJournal(raw: unknown): AutoJournal {
  const o = obj(raw);
  return { passage: text(o['passage']), lignes: textList(o['lignes']), tronque: o['tronque'] === true };
}

// ── Client ────────────────────────────────────────────────────────────────────

export interface EngineRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Chemin sous `/mcp/api`, commençant par « / ». */
  path: string;
  body?: unknown;
  params?: Record<string, string>;
}

export type EngineTransport = (req: EngineRequest) => Observable<unknown>;

/** Rythme d'interrogation d'un job conseillé par API.md §4. */
export const JOB_POLL_MS = 2000;

const seg = encodeURIComponent;

export class EngineClient {
  constructor(private readonly send: EngineTransport) {}

  private call<T>(method: EngineRequest['method'], path: string, body?: unknown,
                  params?: Record<string, string>): Observable<T> {
    const req: EngineRequest = { method, path };
    if (body !== undefined) req.body = body;
    if (params && Object.keys(params).length) req.params = params;
    return this.send(req) as Observable<T>;
  }

  private static as(asUid?: string | null): Record<string, string> | undefined {
    return asUid ? { as: asUid } : undefined;
  }

  // §3.1
  me(asUid?: string | null): Observable<Me> { return this.call('GET', '/me', undefined, EngineClient.as(asUid)); }
  meInit(): Observable<MeInit> { return this.call('POST', '/me/init'); }
  groups(): Observable<{ groups: Group[] }> { return this.call('GET', '/groups'); }
  devs(): Observable<{ devs: DevSummary[] }> { return this.call('GET', '/devs'); }

  // §3.2
  /** `refresh` : demande au moteur de relire GitHub ; il rend aussitôt ce qu'il sait déjà. */
  projects(asUid?: string | null, refresh = false): Observable<{ count: number; projects: Project[] }> {
    const params: Record<string, string> = {};
    if (asUid) params['as'] = asUid;
    if (refresh) params['refresh'] = '1';
    return this.call('GET', '/projects', undefined, params);
  }
  checkName(name: string): Observable<NameCheck> { return this.call('POST', '/projects/check-name', { name }); }
  createProject(project: NewProject): Observable<JobTicket> { return this.call('POST', '/projects', project); }
  project(app: string): Observable<ProjectDetail> { return this.call('GET', `/projects/${seg(app)}`); }

  // §3.3
  deploy(app: string, sha?: string | null): Observable<JobTicket> {
    return this.call('POST', `/projects/${seg(app)}/deploy`, sha ? { sha } : {});
  }
  commits(app: string): Observable<Commits> { return this.call('GET', `/projects/${seg(app)}/commits`); }

  // §3.4
  logs(app: string, service?: string | null, tail?: number): Observable<Logs> {
    const params: Record<string, string> = {};
    if (service) params['service'] = service;
    if (tail) params['tail'] = String(tail);
    return this.call('GET', `/projects/${seg(app)}/logs`, undefined, params);
  }
  /** Les NOMS des variables. Le type de retour est `unknown` à dessein : passer par `envRows()`. */
  envList(app: string): Observable<{ app: string; variables: unknown }> {
    return this.call('GET', `/projects/${seg(app)}/env`);
  }
  /** La valeur d'UNE variable, à la demande — propriétaire seulement, réponse non mise en cache. */
  envGet(app: string, key: string): Observable<{ app: string; key: string; value: string }> {
    return this.call('GET', `/projects/${seg(app)}/env/${seg(key)}`);
  }
  envSet(app: string, key: string, value: string): Observable<{ app: string; key: string; set: boolean; effective: string }> {
    return this.call('PUT', `/projects/${seg(app)}/env/${seg(key)}`, { value });
  }
  envUnset(app: string, key: string): Observable<{ app: string; key: string; unset: boolean; effective: string }> {
    return this.call('DELETE', `/projects/${seg(app)}/env/${seg(key)}`);
  }
  sql(app: string, query: string): Observable<SqlResult> {
    return this.call('POST', `/projects/${seg(app)}/sql`, { query });
  }

  // §3.5
  runTests(app: string): Observable<JobTicket> { return this.call('POST', `/projects/${seg(app)}/tests`); }
  /** Superutilisateur : le test de cloisonnement de chaque projet qui en a un, l'un après l'autre. */
  runAllTests(): Observable<{ job_id: string; kind: 'tests_all'; apps: string[] }> { return this.call('POST', '/tests/run-all'); }
  openTicket(app: string, ticket: TicketRequest): Observable<Ticket> {
    return this.call('POST', `/projects/${seg(app)}/tickets`, ticket);
  }
  setAutoDeploy(app: string, enabled: boolean): Observable<AutoDeploy> {
    return this.call('PUT', `/projects/${seg(app)}/auto-deploy`, { enabled });
  }

  // §3.6
  /** Éditeur : sans corps, comme avant I3. Sinon `{"target": "conversation" | "chat-vibe"}`. */
  workspaceOpen(app: string, target: WorkspaceTarget = 'editor'): Observable<WorkspaceOpened> {
    return this.call('POST', `/projects/${seg(app)}/workspace`, target === 'editor' ? undefined : { target });
  }
  workspaceClose(app: string): Observable<{ app: string; closed: boolean }> {
    return this.call('DELETE', `/projects/${seg(app)}/workspace`);
  }

  // Espace « conception » (claude-code-app-builder, I1 v2) — soi-même uniquement, pas de `?as=`.
  /** Ouvre (ou rejoint, même spec) l'espace en conception. Remplace un espace ouvert sur un projet. */
  designOpen(specId: number): Observable<DesignOpened> {
    return this.call('POST', '/design/workspace', { spec_id: specId });
  }
  /** `closed: false` : aucun espace en conception (un espace ouvert sur un projet n'est jamais fermé ici). */
  designClose(): Observable<{ closed: boolean }> { return this.call('DELETE', '/design/workspace'); }

  // I9 — soi-même uniquement : ces trois routes n'ont pas de `?as=`.
  databasePassword(): Observable<DatabasePassword> { return this.call('GET', '/me/database-password'); }
  pgadminOpen(): Observable<PgadminOpened> { return this.call('POST', '/me/pgadmin'); }
  pgadminClose(): Observable<{ closed: boolean }> { return this.call('DELETE', '/me/pgadmin'); }

  // I10 — profils SMTP : toujours les siens (le `?as=` de lecture d'I10 n'a pas d'usage ici).
  smtpList(): Observable<{ profiles: SmtpProfile[] }> { return this.call('GET', '/me/smtp'); }
  smtpCreate(profile: SmtpInput): Observable<SmtpProfile> { return this.call('POST', '/me/smtp', profile); }
  smtpUpdate(id: string, changes: Partial<SmtpInput>): Observable<SmtpProfile> {
    return this.call('PUT', `/me/smtp/${seg(id)}`, changes);
  }
  smtpDelete(id: string): Observable<{ deleted: boolean }> { return this.call('DELETE', `/me/smtp/${seg(id)}`); }
  /** L'essai part vers l'adresse du compte de l'appelant — aucune adresse n'est transmise. */
  smtpTest(id: string): Observable<{ sent: boolean; to: string }> { return this.call('POST', `/me/smtp/${seg(id)}/test`); }
  projectSmtp(app: string, profile: string | null, apply: 'now' | 'next_deploy'): Observable<SmtpAttach> {
    return this.call('PUT', `/projects/${seg(app)}/smtp`, { profile, apply });
  }

  // Adresse d'essai (essai-dev I2). Le type de retour de la lecture est `unknown` à dessein : `toPreview()`.
  previewStatus(app: string): Observable<unknown> { return this.call('GET', `/projects/${seg(app)}/preview`); }
  /** Sans corps. Rend un ticket de job (`kind: "preview"`), à suivre comme les autres. */
  previewDeploy(app: string): Observable<JobTicket> { return this.call('POST', `/projects/${seg(app)}/preview`); }
  /** `stopped: false` : l'adresse ne montrait pas ce projet, rien n'a été arrêté. */
  previewStop(app: string): Observable<PreviewStopped> { return this.call('DELETE', `/projects/${seg(app)}/preview`); }

  // Modules (chantier « modules », I4) — superutilisateur seulement ; c'est le moteur qui refuse.
  /** Type de retour `unknown` à dessein : passer par `toModuleList()`. */
  modules(): Observable<unknown> { return this.call('GET', '/modules'); }
  /** `check` : avec les vérifications (`--check`, jusqu'à 120 s). À passer par `toModuleDetail()`. */
  module(name: string, check = false): Observable<unknown> {
    return this.call('GET', `/modules/${seg(name)}`, undefined, check ? { check: '1' } : undefined);
  }
  /** À passer par `toModulePlan()`. */
  modulePlan(req: ModulePlanRequest): Observable<unknown> {
    return this.call('POST', '/modules/plan', moduleRequestBody(req.modules, req.reinstall, req.with_deps));
  }
  /** Les valeurs de `settings` partent une seule fois ; la réponse n'en contient aucune. */
  moduleInstall(req: ModuleInstallRequest): Observable<ModuleInstallTicket> {
    const body: ModuleInstallRequest = moduleRequestBody(req.modules, req.reinstall, req.with_deps);
    if (req.settings && Object.keys(req.settings).length) body.settings = req.settings;
    return this.call('POST', '/modules/install', body);
  }

  // Relais (chantier « relais », I2) — superutilisateur seulement ; c'est le moteur qui refuse.
  delegations(): Observable<Delegations> { return this.call('GET', '/delegations'); }
  /** Corps vide (I2). */
  delegationAdd(app: string, uid: string): Observable<DelegationAdded> {
    return this.call('PUT', `/delegations/${seg(app)}/${seg(uid)}`);
  }
  delegationRemove(app: string, uid: string): Observable<DelegationRemoved> {
    return this.call('DELETE', `/delegations/${seg(app)}/${seg(uid)}`);
  }
  /** Type de retour `unknown` à dessein : passer par `toRelaisState()`. */
  relais(): Observable<unknown> { return this.call('GET', '/relais'); }
  /** Raison facultative (≤ 200 caractères) ; sans raison, le corps est `{}`. */
  relaisStop(reason?: string | null): Observable<RelaisStopped> {
    const r = (reason ?? '').trim().slice(0, RELAIS_REASON_MAX);
    return this.call('POST', '/relais/stop', r ? { reason: r } : {});
  }
  relaisResume(): Observable<{ suspended: null }> { return this.call('POST', '/relais/resume'); }
  relaisObserve(): Observable<RelaisObserve> { return this.call('POST', '/relais/observe'); }
  /** Campagne (relais-campagne, I1) : corps à construire par `campaignBody()` (`campagne.ts`). */
  relaisCampaign(body: CampaignBody): Observable<CampaignStarted> { return this.call('POST', '/relais/campaign', body); }
  relaisCampaignStop(mode: CampaignStopMode): Observable<CampaignStopped> {
    return this.call('POST', '/relais/campaign/stop', { mode });
  }

  // Nuits (chantier « automatisation-ui », I5) — superutilisateur seulement ; c'est le moteur qui refuse.
  /** Type de retour `unknown` à dessein : passer par `toAutoState()`. */
  auto(): Observable<unknown> { return this.call('GET', '/auto'); }
  /** `n` borné à 1..2000 (I5) ; sans `n`, le défaut du moteur (400). À passer par `toAutoJournal()`. */
  autoJournal(passage: string, n?: number): Observable<unknown> {
    const params = typeof n === 'number' && Number.isFinite(n)
      ? { n: String(Math.min(AUTO_JOURNAL_MAX, Math.max(1, Math.floor(n)))) } : undefined;
    return this.call('GET', `/auto/passages/${seg(passage)}/journal`, undefined, params);
  }
  /** Raison facultative (≤ 200) ; sans raison, le corps est `{}`. Déjà en pause ⇒ la pause existante. */
  autoPause(reason?: string | null): Observable<{ pause: AutoPause }> {
    const r = (reason ?? '').trim().slice(0, AUTO_REASON_MAX);
    return this.call('PUT', '/auto/pause', r ? { reason: r } : {});
  }
  autoResume(): Observable<{ pause: null }> { return this.call('DELETE', '/auto/pause'); }
  /** Les sept jours, tels quels. Rend les réglages (à passer par `toAutoReglages()`). */
  autoCalendar(jours: AutoJour[]): Observable<unknown> {
    return this.call('PUT', '/auto/calendrier', { jours: jours.map(j => ({ jour: j.jour, tache: j.tache, cibles: j.cibles })) });
  }
  /** Retour au calendrier du dépôt. */
  autoCalendarReset(): Observable<unknown> { return this.call('DELETE', '/auto/calendrier'); }
  autoExclus(apps: string[]): Observable<unknown> { return this.call('PUT', '/auto/exclus', { apps: [...apps] }); }
  /** Place la prochaine app de la rotation de `tache`. */
  autoRotation(tache: string, app: string): Observable<unknown> {
    return this.call('PUT', `/auto/rotation/${seg(tache)}`, { app });
  }
  /**
   * Dépôt d'un jeton Claude — ÉCRITURE SEULE : le jeton part une fois, dans le corps, et n'est
   * gardé nulle part par ce client ; la réponse n'en contient aucun.
   */
  autoToken(cible: AutoJetonCible, token: string): Observable<{ cible: AutoJetonCible; present: true; depose_le: string }> {
    return this.call('PUT', `/auto/jetons/${seg(cible)}`, { token: token.trim() });
  }
  /** I7 : prompts des tâches planifiées et du relais. À passer par `toAutoPrompts()`. */
  autoPrompts(): Observable<unknown> { return this.call('GET', '/auto/prompts'); }
  /** Texte effectif d'un prompt (tel quel) ; rend la liste (à passer par `toAutoPrompts()`). */
  autoPromptSave(nom: string, texte: string): Observable<unknown> {
    return this.call('PUT', `/auto/prompts/${seg(nom)}`, { texte });
  }
  /** Revenir au texte du dépôt. */
  autoPromptReset(nom: string): Observable<unknown> { return this.call('DELETE', `/auto/prompts/${seg(nom)}`); }
  /** `tache` n'est envoyée que pour `lancer`, et seulement si elle est donnée. */
  autoRequest(type: AutoDemandeType, tache?: string | null): Observable<{ demande: AutoDemande }> {
    const body: { type: AutoDemandeType; tache?: string } = { type };
    if (type === 'lancer' && tache) body.tache = tache;
    return this.call('POST', '/auto/demandes', body);
  }

  // §4
  job(id: string, tail = 200): Observable<Job> {
    return this.call('GET', `/jobs/${seg(id)}`, undefined, { tail: String(tail) });
  }

  /**
   * Suit un job jusqu'à `terminal: true` (dernier état émis compris), puis se
   * termine. Une interrogation à la fois : un tic qui tombe pendant qu'une
   * réponse est attendue est ignoré. Une erreur (dont le 404 d'un job perdu au
   * redémarrage du moteur) remonte telle quelle à l'abonné.
   */
  watchJob(id: string, periodMs = JOB_POLL_MS, tail = 200): Observable<Job> {
    return timer(0, periodMs).pipe(
      exhaustMap(() => this.job(id, tail)),
      takeWhile(job => !job.terminal, true),
    );
  }
}

// ── Libellés d'affichage (aucune forme du moteur ici) ─────────────────────────

export const STATE_LABELS: Record<ProjectState, string> = {
  running: 'en service',
  partial: 'partiel',
  stopped: 'arrêté',
  never_deployed: 'jamais déployé',
  unknown: 'état inconnu',
};

export const VERDICT_LABELS: Record<TestVerdict, string> = {
  'ok': 'réussis',
  'ko': 'en échec',
  'absent': 'absents',
  'non-lancé': 'non lancés',
};

/** Libellés tolérants : une valeur que ce client ne connaît pas encore est affichée telle quelle. */
export function stateLabel(state: string): string {
  return (STATE_LABELS as Record<string, string>)[state] ?? state;
}
export function verdictLabel(verdict: string): string {
  return (VERDICT_LABELS as Record<string, string>)[verdict] ?? verdict;
}

/**
 * Écart avec GitHub, en clair. `tone` choisit la couleur de la pastille ;
 * un champ absent ou d'un statut que ce client ne connaît pas donne « — ».
 */
export function githubGapLabel(github: GithubGap | null | undefined): { label: string; tone: '' | 'ok' | 'warn' | 'ko' } {
  if (!github || typeof github.status !== 'string') return { label: '—', tone: '' };
  switch (github.status) {
    case 'up_to_date': return { label: 'à jour', tone: 'ok' };
    case 'behind': {
      const n = typeof github.behind === 'number' && github.behind > 0 ? github.behind : null;
      return { label: n === null ? 'en retard sur GitHub' : n === 1 ? '1 commit en retard' : `${n} commits en retard`, tone: 'warn' };
    }
    case 'not_deployed': return { label: 'rien en service', tone: '' };
    case 'unknown': return { label: 'version inconnue', tone: '' };
    case 'unreachable': return { label: 'dépôt injoignable', tone: 'ko' };
    case 'no_repo': return { label: 'pas de dépôt GitHub', tone: '' };
    default: return { label: '—', tone: '' };
  }
}

export interface ProjectSection { key: 'application' | 'outil' | 'autre' | 'tous'; title: string | null; projects: Project[]; }

/**
 * Sections de la liste des projets, d'après `kind` (I6 v10).
 *  - aucun projet ne porte `kind` (moteur qui ne le rend pas encore) : UNE
 *    section sans intertitre, comme avant ;
 *  - sinon « Projets de déploiement » puis « Outils de dev » (les mots du
 *    propriétaire) ; une section
 *    vide n'est pas rendue ; un projet sans `kind` ou d'une nature inconnue
 *    n'est jamais perdu : il va dans « Autres ».
 * L'ordre des projets à l'intérieur d'une section est celui du moteur.
 */
export function projectSections(projects: Project[]): ProjectSection[] {
  if (!projects.some(p => typeof p.kind === 'string')) {
    return projects.length ? [{ key: 'tous', title: null, projects }] : [];
  }
  const apps = projects.filter(p => p.kind === 'application');
  const tools = projects.filter(p => p.kind === 'outil');
  const others = projects.filter(p => p.kind !== 'application' && p.kind !== 'outil');
  const sections: ProjectSection[] = [
    { key: 'application', title: 'Projets de déploiement', projects: apps },
    { key: 'outil', title: 'Outils de dev', projects: tools },
    { key: 'autre', title: 'Autres', projects: others },
  ];
  return sections.filter(s => s.projects.length > 0);
}

/**
 * Les chiffres de l'accueil. `behind` vaut null (« — ») seulement quand il y a
 * des projets et que le moteur ne rend `github` pour aucun : sans projet, le
 * compte est connu, c'est zéro.
 */
export function projectCounts(projects: Project[]): { total: number; running: number; behind: number | null } {
  const known = projects.length === 0 || projects.some(p => !!p.github);
  return {
    total: projects.length,
    running: projects.filter(p => p.state === 'running').length,
    behind: known ? projects.filter(p => p.github?.status === 'behind').length : null,
  };
}

/**
 * Verdict de cloisonnement, en clair. « absent » (aucun test trouvé) n'est
 * JAMAIS présenté comme un succès ; une valeur inconnue non plus.
 */
export function cloisonnementLabel(verdict: string | null | undefined): { label: string; tone: '' | 'ok' | 'warn' | 'ko' } {
  switch (verdict) {
    case 'ok': return { label: 'cloisonnement vérifié', tone: 'ok' };
    case 'ko': return { label: 'cloisonnement en échec', tone: 'ko' };
    case 'absent': return { label: 'aucun test de cloisonnement', tone: 'warn' };
    case 'non-lancé': return { label: 'cloisonnement non testé', tone: '' };
    default: return { label: verdict ? `cloisonnement : ${verdict}` : 'cloisonnement : inconnu', tone: 'warn' };
  }
}

/** Bilan d'un « Tout tester » : tout est bon seulement si CHAQUE app a le verdict « ok ». */
export function runAllSummary(results: { verdict: string }[] | null | undefined): { ok: number; ko: number; absent: number; other: number; allOk: boolean } {
  const list = results ?? [];
  const n = (v: string) => list.filter(r => r.verdict === v).length;
  const ok = n('ok'), ko = n('ko'), absent = n('absent');
  return { ok, ko, absent, other: list.length - ok - ko - absent, allOk: list.length > 0 && ok === list.length };
}

/** Lien navigable d'un dépôt (`….git` → page GitHub). */
export function repoPage(repoUrl: string | null): string | null {
  if (!repoUrl || !/^https:\/\//.test(repoUrl)) return null;
  return repoUrl.replace(/\.git$/, '');
}

/**
 * Une URL d'outil rendue par le moteur (éditeur, pgAdmin) est suivie par
 * `location.replace`, hors de l'assainissement d'Angular : on n'y va que si
 * elle est sur l'origine du lab, en https, sous le préfixe attendu.
 */
function isLabToolUrl(url: unknown, origin: string, prefix: string): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.origin === origin && u.protocol === 'https:' && u.pathname.startsWith(prefix);
  } catch {
    return false;
  }
}

/** Espace de travail : `/ws/` (I3). */
export function isWorkspaceUrl(url: unknown, origin: string): url is string {
  return isLabToolUrl(url, origin, '/ws/');
}

/** Le fichier d'espace VS Code de la disposition « conversation » (claude-code-app-builder v3, I1). */
export const CONVERSATION_WORKSPACE = '/tmp/lab-ws/conversation.code-workspace';

/**
 * L'URL rendue est-elle bien celle de la cible DEMANDÉE ?
 *  - `editor` : `/ws/<uid>/…` hors `_chat`, sans paramètre `workspace` ;
 *  - `conversation` (v3) : exactement `/ws/<uid>/` avec
 *    `workspace=/tmp/lab-ws/conversation.code-workspace` ;
 *  - `chat-vibe` : exactement `/ws/<uid>/_chat/` avec `agent=vibe`.
 * Un moteur qui ignorerait `target` rendrait l'URL de l'éditeur : on ne l'ouvre
 * pas à la place d'une conversation (sur un téléphone, ce serait VS Code complet
 * dans l'onglet courant).
 */
export function isWorkspaceTargetUrl(url: unknown, origin: string, target: WorkspaceTarget): url is string {
  if (!isWorkspaceUrl(url, origin)) return false;
  const u = new URL(url);
  const root = /^\/ws\/[^/]+\/$/.test(u.pathname);
  switch (target) {
    case 'editor':
      return !/^\/ws\/[^/]+\/_chat(\/|$)/.test(u.pathname) && !u.searchParams.has('workspace');
    case 'conversation':
      return root && u.searchParams.getAll('workspace').length === 1
        && u.searchParams.get('workspace') === CONVERSATION_WORKSPACE;
    case 'chat-vibe':
      return /^\/ws\/[^/]+\/_chat\/$/.test(u.pathname) && u.searchParams.get('agent') === 'vibe';
    default:
      return false;
  }
}

/** Libellés des trois ouvertures — un seul endroit pour la liste et la page d'un projet. */
export const WORKSPACE_TARGET_TEXT: Record<WorkspaceTarget, { label: string; opening: string; unexpected: string }> = {
  'editor': { label: 'VS Code', opening: "Ouverture de l'éditeur… (jusqu'à 30 secondes)",
              unexpected: "Le moteur a rendu une adresse d'éditeur inattendue : elle n'a pas été ouverte." },
  'conversation': { label: 'Claude', opening: "Ouverture de la conversation Claude… (jusqu'à 30 secondes)",
                    unexpected: "Le moteur a rendu une adresse de conversation inattendue : elle n'a pas été ouverte." },
  'chat-vibe': { label: 'Mistral Vibe', opening: "Ouverture de la conversation Mistral Vibe… (jusqu'à 30 secondes)",
                 unexpected: "Le moteur a rendu une adresse de conversation inattendue : elle n'a pas été ouverte." },
};

/** pgAdmin d'un dev : `/pg/` (I9). */
export function isPgadminUrl(url: unknown, origin: string): url is string {
  return isLabToolUrl(url, origin, '/pg/');
}

/** Règle du moteur pour une clé de variable (API.md §3.4). */
export const ENV_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Règle d'I1 pour un nom de projet — simple confort de saisie, `check-name` fait foi. */
export const APP_NAME_RE = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;
