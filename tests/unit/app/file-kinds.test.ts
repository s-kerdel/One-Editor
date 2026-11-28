// The file-type icon table is one compact string in app/icons.tsx. This is the table it replaced (frozen from
// the last commit that had it as object literals): every extension and special name must look up the same.
import { describe, it, expect } from 'vitest';
import { fileKind } from '../../../src/renderer/app/icons';

const OLD_BY_EXT: Record<string, { icon: string; color: string; badge?: string }> = {
  ".md": {"icon": "fileText", "color": "var(--ft-blue)"},
  ".markdown": {"icon": "fileText", "color": "var(--ft-blue)"},
  ".mdx": {"icon": "fileText", "color": "var(--ft-blue)"},
  ".txt": {"icon": "fileText", "color": "var(--ft-gray)"},
  ".ts": {"icon": "file", "color": "var(--ft-blue)", "badge": "TS"},
  ".tsx": {"icon": "file", "color": "var(--ft-blue)", "badge": "TS"},
  ".mts": {"icon": "file", "color": "var(--ft-blue)", "badge": "TS"},
  ".js": {"icon": "file", "color": "var(--ft-yellow)", "badge": "JS"},
  ".mjs": {"icon": "file", "color": "var(--ft-yellow)", "badge": "JS"},
  ".cjs": {"icon": "file", "color": "var(--ft-yellow)", "badge": "JS"},
  ".jsx": {"icon": "file", "color": "var(--ft-yellow)", "badge": "JS"},
  ".php": {"icon": "file", "color": "var(--ft-purple)", "badge": "PHP"},
  ".py": {"icon": "file", "color": "var(--ft-blue)", "badge": "PY"},
  ".go": {"icon": "file", "color": "var(--ft-teal)", "badge": "GO"},
  ".rs": {"icon": "file", "color": "var(--ft-orange)", "badge": "RS"},
  ".java": {"icon": "file", "color": "var(--ft-red)", "badge": "J"},
  ".cs": {"icon": "file", "color": "var(--ft-purple)", "badge": "C#"},
  ".c": {"icon": "file", "color": "var(--ft-blue)", "badge": "C"},
  ".h": {"icon": "file", "color": "var(--ft-purple)", "badge": "H"},
  ".cpp": {"icon": "file", "color": "var(--ft-blue)", "badge": "C+"},
  ".rb": {"icon": "file", "color": "var(--ft-red)", "badge": "RB"},
  ".json": {"icon": "braces", "color": "var(--ft-yellow)"},
  ".jsonc": {"icon": "braces", "color": "var(--ft-yellow)"},
  ".yaml": {"icon": "file", "color": "var(--ft-red)", "badge": "YML"},
  ".yml": {"icon": "file", "color": "var(--ft-red)", "badge": "YML"},
  ".toml": {"icon": "file", "color": "var(--ft-gray)", "badge": "TOML"},
  ".ini": {"icon": "file", "color": "var(--ft-gray)", "badge": "INI"},
  ".env": {"icon": "lock", "color": "var(--ft-yellow)"},
  ".css": {"icon": "hash", "color": "var(--ft-blue)"},
  ".scss": {"icon": "hash", "color": "var(--ft-purple)"},
  ".less": {"icon": "hash", "color": "var(--ft-blue)"},
  ".html": {"icon": "code", "color": "var(--ft-orange)"},
  ".htm": {"icon": "code", "color": "var(--ft-orange)"},
  ".xml": {"icon": "code", "color": "var(--ft-orange)"},
  ".vue": {"icon": "code", "color": "var(--ft-green)"},
  ".svelte": {"icon": "code", "color": "var(--ft-orange)"},
  ".sql": {"icon": "database", "color": "var(--ft-teal)"},
  ".sh": {"icon": "terminal", "color": "var(--ft-green)"},
  ".bash": {"icon": "terminal", "color": "var(--ft-green)"},
  ".zsh": {"icon": "terminal", "color": "var(--ft-green)"},
  ".ps1": {"icon": "terminal", "color": "var(--ft-blue)"},
  ".bat": {"icon": "terminal", "color": "var(--ft-gray)"},
  ".cmd": {"icon": "terminal", "color": "var(--ft-gray)"},
  ".png": {"icon": "image", "color": "var(--ft-green)"},
  ".jpg": {"icon": "image", "color": "var(--ft-green)"},
  ".jpeg": {"icon": "image", "color": "var(--ft-green)"},
  ".gif": {"icon": "image", "color": "var(--ft-green)"},
  ".svg": {"icon": "image", "color": "var(--ft-orange)"},
  ".webp": {"icon": "image", "color": "var(--ft-green)"},
  ".avif": {"icon": "image", "color": "var(--ft-green)"},
  ".ico": {"icon": "image", "color": "var(--ft-green)"},
  ".bmp": {"icon": "image", "color": "var(--ft-green)"},
  ".pdf": {"icon": "fileText", "color": "var(--ft-red)"},
  ".log": {"icon": "fileText", "color": "var(--ft-gray)"},
  ".csv": {"icon": "database", "color": "var(--ft-green)"},
  ".lock": {"icon": "lock", "color": "var(--ft-gray)"},
};

const OLD_BY_NAME: Record<string, { icon: string; color: string; badge?: string }> = {
  dockerfile: { icon: 'file', color: 'var(--ft-blue)', badge: 'DK' },
  makefile: { icon: 'terminal', color: 'var(--ft-orange)' },
  '.gitignore': { icon: 'file', color: 'var(--ft-orange)', badge: 'GIT' },
  'package.json': { icon: 'braces', color: 'var(--ft-green)' },
  license: { icon: 'fileText', color: 'var(--ft-yellow)' },
};

const FALLBACK = { icon: 'file', color: 'var(--ft-gray)' };

describe('file-type icons', () => {
  it('has all 56 old extensions', () => {
    expect(Object.keys(OLD_BY_EXT)).toHaveLength(56);
  });

  it.each(Object.entries(OLD_BY_EXT))('%s looks up as before', (ext, kind) => {
    // toStrictEqual: an entry without a badge has no badge key at all, as before.
    expect(fileKind(`dir/some file${ext}`)).toStrictEqual(kind);
    expect(fileKind(`x${ext.toUpperCase()}`)).toStrictEqual(kind);
  });

  it.each(Object.entries(OLD_BY_NAME))('the name %s looks up as before', (name, kind) => {
    expect(fileKind(`dir/${name}`)).toStrictEqual(kind);
    expect(fileKind(name.toUpperCase())).toStrictEqual(kind);
  });

  it('falls back to the generic file for anything else', () => {
    for (const p of ['a.unknown', 'noext', '.env', '.lock', 'a.', 'a.constructor', 'a.toString', 'a.md.bak', 'a.tsx2', 'a.__proto__']) expect(fileKind(p), p).toStrictEqual(FALLBACK);
  });
});
