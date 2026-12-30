import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// No build is performed. Cargo metadata and package-lock are the inventory sources.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'licenses');
const readJson = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const exists = async file => fs.access(file).then(() => true, () => false);
const slash = file => file.split(path.sep).join('/');
const safe = text => text.replace(/[^a-zA-Z0-9_.+-]/g, '_');
const fetchMissing = process.argv.includes('--fetch-missing');
const cache = path.join(root, 'build-cache', 'cargo-metadata.json');
await fs.mkdir(path.dirname(cache), { recursive: true });
if (!(await exists(cache)) || process.argv.includes('--refresh')) {
  const result = spawnSync('cargo', ['metadata', '--format-version', '1', '--locked', '--manifest-path', path.join(root, 'src-tauri', 'Cargo.toml')], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr || 'cargo metadata failed');
  await fs.writeFile(cache, result.stdout);
}
const metadata = await readJson(cache);
const lock = await readJson(path.join(root, 'package-lock.json'));
const legalName = /^(?:licen[cs]e|copying|notice|copyright|authors)(?:[._-]|$)/i;
async function legalFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = entries.filter(e => e.isFile() && legalName.test(e.name)).map(e => path.join(dir, e.name));
  for (const entry of entries.filter(e => e.isDirectory() && /^(?:licen[cs]es?|legal|notices?)$/i.test(e.name))) {
    const visit = async (sub, depth) => {
      for (const child of await fs.readdir(sub, { withFileTypes: true })) {
        const p = path.join(sub, child.name);
        if (child.isFile()) files.push(p);
        else if (child.isDirectory() && depth < 2) await visit(p, depth + 1);
      }
    };
    await visit(path.join(dir, entry.name), 0);
  }
  return files;
}
const supplementsPath = path.join(out, 'upstream', 'SOURCES.json');
const supplements = await readJson(supplementsPath).catch(() => ({}));
async function upstreamFiles(pkg, key, dir) {
  const dest = path.join(out, 'upstream', key);
  let files = await legalFiles(dest);
  if (files.length || !fetchMissing) return files;
  const repo = String(pkg.repository || '').replace(/^git\+/, '').match(/github\.com[/:]([^/]+)\/([^/#]+?)(?:\.git)?(?:$|[#/])/i);
  if (!repo) return [];
  const vcs = await readJson(path.join(dir, '.cargo_vcs_info.json')).catch(() => null);
  const revision = vcs?.git?.sha1;
  // Crates without a packaged LICENSE use their exact recorded source commit.
  // Do not silently replace this with today's default branch.
  if (!revision) return [];
  const sourceRoot = `https://raw.githubusercontent.com/${repo[1]}/${repo[2]}/${revision}/`;
  const candidates = ['LICENSE', 'LICENSE.txt', 'LICENSE.md', 'LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE-APACHE-2.0', 'COPYING', 'COPYRIGHT', 'AUTHORS', 'LICENSES/MIT.txt', 'LICENSES/Apache-2.0.txt', 'LICENSES/Zlib.txt'];
  const found = await Promise.all(candidates.map(async relative => {
    const url = sourceRoot + relative;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) return null;
      const text = await response.text();
      if (text.length < 80 || /^\s*</.test(text)) return null;
      const file = path.join(dest, relative);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
      return { file: slash(path.relative(out, file)), url, revision };
    } catch { return null; }
  }));
  supplements[key] = found.filter(Boolean);
  return await legalFiles(dest);
}
async function inventory(ecosystem, pkg, dir, extra = []) {
  const key = `${ecosystem}/${safe(pkg.name)}-${safe(pkg.version)}`;
  let sourceFiles = [...await legalFiles(dir), ...extra];
  sourceFiles = [...new Set(sourceFiles)].filter(Boolean);
  if (!sourceFiles.length) sourceFiles = await legalFiles(path.join(out, 'upstream', key));
  if (!sourceFiles.length && ecosystem === 'cargo') sourceFiles = await upstreamFiles(pkg, key, dir);
  let familyLicense = null;
  if (!sourceFiles.length && ecosystem === 'npm') {
    const family = pkg.name.startsWith('@esbuild/') ? 'esbuild' : pkg.name.startsWith('@rollup/rollup-') ? 'rollup' : pkg.name.startsWith('@tauri-apps/cli-') ? '@tauri-apps/cli' : null;
    if (family) {
      const familyDir = path.join(root, 'node_modules', family);
      const familyPkg = await readJson(path.join(familyDir, 'package.json')).catch(() => null);
      if (familyPkg?.version === pkg.version) {
        sourceFiles = await legalFiles(familyDir);
        familyLicense = `${family}@${familyPkg.version}: same-version platform package family`;
      }
    }
  }
  let canonicalFallback = null;
  if (!sourceFiles.length && fetchMissing) {
    // Some upstream packages ship only a manifest license declaration, or an
    // inline MPL header. Keep that fact explicit; never invent a copyright.
    const selected = pkg.license === 'MPL-2.0' ? 'MPL-2.0' : /Apache-2\.0/.test(pkg.license || '') ? 'Apache-2.0' : pkg.license === 'MIT' ? 'MIT' : null;
    if (selected) {
      const url = `https://raw.githubusercontent.com/spdx/license-list-data/main/text/${selected}.txt`;
      const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`Unable to fetch canonical ${selected} license`);
      const dest = path.join(out, 'upstream', key);
      await fs.mkdir(dest, { recursive: true });
      const file = path.join(dest, `LICENSE-${selected}.txt`);
      await fs.writeFile(file, await response.text());
      const notice = path.join(dest, 'NOTICE-package-metadata.txt');
      const attribution = { name: pkg.name, version: pkg.version, license: pkg.license, authors: pkg.authors || pkg.author || null, repository: pkg.repository || null, source: pkg.source || pkg.resolved || `https://crates.io/api/v1/crates/${pkg.name}/${pkg.version}/download` };
      await fs.writeFile(notice, `The published package does not include a standalone license file.\nThe attached text is the canonical ${selected} text, supplied for the license declared in upstream package metadata; it is not an upstream copyright notice.\nNo upstream copyright statement has been invented or replaced.\n\n${JSON.stringify(attribution, null, 2)}\n`);
      supplements[key] = [{ file: slash(path.relative(out, file)), url, note: 'Canonical license text; upstream package omits standalone text. Attribution from manifest is preserved in NOTICE-package-metadata.txt.' }];
      sourceFiles = [file, notice];
    }
  }
  const priorSupplement = supplements[key] || [];
  canonicalFallback = priorSupplement.find(s => s.note?.startsWith('Canonical'))?.note || null;
  const licenseFiles = [];
  for (const file of sourceFiles) {
    if (!(await exists(file))) continue;
    const relative = file.startsWith(path.join(out, 'upstream')) || familyLicense ? path.basename(file) : slash(path.relative(dir, file));
    if (relative.startsWith('..')) throw new Error(`Unsafe license path: ${file}`);
    const target = path.join(out, key, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(file, target);
    const data = await fs.readFile(target);
    licenseFiles.push({ path: slash(path.relative(out, target)), sha256: createHash('sha256').update(data).digest('hex') });
  }
  return { ecosystem, name: pkg.name, version: pkg.version, license: pkg.license || 'UNSPECIFIED', repository: pkg.repository || null, source: pkg.source || pkg.resolved || null, development: !!pkg.dev, licenseFiles, familyLicense, canonicalFallback, upstreamLicenseSources: supplements[key] || [] };
}
const dependencies = [];
for (const pkg of metadata.packages.filter(p => p.source)) {
  const dir = path.dirname(pkg.manifest_path);
  const extra = pkg.license_file ? [path.resolve(dir, pkg.license_file)] : [];
  dependencies.push(await inventory('cargo', pkg, dir, extra));
}
for (const [location, entry] of Object.entries(lock.packages || {})) {
  if (!location) continue;
  const dir = path.join(root, location);
  const manifest = await readJson(path.join(dir, 'package.json')).catch(() => ({}));
  const repo = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url;
  const name = manifest.name || entry.name || location.split('node_modules/').pop();
  dependencies.push(await inventory('npm', { ...entry, ...manifest, name, repository: repo }, dir));
}
dependencies.sort((a, b) => `${a.ecosystem}/${a.name}/${a.version}`.localeCompare(`${b.ecosystem}/${b.name}/${b.version}`));
const missing = dependencies.filter(d => !d.licenseFiles.length);
const report = { generatedAt: new Date().toISOString(), scope: 'Complete locked Cargo and npm inventory, including build/development and non-Windows dependencies; inclusion is not a claim that every component is linked into the release executable.', dependencies, missingLicenseTexts: missing.map(d => `${d.ecosystem}/${d.name}@${d.version}`) };
await fs.mkdir(out, { recursive: true });
await fs.mkdir(path.dirname(supplementsPath), { recursive: true });
await fs.writeFile(supplementsPath, JSON.stringify(supplements, null, 2) + '\n');
await fs.writeFile(path.join(out, 'DEPENDENCIES.json'), JSON.stringify(report, null, 2) + '\n');
const rows = dependencies.map(d => `| ${d.ecosystem} | ${d.name} | ${d.version} | ${d.license.replaceAll('|', '\\|')} | ${d.licenseFiles.map(f => `[${path.basename(f.path)}](${f.path})`).join(', ') || '**MISSING**'} |`);
await fs.writeFile(path.join(out, 'DEPENDENCIES.md'), '# Dependency license inventory\n\n' + report.scope + '\n\n| Ecosystem | Package | Version | Declared license | License texts |\n|---|---|---|---|---|\n' + rows.join('\n') + '\n');
console.log(`License inventory: ${dependencies.length} packages; ${missing.length} missing license texts.`);
if (missing.length) { console.error(report.missingLicenseTexts.join('\n')); process.exitCode = 1; }
