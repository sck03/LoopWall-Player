/**
 * Native Tauri/WebView2 smoke + integration validation.
 * Start the release app with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223
 * then: node scripts/native-e2e.mjs
 *
 * Only the native file chooser selection is injected. UI clicks still invoke the real
 * Rust file/project commands. Device actions are restricted to connect/list queries.
 * No deploy/apply/upload/delete/move command is used.
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const workspace = path.resolve(import.meta.dirname, '..');
const output = path.resolve(process.env.GARLIC_E2E_OUTPUT || path.join(workspace, 'validation/native-e2e'));
const endpoint = process.env.GARLIC_E2E_CDP || 'http://127.0.0.1:9223';
const skipDevice = process.argv.includes('--skip-device') || process.env.GARLIC_E2E_SKIP_DEVICE === '1';
const acceptRuntimeLicense = process.env.GARLIC_E2E_ACCEPT_RUNTIME === '1';
await fs.mkdir(output, { recursive: true });
const fixtureRoot = path.join(output, 'fixtures');
await fs.mkdir(path.join(fixtureRoot, 'web/resources'), { recursive: true });
await fs.writeFile(path.join(fixtureRoot, 'welcome.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1500"><rect width="1080" height="1500" fill="#13564b"/><circle cx="750" cy="350" r="250" fill="#32aa8f"/><text x="75" y="750" fill="white" font-family="Segoe UI" font-size="72">Native E2E</text></svg>');
await fs.writeFile(path.join(fixtureRoot, 'web/index.html'), '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Garlic native preview fixture</title><link rel="stylesheet" href="resources/style.css"><body><h1>离线网页验证</h1><p id="result">正在加载脚本</p><script src="resources/script.js"></script></body></html>');
await fs.writeFile(path.join(fixtureRoot, 'web/resources/style.css'), 'body{margin:0;padding:50px;background:rgb(12,40,44);color:#b1eed8;font:24px "Segoe UI","Microsoft YaHei",sans-serif}h1{font-size:42px}');
await fs.writeFile(path.join(fixtureRoot, 'web/resources/script.js'), 'document.getElementById("result").textContent="相对资源脚本已加载";window.fixtureScriptLoaded=true;');
await fs.copyFile(path.join(workspace, 'examples/assets/test-h264.mp4'), path.join(fixtureRoot, 'test-h264.mp4'));

const report = {
  startedAt: new Date().toISOString(), endpoint, output,
  status: 'running',
  scope: { nativeApplication: true, nativeFileDialog: 'Path selection injected at IPC transport for the dialog plugin only; native chooser window itself is not covered. Frozen Tauri internals are unchanged.', device: skipDevice ? 'Skipped by explicit option' : 'Read-only connect and directory list; no playback change' },
  steps: [], consoleErrors: [], pageErrors: [], screenshots: [],
};
let browser, page, originalSettings;

async function screenshot(name) {
  const destination = path.join(output, name + '.png');
  await page.screenshot({ path: destination, fullPage: false });
  report.screenshots.push(destination);
}
async function step(name, kind, task) {
  const started = Date.now();
  try {
    const detail = await task();
    report.steps.push({ name, kind, status: 'passed', durationMs: Date.now() - started, detail });
    console.log('PASS ' + name);
    return detail;
  } catch (error) {
    const detail = error?.stack || String(error);
    report.steps.push({ name, kind, status: 'failed', durationMs: Date.now() - started, detail });
    if (page) await screenshot('failure-' + String(report.steps.length).padStart(2, '0')).catch(() => {});
    throw error;
  }
}
async function invoke(command, args = {}) {
  return await page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
}
async function queueDialog(kind, value) {
  await page.evaluate(({ kind, value }) => { window.__GARLIC_E2E_DIALOGS__[kind].push(value); }, { kind, value });
}
async function waitIdle() {
  await page.locator('.busy-indicator').waitFor({ state: 'hidden', timeout: 90000 });
}
async function navigate(name) {
  await page.locator('nav').getByRole('button', { name: new RegExp(name) }).click();
  await page.locator('h1').filter({ hasText: name }).waitFor();
}
async function canvasSize() {
  return await page.locator('.screen').evaluate(element => ({ width: Number.parseFloat(element.style.width), height: Number.parseFloat(element.style.height) }));
}
async function regionGeometry(index) {
  return await page.locator('.canvas-region').nth(index).evaluate(element => Object.fromEntries(['left', 'top', 'width', 'height'].map(key => [key, Number.parseFloat(element.style[key])])));
}
async function openProjectUi(filename) {
  await queueDialog('open', filename);
  await page.getByRole('button', { name: '打开', exact: true }).click();
  const discard = page.locator('.form-modal').getByRole('button', { name: '继续', exact: true });
  if (await discard.isVisible().catch(() => false)) await discard.click();
  await waitIdle();
}

try {
  browser = await chromium.connectOverCDP(endpoint, { timeout: 30000 });
  const contexts = browser.contexts();
  for (const context of contexts) for (const candidate of context.pages()) {
    const matches = await candidate.evaluate(() => !!window.__TAURI_INTERNALS__).catch(() => false);
    if (matches) { page = candidate; break; }
  }
  assert.ok(page, 'No native Tauri WebView page found at CDP endpoint');
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push({ text: message.text(), location: message.location() }); });
  await page.locator('.app-shell, .runtime-notice').first().waitFor();
  const runtimeNotice = page.locator('.runtime-notice');
  if (await runtimeNotice.isVisible()) {
    report.runtimeLicense = {
      shown: true,
      version: await runtimeNotice.getAttribute('data-license-version'),
      acceptanceExplicitlyEnabled: acceptRuntimeLicense,
    };
    assert.ok(acceptRuntimeLicense, 'Runtime license is shown. This test may accept only when GARLIC_E2E_ACCEPT_RUNTIME=1 is explicitly configured.');
    assert.equal(await page.locator('.app-shell').count(), 0, 'The editor must not mount before explicit runtime consent');
    await runtimeNotice.getByRole('checkbox').check();
    await runtimeNotice.getByRole('button', { name: '同意并继续', exact: true }).click();
    report.runtimeLicense.acceptedAt = new Date().toISOString();
  } else {
    report.runtimeLicense = { shown: false, acceptanceExplicitlyEnabled: acceptRuntimeLicense, reason: 'The portable data directory already contains acceptance of the current runtime license.' };
  }
  await page.locator('.app-shell').waitFor();
  await waitIdle();
  originalSettings = await invoke('get_settings');
  const deviceAddress = process.env.GARLIC_E2E_DEVICE?.trim() || originalSettings.address?.trim() || '';
  assert.ok(skipDevice || deviceAddress, 'Set GARLIC_E2E_DEVICE or explicitly configure a device address before running device checks; use --skip-device to run without device access.');
  await page.evaluate(() => {
    // Tauri intentionally freezes its public invoke/IPC functions. Keep that protection
    // intact and inject only the native chooser result at its transport boundary.
    const previous = window.__GARLIC_E2E_TRANSPORTS__;
    if (previous) {
      window.fetch = previous.fetch;
      window.chrome.webview.postMessage = previous.postMessage;
    }
    const originals = {
      fetch: window.fetch,
      postMessage: window.chrome.webview.postMessage,
    };
    window.__GARLIC_E2E_TRANSPORTS__ = originals;
    window.__GARLIC_E2E_DIALOGS__ = { open: [], save: [], calls: [] };
    const selectDialog = command => {
      const kind = command === 'plugin:dialog|open' ? 'open' : command === 'plugin:dialog|save' ? 'save' : null;
      if (!kind) return null;
      const queue = window.__GARLIC_E2E_DIALOGS__[kind];
      if (!queue.length) return { ok: false, value: 'Unexpected native dialog in E2E: ' + command };
      const value = queue.shift();
      window.__GARLIC_E2E_DIALOGS__.calls.push({ command, value });
      return { ok: true, value };
    };
    window.fetch = async function (input, init) {
      const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, location.href);
      if (url.hostname === 'ipc.localhost') {
        const selection = selectDialog(decodeURIComponent(url.pathname.slice(1)));
        if (selection) return new Response(JSON.stringify(selection.value), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Tauri-Response': selection.ok ? 'ok' : 'error' },
        });
      }
      return originals.fetch.call(this, input, init);
    };
    // WebView2 may use postMessage instead of the IPC custom protocol. Cover the
    // same two dialog commands there without intercepting any application command.
    window.chrome.webview.postMessage = function (message) {
      let payload;
      try { payload = typeof message === 'string' ? JSON.parse(message) : message; } catch { /* native non-JSON message */ }
      const selection = payload && selectDialog(payload.cmd);
      if (selection) {
        queueMicrotask(() => window.__TAURI_INTERNALS__.runCallback(selection.ok ? payload.callback : payload.error, selection.value));
        return;
      }
      return originals.postMessage.call(this, message);
    };
    if (Object.getOwnPropertyDescriptor(window.__TAURI_INTERNALS__, 'invoke').writable) throw new Error('Expected frozen Tauri invoke');
  });
  const fixture = {
    version: 1, name: '原生端到端验证', width: 1080, height: 1920, background: '#101b24', smilMode: 'generated',
    regions: [
      { id: 'main', name: '主画面', x: 0, y: 0, width: 1080, height: 1500, z: 0, fit: 'meet', repeat: 'indefinite', items: [{ id: 'welcome-item', assetId: 'welcome', duration: '10s', repeat: '1' }] },
      { id: 'web', name: '网页分区', x: 0, y: 1500, width: 1080, height: 420, z: 1, fit: 'fill', repeat: 'indefinite', items: [{ id: 'web-item', assetId: 'web', duration: 'indefinite', repeat: '1' }] },
    ],
    assets: [
      { id: 'welcome', name: '验证图片.svg', kind: 'image', source: path.join(fixtureRoot, 'welcome.svg'), entry: '', devicePath: '/sdcard/garlic-player/manager-validation/welcome.svg', isDirectory: false },
      { id: 'web', name: '离线网页验证', kind: 'web', source: path.join(fixtureRoot, 'web'), entry: 'index.html', devicePath: '/sdcard/garlic-player/manager-validation/web/index.html', isDirectory: true },
      { id: 'video', name: '原创 H.264 测试视频', kind: 'video', source: path.join(fixtureRoot, 'test-h264.mp4'), entry: '', devicePath: '/sdcard/garlic-player/manager-validation/test-h264.mp4', isDirectory: false },
    ],
    device: { ...originalSettings, address: deviceAddress || '192.0.2.10:5555', root: '/sdcard/garlic-player', smilPath: '/sdcard/garlic-player/manager-validation/e2e-never-applied.smil' },
  };
  const fixturePath = path.join(output, 'fixture.garlic.json');
  const savedPath = path.join(output, 'saved-from-ui.garlic.json');
  const smilPath = path.join(output, 'exported-from-ui.smil');
  await fs.writeFile(fixturePath, JSON.stringify(fixture, null, 2));

  await step('Native app loaded; real Rust project open from UI', 'ui+backend', async () => {
    assert.equal(await page.locator('.environment-banner').count(), 0, 'Desktop app should not display browser preview banner');
    await openProjectUi(fixturePath);
    await page.locator('.sidebar-project strong').filter({ hasText: fixture.name }).waitFor();
    assert.deepEqual(await canvasSize(), { width: 1080, height: 1920 });
    assert.equal(await page.locator('.canvas-region').count(), 2);
    await screenshot('01-native-portrait');
    return { projectPath: fixturePath, regionCount: 2 };
  });

  await step('Landscape and portrait presets scale existing regions', 'ui', async () => {
    await page.locator('.orientation-toolbar').getByRole('button', { name: /横屏/ }).click();
    assert.deepEqual(await canvasSize(), { width: 1920, height: 1080 });
    assert.deepEqual(await regionGeometry(0), { left: 0, top: 0, width: 1920, height: 844 });
    assert.deepEqual(await regionGeometry(1), { left: 0, top: 844, width: 1920, height: 236 });
    await screenshot('02-native-landscape');
    await page.locator('.orientation-toolbar').getByRole('button', { name: /竖屏/ }).click();
    assert.deepEqual(await canvasSize(), { width: 1080, height: 1920 });
    const main = await regionGeometry(0);
    assert.ok(Math.abs(main.height - 1500) <= 1, 'Roundtrip scaling should stay within integer rounding');
    return { landscape: '1920×1080', portrait: '1080×1920', systemRotation: 'untouched' };
  });

  await step('Custom resolution keeps proportional coordinates', 'ui', async () => {
    await page.getByRole('button', { name: '画布分辨率与背景', exact: true }).click();
    const dialog = page.locator('.form-modal');
    await dialog.getByLabel('宽度（像素）', { exact: true }).fill('1280');
    await dialog.getByLabel('高度（像素）', { exact: true }).fill('720');
    await dialog.getByRole('button', { name: '确定', exact: true }).click();
    assert.deepEqual(await canvasSize(), { width: 1280, height: 720 });
    assert.equal((await regionGeometry(0)).width, 1280);
    await page.locator('.orientation-toolbar').getByRole('button', { name: /竖屏/ }).click();
  });

  await step('Add region, edit position, drag and undo', 'ui', async () => {
    await page.getByRole('button', { name: '添加分区', exact: true }).click();
    const dialog = page.locator('.form-modal');
    await dialog.getByLabel('分区名称', { exact: true }).fill('验证附加分区');
    await dialog.getByRole('button', { name: '确定', exact: true }).click();
    assert.equal(await page.locator('.canvas-region').count(), 3);
    await page.locator('.region-properties').getByLabel('X', { exact: true }).fill('120');
    await page.locator('.region-properties').getByLabel('Y', { exact: true }).fill('180');
    await page.locator('.region-properties').getByLabel('Y', { exact: true }).press('Tab');
    assert.deepEqual({ left: (await regionGeometry(2)).left, top: (await regionGeometry(2)).top }, { left: 120, top: 180 });
    const selected = page.locator('.canvas-region.selected');
    const box = await selected.boundingBox();
    assert.ok(box && box.width > 20 && box.height > 20);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 18, box.y + box.height / 2 + 12, { steps: 4 });
    await page.mouse.up();
    assert.ok((await regionGeometry(2)).left > 120, 'Dragging should update project coordinates');
    await page.getByRole('button', { name: '撤销 Ctrl+Z', exact: true }).click();
    assert.equal((await regionGeometry(2)).left, 120);
    await screenshot('03-native-regions');
  });

  await step('Local webpage preview resolves relative CSS and script', 'ui+backend', async () => {
    await navigate('素材资源');
    await page.locator('.source-row').filter({ hasText: '离线网页验证' }).click();
    await page.getByRole('button', { name: '预览内容', exact: true }).click();
    const frame = page.frameLocator('.preview-content iframe');
    await frame.getByText('相对资源脚本已加载', { exact: true }).waitFor();
    assert.equal(await frame.locator('body').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(12, 40, 44)');
    const frameUrl = await page.locator('.preview-content iframe').getAttribute('src');
    assert.ok(frameUrl && /^http:\/\/127\.0\.0\.1:\d+\//.test(frameUrl));
    assert.notEqual(new URL(frameUrl).origin, new URL(page.url()).origin);
    const ipc = await frame.locator('body').evaluate(async () => {
      const internalsType = typeof window.__TAURI_INTERNALS__;
      const globalType = typeof window.__TAURI__;
      if (!window.__TAURI_INTERNALS__ || typeof window.__TAURI_INTERNALS__.invoke !== 'function') {
        return { internalsType, globalType, invokeAvailable: false, backendAccessible: false, result: 'IPC bridge absent' };
      }
      const result = await Promise.race([
        window.__TAURI_INTERNALS__.invoke('get_settings').then(() => ({ status: 'allowed' }), error => ({ status: 'denied', error: String(error) })),
        new Promise(resolve => setTimeout(() => resolve({ status: 'timeout' }), 6000)),
      ]);
      return { internalsType, globalType, invokeAvailable: true, backendAccessible: result.status === 'allowed', result };
    });
    assert.equal(ipc.backendAccessible, false, 'Untrusted preview iframe must not access native settings/files/device IPC');
    if (ipc.invokeAvailable) assert.equal(ipc.result.status, 'denied', 'An exposed IPC bridge must explicitly reject the preview frame origin');
    await screenshot('04-native-web-preview');
    await page.getByRole('button', { name: '关闭预览', exact: true }).click();
    return { frameUrl, relativeStyleAndScript: true, separateOrigin: true, ipcIsolation: ipc };
  });

  await step('Image preview decodes the actual local asset', 'ui+backend', async () => {
    await page.locator('.source-row').filter({ hasText: '验证图片.svg' }).click();
    await page.getByRole('button', { name: '预览内容', exact: true }).click();
    await page.locator('.preview-content img').waitFor();
    await page.waitForFunction(() => { const image = document.querySelector('.preview-content img'); return image?.complete && image.naturalWidth > 0; });
    assert.equal(await page.locator('.preview-content img').evaluate(image => image.naturalWidth), 1080);
    await screenshot('05-native-image-preview');
    await page.getByRole('button', { name: '关闭预览', exact: true }).click();
  });

  await step('Native H.264 video metadata, playback and seek', 'ui+backend+native-media', async () => {
    await page.locator('.source-row').filter({ hasText: '原创 H.264 测试视频' }).click();
    await page.getByRole('button', { name: '预览内容', exact: true }).click();
    const video = page.locator('.preview-content video');
    await video.waitFor();
    await page.waitForFunction(() => {
      const video = document.querySelector('.preview-content video');
      return video?.readyState >= 1 && Number.isFinite(video.duration) && video.videoWidth > 0;
    });
    const metadata = await video.evaluate(video => ({ width: video.videoWidth, height: video.videoHeight, duration: video.duration, readyState: video.readyState }));
    assert.equal(metadata.width, 640);
    assert.equal(metadata.height, 360);
    assert.ok(Math.abs(metadata.duration - 4) < 0.25, 'Expected approximately 4 seconds of actual H.264 media');
    await video.evaluate(async video => { video.muted = true; video.currentTime = 0; await video.play(); });
    await page.waitForFunction(() => {
      const video = document.querySelector('.preview-content video');
      return video && !video.paused && video.currentTime > 0.3;
    });
    const progressedTo = await video.evaluate(video => video.currentTime);
    const soughtTo = await video.evaluate(video => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Native video seek event timed out')), 10000);
      video.pause();
      video.addEventListener('seeked', () => { clearTimeout(timeout); resolve(video.currentTime); }, { once: true });
      video.currentTime = 2.5;
    }));
    assert.ok(Math.abs(soughtTo - 2.5) < 0.15, 'Native video should seek close to requested position');
    await screenshot('05b-native-video-preview');
    await page.getByRole('button', { name: '关闭预览', exact: true }).click();
    // Preserve subsequent playlist test's intended image selection.
    await page.locator('.source-row').filter({ hasText: '验证图片.svg' }).click();
    return { ...metadata, progressedTo, soughtTo, audioTrack: 'none (source fixture)', source: 'original 4s H.264 Baseline fixture' };
  });

  await step('Add playlist item and configure calendar with overnight slot', 'ui', async () => {
    await page.getByRole('button', { name: '加入播放列表', exact: true }).click();
    const fill = page.getByRole('checkbox', { name: '切换时保留画面至下一项' });
    assert.equal(await fill.isChecked(), false);
    await fill.check();
    await page.getByRole('checkbox', { name: '为此内容指定日期与时段' }).check();
    const fields = page.locator('.schedule-fields');
    await fields.getByLabel('开始日期', { exact: true }).fill('2026-12-28');
    await fields.getByLabel('结束日期', { exact: true }).fill('2027-01-07');
    await fields.getByLabel('每日开始', { exact: true }).fill('22:00');
    await fields.getByLabel('每日结束', { exact: true }).fill('02:00');
    await fields.locator('.weekdays').getByRole('button', { name: '一', exact: true }).click();
    await fields.locator('.weekdays').getByRole('button', { name: '三', exact: true }).click();
    await fields.getByLabel('重叠时的优先级（高数值优先）', { exact: true }).fill('20');
    await fields.getByText('跨午夜，结束于次日。日期与星期按开始日计算。', { exact: true }).waitFor();
    await navigate('播放排期');
    const row = page.locator('.schedule-row').filter({ hasText: '验证附加分区' });
    assert.equal(await row.count(), 1);
    assert.match(await row.innerText(), /22:00.*02:00/s);
    assert.match(await row.innerText(), /一、三/);
    assert.match(await row.innerText(), /20/);
    await screenshot('06-native-schedule');
  });

  await step('Compile SMIL from actual UI and export using Rust', 'ui+backend', async () => {
    await page.getByRole('button', { name: /准备投放/ }).click();
    await waitIdle();
    const editor = page.getByRole('textbox', { name: 'SMIL XML 文档' });
    await editor.waitFor();
    const xml = await editor.inputValue();
    assert.match(xml, /<smil(?:\s|>)/);
    assert.match(xml, /width="1080"/);
    assert.match(xml, /height="1920"/);
    assert.match(xml, /manager-validation\/web\/index\.html/);
    assert.match(xml, /(?:wallclock|expr|excl)/, 'Calendar must produce executable SMIL timing structure');
    assert.equal(xml.match(/fill="transition"/g)?.length, 1);
    assert.doesNotMatch(xml, /gm:project|urn:garlic-windows-manager:project|[A-Za-z]:\\/);
    assert.ok(!fixture.device.address || !xml.includes(fixture.device.address));
    await page.getByRole('button', { name: '验证 XML', exact: true }).click();
    await waitIdle();
    await queueDialog('save', smilPath);
    await page.getByRole('button', { name: '导出 SMIL', exact: true }).click();
    await waitIdle();
    const exported = await fs.readFile(smilPath, 'utf8');
    assert.equal(exported, xml);
    await screenshot('07-native-smil');
    return { bytes: Buffer.byteLength(xml), path: smilPath };
  });

  await step('Save and reopen the edited project from UI', 'ui+backend', async () => {
    await queueDialog('save', savedPath);
    await page.getByRole('button', { name: '另存工程 Ctrl+Shift+S', exact: true }).click();
    await waitIdle();
    const saved = JSON.parse(await fs.readFile(savedPath, 'utf8'));
    assert.equal(saved.width, 1080);
    assert.equal(saved.height, 1920);
    assert.equal(saved.regions.length, 3);
    assert.equal(saved.regions[2].items[0].schedule.startTime, '22:00');
    assert.equal(saved.regions[2].items[0].transitionFill, true);
    assert.deepEqual(saved.regions[2].items[0].schedule.weekdays, [1, 3]);
    await openProjectUi(savedPath);
    assert.deepEqual(await canvasSize(), { width: 1080, height: 1920 });
    assert.equal(await page.locator('.region-tabs button').count(), 3);
    assert.match(await page.locator('.sidebar-project p').innerText(), /已保存/);
    await screenshot('08-native-reopened');
    return { path: savedPath, regionCount: saved.regions.length, calendarPreserved: true };
  });

  await step('Reopen exported SMIL and bundled projects with the packaged compiler', 'backend', async () => {
    const exported = await fs.readFile(smilPath, 'utf8');
    const imported = await invoke('import_smil', { xml: exported });
    assert.equal(imported.smilMode, 'generated');
    assert.equal(imported.regions[2].items[0].transitionFill, true);
    assert.equal((await invoke('compile_smil', { project: imported })).xml, exported);
    const examples = path.resolve(process.env.GARLIC_E2E_EXAMPLES || path.join(workspace, 'examples'));
    const programs = [];
    for (const name of ['portrait', 'landscape']) {
      const file = path.join(examples, name);
      const project = await invoke('load_project', { path: file + '.garlic.json' });
      const xml = (await fs.readFile(file + '.smil', 'utf8')).replaceAll('\r\n', '\n');
      const compiled = await invoke('compile_smil', { project });
      assert.equal(compiled.xml, xml);
      assert.doesNotMatch(xml, /fill="transition"|gm:project|\.svg/i);
      await invoke('validate_smil', { xml });
      const reopened = await invoke('import_smil', { xml });
      assert.equal(reopened.smilMode, 'generated');
      assert.equal((await invoke('compile_smil', { project: reopened })).xml, xml);
      programs.push({ name, width: project.width, height: project.height, bytes: Buffer.byteLength(xml) });
    }
    return { programs, transitionFill: true, privateProjectDataInSmil: false };
  });

  await step('Advanced imported XML remains byte-for-byte unchanged', 'backend', async () => {
    const raw = '<?xml version="1.0"?><smil xmlns:custom="urn:e2e"><head><layout><root-layout width="1080" height="1920"/></layout><custom:metadata keep="yes">原始内容</custom:metadata></head><body><ref src="/sdcard/garlic-player/bridge-display.html" type="text/html" dur="indefinite" custom:flag="untouched"/></body></smil>';
    const imported = await invoke('import_smil', { xml: raw });
    assert.equal(imported.smilMode, 'preserve');
    const generated = await invoke('compile_smil', { project: imported });
    assert.equal(generated.xml, raw);
    await assert.rejects(() => invoke('validate_smil', { xml: '<smil><body></smil>' }));
    return { preservation: 'exact', malformedXmlRejected: true };
  });

  if (!skipDevice) {
    await step('Read-only device connection and real directory listing from UI', 'ui+backend-readonly-device', async () => {
      await navigate('设备文件');
      await page.getByRole('button', { name: '连接设备', exact: true }).click();
      await waitIdle();
      await page.locator('.device-info-strip').waitFor({ timeout: 45000 });
      const info = await page.locator('.device-info-strip').innerText();
      assert.match(info, /Android/);
      const rendered = page.locator('.file-virtual [role="listitem"]');
      const rows = Number(await rendered.first().getAttribute("aria-setsize"));
      assert.ok(await rendered.count() <= rows, "Only visible rows and the scroll buffer are mounted");
      assert.ok(rows > 0, 'Expected actual files in existing player storage directory');
      const listed = await invoke('list_directory', { config: fixture.device, path: fixture.device.root });
      assert.ok(Array.isArray(listed) && listed.length > 0);
      assert.equal(rows, listed.length);
      await screenshot('09-native-device-readonly');
      return { deviceInfo: info, listedEntries: rows, playbackModified: false };
    });
  }

  await step('Native main page has no uncaught application errors', 'runtime', async () => {
    assert.deepEqual(report.pageErrors, []);
    const fatalConsole = report.consoleErrors.filter(error => !/favicon|ERR_ABORTED/i.test(error.text));
    assert.deepEqual(fatalConsole, []);
    const dialogs = await page.evaluate(() => window.__GARLIC_E2E_DIALOGS__.calls);
    assert.equal(dialogs.filter(dialog => dialog.command === 'plugin:dialog|open').length, 2);
    assert.equal(dialogs.filter(dialog => dialog.command === 'plugin:dialog|save').length, 2);
    return { injectedDialogSelections: dialogs.length, pageErrors: 0, consoleErrors: report.consoleErrors.length };
  });
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error?.stack || String(error);
  console.error(report.error);
  process.exitCode = 1;
} finally {
  if (page) {
    if (originalSettings) await invoke('save_settings', { config: originalSettings }).catch(error => { report.restoreSettingsError = String(error); });
    await page.evaluate(() => {
      const originals = window.__GARLIC_E2E_TRANSPORTS__;
      if (originals) {
        window.fetch = originals.fetch;
        window.chrome.webview.postMessage = originals.postMessage;
      }
      delete window.__GARLIC_E2E_TRANSPORTS__;
      delete window.__GARLIC_E2E_DIALOGS__;
    }).catch(() => {});
  }
  report.finishedAt = new Date().toISOString();
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log('E2E report: ' + path.join(output, 'report.json'));
  if (browser) await browser.close();
}
