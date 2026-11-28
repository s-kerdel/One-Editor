import { describe, expect, it } from 'vitest';
import { addSecretName, applyChange, formatYamlScalar, insertValues, mergeChanges, renameKeys, setValue } from '../../../src/renderer/variables/write';
import { parseVariablesFile } from '../../../src/renderer/variables/parse';
import { VARIABLES_MD } from './fixtures';

const set = (text: string, path: string[], v: string, where: 'file' | 'note' = 'file') => applyChange(text, setValue(text, where, path, v));

describe('write-back keeps comments and formatting', () => {
  it('replaces an existing value in place (comment on the same line survives)', () => {
    const out = set(VARIABLES_MD, ['vars', 'domain'], 'lab.local');
    expect(out).toContain('  domain: lab.local   # AD domain');
    expect(out.replace('lab.local', 'corp.local')).toBe(VARIABLES_MD);
  });

  it('keeps the quote style; quotes plain values only when needed', () => {
    expect(set(VARIABLES_MD, ['vars', 'fqdn'], 'x.y')).toContain('fqdn: "x.y"');
    expect(set(VARIABLES_MD, ['vars', 'port'], '9090')).toContain('port: 9090');
    expect(set(VARIABLES_MD, ['vars', 'ns'], 'yes')).toContain('ns: "yes"');
    expect(set(VARIABLES_MD, ['vars', 'ns'], 'a: b')).toContain('ns: "a: b"');
    expect(set(VARIABLES_MD, ['vars', 'ns'], '#x')).toContain('ns: "#x"');
    expect(formatYamlScalar('10.0.0.1')).toBe('10.0.0.1');
    expect(formatYamlScalar('it\'s', 'QUOTE_SINGLE')).toBe("'it''s'");
  });

  it('edits flow-map target fields and env-level values in place', () => {
    const a = set(VARIABLES_MD, ['targets', 'DC01', 'ip'], '10.9.9.9');
    expect(a).toContain('DC01:     { ip: 10.9.9.9, user: administrator, os: windows }');
    const b = set(VARIABLES_MD, ['envs', 'prod', 'vars', 'ns'], 'prod2');
    expect(b).toContain('      ns: prod2');
    expect(parseVariablesFile('v.md', b).envs.get('prod')!.vars.get('ns')!.value).toBe('prod2');
  });

  it('adds a new key as one line in the block map, at its indentation', () => {
    const out = set(VARIABLES_MD, ['vars', 'region'], 'eu-west');
    expect(out).toContain('  host: web01\n  region: eu-west\n');
    expect(out).toContain('# Defaults for every environment');
    expect(out.length - VARIABLES_MD.length).toBe('\n  region: eu-west'.length);
    const nested = set(VARIABLES_MD, ['targets', 'Linux-WS', 'domain'], 'corp.local');
    expect(nested).toContain('    password: vault\n    domain: corp.local\n');
  });

  it('missing parent maps: nested lines under the deepest existing map — nothing else is reformatted', () => {
    const out = set(VARIABLES_MD, ['envs', 'lab', 'targets', 'LABDC', 'ip'], '10.1.1.1');
    expect(out).toBe(VARIABLES_MD.replace('      ns: lab\n', '      ns: lab\n    targets:\n      LABDC:\n        ip: 10.1.1.1\n'));
    const f = parseVariablesFile('v.md', out);
    expect(f.envs.get('lab')!.targets.get('LABDC')!.fields.get('ip')!.value).toBe('10.1.1.1');
    // A field added to a one-line flow map stays on that line.
    expect(set(VARIABLES_MD, ['targets', 'WS01', 'domain'], 'corp.local')).toContain('WS01:     { ip: 10.0.0.21, user: alice, os: windows, domain: corp.local }');
    // New top-level sections go at the end of the root map.
    const fresh = applyChange(applyChange('', setValue('', 'file', ['vars', 'host'], 'web01')), null);
    expect(applyChange(fresh, addSecretName(fresh, 'token'))).toBe('# Variables\n\n```yaml\nvars:\n  host: web01\nsecrets: [token]\n```\n');
  });

  it('falls back to the Document API only for an empty block (comments kept)', () => {
    const t = '```yaml\n# just a comment\n```\n';
    const out = set(t, ['vars', 'a'], '1');
    expect(out).toContain('# just a comment');
    expect(parseVariablesFile('v.md', out).vars.get('a')!.value).toBe('1');
  });

  it('fills a key that has no value yet', () => {
    const t = '```yaml\nvars:\n  a:\n  b: 2\n```\n';
    expect(set(t, ['vars', 'a'], 'one')).toBe('```yaml\nvars:\n  a: one\n  b: 2\n```\n');
  });

  it('creates the yaml block when the note has none, and frontmatter for notes', () => {
    const out = set('# My vars\n', ['vars', 'host'], 'web01');
    expect(out).toBe('# My vars\n\n```yaml\nvars:\n  host: web01\n```\n');
    expect(set('', ['vars', 'x'], '1')).toBe('# Variables\n\n```yaml\nvars:\n  x: "1"\n```\n');
    expect(set('body\n', ['vars', 'share'], 'C$', 'note')).toBe('---\nvars:\n  share: C$\n---\nbody\n');
    expect(set('---\ntitle: t\nvars:\n  share: A\n---\nbody\n', ['vars', 'share'], 'B', 'note')).toBe('---\ntitle: t\nvars:\n  share: B\n---\nbody\n');
  });

  it('refuses to write into broken YAML or over a map', () => {
    expect(() => setValue('```yaml\nvars: [\n```\n', 'file', ['vars', 'a'], 'x')).toThrow(/Fix the YAML/);
    expect(() => setValue(VARIABLES_MD, 'file', ['targets', 'DC01'], 'x')).toThrow(/map or list/);
  });

  it('adds names to the secrets list (flow, block, missing)', () => {
    expect(applyChange(VARIABLES_MD, addSecretName(VARIABLES_MD, 'api_token'))).toContain('secrets: [db_pass, password, api_token]');
    expect(addSecretName(VARIABLES_MD, 'db_pass')).toBeNull();
    const block = '```yaml\nsecrets:\n  - a\nvars: {}\n```\n';
    expect(applyChange(block, addSecretName(block, 'b'))).toBe('```yaml\nsecrets:\n  - a\n  - b\nvars: {}\n```\n');
    const none = '```yaml\nvars:\n  a: 1 # keep\n```\n';
    const out = applyChange(none, addSecretName(none, 'tok'));
    expect(out).toContain('# keep');
    expect(parseVariablesFile('v.md', out).vars.get('tok')).toMatchObject({ secret: true });
    expect(applyChange('', addSecretName('', 'tok'))).toContain('secrets: [tok]');
  });
});

