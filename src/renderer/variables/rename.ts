// "Rename variable…" (lazy: arrives with ./retrofit-ui on the first use): the key in variables.md (vars, target
// fields, `secrets:` entries, every env; or the target itself) and every {{name}} / {{target.name}} in the
// notes that resolve against that variables file. Notes: a LITERAL replace per spelling found
// (`{{user}}`, `{{ user }}`, `{{user:root}}`) through replaceInFiles + one Undo toast; nothing from the
// folder becomes a RegExp. Secrets move to their new vault key.
import { isMarkdown } from '@shared/paths';
import { app } from '../app/app';
import * as ui from '../app/ui';
import { replaceInFiles, undoReplace, type UndoEntry } from '../search/replaceFiles';
import { splitName } from './map';
import type { VarDef, VarsFile } from './parse';
import { PLACEHOLDER_RE, vaultKeyFor } from './resolve';
import * as S from './store';
import { applyChange, mergeChanges, renameKeys, type TextChange } from './write';

export interface Rename {
  name?: [string, string];
  target?: [string, string];
}

const NAME = /^[A-Za-z_][\w-]*$/;
const BUILTINS = ['date', 'time', 'title', 'target', 'env'];
// The notes are read: past this many the rename is refused (a half rename leaves {{old}} without a value).
const MAX_NOTES = 500;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const fail = (err: unknown) => void app.toast(String((err as Error)?.message ?? err), 'error', 6000);

/** A placeholder's name after the rename (pure). */
export function renamed(name: string, targets: readonly string[], r: Rename): string {
  let [t, rest] = splitName(name, targets);
  if (t && r.target && same(t, r.target[0])) t = r.target[1];
  if (r.name && rest === r.name[0]) rest = r.name[1];
  return t ? `${t}.${rest}` : rest;
}

function allDefs(file: VarsFile): VarDef[] {
  const out: VarDef[] = [];
  for (const scope of [file, ...file.envs.values()]) {
    out.push(...scope.vars.values());
    for (const t of scope.targets.values()) out.push(...t.fields.values());
  }
  return out;
}
const allTargets = (file: VarsFile) => [file, ...file.envs.values()].flatMap((s) => [...s.targets.keys()]);

/** What the typed name means, or a message why not. */
function plan(file: VarsFile, old: string, typed: string): Rename | string {
  const targets = allTargets(file);
  const defs = allDefs(file);
  const [t, field] = splitName(old, targets);
  const dot = t ? typed.lastIndexOf('.') : -1;
  const nt = dot > 0 ? typed.slice(0, dot) : t;
  const nf = dot > 0 ? typed.slice(dot + 1) : typed;
  if (!NAME.test(nf) || (nt !== t && !NAME.test(nt ?? ''))) return 'Names start with a letter and use letters, digits, - and _';
  const r: Rename = {};
  if (nf !== field) {
    if (!defs.some((d) => d.name === field)) return `{{${field}}} is not defined in ${file.path}`;
    if (BUILTINS.includes(nf) || defs.some((d) => d.name === nf)) return `{{${nf}}} already exists`;
    r.name = [field, nf];
  }
  if (t && nt && nt !== t) {
    if (targets.some((x) => same(x, nt) && !same(x, t))) return `Target ${nt} already exists`;
    r.target = [t, nt];
  }
  return r;
}

type SecretStore = Pick<typeof S.vault, 'get' | 'set' | 'remove'>;

/** Moves each secret from its old key to its new one and returns the pairs it moved. All or nothing: a vault
 *  error (a failed read too: skipping it would leave that secret behind under the old name) puts the ones moved
 *  so far back and is thrown. */
export async function moveSecrets(pairs: ReadonlyArray<readonly [string, string]>, vault: SecretStore = S.vault): Promise<Array<[string, string]>> {
  const moved: Array<[string, string]> = [];
  try {
    for (const [from, to] of pairs) {
      const v = await vault.get(from);
      if (v === undefined) continue;
      await vault.set(to, v);
      moved.push([from, to]); // from here on the new key is ours to take back
      await vault.remove(from);
    }
  } catch (err) {
    await restoreSecrets(moved, vault);
    throw err;
  }
  return moved;
}

/** Puts moved secrets back under their old keys (best effort, pair by pair). Only pairs that WERE moved: what
 *  sits under any other new key is not this rename's and must never be copied over an old key. */
export async function restoreSecrets(moved: ReadonlyArray<readonly [string, string]>, vault: SecretStore = S.vault): Promise<void> {
  for (const [from, to] of moved) {
    try {
      const v = await vault.get(to);
      if (v === undefined) continue;
      await vault.set(from, v);
      await vault.remove(to);
    } catch {
      // the next pair still gets its chance
    }
  }
}

