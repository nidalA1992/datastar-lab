// E02 — Lifecycle & cleanup (DS-LAB-01.4 §4). Канонические fixture в Research Mode, lab-only probe через
// реальный attribute(). Oracle независим: ожидания зафиксированы здесь до запуска по pinned source.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { assertCleanNetworkAndConsole, startLab, waitFor } from './support.mjs';
import { kv, listText, observed, openScenario, runAndWait, verdictOf } from './playground.mjs';

const EXPECTED = {
  'e02-01': { applies: 2, active: 2, listeners: 2, intervals: 2, timeouts: 2, observers: 2, effects: 2, initialEffectRuns: 2, clicks: 1, effectDeltaOnTick: 2, handlerDeltaOnPing: 1, zombie: 0 },
  'e02-02': {
    appliesAfterChange: 1, cleanupsAfterChange: 1, activeAfterChange: 1, pingV1: 0, pingV2: 1, sameValueApplies: 1, sameValueCleanups: 1, activeAfterSame: 1,
    clickA: 0, clickB: 1, a: 1, b: 1, activeAfterRemove: 0, handlerAfterRemove: 0, effectAfterRemove: 0, activeAfterReadd: 1, zombie: 0, maxCleanupsPerId: 1,
  },
  'e02-03': {
    mounted: 3, activeAfterChild: 2, cleanupsAfterChild: 1, idsAfterChild: 'P,C2', activeAfterParent: 0, cleanupsAfterParent: 2,
    listeners: 0, intervals: 0, timeouts: 0, observers: 0, effects: 0, handlerDelta: 0, effectDelta: 0, intervalDelta: 0, observerDelta: 0, zombie: 0, maxCleanupsPerId: 1,
  },
  'e02-04': {
    moveApply: 1, moveCleanup: 1, identityPreserved: true, idChanged: true, sameTurnApply: 1, sameTurnCleanup: 1,
    separateRemoveActive: 0, separateReinsertActive: 1, clicksDelta: 1, pingDelta: 1, active: 1, zombie: 0, maxCleanupsPerId: 1,
  },
  'e02-05': {
    cycles: 1000, cleanups: 1000, nonZeroAfterUnmount: 0, maxActive: 1, checkpoints: '0:0 100:0 250:0 500:0 750:0 1000:0',
    finalClicks: 1, finalPing: 1, finalActive: 1, endActive: 0, endListeners: 0, endIntervals: 0, endTimeouts: 0, endObservers: 0, endEffects: 0, zombie: 0, maxCleanupsPerId: 1,
  },
  'e02-06': {
    mounted: 3, errorCount: 1, error: 'AggregateError: Datastar attribute cleanup failed', throwingCleanups: 1, cleanupsAfterRemove: 1,
    activeAfterRemove: 2, activeIds: 'C,Z', detachedLive: 1, secondBindingDisposed: true, independentPing: 1, zombie: 0,
  },
  'e02-07': { activeAfterMount: 3, activeAfterReset1: 3, cleanupsAfterReset1: 3, activeAfterReset2: 3, cleanupsAfterReset2: 6, activeAfterUnmount: 0, owned: 0, zombie: 0, maxCleanupsPerId: 1, applies: 9 },
};
/** Ожидаемая ошибка E02-06 (из cleanup probe через AggregateError движка); любые другие — неожиданные. */
const EXPECTED_CLEANUP_ERROR = /AggregateError: Datastar attribute cleanup failed/;
/** Та же ошибка в событии Playwright pageerror приходит без имени класса. */
const EXPECTED_CLEANUP_PAGEERROR = /^(AggregateError: )?Datastar attribute cleanup failed$/;

/** @param {import('playwright').Page} page @param {number} [timeout] */
async function runScenario(page, timeout = 10_000) {
  const { frame, status } = await runAndWait(page);
  assert.equal(status, 'running');
  await frame.click('#run-sequence');
  await waitFor(page, () => document.querySelector('#pg-observed [data-name="result"]') !== null, undefined, timeout);
  return { frame, result: await observed(page, 'result') };
}

/** Процессы, ссылающиеся на профиль браузеров лаборатории (после teardown должно быть пусто). */
function labProfileProcesses() {
  const marker = path.join(String(process.env.TMPDIR), 'playwright_chromiumdev_profile-');
  return execFileSync('ps', ['-ww', '-A', '-o', 'pid=,command='], { encoding: 'utf8' })
    .split('\n').filter((line) => line.includes(marker) && !line.includes(' ps -ww ')).map((line) => Number(line.trim().split(/\s+/)[0]));
}

