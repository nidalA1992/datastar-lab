// Изоляция кеша браузеров (R1). Негативные сценарии — только на синтетических путях внутри проекта:
// общий кеш Playwright не читается и не используется даже для проверки fallback.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  BROWSERS_DIR_REL,
  CODE_ROOT,
  IsolationError,
  TMP_DIR_REL,
  assertIsolatedEnv,
  assertLocalExecutable,
  isolationConfig,
  isolationEnv,
  isolationRootFor,
  resolveInsideRoot,
} from '../../scripts/browser-isolation.mjs';
import { guardedRm } from '../../scripts/fs-guard.mjs';

const execFileAsync = promisify(execFile);
const ROOT = isolationRootFor();
const RUN_ISOLATED = path.join(CODE_ROOT, 'scripts', 'run-isolated.mjs');

/**
 * @param {() => unknown} fn
 * @param {string} code
 */
function assertIsolationError(fn, code) {
  assert.throws(fn, (err) => err instanceof IsolationError && err.code === code);
}

/** Временный каталог лаборатории: дочерние процессы тестов не пишут в системный /tmp (DS-R1-DEV-01). */
const LAB_TMP = path.join(ROOT, TMP_DIR_REL);
mkdirSync(LAB_TMP, { recursive: true });

/**
 * Окружение без переменных Playwright от run-isolated. TMPDIR/TMP/TEMP не удаляются, а указывают
 * внутрь проекта: без них Node берёт /tmp, и Playwright создаёт там каталоги профиля до ошибки запуска.
 *
 * @param {string} [tmpDir] Каталог внутри проекта.
 */
function envWithout(tmpDir = LAB_TMP) {
  const env = { ...process.env };
  for (const key of ['PLAYWRIGHT_BROWSERS_PATH', 'PLAYWRIGHT_SKIP_BROWSER_GC']) delete env[key];
  return { ...env, TMPDIR: tmpDir, TMP: tmpDir, TEMP: tmpDir };
}

describe('browser isolation: пути', () => {
  /** @type {string} Синтетический «проект» внутри <lab>/.cache/tmp. */
  let synth;
  /** @type {string} Соседний каталог: вне синтетического проекта, но внутри лаборатории. */
  let outside;

  before(() => {
    const base = path.join(ROOT, '.cache', 'tmp');
    mkdirSync(base, { recursive: true });
    const tmp = realpathSync(mkdtempSync(path.join(base, 'isolation-')));
    synth = path.join(tmp, 'project');
    outside = path.join(tmp, 'outside');
    mkdirSync(synth);
    mkdirSync(outside);
  });
  after(() => {
    guardedRm(ROOT, path.dirname(synth));
  });

  test('1. разрешённый локальный путь принимается и канонизируется', () => {
    const target = path.join(synth, BROWSERS_DIR_REL);
    assert.equal(resolveInsideRoot(synth, target), target);
    mkdirSync(target, { recursive: true });
    assert.equal(resolveInsideRoot(synth, `${synth}/./.cache/../.cache/ms-playwright`), target);
  });

  test('конфигурация проекта: кеш и TMPDIR внутри канонического корня', () => {
    const config = isolationConfig();
    assert.equal(config.root, realpathSync(ROOT));
    assert.equal(config.browsersPath, path.join(config.root, '.cache', 'ms-playwright'));
    assert.equal(config.tmpDir, path.join(config.root, '.cache', 'tmp'));
    assert.deepEqual(isolationEnv(config), {
      PLAYWRIGHT_BROWSERS_PATH: config.browsersPath,
      PLAYWRIGHT_SKIP_BROWSER_GC: '1',
      TMPDIR: config.tmpDir,
      TMP: config.tmpDir,
      TEMP: config.tmpDir,
    });
  });

  test('2. путь за пределами проекта отклоняется', () => {
    assertIsolationError(() => resolveInsideRoot(synth, outside), 'OUTSIDE_ROOT');
    assertIsolationError(() => resolveInsideRoot(synth, path.join(synth, '..', 'outside', 'ms-playwright')), 'OUTSIDE_ROOT');
    assertIsolationError(() => resolveInsideRoot(synth, synth), 'OUTSIDE_ROOT');
    assertIsolationError(() => resolveInsideRoot(synth, '.cache/ms-playwright'), 'NOT_ABSOLUTE');
  });

  test('3. symlink, ведущий за пределы проекта, отклоняется (промежуточный и конечный)', () => {
    const viaDir = path.join(synth, 'linked-cache');
    symlinkSync(outside, viaDir);
    assertIsolationError(() => resolveInsideRoot(synth, path.join(viaDir, 'ms-playwright')), 'SYMLINK');

    mkdirSync(path.join(synth, 'leaf'));
    const leaf = path.join(synth, 'leaf', 'ms-playwright');
    symlinkSync(outside, leaf);
    assertIsolationError(() => resolveInsideRoot(synth, leaf), 'SYMLINK');
  });

  test('symlink внутри проекта на каталог проекта тоже отклоняется (без исключений)', () => {
    mkdirSync(path.join(synth, 'real'));
    symlinkSync(path.join(synth, 'real'), path.join(synth, 'alias'));
    assertIsolationError(() => resolveInsideRoot(synth, path.join(synth, 'alias', 'x')), 'SYMLINK');
  });

  test('копия проекта в <lab>/.cache/… использует кеш внешней лаборатории, прочие — свой', () => {
    const lab = path.join(path.dirname(synth), 'lab');
    const copy = path.join(lab, '.cache', 'mutation', 'm1');
    mkdirSync(copy, { recursive: true });
    writeFileSync(path.join(lab, 'package.json'), JSON.stringify({ name: 'datastar-lab' }));
    assert.equal(isolationRootFor(copy), lab);
    writeFileSync(path.join(lab, 'package.json'), JSON.stringify({ name: 'other' }));
    assert.equal(isolationRootFor(copy), copy);
    // synth сам лежит в <lab>/.cache/tmp — его кеш принадлежит настоящей лаборатории.
    assert.equal(isolationRootFor(synth), ROOT);
    assert.equal(isolationRootFor('/synthetic/project'), '/synthetic/project');
  });

  test('4a. отсутствие браузера в локальном кеше — понятная ошибка, без fallback', () => {
    const config = isolationConfig(synth);
    const missing = path.join(config.browsersPath, 'chromium-1255', 'chrome');
    assertIsolationError(() => assertLocalExecutable(missing, config), 'BROWSER_MISSING');
    assert.throws(() => assertLocalExecutable(missing, config), /npm run browsers:install/);
    assertIsolationError(() => assertLocalExecutable(path.join(outside, 'chrome'), config), 'OUTSIDE_CACHE');
  });

  test('4b. Playwright с пустым локальным кешем падает на локальном пути, а не берёт общий кеш', async () => {
    const empty = path.join(synth, 'empty-browsers');
    const tmp = path.join(synth, 'tmp-4b');
    mkdirSync(empty);
    mkdirSync(tmp);
    const script = [
      "const { chromium } = await import('playwright');",
      'try { await chromium.launch(); console.log("LAUNCHED"); }',
      'catch (e) { console.log(JSON.stringify({ message: e.message, executable: chromium.executablePath() })); }',
    ].join('\n');
    const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: CODE_ROOT,
      env: { ...envWithout(tmp), PLAYWRIGHT_BROWSERS_PATH: empty, PLAYWRIGHT_SKIP_BROWSER_GC: '1' },
    });
    // Временные каталоги Playwright созданы в синтетическом TMPDIR внутри проекта, а не в системном temp.
    assert.ok(readdirSync(tmp).some((name) => name.startsWith('playwright')), 'временные файлы Playwright внутри проекта');
    assert.ok(!stdout.includes('LAUNCHED'), 'браузер не должен запуститься');
    const result = JSON.parse(stdout);
    assert.ok(result.executable.startsWith(`${empty}${path.sep}`), result.executable);
    assert.match(result.message, /Executable doesn't exist at/);
    assert.ok(result.message.includes(empty), 'ошибка указывает на синтетический локальный путь');
    assert.ok(!/Library\/Caches\/ms-playwright/.test(result.message), 'нет обращения к общему кешу');
  });

  test('без run-isolated: assertIsolatedEnv и npm run env завершаются с ошибкой', async () => {
    assertIsolationError(() => assertIsolatedEnv(envWithout()), 'ENV_MISMATCH');
    assertIsolationError(
      () => assertIsolatedEnv({ ...process.env, PLAYWRIGHT_BROWSERS_PATH: outside }),
      'ENV_MISMATCH',
    );
    await assert.rejects(
      execFileAsync(process.execPath, [path.join(CODE_ROOT, 'scripts', 'env-report.mjs')], { cwd: CODE_ROOT, env: envWithout() }),
      (err) => /** @type {{ code: number, stderr: string }} */ (err).code === 1
        && /isolation:ENV_MISMATCH/.test(/** @type {{ stderr: string }} */ (err).stderr),
    );
  });
});

