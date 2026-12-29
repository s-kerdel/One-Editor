// Targets panel (browser mode): the sidebar entry, the always-there target pill, "Paste scope" (a pasted list
// becomes `targets:` in variables.md, comments kept; CIDR lines skipped and counted), a row click makes a target
// active, and Ctrl+Shift+E opens the target picker, also in a folder with no variables file yet.
// Oversight: a "used in N notes" / "unused" badge per variable and target (updated after an edit), MISSING rows
// open the chip editor. Enter in the name / scope dialogs never reaches the note. "Rename variable…" (chip
// right-click): variables.md + every note, clash refused, Undo toast. The map dialog: nodes per target / variable / note.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type WsFixture } from './harness';
import { content, cursorTo, openNote } from './editor-helpers';

const VARS = `# Engagement

\`\`\`yaml
# shared defaults
vars:
  domain: corp.local   # AD domain
\`\`\`
`;

const navPill = (page: Page, id: string) => page.locator(`.se-nav-btn[data-panel="${id}"]`);
const tRow = (page: Page, name: string) => page.locator(`.se-tg-row[data-target="${name}"]`);
const tRows = (page: Page) => page.locator('.se-tg-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-target')));
const pickerItem = (page: Page, label: string) => page.getByRole('option', { name: label });

async function boot(page: Page, ws: WsFixture) {
  page.on('pageerror', (e) => {
    throw e;
  });
  await ws.open(page);
}

