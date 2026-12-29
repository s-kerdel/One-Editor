// No folder open: the start screen, a new file to save anywhere; a note alone shows its pictures; a picture alone.
import fsp from 'node:fs/promises';
import { test, expect, path } from './fixture';
import { isMac } from '../platform';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8"/>';

test('empty start: the start screen, no tab; New file, type, then save where the dialog says', async ({ el }) => {
  const target = path.join(el.tmp, 'saved.md');
  const { page } = await el.launch([], { env: { SEC_EDIT_TEST_SAVE_PATH: target } });
  await expect(page.getByTestId('welcome')).toBeVisible();
  await expect(page.locator('.se-tab')).toHaveCount(0);
  await page.getByTestId('new-file').click();
  await expect(page.locator('.se-tab.active')).toContainText('untitled');
  await page.locator('.cm-content').click();
  await page.keyboard.type('hello from nowhere');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => fsp.readFile(target, 'utf8').catch(() => null)).toBe('hello from nowhere');
  await expect(page.locator('.se-tab.active')).toContainText('saved.md');
});

test('macOS File → Open Recent: below New Window; the start-screen window opens the folder, a listed one switches it', async ({ el }) => {
  test.skip(!isMac, 'only macOS has a menu bar');
  const other = path.join(el.tmp, 'other');
  await fsp.mkdir(other);
  await fsp.mkdir(el.userData, { recursive: true });
  await fsp.writeFile(path.join(el.userData, 'recent.json'), JSON.stringify([el.ws, other]));
  const { app, page } = await el.launch([]);
  /** The entries, or a click on one (as the menu does it: with the window in front). */
  const recent = (pick?: string) =>
    app.evaluate(({ Menu, BrowserWindow }, name) => {
      const file = Menu.getApplicationMenu()!.items.find((i) => i.label === 'File')!.submenu!.items;
      const at = file.findIndex((i) => i.label === 'Open Recent');
      const items = file[at].submenu!.items;
      if (name) items.find((i) => i.label.endsWith(name))!.click({ shiftKey: false } as never, BrowserWindow.getAllWindows()[0], undefined as never);
      return { above: file[at - 1].label, enabled: file[at].enabled, names: items.map((i) => i.label.split('/').pop()) };
    }, pick);
  await expect.poll(recent.bind(null, undefined)).toEqual({ above: 'New Window', enabled: true, names: ['workspace', 'other'] });
  await recent('/workspace');
  await expect(page.getByTestId('workspace-name')).toHaveText('workspace');
  await recent('/other');
  await expect(page.getByTestId('workspace-name')).toHaveText('other');
  await expect.poll(async () => (await recent()).names).toEqual(['other', 'workspace']); // newest first
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
});

test('a note on its own shows the picture beside it; its tab is the only one', async ({ el }) => {
  const dir = path.join(el.tmp, 'loose');
  await fsp.mkdir(dir);
  await fsp.writeFile(path.join(dir, 'pic.svg'), SVG);
  await fsp.writeFile(path.join(dir, 'n.md'), 'text\n\n![pic](pic.svg)\n');
  const { page } = await el.launch([path.join(dir, 'n.md')]);
  await expect(page.locator('.se-tab')).toHaveCount(1);
  await expect.poll(() => page.locator('.se-image img').evaluate((i: HTMLImageElement) => i.naturalWidth).catch(() => 0)).toBe(12);
});

test('a picture on its own opens without a folder', async ({ el }) => {
  const file = path.join(el.tmp, 'dot.png');
  await fsp.writeFile(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const { page } = await el.launch([file]);
  await expect.poll(() => page.locator('.se-viewer-img').evaluate((i: HTMLImageElement) => i.naturalWidth).catch(() => 0)).toBe(1);
  expect(await page.evaluate(() => (window as any).__secEdit.workspace.value)).toBeNull();
});
