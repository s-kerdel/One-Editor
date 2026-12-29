// Files the user opened that are outside the open folder (shared/external.ts). One entry point for them:
// the allow-list. Only `allow()` adds to it, and only main / a trusted caller reaches it with a path the user
// chose (Finder, argv, drop, Open dialog; main vouches those, see main/open-gate.ts). Read / write / watch go
// through the list: an id that was never allowed (a page made it up, `..` segments, another file in the same
// folder) is EACCES. Regular files only; the real path is stored and re-checked on every operation, so a link
// swapped in later is not followed. Not indexed, not watched by the workspace watcher: a small poller here.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { MAX_AS_TEXT_BYTES, MAX_AS_TEXT_FULL_BYTES, type FileData, type FsEvent, type WriteOptions } from '../shared/api';
import { EXT_PREFIX, extAbsOf, extIdOf, isExtPath } from '../shared/external';
import { BackendFailure } from './errors';
import { decode, decodeBestEffort, detectEol, encode, toLf, withEol } from './textcodec';
import { atomicWrite } from './workspace';

const MAX_ALLOWED = 200;
const MAX_OPEN_BYTES = 64 * 1024 * 1024;
const POLL_MS = 1200;
const O_READ = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0);

/** The first `bytes` of an opened file. */
async function readHeadFh(fh: fsp.FileHandle, bytes: number): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(Math.max(0, bytes));
  let n = 0;
  while (n < bytes) {
    const { bytesRead } = await fh.read(buf, n, bytes - n, n);
    if (!bytesRead) break;
    n += bytesRead;
  }
  return buf.subarray(0, n);
}

interface Entry {
  id: string;
  real: string;
  mtime: number;
  size: number;
  gone: boolean;
  /** Open in a tab of this window: only these are polled (closed ones stay allowed, a reopen reads them again). */
  open: boolean;
}

export interface ExternalOptions {
  win?: boolean;
  foldCase?: boolean;
  pollMs?: number;
}

const IMAGE_RE = /\.(png|jpe?g|gif|svg|webp|avif|ico|bmp)$/i;

export class ExternalFiles {
  private entries = new Map<string, Entry>(); // key (resolved, case-folded where the OS folds) → entry; insertion order = age
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly win: boolean;
  private readonly foldCase: boolean;
  private listeners = new Set<(e: FsEvent[]) => void>();

  constructor(private readonly o: ExternalOptions = {}) {
    this.win = o.win ?? process.platform === 'win32';
    this.foldCase = o.foldCase ?? process.platform !== 'linux';
  }

  private key(abs: string) {
    const r = path.resolve(abs);
    return this.foldCase ? r.toLowerCase() : r;
  }

