// npm run fingerprint — локальный отпечаток исходников (без git).
// Исключены зависимости, сгенерированные отчёты и временные файлы. Включены vendor и lockfile.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const EXCLUDED_DIRS = new Set(['node_modules', 'test-results', '.git', '.idea', '.vscode']);
const EXCLUDED_PATHS = new Set(['reports/generated']);
const EXCLUDED_FILES = new Set(['.DS_Store']);

/**
 * @param {string} dir Абсолютный путь.
 * @returns {Promise<string[]>} Относительные POSIX-пути.
 */
async function walk(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name) || EXCLUDED_PATHS.has(rel)) continue;
      out.push(...await walk(abs));
    } else if (entry.isFile() && !EXCLUDED_FILES.has(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

const files = (await walk(ROOT)).sort();
const aggregate = createHash('sha256');
for (const rel of files) {
  const digest = createHash('sha256').update(await readFile(path.join(ROOT, rel))).digest('hex');
  aggregate.update(`${digest}  ${rel}\n`);
  console.log(`${digest}  ${rel}`);
}
console.log(`\nfiles: ${files.length}`);
console.log(`fingerprint (sha256 of "<sha256>  <path>\\n" lines): ${aggregate.digest('hex')}`);
