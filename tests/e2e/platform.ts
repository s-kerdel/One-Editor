// What the specs need to know about the machine they run on. Chords: press `ControlOrMeta+…` (Playwright: Control on
// Linux / Windows, Cmd on a Mac), never `Control+…`, unless the key really is Ctrl on a Mac too (Ctrl+` · Ctrl+Tab ·
// Ctrl+F7 · keys meant for a shell).
import fs from 'node:fs';
import path from 'node:path';

export const isMac = process.platform === 'darwin';

export const BACK = isMac ? 'Meta+[' : 'Alt+ArrowLeft';
export const FORWARD = isMac ? 'Meta+]' : 'Alt+ArrowRight';
/** Those two as the app shows them. */
export const BACK_LABEL = isMac ? '⌘[' : 'Alt+←';
export const FORWARD_LABEL = isMac ? '⌘]' : 'Alt+→';
export const REDO = isMac ? 'Meta+Shift+z' : 'Control+y';

const GLYPH: Record<string, string> = { Ctrl: '⌘', Alt: '⌥', Shift: '⇧' };
/** A shortcut as the app shows it (prettyKey): "Ctrl+Alt+Z", on a Mac "⌘⌥Z". */
export const keyLabel = (keys: string) => (isMac ? keys.split('+').map((k) => GLYPH[k] ?? k).join('') : keys);
/** The same inside a regular expression. */
export const keyPattern = (keys: string) => keyLabel(keys).replace(/[+\\[\]]/g, '\\$&');

/** The disk takes `Note.md` and `note.md` for one file (macOS, Windows): tests that need both only run on Linux. */
export const FOLDS_CASE = process.platform !== 'linux';

/** What the app calls the bin an AI app's delete goes to (mcp/protocol.ts binWord). */
export const BIN = isMac ? 'Trash' : 'Recycle Bin';

/** The file a terminal's bash reads: macOS starts a login shell. */
export const BASH_RC = isMac ? '.bash_profile' : '.bashrc';

/** Deletes of this worker go to a folder of their own in .tmp (never the user's Trash), gone when the worker ends. */
export function privateTrash(): void {
  if (process.env.SEC_EDIT_TRASH_DIR) return;
  const dir = (process.env.SEC_EDIT_TRASH_DIR = fs.mkdtempSync(path.resolve('.tmp/e2e-trash-')));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
}
