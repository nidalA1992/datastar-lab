// npm run lab:qualify — 5 независимых функциональных прогонов P00, E01 и E02 (DS-LAB-01.4 P03).
// Запуск только через scripts/run-isolated.mjs. Каждый прогон — отдельный процесс node --test (свой сервер и
// браузер). Без retry: каждый exit code и сводка сохраняются, прогоны не повторяются «до зелёного».
// Журналы: reports/generated/lab-qualify-<runId>/ через fs-guard.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertIsolatedEnv } from './browser-isolation.mjs';
import { guardedMkdir, guardedWriteFile } from './fs-guard.mjs';
import { parseTestOutput } from './mutation-classify.mjs';

const config = assertIsolatedEnv();
const RUNS = 5;
const SUITES = [
  { id: 'p00', file: 'tests/e2e/playground-p00.test.mjs' },
  { id: 'e01', file: 'tests/e2e/e01-signals.test.mjs' },
  { id: 'e02', file: 'tests/e2e/e02-lifecycle.test.mjs' },
];
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const OUT = path.join(config.root, 'reports', 'generated', `lab-qualify-${RUN_ID}`);
guardedMkdir(config.root, OUT);

/** @type {object[]} */
const rows = [];
for (let run = 1; run <= RUNS; run++) {
  for (const suite of SUITES) {
    const started = Date.now();
    const res = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', suite.file], {
      cwd: config.root, env: process.env, encoding: 'utf8', timeout: 300_000,
    });
    const output = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    const parsed = parseTestOutput(output);
    const log = `run${run}-${suite.id}.log.txt`;
    guardedWriteFile(config.root, path.join(OUT, log), `$ node --test ${suite.file}\n${output}\nexit=${res.status} signal=${res.signal}\n`);
    const row = {
      run, suite: suite.id, exitCode: res.status, signal: res.signal, error: res.error?.message,
      counts: parsed.counts, failures: parsed.failures.map((f) => f.name), durationMs: Date.now() - started, log,
    };
    rows.push(row);
    console.log(`run ${run} ${suite.id}: exit=${res.status} ${JSON.stringify(parsed.counts)} ${row.durationMs}ms`);
  }
}
const ok = rows.every((r) => /** @type {any} */ (r).exitCode === 0 && /** @type {any} */ (r).counts?.fail === 0 && /** @type {any} */ (r).counts?.skipped === 0);
const summary = { runId: RUN_ID, runs: RUNS, suites: SUITES.map((s) => s.id), retries: 0, status: ok ? 'PASS' : 'FAIL', rows };
guardedWriteFile(config.root, path.join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`lab qualify: ${summary.status} (${rows.length} прогонов, без retry) → reports/generated/lab-qualify-${RUN_ID}/`);
process.exitCode = ok ? 0 : 1;
