// "Security updates" (main process): the opt-in check for a newer Electron patch, end of support, known
// vulnerabilities in what this build ships, and a newer One (release tag / commits) on GitHub.
//  - "Check now" (manual: one boolean from our own page) always goes: the user clicked. The automatic
//    check (once after launch, the 7-day rule) needs the setting on, read here, never the page's word.
//  - Three hosts only (shared/update-check.ts UPDATE_HOSTS); every URL is checked before it is fetched.
//  - Sent: GET endoflife.date and GET api.github.com (fixed paths: nothing about this app or the user, not even
//    the build's commit: it is compared here) and POST api.osv.dev with package names + versions from
//    dist/main/shipped-deps.json. No ids, no paths, no cookies; main.ts gives it a session of its own.
//  - No timer: the renderer asks once after launch (and on "Check now"); failures are quiet.
//  - The result (findings + a summary of what was checked) is cached in <app data>/update-check.json,
//    so the shield and the Settings panel show at launch without a request.
// No electron import: main.ts injects fetch / files (unit-testable).
import {
  EOL_PATH,
  GITHUB_COMMITS_PATH,
  GITHUB_TAGS_PATH,
  MAX_DETAILS,
  MAX_FINDINGS,
  OSV_BATCH_PATH,
  OSV_VULN_PATH,
  UPDATE_CHECK_CHANNELS as CH,
  electronFindingsOf,
  electronSummary,
  githubFindingsOf,
  githubSummary,
  isCheckDue,
  isPackageName,
  isShippedVersion,
  osvHits,
  osvQueries,
  packageChecks,
  parseCommit,
  parseStatus,
  sameBuild,
  sortFindings,
  sourceOf,
  stillShipped,
  vulnFinding,
  type CheckSummary,
  type Finding,
  type ShippedDeps,
  type UpdateReply,
  type UpdateStatus,
} from '../shared/update-check';

export interface FetchInit {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
}
export interface ResponseLike {
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  /** The body as it arrives (fetch's Response): read with the size cap applied per chunk. Absent: text(). */
  body?: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(reason?: unknown): Promise<void> } } | null;
  text(): Promise<string>;
}

