// E2E smoke: Playwright Chromium + отдельный экземпляр сервера на эфемерном порту.
// Любой запрос не к собственному loopback origin блокируется и фиксируется как нарушение.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium } from 'playwright';
import { CODE_ROOT, launchIsolatedChromium } from '../../scripts/browser-isolation.mjs';
import { guardedMkdir, guardedWriteFile } from '../../scripts/fs-guard.mjs';
import { createLabServer } from '../../src/server.mjs';
import { connect } from '../helpers.mjs';

const require = createRequire(import.meta.url);
const REPORT_DIR = path.join(CODE_ROOT, 'reports', 'generated');
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');

/** Ресурсы, которые вправе запрашивать страницы стенда. */
const EXPECTED_PATHS = {
  smoke: ['/smoke', '/assets/lab.css', '/vendor/datastar/datastar.js'],
  index: ['/', '/assets/lab.css'],
};

/**
 * @typedef {object} PageEvidence
 * @property {string[]} requests Все запросы (URL), увиденные контекстом.
 * @property {string[]} blocked Заблокированные запросы не к своему origin.
 * @property {string[]} pageErrors
 * @property {{ type: string, text: string }[]} console
 * @property {{ url: string, failure: string }[]} failed
 */

/** @type {Record<string, unknown>} */
const evidence = { runId: RUN_ID, startedAt: new Date().toISOString(), tests: {} };

