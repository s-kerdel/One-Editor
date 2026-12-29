// listDir: one folder of a big tree, shown before the full walk is in.
import { describe, it, expect, afterEach } from 'vitest';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Workspace } from '../../../src/backend/workspace';
import { tmpRoot } from '../platform/helpers';

let dir: string;
let ws: Workspace | null = null;
afterEach(async () => {
  ws?.dispose();
  await fsp.rm(dir, { recursive: true, force: true });
});

describe('Workspace.listDir', () => {
  it('lists one level, subfolders partial, excluded names left out, index untouched', async () => {
    dir = await tmpRoot('listdir');
    await fsp.mkdir(path.join(dir, 'a', 'b'), { recursive: true });
    await fsp.mkdir(path.join(dir, 'node_modules'));
    await fsp.writeFile(path.join(dir, 'a', 'b', 'deep.md'), 'x');
    await fsp.writeFile(path.join(dir, 'a', 'one.md'), 'x');
    await fsp.writeFile(path.join(dir, 'top.md'), 'x');
    ws = new Workspace(dir, { debounceMs: 10 });
    const top = await ws.listDir('');
    expect(top.children!.map((c) => [c.name, !!c.partial])).toEqual([['a', true], ['top.md', false]]);
    const a = await ws.listDir('a');
    expect(a.path).toBe('a');
    expect(a.children!.map((c) => c.path)).toEqual(['a/b', 'a/one.md']);
    expect(ws.filePaths()).toEqual([]);
    await ws.listTree();
    expect(ws.filePaths().sort()).toEqual(['a/b/deep.md', 'a/one.md', 'top.md']);
    await ws.listDir('a');
    expect(ws.filePaths()).toHaveLength(3);
  });

  it('never lists above the folder', async () => {
    dir = await tmpRoot('listdir-out');
    await fsp.mkdir(path.join(dir, 'root'));
    await fsp.writeFile(path.join(dir, 'outside.md'), 'x');
    ws = new Workspace(path.join(dir, 'root'), { debounceMs: 10 });
    for (const p of ['..', '../', 'a/../..']) {
      const got = await ws.listDir(p).then((n) => n.children!.map((c) => c.name), () => []);
      expect(got, p).toEqual([]);
    }
  });
});

describe('Workspace.listDir deep', () => {
  it('walks everything except git-ignored folders', async () => {
    dir = await tmpRoot('listdir-deep');
    await fsp.mkdir(path.join(dir, 'src', 'out'), { recursive: true });
    await fsp.mkdir(path.join(dir, 'gen'));
    await fsp.writeFile(path.join(dir, '.gitignore'), 'gen/\n');
    await fsp.writeFile(path.join(dir, 'src', '.gitignore'), 'out/\n');
    await fsp.writeFile(path.join(dir, 'src', 'a.ts'), 'x');
    await fsp.writeFile(path.join(dir, 'gen', 'big.js'), 'x');
    ws = new Workspace(dir, { debounceMs: 10 });
    const t = await ws.listDir('', true);
    const flat = (n: typeof t): string[] => (n.children ?? []).flatMap((c) => [c.path + (c.partial ? '?' : ''), ...flat(c)]);
    expect(flat(t)).toEqual(['gen?', 'src', 'src/out?', 'src/a.ts']);
  });
});
