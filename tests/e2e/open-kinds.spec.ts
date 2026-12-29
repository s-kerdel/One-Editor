// SVG is edited as text (with a picture on demand); "New file …" takes any extension or name.
import { test, expect } from './harness';

test('svg opens editable, previews, saves as svg', async ({ page, ws }) => {
  await ws.write('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>\n');
  await ws.open(page);
  await page.locator('.se-tree-row[data-path="logo.svg"]').click();
  await expect(page.locator('.cm-content')).toContainText('<svg');
  await page.getByRole('button', { name: 'Preview image' }).click();
  await expect(page.locator('.se-svg-preview img')).toBeVisible();
  await page.getByRole('button', { name: 'Edit source' }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('<!-- edited -->');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => ws.read('logo.svg')).toContain('<!-- edited -->');
});

test('New file …: a typed extension and a typed name', async ({ page, ws }) => {
  await ws.open(page);
  const pick = async (typed: string) => {
    await page.locator('.se-tree-row[data-path="README.md"]').click({ button: 'right' });
    await page.locator('.se-menu-item', { hasText: 'New file' }).click();
    await page.locator('.se-picker-input').fill(typed);
    await page.keyboard.press('Enter');
  };
  await pick('.http');
  await expect.poll(() => ws.read('untitled-1.http').catch(() => null)).toBe('');
  await page.keyboard.press('Escape');
  await pick('nginx.prod');
  await expect.poll(() => ws.read('nginx.prod').catch(() => null)).toBe('');
});
