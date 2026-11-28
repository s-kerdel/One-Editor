// Inline SVG icons (stroke = currentColor, so they follow the theme). No emoji, no icon font, no requests.
import type { JSX } from 'preact';
import { signal } from '@preact/signals';
import { extname, basename } from '@shared/paths';

type P = { size?: number; class?: string; title?: string };

const BOX = 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z';
const PATHS: Record<string, string> = {
  files: 'M15 2H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V6z|M15 2v4h4|M3 7v12a2 2 0 0 0 2 2h9',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|M20 20l-4-4',
  settings:
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z|M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  folder: 'M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z',
  folderOpen: 'm6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5c0-1.1.9-2 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z|M14 3v5h5',
  fileText: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z|M14 3v5h5|M9 13h6|M9 17h4',
  filePlus: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z|M14 3v5h5|M12 11v6|M9 14h6',
  folderPlus: 'M12 10v6|M9 13h6|M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
  chevronRight: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  collapse: 'M7 20l5-5 5 5|M7 4l5 5 5-5',
  close: 'M6 6l12 12|M18 6 6 18',
  plus: 'M12 5v14|M5 12h14',
  code: 'm16 18 6-6-6-6|m8 6-6 6 6 6',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M12 2v2|M12 20v2|m4.93 4.93 1.41 1.41|m17.66 17.66 1.41 1.41|M2 12h2|M20 12h2|m6.34 17.66-1.41 1.41|m19.07 4.93-1.41 1.41',
  moon: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z',
  sidebar: `${BOX}|M9 3v18`,
  filter: 'M22 3H2l8 9.46V19l4 2v-8.54z',
  image: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z|M9 9a1.5 1.5 0 1 0 0-.01|m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21',
  braces: 'M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1|M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1',
  database: 'M12 3c4.97 0 9 1.34 9 3s-4.03 3-9 3-9-1.34-9-3 4.03-3 9-3z|M3 6v12c0 1.66 4 3 9 3s9-1.34 9-3V6|M3 12c0 1.66 4 3 9 3s9-1.34 9-3',
  terminal: 'm4 17 6-6-6-6|M12 19h8',
  hash: 'M9.5 3 7 21|M17 3l-2.5 18|M4 8.5h17|M3 15.5h17',
  lock: 'M5 11h14v10H5z|M8 11V7a4 4 0 0 1 8 0v4',
  // zen mode toggle (shelf foot, classic icon bar, zen strips): four corners = the screen
  zen: 'M3 8V3h5|M16 3h5v5|M21 16v5h-5|M8 21H3v-5',
  bookmark: 'm19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z', // Bookmarks panel (pill / icon bar)
  // go back (start of the status bar, nav/buttons.tsx; forward draws it mirrored, app.css)
  arrowLeft: 'M19 12H5|m12 19-7-7 7-7',
};

export type IconName = keyof typeof PATHS;

// Bumped by addIcons(): an <Icon> drawn before its path arrived reads it, so it redraws then.
const registered = signal(0);
let packLoaded = false;
let packRequested = false;

/** Icons only used by lazily loaded UI (menus, settings, welcome) are registered by those chunks,
 *  so their path data stays out of the startup bundle (e.g. `globe`: editor menu; `history`: Popups, Settings, Welcome).
 *  `pack`: the shell's lazy icon pack (./icon-pack) — from then on unknown names draw the generic file icon. */
export function addIcons(paths: Record<string, string>, pack = false): void {
  Object.assign(PATHS, paths);
  if (pack) packLoaded = packRequested = true;
  registered.value++;
}

