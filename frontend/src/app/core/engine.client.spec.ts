/**
 * Tests du client du moteur, avec des réponses CONFORMES à lab-mcp/API.md
 * (recopiées de ses exemples). Sans Angular ni navigateur :
 *
 *     npm run test:engine
 *
 * Ce qu'ils tiennent : méthode, chemin, corps et paramètres de chaque route ;
 * la normalisation des erreurs ; l'arrêt du suivi d'un job ; les quatre profils.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Observable, firstValueFrom, lastValueFrom, of, throwError, toArray } from 'rxjs';
import {
  EngineClient, EngineRequest, Job, Me, deployVerdicts, profileOf, repoPage, testCases,
  toEngineError, cloisonnementLabel, envRows, runAllSummary, projectSections, smtpIsStale, smtpBody, smtpProblems, SMTP_DEFAULT_PORT, githubGapLabel, projectCounts, Project, ENV_KEY_RE, APP_NAME_RE, isPgadminUrl, isWorkspaceUrl, isWorkspaceTargetUrl, WORKSPACE_TARGET_TEXT, stateLabel, verdictLabel,
  toPreview, previewOtherApp, previewShowsThis, previewStateLabel, previewServiceTone, previewUnavailable,
  previewErrorText, isPreviewUrl, PREVIEW_UNAVAILABLE_TEXT,
  toModuleList, toModuleItem, toModuleSetting, toModuleDetail, toModulePlan, modulesResult, testsAllResults,
  moduleInstallBody, moduleSettingsProblems, moduleStateLabel, moduleCategoryLabel, moduleSourceLabel,
  moduleActionLabel, moduleResourcesLabel, modulesErrorText, MODULE_NAME_RE,
} from './engine.client';

function recorder(reply: (req: EngineRequest) => Observable<unknown> = () => of({})) {
  const calls: EngineRequest[] = [];
  const client = new EngineClient(req => { calls.push(req); return reply(req); });
  return { client, calls };
}

const ME: Me = {
  username: 'hassan', uid: 'hassan', is_superuser: false, eligible: true, ineligible_reason: null,
  initialized: true, github_linked: true,
  github: { account: 'hassan-gh', scope: 'read:user,repo', connect_url: 'https://lab/oauth-hub/providers?connect=github' },
  database: { host: 'postgres', name: 'dev_hassan', user: 'dev_hassan' },
  mcp_url: 'https://lab/mcp', oauth_hub_url: 'https://lab/oauth-hub/', workspace: { open: false },
  scope_app: null, viewed_as: null, remaining: [],
};

function job(over: Partial<Job>): Job {
  return {
    job_id: 'd359abbb4186de01', kind: 'deploy', app: 'mon-app', state: 'running', terminal: false,
    step: 'setup', launched_by: 'hassan', created_at: '2026-10-10T14:37:08Z', started_at: '2026-10-10T14:37:09Z',
    ended_at: null, jobs_ahead: 0, log_lines_total: 2, log: ['══ [lab-mcp] étape « sync »', '…'], result: null,
    ...over,
  };
}

test('chaque route : méthode, chemin, corps, paramètres', async () => {
  const { client, calls } = recorder();
  const run = async (o: Observable<unknown>) => { await firstValueFrom(o); return calls.pop(); };

  assert.deepEqual(await run(client.me()), { method: 'GET', path: '/me' });
  assert.deepEqual(await run(client.me('hassan')), { method: 'GET', path: '/me', params: { as: 'hassan' } });
  assert.deepEqual(await run(client.meInit()), { method: 'POST', path: '/me/init' });
  assert.deepEqual(await run(client.groups()), { method: 'GET', path: '/groups' });
  assert.deepEqual(await run(client.devs()), { method: 'GET', path: '/devs' });
  assert.deepEqual(await run(client.projects()), { method: 'GET', path: '/projects' });
  assert.deepEqual(await run(client.projects('alice')), { method: 'GET', path: '/projects', params: { as: 'alice' } });
  assert.deepEqual(await run(client.projects(null, true)), { method: 'GET', path: '/projects', params: { refresh: '1' } });
  assert.deepEqual(await run(client.projects('alice', true)), { method: 'GET', path: '/projects', params: { as: 'alice', refresh: '1' } });
  assert.deepEqual(await run(client.checkName('mon-app')),
    { method: 'POST', path: '/projects/check-name', body: { name: 'mon-app' } });
  const np = { name: 'mon-app', type: 'django-angular' as const, visibility: 'private' as const, required_groups: ['developers'] };
  assert.deepEqual(await run(client.createProject(np)), { method: 'POST', path: '/projects', body: np });
  assert.deepEqual(await run(client.project('mon-app')), { method: 'GET', path: '/projects/mon-app' });
  assert.deepEqual(await run(client.deploy('mon-app')), { method: 'POST', path: '/projects/mon-app/deploy', body: {} });
  assert.deepEqual(await run(client.deploy('mon-app', '6d7b9d5')),
    { method: 'POST', path: '/projects/mon-app/deploy', body: { sha: '6d7b9d5' } });
  assert.deepEqual(await run(client.commits('mon-app')), { method: 'GET', path: '/projects/mon-app/commits' });
  assert.deepEqual(await run(client.logs('mon-app')), { method: 'GET', path: '/projects/mon-app/logs' });
  assert.deepEqual(await run(client.logs('mon-app', 'backend', 500)),
    { method: 'GET', path: '/projects/mon-app/logs', params: { service: 'backend', tail: '500' } });
  assert.deepEqual(await run(client.envList('mon-app')), { method: 'GET', path: '/projects/mon-app/env' });
  assert.deepEqual(await run(client.envSet('mon-app', 'MA_CLE', 'a b')),
    { method: 'PUT', path: '/projects/mon-app/env/MA_CLE', body: { value: 'a b' } });
  assert.deepEqual(await run(client.envUnset('mon-app', 'MA_CLE')),
    { method: 'DELETE', path: '/projects/mon-app/env/MA_CLE' });
  assert.deepEqual(await run(client.sql('mon-app', 'select 1')),
    { method: 'POST', path: '/projects/mon-app/sql', body: { query: 'select 1' } });
  assert.deepEqual(await run(client.runTests('mon-app')), { method: 'POST', path: '/projects/mon-app/tests' });
  assert.deepEqual(await run(client.openTicket('mon-app', { title: 't', body: 'b', scope: 'lab' })),
    { method: 'POST', path: '/projects/mon-app/tickets', body: { title: 't', body: 'b', scope: 'lab' } });
  assert.deepEqual(await run(client.setAutoDeploy('mon-app', true)),
    { method: 'PUT', path: '/projects/mon-app/auto-deploy', body: { enabled: true } });
  assert.deepEqual(await run(client.workspaceOpen('mon-app')), { method: 'POST', path: '/projects/mon-app/workspace' });
  // espace-chat I3 : l'éditeur reste SANS corps ; une conversation porte sa cible.
  assert.deepEqual(await run(client.workspaceOpen('mon-app', 'editor')), { method: 'POST', path: '/projects/mon-app/workspace' });
  assert.deepEqual(await run(client.workspaceOpen('mon-app', 'conversation')),
    { method: 'POST', path: '/projects/mon-app/workspace', body: { target: 'conversation' } });
  assert.deepEqual(await run(client.workspaceOpen('mon-app', 'chat-vibe')),
    { method: 'POST', path: '/projects/mon-app/workspace', body: { target: 'chat-vibe' } });
  assert.deepEqual(await run(client.workspaceClose('mon-app')), { method: 'DELETE', path: '/projects/mon-app/workspace' });
  assert.deepEqual(await run(client.job('d359abbb4186de01')),
    { method: 'GET', path: '/jobs/d359abbb4186de01', params: { tail: '200' } });
  // I9 (contrat v7) — soi-même uniquement : aucun paramètre, aucun corps.
  assert.deepEqual(await run(client.databasePassword()), { method: 'GET', path: '/me/database-password' });
  assert.deepEqual(await run(client.pgadminOpen()), { method: 'POST', path: '/me/pgadmin' });
  assert.deepEqual(await run(client.pgadminClose()), { method: 'DELETE', path: '/me/pgadmin' });
  assert.equal(calls.length, 0);
});

test('I9 : formes exactes, erreurs nommées, adresse de pgAdmin', async () => {
  const reply = { database: { host: 'postgres', name: 'dev_hassan', user: 'dev_hassan' }, gis: null,
                  password: 'S3cret', gis_password: null };
  const { client } = recorder(() => of(reply));
  const got = await firstValueFrom(client.databasePassword());
  assert.equal(got.password, 'S3cret');
  assert.equal(got.gis, null);

  const trust = toEngineError({ status: 409, error: { error: 'pg_trust_enabled', detail: 'Base non verrouillée.' } });
  assert.equal(trust.code, 'pg_trust_enabled');
  assert.equal(toEngineError({ status: 429, error: { error: 'pgadmin_limit', detail: 'Plafond atteint.' } }).code, 'pgadmin_limit');
  // I9 dit 403 pour not_initialized, API.md 409 : c'est le CODE qui compte, pas le statut.
  assert.equal(toEngineError({ status: 403, error: { error: 'not_initialized', detail: '…' } }).code, 'not_initialized');
  assert.equal(toEngineError({ status: 409, error: { error: 'not_initialized', detail: '…' } }).code, 'not_initialized');

  const origin = 'https://lab.example.org';
  assert.ok(isPgadminUrl('https://lab.example.org/pg/hassan/?ticket=abc', origin));
  for (const bad of ['https://lab.example.org/ws/hassan/?ticket=abc', 'https://evil.example/pg/hassan/',
                     'http://lab.example.org/pg/hassan/', 'https://lab.example.org/pgadmin', 'javascript:alert(1)',
                     'https://lab.example.org@evil.example/pg/x/', '//evil.example/pg/x/', null]) {
    assert.equal(isPgadminUrl(bad, origin), false, String(bad));
  }
  assert.equal(isWorkspaceUrl('https://lab.example.org/pg/hassan/', origin), false);
});

test("l'URL rendue doit être celle de la cible demandée (espace-chat I3, claude-code-app-builder v3 I1)", () => {
  const origin = 'https://lab.example.org';
  const editor = 'https://lab.example.org/ws/hassan/?ticket=abc';
  const conv = 'https://lab.example.org/ws/hassan/?workspace=/tmp/lab-ws/conversation.code-workspace&ticket=abc';
  const convEnc = 'https://lab.example.org/ws/hassan/?workspace=%2Ftmp%2Flab-ws%2Fconversation.code-workspace&ticket=abc';
  const vibe = 'https://lab.example.org/ws/hassan/_chat/?agent=vibe&ticket=abc';
  const oldClaude = 'https://lab.example.org/ws/hassan/_chat/?agent=claude&ticket=abc';
  assert.ok(isWorkspaceTargetUrl(editor, origin, 'editor'));
  assert.ok(isWorkspaceTargetUrl(conv, origin, 'conversation'));
  assert.ok(isWorkspaceTargetUrl(convEnc, origin, 'conversation'));
  assert.ok(isWorkspaceTargetUrl(vibe, origin, 'chat-vibe'));
  // Un moteur qui ignore `target` rend l'éditeur : jamais ouvert à la place d'une conversation.
  assert.equal(isWorkspaceTargetUrl(editor, origin, 'conversation'), false);
  assert.equal(isWorkspaceTargetUrl(editor, origin, 'chat-vibe'), false);
  // Ni l'inverse, ni une cible pour une autre ; l'ancienne conversation Claude (ACP) n'est plus rien.
  assert.equal(isWorkspaceTargetUrl(conv, origin, 'editor'), false);
  assert.equal(isWorkspaceTargetUrl(vibe, origin, 'editor'), false);
  assert.equal(isWorkspaceTargetUrl('https://lab.example.org/ws/hassan/_chat?ticket=abc', origin, 'editor'), false);
  assert.equal(isWorkspaceTargetUrl(conv, origin, 'chat-vibe'), false);
  assert.equal(isWorkspaceTargetUrl(vibe, origin, 'conversation'), false);
  assert.equal(isWorkspaceTargetUrl(oldClaude, origin, 'conversation'), false);
  for (const bad of ['https://evil.example/ws/hassan/?workspace=/tmp/lab-ws/conversation.code-workspace&ticket=abc',
                     'http://lab.example.org/ws/hassan/?workspace=/tmp/lab-ws/conversation.code-workspace',
                     'https://lab.example.org/ws/hassan/?ticket=abc',                                          // pas de disposition
                     'https://lab.example.org/ws/hassan/?workspace=/home/coder/autre.code-workspace&ticket=a',  // autre fichier
                     'https://lab.example.org/ws/hassan/?workspace=/tmp/lab-ws/conversation.code-workspace&workspace=/x', // doublé
                     'https://lab.example.org/ws/hassan/autre?workspace=/tmp/lab-ws/conversation.code-workspace',     // autre chemin
                     'https://lab.example.org/ws/hassan/_chat/?workspace=/tmp/lab-ws/conversation.code-workspace',
                     'https://lab.example.org/ws/?workspace=/tmp/lab-ws/conversation.code-workspace',               // pas d'uid
                     'https://lab.example.org/pg/hassan/?workspace=/tmp/lab-ws/conversation.code-workspace',
                     'javascript:alert(1)', '', null, undefined]) {
    assert.equal(isWorkspaceTargetUrl(bad, origin, 'conversation'), false, String(bad));
  }
  for (const bad of ['https://lab.example.org/ws/hassan/_chat/?ticket=abc', 'https://lab.example.org/ws/hassan/_chat/autre?agent=vibe']) {
    assert.equal(isWorkspaceTargetUrl(bad, origin, 'chat-vibe'), false, bad);
  }
  assert.equal(isWorkspaceTargetUrl(oldClaude, origin, 'chat-claude' as never), false);
  assert.deepEqual(Object.keys(WORKSPACE_TARGET_TEXT).sort(), ['chat-vibe', 'conversation', 'editor']);
  assert.equal(WORKSPACE_TARGET_TEXT['conversation'].label, 'Claude');
});

test('un nom ou une clé piégés ne changent pas de route', async () => {
  const { client, calls } = recorder();
  await firstValueFrom(client.project('../devs'));
  await firstValueFrom(client.envUnset('a/b', '../../me/init'));
  await firstValueFrom(client.job('x/../../projects'));
  await firstValueFrom(client.logs('app?as=sacha'));
  assert.deepEqual(calls.map(c => c.path), [
    '/projects/..%2Fdevs',
    '/projects/a%2Fb/env/..%2F..%2Fme%2Finit',
    '/jobs/x%2F..%2F..%2Fprojects',
    '/projects/app%3Fas%3Dsacha/logs',
  ]);
});

test('erreurs du moteur (API.md §2)', () => {
  const linked = toEngineError({ status: 409, error: {
    error: 'github_not_linked', detail: 'Reliez votre compte GitHub.', connect_url: 'https://lab/oauth-hub/providers?connect=github' } });
  assert.equal(linked.code, 'github_not_linked');
  assert.equal(linked.detail, 'Reliez votre compte GitHub.');
  assert.equal(linked.connectUrl, 'https://lab/oauth-hub/providers?connect=github');

  const name = toEngineError({ status: 400, error: { error: 'name_refused', detail: 'Nom refusé.', reasons: ['règle 4 : …', 7] } });
  assert.deepEqual(name.reasons, ['règle 4 : …']);

  const exists = toEngineError({ status: 409, error: { error: 'job_exists', detail: 'Déjà en cours.', job_id: 'abc' } });
  assert.equal(exists.jobId, 'abc');

  const sql = toEngineError({ status: 400, error: { error: 'sql_error', detail: 'permission denied for table x', sqlstate: '42501' } });
  assert.equal(sql.sqlstate, '42501');

  const limit = toEngineError({ status: 429, error: { error: 'workspace_limit', detail: 'Trop d\'espaces.', open: 3, max: 3 } });
  assert.deepEqual([limit.open, limit.max], [3, 3]);

  const up = toEngineError({ status: 502, error: { error: 'upstream', detail: 'GitHub ne répond pas.', service: 'github' } });
  assert.equal(up.code, 'upstream');           // un 502 DU MOTEUR n'est pas « moteur absent »
  assert.equal(up.service, 'github');
});

test('moteur absent ou réponse non JSON', () => {
  // Moteur non déployé : Caddy rend sa page 404 (HTML) ; réseau coupé : status 0.
  for (const e of [{ status: 0, error: null }, { status: 404, error: '<html>404</html>' },
                   { status: 502, error: 'Bad Gateway' }, { status: 504 }, undefined, null]) {
    assert.equal(toEngineError(e).code, 'no_engine');
  }
  assert.equal(toEngineError({ status: 500, error: 'boom' }).code, 'unexpected');
  assert.equal(toEngineError({ status: 404, error: { error: 'not_found', detail: 'Projet introuvable.' } }).code, 'not_found');
  // Jamais de detail vide.
  assert.ok(toEngineError({ status: 403, error: { error: 'forbidden' } }).detail.length > 0);
});

test('les quatre profils (API.md §3.1)', () => {
  const sacha = { ...ME, username: 'sacha', uid: 'sacha', is_superuser: true };
  const e2e = { ...ME, username: 'e2e_member', uid: null, eligible: false, ineligible_reason: 'invalid_uid' as const, initialized: false };
  const lea = { ...ME, username: 'lea', uid: 'lea', eligible: false, ineligible_reason: 'not_in_developers' as const, initialized: false };
  assert.equal(profileOf(sacha, true), 'superuser');
  assert.equal(profileOf(ME, false), 'dev');
  assert.equal(profileOf(ME, true), 'dev');            // admin ET dev : ses projets, plus l'administration
  assert.equal(profileOf(e2e, true), 'admin_only');
  assert.equal(profileOf(lea, false), 'none');
  assert.equal(profileOf(e2e, false), 'none');         // dans developers, uid invalide, pas admin
});

test('suivi d\'un job : s\'arrête à terminal, dernier état compris', async () => {
  const states: Job[] = [
    job({ state: 'queued', step: null, jobs_ahead: 1 }),
    job({ state: 'running', step: 'sync' }),
    job({ state: 'running', step: 'setup' }),
    job({ state: 'succeeded', terminal: true, step: 'done', ended_at: '2026-10-10T14:40:00Z',
          result: { ok: true, step: 'done', sha: '6d7b9d5d', at: '2026-10-10T16:40:12+02:00',
                    tests: { backend: 'ok', cloisonnement: 'non-lancé' }, exit_code: 0 } }),
    job({ state: 'running', step: 'JAMAIS LU' }),
  ];
  let n = 0;
  const { client, calls } = recorder(() => of(states[n++]));
  const seen = await lastValueFrom(client.watchJob('d359abbb4186de01', 1).pipe(toArray()));
  assert.deepEqual(seen.map(j => j.step), [null, 'sync', 'setup', 'done']);
  assert.equal(calls.length, 4);
  assert.deepEqual(deployVerdicts(seen[3].result), { backend: 'ok', cloisonnement: 'non-lancé' });
  assert.deepEqual(testCases(seen[3].result), []);
});

test('suivi d\'un job : échec et job perdu', async () => {
  const failed = job({ state: 'failed', terminal: true, step: 'validate', result: {
    ok: false, step: 'validate', error: 'Dépôt refusé.', reasons: ['[privileged] …'], exit_code: 1 } });
  const a = recorder(() => of(failed));
  const last = await lastValueFrom(a.client.watchJob('x', 1));
  assert.equal(last.result?.ok, false);
  assert.deepEqual(last.result?.reasons, ['[privileged] …']);
  assert.equal(a.calls.length, 1);

  // Moteur redémarré : 404 not_found — le suivi s'arrête sur l'erreur, il ne boucle pas.
  const b = recorder(() => throwError(() => ({ status: 404, error: { error: 'not_found', detail: 'Job inconnu.' } })));
  await assert.rejects(lastValueFrom(b.client.watchJob('x', 1)), (e: unknown) => toEngineError(e).code === 'not_found');
  assert.equal(b.calls.length, 1);
});

test('job de tests : « aucun test trouvé » n\'est jamais un succès', () => {
  const none = job({ kind: 'tests', state: 'failed', terminal: true, step: 'cloisonnement',
    result: { ok: false, step: 'cloisonnement', found: false, all_passed: false, summary: 'aucun test trouvé', tests: [] } });
  assert.equal(none.result?.ok, false);
  assert.deepEqual(testCases(none.result), []);
  assert.equal(deployVerdicts(none.result), null);
  const ok = job({ kind: 'tests', state: 'succeeded', terminal: true, result: { ok: true, found: true, all_passed: true,
    summary: '3/3 test(s) réussi(s)', tests: [{ title: 't', status: 'PASSED', message: '', duration_ms: 4100 }] } });
  assert.equal(testCases(ok.result).length, 1);
});

test('aides de saisie', () => {
  assert.equal(repoPage('https://github.com/hassan-gh/mon-app.git'), 'https://github.com/hassan-gh/mon-app');
  assert.equal(repoPage('javascript:alert(1)'), null);
  assert.equal(repoPage('git@github.com:a/b.git'), null);
  assert.equal(repoPage(null), null);
  const origin = 'https://lab.example.org';
  assert.ok(isWorkspaceUrl('https://lab.example.org/ws/hassan/?ticket=abc', origin));
  for (const bad of ['https://evil.example/ws/hassan/?ticket=abc', 'javascript:alert(1)', '/ws/hassan/',
                     'https://lab.example.org/mcp/api/devs', 'http://lab.example.org/ws/hassan/',
                     'https://lab.example.org.evil.io/ws/x/', '', null, undefined, 42]) {
    assert.equal(isWorkspaceUrl(bad, origin), false, String(bad));
  }
  assert.equal(stateLabel('running'), 'en service');
  assert.equal(stateLabel('etat-futur'), 'etat-futur');      // valeur inconnue : affichée telle quelle
  assert.equal(verdictLabel('non-lancé'), 'non lancés');
  assert.ok(ENV_KEY_RE.test('MA_CLE_API') && !ENV_KEY_RE.test('ma_cle') && !ENV_KEY_RE.test('A/B'));
  assert.ok(APP_NAME_RE.test('mon-app') && !APP_NAME_RE.test('Mon-App') && !APP_NAME_RE.test('a'));
});

test('écart avec GitHub (I5 v8) : les six statuts, et l\'absence du champ', () => {
  const g = (status: string, behind: number | null = null) =>
    githubGapLabel({ status, head: 'abc', behind, checked_at: '2026-10-11T08:00:00Z' } as never);
  assert.deepEqual(g('up_to_date', 0), { label: 'à jour', tone: 'ok' });
  assert.deepEqual(g('behind', 1), { label: '1 commit en retard', tone: 'warn' });
  assert.deepEqual(g('behind', 2), { label: '2 commits en retard', tone: 'warn' });
  assert.deepEqual(g('behind', null), { label: 'en retard sur GitHub', tone: 'warn' });
  assert.deepEqual(g('not_deployed'), { label: 'rien en service', tone: '' });
  assert.deepEqual(g('unknown'), { label: 'version inconnue', tone: '' });
  assert.deepEqual(g('unreachable'), { label: 'dépôt injoignable', tone: 'ko' });
  assert.deepEqual(g('no_repo'), { label: 'pas de dépôt GitHub', tone: '' });
  // Moteur en service qui ne rend pas encore le champ, ou statut futur : « — », jamais une erreur.
  for (const absent of [undefined, null, {} as never, { status: 'statut-futur' } as never, { status: 7 } as never]) {
    assert.deepEqual(githubGapLabel(absent), { label: '—', tone: '' });
  }
});

test('chiffres de l\'accueil', () => {
  const p = (state: string, github?: unknown) => ({ name: 'x', state, github }) as unknown as Project;
  assert.deepEqual(projectCounts([]), { total: 0, running: 0, behind: 0 });          // aucun projet : zéro, pas « — »
  assert.deepEqual(projectCounts([p('running'), p('stopped')]), { total: 2, running: 1, behind: null });
  assert.deepEqual(projectCounts([p('running', { status: 'behind', behind: 2 }), p('running', { status: 'up_to_date' }),
    p('never_deployed', { status: 'not_deployed' })]), { total: 3, running: 2, behind: 1 });
});

test('I10 : routes des profils SMTP', async () => {
  const { client, calls } = recorder();
  const run = async (o: Observable<unknown>) => { await firstValueFrom(o); return calls.pop(); };
  assert.deepEqual(await run(client.smtpList()), { method: 'GET', path: '/me/smtp' });
  const body = { label: 'Gmail', host: 'smtp.gmail.com', port: 587, security: 'starttls' as const, username: 'moi@exemple.fr', from_email: 'moi@exemple.fr', password: 'p w' };
  assert.deepEqual(await run(client.smtpCreate(body)), { method: 'POST', path: '/me/smtp', body });
  assert.deepEqual(await run(client.smtpUpdate('ab12', { label: 'x' })), { method: 'PUT', path: '/me/smtp/ab12', body: { label: 'x' } });
  assert.deepEqual(await run(client.smtpDelete('ab12')), { method: 'DELETE', path: '/me/smtp/ab12' });
  // L'essai : sans corps, sans paramètre — aucune adresse de destination ne peut être glissée.
  assert.deepEqual(await run(client.smtpTest('ab12')), { method: 'POST', path: '/me/smtp/ab12/test' });
  assert.deepEqual(await run(client.smtpTest('../../projects')), { method: 'POST', path: '/me/smtp/..%2F..%2Fprojects/test' });
  assert.deepEqual(await run(client.projectSmtp('mon-app', 'ab12', 'now')),
    { method: 'PUT', path: '/projects/mon-app/smtp', body: { profile: 'ab12', apply: 'now' } });
  assert.deepEqual(await run(client.projectSmtp('mon-app', null, 'next_deploy')),
    { method: 'PUT', path: '/projects/mon-app/smtp', body: { profile: null, apply: 'next_deploy' } });
});

test('I10 : le mot de passe ne part que s\'il est saisi ; « aucune sécurité » part sans identifiants', () => {
  const form = { label: ' Gmail ', host: ' smtp.gmail.com ', port: 587, security: 'starttls' as const,
                 username: ' moi@exemple.fr ', from_email: ' moi@exemple.fr ', password: '' };
  const unchanged = smtpBody(form);
  assert.equal('password' in unchanged, false);            // champ vide = clé absente = inchangé
  assert.deepEqual(unchanged, { label: 'Gmail', host: 'smtp.gmail.com', port: 587, security: 'starttls', username: 'moi@exemple.fr', from_email: 'moi@exemple.fr' });
  assert.equal(smtpBody({ ...form, password: '  espaces gardés  ' }).password, '  espaces gardés  ');
  const none = smtpBody({ ...form, security: 'none', password: 'reste-du-formulaire' });
  assert.deepEqual([none.username, none.password], ['', '']);
  assert.deepEqual(SMTP_DEFAULT_PORT, { starttls: 587, ssl: 465, none: 25 });
});

test('I10 : contrôle de saisie et erreurs nommées', () => {
  const ok = { label: 'x', host: 'smtp.exemple.fr', port: 587, security: 'starttls' as const, username: '', from_email: 'a@b.fr' };
  assert.deepEqual(smtpProblems(ok), []);
  assert.equal(smtpProblems({ ...ok, label: ' ', host: 'a b', port: 70000, from_email: 'pas-une-adresse' }).length, 4);
  assert.equal(smtpProblems({ ...ok, port: 0 }).length, 1);
  const used = toEngineError({ status: 409, error: { error: 'smtp_in_use', detail: 'Profil rattaché.', projects: ['mon-app', 'autre', 3] } });
  assert.equal(used.code, 'smtp_in_use');
  assert.deepEqual(used.projects, ['mon-app', 'autre']);
  const failed = toEngineError({ status: 502, error: { error: 'smtp_error', detail: '535 5.7.8 Username and Password not accepted' } });
  assert.equal(failed.code, 'smtp_error');                 // un 502 du moteur avec un corps JSON n'est pas « moteur absent »
  assert.equal(failed.detail, '535 5.7.8 Username and Password not accepted');
  assert.equal(toEngineError({ status: 429, error: { error: 'rate_limited', detail: 'Attendez 30 s.' } }).code, 'rate_limited');
  // Moteur en service sans ces routes : 404 sans corps JSON → « pas encore disponible ».
  assert.equal(toEngineError({ status: 404, error: '404 page not found' }).code, 'no_engine');
  assert.deepEqual(toEngineError({ status: 404, error: '' }).projects, []);
});

test('I10 : profil modifié — le champ `stale` du moteur fait foi, la mémoire de session n\'est qu\'un repli', () => {
  assert.equal(smtpIsStale({ profile: 'p1', label: 'x', stale: true }, false), true);
  assert.equal(smtpIsStale({ profile: 'p1', label: 'x', stale: false }, true), false);   // le moteur dit non : on le croit
  assert.equal(smtpIsStale({ profile: 'p1', label: 'x' }, true), true);                  // champ absent : repli
  assert.equal(smtpIsStale({ profile: 'p1', label: 'x' }, false), false);
  assert.equal(smtpIsStale({ profile: null, label: null, stale: true }, true), false);   // aucun profil rattaché : rien à signaler
  assert.equal(smtpIsStale(undefined, true), false);
  assert.equal(smtpIsStale(null, true), false);
});

test('I6 v10 : sections de la liste d\'après `kind`', () => {
  const p = (name: string, kind?: string) => ({ name, kind }) as unknown as Project;
  assert.deepEqual(projectSections([]), []);
  // Moteur en service : aucun `kind` → une seule liste, sans intertitre.
  const flat = projectSections([p('a'), p('b')]);
  assert.equal(flat.length, 1);
  assert.equal(flat[0].title, null);
  assert.deepEqual(flat[0].projects.map(x => x.name), ['a', 'b']);
  // Deux natures : applications d'abord, ordre du moteur conservé dans chaque section.
  const two = projectSections([p('storage', 'outil'), p('test', 'application'), p('lab-admin', 'outil'), p('carto', 'application')]);
  assert.deepEqual(two.map(s => [s.title, s.projects.map(x => x.name)]),
    [['Projets de déploiement', ['test', 'carto']], ['Outils de dev', ['storage', 'lab-admin']]]);
  // Section vide non rendue.
  assert.deepEqual(projectSections([p('test', 'application')]).map(s => s.title), ['Projets de déploiement']);
  assert.deepEqual(projectSections([p('storage', 'outil')]).map(s => s.title), ['Outils de dev']);
  // Nature inconnue ou absente au milieu des autres : jamais perdue.
  const odd = projectSections([p('test', 'application'), p('x', 'nature-future'), p('y')]);
  assert.deepEqual(odd.map(s => [s.title, s.projects.length]), [['Projets de déploiement', 1], ['Autres', 2]]);
  assert.equal(odd.reduce((n, s) => n + s.projects.length, 0), 3);
});

test('variables d\'environnement : noms seulement, quelle que soit la forme reçue', async () => {
  const { client, calls } = recorder();
  await firstValueFrom(client.envGet('mon-app', 'MA_CLE'));
  assert.deepEqual(calls.pop(), { method: 'GET', path: '/projects/mon-app/env/MA_CLE' });
  await firstValueFrom(client.envGet('mon-app', '../../me/database-password'));
  assert.equal(calls.pop()?.path, '/projects/mon-app/env/..%2F..%2Fme%2Fdatabase-password');
  // Nouvelle forme.
  assert.deepEqual(envRows([{ key: 'DB_PASSWORD', managed: true, has_value: true }, { key: 'MA_CLE', managed: false, has_value: false }]),
    [{ key: 'DB_PASSWORD', managed: true, hasValue: true }, { key: 'MA_CLE', managed: false, hasValue: false }]);
  // Ancienne forme du moteur en service : la valeur est JETÉE, elle n'apparaît dans aucune ligne.
  const legacy = envRows([{ key: 'MA_CLE', managed: false, value: 'SECRET-EN-CLAIR' }, { key: 'DB_PASSWORD', managed: true, value: null }]);
  assert.deepEqual(legacy, [{ key: 'MA_CLE', managed: false, hasValue: null }, { key: 'DB_PASSWORD', managed: true, hasValue: null }]);
  assert.equal(JSON.stringify(legacy).includes('SECRET-EN-CLAIR'), false);
  // Réponses abîmées : rien, jamais d'exception.
  for (const bad of [undefined, null, 'x', {}, [null, 3, {}, { key: '' }, { key: 7 }]]) assert.deepEqual(envRows(bad), []);
  assert.equal(toEngineError({ status: 403, error: { error: 'managed_key', detail: 'Clé gérée par le lab.' } }).code, 'managed_key');
});

test('cloisonnement : verdicts, et « Tout tester »', async () => {
  const { client, calls } = recorder();
  await firstValueFrom(client.runAllTests());
  assert.deepEqual(calls.pop(), { method: 'POST', path: '/tests/run-all' });
  assert.deepEqual(cloisonnementLabel('ok'), { label: 'cloisonnement vérifié', tone: 'ok' });
  assert.equal(cloisonnementLabel('ko').tone, 'ko');
  // « absent » = aucun test trouvé : jamais un succès. Idem pour l'inconnu.
  for (const v of ['absent', 'non-lancé', 'valeur-future', '', null, undefined]) assert.notEqual(cloisonnementLabel(v).tone, 'ok');
  assert.deepEqual(runAllSummary([{ verdict: 'ok' }, { verdict: 'ok' }]), { ok: 2, ko: 0, absent: 0, other: 0, allOk: true });
  assert.equal(runAllSummary([{ verdict: 'ok' }, { verdict: 'absent' }]).allOk, false);
  assert.equal(runAllSummary([{ verdict: 'ok' }, { verdict: 'ko' }]).allOk, false);
  assert.equal(runAllSummary([]).allOk, false);              // rien de testé n'est pas « tout est bon »
  assert.equal(runAllSummary(undefined).allOk, false);
  assert.deepEqual(runAllSummary([{ verdict: 'non-lancé' }, { verdict: 'x' }]), { ok: 0, ko: 0, absent: 0, other: 2, allOk: false });
});

// ── Adresse d'essai (chantier essai-dev, contrat v1, I2) ─────────────────────
// Réponses recopiées du contrat (`chantiers/essai-dev/CONTRAT.md` §4-I2), <DOMAIN> = lab.example.org.

const ESSAI = {
  state: 'running', current: true, app: 'mon-app',
  url: 'https://lab.example.org/dev-hassan/', api_url: 'https://lab.example.org/dev-hassan-api/',
  groups: ['developers'], built_at: '2026-10-13T15:02:11+02:00', expires_at: '2026-10-14T03:02:11+02:00',
  services: [{ service: 'backend', state: 'running' }, { service: 'frontend', state: 'running' }],
};
const ESSAI_ABSENT = { state: 'absent', current: false, app: null, url: null, api_url: null,
                       groups: [], built_at: null, expires_at: null, services: [] };

test('essai I2 : les trois routes — méthode, chemin, jamais de corps ni de paramètre', async () => {
  const { client, calls } = recorder();
  const run = async (o: Observable<unknown>) => { await firstValueFrom(o); return calls.pop(); };
  assert.deepEqual(await run(client.previewStatus('mon-app')), { method: 'GET', path: '/projects/mon-app/preview' });
  assert.deepEqual(await run(client.previewDeploy('mon-app')), { method: 'POST', path: '/projects/mon-app/preview' });
  assert.deepEqual(await run(client.previewStop('mon-app')), { method: 'DELETE', path: '/projects/mon-app/preview' });
  // Un nom piégé ne change pas de route.
  assert.equal((await run(client.previewDeploy('../../me/init')))?.path, '/projects/..%2F..%2Fme%2Finit/preview');
  assert.equal((await run(client.previewStop('app?as=sacha')))?.path, '/projects/app%3Fas%3Dsacha/preview');
  assert.equal(calls.length, 0);
});

test('essai I2 : ticket de job, arrêt, et résultat du job', async () => {
  const ticket = { job_id: 'a1b2c3d4e5f60718', kind: 'preview', app: 'mon-app', state: 'queued', jobs_ahead: 0 };
  const a = recorder(() => of(ticket));
  const got = await firstValueFrom(a.client.previewDeploy('mon-app'));
  assert.deepEqual([got.job_id, got.kind, got.state, got.jobs_ahead], ['a1b2c3d4e5f60718', 'preview', 'queued', 0]);

  const b = recorder(() => of({ app: 'mon-app', stopped: true }));
  assert.equal((await firstValueFrom(b.client.previewStop('mon-app'))).stopped, true);
  const c = recorder(() => of({ app: 'mon-app', stopped: false }));     // l'adresse ne montrait pas ce projet
  assert.equal((await firstValueFrom(c.client.previewStop('mon-app'))).stopped, false);

  // Suivi : celui des autres jobs. Réussi → l'objet essai ; échoué → step de I1, error, reasons.
  const done = job({ kind: 'preview', state: 'succeeded', terminal: true, step: 'done',
                     result: { ok: true, step: 'done', preview: ESSAI } });
  const d = recorder(() => of(done));
  const last = await lastValueFrom(d.client.watchJob('a1b2c3d4e5f60718', 1));
  assert.equal(last.result?.ok, true);
  assert.deepEqual(toPreview(last.result?.preview), ESSAI);
  const ko = job({ kind: 'preview', state: 'failed', terminal: true, step: 'validate', result: {
    ok: false, step: 'validate', error: 'le dépôt est refusé par le contrôle de sûreté', reasons: ['[ports] …', '[bind] …'] } });
  assert.deepEqual([ko.result?.step, ko.result?.reasons?.length], ['validate', 2]);
  const bare = job({ kind: 'preview', state: 'failed', terminal: true, step: 'build', result: { ok: false, step: 'build', error: 'échec du build', reasons: [] } });
  assert.deepEqual(bare.result?.reasons, []);                           // `reasons` éventuellement vide
});

test('essai I2 : objet essai — running, absent, current false', () => {
  // running, c'est ce projet.
  const run = toPreview(ESSAI);
  assert.deepEqual(run, ESSAI);
  assert.equal(previewShowsThis(run), true);
  assert.equal(previewOtherApp(run), null);
  assert.deepEqual(previewStateLabel(run.state), { label: 'en service', tone: 'ok' });

  // absent : rien à montrer, pas de terme.
  const none = toPreview(ESSAI_ABSENT);
  assert.deepEqual(none, ESSAI_ABSENT);
  assert.equal(previewShowsThis(none), false);
  assert.equal(previewOtherApp(none), null);
  assert.equal(none.expires_at, null);

  // current false : l'adresse du propriétaire montre un AUTRE de ses projets.
  const other = toPreview({ ...ESSAI, current: false, app: 'autre-app' });
  assert.equal(previewShowsThis(other), false);
  assert.equal(previewOtherApp(other), 'autre-app');
  // current false et rien de montré.
  assert.equal(previewOtherApp(toPreview({ ...ESSAI_ABSENT, current: false })), null);

  // App sans backend / sans frontend : l'adresse absente vaut null.
  assert.equal(toPreview({ ...ESSAI, api_url: null }).api_url, null);
  assert.equal(toPreview({ ...ESSAI, url: null }).url, null);

  // degraded et stopped restent « ce projet » : on peut les arrêter ou les reconstruire.
  for (const state of ['degraded', 'stopped']) assert.equal(previewShowsThis(toPreview({ ...ESSAI, state })), true);
  assert.equal(previewStateLabel('degraded').tone, 'warn');
  assert.equal(previewStateLabel('stopped').tone, 'ko');
  assert.deepEqual(previewStateLabel('absent'), { label: 'aucun essai', tone: '' });
  assert.deepEqual(previewStateLabel('etat-futur'), { label: 'etat-futur', tone: 'warn' });   // jamais vert par défaut
  assert.deepEqual(['running', 'starting', 'exited', 'unhealthy', 'x'].map(previewServiceTone), ['ok', 'warn', 'ko', 'ko', 'ko']);
});

test('essai I2 : une réponse abîmée donne « absent », seuls les champs du contrat sont repris', () => {
  for (const bad of [undefined, null, 'x', 3, [], {}]) {
    const p = toPreview(bad);
    assert.deepEqual(p, ESSAI_ABSENT);
    assert.equal(previewShowsThis(p), false);
  }
  const odd = toPreview({ ...ESSAI, current: 'true', groups: ['developers', 3, ''], built_at: 'pas une date',
                          expires_at: 7, services: [null, { service: 'backend' }, { state: 'running' }, 'x'],
                          secret: 'NE-DOIT-PAS-PASSER' });
  assert.equal(odd.current, false);                                    // seul un `true` exact vaut « ce projet »
  assert.deepEqual(odd.groups, ['developers']);
  assert.deepEqual([odd.built_at, odd.expires_at], [null, null]);     // une date illisible ne casse pas l'affichage
  assert.deepEqual(odd.services, [{ service: 'backend', state: 'inconnu' }]);
  assert.equal(JSON.stringify(odd).includes('NE-DOIT-PAS-PASSER'), false);
});

test('essai I2 : chaque erreur immédiate', () => {
  const err = (status: number, body: unknown) => toEngineError({ status, error: body });

  const notFound = err(404, { error: 'not_found', detail: 'Projet introuvable.' });
  assert.equal(notFound.code, 'not_found');
  assert.equal(previewUnavailable(notFound), 'not_served');

  const init = err(409, { error: 'not_initialized', detail: "Initialisez d'abord votre espace." });
  assert.equal(init.code, 'not_initialized');
  assert.equal(previewUnavailable(init), null);
  assert.equal(previewErrorText(init), "Initialisez d'abord votre espace.");

  const noWs = err(409, { error: 'no_workspace', detail: 'aucun dossier de travail pour ce projet' });
  assert.equal(noWs.code, 'no_workspace');
  assert.equal(previewUnavailable(noWs), null);
  assert.match(previewErrorText(noWs), /ouvrez d'abord son espace/);

  const exists = err(409, { error: 'job_exists', detail: 'Un job est déjà en cours.', job_id: 'a1b2c3d4e5f60718' });
  assert.deepEqual([exists.code, exists.jobId], ['job_exists', 'a1b2c3d4e5f60718']);
  assert.equal(previewUnavailable(exists), null);

  const full = err(429, { error: 'queue_full', detail: "La file d'attente est pleine." });
  assert.equal(full.code, 'queue_full');
  assert.equal(previewErrorText(full), "La file d'attente est pleine.");

  // Lab sans domaine : pas une panne, un message discret.
  const noDomain = err(503, { error: 'unavailable', detail: "Le lab n'a pas de domaine." });
  assert.equal(noDomain.code, 'unavailable');
  assert.equal(previewUnavailable(noDomain), 'no_domain');

  // Moteur en service qui ne connaît pas encore ces routes : 404, avec ou sans corps JSON.
  assert.equal(previewUnavailable(err(404, '404 page not found')), 'not_served');
  assert.equal(previewUnavailable(err(404, '')), 'not_served');
  // Une vraie panne n'est pas maquillée en « pas encore disponible ».
  for (const e of [err(0, null), err(502, 'Bad Gateway'), err(503, 'Service Unavailable'), err(500, 'boom'),
                   err(403, { error: 'forbidden', detail: 'Non.' })]) {
    assert.equal(previewUnavailable(e), null);
  }
  assert.deepEqual(Object.keys(PREVIEW_UNAVAILABLE_TEXT).sort(), ['no_domain', 'not_served']);
});

test("essai I2 : une adresse n'est un lien que en https et sur l'origine du lab", () => {
  const origin = 'https://lab.example.org';
  assert.ok(isPreviewUrl('https://lab.example.org/dev-hassan/', origin));
  assert.ok(isPreviewUrl('https://lab.example.org/dev-hassan-api/', origin));
  for (const bad of ['http://lab.example.org/dev-hassan/', 'https://evil.example/dev-hassan/',
                     'https://lab.example.org.evil.io/dev-hassan/', 'https://lab.example.org@evil.example/dev-hassan/',
                     'https://lab.example.org:8443/dev-hassan/', '//lab.example.org/dev-hassan/', '/dev-hassan/',
                     'javascript:alert(1)', ' https://lab.example.org/dev-hassan/', 'HTTPS://lab.example.org/dev-hassan/',
                     '', null, undefined, 42]) {
    assert.equal(isPreviewUrl(bad, origin), false, String(bad));
  }
  // Lab servi en http (local) : aucune adresse d'essai n'y devient un lien.
  assert.equal(isPreviewUrl('http://localhost:4201/dev-hassan/', 'http://localhost:4201'), false);
});

// ── Précisions du contrat v2 (I2) ────────────────────────────────────────────

test('essai I2 v2 : `423 busy` sur l\'arrêt — « le lab est occupé », pas une indisponibilité', () => {
  const busy = toEngineError({ status: 423, error: { error: 'busy', detail: 'Un déploiement est en cours.' } });
  assert.equal(busy.code, 'busy');
  assert.equal(previewUnavailable(busy), null);                 // le bloc garde ses boutons
  assert.match(previewErrorText(busy), /Le lab est occupé/);
  assert.match(previewErrorText(toEngineError({ status: 423, error: { error: 'busy' } })), /Le lab est occupé/);
});

test('essai I2 v2 : un `step` inconnu (`lock`, `interne`, futur) est un échec ordinaire avec `error`', async () => {
  for (const step of ['lock', 'interne', 'etape-future']) {
    const ko = job({ kind: 'preview', state: 'failed', terminal: true, step,
                     result: { ok: false, step, error: 'le verrou de déploiement est occupé', reasons: [] } });
    const { client, calls } = recorder(() => of(ko));
    const last = await lastValueFrom(client.watchJob('a1b2c3d4e5f60718', 1));
    assert.equal(calls.length, 1);                              // terminal : le suivi s'arrête
    assert.deepEqual([last.state, last.result?.ok, last.result?.step, last.result?.error],
      ['failed', false, step, 'le verrou de déploiement est occupé']);
    assert.equal(last.result?.preview, undefined);
  }
});

test('essai I2 v2 : `expires_at: null` sur un essai `running`', () => {
  const p = toPreview({ ...ESSAI, expires_at: null });
  assert.equal(p.expires_at, null);                             // affiché « — », jamais « Invalid Date »
  assert.equal(p.state, 'running');
  assert.equal(previewShowsThis(p), true);                      // reste l'essai de ce projet, arrêtable
  assert.equal(p.built_at, ESSAI.built_at);
  // Date de construction illisible : les deux dates tombent, le reste tient.
  const q = toPreview({ ...ESSAI, built_at: 'illisible', expires_at: null });
  assert.deepEqual([q.built_at, q.expires_at, q.url], [null, null, ESSAI.url]);
});

test('essai I2 v2 : `500 failed` et `503 unavailable` sur la lecture', () => {
  const failed = toEngineError({ status: 500, error: { error: 'failed', detail: "La sortie du script d'essai est inexploitable." } });
  assert.equal(failed.code, 'failed');
  assert.equal(previewUnavailable(failed), null);               // une vraie erreur : affichée, avec son detail
  assert.equal(failed.detail, "La sortie du script d'essai est inexploitable.");
  assert.ok(toEngineError({ status: 500, error: { error: 'failed' } }).detail.length > 0);
  // Script absent : même traitement que le lab sans domaine — pas d'essai ici, phrase discrète.
  const absent = toEngineError({ status: 503, error: { error: 'unavailable', detail: 'app-preview.sh est absent.' } });
  assert.equal(previewUnavailable(absent), 'no_domain');
  assert.doesNotMatch(PREVIEW_UNAVAILABLE_TEXT.no_domain, /^Pas d'adresse d'essai sur ce lab : il n'a pas de nom de domaine\.$/);
});

// ── Modules (chantier « modules », contrat v1, I4) ────────────────────────────
// Réponses recopiées des formes réelles d'I2 (`lab-modules.sh list|show|plan --json`).

const MOD_PERIPH = {
  name: 'peripheriques', label: 'Périphériques', description: 'Caméra et micro de l\'hôte.',
  category: 'application', required: false, owner: 'sacha', path: 'deploiement/peripheriques',
  source: 'catalogue', valid: true, errors: [], state: 'installed', containers: { running: 2, total: 2 },
  no_autodeploy: false, selected: true, priority: 50, provides: { interface: null },
  requires: { modules: [{ name: 'lab-media', interface: '1' }], system: [{ command: 'ffmpeg', min_version: '6.0', why: 'capture' }], domain: false },
  resources: { build_ram_mb: 1500, disk_mb: null, build_minutes: null, heavy_build: false },
  settings: [{ key: 'PERIPHERIQUES_BRIDGE_KEY', question: 'Clé du pont…', required: false, secret: true, set: true }],
  groups: ['developers', 'admins'], install: null,
  deployed: { sha: '2080f194c78d02bfbf5842a723873a967439797b', at: '2026-11-01T22:35:06+01:00' },
};
const MOD_LIST = {
  schema: 1,
  selection: { memorized: true, modules: ['peripheriques'], updated_at: '2026-11-14T10:00:00+01:00', by: 'sacha' },
  modules: [
    { ...MOD_PERIPH, name: 'sso-lab', label: 'sso-lab', category: 'socle', required: true, requires: { modules: [], system: [], domain: false }, settings: [] },
    { ...MOD_PERIPH, name: 'lab-media', label: 'Flux', category: 'cadriciel', requires: { modules: [], system: [], domain: false }, settings: [], provides: { interface: '1' } },
    MOD_PERIPH,
  ],
  job: null,
};
const PLAN = {
  ok: true, requested: ['craft-lab'], reinstall: true, with_deps: true,
  steps: [
    { module: 'storage', action: 'reinstall', reason: 'dépendance de craft-lab', hook: false,
      resources: { build_ram_mb: 1500, disk_mb: null, build_minutes: null, heavy_build: false }, settings: [] },
    { module: 'craft-lab', action: 'reinstall', reason: 'demandé', hook: true,
      resources: { build_ram_mb: 1500, disk_mb: null, build_minutes: 6, heavy_build: false },
      settings: [{ key: 'CRAFT_KEY', question: 'Clé ?', required: true, secret: true, set: false }] },
  ],
  blocked: [],
  settings_missing: [
    { module: 'craft-lab', key: 'CRAFT_KEY', question: 'Clé ?', required: true, secret: true },
    { module: 'craft-lab', key: 'CRAFT_NOTE', question: 'Note', required: false, secret: false },
  ],
  warnings: ['storage tourne déjà : il sera reconstruit'],
};

test('modules I4 : les quatre routes — méthode, chemin, corps, paramètres', async () => {
  const { client, calls } = recorder();
  const run = async (o: Observable<unknown>) => { await firstValueFrom(o); return calls.pop(); };
  assert.deepEqual(await run(client.modules()), { method: 'GET', path: '/modules' });
  assert.deepEqual(await run(client.module('peripheriques')), { method: 'GET', path: '/modules/peripheriques' });
  assert.deepEqual(await run(client.module('peripheriques', true)), { method: 'GET', path: '/modules/peripheriques', params: { check: '1' } });
  assert.deepEqual(await run(client.modulePlan({ modules: ['craft-lab', 'craft-lab', 'peripheriques'], reinstall: true, with_deps: false })),
    { method: 'POST', path: '/modules/plan', body: { modules: ['craft-lab', 'peripheriques'], reinstall: true, with_deps: false } });
  assert.deepEqual(await run(client.moduleInstall({ modules: ['craft-lab'], reinstall: false, with_deps: true })),
    { method: 'POST', path: '/modules/install', body: { modules: ['craft-lab'], reinstall: false, with_deps: true } });
  assert.deepEqual(await run(client.moduleInstall({ modules: ['craft-lab'], reinstall: false, with_deps: true, settings: { 'craft-lab': { CRAFT_KEY: 's3cr3t' } } })),
    { method: 'POST', path: '/modules/install', body: { modules: ['craft-lab'], reinstall: false, with_deps: true, settings: { 'craft-lab': { CRAFT_KEY: 's3cr3t' } } } });
  // `settings` vide : la clé ne part pas. Booléens stricts même si l'appelant passe autre chose.
  assert.deepEqual((await run(client.moduleInstall({ modules: ['a'], reinstall: 1 as unknown as boolean, with_deps: false, settings: {} })))?.body,
    { modules: ['a'], reinstall: false, with_deps: false });
  // Un nom piégé ne change pas de route.
  assert.equal((await run(client.module('../projects')))?.path, '/modules/..%2Fprojects');
  assert.equal((await run(client.module('x?check=1')))?.path, '/modules/x%3Fcheck%3D1');
  assert.equal(calls.length, 0);
});

test('modules I4 : liste — formes d\'I2 reprises, `job`, et jamais une valeur de réglage', () => {
  const l = toModuleList({ ...MOD_LIST, job: 'abc123' });
  assert.equal(l.job, 'abc123');
  assert.deepEqual(l.selection, { memorized: true, modules: ['peripheriques'], updated_at: '2026-11-14T10:00:00+01:00', by: 'sacha' });
  assert.deepEqual(l.modules.map(m => m.name), ['sso-lab', 'lab-media', 'peripheriques']);
  const p = l.modules[2];
  assert.deepEqual(p.requires.modules, [{ name: 'lab-media', interface: '1' }]);
  assert.deepEqual(p.requires.system, [{ command: 'ffmpeg', min_version: '6.0', why: 'capture' }]);
  assert.deepEqual(p.containers, { running: 2, total: 2 });
  assert.equal(p.deployed?.sha, '2080f194c78d02bfbf5842a723873a967439797b');
  assert.equal(toModuleList(MOD_LIST).job, null);
  // Un moteur qui laisserait passer une valeur : elle n'atteint pas l'état de la page.
  const leaky = toModuleItem({ ...MOD_PERIPH, settings: [{ key: 'K', question: 'q', required: true, secret: true, set: true, value: 'FUITE', default: 'FUITE' }] });
  assert.deepEqual(leaky?.settings, [{ key: 'K', question: 'q', required: true, secret: true, set: true }]);
  assert.ok(!JSON.stringify(leaky).includes('FUITE'));
});

test('modules I4 : champs absents tolérés, élément sans nom rejeté', () => {
  const bare = toModuleItem({ name: 'x' });
  assert.ok(bare);
  assert.deepEqual([bare!.label, bare!.category, bare!.state, bare!.valid, bare!.install, bare!.deployed, bare!.priority],
    ['x', 'application', 'unknown', true, null, null, null]);
  assert.deepEqual(bare!.resources, { build_ram_mb: null, disk_mb: null, build_minutes: null, heavy_build: false });
  assert.deepEqual(bare!.containers, { running: 0, total: 0 });
  assert.equal(toModuleItem({ label: 'sans nom' }), null);
  assert.equal(toModuleItem(null), null);
  const l = toModuleList({ modules: [{ name: 'a' }, 7, { label: 'b' }] });
  assert.deepEqual(l.modules.map(m => m.name), ['a']);
  assert.deepEqual(l.selection, { memorized: false, modules: [], updated_at: null, by: null });
  assert.deepEqual(toModuleList('<html>').modules, []);
  // Réglage sans `secret` : traité comme secret (champ masqué), jamais l'inverse.
  assert.equal(toModuleSetting({ key: 'K' })?.secret, true);
  // Description invalide : état et raisons.
  const inv = toModuleItem({ name: 'y', valid: false, state: 'invalid', errors: ['clé inconnue : « foo »', 3] });
  assert.deepEqual([inv!.valid, inv!.state, inv!.errors], [false, 'invalid', ['clé inconnue : « foo »']]);
  assert.deepEqual(moduleStateLabel('invalid'), { label: 'description invalide', tone: 'ko' });
});

test('modules I4 : détail avec `?check=1` — vérifications et sortie du script', () => {
  const d = toModuleDetail({ ...MOD_PERIPH, ok: false, checks: [
    { what: 'system:ffmpeg', ok: false, detail: 'ffmpeg absent' },
    { what: 'hook', ok: null, detail: 'aucun script', output: [] },
    { what: 'hook', ok: true, detail: 'script --check', output: ['ligne 1', 'ligne 2'] },
    { ok: true },
  ] });
  assert.equal(d?.ok, false);
  assert.deepEqual(d?.checks?.map(c => [c.what, c.ok]), [['system:ffmpeg', false], ['hook', null], ['hook', true]]);
  assert.deepEqual(d?.checks?.[2].output, ['ligne 1', 'ligne 2']);
  // Sans `--check` : ni checks ni ok.
  const plain = toModuleDetail(MOD_PERIPH);
  assert.deepEqual([plain?.checks, plain?.ok], [null, null]);
  // Sortie tronquée à 200 lignes (I2).
  const long = toModuleDetail({ name: 'z', checks: [{ what: 'hook', ok: true, detail: '', output: Array.from({ length: 300 }, (_, i) => `l${i}`) }] });
  assert.equal(long?.checks?.[0].output.length, 200);
});

test('modules I4 : plan — pas, bloqués, réglages manquants, avertissements', () => {
  const p = toModulePlan(PLAN);
  assert.equal(p.ok, true);
  assert.deepEqual(p.steps.map(s => [s.module, s.action, s.hook]), [['storage', 'reinstall', false], ['craft-lab', 'reinstall', true]]);
  assert.equal(p.steps[1].resources.build_minutes, 6);
  assert.deepEqual(p.settings_missing.map(m => [m.key, m.required]), [['CRAFT_KEY', true], ['CRAFT_NOTE', false]]);
  assert.deepEqual(p.warnings, ['storage tourne déjà : il sera reconstruit']);

  const blocked = toModulePlan({ ok: false, requested: ['sso-lab', 'lab-mcp'], reinstall: true, with_deps: false, steps: [],
    blocked: [{ module: 'sso-lab', cause: 'socle', reason: 'sso-lab fait partie du socle : il s\'installe par scripts/install.sh, jamais ici' },
              { module: 'lab-mcp', cause: 'engine_self', reason: 'le moteur ne se redéploie pas lui-même' }],
    settings_missing: [], warnings: [] });
  assert.equal(blocked.ok, false);
  assert.deepEqual(blocked.blocked.map(b => b.cause), ['socle', 'engine_self']);
  // Plan abîmé : jamais présenté comme installable.
  assert.equal(toModulePlan({ steps: [] }).ok, false);
  assert.equal(toModulePlan(null).ok, false);
  assert.equal(toModulePlan({ ok: 'true' }).ok, false);
});

test('modules I4 : corps d\'install — seules les valeurs saisies des clés demandées partent', () => {
  const p = toModulePlan(PLAN);
  const req = { modules: ['craft-lab'], reinstall: true, with_deps: true };
  assert.deepEqual(moduleInstallBody(req, p.settings_missing, {}), { modules: ['craft-lab'], reinstall: true, with_deps: true });
  assert.deepEqual(moduleInstallBody(req, p.settings_missing, { 'craft-lab': { CRAFT_KEY: 'v', CRAFT_NOTE: '', AUTRE: 'jetée' }, autre: { X: 'jetée' } }),
    { modules: ['craft-lab'], reinstall: true, with_deps: true, settings: { 'craft-lab': { CRAFT_KEY: 'v' } } });
  // La valeur n'est ni rognée ni transformée.
  assert.equal(moduleInstallBody(req, p.settings_missing, { 'craft-lab': { CRAFT_KEY: ' a b ' } }).settings?.['craft-lab']['CRAFT_KEY'], ' a b ');
  // Contrôle de saisie : requis, longueur, retour à la ligne.
  assert.deepEqual(moduleSettingsProblems(p.settings_missing, {}), ['craft-lab : CRAFT_KEY est requis.']);
  assert.deepEqual(moduleSettingsProblems(p.settings_missing, { 'craft-lab': { CRAFT_KEY: 'x'.repeat(4097), CRAFT_NOTE: 'a\nb' } }),
    ['craft-lab : CRAFT_KEY dépasse 4096 caractères.', 'craft-lab : CRAFT_NOTE ne doit pas contenir de retour à la ligne.']);
  assert.deepEqual(moduleSettingsProblems(p.settings_missing, { 'craft-lab': { CRAFT_KEY: 'x'.repeat(4096) } }), []);
});

test('modules I4 : ticket d\'install, puis résultat du job par module', async () => {
  const ticket = { job_id: 'f00dfeedc0ffee00', kind: 'modules', app: '', state: 'queued', jobs_ahead: 0, plan: PLAN };
  const a = recorder(() => of(ticket));
  const got = await firstValueFrom(a.client.moduleInstall({ modules: ['craft-lab'], reinstall: true, with_deps: true }));
  assert.deepEqual([got.job_id, got.kind, got.app, got.state], ['f00dfeedc0ffee00', 'modules', '', 'queued']);
  assert.equal(toModulePlan(got.plan).steps.length, 2);

  const done = job({ kind: 'modules', app: '', state: 'failed', terminal: true, step: 'module_lab_media', result: {
    ok: false, step: 'lab-media', error: 'lab-media : échec du déploiement',
    results: [{ module: 'lab-media', action: 'install', ok: false, step: 'setup', sha: null, error: 'échec du build' },
              { module: 'storage', action: 'keep', ok: true, step: 'done', sha: 'a760bfe0e6d0fba13ae47e836ecceaab601fa409' }],
    skipped: [{ module: 'peripheriques', reason: 'dépend de lab-media, en échec' }] } });
  const d = recorder(() => of(done));
  const last = await lastValueFrom(d.client.watchJob('f00dfeedc0ffee00', 1));
  const r = modulesResult(last);
  assert.equal(r?.ok, false);
  assert.equal(r?.error, 'lab-media : échec du déploiement');
  assert.deepEqual(r?.results.map(x => [x.module, x.ok, x.error]), [['lab-media', false, 'échec du build'], ['storage', true, null]]);
  assert.deepEqual(r?.skipped, [{ module: 'peripheriques', reason: 'dépend de lab-media, en échec' }]);
  // Les `results` d'un job modules ne sont jamais lus comme ceux d'un « Tout tester ».
  assert.equal(testsAllResults(last), null);
  assert.equal(modulesResult(job({ kind: 'tests_all', result: { ok: true, results: [] } })), null);
  assert.deepEqual(testsAllResults(job({ kind: 'tests_all', result: { ok: true, results: [{ app: 'a', verdict: 'ok' }] } })), [{ app: 'a', verdict: 'ok' }]);
  // Réussite.
  const ok = modulesResult(job({ kind: 'modules', state: 'succeeded', terminal: true, result: { ok: true, step: 'done', results: [], skipped: [] } }));
  assert.deepEqual([ok?.ok, ok?.step, ok?.error], [true, 'done', null]);
});

test('modules I4 : erreurs — forbidden, invalid avec reasons, job_exists, not_found', () => {
  const fb = toEngineError({ status: 403, error: { error: 'forbidden', detail: 'Réservé au superutilisateur.' } });
  assert.equal(fb.code, 'forbidden');
  assert.match(modulesErrorText(fb, 'list'), /superutilisateur/);

  const inv = toEngineError({ status: 400, error: { error: 'invalid', detail: 'Installation refusée.',
    reasons: ['craft-lab : CRAFT_KEY requis', 'sso-lab fait partie du socle : il s\'installe par scripts/install.sh, jamais ici'] } });
  assert.equal(inv.code, 'invalid');
  assert.deepEqual(inv.reasons, ['craft-lab : CRAFT_KEY requis', 'sso-lab fait partie du socle : il s\'installe par scripts/install.sh, jamais ici']);
  assert.equal(modulesErrorText(inv), 'Installation refusée.');

  const ex = toEngineError({ status: 409, error: { error: 'job_exists', detail: 'Une installation de modules est déjà en cours.', job_id: 'f00dfeedc0ffee00' } });
  assert.deepEqual([ex.code, ex.jobId], ['job_exists', 'f00dfeedc0ffee00']);

  const nf = toEngineError({ status: 404, error: { error: 'not_found', detail: 'module « nope » inconnu du lab' } });
  assert.equal(modulesErrorText(nf), 'module « nope » inconnu du lab');
  // Sur la LISTE, un 404 dit que le moteur en service ne connaît pas encore ces routes.
  assert.match(modulesErrorText(nf, 'list'), /pas encore/);
  assert.match(modulesErrorText(toEngineError({ status: 404, error: '<html>' }), 'list'), /pas encore/);
  assert.equal(toEngineError({ status: 0 }).code, 'no_engine');
  assert.doesNotMatch(modulesErrorText(toEngineError({ status: 0 }), 'list'), /pas encore/);
});

test('modules : libellés tolérants', () => {
  assert.deepEqual(['installed', 'stopped', 'not_installed', 'inaccessible', 'absent', 'invalid'].map(s => moduleStateLabel(s).label),
    ['installé', 'arrêté', 'non installé', 'inaccessible', 'absent', 'description invalide']);
  assert.deepEqual(moduleStateLabel('futur'), { label: 'futur', tone: 'warn' });
  assert.equal(moduleCategoryLabel('socle'), 'Socle');
  assert.equal(moduleCategoryLabel('autre'), 'autre');
  assert.match(moduleSourceLabel('module'), /lab-module\.json/);
  assert.equal(moduleActionLabel('keep'), 'inchangé');
  assert.equal(moduleResourcesLabel({ build_ram_mb: null, disk_mb: null, build_minutes: null, heavy_build: false }), '—');
  assert.match(moduleResourcesLabel({ build_ram_mb: 4000, disk_mb: null, build_minutes: 6, heavy_build: true }), /Mo de mémoire · ≈ 6 min · build lourd$/);
  assert.ok(MODULE_NAME_RE.test('traitement-de-fichiers-compils') && !MODULE_NAME_RE.test('-x') && !MODULE_NAME_RE.test('A'));
});
