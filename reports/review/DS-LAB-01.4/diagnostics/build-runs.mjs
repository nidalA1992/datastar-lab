// DS-LAB-01.4: сборка per-run записей (runs.jsonl) и фактической матрицы E01/E02 (experiment-matrix.json)
// из уже очищенных evidence. Ничего не измеряет и не меняет результаты: только сводит поля в формат §6 ТЗ.
// Статус сценария берётся из журнала node --test (✔/✖), а не из вердикта страницы.
// Запуск: node reports/review/DS-LAB-01.4/diagnostics/build-runs.mjs <fingerprint> <verify-log> <evidence.json>...
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardedWriteFile } from '../../../../scripts/fs-guard.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('../../../../', import.meta.url)));
const OUT = path.join(ROOT, 'reports', 'review', 'DS-LAB-01.4');
const VENDOR = '7380e0344b7f937d80ad70ededa1c28578173157ee4748be1850991491d911fd';
const [fingerprint, verifyLog, ...files] = process.argv.slice(2);
const log = readFileSync(path.join(ROOT, verifyLog), 'utf8');

/** @param {string} id */
function outcome(id) {
  const re = new RegExp(`^\\s*([✔✖]) (${id.toUpperCase()}[^\\n]*?) \\(([\\d.]+)ms\\)$`, 'm');
  const m = log.match(re);
  return m ? { status: m[1] === '✔' ? 'PASS' : 'FAIL', test: m[2], durationMs: Math.round(Number(m[3])) } : { status: 'NOT_RUN', test: null, durationMs: null };
}

/** @param {string} dir @param {string} id */
function fixtureHashes(dir, id) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const f of ['example.html', 'example.js', 'example.css']) {
    out[f] = createHash('sha256').update(readFileSync(path.join(ROOT, 'experiments', dir, id, f))).digest('hex');
  }
  return out;
}

const runs = [];
for (const file of files) {
  const ev = JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));
  for (const [name, t] of Object.entries(/** @type {Record<string, any>} */ (ev.tests))) {
    const m = name.match(/^(e0[12]-0\d)(?:-context-(\d))?$/);
    if (!m) continue;
    const id = m[1];
    const dir = id.startsWith('e01') ? 'e01-signals' : 'e02-lifecycle';
    const o = outcome(id);
    runs.push({
      runId: ev.runId,
      experiment: id.slice(0, 3).toUpperCase(),
      scenario: id.toUpperCase(),
      context: m[2] ? Number(m[2]) : null,
      utc: ev.startedAt,
      ref: 'feature/ds-lab-01.4 (точный commit SHA — в Implementation Report Notion)',
      sourceFingerprint: fingerprint,
      vendorSha256: VENDOR,
      node: ev.node,
      playwright: ev.playwright,
      browser: `Chromium Headless Shell ${ev.chromium}`,
      os: ev.platform,
      flags: { mode: 'Research Mode (канонический fixture)', headless: true, sandbox: 'allow-scripts', repeats: id.startsWith('e01') ? 2 : 1, freshContext: true },
      fixture: fixtureHashes(dir, id),
      observed: t.notes?.result ?? null,
      extra: Object.fromEntries(Object.entries(t.notes ?? {}).filter(([k]) => !['result', 'log', 'lifecycle'].includes(k))),
      status: o.status,
      test: o.test,
      durationMs: o.durationMs,
      error: null,
      cleanup: { requestsBlocked: t.blocked.length, pageErrors: t.pageErrors.length, teardown: ev.teardown },
      evidence: file.replace(/^reports\/review\/DS-LAB-01\.4\//, ''),
    });
  }
}
guardedWriteFile(ROOT, path.join(OUT, 'runs.jsonl'), `${runs.map((r) => JSON.stringify(r)).join('\n')}\n`);
const matrix = runs.map((r) => ({ scenario: r.scenario, context: r.context, status: r.status, durationMs: r.durationMs, observed: r.observed }));
guardedWriteFile(ROOT, path.join(OUT, 'experiment-matrix.json'), `${JSON.stringify(matrix, null, 2)}\n`);
console.log(`runs: ${runs.length}; ${runs.filter((r) => r.status === 'PASS').length} PASS`);
