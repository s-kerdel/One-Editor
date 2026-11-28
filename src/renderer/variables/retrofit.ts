// "Replace values with variables" (pure, unit-tested): finds literal values in a note that should be
// {{placeholders}}. FIXED, app-owned patterns only (IPv4, URL, host / domain, email, the user after
// -u / --user / -l / user@host, secret shapes through secretKind). Nothing from the folder becomes a
// RegExp: found values are replaced by position by the caller. Existing {{…}} and the frontmatter are skipped.
import { PLACEHOLDER_RE } from './resolve';
import { parseScope } from './scope';
import { secretKind, secretValue } from './smartpaste';

export type RetroKind = 'ip' | 'version' | 'host' | 'domain' | 'url' | 'email' | 'user' | 'secret';

export interface RetroHit {
  from: number;
  to: number;
  value: string;
  kind: RetroKind;
  /** Secrets: the name secretKind suggests (`github_token`, `password`). */
  name?: string;
}

/** One distinct value. `name` = the suggested placeholder name (`user`, `dc01.ip`). */
export interface RetroValue {
  value: string;
  kind: RetroKind;
  count: number;
  name: string;
  /** New target `name.field` instead of a variable (IPs and host names). */
  target?: { name: string; field: string };
  secret: boolean;
  /** Off for version look-alikes only. */
  ticked: boolean;
}

export interface RetroRow extends RetroValue {
  /** false = `name` exists already and holds this value: nothing is written. */
  isNew: boolean;
}

const MAX_TEXT = 1_000_000;
// A "word" longer than this is no secret, host or URL worth a placeholder (a minified line, a run of dots).
const MAX_WORD = 2000;
/** Cuts trailing `chars` with a loop: a `[…]+$` regex is quadratic on a long run that is not at the end. */
const cutEnd = (s: string, chars: string) => {
  let n = s.length;
  while (n > 0 && chars.includes(s[n - 1])) n--;
  return s.slice(0, n);
};

/** What the list shows of a secret: a known token prefix (`ghp_`) or nothing, never part of the secret itself. */
export const secretPrefix = (value: string): string => /^(?:gh[pousr]_|glpat-|xox[abposr]-|sk-|AKIA|ASIA|AIza|eyJ)/.exec(value)?.[0] ?? '';

// A bare `name.ext` is far more often a file than a host: only these endings count as a host / domain.
const TLDS = new Set('com net org io dev app co uk nl de fr be eu us gov edu info cloud local lan internal intranet corp home lab test example htb thm'.split(' '));

