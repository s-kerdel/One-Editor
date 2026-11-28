// Regression: selecting text inside a fenced code block in live mode. The selection itself always worked, but
// it was INVISIBLE: CodeMirror draws it in a layer behind the text and the block's opaque background covered it
// (same for callouts and inline code). Also pins the gestures: drag, double / triple click, Shift+click, Shift+arrows.
import type { Page } from '@playwright/test';
import { test, expect } from './harness';
import { openNote } from './editor-helpers';

const NOTE = [
  '# Select test',
  '',
  'Para above alpha bravo.',
  '',
  '```bash',
  'nmap -sV charlie delta',
  'curl http://echo.test/foxtrot',
  'echo golf hotel india',
  '```',
  '',
  'Para below juliet kilo.',
  '',
  '> [!note] Callout lima',
  '> Callout body mike november oscar.',
  '',
  'Inline `papa quebec romeo` end.',
].join('\n');

/** Client point at the left edge of `needle` (+ `off` characters), vertical middle of its line. */
function at(page: Page, needle: string, off = 0) {
  return page.evaluate(
    ([n, o]) => {
      const view = (window as any).__secEdit.editor.getView();
      const c = view.coordsAtPos(view.state.doc.toString().indexOf(n) + o, 1);
      return { x: c.left + 0.5, y: (c.top + c.bottom) / 2 };
    },
    [needle, off] as const,
  );
}
const selected = (page: Page) =>
  page.evaluate(() => {
    const view = (window as any).__secEdit.editor.getView();
    const m = view.state.selection.main;
    return view.state.sliceDoc(m.from, m.to) as string;
  });
const reset = (page: Page) =>
  page.evaluate(() => {
    const view = (window as any).__secEdit.editor.getView();
    view.dispatch({ selection: { anchor: 0 } });
    view.focus();
  });
async function drag(page: Page, a: { x: number; y: number }, b: { x: number; y: number }) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

async function open(page: Page, ws: { write(rel: string, c: string): Promise<void>; open(page: Page): Promise<void> }) {
  await ws.write('notes/sel.md', NOTE);
  await ws.open(page);
  await page.setViewportSize({ width: 1360, height: 1000 });
  await openNote(page, 'notes/sel.md', 'Inline');
  await expect(page.locator('.se-cb-header')).toHaveCount(1);
}

test('mouse and keyboard selection inside a fenced code block (live mode)', async ({ page, ws }) => {
  await open(page, ws);

  await reset(page);
  await drag(page, await at(page, 'curl'), await at(page, 'foxtrot'));
  expect(await selected(page), 'drag inside one line').toBe('curl http://echo.test/');

  await reset(page);
  await drag(page, await at(page, 'charlie'), await at(page, 'hotel'));
  expect(await selected(page), 'drag down across lines').toBe('charlie delta\ncurl http://echo.test/foxtrot\necho golf ');
  // What Ctrl+C takes: the browser's selection holds the same text.
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('charlie delta\ncurl http://echo.test/foxtrot\necho golf ');

  await reset(page);
  await drag(page, await at(page, 'hotel'), await at(page, 'charlie'));
  expect(await selected(page), 'drag up across lines').toBe('charlie delta\ncurl http://echo.test/foxtrot\necho golf ');

  await reset(page);
  let p = await at(page, 'foxtrot', 2);
  await page.mouse.dblclick(p.x, p.y);
  expect(await selected(page), 'double-click a word').toBe('foxtrot');

  await reset(page);
  p = await at(page, 'foxtrot', 2);
  await page.mouse.click(p.x, p.y, { clickCount: 3 });
  expect(await selected(page), 'triple-click a line').toBe('curl http://echo.test/foxtrot\n');

  await reset(page);
  p = await at(page, 'charlie');
  await page.mouse.click(p.x, p.y);
  p = await at(page, 'hotel');
  await page.keyboard.down('Shift');
  await page.mouse.click(p.x, p.y);
  await page.keyboard.up('Shift');
  expect(await selected(page), 'Shift+click extends').toBe('charlie delta\ncurl http://echo.test/foxtrot\necho golf ');

  await reset(page);
  p = await at(page, 'charlie');
  await page.mouse.click(p.x, p.y);
  await page.keyboard.press('Shift+End');
  expect(await selected(page), 'Shift+End').toBe('charlie delta');
  await page.keyboard.press('Shift+ArrowDown');
  expect(await selected(page), 'Shift+ArrowDown keeps the column').toBe('charlie delta\ncurl http://echo.test/');

  await reset(page);
  await drag(page, await at(page, 'alpha'), await at(page, 'foxtrot'));
  expect(await selected(page), 'drag from above into the block').toBe('alpha bravo.\n\n```bash\nnmap -sV charlie delta\ncurl http://echo.test/');

  await reset(page);
  await drag(page, await at(page, 'foxtrot'), await at(page, 'juliet'));
  expect(await selected(page), 'drag from inside to below').toBe('foxtrot\necho golf hotel india\n```\n\nPara below ');

  // The header buttons still work (and do not start a selection).
  await reset(page);
  await page.locator('.se-cb-copy').click();
  await expect(page.locator('.se-cb-copy.se-copied')).toBeVisible();
  expect(await selected(page)).toBe('');
});

test('a selection is visible on code blocks, callouts and inline code (live mode)', async ({ page, ws }) => {
  await open(page, ws);
  // Same anchor and same head line in both states (caret, active line and revealed syntax do not differ):
  // only `word` goes from unselected to selected, so its pixels must change.
  for (const [from, before, word] of [
    ['nmap', 'golf', 'india'],
    ['Callout body', 'november', 'oscar'],
    ['papa', 'quebec', 'romeo'],
  ] as const) {
    const select = async (headAfterWord: boolean) => {
      await page.evaluate(
        ([f, bf, w, after]) => {
          const view = (window as any).__secEdit.editor.getView();
          const doc: string = view.state.doc.toString();
          view.dispatch({ selection: { anchor: doc.indexOf(f as string), head: after ? doc.indexOf(w as string) + (w as string).length : doc.indexOf(bf as string) } });
          view.focus();
        },
        [from, before, word, headAfterWord] as const,
      );
      await page.mouse.move(5, 5);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    };
    await select(false);
    // Measured with the syntax already revealed by the selection.
    const a = await at(page, word, 1);
    const b = await at(page, word, 4);
    const clip = { x: Math.round(a.x), y: Math.round(a.y) - 4, width: Math.round(b.x - a.x), height: 8 };
    const off = await page.screenshot({ clip });
    await select(true);
    const on = await page.screenshot({ clip });
    expect(on.equals(off), `selected "${word}" looks different from unselected`).toBe(false);
  }
});
