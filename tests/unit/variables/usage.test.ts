// Targets panel oversight: use counts per {{name}}, missing names, the capped display.
import { describe, expect, it } from 'vitest';
import { countUses, missingNames, showCount } from '../../../src/renderer/variables/usage';

const L = (path: string, text: string) => ({ path, text });

describe('countUses', () => {
  it('counts every placeholder, and the notes it is in', () => {
    const u = countUses([L('a.md', 'ssh {{user}}@{{ip}} # {{user}}'), L('a.md', 'nmap {{ ip }}'), L('b.md', 'ping {{DC01.ip}} {{user}}')]);
    expect(u.get('user')).toEqual({ uses: 3, notes: 2, dflt: false });
    expect(u.get('ip')).toEqual({ uses: 2, notes: 1, dflt: false });
    expect(u.get('DC01.ip')).toEqual({ uses: 1, notes: 1, dflt: false });
    expect(u.get('old_host')).toBeUndefined(); // 0 uses = stale
  });

  it('ignores what is not a placeholder', () => {
    expect(countUses([L('a.md', '{{ }} {{1x}} {single} {{a b}}')]).size).toBe(0);
  });

  it('a name that always has a :default is not missing; one bare use makes it so', () => {
    const u = countUses([L('a.md', 'curl :{{port:8080}}'), L('b.md', '{{port:80}} {{domain}}')]);
    expect(u.get('port')?.dflt).toBe(true);
    const known = new Set(['user']);
    expect(missingNames(u, (n) => known.has(n))).toEqual([{ name: 'domain', notes: 1 }]);
    const v = countUses([L('a.md', '{{port:8080}}'), L('b.md', '{{port}}')]);
    expect(missingNames(v, () => false)).toEqual([{ name: 'port', notes: 2 }]);
  });

  it('missing: undefined names only, most notes first', () => {
    const u = countUses([L('a.md', '{{domain}} {{user}} {{zone}}'), L('b.md', '{{domain}}'), L('c.md', '{{domain}} {{alpha}}')]);
    expect(missingNames(u, (n) => n === 'user')).toEqual([
      { name: 'domain', notes: 3 },
      { name: 'alpha', notes: 1 },
      { name: 'zone', notes: 1 },
    ]);
  });
});

describe('showCount', () => {
  it('99+ past 99, a + when the search was capped', () => {
    expect(showCount(0, false)).toBe('0');
    expect(showCount(12, false)).toBe('12');
    expect(showCount(99, false)).toBe('99');
    expect(showCount(100, false)).toBe('99+');
    expect(showCount(12, true)).toBe('12+');
    expect(showCount(250, true)).toBe('99+');
  });
});
