// npm run env — версии окружения и доступность браузеров Playwright (без запуска тестов).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { chromium, firefox, webkit } from 'playwright';

const require = createRequire(import.meta.url);

/** @param {string} cmd @param {string[]} args */
function tryExec(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  } catch {
    return 'n/a';
  }
}

const report = {
  os: `${os.type()} ${os.release()} ${os.arch()}`,
  macos: process.platform === 'darwin' ? tryExec('sw_vers', ['-productVersion']) : undefined,
  node: process.version,
  npm: tryExec('npm', ['--version']),
  playwright: require('playwright/package.json').version,
  /** @type {Record<string, { executable: string, installed: boolean, version?: string }>} */
  browsers: {},
};

for (const [name, type] of Object.entries({ chromium, firefox, webkit })) {
  const executable = type.executablePath();
  const installed = existsSync(executable);
  /** @type {{ executable: string, installed: boolean, version?: string }} */
  const info = { executable, installed };
  if (installed && name === 'chromium') {
    const browser = await type.launch();
    info.version = browser.version();
    await browser.close();
  }
  report.browsers[name] = info;
}

console.log(JSON.stringify(report, null, 2));
