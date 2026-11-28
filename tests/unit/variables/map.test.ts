// Variables map: targets → variables (fields) → notes, the "used in N notes" counts and the caps.
import { describe, expect, it } from 'vitest';
import { buildMap, splitName } from '../../../src/renderer/variables/map';

const L = (path: string, text: string) => ({ path, text });
const TARGETS = [
  { name: 'dc01', fields: ['ip', 'os'] },
  { name: 'web01', fields: ['host'] },
];

describe('splitName', () => {
  it('splits off a target name (any case); other dotted names stay whole', () => {
    expect(splitName('DC01.ip', ['dc01'])).toEqual(['DC01', 'ip']);
    expect(splitName('a.b.ip', ['a', 'a.b'])).toEqual(['a.b', 'ip']);
    expect(splitName('user.name', ['dc01'])).toEqual([null, 'user.name']);
    expect(splitName('ip', ['ip'])).toEqual([null, 'ip']);
  });
});

describe('buildMap', () => {
  const lines = [L('ops/a.md', 'ssh {{user}}@{{ip}} # {{user}}'), L('ops/a.md', 'ping {{ DC01.ip }}'), L('b.md', 'curl {{host:localhost}} {{nope}}'), L('c.md', 'id {{user}}')];
  const m = buildMap({ targets: TARGETS, vars: ['user', 'stale'], lines });

  it('three columns in a fixed order: targets, variables (fields first), notes (most variables first)', () => {
    const col = (c: number) => m.nodes.filter((n) => n.col === c).map((n) => [n.id, n.row, n.label]);
    expect(col(0)).toEqual([['t:dc01', 0, 'dc01'], ['t:web01', 1, 'web01']]);
    expect(col(1)).toEqual([['v:ip', 0, 'ip'], ['v:os', 1, 'os'], ['v:host', 2, 'host'], ['v:user', 3, 'user'], ['v:stale', 4, 'stale']]);
    expect(col(2)).toEqual([['n:ops/a.md', 0, 'a'], ['n:b.md', 1, 'b'], ['n:c.md', 2, 'c']]);
    expect(m.nodes.every((n) => n.kind === (['target', 'var', 'note'] as const)[n.col])).toBe(true);
  });

  it('links a target to its fields and a variable to the notes that write it; undefined names are left out', () => {
    const e = m.edges.map((x) => `${x.from}>${x.to}`);
    expect(e).toEqual(['t:dc01>v:ip', 't:dc01>v:os', 't:web01>v:host', 'v:user>n:ops/a.md', 'v:ip>n:ops/a.md', 'v:host>n:b.md', 'v:user>n:c.md']);
    expect(m.nodes.some((n) => n.label === 'nope')).toBe(false);
  });

  it('counts notes: a variable by its uses, a target by name or through a field', () => {
    expect(m.count.get('v:user')).toBe(2);
    expect(m.count.get('v:ip')).toBe(1);
    expect(m.count.get('v:stale')).toBe(0);
    expect(m.count.get('t:dc01')).toBe(1); // a.md: {{ip}} and {{DC01.ip}}
    expect(m.count.get('t:web01')).toBe(1); // b.md: {{host}}
    expect(m.count.get('n:ops/a.md')).toBe(2); // user, ip
  });

  it('caps each column with a "+N more" node; counts still cover everything; no edge to a hidden node', () => {
    const c = buildMap({ targets: TARGETS, vars: ['user'], lines, maxNotes: 1, max: 1 });
    expect(c.nodes.map((n) => n.label)).toEqual(['dc01', '+1 more', 'ip', '+3 more', 'a', '+2 more']);
    expect(c.nodes.filter((n) => n.kind === 'more').map((n) => [n.id, n.row])).toEqual([['more:0', 1], ['more:1', 1], ['more:2', 1]]);
    expect(c.edges).toEqual([{ from: 't:dc01', to: 'v:ip' }, { from: 'v:ip', to: 'n:ops/a.md' }]);
    expect(c.count.get('v:user')).toBe(2);
  });

  it('an empty file gives an empty map', () => {
    expect(buildMap({ targets: [], vars: [], lines })).toEqual({ nodes: [], edges: [], count: new Map() });
  });
});
