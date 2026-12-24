"""
Settings pour Lab Admin.
Les variables sensibles sont lues depuis le fichier .env via python-decouple.
"""
from decouple import config

# ── Sécurité ──────────────────────────────────────────────────────────────────
SECRET_KEY = config('SECRET_KEY', default='django-insecure-lab_admin-change-in-production')
DEBUG = config('DEBUG', default=False, cast=bool)
ALLOWED_HOSTS = config('ALLOWED_HOSTS', default='*').split(',')

# ── Reverse proxy (Caddy) ──────────────────────────────────────────────────────
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
USE_X_FORWARDED_HOST = True
FORCE_SCRIPT_NAME = config('SCRIPT_NAME', default='')

import os
# ── Applications ──────────────────────────────────────────────────────────────
# ── Répertoires de templates ──────────────────────────────────────────────────
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INSTALLED_APPS = [
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'rest_framework',
    'corsheaders',
    'drf_spectacular_sidecar',
    'drf_spectacular',
    'api',
]

# ── Middleware ─────────────────────────────────────────────────────────────────
MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.common.CommonMiddleware',
]

ROOT_URLCONF = 'config.urls'
WSGI_APPLICATION = 'config.wsgi.application'

# ── Base de données ────────────────────────────────────────────────────────────
_DB_SCHEMA = config('DB_SCHEMA', default='lab_admin')

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'HOST':     config('DB_HOST',     default='postgres'),
        'PORT':     config('DB_PORT',     default=5432, cast=int),
        'NAME':     config('DB_NAME',     default='lab'),
        'USER':     config('DB_USER',     default='lab'),
        'PASSWORD': config('DB_PASSWORD', default='devpassword'),
        'OPTIONS': {
            # Isole les tables dans le schéma dédié à cette application.
            'options': f'-c search_path={_DB_SCHEMA},public',
        },
    },
    # Lecture seule du catalogue app-builder (mêmes host/user/password — même
    # base `lab`, rôle `lab` : celle des services du cadriciel — seul le
    # search_path change). Voir api/models_appbuilder.py : jamais d'écriture,
    # jamais de migration sur cet alias (managed = False sur tous ses modèles).
    'app_builder': {
        'ENGINE': 'django.db.backends.postgresql',
        'HOST':     config('DB_HOST',     default='postgres'),
        'PORT':     config('DB_PORT',     default=5432, cast=int),
        'NAME':     config('DB_NAME',     default='lab'),
        'USER':     config('DB_USER',     default='lab'),
        'PASSWORD': config('DB_PASSWORD', default='devpassword'),
        'OPTIONS': {
            'options': '-c search_path=app_builder,public',
        },
    },
}

DB_SCHEMA = _DB_SCHEMA
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
USE_TZ = True

# ── Django REST Framework ──────────────────────────────────────────────────────
REST_FRAMEWORK = {
    'DEFAULT_SCHEMA_CLASS': 'drf_spectacular.openapi.AutoSchema',
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'api.authentication.KeycloakJWTAuthentication',
    ],
    # Permission par défaut FERMÉE (contrat multi-dev v4, I6) : lab-admin admet
    # désormais deux groupes à sa porte (`admins`, `developers`), mais tout ce
    # qui existait avant reste réservé à `admins`. Une vue qui ne déclare rien
    # est donc une vue d'admin. L'interface des développeurs (Accueil, Services, Projets)
    # appelle directement l'API web du moteur (/mcp/api/…), pas ce backend ; seule
    # exception : /api/spec-links/<app>/ (IsLabMember, inventaire MEMBER_ROUTES des tests).
    # Ne jamais remettre IsAuthenticated ici : POST /api/lab-users/ (création de
    # comptes via le compte de service manage-users) s'ouvrirait à tout membre
    # de `developers`.
    'DEFAULT_PERMISSION_CLASSES': [
        'api.permissions.IsLabAdmin',
    ],
}

# Groupe(s) qui donnent les fonctions d'administration de lab-admin. Constante
# de code, volontairement pas une clé .env : la garde Angular (core/auth.guard.ts)
# porte la même valeur.
LAB_ADMIN_GROUPS = frozenset({'admins'})


