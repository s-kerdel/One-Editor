# One

*(formerly sec-edit; settings, sessions and secrets stay in the `sec-edit` data folder.)*

**A fast Markdown + code editor that works directly on your folders.** Obsidian-style notes, but **no vaults and no sync**: open any folder and edit.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/one-dark.png">
  <img alt="One: file tree with git status, a note in live preview, and the file overview with tasks, local graph and backlinks" src="docs/images/one-light.png">
</picture>

| | |
|---|---|
| **Desktop app** | Electron. Windows first, Linux and macOS too. |
| **Browser mode** | A small local server. Handy from WSL. |
| **Full guide** | [`docs/USER-GUIDE.md`](docs/USER-GUIDE.md) |

---

## Run on Windows

**1. Build the package** (from WSL/Linux, no Windows tools needed):

```bash
npm install
npm run package:win
```

**2. Copy the zip out of WSL:**

```bash
explorer.exe release      # opens the folder in Windows Explorer
```

Drag **`One-win32-x64.zip`** to a Windows drive, e.g. `C:\Apps`.

**3. Unzip anywhere and run `One.exe`.**

> **SmartScreen warning?** The exe is unsigned. Click **More info → Run anyway** (once).

**4. Optional: right-click menu.** Double-click **`Add to Explorer menu.cmd`** in the app folder.

- Adds **"Open with One"** to files and folders.
- Current user only, no admin. Undo with `Remove from Explorer menu.cmd`.

### Open a folder or file

```bat
One.exe C:\notes                 :: open a folder
One.exe C:\notes\todo.md         :: open a file (inside its folder)
```

- **One window per folder.** A second launch brings the window that has the folder to the front, else opens a new
  one. A file goes to the window whose folder holds it.
- **No path** (or **`Shift`+click** on the taskbar button): a new window with the start screen.
- **Drag & drop** a folder or file onto the window also works (a folder with **`Shift`** held: a new window).

---

## Run on macOS

Needs **Node.js 22.12+**. Build on the Mac you will run it on:

```bash
npm install
npm run package:mac            # this Mac's architecture (arm64 / x64); or: npm run package:mac -- x64
cp -R release/One-darwin-arm64/One.app /Applications/
```

- **First launch:** the app is signed *ad hoc* (no Apple Developer ID). Right-click **One → Open** once, or run
  `xattr -cr /Applications/One.app`.
- **Open With:** right-click a folder, text, Markdown, code or PDF file in Finder → **Open With → One**. One is only *offered*; it never
  becomes the default for a file type unless you choose that (Get Info → Open with → Change All). Dropping files on the Dock icon works too.
- **One Dock icon** for all windows. Right-click it: your windows + **New Window**.
- **`one` in the terminal:** `one` opens the current folder as a project, `one notes.md` a file, `one ~/notes src` several. A running One
  gives each folder its own window (or brings the one that has it to the front). Install once (the command lives inside the
  app, so it always matches the installed version): `sudo ln -sf /Applications/One.app/Contents/Resources/bin/one /usr/local/bin/one`
- **Quick try without packaging:** `npm run build && npm run electron -- <folder>`.
- **Browser mode / MCP:** `release/One-darwin-*/start-web.sh [folder]` and `one-mcp.sh` (they use the app in `/Applications` when
  copied elsewhere).
- The zip (`release/One-darwin-*.zip`) is made with `ditto`, so it keeps the signature when unzipped.
- After editing `build/*.svg`: `npm run icons` rebuilds `icon.icns` too (needs `npx playwright install chromium` once).

---

## Browser mode

```bash
npm run build
npm run serve -- ~/notes --open
```

- Prints a **URL with an access token** and opens it.
- Listens on **127.0.0.1 only** by default. Options: `--port 4317`, `--host`, `--open`.
- **Only the folders you name** (and folders inside them) open in the browser. Several: `npm run serve -- ~/notes ~/work`.
- **Packaged app, no Node.js:** `Start web server.cmd` (Windows) / `start-web.sh` (Linux, macOS) next to the program run
  `One --serve <folder> --open`, without a window.
