import { Routes } from '@angular/router';
import { Home } from './features/home/home';

export const routes: Routes = [
  {
    path: '',
    component: Home,
  },
  {
    path: 'library',
    loadComponent: () =>
      import('./features/library/library').then((m) => m.Library),
  },
  {
    path: 'player',
    loadComponent: () =>
      import('./features/player/player').then((m) => m.Player),
  },
  {
    path: 'theme',
    loadComponent: () =>
      import('./features/theme/theme').then((m) => m.Theme),
  },
  {
    path: 'manual',
    loadComponent: () =>
      import('./features/manual/manual').then((m) => m.Manual),
  },
  {
    path: '**',
    redirectTo: '',
  },
];