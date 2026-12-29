// Files from the OS dropped on a folder are copied in, never over an existing one.
import { test, expect } from './harness';

test('drop onto a folder copies; a taken name gets a number', async ({ page, ws }) => {
  await ws.write('code/in.txt', 'old');
  await ws.open(page);
  const drop = async () => {
    const data = await page.evaluateHandle(() => {
      const d = new DataTransfer();
      d.items.add(new File(['new'], 'in.txt'));
      return d;
    });
    for (const type of ['dragenter', 'dragover', 'drop']) await page.locator('.se-tree-row[data-path="code"]').dispatchEvent(type, { dataTransfer: data });
  };
  await drop();
  await expect.poll(() => ws.read('code/in-1.txt').catch(() => null)).toBe('new');
  expect(await ws.read('code/in.txt')).toBe('old');
  await expect(page.locator('.se-drop-overlay')).toHaveCount(0);
});
