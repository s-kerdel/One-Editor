// app://…/__ext/ serves only what the user opened, plus pictures next to it.
import { describe, it, expect, afterEach } from 'vitest';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ExternalFiles } from '../../../src/backend/external-files';
import { extIdOf } from '../../../src/shared/external';
import { tmpRoot } from '../platform/helpers';

let dir = '';
afterEach(() => fsp.rm(dir, { recursive: true, force: true }));

describe('ExternalFiles.mediaPath', () => {
  it('opened file and pictures beside / below it; nothing above, no other types, no links out', async () => {
    dir = await fsp.realpath(await tmpRoot('extmedia'));
    const at = (...p: string[]) => path.join(dir, ...p);
    await fsp.mkdir(at('note', 'img'), { recursive: true });
    for (const f of [['note', 'a.md'], ['note', 'img', 'p.png'], ['note', 'secret.txt'], ['out.png']]) await fsp.writeFile(at(...f), 'x');
    await fsp.symlink(at('out.png'), at('note', 'link.png'));
    const ext = new ExternalFiles();
    const ok = (p: string) => ext.mediaPath(extIdOf(p));
    await expect(ok(at('note', 'img', 'p.png'))).rejects.toThrow(); // nothing opened yet
    await ext.allow(at('note', 'a.md'));
    expect(await ok(at('note', 'a.md'))).toBe(at('note', 'a.md'));
    expect(await ok(at('note', 'img', 'p.png'))).toBe(at('note', 'img', 'p.png'));
    for (const p of [at('out.png'), at('note', 'secret.txt'), at('note', 'link.png'), at('note', 'img') + '/../../out.png']) await expect(ok(p), p).rejects.toThrow();
  });
});
