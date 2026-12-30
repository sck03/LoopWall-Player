/**
 * Canvas/readability regression against an already running native Tauri release.
 * Start and size the isolated app separately, explicitly accept its runtime terms,
 * then run: node scripts/native-workspace-e2e.mjs [--small]
 *
 * No IPC mocks, file dialogs, device commands, license changes, window resizing,
 * application launches or application closes. Full mode edits only an initially
 * empty default project, then reloads the WebView to restore a clean default.
 * --small only measures the current default view and toggles focus/Escape.
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const workspace = path.resolve(import.meta.dirname, '..');
const output = path.join(workspace, 'validation/native-workspace');
const endpoint = process.env.GARLIC_E2E_CDP || 'http://127.0.0.1:9223';
const small = process.argv.includes('--small');
const mode = small ? 'small' : 'full';
await fs.mkdir(output, { recursive: true });
const report = {
  startedAt: new Date().toISOString(), endpoint, mode, status: 'running',
  scope: 'Actual native WebView UI; no IPC mocks, license changes, device actions, saved files, app launch or app close.',
  checks: [], drags: [], screenshots: [], pageErrors: [],
};
let browser, page, width = 'unknown', editsStarted = false;

async function settle() {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
}
async function capture(name) {
  const filename = path.join(output, `v${width}-${mode}-${name}.png`);
  await page.screenshot({ path: filename, fullPage: false });
  report.screenshots.push(filename);
}
async function dimensions() {
  return page.locator('.screen').evaluate(element => [Number.parseFloat(element.style.width), Number.parseFloat(element.style.height)]);
}
async function measureFit() {
  await settle();
  return page.locator('.canvas-workspace').evaluate(host => {
    const screen = host.querySelector('.screen-wrap').getBoundingClientRect();
    const viewport = host.getBoundingClientRect();
    return {
      screen: { width: screen.width, height: screen.height },
      host: { width: host.clientWidth, height: host.clientHeight },
      fits: screen.left >= viewport.left - 1 && screen.right <= viewport.right + 1 && screen.top >= viewport.top - 1 && screen.bottom <= viewport.bottom + 1,
    };
  });
}
async function assertCleanDefault() {
  assert.deepEqual(await dimensions(), [1080, 1920], 'Run with the default 1080x1920 project');
  assert.equal(await page.locator('.canvas-region').count(), 1, 'Run with one empty default region');
  assert.match(await page.locator('.statusbar').innerText(), /0\s*项资源\s*·\s*0\s*个播放项/, 'Run without user assets or playlist items');
  assert.equal((await page.locator('.sidebar-project p').innerText()).trim(), '新建本地工程', 'Run with a fresh, clean, unsaved default project');
}
async function restoreCleanDefault() {
  // The only discarded state belongs to this test: initial state was asserted empty.
  // Reload leaves persisted runtime consent alone and does not close the native app.
  const dismissOwnEdits = async dialog => {
    if (dialog.type() !== 'beforeunload') throw new Error(`Unexpected native browser dialog: ${dialog.type()}`);
    await dialog.accept();
  };
  page.on('dialog', dismissOwnEdits);
  try {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.locator('.app-shell').waitFor();
    await page.locator('.busy-indicator').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.runtime-notice').count(), 0, 'Existing explicit consent must remain accepted after reload');
    await assertCleanDefault();
    assert.equal(await page.locator('.app-shell.canvas-focused').count(), 0);
    assert.equal(await page.getByLabel('画布缩放比例').inputValue(), 'fit');
    report.restoredCleanDefault = true;
    editsStarted = false;
    await capture('restored-clean');
  } finally {
    page.off('dialog', dismissOwnEdits);
  }
}

try {
  browser = await chromium.connectOverCDP(endpoint, { timeout: 30000 });
  for (const context of browser.contexts()) {
    for (const candidate of context.pages()) {
      if (await candidate.evaluate(() => !!window.__TAURI_INTERNALS__).catch(() => false)) { page = candidate; break; }
    }
    if (page) break;
  }
  assert.ok(page, 'No native Tauri WebView page found at the CDP endpoint');
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  await page.locator('.runtime-notice, .app-shell').first().waitFor();
  assert.equal(await page.locator('.runtime-notice').count(), 0, 'Explicitly accept the runtime terms in the isolated app before running this test');
  await page.locator('.app-shell').waitFor();
  await page.locator('.busy-indicator').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.app-shell.canvas-focused').count(), 0, 'Start outside focus mode');
  await page.locator('nav').getByRole('button', { name: /播放编排/ }).click();
  report.viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, outerWidth, outerHeight, devicePixelRatio, url: location.href }));
  width = report.viewport.width;
  await assertCleanDefault();
  assert.equal(await page.getByLabel('画布缩放比例').inputValue(), 'fit', 'Start at automatic fit');

  report.inputFont = await page.locator('.region-properties input').first().evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize));
  assert.ok(report.inputFont >= 15, 'Editable fields must use at least 15px text');
  report.defaultFit = await measureFit();
  assert.equal(report.defaultFit.fits, true, JSON.stringify(report.defaultFit));
  assert.ok(report.defaultFit.screen.height >= 300, 'Portrait should occupy a useful amount of the available workspace');
  assert.ok(Math.abs(report.defaultFit.screen.height - (report.defaultFit.host.height - 40)) <= 2, 'Portrait should fill available height with only a 20px gutter');
  if (report.viewport.width >= 1400 && report.viewport.height >= 850) {
    assert.ok(report.defaultFit.screen.height >= 560, 'At the reference 1480px desktop, portrait must be substantially taller than the former 384px canvas');
  }
  await capture('portrait-fit');
  report.checks.push('Actual native viewport recorded; form text >=15px and portrait fills the remaining height with a 20px gutter.');

  await page.getByRole('button', { name: '专注画布', exact: true }).click();
  report.focusFit = await measureFit();
  assert.equal(report.focusFit.fits, true);
  assert.equal(await page.locator('.sidebar').isVisible(), false);
  assert.equal(await page.locator('.editor-properties').isVisible(), false);
  assert.ok(report.focusFit.host.width > report.defaultFit.host.width);
  assert.ok(report.focusFit.screen.height > report.defaultFit.screen.height);
  await capture('focus');
  await page.keyboard.press('Escape');
  await settle();
  assert.equal(await page.locator('.sidebar').isVisible(), true);
  assert.equal(await page.locator('.editor-properties').isVisible(), true);
  assert.equal((await measureFit()).fits, true);
  await assertCleanDefault();
  report.checks.push('Focus expands the canvas; Escape restores navigation/properties without editing the project.');

  if (!small) {
    const zoom = page.getByLabel('画布缩放比例');
    await zoom.selectOption('1');
    await settle();
    report.zoom100 = await page.locator('.canvas-workspace').evaluate(host => ({ width: host.scrollWidth, height: host.scrollHeight, viewportWidth: host.clientWidth, viewportHeight: host.clientHeight, transform: getComputedStyle(host.querySelector('.screen')).transform }));
    assert.ok(report.zoom100.width > report.zoom100.viewportWidth && report.zoom100.height > report.zoom100.viewportHeight, '100% needs both scroll axes at the reference window size');
    assert.match(report.zoom100.transform, /matrix\(1, 0, 0, 1,/);
    await page.locator('.canvas-workspace').evaluate(host => host.scrollTo(host.scrollWidth, host.scrollHeight));
    assert.equal(await page.locator('.canvas-workspace').evaluate(host => host.scrollTop > 0 && host.scrollLeft > 0), true);
    await capture('zoom-100-scroll');
    await zoom.selectOption('fit');
    await page.locator('.canvas-workspace').evaluate(host => host.scrollTo(0, 0));
    assert.equal((await measureFit()).fits, true);
    report.checks.push('100% is exact 1:1; both scroll axes are reachable and automatic fit restores the full canvas.');

    editsStarted = true;
    await page.locator('.orientation-toolbar').getByRole('button', { name: /横屏/ }).click();
    assert.deepEqual(await dimensions(), [1920, 1080]);
    report.landscapeFit = await measureFit();
    assert.equal(report.landscapeFit.fits, true);
    assert.ok(report.landscapeFit.screen.width > report.landscapeFit.screen.height);
    await capture('landscape');
    await page.getByRole('button', { name: '画布分辨率与背景', exact: true }).click();
    const settings = page.locator('.form-modal');
    await settings.getByLabel('宽度（像素）', { exact: true }).fill('1600');
    await settings.getByLabel('高度（像素）', { exact: true }).fill('1200');
    await settings.getByRole('button', { name: '确定', exact: true }).click();
    assert.deepEqual(await dimensions(), [1600, 1200]);
    report.customFit = await measureFit();
    assert.equal(report.customFit.fits, true);
    await capture('custom-1600x1200');
    await page.locator('.orientation-toolbar').getByRole('button', { name: /竖屏/ }).click();
    assert.deepEqual(await dimensions(), [1080, 1920]);
    assert.equal((await measureFit()).fits, true);
    report.checks.push('Landscape, custom 1600x1200, and restored portrait preserve their actual project dimensions.');

    await page.getByRole('button', { name: '添加分区', exact: true }).click();
    await settings.getByLabel('分区名称', { exact: true }).fill('原生缩放拖动验证');
    await settings.getByRole('button', { name: '确定', exact: true }).click();
    const properties = page.locator('.region-properties');
    for (const [name, value] of [['X', '120'], ['Y', '180'], ['宽度', '400'], ['高度', '500']]) await properties.getByLabel(name, { exact: true }).fill(value);
    for (const [scale, pixels, delta] of [['0.25', 25, 100], ['0.5', 40, 80], ['1', 30, 30]]) {
      await zoom.selectOption(scale);
      await page.locator('.canvas-workspace').evaluate(host => host.scrollTo(0, 0));
      await settle();
      const target = page.locator('.canvas-region.selected');
      const box = await target.boundingBox();
      assert.ok(box, 'Selected region must have visible geometry');
      const before = await target.evaluate(element => [Number.parseFloat(element.style.left), Number.parseFloat(element.style.top)]);
      const x = box.x + Math.min(45, box.width / 2), y = box.y + Math.min(45, box.height / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + pixels, y + pixels, { steps: 4 });
      await page.mouse.up();
      const after = await target.evaluate(element => [Number.parseFloat(element.style.left), Number.parseFloat(element.style.top)]);
      assert.deepEqual(after, [before[0] + delta, before[1] + delta], 'Screen movement must map to exact project pixels');
      await page.mouse.move(x + pixels + 10, y + pixels + 10);
      assert.deepEqual(await target.evaluate(element => [Number.parseFloat(element.style.left), Number.parseFloat(element.style.top)]), after, 'Moving after mouse release must not continue the drag');
      await page.getByRole('button', { name: '撤销 Ctrl+Z', exact: true }).click();
      assert.deepEqual(await target.evaluate(element => [Number.parseFloat(element.style.left), Number.parseFloat(element.style.top)]), before, 'One undo must restore the entire drag');
      report.drags.push({ scale: Number(scale), screenPixels: pixels, projectDelta: delta, before, after, undoRestored: true });
    }
    await zoom.selectOption('fit');
    await page.locator('.canvas-workspace').evaluate(host => host.scrollTo(0, 0));
    await settle();
    await capture('drag-verified');
    report.checks.push('25%, 50% and 100% drags use exact coordinates, stop on release, and undo as single operations.');
    await restoreCleanDefault();
    report.checks.push('Native WebView reloaded to a clean default 1080x1920 project; persisted explicit runtime consent remains unchanged.');
  }
  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error?.stack || String(error);
  process.exitCode = 1;
  if (page && !page.isClosed()) await capture('failure').catch(() => {});
} finally {
  if (page && !page.isClosed()) {
    if (editsStarted) {
      try { await restoreCleanDefault(); }
      catch (error) { report.cleanupError = error?.stack || String(error); report.status = 'failed'; process.exitCode = 1; }
    } else if (await page.locator('.app-shell.canvas-focused').count().catch(() => 0)) {
      await page.keyboard.press('Escape').catch(() => {});
    }
  }
  // connectOverCDP owns only this connection; close disconnects without quitting the app.
  if (browser) await browser.close().catch(error => { report.disconnectError = String(error); });
  report.finishedAt = new Date().toISOString();
  const serialized = JSON.stringify(report, null, 2);
  await fs.writeFile(path.join(output, `v${width}-${mode}-report.json`), serialized);
  await fs.writeFile(path.join(output, 'report.json'), serialized);
  console.log(serialized);
}
