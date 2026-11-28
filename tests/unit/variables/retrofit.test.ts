// "Replace values with variables": fixed patterns → hits, distinct values with a suggested name, final names.
import { describe, expect, it } from 'vitest';
import { addedTargetName, findValues, groupHits, placeholderEdits, planRows, secretPrefix } from '../../../src/renderer/variables/retrofit';

const found = (text: string) => findValues(text).map((h) => `${h.kind}:${h.value}`);
const GH = 'ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789';

describe('findValues', () => {
  it('IPv4: with a port, in brackets, more than once; not a longer number, not an octet over 255', () => {
    const text = 'nmap 10.0.0.5 and (10.0.0.5:445), \\\\192.168.1.20\\share\n1.2.3.4.5 10.0.0.256 x10.0.0.7';
    expect(found(text)).toEqual(['ip:10.0.0.5', 'ip:10.0.0.5', 'ip:192.168.1.20']);
    const h = findValues(text)[1];
    expect(text.slice(h.from, h.to)).toBe('10.0.0.5');
  });

  it('version look-alikes are their own kind', () => {
    expect(found('lib 1.2.3.4, net 10.0.0.0, build 0.9.12.1')).toEqual(['version:1.2.3.4', 'version:10.0.0.0', 'version:0.9.12.1']);
    expect(found('nginx version 16.0.4.2 and Ver: 12.4.1.7')).toEqual(['version:16.0.4.2', 'version:12.4.1.7']);
  });

  it('URLs: whole, without the trailing punctuation or the Markdown bracket; the host inside is not a second hit', () => {
    expect(found('see https://app.corp.local/login?x=1. Or [doc](http://10.0.0.5:8080/a).')).toEqual(['url:https://app.corp.local/login?x=1', 'url:http://10.0.0.5:8080/a']);
  });

  it('hosts (3+ labels) and domains (2 labels) need a known ending: file names are not hosts', () => {
    expect(found('dig dc01.corp.local @ns then corp.local; edit notes.md, main.py and e.g. config.yaml')).toEqual(['host:dc01.corp.local', 'domain:corp.local']);
    expect(found('smb://fs01.corp.local/share example.com.')).toEqual(['host:fs01.corp.local', 'domain:example.com']);
  });

  it('emails; an ssh-style login is a user and a host instead', () => {
    expect(found('mail alice.smith@example.org today')).toEqual(['email:alice.smith@example.org']);
    expect(found('ssh admin@web01.corp.local')).toEqual(['user:admin', 'host:web01.corp.local']);
    expect(found('login root@10.0.0.5 or root@kali')).toEqual(['user:root', 'ip:10.0.0.5', 'user:root']);
  });

  it('the user after -u, --user and -l', () => {
    expect(found('crackmapexec smb -u administrator -p x')).toEqual(['user:administrator']);
    expect(found('tool --user=svc_sql\nssh -l deploy host')).toEqual(['user:svc_sql', 'user:deploy']);
    // A URL or an address after -u is that, not a user.
    expect(found('ffuf -u https://app.corp.local/FUZZ')).toEqual(['url:https://app.corp.local/FUZZ']);
    expect(found('nmap -uX')).toEqual([]);
  });

  it('secret shapes (secretKind): the value only, named after the kind', () => {
    const hits = findValues(`export GH=${GH}\npassword: Hunter2!x and token=abcdef123456`);
    expect(hits.map((h) => [h.kind, h.name, h.value])).toEqual([
      ['secret', 'github_token', GH],
      ['secret', 'password', 'Hunter2!x'],
      ['secret', 'token', 'abcdef123456'],
    ]);
    // Paths and addresses are long words too, but no secrets.
    expect(found('see docs/Some/Long/Path/To/A/File99.md')).toEqual([]);
  });

  it('skips what is already a placeholder, and the frontmatter', () => {
    expect(found('nmap {{dc01.ip}} {{host:10.0.0.9}} http://{{ip}}/x {{ user }}@{{domain}}')).toEqual([]);
    expect(found('---\nvars:\n  ip: 10.0.0.5\n---\nping 10.0.0.5')).toEqual(['ip:10.0.0.5']);
    expect(found('password: {{db_pass}}')).toEqual([]);
  });
});

