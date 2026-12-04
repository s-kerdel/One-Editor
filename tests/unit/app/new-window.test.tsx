// @vitest-environment happy-dom
// Multiple windows, renderer side: file URLs carry the window's key, every in-app folder open asks main
// first (plain = 'here' mode: switch this window; Shift = 'new' mode; only the answer 'here' opens in place),
// and "Window: New window" (Mod-Shift-n) exists only with main's support.
// No key (a main without windows support, browser mode) = everything as before.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { app } from '../../../src/renderer/app/app';
import { connectBackend, fileUrl } from '../../../src/renderer/platform';
import { openWorkspace, pageReload } from '../../../src/renderer/app/doc-save';
import { autosaveTimers, persistSession, restoreSession } from '../../../src/renderer/app/documents';
import { getCommand } from '../../../src/renderer/app/commands';
import { installShell } from '../../../src/renderer/app/shell';
import { Welcome } from '../../../src/renderer/app/Welcome';
import { ContextMenuHost, DialogHost, openWorkspaceMenu, rowMenu } from '../../../src/renderer/app/Popups';
import * as ui from '../../../src/renderer/app/ui';
import { appKeyWinsInTerminal } from '../../../src/renderer/terminal/keys';
import type { BackendApi } from '../../../src/shared/api';

const WS = { root: '/home/u/b', name: 'b' };
const setBackend = (b: Partial<BackendApi> & Record<string, unknown>) => ((app as any).backend = b);
const win = window as unknown as { secEditBridge?: unknown };

function bridge<T extends Record<string, unknown>>(extra: T) {
  return { os: 'linux', invoke: vi.fn(), on: vi.fn(() => () => {}), getPathForFile: vi.fn(), setZoom: vi.fn(), toggleDevTools: vi.fn(), ready: vi.fn(), approveClose: vi.fn(), ...extra };
}

describe('fileUrl', () => {
  it('desktop without a key: the URL as before', () => {
    expect(fileUrl({ kind: 'electron' } as BackendApi, '/w', 'img/a b#1.png')).toBe('app://sec-edit/__ws/img/a%20b%231.png');
  });

  it('desktop with a key: app://sec-edit/__ws/<key>/<rel…>, the key encoded as one segment', () => {
    expect(fileUrl({ kind: 'electron', wsKey: 'k1' } as BackendApi, '/w', 'img/a b.png')).toBe('app://sec-edit/__ws/k1/img/a%20b.png');
    expect(fileUrl({ kind: 'electron', wsKey: 'a/b?' } as BackendApi, '/w', '\\x.png')).toBe('app://sec-edit/__ws/a%2Fb%3F/x.png');
  });
});

describe('the preload bridge', () => {
  afterEach(() => void delete win.secEditBridge);

  it('with a key: wsKey, newWindow and openFolderWindow reach main', async () => {
    const b = bridge({ wsKey: 'k1', newWindow: vi.fn(async () => undefined), openFolderWindow: vi.fn(async () => 'new') });
    win.secEditBridge = b;
    const api = await connectBackend();
    expect(api.wsKey).toBe('k1');
    await api.newWindow!();
    expect(b.newWindow).toHaveBeenCalledOnce();
    expect(await api.openFolderWindow!('/home/u/c')).toBe('new');
    expect(b.openFolderWindow).toHaveBeenCalledWith('/home/u/c', undefined); // the preload makes it 'here'
    await api.openFolderWindow!('/home/u/c', 'new');
    expect(b.openFolderWindow).toHaveBeenLastCalledWith('/home/u/c', 'new');
  });

  it('without a key (a main without windows support): none of them, so the app stays one window', async () => {
    win.secEditBridge = bridge({ wsKey: '', newWindow: vi.fn(), openFolderWindow: vi.fn() });
    const api = await connectBackend();
    expect(api.wsKey).toBeUndefined();
    expect(api.newWindow).toBeUndefined();
    expect(api.openFolderWindow).toBeUndefined();
  });
});

