// Изоляция браузеров Playwright в пределах проекта (DS-LAB-01.3-R1).
// Общий кеш (~/Library/Caches/ms-playwright) не используется ни напрямую, ни как fallback:
// все команды запускаются через scripts/run-isolated.mjs, который выставляет переменные
// до загрузки Playwright, а браузер запускается только через launchIsolatedChromium() (R2).
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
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

/** Единственные допустимые опции запуска Chromium в лаборатории (без них — default Playwright: headless shell). */
export const CHROMIUM_LAUNCH_OPTIONS = Object.freeze({ headless: true });

/**
 * Раскладка Chrome Headless Shell внутри каталога ревизии. Поддерживается только платформа стенда;
 * для остальных — отказ (fail closed), а не догадка о пути.
 */
const HEADLESS_SHELL_LAYOUT = Object.freeze({ 'darwin-arm64': ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'] });

/**
 * @typedef {object} PinnedChromium
 * @property {string} revision Общая ревизия chromium и chromium-headless-shell.
 * @property {string} browserVersion
 */

/**
 * Закреплённые ревизии из browsers.json установленного playwright-core (1.65.2, lockfile).
 *
 * @param {{ browsers: { name: string, revision: string, browserVersion?: string }[] }} [browsersJson]
 * @returns {PinnedChromium}
 */
export function pinnedChromium(browsersJson = readBrowsersJson()) {
  const find = (/** @type {string} */ name) => browsersJson.browsers.find((b) => b.name === name);
  const full = find('chromium');
  const shell = find('chromium-headless-shell');
  if (!full || !shell || full.revision !== shell.revision || full.browserVersion !== shell.browserVersion) {
    throw new IsolationError('PIN_MISMATCH', `ревизии chromium и chromium-headless-shell расходятся: ${JSON.stringify({ full, shell })}`);
  }
  return { revision: shell.revision, browserVersion: /** @type {string} */ (shell.browserVersion) };
}

function readBrowsersJson() {
  const pkg = createRequire(import.meta.url).resolve('playwright-core/package.json');
  return JSON.parse(readFileSync(path.join(path.dirname(pkg), 'browsers.json'), 'utf8'));
}

/**
 * Ожидаемый путь Chrome Headless Shell в локальном кеше — именно этот бинарник запускает
 * chromium.launch({ headless: true }) без executablePath.
 *
 * @param {IsolationConfig} config
 * @param {{ revision: string, platform?: string, arch?: string }} opts
 * @returns {string}
 */
export function expectedHeadlessShellPath(config, { revision, platform = process.platform, arch = process.arch }) {
  const layout = HEADLESS_SHELL_LAYOUT[/** @type {keyof typeof HEADLESS_SHELL_LAYOUT} */ (`${platform}-${arch}`)];
  if (!layout) throw new IsolationError('UNSUPPORTED_PLATFORM', `раскладка headless shell для ${platform}-${arch} не квалифицирована`);
  return path.join(config.browsersPath, `chromium_headless_shell-${revision}`, ...layout);
}

/**
 * @typedef {object} PreparedLaunch
 * @property {string} root
 * @property {string} browsersPath
 * @property {string} tmpDir
 * @property {string} executablePath Проверенный канонический путь, который будет запущен.
 * @property {Readonly<{ headless: true, executablePath: string }>} launchOptions Ровно то, что уйдёт в launch().
 * @property {PinnedChromium} pinned
 */

/**
 * Launch contract (DS-LAB-01.3-R2): до запуска проверяет окружение, опции и тот бинарник, который
 * будет запущен, и возвращает опции с этим проверенным путём. Ничего не запускает.
 *
 * @param {{ executablePath(): string }} browserType chromium из playwright (или тестовая подмена).
 * @param {object} [opts]
 * @param {Record<string, unknown>} [opts.options] Опции вызывающего кода; допускаются только пустые.
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {IsolationConfig} [opts.config]
 * @param {PinnedChromium} [opts.pinned]
 * @param {string} [opts.platform]
 * @param {string} [opts.arch]
 * @returns {PreparedLaunch}
 */
export function prepareChromiumLaunch(browserType, opts = {}) {
  const config = opts.config ?? isolationConfig();
  assertIsolatedEnv(opts.env ?? process.env, config);
  const options = opts.options ?? {};
  if (Object.keys(options).length !== 0) {
    throw new IsolationError('LAUNCH_OPTIONS', `опции запуска фиксированы контрактом, получено: ${Object.keys(options).join(', ')}`);
  }
  const pinned = opts.pinned ?? pinnedChromium();

  // Реестр Playwright должен разрешать chromium в локальный кеш с закреплённой ревизией:
  // иначе PLAYWRIGHT_BROWSERS_PATH не действует или ревизия не та (нет fallback).
  const registryDir = path.join(config.browsersPath, `chromium-${pinned.revision}`);
  const registryPath = browserType.executablePath();
  if (!path.isAbsolute(registryPath) || !isInside(registryDir, path.resolve(registryPath))) {
    throw new IsolationError('REGISTRY_MISMATCH', `Playwright разрешает chromium в ${registryPath}, ожидается внутри ${registryDir}`);
  }

  const expected = expectedHeadlessShellPath(config, { revision: pinned.revision, platform: opts.platform, arch: opts.arch });
  // Ни одного symlink в компонентах пути, включая сам бинарник; затем наличие и realpath внутри кеша.
  const checked = resolveInsideRoot(config.root, expected);
  const executablePath = assertLocalExecutable(checked, config);
  if (executablePath !== checked) throw new IsolationError('SYMLINK', `executable разрешается в другой путь: ${executablePath}`);

  return {
    ...config,
    executablePath,
    launchOptions: Object.freeze({ ...CHROMIUM_LAUNCH_OPTIONS, executablePath }),
    pinned,
  };
}

/**
 * Единственная точка запуска Chromium в лаборатории: launch вызывается только после успешного
 * prepareChromiumLaunch и только с проверенным executablePath.
 *
 * @param {{ executablePath(): string, launch(options: object): Promise<any> }} browserType
 * @param {Parameters<typeof prepareChromiumLaunch>[1] & { launcher?: (options: object) => Promise<any> }} [opts]
 * @returns {Promise<{ browser: any, isolation: PreparedLaunch }>}
 */
export async function launchIsolatedChromium(browserType, opts = {}) {
  const isolation = prepareChromiumLaunch(browserType, opts);
  const launch = opts.launcher ?? ((/** @type {object} */ o) => browserType.launch(o));
  const browser = await launch(isolation.launchOptions);
  return { browser, isolation };
}
