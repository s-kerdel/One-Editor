// Scratch tabs: memory-only documents (+ button / Mod-Alt-n), Save = Save As, a question before text is dropped.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './harness';
import { content } from './editor-helpers';

const tab = (page: Page, name: string) => page.locator('.se-tab', { hasText: name });
const dialog = (page: Page) => page.locator('.se-dialog');
const dialogBtn = (page: Page, label: string) => dialog(page).locator('.se-btn', { hasText: label });
const treeFiles = (page: Page) => page.evaluate(() => [...((window as any).__secEdit.files.value as string[])].sort());

/** Every file in the workspace copy on disk (relative POSIX paths). */
async function diskFiles(root: string): Promise<string[]> {
  const all = await fsp.readdir(root, { recursive: true, withFileTypes: true });
  return all
    .filter((e) => e.isFile())
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

async function typeInEditor(page: Page, text: string) {
  await page.locator('.cm-content').click();
  await page.keyboard.type(text);
}

test('+ and Mod-Alt-n make memory-only Markdown tabs; closing asks only when there is text', async ({ page, ws }) => {
  await ws.open(page);
  const diskBefore = await diskFiles(ws.root);
  const treeBefore = await treeFiles(page);

  // + button: an active, empty Markdown tab that takes typing.
  await page.locator('.se-tab-new').click();
  await expect(tab(page, 'untitled-1.md')).toHaveClass(/active/);
  await expect(page.locator('.se-tab.active')).toHaveAttribute('data-path', '::scratch:/untitled-1.md');
  await expect(page.getByTestId('language')).toHaveText('Markdown');
  await typeInEditor(page, 'scratch one text');
  await expect.poll(() => content(page)).toBe('scratch one text');
  await expect(tab(page, 'untitled-1.md')).toHaveClass(/dirty/);

  // Shortcut: a second one, numbered on.
  await page.keyboard.press('ControlOrMeta+Alt+n');
  await expect(tab(page, 'untitled-2.md')).toHaveClass(/active/);
  await expect.poll(() => content(page)).toBe('');

  // Nothing in the tree, nothing on disk.
  await expect(page.locator('.se-tree-row', { hasText: 'untitled-' })).toHaveCount(0);
  expect(await treeFiles(page)).toEqual(treeBefore);

  // Empty scratch: closes without a question.
  await tab(page, 'untitled-2.md').locator('.se-tab-close').click();
  await expect(tab(page, 'untitled-2.md')).toHaveCount(0);
  await expect(dialog(page)).toHaveCount(0);

  // Scratch with text: Save / Don't save / Cancel. Cancel keeps it (and its text).
  await expect(tab(page, 'untitled-1.md')).toHaveClass(/active/);
  await tab(page, 'untitled-1.md').locator('.se-tab-close').click();
  await expect(dialog(page)).toContainText('Save untitled-1.md?');
  await expect(dialog(page).locator('.se-btn')).toHaveText(['Cancel', 'Don’t save', 'Save…']);
  await dialogBtn(page, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(tab(page, 'untitled-1.md')).toHaveCount(1);
  expect(await content(page)).toBe('scratch one text');

  // Don't save: the tab goes, no file was ever written.
  await tab(page, 'untitled-1.md').locator('.se-tab-close').click();
  await dialogBtn(page, 'Don’t save').click();
  await expect(tab(page, 'untitled-1.md')).toHaveCount(0);
  expect(await treeFiles(page)).toEqual(treeBefore);
  expect(await diskFiles(ws.root)).toEqual(diskBefore);
});

test('language picker works on a scratch tab; Ctrl+S asks a name and makes it a real file', async ({ page, ws }) => {
  await ws.open(page);
  await page.locator('.se-tab-new').click();
  await expect(tab(page, 'untitled-1.md')).toHaveClass(/active/);

  // Language switch through the status bar picker.
  const lang = page.getByTestId('language');
  await expect(lang).toHaveText('Markdown');
  await lang.click();
  await expect(page.getByTestId('picker')).toBeVisible();
  await page.keyboard.type('json');
  await page.keyboard.press('Enter');
  await expect(lang).toHaveText('JSON');
  // The tab name follows the language: untitled-1.md -> untitled-1.json.
  await expect(tab(page, 'untitled-1.json')).toHaveClass(/active/);
  await expect(tab(page, 'untitled-1.md')).toHaveCount(0);

  await typeInEditor(page, '{"scratch": true}');
  await expect(tab(page, 'untitled-1.json')).toHaveClass(/dirty/);

  // Ctrl+S = Save As: a name prompt (inside the folder), not a silent write.
  await page.keyboard.press('ControlOrMeta+s');
  await expect(dialog(page)).toContainText('Save untitled-1.json as');
  const input = dialog(page).locator('input');
  await expect(input).toHaveValue(/\.json$/); // the chosen language gives the suggested extension
  await input.fill('notes/scratch-saved.json');
  await dialogBtn(page, 'Save').click();

  // Now a normal file: on disk, named in the tab, a row in the tree.
  await expect.poll(() => ws.read('notes/scratch-saved.json').catch(() => null)).toContain('"scratch": true');
  await expect(tab(page, 'scratch-saved.json')).toHaveClass(/active/);
  await expect(page.locator('.se-tab.active')).toHaveAttribute('data-path', 'notes/scratch-saved.json');
  await expect(tab(page, 'untitled-1.json')).toHaveCount(0);
  await expect(page.locator('.se-tree-row', { hasText: 'scratch-saved.json' })).toBeVisible();
  await expect(tab(page, 'scratch-saved.json')).not.toHaveClass(/dirty/);
});

test('a scratch tab with text is not kept across a reload', async ({ page, ws }) => {
  await ws.open(page);
  const diskBefore = await diskFiles(ws.root);
  await page.locator('.se-tab-new').click();
  await expect(tab(page, 'untitled-1.md')).toHaveClass(/active/);
  await typeInEditor(page, 'gone after reload');
  await expect(tab(page, 'untitled-1.md')).toHaveClass(/dirty/);

  // Browser mode: only the browser's own "leave site?" question. Accept it.
  page.once('dialog', (d) => void d.accept());
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { state: 'attached' });

  await expect(page.locator('.se-tab', { hasText: 'untitled-' })).toHaveCount(0);
  await expect(page.locator('.se-tab[data-path^="::scratch:"]')).toHaveCount(0);
  expect(await diskFiles(ws.root)).toEqual(diskBefore);
});

test('Save As: spaces around a path segment are trimmed and another extension drops the language choice; a new [[link]] in a scratch tab lands at the root', async ({ page, ws }) => {
  await ws.open(page);
  await page.locator('.se-tab-new').click();
  const lang = page.getByTestId('language');
  await lang.click();
  await expect(page.getByTestId('picker')).toBeVisible();
  await page.keyboard.type('json');
  await page.keyboard.press('Enter');
  await expect(lang).toHaveText('JSON');
  await typeInEditor(page, 'plain words');

  // Following a link to a note that does not exist: created in the folder root, never under the tab's id.
  await page.waitForFunction(() => !!(window as any).__secEdit.openLink);
  await page.evaluate(() => (window as any).__secEdit.openLink('[[Scratch Linked]]', '::scratch:/untitled-1.json'));
  await expect(page.locator('.se-toast', { hasText: 'Created Scratch Linked.md' })).toBeVisible();
  expect((await diskFiles(ws.root)).filter((f) => f.includes('scratch:') || f.endsWith('Scratch Linked.md'))).toEqual(['Scratch Linked.md']);
  expect(fs.existsSync(path.join(ws.root, '::scratch:'))).toBe(false);

  await tab(page, 'untitled-1.json').click();
  await page.keyboard.press('ControlOrMeta+s');
  await dialog(page).locator('input').fill(' notes / scratch-out.md ');
  await dialogBtn(page, 'Save').click();
  await expect.poll(() => ws.read('notes/scratch-out.md').catch(() => null)).toContain('plain words');
  await expect(page.locator('.se-tab.active')).toHaveAttribute('data-path', 'notes/scratch-out.md');
  // Saved as .md: Markdown again, not the JSON picked for the scratch tab (that choice would persist with the session).
  await expect(lang).toHaveText('Markdown');
  await expect(tab(page, 'scratch-out.md')).not.toHaveClass(/dirty/);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { state: 'attached' });
  await expect(page.locator('.se-tab.active')).toHaveAttribute('data-path', 'notes/scratch-out.md');
  await expect(lang).toHaveText('Markdown');
});