describe('openWorkspace asks main where the folder opens', () => {
  let backend: Record<string, ReturnType<typeof vi.fn>>;
  let reload: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    app.workspace.value = { root: '/home/u/a', name: 'a' } as any;
    app.tabs.value = [];
    backend = {
      openWorkspace: vi.fn(async () => WS),
      listTree: vi.fn(async () => ({ name: 'b', path: '', kind: 'dir', children: [] })),
      getSession: vi.fn(async () => null),
      recentWorkspaces: vi.fn(async () => []),
      saveSession: vi.fn(async () => {}),
    };
    reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
  });
  afterEach(() => reload.mockRestore());

  it("plain: asks in 'here' mode; the answer 'here' switches this window: main opens it, then a fresh page", async () => {
    setBackend({ kind: 'electron', ...backend, openFolderWindow: vi.fn(async () => 'here' as const) });
    await openWorkspace('/home/u/b');
    expect(app.backend.openFolderWindow).toHaveBeenCalledWith('/home/u/b', 'here');
    expect(backend.openWorkspace).toHaveBeenCalledWith('/home/u/b');
    // No in-place reset: the page reloads, so nothing the old folder's notes ran keeps running (audit M4).
    expect(reload).toHaveBeenCalledOnce();
    expect(reload.mock.invocationCallOrder[0]).toBeGreaterThan(backend.openWorkspace.mock.invocationCallOrder[0]);
    expect(app.workspace.value?.root).toBe('/home/u/a');
  });

  it('before the reload nothing of the old folder can land in the new one; its pending session save goes to the old folder first', async () => {
    setBackend({ kind: 'web', ...backend });
    await restoreSession({ openTabs: [], activeTab: null });
    persistSession(); // a debounced save is pending
    const timer = setTimeout(() => {}, 60_000);
    autosaveTimers.set('n.md', timer);
    app.docs.set('n.md', { path: 'n.md', dirty: { value: true } } as any); // kept unsaved ("Don't save")
    await openWorkspace('/home/u/b');
    expect(backend.saveSession).toHaveBeenCalledOnce();
    expect(backend.saveSession.mock.invocationCallOrder[0]).toBeLessThan(backend.openWorkspace.mock.invocationCallOrder[0]);
    expect(autosaveTimers.size).toBe(0);
    expect(app.docs.size).toBe(0); // browser mode's unload handler saves dirty docs: there are none
    persistSession();
    await new Promise((r) => setTimeout(r, 300));
    expect(backend.saveSession).toHaveBeenCalledOnce(); // this page saves no session into the new folder
    clearTimeout(timer);
  });

  it('a refused open keeps this page and its session saves', async () => {
    setBackend({ kind: 'web', ...backend, openWorkspace: vi.fn(async () => Promise.reject(new Error('EACCES'))) });
    await restoreSession({ openTabs: [], activeTab: null });
    await expect(openWorkspace('/home/u/b')).rejects.toThrow('EACCES');
    expect(reload).not.toHaveBeenCalled();
    persistSession();
    await new Promise((r) => setTimeout(r, 300));
    expect(backend.saveSession).toHaveBeenCalled();
  });

  it("Shift (newWindow): asks in 'new' mode", async () => {
    setBackend({ kind: 'electron', ...backend, openFolderWindow: vi.fn(async () => 'new' as const) });
    await openWorkspace('/home/u/b', { newWindow: true });
    expect(app.backend.openFolderWindow).toHaveBeenCalledWith('/home/u/b', 'new');
    expect(backend.openWorkspace).not.toHaveBeenCalled();
  });

  it.each(['focused', 'new'] as const)("'%s': another window shows it, this one keeps its folder", async (answer) => {
    setBackend({ kind: 'electron', ...backend, openFolderWindow: vi.fn(async () => answer) });
    await openWorkspace('/home/u/b');
    expect(backend.openWorkspace).not.toHaveBeenCalled();
    expect(app.workspace.value?.root).toBe('/home/u/a');
  });

  it('a refusal from main is thrown (the callers toast it); nothing opens', async () => {
    setBackend({ kind: 'electron', ...backend, openFolderWindow: vi.fn(async () => Promise.reject(new Error('EACCES'))) });
    await expect(openWorkspace('/home/u/b')).rejects.toThrow('EACCES');
    expect(backend.openWorkspace).not.toHaveBeenCalled();
  });

  it('no openFolderWindow (browser mode, older main): in this page’s tab, also through a fresh page', async () => {
    setBackend({ kind: 'web', ...backend });
    await openWorkspace('/home/u/b');
    expect(backend.openWorkspace).toHaveBeenCalledWith('/home/u/b');
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('folder switcher: plain switches this window, Shift (click or Enter) opens a new one', () => {
  it('the recent entries pass Shift on to main and say so in their tooltip', async () => {
    const openFolderWindow = vi.fn(async () => 'focused' as const); // nothing else runs here
    setBackend({ kind: 'electron', os: 'linux', openFolderWindow });
    app.workspace.value = { root: '/home/u/a', name: 'a' } as any;
    ui.recentFolders.value = ['/home/u/a', '/home/u/b'];
    const anchor = document.body.appendChild(document.createElement('button'));
    const host = document.body.appendChild(document.createElement('div'));
    act(() => render(<ContextMenuHost />, host));
    const entry = () => [...host.querySelectorAll<HTMLButtonElement>('.se-menu-item')].find((b) => b.querySelector('.se-menu-label')?.textContent === 'b')!;
    const show = () => act(() => openWorkspaceMenu(anchor));

    show();
    expect(entry().title).toBe('Shift+click: open in a new window');
    act(() => void entry().dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
    await vi.waitFor(() => expect(openFolderWindow).toHaveBeenLastCalledWith('/home/u/b', 'new'));

    show();
    act(() => void entry().dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await vi.waitFor(() => expect(openFolderWindow).toHaveBeenLastCalledWith('/home/u/b', 'here'));

    // Keyboard: ↓ ↓ (Open folder…, then the entry) and Shift+Enter.
    show();
    const menu = host.querySelector<HTMLElement>('.se-menu')!;
    for (const key of ['ArrowDown', 'ArrowDown']) act(() => void menu.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    act(() => void menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true })));
    await vi.waitFor(() => expect(openFolderWindow).toHaveBeenCalledTimes(3));
    expect(openFolderWindow).toHaveBeenLastCalledWith('/home/u/b', 'new');
    act(() => render(null, host));
    host.remove();
    anchor.remove();
  });

  it('browser mode (no windows): no tooltip, a plain in-place switch', () => {
    setBackend({ kind: 'web', os: 'linux' });
    app.workspace.value = { root: '/home/u/a', name: 'a' } as any;
    ui.recentFolders.value = ['/home/u/b'];
    const anchor = document.body.appendChild(document.createElement('button'));
    const host = document.body.appendChild(document.createElement('div'));
    act(() => render(<ContextMenuHost />, host));
    act(() => openWorkspaceMenu(anchor));
    const entry = [...host.querySelectorAll<HTMLButtonElement>('.se-menu-item')].find((b) => b.querySelector('.se-menu-label')?.textContent === 'b')!;
    expect(entry.title).toBe('');
    act(() => render(null, host));
    host.remove();
    anchor.remove();
  });
});

describe('“Open parent folder as project” asks where it opens', () => {
  const menuEntry = (host: HTMLElement, label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('.se-menu-item')].find((b) => b.querySelector('.se-menu-label')?.textContent === label)!;

  const setup = (backend: Record<string, unknown>) => {
    setBackend({ kind: 'electron', os: 'linux', ...backend });
    app.workspace.value = { root: '/home/u/notes/sub', name: 'sub' } as any;
    const host = document.body.appendChild(document.createElement('div'));
    act(() => render(<><ContextMenuHost /><DialogHost /></>, host));
    act(() => void (ui.contextMenu.value = { x: 0, y: 0, items: rowMenu(null) }));
    return host;
  };
  const dialogButton = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.se-dialog-buttons .se-btn')].find((b) => b.textContent === label)!;

  afterEach(() => {
    ui.contextMenu.value = null;
    ui.dialog.value = null;
    document.body.innerHTML = '';
  });

  it('plain click: the question, and "Open in a new window" asks main in \'new\' mode', async () => {
    const openFolderWindow = vi.fn(async () => 'new' as const);
    const host = setup({ openFolderWindow });
    act(() => void menuEntry(host, 'Open parent folder as project').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await vi.waitFor(() => expect(ui.dialog.value).not.toBeNull());
    expect(ui.dialog.value?.buttons.map((b) => b.label)).toEqual(['Cancel', 'Replace this window', 'Open in a new window']);
    expect(openFolderWindow).not.toHaveBeenCalled();
    act(() => void dialogButton('Open in a new window').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await vi.waitFor(() => expect(openFolderWindow).toHaveBeenCalledWith('/home/u/notes', 'new'));
    act(() => render(null, host));
  });

  it('"Replace this window" switches this one', async () => {
    const openFolderWindow = vi.fn(async () => 'here' as const);
    const host = setup({ openFolderWindow });
    act(() => void menuEntry(host, 'Open parent folder as project').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await vi.waitFor(() => expect(ui.dialog.value).not.toBeNull());
    act(() => void dialogButton('Replace this window').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await vi.waitFor(() => expect(openFolderWindow).toHaveBeenCalledWith('/home/u/notes', 'here'));
    act(() => render(null, host));
  });

  it('Cancel or Esc leaves this window alone', async () => {
    const openFolderWindow = vi.fn(async () => 'here' as const);
    const host = setup({ openFolderWindow });
    act(() => void menuEntry(host, 'Open parent folder as project').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await vi.waitFor(() => expect(ui.dialog.value).not.toBeNull());
    act(() => void dialogButton('Cancel').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await vi.waitFor(() => expect(ui.dialog.value).toBeNull());
    await vi.waitFor(() => expect(openFolderWindow).not.toHaveBeenCalled());
    act(() => render(null, host));
  });

  it('Shift skips the question and opens a new window; browser mode never asks', async () => {
    const openFolderWindow = vi.fn(async () => 'new' as const);
    const host = setup({ openFolderWindow });
    act(() => void menuEntry(host, 'Open parent folder as project').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
    await vi.waitFor(() => expect(openFolderWindow).toHaveBeenCalledWith('/home/u/notes', 'new'));
    expect(ui.dialog.value).toBeNull();
    act(() => render(null, host));

    const web = setup({}); // no openFolderWindow: nothing to ask about
    act(() => void menuEntry(web, 'Open parent folder as project').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await vi.waitFor(() => expect(ui.dialog.value).toBeNull());
    act(() => render(null, web));
  });
});

describe('Window: New window (Mod-Shift-n)', () => {
  const shell = (extra: Record<string, unknown>) => {
    setBackend({ kind: 'electron', os: 'linux', onOpenRequest: () => () => {}, ...extra });
    installShell();
  };
  const welcomeText = () => {
    const host = document.createElement('div');
    act(() => render(<Welcome />, host));
    const text = host.textContent ?? '';
    act(() => render(null, host));
    return text;
  };

  it('without newWindow: no command, no start-screen row', () => {
    app.workspace.value = null;
    shell({});
    expect(getCommand('window.new')).toBeUndefined();
    expect(welcomeText()).toContain('New note');
    expect(welcomeText()).not.toContain('New window');
  });

  it('with newWindow: the command runs it; the start screen lists it right after "New note"; it beats a focused terminal', async () => {
    app.workspace.value = null;
    const newWindow = vi.fn(async () => undefined);
    shell({ newWindow });
    const cmd = getCommand('window.new')!;
    expect(cmd).toMatchObject({ title: 'Window: New window', keys: ['Mod-Shift-n'] });
    expect(cmd.when).toBeUndefined(); // also without a folder (the start screen)
    await cmd.run();
    expect(newWindow).toHaveBeenCalledOnce();
    expect(welcomeText()).toMatch(/New note.*New window/);
    expect(appKeyWinsInTerminal('Mod-Shift-n', 'win32')).toBe(true);
    expect(appKeyWinsInTerminal('Mod-Shift-n', 'linux')).toBe(true);
  });
});
