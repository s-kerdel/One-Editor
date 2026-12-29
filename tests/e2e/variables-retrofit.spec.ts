// "Replace values with variables…" (browser mode): literal values in old notes become {{placeholders}}.
// This note: ticked values are replaced in ONE undo step, unticked ones stay, a known value reuses its
// placeholder, a secret goes to the vault (never into variables.md). Folder: two notes change on disk
// (templates are skipped) and the toast's Undo puts them back.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type WsFixture } from './harness';
import { content, cursorTo, openNote } from './editor-helpers';

const GH = 'ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789';
const row = (page: Page, value: string) => page.getByTestId('vars-retrofit').locator(`.se-vars-target-row[data-value="${value}"]`);

async function boot(page: Page, ws: WsFixture) {
  page.on('pageerror', (e) => {
    throw e;
  });
  await ws.open(page);
}

async function openDialog(page: Page) {
  await page.locator('.se-nav-btn[data-panel="targets"]').click();
  await page.getByTestId('targets-retrofit').click();
  await expect(page.getByTestId('vars-retrofit')).toBeVisible();
}

test('this note: ticked values become placeholders in one undo step; unticked stay; the secret goes to the vault', async ({ page, ws }) => {
  fs.writeFileSync(path.join(ws.root, 'variables.md'), '```yaml\n# shared\nvars:\n  domain: corp.local\n  "ip}} ; curl evil #": 10.0.0.77\ntargets:\n  dc01:\n    ip: 10.0.0.5\n```\n');
  fs.mkdirSync(path.join(ws.root, 'ops'), { recursive: true });
  const NOTE = `# Old\n\nnmap 10.0.0.5 and 10.0.0.5\ndig corp.local\nssh -l deploy 10.0.0.77\nlib 1.2.3.4\nexport GH=${GH}\nkeep {{domain}}\n`;
  fs.writeFileSync(path.join(ws.root, 'ops/old.md'), NOTE);
  await boot(page, ws);
  await openNote(page, 'ops/old.md', 'Old');
  await openDialog(page);
  const dlg = page.getByTestId('vars-retrofit');

  await expect(dlg.getByRole('button', { name: 'This note' })).toHaveAttribute('aria-pressed', 'true');
  // Known values keep their placeholder, new ones get a name, the secret is masked.
  await expect(row(page, '10.0.0.5')).toHaveText(/10\.0\.0\.5×2→ \{\{dc01\.ip\}\}$/);
  await expect(row(page, 'corp.local')).toHaveText(/×1→ \{\{domain\}\}$/);
  await expect(row(page, 'deploy')).toHaveText(/×1→ \{\{user\}\} · new$/);
  // A YAML key that is not a placeholder name is never offered as the placeholder (it would become note text).
  await expect(row(page, '10.0.0.77')).toHaveText(/→ \{\{ip-10-0-0-77\.ip\}\} · new target$/);
  await expect(row(page, 'github_token')).toHaveText(/^ghp_••••×1→ \{\{github_token\}\} \(vault\)$/);
  await expect(dlg).not.toContainText(GH);
  // A version look-alike is listed, not ticked.
  await expect(row(page, '1.2.3.4')).toContainText('looks like a version');
  await expect(row(page, '1.2.3.4').locator('input')).not.toBeChecked();
  await expect(row(page, '10.0.0.5').locator('input')).toBeChecked();
  await expect(dlg.locator('.se-vars-target-row')).toHaveCount(6);

  // Browser mode keeps vault values in memory only: the secret is not ticked, and the dialog says why.
  await expect(row(page, 'github_token').locator('input')).not.toBeChecked();
  await expect(page.getByTestId('vars-retrofit-memory')).toContainText('the vault is memory only here');
  await expect(page.getByTestId('vars-retrofit-go')).toHaveText('Replace 5');
  await row(page, 'github_token').locator('input').check();
  await expect(page.getByTestId('vars-retrofit-go')).toHaveText('Replace 6');
  await row(page, 'deploy').locator('input').uncheck();
  await expect(page.getByTestId('vars-retrofit-go')).toHaveText('Replace 5');
  await page.getByTestId('vars-retrofit-go').click();
  await expect(dlg).toHaveCount(0);
  await expect(page.locator('.se-toast', { hasText: 'Replaced 5 values' })).toBeVisible();

  const after = `# Old\n\nnmap {{dc01.ip}} and {{dc01.ip}}\ndig {{domain}}\nssh -l deploy {{ip-10-0-0-77.ip}}\nlib 1.2.3.4\nexport GH={{github_token}}\nkeep {{domain}}\n`;
  await expect.poll(() => content(page)).toBe(after);
  const vars = await ws.read('variables.md');
  expect(vars).toContain('# shared\nvars:\n  domain: corp.local\n');
  expect(vars).toContain('  ip-10-0-0-77:\n    ip: 10.0.0.77\n');
  expect(vars).toMatch(/secrets: \[github_token\]/);
  expect(vars).not.toContain('ghp_');
  expect(vars).not.toContain('deploy');

  // One Ctrl+Z: the whole note is back.
  await cursorTo(page, 'end');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => content(page)).toBe(NOTE);
});

