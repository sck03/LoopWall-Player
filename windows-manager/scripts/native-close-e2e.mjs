/**
 * Regression check against a running native Tauri release, without IPC mocks.
 * Launch the app separately for each mode, then run one of:
 *   node scripts/native-close-e2e.mjs --clean
 *   node scripts/native-close-e2e.mjs --dirty
 * Uses the real window close command and close-request event/permission chain.
 * Native title-bar mouse targeting and Alt+F4 input are outside this CDP check.
 * No project is saved, device command called, or localStorage changed.
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const workspace = path.resolve(import.meta.dirname, '..');
const output = path.join(workspace, 'validation/portable-smoke');
const endpoint = process.env.GARLIC_E2E_CDP || 'http://127.0.0.1:9223';
const mode = process.argv.includes('--dirty') ? 'dirty' : 'clean';
await fs.mkdir(output, { recursive: true });
const report = {
  startedAt: new Date().toISOString(), endpoint, mode, status: 'running',
  scope: 'Actual native close command, close-request handler, confirmation and destroy ACL; no IPC mocks or localStorage edits.',
  checks: [], pageErrors: [], screenshots: [],
};
let browser, page;

async function requestClose() {
  await page.evaluate(() => {
    void window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' })
      .catch(error => { window.__GARLIC_E2E_CLOSE_ERROR__ = String(error); });
  }).catch(error => { if (!page.isClosed()) throw error; });
}
async function capture(name) {
  const destination = path.join(output, name);
  await page.screenshot({ path: destination, fullPage: false });
  report.screenshots.push(destination);
}

try {
  browser = await chromium.connectOverCDP(endpoint, { timeout: 30000 });
  for (const context of browser.contexts()) {
    for (const candidate of context.pages()) {
      if (await candidate.evaluate(() => !!window.__TAURI_INTERNALS__).catch(() => false)) {
        page = candidate;
        break;
      }
    }
    if (page) break;
  }
  assert.ok(page, 'No native Tauri WebView page found at CDP endpoint');
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  assert.equal(await page.locator('.runtime-notice').count(), 0, 'Accept the runtime license explicitly before running the editor close regression');
  await page.locator('.app-shell').waitFor();
  await page.locator('.busy-indicator').waitFor({ state: 'hidden' });
  assert.doesNotMatch(await page.locator('.sidebar-project p').innerText(), /尚未保存更改/, 'Run this check with a fresh clean project');

  if (mode === 'dirty') {
    // A real reversible UI edit produces unsaved state without touching disk.
    const portrait = await page.locator('.screen').evaluate(element => Number.parseFloat(element.style.height) > Number.parseFloat(element.style.width));
    await page.locator('.orientation-toolbar').getByRole('button', { name: portrait ? /横屏/ : /竖屏/ }).click();
    await page.locator('.sidebar-project p').filter({ hasText: '尚未保存更改' }).waitFor();
    await requestClose();
    const dialog = page.locator('.form-modal');
    await dialog.getByRole('heading', { name: '关闭前有未保存更改' }).waitFor();
    await capture('03-native-dirty-close-confirm.png');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(page.isClosed(), false);
    assert.equal(await page.locator('.app-shell').isVisible(), true);
    assert.match(await page.locator('.sidebar-project p').innerText(), /尚未保存更改/);
    report.checks.push('Dirty close prompts; cancel keeps the native editor and unsaved state.');

    await requestClose();
    await dialog.getByRole('heading', { name: '关闭前有未保存更改' }).waitFor();
    const closed = page.waitForEvent('close', { timeout: 12000 });
    await Promise.all([
      closed,
      dialog.getByRole('button', { name: '放弃并关闭', exact: true }).click().catch(error => { if (!page.isClosed()) throw error; }),
    ]);
    report.checks.push('A subsequent close prompts again; explicit discard closes the actual page within 12 seconds.');
  } else {
    await capture('02-native-clean-before-close.png');
    const closed = page.waitForEvent('close', { timeout: 12000 });
    await Promise.all([closed, requestClose()]);
    report.checks.push('Clean editor closes through the actual Tauri close-request/destroy chain within 12 seconds.');
  }
  assert.equal(page.isClosed(), true);
  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error?.stack || String(error);
  if (page && !page.isClosed()) {
    report.visibleAlerts = await page.getByRole('alert').allTextContents().catch(() => []);
    report.closeCommandError = await page.evaluate(() => window.__GARLIC_E2E_CLOSE_ERROR__ || null).catch(() => null);
  }
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(error => { report.disconnectError = String(error); });
  report.finishedAt = new Date().toISOString();
  await fs.writeFile(path.join(output, 'close-' + mode + '-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
