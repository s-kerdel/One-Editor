// Dialogs, context menus, Ctrl-Tab switcher, OS drag & drop target, toasts. All of these only appear
// after something happened, so the chunk loads on idle / first use, not at launch (Layout keeps the
// toasts' empty aria-live container in the first frame, so screen readers still announce them).
import { MAX_BINARY_BYTES } from '@shared/api';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { basename, dirname } from '@shared/paths';
import { app } from './app';
import * as ui from './ui';
import type { TreeNode } from '@shared/api';
import { addIcons, FileIcon, Icon } from './icons';
import './icon-pack'; // menu / toast icons the first screen doesn't draw (copy, refresh, check, info, …)
import './overlays.css'; // dialogs, picker
import './popups.css'; // tab switcher, drop overlay, toasts: not needed before this chunk
import { prettyKey } from './commands';
import { closeTabs, newScratch, openWorkspace, persistSession, refreshTree, save } from './documents';
import { SCRATCH_PREFIX, isScratchPath } from '@shared/external';
import { runCommand } from './commands';
import { updateSettings, currentWidth, WIDTHS } from './settings';
import { LANGUAGES, associatedLanguage, cleanAssociations, languageById, languageForPath } from '@shared/languages';
import { describePattern, patternForName } from '@shared/associations';

// Icons only this lazily loaded chunk draws (see addIcons).
addIcons({ history: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8|M3 3v5h5|M12 7v5l4 2', trash: 'M3 6h18|M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6|M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2|M10 11v6|M14 11v6', rename: 'M12 20h9|M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z', reveal: 'M15 3h6v6|M10 14 21 3|M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6', exportPdf: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z|M14 3v5h5|M12 11v6|m9 14 3 3 3-3', arrowUp: 'M12 19V5|m5 12 7-7 7 7' });
import { absolutePath, copyText, currentFolder, deletePaths, duplicate, errText, exists, expandTo, newFile, uniqueName, newNote, revealInOs, revealInTree, revealLabel, setTree, startCreate, newNamedFile } from './fileops';
import { moveNode, topExtensions, trashName, validateName } from './file-rules';
import { RpcError } from '../platform';
import { extname, join, stem } from '@shared/paths';
import { filesUnder, findNode, insertNode, removeNode } from './tree-model';
import { OPEN_MAX, openPaths, topLevel } from './tree-select';
import { discardDoc } from './documents';
import { renameDocs } from './doc-save';
import { batch } from '@preact/signals';
import { collapseAll } from './FileTree';
import { closeAll } from './Tabs';
import { gitUi } from '../git/install';

// Bookmarks: the panel's chunk (with its store) loads with this one: menu items, rename following, the list.
let bm: typeof import('../bookmarks/Panel') | null = null;
const bmLoad = import('../bookmarks/Panel').then((m) => (bm = m));

import { installSettingsSync } from './settings-sync';

// Settings written by another sec-edit process (desktop ↔ browser mode) apply live: wired here, not at startup.
installSettingsSync();

// Desktop "Start web server" (palette commands, status-bar pill) and the corner's MCP icon (same chunk): it
// follows this idle-loaded one, so the startup bundle carries none of it. The browser build has no bridge and never fetches it.
const desktop = (globalThis as { secEditBridge?: { webServer?: unknown; mcp?: unknown } }).secEditBridge;
if (desktop?.webServer || desktop?.mcp)
  void import('../webserver/web-server-ui').then(
    (m) => (m.install(), m.installMcpIndicator()),
    (err) => console.warn('[webserver] failed to load', err),
  );

// Desktop "Security updates" (opt-in check, status-bar shield): same pattern, zero startup bytes but the slot.
if ((globalThis as { secEditBridge?: { updates?: unknown } }).secEditBridge?.updates)
  void import('../updates/updates-ui').then(
    (m) => m.install(),
    (err) => console.warn('[updates] failed to load', err),
  );

// ---- file actions behind a dialog / menu ----

export async function deletePathsNow(list: string[]) {
  const paths = topLevel(list); // a folder takes its selected children along
  if (!paths.length) return;
  const one = paths.length === 1;
  if (app.settings.value.confirmDelete !== false) {
    const dirs = paths.some((p) => findNode(app.tree.value, p)?.kind === 'dir');
    const where = `will be moved to the ${trashName()}.`;
    const r = await ui.ask({
      title: `Delete ${one ? `“${basename(paths[0])}”` : `${paths.length} items`}?`,
      message: one ? `${dirs ? 'The folder and everything in it' : 'It'} ${where}` : `They ${where}${dirs ? ' Folders go with everything in them.' : ''}`,
      details: one ? undefined : paths, // the dialog lists the first few
      cancelValue: 'cancel',
      buttons: [
        { label: 'Cancel', value: 'cancel' },
        { label: `Move to ${trashName()}`, value: 'ok', kind: 'danger' },
      ],
    });
    if (r.value !== 'ok') return;
  }
  let permanentOk = false; // asked once for the whole list: no bin for one means no bin for the rest
  for (const [i, p] of paths.entries()) {
    const node = findNode(app.tree.value, p);
    const files = node?.kind === 'dir' ? filesUnder(node) : [p];
    try {
      await app.backend.remove(p);
    } catch (err) {
      if (err instanceof RpcError && err.code === 'ETRASH') {
        const rest = paths.length - i;
        if (!permanentOk && !(await ui.confirmDialog(`The ${trashName()} is not available`, `Delete ${rest === 1 ? `“${basename(p)}”` : `the ${rest} remaining items`} permanently? This cannot be undone.`, 'Delete permanently', true))) return;
        permanentOk = true;
        try {
          await app.backend.remove(p, { permanent: true });
        } catch (e2) {
          app.toast(`Delete failed: ${errText(e2)}`, 'error');
          continue;
        }
      } else {
        // Not there (any more): a stale row must not linger, but an open tab keeps its unsaved text.
        if (err instanceof RpcError && err.code === 'ENOENT') setTree((t) => removeNode(t, p));
        app.toast(`Delete failed: ${errText(err)}`, 'error');
        continue;
      }
    }
    const open = app.tabs.value.map((t) => t.path).filter((t) => files.includes(t));
    await closeTabs(open, { skipConfirm: true });
    for (const f of files) if (app.docs.has(f)) discardDoc(f);
    dropLanguageOverrides(files);
    setTree((t) => removeNode(t, p));
    for (const f of files) app.events.emit('file:updated', f, undefined);
  }
}

