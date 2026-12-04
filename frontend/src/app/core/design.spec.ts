/**
 * `/concevoir/<spec_id>` contre un moteur SIMULÉ, réponses conformes au contrat
 * claude-code-app-builder v3 (I1) — le moteur réel n'est pas encore à jour.
 *
 *     npm run test:engine
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEVER, Observable, of, throwError } from 'rxjs';
import {
  EngineClient, EngineRequest, Me, WorkspaceInfo, conceptionLabel, isSpecId, workspaceMode,
} from './engine.client';
import { DESIGN_ERROR_TEXT, DesignOpener, DesignState, designErrorText, parseSpecId } from './design';

const ORIGIN = 'https://lab.exemple.fr';
const URL_OK = `${ORIGIN}/ws/hassan/?workspace=/tmp/lab-ws/conversation.code-workspace&ticket=abc`;

const ME: Me = {
  username: 'hassan', uid: 'hassan', is_superuser: false, eligible: true, ineligible_reason: null,
  initialized: true, github_linked: true, github: null,
  database: { host: 'postgres', name: 'dev_hassan', user: 'dev_hassan' },
  mcp_url: `${ORIGIN}/mcp`, oauth_hub_url: `${ORIGIN}/oauth-hub/`, workspace: { open: false },
  scope_app: null, viewed_as: null, remaining: [],
};

/** Réponse 200 d'I1, recopiée du contrat. */
function opened(specId: number, url = URL_OK) {
  return {
    url, target: 'conversation',
    workspace: { open: true, mode: 'conception', app: null, spec_id: specId, opened_by: 'hassan',
                 opened_at: '2026-12-04T10:00:00Z', github_token: false, git_identity: false },
  };
}

/** Moteur simulé : `me` et `designOpen` répondent ce qu'on leur donne ; chaque appel est noté. */
function engine(opts: { me?: () => Observable<unknown>; open?: (req: EngineRequest) => Observable<unknown> }) {
  const calls: EngineRequest[] = [];
  const client = new EngineClient(req => {
    calls.push(req);
    if (req.path === '/me') return opts.me ? opts.me() : of(ME);
    if (req.path === '/design/workspace') return opts.open ? opts.open(req) : of(opened(12));
    return throwError(() => ({ status: 404, error: { error: 'not_found', detail: 'route inconnue' } }));
  });
  return { client, calls };
}

function run(client: EngineClient, raw: string | null, timeoutMs?: number) {
  const states: DesignState[] = [];
  const opener = new DesignOpener(client, raw, ORIGIN, s => states.push(s), timeoutMs);
  opener.start();
  return { opener, states, last: () => states[states.length - 1] };
}

const err = (status: number, body: unknown) => () => throwError(() => ({ status, error: body }));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

test('parseSpecId : entier ≥ 1 en chiffres décimaux, rien d\'autre', () => {
  assert.equal(parseSpecId('12'), 12);
  assert.equal(parseSpecId('1'), 1);
  for (const bad of [null, undefined, '', '0', '-1', '+12', '012', '1e3', '12.0', '12 ', ' 12', 'abc', 'true',
                     '0x10', '99999999999999999', '１２']) {
    assert.equal(parseSpecId(bad as string | null), null, String(bad));
  }
});

test('id invalide : message fixe, AUCUN appel au moteur', () => {
  for (const raw of [null, '0', 'abc', '-3', '1.5']) {
    const { client, calls } = engine({});
    const { states } = run(client, raw);
    assert.deepEqual(states, [{ kind: 'invalid' }], String(raw));
    assert.equal(calls.length, 0);
  }
});

test('espace fermé : POST /design/workspace {spec_id}, puis redirection vers l\'URL rendue', () => {
  const { client, calls } = engine({});
  const { states } = run(client, '12');
  assert.deepEqual(states.map(s => s.kind), ['checking', 'opening', 'redirect']);
  assert.deepEqual(calls, [
    { method: 'GET', path: '/me' },
    { method: 'POST', path: '/design/workspace', body: { spec_id: 12 } },
  ]);
  assert.deepEqual(states[2], { kind: 'redirect', url: URL_OK });
});

