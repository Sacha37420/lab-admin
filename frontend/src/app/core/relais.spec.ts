/**
 * Chantier « relais » (contrat v1) : client du moteur pour les six routes d'I2, état de
 * l'orchestrateur (I6) et logique de la page (I10). Réponses recopiées du contrat, faux moteur
 * en mémoire (`npm run test:engine`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Observable, Subject, firstValueFrom, of, throwError } from 'rxjs';
import {
  EngineClient, EngineRequest, Project, DevSummary, RELAIS_REASON_MAX, toEngineError, toOrchestrator, toRelaisState,
  relaisPrLabel, relaisPrsByApp,
} from './engine.client';
import {
  delegableProjects, delegateChoices, isObserveUrl, isPrUrl, modeLabel, sourceLabel, staleMinutes, stepLabel, whileVisible,
} from './relais.view';

function recorder(reply: (req: EngineRequest) => Observable<unknown> = () => of({})) {
  const calls: EngineRequest[] = [];
  const client = new EngineClient(req => { calls.push(req); return reply(req); });
  return { client, calls };
}

/** Un faux moteur conforme à I2 : une table route → réponse (ou erreur HTTP). */
function fakeEngine(routes: Record<string, unknown | { status: number; error: unknown }>) {
  return recorder(req => {
    const key = `${req.method} ${req.path}`;
    if (!(key in routes)) return throwError(() => ({ status: 404, error: { error: 'not_found', detail: 'Route inconnue.' } }));
    const r = routes[key] as { status?: number; error?: unknown };
    return r && typeof r === 'object' && typeof r.status === 'number' && r.status >= 400
      ? throwError(() => r) : of(routes[key]);
  });
}

const ETAT = {
  version: 1,
  updated_at: '2026-12-05T22:00:00Z',
  mode: 'actif',
  raison_mode: '',
  file: [{ id: 'pr-carto-lab-7', source: 'pr_nuit', app: 'carto-lab', titre: 'Reprendre la PR 7', depuis: '2026-12-05T21:00:00Z' }],
  en_cours: { id: 'pr-storage-3', app: 'storage', titre: 'Corriger X', etape: 'tests', depuis: '2026-12-05T21:30:00Z',
              pr_url: null },
  dernier_echec: null,
  faits_aujourdhui: 2,
  limite_jour: 6,
};

test('relais : les six routes d\'I2 — méthode, chemin, corps', async () => {
  const { client, calls } = recorder();
  const run = async (o: Observable<unknown>) => { await firstValueFrom(o); return calls.pop(); };
  assert.deepEqual(await run(client.delegations()), { method: 'GET', path: '/delegations' });
  assert.deepEqual(await run(client.delegationAdd('carto-lab', 'relais')), { method: 'PUT', path: '/delegations/carto-lab/relais' });
  assert.deepEqual(await run(client.delegationRemove('carto-lab', 'relais')), { method: 'DELETE', path: '/delegations/carto-lab/relais' });
  assert.deepEqual(await run(client.relais()), { method: 'GET', path: '/relais' });
  assert.deepEqual(await run(client.relaisStop()), { method: 'POST', path: '/relais/stop', body: {} });
  assert.deepEqual(await run(client.relaisStop('  ')), { method: 'POST', path: '/relais/stop', body: {} });
  assert.deepEqual(await run(client.relaisStop(' essai ')), { method: 'POST', path: '/relais/stop', body: { reason: 'essai' } });
  const long = await run(client.relaisStop('x'.repeat(300))) as { body: { reason: string } };
  assert.equal(long.body.reason.length, RELAIS_REASON_MAX);
  assert.deepEqual(await run(client.relaisResume()), { method: 'POST', path: '/relais/resume' });
  assert.deepEqual(await run(client.relaisObserve()), { method: 'POST', path: '/relais/observe' });
  // Un nom piégé ne change pas de route.
  assert.deepEqual(await run(client.delegationAdd('a/../b', 'x?y')), { method: 'PUT', path: '/delegations/a%2F..%2Fb/x%3Fy' });
});

test('relais : délégations — liste vide, liste triée, suspension', async () => {
  const empty = fakeEngine({ 'GET /delegations': { delegations: [], suspended: null } });
  const e = await firstValueFrom(empty.client.delegations());
  assert.deepEqual(e.delegations, []);
  assert.equal(e.suspended, null);

  const susp = { by: 'sacha', at: '2026-12-05T22:10:00Z', reason: 'trop de PR' };
  const full = fakeEngine({ 'GET /delegations': {
    delegations: [{ app: 'carto-lab', delegate: 'relais', owner: 'sacha' }], suspended: susp } });
  const f = await firstValueFrom(full.client.delegations());
  assert.deepEqual(f.delegations[0], { app: 'carto-lab', delegate: 'relais', owner: 'sacha' });
  assert.deepEqual(f.suspended, susp);
});