  onEvents(cb: (e: FsEvent[]) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  has(id: string): boolean {
    const abs = extAbsOf(id, this.win);
    return !!abs && this.entries.has(this.key(abs));
  }

  /** The user chose this file: put it on the list. Returns its id (from the real path), or throws. */
  async allow(absPath: unknown): Promise<string> {
    if (typeof absPath !== 'string' || !absPath || absPath.includes('\0') || !path.isAbsolute(absPath)) throw new BackendFailure('EINVAL', 'Not an absolute path');
    const real = await fsp.realpath(absPath).catch(() => null);
    if (!real) throw new BackendFailure('ENOENT', `File not found: ${absPath}`);
    const st = await fsp.stat(real);
    if (!st.isFile()) throw new BackendFailure('EINVAL', `Not a regular file: ${absPath}`);
    const id = extIdOf(real);
    const k = this.key(real);
    this.entries.delete(k);
    this.entries.set(k, { id, real, mtime: st.mtimeMs, size: st.size, gone: false, open: true });
    if (this.entries.size > MAX_ALLOWED) this.entries.delete(this.entries.keys().next().value as string);
    this.startPolling();
    return id;
  }

  /** The allowed file's real path, re-checked: still itself (no link swapped in), still a regular file. */
  private async target(id: string, mustExist = true): Promise<Entry> {
    const abs = extAbsOf(id, this.win);
    const e = abs ? this.entries.get(this.key(abs)) : undefined;
    if (!e) throw new BackendFailure('EACCES', 'This file was not opened from outside the folder: open it with “Open file”, drop it on the window or open it from the OS');
    const real = await fsp.realpath(e.real).catch(() => null);
    if (real === null) {
      if (mustExist) throw new BackendFailure('ENOENT', `File not found: ${e.real}`);
      return e;
    }
    if (this.key(real) !== this.key(e.real)) throw new BackendFailure('EACCES', 'The file is now a link to somewhere else');
    return e;
  }

  /**
   * Opens the allowed file and checks the handle: a regular file, the one at its real path (target() just checked
   * that path is still no link), so a FIFO or link swapped in between is never read (O_NONBLOCK: never waits).
   */
  private async openChecked(e: Entry): Promise<{ fh: fsp.FileHandle; st: fs.Stats }> {
    const fh = await fsp.open(e.real, O_READ);
    try {
      const [st, big, there, real] = await Promise.all([fh.stat(), fh.stat({ bigint: true }), fsp.stat(e.real, { bigint: true }).catch(() => null), fsp.realpath(e.real).catch(() => null)]);
      if (!st.isFile()) throw new BackendFailure('EINVAL', `Not a regular file: ${e.real}`);
      if (!there || real === null || this.key(real) !== this.key(e.real) || there.dev !== big.dev || there.ino !== big.ino) throw new BackendFailure('EACCES', 'The file is now a link to somewhere else');
      return { fh, st };
    } catch (err) {
      await fh.close().catch(() => {});
      throw err;
    }
  }

  /**
   * What the window may load as media: an opened file itself, or an image in an opened file's folder or below
   * (a note's `![](img.png)`). Judged on the spelling first, so a path the page made up never reaches the disk
   * (a UNC path would), then on where it really is (a link leading out of the folder is refused).
   */
  async mediaPath(id: string): Promise<string> {
    const abs = extAbsOf(id, this.win);
    if (!abs) throw new BackendFailure('EINVAL', 'Not an outside file');
    if (this.entries.has(this.key(abs))) return (await this.target(id)).real;
    const within = (child: string, dir: string) => {
      const r = path.relative(this.key(dir), this.key(child));
      return r !== '' && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r);
    };
    const dirs = IMAGE_RE.test(abs) ? [...this.entries.values()].map((e) => path.dirname(e.real)).filter((d) => within(path.resolve(abs), d)) : [];
    const real = dirs.length ? await fsp.realpath(abs).catch(() => null) : null;
    if (!real || !IMAGE_RE.test(real) || !dirs.some((d) => within(real, d))) throw new BackendFailure('EACCES', 'Not a picture next to an opened file');
    return real;
  }

  async read(id: string, opts: { maxBytes?: number; asText?: true | 'full' } = {}): Promise<FileData> {
    const e = await this.target(id);
    const pre = await fsp.stat(e.real);
    // FIFOs / devices are refused before anything opens them.
    if (!pre.isFile()) throw new BackendFailure('EINVAL', `Not a regular file: ${e.real}`);
    const { fh, st } = await this.openChecked(e);
    try {
      return await this.readOpen(id, e, fh, st, opts);
    } finally {
      await fh.close().catch(() => {});
    }
  }

  private async readOpen(id: string, e: Entry, fh: fsp.FileHandle, st: fs.Stats, opts: { maxBytes?: number; asText?: true | 'full' }): Promise<FileData> {
    if (st.size > MAX_OPEN_BYTES) throw new BackendFailure('ETOOBIG', `File is too large to open (${Math.round(st.size / 1048576)} MB)`);
    if (opts.maxBytes !== undefined && st.size > opts.maxBytes) throw new BackendFailure('ETOOBIG', `File is larger than ${opts.maxBytes} bytes`);
    // asText: a window / the whole file of a file decode() refuses; it stays flagged binary (see Workspace.readFile).
    if (opts.asText === 'full' && st.size > MAX_AS_TEXT_FULL_BYTES)
      throw new BackendFailure('ETOOBIG', `File is too large to open as text (${Math.round(st.size / 1048576)} MB; the limit is ${MAX_AS_TEXT_FULL_BYTES / 1048576} MB)`);
    const window = opts.asText === 'full' ? st.size : MAX_AS_TEXT_BYTES;
    const buf = opts.asText ? await readHeadFh(fh, Math.min(st.size, window)) : await fh.readFile();
    const d = opts.asText ? decodeBestEffort(buf) : decode(buf);
    this.note(e, st.mtimeMs, st.size);
    e.open = true; // read = opened in a tab (again)
    const data: FileData = { path: id, content: toLf(d.text), mtime: st.mtimeMs, eol: detectEol(d.text), size: st.size };
    if (d.bom) data.bom = true;
    if (d.encoding !== 'utf8') data.encoding = d.encoding;
    if (d.binary) data.binary = true;
    return data;
  }