test('espace déjà en conception (même spec ou une autre) : pas de confirmation', () => {
  for (const ws of [
    { open: true, mode: 'conception', app: null, spec_id: 12 },
    { open: true, mode: 'conception', app: null, spec_id: 7 },
  ] as WorkspaceInfo[]) {
    const { client, calls } = engine({ me: () => of({ ...ME, workspace: ws }) });
    const { last } = run(client, '12');
    assert.equal(last().kind, 'redirect');
    assert.equal(calls.length, 2);
  }
});

test('espace ouvert sur un projet (mode absent ⇒ projet) : confirmation, Continuer ⇒ POST', () => {
  for (const ws of [
    { open: true, app: 'mon-app', opened_by: 'hassan' },                 // moteur antérieur : pas de `mode`
    { open: true, mode: 'projet', app: 'mon-app', opened_by: 'hassan' },
  ] as WorkspaceInfo[]) {
    const { client, calls } = engine({ me: () => of({ ...ME, workspace: ws }) });
    const { opener, states, last } = run(client, '12');
    assert.deepEqual(last(), { kind: 'confirm', app: 'mon-app' });
    assert.equal(calls.length, 1, 'rien n\'est ouvert avant la confirmation');
    opener.confirm();
    assert.deepEqual(states.map(s => s.kind), ['checking', 'confirm', 'opening', 'redirect']);
    assert.deepEqual(states[2], { kind: 'opening', replacing: 'mon-app' });
    assert.deepEqual(calls[1], { method: 'POST', path: '/design/workspace', body: { spec_id: 12 } });
  }
});

test('confirmation : Annuler ne ferme ni n\'ouvre rien ; un second clic est sans effet', () => {
  const { client, calls } = engine({ me: () => of({ ...ME, workspace: { open: true, app: 'mon-app' } }) });
  const { opener, last } = run(client, '12');
  opener.cancel();
  assert.deepEqual(last(), { kind: 'cancelled', app: 'mon-app' });
  opener.confirm();
  opener.cancel();
  assert.deepEqual(last(), { kind: 'cancelled', app: 'mon-app' });
  assert.equal(calls.length, 1);
});

test('chaque erreur d\'I1 : une phrase fixe par code, jamais de redirection', () => {
  const cases: [number, Record<string, unknown>, string][] = [
    [400, { error: 'invalid', detail: 'spec_id invalide', field: 'spec_id' }, 'invalid'],
    [429, { error: 'workspace_limit', detail: 'Trop d\'espaces.', open: 3, max: 3 }, 'workspace_limit'],
    [401, { error: 'unauthorized', detail: 'jeton absent' }, 'unauthorized'],
    [403, { error: 'forbidden', detail: 'pas un dev inscrit' }, 'forbidden'],
    [500, { error: 'failed', detail: 'échec' }, 'failed'],
    [503, { error: 'unavailable', detail: 'image absente' }, 'unavailable'],
    [409, { error: 'not_initialized', detail: 'D-pas-inscrit' }, 'not_initialized'],
    [423, { error: 'busy', detail: 'D-occupe' }, 'busy'],
    [502, { error: 'upstream', detail: 'D-amont', service: 'gateway' }, 'upstream'],
  ];
  for (const [status, body, code] of cases) {
    const { client } = engine({ open: err(status, body) });
    const { states, last } = run(client, '12');
    assert.deepEqual(states.map(s => s.kind), ['checking', 'opening', 'error'], code);
    assert.deepEqual(last(), { kind: 'error', code, text: DESIGN_ERROR_TEXT[code] });
    // La phrase est la NÔTRE, jamais le `detail` du moteur.
    assert.ok(!(last() as { text: string }).text.includes(String(body['detail'])));
  }
});

test('moteur injoignable, réponse sans code, code inconnu : phrases fixes', () => {
  const nothing = engine({ open: err(0, null) });
  assert.deepEqual(run(nothing.client, '12').last(), { kind: 'error', code: 'no_engine', text: DESIGN_ERROR_TEXT['no_engine'] });
  const weird = engine({ open: err(418, { oops: 1 }) });
  assert.deepEqual(run(weird.client, '12').last(), { kind: 'error', code: 'unexpected', text: designErrorText('unexpected') });
  const other = engine({ open: err(409, { error: 'job_exists', detail: 'occupé' }) });
  const o = run(other.client, '12').last();
  assert.equal(o.kind, 'error');
  assert.equal((o as { text: string }).text, designErrorText('zzz'));
  assert.ok(!(o as { text: string }).text.includes('occupé'));
});