- **Zoom** uses the browser's own zoom here.
- **From the desktop app:** Settings → **Browser mode** → **Start web server** (or the palette). It serves the folder of the
  window that started it; every window shows its status. See the [user guide](docs/USER-GUIDE.md#browser-mode-web-server).

---

## MCP server (AI apps)

Settings → **MCP server** → pick the app → its setup (with a fresh access token) is copied. Paste it, restart that app.

```json
"one": { "command": "C:\\Apps\\One\\One.exe", "args": ["--mcp-stdio"], "env": { "ONE_MCP_TOKEN": "one_…" } }
```

- **`One --mcp-stdio`** = One's own program, no window, no Node.js. Linux adds `--ozone-platform=headless` (no display needed).
- **Claude Code:** add the copied `"one"` entry to the top-level `"mcpServers"` of `~/.claude.json`. No `claude mcp add`
  line: the token would stay in shell history.
- **Launchers** next to the program do the same: `One MCP.cmd`, `one-mcp.sh`.
- **Setups copied before still work.** Copy the setup again once (required on Linux without a display).
- Details: [user guide](docs/USER-GUIDE.md#mcp-server-ai-apps).

---

## Features

| Area | What you get |
|---|---|
| **Editor** | **Live preview** (syntax hides until the cursor is on it) · source, split and reading view · **`/` slash menu** · smart lists (indent, renumber, checkboxes) · table editing (`Tab` between cells) · **paste images** → saved as attachments · paste rich text → Markdown · `![[embeds]]` · **properties** editor for YAML frontmatter · `[[link]]`, `#tag` and code-language autocomplete |
| **Code** | Syntax highlighting · line comments, folding, multi-cursor · **formatting** for PHP, SQL, JS/TS, JSON, CSS/SCSS/Less, HTML, Vue, XML, YAML, GraphQL, shell, Markdown · format code blocks inside notes · respects `.prettierrc` and `.editorconfig` |
| **Go to definition** | **`Ctrl+click`** or **`F12`** on a name in a code file jumps to where it is defined, also in another file · PHP follows **`use`** and **PSR-4** (composer.json), **into `vendor/`** · JS/TS follow **imports** · `$this->x()` / `this.x` look in the class and its parents · several matches → a small list · **`Shift+F12`** finds usages · `Alt+←` goes back. Name-based (no language server): many languages, no setup |
| **Search** | **Find in files** that takes pasted commands literally (`git push --force-with-lease`) · filters (`path:` `ext:` `lang:` `in:code` `tag:`) · `"phrase"`, `-exclude`, `OR`, `/regex/` · typo-tolerant fallback · **PDFs and other non-text files** found by name, path and `ext:` · **replace in files** · quick open and command palette |
| **Knowledge** | **Backlinks** + unlinked mentions · **outline** · **tags** · **graph** (global and local) · **renaming a file updates its links** · daily notes · templates |
| **Preview** | Callouts, footnotes, `==highlight==`, math (KaTeX), Mermaid diagrams · export to HTML · print |
| **PDF export** | **"Export note to PDF…"** (palette, editor or tab right-click) → a real PDF with code colours, math, diagrams and images. A4 / Letter / Legal, margins and page numbers in Settings → Export. Browser mode: the print dialog ("Save as PDF") |
| **Files** | Atomic saves · autosave · CRLF, BOM and encoding preserved · external changes detected · delete goes to the Recycle Bin · **New file …** (tree right-click): pick an extension, this project's most used first · **binary files** open as a card; **Open as text** shows them **read only** (first 2 MB, **Load all** on request) |
| **Window** | **No Windows title bar** by default: minimize / maximize / close sit at the end of the tab strip, which is also where you drag the window. Native buttons, so **Snap Layouts** (hover maximize) and double-click-to-maximize work. Want the old title bar? Settings → Appearance → **Window frame: Native** → **Restart now** |
| **Multiple windows** (desktop) | **One folder per window.** **`Ctrl+Shift+N`** opens a new window · **`Shift`+click** a folder (folder switcher, recent folders, Open folder…) opens it in a new window; a plain click switches this one · a folder already open just comes to the front · **settings, the MCP server and the web server status** are shared live by all windows; tabs and terminals stay per window |
| **Layout** | **Two sidebar styles:** **Shelf** (default: workspace card, jump pill, panel pills, colour per folder, recent notes, editor as a card) or **Classic** (IDE-style icon bar). Switch in Settings → Appearance, or palette → "Switch sidebar style" |
| **Look** | **Accent colour** (swatches or any colour) · **rounded or square** corners · **density** (compact / comfortable / spacious) · editor font, line height · **text width** readable / wide / full. All in Settings → Appearance, applied live |
| **File overview** | **`Ctrl+Alt+B`** or the panel button at the end of the tab strip: a **right sidebar** for the open file — **outline** (code: classes / functions / methods), **code blocks** (copy a command in one click), **tasks** (tick them off), **links + backlinks**, **info** (words, reading time, size, tags). Follows the cursor. Remembered across restarts |
| **Status bar** | Click the **language** (bottom right) to change a file's highlighting — searchable list, remembered per file |
| **Terminal** (desktop) | **`` Ctrl+` ``** opens a terminal **in your folder**, at the bottom of the editor. Tabs with **coloured profile badges**, a **launcher** (`⊕ PowerShell 7 ▾`: every profile — PowerShell 7, Windows PowerShell, Command Prompt, Git Bash, **WSL distros**; Bash / Zsh / Fish elsewhere — ★ picks the default), **maximize** and **hide** (shells keep running), **stays open in zen mode**, find, copy/paste, colours follow the theme. **Ctrl+click** a link or a path like `src/a.ts:12:3` to open it. Shell code blocks get a **▶ Run in terminal** button: it **types the command, you press Enter** |
| **Git** | If the folder is a git repository **and you [trust it](docs/USER-GUIDE.md#trust-a-folder-first)**: **tree marks** (M / A / U / D / R / ! for conflicts, ignored files dimmed, a dot on folders with changes) · **branch in the status bar** (↑ ahead / ↓ behind, dirty dot; click → copy name, "Show changes" filters the tree) · **change bars** next to the text (added / changed / deleted, live while you type; click a bar → old lines + **Revert this change**) · **Diff with last commit** (unified or side by side). **`Ctrl+Shift+G` Git panel:** stage / unstage, discard (always asks; new files go to the Recycle Bin), **commit** (`Ctrl+Enter`, amend), **fetch / pull / push** with your own git login, branches, history, merge conflicts (**Accept current / incoming / both** in the editor). Uses **your installed git**; a slow first answer (cold disk, security scan) shows **"Git: no answer · Retry"** (it also looks again when you come back to the window), never "git was not found". No force-push, no reset |
| **Compare text** | Right-click in the editor: **Compare Text with Clipboard** · **Select Text for Compare** → **Compare Text with Previous Selection** (any two files, code or notes). Uses **git's own diff** (`--histogram`; built-in diff when git is missing). Unified or side by side, word-level highlights, **Swap sides**, **Ignore whitespace**, **Copy as patch**. Tree / tab right-click: **Compare with Clipboard**. Off switch: Settings → Editor → **Compare text** |
| **Variables & targets** | Write **`{{host}}`, `{{user}}`, `{{WS01.ip}}`** in commands; values come from the **nearest `variables.md`** (a YAML block: vars, **environments**, **targets**). Live mode shows **chips** with the value (hover = source, click = edit, file stays raw). **`env: lab ▾`** / **`⌖ DC01 ▾`** in the status bar (prod tinted red). Copy / ▶ Run use the values; missing ones are asked for. **Copy / Run for several targets**. **Secrets** in an encrypted vault (desktop), `••••` in preview and exports |
| **Smart paste** (opt-in) | After a paste: **"Paste as…"** JSON block · formatted **curl** or curl **as template** (`{{host}}`, `{{token}}`) · stack trace → log block with clickable `file:line` · CSV / Excel → table · SQL formatted · VS Code code fenced in its language · **secret → `{{variable}}`**. Settings → Editor → Smart paste |
| **Claude Code** (desktop) | If `claude` is installed: **"Claude Code"** in the launcher, plus **Claude: Ask about this file / selection** (palette or editor right-click). It **types** a prompt like `@notes/a.md lines 12-30`; **you review and press Enter**. **AI changes** (`Ctrl+Alt+A`, preview) lists what it changed **per prompt**; your own saves between prompts are not counted as Claude's. No API keys, no network calls from the app |

**Also:** [PDF viewer](docs/USER-GUIDE.md#pdf-files) · [bookmarks](docs/USER-GUIDE.md#bookmarks) (`Ctrl+Alt+K`) · [zen mode](docs/USER-GUIDE.md#zen-mode) (`Ctrl+Alt+Z`) · [MCP server for AI apps](docs/USER-GUIDE.md#mcp-server-ai-apps) · [Opencode and the AI changes list](docs/USER-GUIDE.md#opencode-and-the-ai-changes-list-preview) · [security updates check](docs/USER-GUIDE.md#security-updates).

**Every setting has a control:** press `Ctrl+,`. The search box there also finds shortcuts. The bottom of its left list says which build you run (version, commit, Electron, **OS version**), with **Copy** for bug reports.

---

## Keyboard shortcuts

`Ctrl` = `Cmd` on macOS. The **full, live list** is in **Settings → Keyboard shortcuts**.

### Go and search

| Keys | Action |
|---|---|
| `Ctrl+P` / `Ctrl+O` | Quick open (go to file) |
| `Ctrl+Shift+P` / `F1` | Command palette |
| `Ctrl+Shift+O` | Go to heading / symbol in this file |
| `Ctrl+T` | Go to heading or **code symbol** in the workspace |
| `Ctrl+G` | Go to line |
| `Ctrl+Shift+F` | Find in files |
| `Ctrl+Shift+H` | Replace in files |
| `F4` / `Shift+F4` | Next / previous search result |
| `Ctrl+F` / `Ctrl+H` | Find / replace in this file |

### Files, tabs and view

| Keys | Action |
|---|---|
| `Ctrl+N` | New note |
| `Ctrl+Shift+N` | New window (**desktop only**) |
| `Ctrl+S` | Save |
| `Ctrl+W` | Close tab (or **double-click the tab name**) |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab (recently used) |
| `Ctrl+E` | Toggle editing ↔ reading view |
| `Ctrl+\` | Toggle split preview |
| `Ctrl+Shift+B` | Toggle sidebar (**remembered** across restarts) |
| `Ctrl+Alt+B` | Toggle **file overview** (right sidebar, remembered) |
| `Ctrl+Alt+O` / `Ctrl+Alt+L` / `Ctrl+Alt+G` | Outline / backlinks / graph |
| `Ctrl+,` | Settings |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom in / out / reset (**desktop only**) |
| `Ctrl+Shift+I` (macOS `Cmd+Alt+I`) | Developer tools (**desktop only**) |
| `` Ctrl+` `` | **Terminal** panel: open / focus / hide (**desktop only**) |
| `` Ctrl+Shift+` `` | New terminal |
| `F2` / `Del` in the file tree | Rename / delete |

### Writing

| Keys | Action |
|---|---|
| `/` | Slash (insert) menu |
| `Ctrl+B` / `Ctrl+I` | Bold / italic |
| `Ctrl+Shift+X` | Strikethrough |
| `Ctrl+K` | Insert link |
| `Ctrl+1` … `Ctrl+6` | Heading 1 … 6 |
| `Ctrl+Enter` | Toggle checkbox |
| `Tab` / `Shift+Tab` | Indent / outdent list item |
| `Ctrl+Shift+V` | Paste exactly as copied (plain text, trailing spaces kept) |

### Git

| Keys | Action |
|---|---|
| `Ctrl+Shift+G` | Git panel (stage, commit, push, branches, history) |
| `Ctrl+Enter` | Commit (in the message box) |
| `Alt+F5` / `Shift+Alt+F5` | Next / previous change in this file |
| `Esc` | Close the change peek |

### Terminal (when it has focus)

| Keys | Action |
|---|---|
| `Ctrl+Shift+C` / `Ctrl+Shift+V` | Copy / paste (Windows also: `Ctrl+C` with a selection, `Ctrl+V`) |
| `Ctrl+F` | Find in the terminal output |
| `Ctrl+click` | Open a link or a file path |
| Other `Ctrl` keys | **Go to the shell** (`Ctrl+W`, `Ctrl+E`, `Ctrl+R`…). Still the app's: `` Ctrl+` ``, `Ctrl+Shift+P`, `Ctrl+P`, `Ctrl+S`, `Ctrl+,`, `Ctrl+Tab`, zoom |

### Code

| Keys | Action |
|---|---|
| `Shift+Alt+F` | **Format document** |
| `Ctrl+Alt+F` | Format selection / code block at cursor |
| `Ctrl+/` | Toggle line comment |
| `Ctrl+D` | Add selection to next match |
| `Alt+↑` / `Alt+↓` | Move line up / down |
| `Shift+Alt+↓` | Duplicate line |
| `Ctrl+Shift+[` / `Ctrl+Shift+]` | Fold / unfold at cursor |
| `Ctrl+Alt+[` / `Ctrl+Alt+]` | Fold all / unfold all |
| `F12` / `Ctrl+click` | **Go to definition** (code files) |
| `Shift+F12` | **Find usages** (Find in files, whole word) |
| `Alt+←` / `Alt+→` (macOS `Cmd+[` / `Cmd+]`) | Back / forward to where you were (e.g. after a jump) |

---

## Search query syntax

**Plain text is searched literally**, so pasted commands just work. Operators, filters and quick open prefixes:
see [Find in files](docs/USER-GUIDE.md#find-in-files) and [Quick open prefixes](docs/USER-GUIDE.md#quick-open-prefixes) in the guide.

---

## Develop

| Command | Does |
|---|---|
| `npm run build` | Renderer (Vite) + Electron/server entries (esbuild) |
| `npm run electron -- <folder>` | Desktop app from the build |
| `npm run dev:app -- <folder>` | Desktop app with hot reload: edits to the renderer reload the window, edits to main/preload restart the app. Own profile (`.tmp/dev/userData`), so an installed One keeps running. Run `npm run build` once first; see `docs/llm/06-setup-and-debugging.md` for the limits (PDF viewer, no state kept) |
| `npm run serve -- <folder ...> --open` | Browser mode (only these folders and folders inside them) |
| `npm run package:win` / `package:linux` / `package:mac` | Ready-to-run build + zip in `release/` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run analyze` | What is in the startup JS bundle |

### Tests

| Command | Covers |
|---|---|
| `npx vitest run` | Unit tests |
| `npx playwright test` | Browser E2E (real server per worker) |
| `npm run test:electron` | Real Electron app under Xvfb |

On WSL start Xvfb first: `~/.local/xvfb/start-xvfb.sh :99`.

---

## Architecture

```
 ┌──────────────── renderer (Preact + signals, one codebase) ────────────────┐
 │  shell: layout · tree · tabs · settings      editor (CodeMirror, lazy)    │
 │  search · knowledge · format (workers)       preview (markdown-it, lazy)  │
 │                    platform/: picks the transport ↓                        │
 └───────────────┬───────────────────────────────────────┬───────────────────┘
       Electron IPC (preload bridge)            HTTP RPC + SSE (token)
 ┌───────────────┴──────────────┐         ┌──────────────┴─────────────────┐
 │ src/main  (Electron main)    │         │ src/server  (browser mode)     │
 │ windows.ts: one per folder   │         │ 127.0.0.1 only, Host-checked   │
 │ app:// protocol + code cache │         │ no terminal (ENOTSUP)          │
 │ terminal: node-pty (ConPTY)  │         │ one window                     │
 │ window-backend.ts per window │         │                                │
 └───────────────┬──────────────┘         └──────────────┬─────────────────┘
                 └──────────── src/backend ──────────────┘
          Workspace: tree index · atomic saves · encodings · watcher → events
```

- **Paths** crossing the boundary are workspace-relative POSIX (`notes/a.md`).
- **Desktop: one window per folder.** `src/main/windows.ts` routes each launch to a window. Each window has its own
  `BackendService`, reached only through the `WindowBackend` seam (`src/main/window-backend.ts`), so it can later move
  into its own process.
- **Heavy parts load lazily** (highlighter, formatter, math, diagrams), so startup stays fast.
- **Contributor rules and extension points:** [`LLM-INSTRUCTIONS.md`](LLM-INSTRUCTIONS.md) (entry point) → [`docs/llm/00-START-HERE.md`](docs/llm/00-START-HERE.md); full reference: [`docs/llm/09-reference.md`](docs/llm/09-reference.md).

---

## Where things are stored

| Data | Location |
|---|---|
| **Settings**, recent folders, sessions, window state | `%APPDATA%\sec-edit` (Windows) · `~/.config/sec-edit` (Linux) · `~/Library/Application Support/sec-edit` (macOS) |
| **Your notes** | Only in the folders you open |

Pasted images are saved into your folder (default: `attachments/`). Nothing else is written there.

---

## Licence

**GPL-3.0-or-later.** See [`LICENSE`](LICENSE).