test('paste scope: 3 lines become 3 targets in variables.md (comments kept); a row click sets the active target', async ({ page, ws }) => {
  fs.writeFileSync(path.join(ws.root, 'variables.md'), VARS);
  await boot(page, ws);

  // 5th pill by default; the panel shows its empty state, the status bar the pill with no target.
  expect(await page.locator('.se-nav-btn').evaluateAll((els) => els.map((e) => e.getAttribute('data-panel')))).toEqual(['files', 'search', 'git', 'bookmarks', 'targets', 'outline', 'backlinks', 'tags']);
  await navPill(page, 'targets').click();
  const panel = page.getByTestId('targets-panel');
  await expect(panel.locator('.se-tg-empty')).toContainText('No targets yet');
  await expect(panel.locator('.se-tg-var .se-tg-name')).toHaveText(['domain']);
  await expect(panel.locator('.se-tg-var .se-tg-detail')).toHaveText(['corp.local']);
  const pill = page.getByTestId('vars-target');
  await expect(pill).toHaveText(/no target/);

  await panel.getByTestId('targets-paste').click();
  const dlg = page.getByTestId('vars-scope');
  await expect(dlg.locator('textarea')).toBeFocused();
  await dlg.locator('textarea').fill('10.0.0.9\nweb01.corp.local\n10.0.0.0/24\ndc01 10.0.0.5\n');
  await expect(dlg.getByTestId('vars-scope-count')).toHaveText('3 targets · 1 line skipped');
  await page.keyboard.press('Enter');
  await expect(dlg).toHaveCount(0);
  await expect(page.locator('.se-toast', { hasText: 'Added 3 targets, skipped 1 line' })).toBeVisible();

  await expect.poll(() => tRows(page)).toEqual(['ip-10-0-0-9', 'web01', 'dc01']);
  const text = await ws.read('variables.md');
  expect(text).toContain('# shared defaults');
  expect(text).toContain('  domain: corp.local   # AD domain');
  expect(text).toMatch(/targets:\n  ip-10-0-0-9:\n    ip: 10\.0\.0\.9\n  web01:\n    host: web01\.corp\.local\n  dc01:\n    ip: 10\.0\.0\.5\n/);
  expect(text.startsWith('# Engagement\n\n```yaml\n# shared defaults\nvars:\n')).toBe(true);

  // No target was active: the first new one is now.
  await expect(tRow(page, 'ip-10-0-0-9')).toHaveClass(/active/);
  await expect(pill).toHaveText(/ip-10-0-0-9/);
  await expect(tRow(page, 'dc01').locator('.se-tg-detail')).toHaveText('10.0.0.5');

  await tRow(page, 'web01').click();
  await expect(tRow(page, 'web01')).toHaveClass(/active/);
  await expect(tRow(page, 'ip-10-0-0-9')).not.toHaveClass(/active/);
  await expect(pill).toHaveText(/web01/);

  // Ctrl+Shift+E: the picker, with the targets and the way to add more.
  await page.keyboard.press('ControlOrMeta+Shift+E');
  await expect(pickerItem(page, 'dc01')).toBeVisible();
  // The whole label shows (a long detail used to squeeze it down to "Pas…").
  const add = pickerItem(page, 'Add targets from a list…');
  await expect(add).toBeVisible();
  expect(await add.locator('.se-picker-label').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await pickerItem(page, 'dc01').click();
  await expect(pill).toHaveText(/dc01/);
  await expect(tRow(page, 'dc01')).toHaveClass(/active/);

  // Never overwrite: another host under a taken name gets a suffixed name, the same value is left out, the toast says so.
  await panel.getByTestId('targets-paste').click();
  await dlg.locator('textarea').fill('web01.other.net\ndc01 10.0.0.5\n');
  await page.keyboard.press('Enter');
  await expect(page.locator('.se-toast', { hasText: 'Added 1 target, 1 renamed, the name was taken (web01-2), 1 already there' })).toBeVisible();
  const again = await ws.read('variables.md');
  expect(again).toContain('  web01:\n    host: web01.corp.local\n');
  expect(again).toContain('  web01-2:\n    host: web01.other.net\n');
  expect(again.match(/10\.0\.0\.5/g)).toHaveLength(1);
});

test('a folder without a variables file: Ctrl+Shift+E opens the picker; Paste scope creates variables.md; the panel stays closed', async ({ page, ws }) => {
  await boot(page, ws);
  expect(fs.existsSync(path.join(ws.root, 'variables.md'))).toBe(false);

  // The key works before the variables chunk is in (startup stub), and brings the pill with it.
  await page.keyboard.press('ControlOrMeta+Shift+E');
  await expect(pickerItem(page, 'No target')).toBeVisible();
  await expect(page.getByTestId('vars-target')).toHaveText(/no target/);
  await pickerItem(page, 'Add targets from a list…').click();
  const dlg = page.getByTestId('vars-scope');
  await dlg.locator('textarea').fill('10.0.0.0/24\n');
  await expect(dlg.getByRole('button', { name: /^Add/ })).toBeDisabled();
  await dlg.locator('textarea').fill('db01.corp.local');
  await dlg.getByRole('button', { name: 'Add 1 target' }).click();

  await expect(page.locator('.se-toast', { hasText: 'Added 1 target' })).toBeVisible();
  await expect.poll(() => fs.existsSync(path.join(ws.root, 'variables.md'))).toBe(true);
  expect(await ws.read('variables.md')).toContain('db01:\n    host: db01.corp.local');
  await expect(page.getByTestId('vars-target')).toHaveText(/db01/);
  // Nothing opened the panel by itself.
  await expect(page.locator('.se-sidebar')).toHaveAttribute('data-panel', 'files');
});

test('oversight: use counts, stale, and a MISSING row that opens the chip editor; counts follow an edit', async ({ page, ws }) => {
  fs.writeFileSync(path.join(ws.root, 'variables.md'), '```yaml\nvars:\n  domain: corp.local\n  old_host: gone\n  "x /(a+a+)+$/": 1\n```\n');
  fs.mkdirSync(path.join(ws.root, 'ops'), { recursive: true });
  fs.writeFileSync(path.join(ws.root, 'ops/a.md'), 'ping {{domain}} and {{domain}}\n\ncurl {{api_url}}:{{port:8080}}\n');
  fs.writeFileSync(path.join(ws.root, 'ops/b.md'), 'dig {{domain}} {{api_url}}\n');
  await boot(page, ws);
  await navPill(page, 'targets').click();
  const panel = page.getByTestId('targets-panel');
  const v = (name: string) => panel.locator(`.se-tg-var[data-var="${name}"]`);
  await expect(v('domain').locator('.se-tg-count')).toHaveText('used in 2 notes');
  await expect(v('old_host').locator('.se-tg-count')).toHaveText('unused');
  // {{port:8080}} has a default: not missing.
  await expect(panel.locator('[data-missing]')).toHaveText(['{{api_url}}used in 2 notes']);

  await panel.locator('[data-missing="api_url"]').click();
  const editor = page.getByTestId('var-editor');
  await expect(editor).toContainText('{{api_url}}');
  await editor.getByRole('textbox', { name: 'Value' }).fill('https://api.lab');
  await page.keyboard.press('Enter');
  await expect.poll(() => ws.read('variables.md')).toContain('  api_url: https://api.lab\n');
  await expect(panel.locator('[data-missing]')).toHaveCount(0);
  await expect(v('api_url').locator('.se-tg-count')).toHaveText('used in 2 notes');

  // An edit in a note (autosaved) moves the count.
  await page.evaluate(() => (window as any).__secEdit.openFile('ops/b.md'));
  await expect(page.locator('.cm-content')).toContainText('dig');
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('host {{old_host}}');
  await expect(v('old_host').locator('.se-tg-count')).toHaveText('used in 1 note');

  // A key that is not a plain placeholder name never becomes a search query (`/…/` would be a regex there).
  const odd = panel.locator('.se-tg-var', { hasText: 'x /(a+a+)+$/' });
  await expect(odd).toHaveAttribute('title', /no search/);
  await odd.click();
  await expect(page.locator('.se-sidebar')).toHaveAttribute('data-panel', 'targets');
  await v('domain').click();
  await expect(page.locator('.se-sidebar')).toHaveAttribute('data-panel', 'search');
});

/** Selects the first `needle` in the note and right-clicks it. */
async function rightClick(page: Page, needle: string) {
  const p = await page.evaluate((n) => {
    const view = (window as any).__secEdit.editor.getView();
    const at = (view.state.doc.toString() as string).indexOf(n);
    view.dispatch({ selection: { anchor: at, head: at + n.length }, scrollIntoView: true });
    view.focus();
    const c = view.coordsAtPos(at + 1);
    return { x: c.left + 1, y: (c.top + c.bottom) / 2 };
  }, needle);
  await page.mouse.click(p.x, p.y, { button: 'right' });
}
const menuItem = (page: Page, name: string) => page.getByRole('menuitem', { name });
const promptInput = (page: Page) => page.getByRole('alertdialog').locator('input');

test('Enter in "Make variable…", "Add as target…" and the scope dialog closes it and adds no line break to the note', async ({ page, ws }) => {
  fs.writeFileSync(path.join(ws.root, 'variables.md'), VARS);
  fs.writeFileSync(path.join(ws.root, 'n.md'), 'login administrator at 10.0.0.77\n');
  await boot(page, ws);
  // variables.md open in a tab: its write is then synchronous, so the focus is back in the editor
  // before the Enter's keypress (that is where the line break came from).
  await openNote(page, 'variables.md', 'Engagement');
  await openNote(page, 'n.md', 'login');

  await rightClick(page, 'administrator');
  await menuItem(page, 'Make variable…').click();
  await expect(promptInput(page)).toBeFocused();
  await promptInput(page).fill('user');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect.poll(() => content(page)).toBe('login {{user}} at 10.0.0.77\n');

  await rightClick(page, '10.0.0.77');
  await menuItem(page, 'Add as target…').click();
  await promptInput(page).fill('web01');
  await page.keyboard.press('Enter');
  await expect.poll(() => content(page)).toBe('login {{user}} at {{web01.ip}}\n');

  // Status-bar pill → picker → the scope dialog, all by keyboard.
  await page.keyboard.press('ControlOrMeta+Shift+E');
  await expect(page.getByTestId('picker')).toBeVisible();
  await page.keyboard.type('add targets');
  await page.keyboard.press('Enter');
  const area = page.getByTestId('vars-scope').locator('textarea');
  await expect(area).toBeFocused();
  await expect(area).toHaveValue(''); // the picker's Enter did not land here
  await page.keyboard.type('10.0.0.9');
  await page.keyboard.press('Shift+Enter'); // still a new line in the list
  await page.keyboard.type('db01.corp.local');
  await expect(area).toHaveValue('10.0.0.9\ndb01.corp.local');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('vars-scope')).toHaveCount(0);
  await expect(page.locator('.se-toast', { hasText: 'Added 2 targets' })).toBeVisible();
  await expect(page.locator('.cm-content')).toBeFocused();
  expect(await content(page)).toBe('login {{user}} at {{web01.ip}}\n');
});

