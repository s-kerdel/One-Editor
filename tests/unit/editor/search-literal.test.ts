// @vitest-environment happy-dom
// In-file Find / Replace on a real EditorView + the real CodeMirror panel: a typed `\n` is the two characters
// in plain mode (JSON / Python strings), a line break only with the regexp box ticked.
import { afterEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { SearchQuery, findNext, getSearchQuery, openSearchPanel, search, setSearchQuery } from '@codemirror/search';
import { inFileSearch, literalTwin } from '../../../src/renderer/editor/search-literal';
import { toSearchQuery } from '../../../src/renderer/editor/search-highlight';

// Real file content: the `\n` below are a backslash and an n; the line ends are real line breaks.
const JSON_SRC = '{"msg": "line1\\nline2\\n", "n": 1}\nprint("a\\nb")\n';

let view: EditorView | null = null;
afterEach(() => view?.destroy());

function mount(doc: string, ext = inFileSearch(), sel?: [number, number]) {
  document.body.innerHTML = '<div id="host"></div>';
  view = new EditorView({
    state: EditorState.create({ doc, extensions: [ext], selection: sel ? EditorSelection.single(sel[0], sel[1]) : undefined }),
    parent: document.getElementById('host')!,
  });
  return view;
}

const field = (v: EditorView, name: string) => v.dom.querySelector<HTMLInputElement>(`.cm-search input[name=${name}]`)!;
const type = (v: EditorView, name: string, value: string) => {
  const f = field(v, name);
  f.value = value;
  f.dispatchEvent(new Event('change'));
};
const tick = (v: EditorView, name: 're' | 'case' | 'word', on: boolean) => {
  const f = field(v, name);
  f.checked = on;
  f.dispatchEvent(new Event('change'));
};
const press = (v: EditorView, name: string) => v.dom.querySelector<HTMLButtonElement>(`.cm-search button[name=${name}]`)!.click();
const doc = (v: EditorView) => v.state.doc.toString();

describe('plain mode is literal', () => {
  it('Replace all with an empty replacement removes the text `\\n` and keeps the line breaks', () => {
    const v = mount(JSON_SRC);
    openSearchPanel(v);
    type(v, 'search', '\\n');
    press(v, 'replaceAll');
    expect(doc(v)).toBe('{"msg": "line1line2", "n": 1}\nprint("ab")\n');
  });

  it('Replace (one match) and Find next work on the two characters', () => {
    const v = mount(JSON_SRC);
    openSearchPanel(v);
    type(v, 'search', '\\n');
    findNext(v);
    expect(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to)).toBe('\\n');
    type(v, 'replace', '|');
    press(v, 'replace');
    expect(doc(v)).toContain('"line1|line2\\n"');
  });

  it('a `\\n` in the replacement field is inserted as the two characters', () => {
    const v = mount('a,b');
    openSearchPanel(v);
    type(v, 'search', ',');
    type(v, 'replace', '\\n');
    press(v, 'replaceAll');
    expect(doc(v)).toBe('a\\nb');
  });

  it('`\\t` and `\\\\` stay text too', () => {
    const v = mount('x\\ty \\\\ z');
    openSearchPanel(v);
    type(v, 'search', '\\t');
    type(v, 'replace', '_');
    press(v, 'replaceAll');
    expect(doc(v)).toBe('x_y \\\\ z');
    type(v, 'search', '\\\\');
    press(v, 'replaceAll');
    expect(doc(v)).toBe('x_y _ z');
  });

  it('match case and whole word still apply', () => {
    const v = mount('a\\N b\\n');
    openSearchPanel(v);
    type(v, 'search', '\\n');
    tick(v, 'case', true);
    press(v, 'replaceAll');
    expect(doc(v)).toBe('a\\N b');
  });
});

describe('regexp mode keeps the escapes', () => {
  it('`\\n` finds line breaks, `\\\\n` finds the text', () => {
    const v = mount(JSON_SRC);
    openSearchPanel(v);
    tick(v, 're', true);
    type(v, 'search', '\\\\n');
    press(v, 'replaceAll');
    expect(doc(v)).toBe('{"msg": "line1line2", "n": 1}\nprint("ab")\n');

    const w = mount('a\nb\nc');
    openSearchPanel(w);
    tick(w, 're', true);
    type(w, 'search', '\\n');
    type(w, 'replace', ' ');
    press(w, 'replaceAll');
    expect(doc(w)).toBe('a b c');
  });

  it('`\\n` in the replacement is a line break', () => {
    const v = mount('a,b');
    openSearchPanel(v);
    tick(v, 're', true);
    type(v, 'search', ',');
    type(v, 'replace', '\\n');
    press(v, 'replaceAll');
    expect(doc(v)).toBe('a\nb');
  });

  it('un-ticking the box goes back to literal', () => {
    const v = mount('a\nb\\n');
    openSearchPanel(v);
    tick(v, 're', true);
    type(v, 'search', '\\n');
    tick(v, 're', false);
    expect(getSearchQuery(v.state).literal).toBe(true);
    press(v, 'replaceAll');
    expect(doc(v)).toBe('a\nb');
  });
});

