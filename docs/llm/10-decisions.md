# 10 - Decisions (tried / removed / rejected / chosen on purpose)

> **WHEN TO READ THIS:** before you remove, refactor, rename or "simplify" anything, or before you propose an idea that feels obvious.
> **WHAT YOU GET:** one row per decision: what was decided, why, and what you must NOT do. Evidence = git log, code comments, the lead.
> **NEXT FILE:** `04-rules-and-pitfalls.md` (section "Load-bearing - do not touch").

**Rule: a decision here is final for you.** Do not undo it. Do not "improve" it. If your task needs it changed: **STOP AND ASK**.

**"reason not recorded - ask the lead"** means exactly that. Do not guess a reason. Do not treat a missing reason as permission.

Look up a commit: `git show --stat <hash>` (read-only). Versions are the release tags (v0.1.0 ... v0.5.5).

## 1. Product and process

| Version | Decision | Why | Do NOT |
|---|---|---|---|
| lead | **One is the only editor.** The Zed / Obsidian / VS Code / PhpStorm modes were removed. | reason not recorded - ask the lead | Add an editor mode, a "keymap preset" or an "open in other editor" feature. |
| lead | **Windows is a target platform** (04 calls it the primary target). | reason not recorded - ask the lead | Write POSIX-only code. Drop CRLF, drive-letter or case-folding handling. |
| lead | **Releases are patch tags**: one release commit + one annotated tag per iteration. | reason not recorded - ask the lead | Bump minor or major. Tag. Run `npm run iteration` (it bumps the minor). |
| v0.2.4 (d1d9ae7), v0.3.0 (f0d1448) | **Temp files, test output and packaging stay inside the project** (`.tmp/`). | Rule 10: nothing outside the project without the user's approval. | Use `/tmp`, `/mnt/c`, `%TEMP%` or a user folder. |
| v0.4.1 (f72b16f) | **No load generators, loops or long benchmarks** without approval. | Rule 11: this machine is the user's own PC. | Run the full suite, a benchmark loop or a CPU burner. |
| v0.4.6 (e4566d4) | **The app is called One.** Data folder, internal name and env prefix stay `sec-edit`. | reason not recorded - ask the lead | Rename `SEC_EDIT_*`, `sec-edit-*` keys or the data folder to "one". |
| v0.4.8 (2b30a23) | **Licence: GPL-3.0-or-later**; licence texts ship in packaged builds (4f9eeed). | reason not recorded - ask the lead | Add a dependency without asking (its licence must fit). Remove the notices. |
| all commits | **Commit subject = a feature summary** in plain words. No body, no trailers. | See `09-reference-rules.md`, "Version control". | Commit at all. Add co-author or tool lines. |

## 2. Startup speed

| Version | Decision | Why | Do NOT |
|---|---|---|---|
| v0.2.0 (09d0144), v0.4.5 (6a76185) | **The `core` chunk group holds only `app` and `ui`** (`vite.config.ts`). | A larger group was tried: it saved 1.7 kB gzip but made the warm launch ~12 ms slower (80 -> 94 ms), measured. | Add modules to the `core` group. |
| v0.2.0 (1c2156a) | **Indexing runs in a worker**, not on the main thread. | Rule 2: CPU work goes in workers; do not block first paint. | Index, parse or format on the UI thread. |
| v0.4.7 (c121508) | **Browser-mode platform code loads only in browser mode.** | Desktop startup bundle went down to 37.5 kB gzip (commit subject). | Import `src/renderer/platform/web.ts` statically. |
| code | **Windows and Linux have no application menu** (`src/main/main.ts`). | File header: saves startup time and stray accelerators like Ctrl+R / Ctrl+W. | Add a default menu or menu accelerators there. |
| code | **The renderer is served from an `app://` scheme**, not `file://`. | `src/main/main.ts` header: V8 code cache works only there. | Load the page from `file://`. |
| code | **The text cache file is uncompressed** (`src/backend/indexcache.ts`). | Compression was measured: inflating 26 MB cost ~250 ms before the first page; a CRC check is ~10 ms. | Add gzip / compression to the cache. |
| code | **16 libuv threads only for slow roots** (WSL, UNC, network). | `src/main/main.ts`: on a local disk 16 threads only contend; the launch tree walk took ~2x as long. | Set `UV_THREADPOOL_SIZE` for every launch. |

