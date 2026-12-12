import { Routes } from '@angular/router';
import { adminGuard, labGuard } from './core/auth.guard';
import { RELAIS_REDIRECT } from './core/auto.view';

export const routes: Routes = [
  // ── Les trois pages de tout le monde (admins et developers) ─────────────────
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () =>
      import('./pages/accueil/accueil.component').then(m => m.AccueilComponent),
    canActivate: [labGuard],
  },
  {
    path: 'services',
    loadComponent: () =>
      import('./pages/services/services.component').then(m => m.ServicesComponent),
    canActivate: [labGuard],
  },
  {
    path: 'projets',
    pathMatch: 'full',
    loadComponent: () =>
      import('./pages/projets/mes-projets.component').then(m => m.MesProjetsComponent),
    canActivate: [labGuard],
  },
  {
    // Page d'un projet : ouverte aux développeurs. C'est le MOTEUR qui vérifie
    // que le projet appartient à l'appelant — ce backend n'est pas sollicité.
    path: 'projets/:app',
    loadComponent: () =>
      import('./pages/projets/projet.component').then(m => m.ProjetComponent),
    canActivate: [labGuard],
  },
  {
    // Chantier claude-code-app-builder (I4) : ouverte par App Builder, « Concevoir avec Claude
    // Code ». EXCEPTION VOULUE : pas d'`adminGuard` — la porte habituelle (`labGuard`) seulement ;
    // c'est le MOTEUR qui décide (dev inscrit, pour lui-même). Ne pas confondre avec l'ancienne
    // `conception` ci-dessous (redirection vers Projets).
    path: 'concevoir/:spec_id',
    loadComponent: () =>
      import('./pages/concevoir/concevoir.component').then(m => m.ConcevoirComponent),
    canActivate: [labGuard],
  },
  {
    // Sans numéro : la même page, qui l'affiche comme invalide (message fixe, aucun appel).
    path: 'concevoir',
    pathMatch: 'full',
    loadComponent: () =>
      import('./pages/concevoir/concevoir.component').then(m => m.ConcevoirComponent),
    canActivate: [labGuard],
  },
  // ── Anciennes routes (v10) : pages fusionnées. Une redirection ne donne aucun droit :
  //    la garde de la page d'arrivée s'applique, et le contenu d'admin y reste conditionné
  //    au groupe `admins` (bloc de conception, cartes d'administration).
  { path: 'outils', pathMatch: 'full', redirectTo: 'services' },
  { path: 'conception', pathMatch: 'full', redirectTo: 'projets' },
  // La page « Code » de lab-admin (route Angular) est supprimée : ses commandes décrivaient un
  // lab qui n'existe plus. Ne pas confondre avec le service /code du lab (code-server), intact,
  // dont le lien est sur Services (« Éditeur du lab », admins).
  { path: 'code', pathMatch: 'full', redirectTo: 'services' },
  // « Apps du lab » est fondue dans Projets (ports et vitrine y sont, pour les admins) ; « Debug »
  // a disparu : les tests de cloisonnement sont lancés et gardés par le moteur, et lus sur Projets.
  { path: 'apps-hebergees', pathMatch: 'full', redirectTo: 'projets' },
  { path: 'debug', pathMatch: 'full', redirectTo: 'projets' },
  // ── Administration : tout ce qui suit est réservé au groupe `admins` ────────
  {
    path: 'nouvel-utilisateur',
    loadComponent: () =>
      import('./pages/nouvel-utilisateur/nouvel-utilisateur.component').then(m => m.NouvelUtilisateurComponent),
    canActivate: [adminGuard],
  },
  {
    // Chantier « modules » (I4) : la garde est `adminGuard` ; le moteur ne répond qu'au
    // SUPERUTILISATEUR (D8) et la page affiche son refus aux autres admins.
    path: 'modules',
    loadComponent: () =>
      import('./pages/modules/modules.component').then(m => m.ModulesComponent),
    canActivate: [adminGuard],
  },
  {
    // Chantier « automatisation-ui » (I6 v3) : onglets « Tâches planifiées », « Développeur IA » et
    // « Prompts » (`?onglet=planifiees|relais|prompts`, `nuits` = alias). Gardes
    // `labGuard` + `adminGuard` ; les routes du moteur (`/auto…`, délégations, relais) ne
    // répondent qu'au SUPERUTILISATEUR, et la page affiche leur refus aux autres admins.
    path: 'automatisation',
    loadComponent: () =>
      import('./pages/automatisation/automatisation.component').then(m => m.AutomatisationComponent),
    canActivate: [labGuard, adminGuard],
  },
  // L'ancienne page « Relais » (chantier « relais », I10) est l'onglet « Relais » d'Automatisation.
  { path: 'relais', pathMatch: 'full', redirectTo: RELAIS_REDIRECT },
  {
    path: 'forbidden',
    loadComponent: () =>
      import('./pages/forbidden/forbidden.component').then(m => m.ForbiddenComponent),
  },
  { path: '**', redirectTo: '' },
];