test('relais : ajout, retrait, arrêt, reprise, observation — réponses d\'I2', async () => {
  const { client } = fakeEngine({
    'PUT /delegations/carto-lab/relais': { app: 'carto-lab', delegate: 'relais', created: false },
    'DELETE /delegations/carto-lab/relais': { app: 'carto-lab', delegate: 'relais', removed: true, workspace_closed: true },
    'POST /relais/stop': { suspended: { by: 'sacha', at: '2026-12-05T22:10:00Z', reason: '' }, workspaces_closed: [], previews_stopped: [] },
    'POST /relais/resume': { suspended: null },
    'POST /relais/observe': { url: 'https://lab.example/ws/relais/?ticket=abc', app: 'carto-lab' },
  });
  assert.equal((await firstValueFrom(client.delegationAdd('carto-lab', 'relais'))).created, false);
  const removed = await firstValueFrom(client.delegationRemove('carto-lab', 'relais'));
  assert.equal(removed.workspace_closed, true);
  const stopped = await firstValueFrom(client.relaisStop());
  assert.deepEqual(stopped.workspaces_closed, []);
  assert.equal(stopped.suspended.by, 'sacha');
  assert.deepEqual(await firstValueFrom(client.relaisResume()), { suspended: null });
  assert.equal((await firstValueFrom(client.relaisObserve())).app, 'carto-lab');
});

test('relais : erreurs 400/403/404/409 — `detail` du moteur rendu tel quel', async () => {
  const cases: [number, string, string][] = [
    [400, 'invalid', 'Les services du cadriciel ne se délèguent pas.'],
    [400, 'invalid', '« bob » n\'est pas un développeur inscrit.'],
    [400, 'invalid', 'Le propriétaire n\'a pas à être délégué.'],
    [403, 'forbidden', 'Réservé au superutilisateur.'],
    [404, 'not_found', 'Le projet « x » est inconnu.'],
    [409, 'no_workspace', 'Le relais n\'a pas d\'espace ouvert.'],
  ];
  for (const [status, code, detail] of cases) {
    const { client } = recorder(() => throwError(() => ({ status, error: { error: code, detail, field: 'delegate' } })));
    const err = await firstValueFrom(client.delegationAdd('x', 'bob')).then(() => null, e => toEngineError(e));
    assert.ok(err);
    assert.equal(err.status, status);
    assert.equal(err.code, code);
    assert.equal(err.detail, detail);
  }
});

test('relais : état — orchestrateur null, objet complet, suspension non nulle', () => {
  const off = toRelaisState({ suspended: null, workspace: { uid: 'relais', open: false, app: null },
                              orchestrator: null, state_age_s: null });
  assert.equal(off.orchestrator, null);
  assert.equal(off.suspended, null);
  assert.deepEqual(off.workspace, { uid: 'relais', open: false, app: null });
  assert.equal(off.state_age_s, null);

  const on = toRelaisState({ suspended: { by: 'sacha', at: '2026-12-05T22:10:00Z', reason: 'pause' },
                             workspace: { uid: 'relais', open: true, app: 'carto-lab' }, orchestrator: ETAT, state_age_s: 12 });
  assert.deepEqual(on.suspended, { by: 'sacha', at: '2026-12-05T22:10:00Z', reason: 'pause' });
  assert.equal(on.workspace.app, 'carto-lab');
  assert.equal(on.state_age_s, 12);
  assert.deepEqual(on.orchestrator, { ...ETAT, prs: [] }, 'etat.json sans prs : liste vide');
});

test('relais : un état d\'orchestrateur mal formé reste lisible, jamais « arrêté »', () => {
  const o = toOrchestrator({ mode: 'pause', file: [{ id: 'a' }, 'x', { titre: 'sans id' }], en_cours: 'non', faits_aujourdhui: -3 });
  assert.ok(o);
  assert.equal(o.mode, 'pause');
  assert.equal(o.file.length, 1);
  assert.equal(o.en_cours, null);
  assert.equal(o.faits_aujourdhui, 0);
  assert.equal(toOrchestrator(null), null);
  assert.equal(toOrchestrator([1]), null);
  assert.equal(toOrchestrator('x'), null);
  // `pr_url` vide → null.
  assert.equal(toOrchestrator({ en_cours: { id: 'a', pr_url: '' } })?.en_cours?.pr_url, null);
});

