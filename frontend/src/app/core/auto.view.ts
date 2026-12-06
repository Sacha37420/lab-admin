/**
 * Page « Automatisation » (chantier « automatisation-ui », contrat v3, I6) — logique pure, sans
 * Angular, testée par `auto.spec.ts` (`npm run test:engine`). Les formes du moteur (I5) sont dans
 * `engine.client.ts`.
 */
import { Observable, catchError, map, of } from 'rxjs';
import {
  AUTO_ROTATION_MAX, AUTO_ROTATION_MIN, AutoDemandeResultat, AutoJeton, AutoJetonCible, AutoJour, AutoPrompt,
  AutoReglages, AutoState,
  EngineClient, EngineError, toEngineError,
} from './engine.client';

export type Tone = '' | 'ok' | 'warn' | 'ko';

/**
 * Onglets de `/automatisation` (`?onglet=`, I6 v3) : `planifiees` (alias `nuits`), `relais`,
 * `prompts` ; toute autre valeur ⇒ `planifiees`.
 */
export type AutoTab = 'planifiees' | 'relais' | 'prompts';
export function tabFromQuery(v: unknown): AutoTab {
  return v === 'relais' || v === 'prompts' ? v : 'planifiees';
}
/** `/relais` (ancienne page) ⇒ l'onglet « Relais » ; URL absolue, lue par le routeur avec sa requête. */
export const RELAIS_REDIRECT = '/automatisation?onglet=relais';

// ── Libellés ──────────────────────────────────────────────────────────────────

const STATUT_TEXT: Record<string, { label: string; tone: Tone }> = {
  en_cours: { label: 'en cours', tone: 'warn' },
  fini: { label: 'terminé', tone: 'ok' },
  limite: { label: 'interrompu (heure de fin ou limite d\'usage)', tone: 'warn' },
  auth: { label: 'jeton Claude refusé', tone: 'ko' },
  echec: { label: 'échec (clone, docker ou verrou)', tone: 'ko' },
  refuse: { label: 'correctif refusé', tone: 'ko' },
  manque: { label: 'pas de passage à 0 h', tone: 'warn' },
};
/** Statut d'un passage (I2) ; une valeur inconnue est affichée telle quelle. */
export function statutLabel(statut: string): { label: string; tone: Tone } {
  return STATUT_TEXT[statut] ?? { label: statut || 'inconnu', tone: 'warn' };
}

const DEMANDE_TEXT: Record<string, string> = {
  lancer: 'lancer un passage',
  rattraper: 'rattraper la nuit',
  verifier: 'vérifier les tâches planifiées',
  'verifier-relais': 'vérifier le relais',
};
export function demandeLabel(type: string, tache?: string | null): string {
  const base = DEMANDE_TEXT[type] ?? type;
  return type === 'lancer' && tache ? `${base} (${tache})` : base;
}

/** Résultat d'une demande (I3) : code 0 ⇒ réussi, 75 ⇒ un passage tenait le verrou. */
export function resultLabel(r: AutoDemandeResultat): { label: string; tone: Tone } {
  if (r.code === 0) return { label: 'terminée', tone: 'ok' };
  if (r.code === 75) return { label: 'refusée : un passage est déjà en cours (code 75)', tone: 'warn' };
  if (r.code === null) return { label: 'code inconnu', tone: 'warn' };
  return { label: `en échec (code ${r.code})`, tone: 'ko' };
}

