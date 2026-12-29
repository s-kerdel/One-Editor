import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHECK_INTERVAL_MS,
  COMMITS_LISTED,
  COMMITS_PAGE,
  GITHUB_COMMITS_PATH,
  GITHUB_PAGE,
  GITHUB_REPO,
  GITHUB_TAGS_PATH,
  MAX_DETAILS,
  MAX_SUMMARY_PACKAGES,
  TAGS_LISTED,
  UPDATE_CHECK_CHANNELS as CH,
  UPDATE_ENDPOINTS,
  UPDATE_HOSTS,
  alerting,
  commitsBehind,
  compareVersions,
  cvss3Score,
  daysUntil,
  electronFindings,
  electronSummary,
  fixedVersion,
  githubFindingsOf,
  githubSummary,
  isAllowedUpdateUrl,
  isCheckDue,
  isTagVersion,
  isVulnId,
  newestReleaseTag,
  osvHits,
  osvQueries,
  packageChecks,
  parseCommit,
  parseStatus,
  parseSummary,
  releaseUrl,
  sameBuild,
  severityOf,
  sortFindings,
  stillShipped,
  vulnFinding,
  type CheckSummary,
  type Finding,
  type GithubSummary,
  type ShippedDeps,
  type UpdateStatus,
} from '../../../src/shared/update-check';
import { UpdateCheckService, parseShipped, readCapped, registerUpdateCheckIpc, type FetchInit, type UpdateCheckDeps } from '../../../src/main/update-check';
import { updateCheckBridge } from '../../../src/main/update-check-bridge';
// @ts-expect-error plain .mjs build script
import { buildCommit, shippedDeps, writeShippedDeps } from '../../../scripts/shipped-deps.mjs';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-20T12:00:00Z');

/** endoflife.date `products/electron` (shape as verified against the live API). */
const eol = (o: { latest45?: string; eolFrom?: string; isEol?: boolean; majors?: string[] } = {}) => ({
  schema_version: '1.2.0',
  result: {
    name: 'electron',
    releases: (o.majors ?? ['46', '45', '44']).map((name) => ({
      name,
      isEol: name === '45' ? (o.isEol ?? false) : false,
      eolFrom: name === '45' ? (o.eolFrom ?? '2027-04-27') : '2027-06-30',
      latest: { name: name === '45' ? (o.latest45 ?? '45.4.1') : `${name}.0.2`, date: '2026-11-10', link: `https://github.com/electron/electron/releases/tag/v${name === '45' ? (o.latest45 ?? '45.4.1') : `${name}.0.2`}` },
    })),
  },
});

const GHSA = {
  id: 'GHSA-aaaa-bbbb-cccc',
  summary: 'DOMPurify allows  mutation XSS\nin some cases',
  aliases: ['CVE-2026-1111'],
  database_specific: { severity: 'HIGH' },
  severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N' }],
  affected: [
    { package: { name: 'dompurify', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '2.5.9' }] }] },
    { package: { name: 'dompurify', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '3.0.0' }, { fixed: '3.4.19' }] }] },
    { package: { name: 'other', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '9.9.9' }] }] },
  ],
};

/** A full commit id from one number: always 40 lowercase hex digits, distinct in its first seven. */
const sha = (n: number) => String(n).padStart(2, '0').repeat(20);
const BUILD = sha(10).slice(0, 7);
const LETTERS = 'abcdef'.repeat(7).slice(0, 40);
const APP = '0.6.0';
const DEPS: ShippedDeps = {
  electron: '45.4.1',
  packages: [{ name: 'dompurify', version: '3.4.18' }, { name: 'markdown-it', version: '15.0.3' }, { name: '@codemirror/view', version: '6.43.15' }],
  app: APP,
  commit: BUILD,
};

describe('host allowlist', () => {
  it('is exactly the three hosts, https, default port', () => {
    expect([...UPDATE_HOSTS].sort()).toEqual(['api.github.com', 'api.osv.dev', 'endoflife.date']);
    expect(Object.values(UPDATE_ENDPOINTS).every((u) => isAllowedUpdateUrl(`${u}/x`))).toBe(true);
    expect(isAllowedUpdateUrl('https://endoflife.date/api/v1/products/electron/')).toBe(true);
    expect(isAllowedUpdateUrl('https://api.osv.dev/v1/querybatch')).toBe(true);
    expect(isAllowedUpdateUrl(UPDATE_ENDPOINTS.github + GITHUB_TAGS_PATH)).toBe(true);
    expect(isAllowedUpdateUrl(UPDATE_ENDPOINTS.github + GITHUB_COMMITS_PATH)).toBe(true);
    for (const bad of [
      // GitHub look-alikes: another scheme, host, subdomain, port, user info, case trick
      'http://api.github.com/repos/s-kerdel/One-Editor/tags',
      'https://github.com/s-kerdel/One-Editor/tags',
      'https://api.github.com.evil.test/repos/s-kerdel/One-Editor/tags',
      'https://evil.test/?u=api.github.com',
      'https://uploads.github.com/x',
      'https://raw.githubusercontent.com/s-kerdel/One-Editor/main/package.json',
      'https://api.github.com:8443/repos/s-kerdel/One-Editor/tags',
      'https://user:pw@api.github.com/repos/s-kerdel/One-Editor/tags',
      'https://api.github.com@evil.test/',
      'https://API.GITHUB.COM.evil.test/',
      'http://api.osv.dev/v1/querybatch',
      'https://osv.dev/v1/querybatch',
      'https://api.osv.dev.evil.example/v1/querybatch',
      'https://evil.example/?x=api.osv.dev',
      'https://api.osv.dev:8443/v1/querybatch',
      'https://user:pw@api.osv.dev/v1/querybatch',
      'https://api.osv.dev@evil.example/',
      'https://ENDOFLIFE.date.evil/',
      'file:///etc/passwd',
      'not a url',
      '',
    ])
      expect(isAllowedUpdateUrl(bad), bad).toBe(false);
  });
});

describe('versions', () => {
  it('compares numerically, prerelease below its release', () => {
    expect(compareVersions('45.4.2', '45.4.1')).toBeGreaterThan(0);
    expect(compareVersions('45.10.0', '45.9.9')).toBeGreaterThan(0);
    expect(compareVersions('45.4.1', '45.4.1')).toBe(0);
    expect(compareVersions('v45.4.1', '45.4.1')).toBe(0);
    expect(compareVersions('44.9.9', '45.0.0')).toBeLessThan(0);
    expect(compareVersions('46.0.0-beta.2', '46.0.0')).toBeLessThan(0);
    expect(compareVersions('46.0.0-beta.10', '46.0.0-beta.2')).toBeGreaterThan(0);
    expect(compareVersions('garbage', '1.0.0')).toBeLessThan(0);
  });
});

describe('schedule', () => {
  it('never when switched off', () => {
    expect(isCheckDue(false, null, NOW)).toBe(false);
    expect(isCheckDue(false, NOW - 30 * DAY, NOW)).toBe(false);
  });
  it('due when never checked or a week old; not before', () => {
    expect(isCheckDue(true, null, NOW)).toBe(true);
    expect(isCheckDue(true, NOW - CHECK_INTERVAL_MS, NOW)).toBe(true);
    expect(isCheckDue(true, NOW - CHECK_INTERVAL_MS + 1, NOW)).toBe(false);
    expect(isCheckDue(true, NOW - DAY, NOW)).toBe(false);
    expect(isCheckDue(true, NOW + DAY, NOW)).toBe(true); // clock was set back
    expect(isCheckDue(true, NOW + 2000, NOW)).toBe(false); // a time sync step is not
  });
});

describe('Electron: patch, end of support, newer major', () => {
  const ids = (f: Finding[]) => f.map((x) => `${x.id}:${x.level}`);
  it('newest patch, far from end of support: only the newer major (info)', () => {
    const f = electronFindings(eol(), '45.4.1', NOW);
    expect(ids(f)).toEqual(['electron-major:info']);
    expect(f[0].summary).toContain('Electron 46');
    expect(alerting(f)).toEqual([]);
  });
  it('a newer patch of the same major is a warning with both versions', () => {
    const [p] = electronFindings(eol({ latest45: '45.4.3' }), '45.4.1', NOW);
    expect(p).toMatchObject({ id: 'electron-patch', level: 'warn', pkg: 'electron', version: '45.4.1', fixed: '45.4.3', url: 'https://releases.electronjs.org/release/v45.4.3' });
    expect(electronFindings(eol({ latest45: '45.4.0' }), '45.4.1', NOW).some((x) => x.id === 'electron-patch')).toBe(false);
  });
  it('the link is built from the version, never taken from the reply', () => {
    const body = eol({ latest45: '45.4.3' });
    body.result.releases[1].latest.link = 'https://evil.example/x';
    expect(electronFindings(body, '45.4.1', NOW)[0].url).toBe('https://releases.electronjs.org/release/v45.4.3');
  });
  it('end of support: quiet at 46 days, warns at 45, on the day and after', () => {
    const at = (days: number) => new Date(NOW + days * DAY).toISOString().slice(0, 10);
    const eolRow = (eolFrom: string, isEol = false) => electronFindings(eol({ eolFrom, isEol }), '45.4.1', NOW).find((x) => x.id === 'electron-eol');
    expect(daysUntil(at(46), NOW)).toBe(46);
    expect(eolRow(at(47))).toBeUndefined();
    expect(eolRow(at(46))).toBeUndefined();
    expect(eolRow(at(45))).toMatchObject({ level: 'warn' });
    expect(eolRow(at(45))!.summary).toContain('45 days');
    expect(eolRow(at(1))!.summary).toContain('1 day)');
    expect(eolRow(at(0))!.summary).toContain('out of support');
    expect(eolRow(at(-30))!.summary).toContain('out of support since');
    expect(eolRow(at(200), true)!.summary).toContain('out of support');
  });
  it('unknown major or no newer one: nothing; a wrong shape is an error', () => {
    expect(electronFindings(eol({ majors: ['45', '44'] }), '45.4.1', NOW)).toEqual([]);
    expect(electronFindings(eol({ majors: ['44'] }), '45.4.1', NOW)).toEqual([]);
    expect(() => electronFindings({ result: {} }, '45.4.1', NOW)).toThrow(/Unexpected reply/);
    expect(() => electronFindings(null, '45.4.1', NOW)).toThrow();
  });
});

