# lab-admin

Le portail du lab : la seule interface web d'un lab où plusieurs développeurs créent, codent et
mettent en ligne leurs applications sur un même serveur. `lab-admin` **ne détient aucun privilège** :
tout ce qu'un développeur y fait (créer un projet, déployer, lire ses journaux, ouvrir son éditeur)
est une demande adressée à un autre service du lab, le moteur `lab-mcp`, qui seul vérifie et exécute.
Son propre backend ne sert plus qu'à trois choses d'administration : créer un compte, donner les
liens d'administration, lire le catalogue d'App Builder.

Ce dépôt est un sous-module du dépôt du lab ; il ne fonctionne pas seul.

## Les pages, et qui les voit

Quatre profils existent. Un compte entre dans `lab-admin` s'il est membre du groupe `admins` ou du
groupe `developers` ; ce qu'il voit ensuite dépend de ce qu'il est.

| Page | Superutilisateur du lab | Développeur | Administrateur qui ne développe pas | Membre de `developers` sans compte développeur possible |
|---|---|---|---|---|
| **Accueil** `/` | présentation du lab, ses chiffres, son parcours, les règles | idem ; à la première visite, son espace est préparé automatiquement | présentation, règles | présentation, règles |
| **Services** `/services` | services communs, sa base et son pgAdmin, ses comptes d'envoi d'email, accès pour ses assistants, interfaces d'administration | services communs, sa base et son pgAdmin, ses comptes d'envoi d'email, accès pour ses assistants | services communs, interfaces d'administration | services communs |
| **Projets** `/projets` | tous les projets du lab avec leur propriétaire, vue d'un développeur donné, création, « Tout tester » ; ses spécifications ; puis le bloc « Conception » | ses projets, création ; ses spécifications, construction d'une spécification prête | pas de liste, et la page dit pourquoi ; ses spécifications en lecture seule ; puis le bloc « Conception » | « aucun projet à votre nom » ; ses spécifications en lecture seule |
| **Un projet** `/projets/<nom>` | tout projet ; sur celui d'un autre : base et email en lecture seule, variables réduites à leurs noms | ses projets | — | — |
| **Nouvel utilisateur** | oui | refusé | oui | refusé |

Précisions :

- **Services communs** : la page « Mon compte » de Keycloak, Storage (les fichiers), OAuth Hub
  (liaison du compte GitHub). **Interfaces d'administration** : l'éditeur du code du lab, et la
  commande de tunnel SSH qui ouvre le pgAdmin du lab et l'annuaire (phpLDAPadmin), liés à la boucle
  locale de l'hôte (`backend/api/infra_info.py`, `admin_tunnel()`). La console Keycloak n'a plus de
  carte depuis Keycloak 26 : Caddy ne la sert plus (`admin_tools()` rend une liste vide).
- **Un projet** : état des conteneurs, déploiement d'un commit avec suivi et journal, déploiement
  automatique, journaux, test de cloisonnement, variables d'environnement, base de données et
  console SQL, compte d'envoi d'email, ouverture de l'éditeur (VS Code dans le navigateur),
  ouverture d'un ticket.
