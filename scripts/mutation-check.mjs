// npm run verify:mutations — мутационные проверки M0–M3 на копиях проекта в .cache/mutation/<id>.
// Исходники проекта не меняются (fingerprint сверяется до и после). Копии используют тот же
// изолированный кеш браузеров (isolationRootFor), node_modules разрешаются из корня проекта.
// Логи и сводка: reports/generated/mutations-r1/. Exit code 0 — все ожидания выполнены.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertIsolatedEnv, resolveInsideRoot } from './browser-isolation.mjs';
import { listSourceFiles } from './source-files.mjs';

const config = assertIsolatedEnv();
const ROOT = config.root;
const WORK = resolveInsideRoot(ROOT, path.join(ROOT, '.cache', 'mutation'));
const LOGS = path.join(ROOT, 'reports', 'generated', 'mutations-r1');
const EXTERNAL_CSS = 'https://cdn.example.invalid/x.css';

/**
 * @typedef {object} Edit
 * @property {string} file
 * @property {string} [from]
 * @property {string} [to]
 * @property {number} [count] Ожидаемое число замен (по умолчанию 1).
 * @property {number} [flipByteAt] Вместо замены текста: XOR 0x01 байта по смещению.
 */

/**
 * @typedef {object} Mutation
 * @property {string} id
 * @property {string} description
 * @property {Edit[]} edits
 * @property {Record<string, 'pass' | 'fail'>} expect npm-скрипт → ожидаемый исход.
 * @property {(e2e: E2eEvidence | undefined) => string[]} [checkEvidence] Возвращает список нарушений.
 */

/**
 * @typedef {{ tests?: Record<string, { blocked: string[], console: { type: string, text: string }[] }> }} E2eEvidence
 */

/** @type {Mutation[]} */
const MUTATIONS = [
  {
    id: 'M0',
    description: 'контроль: немодифицированная копия',
    edits: [],
    expect: { 'verify:integrity': 'pass', test: 'pass', 'test:e2e': 'pass' },
  },
  {
    id: 'M1',
    description: 'сломанный счётчик: $count++ → $count+=2',
    edits: [{ file: 'src/pages.mjs', from: 'data-on:click="$count++"', to: 'data-on:click="$count+=2"' }],
    expect: { 'test:e2e': 'fail' },
  },
  {
    id: 'M2',
    description: '1 байт в vendor/datastar/datastar.js',
    edits: [{ file: 'vendor/datastar/datastar.js', flipByteAt: 1000 }],
    expect: { 'verify:integrity': 'fail', test: 'fail', 'test:e2e': 'fail' },
  },
  {
    id: 'M3a',
    description: `внешний stylesheet ${EXTERNAL_CSS} в layout; CSP не менялась → блокирует CSP`,
    edits: [{ file: 'src/pages.mjs', from: '<link rel="stylesheet" href="/assets/lab.css">', to: `<link rel="stylesheet" href="/assets/lab.css"><link rel="stylesheet" href="${EXTERNAL_CSS}">` }],
    expect: { 'test:e2e': 'fail' },
    checkEvidence: (e2e) => {
      const smoke = e2e?.tests?.smoke;
      if (!smoke) return ['нет e2e evidence для smoke'];
      /** @type {string[]} */
      const problems = [];
      if (smoke.blocked.length !== 0) problems.push(`route guard не должен был сработать: ${JSON.stringify(smoke.blocked)}`);
      if (!smoke.console.some((m) => m.type === 'error' && m.text.includes(EXTERNAL_CSS) && /Content Security Policy/.test(m.text))) {
        problems.push('нет console error о нарушении CSP');
      }
      return problems;
    },
  },
  {
    id: 'M3b',
    description: `внешний stylesheet ${EXTERNAL_CSS} + CSP разрешает этот origin → блокирует Playwright route guard`,
    edits: [
      { file: 'src/pages.mjs', from: '<link rel="stylesheet" href="/assets/lab.css">', to: `<link rel="stylesheet" href="/assets/lab.css"><link rel="stylesheet" href="${EXTERNAL_CSS}">` },
      { file: 'src/routes.mjs', from: "style-src 'self';", to: "style-src 'self' https://cdn.example.invalid;", count: 2 },
    ],
    expect: { 'test:e2e': 'fail' },
    checkEvidence: (e2e) => {
      const smoke = e2e?.tests?.smoke;
      if (!smoke) return ['нет e2e evidence для smoke'];
      /** @type {string[]} */
      const problems = [];
      if (!smoke.blocked.includes(EXTERNAL_CSS)) problems.push(`route guard не зафиксировал ${EXTERNAL_CSS}: ${JSON.stringify(smoke.blocked)}`);
      if (smoke.console.some((m) => /Content Security Policy/.test(m.text))) problems.push('сработала CSP, а не route guard');
      return problems;
    },
  },
];

