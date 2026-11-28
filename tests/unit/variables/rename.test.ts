// @vitest-environment happy-dom
// "Rename variable…": secrets move to their new vault key all or nothing. A failed vault read is an error (not
// "no secret"), and a roll-back only touches the pairs that were moved.
import { describe, expect, it } from 'vitest';
import { moveSecrets, restoreSecrets } from '../../../src/renderer/variables/rename';

function fakeVault(init: Record<string, string>, failOn?: (op: string, key: string) => boolean) {
  const data = new Map(Object.entries(init));
  const check = (op: string, key: string) => {
    if (failOn?.(op, key)) throw new Error(`vault ${op} ${key} failed`);
  };
  return {
    data,
    get: async (k: string) => (check('get', k), data.get(k)),
    set: async (k: string, v: string) => (check('set', k), void data.set(k, v)),
    remove: async (k: string) => (check('remove', k), void data.delete(k)),
  };
}
const all = (v: { data: Map<string, string> }) => Object.fromEntries(v.data);

describe('moveSecrets', () => {
  it('moves every secret that exists and returns those pairs', async () => {
    const v = fakeVault({ 'w::a': 'A', 'w::c': 'C' });
    expect(await moveSecrets([['w::a', 'w::a2'], ['w::b', 'w::b2'], ['w::c', 'w::c2']], v)).toEqual([['w::a', 'w::a2'], ['w::c', 'w::c2']]);
    expect(all(v)).toEqual({ 'w::a2': 'A', 'w::c2': 'C' });
  });

  it('a failed read throws (the secret is not skipped) and the ones moved so far go back', async () => {
    // w::c2 holds a stale entry of something else: it was never moved, so it must not be copied over w::c.
    const v = fakeVault({ 'w::a': 'A', 'w::b': 'B', 'w::c': 'C', 'w::c2': 'STALE' }, (op, k) => op === 'get' && k === 'w::b');
    await expect(moveSecrets([['w::a', 'w::a2'], ['w::b', 'w::b2'], ['w::c', 'w::c2']], v)).rejects.toThrow('vault get w::b failed');
    expect(all(v)).toEqual({ 'w::a': 'A', 'w::b': 'B', 'w::c': 'C', 'w::c2': 'STALE' });
  });

  it('a failure between set and remove: that pair goes back too', async () => {
    let failed = false;
    const v = fakeVault({ 'w::a': 'A', 'w::b': 'B' }, (op, k) => op === 'remove' && k === 'w::b' && !failed && (failed = true));
    await expect(moveSecrets([['w::a', 'w::a2'], ['w::b', 'w::b2']], v)).rejects.toThrow('remove');
    expect(all(v)).toEqual({ 'w::a': 'A', 'w::b': 'B' });
  });
});

describe('restoreSecrets', () => {
  it('puts back only the moved pairs; one failing pair does not stop the rest', async () => {
    const v = fakeVault({ 'w::a2': 'A', 'w::b2': 'B', 'w::c2': 'STALE', 'w::c': 'C' }, (op, k) => op === 'set' && k === 'w::a');
    await restoreSecrets([['w::a', 'w::a2'], ['w::b', 'w::b2']], v);
    expect(all(v)).toEqual({ 'w::a2': 'A', 'w::b': 'B', 'w::c2': 'STALE', 'w::c': 'C' });
  });
});
