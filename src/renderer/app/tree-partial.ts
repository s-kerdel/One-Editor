// A big folder takes a while to walk: until the whole tree is in, show the top level and list a folder when it
// is opened. Lazy chunk: only a slow walk loads it.
import { app } from './app';
import * as ui from './ui';
import { findNode, replaceSubtree } from './tree-model';
import type { TreeNode } from '@shared/api';

/** The last tree set here: anything else in app.tree was changed by the user or the watcher. */
let mine: TreeNode | null = null;
let done = false;
const loading = new Set<string>();

export const changedSinceShown = () => !!mine && app.tree.peek() !== mine;
export function finish() {
  done = true;
}

export async function loadDir(path: string): Promise<void> {
  if (done || loading.has(path)) return;
  loading.add(path);
  try {
    const sub = await app.backend.listDir(path);
    const tree = app.tree.peek();
    if (done || !tree) return;
    if (!findNode(tree, path)?.partial) return;
    const clean = !changedSinceShown();
    const next = replaceSubtree(tree, sub);
    app.tree.value = next;
    if (clean) mine = next;
  } catch {
    // gone or unreadable: the full tree says what is there
  } finally {
    loading.delete(path);
  }
}

export async function showTopLevel(): Promise<void> {
  const top = await app.backend.listDir('');
  if (done || app.tree.peek()) return;
  app.tree.value = mine = { ...top, name: app.workspace.peek()?.name ?? top.name };
  for (const p of ui.expanded.peek()) if (findNode(app.tree.peek(), p)?.partial) await loadDir(p);
  // Then everything but git-ignored folders, so Quick open works on your own files before the full walk is done.
  if (done || changedSinceShown()) return;
  const quick = await app.backend.listDir('', true).catch(() => null);
  if (quick && !done && !changedSinceShown()) app.tree.value = mine = { ...quick, name: top.name };
}