export const JOURS = ['', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export function jourLabel(jour: number): string { return JOURS[jour] ?? String(jour); }

const FIELD_TEXT: Record<string, string> = {
  reason: 'Raison', jours: 'Calendrier', apps: 'Exclusions', app: 'Application', tache: 'Tâche',
  token: 'Jeton', type: 'Demande', texte: 'Texte',
};

/**
 * Message lisible pour une erreur d'I5 (v2). Les codes propres aux nuits ont un texte fixe ; un
 * `invalid` porte le nom du champ refusé et le `detail` du moteur (première ligne d'auto.sh pour
 * le calendrier). Aucun texte d'erreur ne contient un jeton : le moteur n'en renvoie jamais.
 */
export function autoErrorText(e: EngineError): string {
  switch (e.code) {
    case 'forbidden': return 'Réservé au superutilisateur : le moteur a refusé cette action.';
    case 'demande_en_cours': return 'Une demande est déjà en attente ou en cours : attendez son résultat avant d\'en déposer une autre.';
    case 'paused': return 'Les tâches planifiées sont en pause : reprenez-les avant de lancer ou de rattraper un passage.';
    case 'auto_unavailable': return 'État des tâches planifiées illisible : auto.sh a échoué côté hôte. Réessayez ; si cela persiste, voir `auto.sh reglages --json` sur l\'hôte.';
    case 'invalid': {
      const label = e.field ? FIELD_TEXT[e.field] ?? e.field : '';
      return label ? `${label} refusé(e) : ${e.detail}` : e.detail;
    }
    default: return e.detail;
  }
}

// ── Rafraîchissement ─────────────────────────────────────────────────────────

/** Tic de la page (seulement visible) ; la relecture n'a lieu que si `refreshDue`. */
export const AUTO_TICK_MS = 5_000;
/** Une demande en attente ou en cours : relecture toutes les 5 s. */
export const AUTO_ACTIVE_MS = 5_000;
/** Sinon : toutes les 60 s (un passage de nuit peut changer d'état). */
export const AUTO_IDLE_MS = 60_000;

export function refreshDue(state: AutoState | null, lastMs: number | null, nowMs: number): boolean {
  if (lastMs === null || state === null) return true;
  const period = state.demande ? AUTO_ACTIVE_MS : AUTO_IDLE_MS;
  return nowMs - lastMs >= period - 50;
}

// ── Calendrier ───────────────────────────────────────────────────────────────

/** Une ligne éditable : `tache` vide ⇒ aucun passage ce jour. */
export interface CalRow { jour: number; tache: string; mode: 'rotation' | 'fixe'; n: number; cibles: string[]; }

const ROTATION_RE = /^rotation:([0-9]{1,2})$/;

export function toCalRows(jours: AutoJour[]): CalRow[] {
  return jours.map(j => {
    if (!j.tache || !j.cibles) return { jour: j.jour, tache: '', mode: 'rotation', n: 2, cibles: [] };
    const m = ROTATION_RE.exec(j.cibles);
    return m
      ? { jour: j.jour, tache: j.tache, mode: 'rotation', n: Number(m[1]), cibles: [] }
      : { jour: j.jour, tache: j.tache, mode: 'fixe', n: 2, cibles: j.cibles.split(',').filter(c => c !== '') };
  });
}

/** Corps de `PUT /auto/calendrier` : `tache` et `cibles` nulles ensemble. */
export function fromCalRows(rows: CalRow[]): AutoJour[] {
  return rows.map(r => {
    if (!r.tache) return { jour: r.jour, tache: null, cibles: null };
    const cibles = r.mode === 'rotation' ? `rotation:${r.n}` : r.cibles.join(',');
    return { jour: r.jour, tache: r.tache, cibles };
  });
}

/** Contrôles de confort avant l'envoi (auto.sh reste juge) ; liste vide ⇒ envoyable. */
export function calProblems(rows: CalRow[], taches: string[], ciblesFixes: string[]): string[] {
  const out: string[] = [];
  if (rows.length !== 7) out.push('Le calendrier doit compter sept jours.');
  for (const r of rows) {
    if (!r.tache) continue;
    const j = jourLabel(r.jour);
    if (!taches.includes(r.tache)) out.push(`${j} : tâche « ${r.tache} » inconnue.`);
    if (r.mode === 'rotation') {
      if (!Number.isInteger(r.n) || r.n < AUTO_ROTATION_MIN || r.n > AUTO_ROTATION_MAX) {
        out.push(`${j} : rotation de ${AUTO_ROTATION_MIN} à ${AUTO_ROTATION_MAX} applications.`);
      }
    } else if (!r.cibles.length) {
      out.push(`${j} : choisissez au moins une cible.`);
    } else {
      const unknown = r.cibles.filter(c => !ciblesFixes.includes(c));
      if (unknown.length) out.push(`${j} : cible(s) inconnue(s) : ${unknown.join(', ')}.`);
    }
  }
  return out;
}

export function sameCalendar(a: AutoJour[], b: AutoJour[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Libellé d'une cible : `_racine` est le dépôt racine. */
export function cibleLabel(c: string): string { return c === '_racine' ? 'dépôt racine' : c; }

/** Lecture d'un `cibles` du calendrier. */
export function ciblesLabel(cibles: string | null): string {
  if (!cibles) return '—';
  const m = ROTATION_RE.exec(cibles);
  if (m) return `rotation : ${m[1]} application(s)`;
  return cibles.split(',').map(cibleLabel).join(', ');
}

// ── Jetons (écriture seule) ──────────────────────────────────────────────────

export type TokenResult = { ok: true; jeton: AutoJeton } | { ok: false; error: string };

/**
 * Dépôt d'un jeton : `raw` part une fois dans le corps de `PUT /auto/jetons/<cible>` et n'est
 * conservé nulle part ; le résultat ne le contient jamais (seulement `present`/`depose_le`, ou le
 * message d'erreur). Le composant vide son champ AVANT l'appel.
 */
export function depositToken(client: EngineClient, cible: AutoJetonCible, raw: string): Observable<TokenResult> {
  if (!raw.trim()) return of({ ok: false, error: 'Collez le jeton Claude (claude setup-token) avant d\'enregistrer.' });
  return client.autoToken(cible, raw).pipe(
    map((r): TokenResult => ({ ok: true, jeton: { present: r?.present === true, depose_le: typeof r?.depose_le === 'string' ? r.depose_le : null } })),
    catchError(err => of<TokenResult>({ ok: false, error: autoErrorText(toEngineError(err)) })),
  );
}

// ── Déclenchement (I10) ──────────────────────────────────────────────────────

/** « 0 0 * * * » ⇒ « chaque jour à 0 h 00 » ; toute autre forme est rendue telle quelle. */
export function cronLabel(cron: string): string {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(cron.trim());
  if (!m) return cron ? `cron « ${cron} »` : '—';
  return `chaque jour à ${Number(m[2])} h ${m[1].padStart(2, '0')}`;
}

/** « 05:00 » ⇒ « 5 h 00 ». */
export function hourLabel(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  return m ? `${Number(m[1])} h ${m[2]}` : (hhmm || '—');
}

/** « 09:00-23:00 » ⇒ « de 9 h 00 à 23 h 00 ». */
export function plageLabel(plage: string): string {
  const m = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(plage.trim());
  return m ? `de ${hourLabel(m[1])} à ${hourLabel(m[2])}` : (plage || '—');
}

/** 300 ⇒ « 5 h » ; 45 ⇒ « 45 min » ; 90 ⇒ « 1 h 30 ». */
export function minutesLabel(min: number | null): string {
  if (min === null || min < 0) return '—';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? (m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`) : `${m} min`;
}

/** 300 ⇒ « 5 min » ; 45 ⇒ « 45 s ». */
export function secondsLabel(s: number | null): string {
  if (s === null || s < 0) return '—';
  return s >= 60 && s % 60 === 0 ? `${s / 60} min` : `${s} s`;
}

const SOURCE_TEXT: Record<string, string> = {
  decision: 'issues étiquetées « décidé »',
  pr_nuit: 'PR ouvertes par les tâches planifiées',
  propose: 'propositions des rapports (« Non corrigé — proposé »)',
  feuille: 'prochain lot « à faire » de FEUILLE_DE_ROUTE.md',
};
/** Source du développeur IA (I9) ; `label` remplace « décidé » par l'étiquette réglée. */
export function relaisSourceLabel(source: string, label = ''): string {
  if (source === 'decision' && label) return `issues étiquetées « ${label} »`;
  return SOURCE_TEXT[source] ?? source;
}

// ── Prompts (I7) ─────────────────────────────────────────────────────────────

const ROLE_TEXT: Record<string, string> = {
  commun: 'commun à toutes les tâches (lu en premier)',
  tache: 'tâche',
  suite: 'suite (phase 2, si la charge est faible)',
  correction: 'correction (tests rouges)',
  reprise: 'reprise d\'une session coupée',
  'relais-commun': 'commun au développeur IA',
  'relais-source': 'selon la source de l\'élément',
  'relais-correction': 'correction (tests rouges)',
};
export function roleLabel(p: Pick<AutoPrompt, 'role' | 'tache' | 'source_relais'>): string {
  if (p.role === 'tache' && p.tache) return `tâche « ${p.tache} »`;
  if (p.role === 'suite' && p.tache) return `suite de « ${p.tache} » (phase 2, si la charge est faible)`;
  if (p.role === 'relais-source' && p.source_relais) return `source : ${relaisSourceLabel(p.source_relais)}`;
  return ROLE_TEXT[p.role] ?? p.role;
}

export const FAMILLE_TEXT: Record<string, string> = { nuits: 'Tâches planifiées', relais: 'Développeur IA' };
export function familleLabel(f: string): string { return FAMILLE_TEXT[f] ?? f; }

/** Prompts groupés par famille (tâches planifiées, puis développeur IA, puis inconnues), ordre du moteur. */
export function promptGroups(prompts: AutoPrompt[]): { famille: string; label: string; prompts: AutoPrompt[] }[] {
  const order = ['nuits', 'relais', ...prompts.map(p => p.famille).filter(f => f !== 'nuits' && f !== 'relais')];
  return [...new Set(order)]
    .map(f => ({ famille: f, label: familleLabel(f), prompts: prompts.filter(p => p.famille === f) }))
    .filter(g => g.prompts.length > 0);
}

/** Marqueur `{{nom}}` exact (I7) : accolades doubles, minuscules. */
const MARKER_RE = /\{\{([a-z]+)\}\}/g;

export interface TextPart { text: string; marqueur: string | null; }
/** Découpe un texte en morceaux, chaque marqueur `{{nom}}` isolé (pour la mise en évidence). */
export function splitMarkers(texte: string): TextPart[] {
  const out: TextPart[] = [];
  let last = 0;
  for (const m of texte.matchAll(MARKER_RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ text: texte.slice(last, i), marqueur: null });
    out.push({ text: m[0], marqueur: m[1] });
    last = i + m[0].length;
  }
  if (last < texte.length) out.push({ text: texte.slice(last), marqueur: null });
  return out;
}

/** Marqueurs présents dans un texte, sans doublon, dans l'ordre d'apparition. */
export function markersIn(texte: string): string[] {
  return [...new Set([...texte.matchAll(MARKER_RE)].map(m => m[1]))];
}

/** Marqueurs du texte qui ne sont pas dans la liste de la famille (auto.sh les refusera). */
export function unknownMarkers(texte: string, known: string[]): string[] {
  return markersIn(texte).filter(m => !known.includes(m));
}

/** Remplace chaque marqueur connu par sa valeur ; un marqueur sans valeur est laissé tel quel. */
export function renderPrompt(texte: string, values: Record<string, string>): string {
  return texte.replace(MARKER_RE, (all, nom: string) => Object.prototype.hasOwnProperty.call(values, nom) ? values[nom] : all);
}

/**
 * Valeurs d'exemple pour l'aperçu d'un prompt (substitution côté écran, à titre indicatif — I6).
 * `today` au format AAAA-MM-JJ. Le dépôt est montré « <propriétaire>/<app> » : l'écran ne le connaît pas.
 */
export function previewValues(p: AutoPrompt, app: string, reglages: AutoReglages | null, today: string): Record<string, string> {
  if (p.famille === 'relais') {
    const fin = /-(\d{1,2}:\d{2})$/.exec(reglages?.relais.plage ?? '')?.[1] ?? '23:00';
    const source = p.source_relais ?? 'decision';
    return {
      app, depot: `<propriétaire>/${app}`, element: `${source === 'feuille' ? 'feuille' : 'exemple'}-${app}-1`,
      source, phase: p.role === 'relais-correction' ? 'correction' : 'principale', fin,
    };
  }
  const tache = p.tache ?? reglages?.calendrier.taches[0] ?? 'securite';
  return { tache, date: today, cibles: app, fin: reglages?.planification?.fin || '05:00' };
}
