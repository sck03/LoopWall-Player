/** Headless checks for readable UI, responsive canvas fitting, zoom and drag coordinates. */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const output = path.join(root, 'validation/workspace-readability');
await fs.mkdir(output, { recursive: true });
const report = { startedAt: new Date().toISOString(), status: 'running', scope: 'Headless distributable frontend; no native/device IPC mocks or calls', viewports: [], checks: [], pageErrors: [] };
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
let browser, page;
async function settle() { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); }
async function measureFit() {
  await settle();
  return page.locator('.canvas-workspace').evaluate(host => {
    const screen = host.querySelector('.screen-wrap').getBoundingClientRect();
    const viewport = host.getBoundingClientRect();
    return { screen: { width: screen.width, height: screen.height }, host: { width: host.clientWidth, height: host.clientHeight }, fits: screen.left >= viewport.left - 1 && screen.right <= viewport.right + 1 && screen.top >= viewport.top - 1 && screen.bottom <= viewport.bottom + 1 };
  });
}
async function screenshot(filename) { await page.screenshot({ path: path.join(output, filename), fullPage: false }); }

try {
  let executablePath = process.env.GARLIC_E2E_BROWSER_PATH;
  if (!executablePath) {
    for (const candidate of [chromium.executablePath(), 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe']) {
      if (await fs.access(candidate).then(() => true, () => false)) { executablePath = candidate; break; }
    }
  }
  browser = await chromium.launch({ headless: true, executablePath });
  page = await browser.newPage({ viewport: { width: 1480, height: 940 } });
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.locator('.runtime-notice').waitFor();
  await page.locator('.runtime-notice').getByRole('checkbox').check();
  await page.getByRole('button', { name: '同意并继续', exact: true }).click();
  await page.locator('.app-shell').waitFor();

  for (const viewport of [{ width: 1920, height: 1080 }, { width: 1480, height: 940 }, { width: 1440, height: 900 }, { width: 1366, height: 768 }, { width: 1100, height: 700 }, { width: 900, height: 650 }]) {
    await page.setViewportSize(viewport);
    const fit = await measureFit();
    assert.equal(fit.fits, true, JSON.stringify({ viewport, fit }));
    assert.ok(fit.screen.height > 300, 'Portrait should use a useful amount of the available workspace');
    if (viewport.width === 1480) assert.ok(fit.screen.height >= 540, 'At the reference desktop size portrait should be materially taller than the former 384px canvas');
    const font = await page.locator('.region-properties input').first().evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize));
    assert.ok(font >= 15, 'Editable fields should be at least 15px');
    assert.ok(await page.getByRole('button', { name: '专注画布', exact: true }).isVisible());
    await screenshot(`portrait-${viewport.width}x${viewport.height}.png`);
    report.viewports.push({ ...viewport, ...fit, fieldFont: font });
  }
  report.checks.push('Portrait canvas fits six window sizes; form text >=15px and focus control remains reachable.');

  await page.setViewportSize({ width: 1480, height: 940 });
  await page.getByRole('button', { name: '专注画布', exact: true }).click();
  const focused = await measureFit();
  assert.equal(focused.fits, true);
  assert.equal(await page.locator('.sidebar').isVisible(), false);
  assert.equal(await page.locator('.editor-properties').isVisible(), false);
  await screenshot('focus-portrait.png');
  await page.getByRole('button', { name: '退出专注', exact: true }).click();
  assert.equal(await page.locator('.editor-properties').isVisible(), true);
  report.checks.push('Focus expands the workspace and restores navigation/properties without changing the project.');

  const zoom = page.getByLabel('画布缩放比例');
  await zoom.selectOption('1');
  const overflow = await page.locator('.canvas-workspace').evaluate(host => ({ width: host.scrollWidth, height: host.scrollHeight, viewportWidth: host.clientWidth, viewportHeight: host.clientHeight, scale: getComputedStyle(host.querySelector('.screen')).transform }));
  assert.ok(overflow.height > overflow.viewportHeight && overflow.width > overflow.viewportWidth);
  assert.match(overflow.scale, /matrix\(1, 0, 0, 1,/);
  await page.locator('.canvas-workspace').evaluate(host => host.scrollTo({ left: host.scrollWidth, top: host.scrollHeight }));
  assert.ok(await page.locator('.canvas-workspace').evaluate(host => host.scrollTop > 0 && host.scrollLeft > 0));
  await page.getByRole('button', { name: '缩小画布', exact: true }).click();
  assert.equal(await zoom.inputValue(), '0.75');
  await page.getByRole('button', { name: '放大画布', exact: true }).click();
  assert.equal(await zoom.inputValue(), '1');
  await zoom.selectOption('fit');
  await page.locator('.canvas-workspace').evaluate(host => host.scrollTo(0, 0));
  assert.equal((await measureFit()).fits, true);
  report.checks.push('100% is exact 1:1 with both scroll axes accessible; +/- and fit restore the expected scale.');

  await page.locator('.orientation-toolbar').getByRole('button', { name: /横屏/ }).click();
  const landscape = await measureFit();
  assert.equal(landscape.fits, true);
  assert.ok(landscape.screen.width > landscape.screen.height);
  await screenshot('landscape-1480x940.png');
  await page.getByRole('button', { name: '画布分辨率与背景', exact: true }).click();
  const settings = page.locator('.form-modal');
  await settings.getByLabel('宽度（像素）', { exact: true }).fill('1600');
  await settings.getByLabel('高度（像素）', { exact: true }).fill('1200');
  await settings.getByRole('button', { name: '确定', exact: true }).click();
  assert.equal((await measureFit()).fits, true);
  assert.deepEqual(await page.locator('.screen').evaluate(element => [Number.parseFloat(element.style.width), Number.parseFloat(element.style.height)]), [1600, 1200]);
  await page.locator('.orientation-toolbar').getByRole('button', { name: /竖屏/ }).click();
  report.checks.push('Landscape and custom 1600×1200 layouts fit without modifying their physical pixel dimensions.');

  await page.getByRole('button', { name: '添加分区', exact: true }).click();
  await settings.getByLabel('分区名称', { exact: true }).fill('缩放拖动验证');
  await settings.getByRole('button', { name: '确定', exact: true }).click();
  const properties = page.locator('.region-properties');
  for (const [name, value] of [['X', '120'], ['Y', '180'], ['宽度', '400'], ['高度', '500']]) await properties.getByLabel(name, { exact: true }).fill(value);
  for (const [scale, pixels, expectedDelta] of [['0.25', 25, 100], ['0.5', 40, 80], ['1', 30, 30]]) {
    await zoom.selectOption(scale);
    await settle();
    await page.locator('.canvas-workspace').evaluate(host => host.scrollTo(0, 0));
    const target = page.locator('.canvas-region.selected');
    const box = await target.boundingBox();
    const before = await target.evaluate(element => [Number.parseFloat(element.style.left), Number.parseFloat(element.style.top)]);
    await page.mouse.move(box.x + Math.min(45, box.width / 2), box.y + Math.min(45, box.height / 2));
    await page.mouse.down();
    await page.mouse.move(box.x + Math.min(45, box.width / 2) + pixels, box.y + Math.min(45, box.height / 2) + pixels, { steps: 4 });
    await page.mouse.up();
    const after = await target.evaluate(element => [Number.parseFloat(element.style.left), Number.parseFloat(element.style.top)]);
    assert.deepEqual(after, [before[0] + expectedDelta, before[1] + expectedDelta], 'Drag must convert screen pixels using the actual zoom');
    await page.getByRole('button', { name: '撤销 Ctrl+Z', exact: true }).click();
    assert.deepEqual(await target.evaluate(element => [Number.parseFloat(element.style.left), Number.parseFloat(element.style.top)]), before);
  }
  await zoom.selectOption('fit');
  await screenshot('drag-verified.png');
  report.checks.push('At 25%, 50% and 100%, pointer drags map to correct project pixels and undo restores coordinates.');

  await page.locator('nav').getByRole('button', { name: /设备文件/ }).click();
  await page.getByRole('button',{ name:'高级设置',exact:true }).click();
  await page.getByText('本机数据目录', { exact: true }).waitFor();
  assert.equal(await page.locator('.local-storage-info code').innerText(), '程序目录/data');
  await page.getByLabel('广告机存储根目录', { exact: true }).waitFor();
  report.checks.push('Device settings distinguish local application data from the advertisement device storage root.');
  const config = JSON.parse(await fs.readFile(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
  const main = config.app.windows.find(window => window.label === 'main');
  assert.ok(main.preventOverflow, 'The initial native window must respect the monitor work area');
  await page.setViewportSize({ width: main.minWidth, height: main.minHeight });
  await page.locator('nav').getByRole('button', { name: /播放排期/ }).click();
  const schedule = page.locator('.schedule-page');
  await schedule.locator('.empty').waitFor();
  await settle();
  assert.ok(await schedule.evaluate(panel =>
    panel.scrollHeight <= panel.clientHeight + 1 && panel.scrollWidth <= panel.clientWidth + 1
  ), 'The outer page should scroll without clipping the empty schedule or its instructions');
  report.checks.push('Schedule fits the minimum native window with the instructions reachable.');
  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error?.stack || String(error); process.exitCode = 1;
  if (page) await screenshot('failure.png').catch(() => {});
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
  report.finishedAt = new Date().toISOString();
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
