/**
 * Chantier « relais-campagne » (contrat v1) : routes d'I1, lecture d'I2 et de `campaign_request`,
 * logique de la fenêtre de lancement. Réponses recopiées du contrat (`npm run test:engine`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Observable, firstValueFrom, of } from 'rxjs';
import { EngineClient, EngineRequest, toEngineError } from './engine.client';
import { HandoffKit } from './handoff.client';
import {
  CAMPAIGN_BUDGET_DEFAULT, absorbeeLabel, arretLabel, autoDeployText, campagneStatutLabel, campaignBody, campaignBusy,
  campaignErrorText, checkBudget, isEssaiUrl, origineLabel, readCampaign, relaisApps, specFromKit, tacheLabel, tachesSummary, toCampagne,
} from './campagne';

/** I2, exemple du contrat. */
const CAMPAGNE = {
  id: 'campagne-carto-lab-202612061800',
  app: 'carto-lab',
  budget: 15,
  sessions: 4,
  statut: 'travail',
  terminal: false,
  depuis: '2026-12-06T18:00:05Z',
  maj: '2026-12-06T19:12:40Z',
  branche: 'relais/campagne-carto-lab-202612061800',
  spec: true,
  arret_demande: null,
  absorbees: [{ numero: 12, titre: 'PR de nuit', url: 'https://github.com/Sacha37420/carto-lab/pull/12', statut: 'absorbee' }],
  taches: [{ n: 1, titre: 'Lot 4 — export CSV', origine: 'feuille:4', statut: 'faite' },
           { n: 2, titre: 'Écran', origine: 'todo:to_do_ui.md', statut: 'en_cours' }],
  tests: 'backend : 212 tests OK',
  essai_url: null,
  pr_url: null,
  raison: null,
};

function relaisReply(campagne: unknown, request: unknown = null, withKey = true) {
  const orchestrator: Record<string, unknown> = { version: 1, mode: 'campagne', file: [] };
  if (withKey) orchestrator['campagne'] = campagne;
  return { suspended: null, workspace: { uid: 'relais', open: true, app: 'carto-lab' }, orchestrator, state_age_s: 3,
           campaign_request: request };
}

test('campagne : routes d\'I1 — méthode, chemin, corps', async () => {
  const calls: EngineRequest[] = [];
  const client = new EngineClient(req => { calls.push(req); return of({}); });
  const run = async (o: Observable<unknown>) => { await firstValueFrom(o); return calls.pop(); };
  assert.deepEqual(await run(client.relaisCampaign(campaignBody('carto-lab', 15, null))),
    { method: 'POST', path: '/relais/campaign', body: { app: 'carto-lab', budget: 15, spec: null } });
  assert.deepEqual(await run(client.relaisCampaignStop('terminer')),
    { method: 'POST', path: '/relais/campaign/stop', body: { mode: 'terminer' } });
  assert.deepEqual(await run(client.relaisCampaignStop('annuler')),
    { method: 'POST', path: '/relais/campaign/stop', body: { mode: 'annuler' } });
});

test('campagne : I2 complet, tel quel', () => {
  const v = readCampaign(relaisReply(CAMPAGNE));
  assert.equal(v.supported, true);
  assert.equal(v.request, null);
  assert.deepEqual(v.campagne, CAMPAGNE);
  assert.equal(campaignBusy(v), true);
});

test('campagne : I2 partiel — champs manquants ou mal formés, jamais d\'exception', () => {
  const c = toCampagne({ statut: 'finie', sessions: -2, absorbees: [{ numero: 'x' }, 'non'], taches: 'non',
                         arret_demande: 'autre', raison: 'r'.repeat(500), pr_url: '' });
  assert.ok(c);
  assert.equal(c.terminal, true, 'terminal déduit du statut');
  assert.equal(c.sessions, 0);
  assert.equal(c.absorbees.length, 1);
  assert.equal(c.absorbees[0].numero, null);
  assert.deepEqual(c.taches, []);
  assert.equal(c.arret_demande, null);
  assert.equal(c.raison?.length, 200);
  assert.equal(c.pr_url, null);
  // `terminal` explicite l'emporte sur le statut.
  assert.equal(toCampagne({ statut: 'finie', terminal: false })?.terminal, false);
  // Listes bornées.
  const many = toCampagne({ taches: Array.from({ length: 60 }, (_, i) => ({ n: i, titre: 't'.repeat(300) })) });
  assert.equal(many?.taches.length, 40);
  assert.equal(many?.taches[0].titre.length, 160);
});

