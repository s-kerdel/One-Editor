// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { minimalChange } from '../../../src/renderer/app/doc-save';

const apply = (a: string, c: { from: number; to: number; insert: string }) => a.slice(0, c.from) + c.insert + a.slice(c.to);

describe('minimalChange', () => {
  it('produces the smallest single edit (keeps cursor/scroll on external reloads)', () => {
    for (const [a, b] of [
      ['hello world', 'hello brave world'],
      ['abc', 'abc'],
      ['', 'new'],
      ['old', ''],
      ['aaaa', 'aaa'],
      ['line1\nline2\nline3', 'line1\nLINE2\nline3'],
    ]) {
      const c = minimalChange(a, b);
      expect(apply(a, c)).toBe(b);
    }
    expect(minimalChange('hello world', 'hello brave world')).toEqual({ from: 6, to: 6, insert: 'brave ' });
  });
});

// ---- scratch tabs: documents that live in memory only (ids `::scratch:/untitled-N.md`, @shared/external) ----
import { beforeEach, vi } from 'vitest';
import { DEFAULT_SETTINGS, type TreeNode } from '@shared/api';
import { isScratchPath, notInFolder } from '@shared/external';
import { app } from '../../../src/renderer/app/app';
import * as ui from '../../../src/renderer/app/ui';
import { autosaveTimers, closeTabs, markEditorReady, markSessionUnrestored, newScratch, noteEdited, openFile, restoreSession, save, saveAll, sessionSnapshot } from '../../../src/renderer/app/documents';
import { confirmUnsaved, scratchQuestion } from '../../../src/renderer/app/doc-save';
import { openNewFilePicker, saveScratchAsNow, tabMenu, writeScratch } from '../../../src/renderer/app/Popups';
import { findNode } from '../../../src/renderer/app/tree-model';

