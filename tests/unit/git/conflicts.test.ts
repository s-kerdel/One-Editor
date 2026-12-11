// @vitest-environment happy-dom
// Merge-conflict blocks: parsing, the one-side changes, wrap-around navigation and the editor extension
// (tinted blocks, the bar on top, Accept all, Edit manually, one undo step each) on a real EditorView.
import { describe, it, expect, afterEach } from 'vitest';
import { EditorState, Text } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { history, undo } from '@codemirror/commands';
import {
  acceptAll,
  acceptAtCursor,
  acceptConflict,
  conflictAt,
  conflictBlocks,
  conflictCount,
  conflictMarkers,
  conflictTarget,
  editConflict,
  findConflicts,
  firstConflict,
  nextConflict,
  previousConflict,
  resolveChange,
  type ConflictBlock,
} from '../../../src/renderer/git/conflicts';

const text = (s: string) => Text.of(s.split('\n'));
const block = (start: number, mid: number, end: number, base: number | null = null): ConflictBlock => ({ start, base, mid, end });
const apply = (doc: string, b: ConflictBlock, side: 'current' | 'incoming' | 'both') => {
  const d = text(doc);
  const c = resolveChange(d, b, side);
  return doc.slice(0, c.from) + c.insert + doc.slice(c.to);
};

// Three blocks, the second one with a diff3 base section.
const THREE = [
  'top', //                 1
  '<<<<<<< HEAD', //        2
  'a-ours', //              3
  '=======', //             4
  'a-theirs', //            5
  '>>>>>>> other', //       6
  'middle', //              7
  '<<<<<<< HEAD', //        8
  'b-ours', //              9
  '||||||| base', //       10
  'b-base', //             11
  '=======', //            12
  'b-theirs', //           13
  '>>>>>>> other', //      14
  'gap', //                15
  '<<<<<<< HEAD', //       16
  'c-ours', //             17
  '=======', //            18
  'c-theirs', //           19
  '>>>>>>> other', //      20
  'bottom', //             21
].join('\n');

describe('findConflicts', () => {
  it('finds every block with its marker lines (1-based), base section included', () => {
    expect(findConflicts(text(THREE))).toEqual([block(2, 4, 6), block(8, 12, 14, 10), block(16, 18, 20)]);
  });

  it('a document without markers has none', () => {
    expect(findConflicts(text('a\n\nb\n=======\n'))).toEqual([]);
    expect(findConflicts(text(''))).toEqual([]);
  });

  it('counts lines right across empty lines', () => {
    expect(findConflicts(text('\n\n<<<<<<< a\n\n=======\n\n>>>>>>> b\n\n'))).toEqual([block(3, 5, 7)]);
  });

  it('ignores incomplete or out-of-order markers', () => {
    expect(findConflicts(text('<<<<<<< a\nx\n=======\ny'))).toEqual([]); // no end
    expect(findConflicts(text('x\n=======\ny\n>>>>>>> b'))).toEqual([]); // no start
    expect(findConflicts(text('<<<<<<< a\nx\n>>>>>>> b'))).toEqual([]); // end before the middle
    expect(findConflicts(text('<<<<<<<<\nx\n=======\ny\n>>>>>>>'))).toEqual([]); // eight <: not a marker
    expect(findConflicts(text('<<<<<<<x\n=======\n>>>>>>> b'))).toEqual([]); // text glued to the marker
  });

  it('a new start line restarts an unfinished block (nested / re-pasted markers)', () => {
    expect(findConflicts(text('<<<<<<< a\nx\n<<<<<<< b\ny\n=======\nz\n>>>>>>> c'))).toEqual([block(3, 5, 7)]);
  });

  it('reads CRLF text as plain lines', () => {
    // CodeMirror splits the document itself: no \r is left on the marker lines.
    const s = EditorState.create({ doc: 'a\r\n<<<<<<< HEAD\r\nx\r\n=======\r\ny\r\n>>>>>>> o\r\n' });
    expect(findConflicts(s.doc)).toEqual([block(2, 4, 6)]);
  });
});

