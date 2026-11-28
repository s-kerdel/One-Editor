// "Variables: Show map" (part of the lazy variables chunk, no chunk of its own: see `rename` in ./index): targets → the variables they provide → the
// notes that use them, as inline SVG in three fixed columns (./map builds the nodes; no simulation, no
// dependency). Click: target = make it active, variable = edit its value, note = open it.
import { useState } from 'preact/hooks';
import { app } from '../app/app';
import type { MapNode } from './map';
import { panelEdit, usedIn, useVarsMap } from './Panel';
import { envNames } from './resolve';
import { fileName, setWsState } from './store';
import { openModal } from './ui';

const W = 216; // node
const H = 22;
const PITCH = 28;
const GAP = 44; // between columns: room for the lines
const TOP = 24;
const HEADS = ['Targets', 'Variables', 'Notes'];
const x = (col: number) => 4 + col * (W + GAP);
const y = (row: number) => TOP + row * PITCH;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export const openMap = () => openModal<void>((close) => <MapDialog close={() => close(null)} />);

function MapDialog({ close }: { close: () => void }) {
  const { c, scan, map } = useVarsMap();
  const [hot, setHot] = useState<string | null>(null);
  const at = new Map(map.nodes.map((n) => [n.id, n]));
  const rows = Math.max(1, ...map.nodes.map((n) => n.row + 1));
  const envs = envNames(c.file);
  const capped = !!scan?.capped;
  const go = (n: MapNode) => {
    const name = n.id.slice(2);
    if (n.kind === 'target') return setWsState({ target: name });
    if (n.kind === 'more') return;
    close();
    if (n.kind === 'note') return void app.openFile(name);
    // After this dialog is gone (one overlay at a time); the editor hangs off the target pill.
    const pill = document.querySelector<HTMLElement>('[data-testid="vars-target"]');
    if (pill) setTimeout(() => panelEdit.run?.(pill, c.path ?? fileName(), name), 0);
  };
  const tip = (n: MapNode) => {
    const k = map.count.get(n.id) ?? 0;
    if (n.kind === 'target') return `Target ${n.label}, ${usedIn(k, capped)}. Click to make it the active target`;
    if (n.kind === 'var') return `Variable ${n.label}, ${usedIn(k, capped)}. Click to edit its value`;
    if (n.kind === 'note') return `Note ${n.id.slice(2)}, uses ${k} variable${k === 1 ? '' : 's'}. Click to open it`;
    return `${n.label} not shown`;
  };
  return (
    <div class="se-overlay se-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        class="se-dialog se-vmap"
        role="dialog"
        aria-modal="true"
        aria-label="Variables map"
        data-testid="vars-map"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') (e.preventDefault(), close());
        }}
      >
        <h2 class="se-dialog-title">Variables map</h2>
        {envs.length > 0 && (
          <div class="se-vmap-envs" role="group" aria-label="Environments">
            {envs.map((e) => (
              <button type="button" class={`se-btn small${e === c.env ? ' primary' : ''}`} aria-pressed={e === c.env} title={`Environment ${e}. Click to switch to it`} onClick={() => setWsState({ env: e })}>
                {e}
              </button>
            ))}
          </div>
        )}
        {map.nodes.length ? (
          <div class="se-vmap-scroll">
            <svg width={x(2) + W + 4} height={y(rows) + 4} role="group" aria-label="Targets, the variables they provide and the notes that use them">
              {HEADS.map((h, i) => (
                <text class="se-vmap-head" x={x(i) + 2} y={14}>
                  {h}
                </text>
              ))}
              {map.edges.map((e) => {
                const a = at.get(e.from)!;
                const b = at.get(e.to)!;
                const [x1, y1, x2, y2] = [x(a.col) + W, y(a.row) + H / 2, x(b.col), y(b.row) + H / 2];
                return <path class={`se-vmap-edge${hot === e.from || hot === e.to ? ' hot' : ''}`} d={`M${x1},${y1} C${x1 + GAP / 2},${y1} ${x2 - GAP / 2},${y2} ${x2},${y2}`} />;
              })}
              {map.nodes.map((n) => {
                const k = map.count.get(n.id);
                const active = n.kind === 'target' && n.label === c.target;
                return (
                  <g
                    class={`se-vmap-node is-${n.kind}${active ? ' active' : ''}`}
                    data-node={n.id}
                    role={n.kind === 'more' ? undefined : 'button'}
                    tabIndex={n.kind === 'more' ? undefined : 0}
                    aria-label={tip(n)}
                    aria-pressed={n.kind === 'target' ? active : undefined}
                    transform={`translate(${x(n.col)},${y(n.row)})`}
                    onMouseEnter={() => setHot(n.id)}
                    onMouseLeave={() => setHot(null)}
                    onFocus={() => setHot(n.id)}
                    onClick={() => go(n)}
                    onKeyDown={(e) => {
                      // preventDefault: the key must not also reach what gets the focus next (the editor).
                      if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), go(n));
                    }}
                  >
                    <title>{tip(n)}</title>
                    <rect width={W} height={H} rx={3} />
                    <text x={8} y={15}>
                      {cut(n.label, k === undefined ? 30 : 24)}
                    </text>
                    {k !== undefined && scan && (
                      <text class="se-vmap-n" x={W - 8} y={15} text-anchor="end">
                        {n.kind === 'note' ? k : k || '·'}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        ) : (
          <p class="se-dialog-msg">Nothing to map yet: add targets or variables to {c.varsPath ?? fileName()} first.</p>
        )}
        <p class="se-dialog-msg se-vmap-hint">The number is how many notes use it (for a note: how many variables it uses). Click a target to make it active, a variable to edit it, a note to open it.</p>
        <div class="se-dialog-buttons">
          <button type="button" class="se-btn primary" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
