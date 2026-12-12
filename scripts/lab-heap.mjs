// npm run lab:heap — E02-08 heap observation (DS-LAB-01.4 §4; управление усилено в DS-LAB-01.4-R1).
// Запуск только через scripts/run-isolated.mjs, браузер — только launchIsolatedChromium(). Три серии × 3
// независимых прогона (свежий context на прогон): native (DOM без Datastar), datastar (тот же fixture +
// минимальный data-probe), leak (positive control). Прогрев 100 циклов, затем точки 0/100/250/500/750/1000.
// Метод: CDP HeapProfiler.collectGarbage (×2) + Runtime.getHeapUsage; дополнительно Memory.getDOMCounters.
// Если CDP-метрика недоступна — BLOCKED (exit 2), без подмены performance.memory.
// R1: любой HOLD/FAIL/BLOCKED останавливает все дальнейшие точки, прогоны и режимы (scripts/heap-series.mjs);
// server/browser/context/CDP регистрируются в resource scope и закрываются с deadline (scripts/lab-resources.mjs).
// Результаты: reports/generated/heap-<runId>/ через fs-guard. Raw heap snapshots не создаются.
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { assertIsolatedEnv, launchIsolatedChromium } from './browser-isolation.mjs';
import { guardedMkdir, guardedWriteFile } from './fs-guard.mjs';
import { runHeapSeries, summarize } from './heap-series.mjs';
import { createResourceScope, startOwnedLab } from './lab-resources.mjs';
import { createLabServer } from '../src/server.mjs';

const require = createRequire(import.meta.url);
const config = assertIsolatedEnv();
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const OUT = path.join(config.root, 'reports', 'generated', `heap-${RUN_ID}`);

// ---- Параметры и пороги: зафиксированы ДО выполнения (ТЗ §4 E02-08), без изменений с R0 ----
const MODES = ['native', 'datastar', 'leak'];
const RUNS_PER_MODE = 3;
const WARMUP = 100;
const POINTS = [0, 100, 250, 500, 750, 1000];
const GC_PASSES = 2;
const LIMITS = { usedBytes: 512 * 1024 * 1024, nodes: 50_000 };
const THRESHOLDS = Object.freeze({
  // Positive control удерживает 1000 узлов с payload 4 KiB в V8 heap (≈ ≥4 MiB).
  // Метод считается чувствительным, если медианный рост leak ≥ 2 MiB и ≥ 10× |медианного роста native|
  // (но не меньше 10× 64 KiB, чтобы шум около нуля не завышал требование).
  leakMinGrowthBytes: 2 * 1024 * 1024,
  leakToNativeRatio: 10,
  nativeNoiseFloorBytes: 64 * 1024,
  // Аномалия Datastar-серии (→ HOLD и расследование): медианный рост > 25% медианного роста leak
  // либо медианный рост DOM nodes > 100 (fixture после unmount не должен оставлять узлов).
  datastarAnomalyFractionOfLeak: 0.25,
  datastarAnomalyDomNodes: 100,
});

guardedMkdir(config.root, OUT);
/** @type {Record<string, any>} */
const results = {
  runId: RUN_ID,
  startedAt: new Date().toISOString(),
  method: {
    gc: `HeapProfiler.collectGarbage ×${GC_PASSES} перед каждой точкой`,
    heap: 'Runtime.getHeapUsage (usedSize, totalSize, embedderHeapUsedSize, backingStorageSize; bytes)',
    dom: 'Memory.getDOMCounters (documents, nodes, jsEventListeners)',
    warmup: WARMUP,
    points: POINTS,
    runsPerMode: RUNS_PER_MODE,
    limits: LIMITS,
    stopContract: 'HOLD/FAIL/BLOCKED останавливает все дальнейшие точки, прогоны и режимы (R1)',
    note: 'Принудительный GC — диагностический режим, не пользовательская производительность.',
  },
  thresholds: THRESHOLDS,
};
/** @type {string} */
let status = 'FAIL';
/** @type {string[]} */
let reasons = [];
const scope = createResourceScope({ closeTimeoutMs: 15_000 });