export async function duplicateNow(path: string) {
  try {
    const f = await app.backend.readFile(path);
    if (f.binary) return void app.toast('Duplicating binary files is not supported', 'info');
    const ext = extname(path);
    let target = join(dirname(path), `${stem(path)} copy${ext}`);
    for (let n = 2; exists(target); n++) target = join(dirname(path), `${stem(path)} copy ${n}${ext}`);
    await app.backend.createFile(target, f.content);
    setTree((t) => insertNode(t, { name: basename(target), path: target, kind: 'file' }));
    app.events.emit('file:updated', target, f.content);
    await app.openFile(target);
  } catch (err) {
    app.toast(`Duplicate failed: ${errText(err)}`, 'error');
  }
}

// ---- create / rename / move (committed from the tree's inline input or a drag) ----

/** "Note.md" and "note.md" are one file in this folder: the backend probes each folder (a WSL root on
 *  Windows tells them apart, NTFS does not), never the OS. */
export const foldsCase = () => app.workspace.value?.caseSensitive === false;

/** On a case-insensitive folder: the tree's sibling that `path` would silently hit ("Note.md" for "note.md"). */
export function caseTwin(path: string): string | null {
  if (!foldsCase()) return null;
  const name = basename(path);
  const l = name.toLowerCase();
  return findNode(app.tree.value, dirname(path))?.children?.find((c) => c.name !== name && c.name.toLowerCase() === l)?.path ?? null;
}

const caseTwinText = (twin: string) => `“${basename(twin)}” already exists: names that differ only in case are the same file in this folder`;

export async function commitCreateNow(parent: string, kind: 'file' | 'dir', rawName: string): Promise<string | null> {
  let name = rawName.trim();
  const invalid = validateName(name);
  if (invalid) return invalid;
  if (kind === 'file' && !extname(name)) name += '.md'; // notes app: bare names are notes
  const path = join(parent, name);
  if (exists(path)) return 'A file or folder with that name already exists';
  const twin = caseTwin(path);
  if (twin) return caseTwinText(twin);
  try {
    if (kind === 'dir') await app.backend.createDir(path);
    else await app.backend.createFile(path, '');
  } catch (err) {
    return errText(err);
  }
  ui.creating.value = null;
  setTree((t) => insertNode(t, kind === 'dir' ? { name, path, kind: 'dir', children: [] } : { name, path, kind: 'file', mtime: Date.now() }));
  ui.treeSelection.value = path;
  if (kind === 'file') {
    app.events.emit('file:updated', path, '');
    await app.openFile(path);
    app.editor?.focus();
  } else expandTo(path, true);
  return null;
}

/** Writes scratch tab `id` to the new file `raw` (a path inside the open folder) and turns the tab into that file.
 *  Returns an error message, or null. Never overwrites: createFile refuses an existing name. */
export async function writeScratch(id: string, raw: string): Promise<string | null> {
  const doc = app.docs.get(id);
  if (!doc || !isScratchPath(id) || !app.workspace.value) return 'Nothing to save';
  // Trimmed per segment, as validateName reads it: `notes / a.md` is notes/a.md (an empty segment is refused there).
  const segs = raw.split('/').map((s) => s.trim());
  // Every segment is a plain name: no "..", no drive, no absolute path, so the file stays inside the folder.
  for (const s of segs) {
    const invalid = validateName(s);
    if (invalid) return segs.length > 1 ? `${invalid} (use a path inside the folder, like notes/name.md)` : invalid;
  }
  if (!extname(segs[segs.length - 1])) segs[segs.length - 1] += extname(id) || '.md';
  const path = segs.join('/');
  const dir = dirname(path);
  if (dir && findNode(app.tree.value, dir)?.kind !== 'dir') return `Folder “${dir}” does not exist`;
  if (exists(path) || app.docs.has(path)) return 'A file or folder with that name already exists';
  const twin = caseTwin(path);
  if (twin) return caseTwinText(twin);
  try {
    doc.mtime = (await app.backend.createFile(path, '')).mtime;
  } catch (err) {
    return errText(err);
  }
  // Saved under another extension: the scratch tab's language choice does not follow (out.md would stay "JSON"
  // across restarts, the override is saved with the session).
  if (extname(path).toLowerCase() !== extname(id).toLowerCase()) {
    dropLanguageOverrides([id]);
    app.editor?.setLanguage?.(id, null);
  }
  batch(() => {
    setTree((t) => insertNode(t, { name: basename(path), path, kind: 'file', mtime: Date.now() }));
    renameDocs(id, path, []); // no file:renamed: there was no file, so no links to rewrite
  });
  expandTo(path);
  // The normal save writes the text (line endings, format on save) and tells search / links / git.
  if (!(await save(path, { force: true }))) return `Created ${path}, but its text is not saved yet`;
  return null;
}

/** No folder open: the system's save dialog; the tab becomes that file. */
async function saveScratchAnywhere(id: string): Promise<boolean> {
  const content = app.editor?.getContent(id) ?? app.docs.get(id)!.content;
  let file: string | null;
  try {
    file = await app.backend.saveNewFile(`untitled${extname(id) || '.md'}`, content);
  } catch (err) {
    app.toast(errText(err), 'error', 5000);
    return false;
  }
  if (!file) return false;
  app.docs.get(id)!.dirty.value = false;
  await closeTabs([id], { skipConfirm: true });
  await app.openFile(file);
  return true;
}

/** Save As for a scratch tab: a name inside the open folder (no system dialog). false = cancelled (the tab stays). */
export async function saveScratchAsNow(id: string): Promise<boolean> {
  if (!app.docs.has(id) || !isScratchPath(id)) return false;
  if (!app.workspace.value) return saveScratchAnywhere(id);
  const lang = languageById(ui.languageOverrides.value[id] ?? '');
  let value = uniqueName(currentFolder(), 'untitled', lang?.extensions[0] ?? (extname(id) || '.md')); // a .json scratch suggests .json
  for (;;) {
    const typed = await ui.promptDialog(`Save ${basename(id)} as (path in this folder)`, value, 'notes/name.md', 'Save');
    if (!typed) return false;
    const err = await writeScratch(id, typed);
    if (!err) return true;
    app.toast(err, 'error', 5000);
    if (!app.docs.has(id)) return false; // the file exists now (its text failed to save): the tab is that file, dirty
    value = typed;
  }
}

