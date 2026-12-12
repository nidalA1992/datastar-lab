// Управление сериями E02-08 (DS-LAB-01.4-R1, DS-014-RV-03). Чистая логика без браузера: зависимости
// (открытие прогона, циклы, измерение) внедряются, поэтому стоп-контракт проверяется unit-тестами со stub.
//
// Контракт: при превышении resource limit, нарушении инварианта ресурсов (active/zombie ≠ 0 после цикла),
// pageerror/blocked или любой ошибке НЕ выполняются дальнейшие точки, прогоны и режимы. Сохраняются данные до
// аварийной точки, место остановки (mode/run/point), порог и наблюдаемое значение, список невыполненных серий.
// Медиана и вердикт для неполного набора не вычисляются. Каждый открытый прогон закрывается (finally).
// Удержание узлов positive leak control (режим leak) — ожидаемое и само по себе не нарушение; лимит действует
// для всех режимов.

/**
 * @typedef {object} HeapPoint
 * @property {number} cycles
 * @property {number} usedSize
 * @property {number} [totalSize]
 * @property {number} [embedderHeapUsedSize]
 * @property {number} [backingStorageSize]
 * @property {number} nodes
 * @property {number} [jsEventListeners]
 * @property {number} [documents]
 */

/**
 * @typedef {object} RunHandle
 * @property {(n: number) => Promise<{ active: number, zombie: number }>} cycles
 * @property {() => Promise<HeapPoint>} measure Значения точки (cycles проставит раннер).
 * @property {() => { blocked: string[], pageErrors: string[] }} [diagnostics]
 * @property {() => Promise<void>} close
 */

/**
 * @typedef {object} SeriesConfig
 * @property {string[]} modes
 * @property {number} runsPerMode
 * @property {number} warmup
 * @property {number[]} points
 * @property {{ usedBytes: number, nodes: number }} limits
 * @property {(mode: string, run: number) => Promise<RunHandle>} openRun
 * @property {(line: string) => void} [log]
 */

/**
 * @param {SeriesConfig} cfg
 * @returns {Promise<{ status: 'COMPLETE' | 'HOLD' | 'FAIL' | 'BLOCKED', series: Record<string, any[]>, stop: any, notExecuted: string[], reasons: string[] }>}
 */
