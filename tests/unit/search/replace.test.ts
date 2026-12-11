import { describe, expect, it } from 'vitest';
import { applyEdits, expandReplacement, planReplace, previewLine } from '../../../src/search/replace';

describe('replace', () => {
  it('expands $1, $&, $<name>, $$, \\n and case modifiers', () => {
    const m = /(?<k>\w+)=(\w+)/.exec('key=value')!;
    expect(expandReplacement('$2=$1', m)).toBe('value=key');
    expect(expandReplacement('[$&]', m)).toBe('[key=value]');
    expect(expandReplacement('$<k>!', m)).toBe('key!');
    expect(expandReplacement('$$1 $9', m)).toBe('$1 $9');
    expect(expandReplacement('a\\nb\\t', m)).toBe('a\nb\t');
    expect(expandReplacement('\\U$1\\E-\\u$2', m)).toBe('KEY-Value');
  });

  it('literal mode replaces the exact text (punctuation, $ kept verbatim)', () => {
    const c = 'git push --force origin\ngit push --force-with-lease\n';
    const p = planReplace('a.md', c, '--force ', { caseSensitive: 'smart' }, '--force-with-lease ');
    expect(applyEdits(c, p.edits)).toBe('git push --force-with-lease origin\ngit push --force-with-lease\n');
    const d = planReplace('a.md', 'cost $5', '$5', {}, '$1');
    expect(applyEdits('cost $5', d.edits)).toBe('cost $1');
  });

  it('regex mode with capture groups', () => {
    const c = 'User::find(1)\nUser::find(2)\nPost::find(3)\n';
    const p = planReplace('a.php', c, '(\\w+)::find\\((\\d+)\\)', { regex: true }, '$1::findOrFail($2)');
    expect(applyEdits(c, p.edits)).toBe('User::findOrFail(1)\nUser::findOrFail(2)\nPost::findOrFail(3)\n');
    expect(planReplace('a', 'x', '(', { regex: true }, '').error).toMatch(/Invalid regular expression/);
  });

  it('respects line restriction, case, whole word and filters', () => {
    const c = 'foo\nfoo\nFoo food\n';
    expect(applyEdits(c, planReplace('a.md', c, 'foo', {}, 'bar', [1]).edits)).toBe('foo\nbar\nFoo food\n');
    expect(applyEdits(c, planReplace('a.md', c, 'foo', { wholeWord: true }, 'bar').edits)).toBe('bar\nbar\nbar food\n');
    expect(applyEdits(c, planReplace('a.md', c, 'Foo', {}, 'X').edits)).toBe('foo\nfoo\nX food\n');
    expect(planReplace('a.md', c, 'foo ext:php', {}, 'X').edits).toEqual([]);
    const md = 'run `npm test` then npm test\n';
    expect(applyEdits(md, planReplace('a.md', md, 'npm test in:code', {}, 'pnpm test').edits)).toBe('run `pnpm test` then npm test\n');
  });

  // JSON / Python strings hold the two characters `\` + `n`: a plain search for them must not mean "line break".
  describe('backslash-n as text', () => {
    const src = '{"msg": "line1\\nline2\\n", "n": 1}\nprint("a\\nb")\n';

    it('plain (literal) mode removes the two characters and keeps the real line breaks', () => {
      const p = planReplace('a.json', src, '\\n', {}, '');
      expect(p.error).toBeUndefined();
      expect(p.edits).toHaveLength(3);
      expect(applyEdits(src, p.edits)).toBe('{"msg": "line1line2", "n": 1}\nprint("ab")\n');
    });

    it('plain mode inserts a replacement `\\n` verbatim (no newline, no regex expansion)', () => {
      const p = planReplace('a.json', src, 'line1', {}, 'x\\ny');
      expect(applyEdits(src, p.edits)).toBe('{"msg": "x\\ny\\nline2\\n", "n": 1}\nprint("a\\nb")\n');
    });

    it('regex mode: `\\\\n` is the text, `\\n` is the line break', () => {
      expect(applyEdits(src, planReplace('a.json', src, '\\\\n', { regex: true }, '').edits)).toBe('{"msg": "line1line2", "n": 1}\nprint("ab")\n');
      expect(applyEdits(src, planReplace('a.json', src, '\\n', { regex: true }, ' ').edits)).toBe('{"msg": "line1\\nline2\\n", "n": 1} print("a\\nb") ');
    });

    it('regex mode: replacement `\\\\n` writes the two characters, `\\n` a line break', () => {
      expect(applyEdits('a,b', planReplace('a.txt', 'a,b', ',', { regex: true }, '\\\\n').edits)).toBe('a\\nb');
      expect(applyEdits('a,b', planReplace('a.txt', 'a,b', ',', { regex: true }, '\\n').edits)).toBe('a\nb');
    });

    it('whole-word and case options do not change what the text means', () => {
      const p = planReplace('a.py', 'x = "a\\nb"', '\\n', { caseSensitive: true, wholeWord: false }, '');
      expect(applyEdits('x = "a\\nb"', p.edits)).toBe('x = "ab"');
    });
  });

  it('preview shows deletions and insertions per range', () => {
    expect(previewLine('a foo b foo', [{ start: 2, end: 5 }, { start: 8, end: 11 }], 'foo', {}, 'X')).toEqual([
      { text: 'a ', kind: 'keep' },
      { text: 'foo', kind: 'del' },
      { text: 'X', kind: 'ins' },
      { text: ' b ', kind: 'keep' },
      { text: 'foo', kind: 'del' },
      { text: 'X', kind: 'ins' },
    ]);
    expect(previewLine('k=v', [{ start: 0, end: 3 }], '(\\w)=(\\w)', { regex: true }, '$2=$1').map((p) => p.text)).toEqual(['k=v', 'v=k']);
  });
});