describe('browser isolation: единая конфигурация команд', () => {
  /** @type {Record<string, string>} */
  const scripts = JSON.parse(readFileSync(path.join(CODE_ROOT, 'package.json'), 'utf8')).scripts;

  test('6a. все команды с Playwright и тестами идут через run-isolated.mjs', () => {
    for (const name of ['browsers:install', 'test', 'test:e2e', 'env', 'verify:mutations']) {
      assert.match(scripts[name], /^node scripts\/run-isolated\.mjs node /, name);
    }
    assert.equal(scripts.verify, 'npm run verify:integrity && npm test && npm run test:e2e');
    for (const [name, cmd] of Object.entries(scripts)) {
      assert.ok(!/\bnpx\b/.test(cmd), `${name}: npx запрещён`);
      assert.ok(!/playwright install/.test(cmd), `${name}: прямой playwright install запрещён`);
    }
  });

  test('6b. run-isolated выставляет одинаковые переменные и перекрывает унаследованные', async () => {
    const probe = 'console.log(JSON.stringify(Object.fromEntries(["PLAYWRIGHT_BROWSERS_PATH","PLAYWRIGHT_SKIP_BROWSER_GC","TMPDIR","TMP","TEMP"].map((k) => [k, process.env[k]]))))';
    const { stdout } = await execFileAsync(process.execPath, [RUN_ISOLATED, 'node', '-e', probe], {
      cwd: CODE_ROOT,
      env: { ...envWithout(), PLAYWRIGHT_BROWSERS_PATH: '/synthetic/shared-cache', PLAYWRIGHT_SKIP_BROWSER_GC: '0' },
    });
    assert.deepEqual(JSON.parse(stdout), isolationEnv(isolationConfig()));
  });

  test('run-isolated передаёт exit code дочернего процесса', async () => {
    await assert.rejects(
      execFileAsync(process.execPath, [RUN_ISOLATED, 'node', '-e', 'process.exit(7)'], { cwd: CODE_ROOT }),
      (err) => /** @type {{ code: number }} */ (err).code === 7,
    );
  });
});