# ── Keycloak ───────────────────────────────────────────────────────────────────
KEYCLOAK_ISSUER_URI = config(
    'KEYCLOAK_ISSUER_URI',
    default='http://keycloak:8080/realms/ssolab',
)
KEYCLOAK_CLIENT_ID = config('KEYCLOAK_CLIENT_ID', default='swagger-ui')
# Groupes autorisés à utiliser l'API, séparés par des virgules. Vide ⇒ toute
# personne authentifiée sur ce client passe. Renseigné par create-app-client.sh
# à partir de --require-group ; absent du .env ⇒ la porte du lab (fermé par défaut).
KEYCLOAK_REQUIRED_GROUPS = config('KEYCLOAK_REQUIRED_GROUPS', default='admins,developers')
# Prefer building the public issuer from KEYCLOAK_PUBLIC_URL + KEYCLOAK_REALM
# (so we don't introduce a separate KEYCLOAK_PUBLIC_ISSUER_URI variable).
KEYCLOAK_PUBLIC_URL = config('KEYCLOAK_PUBLIC_URL', default=None)
KEYCLOAK_REALM = config('KEYCLOAK_REALM', default=None)

# ── Service account Keycloak (client compagnon lab-admin-admin) ────────────────
# Provisionné par create-app-client.sh via lab-admin/.keycloak-service-account-roles
# (manage-users, view-users, query-users, query-groups). Voir api/keycloak_admin.py.
KEYCLOAK_ADMIN_CLIENT_ID = config('KEYCLOAK_ADMIN_CLIENT_ID', default='lab-admin-admin')
KEYCLOAK_ADMIN_CLIENT_SECRET = config('KEYCLOAK_ADMIN_CLIENT_SECRET', default='')
# Route les appels Admin API vers une URL interne (ex. http://keycloak:8080) si
# différente de l'issuer public — évite le hairpin NAT depuis le container.
KEYCLOAK_ADMIN_BASE_URL = config('KEYCLOAK_ADMIN_BASE_URL', default='http://keycloak:8080')

# ── IA du lab (Modal, par oauth-hub) — contrat modal-ia I6 ─────────────────────
# lab-admin n'appelle JAMAIS l'IA : il ne fait qu'enregistrer la définition `lab-workspace`
# (backend/lab-ai.json) au démarrage (`manage.py enregistrer_ia`, qui s'appuie sur api/lab_ai.py,
# copié à l'identique du gabarit). La clé, elle, est demandée par le NAVIGATEUR de l'utilisateur
# et remise à son espace de travail (frontend, shared/modal-ia). Compte de service : le client
# compagnon existant `lab-admin-admin` (mêmes identifiants par défaut).
LAB_AI_APP = config('LAB_AI_APP', default='lab-workspace')
LAB_AI_OAUTH_HUB_URL = config('LAB_AI_OAUTH_HUB_URL', default='http://oauth-hub-backend:8000')
# Repli par `or` et non par `default=` : une ligne `LAB_AI_SERVICE_CLIENT_SECRET=` vide dans le
# `.env` l'emporte sur `default=` (python-decouple) et laisserait le compte de service sans secret.
LAB_AI_SERVICE_CLIENT_ID = config('LAB_AI_SERVICE_CLIENT_ID', default='') or KEYCLOAK_ADMIN_CLIENT_ID
LAB_AI_SERVICE_CLIENT_SECRET = config('LAB_AI_SERVICE_CLIENT_SECRET', default='') or KEYCLOAK_ADMIN_CLIENT_SECRET
LAB_AI_KEYCLOAK_TOKEN_URL = config(
    'LAB_AI_KEYCLOAK_TOKEN_URL',
    default=f"{KEYCLOAK_ADMIN_BASE_URL.rstrip('/')}/realms/{KEYCLOAK_REALM or 'ssolab'}/protocol/openid-connect/token",
)
# 55 + 55 (contrat modal-ia I3 v7) : attente de démarrage + appel restent sous le `timeout = 120`
# de gunicorn. lab-admin n'appelle pas l'IA ; gardés alignés sur le gabarit.
LAB_AI_WAIT_S = config('LAB_AI_WAIT_S', default=55, cast=int)
LAB_AI_TIMEOUT_S = config('LAB_AI_TIMEOUT_S', default=55, cast=int)

# ── Lien de base du serveur (mêmes règles que reset_url.sh / scripts/add-user.sh) ──
DOMAIN = config('DOMAIN', default='CHANGE_ME').strip()
SERVER_URL_WAN = config('SERVER_URL_WAN', default='')
SERVER_URL_LAN = config('SERVER_URL_LAN', default='')

