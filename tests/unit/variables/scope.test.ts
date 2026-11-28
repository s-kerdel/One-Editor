// "Paste scope": pasted lines → targets (name, ip / host); everything else is skipped and counted.
import { describe, expect, it } from 'vitest';
import { freeTargets, parseScope } from '../../../src/renderer/variables/scope';

const t = (name: string, field: 'ip' | 'host', value: string) => ({ name, field, value });

describe('parseScope', () => {
  it('one line = ip, host, or name ip', () => {
    expect(parseScope('10.0.0.9\nweb01.corp.local\ndc01 10.0.0.5\n')).toEqual({
      targets: [t('ip-10-0-0-9', 'ip', '10.0.0.9'), t('web01', 'host', 'web01.corp.local'), t('dc01', 'ip', '10.0.0.5')],
      skipped: 0,
    });
  });

  it('accepts hosts-file order, a name with a host, commas / tabs and CRLF; blank lines do not count', () => {
    expect(parseScope('10.0.0.5\tdc01\r\n\r\n  db db01.corp.local  \r\nws01,10.0.0.21').targets).toEqual([t('dc01', 'ip', '10.0.0.5'), t('db', 'host', 'db01.corp.local'), t('ws01', 'ip', '10.0.0.21')]);
    // A full host name in the name column: its first label is the name.
    expect(parseScope('10.0.0.7 mail.corp.local').targets).toEqual([t('mail', 'ip', '10.0.0.7')]);
  });

  it('skips and counts CIDR, ranges, IPv6, bad octets and prose', () => {
    const r = parseScope('10.0.0.0/24\n10.0.0.1-20\nfe80::1\n10.0.0.256\nIn scope: all of it\nhttp://x.test/\n10.0.0.9');
    expect(r.skipped).toBe(6);
    expect(r.targets).toEqual([t('ip-10-0-0-9', 'ip', '10.0.0.9')]);
    expect(parseScope('')).toEqual({ targets: [], skipped: 0 });
  });

  it('names are placeholder names: no dots, never starting with a digit; the same name twice keeps the later line', () => {
    expect(parseScope('10web.corp.local').targets).toEqual([t('host-10web', 'host', '10web.corp.local')]);
    expect(parseScope('dc.01 10.0.0.5').skipped).toBe(1);
    expect(parseScope('9lives 10.0.0.5').targets).toEqual([t('host-9lives', 'ip', '10.0.0.5')]);
    expect(parseScope('bad!name 10.0.0.5').skipped).toBe(1);
    expect(parseScope('dc01 10.0.0.5\nDC01 10.0.0.6').targets).toEqual([t('DC01', 'ip', '10.0.0.6')]);
  });
});

describe('freeTargets (paste scope never overwrites)', () => {
  const have: Record<string, string> = { 'web01.host': 'web01.corp.local', 'dc01.ip': '10.0.0.5', 'db.ip': '' };
  const cur = (n: string, f: string) => have[`${n.toLowerCase()}.${f}`];

  it('another value under a taken name gets a suffix; the same value is left out; a new field is added', () => {
    const r = freeTargets([t('web01', 'host', 'web01.other.net'), t('DC01', 'ip', '10.0.0.5'), t('web01', 'ip', '10.0.0.8'), t('db', 'ip', '10.0.0.9'), t('new', 'ip', '10.0.0.1')], cur);
    expect(r.add).toEqual([t('web01-2', 'host', 'web01.other.net'), t('web01', 'ip', '10.0.0.8'), t('db-2', 'ip', '10.0.0.9'), t('new', 'ip', '10.0.0.1')]);
    expect(r.renamed).toEqual(['web01-2', 'db-2']);
    expect(r.same).toBe(1);
  });

  it('the suffixed name is checked too: pasting the same list again adds nothing', () => {
    const again = (n: string, f: string) => (n === 'web01-2' && f === 'host' ? 'web01.other.net' : cur(n, f));
    expect(freeTargets([t('web01', 'host', 'web01.other.net')], again)).toEqual({ add: [], same: 1, renamed: [] });
    // Two lines of one paste never land on the same new name.
    expect(freeTargets([t('a', 'ip', '10.0.0.1'), t('A', 'ip', '10.0.0.2')], () => undefined).add.map((x) => x.name)).toEqual(['a', 'A-2']);
  });
});
