// Merge-conflict blocks in the editor: <<<<<<< / ||||||| / ======= / >>>>>>> lines and the two sides
// are tinted, and the <<<<<<< line offers "Accept current | Accept incoming | Accept both | Edit manually"
// (one undo step each). While a file has blocks a slim bar on top counts them, steps through them
// (Previous / Next, F8 / Shift-F8, wraps) and accepts one side everywhere. Files without markers pay one
// line scan when opened, then only the edited lines; no bar, no widgets.
import { EditorSelection, RangeSetBuilder, StateField, Transaction, type EditorState, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap, showPanel, type DecorationSet, type Panel, type ViewUpdate } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';

export interface ConflictBlock {
  /** 1-based line numbers. */
  start: number;
  base: number | null;
  mid: number;
  end: number;
}

const START = /^<{7}(?: |$)/;
const BASE = /^\|{7}(?: |$)/;
const MID = /^={7}$/;
const END = /^>{7}(?: |$)/;
// `<` `|` `=` `>`: most lines are rejected on their first character.
const isMarkerChar = (c: number) => c === 60 || c === 124 || c === 61 || c === 62;

export function findConflicts(doc: Text): ConflictBlock[] {
  const out: ConflictBlock[] = [];
  let cur: Partial<ConflictBlock> | null = null;
  let n = 0;
  for (const t of doc.iterLines()) {
    n++;
    if (!isMarkerChar(t.charCodeAt(0))) continue;
    if (START.test(t)) cur = { start: n, base: null };
    else if (!cur) continue;
    else if (BASE.test(t) && cur.mid === undefined) cur.base = n;
    else if (MID.test(t) && cur.mid === undefined) cur.mid = n;
    else if (END.test(t) && cur.mid !== undefined) {
      out.push({ start: cur.start!, base: cur.base ?? null, mid: cur.mid, end: n });
      cur = null;
    }
  }
  return out;
}

export type Side = 'current' | 'incoming' | 'both';

/** The change that keeps one side (or both) of a conflict block. */
export function resolveChange(doc: Text, b: ConflictBlock, side: Side): { from: number; to: number; insert: string } {
  const lines = (from: number, to: number) => {
    const out: string[] = [];
    for (let n = from; n <= to; n++) out.push(doc.line(n).text);
    return out;
  };
  const ours = lines(b.start + 1, (b.base ?? b.mid) - 1);
  const theirs = lines(b.mid + 1, b.end - 1);
  const keep = side === 'current' ? ours : side === 'incoming' ? theirs : [...ours, ...theirs];
  const from = doc.line(b.start).from;
  const endLine = doc.line(b.end);
  if (keep.length) return { from, to: endLine.to, insert: keep.join('\n') };
  // Nothing kept: drop the block together with one line break.
  if (endLine.to < doc.length) return { from, to: endLine.to + 1, insert: '' };
  return { from: Math.max(0, from - 1), to: endLine.to, insert: '' };
}

/** The block the 1-based `line` is in (marker lines included), or -1. */
export function conflictAt(blocks: readonly ConflictBlock[], line: number): number {
  return blocks.findIndex((b) => line >= b.start && line <= b.end);
}

/**
 * The block to step to from the 1-based `line`: inside a block that is its neighbour, otherwise the
 * nearest one in that direction. Wraps around; -1 when there are no blocks. `dir` 0 = the first one.
 */
export function conflictTarget(blocks: readonly ConflictBlock[], line: number, dir: 1 | -1 | 0): number {
  if (!blocks.length) return -1;
  if (dir === 0) return 0;
  const at = conflictAt(blocks, line);
  if (at >= 0) return (at + dir + blocks.length) % blocks.length;
  if (dir > 0) {
    const i = blocks.findIndex((b) => b.start > line);
    return i < 0 ? 0 : i;
  }
  for (let k = blocks.length - 1; k >= 0; k--) if (blocks[k].end < line) return k;
  return blocks.length - 1;
}

// ---- state -------------------------------------------------------------------------------------

const line = (cls: string) => Decoration.line({ class: cls });
const MARK = line('se-git-cf-marker');
const OURS = line('se-git-cf-ours');
const BASE_L = line('se-git-cf-base');
const THEIRS = line('se-git-cf-theirs');

