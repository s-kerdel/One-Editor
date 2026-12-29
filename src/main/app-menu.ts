// macOS application menu. Electron's default menu has View → Reload / Force Reload (CmdOrCtrl+R,
// CmdOrCtrl+Shift+R): a window reload kills every terminal's shell, and in a terminal Ctrl+R is readline's
// reverse-i-search. So we set our own menu: the same roles minus the reload accelerators (dev builds keep
// Reload as a plain menu item without a key). Windows/Linux have no menu at all (main.ts).
// Pure (no electron import): tests/unit/platform/app-menu.test.ts.
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron';

/** Folders shown in File → Open Recent (the start screen shows 7). */
export const MENU_RECENTS = 10;

/** A folder as a menu label: "~" for the home folder; a lone "&" would be dropped as a mnemonic. */
const folderLabel = (abs: string, home: string) => (home && (abs === home || abs.startsWith(`${home}/`)) ? `~${abs.slice(home.length)}` : abs).replace(/&/g, '&&');

export interface AppMenuOptions {
  name: string;
  dev: boolean;
  newWindow: (from: BrowserWindow | undefined) => void;
  /** Recent folders, newest first. */
  recent: string[];
  home: string;
  /** `newWindow`: Shift held on the menu item. */
  openRecent: (folder: string, from: BrowserWindow | undefined, newWindow: boolean) => void;
}

export function appMenuTemplate(o: AppMenuOptions): MenuItemConstructorOptions[] {
  const view: MenuItemConstructorOptions[] = [{ role: 'toggleDevTools' }, { role: 'togglefullscreen' }];
  if (o.dev) {
    view.unshift({ label: 'Reload', click: (_i, w) => (w as BrowserWindow | undefined)?.webContents.reload() }, { label: 'Force Reload', click: (_i, w) => (w as BrowserWindow | undefined)?.webContents.reloadIgnoringCache() }, { type: 'separator' });
  }
  // A plain click switches the window in front, Shift+click opens a new one (the same rule as inside the app).
  const recent: MenuItemConstructorOptions = {
    label: 'Open Recent',
    enabled: o.recent.length > 0,
    submenu: o.recent.slice(0, MENU_RECENTS).map((abs) => ({ label: folderLabel(abs, o.home), click: (_i, w, e) => o.openRecent(abs, w as BrowserWindow | undefined, !!e.shiftKey) })),
  };
  // File = the default fileMenu role (Close) plus "New Window" and "Open Recent". New Window's key is shown, not registered: the renderer's
  // Mod-Shift-n command owns it (in the page and in a terminal alike).
  const file: MenuItemConstructorOptions[] = [{ label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', registerAccelerator: false, click: (_i, w) => o.newWindow(w as BrowserWindow | undefined) }, recent, { type: 'separator' }, { role: 'close' }];
  // The Window menu lists the open windows by itself.
  return [{ role: 'appMenu', label: o.name }, { label: 'File', submenu: file }, { role: 'editMenu' }, { label: 'View', submenu: view }, { role: 'windowMenu' }];
}

/** macOS Dock menu (right-click on the icon): the open windows are listed by macOS itself. */
export function dockMenuTemplate(o: { newWindow: () => void }): MenuItemConstructorOptions[] {
  return [{ label: 'New Window', click: () => o.newWindow() }];
}
