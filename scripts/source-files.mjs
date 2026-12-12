// Перечень исходных файлов проекта: основа для fingerprint и копий для мутационных проверок.
// Исключены зависимости, .git, локальный кеш браузеров (.cache), сгенерированные отчёты и review evidence.
// Symlink в дереве исходников — ошибка (fail closed), а не молчаливый пропуск.
import { readdir } from 'node:fs/promises';
import path from 'node:path';

const EXCLUDED_DIRS = new Set(['node_modules', 'test-results', '.git', '.cache', '.idea', '.vscode']);
const EXCLUDED_PATHS = new Set(['reports/generated', 'reports/review']);
const EXCLUDED_FILES = new Set(['.DS_Store']);

/**
 * @param {string} root Абсолютный путь корня.
 * @returns {Promise<string[]>} Отсортированные относительные POSIX-пути.
 */
export async function listSourceFiles(root) {
  /** @param {string} dir @returns {Promise<string[]>} */
  async function walk(dir) {
    /** @type {string[]} */
    const out = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (entry.isSymbolicLink()) throw new Error(`symlink в дереве исходников: ${rel}`);
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name) || EXCLUDED_PATHS.has(rel)) continue;
        out.push(...await walk(abs));
      } else if (entry.isFile() && !EXCLUDED_FILES.has(entry.name)) {
        out.push(rel);
      }
    }
    return out;
  }
  return (await walk(root)).sort();
}
