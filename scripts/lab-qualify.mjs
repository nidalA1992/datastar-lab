// npm run lab:qualify — 5 независимых функциональных прогонов P00, E01 и E02 (DS-LAB-01.4 P03, oracle усилен в R1).
// Запуск только через scripts/run-isolated.mjs. Каждый прогон — отдельный процесс node --test (свой сервер и
// браузер). Без retry. Итог определяет строгий oracle scripts/qualify-oracle.mjs по полной матрице 5 × 3 и
// ожидаемым числам тестов 11/9/8, а не только exit code. Отказ изоляции ([isolation:*]) останавливает выполнение;
// частичные строки и первичная причина сохраняются. Журналы: reports/generated/lab-qualify-<runId>/ через fs-guard.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertIsolatedEnv } from './browser-isolation.mjs';
import { guardedMkdir, guardedWriteFile } from './fs-guard.mjs';
import { parseTestOutput } from './mutation-classify.mjs';
import { EXPECTED_RUNS, EXPECTED_SUITES, parseSummary, validateMatrix } from './qualify-oracle.mjs';

const config = assertIsolatedEnv();
const SUITES = [
  { id: 'p00', file: 'tests/e2e/playground-p00.test.mjs' },
  { id: 'e01', file: 'tests/e2e/e01-signals.test.mjs' },
  { id: 'e02', file: 'tests/e2e/e02-lifecycle.test.mjs' },
];
const SPAWN_TIMEOUT_MS = 300_000;
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const OUT = path.join(config.root, 'reports', 'generated', `lab-qualify-${RUN_ID}`);
guardedMkdir(config.root, OUT);

/** @type {import('./qualify-oracle.mjs').QualifyRow[] & object[]} */
const rows = [];
/** @type {string | null} */
let stoppedEarly = null;
outer: for (let run = 1; run <= EXPECTED_RUNS; run++) {
  for (const suite of SUITES) {
    const started = Date.now();
    const res = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', suite.file], {
      cwd: config.root, env: process.env, encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS,
    });
    const output = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    const summary = parseSummary(output);
    const log = `run${run}-${suite.id}.log.txt`;
    guardedWriteFile(config.root, path.join(OUT, log), `$ node --test ${suite.file}\n${output}\nexit=${res.status} signal=${res.signal}${res.error ? ` error=${res.error.message}` : ''}\n`);
    const row = {
      run,
      suite: suite.id,
      exitCode: res.status,
      signal: res.signal,
      error: res.error ? `${/** @type {NodeJS.ErrnoException} */ (res.error).code ?? ''} ${res.error.message}`.trim() : undefined,
      counts: summary.counts,
      summaryProblems: summary.problems,
      failures: parseTestOutput(output).failures.map((f) => f.name),
      isolationFailure: /\[isolation:[A-Z_]+\]/.test(output),
      durationMs: Date.now() - started,
      log,
    };
    rows.push(row);
    console.log(`run ${run} ${suite.id}: exit=${res.status} signal=${res.signal} ${JSON.stringify(summary.counts)} ${row.durationMs}ms`);
    if (row.isolationFailure) {
      stoppedEarly = `отказ изоляции в run ${run} ${suite.id}`;
      break outer;
    }
  }
}
const verdict = validateMatrix(rows, { stoppedEarly });
const summary = {
  runId: RUN_ID, runs: EXPECTED_RUNS, expected: EXPECTED_SUITES, retries: 0, spawnTimeoutMs: SPAWN_TIMEOUT_MS,
  status: verdict.status, reasons: verdict.reasons, executions: verdict.executions, stoppedEarly, rows,
};
guardedWriteFile(config.root, path.join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`lab qualify: ${verdict.status} (${rows.length} строк, ${verdict.executions} test executions, без retry)${verdict.reasons.length ? ` — ${verdict.reasons.join('; ')}` : ''} → reports/generated/lab-qualify-${RUN_ID}/`);
process.exitCode = verdict.status === 'PASS' ? 0 : verdict.status === 'BLOCKED' ? 2 : 1;