test('campagne : null, absente (orchestrateur ancien), orchestrateur arrêté', () => {
  const nul = readCampaign(relaisReply(null));
  assert.equal(nul.campagne, null);
  assert.equal(nul.supported, true);
  assert.equal(campaignBusy(nul), false);

  const old = readCampaign(relaisReply(undefined, null, false));
  assert.equal(old.campagne, null);
  assert.equal(old.supported, false);

  const off = readCampaign({ suspended: null, workspace: { uid: 'relais' }, orchestrator: null, state_age_s: null });
  assert.deepEqual(off, { request: null, campagne: null, supported: false });
  assert.deepEqual(readCampaign(null), { request: null, campagne: null, supported: false });
  assert.deepEqual(readCampaign('x'), { request: null, campagne: null, supported: false });
});

test('campagne : statut inconnu — affiché tel quel, tenu pour en cours', () => {
  const c = toCampagne({ statut: 'nouveau_statut' });
  assert.equal(c?.terminal, false);
  assert.deepEqual(campagneStatutLabel('nouveau_statut'), { label: 'nouveau_statut', tone: 'warn' });
  assert.deepEqual(campagneStatutLabel(''), { label: 'inconnu', tone: 'warn' });
  assert.equal(campagneStatutLabel('finie').tone, 'ok');
  assert.equal(campagneStatutLabel('echec').tone, 'ko');
  assert.equal(campagneStatutLabel('toString').label, 'toString', 'pas de clé héritée');
  assert.equal(absorbeeLabel('conflit').tone, 'warn');
  assert.equal(tacheLabel('non_commencee').label, 'non commencée');
  assert.equal(tacheLabel('???').label, '???');
});

test('campagne : demande en attente (campaign_request)', () => {
  const v = readCampaign(relaisReply(null, { app: 'carto-lab', budget: 15, by: 'sacha', at: '2026-12-06T18:00:00Z', spec: true }));
  assert.deepEqual(v.request, { app: 'carto-lab', budget: 15, by: 'sacha', at: '2026-12-06T18:00:00Z', spec: true });
  assert.equal(campaignBusy(v), true);
  assert.equal(readCampaign(relaisReply(null, { budget: 3 })).request, null, 'sans app : illisible');
  assert.equal(readCampaign(relaisReply(null, { app: 'x', budget: 'beaucoup' })).request?.budget, null);
  // Une campagne terminée n'empêche pas d'en lancer une autre.
  assert.equal(campaignBusy(readCampaign(relaisReply({ ...CAMPAGNE, statut: 'finie', terminal: true }))), false);
});

test('campagne : libellés d\'origine, d\'arrêt et résumé', () => {
  assert.equal(origineLabel('feuille:4'), 'feuille de route, lot 4');
  assert.equal(origineLabel('todo:docs/to_do_ui.md'), 'docs/to_do_ui.md');
  assert.equal(origineLabel('pr:12'), 'correction de la PR n° 12');
  assert.equal(origineLabel('cahier'), 'cahier des charges');
  assert.equal(origineLabel('spec'), 'spécification App Builder');
  assert.equal(origineLabel('bizarre'), 'bizarre');
  assert.equal(arretLabel(null), '');
  assert.match(arretLabel('annuler'), /rien ne sera poussé/);
  assert.equal(tachesSummary([]), 'aucune tâche');
  assert.equal(tachesSummary([
    { n: 1, titre: 'a', origine: 'cahier', statut: 'faite' }, { n: 2, titre: 'b', origine: 'cahier', statut: 'faite' },
    { n: 3, titre: 'c', origine: 'cahier', statut: 'echec' }, { n: 4, titre: 'd', origine: 'cahier', statut: 'non_commencee' },
  ]), '2 faites, 1 en échec, 1 non commencée');
});

test('campagne : budget — défaut, bornes, saisie', () => {
  assert.deepEqual(checkBudget(undefined), { ok: true, value: CAMPAIGN_BUDGET_DEFAULT });
  assert.deepEqual(checkBudget(null), { ok: true, value: 15 });
  assert.deepEqual(checkBudget(1), { ok: true, value: 1 });
  assert.deepEqual(checkBudget(40), { ok: true, value: 40 });
  assert.deepEqual(checkBudget(' 7 '), { ok: true, value: 7 });
  for (const bad of [0, 41, -1, 2.5, '', 'dix', '3e1', NaN, true, {}]) {
    assert.equal(checkBudget(bad).ok, false, `refusé : ${String(bad)}`);
  }
});

