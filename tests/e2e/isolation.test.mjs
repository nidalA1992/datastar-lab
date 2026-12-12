// E2E квалификация изоляции браузера (R1): executable и реально запущенный процесс — из локального кеша,
// после закрытия собственных процессов не остаётся. Доказательства — reports/generated/browser-isolation-<run>.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { assertPlaywrightIsolation } from '../../scripts/browser-isolation.mjs';

const require = createRequire(import.meta.url);
const REPORT_DIR = fileURLToPath(new URL('../../reports/generated/', import.meta.url));
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');

/**
 * Прямые дочерние процессы текущего процесса: pid и путь executable (`ps -o comm` на macOS даёт полный путь).
 *
 * @returns {{ pid: number, command: string }[]}
 */
function childProcesses() {
  const out = execFileSync('ps', ['-ww', '-A', '-o', 'pid=,ppid=,comm='], { encoding: 'utf8' });
  return out.split('\n').flatMap((line) => {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
    return m && Number(m[2]) === process.pid ? [{ pid: Number(m[1]), command: m[3] }] : [];
  }).filter((p) => p.command !== 'ps' && !p.command.endsWith('/ps'));
}

/** @param {number} pid */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return /** @type {NodeJS.ErrnoException} */ (err).code !== 'ESRCH';
  }
}

test('изоляция: Chromium запускается только из локального кеша проекта, процессы завершаются', { timeout: 30_000 }, async () => {
  const isolation = assertPlaywrightIsolation(chromium);
  const before = new Set(childProcesses().map((p) => p.pid));

  const browser = await chromium.launch();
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
    chromiumExecutable: isolation.executablePath,
  };
  /** @type {{ pid: number, command: string }[]} */
  let launched = [];
  try {
    evidence.chromiumVersion = browser.version();
    launched = childProcesses().filter((p) => !before.has(p.pid));
    evidence.launchedProcesses = launched;

    assert.equal(launched.length, 1, `ожидается один прямой дочерний процесс браузера: ${JSON.stringify(launched)}`);
    const [proc] = launched;
    assert.ok(path.isAbsolute(proc.command), proc.command);
    assert.ok(proc.command.startsWith(`${isolation.browsersPath}${path.sep}`), `процесс вне локального кеша: ${proc.command}`);
    assert.match(proc.command, /chromium(_headless_shell)?-1255/);
    assert.match(browser.version(), /^159\.0\.8154\.6$/);
  } finally {
    await browser.close();
    evidence.afterClose = launched.map((p) => ({ pid: p.pid, alive: isAlive(p.pid) }));
    evidence.childrenAfterClose = childProcesses();
    await mkdir(REPORT_DIR, { recursive: true });
    await writeFile(path.join(REPORT_DIR, `browser-isolation-${RUN_ID}.json`), `${JSON.stringify(evidence, null, 2)}\n`);
  }

  assert.equal(browser.isConnected(), false);
  for (const p of launched) assert.equal(isAlive(p.pid), false, `процесс ${p.pid} жив после browser.close()`);
});
