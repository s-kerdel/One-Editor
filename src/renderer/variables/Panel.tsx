// Targets panel (sidebar; part of the lazy variables chunk, re-exported by ./index): the targets of the
// variables.md the active note resolves against, and its top-level variables. A click on a row makes that
// target the active one; "Paste scope" adds targets from a list of IPs / hosts. It never opens itself.
// Oversight: a "used in N notes" / "unused" badge on every target and variable row (target fields too),
// MISSING (used, defined nowhere) and the Map (./Map), all from ONE literal search for `{{` — only while
// the panel (or the map) is open.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { isMarkdown } from '@shared/paths';
import { app } from '../app/app';
import { runCommand } from '../app/commands';
import { holdKeys } from '../app/lazy';
import { openContextMenu } from '../app/ui';
import { searchClient } from '../search/client';
import { buildMap } from './map';
import { lookup, MASK, targetFields, targetNames } from './resolve';
import { activeTarget, fileName, frontmatterText, inTemplates, isVarsFile, nearestFile, remembered, scopeFor, setWsState } from './store';
import { pasteScope, pillContext, targetSummary } from './ui';
import { countUses, missingNames, showCount } from './usage';

/** Set by ./index: the chip editor for a MISSING row. */
export const panelEdit: { run: ((anchor: HTMLElement, path: string, name: string) => void) | null } = { run: null };

// Past these the counts are lower bounds: shown with a `+`, and nothing is called stale.
const MAX_FILES = 500;
const MAX_ROWS = 200;

interface Scan {
  lines: Array<{ path: string; text: string }>;
  capped: boolean;
}

/** Every line with `{{` in a note, from the search index (no file is read here). */
function useScan(): Scan | null {
  const [scan, setScan] = useState<Scan | null>(null);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () =>
      void searchClient
        .search('{{', { literal: true, fuzzy: false, matchPaths: false, limit: MAX_FILES, maxMatchesPerFile: MAX_ROWS }, 'variables')
        .then((r) => {
          if (!live || !r || r.error) return;
          let capped = !!r.truncated;
          const lines: Scan['lines'] = [];
          for (const f of r.results) {
            if (!isMarkdown(f.path) || isVarsFile(f.path) || inTemplates(f.path)) continue;
            if (f.matches.length >= MAX_ROWS) capped = true;
            for (const m of f.matches) lines.push({ path: f.path, text: m.lineText });
          }
          setScan({ lines, capped });
        })
        .catch(() => {});
    const later = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, 500);
    };
    run();
    const offs = [app.events.on('variables:changed', later), app.events.on('doc:saved', later)];
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
      offs.forEach((o) => o());
    };
  }, []);
  return scan;
}

/** The active note's variables file with its uses: the panel's badges and the map (./Map) read this. */
export function useVarsMap() {
  const c = pillContext(); // re-renders on data / selection changes
  const names = targetNames(c.file, c.env);
  const scan = useScan();
  // Only the notes that resolve against this variables file.
  const lines = useMemo(() => (scan ? scan.lines.filter((l) => nearestFile(l.path) === c.varsPath) : null), [scan, c.varsPath]);
  const map = useMemo(
    () =>
      buildMap({
        targets: names.map((t) => ({ name: t, fields: [...(targetFields(c.file, c.env, t)?.keys() ?? [])] })),
        vars: [...(c.file?.vars.keys() ?? []), ...((c.env && c.file?.envs.get(c.env)?.vars.keys()) || [])],
        lines: lines ?? [],
      }),
    [lines, c.file, c.env],
  );
  return { c, names, scan, lines, map };
}

/** Badge text: how many notes use it. A capped search gives lower bounds, so nothing is called unused then. */
export const usedIn = (n: number, capped: boolean): string => (n === 0 && !capped ? 'unused' : `used in ${showCount(n, capped)} note${n === 1 && !capped ? '' : 's'}`);

