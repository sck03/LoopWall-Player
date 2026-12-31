import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const manifest = JSON.parse(read('../package.json'));
const lock = JSON.parse(read('../package-lock.json'));
const tauri = JSON.parse(read('../src-tauri/tauri.conf.json'));
const cargo = read('../src-tauri/Cargo.toml');
const cargoLock = read('../src-tauri/Cargo.lock');
const packageSection = cargo.split(/^\[package\]\s*$/m)[1]?.split(/^\[/m)[0];
const lockedPackage = cargoLock.split(/^\[\[package\]\]\s*$/m)
  .find((section) => /^name = "loopwall-manager"$/m.test(section));
const tomlVersion = (section) => section?.match(/^version = "([^"]+)"$/m)?.[1];

for (const [source, version] of [
  ['package-lock.json', lock.version],
  ['package-lock.json packages[""]', lock.packages?.['']?.version],
  ['tauri.conf.json', tauri.version],
  ['Cargo.toml', tomlVersion(packageSection)],
  ['Cargo.lock loopwall-manager', tomlVersion(lockedPackage)],
]) {
  assert.equal(version, manifest.version, `${source} must match package.json`);
}
if (process.env.RELEASE_TAG) {
  assert.equal(process.env.RELEASE_TAG, `manager-v${manifest.version}`,
    'Release tag must match the manager version');
}
console.log(`Manager version ${manifest.version}: all manifests match`);