describe('E02 — Lifecycle & cleanup', () => {
  /** @type {Awaited<ReturnType<typeof startLab>>} */
  let L;
  before(async () => { L = await startLab('e02'); });
  after(async () => {
    await L.stop();
    const leftovers = labProfileProcesses();
    assert.deepEqual(leftovers, [], 'после teardown нет процессов с профилем лаборатории');
  });

  for (const id of ['e02-01', 'e02-02', 'e02-03', 'e02-04', 'e02-05']) {
    test(`${id.toUpperCase()}: канонический сценарий, независимый oracle`, { timeout: 60_000 }, async () => {
      const { page, ev, notes, finish } = await L.openGuardedPage(id);
      try {
        await openScenario(page, `${L.lab.origin}/experiments/e02/${id}`);
        const { result } = await runScenario(page, id === 'e02-05' ? 45_000 : 10_000);
        notes.result = result;
        notes.lifecycle = (await listText(page, 'pg-lifecycle')).slice(0, 40);
        notes.resources = await kv(page, 'pg-resources');
        if (id === 'e02-05') notes.duration = await observed(page, 'duration');
        assert.deepEqual(result, /** @type {any} */ (EXPECTED)[id]);
        assert.equal(await verdictOf(page), 'PASS');
        assert.deepEqual(await listText(page, 'pg-errors'), [], 'нет ошибок в preview');
        assertCleanNetworkAndConsole(ev, L.lab.origin);
      } finally {
        await finish();
      }
    });
  }

  test('E02-06: ошибка cleanup наблюдается отдельно от неожиданных, аварийная очистка в finally', { timeout: 30_000 }, async () => {
    const { page, ev, notes, finish } = await L.openGuardedPage('e02-06');
    try {
      await openScenario(page, `${L.lab.origin}/experiments/e02/e02-06`);
      const { result } = await runScenario(page);
      await waitFor(page, () => document.querySelector('#pg-observed [data-name="emergency"]') !== null);
      notes.result = result;
      notes.emergency = await observed(page, 'emergency');
      notes.errors = await listText(page, 'pg-errors');
      assert.deepEqual(result, EXPECTED['e02-06']);
      assert.deepEqual(notes.emergency, { released: 2, active: 0, listeners: 0, intervals: 0, effects: 0 }, 'аварийная очистка освободила C и Z');
      // Ровно одна ошибка в оболочке — ожидаемая; неожиданных нет.
      assert.equal(notes.errors.length, 1, JSON.stringify(notes.errors));
      assert.match(notes.errors[0], EXPECTED_CLEANUP_ERROR);
      assert.match(notes.errors[0], /^datastar\.js \(pinned v1\.0\.5\):\d+:\d+ /, 'источник — движок Datastar');
      const unexpected = [...ev.pageErrors, ...ev.console.filter((m) => m.type === 'error').map((m) => m.text)].filter((t) => !EXPECTED_CLEANUP_PAGEERROR.test(t));
      notes.unexpected = unexpected;
      notes.expectedPageErrors = ev.pageErrors.filter((t) => EXPECTED_CLEANUP_PAGEERROR.test(t)).length;
      // Одна ошибка видна в двух каналах Playwright (context weberror и page pageerror); «ровно одна»
      // доказана счётчиком внутри фрейма (result.errorCount) и единственной записью в журнале оболочки.
      assert.ok(notes.expectedPageErrors >= 1, 'ожидаемая ошибка видна Playwright');
      assert.deepEqual(ev.blocked, [], 'внешние запросы заблокированы и зафиксированы');
      assert.deepEqual(unexpected, [], 'нет console errors (кроме ожидаемой ошибки cleanup)');
    } finally {
      await finish();
    }
  });

  test('E02-07: Reset/повтор в фрейме, новый Run и навигация уничтожают фрейм, 5 свежих context', { timeout: 90_000 }, async () => {
    /** @type {any[]} */
    const results = [];
    for (let i = 1; i <= 5; i++) {
      const { page, ev, notes, finish } = await L.openGuardedPage(`e02-07-context-${i}`);
      try {
        await openScenario(page, `${L.lab.origin}/experiments/e02/e02-07`);
        const first = await runScenario(page);
        assert.deepEqual(first.result, EXPECTED['e02-07']);
        results.push(first.result);
        if (i === 1) {
          // Новый Run: предыдущий фрейм с активными таймерами уничтожен, состояние не наследуется.
          await first.frame.click('#mount');
          await waitFor(page, () => Number(document.querySelector('#pg-resources [data-name="active"] dd')?.textContent) === 3);
          const second = await runAndWait(page);
          assert.equal(first.frame.isDetached(), true);
          assert.equal(await second.frame.$$eval('[data-probe]', (els) => els.length), 0, 'новый фрейм начинает с пустого stage');
          assert.equal(await page.$$eval('iframe', (els) => els.length), 1);
          // Навигация оболочки: фреймы уходят вместе с документом.
          await page.goto(`${L.lab.origin}/`);
          assert.equal(second.frame.isDetached(), true);
          assert.equal(page.frames().length, 1);
          notes.navigation = { framesAfterNavigation: page.frames().length };
        }
        assertCleanNetworkAndConsole(ev, L.lab.origin);
      } finally {
        await finish();
      }
    }
    assert.equal(L.browser.contexts().length, 0, 'все context закрыты');
    for (const r of results) assert.deepEqual(r, results[0], 'одинаковый результат в 5 свежих context');
  });

  test('индекс E02: семь сценариев, модуль probe отдаётся как read-only fixture', { timeout: 30_000 }, async () => {
    const { page, ev, finish } = await L.openGuardedPage('e02-index');
    try {
      const res = await page.goto(`${L.lab.origin}/experiments/e02`);
      assert.equal(res?.status(), 200);
      const links = await page.$$eval('[data-scenario] a', (els) => els.map((a) => a.getAttribute('href')));
      assert.deepEqual(links, Object.keys(EXPECTED).map((id) => `/experiments/e02/${id}`));
      assertCleanNetworkAndConsole(ev, L.lab.origin);
    } finally {
      await finish();
    }
  });
});