## 3. Security

| Version | Decision | Why | Do NOT |
|---|---|---|---|
| v0.4.6 (6f3c20a) | **Git runs only in trusted folders** (trust gate). | `src/backend/git.ts`: a downloaded folder with a hostile `.git/config` must not get code execution by being opened. | Spawn git outside `BackendService`. Skip the gate "for read-only commands". |
| v0.4.6 (6f3c20a) | **Browser token travels in the `x-sec-edit-token` header only.** | `src/server/server.ts`: cookies ignore ports, so every server on 127.0.0.1 would get it; no cookie also means no CSRF. | Put the token in a cookie or a URL. |
| code | **Browser mode has no terminal.** Terminal names answer `ENOTSUP`. | Rule 6: browser mode never exposes a shell. | "Fix" the missing terminal in browser mode. |
| code | **Main opens only folders it saw itself** (`OpenGate`). | `src/main/open-gate.ts`: a taken-over page must not turn "this folder" into "any folder of this user". | Open a folder from a path string the page sent. |
| code | **Windows system programs run by absolute path** (`winSystemExe`). | `src/backend/winsys.ts`: a bare name resolves in the current directory first, and that can be the untrusted open folder. | Spawn `powershell.exe`, `wsl.exe`, `git.exe` by bare name. |
| code | **A shared vault key (`vault:<key>`) works from any folder** by design, behind a native dialog. | `src/main/vault.ts` + `src/main/main.ts`: the user decides in a dialog the page cannot answer. | Scope shared keys to a folder. Answer the dialog from the page. |
| v0.5.2 (f1948ca) | **MCP live files: small regular files only, no blocking opens, one scan at a time.** | Commit subject says "safely"; detail: reason not recorded - ask the lead. | Read them with a plain unbounded read. |
| 2026-11-23 | **Opencode follow works inside WSL: the private server runs in that distro** (`OPENCODE_WSL_SERVE` through `wsl.exe`, the folder as env `ONE_CWD` (not `$0`), tracked only after `reach()` proves main can talk to it there, ended through its stdin). Lookup + start mirror Claude's WSL path. | The native-only lookup said "Opencode is not installed. In PowerShell" on a Windows build with a WSL default shell. A Windows + WSL run then showed the terminal working while the "not available inside WSL" toast still fired: the two things once called unproven are now proven in code — reachability (an authenticated request it answers, `[::1]` fallback (the password goes there only after 127.0.0.1 refused the connection and `[::1]` answered 401 unauthenticated), 40 s wait once the distro script answered) and ending it (the script's `EXIT` trap on stdin end-of-file; nothing reaches into the distro). | Start it plain in WSL again, or put the password in argv or in the server's own environment. Add a **single quote** to `OPENCODE_WSL_SERVE`. The ban stays; its stated reason (wsl.exe re-quotes each argument with `'`, bash then waits for the rest of that quote) is unconfirmed: the WSL client source shows `--exec` passes argv (CommandLineToArgvW). One general "WSL is not supported" toast for every failure — name the part that failed. Cut `WSL_SERVER_MS` back to the native 15 s. |
| v0.5.5 (654267d) | **File type associations: MCP writes can only get stricter.** | Commit subject; detail: reason not recorded - ask the lead. | Let an association loosen what an MCP write accepts. |
| 2026-11-27 (audit H2) | **Every HTTP server is pinned to its CLI folders** (and folders inside them). | Audit H2: an unpinned serve let a page open any folder. | Accept a page-named path outside `roots`. Drop `pinRoot` for a local serve. |
| 2026-11-27 (audit H1) | **Git trust only from the desktop app** (`ServiceHooks.confirmTrust`, main's native box). Servers answer trust with `ENOTSUP`; without the hook it is `EACCES`. | Audit H1: trust lets `.git/config` run programs. | Grant trust over HTTP, or from the page without main's box. |
| 2026-11-27 (audit M11) | **The launch code travels in a 0600 file, never in argv.** | Audit M11: another local user reads `/proc/*/cmdline`. | Put a launch or token URL on a command line. |
| 2026-11-27 (audit H4) | **Below-link files are checked per file at read time** (`ReadJob.v`), not by a per-folder cache. | The check must be newer than any move; files with no link above cost nothing. | Check every folder in the pass (a realpath per folder costs seconds on WSL / UNC roots). |
| 2026-11-27 (audit L15) | **Case-sensitive roots read the old folded-id session / bookmark file until they write their own** (`readPerFolder`). | `src/backend/service.ts`: no session or bookmark lost on update. | Drop the old-id fallback. |
| 2026-11-27 (audit H5) | **MCP: no confirmation code.** Clients without form elicitation are refused folder deletes, batch deletes over 10 items and `replace_in_files` over 10 files. | The code reached the model, so a prompt-injected model confirmed its own deletes; One's UI has no channel to show a code. | Bring back any code, token or `confirm` parameter the model can see or send. |
| 2026-11-27 (audit M6) | **Agent instruction and build files with note extensions need the code grant**, not NEVER. | Agents, cmake and pip obey or run them later, like code; updating them is normal work under the grant. | Let notes-only folders write them, or make them NEVER without asking. |
| 2026-11-27 (audit M7) | **One's program folders cannot be shared, dev checkout included.** | A code-granted share could rewrite the server that enforces the grants. | Carve out dev runs without asking. |
| 2026-11-27 (audit L18) | **Claude Code setup = a `~/.claude.json` `mcpServers` entry.** | `claude mcp add --env` leaves the token in shell history and the process list. | Go back to a command-line snippet. |
| 2026-11-27 (audit M1 / M2) | **No folder- or client-supplied pattern becomes a RegExp** (linear scanners only). | Exponential backtracking froze main and the MCP server. | Rebuild them as regexes "for speed". |
| 2026-11-28 (audit M10) | **RunAsNode off.** Servers run as `utilityProcess` / `--mcp-stdio` / `--serve`; old command lines map onto them. | Same-user processes could run code as One (macOS: its TCC grants and Keychain). Cost measured: +~70 ms MCP start, similar private memory (USS 88 vs 93 MB), PSS +56 MB, 5 processes. User approved as hardening. | Re-enable RunAsNode, or run a script named on the command line. |
| 2026-11-28 (audit M4, main side) | **After an in-place folder switch the old page is refused until it reloads** (`staleRealm`); main reloads it after 1.5 s if it did not. | A taken-over page could skip the renderer's reload. | Keep serving the old realm. |
| 2026-11-30 | **macOS: `keyringAvailable()` answers `true` without calling `safeStorage.isEncryptionAvailable()`.** An encrypt that throws becomes `ENOTSUP` (vault) or show-once (MCP token). | On macOS the availability probe reads the Keychain, so every user got the "One Safe Storage" prompt at launch (MCP status after 3 s). Now it only appears when a secret or token is first encrypted / decrypted. | Probe availability again at startup or on every status call. |

## 4. Git

| Version | Decision | Why | Do NOT |
|---|---|---|---|
| code | **Only read commands**, with `GIT_OPTIONAL_LOCKS=0`. | `src/backend/git.ts`: `status` must never rewrite the index (no index hooks run). | Add a git call that mutates a repo outside the existing action paths. |
| code | **The index refresh is never killed.** | `src/backend/git-wsl.ts`: a killed git can leave `index.lock` behind. | Add a kill / timeout to the refresh. |
| v0.5.5 (e81328f) | **Retry only reads the repository again.** It never repeats a fetch, push or other action. | Commit subject. | Re-run the failed action on Retry. |
| v0.5.5 (e81328f) | **First look at git may take 15 s** (`T_DISCOVER`). | `src/backend/git.ts`: a cold git start can be slow (security scan of the binary, Defender); a miss is not final. | Lower it. Cache a timed-out first look for the session. |
| v0.2.0 (8d15e11) | **`GitMonitor` alone decides when status runs.** | Section 4 of `04-rules-and-pitfalls.md`; detail: reason not recorded - ask the lead. | Poll git from the renderer. Use `git('nudge')`. |
| 2026-11-27 (audit H1) | **Tier-2 actions keep the repository's filters and commit / push / pull / switch hooks after trust; fsmonitor off everywhere; commit boxes run no hook.** | The trust prompt names hooks and filters; switching a filter off in `git add` stores the unfiltered file (git-crypt: plain text committed), and `-c` overrides reach hook git calls (`GIT_CONFIG_PARAMETERS`). | Add the read path's filter overrides to `act()`. Turn hooks off for commit / push. |
| 2026-11-27 (audit L11) | **A filter name with `=` means no git; include targets and (onbranch) HEAD are stat-checked before each call.** | `-c` splits at the first `=`; overrides computed once went stale when an included file or the branch changed. | Drop `--show-origin` from discovery or the per-call `configSigs` check. |

## 5. Keys and platforms

| Version | Decision | Why | Do NOT |
|---|---|---|---|
| lead + code | **No globalShortcut and no before-input-event handler in main.** Verified: no hit in `src/`. | reason not recorded - ask the lead | Register an OS-wide shortcut or intercept keys in main. |
| v0.5.4 (9b3efd2) | **F12 = Go to definition.** DevTools moved to Ctrl+Shift+I. | Commit subject + `09-reference-keys.md`. | Bind F12 to DevTools again. |
| v0.5.5 (36d8866) | **macOS menu has no Reload accelerator** (`appMenuTemplate`). | `src/main/app-menu.ts`: a reload kills every terminal's shell, and Ctrl+R is the shell's reverse search. | Restore Electron's default menu. Add an accelerator without Cmd. |
| v0.5.5 (36d8866) | **A file opened from outside becomes a tab.** It never changes the open folder. | Commit subject + `src/main/main.ts` comment. | Switch the workspace when a file is opened. |
| v0.5.5 (71225bf) | **Mac: a Cmd chord made by a keyboard remapper is read as Ctrl in the terminal** (`REMAP_GAP_MS`). | `src/renderer/terminal/keys.ts`: Karabiner turned Ctrl+C / Ctrl+R into Cmd chords; the shell never got them. | Remove the detection as "odd timing code". |
| v0.2.4 (6d0608c) | **Case sensitivity is decided per folder, never per OS.** | Rule 1: a `\\wsl.localhost` root on Windows is case-sensitive. | Fold case because of `process.platform`. |
| rule 3 | **No two source files differ only by case.** The old Settings component file became `SettingsOverlay.tsx`. | Rule 3: on macOS / Windows the import resolved to the wrong file; Settings stopped opening on macOS. | Create a case-only twin file. |
| v0.5.5 (e7e042b) | **App icon: 16 and 32 px images are raw pixels** (ic04 / ic05). | Commit subject: macOS showed noise at small sizes otherwise. | "Simplify" the icns packer to PNG-only entries. |

## 6. UI

| Version | Decision | Why | Do NOT |
|---|---|---|---|
| v0.4.2 (7028a98) | **Process explorer is docked under the editor**, not a modal. | reason not recorded - ask the lead | Turn it back into a dialog. |
| code | **Setting `zen.keepFileTree` was removed on purpose.** A stored value is ignored. | `src/renderer/app/settings-registry.ts` says "gone on purpose"; reason not recorded - ask the lead. | Re-add the setting or read the old value. |
| code | **The overview panel has no close button.** | `src/renderer/overview/OverviewPanel.tsx`: in the top-right corner it would sit next to the window's own close button. | Add a close button there. |
| v0.5.5 (b7ad1ee) | **Follow toggles (`claude.follow`, `opencode.follow`) are separate and off by default.** | reason not recorded - ask the lead | Merge them or turn them on by default. |
| v0.5.4 (1568f7e) | **Go to definition: linear parsers, per-click budgets, PSR-4 caps; excluded files stay out of the index.** | Review fixes (commit subject); detail: reason not recorded - ask the lead. | Remove a cap or budget. Add a backtracking regex parser. |
| v0.3.1 (42f1c38) | **Search index builds at launch or on demand** (setting `search.indexing`). | reason not recorded - ask the lead | Assume the index exists. Call `searchClient.start()` when you need it. |

## 7. Tests and dev loop

| Version | Decision | Why | Do NOT |
|---|---|---|---|
| 2026-11-23 (after v0.5.5) | **vitest pool / isolation stay at the defaults.** | Measured, 16 cores: full unit run 28.2 s for 203 files; one file 0.7 s. The wall time is one serial file (`tests/unit/git/ops.test.ts`, 18.9 s) plus the serial timing project, not worker start-up. | Set `isolate: false` or change the pool "for speed" without a measured full run. |
| 2026-11-23 | **`tsc` stays non-incremental.** | Measured: `npx tsc --noEmit -p .` takes 1.6 s (TypeScript 7). A build-info file would save nothing worth a stale-cache risk. | Add `incremental` / a tsbuildinfo file. |
| 2026-11-23 | **Build reuse lives in `scripts/e2e-file.mjs` only.** Plain `npx playwright test` still builds on every run. | Measured: renderer build ~3.5 s of a 6.1 s one-spec run; reuse gives 2.5 s. The lead's full run in a release snapshot must never see a stale build. | Move the freshness check into `tests/e2e/global-setup.ts` or make it the default. Narrow the stamp's inputs (all of `src/` on purpose). |
| 2026-11-23 | **E2E fixed sleeps (`waitForTimeout`) were not mass-replaced.** | 205 literal sleeps, 128.5 s summed (static count). Many are "wait, then assert nothing happened"; each needs its spec re-run to prove a condition wait is equal. | Replace a sleep without running that spec before and after. |

## 8. Multiple windows (desktop)

| Version | Decision | Why | Do NOT |
|---|---|---|---|
| 2026-11-27 (lead) | **One process with many windows**, not one process per window (single-instance lock kept; `second-instance` routes to a window). | The lead: one Dock icon, MCP and web-server status shared live across windows, lower memory. | Start a process per window. Drop `requestSingleInstanceLock`. Give a window its own MCP or web server. |
| 2026-11-27 (lead) | **Main reaches a window's folder only through `WindowBackend`** (`src/main/window-backend.ts`). | File header: the seam lets each window's `BackendService` move into its own `utilityProcess` later without touching routing, IPC or the renderer. | Touch a window's `BackendService` / `Workspace` from `main.ts` (the one marked exception: the test hook `__secEditService`). Pass functions, class instances or handles across it. Add a sync call. Share in-memory state between window backends. |
| 2026-11-27 (user) | **Folder switches inside One stay in the window; Shift = a new window; launches from outside One = a new window; the same folder is never open twice.** Inside One = the folder switcher, Open folder…, recent folders, Open as project, a drop (`app:openFolderWindow` mode `'here'` / `'new'`). An empty window opens in place either way. | The user's decision (2026-11-27, replacing "a folder always opens in its own window"): "If I click the project dropdown and select another project, it opens in a new window. I think this should be within the same window instead, or open in a new one when the entry was Shift+clicked." | Open a new window on a plain in-app click. Switch the window on Shift. Let a second window open a folder another window has, in any mode (`windowWith`, `EBUSY`, `'focused'`). |
| 2026-12-04 (user) | **"Open parent folder as project" asks where it opens** (Cancel / Replace this window / Open in a new window, `Popups.openParentAsProject`). Shift still opens a new window directly; browser mode asks nothing. | The user's request: replacing the window on that entry is surprising - the parent is usually just a container one steps into. Every other in-app folder open still switches in place. | Ask on any other in-app folder open. Add a "don't ask again" setting without being asked. |
| 2026-11-27 (lead) | **One web server for the app**, serving the folder of the window that started it. Starting it for another folder is refused; it stops once no window has its folder. | `src/main/web-server.ts` `start`: "One server for the app: another window's folder is not silently swapped in." | Run a server per window. Swap the running server to the caller's folder. |
| 2026-11-27 (lead) | **macOS keeps running without windows** (Dock click → a window like a fresh launch). Windows / Linux quit with the last window. | `src/main/main.ts` `window-all-closed`: Mac convention. | Quit on macOS when the last window closes (outside Quit / Restart now). Keep Windows / Linux running without a window. |
| 2026-11-27 (lead) | **libuv pool sizing for several windows is left as is for now.** The pool size is fixed at launch from that launch's folders (`UV_THREADPOOL_SIZE`, see section 2); a later window on a slow root gets no extra threads. | Decided by the user (out of scope for this work). | Change the pool sizing for multiple windows without asking. |

## How to add a row (lead only)

1. One row per decision. Put the version or commit hash in column 1.
2. **Why** must quote evidence: a commit subject, a code comment, or the lead's words.
3. No evidence = write "reason not recorded - ask the lead".
