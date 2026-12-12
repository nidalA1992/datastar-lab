// npm run lab:heap — E02-08 heap observation (DS-LAB-01.4 §4). Запуск только через scripts/run-isolated.mjs,
// браузер — только launchIsolatedChromium(). Три серии × 3 независимых прогона (свежий context на прогон):
// native (DOM без Datastar), datastar (тот же fixture + минимальный data-probe), leak (positive control).
// Прогрев 100 циклов, затем точки 0/100/250/500/750/1000 основных циклов. Метод: CDP
// HeapProfiler.collectGarbage (×2) + Runtime.getHeapUsage; дополнительно Memory.getDOMCounters.
// Если CDP-метрика недоступна — BLOCKED (exit 2), без подмены performance.memory.
// Результаты: reports/generated/heap-<runId>/ через fs-guard. Raw heap snapshots не создаются.
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { assertIsolatedEnv, launchIsolatedChromium } from './browser-isolation.mjs';
import { guardedMkdir, guardedWriteFile } from './fs-guard.mjs';
import { createLabServer } from '../src/server.mjs';

const require = createRequire(import.meta.url);
const config = assertIsolatedEnv();
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const OUT = path.join(config.root, 'reports', 'generated', `heap-${RUN_ID}`);

// ---- Параметры и пороги: зафиксированы ДО выполнения (ТЗ §4 E02-08) ----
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

/** @param {number[]} values */
function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** @param {any} cdp */
async function measure(cdp) {
  for (let i = 0; i < GC_PASSES; i++) await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  const dom = await cdp.send('Memory.getDOMCounters');
  return { heap, dom };
}

guardedMkdir(config.root, OUT);
const lab = await createLabServer({ port: 0 });
const { browser, isolation } = await launchIsolatedChromium(chromium);
/** @type {Record<string, any>} */
const results = {
  runId: RUN_ID,
  startedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    playwright: require('playwright/package.json').version,
    chromium: browser.version(),
    platform: `${process.platform} ${process.arch}`,
    headless: true,
    executable: isolation.executablePath,
  },
  method: {
    gc: `HeapProfiler.collectGarbage ×${GC_PASSES} перед каждой точкой`,
    heap: 'Runtime.getHeapUsage (usedSize, totalSize, embedderHeapUsedSize, backingStorageSize; bytes)',
    dom: 'Memory.getDOMCounters (documents, nodes, jsEventListeners)',
    warmup: WARMUP,
    points: POINTS,
    runsPerMode: RUNS_PER_MODE,
    note: 'Принудительный GC — диагностический режим, не пользовательская производительность.',
  },
  thresholds: THRESHOLDS,
  series: {},
};
let status = 'PASS';
/** @type {string[]} */
const reasons = [];