describe('scratch tab', () => {
  const calls: string[] = [];
  const file = (path: string): TreeNode => ({ name: path.split('/').pop()!, path, kind: 'file' });
  const answer = async (value: string) => {
    await vi.waitFor(() => expect(ui.dialog.value).not.toBeNull());
    const d = ui.dialog.value!;
    d.resolve({ value });
    return d;
  };
  /** A new scratch tab holding `text` (typed, as the editor reports it). */
  const scratch = async (text = '') => {
    await newScratch();
    const id = app.activePath.value!;
    if (text) noteEdited(id, text);
    return id;
  };

  beforeEach(() => {
    calls.length = 0;
    markEditorReady();
    markSessionUnrestored();
    for (const t of autosaveTimers.values()) clearTimeout(t);
    autosaveTimers.clear();
    app.docs.clear();
    app.tabs.value = [];
    app.activePath.value = null;
    ui.mru.value = [];
    ui.languageOverrides.value = {};
    ui.treeSelection.value = null;
    ui.dialog.value = null;
    app.settings.value = { ...DEFAULT_SETTINGS, autosave: true, autosaveDelayMs: 150 };
    app.workspace.value = { root: '/home/me/notes', name: 'notes', caseSensitive: true };
    app.tree.value = { name: 'notes', path: '', kind: 'dir', children: [{ name: 'notes', path: 'notes', kind: 'dir', children: [] }, file('a.md')] };
    app.backend = {
      kind: 'electron',
      os: 'linux',
      createFile: async (p: string, c = '') => (calls.push(`createFile ${p} ${JSON.stringify(c)}`), { mtime: 5 }),
      writeFile: async (p: string, c: string) => (calls.push(`writeFile ${p} ${JSON.stringify(c)}`), { mtime: 6 }),
      readFile: async (p: string) => (calls.push(`readFile ${p}`), { path: p, content: '', mtime: 1, eol: 'lf' }),
      saveSession: async () => {},
    } as never;
  });

  it('is created in memory as Markdown; empty it is not dirty and closes without a question or a backend call', async () => {
    const id = await scratch();
    expect(id).toMatch(/^::scratch:\/untitled-\d+\.md$/);
    expect(isScratchPath(id) && notInFolder(id)).toBe(true);
    expect(app.tabs.value.map((t) => t.path)).toEqual([id]);
    expect(ui.isMarkdownView(id)).toBe(true);
    expect(app.docs.get(id)!.dirty.value).toBe(false);
    expect(await scratch()).not.toBe(id); // every scratch has its own id
    await closeTabs(app.tabs.value.map((t) => t.path));
    expect(ui.dialog.value).toBeNull();
    expect(app.tabs.value).toEqual([]);
    expect(app.docs.size).toBe(0);
    expect(calls).toEqual([]);
  });

  it('is never autosaved or written by Save all; a closed one is not read from the backend', async () => {
    vi.useFakeTimers();
    try {
      const id = await scratch('draft');
      expect(app.docs.get(id)!.dirty.value).toBe(true);
      expect(autosaveTimers.has(id)).toBe(false);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await save(id, { auto: true })).toBe(false);
      expect(await saveAll()).toBe(true);
      noteEdited(id, ''); // emptied again: nothing to lose
      expect(app.docs.get(id)!.dirty.value).toBe(false);
      await closeTabs([id]);
      await openFile(id); // Go back to a closed scratch
      expect(app.tabs.value).toEqual([]);
      expect(calls).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is not in the session snapshot and is not restored', async () => {
    app.tabs.value = [{ path: 'a.md' }];
    ui.mru.value = ['a.md'];
    const id = await scratch('draft');
    ui.languageOverrides.value = { [id]: 'python', 'a.md': 'text' };
    const snap = sessionSnapshot();
    expect(snap.openTabs).toEqual(['a.md']);
    expect(snap.activeTab).toBe('a.md');
    expect(snap.languageOverrides).toEqual({ 'a.md': 'text' });
    expect(JSON.stringify(snap)).not.toContain('::scratch:');
    // Even a session that names one (hand-edited, another version) opens no tab for it.
    app.docs.clear();
    app.activePath.value = null;
    await restoreSession({ openTabs: [id, 'a.md'], activeTab: id });
    expect(app.tabs.value.map((t) => t.path)).toEqual(['a.md']);
    expect(app.activePath.value).toBe('a.md');
  });

  it('Save As turns it into a file of the folder: created (never overwritten), then saved; tab, doc and language follow', async () => {
    const id = await scratch('hello');
    ui.languageOverrides.value = { [id]: 'python' };
    // Refused before any backend call: outside the folder, absolute, a taken name, a folder that is not there.
    for (const bad of ['../x.md', '/etc/x.md', 'C:\\x.md', 'notes/../../x.md', 'a.md', 'nope/x.md']) expect(await writeScratch(id, bad), bad).toBeTypeOf('string');
    expect(calls).toEqual([]);
    expect(app.docs.has(id)).toBe(true);

    expect(await writeScratch(id, 'notes/idea')).toBe(null);
    expect(calls).toEqual(['createFile notes/idea.md ""', 'writeFile notes/idea.md "hello"']);
    expect(app.docs.has(id)).toBe(false);
    expect(app.tabs.value.map((t) => t.path)).toEqual(['notes/idea.md']);
    expect(app.activePath.value).toBe('notes/idea.md');
    const doc = app.docs.get('notes/idea.md')!;
    expect([doc.path, doc.saved, doc.dirty.value, doc.mtime]).toEqual(['notes/idea.md', 'hello', false, 6]);
    expect(ui.languageOverrides.value).toEqual({ 'notes/idea.md': 'python' });
    expect(findNode(app.tree.value, 'notes/idea.md')?.kind).toBe('file');
    expect(sessionSnapshot().openTabs).toEqual(['notes/idea.md']); // a normal file from here on
  });

  it('closing asks ONE question that counts the non-empty scratch tabs; Don’t save writes nothing, Cancel keeps them', async () => {
    expect(scratchQuestion(['untitled-1.md']).title).toBe('Save untitled-1.md?');
    expect(scratchQuestion(['a', 'b', 'c']).title).toBe('3 temporary files are not saved');

    const ids = [await scratch('one'), await scratch('two'), await scratch('three'), await scratch()]; // the 4th is empty
    // The window / the folder (every open doc): cancel.
    let closing = confirmUnsaved([...app.docs.keys()]);
    let d = await answer('cancel');
    expect(d.title).toBe('3 temporary files are not saved');
    expect(d.details).toHaveLength(3);
    expect(d.buttons.map((b) => b.label)).toEqual(['Cancel', 'Don’t save', 'Save…']);
    expect(await closing).toBe(false);
    // One tab: its own question; "Don't save" drops it.
    const tabClose = closeTabs([ids[0]]);
    d = await answer('discard');
    expect(d.title).toMatch(/^Save untitled-\d+\.md\?$/);
    await tabClose;
    expect(app.docs.has(ids[0])).toBe(false);
    // The rest, with autosave on: still asked (never saved silently), nothing written.
    closing = confirmUnsaved([...app.docs.keys()]);
    expect((await answer('discard')).title).toBe('2 temporary files are not saved');
    expect(await closing).toBe(true);
    expect(calls).toEqual([]);
  });

  it('its tab menu offers Save as…, nothing that needs a file', async () => {
    const id = await scratch('x');
    const labels = tabMenu(id).map((i) => i.label).filter(Boolean);
    expect(labels).toEqual(['Close', 'Close others', 'Close to the right', 'Close all', 'Save as…']);
  });

  describe('with an extension (right-click on the tab strip’s +)', () => {
    /** The project's files, as the picker counts extensions (app.files comes from the tree). */
    const withFiles = (...names: string[]) => {
      app.tree.value = { name: 'notes', path: '', kind: 'dir', children: [{ name: 'notes', path: 'notes', kind: 'dir', children: [] }, ...names.map(file)] };
    };
    it('the extension picks the file type; anything that is not a plain extension stays Markdown', async () => {
      await newScratch('.json');
      const json = app.activePath.value!;
      expect(json).toMatch(/^::scratch:\/untitled-\d+\.json$/);
      expect(ui.isMarkdownView(json)).toBe(false);
      expect(app.docs.get(json)!.dirty.value).toBe(false);
      for (const bad of ['', 'json', '.', '..', '.a/b', '../x', '.a b', '.\\x', `.${'x'.repeat(30)}`]) {
        await newScratch(bad);
        expect(app.activePath.value, JSON.stringify(bad)).toMatch(/^::scratch:\/untitled-\d+\.md$/);
      }
      expect(app.tabs.value.every((t) => isScratchPath(t.path))).toBe(true);
      expect(calls).toEqual([]); // memory only: still nothing created anywhere
    });

    it('Save As keeps the type: no extension typed → the scratch’s own; the suggestion starts from it', async () => {
      const id = await newScratch('.json').then(() => app.activePath.value!);
      noteEdited(id, '{}');
      const saving = saveScratchAsNow(id);
      await vi.waitFor(() => expect(ui.dialog.value).not.toBeNull());
      expect(ui.dialog.value!.input?.value).toMatch(/^untitled-\d+\.json$/);
      ui.dialog.value!.resolve({ value: 'ok', input: 'notes/data' });
      expect(await saving).toBe(true);
      expect(calls[0]).toBe('createFile notes/data.json ""');
      expect(app.tabs.value.map((t) => t.path)).toEqual(['notes/data.json']);
    });

    it('the picker (scratch) lists the project’s extensions first and opens a scratch of the chosen type, no file', async () => {
      withFiles('a.php', 'b.php', 'c.ts', 'n.md', 'o.md');
      openNewFilePicker('', null, true);
      const p = ui.picker.value!;
      expect(p.title).toBe('New scratch tab');
      expect(p.items.slice(0, 2).map((i) => i.label)).toEqual(['.php', '.ts']); // by count; notes never rank
      expect(p.items[0].detail).toBe('2 files in this project');
      expect(p.items.map((i) => i.label)).not.toContain('.md');
      await p.items.find((i) => i.label === '.json')!.run();
      await vi.waitFor(() => expect(app.activePath.value).toMatch(/^::scratch:\/untitled-\d+\.json$/));
      expect(calls).toEqual([]);
    });

    it('the same picker without `scratch` still creates a real file in the folder', async () => {
      withFiles('a.php');
      const opened: string[] = [];
      const real = app.openFile;
      app.openFile = (async (p: string) => void opened.push(p)) as never; // the window's own openFile is not wired in this test
      try {
        openNewFilePicker('notes', null);
        const p = ui.picker.value!;
        expect(p.title).toBe('New file');
        await p.items.find((i) => i.label === '.json')!.run();
        expect(calls[0]).toBe('createFile notes/untitled-1.json ""');
        expect(opened).toEqual(['notes/untitled-1.json']);
      } finally {
        app.openFile = real;
      }
    });
  });
});
