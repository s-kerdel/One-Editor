// "Paste scope" (pure, unit-tested): a pasted list of hosts → targets for variables.md.
// One line = `ip`, `host`, `name ip` or `ip name` (hosts-file order). Anything else (CIDR, ranges,
// IPv6, prose) is skipped and counted: the caller says so in a toast. No regex built from input.

export interface ScopeTarget {
  name: string;
  field: 'ip' | 'host';
  value: string;
}

const isIp = (s: string) => {
  const p = s.split('.');
  return p.length === 4 && p.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255);
};
// Per label, so no nested quantifier runs over a long pasted line. The last label needs a letter:
// `10.0.0.1-20` and `10.0.0.256` are a range and a typo, not host names.
const isHost = (s: string) => s.length <= 253 && /[A-Za-z][^.]*$/.test(s) && s.split('.').every((l) => /^[A-Za-z0-9_-]{1,63}$/.test(l) && l[0] !== '-' && !l.endsWith('-'));
/** Target names are placeholder names (`{{dc01.ip}}`): no dots, start with a letter or `_`. */
const isName = (s: string) => /^[A-Za-z_][\w-]{0,62}$/.test(s);
const nameOf = (value: string) => {
  if (isIp(value)) return `ip-${value.replace(/\./g, '-')}`;
  const label = value.split('.')[0];
  return isName(label) ? label : `host-${label}`;
};

/** One paste adds at most this many targets (a pasted /16 is 65 000 lines). */
export const MAX_SCOPE = 500;

/** Never overwrite: a target whose field holds ANOTHER value gets the next free name (`web01-2`); one that
 *  holds this value already is left out. `current` = the value now in variables.md ('' = no readable value). */
export function freeTargets<T extends { name: string; field: string; value: string }>(targets: readonly T[], current: (name: string, field: string) => string | undefined): { add: T[]; same: number; renamed: string[] } {
  const out = { add: [] as T[], same: 0, renamed: [] as string[] };
  const mine = new Map<string, string>();
  for (const t of targets) {
    let name = t.name;
    let cur: string | undefined;
    for (let k = 2; (cur = mine.get(`${name.toLowerCase()}.${t.field}`) ?? current(name, t.field)) !== undefined && cur !== t.value; k++) name = `${t.name}-${k}`;
    if (cur !== undefined) {
      out.same++;
      continue;
    }
    mine.set(`${name.toLowerCase()}.${t.field}`, t.value);
    out.add.push(name === t.name ? t : { ...t, name });
    if (name !== t.name) out.renamed.push(name);
  }
  return out;
}

export function parseScope(text: string): { targets: ScopeTarget[]; skipped: number } {
  const out = new Map<string, ScopeTarget>(); // same name twice: the later line wins
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/[\s,;]+/).filter(Boolean);
    let name: string | null = null;
    let value = parts[0];
    if (parts.length === 2) {
      // `name ip` / `name host`, or `ip name` as in a hosts file.
      if (isIp(parts[0]) && !isIp(parts[1])) [value, name] = parts;
      else [name, value] = parts;
      // A full host name in the name column: its first label names the target.
      if (!isName(name) && !isIp(name) && isHost(name)) name = nameOf(name);
    }
    const ip = isIp(value);
    if (parts.length > 2 || (!ip && !isHost(value)) || (name !== null && !isName(name))) {
      skipped++;
      continue;
    }
    name ??= nameOf(value);
    out.set(name.toLowerCase(), { name, field: ip ? 'ip' : 'host', value });
  }
  return { targets: [...out.values()], skipped };
}
