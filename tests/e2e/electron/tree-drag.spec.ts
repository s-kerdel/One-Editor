// Dragging in the tree with REAL X input (Playwright's dragTo never starts the OS drag a user's mouse does).
import { execSync } from 'node:child_process';
import os from 'node:os';
import { test, expect, fs, path } from './fixture';
import { connectXTest } from './xtest';

const XVFB = path.join(os.homedir(), '.local/xvfb/start-xvfb.sh');

test('a real mouse drag moves a file from one folder to another', async ({ el }) => {
  test.skip(process.platform !== 'linux' || !fs.existsSync(XVFB), 'needs Xvfb + XTEST');
  const display = `:${150 + test.info().parallelIndex}`;
  execSync(`${XVFB} ${display}`, { stdio: 'ignore' });
  const { app, page } = await el.launch([el.ws], { env: { DISPLAY: display } });
  const x = await connectXTest(display);
  const row = (p: string) => page.locator(`.se-tree-row[data-path="${p}"]`);
  await row('notes').click();
  const origin = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentBounds());
  const zoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  const at = async (p: string) => {
    const b = (await row(p).boundingBox())!;
    return [Math.round(origin.x + (b.x + 60) * zoom), Math.round(origin.y + (b.y + b.height / 2) * zoom)] as const;
  };
  const from = await at('notes/kubernetes.md');
  const to = await at('code');
  await x.move(...from);
  await x.down();
  for (let i = 1; i <= 12; i++) await x.move(Math.round(from[0] + ((to[0] - from[0]) * i) / 12), Math.round(from[1] + ((to[1] - from[1]) * i) / 12));
  // A hand rests over the target before letting go: the page must have answered the last dragover.
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(100);
    await x.move(to[0] + (i % 2) * 3, to[1]);
  }
  await x.up();
  await expect.poll(() => fs.existsSync(path.join(el.ws, 'code', 'kubernetes.md'))).toBe(true);
  expect(fs.existsSync(path.join(el.ws, 'notes', 'kubernetes.md'))).toBe(false);
  x.close();
});