describe('resolveChange', () => {
  const doc = 'top\n<<<<<<< HEAD\nours 1\nours 2\n=======\ntheirs\n>>>>>>> o\nend';
  const b = block(2, 5, 7);

  it('current / incoming / both keep exactly those lines', () => {
    expect(apply(doc, b, 'current')).toBe('top\nours 1\nours 2\nend');
    expect(apply(doc, b, 'incoming')).toBe('top\ntheirs\nend');
    expect(apply(doc, b, 'both')).toBe('top\nours 1\nours 2\ntheirs\nend');
  });

  it('drops the diff3 base section', () => {
    const d3 = 'x\n<<<<<<< HEAD\nours\n||||||| base\nold\n=======\ntheirs\n>>>>>>> o\ny';
    const b3 = block(2, 6, 8, 4);
    expect(apply(d3, b3, 'current')).toBe('x\nours\ny');
    expect(apply(d3, b3, 'incoming')).toBe('x\ntheirs\ny');
    expect(apply(d3, b3, 'both')).toBe('x\nours\ntheirs\ny');
  });

  it('an empty side removes the block with one line break', () => {
    const d = 'a\n<<<<<<< HEAD\n=======\nnew\n>>>>>>> o\nb';
    expect(apply(d, block(2, 3, 5), 'current')).toBe('a\nb');
    expect(apply(d, block(2, 3, 5), 'incoming')).toBe('a\nnew\nb');
  });

  it('an empty side at the very end of the document leaves no stray line break', () => {
    const d = 'a\n<<<<<<< HEAD\n=======\nnew\n>>>>>>> o';
    expect(apply(d, block(2, 3, 5), 'current')).toBe('a');
    expect(apply('<<<<<<< HEAD\n=======\nnew\n>>>>>>> o', block(1, 2, 4), 'current')).toBe('');
  });
});

describe('conflictTarget', () => {
  const blocks = [block(2, 4, 6), block(8, 12, 14, 10), block(16, 18, 20)];

  it('conflictAt: marker lines count as inside, the gaps do not', () => {
    expect([1, 2, 4, 6, 7, 8, 14, 15, 20, 21].map((l) => conflictAt(blocks, l))).toEqual([-1, 0, 0, 0, -1, 1, 1, -1, 2, -1]);
  });

  it('outside a block: the nearest one in that direction, wrapping around', () => {
    expect(conflictTarget(blocks, 1, 1)).toBe(0);
    expect(conflictTarget(blocks, 7, 1)).toBe(1);
    expect(conflictTarget(blocks, 21, 1)).toBe(0); // past the last: wraps
    expect(conflictTarget(blocks, 21, -1)).toBe(2);
    expect(conflictTarget(blocks, 15, -1)).toBe(1);
    expect(conflictTarget(blocks, 1, -1)).toBe(2); // before the first: wraps
  });

  it('inside a block: its neighbour, wrapping around', () => {
    expect(conflictTarget(blocks, 3, 1)).toBe(1);
    expect(conflictTarget(blocks, 3, -1)).toBe(2);
    expect(conflictTarget(blocks, 18, 1)).toBe(0);
    expect(conflictTarget(blocks, 18, -1)).toBe(1);
  });

  it('one block: it stays the target; none: -1; dir 0 = the first', () => {
    expect(conflictTarget([block(2, 4, 6)], 3, 1)).toBe(0);
    expect(conflictTarget([block(2, 4, 6)], 9, -1)).toBe(0);
    expect(conflictTarget([], 1, 1)).toBe(-1);
    expect(conflictTarget(blocks, 19, 0)).toBe(0);
  });
});

// ---- on a real view -------------------------------------------------------------------------------

let view: EditorView;
afterEach(() => view?.destroy());

