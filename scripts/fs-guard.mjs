// Guard рекурсивных и создающих файловых операций лаборатории (DS-LAB-01.3-R2).
// Путь проверяется непосредственно перед операцией: абсолютный, нормализованный (без `.`/`..`),
// строго внутри канонического корня (не сам корень), без symlink в существующих компонентах,
// realpath не выходит за корень. При отказе операция не вызывается, fallback нет.
// Это проверка путей, а не OS sandbox: между проверкой и операцией остаётся окно TOCTOU.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { IsolationError, resolveInsideRoot } from './browser-isolation.mjs';

/**
 * @param {string} root Канонический абсолютный корень.
 * @param {string} target Абсолютный путь внутри root.
 * @returns {string} Канонический путь.
 */
export function assertGuardedPath(root, target) {
  if (typeof target !== 'string' || !path.isAbsolute(target)) {
    throw new IsolationError('NOT_ABSOLUTE', `ожидается абсолютный путь: ${target}`);
  }
  if (target.split(path.sep).some((part) => part === '.' || part === '..') || path.normalize(target) !== target
    || (target.length > 1 && target.endsWith(path.sep))) {
    throw new IsolationError('AMBIGUOUS_PATH', `неоднозначный путь: ${target}`);
  }
  return resolveInsideRoot(root, target);
}

/**
 * Рекурсивное удаление только проверенного пути внутри root.
 *
 * @param {string} root
 * @param {string} target
 * @param {(p: string) => void} [remove] Подменяется в тестах, чтобы доказать отсутствие вызова при отказе.
 * @returns {string}
 */
export function guardedRm(root, target, remove = (p) => rmSync(p, { recursive: true, force: true })) {
  const checked = assertGuardedPath(root, target);
  remove(checked);
  return checked;
}

/**
 * @param {string} root
 * @param {string} target
 * @param {(p: string) => void} [make]
 * @returns {string}
 */
export function guardedMkdir(root, target, make = (p) => { mkdirSync(p, { recursive: true }); }) {
  const checked = assertGuardedPath(root, target);
  make(checked);
  // Повторная проверка после создания: созданные компоненты не стали ссылками и остались внутри root.
  return assertGuardedPath(root, target);
}

/**
 * @param {string} root
 * @param {string} file
 * @param {string | Uint8Array} data
 * @param {(p: string, d: string | Uint8Array) => void} [write]
 * @returns {string}
 */
export function guardedWriteFile(root, file, data, write = writeFileSync) {
  guardedMkdir(root, path.dirname(file));
  const checked = assertGuardedPath(root, file);
  write(checked, data);
  return checked;
}

/**
 * Копирование файла: источник и назначение проверяются относительно своих корней.
 *
 * @param {string} srcRoot
 * @param {string} src
 * @param {string} destRoot
 * @param {string} dest
 * @param {(s: string, d: string) => void} [copy]
 * @returns {string}
 */
export function guardedCopyFile(srcRoot, src, destRoot, dest, copy = (s, d) => cpSync(s, d)) {
  const from = assertGuardedPath(srcRoot, src);
  guardedMkdir(destRoot, path.dirname(dest));
  const to = assertGuardedPath(destRoot, dest);
  copy(from, to);
  return to;
}
