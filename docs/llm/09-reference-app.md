# 09 - Reference: app extension points

> **WHEN TO READ THIS:** you need the `app` API, commands, process rows, variables or settings sync.
> **WHAT YOU GET:** the extension points of the app shell. Use these, do not invent parallel mechanisms.
> **NEXT FILE:** `09-reference-ui.md`

**Do not read this file whole.** Find your keyword, then read only that section:

```bash
grep -n "keyword" docs/llm/09-reference*.md
```

## `app` singleton

- **`app` singleton** (`src/renderer/app/app.ts`):
  - signals `workspace, tree, files, tabs, activePath, settings, overlay, sidebarPanel`;
  - `app.docs` (open documents);
  - `app.events` (`doc:changed`, `doc:saved`, `file:updated`, `workspace:opened`, …);
  - `app.openFile(path, {line,col,length})`, `app.saveFile()`, `app.toast()`, `app.registerPanel()`;
  - `app.editor`, `app.preview`.

## Editor / preview contracts

- Contracts `EditorController` / `PreviewController` are in `app.ts`.
- Keep them backward compatible; add optional members if needed.

## Commands

- Commands: `registerCommand({ id, title, keys?, displayKeys?, keywords?, when?, run })` in `src/renderer/app/commands.ts`.
- `keys` are **global** (capture phase, beat the editor).
- Editor-local shortcuts belong in CodeMirror keymaps — list them via `displayKeys`.

## Module bootstrap

- Module bootstrap: each area exports an `installX()` called from `main.tsx`.

## Shared helpers

- Shared helpers: `src/shared/paths.ts` (POSIX rel paths), `src/shared/languages.ts` (ext/fence → CM/Shiki/Prettier ids), `src/shared/wikilinks.ts` (parse + resolve `[[links]]`).

## E2E handles

- Global `window.__secEdit` = `app` (for E2E introspection).
- `html[data-ready="true"]` once booted.

## Process explorer