interface Conflicts {
  blocks: ConflictBlock[];
  deco: DecorationSet;
}
const NONE: Conflicts = { blocks: [], deco: Decoration.none };

function build(doc: Text): Conflicts {
  const blocks = findConflicts(doc);
  if (!blocks.length) return NONE;
  const b = new RangeSetBuilder<Decoration>();
  for (const c of blocks) {
    for (let n = c.start; n <= c.end; n++) {
      const l = doc.line(n);
      const deco = n === c.start || n === c.mid || n === c.end || n === c.base ? MARK : n < (c.base ?? c.mid) ? OURS : n < c.mid ? BASE_L : THEIRS;
      b.add(l.from, l.from, deco);
      if (n === c.start) b.add(l.to, l.to, Decoration.widget({ widget: new Actions(c.start), side: 1 }));
    }
  }
  return { blocks, deco: b.finish() };
}

/** Did an edit create a marker-looking line? (Without blocks there is nothing else to update.) */
function touchesMarker(tr: Transaction): boolean {
  let hit = false;
  tr.changes.iterChangedRanges((_fa, _ta, fb, tb) => {
    const doc = tr.state.doc;
    for (let n = doc.lineAt(fb).number, last = doc.lineAt(tb).number; n <= last && !hit; n++) {
      const t = doc.line(n).text;
      hit = START.test(t) || MID.test(t) || END.test(t);
    }
  });
  return hit;
}

const field = StateField.define<Conflicts>({
  create: (state) => build(state.doc),
  update: (v, tr) => (tr.docChanged && (v.blocks.length || touchesMarker(tr)) ? build(tr.state.doc) : v),
  provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), showPanel.from(f, (v) => (v.blocks.length ? createBar : null))],
});

/** The blocks of this document (empty without a conflict, or when the extension is off). */
export const conflictBlocks = (state: EditorState): readonly ConflictBlock[] => state.field(field, false)?.blocks ?? NONE.blocks;
export const conflictCount = (state: EditorState): number => conflictBlocks(state).length;

// ---- commands ----------------------------------------------------------------------------------

const resolveAnnotations = () => [isolateHistory.of('full'), Transaction.userEvent.of('git.resolve')];
const headLine = (state: EditorState) => state.doc.lineAt(state.selection.main.head).number;

/** Keep one side of the conflict block that starts on 1-based line `start`. */
export function acceptConflict(view: EditorView, start: number, side: Side): boolean {
  if (view.state.readOnly) return false;
  const b = conflictBlocks(view.state).find((x) => x.start === start);
  if (!b) return false;
  view.dispatch({ changes: resolveChange(view.state.doc, b, side), annotations: resolveAnnotations() });
  return true;
}

/** Keep one side of the block the cursor is in. */
export function acceptAtCursor(view: EditorView, side: Side): boolean {
  const blocks = conflictBlocks(view.state);
  const at = conflictAt(blocks, headLine(view.state));
  return at >= 0 && acceptConflict(view, blocks[at].start, side);
}

/** Keep the same side of every block: one undo step. */
export function acceptAll(view: EditorView, side: 'current' | 'incoming'): boolean {
  const blocks = conflictBlocks(view.state);
  if (view.state.readOnly || !blocks.length) return false;
  view.dispatch({ changes: blocks.map((b) => resolveChange(view.state.doc, b, side)), annotations: resolveAnnotations() });
  return true;
}

/** Drop the marker lines, keep both sides' text and put the cursor at its start: trim and combine it by hand.
 *  (Not selected: the first key typed would wipe both sides.) */
export function editConflict(view: EditorView, start: number): boolean {
  if (view.state.readOnly) return false;
  const b = conflictBlocks(view.state).find((x) => x.start === start);
  if (!b) return false;
  const ch = resolveChange(view.state.doc, b, 'both');
  view.dispatch({
    changes: ch,
    selection: EditorSelection.cursor(ch.from),
    effects: EditorView.scrollIntoView(ch.from, { y: 'center' }),
    annotations: resolveAnnotations(),
  });
  view.focus();
  return true;
}