test('erreur de GET /me : rendue, sans POST', () => {
  const { client, calls } = engine({ me: err(401, { error: 'unauthorized', detail: 'x' }) });
  const { last } = run(client, '12');
  assert.deepEqual(last(), { kind: 'error', code: 'unauthorized', text: DESIGN_ERROR_TEXT['unauthorized'] });
  assert.equal(calls.length, 1);
});

test('URL inattendue (autre origine, http, conversation, hors /ws/) : pas suivie', () => {
  for (const url of ['https://evil.exemple/ws/hassan/?workspace=/tmp/lab-ws/conversation.code-workspace&ticket=a',
                     `http://lab.exemple.fr/ws/hassan/?workspace=/tmp/lab-ws/conversation.code-workspace&ticket=a`,
                     `${ORIGIN}/ws/hassan/?ticket=a`,                                   // VS Code complet : pas la forme d'I1 v3
                     `${ORIGIN}/ws/hassan/_chat/?agent=claude&ticket=a`, `${ORIGIN}/lab-admin/`, 'javascript:alert(1)', '']) {
    const { client } = engine({ open: () => of(opened(12, url)) });
    const { last } = run(client, '12');
    assert.deepEqual(last(), { kind: 'error', code: 'unexpected_url', text: DESIGN_ERROR_TEXT['unexpected_url'] }, url);
  }
});

test('délai dépassé : message fixe ; « Réessayer » rejoue tout', async () => {
  let slow = true;
  const { client, calls } = engine({ open: () => (slow ? NEVER : of(opened(12))) });
  const { opener, last } = run(client, '12', 20);
  assert.equal(last().kind, 'opening');
  await sleep(60);
  assert.deepEqual(last(), { kind: 'error', code: 'timeout', text: DESIGN_ERROR_TEXT['timeout'] });
  slow = false;
  opener.start();
  assert.equal(last().kind, 'redirect');
  assert.deepEqual(calls.map(c => c.method + ' ' + c.path), ['GET /me', 'POST /design/workspace', 'GET /me', 'POST /design/workspace']);
});

test('le délai client par défaut est d\'au moins 90 s (I4)', async () => {
  const { DESIGN_TIMEOUT_MS } = await import('./design');
  assert.ok(DESIGN_TIMEOUT_MS >= 90_000);
});

test('stop() : une réponse arrivée après la sortie de la page ne redirige pas', () => {
  let deliver: ((v: unknown) => void) | null = null;
  const { client } = engine({ open: () => new Observable(sub => { deliver = v => { sub.next(v); sub.complete(); }; }) });
  const { opener, last } = run(client, '12');
  opener.stop();
  deliver!(opened(12));
  assert.equal(last().kind, 'opening');
});

test('workspaceMode / isSpecId / conceptionLabel : mode absent ⇒ projet', () => {
  assert.equal(workspaceMode(null), null);
  assert.equal(workspaceMode(undefined), null);
  assert.equal(workspaceMode({ open: false }), null);
  assert.equal(workspaceMode({ open: true, app: 'mon-app' }), 'projet');
  assert.equal(workspaceMode({ open: true, mode: 'projet', app: 'mon-app' }), 'projet');
  assert.equal(workspaceMode({ open: true, mode: 'conception', app: null, spec_id: 12 }), 'conception');
  // conception sans spec_id utilisable : ni affichable ni rouvrable
  assert.equal(workspaceMode({ open: true, mode: 'conception', app: null }), 'projet');
  assert.equal(workspaceMode({ open: true, mode: 'conception', app: null, spec_id: 0 }), 'projet');
  assert.equal(workspaceMode({ open: true, mode: 'autre' as never, app: 'x' }), 'projet');
  assert.equal(isSpecId(12), true);
  for (const v of [0, -1, 1.5, '12', true, null, NaN]) assert.equal(isSpecId(v), false, String(v));
  assert.equal(conceptionLabel(12), 'Conception (spec n° 12)');
});

test('routes d\'I1 : POST et DELETE /design/workspace', async () => {
  const calls: EngineRequest[] = [];
  const client = new EngineClient(req => { calls.push(req); return of({ closed: true }); });
  client.designOpen(5).subscribe();
  client.designClose().subscribe();
  assert.deepEqual(calls, [
    { method: 'POST', path: '/design/workspace', body: { spec_id: 5 } },
    { method: 'DELETE', path: '/design/workspace' },
  ]);
});