test('right-click on + asks for the file type (extension picker, like "New note"): a memory-only tab of that type', async ({ page, ws }) => {
  await ws.open(page);
  const diskBefore = await diskFiles(ws.root);
  const picker = page.getByTestId('picker');

  // Left-click is unchanged: Markdown, no question.
  await page.locator('.se-tab-new').click();
  await expect(tab(page, 'untitled-1.md')).toHaveClass(/active/);
  await expect(picker).toHaveCount(0);

  // Right-click: the picker, hanging off the +; Escape closes it and makes nothing.
  await page.locator('.se-tab-new').click({ button: 'right' });
  await expect(picker).toBeVisible();
  await expect(picker).toHaveAttribute('aria-label', 'New scratch tab');
  await expect(picker.locator('.se-picker-item', { hasText: '.md' })).toHaveCount(0); // notes: the plain +
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(page.locator('.se-tab[data-path^="::scratch:"]')).toHaveCount(1);

  // Pick a type by typing: a JSON scratch tab, highlighted as JSON, nothing in the tree or on disk.
  await page.locator('.se-tab-new').click({ button: 'right' });
  await expect(picker.locator('input')).toBeFocused(); // the chunk loads on demand: type only once it is up
  await page.keyboard.type('json');
  await page.keyboard.press('Enter');
  await expect(tab(page, 'untitled-2.json')).toHaveClass(/active/);
  await expect(page.locator('.se-tab.active')).toHaveAttribute('data-path', '::scratch:/untitled-2.json');
  await expect(page.getByTestId('language')).toHaveText('JSON');
  await typeInEditor(page, '{"a": "x\\ny"}');
  await expect.poll(() => content(page)).toBe('{"a": "x\\ny"}');
  await expect(page.locator('.se-tree-row', { hasText: 'untitled-' })).toHaveCount(0);
  expect(await diskFiles(ws.root)).toEqual(diskBefore);

  // Save As suggests the same type and keeps it when none is typed.
  await page.keyboard.press('ControlOrMeta+s');
  await expect(dialog(page).locator('input')).toHaveValue(/^untitled-\d+\.json$/);
  await dialog(page).locator('input').fill('notes/typed');
  await dialogBtn(page, 'Save').click();
  await expect.poll(() => ws.read('notes/typed.json').catch(() => null)).toContain('"a"');
});