/** Cursor to the <<<<<<< line of the next / previous block (wraps); `0` = the first one. */
function goTo(view: EditorView, dir: 1 | -1 | 0): boolean {
  const blocks = conflictBlocks(view.state);
  const i = conflictTarget(blocks, headLine(view.state), dir);
  if (i < 0) return false;
  const pos = view.state.doc.line(blocks[i].start).from;
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }), userEvent: 'select' });
  return true;
}
export const nextConflict = (view: EditorView) => goTo(view, 1);
export const previousConflict = (view: EditorView) => goTo(view, -1);
export const firstConflict = (view: EditorView) => goTo(view, 0);

// ---- widgets: the buttons on the <<<<<<< line ---------------------------------------------------

class Actions extends WidgetType {
  constructor(readonly start: number) {
    super();
  }
  eq(o: Actions) {
    return o.start === this.start;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('span');
    wrap.className = 'se-git-cf-actions';
    const add = (label: string, cls: string, title: string, run: () => void) => {
      const b = wrap.appendChild(document.createElement('button'));
      b.type = 'button';
      b.className = `se-git-cf-btn ${cls}`;
      b.textContent = label;
      b.title = title;
      b.disabled = view.state.readOnly;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        e.preventDefault();
        run();
      });
    };
    add('Accept current', 'current', 'Keep the text above =======', () => acceptConflict(view, this.start, 'current'));
    add('Accept incoming', 'incoming', 'Keep the text below =======', () => acceptConflict(view, this.start, 'incoming'));
    add('Accept both', 'both', 'Keep both, current first', () => acceptConflict(view, this.start, 'both'));
    add('Edit manually', 'manual', 'Remove the markers, keep both texts, then edit them yourself', () => editConflict(view, this.start));
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

// ---- the bar on top ----------------------------------------------------------------------------

/** Buttons keep the editor's focus (mousedown) and hand it back after the click. */
function barButton(parent: HTMLElement, label: string, title: string, run: () => void, cls = '') {
  const b = parent.appendChild(document.createElement('button'));
  b.type = 'button';
  b.className = `se-git-cfbar-btn ${cls}`.trim();
  b.textContent = label;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', (e) => {
    e.preventDefault();
    run();
  });
  return b;
}

function createBar(view: EditorView): Panel {
  const dom = document.createElement('div');
  dom.className = 'se-git-cfbar';
  dom.setAttribute('role', 'toolbar');
  dom.setAttribute('aria-label', 'Merge conflicts');
  const count = dom.appendChild(document.createElement('span'));
  count.className = 'se-git-cfbar-count';
  count.setAttribute('role', 'status');
  const pos = dom.appendChild(document.createElement('span'));
  pos.className = 'se-git-cfbar-pos';
  const go = (fn: (v: EditorView) => boolean) => () => {
    fn(view);
    view.focus();
  };
  barButton(dom, '‹ Previous', 'Previous conflict (Shift+F8)', go(previousConflict), 'prev');
  barButton(dom, 'Next ›', 'Next conflict (F8)', go(nextConflict), 'next');
  dom.appendChild(document.createElement('span')).className = 'se-git-cfbar-sp';
  const all = [barButton(dom, 'Accept all current', 'Keep the current side of every conflict', go((v) => acceptAll(v, 'current')), 'all-current'), barButton(dom, 'Accept all incoming', 'Keep the incoming side of every conflict', go((v) => acceptAll(v, 'incoming')), 'all-incoming')];
  const refresh = (state: EditorState) => {
    const blocks = conflictBlocks(state);
    count.textContent = `${blocks.length} merge conflict${blocks.length === 1 ? '' : 's'}`;
    const at = conflictAt(blocks, headLine(state));
    pos.textContent = at >= 0 ? `Conflict ${at + 1} of ${blocks.length}` : '';
    for (const b of all) b.disabled = state.readOnly;
  };
  refresh(view.state);
  return {
    dom,
    top: true,
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.startState.readOnly !== u.state.readOnly) refresh(u.state);
    },
  };
}

const KEYS = keymap.of([
  { key: 'F8', run: nextConflict },
  { key: 'Shift-F8', run: previousConflict },
]);

export const conflictMarkers: Extension = [field, KEYS];