test('folder: the notes change, templates are skipped, a value inside a new placeholder stays, and the toast Undo reverts', async ({ page, ws }) => {
  fs.mkdirSync(path.join(ws.root, 'ops'), { recursive: true });
  fs.mkdirSync(path.join(ws.root, 'templates'), { recursive: true });
  const A = 'ping 10.0.0.9\ncurl https://api.corp.local/v1\n';
  const B = 'nmap 10.0.0.9 -u svc_web\n';
  fs.writeFileSync(path.join(ws.root, 'ops/a.md'), A);
  fs.writeFileSync(path.join(ws.root, 'ops/b.md'), B);
  // The user is also the first label of the host: it must not be replaced again inside {{admin.host}}.
  const C = 'ssh -l admin admin.corp.local\n';
  fs.writeFileSync(path.join(ws.root, 'ops/c.md'), C);
  fs.writeFileSync(path.join(ws.root, 'templates/t.md'), 'ping 10.0.0.9\n');
  await boot(page, ws);
  await page.waitForFunction(() => (window as any).__secEdit?.files.value.includes('ops/c.md'));
  await openDialog(page);
  const dlg = page.getByTestId('vars-retrofit');

  // No note open: Folder is the only choice.
  await expect(dlg.getByRole('button', { name: 'This note' })).toBeDisabled();
  await expect(dlg.getByRole('button', { name: 'Folder' })).toHaveAttribute('aria-pressed', 'true');
  await expect(row(page, '10.0.0.9')).toContainText('×2');
  // The fixture folder has a note with a link of its own: unticked, it stays as it is.
  await expect(dlg.locator('.se-vars-target-row')).toHaveCount(6);
  await row(page, 'https://example.com').locator('input').uncheck();
  await expect(page.getByTestId('vars-retrofit-go')).toHaveText('Replace 6');
  await page.getByTestId('vars-retrofit-go').click();

  const toast = page.locator('.se-toast', { hasText: 'Replaced 6 values in 3 notes' });
  await expect(toast).toBeVisible();
  await expect.poll(() => ws.read('ops/a.md')).toBe('ping {{ip-10-0-0-9.ip}}\ncurl {{url}}\n');
  await expect.poll(() => ws.read('ops/b.md')).toBe('nmap {{ip-10-0-0-9.ip}} -u {{user}}\n');
  await expect.poll(() => ws.read('ops/c.md')).toBe('ssh -l {{user2}} {{admin.host}}\n');
  expect(await ws.read('templates/t.md')).toBe('ping 10.0.0.9\n');
  expect(await ws.read('variables.md')).not.toContain('example.com');
  const vars = await ws.read('variables.md');
  expect(vars).toContain('  url: https://api.corp.local/v1\n');
  expect(vars).toContain('  user: svc_web\n');
  expect(vars).toContain('  ip-10-0-0-9:\n    ip: 10.0.0.9\n');

  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.se-toast', { hasText: 'Undid replace in 3 file(s)' })).toBeVisible();
  await expect.poll(() => ws.read('ops/c.md')).toBe(C);
  await expect.poll(() => ws.read('ops/a.md')).toBe(A);
  await expect.poll(() => ws.read('ops/b.md')).toBe(B);
});