describe('Chromium smoke', () => {
  /** @type {import('../../src/server.mjs').LabServer} */
  let lab;
  /** @type {import('playwright').Browser} */
  let browser;

  before(async () => {
    guardedMkdir(CODE_ROOT, REPORT_DIR);
    // Fail closed: launch contract проверяет до запуска именно запускаемый headless shell в локальном кеше.
    lab = await createLabServer({ port: 0 });
    const launched = await launchIsolatedChromium(chromium);
    browser = launched.browser;
    const isolation = launched.isolation;
    assert.equal(browser.version(), isolation.pinned.browserVersion);
    Object.assign(evidence, {
      origin: lab.origin,
      browsersPath: isolation.browsersPath,
      chromiumExecutable: isolation.executablePath,
      launchOptions: isolation.launchOptions,
      playwright: require('playwright/package.json').version,
      chromium: browser.version(),
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
    });
  });

  after(async () => {
    const closeStarted = performance.now();
    await browser?.close();
    const result = await lab?.close({ forceAfterMs: 2_000 });
    /** @type {string} */
    let portAfterClose;
    try {
      (await connect(lab.port)).destroy();
      portAfterClose = 'connected';
    } catch (err) {
      portAfterClose = /** @type {NodeJS.ErrnoException} */ (err).code ?? String(err);
    }
    evidence.teardown = {
      browserConnected: browser?.isConnected(),
      serverListening: lab?.server.listening,
      serverClose: result,
      portAfterClose,
      durationMs: Math.round(performance.now() - closeStarted),
    };
    evidence.finishedAt = new Date().toISOString();
    guardedWriteFile(CODE_ROOT, path.join(REPORT_DIR, `e2e-evidence-${RUN_ID}.json`), `${JSON.stringify(evidence, null, 2)}\n`);

    assert.equal(browser.isConnected(), false);
    assert.equal(lab.server.listening, false);
    assert.deepEqual(result, { forced: false }, 'teardown без принудительного закрытия');
    assert.equal(portAfterClose, 'ECONNREFUSED');
  });

  /**
   * Свежий context с сетевым guard'ом и сборщиками ошибок.
   *
   * @param {string} name
   */
  async function openGuardedPage(name) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.tracing.start({ screenshots: true, snapshots: true });
    /** @type {PageEvidence} */
    const ev = { requests: [], blocked: [], pageErrors: [], console: [], failed: [] };

    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (new URL(url).origin === lab.origin) return route.continue();
      ev.blocked.push(url);
      return route.abort('blockedbyclient');
    });
    context.on('request', (req) => ev.requests.push(req.url()));
    context.on('requestfailed', (req) => ev.failed.push({ url: req.url(), failure: req.failure()?.errorText ?? '' }));
    context.on('weberror', (err) => ev.pageErrors.push(String(err.error())));

    const page = await context.newPage();
    page.on('console', (msg) => ev.console.push({ type: msg.type(), text: msg.text() }));
    page.on('pageerror', (err) => ev.pageErrors.push(err.message));
    page.on('websocket', (ws) => ev.blocked.push(`websocket:${ws.url()}`));

    const finish = async () => {
      await context.tracing.stop({ path: path.join(REPORT_DIR, `trace-${name}-${RUN_ID}.zip`) });
      await context.close();
      /** @type {Record<string, unknown>} */ (evidence.tests)[name] = ev;
    };
    return { page, ev, finish };
  }

  /**
   * Ожидание состояния DOM (без sleep).
   *
   * @param {import('playwright').Page} page
   * @param {string} expected
   */
  async function waitForCount(page, expected) {
    await page.waitForFunction(
      (exp) => document.querySelector('#count')?.textContent === exp,
      expected,
      { timeout: 5_000 },
    );
  }

  /**
   * Клик, ожидание изменения #count (без sleep) и точное сравнение значения: неверное значение
   * даёт AssertionError с actual/expected, а не таймаут ожидания (квалификация M1, R2).
   *
   * @param {import('playwright').Page} page
   * @param {string} selector
   * @param {string} expected
   */
  async function clickAndExpectCount(page, selector, expected) {
    const before = await page.textContent('#count');
    await page.click(selector);
    await page.waitForFunction((prev) => document.querySelector('#count')?.textContent !== prev, before, { timeout: 5_000 });
    assert.equal(await page.textContent('#count'), expected, `#count после клика ${selector}: ожидается ${expected}`);
  }

  /** @param {PageEvidence} ev @param {string[]} expectedPaths */
  function assertCleanNetworkAndConsole(ev, expectedPaths) {
    assert.deepEqual(ev.blocked, [], 'внешние запросы заблокированы и зафиксированы');
    assert.deepEqual(ev.pageErrors, [], 'нет pageerror');
    assert.deepEqual(ev.console.filter((m) => m.type === 'error'), [], 'нет console errors');
    assert.deepEqual(ev.failed, [], 'нет неудачных запросов');
    for (const url of ev.requests) assert.equal(new URL(url).origin, lab.origin, `request к чужому origin: ${url}`);
    assert.deepEqual([...new Set(ev.requests.map((u) => new URL(u).pathname))].sort(), [...expectedPaths].sort());
  }

  test('счётчик на реальном Datastar: 0 → 1 → 2 → 1', { timeout: 30_000 }, async () => {
    const { page, ev, finish } = await openGuardedPage('smoke');
    try {
      const response = await page.goto(`${lab.origin}/smoke`);
      assert.equal(response?.status(), 200);

      await waitForCount(page, '0');
      await clickAndExpectCount(page, '#inc', '1');
      await clickAndExpectCount(page, '#inc', '2');
      await clickAndExpectCount(page, '#dec', '1');

      assertCleanNetworkAndConsole(ev, EXPECTED_PATHS.smoke);
    } finally {
      await finish();
    }
  });

  test('индекс: версия runtime, статусы и ссылки E01–E05, без внешних запросов', { timeout: 30_000 }, async () => {
    const { page, ev, finish } = await openGuardedPage('index');
    try {
      const response = await page.goto(`${lab.origin}/`);
      assert.equal(response?.status(), 200);
      assert.equal(await page.textContent('h1'), 'Datastar Lab');
      assert.equal(await page.textContent('#runtime-version'), 'Datastar Free v1.0.5');
      const statuses = await page.$$eval('.experiment', (els) => els.map((el) => [
        el.getAttribute('data-experiment'),
        el.querySelector('.status')?.textContent,
        el.querySelector('a')?.getAttribute('href') ?? null,
      ]));
      // DS-LAB-01.4: E01/E02 реализованы и ожидают review; E03–E05 не реализованы и без ссылок.
      assert.deepEqual(statuses, [
        ['E01', 'Implemented / awaiting review', '/experiments/e01'],
        ['E02', 'Implemented / awaiting review', '/experiments/e02'],
        ['E03', 'Not implemented', null],
        ['E04', 'Not implemented', null],
        ['E05', 'Not implemented', null],
      ]);
      assertCleanNetworkAndConsole(ev, EXPECTED_PATHS.index);
    } finally {
      await finish();
    }
  });

  test('чувствительность: при подмене bundle заглушкой счётчик не инициализируется', { timeout: 30_000 }, async () => {
    const context = await browser.newContext();
    try {
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== lab.origin) return route.abort('blockedbyclient');
        if (url.pathname === '/vendor/datastar/datastar.js') {
          return route.fulfill({ status: 200, contentType: 'text/javascript', body: 'export {};\n' });
        }
        return route.continue();
      });
      const page = await context.newPage();
      await page.goto(`${lab.origin}/smoke`, { waitUntil: 'load' });
      await page.click('#inc');
      // Два кадра рендера после клика: рабочий Datastar к этому моменту уже обновил бы DOM.
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      assert.equal(await page.textContent('#count'), 'not initialized');
      // Тот же waitForCount, что в основном тесте, должен упасть.
      await assert.rejects(
        page.waitForFunction(() => document.querySelector('#count')?.textContent === '0', undefined, { timeout: 500 }),
        /Timeout/,
      );
    } finally {
      await context.close();
    }
  });

  test('guard: внешний запрос блокируется и фиксируется', { timeout: 30_000 }, async () => {
    const { page, ev, finish } = await openGuardedPage('guard-selftest');
    try {
      // about:blank без CSP: запрос доходит до route-guard'а. Домен .invalid не резолвится (RFC 6761).
      const failed = page.waitForEvent('requestfailed');
      await page.setContent('<img src="https://external.invalid/pixel.png">');
      const req = await failed;
      assert.equal(req.url(), 'https://external.invalid/pixel.png');
      assert.deepEqual(ev.blocked, ['https://external.invalid/pixel.png']);
    } finally {
      await finish();
    }
  });
});