describe('OSV: queries, hits, severity, fixed version', () => {
  it('sends names and versions only, Electron first, no duplicates', () => {
    const q = osvQueries({ electron: '45.4.1', packages: [...DEPS.packages, DEPS.packages[0], { name: 'electron', version: '1.0.0' }, { name: '../x', version: '1.0.0' }, { name: 'ok', version: 'nope' }] });
    expect(q).toEqual([
      { package: { name: 'electron', ecosystem: 'npm' }, version: '45.4.1' },
      { package: { name: 'dompurify', ecosystem: 'npm' }, version: '3.4.18' },
      { package: { name: 'markdown-it', ecosystem: 'npm' }, version: '15.0.3' },
      { package: { name: '@codemirror/view', ecosystem: 'npm' }, version: '6.43.15' },
    ]);
    // The whole request body: nothing but these keys.
    expect(Object.keys(JSON.parse(JSON.stringify({ queries: q })))).toEqual(['queries']);
  });
  it('maps results to packages by position', () => {
    const q = osvQueries(DEPS);
    const hits = osvHits(q, { results: [{}, { vulns: [{ id: 'GHSA-aaaa-bbbb-cccc', modified: 'x' }, { id: 'GHSA-aaaa-bbbb-cccc' }, { id: '../../etc' }] }, { vulns: [] }, { vulns: [{ id: 'CVE-2026-2222' }] }] });
    expect(hits).toEqual([
      { id: 'GHSA-aaaa-bbbb-cccc', pkg: 'dompurify', version: '3.4.18' },
      { id: 'CVE-2026-2222', pkg: '@codemirror/view', version: '6.43.15' },
    ]);
    expect(() => osvHits(q, { results: [{}] })).toThrow(/Unexpected reply/);
    expect(() => osvHits(q, {})).toThrow(/Unexpected reply/);
  });
  it('accepts advisory ids only', () => {
    for (const ok of ['GHSA-aaaa-bbbb-cccc', 'CVE-2026-1234', 'MAL-2026-1', 'PYSEC-2021-12']) expect(isVulnId(ok), ok).toBe(true);
    for (const bad of ['', 'x', '../x', 'GHSA/../x', 'GHSA-aaaa?x=1', 'a'.repeat(80), 5, null]) expect(isVulnId(bad), String(bad)).toBe(false);
  });
  it('CVSS v3 base scores match the specification examples', () => {
    expect(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBe(9.8);
    expect(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N')).toBe(6.1);
    expect(cvss3Score('CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H')).toBe(10);
    expect(cvss3Score('CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H')).toBe(7.8);
    expect(cvss3Score('CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:N/A:N')).toBe(3.7);
    expect(cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N')).toBe(0);
    expect(cvss3Score('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N')).toBeNull();
    expect(cvss3Score('CVSS:3.1/AV:X')).toBeNull();
  });
  it('severity: GitHub rating first, then CVSS, then unknown; malware is critical', () => {
    expect(severityOf(GHSA)).toBe('HIGH');
    expect(severityOf({ database_specific: { severity: 'moderate' } })).toBe('MODERATE');
    expect(severityOf({ database_specific: { severity: 'MEDIUM' } })).toBe('MODERATE');
    expect(severityOf({ severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }] })).toBe('CRITICAL');
    expect(severityOf({ severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:N/A:N' }] })).toBe('LOW');
    expect(severityOf({ severity: [{ type: 'CVSS_V4', score: 'CVSS:4.0/AV:N' }] })).toBe('UNKNOWN');
    expect(severityOf({ id: 'MAL-2026-7' })).toBe('CRITICAL');
    expect(severityOf(null)).toBe('UNKNOWN');
  });
  it('fixed version: the lowest fix above the shipped version, for this package', () => {
    expect(fixedVersion(GHSA, 'dompurify', '3.4.18')).toBe('3.4.19');
    expect(fixedVersion(GHSA, 'dompurify', '2.0.0')).toBe('2.5.9');
    expect(fixedVersion(GHSA, 'dompurify', '4.0.0')).toBeNull();
    expect(fixedVersion(GHSA, 'markdown-it', '1.0.0')).toBeNull();
    expect(fixedVersion({}, 'dompurify', '1.0.0')).toBeNull();
  });
  it('a row: level from severity, one-line summary, osv.dev link', () => {
    const hit = { id: 'GHSA-aaaa-bbbb-cccc', pkg: 'dompurify', version: '3.4.18' };
    expect(vulnFinding(hit, GHSA)).toEqual({
      id: 'vuln:GHSA-aaaa-bbbb-cccc:dompurify@3.4.18',
      kind: 'vuln',
      level: 'high',
      pkg: 'dompurify',
      version: '3.4.18',
      fixed: '3.4.19',
      severity: 'HIGH',
      summary: 'DOMPurify allows mutation XSS in some cases',
      url: 'https://osv.dev/vulnerability/GHSA-aaaa-bbbb-cccc',
    });
    expect(vulnFinding(hit, { ...GHSA, database_specific: { severity: 'LOW' } }).level).toBe('warn');
    // Details not fetched (cap / failure): still a row, orange, with the link.
    expect(vulnFinding(hit, null)).toMatchObject({ level: 'warn', severity: 'UNKNOWN', fixed: null, url: 'https://osv.dev/vulnerability/GHSA-aaaa-bbbb-cccc' });
    expect(vulnFinding(hit, { summary: 'x'.repeat(500) }).summary.length).toBe(200);
  });
  it('sorts red, orange, info', () => {
    const f = (id: string, level: Finding['level'], severity?: Finding['severity']): Finding => ({ id, kind: 'vuln', level, pkg: 'p', version: '1.0.0', fixed: null, severity, summary: '', url: 'https://osv.dev/vulnerability/x' });
    expect(sortFindings([f('i', 'info'), f('m', 'warn', 'MODERATE'), f('h', 'high', 'HIGH'), f('c', 'high', 'CRITICAL')]).map((x) => x.id)).toEqual(['c', 'h', 'm', 'i']);
  });
});

describe('cache', () => {
  const finding = vulnFinding({ id: 'GHSA-aaaa-bbbb-cccc', pkg: 'dompurify', version: '3.4.18' }, GHSA);
  it('findings go away when the build ships another version', () => {
    const el = electronFindings(eol({ latest45: '45.4.3' }), '45.4.1', NOW);
    expect(stillShipped([finding, ...el], DEPS)).toHaveLength(1 + el.length);
    expect(stillShipped([finding, ...el], { ...DEPS, electron: '45.4.3', packages: [{ name: 'dompurify', version: '3.4.19' }] })).toEqual([]);
    expect(stillShipped([finding, ...el], { ...DEPS, electron: '45.4.1', packages: [] })).toEqual(el);
  });
  it('rows about One go when the build is another One: a new version drops the release row, another commit the commits row', () => {
    const [rel, com] = githubFindingsOf({ version: APP, latest: '0.6.1', commit: BUILD, behind: 2 });
    expect(stillShipped([rel, com], DEPS)).toEqual([rel, com]);
    expect(stillShipped([rel, com], { ...DEPS, app: '0.6.1' })).toEqual([com]);
    expect(stillShipped([rel, com], { ...DEPS, commit: sha(11).slice(0, 7) })).toEqual([rel]);
    expect(stillShipped([rel, com], { ...DEPS, commit: null })).toEqual([rel]); // a dev build claims nothing about commits
    expect(stillShipped([rel, com], { ...DEPS, app: '' })).toEqual([com]);
  });
  it('a damaged or doctored file gives a clean status', () => {
    expect(parseStatus(null)).toEqual({ lastChecked: null, lastError: null, lastAttempt: null, checking: false, findings: [], summary: null });
    expect(parseStatus('x').findings).toEqual([]);
    const s = parseStatus({
      lastChecked: NOW,
      lastAttempt: 'x',
      lastError: 5,
      checking: true,
      findings: [finding, { ...finding, url: 'javascript:alert(1)' }, { ...finding, url: 'https://evil.example/' }, { ...finding, level: 'boom' }, { ...finding, pkg: '<img>' }, null, 7],
    });
    expect(s).toEqual({ lastChecked: NOW, lastError: null, lastAttempt: null, checking: false, findings: [finding], summary: null });
  });
});

describe('summary: what a check looked at', () => {
  it('Electron: shipped version, newest patch, supported until when, newer major', () => {
    expect(electronSummary(eol(), '45.4.1', NOW)).toEqual({ version: '45.4.1', latest: '45.4.1', eol: '2027-04-27', supported: true, newestMajor: '46' });
    expect(electronSummary(eol({ latest45: '45.4.3' }), '45.4.1', NOW).latest).toBe('45.4.3');
    expect(electronSummary(eol({ eolFrom: '2026-11-01' }), '45.4.1', NOW).supported).toBe(false);
    expect(electronSummary(eol({ isEol: true }), '45.4.1', NOW).supported).toBe(false);
    expect(electronSummary(eol({ majors: ['44'] }), '45.4.1', NOW)).toEqual({ version: '45.4.1', latest: null, eol: null, supported: null, newestMajor: null });
    expect(electronSummary(eol({ majors: ['46', '44'] }), '45.4.1', NOW)).toMatchObject({ supported: null, newestMajor: '46' });
    expect(() => electronSummary({ result: {} }, '45.4.1', NOW)).toThrow(/Unexpected reply/);
  });
  it('untrusted reply text: only plain versions of the same major and real dates are kept', () => {
    for (const bad of ['45.4.3+<img src=x onerror=alert(1)>', '45.4.3 <b>', '45.4.3/../../x', '45.4.3?x=1', '45.4.3#x', '<script>', '44.9.9', 'x'.repeat(60)]) {
      expect(electronSummary(eol({ latest45: bad }), '45.4.1', NOW).latest, bad).toBeNull();
      expect(electronFindings(eol({ latest45: bad }), '45.4.1', NOW).some((f) => f.id === 'electron-patch'), bad).toBe(false);
    }
    expect(electronSummary(eol({ latest45: '45.5.0-beta.2' }), '45.4.1', NOW).latest).toBe('45.5.0-beta.2');
    for (const bad of ['2027-13-45', 'soon', '2027-04-27T00:00Z', '<img>']) expect(electronSummary(eol({ eolFrom: bad }), '45.4.1', NOW), bad).toMatchObject({ eol: null, supported: true });
  });
  it('packages: every package sent is a row, with its number of distinct advisories', () => {
    const hits = [
      { id: 'GHSA-aaaa-bbbb-cccc', pkg: 'dompurify', version: '3.4.18' },
      { id: 'CVE-2026-1111', pkg: 'dompurify', version: '3.4.18' },
      { id: 'GHSA-dddd-eeee-ffff', pkg: '@codemirror/view', version: '6.43.15' },
    ];
    expect(packageChecks(osvQueries(DEPS), hits)).toEqual([
      { name: 'electron', version: '45.4.1', vulns: 0 },
      { name: 'dompurify', version: '3.4.18', vulns: 2 },
      { name: 'markdown-it', version: '15.0.3', vulns: 0 },
      { name: '@codemirror/view', version: '6.43.15', vulns: 1 },
    ]);
  });
  const good: CheckSummary = {
    at: NOW,
    ms: 1234,
    electron: { version: '45.4.1', latest: '45.4.3', eol: '2027-04-27', supported: true, newestMajor: '46' },
    electronError: null,
    packages: packageChecks(osvQueries(DEPS), [{ id: 'GHSA-aaaa-bbbb-cccc', pkg: 'dompurify', version: '3.4.18' }]),
    packagesError: null,
    github: { version: APP, latest: '0.6.1', commit: BUILD, behind: 2 },
    githubError: null,
  };
  it('a stored summary comes back as written; doctored fields are dropped, text is capped', () => {
    expect(parseSummary(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(parseStatus({ lastChecked: NOW, summary: good }).summary).toEqual(good);
    for (const bad of [null, 'x', 5, {}, { at: 'x' }, { at: -1 }]) expect(parseSummary(bad), JSON.stringify(bad)).toBeNull();
    const doctored = parseSummary({
      at: NOW,
      ms: -5,
      electron: { version: '45.4.1', latest: '45.4.3<img>', eol: 'tomorrow', supported: 'yes', newestMajor: '<b>46</b>' },
      electronError: `<img src=x onerror=alert(1)>${'x'.repeat(500)}`,
      packages: [{ name: '<img src=x>', version: '1.0.0', vulns: 1 }, { name: 'ok', version: '1.0.0 /home/me', vulns: 0 }, { name: 'fine', version: '2.0.0', vulns: 1e9 }, { name: 'neg', version: '1.0.0', vulns: -3 }, { name: 'frac', version: '1.0.0', vulns: 1.5 }, null, 'x'],
      packagesError: 42,
    })!;
    expect(doctored).toEqual({
      at: NOW,
      ms: 0,
      electron: { version: '45.4.1', latest: null, eol: null, supported: null, newestMajor: null },
      electronError: `<img src=x onerror=alert(1)>${'x'.repeat(500)}`.slice(0, 200),
      packages: [{ name: 'fine', version: '2.0.0', vulns: 999 }, { name: 'neg', version: '1.0.0', vulns: 0 }, { name: 'frac', version: '1.0.0', vulns: 0 }],
      packagesError: null,
      github: null,
      githubError: null,
    });
    expect(parseSummary({ at: NOW, electron: { version: '<b>' }, packages: 'x', ms: 1e12 })).toMatchObject({ electron: null, packages: null, ms: 3_600_000 });
    const many = Array.from({ length: MAX_SUMMARY_PACKAGES + 10 }, (_, i) => ({ name: `p${i}`, version: '1.0.0', vulns: 0 }));
    expect(parseSummary({ at: NOW, packages: many })!.packages).toHaveLength(MAX_SUMMARY_PACKAGES);
  });
  it('a summary is about one build: another Electron or other package versions drop it', () => {
    const s = { ...good, electron: electronSummary(eol(), '45.4.1', NOW) };
    expect(sameBuild(s, DEPS)).toBe(true);
    expect(sameBuild(s, { ...DEPS, electron: '45.4.3' })).toBe(false);
    expect(sameBuild(s, { ...DEPS, packages: [{ name: 'dompurify', version: '3.4.19' }, ...DEPS.packages.slice(1)] })).toBe(false);
    expect(sameBuild(s, { ...DEPS, packages: DEPS.packages.slice(1) })).toBe(false);
    expect(sameBuild({ ...s, packages: null }, DEPS)).toBe(true);
    expect(sameBuild({ ...s, electron: null }, { ...DEPS, electron: '45.4.3' })).toBe(false); // the list starts with Electron
  });
  it('and about one One: another version or commit drops it; a summary without the GitHub part is kept', () => {
    expect(sameBuild(good, DEPS)).toBe(true);
    expect(sameBuild(good, { ...DEPS, app: '0.6.1' })).toBe(false);
    expect(sameBuild(good, { ...DEPS, commit: sha(11).slice(0, 7) })).toBe(false);
    expect(sameBuild(good, { ...DEPS, commit: null })).toBe(false);
    expect(sameBuild({ ...good, github: null, githubError: 'GitHub answered 404' }, { ...DEPS, app: '0.6.1' })).toBe(true);
  });
  it('the GitHub part of a stored summary: every field typed, a doctored one dropped', () => {
    const g = (o: Record<string, unknown>) => parseSummary({ at: NOW, github: { version: '0.6.0', latest: '0.6.1', commit: BUILD, behind: 1, ...o } })!.github;
    expect(g({})).toEqual({ version: '0.6.0', latest: '0.6.1', commit: BUILD, behind: 1 });
    expect(g({ behind: 0 })!.behind).toBe(0);
    expect(g({ behind: COMMITS_LISTED - 1 })!.behind).toBe(COMMITS_LISTED - 1);
    for (const bad of [-1, 1.5, COMMITS_LISTED, 1e9, '2', null, NaN, {}]) expect(g({ behind: bad })!.behind, String(bad)).toBeNull();
    expect(g({ commit: 'nope', behind: 3 })).toMatchObject({ commit: null, behind: null }); // no commit, no position
    for (const bad of ['0.6.1<img>', '0.6.1-beta.1', 'v0.6.1', '06.1.0', '1.2', '<script>', 'x'.repeat(50), 6, {}]) expect(g({ latest: bad })!.latest, String(bad)).toBeNull();
    expect(g({ latest: 5 })!.latest).toBeNull();
    for (const bad of ['<b>', '0.6.0 /home/me', '', 6, null, 'x'.repeat(60)]) expect(g({ version: bad }), String(bad)).toBeNull();
    for (const bad of [null, 'x', 5, []]) expect(parseSummary({ at: NOW, github: bad })!.github, String(bad)).toBeNull();
    expect(parseSummary({ at: NOW, githubError: `<img src=x onerror=alert(1)>${'x'.repeat(500)}` })!.githubError).toBe(`<img src=x onerror=alert(1)>${'x'.repeat(500)}`.slice(0, 200));
    expect(parseSummary({ at: NOW, githubError: 42 })!.githubError).toBeNull();
    // A summary stored before this half existed has neither field.
    expect(parseSummary({ at: NOW })).toMatchObject({ github: null, githubError: null });
  });
});

describe('One on GitHub: release tags, commits, findings (pure)', () => {
  const tag = (name: unknown) => ({ name, commit: { sha: sha(1), url: 'https://api.github.com/x' }, zipball_url: 'https://evil.test/z' });
  const g = (o: Partial<GithubSummary> = {}): GithubSummary => ({ version: APP, latest: APP, commit: BUILD, behind: 0, ...o });

  it('the repository is the one in package.json, and every path/link is built from it', () => {
    const root = path.resolve(__dirname, '../../..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(pkg.repository).toBe(`github:${GITHUB_REPO}`);
    expect(GITHUB_TAGS_PATH).toBe(`/repos/${GITHUB_REPO}/tags?per_page=100`);
    expect(GITHUB_COMMITS_PATH).toBe(`/repos/${GITHUB_REPO}/commits?per_page=30`);
    expect(GITHUB_PAGE).toBe(`https://github.com/${GITHUB_REPO}`);
    expect(releaseUrl('0.6.1')).toBe(`https://github.com/${GITHUB_REPO}/releases/tag/v0.6.1`);
    expect(COMMITS_PAGE).toBe(`https://github.com/${GITHUB_REPO}/commits`);
  });

  it('the newest release is the highest vX.Y.Z tag, compared as numbers (v0.10.0 is newer than v0.9.0)', () => {
    expect(newestReleaseTag([tag('v0.6.0'), tag('v0.5.9')])).toBe('0.6.0');
    expect(newestReleaseTag([tag('v0.9.0'), tag('v0.10.0'), tag('v0.8.7')])).toBe('0.10.0');
    expect(newestReleaseTag([tag('v0.5.9'), tag('v0.6.0'), tag('v0.6.0.1'), tag('v1.0.0'), tag('v0.99.99')])).toBe('1.0.0');
    expect(newestReleaseTag([tag('v1.2.3')])).toBe('1.2.3');
    expect(newestReleaseTag([])).toBeNull();
  });

  it('prereleases and odd names are not releases', () => {
    for (const name of ['v1.0.0-beta.1', 'v2.0.0-rc.1', '0.7.0', 'V0.7.0', 'v0.7', 'v0.7.0.1', 'v01.2.3', 'v0.07.0', 'v0.7.0 ', ' v0.7.0', 'v0.7.0\n', 'latest', 'v', '', 'vx.y.z', 'v99999.0.0', `v${'1'.repeat(30)}.0.0`, 'v0.7.0/../../x', 'v0.7.0"><script>', 'v1.0.0+build', `v0.7.0${'x'.repeat(500)}`]) {
      expect(newestReleaseTag([tag('v0.6.0'), tag(name)]), JSON.stringify(name)).toBe('0.6.0');
    }
    expect(newestReleaseTag([tag('v1.0.0-beta.1')])).toBeNull();
    for (const bad of [null, 5, {}, [null, 'v9.9.9', 7, { name: 99 }, { name: null }, { name: ['v9.9.9'] }, {}]]) {
      if (Array.isArray(bad)) expect(newestReleaseTag(bad)).toBeNull();
      else expect(() => newestReleaseTag(bad), JSON.stringify(bad)).toThrow(/Unexpected reply from GitHub/);
    }
    expect(() => newestReleaseTag({ message: 'Not Found' })).toThrow(/Unexpected reply from GitHub/);
  });

  it('only the first page counts (the API sends one page; a longer list is not read)', () => {
    const list = Array.from({ length: TAGS_LISTED }, () => tag('v0.1.0'));
    expect(newestReleaseTag([...list, tag('v9.9.9')])).toBe('0.1.0');
    expect(newestReleaseTag([...list.slice(1), tag('v9.9.9')])).toBe('9.9.9');
  });

  it('isTagVersion: plain X.Y.Z only (it ends up in a link)', () => {
    for (const ok of ['0.0.0', '0.6.1', '10.20.30', '9999.9999.9999']) expect(isTagVersion(ok), ok).toBe(true);
    for (const bad of ['', '1.2', '1.2.3.4', '01.2.3', '1.2.3-beta', '10000.0.0', ' 1.2.3', '1.2.3/', '1.2.3?x', '1.2.3#', '<1.2.3>', 'v1.2.3', 123, null, undefined]) expect(isTagVersion(bad), String(bad)).toBe(false);
  });

  it('parseCommit: lowercase hex, 7–40 characters; "-dirty" is dropped; anything else is "unknown"', () => {
    expect(parseCommit('abc1234')).toBe('abc1234');
    expect(parseCommit('abc1234-dirty')).toBe('abc1234');
    expect(parseCommit(sha(10))).toBe(sha(10));
    for (const bad of ['dev', '', 'abc123', 'ABC1234', 'abc1234-dirty-dirty', 'abc1234 ', 'abc1234\n', 'abc1234-x', 'g'.repeat(10), 'a'.repeat(41), '../abc1234', 'abc1234;rm -rf', 1234567, null, undefined, {}]) expect(parseCommit(bad), String(bad)).toBeNull();
  });

  it('commits: the build\'s place among the newest commits (0 = the newest one)', () => {
    const list = [sha(10), sha(11), sha(12), sha(13)].map((x) => ({ sha: x, commit: { message: 'x' } }));
    expect(commitsBehind(list, sha(10).slice(0, 7))).toBe(0);
    expect(commitsBehind(list, sha(12).slice(0, 7))).toBe(2);
    expect(commitsBehind(list, sha(13))).toBe(3); // the whole id works too
    expect(commitsBehind(list, 'abcdef1')).toBeNull(); // not there: an older build, or not pushed yet
    expect(commitsBehind(list, null)).toBeNull(); // a development build
    expect(commitsBehind([], BUILD)).toBeNull();
  });

  it('commits: the number is the place in the reply (an odd entry still counts as a place); only the first page is read', () => {
    const odd = [null, 5, { sha: 'ZZ' + sha(10).slice(2) }, { sha: sha(11).slice(0, 39) }, { sha: LETTERS.toUpperCase() }, { sha: 7 }, { sha: sha(12) }];
    expect(commitsBehind(odd, sha(12).slice(0, 7))).toBe(6);
    expect(commitsBehind([{ sha: LETTERS }], LETTERS.slice(0, 7))).toBe(0);
    expect(commitsBehind([{ sha: LETTERS.toUpperCase() }], LETTERS.slice(0, 7))).toBeNull(); // GitHub writes lowercase
    const page = Array.from({ length: COMMITS_LISTED }, (_, i) => ({ sha: sha(20 + (i % 70)) }));
    expect(commitsBehind([...page, { sha: sha(10) }], BUILD)).toBeNull(); // the 31st is not read
    expect(commitsBehind([...page.slice(1), { sha: sha(10) }], BUILD)).toBe(COMMITS_LISTED - 1);
    for (const bad of [null, 'x', 5, {}, { message: 'Not Found' }]) expect(() => commitsBehind(bad, BUILD), JSON.stringify(bad)).toThrow(/Unexpected reply from GitHub/);
  });

  it('a newer release is a warning with both versions and a link built from the version', () => {
    const f = githubFindingsOf(g({ latest: '0.6.1' }));
    expect(f).toEqual([
      { id: 'app-update', kind: 'app-update', level: 'warn', pkg: 'one', version: '0.6.0', fixed: '0.6.1', summary: 'One 0.6.1 is out on GitHub. This build is 0.6.0.', url: `https://github.com/${GITHUB_REPO}/releases/tag/v0.6.1` },
    ]);
    expect(alerting(f)).toHaveLength(1); // the shield counts it
    expect(githubFindingsOf(g({ latest: '0.10.0', version: '0.9.0' }))[0]).toMatchObject({ fixed: '0.10.0' });
  });

  it('same release, a build that is ahead, no tag at all, a prerelease build of the newest: no release row', () => {
    expect(githubFindingsOf(g({ latest: '0.6.0' }))).toEqual([]);
    expect(githubFindingsOf(g({ latest: '0.5.9' }))).toEqual([]);
    expect(githubFindingsOf(g({ latest: null }))).toEqual([]);
    expect(githubFindingsOf(g({ latest: '0.6.0', version: '0.6.0-beta.1' })).map((f) => f.id)).toEqual(['app-update']);
    expect(githubFindingsOf(g({ latest: '0.6.0', version: '0.6.1-beta.1' }))).toEqual([]);
  });

  it('new commits are a note (info, no shield) with the build\'s commit; nothing when up to date or unknown', () => {
    const [c] = githubFindingsOf(g({ behind: 3 }));
    expect(c).toEqual({ id: 'app-commits', kind: 'app-commits', level: 'info', pkg: 'one', version: BUILD, fixed: null, summary: '3 new commits on GitHub since this build.', url: COMMITS_PAGE });
    expect(githubFindingsOf(g({ behind: 1 }))[0].summary).toBe('1 new commit on GitHub since this build.');
    expect(alerting(githubFindingsOf(g({ behind: 3 })))).toEqual([]);
    expect(githubFindingsOf(g({ behind: 0 }))).toEqual([]);
    expect(githubFindingsOf(g({ behind: null }))).toEqual([]);
    expect(githubFindingsOf(g({ behind: 4, commit: null }))).toEqual([]);
    expect(githubFindingsOf(g({ latest: '0.7.0', behind: 2 })).map((f) => f.id)).toEqual(['app-update', 'app-commits']);
  });

  it('githubSummary: both replies against this build; a wrong shape in either is an error', () => {
    expect(githubSummary([tag('v0.7.0')], [{ sha: sha(11) }, { sha: sha(10) }], { app: APP, commit: BUILD })).toEqual({ version: APP, latest: '0.7.0', commit: BUILD, behind: 1 });
    expect(githubSummary([], [], { app: APP, commit: null })).toEqual({ version: APP, latest: null, commit: null, behind: null });
    expect(() => githubSummary({}, [], { app: APP, commit: BUILD })).toThrow(/GitHub/);
    expect(() => githubSummary([], 'x', { app: APP, commit: BUILD })).toThrow(/GitHub/);
  });
});

describe('shipped dependency list (build time)', () => {
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'app', version: '1.0.0' },
      'node_modules/electron': { version: '45.4.1', dev: true },
      'node_modules/vitest': { version: '5.1.1', dev: true },
      'node_modules/preact': { version: '11.2.0' },
      'node_modules/@codemirror/view': { version: '6.43.15' },
      'node_modules/mermaid': { version: '12.3.0' },
      'node_modules/mermaid/node_modules/katex': { version: '0.18.10' },
      'node_modules/katex': { version: '0.19.1' },
      'node_modules/node-pty': { version: '1.1.0' },
      'node_modules/@napi-rs/canvas': { version: '1.1.1', optional: true },
      'node_modules/@types/trusted-types': { version: '2.0.7', devOptional: true },
      'node_modules/linked': { resolved: '../linked', link: true },
      'node_modules/a/node_modules/preact': { version: '11.2.0' },
    },
  };
  it('production + transitive, exact versions, no dev-only packages, sorted and unique', () => {
    expect(shippedDeps(lock)).toEqual({
      electron: '45.4.1',
      packages: [
        { name: '@codemirror/view', version: '6.43.15' },
        { name: '@napi-rs/canvas', version: '1.1.1' },
        { name: '@types/trusted-types', version: '2.0.7' },
        { name: 'katex', version: '0.18.10' },
        { name: 'katex', version: '0.19.1' },
        { name: 'mermaid', version: '12.3.0' },
        { name: 'node-pty', version: '1.1.0' },
        { name: 'preact', version: '11.2.0' },
      ],
    });
    expect(() => shippedDeps({})).toThrow(/packages/);
    expect(() => shippedDeps({ packages: { 'node_modules/preact': { version: '1.0.0' } } })).toThrow(/electron/);
  });
  it('the real lockfile: every direct dependency is in it, Electron matches, nothing but names + versions', () => {
    const root = path.resolve(__dirname, '../../..');
    const real = shippedDeps(JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')));
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const names = new Set(real.packages.map((p: { name: string }) => p.name));
    for (const d of Object.keys(pkg.dependencies)) expect(names.has(d), d).toBe(true);
    for (const d of ['vitest', 'vite', 'esbuild', '@playwright/test', 'typescript', 'electron']) expect(names.has(d), d).toBe(false);
    expect(real.electron).toMatch(/^\d+\.\d+\.\d+$/);
    for (const p of real.packages) expect(Object.keys(p)).toEqual(['name', 'version']);
    // Every entry survives the app's own validation (nothing is silently dropped from a check).
    expect(parseShipped(real, real.electron).packages).toEqual(real.packages);
    expect(osvQueries(parseShipped(real, real.electron))).toHaveLength(real.packages.length + 1);
  });
  it('the app drops odd entries instead of sending them', () => {
    expect(parseShipped({ packages: [{ name: 'ok', version: '1.2.3' }, { name: 'C:\\Users\\me', version: '1.0.0' }, { name: 'x', version: '1.0.0 /home/me' }, null, 'x'] }, '45.4.1')).toEqual({ electron: '45.4.1', packages: [{ name: 'ok', version: '1.2.3' }], app: '', commit: null });
    expect(parseShipped(null, '45.4.1')).toEqual({ electron: '45.4.1', packages: [], app: '', commit: null });
  });
  it('the build\'s own version and commit: the running app\'s version, a strictly validated commit', () => {
    expect(parseShipped({ packages: [], commit: BUILD }, '45.4.1', '0.6.0')).toMatchObject({ app: '0.6.0', commit: BUILD });
    expect(parseShipped({ packages: [], commit: `${BUILD}-dirty` }, '45.4.1', '0.6.0').commit).toBe(BUILD);
    for (const bad of ['dev', '', 'ABCDEF1', 'abc123', 'abc1234 --upload', '../x', `${'a'.repeat(41)}`, 7, null, {}]) expect(parseShipped({ packages: [], commit: bad }, '45.4.1', '0.6.0').commit, String(bad)).toBeNull();
    for (const bad of ['', 'dev', '0.6', '<b>0.6.0</b>', '0.6.0 /home/me']) expect(parseShipped(null, '45.4.1', bad).app, bad).toBe('');
  });
  it('the build script writes the commit next to the versions; a dev build or an odd value writes none', () => {
    expect(buildCommit('abc1234')).toBe('abc1234');
    expect(buildCommit('abc1234-dirty')).toBe('abc1234');
    for (const bad of ['', undefined, null, 'dev', 'abc123', 'ABC1234', 'abc1234;rm', 5]) expect(buildCommit(bad), String(bad)).toBe('');
    const root = path.resolve(__dirname, '../../..');
    fs.mkdirSync(path.join(root, '.tmp'), { recursive: true });
    const dir = fs.mkdtempSync(path.join(root, '.tmp', 'updates-unit-'));
    try {
      const file = path.join(dir, 'main/shipped-deps.json');
      writeShippedDeps(root, file, { commit: 'abc1234-dirty' });
      const withCommit = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(withCommit.commit).toBe('abc1234');
      expect(Object.keys(withCommit).sort()).toEqual(['commit', 'electron', 'packages']);
      expect(parseShipped(withCommit, withCommit.electron, '0.6.0').commit).toBe('abc1234');
      writeShippedDeps(root, file, {});
      expect(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).sort()).toEqual(['electron', 'packages']);
      writeShippedDeps(root, file, { commit: 'dev' });
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).not.toHaveProperty('commit');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---- the service (main) with an injected fetch: never the network ----------------------------------

interface Call {
  url: string;
  init: FetchInit;
}

const TAGS_URL = UPDATE_ENDPOINTS.github + GITHUB_TAGS_PATH;
const COMMITS_URL = UPDATE_ENDPOINTS.github + GITHUB_COMMITS_PATH;

function setup(
  o: {
    enabled?: boolean;
    state?: unknown;
    eolBody?: unknown;
    batch?: (queries: { package: { name: string }; version: string }[]) => unknown;
    vuln?: (id: string) => unknown;
    fail?: (url: string) => boolean;
    shipped?: unknown;
    /** What GitHub answers: the release tags, the newest commits (default: this build is the newest of both). */
    tags?: unknown;
    commits?: unknown;
    /** An error status (or a reply that is not JSON) for the GitHub URLs. */
    ghStatus?: number;
    ghRaw?: string;
    appVersion?: string;
  } = {},
) {
  const calls: Call[] = [];
  const events: UpdateStatus[] = [];
  const written: unknown[] = [];
  const flags = { enabled: o.enabled ?? true, now: NOW, state: o.state ?? null as unknown, offline: false };
  const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
  const deps: UpdateCheckDeps = {
    isEnabled: () => flags.enabled,
    electronVersion: '45.4.1',
    appVersion: o.appVersion ?? APP,
    shipped: () => ('shipped' in o ? o.shipped : { electron: '45.3.4', packages: DEPS.packages, commit: BUILD }),
    endpoints: UPDATE_ENDPOINTS,
    allow: (u) => isAllowedUpdateUrl(u),
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (flags.offline || o.fail?.(url)) throw new TypeError('net::ERR_INTERNET_DISCONNECTED');
      if (url === 'https://endoflife.date/api/v1/products/electron/') return json(o.eolBody ?? eol());
      if (url === 'https://api.osv.dev/v1/querybatch') {
        const queries = JSON.parse(init.body!).queries;
        return json(o.batch ? o.batch(queries) : { results: queries.map(() => ({})) });
      }
      if (url.startsWith('https://api.osv.dev/v1/vulns/')) return json(o.vuln ? o.vuln(decodeURIComponent(url.slice('https://api.osv.dev/v1/vulns/'.length))) : GHSA);
      if (url === TAGS_URL || url === COMMITS_URL) {
        if (o.ghStatus) return json({ message: 'nope' }, o.ghStatus);
        if (o.ghRaw !== undefined) return { ok: true, status: 200, headers: { get: () => null }, text: async () => o.ghRaw! };
        return url === TAGS_URL ? json('tags' in o ? o.tags : [{ name: `v${APP}` }, { name: 'v0.5.9' }]) : json('commits' in o ? o.commits : [{ sha: sha(10) }, { sha: sha(11) }, { sha: sha(12) }]);
      }
      return json({}, 404);
    },
    readState: async () => flags.state,
    writeState: async (s) => {
      written.push(s);
      flags.state = s;
    },
    onChange: (s) => events.push(s),
    now: () => flags.now,
  };
  return { svc: new UpdateCheckService(deps), calls, events, written, flags, deps };
}

const dompurifyHit = (queries: { package: { name: string } }[]) => ({ results: queries.map((q) => (q.package.name === 'dompurify' ? { vulns: [{ id: 'GHSA-aaaa-bbbb-cccc' }] } : {})) });

describe('UpdateCheckService', () => {
  it('switched off: the automatic check refuses and nothing is fetched', async () => {
    const t = setup({ enabled: false });
    await expect(t.svc.check(false)).rejects.toMatchObject({ code: 'EDISABLED' });
    await expect(t.svc.check('true')).rejects.toMatchObject({ code: 'EDISABLED' }); // only `true` is manual
    t.flags.now = NOW + 30 * DAY; // however long ago
    await expect(t.svc.check(undefined)).rejects.toMatchObject({ code: 'EDISABLED' });
    expect(await t.svc.status()).toMatchObject({ lastChecked: null, findings: [], summary: null });
    expect(t.calls).toEqual([]);
    expect(t.written).toEqual([]);
  });

  it('switched off: "Check now" (manual) still goes, with the same requests; automatic stays refused after it', async () => {
    const t = setup({ enabled: false, batch: dompurifyHit });
    const s = await t.svc.check(true);
    expect(t.calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'GET https://endoflife.date/api/v1/products/electron/',
      'POST https://api.osv.dev/v1/querybatch',
      `GET ${TAGS_URL}`,
      `GET ${COMMITS_URL}`,
      'GET https://api.osv.dev/v1/vulns/GHSA-aaaa-bbbb-cccc',
    ]);
    // Same payload as an automatic check: names + versions, nothing about the setting or the trigger.
    expect(JSON.parse(t.calls[1].init.body!)).toEqual({ queries: osvQueries(DEPS) });
    expect(s).toMatchObject({ lastChecked: NOW, lastError: null });
    expect(t.written).toHaveLength(1);
    t.flags.now = NOW + 8 * DAY; // due, but the setting is off
    await expect(t.svc.check(false)).rejects.toMatchObject({ code: 'EDISABLED' });
    expect(t.calls).toHaveLength(5);
    // Manual again: no 7-day rule.
    t.flags.now = NOW + 8 * DAY + 1000;
    await t.svc.check(true);
    expect(t.calls).toHaveLength(10);
  });

  it('switched on: the automatic check goes when due', async () => {
    const t = setup({ enabled: true });
    await t.svc.check(false);
    expect(t.calls).toHaveLength(4);
    t.flags.enabled = false; // switched off later: automatic refused, even when due
    t.flags.now = NOW + 8 * DAY;
    await expect(t.svc.check(false)).rejects.toMatchObject({ code: 'EDISABLED' });
    expect(t.calls).toHaveLength(4);
  });

  it('a check: GETs for Electron and GitHub, one POST with names + versions only, one GET per advisory; the result is cached', async () => {
    const t = setup({ eolBody: eol({ latest45: '45.4.3' }), batch: dompurifyHit });
    const s = await t.svc.check(false);
    expect(t.calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'GET https://endoflife.date/api/v1/products/electron/',
      'POST https://api.osv.dev/v1/querybatch',
      `GET ${TAGS_URL}`,
      `GET ${COMMITS_URL}`,
      'GET https://api.osv.dev/v1/vulns/GHSA-aaaa-bbbb-cccc',
    ]);
    // Everything that leaves: no query strings (GitHub: the page size, fixed), no extra headers, and this exact body
    // (the running Electron, not the list's).
    for (const c of t.calls) {
      expect(new URL(c.url).search).toBe(new URL(c.url).hostname === 'api.github.com' ? `?per_page=${c.url.includes('/tags') ? TAGS_LISTED : COMMITS_LISTED}` : '');
      expect(Object.keys(c.init.headers).sort()).toEqual(c.init.method === 'POST' ? ['accept', 'content-type'] : ['accept']);
    }
    expect(JSON.parse(t.calls[1].init.body!)).toEqual({ queries: osvQueries(DEPS) });
    expect(t.calls[0].init.body).toBeUndefined();
    expect(s.findings.map((f) => `${f.level} ${f.pkg} ${f.version} → ${f.fixed}`)).toEqual(['high dompurify 3.4.18 → 3.4.19', 'warn electron 45.4.1 → 45.4.3', 'info electron 45.4.1 → null']);
    expect(s).toMatchObject({ lastChecked: NOW, lastAttempt: NOW, lastError: null, checking: false });
    expect(t.written).toHaveLength(1);
    expect(t.written[0]).toMatchObject({ v: 1, lastChecked: NOW, lastError: null });
    expect(t.written[0]).not.toHaveProperty('checking');
    // Nothing about this build leaves (its commit is compared here, never put into a request).
    for (const c of t.calls) expect(c.url + JSON.stringify(c.init)).not.toContain(BUILD);
    // main → renderer: "checking", then the result.
    expect(t.events.map((e) => e.checking)).toEqual([true, false]);

    // A new process reads the cache: same findings, no request.
    const again = setup({ state: t.flags.state });
    expect((await again.svc.status()).findings).toEqual(s.findings);
    expect(again.calls).toEqual([]);
  });

  it('automatic checks are a week apart; "Check now" always goes', async () => {
    const t = setup();
    await t.svc.check(false);
    expect(t.calls).toHaveLength(4);
    t.flags.now = NOW + 6 * DAY;
    await t.svc.check(false);
    expect(t.calls).toHaveLength(4);
    await t.svc.check(true);
    expect(t.calls).toHaveLength(8);
    t.flags.now += 7 * DAY;
    await t.svc.check(false);
    expect(t.calls).toHaveLength(12);
  });

  it('a check keeps a summary of what it looked at and how long it took; a new process reads it back', async () => {
    const t = setup({ eolBody: eol({ latest45: '45.4.3' }), batch: dompurifyHit });
    const fetch = t.deps.fetch;
    t.deps.fetch = async (url, init) => ((t.flags.now += 400), fetch(url, init));
    const s = await t.svc.check(true);
    expect(s.summary).toEqual({
      at: NOW,
      ms: 2000, // five requests, 400 ms each
      electron: { version: '45.4.1', latest: '45.4.3', eol: '2027-04-27', supported: true, newestMajor: '46' },
      electronError: null,
      packages: [
        { name: 'electron', version: '45.4.1', vulns: 0 },
        { name: 'dompurify', version: '3.4.18', vulns: 1 },
        { name: 'markdown-it', version: '15.0.3', vulns: 0 },
        { name: '@codemirror/view', version: '6.43.15', vulns: 0 },
      ],
      packagesError: null,
      github: { version: APP, latest: APP, commit: BUILD, behind: 0 },
      githubError: null,
    });
    // Persisted with the findings; the copy handed out is not the service's own.
    expect((t.written[0] as { summary: unknown }).summary).toEqual(s.summary);
    s.summary!.packages!.length = 0;
    expect((await t.svc.status()).summary!.packages).toHaveLength(4);
    const again = setup({ state: JSON.parse(JSON.stringify(t.flags.state)) });
    expect((await again.svc.status()).summary).toEqual((await t.svc.status()).summary);
    expect(again.calls).toEqual([]);
    // A rebuild with other versions: the old summary no longer describes what runs.
    const rebuilt = setup({ state: t.flags.state, shipped: { packages: [{ name: 'dompurify', version: '3.4.19' }, ...DEPS.packages.slice(1)] } });
    expect((await rebuilt.svc.status()).summary).toBeNull();
  });

  it('the summary says which half failed, in plain words; the other half is still there', async () => {
    const t = setup({ fail: (u) => u.includes('osv.dev') });
    expect((await t.svc.check(true)).summary).toMatchObject({ electron: { version: '45.4.1', latest: '45.4.1' }, electronError: null, packages: null, packagesError: 'Could not reach the update services (offline?)' });
    const u = setup({ eolBody: { nope: true } });
    const s = (await u.svc.check(true)).summary!;
    expect(s).toMatchObject({ electron: null, electronError: 'Unexpected reply from endoflife.date', packagesError: null });
    expect(s.packages).toHaveLength(4);
  });

  it('two checks at once share one run', async () => {
    const t = setup();
    const [a, b] = await Promise.all([t.svc.check(true), t.svc.check(true)]);
    expect(a.lastChecked).toBe(b.lastChecked);
    expect(t.calls).toHaveLength(4);
  });

  it('offline: quiet failure, the previous findings and date stay, the next launch tries again', async () => {
    const t = setup({ batch: dompurifyHit });
    await t.svc.check(true);
    t.flags.offline = true;
    t.flags.now = NOW + 8 * DAY;
    const s = await t.svc.check(false);
    expect(s.lastChecked).toBe(NOW);
    expect(s.lastAttempt).toBe(NOW + 8 * DAY);
    expect(s.lastError).toBe('Could not reach the update services (offline?)');
    expect(s.findings.map((f) => f.pkg)).toEqual(['dompurify', 'electron']);
    expect(isCheckDue(true, s.lastChecked, t.flags.now)).toBe(true);
  });

  it('one service down: the other half still updates, the check counts as failed', async () => {
    const t = setup({ eolBody: eol({ latest45: '45.4.3' }), fail: (u) => u.includes('osv.dev') });
    const s = await t.svc.check(true);
    expect(s.findings.map((f) => f.id)).toEqual(['electron-patch', 'electron-major']);
    expect(s.lastChecked).toBeNull();
    expect(s.lastError).toBeTruthy();
  });

  it('an error answer or a wrong body is a failed check, never a crash', async () => {
    const t = setup({ eolBody: { nope: true }, batch: () => ({ results: 'x' }) });
    const s = await t.svc.check(true);
    expect(s.lastError).toMatch(/Unexpected reply/);
    expect(s.findings).toEqual([]);
  });

  it('caps the detail requests; hits beyond the cap and failed details still get a row', async () => {
    const many = Array.from({ length: MAX_DETAILS + 5 }, (_, i) => ({ id: `GHSA-aaaa-bbbb-${String(i).padStart(4, '0')}` }));
    const t = setup({ batch: (q) => ({ results: q.map((x) => (x.package.name === 'dompurify' ? { vulns: many } : {})) }), fail: (u) => u.endsWith('-0003') });
    const s = await t.svc.check(true);
    expect(t.calls.filter((c) => c.url.includes('/v1/vulns/'))).toHaveLength(MAX_DETAILS);
    const rows = s.findings.filter((f) => f.kind === 'vuln');
    expect(rows).toHaveLength(MAX_DETAILS + 5);
    expect(rows.filter((f) => f.severity === 'UNKNOWN')).toHaveLength(6);
    expect(s.lastError).toBeNull();
  });

  it('refuses a URL outside the allowlist before any request', async () => {
    const t = setup();
    (t.deps as { endpoints: unknown }).endpoints = { eol: 'https://evil.example', osv: 'http://api.osv.dev', github: 'https://api.github.com.evil.test' };
    const s = await t.svc.check(true);
    expect(t.calls).toEqual([]);
    expect(s.lastError).toBe('Host not allowed');
  });

  it('findings of the cache disappear when the build ships fixed versions', async () => {
    const t = setup({ eolBody: eol({ latest45: '45.4.3' }), batch: dompurifyHit });
    await t.svc.check(true);
    const rebuilt = setup({ state: t.flags.state, shipped: { packages: [{ name: 'dompurify', version: '3.4.19' }] } });
    (rebuilt.deps as { electronVersion: string }).electronVersion = '45.4.3';
    expect((await rebuilt.svc.status()).findings).toEqual([]);
    expect(rebuilt.calls).toEqual([]);
  });

  it('a build without the list still checks Electron', async () => {
    const t = setup({ shipped: null });
    await t.svc.check(true);
    expect(JSON.parse(t.calls[1].init.body!)).toEqual({ queries: [{ package: { name: 'electron', ecosystem: 'npm' }, version: '45.4.1' }] });
  });
});

describe('UpdateCheckService: One on GitHub', () => {
  const GH = 'https://api.github.com/';
  const ghCalls = (t: ReturnType<typeof setup>) => t.calls.filter((c) => c.url.startsWith(GH));
  const row = (f: Finding) => `${f.level} ${f.kind} ${f.version} → ${f.fixed}`;

  it('asks GitHub for the tags and the newest commits: two plain GETs, fixed paths, nothing about this build', async () => {
    const t = setup({ tags: [{ name: 'v0.6.1' }, { name: 'v0.6.0' }] });
    await t.svc.check(true);
    expect(ghCalls(t).map((c) => `${c.init.method} ${c.url}`)).toEqual([`GET ${TAGS_URL}`, `GET ${COMMITS_URL}`]);
    for (const c of ghCalls(t)) {
      expect(c.init.headers).toEqual({ accept: 'application/vnd.github+json' });
      expect(c.init.body).toBeUndefined();
      expect(c.url).not.toContain(BUILD);
      expect(c.url).not.toContain(APP);
    }
  });

  it('a newer release tag is a warning (the shield counts it); the summary says what GitHub has', async () => {
    const t = setup({ tags: [{ name: 'v0.6.0' }, { name: 'v0.6.1' }, { name: 'v0.5.9' }] });
    const s = await t.svc.check(true);
    expect(s.findings.map(row)).toEqual(['warn app-update 0.6.0 → 0.6.1', 'info electron-major 45.4.1 → null']);
    expect(s.findings[0]).toMatchObject({ pkg: 'one', url: releaseUrl('0.6.1') });
    expect(alerting(s.findings)).toHaveLength(1);
    expect(s).toMatchObject({ lastChecked: NOW, lastError: null });
    expect(s.summary).toMatchObject({ github: { version: APP, latest: '0.6.1', commit: BUILD, behind: 0 }, githubError: null });
  });

  it('the same release, an older tag, no tag at all: no release row, no error', async () => {
    for (const tags of [[{ name: 'v0.6.0' }], [{ name: 'v0.5.0' }, { name: 'v0.4.0' }], [], [{ name: 'v1.0.0-beta.1' }]]) {
      const s = await setup({ tags }).svc.check(true);
      expect(s.findings.some((f) => f.kind === 'app-update'), JSON.stringify(tags)).toBe(false);
      expect(s.lastError).toBeNull();
      expect(s.summary!.github).toMatchObject({ latest: tags.length && tags[0].name === 'v0.6.0' ? '0.6.0' : tags.length && tags[0].name === 'v0.5.0' ? '0.5.0' : null });
    }
  });

  it('v0.10.0 is newer than v0.9.0 for a build on 0.9.0', async () => {
    const s = await setup({ appVersion: '0.9.0', tags: [{ name: 'v0.9.0' }, { name: 'v0.10.0' }] }).svc.check(true);
    expect(s.findings.find((f) => f.kind === 'app-update')).toMatchObject({ version: '0.9.0', fixed: '0.10.0', url: releaseUrl('0.10.0') });
  });

  it('commits newer than this build are a note: listed, no shield; up to date or not found: nothing', async () => {
    const behind = await setup({ commits: [{ sha: sha(12) }, { sha: sha(11) }, { sha: sha(10) }] }).svc.check(true);
    expect(behind.findings.map(row)).toEqual(['info electron-major 45.4.1 → null', `info app-commits ${BUILD} → null`]);
    expect(behind.findings[1].summary).toBe('2 new commits on GitHub since this build.');
    expect(alerting(behind.findings)).toEqual([]);
    expect(behind.summary!.github).toMatchObject({ commit: BUILD, behind: 2 });
    const same = await setup().svc.check(true);
    expect(same.findings.some((f) => f.kind === 'app-commits')).toBe(false);
    expect(same.summary!.github!.behind).toBe(0);
    const gone = await setup({ commits: [{ sha: sha(40) }, { sha: sha(41) }] }).svc.check(true); // an older build, or not pushed yet
    expect(gone.findings.some((f) => f.kind === 'app-commits')).toBe(false);
    expect(gone.summary!.github!.behind).toBeNull();
    expect(gone.lastError).toBeNull();
  });

  it('a development build (no commit) or a build without the list still checks the release; a "-dirty" build counts as its commit', async () => {
    const dev = await setup({ shipped: { electron: '45.3.4', packages: DEPS.packages }, tags: [{ name: 'v0.7.0' }], commits: [{ sha: sha(99) }] }).svc.check(true);
    expect(dev.summary!.github).toEqual({ version: APP, latest: '0.7.0', commit: null, behind: null });
    expect(dev.findings.map((f) => f.kind)).toContain('app-update');
    expect(dev.findings.map((f) => f.kind)).not.toContain('app-commits');
    const bare = await setup({ shipped: null, tags: [{ name: 'v0.7.0' }] }).svc.check(true);
    expect(bare.summary!.github).toMatchObject({ latest: '0.7.0', commit: null });
    expect(bare.summary!.packages).toHaveLength(1); // Electron only
    const dirty = await setup({ shipped: { electron: '45.3.4', packages: DEPS.packages, commit: `${BUILD}-dirty` }, commits: [{ sha: sha(11) }, { sha: sha(10) }] }).svc.check(true);
    expect(dirty.summary!.github).toMatchObject({ commit: BUILD, behind: 1 });
  });

  it('an error answer from GitHub is a failed GitHub part only: the others update, the check counts as failed', async () => {
    for (const [status, text] of [[404, 'GitHub answered 404'], [500, 'GitHub answered 500'], [502, 'GitHub answered 502'], [403, 'GitHub is limiting requests: try again later'], [429, 'GitHub is limiting requests: try again later']] as const) {
      const t = setup({ ghStatus: status, eolBody: eol({ latest45: '45.4.3' }), batch: dompurifyHit });
      const s = await t.svc.check(true);
      expect(s.lastError, String(status)).toBe(text);
      expect(s.lastChecked).toBeNull();
      expect(s.summary).toMatchObject({ github: null, githubError: text, electronError: null, packagesError: null });
      expect(s.summary!.electron).toMatchObject({ latest: '45.4.3' });
      expect(s.findings.map((f) => f.id)).toEqual(['vuln:GHSA-aaaa-bbbb-cccc:dompurify@3.4.18', 'electron-patch', 'electron-major']);
    }
  });

  it('a reply that is not what GitHub sends is an error, never a crash', async () => {
    const cases: [Parameters<typeof setup>[0], RegExp][] = [
      [{ ghRaw: 'not json' }, /Unexpected reply \(not JSON\)/],
      [{ ghRaw: '<!doctype html><title>Rate limit</title>' }, /Unexpected reply \(not JSON\)/],
      [{ ghRaw: 'x'.repeat(5 * 1024 * 1024) }, /Unexpected reply \(too large\)/],
      [{ tags: { message: 'Not Found', status: '404' } }, /Unexpected reply from GitHub/],
      [{ commits: 'a string' }, /Unexpected reply from GitHub/],
      [{ tags: null }, /Unexpected reply from GitHub/],
    ];
    for (const [o, re] of cases) {
      const s = await setup(o).svc.check(true);
      expect(s.lastError).toMatch(re);
      expect(s.summary!.github).toBeNull();
      expect(s.summary!.electron).not.toBeNull();
    }
  });

  it('hostile tag names, ids and urls never reach a link, a request or the stored file', async () => {
    const evil = ['v9.9.9"><script>alert(1)</script>', 'v9.9.9/../../../etc/passwd', 'v9.9.9?x=1', 'v9.9.9#frag', `v9.9.9${'x'.repeat(100_000)}`, 'v9.9.9-<img src=x onerror=alert(1)>', 'javascript:alert(1)', 'https://evil.test/v9.9.9'];
    const tags = [...evil.map((name) => ({ name, zipball_url: 'https://evil.test/z', html_url: 'https://evil.test/h', commit: { sha: 'x', url: 'https://evil.test/c' } })), { name: 'v0.7.0' }];
    const commits = [{ sha: '"><script>alert(1)</script>', html_url: 'https://evil.test/c' }, { sha: `${sha(10)}"><img src=x>` }, { sha: sha(10), commit: { message: '<script>alert(1)</script>' }, html_url: 'https://evil.test/c' }];
    const t = setup({ tags, commits });
    const s = await t.svc.check(true);
    expect(s.summary!.github).toEqual({ version: APP, latest: '0.7.0', commit: BUILD, behind: 2 });
    const urls = s.findings.map((f) => f.url);
    expect(urls).toContain(releaseUrl('0.7.0'));
    for (const u of urls) expect(u, u).toMatch(/^https:\/\/(github\.com\/s-kerdel\/One-Editor\/(releases\/tag\/v\d+\.\d+\.\d+|commits)|releases\.electronjs\.org\/?.*|endoflife\.date\/.*|osv\.dev\/.*)$/);
    const file = JSON.stringify(t.flags.state) + JSON.stringify(s);
    for (const bad of ['<script', 'onerror', 'evil.test', 'passwd', 'javascript:', 'xxxxxxxx']) expect(file, bad).not.toContain(bad);
    // No request went anywhere but the three fixed paths of GitHub.
    expect(ghCalls(t).map((c) => c.url)).toEqual([TAGS_URL, COMMITS_URL]);
  });

  it('a failed GitHub part keeps its previous rows; the others still update (and the other way round)', async () => {
    let down = '';
    const t = setup({ tags: [{ name: 'v0.6.1' }], eolBody: eol({ latest45: '45.4.3' }), fail: (u) => !!down && u.includes(down) });
    const first = await t.svc.check(true);
    expect(first.findings.map((f) => f.kind).sort()).toEqual(['app-update', 'electron-major', 'electron-patch']);
    down = 'api.github.com';
    t.flags.now = NOW + 8 * DAY;
    const second = await t.svc.check(false);
    expect(second.lastChecked).toBe(NOW); // not complete: the next launch asks again
    expect(second.lastError).toBe('Could not reach the update services (offline?)');
    expect(second.findings.map((f) => f.kind).sort()).toEqual(['app-update', 'electron-major', 'electron-patch']); // GitHub's rows kept
    expect(second.summary).toMatchObject({ github: null, githubError: 'Could not reach the update services (offline?)', electronError: null });
    expect(second.summary!.electron).not.toBeNull();
    // The other way round: Electron and OSV down, GitHub up: its row is new, theirs stay from the file.
    const u = setup({ state: JSON.parse(JSON.stringify(t.flags.state)), tags: [{ name: 'v0.7.0' }], fail: (x) => !x.includes('api.github.com') });
    const mixed = await u.svc.check(true);
    expect(mixed.findings.find((f) => f.kind === 'app-update')).toMatchObject({ fixed: '0.7.0' });
    expect(mixed.findings.some((f) => f.kind === 'electron-patch')).toBe(true);
    expect(mixed.summary).toMatchObject({ electron: null, packages: null, github: { latest: '0.7.0' }, githubError: null });
    expect(mixed.lastChecked).toBe(NOW); // the stored date: this check did not complete either
  });

  it('the result, release rows included, is cached: a new process shows it without a request', async () => {
    const t = setup({ tags: [{ name: 'v0.6.1' }], commits: [{ sha: sha(12) }, { sha: sha(10) }] });
    const s = await t.svc.check(true);
    expect(s.findings.map((f) => f.kind)).toEqual(expect.arrayContaining(['app-update', 'app-commits']));
    const stored = JSON.parse(JSON.stringify(t.flags.state));
    expect(stored.summary.github).toEqual({ version: APP, latest: '0.6.1', commit: BUILD, behind: 1 });
    const again = setup({ state: stored });
    const back = await again.svc.status();
    expect(back.findings).toEqual(s.findings);
    expect(back.summary).toEqual(s.summary);
    expect(again.calls).toEqual([]);
  });

  it('after an update the old rows are gone: another version drops the release row, another commit the commits row', async () => {
    const t = setup({ tags: [{ name: 'v0.6.1' }], commits: [{ sha: sha(12) }, { sha: sha(10) }] });
    await t.svc.check(true);
    const state = JSON.parse(JSON.stringify(t.flags.state));
    const kinds = async (o: Parameters<typeof setup>[0]) => {
      const x = setup({ state, ...o });
      return { kinds: (await x.svc.status()).findings.map((f) => f.kind), summary: (await x.svc.status()).summary, calls: x.calls };
    };
    expect((await kinds({})).kinds).toEqual(expect.arrayContaining(['app-update', 'app-commits']));
    const newer = await kinds({ appVersion: '0.6.1' });
    expect(newer.kinds).not.toContain('app-update');
    expect(newer.kinds).toContain('app-commits');
    expect(newer.summary).toBeNull();
    const rebuilt = await kinds({ shipped: { electron: '45.3.4', packages: DEPS.packages, commit: sha(12).slice(0, 7) } });
    expect(rebuilt.kinds).toContain('app-update');
    expect(rebuilt.kinds).not.toContain('app-commits');
    const dev = await kinds({ shipped: { electron: '45.3.4', packages: DEPS.packages } });
    expect(dev.kinds).not.toContain('app-commits');
    expect(dev.calls).toEqual([]);
  });

  it('a GitHub address that is not allowed is refused before any request; the other services are asked as usual', async () => {
    for (const github of ['http://api.github.com', 'https://api.github.com.evil.test', 'https://api.github.com:8443', 'https://github.com']) {
      const t = setup();
      (t.deps as { endpoints: unknown }).endpoints = { ...UPDATE_ENDPOINTS, github };
      const s = await t.svc.check(true);
      expect(ghCalls(t), github).toEqual([]);
      expect(t.calls.some((c) => c.url.includes(new URL(github).host) && !c.url.startsWith(GH))).toBe(false);
      expect(s.summary).toMatchObject({ github: null, githubError: 'Host not allowed' });
      expect(s.summary!.electron).not.toBeNull();
    }
  });

  it('a build without a usable version does not compare against GitHub', async () => {
    const t = setup({ appVersion: 'dev' });
    const s = await t.svc.check(true);
    expect(ghCalls(t)).toEqual([]);
    expect(s.summary).toMatchObject({ github: null, githubError: 'This build has no version to compare' });
  });

  it('a doctored update-check.json: only what a check could have written is shown, links only to the two GitHub pages', () => {
    const upd = (o: Record<string, unknown> = {}) => ({ id: 'app-update', kind: 'app-update', level: 'warn', pkg: 'one', version: '0.6.0', fixed: '0.6.1', summary: 'x', url: releaseUrl('0.6.1'), ...o });
    const com = (o: Record<string, unknown> = {}) => ({ id: 'app-commits', kind: 'app-commits', level: 'info', pkg: 'one', version: BUILD, fixed: null, summary: 'x', url: COMMITS_PAGE, ...o });
    const kept = (f: unknown[]) => parseStatus({ findings: f }).findings.map((x) => x.id);
    expect(kept([upd(), com()])).toEqual(['app-update', 'app-commits']);
    const bad = [
      upd({ url: 'https://github.com/evil/x' }),
      upd({ url: releaseUrl('0.6.2') }), // not the page of its own version
      upd({ url: `${releaseUrl('0.6.1')}?x=1` }),
      upd({ url: `${releaseUrl('0.6.1')}/` }),
      upd({ url: releaseUrl('0.6.1').replace('https', 'http') }),
      upd({ url: `${releaseUrl('0.6.1')}@evil.test` }),
      upd({ url: 'javascript:alert(1)' }),
      upd({ url: COMMITS_PAGE }),
      upd({ fixed: '0.6.1<img>', url: `${GITHUB_PAGE}/releases/tag/v0.6.1<img>` }),
      upd({ fixed: '0.6.1-beta.1', url: `${GITHUB_PAGE}/releases/tag/v0.6.1-beta.1` }),
      upd({ fixed: null }),
      upd({ version: '<b>0.6.0</b>' }),
      upd({ pkg: 'electron' }),
      upd({ pkg: '../x' }),
      com({ url: releaseUrl('0.6.1') }),
      com({ url: `${COMMITS_PAGE}?q=x` }),
      com({ url: 'https://evil.test/commits' }),
      com({ version: 'not-a-commit' }),
      com({ version: `${BUILD}-dirty` }),
      com({ version: '<b>' }),
      com({ pkg: 'dompurify' }),
      // no other kind may point at github.com
      { id: 'vuln:GHSA-aaaa-bbbb-cccc:dompurify@3.4.18', kind: 'vuln', level: 'high', pkg: 'dompurify', version: '3.4.18', fixed: null, summary: 'x', url: releaseUrl('0.6.1') },
      { id: 'electron-patch', kind: 'electron-patch', level: 'warn', pkg: 'electron', version: '45.4.1', fixed: '45.4.3', summary: 'x', url: COMMITS_PAGE },
      { id: 'electron-eol', kind: 'electron-eol', level: 'warn', pkg: 'electron', version: '45.4.1', fixed: null, summary: 'x', url: GITHUB_PAGE },
    ];
    expect(kept(bad)).toEqual([]);
    expect(kept([...bad, upd()])).toEqual(['app-update']);
    // A file from before this part existed still reads: rows and summary as they were, no GitHub half.
    expect(parseStatus({ lastChecked: NOW, findings: [], summary: { at: NOW, ms: 5 } }).summary).toMatchObject({ github: null, githubError: null });
  });

  it('a GitHub reply never sets the weekly schedule: it follows the same lastChecked rule as the other parts', async () => {
    const t = setup();
    const s = await t.svc.check(false);
    expect(s.lastChecked).toBe(NOW);
    t.flags.now = NOW + 6 * DAY;
    await t.svc.check(false);
    expect(ghCalls(t)).toHaveLength(2); // not due: GitHub is not asked either
    t.flags.now = NOW + 7 * DAY;
    await t.svc.check(false);
    expect(ghCalls(t)).toHaveLength(4);
  });
});

describe('IPC + preload bridge', () => {
  function wire(trusted: boolean, enabled = true) {
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
    const t = setup({ enabled });
    registerUpdateCheckIpc({ handle: (ch, fn) => void handlers.set(ch, fn) }, t.svc, { isTrusted: () => trusted });
    const listeners: ((e: unknown, p: unknown) => void)[] = [];
    const sent: unknown[][] = [];
    const bridge = updateCheckBridge({
      invoke: async (ch, ...args) => (sent.push([ch, ...args]), handlers.get(ch)!({}, ...args)),
      on: (_ch, fn) => listeners.push(fn),
      removeListener: (_ch, fn) => listeners.splice(listeners.indexOf(fn), 1),
    });
    return { ...t, handlers, bridge, sent, listeners };
  }

  it('registers exactly two handlers; an untrusted sender gets nothing and causes no request', async () => {
    const w = wire(false);
    expect([...w.handlers.keys()].sort()).toEqual([CH.check, CH.status].sort());
    expect(await w.bridge.status()).toEqual({ ok: false, error: { code: 'EACCES', message: 'Untrusted sender' } });
    expect(await w.bridge.check(true)).toMatchObject({ ok: false, error: { code: 'EACCES' } });
    expect(w.calls).toEqual([]);
  });

  it('the bridge passes one boolean; anything else is not "force"', async () => {
    const w = wire(true);
    expect(await w.bridge.status()).toMatchObject({ ok: true, result: { lastChecked: null } });
    await w.bridge.check('yes' as unknown as boolean);
    await w.bridge.check({ force: true } as unknown as boolean);
    expect(w.sent.slice(1)).toEqual([[CH.check, false], [CH.check, false]]);
    expect(w.calls).toHaveLength(4); // the first was due (never checked), the second was not
    expect(await w.bridge.check(true)).toMatchObject({ ok: true, result: { lastChecked: NOW } });
    expect(w.calls).toHaveLength(8);
    // main validates too: a non-boolean straight on the channel is not a forced check.
    await w.handlers.get(CH.check)!({}, 'true');
    expect(w.calls).toHaveLength(8);
  });

  it('switched off: automatic = an error reply and no request; "Check now" goes', async () => {
    const w = wire(true, false);
    expect(await w.bridge.check(false)).toEqual({ ok: false, error: { code: 'EDISABLED', message: 'Automatic security update checks are switched off' } });
    expect(await w.bridge.check()).toMatchObject({ ok: false, error: { code: 'EDISABLED' } });
    expect(await w.handlers.get(CH.check)!({}, 'true')).toMatchObject({ ok: false, error: { code: 'EDISABLED' } });
    expect(w.calls).toEqual([]);
    expect(await w.bridge.check(true)).toMatchObject({ ok: true, result: { lastChecked: NOW, summary: { at: NOW } } });
    expect(w.calls).toHaveLength(4);
    // An untrusted sender cannot make a manual check either.
    const u = wire(false, false);
    expect(await u.bridge.check(true)).toMatchObject({ ok: false, error: { code: 'EACCES' } });
    expect(u.calls).toEqual([]);
  });

  it('onChange subscribes and unsubscribes', () => {
    const w = wire(true);
    const got: unknown[] = [];
    const off = w.bridge.onChange((s) => got.push(s));
    w.listeners[0]({}, { lastChecked: 1 });
    off();
    expect(got).toEqual([{ lastChecked: 1 }]);
    expect(w.listeners).toHaveLength(0);
  });
});

describe('readCapped: the size cap applies while the body arrives (no content-length needed)', () => {
  const streamed = (chunks: number, size: number, length: string | null = null) => {
    const st = { reads: 0, cancelled: false };
    const res = {
      ok: true,
      status: 200,
      headers: { get: (n: string) => (n === 'content-length' ? length : null) },
      body: new ReadableStream<Uint8Array>({
        pull(c) {
          if (st.reads++ >= chunks) return c.close();
          c.enqueue(new Uint8Array(size).fill(0x61));
        },
        cancel() {
          st.cancelled = true;
        },
      }),
      text: async () => {
        throw new Error('text() must not be used when there is a body stream');
      },
    };
    return { res, st };
  };

  it('stops reading at the cap and cancels the stream', async () => {
    const { res, st } = streamed(1000, 64 * 1024);
    await expect(readCapped(res, 256 * 1024)).rejects.toThrow('Unexpected reply (too large)');
    expect(st.cancelled).toBe(true);
    expect(st.reads).toBeLessThan(10); // ~4 chunks, not the 64 MB on offer
  });

  it('a body within the cap is read whole (UTF-8 split across chunks too)', async () => {
    expect(await readCapped(streamed(3, 10).res, 100)).toBe('a'.repeat(30));
    const bytes = new TextEncoder().encode('{"x":"é€"}');
    let i = 0;
    const res = { ok: true, status: 200, body: new ReadableStream<Uint8Array>({ pull: (c) => (i < bytes.length ? c.enqueue(bytes.slice(i, ++i)) : c.close()) }), text: async () => '' };
    expect(JSON.parse(await readCapped(res, 100))).toEqual({ x: 'é€' });
  });

  it('a too-large content-length is refused before reading; no stream: text() with the same cap', async () => {
    const { res, st } = streamed(1, 1, String(10 * 1024 * 1024));
    await expect(readCapped(res, 1024)).rejects.toThrow('too large');
    expect(res.body.locked).toBe(false); // never read
    expect(st.cancelled).toBe(false);
    await expect(readCapped({ ok: true, status: 200, text: async () => 'x'.repeat(11) }, 10)).rejects.toThrow('too large');
    expect(await readCapped({ ok: true, status: 200, text: async () => 'ok' }, 10)).toBe('ok');
  });
});
