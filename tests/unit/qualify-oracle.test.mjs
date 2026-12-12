// DS-LAB-01.4-R1 (DS-014-RV-02): строгий oracle квалификации на синтетических результатах.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EXPECTED_SUITES, parseSummary, validateMatrix, validateRow } from '../../scripts/qualify-oracle.mjs';

/** @param {number} n */
const summaryText = (n, extra = {}) => {
  const c = { tests: n, suites: 1, pass: n, fail: 0, cancelled: 0, skipped: 0, todo: 0, ...extra };
  return Object.entries(c).map(([k, v]) => `ℹ ${k} ${v}`).join('\n');
};
/** @param {number} run @param {string} suite @param {object} [over] */
const row = (run, suite, over = {}) => ({
  run, suite, exitCode: 0, signal: null, counts: parseSummary(summaryText(/** @type {any} */ (EXPECTED_SUITES)[suite] ?? 1)).counts, failures: [], ...over,
});
const fullMatrix = () => [1, 2, 3, 4, 5].flatMap((r) => Object.keys(EXPECTED_SUITES).map((s) => row(r, s)));

describe('parseSummary', () => {
  test('корректная сводка', () => {
    assert.deepEqual(parseSummary(summaryText(11)).counts, { tests: 11, pass: 11, fail: 0, cancelled: 0, skipped: 0, todo: 0 });
  });
  test('нет сводки / повтор ключа / нецелое → не распознана', () => {
    assert.equal(parseSummary('нет вывода').counts, null);
    assert.equal(parseSummary(`${summaryText(11)}\nℹ tests 12`).counts, null);
    assert.equal(parseSummary(summaryText(11).replace('ℹ pass 11', 'ℹ pass 1x')).counts, null);
  });
});

describe('validateMatrix', () => {
  test('полная корректная матрица 5×3 → PASS, 140 test executions', () => {
    assert.deepEqual(validateMatrix(fullMatrix()), { status: 'PASS', reasons: [], executions: 140 });
  });

  const cases = /** @type {[string, (m: any[]) => any[], RegExp, string][]} */ ([
    ['ноль тестов', (m) => { m[0] = row(1, 'p00', { counts: parseSummary(summaryText(0)).counts }); return m; }, /tests=0, ожидается 11/, 'FAIL'],
    ['меньше тестов', (m) => { m[1] = row(1, 'e01', { counts: parseSummary(summaryText(8)).counts }); return m; }, /tests=8, ожидается 9/, 'FAIL'],
    ['больше тестов', (m) => { m[2] = row(1, 'e02', { counts: parseSummary(summaryText(9)).counts }); return m; }, /tests=9, ожидается 8/, 'FAIL'],
    ['нет сводки', (m) => { m[0] = row(1, 'p00', { counts: null }); return m; }, /сводка не распознана/, 'FAIL'],
    ['некорректный счётчик', (m) => { m[0] = row(1, 'p00', { counts: { ...m[0].counts, fail: -1 } }); return m; }, /некорректный счётчик fail/, 'FAIL'],
    ['cancelled', (m) => { m[0] = row(1, 'p00', { counts: { ...m[0].counts, pass: 10, cancelled: 1 } }); return m; }, /cancelled=1/, 'FAIL'],
    ['todo', (m) => { m[0] = row(1, 'p00', { counts: { ...m[0].counts, pass: 10, todo: 1 } }); return m; }, /todo=1/, 'FAIL'],
    ['skipped', (m) => { m[0] = row(1, 'p00', { counts: { ...m[0].counts, pass: 10, skipped: 1 } }); return m; }, /skipped=1/, 'FAIL'],
    ['fail', (m) => { m[0] = row(1, 'p00', { counts: { ...m[0].counts, pass: 10, fail: 1 }, failures: ['x'] }); return m; }, /fail=1/, 'FAIL'],
    ['nonzero exit', (m) => { m[0] = row(1, 'p00', { exitCode: 1 }); return m; }, /exit 1/, 'FAIL'],
    ['null exit', (m) => { m[0] = row(1, 'p00', { exitCode: null }); return m; }, /exit null/, 'FAIL'],
    ['signal', (m) => { m[0] = row(1, 'p00', { exitCode: null, signal: 'SIGTERM' }); return m; }, /сигналом SIGTERM/, 'FAIL'],
    ['spawn timeout', (m) => { m[0] = row(1, 'p00', { exitCode: null, signal: 'SIGTERM', error: 'ETIMEDOUT spawnSync node ETIMEDOUT' }); return m; }, /spawn error: ETIMEDOUT/, 'FAIL'],
    ['spawn error', (m) => { m[0] = row(1, 'p00', { exitCode: null, error: 'ENOENT' }); return m; }, /spawn error: ENOENT/, 'FAIL'],
    ['несогласованные счётчики', (m) => { m[0] = row(1, 'p00', { counts: { ...m[0].counts, tests: 11, pass: 11, fail: 0, skipped: 0, todo: 0, cancelled: 0 } }); m[0].counts.tests = 12; m[0].counts.pass = 12; m[0].counts.fail = 1; return m; }, /не согласованы|tests=12/, 'FAIL'],
    ['ложный успех: exit 0, но отказы в списке', (m) => { m[0] = row(1, 'p00', { failures: ['скрытый отказ'] }); return m; }, /есть отказы/, 'FAIL'],
    ['пропущенная строка', (m) => m.slice(1), /нет строки: 1\/p00/, 'INVALID'],
    ['дубликат', (m) => [...m, row(1, 'p00')], /дубликат строки: 1\/p00/, 'INVALID'],
    ['неизвестная suite', (m) => [...m, row(1, 'e03')], /посторонняя строка: 1\/e03/, 'INVALID'],
    ['лишний прогон (retry)', (m) => [...m, row(6, 'p00')], /посторонняя строка: 6\/p00/, 'INVALID'],
    ['отказ изоляции', (m) => { m[0] = row(1, 'p00', { exitCode: 1, isolationFailure: true }); return m; }, /отказ изоляции/, 'BLOCKED'],
  ]);
  for (const [name, mutate, reason, status] of cases) {
    test(`${name} → ${status}`, () => {
      const res = validateMatrix(mutate(fullMatrix()));
      assert.equal(res.status, status, JSON.stringify(res.reasons));
      assert.ok(res.reasons.some((r) => reason.test(r)), JSON.stringify(res.reasons));
    });
  }

  test('остановка выполнения (частичная матрица) не даёт PASS и сохраняет причину', () => {
    const res = validateMatrix(fullMatrix().slice(0, 4), { stoppedEarly: 'отказ изоляции в run 2 e01' });
    assert.notEqual(res.status, 'PASS');
    assert.ok(res.reasons.includes('выполнение остановлено: отказ изоляции в run 2 e01'));
  });

  test('не массив → INVALID', () => {
    assert.equal(validateMatrix(/** @type {any} */ (null)).status, 'INVALID');
  });

  test('validateRow: строка неизвестной suite отвергается', () => {
    assert.deepEqual(validateRow(row(1, 'zz')), ['run 1 zz: неизвестная suite']);
  });
});