describe('insertValues (paste scope: many new values, one parse)', () => {
  const T = '```yaml\n# keep\ntargets:\n  web01:\n    ip: 10.0.0.8   # dmz\n```\n';
  const e = (name: string, field: string, value: string) => ({ path: ['targets', name, field], value });

  it('gives the same text as setValue one by one, as one change (a new field of the last target goes first)', () => {
    const entries = [e('db01', 'ip', '10.0.0.9'), e('web01', 'host', 'web01.corp.local'), e('dc01', 'host', 'dc01.corp.local')];
    let want = T;
    for (const x of entries) want = set(want, x.path, x.value);
    const out = applyChange(T, insertValues(T, entries));
    expect(out).toBe('```yaml\n# keep\ntargets:\n  web01:\n    ip: 10.0.0.8   # dmz\n    host: web01.corp.local\n  db01:\n    ip: 10.0.0.9\n  dc01:\n    host: dc01.corp.local\n```\n');
    expect(parseVariablesFile('v.md', out)).toEqual(parseVariablesFile('v.md', want));
  });

  it('null (the caller falls back to setValue) for a value that exists, a shared new parent, or no block', () => {
    expect(insertValues(T, [e('web01', 'ip', '10.0.0.1')])).toBeNull();
    expect(insertValues(T, [e('db01', 'ip', '10.0.0.9'), e('db01', 'host', 'db01.corp.local')])).toBeNull();
    expect(insertValues('```yaml\nvars:\n  a: b\n```\n', [e('x', 'ip', '10.0.0.1'), e('y', 'ip', '10.0.0.2')])).toBeNull();
    expect(insertValues('# no block\n', [e('x', 'ip', '10.0.0.1')])).toBeNull();
    expect(insertValues(T, [])).toBeNull();
  });
});

describe('renameKeys ("Rename variable…")', () => {
  const SRC = '# Vars\n\n```yaml\nvars:\n  user: admin   # login\n  "port": 8080\ntargets:\n  DC01: { ip: 10.0.0.5, user: administrator }\n  web01:\n    user: www   # web\nsecrets: [user, DC01.user, other]\nenvs:\n  lab:\n    vars:\n      user: labadmin\n    targets:\n      dc01:\n        ip: 10.9.9.9\n    secrets:\n      - user\n```\n';
  const ren = (r: Parameters<typeof renameKeys>[1]) => applyChange(SRC, mergeChanges(SRC, renameKeys(SRC, r)));

  it('renames a variable in vars, target fields, secrets and every env; comments and layout stay', () => {
    const out = ren({ name: ['user', 'login'] });
    expect(out).toBe(SRC.replace('  user: admin', '  login: admin').replace('user: administrator', 'login: administrator').replace('    user: www', '    login: www').replace('[user, DC01.user, other]', '[login, DC01.login, other]').replace('      user: labadmin', '      login: labadmin').replace('      - user', '      - login'));
    const f = parseVariablesFile('v.md', out);
    expect(f.vars.get('login')!.secret).toBe(true);
    expect(f.vars.has('user')).toBe(false);
    expect(f.targets.get('web01')!.fields.has('login')).toBe(true);
  });

  it('renames a target (any case) at the top level and in envs, also in secrets: [TARGET.field]', () => {
    const out = ren({ target: ['dc01', 'dc02'] });
    expect(out).toBe(SRC.replace('  DC01: {', '  dc02: {').replace('DC01.user', 'dc02.user').replace('      dc01:', '      dc02:'));
  });

  it('keeps a quoted key quoted; nothing to rename = no change', () => {
    expect(ren({ name: ['port', 'http_port'] })).toContain('  "http_port": 8080');
    expect(renameKeys(SRC, { name: ['nope', 'x'] })).toEqual([]);
    expect(mergeChanges(SRC, [])).toBeNull();
  });
});
