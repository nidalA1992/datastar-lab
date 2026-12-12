// npm run verify:mutations — мутационные проверки на копиях проекта: M0–M3b (DS-LAB-01.3-R1, квалификация R2;
// адаптированы в DS-LAB-01.4 под новые страницы) и targeted sensitivity M4a–M6b (DS-LAB-01.4: E01, E02, P00).
// Каждый прогон получает новые уникальные каталоги: копии — .cache/mutation/<runId>/<id>, журналы и сводка —
// reports/generated/mutation-runs/<runId>/. Старые журналы и evidence не удаляются. Все записи и единственное
// рекурсивное удаление (собственный каталог копий этого прогона) идут через fs-guard.
// Исходы: M0 — CONTROL_PASS/CONTROL_FAIL; мутанты — KILLED/SURVIVED/INVALID/INFRA_ERROR (scripts/mutation-classify.mjs).
// Если M0 не CONTROL_PASS, мутанты не запускаются, прогон INVALID. Exit code 0 — только PASS.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { assertIsolatedEnv } from './browser-isolation.mjs';
import { guardedCopyFile, guardedMkdir, guardedRm, guardedWriteFile } from './fs-guard.mjs';
import { STEP, VERDICT, classifyMutation, classifyRun, classifyStep } from './mutation-classify.mjs';
import { listSourceFiles } from './source-files.mjs';

const config = assertIsolatedEnv();
const ROOT = config.root;
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const WORK = path.join(ROOT, '.cache', 'mutation', RUN_ID);
const LOGS = path.join(ROOT, 'reports', 'generated', 'mutation-runs', RUN_ID);
const EXTERNAL_CSS = 'https://cdn.example.invalid/x.css';
const STEP_TIMEOUT_MS = 300_000;

const INTEGRITY_ERROR = /vendor integrity check failed:\s+datastar\.js: sha256 [0-9a-f]{64} != 7380e0344b7f937d80ad70ededa1c28578173157ee4748be1850991491d911fd/;
const COUNTER_TEST = 'счётчик на реальном Datastar: 0 → 1 → 2 → 1';
const INDEX_TEST = 'индекс: версия runtime, статусы и ссылки E01–E05, без внешних запросов';
const E01_01_TEST = 'E01-01: канонический сценарий, независимый oracle, повтор детерминирован';
const P00_RESEARCH_TEST = 'Research Mode: канонический E01-01 выполняется на pinned Datastar, независимый oracle';
const P00_SANDBOX_TEST = 'sandbox: нет доступа к DOM, storage, cookies оболочки; popups, top navigation и формы запрещены';
const P00_DIRECT_TEST = 'frame-документ, открытый напрямую, остаётся в sandbox и ничего не выполняет без session/run';
const P00_FORGED_TEST = 'оболочка отвергает поддельные и посторонние сообщения и не выполняет по ним операций';
const E02 = (/** @type {string} */ id) => `${id}: канонический сценарий, независимый oracle`;
const E02_06_TEST = 'E02-06: ошибка cleanup наблюдается отдельно от неожиданных, аварийная очистка в finally';
const M3A_ERROR = /AssertionError \[ERR_ASSERTION\]: нет console errors[\s\S]*cdn\.example\.invalid\/x\.css[\s\S]*Content Security Policy/;
const M3B_ERROR = /AssertionError \[ERR_ASSERTION\]: внешние запросы заблокированы и зафиксированы[\s\S]*cdn\.example\.invalid\/x\.css/;
const DEEP_EQUAL = 'AssertionError \\[ERR_ASSERTION\\]: Expected values to be strictly deep-equal:';
/** Отказ deepStrictEqual результата, в diff которого есть строка актуального значения `+   <field>`. @param {string} field */
const resultDiff = (field) => new RegExp(`${DEEP_EQUAL}[\\s\\S]*\\+ +${field}`);

/** @typedef {import('./mutation-classify.mjs').StepSpec} StepSpec */

/**
 * @typedef {object} Edit
 * @property {string} file
 * @property {string} [from]
 * @property {string} [to]
 * @property {number} [count] Ожидаемое число замен (по умолчанию 1).
 * @property {number} [flipByteAt] Вместо замены текста: XOR 0x01 байта по смещению.
 */