describe('the query a selection opens the panel with', () => {
  it('a selected `\\n` (two characters) is searched as text', () => {
    const at = JSON_SRC.indexOf('\\n');
    const v = mount(JSON_SRC, inFileSearch(), [at, at + 2]);
    openSearchPanel(v);
    expect(field(v, 'search').value).toBe('\\n');
    expect(getSearchQuery(v.state).literal).toBe(true);
    press(v, 'replaceAll');
    expect(doc(v)).toBe('{"msg": "line1line2", "n": 1}\nprint("ab")\n');
  });

  it('a multi-line selection becomes an escaped regexp that still matches it (and survives the field)', () => {
    const v = mount('one (1)\ntwo [2]\nthree\n', inFileSearch(), [0, 15]);
    openSearchPanel(v);
    const q = getSearchQuery(v.state);
    expect(q.regexp).toBe(true);
    expect(field(v, 're').checked).toBe(true);
    expect(field(v, 'search').value).toBe('one \\(1\\)\\ntwo \\[2\\]');
    // keyup in the field re-reads the field: the query must stay the same one
    field(v, 'search').dispatchEvent(new Event('keyup'));
    expect(getSearchQuery(v.state).search).toBe(q.search);
    findNext(v);
    expect(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to)).toBe('one (1)\ntwo [2]');
    expect(q.getCursor(v.state).next().value).toMatchObject({ from: 0, to: 15 });
  });

  it('no selection: the empty query stays plain', () => {
    const v = mount(JSON_SRC);
    openSearchPanel(v);
    expect(getSearchQuery(v.state).regexp).toBe(false);
    expect(getSearchQuery(v.state).literal).toBe(true);
  });
});

describe('the search from the Search panel (highlightSearch)', () => {
  it('a plain `\\n` highlights and jumps between the text, not the line breaks', () => {
    const q = toSearchQuery({ search: '\\n' })!;
    expect(q.literal).toBe(true);
    const at = [...JSON_SRC.matchAll(/\\n/g)].map((m) => m.index!);
    expect(at).toHaveLength(3);
    expect([...matches(q, JSON_SRC)]).toEqual(at.map((n) => [n, n + 2]));
    // primed into the in-file panel too (F3 / Enter): the twin keeps it literal
    const v = mount(JSON_SRC);
    v.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: '\\n' })) });
    expect(getSearchQuery(v.state).literal).toBe(true);
    findNext(v);
    expect(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to)).toBe('\\n');
  });

  it('a regexp query stays a regexp', () => {
    const q = toSearchQuery({ search: '\\n', regexp: true })!;
    expect(q.regexp).toBe(true);
    expect([...matches(q, 'a\nb')]).toEqual([[1, 2]]);
  });
});

function* matches(q: SearchQuery, text: string): Generator<[number, number]> {
  const cur = q.getCursor(EditorState.create({ doc: text }));
  for (let r = cur.next(); !r.done; r = cur.next()) yield [r.value.from, r.value.to];
}

describe('literalTwin', () => {
  it('leaves a literal plain query and a regexp query alone', () => {
    expect(literalTwin(new SearchQuery({ search: 'x', literal: true }))).toBeNull();
    expect(literalTwin(new SearchQuery({ search: 'x', regexp: true }))).toBeNull();
  });

  it('keeps every other field', () => {
    const t = literalTwin(new SearchQuery({ search: 'x', replace: 'y', caseSensitive: true, wholeWord: true }))!;
    expect(t).toMatchObject({ search: 'x', replace: 'y', caseSensitive: true, wholeWord: true, regexp: false, literal: true });
  });

  it('a regexp query never stays literal (its replacement keeps `\\n`)', () => {
    expect(literalTwin(new SearchQuery({ search: 'x', regexp: true, literal: true }))).toMatchObject({ regexp: true, literal: false });
  });
});

describe('only this extension makes the difference', () => {
  it('stock CodeMirror (search({ top: true })) reads the typed `\\n` as a line break', () => {
    const v = mount(JSON_SRC, search({ top: true }));
    openSearchPanel(v);
    type(v, 'search', '\\n');
    press(v, 'replaceAll');
    expect(doc(v)).toBe('{"msg": "line1\\nline2\\n", "n": 1}print("a\\nb")'); // the line breaks went, the text stayed
  });
});
