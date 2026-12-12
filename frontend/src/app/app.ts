import { Component, ElementRef, HostListener, inject, signal, ViewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { KeycloakService } from './core/keycloak.service';
import { ThemeService } from './core/theme.service';

interface NavItem {
  label: string;
  abbr: string;
  path: string;
  exact?: boolean;
  /** Page réservée au groupe `admins` (adminGuard sur sa route). */
  adminOnly?: boolean;
}

const MOBILE_CLOSE_ANIM_MS = 220;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, NgTemplateOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class AppComponent {
  protected kc = inject(KeycloakService);
  protected theme = inject(ThemeService);

  collapsed = signal(false);
  mobileOpen = signal(false);
  mobileClosing = signal(false);

  protected noop = (): void => {};
  protected closeMobileFn = (): void => this.closeMobile();

  private readonly allNavItems: NavItem[] = [
    // Les trois pages de tout le monde.
    { path: '/',                   label: 'Accueil',            abbr: 'Ac', exact: true },
    { path: '/services',            label: 'Services',           abbr: 'Se' },
    { path: '/projets',             label: 'Projets',            abbr: 'Pr' },
    // Administration (adminGuard sur chaque route).
    { path: '/nouvel-utilisateur',  label: 'Nouvel utilisateur', abbr: 'Nu', adminOnly: true },
    { path: '/modules',             label: 'Modules',            abbr: 'Mo', adminOnly: true },
    { path: '/automatisation',      label: 'Automatisation',     abbr: 'Au', adminOnly: true },
  ];

  /** Un non-admin ne voit aucun lien vers une page qui le refuserait. */
  get navItems(): NavItem[] {
    return this.kc.isAdmin ? this.allNavItems : this.allNavItems.filter(i => !i.adminOnly);
  }

  @ViewChild('closeBtn') private closeBtnRef?: ElementRef<HTMLButtonElement>;
  @ViewChild('burgerBtn') private burgerBtnRef?: ElementRef<HTMLButtonElement>;

  toggleCollapsed(): void {
    this.collapsed.update(v => !v);
  }

  openMobile(): void {
    this.mobileOpen.set(true);
    this.mobileClosing.set(false);
    document.body.style.overflow = 'hidden';
    setTimeout(() => this.closeBtnRef?.nativeElement.focus());
  }

  closeMobile(): void {
    if (!this.mobileOpen() || this.mobileClosing()) return;
    this.mobileClosing.set(true);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => {
      this.mobileOpen.set(false);
      this.mobileClosing.set(false);
      document.body.style.overflow = '';
      // Au tour suivant : .shell porte encore `inert` tant que le gabarit n'a pas été
      // rafraîchi, et un élément inerte ne peut pas recevoir le focus.
      setTimeout(() => this.burgerBtnRef?.nativeElement.focus());
    }, reduced ? 0 : MOBILE_CLOSE_ANIM_MS);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.mobileOpen()) this.closeMobile();
  }

  /** Passage à ≥ 900 px panneau ouvert (rotation d'une tablette) : le CSS le masque, mais .shell
   *  resterait inerte et le défilement bloqué — page figée. On le ferme, sans animation. */
  @HostListener('window:resize')
  onResize(): void {
    if (this.mobileOpen() && window.matchMedia('(min-width: 900px)').matches) {
      this.mobileOpen.set(false);
      this.mobileClosing.set(false);
      document.body.style.overflow = '';
    }
  }

  get username(): string {
    return this.kc.username || this.kc.email;
  }

  logout(): void {
    this.kc.logout();
  }
}

// Export pour Angular standalone
export { AppComponent as App };
