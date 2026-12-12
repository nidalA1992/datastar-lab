// Классификация результатов мутационных проверок (DS-LAB-01.3-R2). Чистые функции без процессов и FS:
// покрываются self-тестами на синтетических результатах (tests/unit/mutation-classify.test.mjs).
// Ненулевой exit code сам по себе ничего не доказывает: шаг засчитывается как целевой отказ, только если
// упали ожидаемые тесты с ожидаемой причиной и не упало ничего постороннего.

/** Исходы мутаций. */
export const VERDICT = Object.freeze({
  CONTROL_PASS: 'CONTROL_PASS',
  CONTROL_FAIL: 'CONTROL_FAIL',
  KILLED: 'KILLED',
  SURVIVED: 'SURVIVED',
  INFRA_ERROR: 'INFRA_ERROR',
  INVALID: 'INVALID',
});

/** Исходы отдельного шага (npm-скрипта). */
export const STEP = Object.freeze({
  PASS: 'PASS',
  TARGET_FAIL: 'TARGET_FAIL',
  UNEXPECTED_FAIL: 'UNEXPECTED_FAIL',
  UNEXPECTED_PASS: 'UNEXPECTED_PASS',
  UNRELATED_FAIL: 'UNRELATED_FAIL',
  INFRA_ERROR: 'INFRA_ERROR',
  INVALID: 'INVALID',
});

const CANCELLED = 'test did not finish before its parent and was cancelled';

/**
 * @typedef {object} FailedTest
 * @property {string} location
 * @property {string} name Имя без длительности.
 * @property {boolean} cancelled
 * @property {string} error Текст ошибки (строки до пустой строки).
 */

/**
 * Разбор вывода `node --test --test-reporter=spec`: итоговые счётчики и раздел «failing tests».
 *
 * @param {string} output
 * @returns {{ counts: Record<string, number> | null, failures: FailedTest[] }}
 */
