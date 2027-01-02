/** Headless check of the distributable's first-run runtime license gate. */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const output = path.join(root, 'validation/runtime-notice');
await fs.mkdir(output, { recursive: true });
const report = { startedAt: new Date().toISOString(), status: 'running', mode: 'Headless browser; no native dialog or Windows close test', checks: [] };
const server = http.createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const filename = path.resolve(dist, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!filename.startsWith(dist + path.sep)) { response.writeHead(403); response.end(); return; }
    const data = await fs.readFile(filename);
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(filename)] || 'application/octet-stream';
    response.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
    response.end(data);
  } catch { response.writeHead(404); response.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  let executablePath = process.env.GARLIC_E2E_BROWSER_PATH;
  if (!executablePath) {
    for (const candidate of [chromium.executablePath(), 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe']) {
      if (await fs.access(candidate).then(() => true, () => false)) { executablePath = candidate; break; }
    }
  }
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto('http://127.0.0.1:' + server.address().port);
  const notice = page.locator('.runtime-notice');
  await notice.waitFor();
  assert.equal(await page.locator('.app-shell').count(), 0);
  assert.equal(await notice.getByRole('button', { name: '同意并继续' }).isDisabled(), true);
  assert.match(await notice.locator('.runtime-eyebrow').innerText(), /LoopWall Manager/);
  assert.match(await notice.innerText(), /SmartScreen/);
  assert.ok((await notice.getByLabel('WebView2 完整许可条款').innerText()).length > 16000);
  await page.screenshot({ path: path.join(output, '01-first-run.png') });
  report.checks.push('Initial editor is not mounted; complete license and SmartScreen notice shown; accept disabled before checkbox.');

  // Approximate the client area below the title bar on a 1280 × 720 desktop with a taskbar.
  await page.setViewportSize({ width: 1280, height: 649 });
  const decline = notice.getByRole('button', { name: '拒绝并退出' });
  await page.keyboard.press('Shift+Tab');
  assert.equal(await decline.evaluate(button => button === document.activeElement), true);
  assert.ok(await notice.evaluate(panel =>
    panel.scrollWidth <= panel.clientWidth && panel.querySelector('footer').getBoundingClientRect().bottom <= innerHeight
  ));
  report.checks.push('First-run actions fit a short desktop and keyboard focus stays inside the dialog.');
  await decline.click();
  await notice.getByRole('alert').filter({ hasText: '编辑器保持关闭' }).waitFor();
  assert.equal(await page.locator('.app-shell').count(), 0);
  report.checks.push('Browser preview decline keeps the editor closed (native close is outside this headless test).');

  await notice.getByRole('checkbox').check();
  await notice.getByRole('button', { name: '同意并继续' }).click();
  await page.locator('.app-shell').waitFor();
  const accepted = await page.evaluate(() => JSON.parse(localStorage.getItem('garlic-manager.webview2-fixed-license')));
  assert.match(accepted.version, /^sha256:[a-f0-9]{64}$/);
  assert.ok(Number.isFinite(Date.parse(accepted.acceptedAt)));
  await page.reload();
  await page.locator('.app-shell').waitFor();
  assert.equal(await notice.count(), 0);
  report.checks.push('Explicit checkbox and acceptance persist version/time; reload enters editor with current consent.');

  await page.getByRole('button', { name: '关于与运行组件许可' }).click();
  await notice.waitFor();
  assert.equal(await page.locator('.app-shell').count(), 1);
  assert.equal(await notice.getByRole('checkbox').count(), 0);
  await page.screenshot({ path: path.join(output, '02-review.png') });
  await notice.getByRole('button', { name: '返回编辑器' }).click();
  assert.equal(await notice.count(), 0);
  report.checks.push('Sidebar reopens the same terms and returns without remounting the editor.');

  await page.evaluate(() => localStorage.setItem('garlic-manager.webview2-fixed-license', JSON.stringify({ version: 'older-terms', acceptedAt: new Date().toISOString() })));
  await page.reload();
  await notice.waitFor();
  assert.equal(await page.locator('.app-shell').count(), 0);
  assert.equal(await notice.getByRole('button', { name: '同意并继续' }).isDisabled(), true);
  report.checks.push('Earlier terms do not silently satisfy consent for the current license.');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error?.stack || String(error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
  report.finishedAt = new Date().toISOString();
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