describe('groupHits', () => {
  it('distinct values with counts and suggested names; only version look-alikes are unticked', () => {
    const g = groupHits(findValues(`nmap 10.0.0.5 10.0.0.5 dc01.corp.local corp.local 1.2.3.4 -u admin ${GH} https://x.io/a bob@example.com`));
    expect(g.map((v) => [v.value === GH ? 'GH' : v.value, v.count, v.name, v.ticked])).toEqual([
      ['10.0.0.5', 2, 'ip-10-0-0-5.ip', true],
      ['dc01.corp.local', 1, 'dc01.host', true],
      ['corp.local', 1, 'domain', true],
      ['1.2.3.4', 1, 'ip-1-2-3-4.ip', false],
      ['admin', 1, 'user', true],
      ['GH', 1, 'github_token', true],
      ['https://x.io/a', 1, 'url', true],
      ['bob@example.com', 1, 'email', true],
    ]);
    expect(g[0].target).toEqual({ name: 'ip-10-0-0-5', field: 'ip' });
    expect(g[5].secret).toBe(true);
    expect(g[2].target).toBeUndefined();
  });
});

describe('planRows', () => {
  const values = groupHits(findValues('10.0.0.5 10.0.0.9 dc01.corp.local https://a.io https://b.io -u admin -u root'));
  it('a known value keeps its placeholder; new names are made unique', () => {
    const rows = planRows(values, (v) => (v === '10.0.0.5' ? 'dc01.ip' : null), (n) => n === 'user', (n, f) => n === 'dc01' && f === 'host');
    expect(rows.map((r) => [r.value, r.name, r.isNew])).toEqual([
      ['10.0.0.5', 'dc01.ip', false],
      ['10.0.0.9', 'ip-10-0-0-9.ip', true],
      ['dc01.corp.local', 'dc012.host', true],
      ['https://a.io', 'url', true],
      ['https://b.io', 'url2', true],
      ['admin', 'user2', true],
      ['root', 'user3', true],
    ]);
    expect(rows[0].target).toBeUndefined();
    expect(rows[2].target).toEqual({ name: 'dc012', field: 'host' });
  });
});

describe('placeholderEdits (folder mode: one pass per note)', () => {
  const apply = (text: string, to: Record<string, string>) => {
    let out = '';
    let pos = 0;
    for (const e of placeholderEdits(text, new Map(Object.entries(to)))) (out += text.slice(pos, e.from) + e.insert), (pos = e.to);
    return out + text.slice(pos);
  };

  it('a shorter value is never replaced inside a placeholder that was just inserted', () => {
    const to = { admin: '{{user}}', 'admin.corp.local': '{{admin.host}}', root: '{{user2}}', 'root.example.com': '{{root.host}}' };
    expect(apply('ssh -l admin admin.corp.local', to)).toBe('ssh -l {{user}} {{admin.host}}');
    expect(apply('ssh root@root.example.com', to)).toBe('ssh {{user2}}@{{root.host}}');
  });

  it('only the picked values, only at the hits', () => {
    expect(apply('a 10.0.0.5 10.0.0.5\n\nb corp.local\nc {{x}} 10.0.0.5', { '10.0.0.5': '{{dc01.ip}}' })).toBe('a {{dc01.ip}} {{dc01.ip}}\n\nb corp.local\nc {{x}} {{dc01.ip}}');
  });
});

describe('hostile input', () => {
  it('a very long word is skipped fast (no quadratic trailing trim)', () => {
    const t0 = Date.now();
    expect(findValues(`${'.'.repeat(400_000)}x\nhttp://a${'.'.repeat(200_000)}x ok 10.0.0.5\ntoken=${'a.'.repeat(100_000)}x`).map((h) => h.value)).toEqual(['10.0.0.5']);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('the list shows a known token prefix only, never the start of the secret', () => {
    expect(secretPrefix(GH)).toBe('ghp_');
    expect(secretPrefix('sk-abcdefghijklmnopqrstuvwx')).toBe('sk-');
    expect(secretPrefix('AKIAIOSFODNN7EXAMPLE')).toBe('AKIA');
    expect(secretPrefix('hunter2')).toBe('');
  });
});

describe('addedTargetName (the placeholder uses the name addTargets really wrote)', () => {
  const row = { value: '10.0.0.8', target: { name: 'web01', field: 'ip' } };
  it('a name taken since the scan: the suffixed name, not the planned one', () => {
    expect(addedTargetName(row, [{ name: 'web01-2', field: 'ip', value: '10.0.0.8' }])).toBe('web01-2.ip');
    expect(addedTargetName(row, [{ name: 'web01', field: 'ip', value: '10.0.0.8' }])).toBe('web01.ip');
  });
  it('matched by field and value; not added (already there) or not a target row: null', () => {
    const added = [{ name: 'web01', field: 'host', value: '10.0.0.8' }, { name: 'web01', field: 'ip', value: '10.0.0.9' }];
    expect(addedTargetName(row, added)).toBeNull();
    expect(addedTargetName(row, [])).toBeNull();
    expect(addedTargetName({ value: '10.0.0.8' }, [{ name: 'web01', field: 'ip', value: '10.0.0.8' }])).toBeNull();
  });
});
