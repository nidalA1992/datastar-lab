// DS-LAB-01.3-R2 квалификация стабильности (R2-02). Последовательные прогоны одной команды; для каждого
// фиксируются номер, exit code, signal, длительность и счётчики node --test. Первый FAIL останавливает серию
// (без retry). Сырые журналы — reports/generated/r2/stability/<label>/ (через fs-guard).
// Запуск: node reports/review/DS-LAB-01.3-R2/diagnostics/stability.mjs <label> <runs> <command> [args...]
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardedWriteFile } from '../../../../scripts/fs-guard.mjs';
import { parseTestOutput } from '../../../../scripts/mutation-classify.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('../../../../', import.meta.url)));
const [label, runsArg, command, ...args] = process.argv.slice(2);
const runs = Number(runsArg);
const OUT = path.join(ROOT, 'reports', 'generated', 'r2', 'stability', label);

/** @type {object[]} */
const rows = [];
let status = 'PASS';
for (let i = 1; i <= runs; i++) {
  const started = performance.now();
  const r = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', env: process.env, timeout: 300_000 });
  const durationMs = Math.round(performance.now() - started);
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const { counts } = parseTestOutput(output);
  const ok = !r.error && !r.signal && r.status === 0 && counts !== null && counts.tests > 0
    && counts.fail === 0 && counts.cancelled === 0 && counts.skipped === 0 && (counts.todo ?? 0) === 0;
  const row = { run: i, exit: r.status, signal: r.signal, error: r.error?.message, durationMs, counts, result: ok ? 'PASS' : 'FAIL' };
  rows.push(row);
  console.log(JSON.stringify(row));
  if (!ok) {
    status = 'FAIL';
    guardedWriteFile(ROOT, path.join(OUT, `run-${i}-FAIL.log`), output);
    break;
  }
}
const summary = {
  label, command: [command, ...args].join(' '), requested: runs, executed: rows.length,
  passed: rows.filter((r) => /** @type {{ result: string }} */ (r).result === 'PASS').length, status,
};
guardedWriteFile(ROOT, path.join(OUT, 'runs.jsonl'), `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
guardedWriteFile(ROOT, path.join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary));
process.exitCode = status === 'PASS' ? 0 : 1;