/** The body as text, never more than `max` bytes in memory: a reply without (or with a false) content-length stops at the cap. */
export async function readCapped(res: ResponseLike, max: number): Promise<string> {
  const tooLarge = () => new Error('Unexpected reply (too large)');
  if (Number(res.headers?.get('content-length') ?? 0) > max) throw tooLarge();
  if (!res.body?.getReader) {
    const text = await res.text();
    if (text.length > max) throw tooLarge();
    return text;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value?.byteLength ?? 0;
    if (bytes > max) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    if (value) text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export interface UpdateCheckDeps {
  /** The setting `updates.check` (automatic checks) as main reads it (never the page's word). */
  isEnabled(): Promise<boolean> | boolean;
  electronVersion: string;
  /** The One that runs (app.getVersion()), compared with GitHub's newest release tag. */
  appVersion: string;
  /** dist/main/shipped-deps.json, parsed; null when the build has none (then only Electron is checked). */
  shipped(): Promise<unknown> | unknown;
  endpoints: { eol: string; osv: string; github: string };
  /** The host allowlist (production: isAllowedUpdateUrl). */
  allow(url: string): boolean;
  fetch(url: string, init: FetchInit): Promise<ResponseLike>;
  readState(): Promise<unknown>;
  writeState(s: unknown): Promise<void>;
  onChange(s: UpdateStatus): void;
  now?(): number;
  timeoutMs?: number;
}

export class UpdateCheckError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const MAX_BODY = 4 * 1024 * 1024;
const DETAIL_PARALLEL = 4;

/** Validates the build's dependency list; anything odd in it is left out rather than sent. */
export function parseShipped(raw: unknown, electron: string, app = ''): ShippedDeps {
  const list = (raw as { packages?: unknown } | null)?.packages;
  const packages: ShippedDeps['packages'] = [];
  for (const p of Array.isArray(list) ? list : []) {
    const { name, version } = (p ?? {}) as { name?: unknown; version?: unknown };
    if (isPackageName(name) && isShippedVersion(version)) packages.push({ name, version });
  }
  // The Electron / One that run, not the ones the list was written for. The commit is only compared here.
  return { electron, packages, app: isShippedVersion(app) ? app : '', commit: parseCommit((raw as { commit?: unknown } | null)?.commit) };
}

/** Short, for Settings: never a URL with parameters, never a stack. */
function reason(err: unknown): string {
  const e = err as { name?: string; message?: string } | null;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'No answer in time';
  if (err instanceof UpdateCheckError) return err.message;
  return /^Unexpected reply/.test(e?.message ?? '') ? e!.message! : 'Could not reach the update services (offline?)';
}

export class UpdateCheckService {
  private s: UpdateStatus | null = null;
  private deps_: ShippedDeps | null = null;
  private running: Promise<UpdateStatus> | null = null;

  constructor(private readonly deps: UpdateCheckDeps) {}

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  private async shipped(): Promise<ShippedDeps> {
    if (!this.deps_) {
      let raw: unknown = null;
      try {
        raw = await this.deps.shipped();
      } catch {}
      this.deps_ = parseShipped(raw, this.deps.electronVersion, this.deps.appVersion);
    }
    return this.deps_;
  }

  /** The cached result, minus findings about versions this build no longer ships. No request. */
  async status(): Promise<UpdateStatus> {
    if (!this.s) {
      let raw: unknown = null;
      try {
        raw = await this.deps.readState();
      } catch {}
      const s = parseStatus(raw);
      const deps = await this.shipped();
      this.s ??= { ...s, findings: stillShipped(s.findings, deps), summary: s.summary && sameBuild(s.summary, deps) ? s.summary : null };
    }
    return { ...this.s, checking: !!this.running, findings: this.s.findings.map((f) => ({ ...f })), summary: this.s.summary && structuredClone(this.s.summary) };
  }

  /**
   * `manual` = "Check now": always goes, whatever the setting (the user clicked; it sends what an automatic
   * check sends). Otherwise automatic: refused while the setting is off, and only when a week has passed.
   * One at a time.
   */
  async check(manual: unknown): Promise<UpdateStatus> {
    const isManual = manual === true;
    if (!isManual && !(await this.deps.isEnabled())) throw new UpdateCheckError('EDISABLED', 'Automatic security update checks are switched off');
    const cur = await this.status();
    if (this.running) return this.running;
    if (!isManual && !isCheckDue(true, cur.lastChecked, this.now())) return cur;
    this.running = this.run().finally(() => (this.running = null));
    this.deps.onChange(await this.status());
    const done = await this.running;
    this.deps.onChange(done);
    return done;
  }

  private async run(): Promise<UpdateStatus> {
    const prev = this.s!;
    const deps = await this.shipped();
    const now = this.now();
    // The three parts are independent: when one fails, its previous rows stay and the others still update.
    const [electron, libs, github] = await Promise.allSettled([this.checkElectron(deps.electron, now), this.checkLibraries(deps), this.checkGithub(deps)]);
    const failed = [electron, libs, github].find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
    const keep = (src: ReturnType<typeof sourceOf>) => prev.findings.filter((f) => sourceOf(f.kind) === src);
    const findings = sortFindings([
      ...(electron.status === 'fulfilled' ? electron.value.findings : keep('electron')),
      ...(libs.status === 'fulfilled' ? libs.value.findings : keep('osv')),
      ...(github.status === 'fulfilled' ? github.value.findings : keep('github')),
    ]).slice(0, MAX_FINDINGS);
    // What this attempt looked at, for Settings. Local only: never sent anywhere.
    const summary: CheckSummary = {
      at: now,
      ms: Math.max(0, this.now() - now),
      electron: electron.status === 'fulfilled' ? electron.value.summary : null,
      electronError: electron.status === 'rejected' ? reason(electron.reason) : null,
      packages: libs.status === 'fulfilled' ? libs.value.packages : null,
      packagesError: libs.status === 'rejected' ? reason(libs.reason) : null,
      github: github.status === 'fulfilled' ? github.value.summary : null,
      githubError: github.status === 'rejected' ? reason(github.reason) : null,
    };
    this.s = { lastChecked: failed ? prev.lastChecked : now, lastAttempt: now, lastError: failed ? reason(failed.reason) : null, checking: false, findings, summary };
    try {
      const { checking: _c, ...file } = this.s;
      await this.deps.writeState({ v: 1, ...file });
    } catch {}
    return { ...this.s, findings: findings.map((f) => ({ ...f })), summary: structuredClone(summary) };
  }

  /** `source` names the service in an error ("GitHub answered 404") and picks the Accept type it asks for. */
  private async json(url: string, body?: unknown, source: { label: string; accept: string } = { label: 'The update service', accept: 'application/json' }): Promise<unknown> {
    if (!this.deps.allow(url)) throw new UpdateCheckError('EACCES', 'Host not allowed');
    const res = await this.deps.fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? { accept: source.accept } : { accept: source.accept, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(this.deps.timeoutMs ?? 15_000),
    });
    // GitHub answers an unauthenticated client over its hourly limit with 403 (or 429): say so, not just a number.
    if (res.status === 403 || res.status === 429) throw new UpdateCheckError('EIO', `${source.label} is limiting requests: try again later`);
    if (!res.ok) throw new UpdateCheckError('EIO', `${source.label} answered ${Number(res.status) || 0}`);
    const text = await readCapped(res, MAX_BODY);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('Unexpected reply (not JSON)');
    }
  }

  private async checkElectron(running: string, now: number) {
    const summary = electronSummary(await this.json(this.deps.endpoints.eol + EOL_PATH), running, now);
    return { summary, findings: electronFindingsOf(summary, now) };
  }

  /** One's release tags and newest commits (two plain GETs, no query about this build), compared here. */
  private async checkGithub(deps: ShippedDeps) {
    if (!deps.app) throw new UpdateCheckError('EINVAL', 'This build has no version to compare');
    const gh = { label: 'GitHub', accept: 'application/vnd.github+json' };
    const [tags, commits] = await Promise.all([this.json(this.deps.endpoints.github + GITHUB_TAGS_PATH, undefined, gh), this.json(this.deps.endpoints.github + GITHUB_COMMITS_PATH, undefined, gh)]);
    const summary = githubSummary(tags, commits, deps);
    return { summary, findings: githubFindingsOf(summary) };
  }

  private async checkLibraries(deps: ShippedDeps): Promise<{ packages: CheckSummary['packages']; findings: Finding[] }> {
    const queries = osvQueries(deps);
    const hits = osvHits(queries, await this.json(this.deps.endpoints.osv + OSV_BATCH_PATH, { queries }));
    // One detail request per advisory (it may hit several packages), capped; a failed one still gives a row.
    const ids = [...new Set(hits.map((h) => h.id))].slice(0, MAX_DETAILS);
    const details = new Map<string, unknown>();
    let next = 0;
    const worker = async () => {
      while (next < ids.length) {
        const id = ids[next++];
        try {
          details.set(id, await this.json(this.deps.endpoints.osv + OSV_VULN_PATH + encodeURIComponent(id)));
        } catch {}
      }
    };
    await Promise.all(Array.from({ length: Math.min(DETAIL_PARALLEL, ids.length) }, worker));
    return { packages: packageChecks(queries, hits), findings: hits.map((h) => vulnFinding(h, details.get(h.id) ?? null)) };
  }
}

interface IpcLike {
  handle(channel: string, fn: (e: unknown, ...args: unknown[]) => unknown): void;
}

/** updates:* handlers: our own UI only; `check` takes one boolean (true = "Check now"). */
export function registerUpdateCheckIpc(ipc: IpcLike, svc: UpdateCheckService, o: { isTrusted: (e: unknown) => boolean }): void {
  const denied: UpdateReply<never> = { ok: false, error: { code: 'EACCES', message: 'Untrusted sender' } };
  const guard = (fn: (...a: unknown[]) => Promise<UpdateStatus>) => async (e: unknown, ...a: unknown[]): Promise<UpdateReply<UpdateStatus>> => {
    if (!o.isTrusted(e)) return denied;
    try {
      return { ok: true, result: await fn(...a) };
    } catch (err) {
      return err instanceof UpdateCheckError ? { ok: false, error: { code: err.code, message: err.message } } : { ok: false, error: { code: 'EIO', message: 'Update check error' } };
    }
  };
  ipc.handle(CH.status, guard(() => svc.status()));
  ipc.handle(CH.check, guard((manual) => svc.check(manual === true)));
}