export function Icon({ name, size = 16, class: cls, title }: P & { name: IconName | string }): JSX.Element {
  let d = PATHS[name];
  if (d === undefined) {
    // Not registered yet: same-size empty box until the icon pack (or the chunk that owns the name) adds it.
    registered.value;
    if (!packRequested) (packRequested = true), import('./icon-pack').catch(() => (packRequested = false));
    d = packLoaded ? PATHS.file : '';
  }
  return (
    <svg class={`se-icon${cls ? ` ${cls}` : ''}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden={title ? undefined : 'true'}>
      {title && <title>{title}</title>}
      {d &&
        d.split('|').map((p) => (
          <path d={p} />
        ))}
    </svg>
  );
}

export const hasIcon = (name: string) => name in PATHS;

/**
 * Renders a SidebarPanel.icon: a shell icon name ("search", "outline", "link"), raw SVG markup from
 * another module, or as a last resort a short text glyph.
 */
export function PanelIcon({ icon, size = 20 }: { icon: string; size?: number }) {
  if (hasIcon(icon)) return <Icon name={icon} size={size} />;
  if (icon.trim().startsWith('<svg')) {
    const sized = icon.replace(/\swidth="\d+"/, ` width="${size}"`).replace(/\sheight="\d+"/, ` height="${size}"`);
    return <span class="se-icon-raw" dangerouslySetInnerHTML={{ __html: sized }} />;
  }
  registered.value; // a name a lazy chunk registers later: redraw as an icon then
  return <span class="se-icon-text">{icon.slice(0, 2)}</span>;
}

// ---- file-type icons ------------------------------------------------------------------------

interface FileKind {
  icon: IconName;
  color: string; // CSS color (var) for the glyph
  badge?: string; // tiny label drawn instead of the generic glyph
}

const C = {
  blue: 'var(--ft-blue)',
  yellow: 'var(--ft-yellow)',
  purple: 'var(--ft-purple)',
  green: 'var(--ft-green)',
  orange: 'var(--ft-orange)',
  red: 'var(--ft-red)',
  teal: 'var(--ft-teal)',
  gray: 'var(--ft-gray)',
};

// One string instead of 56 object literals (startup bytes): "exts|icon|color|badge" rows, `;` between rows.
// tests/unit/app/file-kinds.test.ts pins every lookup against the table this replaced.
const BY_EXT: Record<string, FileKind> = {};
for (const row of 'md markdown mdx|fileText|blue;txt log|fileText|gray;ts tsx mts|file|blue|TS;js mjs cjs jsx|file|yellow|JS;php|file|purple|PHP;py|file|blue|PY;go|file|teal|GO;rs|file|orange|RS;java|file|red|J;cs|file|purple|C#;c|file|blue|C;h|file|purple|H;cpp|file|blue|C+;rb|file|red|RB;json jsonc|braces|yellow;yaml yml|file|red|YML;toml|file|gray|TOML;ini|file|gray|INI;env|lock|yellow;css less|hash|blue;scss|hash|purple;html htm xml svelte|code|orange;vue|code|green;sql|database|teal;sh bash zsh|terminal|green;ps1|terminal|blue;bat cmd|terminal|gray;png jpg jpeg gif webp avif ico bmp|image|green;svg|image|orange;pdf|fileText|red;csv|database|green;lock|lock|gray'.split(
  ';',
)) {
  const [exts, icon, color, badge] = row.split('|');
  const kind: FileKind = { icon, color: C[color as keyof typeof C] };
  if (badge) kind.badge = badge;
  for (const e of exts.split(' ')) BY_EXT['.' + e] = kind;
}

const BY_NAME: Record<string, FileKind> = {
  dockerfile: { icon: 'file', color: C.blue, badge: 'DK' },
  makefile: { icon: 'terminal', color: C.orange },
  '.gitignore': { icon: 'file', color: C.orange, badge: 'GIT' },
  'package.json': { icon: 'braces', color: C.green },
  license: { icon: 'fileText', color: C.yellow },
};

export function fileKind(path: string): FileKind {
  const name = basename(path).toLowerCase();
  return BY_NAME[name] ?? BY_EXT[extname(path)] ?? { icon: 'file', color: C.gray };
}

export function FileIcon({ path, size = 16 }: { path: string; size?: number }) {
  const k = fileKind(path);
  if (k.badge) {
    return (
      <span class="se-ficon se-ficon-badge" style={{ color: k.color, width: `${size}px`, height: `${size}px` }} aria-hidden="true">
        <span style={{ fontSize: k.badge.length > 2 ? '6.5px' : '8px' }}>{k.badge}</span>
      </span>
    );
  }
  return (
    <span class="se-ficon" style={{ color: k.color }} aria-hidden="true">
      <Icon name={k.icon} size={size} />
    </span>
  );
}

export function FolderIcon({ open, size = 16 }: { open: boolean; size?: number }) {
  return (
    <span class="se-ficon se-ficon-folder" aria-hidden="true">
      <Icon name={open ? 'folderOpen' : 'folder'} size={size} />
    </span>
  );
}

export const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.avif', '.ico', '.bmp']);
export const isImagePath = (p: string) => IMAGE_EXTS.has(extname(p));
