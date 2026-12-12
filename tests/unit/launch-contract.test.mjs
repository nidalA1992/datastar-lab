// Launch contract (R2-01): отказ происходит до запуска, launcher при отказе не вызывается.
// Только синтетические пути внутри <lab>/.cache/tmp; бинарники — пустые файлы, ничего не запускается.
// Общий кеш Playwright и внешние ресурсы не используются.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  CHROMIUM_LAUNCH_OPTIONS,
  IsolationError,
  TMP_DIR_REL,
  expectedHeadlessShellPath,
  isolationConfig,
  isolationEnv,
  isolationRootFor,
  launchIsolatedChromium,
  pinnedChromium,
  prepareChromiumLaunch,
} from '../../scripts/browser-isolation.mjs';
import { guardedMkdir, guardedRm, guardedWriteFile } from '../../scripts/fs-guard.mjs';

const LAB = isolationRootFor();
const PINNED = { revision: '1255', browserVersion: '159.0.8154.6' };
const PLATFORM = { platform: 'darwin', arch: 'arm64' };

describe('launch contract', () => {
  /** @type {string} */ let base;
  /** @type {string} */ let synth;
  /** @type {string} */ let outside;
  /** @type {ReturnType<typeof isolationConfig>} */ let config;
  /** @type {string} */ let shell;
  /** @type {string} */ let full;
  /** @type {{ calls: object[], launch: (o: object) => Promise<object> }} */ let launcher;

  before(() => {
    const tmpRoot = guardedMkdir(LAB, path.join(LAB, TMP_DIR_REL));
    base = realpathSync(mkdtempSync(path.join(tmpRoot, 'launch-')));
  });
  after(() => {
    guardedRm(LAB, base);
  });

  beforeEach(() => {
    const run = realpathSync(mkdtempSync(path.join(base, 'case-')));
    synth = guardedMkdir(LAB, path.join(run, 'project'));
    outside = guardedMkdir(LAB, path.join(run, 'outside'));
    config = isolationConfig(synth);
    full = path.join(config.browsersPath, 'chromium-1255', 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');
    shell = expectedHeadlessShellPath(config, { revision: '1255', ...PLATFORM });
    guardedWriteFile(synth, full, '');
    guardedWriteFile(synth, shell, '');
    /** @type {object[]} */
    const calls = [];
    launcher = { calls, launch: async (o) => { calls.push(o); return { fake: true }; } };
  });

  /** @param {string} [registryPath] */
  const browserType = (registryPath) => ({
    executablePath: () => registryPath ?? full,
    launch: async () => { throw new Error('browserType.launch не должен вызываться напрямую'); },
  });

  /**
   * @param {object} [overrides]
   */
  const run = (overrides = {}) => launchIsolatedChromium(browserType(), {
    config, env: isolationEnv(config), pinned: PINNED, ...PLATFORM, launcher: launcher.launch, ...overrides,
  });

  /**
   * @param {Promise<unknown>} promise
   * @param {string} code
   */
  async function rejectsBeforeLaunch(promise, code) {
    await assert.rejects(promise, (err) => err instanceof IsolationError && err.code === code);
    assert.equal(launcher.calls.length, 0, 'launch не должен вызываться при отказе');
  }

  test('разрешённый случай: launch вызывается один раз ровно с проверенным headless shell', async () => {
    const { browser, isolation } = await run();
    assert.deepEqual(browser, { fake: true });
    assert.deepEqual(launcher.calls, [{ headless: true, executablePath: shell }]);
    assert.equal(isolation.executablePath, shell);
    assert.ok(Object.isFrozen(isolation.launchOptions));
    assert.deepEqual(CHROMIUM_LAUNCH_OPTIONS, { headless: true });
  });

  test('нет ожидаемого headless shell при наличии полного Chromium → BROWSER_MISSING, без launch', async () => {
    rmSync(shell);
    assert.ok(statSync(full).isFile(), 'полный Chromium на месте');
    await rejectsBeforeLaunch(run(), 'BROWSER_MISSING');
  });

  test('headless shell — symlink на файл вне синтетического проекта → SYMLINK, sentinel не тронут', async () => {
    const sentinel = path.join(outside, 'sentinel-shell');
    writeFileSync(sentinel, 'sentinel');
    rmSync(shell);
    symlinkSync(sentinel, shell);
    await rejectsBeforeLaunch(run(), 'SYMLINK');
    assert.equal(readFileSync(sentinel, 'utf8'), 'sentinel');
  });

  test('каталог ревизии — symlink на внешний каталог с той же раскладкой → SYMLINK', async () => {
    const revDir = path.join(config.browsersPath, 'chromium_headless_shell-1255');
    const ext = path.join(outside, 'chromium_headless_shell-1255');
    guardedWriteFile(LAB, path.join(ext, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'), '');
    guardedRm(LAB, revDir);
    symlinkSync(ext, revDir);
    await rejectsBeforeLaunch(run(), 'SYMLINK');
  });

  test('подмена опций запуска (executablePath, headless:false, channel, args) → LAUNCH_OPTIONS', async () => {
    for (const options of [{ executablePath: path.join(outside, 'chrome') }, { headless: false }, { channel: 'chrome' }, { args: ['--no-sandbox'] }]) {
      await rejectsBeforeLaunch(run({ options }), 'LAUNCH_OPTIONS');
    }
  });

  test('неправильное окружение (нет переменных, чужой путь кеша, TMPDIR вне проекта) → ENV_MISMATCH', async () => {
    const env = isolationEnv(config);
    await rejectsBeforeLaunch(run({ env: {} }), 'ENV_MISMATCH');
    await rejectsBeforeLaunch(run({ env: { ...env, PLAYWRIGHT_BROWSERS_PATH: path.join(outside, 'ms-playwright') } }), 'ENV_MISMATCH');
    await rejectsBeforeLaunch(run({ env: { ...env, PLAYWRIGHT_SKIP_BROWSER_GC: '0' } }), 'ENV_MISMATCH');
    await rejectsBeforeLaunch(run({ env: { ...env, TMPDIR: outside } }), 'ENV_MISMATCH');
  });

  test('реестр Playwright разрешает chromium вне локального кеша/в другую ревизию → REGISTRY_MISMATCH (нет fallback)', async () => {
    for (const registryPath of [path.join(outside, 'chromium-1255', 'chrome'), path.join(config.browsersPath, 'chromium-1228', 'chrome'), 'relative/chrome']) {
      await rejectsBeforeLaunch(
        launchIsolatedChromium(browserType(registryPath), { config, env: isolationEnv(config), pinned: PINNED, ...PLATFORM, launcher: launcher.launch }),
        'REGISTRY_MISMATCH',
      );
    }
  });

  test('неквалифицированная платформа → UNSUPPORTED_PLATFORM, без угадывания пути', async () => {
    await rejectsBeforeLaunch(run({ platform: 'linux', arch: 'x64' }), 'UNSUPPORTED_PLATFORM');
  });

  test('prepareChromiumLaunch ничего не запускает и возвращает те же опции', () => {
    const prepared = prepareChromiumLaunch(browserType(), { config, env: isolationEnv(config), pinned: PINNED, ...PLATFORM });
    assert.deepEqual(prepared.launchOptions, { headless: true, executablePath: shell });
  });
});

describe('launch contract: закреплённые ревизии', () => {
  test('browsers.json установленного playwright-core: chromium и headless shell r1255 / 159.0.8154.6', () => {
    assert.deepEqual(pinnedChromium(), PINNED);
  });

  test('расхождение ревизий chromium и headless shell → PIN_MISMATCH', () => {
    assert.throws(
      () => pinnedChromium({ browsers: [{ name: 'chromium', revision: '1255', browserVersion: 'x' }, { name: 'chromium-headless-shell', revision: '1254', browserVersion: 'x' }] }),
      (err) => err instanceof IsolationError && err.code === 'PIN_MISMATCH',
    );
    assert.throws(() => pinnedChromium({ browsers: [] }), (err) => err instanceof IsolationError && err.code === 'PIN_MISMATCH');
  });
});
