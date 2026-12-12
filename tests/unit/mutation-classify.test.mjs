// Self-тесты классификатора мутаций (R2-03) на синтетических результатах: процессы не запускаются,
// внешних запросов нет.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { STEP, VERDICT, classifyMutation, classifyRun, classifyStep, parseTestOutput } from '../../scripts/mutation-classify.mjs';

/** @param {Partial<Record<string, number>>} c */
const summary = (c) => ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo']
  .map((k) => `ℹ ${k} ${c[k] ?? 0}`).join('\n');

/**
 * @param {{ location: string, name: string, error: string }[]} failures
 */
const failingSection = (failures) => `\n✖ failing tests:\n\n${failures.map((f) => `test at ${f.location}\n✖ ${f.name} (1.5ms)\n  ${f.error}\n`).join('\n')}`;

const COUNTER = 'счётчик: 0 → 1';
const TARGET = { script: 'test:e2e', kind: /** @type {const} */ ('node-test'), expect: /** @type {const} */ ('fail'), failures: [{ name: COUNTER, error: /ожидается 1\s+'2' !== '1'/, required: true }] };
const PASS_SPEC = { script: 'test', kind: /** @type {const} */ ('node-test'), expect: /** @type {const} */ ('pass') };
const targetOutput = summary({ tests: 2, pass: 1, fail: 1 }) + failingSection([{ location: 'smoke.test.mjs:1:1', name: COUNTER, error: "AssertionError: ожидается 1\n  \n  '2' !== '1'" }]);

describe('mutation classifier: шаги', () => {
  test('parseTestOutput: счётчики, имена без длительности, отменённые', () => {
    const out = summary({ tests: 3, pass: 1, fail: 1, cancelled: 1 })
      + failingSection([{ location: 'a:1:1', name: 'x', error: 'Error: boom' }, { location: 'a:2:1', name: 'y', error: "'test did not finish before its parent and was cancelled'" }]);
    const parsed = parseTestOutput(out);
    assert.equal(parsed.counts?.tests, 3);
    assert.deepEqual(parsed.failures.map((f) => [f.name, f.cancelled]), [['x', false], ['y', true]]);
  });

  test('normal pass: exit 0 и чистые счётчики → PASS', () => {
    assert.equal(classifyStep({ status: 0, output: summary({ tests: 5, pass: 5 }) }, PASS_SPEC).outcome, STEP.PASS);
  });

  test('exit 0, но skip/fail в счётчиках → INVALID (не PASS)', () => {
    assert.equal(classifyStep({ status: 0, output: summary({ tests: 5, pass: 4, skipped: 1 }) }, PASS_SPEC).outcome, STEP.INVALID);
  });

  test('expected target failure → TARGET_FAIL', () => {
    assert.equal(classifyStep({ status: 1, output: targetOutput }, TARGET).outcome, STEP.TARGET_FAIL);
  });

  test('unrelated failure (другой тест или другая причина) → UNRELATED_FAIL', () => {
    const other = summary({ tests: 2, fail: 1 }) + failingSection([{ location: 'x:1:1', name: 'другой тест', error: 'Error: ECONNRESET' }]);
    assert.equal(classifyStep({ status: 1, output: other }, TARGET).outcome, STEP.UNRELATED_FAIL);
    const timeout = summary({ tests: 2, fail: 1 }) + failingSection([{ location: 'x:1:1', name: COUNTER, error: 'TimeoutError: page.waitForFunction: Timeout 5000ms exceeded.' }]);
    assert.equal(classifyStep({ status: 1, output: timeout }, TARGET).outcome, STEP.UNRELATED_FAIL);
    const extra = targetOutput + failingSection([{ location: 'y:1:1', name: 'посторонний', error: 'Error: x' }]).replace('\n✖ failing tests:\n', '');
    assert.equal(classifyStep({ status: 1, output: extra }, TARGET).outcome, STEP.UNRELATED_FAIL);
  });

  test('отменённые тесты допустимы только при allowCancelled', () => {
    const out = summary({ tests: 2, cancelled: 1 }) + failingSection([
      { location: 's:1:1', name: 'suite', error: 'Error: vendor integrity check failed' },
      { location: 's:2:1', name: 't', error: "'test did not finish before its parent and was cancelled'" },
    ]);
    const spec = { ...TARGET, failures: [{ name: 'suite', error: /vendor integrity/, required: true }] };
    assert.equal(classifyStep({ status: 1, output: out }, spec).outcome, STEP.UNRELATED_FAIL);
    assert.equal(classifyStep({ status: 1, output: out }, { ...spec, allowCancelled: true }).outcome, STEP.TARGET_FAIL);
  });

  test('обязательный целевой отказ отсутствует → INVALID', () => {
    const out = summary({ tests: 2, fail: 1 }) + failingSection([{ location: 'x:1:1', name: 'other', error: "ожидается 1\n  '2' !== '1'" }]);
    const spec = { ...TARGET, failures: [...TARGET.failures, { error: /ожидается 1/ }] };
    assert.equal(classifyStep({ status: 1, output: out }, spec).outcome, STEP.INVALID);
  });

  test('spawn ENOENT, signal, timeout, null status → INFRA_ERROR', () => {
    assert.equal(classifyStep({ error: { code: 'ENOENT' }, status: null, output: '' }, TARGET).outcome, STEP.INFRA_ERROR);
    assert.equal(classifyStep({ signal: 'SIGKILL', status: null, output: targetOutput }, TARGET).outcome, STEP.INFRA_ERROR);
    assert.deepEqual(classifyStep({ error: { code: 'ETIMEDOUT' }, signal: 'SIGTERM', status: null, output: '' }, TARGET).reasons, ['timeout']);
    assert.equal(classifyStep({ status: null, output: targetOutput }, TARGET).outcome, STEP.INFRA_ERROR);
  });

  test('тесты не загрузились (нет сводки) или ни одного теста → INFRA_ERROR', () => {
    assert.equal(classifyStep({ status: 1, output: 'SyntaxError: Unexpected token' }, TARGET).outcome, STEP.INFRA_ERROR);
    assert.equal(classifyStep({ status: 0, output: summary({ tests: 0 }) }, PASS_SPEC).outcome, STEP.INFRA_ERROR);
  });

  test('ошибка изоляции окружения и неожиданный exit code → INFRA_ERROR', () => {
    assert.equal(classifyStep({ status: 1, output: `[isolation:BROWSER_MISSING] x\n${targetOutput}` }, TARGET).outcome, STEP.INFRA_ERROR);
    assert.equal(classifyStep({ status: 7, output: targetOutput }, TARGET).outcome, STEP.INFRA_ERROR);
  });

  test('integrity: сигнатура обязательна', () => {
    const spec = { script: 'verify:integrity', kind: /** @type {const} */ ('integrity'), expect: /** @type {const} */ ('fail'), output: /sha256 [0-9a-f]{4} != abcd/ };
    assert.equal(classifyStep({ status: 1, output: 'sha256 1234 != abcd' }, spec).outcome, STEP.TARGET_FAIL);
    assert.equal(classifyStep({ status: 1, output: 'Error: EACCES' }, spec).outcome, STEP.UNRELATED_FAIL);
    assert.equal(classifyStep({ status: 0, output: 'vendor integrity: datastar v1.0.5 ok' }, spec).outcome, STEP.UNEXPECTED_PASS);
    assert.equal(classifyStep({ status: 0, output: 'vendor integrity: datastar v1.0.5 (v1.0.5)' }, { ...spec, expect: 'pass' }).outcome, STEP.PASS);
  });
});

