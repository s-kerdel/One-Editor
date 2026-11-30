// Dev loop for the desktop app: Vite dev server (renderer) + esbuild watch (node entries) + Electron on the
// dev server. A renderer save reloads the page; a new dist/main/*.cjs restarts Electron.
//   npm run dev:app -- [folder] [electron flags]
// Own profile (.tmp/dev/userData): the single-instance lock is per profile, so an installed One keeps running.
// The watch output in dist/ is unminified: run `npm run build` before packaging or tests.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron'; // in Node: the path of the Electron binary
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5173; // fixed + strict: main trusts exactly this origin (VITE_DEV_SERVER_URL)
const url = `http://127.0.0.1:${PORT}`;
const distMain = path.join(root, 'dist/main');
const userData = path.join(root, '.tmp/dev/userData');
const argv = process.argv.slice(2);
const args = argv.includes('--') ? argv.slice(argv.indexOf('--') + 1) : argv;
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(distMain, { recursive: true });

const vite = await createServer({ configFile: path.join(root, 'vite.config.ts'), clearScreen: false, server: { host: '127.0.0.1', port: PORT, strictPort: true } });
try {
  await vite.listen();
} catch (err) {
  console.error(`[dev] ${err?.message ?? err}`);
  process.exit(1);
}

const env = { ...process.env, VITE_DEV_SERVER_URL: url, SEC_EDIT_USER_DATA: userData };
let app = null; // the running Electron
let respawn = false; // its exit is a restart of ours: start the next one instead of ending the script
let mainBuilt = false; // main.cjs written by this run's watch (one left by an earlier build is stale)
let stopping = false;
let timer;

/** SIGTERM, then SIGKILL: a "Save changes?" box must not hold up a restart or Ctrl-C. */
function stop(child) {
  child.kill();
  const hard = setTimeout(() => child.kill('SIGKILL'), 3000);
  child.once('exit', () => clearTimeout(hard));
}

function start() {
  if (stopping || !mainBuilt || !fs.existsSync(path.join(distMain, 'main.cjs'))) return; // a later write comes back here
  if (app) {
    // The old instance must be gone first: it holds the profile's single-instance lock.
    if (!respawn) {
      respawn = true;
      console.log('[dev] dist/main changed: restarting Electron');
      stop(app);
    }
    return;
  }
  const child = (app = spawn(electron, [root, ...args], { stdio: 'inherit', env }));
  child.on('exit', (code) => {
    app = null;
    if (stopping) return;
    if (respawn) {
      respawn = false;
      start();
    } else shutdown(code ?? 0); // the user quit the app
  });
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  watcher.close();
  builder.kill();
  void vite.close().catch(() => {});
  if (!app) return process.exit(code);
  app.once('exit', () => process.exit(code));
  stop(app);
}

// The watch build's first write starts Electron, every later one restarts it. Debounced: main, preload and
// web-server-child are written one after the other.
const watcher = fs.watch(distMain, (_event, file) => {
  if (file && !file.endsWith('.cjs')) return;
  if (!file || file === 'main.cjs') mainBuilt = true;
  clearTimeout(timer);
  timer = setTimeout(start, 300);
});
const builder = spawn(process.execPath, ['scripts/build-node.mjs', '--watch'], { cwd: root, stdio: 'inherit' });
builder.on('exit', (code) => shutdown(code ?? 1)); // a watch never ends by itself

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(signal, () => shutdown(code));
// Whatever ends this script (a crash too): no Electron or watcher is left behind.
process.on('exit', () => {
  app?.kill();
  builder.kill();
});

console.log(`[dev] Vite on ${url} + esbuild watch (dist/) -> Electron with profile .tmp/dev/userData${args.length ? `, args: ${args.join(' ')}` : ''}. A renderer save reloads the page, a new dist/main/*.cjs restarts Electron; Ctrl-C or quitting the app ends all of it.`);
