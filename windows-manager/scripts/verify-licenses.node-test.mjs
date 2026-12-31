import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { missingLockedPackages, verifyLicenses } from './verify-licenses.mjs';

test('checks exact locked versions, scoped npm packages and transitive crates', () => {
  const metadata = { packages: [
    { name: 'manager', version: '0.2.0', source: null },
    { name: 'tls', version: '1.0.2', source: 'registry' },
  ] };
  const lock = { packages: { '': {}, 'node_modules/sub/node_modules/@test/app': { version: '2' } } };
  const inventory = [{ ecosystem: 'cargo', name: 'tls', version: '1.0.1' }];
  assert.deepEqual(missingLockedPackages(inventory, metadata, lock), ['cargo/tls@1.0.2', 'npm/@test/app@2']);
  inventory.push({ ecosystem: 'npm', name: '@test/app', version: '2' },
    { ecosystem: 'cargo', name: 'tls', version: '1.0.2' });
  assert.deepEqual(missingLockedPackages(inventory, metadata, lock), []);
});

const licenseText = 'Example license\nPermission is granted.\n';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'manager-licenses-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.mkdir(path.join(directory, 'cargo', 'example-1.0.0'), { recursive: true });
  const license = path.join(directory, 'cargo', 'example-1.0.0', 'LICENSE');
  await fs.writeFile(license, licenseText);
  const inventory = {
    dependencies: [{ ecosystem: 'cargo', name: 'example', version: '1.0.0', licenseFiles: [{ path: 'cargo/example-1.0.0/LICENSE', sha256: hash(licenseText) }] }],
    missingLicenseTexts: [],
  };
  const save = () => fs.writeFile(path.join(directory, 'DEPENDENCIES.json'), JSON.stringify(inventory));
  await save();
  return { directory, license, inventory, save };
}

test('verifies a complete inventory against the exact license bytes', async t => {
  const { directory } = await fixture(t);
  const report = await verifyLicenses(directory);
  assert.deepEqual(report.errors, []);
  assert.equal(report.dependencies, 1);
  assert.equal(report.licenseFiles, 1);
  assert.equal(report.verifiedFiles, 1);
});

test('detects changed content and LF to CRLF conversion without a manifest update', async t => {
  const { directory, license } = await fixture(t);
  for (const changed of [licenseText.replace('granted', 'denied'), licenseText.replaceAll('\n', '\r\n')]) {
    await fs.writeFile(license, changed);
    const report = await verifyLicenses(directory);
    assert.equal(report.verifiedFiles, 0);
    assert.equal(report.errors.length, 1);
    assert.match(report.errors[0], /SHA256 mismatch for cargo\/example-1\.0\.0\/LICENSE/);
  }
});

test('rejects traversal, absolute paths, drive paths and Windows separators', async t => {
  const { directory, inventory, save } = await fixture(t);
  for (const unsafe of ['../LICENSE', 'cargo/../../LICENSE', '/LICENSE', 'C:/LICENSE', 'C:LICENSE', '\\\\server\\LICENSE', 'cargo\\LICENSE', './LICENSE', 'cargo//LICENSE', 'LICENSE:stream']) {
    inventory.dependencies[0].licenseFiles[0].path = unsafe;
    await save();
    const report = await verifyLicenses(directory);
    assert.equal(report.verifiedFiles, 0, unsafe);
    assert.match(report.errors.join('\n'), /unsafe license path/, unsafe);
  }
});

test('rejects unresolved licenses and dependencies without license files', async t => {
  const { directory, inventory, save } = await fixture(t);
  inventory.missingLicenseTexts.push('cargo:example@1.0.0');
  inventory.dependencies[0].licenseFiles = [];
  await save();
  const report = await verifyLicenses(directory);
  assert.match(report.errors.join('\n'), /missingLicenseTexts must be an empty array/);
  assert.match(report.errors.join('\n'), /licenseFiles must be a non-empty array/);
});