  async write(id: string, content: string, opts: WriteOptions = {}): Promise<{ mtime: number }> {
    const e = await this.target(id, false);
    const st = await fsp.stat(e.real).catch(() => null);
    if (st && !st.isFile()) throw new BackendFailure('EINVAL', `Not a regular file: ${e.real}`);
    if (st && opts.expectedMtime !== undefined && Math.abs(st.mtimeMs - opts.expectedMtime) > 1) throw new BackendFailure('EXTERNAL_CHANGE', `File changed on disk: ${e.real}`);
    if (st && !(st.mode & 0o200)) throw new BackendFailure('EACCES', `File is read-only: ${e.real}`);
    let { eol, bom, encoding } = opts as Pick<WriteOptions, 'eol' | 'bom' | 'encoding'>;
    if (st && (eol === undefined || bom === undefined || encoding === undefined)) {
      // Bounded (what read() serves at most) and through the checked handle.
      if (st.size > MAX_OPEN_BYTES) throw new BackendFailure('ETOOBIG', `File is too large to replace without its line endings and encoding (${Math.round(st.size / 1048576)} MB)`);
      const { fh, st: now } = await this.openChecked(e);
      let bytes: Buffer;
      try {
        bytes = await readHeadFh(fh, Math.min(now.size, MAX_OPEN_BYTES));
      } finally {
        await fh.close().catch(() => {});
      }
      const d = decode(bytes);
      eol ??= detectEol(d.text);
      bom ??= d.bom;
      encoding ??= d.encoding;
    }
    await atomicWrite(e.real, encode(withEol(content, eol ?? 'lf'), encoding ?? 'utf8', bom ?? false), st?.mode);
    const now = await fsp.stat(e.real);
    this.note(e, now.mtimeMs, now.size);
    e.open = true;
    return { mtime: now.mtimeMs };
  }

  private note(e: Entry, mtime: number, size: number) {
    e.mtime = mtime;
    e.size = size;
    e.gone = false;
  }

  /** The window's open tabs (its saved session, service.saveSession): files not among them are no longer polled. */
  setOpen(tabs: readonly unknown[]) {
    const open = new Set<string>();
    for (const t of tabs) {
      const abs = typeof t === 'string' ? extAbsOf(t, this.win) : null;
      if (abs) open.add(this.key(abs));
    }
    for (const [k, e] of this.entries) e.open = open.has(k);
  }

  // ---- watching: a stat per allowed file open in a tab ----
  private startPolling() {
    if (this.timer || !this.listeners.size) return;
    this.timer = setInterval(() => void this.poll(), this.o.pollMs ?? POLL_MS);
    this.timer.unref?.();
  }

  private pollRun: Promise<void> | null = null;
  private pollNext: Promise<void> | null = null;

  /** One poll at a time (a stat on a dead share can hang for long): a tick during a run gets at most one run after it. */
  poll(): Promise<void> {
    if (!this.pollRun) {
      this.pollRun = this.pollOnce().finally(() => (this.pollRun = null));
      return this.pollRun;
    }
    this.pollNext ??= this.pollRun.catch(() => {}).then(() => {
      this.pollNext = null;
      return this.poll();
    });
    return this.pollNext;
  }

  private async pollOnce(): Promise<void> {
    const out: FsEvent[] = [];
    for (const e of [...this.entries.values()]) {
      if (!e.open) continue;
      const st = await fs.promises.stat(e.real).catch(() => null);
      if (!st || !st.isFile()) {
        if (!e.gone) {
          e.gone = true;
          out.push({ type: 'unlink', path: e.id });
        }
      } else if (e.gone || st.mtimeMs !== e.mtime || st.size !== e.size) {
        this.note(e, st.mtimeMs, st.size);
        out.push({ type: 'change', path: e.id, mtime: st.mtimeMs });
      }
    }
    if (out.length) this.listeners.forEach((l) => l(out));
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.entries.clear();
  }
}

export { EXT_PREFIX, isExtPath };
