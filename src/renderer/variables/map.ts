// Map of a variables file (pure, unit-tested): targets → the variables they provide (fields) → the notes
// that use them. Also the "used in N notes" counts of the Targets panel. Input = the lines of the ONE
// literal `{{` search the panel already does; no file is read here. Fixed columns, no simulation.
import { PLACEHOLDER_RE } from './resolve';

export interface MapNode {
  /** `t:<target>`, `v:<variable>`, `n:<note path>`, `more:<col>`. */
  id: string;
  kind: 'target' | 'var' | 'note' | 'more';
  label: string;
  col: 0 | 1 | 2;
  row: number;
}
export interface MapEdge {
  from: string;
  to: string;
}
export interface VarsMap {
  nodes: MapNode[];
  edges: MapEdge[];
  /** Notes per `t:` / `v:` id (every one, also those past the caps); variables used per `n:` id. */
  count: Map<string, number>;
}
export interface MapInput {
  targets: Array<{ name: string; fields: string[] }>;
  /** Variables that are not target fields (top-level and environment `vars`). */
  vars: string[];
  lines: Array<{ path: string; text: string }>;
  /** Notes shown (most variables first); the rest is one "+N more" node. */
  maxNotes?: number;
  /** Targets / variables shown per column. */
  max?: number;
}

/** `dc01.ip` → ['dc01', 'ip'] when `dc01` is a target (the longest target name wins, as in lookup()). */
export function splitName(name: string, targets: readonly string[]): [string | null, string] {
  for (let i = name.lastIndexOf('.'); i > 0; i = name.lastIndexOf('.', i - 1)) {
    const head = name.slice(0, i).toLowerCase();
    if (targets.some((t) => t.toLowerCase() === head)) return [name.slice(0, i), name.slice(i + 1)];
  }
  return [null, name];
}

export function buildMap(i: MapInput): VarsMap {
  const tnames = i.targets.map((t) => t.name);
  const vars = [...new Set([...i.targets.flatMap((t) => t.fields), ...i.vars])];
  const usedBy = new Map<string, Set<string>>(vars.map((v) => [v, new Set()])); // variable → notes
  const namedBy = new Map<string, Set<string>>(tnames.map((t) => [t.toLowerCase(), new Set()])); // {{target.x}} → notes
  const perNote = new Map<string, Set<string>>();
  for (const l of i.lines) {
    for (const m of l.text.matchAll(PLACEHOLDER_RE)) {
      const [t, rest] = splitName(m[1], tnames);
      if (t) namedBy.get(t.toLowerCase())!.add(l.path);
      if (!usedBy.has(rest)) continue;
      usedBy.get(rest)!.add(l.path);
      (perNote.get(l.path) ?? perNote.set(l.path, new Set()).get(l.path)!).add(rest);
    }
  }
  const count = new Map<string, number>();
  for (const [v, s] of usedBy) count.set(`v:${v}`, s.size);
  for (const t of i.targets) {
    // By name ({{dc01.ip}}), or through a field it provides ({{ip}} = the active target's).
    const s = new Set(namedBy.get(t.name.toLowerCase()));
    for (const f of t.fields) usedBy.get(f)!.forEach((p) => s.add(p));
    count.set(`t:${t.name}`, s.size);
  }
  const notes = [...perNote].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]));
  for (const [p, s] of notes) count.set(`n:${p}`, s.size);

  const nodes: MapNode[] = [];
  const shown = new Set<string>();
  const column = (col: 0 | 1 | 2, kind: MapNode['kind'], all: Array<{ id: string; label: string }>, max: number) => {
    all.slice(0, max).forEach((n, row) => (nodes.push({ ...n, kind, col, row }), shown.add(n.id)));
    if (all.length > max) nodes.push({ id: `more:${col}`, kind: 'more', label: `+${all.length - max} more`, col, row: max });
  };
  const max = i.max ?? 60;
  column(0, 'target', tnames.map((t) => ({ id: `t:${t}`, label: t })), max);
  column(1, 'var', vars.map((v) => ({ id: `v:${v}`, label: v })), max);
  column(2, 'note', notes.map(([p]) => ({ id: `n:${p}`, label: p.replace(/^.*\//, '').replace(/\.md$/i, '') })), i.maxNotes ?? 12);

  const edges: MapEdge[] = [];
  const link = (from: string, to: string) => shown.has(from) && shown.has(to) && edges.push({ from, to });
  for (const t of i.targets) for (const f of t.fields) link(`t:${t.name}`, `v:${f}`);
  for (const [p, s] of notes) for (const v of s) link(`v:${v}`, `n:${p}`);
  return { nodes, edges, count };
}