# ── Email (création d'utilisateur — lien serveur + groupes + mot de passe) ─────
# Copiées une fois, à la main, depuis sso-lab/.env dans lab-admin/.env (pas de
# mount live de sso-lab/.env — voir docker-compose.yml).
EMAIL_BACKEND = 'django.core.mail.backends.smtp.EmailBackend'
EMAIL_HOST = config('SMTP_HOST', default='')
EMAIL_PORT = config('SMTP_PORT', default=587, cast=int)
EMAIL_HOST_USER = config('SMTP_USER', default='')
EMAIL_HOST_PASSWORD = config('SMTP_PASSWORD', default='')
EMAIL_USE_TLS = config('SMTP_STARTTLS', default=True, cast=bool)
EMAIL_USE_SSL = config('SMTP_SSL', default=False, cast=bool)
DEFAULT_FROM_EMAIL = config('SMTP_FROM', default='')
SMTP_FROM_DISPLAY = config('SMTP_FROM_DISPLAY', default='SSO Lab')
# Délai de la connexion SMTP, en secondes. Sans lui (défaut Django : aucun), un
# serveur SMTP qui ne répond plus bloque la création de compte indéfiniment, alors
# que le compte Keycloak est déjà créé. Reste sous le `timeout = 120` de gunicorn.
EMAIL_TIMEOUT = 30

# Construct the issuer URL for the Swagger UI. If both public URL and realm are
# provided, use them to form the WAN-facing issuer (e.g. https://host:port/realms/realm).
# Otherwise fall back to the internal KEYCLOAK_ISSUER_URI value.
if KEYCLOAK_PUBLIC_URL and KEYCLOAK_REALM:
    _KEYCLOAK_ISSUER_FOR_UI = f"{KEYCLOAK_PUBLIC_URL.rstrip('/')}/realms/{KEYCLOAK_REALM}"
else:
    _KEYCLOAK_ISSUER_FOR_UI = KEYCLOAK_ISSUER_URI

SPECTACULAR_SETTINGS = {
    'TITLE': 'Lab Admin API',
    'DESCRIPTION': 'Documentation interactive OpenAPI/Swagger',
    'VERSION': '1.0.0',
    'SERVE_INCLUDE_SCHEMA': False,
    'SECURITY': [{'BearerAuth': []}],
    'COMPONENTS': {
        'securitySchemes': {
            'BearerAuth': {
                'type': 'oauth2',
                'flows': {
                    'authorizationCode': {
                        'authorizationUrl': f'{_KEYCLOAK_ISSUER_FOR_UI}/protocol/openid-connect/auth',
                        'tokenUrl': f'{_KEYCLOAK_ISSUER_FOR_UI}/protocol/openid-connect/token',
                        'scopes': {
                            'openid': 'OpenID Connect scope',
                            'profile': 'Profile scope',
                            'email': 'Email scope',
                        },
                    }
                }
            }
        }
    },
    # Swagger UI servi localement (paquet drf-spectacular-sidecar, route
    # api/docs/sidecar/ de config/urls.py) — jamais un CDN en `@latest`.
    'SWAGGER_UI_DIST': f'{FORCE_SCRIPT_NAME}/api/docs/sidecar',
    'SWAGGER_UI_FAVICON_HREF': f'{FORCE_SCRIPT_NAME}/api/docs/sidecar/favicon-32x32.png',
    'SWAGGER_UI_OAUTH2_CONFIG': {
        'clientId': KEYCLOAK_CLIENT_ID,
        'usePkceWithAuthorizationCodeGrant': True,
        'scope': 'openid profile email',
        'authorizationUrl': f'{_KEYCLOAK_ISSUER_FOR_UI}/protocol/openid-connect/auth',
        'tokenUrl': f'{_KEYCLOAK_ISSUER_FOR_UI}/protocol/openid-connect/token',
        'oauth2RedirectUrl': f'{FORCE_SCRIPT_NAME}/api/docs/oauth2-redirect.html',
    },
    'POSTPROCESSING_HOOKS': [
        'config.spectacular_hooks.add_bearer_security',
    ],
}

# ── CORS ───────────────────────────────────────────────────────────────────────
# En développement (DEBUG=True), toutes les origines sont autorisées.
# En production, les origines sont dérivées automatiquement depuis SERVER_URL_WAN/LAN + PORT_FRONTEND,
# ou surchargées via CORS_ALLOWED_ORIGINS (comma-separated).
CORS_ALLOW_ALL_ORIGINS = DEBUG

if not DEBUG:
    _cors_explicit = config('CORS_ALLOWED_ORIGINS', default='')
    _cors_list = [s for s in _cors_explicit.split(',') if s]
    if not _cors_list:
        _fport = config('PORT_FRONTEND', default='')
        _wan = config('SERVER_URL_WAN', default='')
        _lan = config('SERVER_URL_LAN', default='')
        _local = config('FRONTEND_URL', default='')
        for _o in [_local,
                   f"{_wan}:{_fport}" if _wan and _fport else '',
                   f"{_lan}:{_fport}" if _lan and _fport else '']:
            if _o and _o not in _cors_list:
                _cors_list.append(_o)
    CORS_ALLOWED_ORIGINS = _cors_list
else:
    CORS_ALLOWED_ORIGINS = []

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [os.path.join(BASE_DIR, 'templates')],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]