// All quantifiers are bounded or run over one character class: linear on long lines.
const SECRET_ASSIGN = /\b(?:password|passwd|pwd|secret|token|api[_-]?key)\s*[:=]\s*\S{6,}/gi;
const WORD = /\S{10,}/g;
const URL = /\bhttps?:\/\/[A-Za-z0-9[][^\s<>"'`(){}\]|]*/gi;
const AT = /(?<![\w.+-])([A-Za-z0-9_][\w.+-]{0,63})@([A-Za-z0-9][A-Za-z0-9.-]{0,252})/g;
const IP = /(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?!\w|\.\d)/g;
const HOST = /(?<![\w.@-])[A-Za-z0-9][A-Za-z0-9-]{0,62}(?:\.[A-Za-z0-9-]{1,63}){1,8}(?![\w-]|\.\w)/g;
const USER_FLAG = /(?:^|[\s"'`(])(?:-u|-l|--user(?:name)?)(?: {1,4}|=)([A-Za-z_][\w.-]{0,63})(?![\w.\\-]|:\/\/)/gm;

const isIp = (parts: string[]) => parts.every((x) => Number(x) <= 255);
const hostKind = (s: string, anyTld = false): 'host' | 'domain' | null => {
  const labels = s.split('.');
  if (labels.length < 2 || labels.some((l) => !l || l[0] === '-' || l.endsWith('-'))) return null;
  const last = labels[labels.length - 1].toLowerCase();
  if (anyTld ? !/^[a-z]{2,}$/.test(last) : !TLDS.has(last)) return null;
  return labels.length > 2 ? 'host' : 'domain';
};
/** `1.2.3.4`, `4.8.0.0`, `version 16.0.4.2`: four numbers that are not a plausible host. */
const versionLike = (parts: string[], before: string) => parts[0] === '0' || parts[3] === '0' || parts.every((x) => x.length === 1) || /\b(?:version|ver\.?|v)\s*[:=]?\s*$/i.test(before);

export function findValues(text: string): RetroHit[] {
  if (text.length > MAX_TEXT) return [];
  const taken = new Uint8Array(text.length); // placeholders, frontmatter, and what an earlier pattern took
  const mark = (a: number, b: number) => taken.fill(1, a, b);
  const free = (a: number, b: number) => {
    for (let i = a; i < b; i++) if (taken[i]) return false;
    return b > a;
  };
  const lineBefore = (at: number) => text.slice(Math.max(text.lastIndexOf('\n', at - 1) + 1, at - 200), at);
  const hits: RetroHit[] = [];
  const add = (from: number, value: string, kind: RetroKind, name?: string) => {
    if (!value || !free(from, from + value.length)) return;
    mark(from, from + value.length);
    hits.push(name ? { from, to: from + value.length, value, kind, name } : { from, to: from + value.length, value, kind });
  };

  if (/^---\r?\n/.test(text)) {
    const end = text.indexOf('\n---', 3);
    if (end > 0) mark(0, end + 4); // the note's own vars / env / target live there
  }
  for (const m of text.matchAll(PLACEHOLDER_RE)) mark(m.index, m.index + m[0].length);

  // 1. Secrets first: a token must never end up as a plain `url` or `host`.
  const trimEnd = (s: string) => cutEnd(s, '"\'`)]>.,;');
  for (const m of text.matchAll(SECRET_ASSIGN)) {
    if (m[0].length > MAX_WORD) continue;
    const all = trimEnd(m[0]);
    const value = secretValue(all).replace(/^["'`]+/, '');
    const name = secretKind(all);
    if (value.length >= 6 && name) add(m.index + all.length - value.length, value, 'secret', name);
  }
  for (const m of text.matchAll(WORD)) {
    if (m[0].length > MAX_WORD) continue;
    // Leading quotes / brackets and a `NAME=` in front (export GH=ghp_…) are not part of the value.
    const lead = /^["'`(\[<]*(?:[\w.-]{1,64}=["'`]?)?/.exec(m[0])![0].length;
    const word = trimEnd(m[0].slice(lead));
    const kind = word.length >= 10 ? secretKind(word) : null;
    // The "long random word" rule also likes paths and addresses: those are not secrets.
    if (!kind || (kind === 'secret' && (/[\\/@{]/.test(word) || m[0].includes('[[') || m[0].includes('](')))) continue;
    const value = secretValue(word);
    add(m.index + lead + word.length - value.length, value, 'secret', kind === 'secret' ? 'token' : kind);
  }
  // 2. URLs (a placeholder right behind one: leave that line to the user).
  for (const m of text.matchAll(URL)) {
    const value = cutEnd(m[0], '.,;:!?*_');
    if (value.length <= MAX_WORD && text[m.index + m[0].length] !== '{') add(m.index, value, 'url');
  }
  // 3. user@host: an email, unless it is an ssh-style login (user + host).
  for (const m of text.matchAll(AT)) {
    const host = cutEnd(m[2], '.-');
    const hostAt = m.index + m[1].length + 1;
    const parts = host.split('.');
    const ip = parts.length === 4 && parts.every((x) => /^\d{1,3}$/.test(x)) && isIp(parts);
    const hk = ip ? null : hostKind(host, true);
    if (hk && !/\b(?:ssh|scp|sftp)\b/.test(lineBefore(m.index))) {
      add(m.index, `${m[1]}@${host}`, 'email');
      continue;
    }
    if (!free(m.index, hostAt + host.length)) continue;
    add(m.index, m[1], 'user');
    if (ip) add(hostAt, host, 'ip');
    else if (hk) add(hostAt, host, hk);
  }
  // 4. IPv4 (version look-alikes are kept apart: listed, not ticked).
  for (const m of text.matchAll(IP)) {
    const parts = m.slice(1, 5);
    if (isIp(parts)) add(m.index, m[0], versionLike(parts, lineBefore(m.index)) ? 'version' : 'ip');
  }
  // 5. Host names and domains.
  for (const m of text.matchAll(HOST)) {
    const kind = hostKind(m[0]);
    if (kind) add(m.index, m[0], kind);
  }
  // 6. The user after -u / --user / -l.
  for (const m of text.matchAll(USER_FLAG)) add(m.index + m[0].length - m[1].length, m[1], 'user');

  return hits.sort((a, b) => a.from - b.from);
}

/** Distinct values in order of first appearance, with a suggested name. */
export function groupHits(hits: readonly RetroHit[]): RetroValue[] {
  const out = new Map<string, RetroValue>();
  for (const h of hits) {
    const cur = out.get(h.value);
    if (cur) {
      cur.count++;
      if (cur.kind === 'version' && h.kind === 'ip') (cur.kind = 'ip'), (cur.ticked = true);
      continue;
    }
    const secret = h.kind === 'secret';
    const t = h.kind === 'ip' || h.kind === 'version' || h.kind === 'host' ? parseScope(h.value).targets[0] : undefined;
    const name = t ? `${t.name}.${t.field}` : secret ? (h.name ?? 'token') : h.kind;
    out.set(h.value, { value: h.value, kind: h.kind, count: 1, name, target: t && { name: t.name, field: t.field }, secret, ticked: h.kind !== 'version' });
  }
  return [...out.values()];
}

/** Final names: a value that is known already keeps its placeholder; a new one gets a free name
 *  (`url`, `url2`, …). `known` = app.variables.nameForValue; `taken*` = what variables.md defines. */
export function planRows(values: readonly RetroValue[], known: (value: string) => string | null, takenVar: (name: string) => boolean, takenTarget: (name: string, field: string) => boolean): RetroRow[] {
  const used = new Set<string>();
  return values.map((v) => {
    const have = v.secret ? null : known(v.value);
    if (have) return { ...v, name: have, target: undefined, isNew: false };
    const base = v.target?.name ?? v.name;
    const full = (n: string) => (v.target ? `${n}.${v.target.field}` : n);
    // An existing secret of that name is left to saveValues (it compares the vault value).
    const clash = (n: string) => used.has(full(n).toLowerCase()) || (v.target ? takenTarget(n, v.target.field) : !v.secret && takenVar(n));
    let n = base;
    for (let k = 2; clash(n); k++) n = `${base}${k}`;
    used.add(full(n).toLowerCase());
    return { ...v, name: full(n), target: v.target && { ...v.target, name: n }, isNew: true };
  });
}

/** Edits that put `to` (value → placeholder) at the hits of `text`. Position based and one pass, so a shorter
 *  value is never replaced inside a placeholder that was just inserted (`admin` in `{{admin.host}}`). */
export function placeholderEdits(text: string, to: ReadonlyMap<string, string>): Array<{ from: number; to: number; insert: string }> {
  return findValues(text).flatMap((h) => (to.has(h.value) ? [{ from: h.from, to: h.to, insert: to.get(h.value)! }] : []));
}

/** The placeholder name a planned new-target row was really added under (`added` = `addTargets(...).add`): a name
 *  taken since the scan got a suffix there. Null when the row was not added (its value was there already). */
export function addedTargetName(row: Pick<RetroRow, 'value' | 'target'>, added: ReadonlyArray<{ name: string; field: string; value: string }>): string | null {
  const a = row.target && added.find((t) => t.field === row.target!.field && t.value === row.value);
  return a ? `${a.name}.${a.field}` : null;
}
