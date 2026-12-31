import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { verifyLicenses } from './verify-licenses.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = path.resolve(process.argv[2] || path.join(root, 'release', 'LoopWall-Manager-Windows-x64'));
const allowedBundles = { full: 'LoopWall-Manager-Windows-x64', lite: 'LoopWall-Manager-Windows-x64-Lite' };
const metadata = JSON.parse(await fs.readFile(path.join(bundle, 'PACKAGE.json'), 'utf8'));
if (metadata.schemaVersion !== 1 || !Object.hasOwn(allowedBundles, metadata.runtimeMode) || metadata.bundleName !== allowedBundles[metadata.runtimeMode] || path.basename(bundle) !== metadata.bundleName || metadata.mutableDirectory !== 'data/') throw new Error('Unrecognized package name, runtime mode or metadata');
async function hash(file) {
  const digest = createHash('sha256');
  for await (const data of createReadStream(file)) digest.update(data);
  return digest.digest('hex');
}
const isRuntimeData = relative => /^(?:data)(?:\/|$)/i.test(relative);
async function filesIn(folder) {
  const result = [];
  for (const item of await fs.readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, item.name);
    const relative = path.relative(bundle, file).split(path.sep).join('/');
    if (isRuntimeData(relative)) {
      if (relative.toLowerCase() === 'data' && !item.isDirectory()) throw new Error('Runtime data must be a regular directory');
      continue;
    }
    if (item.isDirectory()) result.push(...await filesIn(file));
    else if (item.isFile()) result.push(file);
    else throw new Error(`Unexpected non-regular package entry: ${file}`);
  }
  return result;
}
const errors = [];
const licenseVerification = await verifyLicenses(path.join(bundle, 'licenses'));
errors.push(...licenseVerification.errors.map(error => `License inventory: ${error}`));
const manifest = (await fs.readFile(path.join(bundle, 'SHA256SUMS'), 'utf8')).trim().split(/\r?\n/);
const expected = new Set(['SHA256SUMS']);
const seenPaths = new Set(['sha256sums']);
for (const line of manifest) {
  const entry = /^([a-f0-9]{64})  (.+)$/.exec(line);
  if (!entry) throw new Error(`Malformed checksum line: ${line}`);
  const [, expectedHash, relative] = entry;
  if (isRuntimeData(relative)) throw new Error(`Runtime data must not be included in the static checksum inventory: ${relative}`);
  const file = path.resolve(bundle, relative);
  if (!file.startsWith(bundle + path.sep) || relative.includes('\\') || relative.split('/').some(part => part === '.' || part === '..' || !part)) throw new Error(`Unsafe manifest path: ${relative}`);
  if (seenPaths.has(relative.toLowerCase())) throw new Error(`Duplicate manifest path: ${relative}`);
  seenPaths.add(relative.toLowerCase());
  expected.add(relative);
  try { if (await hash(file) !== expectedHash) errors.push(`SHA256 mismatch: ${relative}`); }
  catch (error) { errors.push(`Unable to verify ${relative}: ${error.message}`); }
}
const files = await filesIn(bundle);
for (const file of files) {
  const relative = path.relative(bundle, file).split(path.sep).join('/');
  if (!expected.has(relative)) errors.push(`File missing from checksum inventory: ${relative}`);
}
const executableHash = await hash(path.join(bundle, 'LoopWall-Manager.exe'));
const sourceExecutable = process.argv[3] ? path.resolve(process.argv[3]) : path.join(root, 'src-tauri', 'target', 'release', 'loopwall-manager.exe');
const sourceHash = await hash(sourceExecutable);
if (executableHash !== sourceHash) errors.push('Portable executable differs from release build');
const requiredFiles = ['PACKAGE.json', 'WebView2Loader.dll', 'tools/adb.exe', 'tools/AdbWinApi.dll', 'tools/AdbWinUsbApi.dll', 'README.md', 'licenses/DEPENDENCIES.json', 'licenses/runtime/Microsoft-WebView2-Fixed-Runtime-License.html', 'licenses/runtime/Microsoft-WebView2-SDK-1.0.3800.47-LICENSE.txt', 'examples/portrait.garlic.json', 'examples/landscape.garlic.json', 'examples/portrait.smil', 'examples/landscape.smil', 'examples/assets/welcome.png', 'examples/assets/test-h264.mp4', 'examples/assets/clock/index.html', 'examples/assets/clock/clock.js', 'examples/assets/clock/style.css'];
requiredFiles.push('docs/PROGRAM-LIBRARY.md', 'docs/PORTABLE-DATA.md');
if (metadata.runtimeMode === 'full') requiredFiles.push('webview2/msedgewebview2.exe');
for (const required of requiredFiles) {
  if (!expected.has(required)) errors.push(`Required package component missing: ${required}`);
}
if (files.some(file => path.relative(bundle, file).split(path.sep).join('/').startsWith('docs/reference/'))) errors.push('Development-only reference sources included');
if (metadata.runtimeMode === 'lite' && files.some(file => /^webview2(?:\/|$)/i.test(path.relative(bundle, file).split(path.sep).join('/')))) errors.push('Lite package unexpectedly includes a bundled WebView2 Runtime');
const imports = JSON.parse(await fs.readFile(path.join(bundle, 'DEPENDENCY-CHECK.json'), 'utf8'));
for (const item of imports.filter(item => item.resolution !== 'Windows system component')) {
  if (!expected.has(item.resolution) && ![...expected].some(file => file.toLowerCase() === item.resolution.toLowerCase())) errors.push(`Unresolved bundled DLL: ${item.resolution}`);
}
const bytes = (await Promise.all(files.map(file => fs.stat(file)))).reduce((sum, stat) => sum + stat.size, 0);
console.log(JSON.stringify({ bundle, bundleName: metadata.bundleName, runtimeMode: metadata.runtimeMode, files: files.length, checksumEntries: manifest.length, bytes, mebibytes: +(bytes / 1048576).toFixed(2), excludedMutableDirectory: 'data/', executableHash, sourceHash, runtimeFiles: files.filter(file => path.relative(bundle, file).startsWith('webview2' + path.sep)).length, nativeImports: imports.length, licenseVerification, errors }, null, 2));
if (errors.length) process.exitCode = 1;
