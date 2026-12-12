// Единая точка запуска команд лаборатории с изолированным кешем браузеров Playwright.
// node scripts/run-isolated.mjs <command> [args...]
// Выставляет PLAYWRIGHT_BROWSERS_PATH=<проект>/.cache/ms-playwright, PLAYWRIGHT_SKIP_BROWSER_GC=1 и
// TMPDIR=<проект>/.cache/tmp до старта дочернего процесса, т. е. до загрузки Playwright.
// Унаследованные значения этих переменных перекрываются. `node` заменяется текущим process.execPath.
import { spawn } from 'node:child_process';
import { isolationConfig, isolationEnv } from './browser-isolation.mjs';
import { guardedMkdir } from './fs-guard.mjs';

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error('usage: node scripts/run-isolated.mjs <command> [args...]');
  process.exit(2);
}

/** @type {import('./browser-isolation.mjs').IsolationConfig} */
let config;
try {
  const initial = isolationConfig();
  guardedMkdir(initial.root, initial.tmpDir);
  // Повторная проверка уже после создания каталога: realpath и отсутствие symlink.
  config = isolationConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const env = { ...process.env, ...isolationEnv(config) };
console.error(`[isolation] PLAYWRIGHT_BROWSERS_PATH=${config.browsersPath} PLAYWRIGHT_SKIP_BROWSER_GC=1 TMPDIR=${config.tmpDir}`);

const child = spawn(command === 'node' ? process.execPath : command, args, { stdio: 'inherit', env });
for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) {
  process.on(signal, () => child.kill(signal));
}
child.on('error', (err) => {
  console.error(`[isolation] не удалось запустить ${command}: ${err.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