test('Ctrl+Shift+E and typing at once: the letters go into the picker filter, never into the note', async ({ page, ws }) => {
  const NOTE = 'scan the host\n';
  fs.writeFileSync(path.join(ws.root, 'variables.md'), '```yaml\ntargets:\n  web01:\n    ip: 10.0.0.8\n  dc01:\n    ip: 10.0.0.5\n```\n');
  fs.writeFileSync(path.join(ws.root, 'n.md'), NOTE);
  await boot(page, ws);
  await openNote(page, 'n.md', 'scan');
  await cursorTo(page, 'end');
  await expect(page.locator('.cm-content')).toBeFocused();

  // The first picker of the session mounts late (lazy host). No wait between the key and the typing:
  // the typed keys are held and replayed into the filter.
  await page.keyboard.press('ControlOrMeta+Shift+E');
  await page.keyboard.type('dc0');
  await expect(page.getByTestId('picker').locator('input')).toHaveValue('dc0');
  expect(await content(page)).toBe(NOTE);
  await expect(pickerItem(page, 'dc01')).toBeVisible();
  await expect(pickerItem(page, 'web01')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('vars-target')).toHaveText(/dc01/);
  expect(await content(page)).toBe(NOTE);
});

test('rename a variable from its chip: variables.md and every note follow, a clash is refused, Undo reverts; badges and the map', async ({ page, ws }) => {
  fs.writeFileSync(path.join(ws.root, 'variables.md'), '```yaml\nvars:\n  user: admin   # login\n  greeting: "hi {{user}}"\ntargets:\n  dc01:\n    ip: 10.0.0.5\nsecrets: [user]\n```\n');
  const A = 'ssh {{user}}@{{dc01.ip}} then {{ user }} or {{user:root}}\n';
  fs.writeFileSync(path.join(ws.root, 'a.md'), A);
  fs.writeFileSync(path.join(ws.root, 'b.md'), 'id {{user}} on {{ip}}\n');
  fs.writeFileSync(path.join(ws.root, 'own.md'), '---\nvars:\n  user: mine\n---\nsu {{user}}\n');
  const before = fs.readFileSync(path.join(ws.root, 'variables.md'), 'utf8');
  await boot(page, ws);
  await openNote(page, 'a.md', 'ssh');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const chip = page.locator('.cm-content .se-var[data-var="user"]').first();

  // A name that exists is refused.
  await chip.click({ button: 'right' });
  await menuItem(page, 'Rename variable…').click();
  await expect(promptInput(page)).toHaveValue('user');
  await promptInput(page).fill('ip');
  await page.keyboard.press('Enter');
  await expect(page.locator('.se-toast', { hasText: '{{ip}} already exists' })).toBeVisible();
  expect(await content(page)).toBe(A);

  await rightClick(page, 'user'); // in the raw {{user}} text this time
  await menuItem(page, 'Rename variable…').click();
  await promptInput(page).fill('login');
  await page.keyboard.press('Enter');
  const toast = page.locator('.se-toast', { hasText: 'Renamed {{user}} to {{login}} in 2 notes' });
  await expect(toast).toBeVisible();
  await expect.poll(() => content(page)).toBe('ssh {{login}}@{{dc01.ip}} then {{ login }} or {{login:root}}\n');
  await expect.poll(() => ws.read('b.md')).toBe('id {{login}} on {{ip}}\n');
  await expect.poll(() => ws.read('variables.md')).toBe(before.replace('user: admin', 'login: admin').replace('{{user}}', '{{login}}').replace('[user]', '[login]'));
  expect(await ws.read('own.md')).toContain('su {{user}}'); // its own frontmatter var: left alone

  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => content(page)).toBe(A);
  await expect.poll(() => ws.read('b.md')).toBe('id {{user}} on {{ip}}\n');
  await expect.poll(() => ws.read('variables.md')).toBe(before);

  // Badges: every variable (target fields too) and every target row.
  await navPill(page, 'targets').click();
  const panel = page.getByTestId('targets-panel');
  await expect(panel.locator('.se-tg-var[data-var="ip"] .se-tg-count')).toHaveText('used in 2 notes');
  await expect(panel.locator('.se-tg-var[data-var="user"] .se-tg-count')).toHaveText('used in 3 notes');
  await expect(panel.locator('.se-tg-var[data-var="greeting"] .se-tg-count')).toHaveText('unused');
  await expect(tRow(page, 'dc01').locator('.se-tg-count')).toHaveText('used in 2 notes');

  // The map: a node per target, variable and note; a target click makes it active, a note click opens it.
  await panel.getByTestId('targets-map').click();
  const map = page.getByTestId('vars-map');
  await expect(map.locator('[data-node="t:dc01"]')).toBeVisible();
  await expect(map.locator('[data-node^="v:"]')).toHaveCount(3);
  await expect(map.locator('[data-node^="n:"]')).toHaveCount(3);
  await expect(map.locator('.se-vmap-edge')).toHaveCount(6); // dc01→ip, ip→a, ip→b, user→a, user→b, user→own
  await map.locator('[data-node="t:dc01"]').click();
  await expect(page.getByTestId('vars-target')).toHaveText(/dc01/);
  await map.locator('[data-node="n:b.md"]').click();
  await expect(map).toHaveCount(0);
  await expect(page.locator('.cm-content')).toContainText('id ');
});