/** Renames `from` to a new name in the same folder. Returns an error message for the inline editor. */
export async function renameToNow(from: string, rawName: string): Promise<string | null> {
  let name = rawName.trim();
  if (name === basename(from)) return null;
  const invalid = validateName(name);
  if (invalid) return invalid;
  const node = findNode(app.tree.value, from);
  if (node?.kind === 'file' && extname(from) === '.md' && !extname(name)) name += '.md';
  return movePath(from, join(dirname(from), name));
}

async function movePath(from: string, to: string): Promise<string | null> {
  if (from === to) return null;
  if (to.startsWith(from + '/')) return 'Cannot move a folder into itself';
  // Case-only renames only exist where the folder folds case; elsewhere "A.md" is another file.
  const caseOnly = foldsCase() && from.toLowerCase() === to.toLowerCase();
  if (!caseOnly && exists(to)) return 'A file or folder with that name already exists';
  const twin = caseTwin(to);
  if (twin && twin !== from) return caseTwinText(twin);
  const node = findNode(app.tree.value, from);
  const files = node?.kind === 'dir' ? filesUnder(node) : [from];
  try {
    await app.backend.rename(from, to);
  } catch (err) {
    return errText(err);
  }
  batch(() => {
    setTree((t) => moveNode(t, from, to));
    renameDocs(from, to, files);
  });
  void bmLoad.then((m) => m.renamed(from, to, true)); // bookmarks on it or inside it follow (a folder too, even an empty one)
  return null;
}

/** Files dropped from the OS onto a folder of the tree: copied in, never over an existing file. */
export async function copyInNow(files: File[], folders: number, dir: string) {
  if (folders) app.toast('Folders are not copied. Drop a folder next to the tree to open it.', 'info', 5000);
  const done: string[] = [];
  for (const f of files) {
    const invalid = validateName(f.name);
    if (invalid || f.size > MAX_BINARY_BYTES) {
      app.toast(`Not copied: ${f.name} (${invalid ?? `larger than ${MAX_BINARY_BYTES / 1048576} MB`})`, 'error', 6000);
      continue;
    }
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(f);
      });
      const path = await claimName(dir, f.name);
      await app.backend.writeBinary(path, data);
      setTree((t) => insertNode(t, { name: basename(path), path, kind: 'file', mtime: Date.now(), size: f.size }));
      const text = f.size <= 2 * 1024 * 1024 ? await f.text() : '\0';
      if (!text.includes('\0')) app.events.emit('file:updated', path, text.replace(/\r\n/g, '\n'));
      done.push(path);
    } catch (err) {
      app.toast(`Could not copy ${f.name}: ${errText(err)}`, 'error', 6000);
    }
  }
  if (!done.length) return;
  expandTo(done[0]);
  app.toast(done.length === 1 ? `Copied ${basename(done[0])}` : `Copied ${done.length} files`, 'success');
}

/** Creates an empty file under `name`, or `name-1`, `name-2` … : the create itself refuses a taken name. */
async function claimName(dir: string, name: string): Promise<string> {
  const ext = extname(name) ? name.slice(name.lastIndexOf('.')) : '';
  const stemPart = name.slice(0, name.length - ext.length);
  for (let n = 0; ; n++) {
    const path = join(dir, n ? `${stemPart}-${n}${ext}` : name);
    try {
      await app.backend.createFile(path, '');
      return path;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (n >= 100 || (code !== 'EEXIST' && code !== 'ECASE')) throw err;
    }
  }
}

export async function moveIntoNow(list: string[], targetDir: string) {
  const paths = topLevel(list); // a folder carries its selected children
  if (paths.some((p) => targetDir === p || targetDir.startsWith(p + '/'))) return void app.toast('Cannot move a folder into itself', 'error');
  const moved: string[] = [];
  for (const p of paths) {
    if (dirname(p) === targetDir) continue;
    const to = join(targetDir, basename(p));
    const err = await movePath(p, to);
    if (err) app.toast(`Move ${basename(p)}: ${err}`, 'error');
    else {
      expandTo(to);
      moved.push(to);
    }
  }
  // Several moved: they stay selected where they landed.
  if (moved.length > 1) ui.setTreeSel({ focus: moved[moved.length - 1], anchor: moved[0], paths: new Set(moved) });
}

// ---- paths handed to the app ----


/** Opens absolute paths handed to the app (CLI args, second instance, drag & drop). `newWindow`: a folder among them
 *  opens in a new window (dropped with Shift). */
export async function openAbsolutePathsNow(paths: string[], o: { newWindow?: boolean } = {}) {
  for (const abs of paths) {
    let r = await app.backend.resolvePath(abs).catch(() => null);
    if (!r) {
      app.toast(`Not found: ${abs}`, 'error');
      continue;
    }
    if (r.kind === 'dir') {
      if (r.rel !== '') await openWorkspace(r.abs, o);
      continue;
    }
    if (r.rel === null) {
      // The file opens as a tab on its own (an "external file", shared/external.ts): an open folder stays, and with
      // none open nothing gets scanned.
      try {
        await app.openFile(await app.backend.openExternalFile(r.abs));
      } catch (err) {
        app.toast(`Cannot open ${r.abs}: ${(err as Error).message}`, 'error');
      }
      continue;
    }
    // Hidden/excluded files (e.g. .env) are still openable, just not listed in the tree.
    await app.openFile(r.rel);
    revealInTree(r.rel);
  }
}

// ---- inline rename / create input (file tree) ----

