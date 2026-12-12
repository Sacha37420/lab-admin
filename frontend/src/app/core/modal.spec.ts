/** IA (Modal), contrat modal-ia I6 — `npm run test:engine`. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carriesToken } from './token-scope';
import {
  costLabel, endpointOf, handoffBody, hubLinks, readAi, readHandoff, readKeyResponse, readKeys,
  readWorkspace, workspaceModalUrl, workspaceModel, hubAiError, ModalKey,
} from './modal.client';
import { manageHref, readAiError } from '../shared/lab-ai/lab-ai';

const ORIGIN = 'https://lab.example.org';
const BASES = ['https://lab.example.org/lab-admin-api', 'https://lab.example.org/mcp/api'];
const HUB = 'https://lab.example.org/oauth-hub-api';
/** Ce que rend `tokenExactUrls()` en service. */
const EXACT = [`${HUB}/api/keys/`, `${HUB}/api/ai/`, `${HUB}/api/ai/lab-workspace/key`, `${HUB}/api/ai/lab-workspace/rotate`];

test('oauth-hub : le jeton part vers les quatre chemins exacts, et eux seuls', () => {
  for (const url of [...EXACT, '/oauth-hub-api/api/ai/lab-workspace/key', `${HUB}/api/ai/?x=1`])
    assert.equal(carriesToken(url, BASES, ORIGIN, EXACT), true, url);
  for (const url of [
    `${HUB}/api/ai`,                                      // sans la barre : un autre chemin
    `${HUB}/api/keys`,
    `${HUB}/api/ai/lab-workspace/activate`,
    `${HUB}/api/ai/lab-workspace/key/x`,                  // pas de prolongement
    `${HUB}/api/ai/craft-lab/key`,                        // la clé d'une autre app
    `${HUB}/api/keys/modal/credential/`,
    `${HUB}/api/providers/github/token/`,
    `${HUB}/api/ai/lab-workspace/../../providers/github/token/`,
    `${HUB}/`, 'https://lab.example.org/oauth-hub/ai',
    'https://evil.example/oauth-hub-api/api/ai/lab-workspace/key',
    'https://u:p@lab.example.org/oauth-hub-api/api/ai/lab-workspace/key',
    '/ws/hassan/_chat/api/modal-key',                      // l'espace : JAMAIS de jeton
  ]) assert.equal(carriesToken(url, BASES, ORIGIN, EXACT), false, url);
});

test('/ws/ ne reçoit jamais le jeton, même avec les chemins exacts', () => {
  assert.equal(carriesToken(workspaceModalUrl('hassan'), BASES, ORIGIN, EXACT), false);
  assert.equal(workspaceModalUrl('hassan'), '/ws/hassan/_chat/api/modal-key');
});

test('liens vers « Mes clés » et « Mes IA »', () => {
  assert.deepEqual(hubLinks('https://lab.example.org/oauth-hub/', 'lab-workspace'),
    { keys: 'https://lab.example.org/oauth-hub/keys', ai: 'https://lab.example.org/oauth-hub/ai?app=lab-workspace' });
  assert.equal(hubLinks('https://x/oauth-hub', 'a').keys, 'https://x/oauth-hub/keys');
});

const KEYS = [{ provider: 'modal', display_name: 'Modal', credential_fields: ['token_id', 'token_secret'],
  credential: { configured: true, label: 'perso', updated_at: '2026-12-12T10:00:00Z' },
  cost_month_usd: 3.456, cost_at: '2026-12-12T10:00:00Z', cap_usd: 28, credit_usd: 30 }];
const AI = [
  { app: 'craft-lab', provider: 'modal', services: [{ name: 'chat', kind: 'chat', model: 'qwen3-4b-instruct', gpu: 'L4' }], activation: null },
  { app: 'lab-workspace', provider: 'modal', services: [{ name: 'chat', kind: 'chat', model: 'qwen2.5-coder-7b-instruct', gpu: 'L4' }],
    activation: { state: 'ready', endpoints: { chat: 'https://a--b.modal.run' }, key_id: 'wk-1', updated_at: null, error_code: null, outdated: false } },
];

test('lecture de GET /api/keys/ et GET /api/ai/ (I1.3)', () => {
  assert.equal(readKeys(KEYS).length, 1);
  assert.deepEqual(readKeys([{ provider: 'x' }, 3, null]), []);
  assert.deepEqual(readKeys({ detail: 'x' }), []);
  assert.equal(costLabel(KEYS[0]), '3,46 $ / 30 $');
  assert.equal(costLabel({ ...KEYS[0], cost_month_usd: null }), null);
  assert.equal(readAi(AI).length, 2);
  assert.deepEqual(readAi([{ app: 'x', services: [], activation: 'ready' }]), []);
  assert.equal(workspaceModel(readAi(AI), 'lab-workspace'), 'qwen2.5-coder-7b-instruct');
  assert.equal(workspaceModel(readAi(AI), 'inconnue'), null);
  assert.equal(workspaceModel([], 'lab-workspace'), null);
});

const KEY: ModalKey = { app: 'lab-workspace', auth_scheme: 'modal-proxy', key_id: 'wk-abc', key_secret: 'ws-def',
  endpoints: { chat: 'https://sacha--lab-workspace-chat.modal.run' } };