test('relais : libellés et signalement d\'un état ancien', () => {
  assert.equal(modeLabel('actif').tone, 'ok');
  assert.equal(modeLabel('auth').tone, 'ko');
  assert.equal(modeLabel('nouveau').label, 'nouveau');
  assert.equal(stepLabel('attente_fusion'), 'attente de la fusion');
  assert.equal(stepLabel('autre'), 'autre');
  assert.equal(sourceLabel('pr_nuit'), 'PR de nuit');
  assert.equal(staleMinutes(null), null);
  assert.equal(staleMinutes(180), null);
  assert.equal(staleMinutes(181), 3);
  assert.equal(staleMinutes(600), 10);
});

test('relais : liens de PR et d\'observation', () => {
  assert.ok(isPrUrl('https://github.com/Sacha37420/carto-lab/pull/7'));
  assert.ok(!isPrUrl('http://github.com/x'));
  assert.ok(!isPrUrl('javascript:alert(1)'));
  assert.ok(!isPrUrl('https://github.com.evil.example/x'));
  assert.ok(!isPrUrl(null));
  const origin = 'https://lab.example';
  assert.ok(isObserveUrl('https://lab.example/ws/relais/?ticket=abc', origin));
  assert.ok(!isObserveUrl('https://evil.example/ws/relais/?ticket=abc', origin));
  assert.ok(!isObserveUrl('https://lab.example/autre/', origin));
});

test('relais : choix proposés à l\'ajout (kind = application ; tous les devs)', () => {
  const p = (name: string, kind?: 'application' | 'outil') => ({ name, kind } as Project);
  assert.deepEqual(delegableProjects([p('storage', 'outil'), p('zeta', 'application'), p('carto-lab', 'application'), p('sans')])
    .map(x => x.name), ['carto-lab', 'zeta']);
  const d = (uid: string) => ({ uid, is_superuser: false, projects: 0, workspace: { open: false } } as DevSummary);
  assert.deepEqual(delegateChoices([d('relais'), d('alice')]).map(x => x.uid), ['alice', 'relais']);
});

test('relais : rafraîchissement seulement quand la page est visible', async () => {
  const visible = new Subject<boolean>();
  let calls = 0;
  const seen: number[] = [];
  const sub = whileVisible(visible, () => of(++calls), 20).subscribe(n => seen.push(n));
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  await wait(50);
  assert.equal(calls, 0);                 // rien avant d'être visible
  visible.next(true);
  await wait(55);
  const whileShown = calls;
  assert.ok(whileShown >= 2, `appels visibles : ${whileShown}`);  // immédiat puis toutes les 20 ms
  visible.next(false);
  await wait(70);
  assert.equal(calls, whileShown);        // caché : plus aucun appel
  visible.next(true);
  await wait(5);
  assert.equal(calls, whileShown + 1);    // retour : appel immédiat
  sub.unsubscribe();
  await wait(50);
  assert.equal(calls, whileShown + 1);    // page quittée : plus rien
  assert.deepEqual(seen, Array.from({ length: calls }, (_, i) => i + 1));
});

test('relais : PR pas encore en service (clé prs) — lecture prudente, rangement par app, libellés', () => {
  const ok = { app: 'code-route', titre: 'Filtre', numero: 12, pr_url: 'https://github.com/Sacha37420/code-route/pull/12',
    ouverte_le: '2026-12-06T10:00:00Z', fusionnee_le: null, etat: 'a_fusionner' };
  const o = toOrchestrator({ mode: 'actif', prs: [
    ok,
    { ...ok, numero: 9, ouverte_le: '2026-12-05T10:00:00Z', fusionnee_le: '2026-12-05T12:00:00Z', etat: 'a_deployer' },
    { ...ok, app: 'carto-lab', numero: 3, etat: 'suivi_deploiement' },
    { ...ok, numero: 13, pr_url: 'https://evil.example/pull/13' },     // lien hors GitHub : écarté
    { ...ok, numero: 14, etat: 'inconnu' },                            // état inconnu : écarté
    { ...ok, numero: '15' }, 'x', null,                                // formes invalides : écartées
  ] });
  assert.deepEqual(o?.prs.map(p => p.numero), [12, 9, 3]);
  assert.deepEqual(toOrchestrator({ mode: 'actif' })?.prs, [], 'orchestrateur antérieur : liste vide');
  const m = relaisPrsByApp(o!.prs);
  assert.deepEqual([...m.keys()].sort(), ['carto-lab', 'code-route']);
  assert.deepEqual(m.get('code-route')!.map(p => p.numero), [9, 12], 'ordre d\'ouverture');
  assert.equal(relaisPrLabel('a_fusionner').label, 'à fusionner');
  assert.equal(relaisPrLabel('a_deployer').label, 'à déployer');
  assert.equal(relaisPrLabel('suivi_deploiement').tone, '');
});