export function InlineName({ initial, selectStem, onCommit, onDone }: { initial: string; selectStem: boolean; onCommit: (name: string) => Promise<string | null>; onDone: (committed: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const finished = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.focus();
    const dot = selectStem ? initial.lastIndexOf('.') : -1;
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, []);
  const finish = (committed: boolean) => {
    if (finished.current) return;
    finished.current = true;
    onDone(committed);
  };
  const commit = async (fromBlur = false) => {
    if (busy.current || finished.current) return;
    const v = ref.current!.value;
    if (!v.trim() || v === initial) return finish(false);
    busy.current = true;
    const err = await onCommit(v);
    busy.current = false;
    if (!err) return finish(true);
    if (fromBlur) {
      app.toast(err, 'error');
      return finish(false);
    }
    setError(err);
    ref.current?.focus();
  };
  return (
    <span class="se-tree-edit">
      <input
        ref={ref}
        class={`se-tree-input${error ? ' invalid' : ''}`}
        defaultValue={initial}
        spellcheck={false}
        aria-label="Name"
        aria-invalid={!!error}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            void commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            finish(false);
          }
        }}
        onInput={() => error && setError(null)}
        onBlur={() => void commit(true)}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      />
      {error && <span class="se-tree-error" role="alert">{error}</span>}
    </span>
  );
}

// ---- context menu definitions (file tree rows, tabs) ----

/** "Export to PDF…" for a Markdown file (also when it is not the active tab). */
function pdfItems(path: string): ui.MenuItem[] {
  if (!/\.(md|markdown|mdx)$/i.test(path)) return [];
  const run = () =>
    import('../preview/pdf')
      .then((m) => m.exportPdf(path))
      .catch((err) => app.toast(`PDF export failed: ${(err as Error)?.message ?? err}`, 'error'));
  return [{ separator: true }, { label: 'Export to PDF…', icon: 'exportPdf', run }];
}

/** Switch the workspace to another folder on disk (absolute path); Shift: in a new window. */
function openAsProject(abs: string, o?: { shift?: boolean }) {
  return openWorkspace(abs, { newWindow: o?.shift }).catch((err) => app.toast(String(err?.message || err), 'error'));
}
/** Menu tooltip where Shift opens a folder in a new window (desktop with several windows only). */
const shiftHint = () => (app.backend.openFolderWindow ? 'Shift+click: open in a new window' : undefined);

/** Parent of the workspace root, or null at a filesystem / drive root (C:\, /, \\server\share). */
function parentOfRoot(): string | null {
  const root = (app.workspace.value?.root ?? '').replace(/[\\/]+$/, '');
  const i = Math.max(root.lastIndexOf('/'), root.lastIndexOf('\\'));
  if (i <= 0) return root.startsWith('/') && root.length > 1 ? '/' : null;
  const parent = root.slice(0, i);
  if (/^[a-z]:$/i.test(parent)) return parent + '\\'; // C:\notes → C:\
  if (/^\\\\[^\\]+$/.test(parent)) return null; // \\server\share has no openable parent
  return parent;
}

/**
 * "Open parent folder as project": the folder above is usually just a container the user stepped into, so
 * plain clicking asks where it opens instead of replacing this window. Shift still skips the question.
 * Without main's window support (browser mode, older main) there is no choice to offer: switch in place.
 */
async function openParentAsProject(o?: { shift?: boolean }) {
  const up = parentOfRoot();
  if (!up) return;
  if (!app.backend.openFolderWindow || o?.shift) return openAsProject(up, o);
  const r = await ui.ask({
    title: `Open ${basename(up)} as project?`,
    message: `The folder above “${app.workspace.value?.name ?? ''}”.`,
    cancelValue: 'cancel',
    buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Replace this window', value: 'here' }, { label: 'Open in a new window', value: 'new', kind: 'primary' }],
  });
  if (r.value === 'cancel') return;
  return openAsProject(up, { shift: r.value === 'new' });
}

/** "Bookmark" / "Remove bookmark" (the Bookmarks panel): all of them bookmarked → remove, else add the rest. */
function bookmarkItem(paths: string[]): ui.MenuItem {
  const add = paths.filter((p) => !bm?.isBookmarked(p)).length;
  const n = add || paths.length;
  return { label: add ? (n > 1 ? `Bookmark ${n} items` : 'Bookmark') : n > 1 ? `Remove ${n} bookmarks` : 'Remove bookmark', icon: 'bookmark', run: () => bmLoad.then((m) => m.toggleBookmarks(paths)) };
}

/** Right-click on a sidebar panel pill / classic icon (Shelf's panelMenu). */
export function panelMenu(id: string): ui.MenuItem[] {
  const p = app.panels.value.find((x) => x.id === id);
  const hidden: unknown[] = [].concat((app.settings.value['sidebar.panels'] as { hidden?: never } | null)?.hidden ?? []);
  const settings = () => import('./SettingsOverlay'); // the writes live in its chunk (app/panel-menu.ts)
  return [
    // At least one entry stays in the menu.
    ...(p ? [{ label: `Hide ${p.title}`, disabled: !app.panels.value.some((x) => x.id !== id && !hidden.includes(x.id)), run: () => settings().then((m) => m.setPanelHidden(id, true)) }, { separator: true }] : []),
    { label: 'Customize sidebar…', icon: 'settings', run: () => settings().then((m) => m.customizeSidebar()) },
  ];
}

/** Several rows selected: only what works on all of them. Rename, new note / folder here, duplicate, reveal,
 *  export and diff are about one item, so they are not offered. */
function selectionMenu(paths: string[]): ui.MenuItem[] {
  const files = paths.filter((p) => findNode(app.tree.value, p)?.kind === 'file');
  const top = topLevel(paths);
  const n = paths.length;
  return [
    ...(files.length
      ? [{ label: files.length === 1 ? 'Open' : files.length > OPEN_MAX ? `Open the first ${OPEN_MAX} files` : `Open ${files.length} files`, icon: 'file', keys: 'Enter', run: () => openPaths(files) }, { separator: true }]
      : []),
    bookmarkItem(top),
    { separator: true },
    { label: top.length === 1 ? 'Delete' : `Delete ${top.length} items`, icon: 'trash', keys: 'Del', danger: true, run: () => deletePathsNow(top) },
    { separator: true },
    { label: 'Copy paths', icon: 'copy', run: () => copyText(paths.map(absolutePath).join('\n'), `${n} paths`) },
    { label: 'Copy relative paths', run: () => copyText(paths.join('\n'), `${n} relative paths`) },
    ...(gitUi.value?.menuMany?.(paths) ?? []), // stage / unstage the files among them
  ];
}

