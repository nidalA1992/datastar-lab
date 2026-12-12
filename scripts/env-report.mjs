// npm run env — версии окружения и браузеры Playwright в локальном кеше проекта (без запуска тестов).
// Playwright загружается только после проверки изоляции: без run-isolated.mjs скрипт завершается с ошибкой.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { assertIsolatedEnv, launchIsolatedChromium } from './browser-isolation.mjs';

const require = createRequire(import.meta.url);

/** @param {string} cmd @param {string[]} args */
function tryExec(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  } catch {
    return 'n/a';
  }
}

/** @type {import('./browser-isolation.mjs').IsolationConfig} */
let isolation;
try {
  isolation = assertIsolatedEnv();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
const { chromium, firefox, webkit } = await import('playwright');

const report = {
  os: `${os.type()} ${os.release()} ${os.arch()}`,
  macos: process.platform === 'darwin' ? tryExec('sw_vers', ['-productVersion']) : undefined,
  node: process.version,
  npm: tryExec('npm', ['--version']),
  playwright: require('playwright/package.json').version,
  datastar: require('../vendor/datastar/manifest.json').version,
  isolation: { browsersPath: isolation.browsersPath, skipBrowserGc: process.env.PLAYWRIGHT_SKIP_BROWSER_GC, tmpDir: isolation.tmpDir },
  /** @type {Record<string, { executable: string, installed: boolean, revision?: string, version?: string, launchedExecutable?: string }>} */
  browsers: {},
};

const revisions = Object.fromEntries(
  JSON.parse(readFileSync(path.join(path.dirname(require.resolve('playwright-core/package.json')), 'browsers.json'), 'utf8')).browsers.map((/** @type {{ name: string, revision: string }} */ b) => [b.name, b.revision]),
);

for (const [name, type] of Object.entries({ chromium, firefox, webkit })) {
  const executable = type.executablePath();
  const installed = existsSync(executable);
  /** @type {{ executable: string, installed: boolean, revision?: string, version?: string, launchedExecutable?: string }} */
  const info = { executable, installed, revision: revisions[name] };
  if (name === 'chromium') {
    // Версию сообщает реально запускаемый бинарник (headless shell), проверенный launch contract до запуска.
    const { browser, isolation: launched } = await launchIsolatedChromium(chromium);
    info.launchedExecutable = launched.executablePath;
    info.version = browser.version();
    await browser.close();
  }
  report.browsers[name] = info;
}

console.log(JSON.stringify(report, null, 2));
