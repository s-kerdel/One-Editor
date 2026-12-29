// No folder open: a blank tab to type in and save anywhere; a note alone shows its pictures; a picture alone.
import fsp from 'node:fs/promises';
import { test, expect, path } from './fixture';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8"/>';

test('empty start: type, then Ctrl+S saves where the dialog says', async ({ el }) => {
  const target = path.join(el.tmp, 'saved.md');
  const { page } = await el.launch([], { env: { SEC_EDIT_TEST_SAVE_PATH: target } });
  await expect(page.locator('.se-tab.active')).toContainText('untitled');
  await page.keyboard.type('hello from nowhere');
  await page.keyboard.press('Control+s');
  await expect.poll(() => fsp.readFile(target, 'utf8').catch(() => null)).toBe('hello from nowhere');
  await expect(page.locator('.se-tab.active')).toContainText('saved.md');
});

test('a note on its own shows the picture beside it; the blank tab is not left behind', async ({ el }) => {
  const dir = path.join(el.tmp, 'loose');
  await fsp.mkdir(dir);
  await fsp.writeFile(path.join(dir, 'pic.svg'), SVG);
  await fsp.writeFile(path.join(dir, 'n.md'), 'text\n\n![pic](pic.svg)\n');
  const { page } = await el.launch([path.join(dir, 'n.md')]);
  await expect(page.locator('.se-tab')).toHaveCount(1);
  await expect.poll(() => page.locator('.cm-content img').first().evaluate((i: HTMLImageElement) => i.naturalWidth).catch(() => 0)).toBe(12);
});

test('a picture on its own opens without a folder', async ({ el }) => {
  const file = path.join(el.tmp, 'dot.png');
  await fsp.writeFile(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const { page } = await el.launch([file]);
  await expect.poll(() => page.locator('.se-viewer-img').evaluate((i: HTMLImageElement) => i.naturalWidth).catch(() => 0)).toBe(1);
  expect(await page.evaluate(() => (window as any).__secEdit.workspace.value)).toBeNull();
});