/** A `path:` filter for a folder (quoted when it has spaces), plus a space: the user types the words next. */
export const searchInFolderQuery = (dir: string) => `path:${/[\s"]/.test(dir) ? `"${dir.replace(/"/g, '')}/"` : `${dir}/`} `;

/** `sel`: the tree's selection in row order; several rows get the selection menu. */
export function rowMenu(node: TreeNode | null, sel: string[] = []): ui.MenuItem[] {
  if (sel.length > 1) return selectionMenu(sel);
  const isDir = node?.kind === 'dir';
  const folder = node ? (isDir ? node.path : dirname(node.path)) : '';
  const items: ui.MenuItem[] = [];
  if (node && !isDir) items.push({ label: 'Open', icon: 'file', run: () => app.openFile(node.path) });
  if (node && isDir) items.push({ label: 'Open as project', icon: 'folderOpen', title: shiftHint(), run: (o) => openAsProject(absolutePath(node.path), o) });
  if (node && isDir) items.push({ label: 'Search in folder', icon: 'search', run: () => app.openSearch?.(searchInFolderQuery(node.path), { caretEnd: true }) });
  if (node) items.push(bookmarkItem([node.path]), { separator: true });
  items.push({ label: 'New note', icon: 'filePlus', keys: prettyKey('Mod-n'), run: () => newNote(folder) }, { label: 'New file …', icon: 'filePlus', run: () => openNewFilePicker(folder) }, { label: 'New folder', icon: 'folderPlus', run: () => startCreate('dir', folder) });
  if (node) {
    items.push(
      { separator: true },
      { label: 'Rename', icon: 'rename', keys: 'F2', run: () => void (ui.renaming.value = node.path) },
      ...(isDir ? [] : [{ label: 'Duplicate', icon: 'copy', run: () => duplicate(node.path) }]),
      { label: 'Delete', icon: 'trash', keys: 'Del', danger: true, run: () => deletePaths([node.path]) },
      { separator: true },
      { label: 'Copy path', icon: 'copy', run: () => copyText(absolutePath(node.path)) },
      { label: 'Copy relative path', run: () => copyText(node.path, 'Relative path') },
      { label: revealLabel(), icon: 'reveal', run: () => revealInOs(node.path) },
      ...(isDir ? [] : pdfItems(node.path)),
      ...(gitUi.value?.menu(node.path) ?? []), // Diff with last commit, stage / unstage
    );
  } else {
    items.push({ separator: true }, { label: 'Collapse all', icon: 'collapse', run: collapseAll }, { label: 'Refresh', icon: 'refresh', run: () => refreshTree() });
    const up = parentOfRoot();
    if (up) items.push({ separator: true }, { label: 'Open parent folder as project', icon: 'arrowUp', title: shiftHint(), run: (o) => openParentAsProject(o) });
  }
  return items;
}

function closeOthers(path: string) {
  return closeTabs(app.tabs.value.map((t) => t.path).filter((p) => p !== path));
}
function closeRight(path: string) {
  const i = app.tabs.value.findIndex((t) => t.path === path);
  return closeTabs(app.tabs.value.slice(i + 1).map((t) => t.path));
}
export function tabMenu(path: string): ui.MenuItem[] {
  const close: ui.MenuItem[] = [
    { label: 'Close', keys: prettyKey('Mod-w'), run: () => app.closeTab(path) },
    { label: 'Close others', run: () => closeOthers(path) },
    { label: 'Close to the right', run: () => closeRight(path) },
    { label: 'Close all', run: closeAll },
    { separator: true },
  ];
  // A scratch tab has no file yet: nothing to bookmark, copy, reveal, export or diff.
  if (isScratchPath(path)) return [...close, { label: 'Save as…', keys: prettyKey('Mod-s'), run: () => saveScratchAsNow(path) }];
  return [
    ...close,
    bookmarkItem([path]),
    { separator: true },
    { label: 'Copy path', icon: 'copy', run: () => copyText(absolutePath(path)) },
    { label: 'Copy relative path', run: () => copyText(path, 'Relative path') },
    { label: 'Reveal in sidebar', icon: 'files', run: () => revealInTree(path) },
    { label: revealLabel(), icon: 'reveal', run: () => revealInOs(path) },
    ...pdfItems(path),
    ...(gitUi.value?.menu(path) ?? []),
  ];
}

// ---- folder switcher (shelf workspace card, classic header / activity bar) ----

export function openWorkspaceMenu(anchor: HTMLElement, placement: 'below' | 'right' | 'above' = 'below', extra: ui.MenuItem[] = []) {
  const ws = app.workspace.value;
  const recent = ui.recentFolders.value.filter((r) => r !== ws?.root).slice(0, 6);
  // Parent path as a hint, so two folders with the same name are distinguishable.
  const parentHint = (p: string) => {
    const segs = p.split(/[\\/]/).filter(Boolean).slice(0, -1);
    return segs.length > 2 ? `…/${segs.slice(-2).join('/')}` : segs.join('/');
  };
  const items: ui.MenuItem[] = [
    ...extra,
    ...(extra.length ? [{ separator: true } as ui.MenuItem] : []),
    // Plain: this window switches; Shift+click / Shift+Enter: a new window.
    { label: 'Open folder…', icon: 'folderOpen', title: shiftHint(), run: (o) => (o?.shift ? import('./shell-commands').then((m) => m.openFolderInteractive({ newWindow: true })) : runCommand('workspace.open')) },
    ...(recent.length ? [{ separator: true } as ui.MenuItem] : []),
    ...recent.map((r): ui.MenuItem => ({
      label: r.split(/[\\/]/).filter(Boolean).pop() || r,
      icon: 'history',
      keys: parentHint(r),
      title: shiftHint(),
      run: (o) => openWorkspace(r, { newWindow: o?.shift }).catch((err) => app.toast(String(err?.message || err), 'error')),
    })),
  ];
  const r = anchor.getBoundingClientRect();
  // 'above' (status bar): the menu host flips it up so it sits right over the anchor.
  const at = placement === 'right' ? { clientX: r.right + 6, clientY: r.top } : placement === 'above' ? { clientX: r.left, clientY: r.top - 4 } : { clientX: r.left, clientY: r.bottom + 4 };
  ui.openContextMenu({ ...at, preventDefault() {}, stopPropagation() {} }, items);
}

