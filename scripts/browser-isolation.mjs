// Изоляция браузеров Playwright в пределах проекта (DS-LAB-01.3-R1).
// Общий кеш (~/Library/Caches/ms-playwright) не используется ни напрямую, ни как fallback:
// все команды запускаются через scripts/run-isolated.mjs, который выставляет переменные
// до загрузки Playwright, а код, запускающий браузер, сверяет их через assertIsolatedEnv().
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BROWSERS_DIR_REL = path.join('.cache', 'ms-playwright');
export const TMP_DIR_REL = path.join('.cache', 'tmp');
const LAB_PACKAGE_NAME = 'datastar-lab';

/** Каталог, в котором лежит этот код (корень проекта или его копия для мутаций). */
export const CODE_ROOT = realpathSync(fileURLToPath(new URL('../', import.meta.url)));

export class IsolationError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(`[isolation:${code}] ${message}`);
    this.name = 'IsolationError';
    this.code = code;
  }
}

/** @param {string} parent @param {string} child */
function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Проверяет, что target лежит строго внутри root, и ни один существующий компонент пути
 * между ними не является symlink. Промежуточные компоненты — каталоги, последний может быть файлом.
 * Несуществующий хвост допускается (каталог создадут позже).
 *
 * @param {string} root Абсолютный путь.
 * @param {string} target Абсолютный путь.
 * @returns {string} Канонический абсолютный путь внутри realpath(root).
 */
export function resolveInsideRoot(root, target) {
  if (!path.isAbsolute(root) || !path.isAbsolute(target)) {
    throw new IsolationError('NOT_ABSOLUTE', `ожидается абсолютный путь: root=${root} target=${target}`);
  }
  const realRoot = realpathSync(root);
  const resolved = path.resolve(target);
  const base = isInside(path.resolve(root), resolved) ? path.resolve(root) : realRoot;
  if (!isInside(base, resolved)) {
    throw new IsolationError('OUTSIDE_ROOT', `${resolved} вне каталога проекта ${realRoot}`);
  }

  let current = realRoot;
  const parts = path.relative(base, resolved).split(path.sep);
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    /** @type {import('node:fs').Stats} */
    let stat;
    try {
      stat = lstatSync(current);
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') break;
      throw err;
    }
    if (stat.isSymbolicLink()) throw new IsolationError('SYMLINK', `symlink в пути: ${current}`);
    if (!stat.isDirectory() && i < parts.length - 1) throw new IsolationError('NOT_DIRECTORY', `не каталог: ${current}`);
  }

  const candidate = path.join(realRoot, path.relative(base, resolved));
  if (existsSync(candidate) && !isInside(realRoot, realpathSync(candidate))) {
    throw new IsolationError('OUTSIDE_ROOT', `${candidate} разрешается вне ${realRoot}`);
  }
  return candidate;
}

/**
 * Корень, которому принадлежит кеш браузеров. Для копии проекта, лежащей в <lab>/.cache/…
 * (мутационные проверки), это внешний <lab>; иначе — сам codeRoot. Других вариантов нет.
 *
 * @param {string} [codeRoot]
 * @returns {string}
 */
export function isolationRootFor(codeRoot = CODE_ROOT) {
  const marker = `${path.sep}.cache${path.sep}`;
  const i = codeRoot.lastIndexOf(marker);
  if (i === -1) return codeRoot;
  const outer = codeRoot.slice(0, i);
  try {
    const pkg = JSON.parse(readFileSync(path.join(outer, 'package.json'), 'utf8'));
    if (pkg.name === LAB_PACKAGE_NAME) return outer;
  } catch {
    // нет package.json — не лаборатория
  }
  return codeRoot;
}

/**
 * @typedef {object} IsolationConfig
 * @property {string} root Канонический корень проекта.
 * @property {string} browsersPath Значение PLAYWRIGHT_BROWSERS_PATH.
 * @property {string} tmpDir Временный каталог процессов лаборатории.
 */

/**
 * @param {string} [root]
 * @returns {IsolationConfig}
 */
export function isolationConfig(root = isolationRootFor()) {
  const realRoot = realpathSync(root);
  return {
    root: realRoot,
    browsersPath: resolveInsideRoot(realRoot, path.join(realRoot, BROWSERS_DIR_REL)),
    tmpDir: resolveInsideRoot(realRoot, path.join(realRoot, TMP_DIR_REL)),
  };
}

/**
 * Переменные окружения для процессов лаборатории. TMPDIR/TMP/TEMP переводят временные файлы
 * Playwright (профили браузера, загрузки при установке) и тестов внутрь проекта.
 *
 * @param {IsolationConfig} config
 * @returns {Record<string, string>}
 */
export function isolationEnv(config) {
  return {
    PLAYWRIGHT_BROWSERS_PATH: config.browsersPath,
    PLAYWRIGHT_SKIP_BROWSER_GC: '1',
    TMPDIR: config.tmpDir,
    TMP: config.tmpDir,
    TEMP: config.tmpDir,
  };
}

/**
 * Fail closed: процесс должен быть запущен через scripts/run-isolated.mjs.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {IsolationConfig} [config]
 * @returns {IsolationConfig}
 */
export function assertIsolatedEnv(env = process.env, config = isolationConfig()) {
  const expected = isolationEnv(config);
  for (const [key, value] of Object.entries(expected)) {
    if (env[key] !== value) {
      throw new IsolationError(
        'ENV_MISMATCH',
        `${key}=${env[key] ?? '<unset>'}, ожидается ${value}. Запускайте через npm-скрипты (scripts/run-isolated.mjs)`,
      );
    }
  }
  return config;
}

/**
 * Executable браузера обязан существовать и лежать в локальном кеше. Fallback не допускается.
 *
 * @param {string} executablePath
 * @param {IsolationConfig} config
 * @returns {string} Канонический путь executable.
 */
export function assertLocalExecutable(executablePath, config) {
  if (!path.isAbsolute(executablePath) || !isInside(config.browsersPath, path.resolve(executablePath))) {
    throw new IsolationError('OUTSIDE_CACHE', `executable ${executablePath} вне локального кеша ${config.browsersPath}`);
  }
  if (!existsSync(executablePath)) {
    throw new IsolationError(
      'BROWSER_MISSING',
      `браузер не установлен в локальном кеше: ${executablePath}. Установите: npm run browsers:install`,
    );
  }
  const real = realpathSync(executablePath);
  if (!isInside(config.browsersPath, real)) {
    throw new IsolationError('OUTSIDE_CACHE', `executable разрешается вне локального кеша: ${real}`);
  }
  return real;
}

/**
 * Проверка перед запуском браузера в тестах и скриптах.
 *
 * @param {{ executablePath(): string }} browserType Например, chromium из playwright.
 * @returns {IsolationConfig & { executablePath: string }}
 */
export function assertPlaywrightIsolation(browserType) {
  const config = assertIsolatedEnv();
  return { ...config, executablePath: assertLocalExecutable(browserType.executablePath(), config) };
}
