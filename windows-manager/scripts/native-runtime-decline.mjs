/**
 * Real first-run refusal regression check for the native portable application.
 * Launch it with a fresh test profile and WebView2 CDP enabled on port 9223.
 * This script does not edit localStorage or intercept Tauri IPC. A successful
 * run closes the application through the actual "拒绝并退出" control.
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const workspace = path.resolve(import.meta.dirname, '..');
const output = path.join(workspace, 'validation/portable-smoke');
const endpoint = process.env.GARLIC_E2E_CDP || 'http://127.0.0.1:9223';
await fs.mkdir(output, { recursive: true });

const report = {
  startedAt: new Date().toISOString(),
  endpoint,
  status: 'running',
  scope: 'Actual native first-run refusal and page close; no IPC mocks or localStorage changes.',
  screenshot: path.join(output, '01-native-first-run.png'),
  checks: [],
};
let browser;
let page;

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
  const notice = page.locator('.runtime-notice');
  await notice.waitFor({ state: 'visible' });
  assert.equal(await page.locator('.app-shell').count(), 0, 'The editor must not mount before runtime consent');
  const checkbox = notice.getByRole('checkbox');
  assert.equal(await checkbox.count(), 1, 'Expected first-run consent checkbox');
  assert.equal(await checkbox.isChecked(), false, 'Consent must not be checked by default');
  assert.equal(await notice.getByRole('button', { name: '同意并继续', exact: true }).isDisabled(), true, 'Accept must be disabled before the checkbox is selected');
  report.licenseVersion = await notice.getAttribute('data-license-version');
  report.checks.push('Actual native first-run notice is visible; editor absent; checkbox unchecked and acceptance disabled.');
  await page.screenshot({ path: report.screenshot, fullPage: false });

  const closed = page.waitForEvent('close', { timeout: 12000 });
  // Await both promises together so a slow click or failed close cannot leave an
  // unhandled timeout rejection while collecting the actual on-screen error.
  try {
    await Promise.all([
      closed,
      notice.getByRole('button', { name: '拒绝并退出', exact: true }).click().catch(error => {
        // A native window can disappear before Playwright finishes its click
        // bookkeeping. The actual close event remains the required evidence.
        if (!page.isClosed()) throw error;
      }),
    ]);
  } catch (error) {
    if (!page.isClosed()) {
      const visibleError = await notice.getByRole('alert').allTextContents().catch(() => []);
      if (visibleError.length) report.visibleErrors = visibleError;
    }
    throw error;
  }
  assert.equal(page.isClosed(), true, 'Refusing the runtime license must close the actual native page');
  report.checks.push('Clicking refusal closes the actual native application page within 12 seconds.');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error?.stack || String(error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(error => { report.disconnectError = String(error); });
  report.finishedAt = new Date().toISOString();
  const reportPath = path.join(output, 'decline-report.json');
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log('Native refusal report: ' + reportPath);
}