export function parseTestOutput(output) {
  /** @type {Record<string, number>} */
  const counts = {};
  for (const m of output.matchAll(/^ℹ (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/gm)) counts[m[1]] = Number(m[2]);
  const hasCounts = ['tests', 'pass', 'fail', 'cancelled', 'skipped'].every((k) => k in counts);

  /** @type {FailedTest[]} */
  const failures = [];
  const start = output.indexOf('✖ failing tests:');
  if (start !== -1) {
    const lines = output.slice(start).split('\n').slice(1);
    for (let i = 0; i < lines.length; i++) {
      const loc = lines[i].match(/^test at (.+)$/);
      if (!loc) continue;
      const head = (lines[i + 1] ?? '').match(/^✖ (.+?)(?: \([\d.]+ms\))?$/);
      if (!head) continue;
      /** @type {string[]} */
      const error = [];
      let j = i + 2;
      for (; j < lines.length && lines[j] !== '' && !/^test at /.test(lines[j]); j++) error.push(lines[j]);
      const text = error.join('\n');
      failures.push({ location: loc[1], name: head[1], cancelled: text.includes(CANCELLED), error: text });
      i = j - 1;
    }
  }
  return { counts: hasCounts ? counts : null, failures };
}

/**
 * @typedef {object} FailureMatcher
 * @property {string} [name] Точное имя теста/suite.
 * @property {RegExp} error Обязательная причина.
 * @property {boolean} [required] Должен встретиться хотя бы один раз.
 */

/**
 * @typedef {object} StepSpec
 * @property {string} script npm-скрипт.
 * @property {'node-test' | 'integrity'} kind
 * @property {'pass' | 'fail'} expect
 * @property {FailureMatcher[]} [failures] Для node-test + fail: допустимые отказы (каждый отказ обязан совпасть).
 * @property {boolean} [allowCancelled] Отменённые тесты допустимы (следствие отказа родителя).
 * @property {RegExp} [output] Для integrity: обязательная сигнатура вывода.
 */

/**
 * @typedef {object} RunResult
 * @property {{ code?: string, message?: string } | undefined} [error] Ошибка spawn (в т.ч. ETIMEDOUT).
 * @property {string | null} [signal]
 * @property {number | null} status
 * @property {string} output
 */

/**
 * @param {RunResult} run
 * @param {StepSpec} spec
 * @returns {{ outcome: string, reasons: string[], counts: Record<string, number> | null, failures: FailedTest[] }}
 */
export function classifyStep(run, spec) {
  const parsed = spec.kind === 'node-test' ? parseTestOutput(run.output) : { counts: null, failures: [] };
  const result = (/** @type {string} */ outcome, /** @type {string[]} */ reasons) => ({ outcome, reasons, ...parsed });

  if (run.error) {
    return result(STEP.INFRA_ERROR, [run.error.code === 'ETIMEDOUT' ? 'timeout' : `spawn error: ${run.error.code ?? run.error.message}`]);
  }
  if (run.signal) return result(STEP.INFRA_ERROR, [`завершён сигналом ${run.signal}`]);
  if (run.status === null || run.status === undefined) return result(STEP.INFRA_ERROR, ['exit status отсутствует']);
  if (/\[isolation:[A-Z_]+\]/.test(run.output)) return result(STEP.INFRA_ERROR, ['ошибка изоляции окружения']);

  if (spec.kind === 'integrity') {
    if (spec.expect === 'pass') {
      return run.status === 0 && /^vendor integrity: datastar v1\.0\.5 /m.test(run.output)
        ? result(STEP.PASS, [])
        : result(run.status === 0 ? STEP.INVALID : STEP.UNEXPECTED_FAIL, ['нет подтверждения integrity']);
    }
    if (run.status === 0) return result(STEP.UNEXPECTED_PASS, ['integrity прошла на мутанте']);
    if (run.status !== 1) return result(STEP.INFRA_ERROR, [`неожиданный exit code ${run.status}`]);
    return spec.output && spec.output.test(run.output)
      ? result(STEP.TARGET_FAIL, [])
      : result(STEP.UNRELATED_FAIL, ['отказ integrity без ожидаемой сигнатуры']);
  }

  const { counts, failures } = parsed;
  if (!counts) return result(STEP.INFRA_ERROR, ['нет итоговой сводки node --test (тесты не загрузились?)']);
  if (counts.tests === 0) return result(STEP.INFRA_ERROR, ['не выполнено ни одного теста']);

  if (spec.expect === 'pass') {
    const clean = counts.fail === 0 && counts.cancelled === 0 && counts.skipped === 0 && (counts.todo ?? 0) === 0;
    if (run.status === 0 && clean) return result(STEP.PASS, []);
    if (run.status === 0) return result(STEP.INVALID, [`exit 0, но счётчики ${JSON.stringify(counts)}`]);
    return result(STEP.UNEXPECTED_FAIL, failures.filter((f) => !f.cancelled).map((f) => `упал: ${f.name}`));
  }

  if (run.status === 0) return result(counts.fail === 0 ? STEP.UNEXPECTED_PASS : STEP.INVALID, ['шаг прошёл на мутанте']);
  if (run.status !== 1) return result(STEP.INFRA_ERROR, [`неожиданный exit code ${run.status}`]);
  // Отказ hook'а suite не входит в счётчик fail (тесты suite отменяются), поэтому критерий — разобранные отказы.
  if (failures.length === 0) return result(STEP.INVALID, ['exit 1 без разобранных отказов']);

  const matchers = spec.failures ?? [];
  /** @type {string[]} */
  const reasons = [];
  const hit = new Set();
  for (const f of failures) {
    if (f.cancelled) {
      if (!spec.allowCancelled) reasons.push(`отменён: ${f.name}`);
      continue;
    }
    const idx = matchers.findIndex((m) => (m.name === undefined || m.name === f.name) && m.error.test(f.error));
    if (idx === -1) reasons.push(`посторонний отказ: ${f.name} (${f.location})`);
    else hit.add(idx);
  }
  if (reasons.length) return result(STEP.UNRELATED_FAIL, reasons);
  const missing = matchers.filter((m, i) => m.required && !hit.has(i)).map((m) => m.name ?? String(m.error));
  if (missing.length) return result(STEP.INVALID, missing.map((m) => `нет ожидаемого отказа: ${m}`));
  return result(STEP.TARGET_FAIL, []);
}

/**
 * @param {{ id: string, control?: boolean }} mutation
 * @param {{ outcome: string }[]} steps
 * @param {string[]} evidenceViolations
 * @returns {string}
 */
export function classifyMutation(mutation, steps, evidenceViolations) {
  if (steps.some((s) => s.outcome === STEP.INFRA_ERROR)) return VERDICT.INFRA_ERROR;
  if (mutation.control) {
    return steps.length > 0 && steps.every((s) => s.outcome === STEP.PASS) && evidenceViolations.length === 0
      ? VERDICT.CONTROL_PASS
      : VERDICT.CONTROL_FAIL;
  }
  if (steps.length === 0 || steps.some((s) => s.outcome === STEP.INVALID || s.outcome === STEP.UNRELATED_FAIL)) return VERDICT.INVALID;
  if (steps.some((s) => s.outcome === STEP.UNEXPECTED_PASS)) return VERDICT.SURVIVED;
  if (evidenceViolations.length) return VERDICT.INVALID;
  return steps.every((s) => s.outcome === STEP.TARGET_FAIL) ? VERDICT.KILLED : VERDICT.INVALID;
}

/**
 * Итог прогона: валиден только при CONTROL_PASS; обнаруженные мутации из невалидного прогона не засчитываются.
 *
 * @param {{ id: string, verdict: string }[]} results
 * @param {boolean} sourcesUnchanged
 * @param {number} expectedMutants
 * @returns {{ status: 'PASS' | 'FAIL' | 'INVALID', killed: number, reasons: string[] }}
 */
export function classifyRun(results, sourcesUnchanged, expectedMutants) {
  const control = results.find((r) => r.id === 'M0');
  if (!control || control.verdict !== VERDICT.CONTROL_PASS) {
    return { status: 'INVALID', killed: 0, reasons: [`контроль M0: ${control?.verdict ?? 'не выполнен'}`] };
  }
  if (!sourcesUnchanged) return { status: 'INVALID', killed: 0, reasons: ['исходники проекта изменились'] };
  const mutants = results.filter((r) => r.id !== 'M0');
  const killed = mutants.filter((r) => r.verdict === VERDICT.KILLED).length;
  /** @type {string[]} */
  const reasons = mutants.filter((r) => r.verdict !== VERDICT.KILLED).map((r) => `${r.id}: ${r.verdict}`);
  if (mutants.length !== expectedMutants) reasons.push(`выполнено мутантов ${mutants.length} из ${expectedMutants}`);
  return { status: reasons.length ? 'FAIL' : 'PASS', killed, reasons };
}