export async function runHeapSeries(cfg) {
  /** @type {Record<string, any[]>} */
  const series = Object.fromEntries(cfg.modes.map((m) => [m, []]));
  const planned = cfg.modes.flatMap((m) => Array.from({ length: cfg.runsPerMode }, (_, i) => `${m}#${i + 1}`));
  /** @type {any} */
  let stop = null;
  /** @type {string[]} */
  const reasons = [];
  /** @type {'COMPLETE' | 'HOLD' | 'FAIL' | 'BLOCKED'} */
  let status = 'COMPLETE';

  /** @param {'HOLD' | 'FAIL' | 'BLOCKED'} s @param {object} info */
  const halt = (s, info) => {
    status = s;
    stop = info;
    reasons.push(/** @type {any} */ (info).reason);
  };

  outer: for (const mode of cfg.modes) {
    for (let run = 1; run <= cfg.runsPerMode; run++) {
      /** @type {RunHandle | null} */
      let handle = null;
      /** @type {HeapPoint[]} */
      const points = [];
      const record = { run, points, complete: false };
      series[mode].push(record);
      try {
        handle = await cfg.openRun(mode, run);
        await handle.cycles(cfg.warmup);
        let done = 0;
        for (const point of cfg.points) {
          if (point > done) {
            const state = await handle.cycles(point - done);
            done = point;
            if (state.active !== 0 || state.zombie !== 0) {
              halt('HOLD', { mode, run, point, reason: 'нарушение инварианта ресурсов после циклов', threshold: 'active=0, zombie=0', observed: state });
              break outer;
            }
          }
          const m = await handle.measure();
          points.push({ ...m, cycles: point });
          if (m.usedSize > cfg.limits.usedBytes) {
            halt('HOLD', { mode, run, point, reason: 'превышен лимит usedSize', threshold: cfg.limits.usedBytes, observed: m.usedSize });
            break outer;
          }
          if (m.nodes > cfg.limits.nodes) {
            halt('HOLD', { mode, run, point, reason: 'превышен лимит DOM nodes', threshold: cfg.limits.nodes, observed: m.nodes });
            break outer;
          }
        }
        const diag = handle.diagnostics?.() ?? { blocked: [], pageErrors: [] };
        Object.assign(record, diag);
        if (diag.blocked.length || diag.pageErrors.length) {
          halt('FAIL', { mode, run, point: null, reason: 'внешние запросы или pageerror в серии', threshold: 'blocked=0, pageErrors=0', observed: { blocked: diag.blocked.length, pageErrors: diag.pageErrors.length } });
          break outer;
        }
        record.complete = true;
        Object.assign(record, {
          growthBytes: points.at(-1).usedSize - points[0].usedSize,
          growthNodes: points.at(-1).nodes - points[0].nodes,
        });
        cfg.log?.(`${mode} run ${run}: growth ${record.growthBytes} B, nodes ${record.growthNodes}`);
      } catch (err) {
        const e = /** @type {Error & { code?: string }} */ (err);
        halt(e.code === 'HEAP_BLOCKED' ? 'BLOCKED' : 'FAIL', { mode, run, point: points.at(-1)?.cycles ?? null, reason: `ошибка серии: ${e.message}`, threshold: null, observed: null });
        break outer;
      } finally {
        if (handle) {
          try {
            await handle.close();
          } catch (closeErr) {
            reasons.push(`cleanup ${mode} run ${run}: ${/** @type {Error} */ (closeErr).message}`);
            if (status === 'COMPLETE') status = 'FAIL';
          }
        }
      }
    }
  }
  const executed = new Set(Object.entries(series).flatMap(([m, runs]) => runs.map((r) => `${m}#${r.run}`)));
  const notExecuted = planned.filter((p) => !executed.has(p));
  return { status, series, stop, notExecuted, reasons };
}

/** @param {number[]} values */
export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Сводка и вердикт — только для полного набора (COMPLETE и каждый прогон complete).
 *
 * @param {Record<string, any[]>} series
 * @param {number[]} points
 * @param {{ leakMinGrowthBytes: number, leakToNativeRatio: number, nativeNoiseFloorBytes: number, datastarAnomalyFractionOfLeak: number, datastarAnomalyDomNodes: number }} t
 */
export function summarize(series, points, t) {
  /** @type {Record<string, any>} */
  const summary = {};
  for (const [mode, runs] of Object.entries(series)) {
    if (!runs.length || runs.some((r) => !r.complete)) throw new Error(`summarize: неполная серия ${mode}`);
    summary[mode] = {
      medianGrowthBytes: median(runs.map((r) => r.growthBytes)),
      rangeGrowthBytes: [Math.min(...runs.map((r) => r.growthBytes)), Math.max(...runs.map((r) => r.growthBytes))],
      medianGrowthNodes: median(runs.map((r) => r.growthNodes)),
      byPoint: points.map((p, i) => {
        const used = runs.map((r) => r.points[i].usedSize);
        return { cycles: p, medianUsed: median(used), minUsed: Math.min(...used), maxUsed: Math.max(...used), medianNodes: median(runs.map((r) => r.points[i].nodes)) };
      }),
    };
  }
  const nativeAbs = Math.max(Math.abs(summary.native.medianGrowthBytes), t.nativeNoiseFloorBytes);
  const methodSensitive = summary.leak.medianGrowthBytes >= t.leakMinGrowthBytes && summary.leak.medianGrowthBytes >= t.leakToNativeRatio * nativeAbs;
  const datastarAnomaly = summary.datastar.medianGrowthBytes > t.datastarAnomalyFractionOfLeak * summary.leak.medianGrowthBytes
    || summary.datastar.medianGrowthNodes > t.datastarAnomalyDomNodes;
  return { summary, verdict: { methodSensitive, datastarAnomaly } };
}
