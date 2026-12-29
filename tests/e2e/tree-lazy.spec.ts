// A slow folder: the top level shows at once, an opened folder is listed on demand, the full tree follows.
import { test, expect } from './harness';

test.afterEach(() => {
  delete process.env.SEC_EDIT_TEST_FS_LATENCY_MS;
});

test('slow folder: top level first, folders open on demand, early tab kept', async ({ page, ws }) => {
  await ws.write('deep/nested/folder/later.md', '# later');
  process.env.SEC_EDIT_TEST_FS_LATENCY_MS = '700';
  await page.goto(ws.server.url);
  const row = (p: string) => page.locator(`.se-tree-row[data-path="${p}"]`);
  await expect(row('notes')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-ready', 'true');
  await row('notes').click();
  await row('notes/kubernetes.md').click();
  await expect(page.locator('.se-tab.active')).toContainText('kubernetes');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
  await expect(page.locator('.se-tab.active')).toContainText('kubernetes');
  await expect(row('notes/kubernetes.md')).toBeVisible();
});