async function apply(varsPath: string, file: VarsFile, r: Rename): Promise<void> {
  const targets = allTargets(file);
  const swap = (m: RegExpMatchArray, rr: Rename) => {
    const to = renamed(m[1], targets, rr);
    return to === m[1] ? null : m[0].replace(m[1], () => to); // the name is the first thing after `{{`
  };
  // 1. The notes: which spelling is in which note (read once; nothing is written yet).
  const live = (p: string) => (app.docs.get(p) ? (app.editor?.getContent(p) ?? app.docs.get(p)!.content) : undefined);
  const notes = app.files.value.filter((p) => isMarkdown(p) && !S.isVarsFile(p) && !S.inTemplates(p) && S.nearestFile(p) === varsPath);
  const spellings = new Map<string, { to: string; paths: Set<string> }>();
  // All or nothing: a note that is not read would keep {{old}}, which has no value after the rename.
  if (notes.length > MAX_NOTES) throw new Error(`Too many notes to rename in (${notes.length}, the limit is ${MAX_NOTES}). Nothing was changed`);
  for (const path of notes) {
    const text = live(path) ?? (await app.backend.readFile(path).then((f) => f.content, () => null));
    if (text === null) throw new Error(`Could not read ${path}. Nothing was changed`);
    if (!text.includes('{{')) continue;
    // A note that defines the name in its own frontmatter keeps its bare {{name}}: that one is the note's.
    // {{target.name}} is never the note's, so one spelling gets the same new text in every note.
    const own = r.name && S.noteMeta(S.frontmatterIn(text))?.vars.has(r.name[0]);
    for (const m of text.matchAll(PLACEHOLDER_RE)) {
      const to = own && !splitName(m[1], targets)[0] ? null : swap(m, r);
      if (to) (spellings.get(m[0]) ?? spellings.set(m[0], { to, paths: new Set() }).get(m[0])!).paths.add(path);
    }
  }
  // 2. Secrets to their new vault key, then variables.md (keys + placeholders inside its values) as ONE change.
  const vs = S.vaultScope(varsPath);
  const moves = allDefs(file)
    .filter((d) => d.secret && !d.vaultKey)
    .map((d): [string, string] => [vaultKeyFor(d, vs), vaultKeyFor({ ...d, name: r.name && d.name === r.name[0] ? r.name[1] : d.name, target: d.target && r.target && same(d.target, r.target[0]) ? r.target[1] : d.target }, vs)])
    .filter(([a, b]) => a !== b);
  let moved: Array<[string, string]> = [];
  const vars: UndoEntry = { path: varsPath, before: '', after: '', open: !!app.docs.get(varsPath) };
  try {
    moved = await moveSecrets(moves); // a vault failure half-way has moved the first ones back before it throws
    await S.writeChange(varsPath, (text) => {
      const edits: TextChange[] = renameKeys(text, r);
      for (const m of text.matchAll(PLACEHOLDER_RE)) {
        const to = swap(m, r);
        if (to) edits.push({ from: m.index, to: m.index + m[0].length, insert: to });
      }
      const c = mergeChanges(text, edits.sort((a, b) => a.from - b.from));
      vars.before = text;
      vars.after = applyChange(text, c);
      return c;
    });
  } catch (err) {
    await restoreSecrets(moved); // variables.md was not written: the secrets go back to their old keys
    throw err;
  }
  const wasActive = r.target && S.activeTarget() && same(S.activeTarget()!, r.target[0]) ? S.activeTarget() : null;
  if (wasActive) S.setWsState({ target: r.target![1] });

  // 3. The notes.
  const undo = new Map<string, UndoEntry>();
  const errors: string[] = [];
  for (const [from, { to, paths }] of spellings) {
    const res = await replaceInFiles([...paths].map((path) => ({ path })), from, { literal: true, caseSensitive: true }, to);
    errors.push(...res.errors);
    // One entry per note for Undo: its text before the first replace, after the last.
    for (const u of res.undo) undo.set(u.path, { ...u, before: undo.get(u.path)?.before ?? u.before });
  }
  const entries = [...undo.values(), ...(vars.before !== vars.after ? [vars] : [])];
  const revert = async () => {
    const res = await undoReplace(entries);
    if (vars.before !== vars.after && !res.skipped.includes(varsPath)) {
      S.ingest(varsPath, vars.before);
      await moveSecrets(moved.map(([a, b]): [string, string] => [b, a]));
      if (wasActive) S.setWsState({ target: wasActive });
    }
    app.toast(res.skipped.length ? `Undid ${res.reverted} file(s); ${res.skipped.length} changed since and were skipped` : `Undid the rename in ${res.reverted} file(s)`, res.skipped.length ? 'info' : 'success');
  };
  const what = [r.name && `{{${r.name[0]}}} to {{${r.name[1]}}}`, r.target && `target ${r.target[0]} to ${r.target[1]}`].filter(Boolean).join(', ');
  const n = undo.size;
  const more = errors.length ? `; ${errors.length} skipped (${errors[0]})` : '';
  app.toast(`Renamed ${what} in ${n} note${n === 1 ? '' : 's'}${more}`, more ? 'info' : 'success', 15000, [{ label: 'Undo', run: () => void revert().catch(fail) }]);
}

/** Editor / panel right-click and the command `variables.rename`. Without a name: pick one first.
 *  Settles once the picker / prompt is up (callers hold typed keys until then), not when the rename is done. */
export async function renameVariable(ctx: string | null, name?: string): Promise<void> {
  const path = ctx ?? '_.md';
  await S.prepare(path);
  const varsPath = S.nearestFile(path);
  const file = S.fileData(varsPath);
  if (!varsPath || !file) return void app.toast(`No ${S.fileName()} to rename in`, 'info');
  if (!name) {
    const names = [...new Set(allDefs(file).map((d) => d.name))];
    if (!names.length) return void app.toast(`${varsPath} has no variables yet`, 'info');
    ui.picker.value = { title: 'Rename variable', items: names.map((n) => ({ label: n, run: () => void renameVariable(ctx, n) })) };
    return;
  }
  void ui.promptDialog(`Rename {{${name}}}`, name, 'New name', 'Rename').then((typed) => {
    if (!typed || typed === name) return;
    const r = plan(file, name, typed);
    if (typeof r === 'string') return void app.toast(r, 'info', 5000);
    if (!r.name && !r.target) return;
    return apply(varsPath, file, r).catch(fail);
  });
}
