// "Replace values with variables…" (lazy: loaded by the command): literal IPs, hosts, URLs, emails,
// users and secrets in old notes become {{placeholders}}. The checkbox list IS the preview; nothing else asks.
// This note = ONE editor change (one Ctrl+Z). Folder = one position-based pass per note + one Undo toast.
// Values are written before the notes change (vault, then variables.md): no {{x}} is left without a value.
import { useEffect, useState } from 'preact/hooks';
import { isMarkdown } from '@shared/paths';
import { app } from '../app/app';
import { prettyKey } from '../app/commands';
import { editFiles, undoReplace } from '../search/replaceFiles';
import { lookup, MASK, targetFields } from './resolve';
import { addedTargetName, findValues, groupHits, placeholderEdits, planRows, secretPrefix, type RetroHit, type RetroRow } from './retrofit';
import { frontmatterText, inTemplates, isVarsFile, nearestFile, scopeFor, vault } from './store';
import { openModal } from './ui';

// Same lazy chunk (both replace across notes): see `rename` in ./index.
export { renameVariable } from './rename';

type Mode = 'note' | 'folder';

// Folder mode reads the notes: past this many it says so and stops.
const MAX_NOTES = 500;

interface Scan {
  mode: Mode;
  rows: RetroRow[];
  /** Note mode: the text the hits belong to. */
  note?: { path: string; text: string; hits: RetroHit[] };
  /** Folder mode: the notes with a hit. */
  files: Array<{ path: string }>;
  capped: boolean;
  /** Secrets would only be kept in memory (browser mode, desktop without secure storage): their rows start unticked. */
  memoryVault: boolean;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fail = (err: unknown) => void app.toast(String((err as Error)?.message ?? err), 'error', 6000);
const isNote = (p: string) => isMarkdown(p) && !isVarsFile(p) && !inTemplates(p);

async function scan(mode: Mode, ctx: string): Promise<Scan> {
  await app.variables!.prepare(ctx);
  const all: RetroHit[] = [];
  const out: Scan = { mode, rows: [], files: [], capped: false, memoryVault: !vault.desktop || !(await vault.status()).available };
  const live = (p: string) => (app.docs.get(p) ? (app.editor?.getContent(p) ?? app.docs.get(p)!.content) : undefined);
  if (mode === 'note') {
    const text = live(ctx) ?? '';
    const hits = findValues(text);
    out.note = { path: ctx, text, hits };
    all.push(...hits);
  } else {
    // Only the notes that resolve against the same variables file.
    const vars = nearestFile(ctx);
    const paths = app.files.value.filter((p) => isNote(p) && nearestFile(p) === vars);
    out.capped = paths.length > MAX_NOTES;
    for (const path of paths.slice(0, MAX_NOTES)) {
      const text = live(path) ?? (await app.backend.readFile(path).then((f) => f.content, () => ''));
      const hits = findValues(text);
      if (!hits.length) continue;
      out.files.push({ path });
      all.push(...hits);
    }
  }
  const s = scopeFor(ctx, frontmatterText(ctx), null);
  const defined = (n: string) => {
    const k = lookup(s, n).kind;
    return k !== null && k !== 'builtin' && k !== 'default';
  };
  out.rows = planRows(groupHits(all), (v) => app.variables!.nameForValue(ctx, v), defined, (n, field) => !!targetFields(s.file, s.env, n)?.has(field));
  // A secret replaced in the notes while its value only lives in memory is gone after a reload: the user ticks it knowingly.
  if (out.memoryVault) out.rows = out.rows.map((r) => (r.secret ? { ...r, ticked: false } : r));
  return out;
}

async function apply(ctx: string, sc: Scan, picked: ReadonlySet<string>): Promise<void> {
  const rows = sc.rows.filter((r) => picked.has(r.value));
  // Secrets first (saveValues: vault, then the `secrets:` entry), then plain variables, then targets.
  const vars = rows.filter((r) => r.isNew && !r.target).sort((a, b) => Number(b.secret) - Number(a.secret));
  const renames = vars.length ? await app.variables!.saveValues(ctx, vars.map((r) => ({ name: r.name, value: r.value, secret: r.secret }))) : new Map<string, string>();
  const targets = rows.filter((r) => r.isNew && r.target);
  const added = targets.length ? (await app.variables!.addTargets(ctx, targets.map((r) => ({ ...r.target!, value: r.value })))).add : [];
  // The names really written, not the ones planned at scan time (variables.md can change while the dialog is open):
  // a target added under a suffixed name, or left out because its value was already there under some name.
  const final = (r: RetroRow) => (!r.isNew ? null : r.target ? (addedTargetName(r, added) ?? app.variables!.nameForValue(ctx, r.value)) : renames.get(r.name));
  const ph = (r: RetroRow) => `{{${final(r) ?? r.name}}}`;

  if (sc.note) {
    const { path, text, hits } = sc.note;
    if (!app.editor?.applyChanges || app.editor.getContent(path) !== text) return void app.toast('The note changed meanwhile. Nothing was replaced', 'info', 5000);
    const to = new Map(rows.map((r) => [r.value, ph(r)]));
    const edits = hits.filter((h) => to.has(h.value)).map((h) => ({ from: h.from, to: h.to, insert: to.get(h.value)! }));
    app.editor.applyChanges(path, edits); // one transaction = one undo step
    return void app.toast(`Replaced ${plural(edits.length, 'value')}. ${prettyKey('Mod-z')} brings them back`, 'success', 4000);
  }

  // One pass per note, from the hit positions in its CURRENT text (as note mode): a value is never replaced
  // inside a placeholder this replace put there (`admin` in {{admin.host}}), and a note edited meanwhile is rescanned.
  const to = new Map(rows.map((r) => [r.value, ph(r)]));
  const { replaced, errors, undo: entries } = await editFiles(sc.files, (text) => placeholderEdits(text, to));
  const revert = async () => {
    const r = await undoReplace(entries);
    app.toast(r.skipped.length ? `Undid ${r.reverted} file(s); ${r.skipped.length} changed since and were skipped` : `Undid replace in ${r.reverted} file(s)`, r.skipped.length ? 'info' : 'success');
  };
  const msg = `Replaced ${plural(replaced, 'value')} in ${plural(entries.length, 'note')}${errors.length ? `; ${plural(errors.length, 'note')} skipped (${errors[0]})` : ''}`;
  app.toast(msg, errors.length ? 'info' : 'success', 15000, entries.length ? [{ label: 'Undo', run: () => void revert().catch(fail) }] : undefined);
}

/** Command `variables.retrofit` and the Targets panel's button. */
export async function retrofit(): Promise<void> {
  const active = app.activePath.value;
  const note = active && isNote(active) ? active : null;
  const ctx = note ?? '_.md';
  const res = await openModal<{ scan: Scan; picked: Set<string> }>((close) => <RetrofitDialog ctx={ctx} hasNote={!!note} close={close} />);
  if (res) await apply(ctx, res.scan, res.picked).catch(fail);
}

function RetrofitDialog({ ctx, hasNote, close }: { ctx: string; hasNote: boolean; close: (v: { scan: Scan; picked: Set<string> } | null) => void }) {
  const [mode, setMode] = useState<Mode>(hasNote ? 'note' : 'folder');
  const [sc, setScan] = useState<Scan | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let live = true;
    setScan(null);
    scan(mode, ctx).then(
      (s) => live && (setScan(s), setPicked(new Set(s.rows.filter((r) => r.ticked).map((r) => r.value)))),
      (err) => (fail(err), close(null)),
    );
    return () => void (live = false);
  }, [mode]);
  const toggle = (v: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(v);
    else next.delete(v);
    setPicked(next);
  };
  const rows = sc?.rows ?? [];
  const n = rows.reduce((sum, r) => sum + (picked.has(r.value) ? r.count : 0), 0);
  return (
    <div class="se-overlay se-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close(null)}>
      <div
        class="se-dialog se-vars-targets se-vars-retro"
        role="dialog"
        aria-modal="true"
        aria-label="Replace values with variables"
        data-testid="vars-retrofit"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') (e.preventDefault(), close(null));
        }}
      >
        <div class="se-vars-retro-head">
          <h2 class="se-dialog-title">Replace values with variables</h2>
          <div class="se-vars-retro-mode" role="group" aria-label="Where">
            <button type="button" class={`se-btn small${mode === 'note' ? ' primary' : ''}`} aria-pressed={mode === 'note'} disabled={!hasNote} title={hasNote ? undefined : 'Open a note first'} onClick={() => setMode('note')}>
              This note
            </button>
            <button type="button" class={`se-btn small${mode === 'folder' ? ' primary' : ''}`} aria-pressed={mode === 'folder'} onClick={() => setMode('folder')}>
              Folder
            </button>
          </div>
        </div>
        <div class="se-vars-target-list" role="group" aria-label="Values found">
          {rows.map((r) => (
            <label class="se-vars-target-row" data-value={r.secret ? r.name : r.value} title={r.secret ? undefined : r.value}>
              <input type="checkbox" checked={picked.has(r.value)} onChange={(e) => toggle(r.value, (e.currentTarget as HTMLInputElement).checked)} />
              <span class="se-vars-retro-value">{r.secret ? `${secretPrefix(r.value)}${MASK}` : r.value}</span>
              <span class="se-vars-retro-count">×{r.count}</span>
              <span class="se-vars-target-detail">
                → {`{{${r.name}}}`}
                {r.secret ? ' (vault)' : r.kind === 'version' ? ' · looks like a version' : r.isNew ? (r.target ? ' · new target' : ' · new') : ''}
              </span>
            </label>
          ))}
          {!rows.length && <div class="se-picker-empty">{sc ? `No IPs, hosts, URLs, emails, users or secrets found in ${mode === 'note' ? 'this note' : 'the notes'}` : 'Looking…'}</div>}
        </div>
        {sc?.capped && <p class="se-dialog-msg">Only the first {MAX_NOTES} notes were read.</p>}
        {sc?.memoryVault && rows.some((r) => r.secret) && (
          <p class="se-dialog-msg" data-testid="vars-retrofit-memory">
            Secrets are not ticked: the vault is memory only here, the value would be lost on reload.
          </p>
        )}
        <div class="se-dialog-buttons">
          <button type="button" class="se-btn" onClick={() => close(null)}>
            Cancel
          </button>
          <button type="button" class="se-btn primary" data-testid="vars-retrofit-go" disabled={!n || !sc} onClick={() => close({ scan: sc!, picked })}>
            Replace {n || ''}
          </button>
        </div>
      </div>
    </div>
  );
}
