import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const defaultDirectory = fileURLToPath(new URL('../licenses/', import.meta.url));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isOutside = relative => relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);

function isSafeRelativePath(relative) {
  return typeof relative === 'string' && relative.length > 0 &&
    !/[\\:\u0000-\u001f]/.test(relative) &&
    !path.posix.isAbsolute(relative) && !path.win32.isAbsolute(relative) &&
    !relative.split('/').some(part => !part || part === '.' || part === '..');
}

async function sha256(file) {
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(file)) digest.update(bytes);
  return digest.digest('hex');
}

export function missingLockedPackages(dependencies, metadata, lock) {
  const names = new Set(dependencies.map(pkg => `${pkg?.ecosystem}/${pkg?.name}@${pkg?.version}`));
  const expected = new Set();
  for (const pkg of metadata.packages) {
    if (pkg.source) expected.add(`cargo/${pkg.name}@${pkg.version}`);
  }
  for (const [location, pkg] of Object.entries(lock.packages)) {
    if (!location) continue;
    const name = pkg.name || location.split('node_modules/').pop();
    expected.add(`npm/${name}@${pkg.version}`);
  }
  return [...expected].filter(key => !names.has(key)).sort();
}

export async function verifyLicenses(directory = defaultDirectory, checkLocks = false) {
  const licensesDirectory = path.resolve(directory);
  const report = { licensesDirectory, dependencies: 0, licenseFiles: 0, verifiedFiles: 0, errors: [] };
  const inventoryPath = path.join(licensesDirectory, 'DEPENDENCIES.json');
  let source;
  try { source = await fs.readFile(inventoryPath, 'utf8'); }
  catch (error) {
    report.errors.push(`Unable to read DEPENDENCIES.json: ${error.message}`);
    return report;
  }
  let inventory;
  try { inventory = JSON.parse(source); }
  catch (error) {
    report.errors.push(`Invalid JSON in DEPENDENCIES.json: ${error.message}`);
    return report;
  }
  if (!isObject(inventory)) {
    report.errors.push('DEPENDENCIES.json must contain a JSON object');
    return report;
  }
  if (!Array.isArray(inventory.missingLicenseTexts) || inventory.missingLicenseTexts.length) {
    report.errors.push('missingLicenseTexts must be an empty array');
  }
  if (!Array.isArray(inventory.dependencies) || !inventory.dependencies.length) {
    report.errors.push('dependencies must be a non-empty array');
    return report;
  }
  report.dependencies = inventory.dependencies.length;
  if (checkLocks) {
    const root = path.dirname(licensesDirectory);
    const read = async file => JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
    const missing = missingLockedPackages(inventory.dependencies,
      await read('build-cache/cargo-metadata.json'), await read('package-lock.json'));
    for (const pkg of missing) report.errors.push(`Missing locked dependency: ${pkg}`);
  }
  const realDirectory = await fs.realpath(licensesDirectory);
  for (const [index, dependency] of inventory.dependencies.entries()) {
    const label = isObject(dependency) ? `${dependency.ecosystem ?? 'dependency'}:${dependency.name ?? index}@${dependency.version ?? '?'}` : `dependencies[${index}]`;
    if (!isObject(dependency) || !Array.isArray(dependency.licenseFiles) || !dependency.licenseFiles.length) {
      report.errors.push(`${label}: licenseFiles must be a non-empty array`);
      continue;
    }
    for (const entry of dependency.licenseFiles) {
      report.licenseFiles++;
      if (!isObject(entry) || !isSafeRelativePath(entry.path)) {
        report.errors.push(`${label}: unsafe license path ${JSON.stringify(entry?.path)}`);
        continue;
      }
      const relative = entry.path;
      if (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(entry.sha256)) {
        report.errors.push(`${label}: invalid SHA256 for ${relative}`);
        continue;
      }
      try {
        const file = path.resolve(realDirectory, relative);
        const realFile = await fs.realpath(file);
        if (isOutside(path.relative(realDirectory, realFile))) {
          report.errors.push(`${label}: unsafe license path resolves outside licenses directory: ${relative}`);
          continue;
        }
        if (!(await fs.stat(realFile)).isFile()) {
          report.errors.push(`${label}: license path is not a regular file: ${relative}`);
          continue;
        }
        const actual = await sha256(realFile);
        if (actual !== entry.sha256.toLowerCase()) {
          report.errors.push(`${label}: SHA256 mismatch for ${relative}: expected ${entry.sha256.toLowerCase()}, actual ${actual}`);
        } else report.verifiedFiles++;
      } catch (error) {
        report.errors.push(`${label}: unable to verify ${relative}: ${error.message}`);
      }
    }
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await verifyLicenses(process.argv.slice(2).find(arg => arg !== '--locked'),
    process.argv.includes('--locked'));
  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length) process.exitCode = 1;
}
