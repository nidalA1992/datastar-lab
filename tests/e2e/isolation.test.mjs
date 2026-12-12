// E2E квалификация изоляции браузера (R1, R2): запускается именно тот бинарник, который launch contract
// проверил до запуска (Chrome Headless Shell из локального кеша); после закрытия собственных процессов не остаётся.
// ps — дополнительное доказательство, а не защита. Доказательства — reports/generated/browser-isolation-<run>.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium } from 'playwright';
import { CODE_ROOT, launchIsolatedChromium } from '../../scripts/browser-isolation.mjs';
import { guardedWriteFile } from '../../scripts/fs-guard.mjs';

const require = createRequire(import.meta.url);
const REPORT_DIR = path.join(CODE_ROOT, 'reports', 'generated');
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');

/**
 * Все процессы: pid, ppid и полная командная строка.
 *
 * @returns {{ pid: number, ppid: number, command: string }[]}
 */
function processTable() {
  const out = execFileSync('ps', ['-ww', '-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' });
  return out.split('\n').flatMap((line) => {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }] : [];
  });
}

/**
 * Потомки pid (рекурсивно по ppid) в одном снимке таблицы процессов.
 *
 * @param {{ pid: number, ppid: number, command: string }[]} table
 * @param {number} pid
 */
function descendantsOf(table, pid) {
  /** @type {{ pid: number, ppid: number, command: string }[]} */
  const out = [];
  const queue = [pid];
  while (queue.length) {
    const parent = /** @type {number} */ (queue.shift());
    for (const p of table) {
      if (p.ppid === parent) {
        out.push(p);
        queue.push(p.pid);
      }
    }
  }
  return out;
}

test('изоляция: запускается проверенный до запуска headless shell из локального кеша, процессы завершаются', { timeout: 30_000 }, async () => {
  const { browser, isolation } = await launchIsolatedChromium(chromium);
  const profilePrefix = `--user-data-dir=${path.join(isolation.tmpDir, 'playwright_chromiumdev_profile-')}`;
  /** @type {Record<string, unknown>} */
  const evidence = {
    runId: RUN_ID,
    playwright: require('playwright/package.json').version,
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    env: {
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
      PLAYWRIGHT_SKIP_BROWSER_GC: process.env.PLAYWRIGHT_SKIP_BROWSER_GC,
      TMPDIR: process.env.TMPDIR,
    },
    browsersPath: isolation.browsersPath,
    expectedExecutable: isolation.executablePath,
    launchOptions: isolation.launchOptions,
    pinned: isolation.pinned,
  };
  /** @type {{ pid: number, ppid: number, command: string }[]} */
  let owned = [];
  try {
    evidence.chromiumVersion = browser.version();
    const table = processTable();
    // Главный процесс браузера идентифицируется по контексту: прямой потомок этого процесса,
    // командная строка начинается с проверенного executable и содержит профиль в TMPDIR лаборатории.
    const main = table.filter((p) => p.ppid === process.pid && p.command.startsWith(`${isolation.executablePath} `)
      && p.command.includes(profilePrefix));
    owned = main.length === 1 ? [main[0], ...descendantsOf(table, main[0].pid)] : main;
    evidence.mainProcess = main.map((p) => ({ pid: p.pid, executable: isolation.executablePath, profileInLabTmp: true }));
    evidence.ownedProcesses = owned.map((p) => ({ pid: p.pid, ppid: p.ppid, command: p.command.split(' --')[0] }));

    assert.equal(main.length, 1, `ожидается один главный процесс браузера с проверенным executable: ${JSON.stringify(table.filter((p) => p.ppid === process.pid))}`);
    assert.equal(browser.version(), isolation.pinned.browserVersion);
    for (const p of owned) {
      assert.ok(p.command.startsWith(`${isolation.browsersPath}${path.sep}`), `процесс вне локального кеша: ${p.command}`);
    }
  } finally {
    await browser.close();
    const after = processTable();
    // Завершённость проверяется по паре pid+command (не по одному PID) и по отсутствию любых
    // процессов, ссылающихся на профиль лаборатории.
    evidence.ownedAliveAfterClose = owned.filter((p) => after.some((q) => q.pid === p.pid && q.command === p.command)).map((p) => p.pid);
    evidence.profileReferencesAfterClose = after.filter((q) => q.command.includes(profilePrefix)).map((q) => q.pid);
    guardedWriteFile(CODE_ROOT, path.join(REPORT_DIR, `browser-isolation-${RUN_ID}.json`), `${JSON.stringify(evidence, null, 2)}\n`);
  }

  assert.equal(browser.isConnected(), false);
  assert.ok(owned.length >= 1);
  assert.deepEqual(evidence.ownedAliveAfterClose, [], 'собственные процессы браузера живы после close()');
  assert.deepEqual(evidence.profileReferencesAfterClose, [], 'остались процессы с профилем лаборатории');
});
