// Use counts for the Targets panel (pure, unit-tested): how often each {{name}} is written in the notes,
// which names nothing defines (missing) and which variables no note uses (stale = 0 uses).
// Input = the matching lines of ONE literal search for `{{` (./Panel); no file is read here.
import { PLACEHOLDER_RE } from './resolve';

export interface Use {
  /** Occurrences in the lines given. */
  uses: number;
  /** Notes it occurs in. */
  notes: number;
  /** Every occurrence carries a `:default`, so it is never missing. */
  dflt: boolean;
}

export function countUses(lines: Array<{ path: string; text: string }>): Map<string, Use> {
  const out = new Map<string, Use>();
  const seen = new Set<string>(); // name + path
  for (const l of lines) {
    for (const m of l.text.matchAll(PLACEHOLDER_RE)) {
      const u = out.get(m[1]) ?? { uses: 0, notes: 0, dflt: true };
      u.uses++;
      if (m[2] === undefined) u.dflt = false;
      const key = `${m[1]}\n${l.path}`;
      if (!seen.has(key)) (seen.add(key), u.notes++);
      out.set(m[1], u);
    }
  }
  return out;
}

/** Used names that `defined` does not know (lookup().kind === null), most notes first. */
export function missingNames(uses: ReadonlyMap<string, Use>, defined: (name: string) => boolean): Array<{ name: string; notes: number }> {
  return [...uses]
    .filter(([name, u]) => !u.dflt && !defined(name))
    .map(([name, u]) => ({ name, notes: u.notes }))
    .sort((a, b) => b.notes - a.notes || a.name.localeCompare(b.name));
}

/** Count as shown: `99+` past 99; `12+` when the search was capped (a lower bound). */
export const showCount = (n: number, capped: boolean): string => (n > 99 ? '99+' : `${n}${capped ? '+' : ''}`);