const KIT: HandoffKit = {
  spec: { id: 42, name: 'Carto Lab', updated_at: '2026-12-06T17:00:00Z', fingerprint: `sha256:${'a'.repeat(64)}` },
  create: { name: 'carto-lab', type: 'django-angular', required_groups: ['developers'] },
  seed: { lots_md: '## Lot 2 — Export · à faire\n', cahier_des_charges_md: '# Cahier\n' },
  context: { cahier_tokens: 10, largest_lot_tokens: 5, lot_budget_tokens: 100 },
};

test('campagne : corps avec et sans spécification (les cinq clés d\'I1)', () => {
  assert.deepEqual(campaignBody('carto-lab', 15, null), { app: 'carto-lab', budget: 15, spec: null });
  const s = specFromKit(KIT);
  assert.ok(s.ok);
  assert.deepEqual(campaignBody('carto-lab', 15, s.spec), {
    app: 'carto-lab', budget: 15,
    spec: { spec_id: '42', fingerprint: `sha256:${'a'.repeat(64)}`, title: 'Carto Lab',
            cahier_des_charges_md: '# Cahier\n', lots_md: '## Lot 2 — Export · à faire\n' },
  });
  assert.deepEqual(Object.keys(s.spec).sort(), ['cahier_des_charges_md', 'fingerprint', 'lots_md', 'spec_id', 'title']);
  // Sans empreinte : chaîne vide ; titre borné à 200.
  const noFp = specFromKit({ ...KIT, spec: { id: 7, name: 'n'.repeat(250), updated_at: '' } });
  assert.ok(noFp.ok);
  assert.equal(noFp.spec.fingerprint, '');
  assert.equal(noFp.spec.title.length, 200);
  // Trop grande (512 Kio en UTF-8 : « é » compte deux octets).
  const big = specFromKit({ ...KIT, seed: { lots_md: 'x', cahier_des_charges_md: 'é'.repeat(262_144) } });
  assert.equal(big.ok, false);
  const edge = specFromKit({ ...KIT, seed: { lots_md: '', cahier_des_charges_md: 'x'.repeat(524_288) } });
  assert.equal(edge.ok, true);
});

test('campagne : apps déléguées au relais, erreurs et déploiement automatique', () => {
  const d = [
    { app: 'storage', delegate: 'relais', owner: 'sacha' }, { app: 'carto-lab', delegate: 'relais', owner: 'sacha' },
    { app: 'conciergerie', delegate: 'hassan', owner: 'sacha' },
  ];
  assert.deepEqual(relaisApps(d, 'relais'), ['carto-lab', 'storage']);
  assert.deepEqual(relaisApps(d, ''), []);

  const conflict = toEngineError({ status: 409, error: { error: 'conflict', field: 'campaign', detail: 'Une campagne est déjà demandée ou en cours.' } });
  assert.equal(campaignErrorText(conflict), 'Une campagne est déjà demandée ou en cours.');
  const budget = toEngineError({ status: 400, error: { error: 'invalid', field: 'budget', detail: 'budget : un entier de 1 à 40.' } });
  assert.equal(campaignErrorText(budget), 'budget : un entier de 1 à 40.');
  assert.match(campaignErrorText(toEngineError({ status: 404, error: null })), /mis à jour/);
  assert.match(campaignErrorText(toEngineError({ status: 0 })), /ne répond pas/);

  assert.equal(autoDeployText({ enabled: true, available: true }).tone, 'ok');
  assert.equal(autoDeployText({ enabled: false, available: true }).tone, 'warn');
  assert.equal(autoDeployText(null).label, 'état inconnu');
});

test('campagne : lien d\'essai sur l\'origine du lab seulement', () => {
  const o = 'https://lab.example.org';
  assert.equal(isEssaiUrl('https://lab.example.org/dev-relais/', o), true);
  assert.equal(isEssaiUrl('https://ailleurs.example.org/dev-relais/', o), false);
  assert.equal(isEssaiUrl('javascript:alert(1)', o), false);
  assert.equal(isEssaiUrl(null, o), false);
});
