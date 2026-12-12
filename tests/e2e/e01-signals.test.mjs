// E01 — Reactive engine (DS-LAB-01.4 §3). Канонические fixture в Research Mode на pinned bundle.
// Oracle независим: ожидания ниже зафиксированы до запуска по pinned source и не читаются из метаданных
// страницы. Каждый сценарий выполняется дважды в новых фреймах (deterministic repeat).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { assertCleanNetworkAndConsole, startLab, waitFor } from './support.mjs';
import { frameText, listText, observed, openScenario, runAndWait, verdictOf } from './playground.mjs';

/** Ожидания по сценариям. null — сценарий проверяется отдельной функцией. */
const EXPECTED = {
  'e01-01': { aChanged: true, bChanged: true, repeatChanged: false, eaAfterA: 1, ebAfterA: 0, eaAfterB: 0, ebAfterB: 1, eaAfterRepeat: 0, ebAfterRepeat: 0, a: 2, b: 11 },
  'e01-02': {
    t: 15, effectDelta: 1, lDelta: 1, rDelta: 1, tDelta: 1, observed: '15', glitches: 0,
    unsubscribedDeltaAfterWrite: 0, unsubscribedT: 15, unsubscribedDeltaAfterRead: 1, lazyBeforeRead: 0, afterFirstRead: 1, afterRepeatRead: 1,
  },
  'e01-03': { trace: 'A=2:1/1/2 flag=false:1/1/10 A=3:0/0/10 B=11:1/1/11 flag=true:1/1/3 B=12:0/0/3 A=4:1/1/4' },
  'e01-04': {
    plainRuns: 2, plainSeen: '12,13', batchRunsInside: 0, batchReadInside: 3, batchRuns: 1, batchSeen: '15',
    nestedRunsAfterInner: 0, nestedRuns: 1, nestedSeen: '17', throwCaught: 'внутри batch', throwRuns: 1, throwSeen: '18', balancedRuns: 1, balancedSeen: '19',
  },
  'e01-05': null,
  'e01-06': { trace: 'initial:1/1 A=2:2/2 dispose:2/2 A=3:2/3 dispose2:2/3 A=4:2/4', repeatError: 'none', returnedCleanupCalls: 0, a: 4 },
  'e01-07': { count: '2', double: '4', other: '100', countMutations: 2, doubleMutations: 2, otherMutations: 0, apiCountRuns: 2, apiOtherRuns: 0, htmlEffectRuns: 2 },
  'e01-08': { initialError: 'initial', initialRuns: 1, initialAfterWrite: 0, queuedError: 'queued', badAfterError: 1, goodAfterError: 1, badAfterRecovery: 1, goodAfterRecovery: 1, b: 3 },
};

/** E01-05: трасса до splice точная; splice — обязательные промежуточные состояния по алгоритму splice. */
const E01_05_PREFIX = 'age=31[age+1] other=2[other+1] user=same[-] user.name=Bob[name+1] add email[keys+1] patch email=null[keys+1] list[0]=10[join+1] push 4[join+1] splice[';
const E01_05_SUFFIX = '] batch splice[join+1] patch other=null[-] plain.x=2[-]';

/**
 * @param {Awaited<ReturnType<typeof startLab>>} L
 * @param {import('playwright').Page} page
 * @param {string} id
 */
async function runScenario(L, page, id) {
  const { frame, status } = await runAndWait(page);
  assert.equal(status, 'running', `${id}: preview запущен`);
  await frame.click('#run-sequence');
  await waitFor(page, () => document.querySelector('#pg-observed [data-name="result"]') !== null);
  return { frame, result: await observed(page, 'result') };
}

describe('E01 — Reactive engine', () => {
  /** @type {Awaited<ReturnType<typeof startLab>>} */
  let L;
  before(async () => { L = await startLab('e01'); });
  after(async () => { await L.stop(); });

  for (const [id, expected] of Object.entries(EXPECTED)) {
    test(`${id.toUpperCase()}: канонический сценарий, независимый oracle, повтор детерминирован`, { timeout: 40_000 }, async () => {
      const { page, ev, notes, finish } = await L.openGuardedPage(id);
      try {
        await openScenario(page, `${L.lab.origin}/experiments/e01/${id}`);
        assert.equal(await page.getAttribute('#pg-source-check', 'data-ok'), 'true');
        const first = await runScenario(L, page, id);
        notes.result = first.result;
        notes.log = await listText(page, 'pg-log');
        if (expected) {
          assert.deepEqual(first.result, expected);
          assert.equal(await verdictOf(page), 'PASS', 'вердикт оболочки согласован с oracle');
        } else {
          const r = first.result;
          assert.ok(r.trace.startsWith(E01_05_PREFIX) && r.trace.endsWith(E01_05_SUFFIX), `трасса E01-05: ${r.trace}`);
          const splice = r.trace.slice(E01_05_PREFIX.length, -E01_05_SUFFIX.length);
          const states = r.splicedStates.split(' | ');
          notes.splice = { runs: splice, states };
          assert.match(splice, /^join\+\d+$/);
          assert.ok(Number(splice.slice(5)) >= 3, 'splice без batch не атомарен: ≥3 запусков');
          assert.deepEqual(states.slice(0, 3), ['2,2,3,4', '2,3,3,4', '2,3,4,4'], 'промежуточные состояния splice наблюдаемы');
          assert.equal(states.at(-1), '2,3,4');
          assert.equal(r.batchedStates, '3,4', 'splice в batch: один запуск, без промежуточных состояний');
          assert.equal(r.otherAfterDelete, '2', 'consumer удалённого ключа не перезапущен (stale display)');
          assert.equal(r.hasOther, 'no');
          assert.equal(r.list, '3,4');
        }
        if (id === 'e01-07') {
          assert.deepEqual(await observed(page, 'initial'), { count: '0', double: '0', other: '100', htmlEffect: 1 }, 'атрибуты применены до запуска example.js');
          assert.equal(await frameText(first.frame, '#count'), '2');
        }
        const second = await runScenario(L, page, id);
        assert.deepEqual(second.result, first.result, 'повторный Run в новом фрейме даёт тот же результат');
        assert.deepEqual(await listText(page, 'pg-errors'), [], 'нет ошибок в preview');
        assertCleanNetworkAndConsole(ev, L.lab.origin);
      } finally {
        await finish();
      }
    });
  }

  test('индекс E01: восемь сценариев со ссылками на Playground', { timeout: 30_000 }, async () => {
    const { page, ev, finish } = await L.openGuardedPage('e01-index');
    try {
      const res = await page.goto(`${L.lab.origin}/experiments/e01`);
      assert.equal(res?.status(), 200);
      const links = await page.$$eval('[data-scenario] a', (els) => els.map((a) => a.getAttribute('href')));
      assert.deepEqual(links, Object.keys(EXPECTED).map((id) => `/experiments/e01/${id}`));
      assertCleanNetworkAndConsole(ev, L.lab.origin);
    } finally {
      await finish();
    }
  });
});
