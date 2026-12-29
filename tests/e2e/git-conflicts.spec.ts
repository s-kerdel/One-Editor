// Merge conflicts in the editor, on a REAL conflicted merge: opening the file from Source control lands on
// the first conflict, F8 / Shift-F8 / the bar's buttons step through them (wrapping), a side is accepted, a
// block is edited by hand, "Accept all" is one undo step.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type WsFixture } from './harness';
import { git, gitReady, initRepo } from './git-helpers';

const LINES = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
/** The base text with a word added to lines 3, 14 and 25: both branches touch the same lines, apart from each other. */
const variant = (word: string) => LINES.map((l, i) => ([3, 14, 25].includes(i + 1) ? `${l} ${word}` : l)).join('\n') + '\n';

/** A repository that is in the middle of a merge with three conflict blocks in merge.txt. */
function conflictedMerge(ws: WsFixture) {
  const file = path.join(ws.root, 'merge.txt');
  fs.writeFileSync(file, LINES.join('\n') + '\n');
  initRepo(ws.root);
  git(ws.root, 'checkout', '-qb', 'other');
  fs.writeFileSync(file, variant('theirs'));
  git(ws.root, 'commit', '-qam', 'other');
  git(ws.root, 'checkout', '-q', 'main');
  fs.writeFileSync(file, variant('ours'));
  git(ws.root, 'commit', '-qam', 'ours');
  try {
    git(ws.root, 'merge', '-q', 'other');
  } catch {} // exit 1 = conflicts, which is the point
}

type Page = import('@playwright/test').Page;
async function openConflict(page: Page, ws: WsFixture) {
  await ws.open(page);
  await gitReady(page);
  await page.locator('[data-panel="git"]').click();
  const scm = page.getByTestId('scm');
  await expect(scm.locator('.se-scm-state')).toContainText('Merge in progress');
  await scm.locator('[data-group="conflicts"] .se-scm-row[data-path="merge.txt"]').click();
}
/** 1-based line of the cursor, and the selected text. */
const cursor = (page: Page) =>
  page.evaluate(() => {
    const v = (window as any).__secEdit.editor.getView();
    const s = v.state.selection.main;
    return { line: v.state.doc.lineAt(s.head).number, selected: v.state.sliceDoc(s.from, s.to) as string };
  });
const content = (page: Page) => page.evaluate(() => (window as any).__secEdit.editor.getContent() as string);

test.describe('merge conflicts', () => {
  test('opens on the first conflict; next / previous wrap; accept a side; edit one by hand', async ({ page, ws }) => {
    conflictedMerge(ws);
    await openConflict(page, ws);

    const bar = page.locator('.se-git-cfbar');
    const pos = bar.locator('.se-git-cfbar-pos');
    await expect(bar).toContainText('3 merge conflicts');
    await expect(page.locator('.cm-line.se-git-cf-marker').first()).toBeVisible(); // (the editor draws only the lines in view)
    // From Source control the file opens on its first conflict.
    await expect(pos).toHaveText('Conflict 1 of 3');
    expect((await cursor(page)).line).toBe(3); // lines 1-2 are plain: the first <<<<<<< is line 3

    // F8 / Shift-F8, wrapping around at both ends.
    await page.keyboard.press('F8');
    await expect(pos).toHaveText('Conflict 2 of 3');
    await page.keyboard.press('F8');
    await expect(pos).toHaveText('Conflict 3 of 3');
    await page.keyboard.press('F8');
    await expect(pos).toHaveText('Conflict 1 of 3');
    expect((await cursor(page)).line).toBe(3);
    await page.keyboard.press('Shift+F8');
    await expect(pos).toHaveText('Conflict 3 of 3');
    // The bar's buttons do the same.
    await bar.getByRole('button', { name: 'Next conflict (F8)' }).click();
    await expect(pos).toHaveText('Conflict 1 of 3');
    await bar.getByRole('button', { name: 'Previous conflict (Shift+F8)' }).click();
    await expect(pos).toHaveText('Conflict 3 of 3');

    // Block 1: current. Block 2: incoming. Block 3: by hand.
    await page.locator('.se-git-cf-btn.current').first().click();
    await expect(bar).toContainText('2 merge conflicts');
    await page.locator('.se-git-cf-btn.incoming').first().click();
    await expect(bar).toContainText('1 merge conflict');
    await page.locator('.se-git-cf-btn.manual').click();
    await expect(bar).toHaveCount(0);
    await expect(page.locator('.cm-line.se-git-cf-marker')).toHaveCount(0);
    // Both texts are kept, the cursor sits at their start with nothing selected (typing must not wipe them).
    expect((await cursor(page)).selected).toBe('');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+End');
    expect((await cursor(page)).selected).toBe('line 25 ours\nline 25 theirs');
    await page.keyboard.type('line 25 merged');

    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => ws.read('merge.txt')).toBe(LINES.map((l, i) => (i === 2 ? `${l} ours` : i === 13 ? `${l} theirs` : i === 24 ? `${l} merged` : l)).join('\n') + '\n');
  });

  test('Accept all is one undo step; the bar is gone with the last conflict', async ({ page, ws }) => {
    conflictedMerge(ws);
    await openConflict(page, ws);
    const bar = page.locator('.se-git-cfbar');
    await expect(bar).toContainText('3 merge conflicts');

    await bar.getByRole('button', { name: 'Keep the incoming side of every conflict' }).click();
    await expect(bar).toHaveCount(0);
    expect(await content(page)).toBe(variant('theirs'));

    await page.keyboard.press('ControlOrMeta+z'); // the editor kept focus
    await expect(bar).toContainText('3 merge conflicts');
    await bar.getByRole('button', { name: 'Keep the current side of every conflict' }).click();
    expect(await content(page)).toBe(variant('ours'));
  });
});