test('the CLI exits unsuccessfully with a clear error for malformed JSON', async t => {
  const { directory } = await fixture(t);
  await fs.writeFile(path.join(directory, 'DEPENDENCIES.json'), '{"dependencies":');
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL('./verify-licenses.mjs', import.meta.url)), directory], { encoding: 'utf8' });
  assert.equal(cli.status, 1, cli.stderr);
  const report = JSON.parse(cli.stdout);
  assert.match(report.errors[0], /Invalid JSON in DEPENDENCIES\.json/);
});

async function checkPortableFixture(t, customize = () => {}) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'manager-license-package-test-'));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const bundleName = 'LoopWall-Manager-Windows-x64-Lite';
  const bundle = path.join(temporary, bundleName);
  const inventory = {
    dependencies: [{ name: 'example', licenseFiles: [{ path: 'cargo/example/LICENSE', sha256: hash(licenseText) }] }],
    missingLicenseTexts: [],
  };
  const files = {
    'PACKAGE.json': JSON.stringify({ schemaVersion: 1, runtimeMode: 'lite', bundleName, mutableDirectory: 'data/' }),
    'DEPENDENCY-CHECK.json': '[]',
    'LoopWall-Manager.exe': 'package verification fixture',
    'WebView2Loader.dll': 'fixture',
    'tools/adb.exe': 'fixture',
    'tools/AdbWinApi.dll': 'fixture',
    'tools/AdbWinUsbApi.dll': 'fixture',
    'README.md': 'fixture',
    'docs/PROGRAM-LIBRARY.md': 'fixture',
    'docs/PORTABLE-DATA.md': 'fixture',
    'licenses/DEPENDENCIES.json': JSON.stringify(inventory),
    'licenses/cargo/example/LICENSE': licenseText,
    'licenses/runtime/Microsoft-WebView2-Fixed-Runtime-License.html': 'fixture',
    'licenses/runtime/Microsoft-WebView2-SDK-1.0.3800.47-LICENSE.txt': 'fixture',
    'examples/portrait.garlic.json': '{}',
    'examples/landscape.garlic.json': '{}',
    'examples/portrait.smil': '<smil/>',
    'examples/landscape.smil': '<smil/>',
    'examples/assets/welcome.png': 'fixture',
    'examples/assets/test-h264.mp4': 'fixture',
    'examples/assets/clock/index.html': 'fixture',
    'examples/assets/clock/clock.js': 'fixture',
    'examples/assets/clock/style.css': 'fixture',
  };
  customize(files);
  for (const [relative, contents] of Object.entries(files)) {
    const destination = path.join(bundle, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, contents);
  }
  await fs.writeFile(path.join(bundle, 'SHA256SUMS'), Object.entries(files).map(([relative, contents]) => `${hash(contents)}  ${relative}`).join('\n') + '\n');
  return spawnSync(process.execPath, [fileURLToPath(new URL('./verify-package.mjs', import.meta.url)), bundle, path.join(bundle, 'LoopWall-Manager.exe')], { encoding: 'utf8' });
}

test('a complete portable package passes the static checks', async t => {
  const cli = await checkPortableFixture(t);
  assert.equal(cli.status, 0, cli.stderr || cli.stdout);
  assert.deepEqual(JSON.parse(cli.stdout).errors, []);
});

test('a consistent archive cannot omit the offline program library guide', async t => {
  const cli = await checkPortableFixture(t, files => { delete files['docs/PROGRAM-LIBRARY.md']; });
  assert.equal(cli.status, 1, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout).errors, ['Required package component missing: docs/PROGRAM-LIBRARY.md']);
});

test('package verification catches a stale license hash even when SHA256SUMS matches every packaged file', async t => {
  const cli = await checkPortableFixture(t, files => {
    files['licenses/cargo/example/LICENSE'] = licenseText.replaceAll('\n', '\r\n');
  });
  assert.equal(cli.status, 1, cli.stderr);
  const report = JSON.parse(cli.stdout);
  assert.equal(report.errors.length, 1);
  assert.match(report.errors[0], /^License inventory: .*SHA256 mismatch for cargo\/example\/LICENSE/);
  assert.equal(report.licenseVerification.verifiedFiles, 0);
});
