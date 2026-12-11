// In-file Find / Replace (Ctrl+F, Ctrl+H): plain mode searches exactly what you type; `\n`, `\t` and `\\` mean
// something only with the regexp box ticked (as in VS Code). CodeMirror's default reads them as escapes in plain
// mode too, so a search for the two characters `\` + `n` (every JSON / Python string has them) found line breaks.
// `search({ literal: true })` alone does not help: the panel builds each typed query without that flag. So every
// query that is set gets a literal twin in the same transaction (the last setSearchQuery wins).
import { EditorState, type Extension, type StateEffect } from '@codemirror/state';
import { SearchQuery, search, setSearchQuery } from '@codemirror/search';

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

/** The query that should replace `q`, or null when it is fine as it is. */
export function literalTwin(q: SearchQuery): SearchQuery | null {
  const o = { search: q.search, replace: q.replace, caseSensitive: q.caseSensitive, wholeWord: q.wholeWord };
  // Regexp: `\n` in the pattern and in the replacement must keep meaning a line break.
  if (q.regexp) return q.literal ? new SearchQuery({ ...o, regexp: true, literal: false }) : null;
  // A multi-line selection opens the panel with real line breaks, which a one-line field cannot hold:
  // as an escaped pattern it survives (the regexp box shows ticked).
  if (q.search.includes('\n')) return new SearchQuery({ ...o, search: q.search.replace(REGEX_SPECIAL, '\\$&').replace(/\n/g, '\\n'), regexp: true });
  return q.literal ? null : new SearchQuery({ ...o, literal: true });
}

const literalPlainSearch = EditorState.transactionExtender.of((tr) => {
  if (!tr.effects.length) return null;
  const twins: StateEffect<SearchQuery>[] = [];
  for (const e of tr.effects) {
    if (!e.is(setSearchQuery)) continue;
    const twin = literalTwin(e.value);
    if (twin) twins.push(setSearchQuery.of(twin));
  }
  return twins.length ? { effects: twins } : null;
});

/** The search panel at the top of an editor, with plain mode literal. Replaces `search({ top: true })`. */
export const inFileSearch = (): Extension => [search({ top: true, literal: true }), literalPlainSearch];
