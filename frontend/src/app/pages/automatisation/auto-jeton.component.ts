import { Component, ElementRef, Input, ViewChild, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { EngineService } from '../../core/engine.service';
import { AutoJetonCible } from '../../core/engine.client';
import { depositToken } from '../../core/auto.view';
import { DATE_FORMAT } from '../../core/format';
import { AutoStore } from './auto.store';

let nextId = 0;

/**
 * Dépôt du jeton Claude des tâches planifiées ou du développeur IA (relais) (`PUT /auto/jetons/<cible>`, I5) — ÉCRITURE SEULE :
 * le jeton n'est lu qu'au clic, dans le champ, qui est vidé avant l'appel ; il n'est gardé dans
 * aucun signal et n'est jamais réaffiché. Seuls « présent » et la date de dépôt sont montrés.
 */
@Component({
  selector: 'app-auto-jeton',
  standalone: true,
  imports: [DatePipe],
  template: `
    <form class="pj-form" (submit)="$event.preventDefault(); send()" [attr.data-testid]="'auto-jeton-' + cible">
      <h3>{{ title }}</h3>
      @if (jeton(); as j) {
        <p class="pj-hint">
          @if (j.present) {
            <span class="pj-badge pj-ok">déposé</span>
            @if (j.depose_le) { le {{ j.depose_le | date: dateFormat }} }
          } @else {
            <span class="pj-badge pj-ko">absent</span>
          }
        </p>
      }
      <p class="pj-hint">Obtenu par <code>claude setup-token</code> sur votre poste. Il est enregistré sur le serveur et ne sera plus jamais affiché ; en déposer un nouveau remplace l'ancien.</p>
      <div class="pj-row aj-row">
        <label class="pj-fld">
          <span [id]="labelId">Nouveau jeton</span>
          <input type="password" #tok autocomplete="off" spellcheck="false" [attr.aria-labelledby]="labelId"
                 (input)="filled.set(tok.value.trim() !== '')">
        </label>
        <button type="submit" class="btn-primary" [disabled]="busy() || !filled()">{{ busy() ? 'Envoi…' : 'Enregistrer' }}</button>
      </div>
      @if (message()) { <p class="pj-success" role="status">{{ message() }}</p> }
      @if (error()) { <p class="pj-error" role="alert">{{ error() }}</p> }
    </form>
  `,
  styles: [`.aj-row { align-items: flex-end; } @media (max-width: 899px) { .aj-row > .btn-primary { width: 100%; } }`],
})
export class AutoJetonComponent {
  private engine = inject(EngineService);
  private store = inject(AutoStore);
  @Input({ required: true }) cible!: AutoJetonCible;
  @Input() title = 'Jeton Claude';
  @ViewChild('tok') private tok?: ElementRef<HTMLInputElement>;

  readonly dateFormat = DATE_FORMAT;
  readonly labelId = `aj-${nextId++}`;
  readonly jeton = computed(() => this.store.state()?.jetons[this.cible] ?? null);
  readonly filled = signal(false);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly error = signal('');

  send(): void {
    const input = this.tok?.nativeElement;
    if (!input || this.busy()) return;
    const raw = input.value;
    input.value = '';          // vidé AVANT l'appel : rien ne reste dans la page
    this.filled.set(false);
    this.busy.set(true);
    this.message.set('');
    this.error.set('');
    depositToken(this.engine, this.cible, raw).subscribe(r => {
      this.busy.set(false);
      if (r.ok) {
        this.store.setJeton(this.cible, r.jeton);
        this.message.set('Jeton enregistré. Lancez « Vérifier » pour contrôler qu\'il est accepté.');
      } else {
        this.error.set(r.error);
      }
    });
  }
}
