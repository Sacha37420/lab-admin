"""Envoi d'un email par oauth-hub (`POST /api/mail/send`, README d'oauth-hub, « Envoi d'emails »).

lab-admin n'a aucun mot de passe SMTP. oauth-hub choisit le compte : celui de la personne
connectée, sinon celui du propriétaire de l'app, sinon le compte de repli du lab.
"""
from __future__ import annotations

import requests
from django.conf import settings

from . import keycloak_admin

# oauth-hub se donne 60 s pour envoyer ; au-dessus, sous le `timeout = 120` de gunicorn.
_TIMEOUT = (5, 70)
_MANAGE_URL = '/oauth-hub/email'


class MailError(RuntimeError):
    """Email non envoyé. `manage_url` : page d'oauth-hub où le corriger, ou vide."""

    def __init__(self, detail: str, manage_url: str = '') -> None:
        super().__init__(detail)
        self.detail = detail
        self.manage_url = manage_url


def send(*, to: str, subject: str, text: str, user_token: str = '') -> None:
    """Envoie, ou lève MailError. `user_token` : jeton Keycloak de la personne connectée."""
    try:
        headers = {'Authorization': f'Bearer {keycloak_admin.service_token()}'}
    except keycloak_admin.KeycloakAdminError as exc:
        raise MailError("compte de service de lab-admin refusé ou Keycloak injoignable") from exc
    if user_token:
        headers['X-Lab-User-Token'] = user_token
    try:
        resp = requests.post(
            f"{settings.LAB_AI_OAUTH_HUB_URL.rstrip('/')}/api/mail/send",
            json={'to': [to], 'subject': subject, 'text': text, 'from_name': 'SSO Lab'},
            headers=headers, timeout=_TIMEOUT, allow_redirects=False,
        )
    except requests.ReadTimeout as exc:
        raise MailError("oauth-hub n'a pas répondu à temps, l'email est peut-être parti") from exc
    except requests.RequestException as exc:
        # Message fixe : le texte d'une exception `requests` porte l'URL demandée.
        raise MailError(f'oauth-hub injoignable ({type(exc).__name__})') from exc
    try:
        body = resp.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    if resp.status_code == 200 and body.get('sent') is True and not body.get('refused'):
        return
    if resp.status_code in (401, 403) and not body.get('code'):
        raise MailError("lab-admin n'est pas autorisée à envoyer des emails : "
                        "ajoutez-la dans oauth-hub, « Mon email »", _MANAGE_URL)
    detail, url = body.get('detail'), body.get('manage_url')
    raise MailError(
        detail.removeprefix('Email non envoyé : ').rstrip('. ') if isinstance(detail, str) and detail.strip()
        else f"réponse inattendue d'oauth-hub (HTTP {resp.status_code})",
        _MANAGE_URL if url == _MANAGE_URL else '',
    )
