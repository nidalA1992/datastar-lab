// Общие помощники E2E DS-LAB-01.4: запуск сервера и Chromium через launch contract, guarded context,
// evidence в reports/generated через fs-guard. Тексты assertion совпадают с smoke.test.mjs намеренно:
// мутационный classifier (M3a/M3b) распознаёт отказ по этим сообщениям.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium } from 'playwright';
import { CODE_ROOT, launchIsolatedChromium } from '../../scripts/browser-isolation.mjs';
import { guardedMkdir, guardedWriteFile } from '../../scripts/fs-guard.mjs';
import { createLabServer } from '../../src/server.mjs';
import { createResourceScope, startOwnedLab } from '../../scripts/lab-resources.mjs';
import { connect } from '../helpers.mjs';

const require = createRequire(import.meta.url);
export const REPORT_DIR = path.join(CODE_ROOT, 'reports', 'generated');
export const newRunId = () => new Date().toISOString().replace(/[:.]/g, '-');

/**
 * @typedef {object} GuardEvidence
 * @property {string[]} requests
 * @property {string[]} blocked Запросы не к своему origin (заблокированы route guard'ом).
 * @property {string[]} pageErrors
 * @property {{ type: string, text: string, url: string }[]} console
 * @property {{ url: string, failure: string }[]} failed
 */

/**
 * Лаборатория для одного test-файла: сервер на эфемерном порту + Chromium из локального кеша.
 *
 * @param {string} name Префикс файла evidence.
 */
export async function startLab(name) {
  guardedMkdir(CODE_ROOT, REPORT_DIR);
  const runId = newRunId();
  // DS-LAB-01.4-R1 (RV-01): сервер и браузер регистрируются сразу после получения; при отказе launch или
  // проверки версии уже полученные ресурсы закрываются, первичная ошибка сохраняется.
  const scope = createResourceScope({ closeTimeoutMs: 15_000 });
  /** @type {Awaited<ReturnType<typeof startOwnedLab>>} */
  let started;
  try {
    started = await startOwnedLab(scope, {
      createServer: () => createLabServer({ port: 0 }),
      launch: () => launchIsolatedChromium(chromium),
      verify: (b, iso) => assert.equal(b.version(), iso.pinned.browserVersion),
    });
  } catch (err) {
    const report = await scope.closeAll();
    if (report.errors.length) Object.assign(/** @type {object} */ (err), { cleanupErrors: report.errors });
    throw err;
  }
  const { lab, browser, isolation } = started;
  /** @type {Record<string, any>} */
  const evidence = {
    runId,
    name,
    startedAt: new Date().toISOString(),
    playwright: require('playwright/package.json').version,
    chromium: browser.version(),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    chromiumExecutable: isolation.executablePath,
    tests: {},
  };

  /**
   * Свежий context с route guard: всё, что не own origin, блокируется и фиксируется.
   *
   * @param {string} testName
   * @param {{ viewport?: { width: number, height: number } }} [opts]
   */
  async function openGuardedPage(testName, opts = {}) {
    const contextName = `context:${testName}`;
    const context = scope.adopt(contextName, await browser.newContext({ serviceWorkers: 'block', viewport: opts.viewport ?? { width: 1440, height: 1000 } }), (c) => c.close());
    /** @type {GuardEvidence} */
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
    page.on('console', (msg) => ev.console.push({ type: msg.type(), text: msg.text(), url: msg.location().url }));
    page.on('pageerror', (err) => ev.pageErrors.push(err.message));
    page.on('websocket', (ws) => ev.blocked.push(`websocket:${ws.url()}`));
    /** @type {Record<string, unknown>} */
    const notes = {};
    const finish = async () => {
      evidence.tests[testName] = { ...ev, notes };
      await context.close();
      scope.release(contextName);
    };
    return { context, page, ev, notes, finish };
  }

  async function stop() {
    // Все оставшиеся ресурсы (contexts, browser, server) закрываются независимо друг от друга, с deadline.
    const report = await scope.closeAll();
    const result = report.errors.length ? { errors: report.errors.map((e) => e.message) } : { forced: false };
    /** @type {string} */
    let portAfterClose;
    try {
      (await connect(lab.port)).destroy();
      portAfterClose = 'connected';
    } catch (err) {
      portAfterClose = /** @type {NodeJS.ErrnoException} */ (err).code ?? String(err);
    }
    evidence.teardown = { browserConnected: browser.isConnected(), serverListening: lab.server.listening, serverClose: result, closed: report.closed, portAfterClose };
    evidence.finishedAt = new Date().toISOString();
    guardedWriteFile(CODE_ROOT, path.join(REPORT_DIR, `${name}-evidence-${runId}.json`), `${JSON.stringify(evidence, null, 2)}\n`);
    assert.equal(browser.isConnected(), false);
    assert.equal(lab.server.listening, false);
    assert.deepEqual(result, { forced: false }, 'teardown без принудительного закрытия');
    assert.equal(portAfterClose, 'ECONNREFUSED');
  }

  return { lab, browser, evidence, openGuardedPage, stop };
}

/**
 * Те же проверки, что в smoke: нет внешних запросов, ошибок и console errors (кроме явно ожидаемых).
 *
 * @param {GuardEvidence} ev
 * @param {string} origin
 * @param {{ allowConsole?: RegExp }} [opts]
 */
export function assertCleanNetworkAndConsole(ev, origin, opts = {}) {
  assert.deepEqual(ev.blocked, [], 'внешние запросы заблокированы и зафиксированы');
  assert.deepEqual(ev.pageErrors, [], 'нет pageerror');
  const errors = ev.console.filter((m) => m.type === 'error' && !(opts.allowConsole && opts.allowConsole.test(m.text)));
  assert.deepEqual(errors, [], 'нет console errors');
  for (const url of ev.requests) {
    if (!url.startsWith('blob:')) assert.equal(new URL(url).origin, origin, `request к чужому origin: ${url}`);
  }
}

/**
 * Ожидание условия в странице с ограниченным таймаутом (без sleep).
 *
 * @param {import('playwright').Page | import('playwright').Frame} target
 * @param {string | ((arg: any) => unknown)} fn
 * @param {unknown} [arg]
 * @param {number} [timeout]
 */
export function waitFor(target, fn, arg, timeout = 5_000) {
  return target.waitForFunction(/** @type {any} */ (fn), arg, { timeout });
}
