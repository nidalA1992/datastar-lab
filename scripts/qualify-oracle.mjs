// Строгий oracle квалификации P00/E01/E02 (DS-LAB-01.4-R1, DS-014-RV-02). Чистые функции без процессов и FS.
// Проверяется полная матрица RUNS × SUITES: ровно одна строка на (run, suite), без дубликатов, пропусков,
// посторонних строк и retry; каждая строка — exit 0, signal null, без spawn error, однозначно распознанная
// сводка node --test, tests = pass = ожидаемое число > 0, fail = cancelled = skipped = todo = 0, нет отказов,
// счётчики согласованы. Любое отклонение — не PASS. Текстовый разбор сводки — не универсальная гарантия:
// он опирается на формат spec-reporter node 22 (`ℹ tests N` …), подтверждённый в этом окружении.

/** Ожидаемое число тестов (baseline R0; изменение — только с обоснованным mapping). */
export const EXPECTED_SUITES = Object.freeze({ p00: 11, e01: 9, e02: 8 });
export const EXPECTED_RUNS = 5;
const COUNT_KEYS = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];

/**
 * @typedef {object} QualifyRow
 * @property {number} run
 * @property {string} suite
 * @property {number | null} exitCode
 * @property {string | null} signal
 * @property {string} [error]
 * @property {Record<string, number> | null} counts
 * @property {string[]} failures
 * @property {boolean} [isolationFailure]
 */

/**
 * Разбор сводки node --test: каждый ключ ровно один раз, целое неотрицательное число.
 *
 * @param {string} output
 * @returns {{ counts: Record<string, number> | null, problems: string[] }}
 */
export function parseSummary(output) {
  /** @type {Record<string, number>} */
  const counts = {};
  /** @type {string[]} */
  const problems = [];
  for (const key of COUNT_KEYS) {
    const all = [...output.matchAll(new RegExp(`^ℹ ${key} (\\S+)$`, 'gm'))];
    if (all.length !== 1) {
      problems.push(`сводка: «${key}» найдено ${all.length} раз`);
      continue;
    }
    if (!/^\d+$/.test(all[0][1])) {
      problems.push(`сводка: «${key}» не целое: ${all[0][1]}`);
      continue;
    }
    counts[key] = Number(all[0][1]);
  }
  return { counts: problems.length ? null : counts, problems };
}

/**
 * Проверка одной строки.
 *
 * @param {QualifyRow} row
 * @param {Record<string, number>} [expected]
 * @returns {string[]} причины отказа (пусто — строка валидна)
 */
export function validateRow(row, expected = EXPECTED_SUITES) {
  const where = `run ${row.run} ${row.suite}`;
  /** @type {string[]} */
  const r = [];
  const want = expected[row.suite];
  if (want === undefined) return [`${where}: неизвестная suite`];
  if (row.isolationFailure) r.push(`${where}: отказ изоляции`);
  if (row.error) r.push(`${where}: spawn error: ${row.error}`);
  if (row.signal !== null) r.push(`${where}: завершён сигналом ${row.signal}`);
  if (row.exitCode !== 0) r.push(`${where}: exit ${row.exitCode}`);
  if (!row.counts) {
    r.push(`${where}: сводка не распознана`);
    return r;
  }
  for (const k of COUNT_KEYS) {
    if (!Number.isInteger(row.counts[k]) || row.counts[k] < 0) r.push(`${where}: некорректный счётчик ${k}=${row.counts[k]}`);
  }
  if (r.length) return r;
  const c = row.counts;
  if (c.tests !== want) r.push(`${where}: tests=${c.tests}, ожидается ${want}`);
  if (c.pass !== want) r.push(`${where}: pass=${c.pass}, ожидается ${want}`);
  for (const k of ['fail', 'cancelled', 'skipped', 'todo']) if (c[k] !== 0) r.push(`${where}: ${k}=${c[k]}`);
  if (c.pass + c.fail + c.cancelled + c.skipped + c.todo !== c.tests) r.push(`${where}: счётчики не согласованы (pass+fail+cancelled+skipped+todo ≠ tests)`);
  if (!Array.isArray(row.failures) || row.failures.length) r.push(`${where}: есть отказы: ${JSON.stringify(row.failures)}`);
  return r;
}

/**
 * Проверка всей матрицы.
 *
 * @param {QualifyRow[]} rows
 * @param {{ runs?: number, suites?: Record<string, number>, stoppedEarly?: string | null }} [opts]
 * @returns {{ status: 'PASS' | 'FAIL' | 'INVALID' | 'BLOCKED', reasons: string[], executions: number }}
 */
export function validateMatrix(rows, opts = {}) {
  const runs = opts.runs ?? EXPECTED_RUNS;
  const suites = opts.suites ?? EXPECTED_SUITES;
  /** @type {string[]} */
  const reasons = [];
  if (!Array.isArray(rows)) return { status: 'INVALID', reasons: ['rows не массив'], executions: 0 };

  const seen = new Map();
  for (const row of rows) {
    const key = `${row?.run}/${row?.suite}`;
    if (!Number.isInteger(row?.run) || row.run < 1 || row.run > runs || !Object.hasOwn(suites, row?.suite)) {
      reasons.push(`посторонняя строка: ${key}`);
      continue;
    }
    if (seen.has(key)) {
      reasons.push(`дубликат строки: ${key}`);
      continue;
    }
    seen.set(key, row);
  }
  for (let run = 1; run <= runs; run++) {
    for (const suite of Object.keys(suites)) if (!seen.has(`${run}/${suite}`)) reasons.push(`нет строки: ${run}/${suite}`);
  }
  const structural = reasons.length > 0;
  let isolation = false;
  let executions = 0;
  for (const row of seen.values()) {
    const rowReasons = validateRow(row, suites);
    if (row.isolationFailure) isolation = true;
    if (!rowReasons.length) executions += row.counts.pass;
    reasons.push(...rowReasons);
  }
  if (opts.stoppedEarly) reasons.push(`выполнение остановлено: ${opts.stoppedEarly}`);
  if (isolation) return { status: 'BLOCKED', reasons, executions };
  if (structural) return { status: 'INVALID', reasons, executions };
  if (reasons.length) return { status: 'FAIL', reasons, executions };
  const expectedExecutions = runs * Object.values(suites).reduce((a, b) => a + b, 0);
  if (executions !== expectedExecutions) return { status: 'INVALID', reasons: [`выполнено ${executions} тестов, ожидается ${expectedExecutions}`], executions };
  return { status: 'PASS', reasons: [], executions };
}