test('rename is all or nothing: an unreadable note refuses it before any write; {{target.field}} follows in a note that owns the bare name', async ({ page, ws }) => {
  const VARS2 = '```yaml\ntargets:\n  dc01:\n    ip: 10.0.0.5\n```\n';
  const A = '---\nvars:\n  ip: mine\n---\nping {{dc01.ip}} and {{ip}}\n';
  fs.writeFileSync(path.join(ws.root, 'variables.md'), VARS2);
  fs.writeFileSync(path.join(ws.root, 'a.md'), A);
  fs.writeFileSync(path.join(ws.root, 'b.md'), 'nmap {{dc01.ip}} {{ip}}\n');
  await boot(page, ws);
  await openNote(page, 'a.md', 'ping');
  const rename = async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.locator('.cm-content .se-var[data-var="dc01.ip"]').first().click({ button: 'right' });
    await menuItem(page, 'Rename variable…').click();
    await expect(promptInput(page)).toHaveValue('dc01.ip');
    await promptInput(page).fill('dc02.addr');
    await page.keyboard.press('Enter');
  };

  // b.md cannot be read: nothing is renamed anywhere (it would keep {{dc01.ip}} without a value).
  await page.evaluate(() => {
    const b = (window as any).__secEdit.backend;
    const real = b.readFile.bind(b);
    (window as any).__realRead = b.readFile;
    b.readFile = (p: string, ...rest: unknown[]) => (p === 'b.md' ? Promise.reject(new Error('EIO')) : real(p, ...rest));
  });
  await rename();
  await expect(page.locator('.se-toast', { hasText: 'Could not read b.md. Nothing was changed' })).toBeVisible();
  expect(await ws.read('variables.md')).toBe(VARS2);
  expect(await content(page)).toBe(A);
  await page.evaluate(() => ((window as any).__secEdit.backend.readFile = (window as any).__realRead));

  await rename();
  await expect(page.locator('.se-toast', { hasText: 'Renamed {{ip}} to {{addr}}, target dc01 to dc02 in 2 notes' })).toBeVisible();
  // a.md read first and owning `ip` does not decide for b.md, and its own {{dc01.ip}} is not left half renamed.
  await expect.poll(() => content(page)).toBe('---\nvars:\n  ip: mine\n---\nping {{dc02.addr}} and {{ip}}\n');
  await expect.poll(() => ws.read('b.md')).toBe('nmap {{dc02.addr}} {{addr}}\n');
  await expect.poll(() => ws.read('variables.md')).toBe('```yaml\ntargets:\n  dc02:\n    addr: 10.0.0.5\n```\n');
});