describe('mutation classifier: мутации и прогон', () => {
  const ok = { outcome: STEP.TARGET_FAIL };

  test('survivor: шаг прошёл на мутанте → SURVIVED', () => {
    assert.equal(classifyMutation({ id: 'M1' }, [{ outcome: STEP.UNEXPECTED_PASS }], []), VERDICT.SURVIVED);
  });

  test('bad/missing evidence → INVALID, даже если шаги упали как ожидалось', () => {
    assert.equal(classifyMutation({ id: 'M3a' }, [ok], ['нет e2e evidence для smoke']), VERDICT.INVALID);
    assert.equal(classifyMutation({ id: 'M3a' }, [ok], []), VERDICT.KILLED);
  });

  test('INFRA_ERROR шага → INFRA_ERROR мутации; UNRELATED_FAIL → INVALID', () => {
    assert.equal(classifyMutation({ id: 'M1' }, [{ outcome: STEP.INFRA_ERROR }], []), VERDICT.INFRA_ERROR);
    assert.equal(classifyMutation({ id: 'M1' }, [{ outcome: STEP.UNRELATED_FAIL }], []), VERDICT.INVALID);
  });

  test('M0: CONTROL_PASS только при всех PASS и чистом evidence', () => {
    assert.equal(classifyMutation({ id: 'M0', control: true }, [{ outcome: STEP.PASS }], []), VERDICT.CONTROL_PASS);
    assert.equal(classifyMutation({ id: 'M0', control: true }, [{ outcome: STEP.UNEXPECTED_FAIL }], []), VERDICT.CONTROL_FAIL);
    assert.equal(classifyMutation({ id: 'M0', control: true }, [{ outcome: STEP.PASS }], ['нет evidence']), VERDICT.CONTROL_FAIL);
  });

  test('M0 failure: прогон INVALID, обнаруженные мутации не засчитываются', () => {
    const run = classifyRun([{ id: 'M0', verdict: VERDICT.CONTROL_FAIL }, { id: 'M1', verdict: VERDICT.KILLED }], true, 4);
    assert.deepEqual([run.status, run.killed], ['INVALID', 0]);
  });

  test('прогон PASS только при M0 CONTROL_PASS, 4/4 KILLED и неизменных исходниках', () => {
    const all = [{ id: 'M0', verdict: VERDICT.CONTROL_PASS }, ...['M1', 'M2', 'M3a', 'M3b'].map((id) => ({ id, verdict: VERDICT.KILLED }))];
    assert.deepEqual(classifyRun(all, true, 4), { status: 'PASS', killed: 4, reasons: [] });
    assert.equal(classifyRun(all, false, 4).status, 'INVALID');
    assert.equal(classifyRun(all.slice(0, 4), true, 4).status, 'FAIL');
    assert.equal(classifyRun([...all.slice(0, 4), { id: 'M3b', verdict: VERDICT.SURVIVED }], true, 4).status, 'FAIL');
  });
});
