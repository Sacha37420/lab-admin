"""Client minimal de l'API Admin Keycloak.

Le backend agit en administrateur Keycloak via le **service account** d'un client
confidentiel compagnon (``lab-admin-admin``, flux client_credentials). Il sert à
créer des utilisateurs (écrits dans le LDAP car la fédération est en
``editMode=WRITABLE``), poser un mot de passe et gérer l'appartenance aux
groupes (écrite dans le LDAP via le group mapper ``LDAP_ONLY``).

Porté de ``restauration/backend/api/keycloak_admin.py`` : même mécanique de
token/requête, généralisée à *tous* les groupes du realm (restauration se
limitait à son propre sous-ensemble applicatif).

La portée fonctionnelle (qui peut appeler, quels rôles) est bornée **côté
vues** — ce module reste un simple transport.
"""
from __future__ import annotations

import time

import requests
from django.conf import settings

_TIMEOUT = 10


class KeycloakAdminError(RuntimeError):
    """Erreur de communication ou de configuration avec l'API Admin Keycloak."""


def _split_issuer() -> tuple[str, str]:
    """(base, realm) à partir de KEYCLOAK_ISSUER_URI (…/realms/<realm>)."""
    issuer = (settings.KEYCLOAK_ISSUER_URI or '').rstrip('/')
    if '/realms/' not in issuer:
        raise KeycloakAdminError(
            f"KEYCLOAK_ISSUER_URI invalide : {issuer!r} (attendu …/realms/<realm>)."
        )
    base, realm = issuer.split('/realms/', 1)
    return base, realm.split('/', 1)[0]


def _base_realm() -> tuple[str, str]:
    base, realm = _split_issuer()
    admin_base = (getattr(settings, 'KEYCLOAK_ADMIN_BASE_URL', '') or base).rstrip('/')
    return admin_base, realm


# Cache de token au niveau process (chaque worker gunicorn a le sien).
_token_cache: dict[str, float | str] = {'value': '', 'exp': 0.0}


def _json(resp: requests.Response):
    """Corps JSON d'une réponse de Keycloak ; illisible ⇒ KeycloakAdminError (502), jamais un 500."""
    try:
        return resp.json()
    except ValueError as exc:   # requests.JSONDecodeError en hérite
        raise KeycloakAdminError(f'Réponse de Keycloak illisible (HTTP {resp.status_code}).') from exc


def _token() -> str:
    now = time.time()
    if _token_cache['value'] and float(_token_cache['exp']) > now + 5:
        return str(_token_cache['value'])

    client_id = getattr(settings, 'KEYCLOAK_ADMIN_CLIENT_ID', '') or ''
    secret = getattr(settings, 'KEYCLOAK_ADMIN_CLIENT_SECRET', '') or ''
    if not client_id or not secret:
        raise KeycloakAdminError(
            "KEYCLOAK_ADMIN_CLIENT_ID / KEYCLOAK_ADMIN_CLIENT_SECRET manquants. "
            "Lancez setup2.sh lab-admin (provisionne le client lab-admin-admin)."
        )

    base, realm = _base_realm()
    try:
        resp = requests.post(
            f'{base}/realms/{realm}/protocol/openid-connect/token',
            data={
                'grant_type': 'client_credentials',
                'client_id': client_id,
                'client_secret': secret,
            },
            timeout=_TIMEOUT,
        )
    except requests.RequestException as exc:
        # Message fixe : le texte d'une exception `requests` porte l'URL demandée.
        raise KeycloakAdminError(f"Keycloak injoignable ({type(exc).__name__}).") from exc
    if resp.status_code != 200:
        raise KeycloakAdminError(
            f"Auth service account échouée (HTTP {resp.status_code}) : {resp.text[:200]}"
        )
    data = _json(resp)
    try:
        value, expires_in = data['access_token'], int(data.get('expires_in', 60))
    except (KeyError, TypeError, ValueError, AttributeError) as exc:
        raise KeycloakAdminError('Réponse de Keycloak illisible (jeton du compte de service).') from exc
    _token_cache['value'] = value
    _token_cache['exp'] = now + expires_in
    return str(_token_cache['value'])


def service_token() -> str:
    """Jeton du compte de service, pour un autre service du lab (oauth-hub : api/lab_mail.py)."""
    return _token()


def _req(method: str, path: str, **kwargs) -> requests.Response:
    base, realm = _base_realm()
    url = f'{base}/admin/realms/{realm}{path}'
    headers = kwargs.pop('headers', {})
    headers['Authorization'] = f'Bearer {_token()}'
    try:
        resp = requests.request(method, url, headers=headers, timeout=_TIMEOUT, **kwargs)
    except requests.RequestException as exc:
        raise KeycloakAdminError(f"Appel Keycloak échoué ({method} {path}) : {type(exc).__name__}.") from exc
    if resp.status_code >= 400:
        raise KeycloakAdminError(
            f"Keycloak {method} {path} → HTTP {resp.status_code} : {resp.text[:300]}"
        )
    return resp


# ── Groupes ──────────────────────────────────────────────────────────────────

def all_groups() -> list[dict]:
    """Tous les groupes du realm : [{id, name}]."""
    groups = _json(_req('GET', '/groups?briefRepresentation=true&max=200'))
    try:
        return [{'id': g['id'], 'name': g['name']} for g in groups]
    except (KeyError, TypeError) as exc:
        raise KeycloakAdminError('Réponse de Keycloak illisible (groupes).') from exc


# ── Utilisateurs ──────────────────────────────────────────────────────────────

def find_user_by_username(username: str) -> dict | None:
    users = _json(_req('GET', '/users', params={'username': username, 'exact': 'true'}))
    return users[0] if users else None


def find_user_by_email(email: str) -> dict | None:
    users = _json(_req('GET', '/users', params={'email': email, 'exact': 'true'}))
    return users[0] if users else None


def create_user(*, email: str, username: str, first_name: str, last_name: str) -> str:
    """Crée l'utilisateur (atterrit dans le LDAP) et renvoie son id Keycloak."""
    payload = {
        'username': username,
        'email': email,
        'firstName': first_name,
        'lastName': last_name,
        'enabled': True,
        'emailVerified': True,
    }
    resp = _req('POST', '/users', json=payload)
    location = resp.headers.get('Location', '')
    if location:
        return location.rstrip('/').rsplit('/', 1)[-1]
    found = find_user_by_username(username)
    if not found:
        raise KeycloakAdminError("Utilisateur créé mais introuvable au relookup.")
    return found['id']


def set_password(user_id: str, password: str, *, temporary: bool = False) -> None:
    _req(
        'PUT', f'/users/{user_id}/reset-password',
        json={'type': 'password', 'value': password, 'temporary': temporary},
    )


def add_user_to_group(user_id: str, group_id: str) -> None:
    _req('PUT', f'/users/{user_id}/groups/{group_id}')
