// Add a cursor above / below: the standard chord, and on Linux the one a desktop does not take.
import { test, expect } from './harness';

test('cursor below with both chords', async ({ page, ws }) => {
  await ws.write('cur.txt', 'aa\nbb\ncc\n');
  await ws.open(page);
  await page.locator('.se-tree-row[data-path="cur.txt"]').click();
  await page.locator('.cm-line').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.press('ControlOrMeta+Alt+ArrowDown');
  if (process.platform === 'linux') await page.keyboard.press('Control+Shift+ArrowDown');
  await page.keyboard.type('>');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => ws.read('cur.txt')).toBe(process.platform === 'linux' ? '>aa\n>bb\n>cc\n' : '>aa\n>bb\ncc\n');
});