test('réponse de POST /api/ai/lab-workspace/key (I1.5)', () => {
  assert.deepEqual(readKeyResponse(200, KEY), { kind: 'ok', key: KEY });
  assert.deepEqual(readKeyResponse(200, { ...KEY, key_secret: '' }), { kind: 'failed' });
  assert.deepEqual(readKeyResponse(409, { code: 'not_ready', state: 'building', manage_url: '/oauth-hub/ai' }),
    { kind: 'not_ready', state: 'building' });
  assert.deepEqual(readKeyResponse(409, { code: 'not_ready', state: null }), { kind: 'not_ready', state: null });
  assert.deepEqual(readKeyResponse(409, { code: 'budget_reached', cost_month_usd: 28.1, cap_usd: 28 }), { kind: 'budget' });
  assert.deepEqual(readKeyResponse(403, { code: 'forbidden' }), { kind: 'forbidden' });
  assert.deepEqual(readKeyResponse(409, { code: 'busy' }), { kind: 'failed' });
  assert.deepEqual(readKeyResponse(502, null), { kind: 'failed' });
});

test('corps de la remise : https sur un domaine de Modal, modèle connu', () => {
  assert.deepEqual(handoffBody(KEY, 'qwen2.5-coder-7b-instruct'), {
    endpoint_url: 'https://sacha--lab-workspace-chat.modal.run', key_id: 'wk-abc', key_secret: 'ws-def',
    model: 'qwen2.5-coder-7b-instruct' });
  assert.equal(handoffBody(KEY, null), null);
  for (const chat of ['http://x.modal.run', 'https://evil.example', 'https://modal.run.evil.example',
    'https://u:p@x.modal.run', 'pas une url', 'https://x.modal.direct']) {
    const ok = chat === 'https://x.modal.direct';
    assert.equal(endpointOf({ ...KEY, endpoints: { chat } }) !== null, ok, chat);
  }
  assert.equal(endpointOf({ ...KEY, endpoints: { image: 'https://x.modal.run' } }), null);
});

test('état de l\'espace et issue de la remise (I6)', () => {
  assert.deepEqual(readWorkspace(200, { set: false, key_id: null }), { kind: 'free' });
  assert.deepEqual(readWorkspace(200, { set: true, key_id: 'wk-1' }), { kind: 'set', keyId: 'wk-1' });
  for (const [s, b] of [[401, null], [502, null], [200, {}], [200, '<html>'], [302, null]] as const)
    assert.deepEqual(readWorkspace(s, b), { kind: 'unreachable' });
  assert.deepEqual(readHandoff(201, { ok: true, key_id: 'wk-1' }), { kind: 'linked', keyId: 'wk-1' });
  assert.deepEqual(readHandoff(409, { error: 'already_set', key_id: 'wk-0' }), { kind: 'already', keyId: 'wk-0' });
  for (const [s, b] of [[400, { error: 'invalid', field: 'key_id' }], [403, { error: 'origin' }], [201, {}],
    [502, null], [0, null]] as const)
    assert.deepEqual(readHandoff(s, b), { kind: 'failed' });
});

test('v7.1 : refus d\'oauth-hub rendu par <app-ai-error>, texte et lien selon l\'état', () => {
  const cases: [string | null, string, string][] = [
    [null, 'n\'est pas activée', 'Activer l\'IA de cette application'],
    ['building', 'en cours de construction', 'Suivre la construction'],
    ['error', 'a échoué', 'Voir l\'erreur et relancer'],
    ['stopping', 'en cours d\'arrêt', 'Voir « Mes IA »'],
    ['outdated', 'doit être mise à jour', 'Mettre à jour l\'IA'],
    ['ready', 'n\'est pas activée', 'Activer l\'IA de cette application'],     // hors liste ⇒ comme null
    ['constructor', 'n\'est pas activée', 'Activer l\'IA de cette application'],
  ];
  for (const [state, text, label] of cases) {
    const out = readKeyResponse(409, { code: 'not_ready', state });
    const body = hubAiError(out, 'lab-workspace');
    assert.ok(body, String(state));
    assert.equal(body!.code, 'ai_not_ready');
    assert.match(body!.detail, new RegExp(text));
    assert.equal(body!.manage_label, label);
    assert.equal(body!.manage_url, '/oauth-hub/ai?app=lab-workspace');
    const parsed = readAiError(body);
    assert.ok(parsed);
    assert.equal(parsed!.manage_label, label);
    assert.equal(manageHref(parsed!.manage_url, ORIGIN), `${ORIGIN}/oauth-hub/ai?app=lab-workspace`);
  }
  assert.equal(hubAiError(readKeyResponse(409, { code: 'not_ready', state: 'building' }), 'lab-workspace')!.state, 'building');
});

test('v7 : budget ⇒ « Mes clés » ; autres refus ⇒ rien (message propre de l\'écran)', () => {
  const b = hubAiError(readKeyResponse(409, { code: 'budget_reached' }), 'lab-workspace');
  assert.equal(b!.code, 'ai_budget');
  assert.equal(b!.manage_label, 'Voir ma consommation Modal');
  assert.equal(manageHref(readAiError(b)!.manage_url, ORIGIN), `${ORIGIN}/oauth-hub/keys`);
  for (const [st, body] of [[403, {}], [500, null], [200, { key_id: '' }], [0, null]] as [number, unknown][])
    assert.equal(hubAiError(readKeyResponse(st, body), 'lab-workspace'), null);
});