/**
 * @typedef {{ tests?: Record<string, { blocked: string[], console: { type: string, text: string }[], pageErrors: string[] }>, teardown?: { serverClose?: { forced: boolean } } }} E2eEvidence
 */

/**
 * @typedef {object} Mutation
 * @property {string} id
 * @property {string} description
 * @property {boolean} [control]
 * @property {Edit[]} edits
 * @property {StepSpec[]} steps
 * @property {(e2e: E2eEvidence[]) => string[]} [checkEvidence] Возвращает нарушения; e2e — evidence этого прогона.
 */

/** @param {E2eEvidence[]} list */
function single(list) {
  return list.length === 1 ? list[0] : undefined;
}

/** @type {Mutation[]} */
const MUTATIONS = [
  {
    id: 'M0',
    control: true,
    description: 'контроль: немодифицированная копия',
    edits: [],
    steps: [
      { script: 'verify:integrity', kind: 'integrity', expect: 'pass' },
      { script: 'test', kind: 'node-test', expect: 'pass' },
      { script: 'test:e2e', kind: 'node-test', expect: 'pass' },
    ],
    checkEvidence: (list) => {
      const e2e = single(list);
      if (!e2e) return [`ожидается ровно один e2e evidence, найдено ${list.length}`];
      const problems = [];
      for (const name of ['smoke', 'index', 'guard-selftest']) if (!e2e.tests?.[name]) problems.push(`нет evidence ${name}`);
      if (e2e.teardown?.serverClose?.forced !== false) problems.push('teardown сервера не graceful');
      return problems;
    },
  },
  {
    id: 'M1',
    description: 'сломанный счётчик: $count++ → $count+=2',
    edits: [{ file: 'src/pages.mjs', from: 'data-on:click="$count++"', to: 'data-on:click="$count+=2"' }],
    steps: [{
      script: 'test:e2e',
      kind: 'node-test',
      expect: 'fail',
      // Отказ именно сценария счётчика из-за неверного значения (actual 2 вместо 1), а не таймаута/инфраструктуры.
      failures: [{ name: COUNTER_TEST, error: /AssertionError \[ERR_ASSERTION\]: #count после клика #inc: ожидается 1\s+'2' !== '1'/, required: true }],
    }],
    checkEvidence: (list) => {
      const smoke = single(list)?.tests?.smoke;
      if (!smoke) return ['нет e2e evidence для smoke'];
      const problems = [];
      if (smoke.blocked.length) problems.push(`посторонние заблокированные запросы: ${JSON.stringify(smoke.blocked)}`);
      if (smoke.console.some((m) => m.type === 'error')) problems.push('console errors в сценарии счётчика');
      if (smoke.pageErrors.length) problems.push('pageerror в сценарии счётчика');
      return problems;
    },
  },
  {
    id: 'M2',
    description: '1 байт в vendor/datastar/datastar.js',
    edits: [{ file: 'vendor/datastar/datastar.js', flipByteAt: 1000 }],
    steps: [
      { script: 'verify:integrity', kind: 'integrity', expect: 'fail', output: INTEGRITY_ERROR },
      {
        script: 'test',
        kind: 'node-test',
        expect: 'fail',
        allowCancelled: true,
        // Каждый отказ — следствие проверки integrity (тест pinned bundle и все, кто стартует сервер).
        failures: [
          { name: 'pinned bundle: v1.0.5, ожидаемый SHA-256 и размер', error: INTEGRITY_ERROR, required: true },
          { error: INTEGRITY_ERROR },
        ],
      },
      {
        script: 'test:e2e',
        kind: 'node-test',
        expect: 'fail',
        allowCancelled: true,
        // DS-LAB-01.4: каждая suite, стартующая сервер (smoke, P00, E01, E02), падает в before с той же
        // ошибкой integrity; isolation.test.mjs сервер не запускает и проходит.
        failures: [
          { name: 'Chromium smoke', error: INTEGRITY_ERROR, required: true },
          { name: 'E01 — Reactive engine', error: INTEGRITY_ERROR, required: true },
          { error: INTEGRITY_ERROR },
        ],
      },
    ],
  },
  {
    id: 'M3a',
    description: `внешний stylesheet ${EXTERNAL_CSS} в layout; CSP не менялась → блокирует CSP`,
    edits: [{ file: 'src/pages.mjs', from: '<link rel="stylesheet" href="/assets/lab.css">', to: `<link rel="stylesheet" href="/assets/lab.css"><link rel="stylesheet" href="${EXTERNAL_CSS}">` }],
    steps: [{
      script: 'test:e2e',
      kind: 'node-test',
      expect: 'fail',
      // DS-LAB-01.4: страницы экспериментов и Playground используют тот же layout, поэтому каждый тест,
      // проверяющий чистую console на такой странице, падает по той же причине (catch-all без required).
      failures: [
        ...[COUNTER_TEST, INDEX_TEST, E01_01_TEST].map((name) => ({ name, error: M3A_ERROR, required: true })),
        { error: M3A_ERROR },
      ],
    }],
    checkEvidence: (list) => {
      const smoke = single(list)?.tests?.smoke;
      if (!smoke) return ['нет e2e evidence для smoke'];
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
      // DS-LAB-01.4: в routes.mjs четыре CSP со style-src 'self' (strict, smoke, оболочка Playground, heap harness).
      { file: 'src/routes.mjs', from: "style-src 'self';", to: "style-src 'self' https://cdn.example.invalid;", count: 4 },
    ],
    steps: [{
      script: 'test:e2e',
      kind: 'node-test',
      expect: 'fail',
      failures: [
        ...[COUNTER_TEST, INDEX_TEST, E01_01_TEST].map((name) => ({ name, error: M3B_ERROR, required: true })),
        { error: M3B_ERROR },
      ],
    }],
    checkEvidence: (list) => {
      const smoke = single(list)?.tests?.smoke;
      if (!smoke) return ['нет e2e evidence для smoke'];
      const problems = [];
      if (!smoke.blocked.includes(EXTERNAL_CSS)) problems.push(`route guard не зафиксировал ${EXTERNAL_CSS}: ${JSON.stringify(smoke.blocked)}`);
      if (smoke.console.some((m) => /Content Security Policy/.test(m.text))) problems.push('сработала CSP, а не route guard');
      return problems;
    },
  },
  // ---- DS-LAB-01.4: targeted sensitivity checks на изолированных копиях (fixture и Playground) ----
  {
    id: 'M4a',
    description: 'E01 «отключённое обновление»: в сценарии E01-01 запись A ← 2 заменена на no-op',
    edits: [{ file: 'experiments/e01-signals/e01-01/example.js', from: "const s1 = step('A ← 2', () => a(2));", to: "const s1 = step('A ← 2', () => false);" }],
    steps: [{
      script: 'test:e2e',
      kind: 'node-test',
      expect: 'fail',
      failures: [E01_01_TEST, P00_RESEARCH_TEST].map((name) => ({ name, error: resultDiff('aChanged: false'), required: true })),
    }],
  },
  {
    id: 'M4b',
    description: 'E01 «лишняя подписка»: эффект EB в E01-01 дополнительно читает A',
    edits: [{ file: 'experiments/e01-signals/e01-01/example.js', from: 'const value = b();', to: 'const value = b() + a() * 0;' }],
    steps: [{
      script: 'test:e2e',
      kind: 'node-test',
      expect: 'fail',
      failures: [E01_01_TEST, P00_RESEARCH_TEST].map((name) => ({ name, error: resultDiff('ebAfterA: 1'), required: true })),
    }],
  },
  {
    id: 'M5a',
    description: 'E02 «пропущенный cleanup»: probe не снимает listener, но счётчик уменьшает (ловится только поведением)',
    edits: [{ file: 'experiments/e02-lifecycle/modules/lifecycle-probe.js', from: "        el.removeEventListener('probe-ping', onPing);\n", to: '' }],
    steps: [{
      script: 'test:e2e',
      kind: 'node-test',
      expect: 'fail',
      failures: ['e02-02', 'e02-03', 'e02-04'].map((id) => ({ name: E02(id.toUpperCase()), error: resultDiff('zombie: [1-9]'), required: true })),
    }],
  },
  {
    id: 'M5b',
    description: 'E02 «дублированный handler»: probe добавляет второй listener (отдельная функция)',
    edits: [{ file: 'experiments/e02-lifecycle/modules/lifecycle-probe.js', from: "      el.addEventListener('probe-ping', onPing);\n", to: "      el.addEventListener('probe-ping', onPing);\n      el.addEventListener('probe-ping', () => onPing());\n" }],
    steps: [{
      script: 'test:e2e',
      kind: 'node-test',
      expect: 'fail',
      failures: [
        { name: E02('E02-01'), error: resultDiff('handlerDeltaOnPing: 2'), required: true },
        { name: E02('E02-02'), error: resultDiff('pingV2: 2'), required: true },
        { name: E02('E02-03'), error: resultDiff('zombie: [1-9]'), required: true },
        { name: E02('E02-04'), error: resultDiff('pingDelta: 2'), required: true },
        { name: E02('E02-05'), error: resultDiff('finalPing: 2'), required: true },
        { name: E02_06_TEST, error: resultDiff('independentPing: 2'), required: true },
      ],
    }],
  },
  {
    id: 'M6a',
    description: 'P00: preview без изоляции — iframe sandbox с allow-same-origin и без CSP-директивы sandbox',
    edits: [
      { file: 'src/playground/shell.js', from: "frame.setAttribute('sandbox', 'allow-scripts');", to: "frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');" },
      { file: 'src/routes.mjs', from: "; sandbox allow-scripts`;", to: '`;' },
    ],
    steps: [{
      script: 'test:e2e',
      kind: 'node-test',
      expect: 'fail',
      failures: [
        { name: P00_RESEARCH_TEST, error: /AssertionError \[ERR_ASSERTION\]: preview в opaque origin/, required: true },
        { name: P00_SANDBOX_TEST, error: /AssertionError \[ERR_ASSERTION\]: код preview выполняется в opaque origin[\s\S]*'http:\/\/127\.0\.0\.1:\d+'/, required: true },
        { name: P00_DIRECT_TEST, error: /AssertionError \[ERR_ASSERTION\]: The input did not match the regular expression \/sandbox allow-scripts\$\//, required: true },
      ],
    }],
  },
  {
    id: 'M6b',
    description: 'P00: оболочка не проверяет event.source сообщений фрейма',
    edits: [{ file: 'src/playground/shell.js', from: "if (!state.frame || event.source !== state.frame.contentWindow) return reject('source');", to: "if (!state.frame) return reject('source');" }],
    steps: [{
      script: 'test:e2e',
      kind: 'node-test',
      expect: 'fail',
      failures: [{ name: P00_FORGED_TEST, error: /AssertionError \[ERR_ASSERTION\]: сообщение не от iframe отвергнуто, валидное принято как текст/, required: true }],
    }],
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
    guardedWriteFile(ROOT, file, buf);
    return;
  }
  const text = buf.toString('utf8');
  const count = text.split(/** @type {string} */ (edit.from)).length - 1;
  if (count !== (edit.count ?? 1)) throw new Error(`${edit.file}: найдено ${count} вхождений «${edit.from}», ожидалось ${edit.count ?? 1}`);
  guardedWriteFile(ROOT, file, text.replaceAll(/** @type {string} */ (edit.from), /** @type {string} */ (edit.to)));
}

/** @param {string} dir @returns {{ name: string, data: E2eEvidence }[]} */
function e2eEvidence(dir) {
  const generated = path.join(dir, 'reports', 'generated');
  let names;
  try {
    names = readdirSync(generated).filter((n) => /^e2e-evidence-.+\.json$/.test(n)).sort();
  } catch {
    return [];
  }
  return names.map((name) => ({ name, data: JSON.parse(readFileSync(path.join(generated, name), 'utf8')) }));
}

const fingerprintBefore = await fingerprint();
const sources = await listSourceFiles(ROOT);
guardedMkdir(ROOT, WORK);
guardedMkdir(ROOT, LOGS);
console.log(`run ${RUN_ID}: копии .cache/mutation/${RUN_ID}, журналы reports/generated/mutation-runs/${RUN_ID}`);

/** @type {{ id: string, description: string, verdict: string, steps: object[], evidenceViolations: string[] }[]} */
const results = [];
for (const mutation of MUTATIONS) {
  const dir = path.join(WORK, mutation.id.toLowerCase());
  for (const rel of sources) guardedCopyFile(ROOT, path.join(ROOT, rel), ROOT, path.join(dir, rel));
  for (const edit of mutation.edits) applyEdit(dir, edit);

  const steps = [];
  for (const spec of mutation.steps) {
    const started = Date.now();
    const run = spawnSync('npm', ['run', spec.script], { cwd: dir, encoding: 'utf8', env: process.env, timeout: STEP_TIMEOUT_MS });
    const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    const logName = `${mutation.id}-${spec.script.replace(':', '-')}.log`;
    const error = run.error ? { code: /** @type {NodeJS.ErrnoException} */ (run.error).code, message: run.error.message } : undefined;
    guardedWriteFile(ROOT, path.join(LOGS, logName),
      `$ npm run ${spec.script}  (cwd: .cache/mutation/${RUN_ID}/${mutation.id.toLowerCase()})\n${output}\nexit=${run.status} signal=${run.signal}${error ? ` error=${error.code}` : ''}\n`);
    const classified = classifyStep({ error, signal: run.signal, status: run.status, output }, spec);
    steps.push({
      script: spec.script, expect: spec.expect, outcome: classified.outcome, reasons: classified.reasons,
      exitCode: run.status, signal: run.signal, error: error?.code, counts: classified.counts,
      failures: classified.failures.filter((f) => !f.cancelled).map((f) => ({ name: f.name, location: f.location })),
      cancelled: classified.failures.filter((f) => f.cancelled).length, durationMs: Date.now() - started, log: logName,
    });
  }

  const evidence = e2eEvidence(dir);
  for (const { name, data } of evidence) guardedWriteFile(ROOT, path.join(LOGS, `${mutation.id}-${name}`), `${JSON.stringify(data, null, 2)}\n`);
  const violations = mutation.checkEvidence?.(evidence.map((e) => e.data)) ?? [];
  const verdict = classifyMutation(mutation, steps, violations);
  results.push({ id: mutation.id, description: mutation.description, verdict, steps, evidenceViolations: violations });
  console.log(`${mutation.id}: ${verdict}  ${steps.map((s) => `${s.script}=${s.outcome}(exit ${s.exitCode})`).join(' ')}`
    + `${steps.some((s) => s.reasons.length) ? `  reasons: ${steps.flatMap((s) => s.reasons).join('; ')}` : ''}`
    + `${violations.length ? `  violations: ${violations.join('; ')}` : ''}`);

  if (mutation.control && verdict !== VERDICT.CONTROL_PASS) {
    console.log('M0 не CONTROL_PASS: мутанты не запускаются, прогон INVALID');
    break;
  }
}

const fingerprintAfter = await fingerprint();
const sourcesUnchanged = fingerprintBefore === fingerprintAfter;
const run = classifyRun(results, sourcesUnchanged, MUTATIONS.length - 1);
const summary = {
  runId: RUN_ID,
  finishedAt: new Date().toISOString(),
  workDir: `.cache/mutation/${RUN_ID}`,
  fingerprintBefore,
  fingerprintAfter,
  sourcesUnchanged,
  status: run.status,
  killed: run.killed,
  reasons: run.reasons,
  stepOutcomes: STEP,
  results,
};
guardedWriteFile(ROOT, path.join(LOGS, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
// Удаляется только собственный каталог копий этого прогона; журналы и evidence уже в LOGS.
guardedRm(ROOT, WORK);
console.log(`project sources unchanged: ${sourcesUnchanged} (${fingerprintAfter})`);
console.log(`mutation run: ${run.status}, KILLED ${run.killed}/${MUTATIONS.length - 1}${run.reasons.length ? `, reasons: ${run.reasons.join('; ')}` : ''}`);
process.exitCode = run.status === 'PASS' ? 0 : 1;