try {
  for (const mode of MODES) {
    results.series[mode] = [];
    for (let run = 1; run <= RUNS_PER_MODE; run++) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      /** @type {string[]} */
      const blocked = [];
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (new URL(url).origin === lab.origin) return route.continue();
        blocked.push(url);
        return route.abort('blockedbyclient');
      });
      /** @type {string[]} */
      const pageErrors = [];
      try {
        const page = await context.newPage();
        page.on('pageerror', (e) => pageErrors.push(e.message));
        await page.goto(`${lab.origin}/experiments/e02/heap?mode=${mode}`);
        await page.evaluate(() => /** @type {any} */ (window).heapLab.ready);
        const cdp = await context.newCDPSession(page);
        try {
          await cdp.send('HeapProfiler.enable');
          await cdp.send('Runtime.getHeapUsage');
        } catch (err) {
          status = 'BLOCKED';
          reasons.push(`CDP heap метрика недоступна: ${/** @type {Error} */ (err).message}`);
          throw err;
        }
        await page.evaluate((n) => /** @type {any} */ (window).heapLab.cycles(n), WARMUP);
        /** @type {any[]} */
        const points = [];
        let done = 0;
        for (const point of POINTS) {
          if (point > done) {
            const state = await page.evaluate((n) => /** @type {any} */ (window).heapLab.cycles(n), point - done);
            done = point;
            if (state.active !== 0 || state.zombie !== 0) reasons.push(`${mode} run ${run} point ${point}: active=${state.active} zombie=${state.zombie}`);
          }
          const m = await measure(cdp);
          points.push({ cycles: point, usedSize: m.heap.usedSize, totalSize: m.heap.totalSize, embedderHeapUsedSize: m.heap.embedderHeapUsedSize, backingStorageSize: m.heap.backingStorageSize, nodes: m.dom.nodes, jsEventListeners: m.dom.jsEventListeners, documents: m.dom.documents });
          if (m.heap.usedSize > LIMITS.usedBytes || m.dom.nodes > LIMITS.nodes) {
            reasons.push(`${mode} run ${run}: превышен лимит ресурса, серия остановлена`);
            status = 'HOLD';
            break;
          }
        }
        results.series[mode].push({ run, points, growthBytes: points.at(-1).usedSize - points[0].usedSize, growthNodes: points.at(-1).nodes - points[0].nodes, blocked, pageErrors });
        if (blocked.length || pageErrors.length) reasons.push(`${mode} run ${run}: blocked=${blocked.length} pageErrors=${pageErrors.length}`);
        await page.evaluate(() => /** @type {any} */ (window).heapLab.release());
        await cdp.detach();
      } finally {
        await context.close();
      }
      console.log(`${mode} run ${run}: growth ${results.series[mode].at(-1)?.growthBytes} B, nodes ${results.series[mode].at(-1)?.growthNodes}`);
    }
  }
} catch (err) {
  if (status !== 'BLOCKED') {
    status = 'FAIL';
    reasons.push(`ошибка серии: ${/** @type {Error} */ (err).message}`);
  }
} finally {
  await browser.close();
  await lab.close({ forceAfterMs: 2_000 });
}

if (status === 'PASS') {
  /** @type {Record<string, any>} */
  const summary = {};
  for (const mode of MODES) {
    const runs = results.series[mode];
    summary[mode] = {
      medianGrowthBytes: median(runs.map((r) => r.growthBytes)),
      rangeGrowthBytes: [Math.min(...runs.map((r) => r.growthBytes)), Math.max(...runs.map((r) => r.growthBytes))],
      medianGrowthNodes: median(runs.map((r) => r.growthNodes)),
      byPoint: POINTS.map((p, i) => {
        const used = runs.map((r) => r.points[i].usedSize);
        return { cycles: p, medianUsed: median(used), minUsed: Math.min(...used), maxUsed: Math.max(...used), medianNodes: median(runs.map((r) => r.points[i].nodes)) };
      }),
    };
  }
  const nativeAbs = Math.max(Math.abs(summary.native.medianGrowthBytes), THRESHOLDS.nativeNoiseFloorBytes);
  const sensitive = summary.leak.medianGrowthBytes >= THRESHOLDS.leakMinGrowthBytes
    && summary.leak.medianGrowthBytes >= THRESHOLDS.leakToNativeRatio * nativeAbs;
  const anomaly = summary.datastar.medianGrowthBytes > THRESHOLDS.datastarAnomalyFractionOfLeak * summary.leak.medianGrowthBytes
    || summary.datastar.medianGrowthNodes > THRESHOLDS.datastarAnomalyDomNodes;
  results.summary = summary;
  results.verdict = { methodSensitive: sensitive, datastarAnomaly: anomaly };
  if (!sensitive) {
    status = 'INVALID';
    reasons.push('positive control не показал чувствительность метода');
  } else if (anomaly) {
    status = 'HOLD';
    reasons.push('аномальный рост в Datastar-серии — требуется расследование');
  }
  if (reasons.length && status === 'PASS') status = 'HOLD';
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
console.log(`results: reports/generated/heap-${RUN_ID}/results.json`);
process.exitCode = status === 'PASS' ? 0 : status === 'BLOCKED' ? 2 : 1;
