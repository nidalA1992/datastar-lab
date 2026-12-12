// Проверка целостности vendor-артефактов по manifest.json.
// SHA-256 здесь — контроль локальной копии, а не подпись издателя.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_VENDOR_DIR = fileURLToPath(new URL('../vendor/datastar/', import.meta.url));

/**
 * @typedef {object} ManifestFile
 * @property {string} path
 * @property {string} url
 * @property {string} sha256
 * @property {number} size
 */

/**
 * @typedef {object} VendorManifest
 * @property {string} name
 * @property {string} version
 * @property {{ tag: string, commitSha: string }} source
 * @property {ManifestFile[]} files
 */

/**
 * @typedef {object} VerifiedVendor
 * @property {VendorManifest} manifest
 * @property {Map<string, Buffer>} files Содержимое проверенных файлов по относительному пути.
 */

/**
 * @param {Buffer} buf
 * @returns {string}
 */
export function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Читает manifest и все перечисленные файлы, сверяет размер и SHA-256.
 * Бросает ошибку с перечнем расхождений при любом несоответствии.
 *
 * @param {string} [vendorDir]
 * @returns {Promise<VerifiedVendor>}
 */
export async function loadVerifiedVendor(vendorDir = DEFAULT_VENDOR_DIR) {
  /** @type {VendorManifest} */
  const manifest = JSON.parse(await readFile(path.join(vendorDir, 'manifest.json'), 'utf8'));
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error('vendor manifest: список files пуст');
  }

  /** @type {string[]} */
  const problems = [];
  /** @type {Map<string, Buffer>} */
  const files = new Map();

  for (const entry of manifest.files) {
    if (entry.path.includes('/') || entry.path.includes('\\') || entry.path.startsWith('.')) {
      problems.push(`${entry.path}: недопустимый путь в manifest`);
      continue;
    }
    let buf;
    try {
      buf = await readFile(path.join(vendorDir, entry.path));
    } catch (err) {
      problems.push(`${entry.path}: не удалось прочитать (${/** @type {Error} */ (err).message})`);
      continue;
    }
    const actual = sha256(buf);
    if (buf.length !== entry.size) problems.push(`${entry.path}: size ${buf.length} != ${entry.size}`);
    if (actual !== entry.sha256) problems.push(`${entry.path}: sha256 ${actual} != ${entry.sha256}`);
    files.set(entry.path, buf);
  }

  if (problems.length > 0) {
    throw new Error(`vendor integrity check failed:\n  ${problems.join('\n  ')}`);
  }
  return { manifest, files };
}