// ---- hosts ----


export function DialogHost() {
  const d = ui.dialog.value;
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!d) return;
    if (input.current) {
      input.current.focus();
      const [a, b] = d.input?.select ?? [0, input.current.value.length];
      input.current.setSelectionRange(a, b);
    } else box.current?.querySelector<HTMLButtonElement>('.se-btn.primary, .se-btn.danger')?.focus();
  }, [d]);
  if (!d) return null;
  const primary = d.buttons.find((b) => b.kind === 'primary') ?? d.buttons.find((b) => b.kind === 'danger') ?? d.buttons[d.buttons.length - 1];
  const done = (value: string) => d.resolve({ value, input: input.current?.value });
  return (
    <div class="se-overlay se-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && done(d.cancelValue ?? 'cancel')}>
      <div
        ref={box}
        class="se-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={d.title}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') done(d.cancelValue ?? 'cancel');
          else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') done(primary.value);
          else return;
          // Handled here: the caller may put the focus back in the editor before this key's keypress
          // arrives, and the editor would then insert a line break.
          e.preventDefault();
        }}
      >
        <h2 class="se-dialog-title">{d.title}</h2>
        {d.message && <p class="se-dialog-msg">{d.message}</p>}
        {d.details && (
          <ul class="se-dialog-details">
            {d.details.slice(0, 8).map((x) => (
              <li>{x}</li>
            ))}
            {d.details.length > 8 && <li>…and {d.details.length - 8} more</li>}
          </ul>
        )}
        {d.input && <input ref={input} class="se-input" defaultValue={d.input.value} placeholder={d.input.placeholder} spellcheck={false} />}
        <div class="se-dialog-buttons">
          {d.buttons.map((b) => (
            <button class={`se-btn ${b.kind ?? ''}`} onClick={() => done(b.value)} data-value={b.value}>
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ContextMenuHost() {
  const m = ui.contextMenu.value;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [sel, setSel] = useState(-1);
  useLayoutEffect(() => {
    if (!m || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    // Keep the menu inside the window (flip up/left near edges).
    const x = m.x + r.width > innerWidth - 4 ? Math.max(4, m.x - r.width) : m.x;
    const y = m.y + r.height > innerHeight - 4 ? Math.max(4, m.y - r.height) : m.y;
    setPos({ x, y });
    setSel(-1);
  }, [m]);
  // Focus once the menu is placed: it renders with visibility:hidden until then, and a hidden element can't
  // take focus (↑ ↓ Enter in context menus silently didn't work before).
  useLayoutEffect(() => {
    if (m && pos) ref.current?.focus();
  }, [m, pos]);
  useEffect(() => {
    if (!m) return;
    const close = () => (ui.contextMenu.value = null);
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    // Escape closes the menu even if focus never reached it (e.g. the editor grabbed it back).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [m]);
  if (!m) return null;
  const actionable = m.items.map((it, i) => (!it.separator && !it.disabled ? i : -1)).filter((i) => i >= 0);
  const run = (i: number, shift = false) => {
    const it = m.items[i];
    ui.contextMenu.value = null;
    if (it?.run) void it.run({ shift });
  };
  return (
    <div
      ref={ref}
      class="se-menu"
      role="menu"
      tabIndex={-1}
      style={{ left: `${pos?.x ?? m.x}px`, top: `${pos?.y ?? m.y}px`, visibility: pos ? 'visible' : 'hidden' }}
      onKeyDown={(e) => {
        e.stopPropagation();
        const at = actionable.indexOf(sel);
        if (e.key === 'Escape') ui.contextMenu.value = null;
        else if (e.key === 'ArrowDown') setSel(actionable[(at + 1) % actionable.length]);
        else if (e.key === 'ArrowUp') setSel(actionable[(at - 1 + actionable.length) % actionable.length]);
        else if (e.key === 'Enter' && sel >= 0) run(sel, e.shiftKey);
        else return;
        e.preventDefault();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {m.items.map((it, i) =>
        it.separator ? (
          <div class="se-menu-sep" role="separator" />
        ) : (
          <button
            class={`se-menu-item${it.danger ? ' danger' : ''}${i === sel ? ' selected' : ''}`}
            role="menuitem"
            disabled={it.disabled}
            title={it.title}
            onMouseEnter={() => setSel(i)}
            onClick={(e) => run(i, e.shiftKey)}
          >
            <span class="se-menu-icon">{it.icon && <Icon name={it.icon} size={14} />}</span>
            <span class="se-menu-label">{it.label}</span>
            {it.keys && <span class="se-menu-keys">{it.keys}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function TabSwitcher() {
  const s = ui.tabSwitcher.value;
  if (!s) return null;
  return (
    <div class="se-overlay se-switcher-backdrop">
      <div class="se-switcher" role="listbox" aria-label="Switch tab">
        {s.list.map((p, i) => (
          <div class={`se-switcher-item${i === s.index ? ' selected' : ''}`} role="option" aria-selected={i === s.index}>
            <FileIcon path={p} size={15} />
            <span class="se-switcher-name">{basename(p)}</span>
            <span class="se-switcher-dir">{dirname(p)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DropOverlay() {
  if (!ui.dropActive.value) return null;
  const tree = document.querySelector('.se-tree')?.getBoundingClientRect();
  return (
    <div class="se-drop-overlay" style={tree?.width ? { left: `${tree.right}px` } : undefined}>
      <div class="se-drop-card">
        <Icon name="folderOpen" size={32} />
        <span>Drop a folder or file to open it{tree?.width ? ', or onto the tree to copy files in' : ''}</span>
      </div>
    </div>
  );
}

// ---- language mode (status bar) + content width pickers ----

/** Sets (or with null clears) the language override of a file; remembered in the session. */
export function setLanguage(path: string, id: string | null) {
  // A scratch tab's name follows its language (untitled-1.md -> untitled-1.json): the extension is what the tab,
  // the icon and the later Save As suggestion show. Auto-detect goes back to the Markdown default.
  if (isScratchPath(path)) {
    const stem = /untitled-\d+/.exec(path)?.[0];
    const ext = id ? languageById(id)?.extensions[0] : '.md';
    const renamed = stem && ext ? `${SCRATCH_PREFIX}${stem}${ext}` : path;
    if (renamed !== path && !app.docs.has(renamed)) {
      renameDocs(path, renamed, []); // no file:renamed: there was no file
      path = renamed;
    }
  }
  const next = { ...ui.languageOverrides.value };
  if (id) next[path] = id;
  else delete next[path];
  ui.languageOverrides.value = next;
  app.editor?.setLanguage?.(path, id);
  ui.languageVersion.value++;
  persistSession();
}

function dropLanguageOverrides(paths: string[]) {
  const cur = ui.languageOverrides.value;
  if (!paths.some((p) => p in cur)) return;
  const next = { ...cur };
  for (const p of paths) delete next[p];
  ui.languageOverrides.value = next;
  persistSession();
}

/** Languages the editor can highlight, A→Z ("Plain text" and auto-detect are listed first, separately). */
export const pickableLanguages = () => LANGUAGES.filter((l) => l.cm).sort((a, b) => a.name.localeCompare(b.name));

export function openLanguagePicker(anchor?: Element | null) {
  const path = app.activePath.value;
  const doc = path ? app.docs.get(path) : undefined;
  if (!path || !doc || (doc.binary && !doc.asText)) return;
  const override = ui.languageOverrides.value[path] ?? null;
  const current = app.editor?.getLanguage?.(path);
  // Without editor support for getLanguage, the override (if any) is what we know.
  const currentId = current ? (current.auto ? null : current.id) : override;
  const pick = (id: string | null) => () => setLanguage(path, id);
  // Every file of this kind, not just this one: a file type association (Settings → Files). Not for notes / viewer files.
  const pattern = isScratchPath(path) ? null : patternForName(basename(path)); // a scratch tab is not "a file of this kind"
  ui.picker.value = {
    title: 'Select language mode',
    anchor,
    items: [
      { label: 'Auto-detect', detail: associatedLanguage(path) ? 'by file type association' : 'by extension', checked: currentId === null, run: pick(null) },
      { label: 'Plain text', checked: currentId === 'text', run: pick('text') },
      ...(pattern ? [{ label: `Set language for all ${pattern} files…`, run: () => openAssociationPicker(path, pattern, anchor) }] : []),
      ...pickableLanguages().map((l, i) => ({ label: l.name, detail: l.extensions[0], checked: currentId === l.id, separator: i === 0, run: pick(l.id) })),
    ],
  };
}

/** Second step of "Set language for all *.ctp files…": the language (or none) for that file type association. */
function openAssociationPicker(path: string, pattern: string, anchor?: Element | null) {
  const current = cleanAssociations(app.settings.value['files.associations']).find((r) => r.pattern === pattern)?.language ?? null;
  const what = describePattern(pattern);
  const pick = (id: string | null) => async () => {
    if (id === current) return; // as it is: no write, no index rebuild
    const m = await import('./SettingsOverlay'); // the write lives in its chunk (app/file-types.ts)
    m.setFileAssociation(pattern, id);
    if (ui.languageOverrides.value[path]) setLanguage(path, null); // this file follows the association too
    app.toast(id ? `${what.charAt(0).toUpperCase()}${what.slice(1)} now open as ${languageById(id)?.name ?? id}` : `No file type association for ${pattern} any more`, 'info', 3000);
  };
  ui.picker.value = {
    title: `Language for ${what}`,
    anchor,
    items: [
      { label: 'No association', detail: 'built-in detection', checked: current === null, run: pick(null) },
      { label: 'Plain text', checked: current === 'text', run: pick('text') },
      ...pickableLanguages().map((l, i) => ({ label: l.name, checked: current === l.id, separator: i === 0, run: pick(l.id) })),
    ],
  };
}

const WIDTH_ITEMS = { readable: ['Readable', 'about 80 characters'], wide: ['Wide', 'for tables and code'], full: ['Full width', 'edge to edge'] } as const;

export function openWidthPicker() {
  const cur = currentWidth();
  ui.picker.value = {
    title: 'Content width',
    items: WIDTHS.map((w) => ({ label: WIDTH_ITEMS[w][0], detail: WIDTH_ITEMS[w][1], checked: w === cur, run: () => updateSettings({ contentWidth: w }) })),
  };
}

// "New file …": the searchable picker stands in for a submenu (MenuItem is flat). Creating always goes
// through newFile → untitled-N.<ext> + inline rename with the stem selected, like New note.
const NEW_FILE_EXTS = ['.json', '.jsonc', '.yaml', '.toml', '.ts', '.tsx', '.js', '.jsx', '.html', '.css', '.scss', '.py', '.php', '.sql', '.sh', '.ps1', '.bat', '.xml', '.svg', '.csv', '.ini', '.conf', '.env', '.log', '.txt'];

// Note extensions never rank in the top-5: "New note" already covers them (mirrors RESERVED in shared/associations.ts).
const NOTE_EXTS = new Set(['.md', '.markdown', '.mdx']);

/** The "New file …" picker: this project's top-5 extensions (with counts) above a general list.
 *  `scratch`: the tab strip's "+" (memory-only tab) asks the same question; nothing is created on disk. */
export function openNewFilePicker(folder: string, anchor?: Element | null, scratch = false) {
  const top = topExtensions(app.files.value, 5, NOTE_EXTS);
  const general = NEW_FILE_EXTS.filter((ext) => !top.some((t) => t.ext === ext));
  const make = (ext: string) => (scratch ? newScratch(ext) : newFile(folder, ext));
  ui.picker.value = {
    title: scratch ? 'New scratch tab' : 'New file',
    anchor,
    // Anything else: type an extension ("vue", ".http") or, on disk, a whole name ("nginx.prod").
    custom: (q) => {
      if (!q || validateName(q.replace(/^\./, 'x.'))) return null;
      const whole = !scratch && q.indexOf('.') > 0;
      const ext = q.startsWith('.') ? q : `.${q}`;
      if (!whole && (top.some((t) => t.ext === ext) || general.includes(ext))) return null;
      return whole ? { label: q, detail: 'Create this file', run: () => newNamedFile(folder, q) } : { label: ext, detail: scratch ? 'New scratch tab of this type' : 'New file of this type', run: () => make(ext) };
    },
    items: [
      ...top.map((t) => ({ label: t.ext, detail: `${t.count} ${t.count === 1 ? 'file' : 'files'} in this project`, run: () => make(t.ext) })),
      ...general.map((ext, i) => ({ label: ext, detail: languageForPath(`x${ext}`)?.name, separator: i === 0 && top.length > 0, run: () => make(ext) })),
    ],
  };
}

/** Case-insensitive match: substring first, then letters in order ("tsc" → TypeScript). */
export function filterPickerItems<T extends { label: string; detail?: string }>(items: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const sub = items.filter((it) => it.label.toLowerCase().includes(q) || it.detail?.toLowerCase().includes(q));
  const starts = sub.filter((it) => it.label.toLowerCase().startsWith(q));
  const fuzzy = items.filter((it) => {
    if (sub.includes(it)) return false;
    let i = 0;
    for (const ch of it.label.toLowerCase()) if (ch === q[i]) i++;
    return i === q.length;
  });
  return [...starts, ...sub.filter((it) => !starts.includes(it)), ...fuzzy];
}

export function PickerHost() {
  const p = ui.picker.value;
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState(0);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  // Captured before our input takes focus, so closing hands the keyboard back.
  const returnFocus = useRef<Element | null>(null);

  useLayoutEffect(() => {
    if (!p) return;
    returnFocus.current = document.activeElement;
    setQuery('');
    setSel(Math.max(0, p.items.findIndex((it) => it.checked)));
    const a = p.anchor?.getBoundingClientRect();
    const w = box.current?.offsetWidth ?? 270;
    if (a) {
      // Hang off the anchor, right-aligned; open upwards from a status-bar item.
      const left = Math.min(Math.max(8, a.right - w), innerWidth - w - 8);
      setPos(a.top > innerHeight / 2 ? { left, bottom: innerHeight - a.top + 6 } : { left, top: a.bottom + 6 });
    } else setPos(null);
  }, [p]);
  // After positioning: an anchored picker is hidden until then, and hidden inputs cannot take focus.
  useLayoutEffect(() => {
    if (p) input.current?.focus();
  }, [p, pos]);
  useEffect(() => {
    list.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }, [sel, query, p]);
  useEffect(() => {
    if (!p) return;
    const close = () => (ui.picker.value = null);
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [p]);
  if (!p) return null;

  const typed = p.custom?.(query.trim());
  const shown = [...filterPickerItems(p.items, query), ...(typed ? [typed] : [])];
  const close = (refocus = true) => {
    ui.picker.value = null;
    if (!refocus) return;
    const prev = returnFocus.current as HTMLElement | null;
    // From the status bar or the palette the keyboard belongs in the editor afterwards.
    if (prev && prev.isConnected && prev !== document.body && !prev.closest('.se-status, .se-overlay')) prev.focus();
    else app.editor?.focus();
  };
  const run = (it: ui.PickerItem | undefined) => {
    if (!it) return;
    close();
    void it.run();
  };
  const move = (to: number) => shown.length && setSel((to + shown.length) % shown.length);
  return (
    <>
      <div class="se-picker-backdrop" onMouseDown={() => close()} />
      <div
        ref={box}
        class={`se-picker${p.anchor ? '' : ' centered'}`}
        role="dialog"
        aria-label={p.title}
        data-testid="picker"
        style={p.anchor ? { left: `${pos?.left ?? 0}px`, top: pos?.top !== undefined ? `${pos.top}px` : undefined, bottom: pos?.bottom !== undefined ? `${pos.bottom}px` : undefined, visibility: pos ? 'visible' : 'hidden' } : undefined}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') close();
          else if (e.key === 'ArrowDown') move(sel + 1);
          else if (e.key === 'ArrowUp') move(sel - 1);
          else if (e.key === 'Home') move(0);
          else if (e.key === 'End') move(shown.length - 1);
          else if (e.key === 'PageDown') setSel(Math.min(shown.length - 1, sel + 8));
          else if (e.key === 'PageUp') setSel(Math.max(0, sel - 8));
          else if (e.key === 'Enter') run(shown[sel]);
          else if (e.key === 'Tab') close();
          else return;
          e.preventDefault();
        }}
      >
        <input
          ref={input}
          class="se-picker-input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="se-picker-list"
          aria-label={p.title}
          placeholder={`${p.title}…`}
          spellcheck={false}
          value={query}
          onInput={(e) => {
            setQuery((e.currentTarget as HTMLInputElement).value);
            setSel(0);
          }}
        />
        <div ref={list} id="se-picker-list" class="se-picker-list" role="listbox" aria-label={p.title}>
          {shown.map((it, i) => (
            <>
              {it.separator && !query.trim() && <div class="se-picker-sep" role="separator" />}
              <div class={`se-picker-item${i === sel ? ' selected' : ''}`} role="option" aria-selected={i === sel} aria-checked={!!it.checked} onMouseMove={() => i !== sel && setSel(i)} onClick={() => run(it)}>
                <span class="se-picker-check">{it.checked && <Icon name="check" size={14} />}</span>
                <span class="se-picker-label">{it.label}</span>
                {it.detail && <span class="se-picker-detail">{it.detail}</span>}
              </div>
            </>
          ))}
          {!shown.length && <div class="se-picker-empty">No match</div>}
        </div>
      </div>
    </>
  );
}

const TOAST_ICON = { info: 'info', error: 'alert', success: 'check' } as const;

/** The toasts inside Layout's `.se-toasts` live region (mounted only while there are any). */
export function ToastList() {
  return (
    <>
      {app.toasts.value.map((t) => (
        <div class={`se-toast ${t.kind}`} key={t.id} role={t.kind === 'error' ? 'alert' : 'status'}>
          <span class="se-toast-icon">
            <Icon name={TOAST_ICON[t.kind]} size={15} />
          </span>
          <span class="se-toast-msg">{t.message}</span>
          {t.actions?.map((a) => (
            <button
              class="se-btn small"
              onClick={() => {
                app.dismissToast(t.id);
                a.run();
              }}
            >
              {a.label}
            </button>
          ))}
          <button class="se-icon-btn tiny se-toast-close" aria-label="Dismiss" onClick={() => app.dismissToast(t.id)}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
    </>
  );
}
