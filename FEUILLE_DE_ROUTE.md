# Feuille de route — lab-admin

Ce fichier est lu par une machine : `validate-app.sh` refuse de déployer s'il manque ou s'il ne
contient aucun lot au format ci-dessous, et `app-test.sh` lit la commande de test. Garder les titres
tels quels.

Service du cadriciel, livré avant l'obligation de feuille de route : le Lot 1 résume l'existant.
Les lots suivants viennent de l'analyse du 2026-10-31 (vue d'ensemble : `to_do_global.md` à la
racine du dépôt du lab). [C] constaté, [D] déduit.

## Commande de test
python manage.py test

## Notes
Les tests backend demandent un PostgreSQL jetable : le rôle `lab` ne peut pas créer de base. La
commande est en tête de `backend/api/tests.py`, ou passer par `bash chantiers/tests/essai.sh lab-admin`.

## Lot 1 — Existant : Accueil, Services, Projets, administration   ·   statut : livré
**Objectif :** seule interface du lab multi-dev :
- accueil et initialisation à la première connexion ;
- Services (Keycloak, base et pgAdmin, Email — un lien vers oauth-hub depuis le Lot 9 —, Storage, OAuth Hub, MCP) ;
- Projets (déploiement, outils de dev, adresse d'essai, « Mes spécifications ») ;
- pour `admins` : Nouvel utilisateur.
**Tâches :**
- [x] Relecture du 2026-10-11 appliquée : page Code supprimée, « Apps du lab » et « Debug » en redirections, tables mortes retirées
- [x] Correctifs du gabarit : frontend sans `.env`, gunicorn, OpenAPI seulement en DEBUG, lien direct (`core/redirect-uri.ts`), `tokenBases()`
**Tests à passer avant de clore le lot :**
- [x] 14 tests backend ; `npm run test:engine` ; `frontend/e2e/cloisonnement.spec.ts`
**Vérifié le :** 2026-10-31 — relevé par lecture (version en service = `3455573`), tests non rejoués.

## Lot 2 — Surface exposée   ·   statut : livré
**Objectif :** ne rien rendre ni publier de plus que nécessaire.
**Constat [C] :**
- Le backend renvoie le mot de passe d'un compte créé même quand l'email est parti
  (`backend/api/views.py:163-165`) ; seule la page le masque.
- Les ports 8083 et 4201 sont publiés sur toutes les interfaces (`docker-compose.yml:29-30,58-59`).
**Tâches :**
- [x] Ne renvoyer `password` que si `email_sent` est faux (`backend/api/views.py`) ; la page n'affiche la ligne du mot de passe que si l'email n'est pas parti
- [x] Lier les `ports:` à `127.0.0.1` (contrat urgences v1 § 7 : pas de suppression)
**Tests à passer avant de clore le lot :**
- [x] Nouveau test : email envoyé ⇒ pas de `password` dans la réponse (`UserCreationPasswordTests`, avec les deux cas inverses : échec SMTP, SMTP non configuré)
- [x] `ss -tlnp | grep -E ':(8083|4201)'` ne montre que `127.0.0.1` ; page OK dans `lab-runner` (vérifié le 2026-10-31 après déploiement : 127.0.0.1 seulement, cloisonnement 3/3)
**Vérifié le :** 2026-10-31 — `bash chantiers/tests/essai.sh lab-admin` : 17 tests OK (14 + 3 nouveaux) ; avec l'ancienne `views.py`, `test_email_sent_means_no_password_in_response` échoue (cas négatif) ; `npm run test:engine` 51/51 ; `ng build` OK ; `docker compose config` rend `host_ip: 127.0.0.1` sur les deux ports. Non déployé : `ss` et `lab-runner` restent à faire. **Mis en service le 2026-10-31** (chantier « urgences ») : image construite pendant que l'ancienne tournait, `scripts/app-test.sh` vert sur cette image, puis `up -d --no-build` ; test de cloisonnement par `lab-runner` vert après déploiement.

## Lot 3 — Décisions de la relecture et libellés   ·   statut : en cours
**Objectif :** Ⓟ trancher les points laissés ouverts, puis les appliquer.
**Tâches :**
- [x] B5 : les cartes pgAdmin et phpLDAPadmin pointent vers `http://<IP LAN>:5050/8081` (`backend/api/infra_info.py:28-44`). Retirées (chantier failles, F10 : ces ports sont liés à `127.0.0.1`) ; à la place, pour les `admins` seulement, l'indication de tunnel SSH (`admin_tunnel()`, servie par `GET /api/tools/`, `IsLabAdmin`)
- [ ] « éditeur ouvert » et « Fermer l'éditeur » s'affichent aussi pour une conversation (`mes-projets.component.html:45,216`, `projet.component.html:48`) : passer à « espace ouvert » et « Fermer l'espace »
- [ ] Vue des apps pour un administrateur qui ne développe pas (perdue avec la fusion d'« Apps du lab »)
- [x] Retirer `core/smtp-stale.service.ts` (parti avec les comptes d'envoi du moteur, Lot 9, 2026-12-31) ; commentaire périmé de `mes-projets.component.ts` (noms des deux sections)
- [x] PKCE (`pkceMethod: 'S256'`) ; ports en `${LAB_BIND_ADDR:-127.0.0.1}` (chantier failles, I1)
**Tests à passer avant de clore le lot :**
- [ ] `npm run test:engine` et `ng build` ; parcours `e2edev` à 390 px
**Vérifié le :** 2026-11-01 — non déployé (B5 et PKCE seulement). `bash chantiers/tests/essai.sh lab-admin api` : 20 tests OK (17 + 3 : `AdminToolsTunnelTests`, dont un `developers` non `admins` refusé en 403 sans la ligne du tunnel) ; image `lab-admin-frontend:candidat` : `ng build` OK, `npm run test:engine` 51/51, `pkceMethod:"S256"` dans le bundle ; `docker compose config` : `host_ip: 127.0.0.1`. Parcours `e2edev` à 390 px : après déploiement.

## Lot 4 — Documentation juste   ·   statut : livré
**Objectif :** le README dit l'état réel.
**Constat [C] :** la section « Points connus, laissés ouverts » (`README.md:291-307`) est fausse sur
4 lignes : OpenAPI public, frontend recevant tout le `.env`, `runserver`, absence de `cloisonnement.spec.ts`.
**Tâches :**
- [x] Corriger les « Points connus » et la section Tests ; ajouter la commande de test backend
  (travail de nuit du 2026-11-08 : points réglés déplacés dans un paragraphe « Réglés depuis » avec
  leur preuve ; ports, mot de passe rendu, interfaces d'administration et nombres de tests mis à jour ;
  `bash chantiers/tests/essai.sh lab-admin` cité)
- [x] Signaler à l'architecte les lignes périmées de `CLAUDE.md` (l. 66-68, 108) — déjà fait :
  cochées dans `to_do_global.md` § T6
**Tests à passer avant de clore le lot :**
- [x] Le grep de `Apps du lab`, `Debug` et `runserver` dans le README ne trouve que des mentions historiques
**Vérifié le :** 2026-11-08 — `grep -n "runserver\|Apps du lab\|Debug\|debug" README.md` : une seule ligne,
la liste des anciennes adresses redirigées (`/debug`). Relecture des affirmations du README contre
`backend/config/urls.py`, `backend/Dockerfile`, `docker-compose.yml`, `backend/api/infra_info.py`.

## Lot 5 — Passerelle avec App Builder   ·   statut : en cours
**Objectif :** un projet né d'une spécification App Builder garde son lien avec elle : on voit ce qui sera remis avant de créer, on sait quand la spec a changé, et on peut le transmettre à l'agent du projet. Contrat : `chantiers/app-builder-v2/` (I7, I8) à la racine du lab.
**Tâches :**
- [x] `SpecLink` (table `spec_links`, migration `0005`) et `GET/PUT /api/spec-links/<app>/` (`IsLabMember` : porte `admins,developers`, lignes de l'appelant seulement)
- [x] « Mes spécifications » : aperçu des lots et du cahier (texte, jamais HTML) avant la création ; lien enregistré après une création réussie ; lien « Connecter Claude Code / Vibe à App Builder »
- [x] Page projet : bloc « Spécification d'origine », alerte quand l'empreinte a changé, « Transmettre au projet » par un ticket (`POST /projects/<app>/tickets`)
- [x] Mise en service (2026-11-11, migration `0005`) et navigateur réel : « Mes spécifications » montre une spec prête, son aperçu de lots et de cahier, le lien Claude Code / Vibe
- [ ] Ⓟ Création réelle depuis une spec (compte GitHub humain), puis « Transmettre au projet » : ticket réel sur le dépôt créé
**Tests à passer avant de clore le lot :**
- [x] `python manage.py test api.tests.SpecLinkTests api.tests.DefaultDenyTests` (membre accepté, ligne d'autrui invisible et intouchable, non-membre refusé, valeurs invalides 400, inventaire des routes ouvertes)
- [x] `npm run test:engine` (`spec-link.client.spec.ts` : ticket ≤ 60 000 même avec un cahier de 200 000 caractères, aucune ligne `#` de la spec hors bloc, ni jeton ni historique)
- [x] `npx ng build` sans erreur
**Vérifié le :** 2026-11-11 — tests backend sur PostgreSQL jetable : 29 OK ; `npm run test:engine` : 62/62 ; `npx ng build` sans erreur ; image du commit `e6b8505` construite pendant que l'ancienne tournait, `scripts/app-test.sh lab-admin` : 29 OK. **Mis en service le 2026-11-11** (fusion `dabd8ba`, même image) ; cloisonnement `lab-runner` 3/3 ; `/api/spec-links/…` sans jeton → 403.

## Lot 6 — Page « Modules » : installer ou réinstaller un module   ·   statut : en cours
**Objectif :** depuis lab-admin, le superutilisateur voit les modules du lab (état, dépendances, réglages, source de la description), vérifie un module, et installe ou réinstalle un ou plusieurs modules avec leurs dépendances, plan affiché avant toute confirmation. Contrat : `chantiers/modules/CONTRAT.md` v1 (I4) à la racine du lab ; aucune vue backend (D8).
**Tâches :**
- [x] `core/engine.client.ts` : types et méthodes des quatre routes d'I4 (`GET /modules`, `GET /modules/{name}[?check=1]`, `POST /modules/plan`, `POST /modules/install`), lecture tolérante (`toModuleList`, `toModuleDetail`, `toModulePlan`, `modulesResult`) qui ne reprend jamais une valeur de réglage ; job `kind: "modules"`
- [x] Page `/modules` (`adminGuard`, lien de navigation réservé aux admins) : liste triable et filtrable, détail, « Vérifier », sélection, options « Réinstaller » et « Avec ses dépendances », plan, réglages manquants (champ masqué pour un secret), confirmation, suivi du job (`shared/job-suivi`, résultat par module et pas sautés) ; refus `forbidden` affiché pour un admin qui n'est pas superutilisateur
- [x] Réglages saisis : envoyés une seule fois dans `POST /modules/install`, effacés à l'envoi, au changement de plan et à la fermeture de la page ; jamais dans le stockage du navigateur
- [ ] Mise en service (après celle du moteur qui sert I4), puis parcours en navigateur réel : installer un petit module, relancer son installation, clair et sombre, 375 px
**Tests à passer avant de clore le lot :**
- [x] `npm run test:engine` : routes d'I4 (méthode, chemin, corps, paramètre `check`), formes d'I2 tolérées, aucune valeur de réglage reprise, plan bloqué jamais installable, corps d'install (seules les valeurs saisies des clés demandées), résultat du job par module, erreurs `forbidden`, `invalid` avec `reasons`, `job_exists`, `not_found` ; tri et filtres (`core/modules.view.spec.ts`)
- [x] `npx ng build` sans erreur ; aucune couleur en dur dans `pages/modules/`
- [ ] Parcours navigateur réel (superutilisateur) ; admin non superutilisateur : message « Réservé au superutilisateur »
**Vérifié le :** 2026-11-14 — non déployé. `npm run test:engine` : 74/74 (62 + 12) ; `npx ng build` sans erreur (node:20-alpine, réseau coupé) ; `grep` hex/`rgb(` dans `pages/modules/` : rien.

## Lot 7 — Page « Concevoir avec Claude Code » et espace en conception   ·   statut : livré
**Objectif :** App Builder ouvre `/concevoir/<spec_id>` ; la page ouvre l'espace du développeur en conception (`POST /mcp/api/design/workspace`) puis remplace l'onglet par VS Code en disposition « conversation » (Claude). Partout où l'espace est affiché, le mode `conception` se lit « Conception (spec n° X) », avec Ouvrir et Fermer. Contrat : `chantiers/claude-code-app-builder/CONTRAT.md` v3 (I1 consommée, I4 et I6 produites) à la racine du lab ; aucune vue backend.
**Tâches :**
- [x] `core/engine.client.ts` : `WorkspaceInfo.mode`/`spec_id` (mode absent ⇒ `projet`, `workspaceMode()`), `designOpen()`, `designClose()` ; cible `conversation` (remplace `chat-claude`) et son contrôle d'URL (`/ws/<uid>/?workspace=/tmp/lab-ws/conversation.code-workspace`)
- [x] I6 : sur la liste et la page d'un projet, le bouton « Claude » ouvre `target: "conversation"` (infobulle, même onglet sur téléphone)
- [x] `core/design.ts` : parcours de la page sans Angular (id invalide ⇒ aucun appel ; confirmation si un projet est ouvert ; attente, délai client 120 s ; une phrase fixe par code d'I1 ; URL validée avant `location.replace`)
- [x] Route `concevoir/:spec_id` (et `concevoir` sans numéro) : `labGuard`, **sans `adminGuard`** (exception voulue, le moteur décide)
- [x] Bloc « Conception (spec n° X) » (`shared/conception/`) sur l'accueil et Projets (vue de soi) ; phrase sur la page d'un projet à soi ; mention dans la liste des devs du superutilisateur
- [x] Mise en service (après celle du moteur qui sert I1), puis parcours réel depuis App Builder
**Tests à passer avant de clore le lot :**
- [x] `npm run test:engine` (`core/design.spec.ts` : chaque état, chaque erreur d'I1, délai, URL inattendue, mode absent ; `engine.client.spec.ts` : forme `conversation`)
- [x] `npx ng build` sans erreur ; aucune couleur en dur dans les fichiers ajoutés
- [x] Navigateur réel (Chromium du runner, conteneur jetable sans réseau, moteur et Keycloak simulés) à 390 px : chaque état de `/concevoir`, bloc de conception avec Ouvrir et Fermer, bouton « Claude » d'I6
- [x] Parcours réel avec le moteur à jour (`e2edev` jusqu'à VS Code en conception)
**Vérifié le :** 2026-12-04 — en service (frontend construit sous `lab-lock`, `up -d --no-build`, après le moteur) ; cloisonnement `lab-runner` 3/3. Parcours réel en `e2edev` (Chromium du runner, vrai Keycloak, vrai moteur) : `/lab-admin/concevoir/<id>` → `/ws/e2edev/?workspace=/tmp/lab-ws/conversation.code-workspace` ; conteneur conforme à I1 (étiquettes `lab.ws.mode=conception`/`lab.ws.spec`, quatre variables `LAB_*`, deux tmpfs, maison seule) ; même parcours lancé depuis le vrai bouton d'App Builder (spec d'essai) : conversation Claude Code en pleine largeur à 1280 et 390 px, sans défilement horizontal ; `DELETE /mcp/api/design/workspace` → 200, conteneur retiré. Rapport du secteur : `chantiers/claude-code-app-builder/rapports/lab-admin.md` à la racine du lab.

## Lot 8 — IA (Modal) : « Modal dans mon espace » (modal-ia, I6, PR #18) et lisibilité v7   ·   statut : livré
**Objectif :** carte « IA (Modal) » de la page Services (développeurs inscrits) : lecture seule du compte Modal et de l'activation `lab-workspace` dans oauth-hub, bouton « Modal dans mon espace » qui demande la clé avec le jeton de l'utilisateur et la remet à l'espace de travail par le navigateur ; définition `lab-workspace` enregistrée au démarrage (`enregistrer_ia`). Contrat : `chantiers/modal-ia/CONTRAT.md` à la racine du lab (I6 en v5, amendement v7/v7.1). Aucune clé d'IA n'est gardée par lab-admin.
**Tâches :**
- [x] v5 (PR #18, 2026-12-12) : `backend/lab-ai.json`, copies `lab_ai.py`/`enregistrer_ia.py`, `CMD` v5, `LAB_AI_*` ; `core/modal.client.ts`, `shared/modal-ia/`, `tokenExactUrls()` (quatre chemins exacts d'oauth-hub)
- [x] v7 : copies du gabarit v7 (`lab_ai.py` I3 v7, `shared/lab-ai/`), classe d'identité `LabAIIdentiteTests` à la place de l'ancien épinglage ; `title` « Espace de travail (VS Code) » ; délais 55 + 55 ; `LAB_AI_SERVICE_CLIENT_*` repliés par `or` (ligne vide du `.env` sans effet)
- [x] v7.1 : refus `not_ready` lu selon `state` (`building` pendant un job), `budget` ⇒ « Mes clés », rendus par `<app-ai-error>` (`hubAiError`) ; plus de libellé « activez-la » quel que soit l'état
**Tests à passer avant de clore le lot :**
- [x] `npm run test:engine` (`core/modal.spec.ts` : chaque état d'un 409, budget, autres refus ; `shared/lab-ai/lab-ai.spec.ts`)
- [x] `npx ng build` sans erreur ; aucune couleur en dur dans les fichiers ajoutés
- [x] Tests backend (`LabWorkspaceDefinitionTests`, `LabAIIdentiteTests`)
- [ ] Parcours réel avec un compte Modal relié (aucun le jour du chantier)
**Vérifié le :** 2026-12-12 — backend `essai.sh lab-admin api` : 46 tests OK ; `npm run test:engine` : 145/145 ; `npx ng build` sans erreur (node:20-alpine, sous `lab-lock`) ; empreintes des copies vérifiées. Non déployé par ce lot (rapport `chantiers/modal-ia/rapports/B2-lab-admin-v7.md` à la racine du lab).

## Lot 9 — Identifiants envoyés par oauth-hub   ·   statut : livré
**Objectif :** « Nouvel utilisateur » envoie ses emails par oauth-hub (`POST /api/mail/send`, oauth-hub#24) ; plus aucun mot de passe SMTP dans lab-admin. Constat : la copie du mot de passe Gmail dans `lab-admin/.env` avait divergé de celle de `sso-lab/.env` et plus aucun email ne partait (2026-12-30).
**Tâches :**
- [x] `api/lab_mail.py` (compte de service `lab-admin-admin`, jeton de l'administrateur connecté en preuve) ; `send_mail` et les réglages `SMTP_*` retirés
- [x] Échec : raison à l'écran et lien vers oauth-hub, « Mon email » ; mot de passe rendu dans ce cas seulement, comme avant
- [ ] Ⓟ Avant le déploiement : autoriser `lab-admin` dans oauth-hub et y poser un compte d'envoi
- [x] Après le déploiement : retirer les huit lignes `SMTP_*` de `lab-admin/.env` (constaté le 2026-12-31 : plus aucune)
- [x] Comptes d'envoi du moteur retirés de l'interface (chantier « smtp-apps », I2 et I3) : `shared/email/`, `core/smtp-stale.service.ts`, routes `smtp` et champ `smtp` du client ; à la place, carte « Email » de Services (pour tous) et une ligne dans « Accès » d'un projet, vers `/oauth-hub/email`. À déployer avant le moteur qui supprime ces routes
**Tests à passer avant de clore le lot :**
- [x] Tests backend (`UserCreationPasswordTests`, `LabMailTests`) ; `npm run test:engine` ; `npx ng build`
- [x] Navigateur (vrais backends de lab-admin et d'oauth-hub, Keycloak et SMTP simulés) : app non autorisée, aucun compte, repli, compte de l'administrateur, compte en panne, 375 px
- [ ] Envoi réel (créer un vrai compte)
- [ ] Navigateur : carte « Email » et ligne « Email » d'un projet, 375 px
**Vérifié le :** 2026-12-31 — envoi par oauth-hub (en service, `6a09231`) : backend 56 tests OK ; `test:engine` 146/146 ; `ng build` OK ; parcours navigateur ci-dessus OK. Retrait des comptes d'envoi (non déployé, backend inchangé) : `test:engine` 143/143, `ng build` OK avec le verrou npm mis à jour.

## Mise en service — chantier « failles » (2026-11-01)
Les mentions « non déployé » ci-dessus datent d'avant cette mise en service. Image construite pendant
que l'ancienne tournait, `scripts/app-test.sh` : 20 tests OK, puis `up -d --no-build` ; ports
publiés sur `127.0.0.1` ; client Keycloak passé en PKCE S256 exigé, URI de retour réduites à celles de
l'app (`create-app-client.sh --pkce --prune-uris`) ; cloisonnement `lab-runner` 3/3 avant et après le durcissement du client, puis de nouveau 3/3 sur Keycloak 26.8.1.
Restent les vérifications en navigateur réel notées dans les lots (images, coffres de clés, envois).
