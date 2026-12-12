// DS-LAB-01.4-R1 (DS-014-RV-03): стоп-контракт серий heap на stub-метриках.
// Память не выделяется, браузер не запускается: проверяется только управляющая логика.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runHeapSeries, summarize } from '../../scripts/heap-series.mjs';

const POINTS = [0, 100, 250, 500, 750, 1000];
const MODES = ['native', 'datastar', 'leak'];
const T = { leakMinGrowthBytes: 2 * 1024 * 1024, leakToNativeRatio: 10, nativeNoiseFloorBytes: 64 * 1024, datastarAnomalyFractionOfLeak: 0.25, datastarAnomalyDomNodes: 100 };

/**
 * Stub openRun: журнал вызовов; used(mode, cycles) задаёт метрику.
 *
 * @param {{ used?: (mode: string, c: number) => number, nodes?: (mode: string, c: number) => number, state?: (mode: string, run: number, c: number) => { active: number, zombie: number }, failOpen?: string, diagnostics?: (mode: string) => any, closeFails?: string }} [o]
 */
function stub(o = {}) {
  /** @type {string[]} */
  const calls = [];
  const openRun = async (/** @type {string} */ mode, /** @type {number} */ run) => {
    calls.push(`open ${mode}#${run}`);
    if (o.failOpen === `${mode}#${run}`) throw new Error('context failed');
    let total = 0;
    return {
      async cycles(/** @type {number} */ n) {
        total += n;
        calls.push(`cycles ${mode}#${run} ${n}`);
        return o.state?.(mode, run, total) ?? { active: 0, zombie: 0 };
      },
      async measure() {
        calls.push(`measure ${mode}#${run}`);
        const c = total - 100;
        return { cycles: -1, usedSize: o.used?.(mode, c) ?? 1000 + (mode === 'leak' ? c * 4200 : 0), nodes: o.nodes?.(mode, c) ?? (mode === 'leak' ? 2 * c : 0) };
      },
      diagnostics: () => o.diagnostics?.(mode) ?? { blocked: [], pageErrors: [] },
      async close() {
        calls.push(`close ${mode}#${run}`);
        if (o.closeFails === `${mode}#${run}`) throw new Error('close failed');
      },
    };
  };
  return { calls, openRun };
}

const base = (/** @type {any} */ s) => ({ modes: MODES, runsPerMode: 3, warmup: 100, points: POINTS, limits: { usedBytes: 50_000, nodes: 50_000 }, openRun: s.openRun });

describe('runHeapSeries', () => {
  test('штатный сценарий: 3×3 прогона, 6 точек, все закрыты, сводка считается', async () => {
    const s = stub({ used: (m, c) => 1000 + (m === 'leak' ? c * 4300 : 0) });
    const out = await runHeapSeries({ ...base(s), limits: { usedBytes: 1e9, nodes: 50_000 } });
    assert.equal(out.status, 'COMPLETE');
    assert.deepEqual(out.notExecuted, []);
    assert.equal(s.calls.filter((c) => c.startsWith('close')).length, 9);
    for (const m of MODES) assert.ok(out.series[m].every((r) => r.complete && r.points.length === 6));
    const { verdict } = summarize(out.series, POINTS, T);
    assert.deepEqual(verdict, { methodSensitive: true, datastarAnomaly: false });
  });

  test('превышение лимита usedSize: остановка, дальнейшие точки/прогоны/режимы не вызываются, прогон закрыт', async () => {
    // leak превышает искусственно малый лимит на точке 250.
    const s = stub({ used: (m, c) => (m === 'leak' && c >= 250 ? 60_000 : 1000) });
    const out = await runHeapSeries(base(s));
    assert.equal(out.status, 'HOLD');
    assert.deepEqual(out.stop, { mode: 'leak', run: 1, point: 250, reason: 'превышен лимит usedSize', threshold: 50_000, observed: 60_000 });
    assert.deepEqual(out.notExecuted, ['leak#2', 'leak#3']);
    const after = s.calls.slice(s.calls.lastIndexOf('measure leak#1'));
    assert.deepEqual(after, ['measure leak#1', 'close leak#1'], 'после превышения — только close');
    assert.equal(out.series.leak[0].complete, false);
    assert.equal(out.series.leak[0].points.length, 3, 'данные до аварийной точки сохранены');
    assert.throws(() => summarize(out.series, POINTS, T), /неполная серия/, 'вердикт для неполного набора не вычисляется');
  });

  test('превышение лимита DOM nodes в первом режиме → остальные режимы не стартуют', async () => {
    const s = stub({ nodes: (m, c) => (c >= 100 ? 60_000 : 0) });
    const out = await runHeapSeries(base(s));
    assert.equal(out.status, 'HOLD');
    assert.equal(out.stop.mode, 'native');
    assert.equal(out.stop.point, 100);
    assert.equal(out.notExecuted.length, 8);
    assert.ok(!s.calls.some((c) => /datastar|leak/.test(c)));
  });

  test('нарушение инварианта ресурсов → HOLD, остановка', async () => {
    const s = stub({ state: (m, run, total) => (m === 'datastar' && total > 300 ? { active: 1, zombie: 0 } : { active: 0, zombie: 0 }) });
    const out = await runHeapSeries(base(s));
    assert.equal(out.status, 'HOLD');
    assert.equal(out.stop.reason, 'нарушение инварианта ресурсов после циклов');
    assert.deepEqual(out.stop.observed, { active: 1, zombie: 0 });
    assert.ok(!s.calls.some((c) => c.startsWith('open leak')));
  });

  test('ошибка открытия context → FAIL, остановка, нет последующих серий', async () => {
    const s = stub({ failOpen: 'native#2' });
    const out = await runHeapSeries(base(s));
    assert.equal(out.status, 'FAIL');
    assert.match(out.stop.reason, /context failed/);
    assert.deepEqual(s.calls.filter((c) => c.startsWith('open')), ['open native#1', 'open native#2']);
  });

  test('blocked/pageerror в прогоне → FAIL, остановка', async () => {
    const s = stub({ diagnostics: (m) => (m === 'native' ? { blocked: ['https://x.invalid'], pageErrors: [] } : { blocked: [], pageErrors: [] }) });
    const out = await runHeapSeries(base(s));
    assert.equal(out.status, 'FAIL');
    assert.equal(s.calls.filter((c) => c.startsWith('open')).length, 1);
  });

  test('BLOCKED (CDP недоступен) сохраняет статус BLOCKED', async () => {
    const s = { openRun: async () => { throw Object.assign(new Error('CDP heap метрика недоступна'), { code: 'HEAP_BLOCKED' }); } };
    const out = await runHeapSeries(base(s));
    assert.equal(out.status, 'BLOCKED');
    assert.equal(out.notExecuted.length, 8);
  });

  test('ошибка close прогона не превращается в COMPLETE', async () => {
    const s = stub({ used: (m, c) => 1000 + (m === 'leak' ? c * 4300 : 0), closeFails: 'native#1' });
    const out = await runHeapSeries({ ...base(s), limits: { usedBytes: 1e9, nodes: 50_000 } });
    assert.equal(out.status, 'FAIL');
    assert.ok(out.reasons.some((r) => /cleanup native run 1: close failed/.test(r)));
  });

  test('удержание leak-контролем ниже лимита — не нарушение', async () => {
    const s = stub();
    const out = await runHeapSeries({ ...base(s), limits: { usedBytes: 1e9, nodes: 50_000 } });
    assert.equal(out.status, 'COMPLETE');
    assert.equal(out.series.leak[0].growthNodes, 2000);
  });
});