function mount(doc: string, extra: import('@codemirror/state').Extension = []) {
  document.body.innerHTML = '<div id="host"></div>';
  view = new EditorView({ parent: document.getElementById('host')!, state: EditorState.create({ doc, extensions: [history(), conflictMarkers, extra] }) });
  // happy-dom fires `selectionchange` synchronously, which re-enters CodeMirror's update once the view has focus.
  view.focus = () => {};
  return view;
}
const docText = () => view.state.doc.toString();
const headLine = () => view.state.doc.lineAt(view.state.selection.main.head).number;
const cursorAtLine = (n: number) => view.dispatch({ selection: { anchor: view.state.doc.line(n).from } });
const bar = () => view.dom.querySelector<HTMLElement>('.se-git-cfbar');
const barButton = (cls: string) => bar()!.querySelector<HTMLButtonElement>(`.se-git-cfbar-btn.${cls}`)!;

describe('conflict extension', () => {
  it('tints the blocks and shows the bar with the count', () => {
    mount(THREE);
    expect(conflictCount(view.state)).toBe(3);
    expect(view.dom.querySelectorAll('.cm-line.se-git-cf-marker')).toHaveLength(3 * 3 + 1); // + the ||||||| line
    expect(view.dom.querySelectorAll('.cm-line.se-git-cf-base')).toHaveLength(1);
    expect(view.dom.querySelectorAll('.se-git-cf-actions')).toHaveLength(3);
    expect(bar()!.querySelector('.se-git-cfbar-count')!.textContent).toBe('3 merge conflicts');
  });

  it('a document without markers has no bar, no tint, no widgets', () => {
    mount('plain\ntext\n');
    expect(conflictCount(view.state)).toBe(0);
    expect(bar()).toBeNull();
    expect(view.dom.querySelector('.se-git-cf-actions, .se-git-cf-marker')).toBeNull();
    expect(nextConflict(view)).toBe(false);
    expect(previousConflict(view)).toBe(false);
    expect(firstConflict(view)).toBe(false);
    expect(acceptAll(view, 'current')).toBe(false);
    expect(acceptAtCursor(view, 'current')).toBe(false);
    expect(docText()).toBe('plain\ntext\n');
  });

  it('is off (no state, no bar) without the extension', () => {
    document.body.innerHTML = '<div id="host"></div>';
    view = new EditorView({ parent: document.getElementById('host')!, state: EditorState.create({ doc: THREE }) });
    expect(conflictBlocks(view.state)).toEqual([]);
    expect(bar()).toBeNull();
  });

  it('next / previous move the cursor to the <<<<<<< line and wrap', () => {
    mount(THREE);
    cursorAtLine(1);
    expect(nextConflict(view)).toBe(true);
    expect(headLine()).toBe(2);
    nextConflict(view);
    expect(headLine()).toBe(8);
    nextConflict(view);
    expect(headLine()).toBe(16);
    nextConflict(view); // wraps
    expect(headLine()).toBe(2);
    previousConflict(view); // wraps back
    expect(headLine()).toBe(16);
    previousConflict(view);
    expect(headLine()).toBe(8);
    expect(view.state.selection.main.empty).toBe(true);
    expect(view.state.selection.main.head).toBe(view.state.doc.line(8).from);
  });

  it('firstConflict lands on the first block wherever the cursor is', () => {
    mount(THREE);
    cursorAtLine(19);
    firstConflict(view);
    expect(headLine()).toBe(2);
  });

  it('F8 / Shift-F8 step through the blocks (and are left alone without any)', () => {
    mount(THREE);
    cursorAtLine(1);
    const key = (k: string, shiftKey = false) => runScopeHandlers(view, new KeyboardEvent('keydown', { key: k, shiftKey }), 'editor');
    expect(key('F8')).toBe(true);
    expect(headLine()).toBe(2);
    expect(key('F8', true)).toBe(true);
    expect(headLine()).toBe(16);
    view.destroy();
    mount('nothing here');
    expect(runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'F8' }), 'editor')).toBe(false);
  });

  it('the bar shows where the cursor is and its buttons navigate', () => {
    mount(THREE);
    const pos = () => bar()!.querySelector('.se-git-cfbar-pos')!.textContent;
    cursorAtLine(1);
    expect(pos()).toBe('');
    barButton('next').click();
    expect(headLine()).toBe(2);
    expect(pos()).toBe('Conflict 1 of 3');
    barButton('next').click();
    expect(pos()).toBe('Conflict 2 of 3');
    barButton('prev').click();
    barButton('prev').click(); // wraps
    expect(headLine()).toBe(16);
    expect(pos()).toBe('Conflict 3 of 3');
  });

  it('Accept all current keeps the current side of every block, in one undo step', () => {
    mount(THREE);
    expect(acceptAll(view, 'current')).toBe(true);
    expect(docText()).toBe(['top', 'a-ours', 'middle', 'b-ours', 'gap', 'c-ours', 'bottom'].join('\n'));
    expect(conflictCount(view.state)).toBe(0);
    expect(bar()).toBeNull();
    expect(view.dom.querySelector('.se-git-cf-marker')).toBeNull();
    undo(view);
    expect(docText()).toBe(THREE);
    expect(bar()).not.toBeNull();
  });

  it('Accept all incoming, also from the bar button', () => {
    mount(THREE);
    barButton('all-incoming').click();
    expect(docText()).toBe(['top', 'a-theirs', 'middle', 'b-theirs', 'gap', 'c-theirs', 'bottom'].join('\n'));
    undo(view);
    expect(docText()).toBe(THREE);
  });

  it('Accept all with empty sides next to each other and at the end of the document', () => {
    const doc = ['<<<<<<< a', '=======', 'x', '>>>>>>> b', '<<<<<<< a', '=======', 'y', '>>>>>>> b'].join('\n');
    mount(doc);
    expect(acceptAll(view, 'current')).toBe(true);
    expect(docText()).toBe('');
    undo(view);
    expect(acceptAll(view, 'incoming')).toBe(true);
    expect(docText()).toBe('x\ny');
  });

  it('Accept at cursor resolves only the block under the cursor', () => {
    mount(THREE);
    cursorAtLine(5); // theirs of block 1
    expect(acceptAtCursor(view, 'incoming')).toBe(true);
    expect(conflictCount(view.state)).toBe(2);
    expect(docText().split('\n').slice(0, 3)).toEqual(['top', 'a-theirs', 'middle']);
    cursorAtLine(1);
    expect(acceptAtCursor(view, 'current')).toBe(false); // not inside a block
    undo(view);
    expect(docText()).toBe(THREE);
  });

  it('the buttons on the <<<<<<< line resolve that block (one undo step each)', () => {
    mount(THREE);
    const buttons = (i: number) => view.dom.querySelectorAll<HTMLElement>('.se-git-cf-actions')[i].querySelectorAll<HTMLButtonElement>('.se-git-cf-btn');
    expect([...buttons(0)].map((b) => b.textContent)).toEqual(['Accept current', 'Accept incoming', 'Accept both', 'Edit manually']);
    buttons(1)[2].click(); // block 2: both
    expect(docText().split('\n').slice(0, 10)).toEqual(['top', '<<<<<<< HEAD', 'a-ours', '=======', 'a-theirs', '>>>>>>> other', 'middle', 'b-ours', 'b-theirs', 'gap']);
    expect(conflictCount(view.state)).toBe(2);
    undo(view);
    expect(conflictCount(view.state)).toBe(3);
    expect(docText()).toBe(THREE);
  });

  it('Edit manually: markers gone, both texts kept, the cursor at their start (nothing selected), one undo step', () => {
    mount(THREE);
    expect(editConflict(view, 8)).toBe(true);
    expect(conflictCount(view.state)).toBe(2);
    const lines = docText().split('\n');
    expect(lines.slice(6, 10)).toEqual(['middle', 'b-ours', 'b-theirs', 'gap']);
    const sel = view.state.selection.main;
    expect(sel.empty).toBe(true); // a selection would be wiped by the first key typed
    expect(sel.head).toBe(view.state.doc.line(8).from);
    expect(view.state.doc.lineAt(sel.head).text).toBe('b-ours');
    undo(view);
    expect(docText()).toBe(THREE);
    expect(editConflict(view, 99)).toBe(false); // no block starts there
  });

  it('Edit manually on two empty sides leaves just a cursor', () => {
    mount('a\n<<<<<<< x\n=======\n>>>>>>> y\nb');
    expect(editConflict(view, 2)).toBe(true);
    expect(docText()).toBe('a\nb');
    expect(view.state.selection.main.empty).toBe(true);
  });

  it('the count follows hand edits: deleting a marker line, typing a new block', () => {
    mount(THREE);
    const end = view.state.doc.line(20);
    view.dispatch({ changes: { from: end.from - 1, to: end.to } }); // the last >>>>>>> line
    expect(conflictCount(view.state)).toBe(2);
    expect(bar()!.querySelector('.se-git-cfbar-count')!.textContent).toBe('2 merge conflicts');
    view.dispatch({ changes: { from: 0, insert: '<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n' } });
    expect(conflictCount(view.state)).toBe(3);
    expect(findConflicts(view.state.doc)[0]).toEqual(block(1, 3, 5));
  });

  it('a file that gets its first block while typing shows the bar; resolving it removes the bar', () => {
    mount('one\ntwo\n');
    expect(bar()).toBeNull();
    view.dispatch({ changes: { from: 4, insert: '<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n' } });
    expect(conflictCount(view.state)).toBe(1);
    expect(bar()!.querySelector('.se-git-cfbar-count')!.textContent).toBe('1 merge conflict');
    acceptConflict(view, 2, 'current');
    expect(bar()).toBeNull();
    expect(docText()).toBe('one\nx\ntwo\n');
  });

  it('ordinary typing in a file without markers never builds blocks', () => {
    mount('one\ntwo\n');
    const before = conflictBlocks(view.state);
    view.dispatch({ changes: { from: 0, insert: 'zero ' } });
    expect(conflictBlocks(view.state)).toBe(before); // untouched: no rescan result
    expect(conflictCount(view.state)).toBe(0);
  });

  it('read-only: navigation works, nothing that edits does', () => {
    mount(THREE, [EditorState.readOnly.of(true)]);
    expect(acceptAll(view, 'current')).toBe(false);
    expect(acceptAtCursor(view, 'current')).toBe(false);
    expect(acceptConflict(view, 2, 'current')).toBe(false);
    expect(editConflict(view, 2)).toBe(false);
    expect(docText()).toBe(THREE);
    cursorAtLine(1);
    expect(nextConflict(view)).toBe(true);
    expect(headLine()).toBe(2);
    expect(barButton('all-current').disabled).toBe(true);
    expect(barButton('all-incoming').disabled).toBe(true);
    expect(barButton('next').disabled).toBe(false);
    expect([...view.dom.querySelectorAll<HTMLButtonElement>('.se-git-cf-btn')].every((b) => b.disabled)).toBe(true);
  });

  it('all buttons have an accessible name', () => {
    mount(THREE);
    for (const b of view.dom.querySelectorAll<HTMLButtonElement>('.se-git-cfbar-btn')) expect(b.getAttribute('aria-label')).toBeTruthy();
    for (const b of view.dom.querySelectorAll<HTMLButtonElement>('.se-git-cf-btn')) expect(b.title).toBeTruthy();
    expect(bar()!.getAttribute('role')).toBe('toolbar');
  });
});

describe('palette commands', () => {
  it('are listed only while the open file has conflict blocks; first-conflict is hidden', async () => {
    const { registerEditorCommands } = await import('../../../src/renderer/editor/palette');
    const { listCommands, runCommand } = await import('../../../src/renderer/app/commands');
    mount(THREE);
    registerEditorCommands({ view: () => view, isMarkdown: () => false, isLive: () => false });
    const merge = () => listCommands().filter((c) => c.category === 'Merge conflict').map((c) => c.id.replace('editor.', ''));
    expect(merge()).toEqual(['nextConflict', 'previousConflict', 'acceptCurrent', 'acceptIncoming', 'acceptBoth', 'acceptAllCurrent', 'acceptAllIncoming']);
    expect(listCommands().find((c) => c.id === 'editor.nextConflict')!.displayKeys).toEqual(['F8']);
    cursorAtLine(19);
    expect(await runCommand('editor.firstConflict')).toBe(true);
    expect(headLine()).toBe(2);
    acceptAll(view, 'current');
    expect(merge()).toEqual([]);
    expect(await runCommand('editor.firstConflict')).toBe(false);
  });
});