try {
  const { lab, browser, isolation } = await startOwnedLab(scope, {
    createServer: () => createLabServer({ port: 0 }),
    launch: () => launchIsolatedChromium(chromium),
  });
  results.environment = {
    node: process.version,
    playwright: require('playwright/package.json').version,
    chromium: browser.version(),
    platform: `${process.platform} ${process.arch}`,
    headless: true,
    executable: isolation.executablePath,
  };

  const outcome = await runHeapSeries({
    modes: MODES,
    runsPerMode: RUNS_PER_MODE,
    warmup: WARMUP,
    points: POINTS,
    limits: LIMITS,
    log: (line) => console.log(line),
    async openRun(mode, run) {
      const name = `context:${mode}#${run}`;
      const context = scope.adopt(name, await browser.newContext({ serviceWorkers: 'block' }), (c) => c.close());
      /** @type {string[]} */
      const blocked = [];
      /** @type {string[]} */
      const pageErrors = [];
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (new URL(url).origin === lab.origin) return route.continue();
        blocked.push(url);
        return route.abort('blockedbyclient');
      });
      const page = await context.newPage();
      page.on('pageerror', (e) => pageErrors.push(e.message));
      await page.goto(`${lab.origin}/experiments/e02/heap?mode=${mode}`);
      await page.evaluate(() => /** @type {any} */ (window).heapLab.ready);
      const cdp = await context.newCDPSession(page);
      try {
        await cdp.send('HeapProfiler.enable');
        await cdp.send('Runtime.getHeapUsage');
      } catch (err) {
        throw Object.assign(new Error(`CDP heap метрика недоступна: ${/** @type {Error} */ (err).message}`), { code: 'HEAP_BLOCKED' });
      }
      return {
        cycles: (n) => page.evaluate((k) => /** @type {any} */ (window).heapLab.cycles(k), n),
        async measure() {
          for (let i = 0; i < GC_PASSES; i++) await cdp.send('HeapProfiler.collectGarbage');
          const heap = await cdp.send('Runtime.getHeapUsage');
          const dom = await cdp.send('Memory.getDOMCounters');
          return {
            cycles: -1, usedSize: heap.usedSize, totalSize: heap.totalSize, embedderHeapUsedSize: heap.embedderHeapUsedSize,
            backingStorageSize: heap.backingStorageSize, nodes: dom.nodes, jsEventListeners: dom.jsEventListeners, documents: dom.documents,
          };
        },
        diagnostics: () => ({ blocked, pageErrors }),
        async close() {
          await page.evaluate(() => /** @type {any} */ (window).heapLab.release()).catch(() => {});
          await cdp.detach().catch(() => {});
          await context.close();
          scope.release(name);
        },
      };
    },
  });
  results.series = outcome.series;
  results.stop = outcome.stop;
  results.notExecuted = outcome.notExecuted;
  reasons = outcome.reasons;
  if (outcome.status === 'COMPLETE') {
    const { summary, verdict } = summarize(outcome.series, POINTS, THRESHOLDS);
    results.summary = summary;
    results.verdict = verdict;
    status = 'PASS';
    if (!verdict.methodSensitive) {
      status = 'INVALID';
      reasons.push('positive control не показал чувствительность метода');
    } else if (verdict.datastarAnomaly) {
      status = 'HOLD';
      reasons.push('аномальный рост в Datastar-серии — требуется расследование');
    }
  } else {
    status = outcome.status;
  }
} catch (err) {
  status = /** @type {any} */ (err).code === 'HEAP_BLOCKED' ? 'BLOCKED' : 'FAIL';
  reasons.push(`ошибка: ${/** @type {Error} */ (err).message}`);
} finally {
  const report = await scope.closeAll();
  results.cleanup = { closed: report.closed, errors: report.errors.map((e) => e.message) };
  if (report.errors.length) {
    if (status === 'PASS') status = 'FAIL';
    reasons.push(`cleanup: ${report.errors.map((e) => e.message).join('; ')}`);
    if (report.errors.some((e) => /** @type {any} */ (e).code === 'CLEANUP_TIMEOUT')) status = 'BLOCKED';
  }
}

results.status = status;
results.reasons = reasons;
results.finishedAt = new Date().toISOString();
guardedWriteFile(config.root, path.join(OUT, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
console.log(`heap observation: ${status}${reasons.length ? ` — ${reasons.join('; ')}` : ''}`);
if (results.summary) {
  for (const mode of MODES) {
    const s = results.summary[mode];
    console.log(`${mode}: median growth ${s.medianGrowthBytes} B (range ${s.rangeGrowthBytes.join('..')}), median DOM nodes growth ${s.medianGrowthNodes}`);
  }
}
if (results.notExecuted?.length) console.log(`не выполнены: ${results.notExecuted.join(', ')}`);
console.log(`results: reports/generated/heap-${RUN_ID}/results.json`);
process.exitCode = status === 'PASS' ? 0 : status === 'BLOCKED' ? 2 : 1;