export function TargetsPanel() {
  const { c, names, scan, lines, map } = useVarsMap();
  const cur = activeTarget();
  // Every name a note can write: top-level / environment vars and the targets' fields.
  const vars = [...map.count.keys()].filter((id) => id.startsWith('v:')).map((id) => id.slice(2));
  const uses = useMemo(() => (lines ? countUses(lines) : null), [lines]);
  const badge = (id: string, what: string) => {
    if (!scan) return null;
    const n = map.count.get(id) ?? 0;
    return (
      <span class={`se-tg-count${n ? '' : ' is-unused'}`} title={n ? what : 'Not used in any note'}>
        {usedIn(n, scan.capped)}
      </span>
    );
  };
  const notePath = c.path ?? fileName();
  const scope = scopeFor(notePath, c.path ? frontmatterText(c.path) : '', null);
  const rem = remembered();
  const missing = uses ? missingNames(uses, (n) => lookup(scope, n).kind !== null || rem.has(n)) : [];
  return (
    <div class="se-tg" data-testid="targets-panel">
      <div class="se-tg-head">
        <span class="se-tg-title">Targets</span>
        {names.length > 0 && (
          <button class="se-btn small" data-testid="targets-paste" onClick={() => void pasteScope()}>
            Paste scope
          </button>
        )}
        <button class="se-btn small" title={c.varsPath ? `Open ${c.varsPath}` : 'Create the variables file and open it'} onClick={() => void runCommand('variables.openFile')}>
          Open file
        </button>
      </div>
      <div class="se-tg-list">
        {names.map((t) => (
          <button class={`se-tg-row${t === cur ? ' active' : ''}`} data-target={t} aria-pressed={t === cur} title={t === cur ? `${t} is the active target` : `Make ${t} the active target`} onClick={() => setWsState({ target: t })}>
            <span class="se-tg-dot" />
            <span class="se-tg-name">{t}</span>
            <span class="se-tg-detail">{targetSummary(c.file, c.env, t)}</span>
            {badge(`t:${t}`, `Notes that use ${t}: by name ({{${t}.ip}}) or through a field of the active target ({{ip}})`)}
          </button>
        ))}
        {!names.length && (
          <div class="se-tg-empty">
            <p>No targets yet</p>
            <button class="se-btn primary large" data-testid="targets-paste" onClick={() => void pasteScope()}>
              Paste scope
            </button>
            <p class="se-tg-hint">Paste a list of IPs or host names. Then write {'{{ip}}'} in a note: it shows the active target’s value.</p>
          </div>
        )}
        {vars.length > 0 && (
          <>
            <div class="se-tg-title se-tg-sub">
              <span>Variables</span>
              <button class="se-btn small" data-testid="targets-map" title="Targets, the variables they provide and the notes that use them" onClick={() => void runCommand('variables.map')}>
                Map
              </button>
            </div>
            {vars.map((v) => {
              const l = lookup(scope, v);
              // Only a plain placeholder name becomes a query: a YAML key from the folder like `x /(a+)+$/` would
              // be read as a regex token by the search. A plain name has no query syntax, so it is searched literally.
              const search = /^[A-Za-z_][\w.-]*$/.test(v) ? () => app.openSearch?.(`{{${v}`) : undefined;
              return (
                <button
                  class="se-tg-var"
                  data-var={v}
                  title={search ? `Search {{${v}}} in notes. Right-click to rename` : 'Not a valid placeholder name: no search. Right-click to rename'}
                  onClick={search}
                  onContextMenu={(e) =>
                    openContextMenu(e, [
                      ...(search ? [{ label: 'Search in notes', icon: 'search' as const, run: search }] : []),
                      { label: 'Rename variable…', icon: 'braces', run: () => holdKeys(import('./retrofit-ui').then((m) => m.renameVariable(c.path, v))) },
                    ])
                  }
                >
                  <span class="se-tg-name">{v}</span>
                  <span class="se-tg-detail">{l.secret ? MASK : (l.value ?? '')}</span>
                  {badge(`v:${v}`, `{{${v}}} is written ${uses?.get(v)?.uses ?? 0}× in these notes. Click to list them`)}
                </button>
              );
            })}
          </>
        )}
        {missing.length > 0 && (
          <>
            <div class="se-tg-title se-tg-sub">Missing</div>
            {missing.map((m) => (
              <button class="se-tg-var se-tg-missing" data-missing={m.name} title={`{{${m.name}}} is not defined. Click to add it`} onClick={(e) => panelEdit.run?.(e.currentTarget, notePath, m.name)}>
                <span class="se-tg-name">{`{{${m.name}}}`}</span>
                <span class="se-tg-detail" />
                <span class="se-tg-count">{usedIn(m.notes, scan!.capped)}</span>
              </button>
            ))}
          </>
        )}
        <button class="se-btn small se-tg-retro" data-testid="targets-retrofit" title="Turn IPs, hosts, users and secrets written in your notes into {{variables}}" onClick={() => void runCommand('variables.retrofit')}>
          Replace values in notes…
        </button>
      </div>
    </div>
  );
}
