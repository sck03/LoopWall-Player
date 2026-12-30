/** Real portable data check. Run --first, close/move the isolated app, then --restart.
 * Never run against a user's profile: requires the explicit expected data directory.
 * No device commands or file chooser mocks are used.
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const workspace = path.resolve(import.meta.dirname, '..');
const output = path.join(workspace, 'validation/storage-e2e');
const mode = process.argv.includes('--restart') ? 'restart' : 'first';
assert.ok(process.env.GARLIC_E2E_EXPECT_DATA, 'Explicit GARLIC_E2E_EXPECT_DATA is required for this isolated test');
const expectedRoot = path.resolve(process.env.GARLIC_E2E_EXPECT_DATA);
assert.ok(expectedRoot.toLowerCase().startsWith((output + path.sep).toLowerCase()), 'Test data must remain inside validation/storage-e2e');
const endpoint = process.env.GARLIC_E2E_CDP || 'http://127.0.0.1:9223';
await fs.mkdir(output, { recursive: true });
const firstPath = path.join(output, 'first-report.json');
const report = { mode, endpoint, expectedRoot, startedAt: new Date().toISOString(), status: 'running', checks: [], pageErrors: [] };
let browser, page;
const normalize = value => path.resolve(value).toLowerCase();
const inside = (root, candidate) => normalize(candidate).startsWith(normalize(root) + path.sep);
async function invoke(command, args = {}) {
  return page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
}

try {
  browser = await chromium.connectOverCDP(endpoint, { timeout: 30000 });
  for (const context of browser.contexts()) for (const candidate of context.pages()) {
    if (await candidate.evaluate(() => !!window.__TAURI_INTERNALS__).catch(() => false)) { page = candidate; break; }
  }
  assert.ok(page, 'Native Tauri page not found');
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  await page.locator('.runtime-notice, .app-shell').first().waitFor();
  const notice = page.locator('.runtime-notice');
  report.licenseNoticeShown = await notice.isVisible();
  if (mode === 'restart') assert.equal(report.licenseNoticeShown, false, 'Portable WebView storage should preserve explicit runtime consent after moving the app');
  if (report.licenseNoticeShown) {
    assert.equal(process.env.GARLIC_E2E_ACCEPT_RUNTIME, '1', 'Explicit isolated-test runtime consent flag is required');
    await notice.getByRole('checkbox').check();
    await notice.getByRole('button', { name: '同意并继续', exact: true }).click();
  }
  await page.locator('.app-shell').waitFor();
  await page.locator('.busy-indicator').waitFor({ state: 'hidden' });
  const storage = await invoke('get_storage_info');
  report.storage = storage;
  assert.equal(normalize(storage.dataDir), normalize(expectedRoot));
  for (const field of ['packagesDir', 'webviewDir', 'tempDir']) {
    assert.ok(inside(expectedRoot, storage[field]), `${field} must be within the portable data directory`);
    assert.equal((await fs.stat(storage[field])).isDirectory(), true);
  }
  report.checks.push('Settings, extracted packages, WebView profile and temporary files resolve under the explicit portable data directory.');

  if (mode === 'first') {
    report.originalSettings = await invoke('get_settings');
    report.testSettings = { ...report.originalSettings, smilPath: '/sdcard/garlic-player/manager-validation/storage-check-never-applied.smil' };
    await invoke('save_settings', { config: report.testSettings });
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(expectedRoot, 'device.json'), 'utf8')), report.testSettings);
    assert.ok(process.env.GARLIC_E2E_ZIP, 'GARLIC_E2E_ZIP must name the local test ZIP');
    const asset = await invoke('extract_zip', { path: process.env.GARLIC_E2E_ZIP });
    assert.ok(inside(storage.packagesDir, asset.source));
    report.assetRelative = path.relative(expectedRoot, asset.source);
    report.assetEntry = asset.entry;
    assert.ok((await fs.readFile(path.join(asset.source, asset.entry), 'utf8')).includes('<html'));
    const projectPath = path.join(path.dirname(expectedRoot), 'portable-check.garlic.json');
    const project = {
      version: 1, name: '便携目录迁移验证', width: 1080, height: 1920,
      assets: [{ id: 'portable-web', name: '离线网页', kind: 'web', source: asset.source, entry: asset.entry, isDirectory: true, devicePath: '/sdcard/garlic-player/manager-validation/portable/index.html' }],
    };
    await invoke('save_project', { path: projectPath, project });
    const savedProject = JSON.parse(await fs.readFile(projectPath, 'utf8'));
    assert.equal(path.isAbsolute(savedProject.assets[0].source), false, 'Project alongside data should save a relative resource path');
    report.projectFilename = path.basename(projectPath);
    report.checks.push('Real ZIP extraction and atomic settings save write to the portable directory.');
  } else {
    const first = JSON.parse(await fs.readFile(firstPath, 'utf8'));
    assert.equal(first.status, 'passed');
    assert.notEqual(normalize(first.expectedRoot), normalize(expectedRoot), 'Restart check expects the isolated app to have moved');
    assert.deepEqual(await invoke('get_settings'), first.testSettings);
    const movedAsset = path.join(expectedRoot, first.assetRelative, first.assetEntry);
    assert.ok((await fs.readFile(movedAsset, 'utf8')).includes('<html'));
    const project = await invoke('load_project', { path: path.join(path.dirname(expectedRoot), first.projectFilename) });
    assert.ok(inside(expectedRoot, project.assets[0].source));
    const inspected = await invoke('inspect_asset', { path: project.assets[0].source, entry: project.assets[0].entry });
    assert.equal(normalize(inspected.source), normalize(project.assets[0].source));
    const previewUrl = await invoke('preview_url', { path: project.assets[0].source, entry: project.assets[0].entry });
    assert.ok((await (await fetch(previewUrl)).text()).includes('<html'));
    await invoke('save_settings', { config: first.originalSettings });
    report.checks.push('Moving the isolated application with data preserves settings, extracted resources, an adjacent project and runtime consent; moved webpage previews successfully; original test settings restored.');
  }
  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error?.stack || String(error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(error => { report.disconnectError = String(error); });
  report.finishedAt = new Date().toISOString();
  await fs.writeFile(path.join(output, mode + '-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
