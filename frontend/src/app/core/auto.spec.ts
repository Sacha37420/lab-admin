/**
 * Chantier « automatisation-ui » (contrat v3) : client du moteur pour les routes d'I5 et logique
 * de la page `/automatisation` (I6). Réponses recopiées du contrat, faux moteur en mémoire
 * (`npm run test:engine`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Observable, firstValueFrom, of, throwError } from 'rxjs';
import '@angular/compiler';
import { DefaultUrlSerializer } from '@angular/router';
import {
  AUTO_REASON_MAX, AutoJour, AutoPrompt, EngineClient, EngineRequest, toAutoJournal, toAutoPrompts, toAutoReglages, toAutoState,
  toEngineError,
} from './engine.client';
import {
  AUTO_ACTIVE_MS, AUTO_IDLE_MS, RELAIS_REDIRECT, autoErrorText, calProblems, ciblesLabel, demandeLabel, depositToken,
  fromCalRows, refreshDue, resultLabel, statutLabel, tabFromQuery, toCalRows,
  cronLabel, hourLabel, markersIn, minutesLabel, plageLabel, previewValues, promptGroups, relaisSourceLabel, renderPrompt,
  roleLabel, secondsLabel, splitMarkers, unknownMarkers,
} from './auto.view';

function recorder(reply: (req: EngineRequest) => Observable<unknown> = () => of({})) {
  const calls: EngineRequest[] = [];
  const client = new EngineClient(req => { calls.push(req); return reply(req); });
  return { client, calls };
}
const fail = (status: number, error: unknown) => () => throwError(() => ({ status, error }));

const PASSAGE = {
  tache: 'interface', date: '2026-12-05', phase: 'reprise', statut: 'limite', session_id: 'd061',
  debut: '2026-12-05T00:00:05+01:00', fin: '2026-12-05T05:10:25+01:00',
  pr: ['https://github.com/Sacha37420/lab-admin/pull/14'], issues: ['https://github.com/Sacha37420/sso-lab/issues/40'],
  detail: 'session interrompue', passage: '2026-12-05-interface',
};
const JOURS_DEPOT: AutoJour[] = [
  { jour: 1, tache: 'securite', cibles: 'rotation:2' }, { jour: 2, tache: 'metier-ux', cibles: 'rotation:2' },
  { jour: 3, tache: 'securite', cibles: 'rotation:2' }, { jour: 4, tache: 'metier-ux', cibles: 'rotation:2' },
  { jour: 5, tache: 'securite', cibles: 'rotation:2' }, { jour: 6, tache: 'interface', cibles: 'lab-admin,_racine' },
  { jour: 7, tache: 'services', cibles: '_racine,lab-admin,storage,oauth-hub,app-builder' },
];
const REGLAGES = {
  calendrier: { source: 'depot', jours: JOURS_DEPOT, taches: ['interface', 'metier-ux', 'securite', 'services'] },
  apps: ['analyse-lora', 'carto-lab', 'craft-lab'],
  cibles_fixes: ['_racine', 'app-builder', 'lab-admin', 'oauth-hub', 'storage'],
  exclus: ['craft-lab'],
  rotations: [{ tache: 'metier-ux', n: 2, position: 1, total: 3, prochaines: ['carto-lab', 'analyse-lora'] },
              { tache: 'securite', n: 2, position: 0, total: 3, prochaines: ['analyse-lora', 'carto-lab'] }],
  planification: { lancer: '0 0 * * *', rattraper: '10 5 * * *', fin: '05:00', fin_rattrapage: '08:00', duree_manuelle_min: 300,
                   unite_demande: true, at: '2026-12-06T15:00:00+01:00' },
  relais: { plage: '09:00-23:00', limite_jour: 6, session_min: 45, scrutation_s: 300, essai: true, propose_jours: 14,
            propose_couts: ['S'], label_decide: 'décidé', sources: ['decision', 'pr_nuit', 'propose', 'feuille'] },
};
const AUTO = {
  pause: { by: 'sacha', at: '2026-12-06T14:03:00+01:00', reason: 'vacances' },
  passages: [PASSAGE],
  reglages: REGLAGES,
  pause_journal: ['[2026-12-06 00:00] ‖ nuits en pause (par sacha le …) : rien lancé'],
  jetons: { nuits: { present: true, depose_le: '2026-12-06T10:00:00+01:00' }, relais: { present: false, depose_le: null } },
  demande: { id: 'ab12', type: 'verifier', tache: null, by: 'sacha', at: '2026-12-06T14:05:00+01:00', etat: 'en_cours' },
  derniere_demande: { id: 'aa00', type: 'lancer', tache: 'securite', by: 'sacha', at: '2026-12-06T13:00:00+01:00',
                      debut: '2026-12-06T13:00:02+01:00', fin: '2026-12-06T13:00:09+01:00', code: 75, sortie: 'verrou occupé' },
  consommateur: 'inconnu',
};

test('auto : chaque route d\'I5 — méthode, chemin, corps', async () => {
  const { client, calls } = recorder();
  const run = async (o: Observable<unknown>) => { await firstValueFrom(o); return calls.pop(); };
  assert.deepEqual(await run(client.auto()), { method: 'GET', path: '/auto' });
  assert.deepEqual(await run(client.autoJournal('2026-12-05-interface')),
    { method: 'GET', path: '/auto/passages/2026-12-05-interface/journal' });
  assert.deepEqual(await run(client.autoJournal('2026-12-05-interface', 2000)),
    { method: 'GET', path: '/auto/passages/2026-12-05-interface/journal', params: { n: '2000' } });
  // n borné à 1..2000 (I5).
  assert.deepEqual((await run(client.autoJournal('x', 99999)))?.params, { n: '2000' });
  assert.deepEqual((await run(client.autoJournal('x', 0)))?.params, { n: '1' });
  // Un identifiant piégé ne change pas de route.
  assert.equal((await run(client.autoJournal('../../relais')))?.path, '/auto/passages/..%2F..%2Frelais/journal');

  assert.deepEqual(await run(client.autoPause()), { method: 'PUT', path: '/auto/pause', body: {} });
  assert.deepEqual(await run(client.autoPause('  ')), { method: 'PUT', path: '/auto/pause', body: {} });
  assert.deepEqual(await run(client.autoPause(' vacances ')), { method: 'PUT', path: '/auto/pause', body: { reason: 'vacances' } });
  const long = await run(client.autoPause('x'.repeat(300))) as { body: { reason: string } };
  assert.equal(long.body.reason.length, AUTO_REASON_MAX);
  assert.deepEqual(await run(client.autoResume()), { method: 'DELETE', path: '/auto/pause' });

  assert.deepEqual(await run(client.autoCalendar(JOURS_DEPOT)), { method: 'PUT', path: '/auto/calendrier', body: { jours: JOURS_DEPOT } });
  assert.deepEqual(await run(client.autoCalendarReset()), { method: 'DELETE', path: '/auto/calendrier' });
  assert.deepEqual(await run(client.autoExclus(['craft-lab'])), { method: 'PUT', path: '/auto/exclus', body: { apps: ['craft-lab'] } });
  assert.deepEqual(await run(client.autoExclus([])), { method: 'PUT', path: '/auto/exclus', body: { apps: [] } });
  assert.deepEqual(await run(client.autoRotation('securite', 'carto-lab')),
    { method: 'PUT', path: '/auto/rotation/securite', body: { app: 'carto-lab' } });
  assert.deepEqual(await run(client.autoToken('nuits', '  sk-ant-oat01-abc  ')),
    { method: 'PUT', path: '/auto/jetons/nuits', body: { token: 'sk-ant-oat01-abc' } });
  assert.deepEqual((await run(client.autoToken('relais', 't')))?.path, '/auto/jetons/relais');

  assert.deepEqual(await run(client.autoRequest('lancer')), { method: 'POST', path: '/auto/demandes', body: { type: 'lancer' } });
  assert.deepEqual(await run(client.autoRequest('lancer', 'securite')),
    { method: 'POST', path: '/auto/demandes', body: { type: 'lancer', tache: 'securite' } });
  // `tache` n'accompagne que `lancer`.
  assert.deepEqual(await run(client.autoRequest('rattraper', 'securite')), { method: 'POST', path: '/auto/demandes', body: { type: 'rattraper' } });
  assert.deepEqual(await run(client.autoRequest('verifier')), { method: 'POST', path: '/auto/demandes', body: { type: 'verifier' } });
  assert.deepEqual(await run(client.autoRequest('verifier-relais')), { method: 'POST', path: '/auto/demandes', body: { type: 'verifier-relais' } });
});

test('auto : GET /auto — réponse complète d\'I5', () => {
  const s = toAutoState(AUTO);
  assert.deepEqual(s.pause, AUTO.pause);
  assert.deepEqual(s.passages, [PASSAGE]);
  assert.deepEqual(s.reglages, REGLAGES);
  assert.deepEqual(s.pause_journal, AUTO.pause_journal);
  assert.deepEqual(s.jetons, AUTO.jetons);
  assert.deepEqual(s.demande, AUTO.demande);
  assert.deepEqual(s.derniere_demande, AUTO.derniere_demande);
  assert.equal(s.consommateur, 'inconnu');
});

test('auto : GET /auto — état vide et réponse mal formée restent lisibles', () => {
  const empty = toAutoState({ pause: null, passages: [], reglages: { ...REGLAGES, exclus: [], rotations: [] }, pause_journal: [],
    jetons: { nuits: { present: false, depose_le: null }, relais: { present: false, depose_le: null } },
    demande: null, derniere_demande: null, consommateur: 'inconnu' });
  assert.equal(empty.pause, null);
  assert.deepEqual(empty.passages, []);
  assert.equal(empty.demande, null);
  assert.equal(empty.derniere_demande, null);

  const bad = toAutoState({ passages: [1, 'x', { statut: 'fini', pr: ['u', 3] }], reglages: { calendrier: { jours: [{ jour: 9 }, { jour: 2, tache: 'x', cibles: null }] } },
    jetons: { nuits: 'oui' }, demande: 'x', derniere_demande: [] });
  assert.equal(bad.passages.length, 1);
  assert.deepEqual(bad.passages[0].pr, ['u']);
  assert.deepEqual(bad.passages[0].issues, []);            // ancien passage sans `issues` (I8)
  assert.equal(bad.reglages.planification, null);           // pas encore planifié (I10)
  assert.deepEqual(bad.reglages.relais.sources, []);
  assert.equal(bad.reglages.relais.limite_jour, null);
  // Toujours sept jours ; une tâche sans cibles devient « aucun passage ».
  assert.equal(bad.reglages.calendrier.jours.length, 7);
  assert.deepEqual(bad.reglages.calendrier.jours[1], { jour: 2, tache: null, cibles: null });
  assert.deepEqual(bad.jetons.nuits, { present: false, depose_le: null });
  assert.equal(bad.demande, null);
  assert.equal(bad.derniere_demande, null);
  assert.equal(toAutoState(null).passages.length, 0);
  assert.deepEqual(toAutoReglages(undefined).calendrier.jours.map(j => j.jour), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(toAutoJournal({ passage: 'p', lignes: ['a', 2, 'b'], tronque: true }), { passage: 'p', lignes: ['a', 'b'], tronque: true });
});

test('auto : chaque erreur d\'I5 (v2) est traduite en message lisible', async () => {
  const cases: [number, unknown, RegExp][] = [
    [403, { error: 'forbidden', detail: 'Réservé au superutilisateur.' }, /superutilisateur/],
    [409, { error: 'demande_en_cours', detail: 'Une demande est déjà en attente ou en cours.' }, /déjà en attente ou en cours/],
    [409, { error: 'paused', detail: 'Les nuits sont en pause.' }, /en pause/],
    [503, { error: 'auto_unavailable', detail: 'État des nuits illisible.' }, /illisible/],
    [400, { error: 'invalid', field: 'jours', detail: 'ligne 3 : cible invalide « x »' }, /^Calendrier refusé\(e\) : ligne 3 : cible invalide « x »$/],
    [400, { error: 'invalid', field: 'reason', detail: 'Raison trop longue.' }, /^Raison refusé\(e\) : Raison trop longue\.$/],
    [400, { error: 'invalid', field: 'apps', detail: 'app inconnue' }, /^Exclusions refusé/],
    [400, { error: 'invalid', field: 'app', detail: 'app exclue' }, /^Application refusé.*app exclue/],
    [400, { error: 'invalid', field: 'tache', detail: 'Tâche hors rotation.' }, /^Tâche refusé.*hors rotation/],
    [400, { error: 'invalid', field: 'token', detail: 'Jeton Claude attendu (claude setup-token).' }, /^Jeton refusé.*claude setup-token/],
    [400, { error: 'invalid', field: 'type', detail: 'Type inconnu.' }, /^Demande refusé/],
    [404, { error: 'not_found', detail: 'Passage inconnu.' }, /^Passage inconnu\.$/],
  ];
  for (const [status, body, re] of cases) {
    const { client } = recorder(fail(status, body));
    const err = await firstValueFrom(client.autoRequest('lancer')).then(() => null, e => toEngineError(e));
    assert.ok(err);
    assert.equal(err.status, status);
    assert.match(autoErrorText(err), re, JSON.stringify(body));
  }
  // `field` est relu de la réponse.
  assert.equal(toEngineError({ status: 400, error: { error: 'invalid', field: 'jours', detail: 'x' } }).field, 'jours');
  assert.equal(toEngineError({ status: 400, error: { error: 'invalid', detail: 'x' } }).field, null);
  // Le 423 `busy` du moteur garde son propre texte : jamais confondu avec une demande en cours.
  const busy = autoErrorText(toEngineError({ status: 423, error: { error: 'busy', detail: 'Le lab est occupé.' } }));
  assert.equal(busy, 'Le lab est occupé.');
  // Moteur absent (page 404 de Caddy, sans JSON).
  assert.match(autoErrorText(toEngineError({ status: 502, error: '<html>' })), /moteur du lab ne répond pas/);
});

test('auto : jeton en écriture seule — envoyé une fois, jamais rendu ni gardé', async () => {
  const SECRET = 'sk-ant-oat01-' + 'A'.repeat(40);
  const { client, calls } = recorder(() => of({ cible: 'nuits', present: true, depose_le: '2026-12-06T14:10:00+01:00' }));
  const r = await firstValueFrom(depositToken(client, 'nuits', `  ${SECRET}\n`));
  assert.deepEqual(r, { ok: true, jeton: { present: true, depose_le: '2026-12-06T14:10:00+01:00' } });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { method: 'PUT', path: '/auto/jetons/nuits', body: { token: SECRET } });
  assert.ok(!JSON.stringify(r).includes(SECRET));
  // Même si le moteur renvoyait le jeton (il ne le doit pas), il n'entre pas dans le résultat.
  const leaky = recorder(() => of({ cible: 'relais', present: true, depose_le: 'x', token: SECRET }));
  const r2 = await firstValueFrom(depositToken(leaky.client, 'relais', SECRET));
  assert.ok(!JSON.stringify(r2).includes(SECRET));
  // Refus : le message est celui d'I5, sans le jeton.
  const refused = recorder(fail(400, { error: 'invalid', field: 'token', detail: 'Jeton Claude attendu (claude setup-token).' }));
  const r3 = await firstValueFrom(depositToken(refused.client, 'relais', 'pas-un-jeton'));
  assert.equal(r3.ok, false);
  assert.ok(!JSON.stringify(r3).includes('pas-un-jeton'));
  assert.match(!r3.ok ? r3.error : '', /claude setup-token/);
  // Champ vide : aucun appel.
  const none = recorder();
  const r4 = await firstValueFrom(depositToken(none.client, 'nuits', '   '));
  assert.equal(r4.ok, false);
  assert.equal(none.calls.length, 0);
});

test('auto : calendrier — lecture, édition, corps envoyé, contrôles', () => {
  const rows = toCalRows(JOURS_DEPOT);
  assert.deepEqual(rows[0], { jour: 1, tache: 'securite', mode: 'rotation', n: 2, cibles: [] });
  assert.deepEqual(rows[6].cibles, ['_racine', 'lab-admin', 'storage', 'oauth-hub', 'app-builder']);
  assert.deepEqual(fromCalRows(rows), JOURS_DEPOT);                 // aller-retour exact

  const edited = rows.map(r => r.jour === 2 ? { ...r, tache: '' } : r.jour === 6 ? { ...r, mode: 'rotation' as const, n: 5 } : r);
  const body = fromCalRows(edited);
  assert.deepEqual(body[1], { jour: 2, tache: null, cibles: null }); // tâche et cibles nulles ensemble
  assert.deepEqual(body[5], { jour: 6, tache: 'interface', cibles: 'rotation:5' });

  const taches = REGLAGES.calendrier.taches, fixes = REGLAGES.cibles_fixes;
  assert.deepEqual(calProblems(rows, taches, fixes), []);
  assert.equal(calProblems(rows.map(r => r.jour === 1 ? { ...r, n: 6 } : r), taches, fixes).length, 1);
  assert.equal(calProblems(rows.map(r => r.jour === 1 ? { ...r, n: 0 } : r), taches, fixes).length, 1);
  assert.match(calProblems(rows.map(r => r.jour === 6 ? { ...r, cibles: [] } : r), taches, fixes)[0], /samedi/);
  assert.match(calProblems(rows.map(r => r.jour === 6 ? { ...r, cibles: ['inconnue'] } : r), taches, fixes)[0], /inconnue/);
  assert.match(calProblems(rows.map(r => r.jour === 3 ? { ...r, tache: 'autre' } : r), taches, fixes)[0], /tâche « autre »/);
  assert.equal(calProblems(rows.slice(1), taches, fixes).length, 1);
  assert.equal(ciblesLabel('rotation:2'), 'rotation : 2 application(s)');
  assert.equal(ciblesLabel('lab-admin,_racine'), 'lab-admin, dépôt racine');
  assert.equal(ciblesLabel(null), '—');
});

test('auto : rafraîchissement — 5 s avec une demande, 60 s sinon', () => {
  const idle = toAutoState({ ...AUTO, demande: null });
  const active = toAutoState(AUTO);
  assert.equal(refreshDue(null, null, 0), true);
  assert.equal(refreshDue(idle, null, 0), true);
  assert.equal(refreshDue(active, 0, AUTO_ACTIVE_MS), true);
  assert.equal(refreshDue(active, 0, AUTO_ACTIVE_MS - 1000), false);
  assert.equal(refreshDue(idle, 0, AUTO_ACTIVE_MS), false);
  assert.equal(refreshDue(idle, 0, AUTO_IDLE_MS), true);
});

test('auto : libellés (statuts, demandes, résultats)', () => {
  assert.equal(statutLabel('fini').tone, 'ok');
  assert.equal(statutLabel('auth').tone, 'ko');
  assert.equal(statutLabel('limite').tone, 'warn');
  assert.equal(statutLabel('nouveau').label, 'nouveau');
  assert.equal(demandeLabel('lancer', 'securite'), 'lancer un passage (securite)');
  assert.equal(demandeLabel('verifier-relais'), 'vérifier le relais');
  assert.equal(demandeLabel('verifier'), 'vérifier les tâches planifiées');
  const r = toAutoState(AUTO).derniere_demande!;
  assert.match(resultLabel(r).label, /code 75/);
  assert.equal(resultLabel({ ...r, code: 0 }).tone, 'ok');
  assert.equal(resultLabel({ ...r, code: 2 }).tone, 'ko');
});

test('auto : onglets et redirection de /relais', () => {
  assert.equal(tabFromQuery('relais'), 'relais');
  assert.equal(tabFromQuery('prompts'), 'prompts');
  assert.equal(tabFromQuery('planifiees'), 'planifiees');
  assert.equal(tabFromQuery('nuits'), 'planifiees');       // alias (I6 v3)
  assert.equal(tabFromQuery(null), 'planifiees');
  assert.equal(tabFromQuery('autre'), 'planifiees');
  const tree = new DefaultUrlSerializer().parse(RELAIS_REDIRECT);
  assert.deepEqual(tree.root.children['primary'].segments.map(s => s.path), ['automatisation']);
  assert.deepEqual(tree.queryParams, { onglet: 'relais' });
});

// ── v3 : prompts (I7), déclenchement (I10) ──────────────────────────────────

const PROMPTS = {
  marqueurs: {
    nuits: [{ nom: 'tache', sens: 'nom de la tâche' }, { nom: 'date', sens: 'date du passage (AAAA-MM-JJ)' },
            { nom: 'cibles', sens: 'cibles du passage' }, { nom: 'fin', sens: 'heure de fin impérative (HH:MM)' }],
    relais: [{ nom: 'app', sens: 'projet délégué' }, { nom: 'depot', sens: 'dépôt GitHub' }, { nom: 'element', sens: 'id' },
             { nom: 'source', sens: 'source' }, { nom: 'phase', sens: 'phase' }, { nom: 'fin', sens: 'heure de fin' }],
  },
  prompts: [
    { nom: 'securite.md', famille: 'nuits', role: 'tache', tache: 'securite', source_relais: null, origine: 'reglage',
      texte: 'Relis {{cibles}} le {{date}}, fin à {{fin}}.', texte_depot: 'Relis {{cibles}}.', marqueurs: ['cibles', 'date', 'fin'],
      modifie_le: '2026-12-06T15:10:00+01:00', par: 'sacha' },
    { nom: 'relais-pr_nuit.md', famille: 'relais', role: 'relais-source', tache: null, source_relais: 'pr_nuit', origine: 'depot',
      texte: 'Reprends {{element}} sur {{app}} ({{depot}}), phase {{phase}}.', texte_depot: 'Reprends {{element}} sur {{app}} ({{depot}}), phase {{phase}}.',
      marqueurs: ['element', 'app', 'depot', 'phase'], modifie_le: null, par: null },
    { nom: '_commun.md', famille: 'nuits', role: 'commun', tache: null, source_relais: null, origine: 'depot',
      texte: 'Règles.', texte_depot: 'Règles.', marqueurs: [], modifie_le: null, par: null },
  ],
};

test('auto v3 : routes des prompts — méthode, chemin, corps', async () => {
  const { client, calls } = recorder();
  const run = async (o: Observable<unknown>) => { await firstValueFrom(o); return calls.pop(); };
  assert.deepEqual(await run(client.autoPrompts()), { method: 'GET', path: '/auto/prompts' });
  assert.deepEqual(await run(client.autoPromptSave('securite.md', 'Texte {{tache}}\n')),
    { method: 'PUT', path: '/auto/prompts/securite.md', body: { texte: 'Texte {{tache}}\n' } });   // texte tel quel
  assert.deepEqual(await run(client.autoPromptReset('relais-commun.md')), { method: 'DELETE', path: '/auto/prompts/relais-commun.md' });
  assert.equal((await run(client.autoPromptReset('../x.md')))?.path, '/auto/prompts/..%2Fx.md');
});

test('auto v3 : GET /auto/prompts — forme d\'I7, mal formée', () => {
  const d = toAutoPrompts(PROMPTS);
  assert.deepEqual(d, PROMPTS);
  const bad = toAutoPrompts({ marqueurs: { nuits: [{ nom: 'tache' }, 'x', { sens: 'sans nom' }] }, prompts: [{ nom: '' }, 3, { nom: 'a.md' }] });
  assert.deepEqual(bad.marqueurs, { nuits: [{ nom: 'tache', sens: '' }], relais: [] });
  assert.equal(bad.prompts.length, 1);
  assert.equal(bad.prompts[0].origine, 'depot');
  assert.equal(bad.prompts[0].modifie_le, null);
  assert.deepEqual(toAutoPrompts(null), { marqueurs: { nuits: [], relais: [] }, prompts: [] });
});

test('auto v3 : erreurs des prompts — 400 texte, 404, 503', async () => {
  const cases: [number, unknown, RegExp][] = [
    [400, { error: 'invalid', field: 'texte', detail: 'marqueur inconnu : {{x}}' }, /^Texte refusé\(e\) : marqueur inconnu : \{\{x\}\}$/],
    [404, { error: 'not_found', detail: 'Prompt inconnu.' }, /Prompt inconnu/],
    [503, { error: 'auto_unavailable', detail: 'État des nuits illisible.' }, /illisible/],
    [403, { error: 'forbidden', detail: 'Réservé.' }, /superutilisateur/],
  ];
  for (const [status, body, re] of cases) {
    const { client } = recorder(fail(status, body));
    const err = await firstValueFrom(client.autoPromptSave('securite.md', 'x')).then(() => null, e => toEngineError(e));
    assert.ok(err);
    assert.match(autoErrorText(err), re);
  }
});

test('auto v3 : marqueurs — découpe, inconnus, rendu', () => {
  const t = 'A {{app}} et {{inconnu}} puis {{app}} ; {{Pas}} {x} {{ app }}';
  assert.deepEqual(splitMarkers('x{{app}}y'), [{ text: 'x', marqueur: null }, { text: '{{app}}', marqueur: 'app' }, { text: 'y', marqueur: null }]);
  assert.equal(splitMarkers(t).map(p => p.text).join(''), t);           // rien de perdu
  assert.deepEqual(markersIn(t), ['app', 'inconnu']);                   // minuscules, accolades doubles exactes
  assert.deepEqual(unknownMarkers(t, ['app', 'depot']), ['inconnu']);
  assert.deepEqual(splitMarkers(''), []);
  assert.equal(renderPrompt('{{app}} / {{inconnu}}', { app: 'carto-lab' }), 'carto-lab / {{inconnu}}');
  // Une valeur contenant « $& » ou un marqueur n'est pas réinterprétée.
  assert.equal(renderPrompt('{{app}}', { app: '$& {{app}}' }), '$& {{app}}');
});

test('auto v3 : aperçu d\'un prompt pour une application (valeurs d\'exemple)', () => {
  const d = toAutoPrompts(PROMPTS);
  const reglages = toAutoReglages(REGLAGES);
  const nuit = d.prompts[0], relais = d.prompts[1];
  assert.deepEqual(previewValues(nuit, 'carto-lab', reglages, '2026-12-06'),
    { tache: 'securite', date: '2026-12-06', cibles: 'carto-lab', fin: '05:00' });
  assert.equal(renderPrompt(nuit.texte, previewValues(nuit, 'carto-lab', reglages, '2026-12-06')),
    'Relis carto-lab le 2026-12-06, fin à 05:00.');
  const v = previewValues(relais, 'carto-lab', reglages, '2026-12-06');
  assert.equal(v['app'], 'carto-lab');
  assert.equal(v['source'], 'pr_nuit');
  assert.equal(v['phase'], 'principale');
  assert.equal(v['fin'], '23:00');                                      // fin de la plage du relais
  assert.equal(v['depot'], '<propriétaire>/carto-lab');
  // Sans planification : fin par défaut.
  assert.equal(previewValues(nuit, 'x', { ...reglages, planification: null }, '2026-12-06')['fin'], '05:00');
  assert.equal(previewValues({ ...relais, role: 'relais-correction' } as AutoPrompt, 'x', null, 'd')['phase'], 'correction');
});

test('auto v3 : groupes et rôles des prompts', () => {
  const d = toAutoPrompts(PROMPTS);
  const g = promptGroups(d.prompts);
  assert.deepEqual(g.map(x => x.label), ['Tâches planifiées', 'Développeur IA']);
  assert.deepEqual(g[0].prompts.map(p => p.nom), ['securite.md', '_commun.md']);
  assert.equal(roleLabel(d.prompts[0]), 'tâche « securite »');
  assert.match(roleLabel(d.prompts[1]), /PR ouvertes par les tâches planifiées/);
  assert.match(roleLabel(d.prompts[2]), /commun/);
  assert.equal(roleLabel({ role: 'autre', tache: null, source_relais: null }), 'autre');
  assert.deepEqual(promptGroups([]), []);
});

test('auto v3 : déclenchement lisible (I10)', () => {
  assert.equal(cronLabel('0 0 * * *'), 'chaque jour à 0 h 00');
  assert.equal(cronLabel('10 5 * * *'), 'chaque jour à 5 h 10');
  assert.equal(cronLabel('0 0 * * 1'), 'cron « 0 0 * * 1 »');
  assert.equal(cronLabel(''), '—');
  assert.equal(hourLabel('05:00'), '5 h 00');
  assert.equal(plageLabel('09:00-23:00'), 'de 9 h 00 à 23 h 00');
  assert.equal(plageLabel('n’importe'), 'n’importe');
  assert.equal(minutesLabel(300), '5 h');
  assert.equal(minutesLabel(45), '45 min');
  assert.equal(minutesLabel(90), '1 h 30');
  assert.equal(minutesLabel(null), '—');
  assert.equal(secondsLabel(300), '5 min');
  assert.equal(secondsLabel(45), '45 s');
  assert.equal(relaisSourceLabel('decision', 'décidé'), 'issues étiquetées « décidé »');
  assert.match(relaisSourceLabel('feuille'), /FEUILLE_DE_ROUTE\.md/);
  assert.equal(relaisSourceLabel('autre'), 'autre');
  const r = toAutoReglages(REGLAGES);
  assert.deepEqual(r.planification, REGLAGES.planification);
  assert.deepEqual(r.relais, REGLAGES.relais);
});
