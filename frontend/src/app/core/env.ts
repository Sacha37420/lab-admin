/**
 * Configuration injectée au démarrage du conteneur (`assets/env.js`, écrit par
 * `nginx-entrypoint.sh`). UN SEUL endroit lit `window.__env`.
 */
export interface LabEnv {
  keycloakUrl?: string;
  keycloakRealm?: string;
  keycloakClientId?: string;
  appUrl?: string;
  apiUrl?: string;
  engineUrl?: string;
  storageUrl?: string;
  oauthHubUrl?: string;
  /** API d'oauth-hub (contrat modal-ia I6). Absente : pas de carte « IA (Modal) ». */
  oauthHubApiUrl?: string;
  appBuilderUrl?: string;
  /** API d'App Builder (chantier app-builder-lab, I3). Absente : pas de bloc « Mes spécifications ». */
  appBuilderApiUrl?: string;
  codeServerUrl?: string;
}

export function labEnv(): LabEnv {
  return (window as unknown as { __env?: LabEnv }).__env ?? {};
}

/** Base de l'API de lab-admin lui-même (pages d'administration). */
export function apiUrl(): string {
  return labEnv().apiUrl ?? 'http://localhost:8083';
}

/** Base de l'API web du moteur (`/mcp/api`), sans barre finale. */
export function engineUrl(): string {
  return (labEnv().engineUrl ?? `${window.location.origin}/mcp/api`).replace(/\/+$/, '');
}

/** Base de l'API d'App Builder, sans barre finale ; `null` si elle n'est pas configurée. */
export function appBuilderApiUrl(): string | null {
  const url = labEnv().appBuilderApiUrl;
  return typeof url === 'string' && url.trim() ? url.trim().replace(/\/+$/, '') : null;
}

/** Base de l'API d'oauth-hub, sans barre finale ; `null` si elle n'est pas configurée. */
export function oauthHubApiUrl(): string | null {
  const url = labEnv().oauthHubApiUrl;
  return typeof url === 'string' && url.trim() ? url.trim().replace(/\/+$/, '') : null;
}

/** Application d'oauth-hub dont l'espace de travail du lab tire sa clé Modal (contrat modal-ia I6). */
export const LAB_WORKSPACE_AI_APP = 'lab-workspace';

/**
 * oauth-hub (contrat modal-ia I6) : le jeton n'y part que vers CES chemins EXACTS — jamais vers
 * un préfixe (`/api/ai/lab-workspace/activate`, `/api/keys/<slug>/credential/`, le jeton GitHub…
 * restent sans jeton). Lecture de la carte « IA (Modal) » (`/api/keys/`, `/api/ai/`), remise de
 * la clé de l'espace (`…/key`) et son retrait si la remise échoue (`…/rotate`).
 */
export function tokenExactUrls(): string[] {
  const hub = oauthHubApiUrl();
  if (!hub) return [];
  return [
    `${hub}/api/keys/`,
    `${hub}/api/ai/`,
    `${hub}/api/ai/${LAB_WORKSPACE_AI_APP}/key`,
    `${hub}/api/ai/${LAB_WORKSPACE_AI_APP}/rotate`,
  ];
}

/**
 * Les SEULES adresses auxquelles le jeton de l'utilisateur est joint
 * (`auth.interceptor.ts`, `token-scope.ts`) : l'API de lab-admin, le moteur,
 * l'API de remise d'App Builder si elle est configurée — plus les chemins exacts
 * d'oauth-hub de `tokenExactUrls()`. `/ws/` n'y entre JAMAIS.
 */
export function tokenBases(): string[] {
  const bases = [apiUrl(), engineUrl()];
  const builder = appBuilderApiUrl();
  // Seulement l'API de remise : c'est la seule partie d'App Builder qui accepte ce jeton.
  if (builder) bases.push(`${builder}/api/handoff`);
  return bases;
}
