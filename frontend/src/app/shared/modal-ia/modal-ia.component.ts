import { Component, Input, OnInit, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { KeycloakService } from '../../core/keycloak.service';
import { LAB_WORKSPACE_AI_APP, oauthHubApiUrl } from '../../core/env';
import {
  AiEntry, HubAiError, KeyEntry, MESSAGES, UID_RE, costLabel, handoffBody, hubAiError, hubLinks, readAi,
  readHandoff, readKeyResponse, readKeys, readWorkspace, workspaceModalUrl, workspaceModel,
} from '../../core/modal.client';
import { AiErrorComponent } from '../lab-ai/ai-error.component';

const REQ_TIMEOUT_MS = 15_000;

type Notice = { tone: 'ok' | 'error' | 'info'; text: string; link?: 'ai' };

/**
 * Carte « IA (Modal) » de la page Services (contrat modal-ia v5, I6 ; messages d'état v7.1).
 *
 * - LECTURE SEULE de `GET /api/keys/` et `GET /api/ai/` d'oauth-hub, avec le jeton de
 *   l'utilisateur (chemins exacts de `tokenExactUrls()`), et liens vers « Mes clés » et
 *   « Mes IA ». Aucune écriture : activer, changer le jeton, désactiver se fait dans oauth-hub.
 * - Bouton « Modal dans mon espace » : voir `core/modal.client.ts` pour le parcours. La clé
 *   (`key_secret`) ne vit que dans `linkWorkspace()` : jamais dans un signal, un stockage, une URL
 *   ni la console. Les appels vers `/ws/` passent par `fetch`, jamais par `HttpClient` : aucun
 *   intercepteur ne peut y joindre le jeton Keycloak (et `/ws/` n'est pas dans `tokenBases()`).
 *
 * Affichée par la page Services aux seuls développeurs inscrits (comme « Ma base ») : l'espace de
 * travail n'existe que pour eux. Aucune route Angular nouvelle.
 */
@Component({
  selector: 'app-modal-ia',
  standalone: true,
  imports: [AiErrorComponent],
  template: `
    <div class="services-grid svc-intro">
      @if (loading()) {
        <div class="service-card"><div class="svc-desc">Lecture d'oauth-hub…</div></div>
      } @else if (readError()) {
        <div class="service-card">
          <div class="svc-name">oauth-hub n'a pas répondu</div>
          <div class="svc-desc">L'état de votre compte Modal n'a pas pu être lu.</div>
          <div class="svc-url"><button type="button" class="svc-link" (click)="load()">Réessayer</button></div>
        </div>
      } @else {
        @for (k of keys(); track k.provider) {
          <div class="service-card">
            <div class="svc-name">
              Compte {{ k.display_name }}
              <span class="svc-tag">{{ k.credential.configured ? 'jeton enregistré' + (k.credential.label ? ' — ' + k.credential.label : '') : 'aucun jeton' }}</span>
            </div>
            <div class="svc-desc">
              @if (cost(k); as c) { Consommation du mois : {{ c }}. }
              Chaque compte paie avec son propre compte {{ k.display_name }} ; réglez sa limite de dépense au plus bas (0 $ si {{ k.display_name }} l'accepte) pour ne pas dépasser le crédit gratuit.
            </div>
            <div class="svc-url"><a class="svc-link" [href]="links.keys" target="_blank" rel="noopener">Mes clés ↗</a></div>
          </div>
        } @empty {
          <div class="service-card">
            <div class="svc-name">Aucun fournisseur d'IA</div>
            <div class="svc-desc">oauth-hub ne propose encore aucun compte d'IA à relier.</div>
          </div>
        }
        <div class="service-card">
          <div class="svc-name">
            IA de l'espace de travail
            <span class="svc-tag">{{ stateLabel() }}</span>
          </div>
          <div class="svc-desc">
            Un modèle de code{{ model() ? ' (' + model() + ')' : '' }}, servi par votre compte Modal, pour Mistral Vibe dans votre espace de travail.
          </div>
          <div class="svc-url"><a class="svc-link" [href]="links.ai" target="_blank" rel="noopener">Mes IA ↗</a></div>
        </div>
      }
    </div>

    <div class="svc-actions">
      <button type="button" class="btn-primary" (click)="linkWorkspace()" [disabled]="busy()">
        {{ busy() ? 'Remise de la clé…' : 'Modal dans mon espace' }}
      </button>
      @if (notice(); as n) {
        <p [class]="n.tone === 'error' ? 'pj-error' : 'pj-hint'" [attr.role]="n.tone === 'error' ? 'alert' : 'status'">
          {{ n.text }}
          @if (n.link === 'ai') { <a [href]="links.ai" target="_blank" rel="noopener">Ouvrir « Mes IA » ↗</a> }
        </p>
      }
      <app-ai-error [error]="aiError()" />
    </div>
  `,
})
export class ModalIaComponent implements OnInit {
  private http = inject(HttpClient);
  private kc = inject(KeycloakService);

  /** Adresse publique d'oauth-hub (pages « Mes clés », « Mes IA »). */
  @Input({ required: true }) oauthHubUrl = '';

  readonly app = LAB_WORKSPACE_AI_APP;
  links = { keys: '', ai: '' };

  loading = signal(true);
  readError = signal(false);
  keys = signal<KeyEntry[]>([]);
  ai = signal<AiEntry[]>([]);
  model = signal<string | null>(null);
  busy = signal(false);
  notice = signal<Notice | null>(null);
  /** Refus `not_ready` / `budget` d'oauth-hub, rendu par le composant commun (texte et lien selon l'état). */
  aiError = signal<HubAiError | null>(null);

  ngOnInit(): void {
    this.links = hubLinks(this.oauthHubUrl, this.app);
    this.load();
  }

  cost(k: KeyEntry): string | null { return costLabel(k); }

  stateLabel(): string {
    const entry = this.ai().find(e => e.app === this.app);
    if (!entry) return 'définition pas encore enregistrée';
    const a = entry.activation;
    if (!a) return 'non activée';
    const label: Record<string, string> = {
      ready: 'prête', building: 'en construction', error: 'en erreur', outdated: 'à mettre à jour', stopping: 'en arrêt',
    };
    return (label[a.state] ?? a.state) + (a.outdated && a.state !== 'outdated' ? ' (à mettre à jour)' : '');
  }

  async load(): Promise<void> {
    const hub = oauthHubApiUrl();
    this.loading.set(true);
    this.readError.set(false);
    if (!hub) { this.loading.set(false); this.readError.set(true); return; }
    try {
      const [keys, ai] = await Promise.all([
        firstValueFrom(this.http.get<unknown>(`${hub}/api/keys/`)),
        firstValueFrom(this.http.get<unknown>(`${hub}/api/ai/`)),
      ]);
      this.keys.set(readKeys(keys));
      const entries = readAi(ai);
      this.ai.set(entries);
      this.model.set(workspaceModel(entries, this.app));
    } catch {
      this.readError.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  async linkWorkspace(): Promise<void> {
    if (this.busy()) return;
    const hub = oauthHubApiUrl();
    const uid = this.kc.username;
    if (!UID_RE.test(uid)) { this.notice.set({ tone: 'error', text: MESSAGES.badUid }); return; }
    if (!hub) { this.notice.set({ tone: 'error', text: MESSAGES.keyFailed }); return; }
    this.busy.set(true);
    this.notice.set(null);
    this.aiError.set(null);
    try {
      // 1. L'espace est-il ouvert dans ce navigateur, et déjà relié ? Avant toute demande de clé.
      const url = workspaceModalUrl(uid);
      const probe = await this.call(url, { method: 'GET' });
      const ws = probe ? readWorkspace(probe.status, await jsonOf(probe)) : { kind: 'unreachable' as const };
      if (ws.kind === 'unreachable') { this.notice.set({ tone: 'error', text: MESSAGES.noWorkspace }); return; }
      if (ws.kind === 'set') { this.notice.set({ tone: 'info', text: MESSAGES.alreadySet }); return; }

      // 2. Modèle (définition connue d'oauth-hub), puis la clé, avec le jeton de l'utilisateur.
      if (!this.model()) await this.load();
      const model = this.model();
      if (!model) { this.notice.set({ tone: 'error', text: MESSAGES.noModel, link: 'ai' }); return; }
      const res = await this.post(`${hub}/api/ai/${this.app}/key`);
      const out = readKeyResponse(res.status, res.body);
      const refused = hubAiError(out, this.app);
      if (refused) { this.aiError.set(refused); void this.load(); return; }
      if (out.kind === 'forbidden') { this.notice.set({ tone: 'error', text: MESSAGES.forbidden }); return; }
      if (out.kind !== 'ok') { this.notice.set({ tone: 'error', text: MESSAGES.keyFailed }); return; }

      // 3. Remise à l'espace, même origine, SANS Authorization. Le secret ne sort pas de ce bloc.
      let body = handoffBody(out.key, model);
      if (!body) { this.notice.set({ tone: 'error', text: MESSAGES.badKey }); return; }
      const sent = await this.call(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      body = null;
      const handed = sent ? readHandoff(sent.status, await jsonOf(sent)) : { kind: 'failed' as const };
      if (handed.kind === 'linked') { this.notice.set({ tone: 'ok', text: MESSAGES.linked }); void this.load(); return; }
      if (handed.kind === 'already') { this.notice.set({ tone: 'info', text: MESSAGES.alreadySet }); return; }

      // 4. Remise échouée : la clé remise à moitié meurt.
      const rot = await this.post(`${hub}/api/ai/${this.app}/rotate`);
      this.notice.set(rot.status === 200
        ? { tone: 'error', text: MESSAGES.handoffFailed }
        : { tone: 'error', text: MESSAGES.rotateFailed, link: 'ai' });
    } finally {
      this.busy.set(false);
    }
  }

  /** `POST` vers oauth-hub par `HttpClient` (l'intercepteur joint le jeton : chemin exact). */
  private async post(url: string): Promise<{ status: number; body: unknown }> {
    try {
      const r = await firstValueFrom(this.http.post<unknown>(url, null, { observe: 'response' }));
      return { status: r.status, body: r.body };
    } catch (err) {
      if (err instanceof HttpErrorResponse) return { status: err.status, body: err.error };
      return { status: 0, body: null };
    }
  }

  /** `fetch` même origine vers l'espace : sans `Authorization`, sans suivre de redirection. */
  private async call(url: string, init: RequestInit): Promise<Response | null> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), REQ_TIMEOUT_MS);
    try {
      return await fetch(url, { ...init, credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal: ctl.signal });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

async function jsonOf(r: Response): Promise<unknown> {
  try { return await r.json(); } catch { return null; }
}
