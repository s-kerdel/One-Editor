// Startup side of {{variables}}, kept tiny (startup budget): the status-bar slot for the environment /
// target pills, the Targets panel's sidebar entry and the Switch target key. Components and code arrive
// with the lazy variables chunk.
import { signal } from '@preact/signals';
import type { ComponentType } from 'preact';
import { app } from '../app/app';
import { registerCommand } from '../app/commands';
import { addIcons } from '../app/icons';
import { holdKeys, lazyComponent } from '../app/lazy';

export const varsStatus = signal<ComponentType | null>(null);

export function installVariablesLazy(): void {
  // ./index, not ./cm: a dynamic import of ./cm would split it out of the editor chunk.
  const load = () => import('./index').then((m) => m.ready());
  // Also the target pill's glyph (./ui).
  addIcons({ crosshair: 'M12 4a8 8 0 1 0 .01 0|M12 2v5m0 10v5M2 12h5m10 0h5' });
  app.registerPanel({ id: 'targets', title: 'Targets', icon: 'crosshair', order: 22, component: lazyComponent(() => load().then((m) => m.TargetsPanel)) });
  // Same id / title / key as ./index, which replaces it when the chunk loads. Keys typed while it loads are held for the picker.
  registerCommand({ id: 'variables.switchTarget', title: 'Switch target…', category: 'Variables', keys: ['Mod-Shift-e'], run: () => holdKeys(load().then((m) => m.switchTarget())) });
}