async function fingerprint() {
  const files = await listSourceFiles(ROOT);
  const aggregate = createHash('sha256');
  for (const rel of files) {
    aggregate.update(`${createHash('sha256').update(readFileSync(path.join(ROOT, rel))).digest('hex')}  ${rel}\n`);
  }
  return aggregate.digest('hex');
}

/** @param {string} dir @param {Edit} edit */
function applyEdit(dir, edit) {
  const file = path.join(dir, edit.file);
  const buf = readFileSync(file);
  if (edit.flipByteAt !== undefined) {
    buf[edit.flipByteAt] ^= 0x01;
    writeFileSync(file, buf);
    return;
  }
  const text = buf.toString('utf8');
  const count = text.split(/** @type {string} */ (edit.from)).length - 1;
  if (count !== (edit.count ?? 1)) throw new Error(`${edit.file}: найдено ${count} вхождений «${edit.from}», ожидалось ${edit.count ?? 1}`);
  writeFileSync(file, text.replaceAll(/** @type {string} */ (edit.from), /** @type {string} */ (edit.to)));
}

/** @param {string} output */
function counts(output) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const m of output.matchAll(/^ℹ (tests|pass|fail|cancelled|skipped) (\d+)$/gm)) out[m[1]] = Number(m[2]);
  return out;
}

/** @param {string} dir @returns {E2eEvidence | undefined} */
function latestE2eEvidence(dir) {
  const generated = path.join(dir, 'reports', 'generated');
  let names;
  try {
    names = readdirSync(generated).filter((n) => n.startsWith('e2e-evidence-')).sort();
  } catch {
    return undefined;
  }
  const last = names.at(-1);
  return last ? JSON.parse(readFileSync(path.join(generated, last), 'utf8')) : undefined;
}

const fingerprintBefore = await fingerprint();
const sources = await listSourceFiles(ROOT);
rmSync(WORK, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });
rmSync(LOGS, { recursive: true, force: true });
mkdirSync(LOGS, { recursive: true });

const results = [];
for (const mutation of MUTATIONS) {
  const dir = resolveInsideRoot(ROOT, path.join(WORK, mutation.id.toLowerCase()));
  for (const rel of sources) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    cpSync(path.join(ROOT, rel), path.join(dir, rel));
  }
  for (const edit of mutation.edits) applyEdit(dir, edit);

  const steps = [];
  for (const [script, expected] of Object.entries(mutation.expect)) {
    const run = spawnSync('npm', ['run', script], { cwd: dir, encoding: 'utf8', env: process.env, timeout: 180_000 });
    const output = `${run.stdout}${run.stderr}`;
    const logName = `${mutation.id}-${script.replace(':', '-')}.log`;
    writeFileSync(path.join(LOGS, logName), `$ npm run ${script}  (cwd: .cache/mutation/${mutation.id.toLowerCase()})\n${output}\nexit=${run.status}\n`);
    const actual = run.status === 0 ? 'pass' : 'fail';
    steps.push({ script, expected, actual, exitCode: run.status, counts: counts(output), log: logName });
  }

  const violations = mutation.checkEvidence?.(latestE2eEvidence(dir)) ?? [];
  const ok = steps.every((s) => s.expected === s.actual) && violations.length === 0;
  const verdict = mutation.id === 'M0' ? (ok ? 'CONTROL_PASS' : 'CONTROL_FAIL') : (ok ? 'KILLED' : 'SURVIVED');
  results.push({ id: mutation.id, description: mutation.description, verdict, steps, evidenceViolations: violations });
  console.log(`${mutation.id}: ${verdict}  ${steps.map((s) => `${s.script}=${s.actual}(exit ${s.exitCode})`).join(' ')}${violations.length ? `  violations: ${violations.join('; ')}` : ''}`);
}

const fingerprintAfter = await fingerprint();
const summary = {
  finishedAt: new Date().toISOString(),
  workDir: '.cache/mutation',
  fingerprintBefore,
  fingerprintAfter,
  sourcesUnchanged: fingerprintBefore === fingerprintAfter,
  results,
};
writeFileSync(path.join(LOGS, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`project sources unchanged: ${summary.sourcesUnchanged} (${fingerprintAfter})`);

const allOk = summary.sourcesUnchanged && results.every((r) => r.verdict === 'KILLED' || r.verdict === 'CONTROL_PASS');
process.exitCode = allOk ? 0 : 1;