- Process explorer ("Developer: Process explorer", shell: `src/shared/processes.ts`, `src/backend/processes.ts`, `src/main/process-rows.ts`, `src/renderer/app/process-explorer/`): if your feature runs a process, thread or worker, give it a row.
- Backend / main: `registerProcessSource({ id, rows(), shellPids?(), ownPids?() })` (`backend/processes.ts`); renderer: `registerUiProcessSource({ id, rows() })` (`app/process-explorer/sources.ts`) **from your lazy chunk**.
- Rows (`ProcRow`) are read only while the explorer is open (every 2 s): keep `rows()` cheap, never spawn or wake a stopped thread for it.
- Child processes (git, terminals, watchers) are found automatically from the OS process tree.
- `kill(pid, group)`: `group` comes from the page and signals a process group only for `stopForeground` rows (a terminal's foreground job), via `safeGroup(pgid, ownPgid)`: never One's own group.

## Build info (Settings footer)

- Build info (`src/renderer/app/build-info.tsx`, in the lazy Settings chunk): version from `package.json`, commit + build date from `scripts/stage.mjs` (`VITE_SEC_EDIT_COMMIT` / `VITE_SEC_EDIT_BUILD_DATE`, `dev` for a plain `npm run build`), Electron/Chromium from the UA, CPU arch from Chromium client hints (**desktop only** — in browser mode they describe the viewing machine).
- The OS version comes from the backend (`osVersion` in `RPC_METHODS` → `BackendService.osVersion()` reads `os.release()` + `SystemVersion.plist` / `/etc/os-release`; parsing and the one-line format are pure in `src/shared/os-version.ts`). A shared web server (desktop "Start web server", or bound beyond loopback) refuses it (`SHARED` in `src/server/server.ts`) → the footer shows the OS name only.

## Viewer docs (PDF)

- Viewer docs (PDF, pdf area): a `.pdf` is never read as text — `loadDoc` makes a `binary` doc without a read, the shell's lazy `Viewer` mounts `pdf/PdfView` per path, unmount = `task.destroy()` (document + worker).
- `openFile(path, { line: 0, page })` → `doc.reveal` / event `viewer:reveal`; a disk change of an open PDF emits `binary:changed` (no read).
- Bytes come through the workspace file URL (`fileUrl`), never an RPC.
- Keys a focused widget must keep from the global keymap can also use `addGlobalKeyFilter()` (stackable; the viewer's `Ctrl+±/F/G/0`).
- PDF text is **not** indexed (no search / OCR) — by decision.
- **A binary file shown as text** ("Open as text anyway", `EditorExtras.tsx`) is **read only**:
  - `doc.binary` stays true, `doc.asText = { size, full }`; `ui.docAsTextVersion` bumps on every switch (editor ↔ card, Load all).
  - `openFile` calls `editor.open(path, text, { readOnly: true })` for it. The editor's `readOnlyComp` holds `EditorState.readOnly` (CodeMirror's typing / paste / drop / cut / undo / replace refuse) **plus a `changeFilter` that drops every change** (app keymaps, widgets, format, replace in files). `EditorView.editable` stays on: cursor, selection, copy, Find, go to line keep working. Load all (`setContent(…, { resetHistory })`), a language change and a rename keep it; `close()` forgets it.
  - **Never a Markdown view**, also a binary `.md`: `ui.isMarkdownView` is false and the editor gives it the code view. So `Mod-e` / `Mod-\` (`when: activeIsMarkdown`), the view-mode switch and word count are not there.
  - `noteEdited` returns early (never dirty, no autosave, no `doc:changed`): closing the tab or the window never asks.
  - UI: the lazy `Banner` shows `Read only · binary file shown as text[ · first 2 MB of N MB]` + **Load all** (when windowed and ≤ 16 MB) + **Back to viewer** (`editor.close`, text dropped, card again). Status bar save state = `Read only` (`data-state="readonly"`), Ln/Col shown; tab `data-readonly` + tooltip; the editor menu hides Cut / Paste / Toggle comment / Trim / Format.
  - Not kept in the session: a restored tab shows the card again (no binary read at launch).

## Scratch tabs (memory-only documents)

- **Id:** `::scratch:/untitled-N.md` (`SCRATCH_PREFIX`, `isScratchPath`, `notInFolder` = outside file or scratch; `src/shared/external.ts`). Only a name: `N` is never reused in a window. The `.md` gives Markdown, icon, label.
- **Create:** `newScratch()` (`documents.ts` wrapper -> `doc-save.ts`): a `DocState` with `saved: ''` put into `app.docs`, then `openFile`. Command `file.newScratch` (`Mod-Alt-n`, needs an open folder), `+` button in `Tabs.tsx`.
- **Dirty** = not empty (`content !== saved`). An empty scratch closes without a question.
- **Never written by itself:** no autosave (`noteEdited`), no `beforeunload` save, not in `saveAll`; `save(id, { auto: true })` is `false`. No backend call ever carries a scratch id (`loadDoc` returns null for a closed one).
- **Never in the session:** `sessionSnapshot` drops it from `openTabs`, `activeTab`, `languageOverrides`; recent files skip it. Not restored.
- **Save = Save As** (`save(id)` -> `fileops.saveScratchAs` -> `Popups.saveScratchAsNow` / `writeScratch`): `ui.promptDialog` for a workspace-relative POSIX path, every segment through `validateName`, the folder must exist in the tree, `createFile(path, '')` (refuses an existing name), tree row, `renameDocs(id, path, [])` (no `file:renamed`: no link rewrite), then the normal `save(path, { force: true })`. No native dialog, nothing outside the folder.
- **Questions** (`confirmUnsaved` in `doc-save.ts`, the one path for tab close, window close, quit, folder switch): files first (`confirmFiles`, unchanged), then ONE `ui.ask` for the non-empty scratch tabs (`scratchQuestion`: "Save untitled-1.md?" / "3 temporary files are not saved"; Cancel / Don't save / Save…). Save… asks each name in turn; a cancelled name cancels the close. A saved scratch stays open as its file.
- **Browser mode unload:** only the browser's own "leave site?" question (no text of ours, so no count there).
- **Guards for a new feature:** anything that indexes, reveals, bookmarks, diffs or sends a path to the backend must skip `isScratchPath` / `notInFolder` (examples: `search/client.ts`, `knowledge/state.ts`, `git/store.ts headKey`, `bookmarks/store.ts addBookmarks`, `shell-commands.ts hasActiveInFolder`, `Popups.tabMenu`).
- Test: `tests/unit/app/documents.test.ts`.

## Variables

- **Variables:** `app.variables` (`VariablesApi` in `src/renderer/variables/api.ts`):
  - `renderHook(path)` for markdown-it (`RenderOptions.vars`; export passes `{ export: true }`);
  - `copyCode` / `runCode` / `forTargets` for code-block buttons (resolve placeholders, ask for missing values);
  - `prepare(path)` before an export.
  - Code header preview: `codeHeaderVars()` (`variables/cm.ts`) passes the block's first line with a placeholder to `provider.codeHeader(path, fm, info, line)`, which returns `CodeHeaderVars.preview` = `resolveText(line, scope, { mode: 'display' })` (secrets masked; undefined when nothing resolved). `CodeHeaderWidget` (`editor/widgets.ts`) renders `.se-cb-preview` and compares it in `eq()`; its CSS is in `variables/variables.css` (lazy).
- Event `variables:changed` = re-render.
- Precedence lives in ONE function: `lookup()` in `variables/resolve.ts`.
- Secrets: `vault:*` IPC (`src/shared/vault.ts`, safeStorage in `src/main/vault.ts`; keys are scoped to the open folder there, see "Vault scope" in `09-reference-security.md`); browser mode keeps them in memory only.
- Per-folder env / target / remembered values: the **folder session** (`folderValue('variables')` / `setFolderValue` in `app/documents`, read through `wsState()` / `setWsState()` in `variables/store.ts`). Not localStorage (every folder's page shares it; the old `sec-edit-vars:<root>` key is only read once to move it over) and not settings (the registry test guards every dotted key that is read).
- `addTargets(path, [{ name, field, value }])`: writes `targets.<name>.<field>` into the variables.md nearest `path` (made in the root when there is none) as **one** change through `writeChange` + `setValue` (comments kept); the first becomes the active target when none is. **Never overwrites:** `freeTargets()` (`variables/scope.ts`, pure) gives a name whose field holds another value a suffix (`web01-2`) and leaves the same value out; returns `{ add, same, renamed }`. The first entry goes through `setValue`, the rest through ONE more parse (`insertValues()` in `variables/write.ts`; fallback: `setValue` each). "Paste scope" (`pasteScope()` in `variables/ui.tsx`) feeds it from `parseScope()` (`variables/scope.ts`, pure: `ip`, `host`, `name ip`; other lines are skipped and counted in the toast), at most `MAX_SCOPE` (500) targets per paste.
  - `nameForValue(path, text)`: **sync**, the placeholder name (`domain`, `dc01.ip`) whose value for `path` is exactly `text` (top-level vars, then target fields; checked through `lookup()`, never a secret, null in variables.md / templates and before the chunk is in). Used by the smart paste option `variable` (`detectPaste(text, { known })`) and the editor menu's "Use {{…}}".
  - Editor right-click on one single-line selection (`editor/context-menu.ts` → `captureSelection()` / `canCapture()` in `variables/cm.ts` → `capture()` in `variables/index.ts`): "Make variable…" (`saveValues`; `secretKind` → vault) and "Add as target…" (`parseScope` + `addTargets`, never overwrites) replace the selection with the placeholder in ONE dispatch (one undo).
  - **Retrofit** (command `variables.retrofit`, registered in `variables/index.ts`; Targets panel button `[data-testid="targets-retrofit"]`): `retrofit()` in `variables/retrofit-ui.tsx`, loaded by the command (`import('./retrofit-ui')`). Detection is `findValues()` in `variables/retrofit.ts` (pure): **fixed app-owned patterns only** (secret shapes via `secretKind`, URL, email / `user@host`, IPv4, host / domain with an ending from `TLDS`, the user after `-u` / `--user` / `-l`); earlier patterns win, existing `{{…}}` and the frontmatter are skipped; `kind: 'version'` rows start unticked. `groupHits()` = distinct values + suggested name, `planRows()` = final names (`nameForValue` first, else a free name). No folder-supplied pattern becomes a RegExp (`10-decisions.md`, audit M1 / M2).
    - Write order: `saveValues` (secrets first: vault, then `secrets:`), `addTargets`, **then** the notes.
    - **This note:** ONE `app.editor.applyChanges(path, edits)` with the exact hit offsets (one undo); refused when the note changed since the scan.
    - **Folder:** notes that share the context note's variables file (`nearestFile`), not variables.md / templates, max `MAX_NOTES` (500), read through `app.backend.readFile` (open ones from the editor). ONE pass per note: `editFiles()` (`search/replaceFiles.ts`) with `placeholderEdits()` (`variables/retrofit.ts`: `findValues()` on the note's CURRENT text, position based, so a value is never replaced inside a placeholder that was just inserted and a note edited since the scan is rescanned). Memory-only vault (`!vault.desktop` or `status().available` false): secret rows start unticked and the dialog says why. One toast with **Undo** = `undoReplace()` over one merged `UndoEntry` per note (changed-since notes are skipped there).
  - **Rename** (command `variables.rename`; editor right-click on a chip / inside a `{{name}}`: `placeholderAt()` + `renameVariable()` in `variables/cm.ts`; Targets panel row right-click): `renameVariable(ctx, name?)` in `variables/rename.ts`, loaded on use with the retrofit chunk (`rename()` in `variables/index.ts` → `import('./retrofit-ui')`, which re-exports it; **no chunk of its own, and `MapDialog.tsx` is a static import**: a new dynamic chunk made the bundler split `store` / `ui` / `map` out of the variables chunk, and each file name in the entry's dependency map is startup JS, +70 B measured). `plan()` validates (name rule of `capture()`, clash with any def / built-in / target = toast, nothing written). `apply()`: reads the notes of that variables file (**all or nothing**: more than 500 notes or a failed read throws before any write), moves secrets to their new vault key, then ONE `writeChange` on variables.md (`renameKeys()` + `mergeChanges()` in `variables/write.ts`: `vars`, target fields, `secrets:` entries, every env; target keys case-insensitive; plus `{{…}}` inside its values), then per **spelling found** (`{{user}}`, `{{ user }}`, `{{user:root}}`) one `replaceInFiles(paths, spelling, { literal: true, caseSensitive: true }, renamed)`. Placeholders are found with the fixed `PLACEHOLDER_RE`; names are compared as strings (no folder-supplied RegExp). One toast with **Undo** = `undoReplace()` over the notes + variables.md, then secrets and the active target go back. Not followed: a bare `{{name}}` in a note whose own frontmatter defines the name (`{{target.name}}` is followed there too), `target:` / `{target=…}` references.
  - **Use counts + map:** `buildMap()` in `variables/map.ts` (pure; `splitName()` = target prefix as in `lookup()`): nodes in 3 fixed columns (targets, variables = target fields + vars, notes; caps with a `more:<col>` node), edges, and `count` (notes per `t:` / `v:` id, uncapped). `useVarsMap()` in `variables/Panel.tsx` feeds it from the panel's ONE literal `{{` search (`useScan()`, only while the panel or the map is mounted). The panel shows `usedIn()` as `.se-tg-count` on every target and variable row. Command `variables.map` → `openMap()` in `variables/MapDialog.tsx` (inline SVG in `openModal`, `[data-testid="vars-map"]`, nodes `[data-node="t:dc01"]`).
  - **Enter in a dialog must `preventDefault()`** (`DialogHost` in `app/Popups.tsx`, `TargetsDialog` / `ScopeDialog` in `variables/ui.tsx`): the caller can put the focus back in the editor in a microtask (e.g. `writeChange` on an open variables.md is synchronous), and the same key's keypress then inserts a line break in the note.
  - `editor.smartPaste` is **on by default**: read as `!== false` (`variables/cm.ts`), the registry default is not merged into `app.settings.value`.

## Settings across processes

- Settings across processes: `saveSettings` merges only the patch into settings.json as it is on disk, under a cross-process lock (`backend/filelock.ts`, `settings.json.lock`, stale after 5 s).
- Each backend watches the file (debounced; own writes give no diff; keys still in flight are skipped) and reports *external* changes: `onExternalSettings` → Electron `settings:changed` (preload channel) / server SSE `event: settings`.
- The renderer re-syncs in `app/settings-sync.ts` (installed by the idle Popups chunk: no startup code).

## Multiple windows (desktop main)

- **One main process, many windows** (`src/main/main.ts`); browser mode stays one window. Main owns which window a path goes to.
- **Registry** (`WindowRegistry`, `src/main/windows.ts`, no electron import): by id (= `webContents.id`), by folder (`byRoot`, `samePath` with the backend's case rule), by focus (`noteFocus` / `lastFocused`); `roots()` = open folders, each once.
- **Same folder never twice:** the open-elsewhere check (`windowWith`) and launch routing compare with `folderMatch()` (`src/main/windows.ts`): same spelling under the window's case rule, or the same real path (each window caches its real root). An open in flight counts too: a window's `claim` (launch open, `app:openFolderWindow` → `'here'`, `rpc:openWorkspace`) and prepared-but-unregistered windows (`pending`) are checked inside the same `serial()` queue as routing. A `'here'` claim is `asked` (the renderer may still cancel on "Save changes?", it expires after `CLAIM_MS` = 30 s): in-app requests see it, launch routing does not (a launch then opens its own window and the late `rpc:openWorkspace` gets `EBUSY`).
- **Per window** (`WindowCtx` in `main.ts`, built by `prepareWindow()`): `BrowserWindow`, `WindowBackend` (its folder), `OpenGate`, `ZenFullScreen`, `VaultScope`, close flow (`closing` / `closeApproved`), `staleRealm` (after an in-place switch), `indexToken`, `wsKey`, frame.
- **Every `ipcMain` handler finds its window by sender:** `trustedCtx(e)` = `registry.get(e.sender.id)`; null = refused. Terminals are owned by `webContents.id` (`getWorkspaceRoot(owner)`, `setWorkspace(root, owner)`, `killOwner` on close).
- **App level, one each:** `appState` (a `BackendService` without a folder: settings, recent folders), MCP, web server, vault store, update check.
  - Their `onChange` → `broadcast()` to every window. Theme / background colour go to every window (`applyTheme`).
  - Dialogs go on the asking window (`dialogParent`, `mcpAsker`), else the focused one.

### Launch routing

- **Pure `planLaunch()`** (`windows.ts`) for argv, `second-instance` and macOS `open-file`. Steps run one at a time (`serial()`): each sees the windows the one before made.
  - **folder:** the window that has it → `focus`; else `new-window`;
  - **file:** the window whose folder holds it (deepest; folders of the same launch count) → `open-files` (a tab); outside every folder → the window this launch brings to front, else the last focused one (an outside-file tab); no window → `new-window` with no folder (images / PDFs: their own folder). With no paths, the last folder reopens only if `startup.reopenFolder`;
  - **no path:** first launch → the start screen (no tab), or the most recent folder with `startup.reopenFolder`; later (Windows taskbar Shift+click, Start menu, CLI) → a start-screen window.
- One step per window, in launch order: the last one ends in front (`shownOrLater`, ≤ 3 s per window).
- Files are vouched in the target window's gate, then sent (`app:openRequest` once booted, else `queueOpenRequest`).
- The first window keeps the fast path: its backend starts opening the folder before `ready` (`prepareWindow`), geometry from `window-state.json`; launch timings and test hooks are the `first` window's only.
- New windows: `cascadeBounds()` (32 px right and down from the window they came from, inside its work area). One `window-state.json`: the window saved last is where the next launch opens.

### IPC: `app:newWindow`, `app:openFolderWindow`

- Preload `newWindow()` / `openFolderWindow(abs, mode?)` → `BackendApi.newWindow?` / `openFolderWindow?` (`src/shared/api.ts`). The renderer exposes them only when the preload has a `wsKey` (`platform/index.ts`); else one window, folders open in place.
- **`app:newWindow`** → a start-screen window next to the caller.
- **`app:openFolderWindow(abs, mode)`**: `mode` = `'here'` (plain click: switch this window; also anything not `'new'`) or `'new'` (Shift). The caller's gate must allow `abs` (`EACCES`), then one answer:
  - `'focused'`: another window has that folder (or is opening it): brought to front. Every mode;
  - `'new'`: mode `'new'` and this window has another folder: opened in a new window (`ENOENT` if it is not a folder);
  - `'here'`: everything else (mode `'here'`, an empty window, this window's own folder): the renderer opens it in place (unsaved-changes check, then `rpc:openWorkspace`); main claims the folder for this window meanwhile.
- `openWorkspace(abs, { newWindow? })` in `app/doc-save.ts` asks first; only `'here'` runs the in-place flow. Every in-app folder open goes through it.
- **Where Shift comes from:** `ui.MenuItem.run({ shift })` (the menu host passes `shiftKey` of the click / Enter; `MenuItem.title` = the tooltip "Shift+click: open in a new window", desktop only): folder switcher ("Open folder…", recent folders), tree menu ("Open as project", "Open parent folder as project"). "Open parent folder as project" is the one in-app open that asks first (`ui.ask`, `Popups.openParentAsProject`: Cancel / Replace this window / Open in a new window) - only when `openFolderWindow` exists; Shift or no window support = no question. Start screen: recent folders and "Open another folder" (`e.shiftKey`). A drop: `openAbsolutePaths(paths, { newWindow: e.shiftKey })`. The palette has no recent-folder list and its "Open folder…" command always switches in place.
- `rpc:openWorkspace` itself refuses a folder another window has open (`EBUSY`, that window comes to front).

### Per-window secrets (preload argv)

- **`--sec-edit-ws-key=<hex>`** → `bridge.wsKey`. `fileUrl()` builds `app://sec-edit/__ws/<key>/<rel>`; main serves `<rel>` from the folder of the window with that key (`routeAppUrl` → `{ kind: 'workspace', key, rel }`). No key segment or unknown key = 404.
  - `workspaceFile()`: checked by `backend.real()`, then opened ONCE (non-blocking): type check, size and bytes come from that handle, and the handle's dev/ino must match the checked path (L7). Content-Type by extension (`workspaceMediaType`, `protocol.ts`), anything else `application/octet-stream`. No Range support (as before).
- **`--sec-edit-index-token=<hex>`** → header `x-sec-edit-index` on `app://sec-edit/__index/*`: picks the window whose folder its search workers index. Unknown = 403.
- Both: 16 random bytes per window (`prepareWindow`), never shared between windows.

### In-place folder switch: a fresh page (M4, main side)

- `rpc:openWorkspace` from one folder to ANOTHER (not a window's first folder, not the same one) marks the window `staleRealm`: `trustedCtx` refuses every IPC of that page (`EACCES` "Untrusted sender") until a new page has loaded (`did-navigate`).
- The renderer reloads itself right after the open (`doc-save.ts` `pageReload`); a page that skipped it (script calling the RPC) is reloaded by main after `STALE_RELOAD_MS` (1.5 s). While a navigation is under way main only waits: never a second reload.

### Crash reloads (L8)

- A crashed renderer reloads (300 ms later) at most 3 times in 60 s (`crashReloads()`, `windows.ts`). The 4th crash: a start-screen window opens (`createWindow({ folder: null })`, nothing restored) and the crashing one is destroyed (new one first: the last window closing would quit on Windows / Linux).

### Native questions main asks itself

- **Git trust** (`ServiceHooks.confirmTrust`, per window, `confirmTrust()` in `main.ts`): `git('trust')` passes only on "Trust" in a native box on that window. Tests: `SEC_EDIT_TEST_GIT_TRUST` = `allow` (default) | `deny`, each box logged as `[sec-edit:git-trust]`.
- **Web server on the network** (`WebServerDeps.confirmLan`): a LAN start asks natively on the asking window (`webServerAsker`); local starts never ask. Tests: `SEC_EDIT_TEST_WEBSERVER_LAN` = `allow` (default) | `deny`, logged as `[sec-edit:webserver-confirm]`.
- `ServiceHooks.remotePathOk` = the window's `OpenGate.seen()` (sync string check of vouched paths): resolvePath looks up a UNC / device path only when main saw it itself.

### Windowless launches (M10: RunAsNode fuse off)

- `src/main/launch-mode.ts` (pure) decides at the very top of `main.ts`, after `env-boot`, before the profile override, the thread pool, the single-instance lock and any window:
  - `One --mcp-stdio [--folder <name>] [--read-only]`: the MCP server (`dist/mcp/cli.mjs`) in this process (MCP clients; `mcpLaunch` in `main/mcp.ts`, Linux adds `--ozone-platform=headless`: no display needed);
  - `One --serve [folder…] [--port N] [--host H] [--open]`: browser mode (`dist/server/cli.mjs`; `Start web server.cmd`, `start-web.sh`);
  - an older setup (`One <…>/app.asar.unpacked/dist/mcp/cli.mjs --stdio`, or the server's cli.mjs) gets the same server: only our two fixed programs ever run, never a script the command line names.
- `src/main/headless.ts` `runHeadless`: no Dock icon, no GPU process (`disable-gpu`, `in-process-gpu`), Chromium's profile files in `<config>/headless-profile` (never One's own Local State), argv rewritten to `node cli.mjs …`, then `import()` of the program. stdout stays the MCP server's (its `stdout-guard`).
- "Start web server" runs `dist/server/cli.mjs` in a `utilityProcess` (`web-server-child.cjs`: Electron's parent port stands in for Node's IPC channel; `childOfUtility()` adapts it to `ChildLike`). Same handshake, allowlisted env (no `ELECTRON_RUN_AS_NODE`), dies with main.
- Packaged builds refuse `--remote-debugging-port` / `--remote-debugging-pipe` (`remoteDebuggingRefused`) unless `dist/main/test-package.txt` exists (`scripts/package.mjs --out <dir> --test-package`, for `packaged.spec.ts` only; `SEC_EDIT_PACKAGED_DIR` points the spec at it).

### Close, quit, relaunch

- **One window:** `close` → `app:closeRequest` → the renderer flushes / asks → `app:closeAck`, `app:closeApproved` (by sender).
- **Closed:** `registry.remove`, `terminals.killOwner`, `backend.dispose()`, `webServer.rootsChanged(registry.roots())` (its folder open nowhere else: the server stops).
- **Quit** (`before-quit`): every open window goes through its own close flow (`quitRequested`). A Cancel in any (`app:closeApproved` false) clears `quitRequested` and `relaunch.cancelled()`.
- **"Restart now"** (`app:relaunch`) → `relaunch.request()` → `closeAll()`. `window-all-closed` → `relaunch.allClosed()` relaunches + exits, else `app.quit()`.

### macOS

- App menu File → New Window (`CmdOrCtrl+Shift+N`, `registerAccelerator: false`); `windowMenu` role lists the windows. Dock menu (`dockMenuTemplate`): New Window.
- File → Open Recent (`MENU_RECENTS` = 10 folders). A menu cannot be changed in place: `syncRecentMenu(ctx)` rebuilds it when the list differs (window focus, `rpc:openWorkspace`, `rpc:forgetRecent`), from that window's own backend (its last change counts before it is on disk).
  - Click → `app:openRequest` to the window in front: the renderer's normal folder switch (unsaved-changes check). Shift, or no window → `routeLaunch`. An empty window always takes it.
- `activate` with no window (inside `serial()`) → `route([], true)`: like a fresh launch.
- `window-all-closed` keeps the app running unless quitting or restarting.
- `open-file` before the first windows exist replaces this launch's plan (`earlyOpen` → `planFirst`); later it is routed like a second launch.
- **Not tested:** Windows taskbar Shift+click, macOS `open-file` and the Dock menu. The rest of the desktop suite runs on a Mac too (`05-testing-and-verify.md`).

### Known limit

- Process explorer: each window's explorer lists its own backend's indexer rows (`ProcessExplorer` takes its owner's rows from `BackendService.processes()`; nothing per window is registered process-wide, so a closed window leaves nothing behind). Electron's own rows stay a process-wide `registerProcessSource` in main.