- **Trois ouvertures par projet**, dans la liste comme sur la page du projet : « VS Code »
  (l'éditeur complet), « Claude Code » et « Mistral Vibe » (la conversation seule avec
  l'assistant, pensée pour le téléphone). C'est le même appel au moteur, avec une cible ; mêmes
  attentes et mêmes refus. Une conversation s'ouvre dans l'onglet courant sur un écran de moins
  de 900 px, dans un nouvel onglet au-delà (`core/tool-tab.ts`, `beginOpening`).
- **Projets** est en deux sections quand le moteur indique la nature de chaque projet : « Projets
  de déploiement » et « Outils de dev ». Chaque ligne donne l'état, la version en service, l'écart
  avec GitHub et le dernier verdict du test de cloisonnement (détail des cas à la demande). Un
  administrateur y voit en plus les ports, la description de vitrine et l'étiquette « hors
  vitrine ». Le superutilisateur peut lancer le test de tous les projets ; un projet sans test
  n'y est jamais compté comme vérifié.
- **Mes spécifications** (sur Projets, pour tout membre) : les applications que le compte connecté
  a décrites dans App Builder — nom, nom de projet, type, groupes, compteurs, prête ou ce qui la
  bloque (les phrases d'App Builder, telles quelles), description et estimations de contexte à la
  demande. Une spécification prête se construit d'ici : « Lancer la construction » lit son kit
  dans App Builder, fait contrôler le nom par le moteur, demande la visibilité du dépôt, puis crée
  le projet avec la feuille de route et le cahier des charges dans son premier commit (même suivi
  que « Nouveau projet »). Si un projet du compte porte déjà ce nom, un lien vers lui remplace le
  bouton. C'est le navigateur qui porte le contenu d'App Builder au moteur, avec le jeton de
  l'utilisateur : ni le backend de `lab-admin` ni le moteur ne lisent App Builder. Le bloc est
  absent quand le superutilisateur regarde les projets d'un autre (ce seraient toujours les siennes),
  et se réduit à une phrase si App Builder ne répond pas, refuse, ou n'est pas configuré
  (`appBuilderApiUrl` dans `assets/env.js`) — le reste de la page n'en dépend pas. Le bloc
  « Conception » des administrateurs (catalogue de toutes les spécifications, lu en base) est une
  autre chose et n'a pas changé.
- **Pourquoi un administrateur qui ne développe pas n'a pas de liste** : la liste vient du moteur,
  qui ne répond qu'aux comptes développeurs. `lab-admin` n'en tient pas une copie.
- Le **superutilisateur** est celui que le moteur désigne comme tel dans ses réponses ; `lab-admin`
  ne le déduit d'aucun groupe.
  Le quatrième profil est celui d'un compte dont l'identifiant ne peut pas servir de compte
  développeur (autre chose que des minuscules et des chiffres).
- Le menu ne montre jamais un lien vers une page qui refuserait : trois liens pour un
  non-administrateur, six pour un administrateur (`frontend/src/app/app.ts`).
- Les anciennes adresses `/outils`, `/conception`, `/code`, `/apps-hebergees` et `/debug`
  redirigent vers `/services` ou `/projets`. (`/code` est ici la route de `lab-admin` ; l'éditeur du lab, servi ailleurs sous le
  même mot, n'est pas concerné.)

## Architecture

```
                         navigateur
                             │  jeton Keycloak de l'utilisateur (client « lab-admin »)
        ┌────────────────────┴─────────────────────┐
        ▼                                          ▼
  frontend Angular ── /mcp/api ──►  moteur lab-mcp          (autre service du lab)
  (ce dépôt, frontend/)            projets, déploiements, journaux, base, éditeur,
        │                          pgAdmin, comptes d'envoi d'email…
        │                          Formes des réponses : lab-mcp/API.md, dans le dépôt du lab.
        │
        └── /lab-admin-api ──►  backend Django (ce dépôt, backend/)
                                administration seulement : création de comptes (et groupes
                                requis par chaque app), liens d'administration,
                                catalogue App Builder.
```

Ce que fait le **frontend** : il présente, il appelle. Il parle au moteur sur la même origine,
avec le jeton de l'utilisateur. Il n'a pas d'accès propre à quoi que ce soit.

Ce que fait le **moteur** (hors de ce dépôt) : il vérifie à chaque appel qui demande et à qui
appartient le projet, puis agit. Un projet qui n'appartient pas à l'appelant lui est rendu comme
introuvable.

Ce que fait le **backend** de `lab-admin` : cinq routes, dont quatre d'administration. Il crée des
comptes par un compte de service Keycloak, lit en lecture seule dans le dépôt du lab monté dans le
conteneur les groupes requis par chaque app (jamais un fichier `.env`), donne les liens
d'administration et lit le catalogue d'App Builder. Sa seule table, `spec_links`, garde le lien
projet ↔ spécification d'App Builder (`/api/spec-links/<app>/`).

Ce que le backend **ne fait pas** : presque rien pour les développeurs. Une seule vue est ouverte à
un non-administrateur : `/api/spec-links/<app>/` (`IsLabMember`, lignes de l'appelant seulement,
inventaire `MEMBER_ROUTES` tenu par `DefaultDenyTests`). Ajouter un endpoint ici pour une page de développeur reviendrait à donner
un privilège à `lab-admin` : la fonction va dans le moteur. Il ne liste pas les apps et ne lance
aucun test : c'est le moteur qui le fait.

Conteneurs (`docker-compose.yml`) : `lab-admin-frontend` (nginx) et `lab-admin-backend` (Django).
Le reverse proxy du lab sert le frontend sous `/lab-admin/` et le backend sous `/lab-admin-api/`.
Aucun socket Docker n'est monté ; le seul montage du backend est en lecture seule.

## Modèle de sécurité

**La porte.** Keycloak n'ouvre le client `lab-admin` qu'aux groupes `admins` et `developers`
(`.keycloak-client-opts`). Le backend refuse en plus tout jeton émis pour un autre client et tout
jeton sans l'un de ces groupes (`backend/api/authentication.py`).

**La permission par défaut est fermée.** Entrer ne donne rien : la permission par défaut du
backend exige le groupe `admins` (`DEFAULT_PERMISSION_CLASSES = ['api.permissions.IsLabAdmin']`,
`backend/config/settings.py`). Seule `/api/spec-links/<app>/` y échappe (`IsLabMember`, voir plus
haut).

Deux règles pour qui modifie ce dépôt :

- **toute nouvelle vue du backend est une vue d'administrateur tant qu'elle ne déclare rien** — ne
  jamais remettre `IsAuthenticated` par défaut : la création de comptes s'ouvrirait à tout
  développeur ;
- **toute nouvelle route d'administration porte `adminGuard`** (`frontend/src/app/app.routes.ts`)
  et `adminOnly: true` dans le menu (`frontend/src/app/app.ts`). Les pages communes portent
  `labGuard` et conditionnent leurs blocs d'administration à `kc.isAdmin`.

Les gardes Angular ne sont que de l'affichage : ce sont le backend et le moteur qui refusent.
Un test vérifie, route par route et méthode par méthode, qu'un développeur non administrateur
reçoit 403 sur tout le backend sauf `spec-links/<app>/` (`backend/api/tests.py`).

**Les secrets à l'écran.** Quatre secrets passent par l'interface ; la règle est la même pour
tous :

| Secret | Où | Règle |
|---|---|---|
| mot de passe de la base d'un développeur | `shared/ma-base` | demandé au moteur au clic seulement, jamais au chargement ; masqué de nouveau après 2 minutes, quand l'onglet passe à l'arrière-plan, en quittant la page |
| mot de passe d'un compte qu'un administrateur vient de créer | `pages/nouvel-utilisateur` | masqué par défaut, affiché à la demande, mêmes effacements |
| valeur d'une variable d'environnement d'un projet | `shared/env-vars` | la liste ne porte que les noms ; une valeur se demande au moteur au clic, une à la fois, par le propriétaire seulement ; mêmes effacements ; modifier ou supprimer ne l'affiche pas |
| mot de passe d'un compte d'envoi d'email | `shared/email` | en écriture seule : envoyé une fois, jamais relu ni réaffiché, vidé du formulaire dès l'envoi |

À ne jamais faire avec l'un d'eux : l'écrire dans `localStorage`, `sessionStorage`, un cookie, une
URL ou la console ; le garder dans un service partagé entre pages ; l'afficher sans action de
l'utilisateur ; afficher sa longueur.

**Le jeton ne part que vers trois adresses, plus quatre chemins exacts.** L'intercepteur ne joint
le jeton de l'utilisateur qu'aux requêtes qui tombent sous l'API de `lab-admin`, l'API web du
moteur, ou l'API de remise d'App Builder (`/api/handoff/`, si elle est configurée) : même origine,
chemin égal ou prolongé par « / » (`core/token-scope.ts`, `tokenBases()` dans `core/env.ts`). Et,
pour la carte « IA (Modal) » (contrat modal-ia I6), à quatre chemins **exacts** d'oauth-hub, sans
prolongement : `/oauth-hub-api/api/keys/`, `/oauth-hub-api/api/ai/`, `…/api/ai/lab-workspace/key`
et `…/api/ai/lab-workspace/rotate` (`tokenExactUrls()`). Toute autre requête part sans jeton —
dont le jeton GitHub d'oauth-hub et tout `/ws/`, qui n'entre jamais dans ces listes. Ajouter un
appel vers un autre service demande donc d'ajouter sa base à `tokenBases()`.

**IA (Modal) de l'espace de travail** (contrat modal-ia I6). Carte de la page Services, montrée
aux développeurs inscrits comme « Ma base » : lecture seule du compte Modal et de l'état de l'IA
`lab-workspace` dans oauth-hub, liens vers « Mes clés » et « Mes IA ». Le bouton « Modal dans mon
espace » vérifie d'abord que l'espace de travail répond (`GET /ws/<uid>/_chat/api/modal-key`, par
`fetch`, sans jeton), demande la clé à oauth-hub avec le jeton de l'utilisateur, la remet à
l'espace (`POST` même adresse, sans `Authorization`), et la fait tourner chez oauth-hub si la
remise échoue. La clé ne vit que le temps de l'appel (`shared/modal-ia/`, `core/modal.client.ts`).
Le backend n'appelle jamais l'IA : au démarrage, `manage.py enregistrer_ia` envoie seulement la
définition `lab-workspace` (`backend/lab-ai.json`) à oauth-hub avec le compte de service
`lab-admin-admin` ; son échec ne bloque pas le démarrage (`api/lab_ai.py` et la commande sont des
copies à l'identique du gabarit, vérifiées par empreinte dans les tests : `LabAIIdentiteTests`).
La définition porte le nom lisible « Espace de travail (VS Code) » (`title`, contrat v7), affiché par
oauth-hub à la place du slug ; oauth-hub doit être déployé **avant** lab-admin quand ce champ change
(une définition à champ inconnu y est refusée).

**Lecture d'oauth-hub : condition côté oauth-hub.** La carte ne lit `GET /api/keys/` et
`GET /api/ai/` d'oauth-hub que parce que le client `lab-admin` figure dans « Apps autorisées »
d'oauth-hub (`trusted_clients`, en base, pas dans un `.env`) ; la clé et sa rotation demandent en
plus la ligne `lab-admin-admin:lab-workspace:lab-admin` d'`OAUTH_HUB_AI_APPS` (`oauth-hub/.env`).
Sans la première, la carte affiche « oauth-hub n'a pas répondu ».

**Messages d'un refus** (contrat v7.1). Un `409 not_ready` d'oauth-hub est lu avec son `state` :
« pas activée » (aucun état), « en cours de construction » (`building`, y compris pendant une
rotation ou une mise à jour), « a échoué » (`error`), « en cours d'arrêt » (`stopping`), « doit
être mise à jour » (`outdated`), avec le lien « Mes IA » ; `budget_reached` mène à « Mes clés ».
Texte et libellé du lien reprennent la table d'I3 v7 (`hubAiError`, `core/modal.client.ts`) et
sont rendus par le composant commun `<app-ai-error>` (`shared/lab-ai/`, copié à l'identique du
gabarit) : lab-admin n'a pas de vue d'IA, donc pas de `/api/ai-status/` ni de bandeau d'état — la
carte montre déjà l'état de l'activation.

**Ce qui vient d'App Builder** est rendu en texte brut, jamais en HTML ; seuls les champs du
contrat sont repris des réponses ; le contenu d'une graine (feuille de route, cahier des charges)
n'est ni affiché ni gardé : il va du kit au corps de la création.

Deux autres précautions tenues dans le code : l'adresse de retour après la connexion est la page
demandée, prise dans l'adresse courante et jamais dans un paramètre (`core/redirect-uri.ts`) ;
l'adresse d'un éditeur ou d'un pgAdmin rendue par le moteur n'est suivie que si elle est sur
l'origine du lab, en https, sous le chemin attendu, et n'est ni gardée ni affichée
(`core/tool-tab.ts`, `isWorkspaceUrl` / `isPgadminUrl`) ; pour un espace, elle doit en plus être
celle de la cible demandée — une adresse d'éditeur n'est jamais ouverte à la place d'une
conversation (`isWorkspaceTargetUrl`).

## Où sont les choses

```
frontend/src/app/
  core/
    engine.client.ts      LE client du moteur : toutes les routes, un type par forme de réponse,
                          les erreurs, le suivi d'un job. Sans dépendance à Angular.
                          Une forme qui change côté moteur se corrige ici et nulle part ailleurs.
    engine.service.ts     le même, branché sur HttpClient
    handoff.client.ts     LE client de l'API de remise d'App Builder (mes spécifications, kit) et
                          le corps de création avec graine. Sans dépendance à Angular.
    handoff.service.ts    le même, branché sur HttpClient
    token-scope.ts        à quelles adresses le jeton est joint
    auth.guard.ts         adminGuard et labGuard
    auth.interceptor.ts   pose le jeton sur les requêtes vers les API du lab utilisées ici, et elles seules
    keycloak.service.ts   connexion, groupes, isAdmin
    redirect-uri.ts       adresse de retour après la connexion
    tool-tab.ts           ouverture d'un outil dans un nouvel onglet
    env.ts                seul lecteur de la configuration injectée (assets/env.js)
    format.ts             LE format de date (jj/mm/aaaa hh:mm) et de SHA (7 caractères)
  pages/
    accueil/  services/  projets/        les pages de tout le monde
    projets/projet.component.*           la page d'un projet
    projets/mes-specifications.component.*   le bloc « Mes spécifications » de la page Projets
    dashboard/                           le bloc « Conception », inclus dans Projets pour les admins
    nouvel-utilisateur/                  la page d'administration
  shared/
    ma-base/          base de données, mot de passe à la demande, pgAdmin personnel
    email/            comptes d'envoi (page Services) et choix du compte d'un projet
    modal-ia/         carte « IA (Modal) » de Services et remise de la clé à l'espace
    lab-ai/           composants communs de l'IA du lab (copie à l'identique du gabarit ;
                      seul `ai-error` sert ici)
    env-vars/         variables d'environnement d'un projet, valeur à la demande
    job-suivi/        suivi d'une création, d'un déploiement, d'un test, de la construction d'un essai
    essai/            adresse d'essai d'un projet (/dev-<uid>/) : état, construire, arrêter —
                      le dossier de travail non commité, sans tests, avec sa propre base ;
                      une adresse du moteur n'y devient un lien qu'en https et sur l'origine du lab
    confirm-dialog/   demande de confirmation (remplace les boîtes natives du navigateur)
frontend/src/styles.scss   couleurs, espacements et polices en variables CSS ; aucun composant
                           ne porte de couleur en dur
backend/api/
  permissions.py      IsLabAdmin (par défaut), IsLabMember (spec-links seulement)
  authentication.py   validation du jeton Keycloak
  views.py, urls.py   les quatre vues d'administration
  infra_info.py       liens d'administration
  lab_groups.py       lecture du dépôt du lab : groupes requis par chaque app
  keycloak_admin.py   compte de service pour la création de comptes
  lab_ai.py, management/commands/enregistrer_ia.py   copies du gabarit (modal-ia) : définition
                      `lab-workspace` (backend/lab-ai.json) envoyée à oauth-hub au démarrage
  models_appbuilder.py   lecture seule du catalogue d'App Builder (aucune table propre)
  tests.py            tests du cloisonnement
```

## Tests

**Backend** — 48 tests au dernier passage (2026-12-13, `backend/api/tests.py`). Le rôle de base
de données de `lab-admin` ne peut pas créer de base de test : on lui donne un PostgreSQL jetable. Le
plus simple, depuis la racine du dépôt du lab : `bash chantiers/tests/essai.sh lab-admin`. À la main,
l'image `lab-admin-backend` étant construite :

```bash
docker network create lab-admin-test-net
docker run -d --rm --name lab-admin-test-pg --network lab-admin-test-net \
  -e POSTGRES_USER=essai -e POSTGRES_PASSWORD=essai -e POSTGRES_DB=essai \
  --tmpfs /var/lib/postgresql/data postgres:16-alpine
docker run --rm --env-file lab-admin/.env --network lab-admin-test-net \
  -e DB_HOST=lab-admin-test-pg -e DB_NAME=essai -e DB_USER=essai -e DB_PASSWORD=essai \
  -v "$PWD/lab-admin/backend:/app:ro" -w /app lab-admin-backend \
  python manage.py test api
docker stop lab-admin-test-pg && docker network rm lab-admin-test-net
```

**Clients du moteur et d'App Builder** — 146 tests au dernier passage (2026-12-13), sous Node, sans navigateur ; ils
tiennent la méthode, le chemin et le corps de chaque appel, la lecture des erreurs, le suivi d'un
job, l'adresse de retour, les réponses de l'API de remise telles que le contrat les écrit, le corps
exact d'une création avec graine, et les adresses auxquelles le jeton est joint :

```bash
cd frontend && npm install && npm run test:engine
```

**Compilation stricte** (types et gabarits) et **build** :

```bash
cd frontend && npx ngc -p tsconfig.app.json --noEmit && npx ng build
```

Il n'y a pas de test de composant Angular : aucun outillage n'est installé pour cela.

**Navigateur réel.** Le lab a un conteneur de test (`lab-runner`, Playwright et Chromium) qui
joint le reverse proxy par son nom. On y exécute un script par `docker exec -i lab-runner node -
< script.js`, avec `--host-resolver-rules=MAP <domaine> caddy`, en se connectant par Keycloak avec
les comptes de test du lab. Pour vérifier un build **avant** de le déployer, le script sert le
contenu de `frontend/dist/` à la place des fichiers statiques de `lab-admin` (`page.route`), le
reste — Keycloak, moteur, `assets/env.js` — restant réel. Deux pièges : la cible d'une redirection
HTTP n'est pas interceptée (recharger la page après le retour de Keycloak), et un seul navigateur
à la fois sur la machine.

## Déploiement

`lab-admin` se déploie par le lab, depuis la racine du dépôt du lab :

```bash
bash scripts/setup2.sh lab-admin --yes
```

Le code est copié dans les images : toute modification demande ce redéploiement. Les migrations
s'appliquent au démarrage du backend.

Variables lues (fichier `.env`, non versionné ; `.env.example` en donne la liste, sauf
`KEYCLOAK_REALM` et `KEYCLOAK_ADMIN_*`, qui n'y figurent pas — constaté le 2026-11-08). La
plupart sont écrites par les scripts du lab, pas à la main (`KEYCLOAK_ADMIN_CLIENT_SECRET` par
`create-app-client.sh`).

| Variable | Rôle |
|---|---|
| `DOMAIN` | nom de domaine du lab ; sert à construire les adresses publiques et la configuration du frontend |
| `PORT_BACKEND`, `PORT_FRONTEND`, `FRONTEND_URL`, `SERVER_URL_LAN`, `SERVER_URL_WAN` | ports et adresses hors domaine |
| `SCRIPT_NAME` | préfixe sous lequel le backend est servi |
| `HOST_DEV_ROOT` | chemin du dépôt du lab sur l'hôte, monté en lecture seule dans le backend |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_SCHEMA`, `DB_USER`, `DB_PASSWORD` | base de données de `lab-admin` |
| `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS` | réglages Django |
| `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_REALM`, `KEYCLOAK_ISSUER_URI`, `KEYCLOAK_PUBLIC_URL` | Keycloak : client, realm, adresses interne et publique |
| `KEYCLOAK_REQUIRED_GROUPS` | groupes admis par le backend (`admins,developers`), écrit d'après `.keycloak-client-opts` |
| `KEYCLOAK_ADMIN_CLIENT_ID`, `KEYCLOAK_ADMIN_CLIENT_SECRET`, `KEYCLOAK_ADMIN_BASE_URL` | compte de service qui crée les comptes |
| `LAB_AI_OAUTH_HUB_URL` | adresse interne d'oauth-hub : définition de l'IA, et envoi de ses identifiants à un compte créé |

lab-admin n'a aucun réglage SMTP : oauth-hub envoie (`backend/api/lab_mail.py`), avec le compte de
l'administrateur connecté, sinon celui du propriétaire de l'app, sinon le repli du lab. Un membre
d'`admins` doit avoir autorisé `lab-admin` dans oauth-hub, « Mon email » ; sinon le compte est créé,
mais l'email ne part pas et le mot de passe s'affiche à l'écran.

Le frontend reçoit sa configuration au démarrage du conteneur : `frontend/nginx-entrypoint.sh`
écrit `assets/env.js` (adresses de Keycloak, du backend, du moteur, de Storage, d'OAuth Hub,
d'App Builder, de l'éditeur du lab). Ce fichier ne contient aucun secret.

`.env.example` porte aussi `BACKEND_URL`, `KEYCLOAK_URL` et `PORT_KEYCLOAK`, que les scripts du lab
tiennent à jour mais que le code de ce dépôt ne lit pas.

## Points connus, laissés ouverts

- **Le pgAdmin du lab et l'annuaire** ne s'ouvrent que par un tunnel SSH (commande donnée aux
  `admins` sur la page Services) : leurs ports sont liés à la boucle locale de l'hôte.
- **Signalement d'un compte d'envoi modifié** : la page s'appuie sur ce que dit le moteur, avec un
  repli en mémoire de session à retirer quand il ne servira plus (`core/smtp-stale.service.ts`).
- **Un administrateur qui ne développe pas n'a plus de vue des apps du lab** (voir plus haut).

Réglés depuis (gardés ici pour mémoire, vérifiés le 2026-11-08 dans le code) : le schéma OpenAPI et
Swagger n'existent qu'en `DEBUG` (`backend/config/urls.py:28`) ; le frontend ne reçoit plus le `.env`
mais six variables (`docker-compose.yml`, service `frontend`, `environment:`) ; le backend est servi
par gunicorn (`backend/Dockerfile:11`) ; les ports sont liés à `127.0.0.1`
(`docker-compose.yml:32,62`) ; le mot de passe d'un compte créé n'est rendu que si l'email n'est pas
parti (`UserCreationPasswordTests`) ; le test de cloisonnement existe
(`frontend/e2e/cloisonnement.spec.ts`, joué par le moteur).

## Licence

MIT — voir `LICENSE`.
