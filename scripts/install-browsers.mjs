// npm run browsers:install — установка закреплённого Chromium в локальный кеш проекта.
// Только через scripts/run-isolated.mjs; только локальный CLI Playwright из node_modules проекта;
// только chromium (+ chromium-headless-shell и ffmpeg, которые Playwright ставит вместе с ним).
// Firefox и WebKit не устанавливаются. Сборка мусора отключена (PLAYWRIGHT_SKIP_BROWSER_GC=1).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  assertIsolatedEnv,
  assertLocalExecutable,
  isolationConfig,
  resolveInsideRoot,
} from './browser-isolation.mjs';

try {
  const config = assertIsolatedEnv();
  const cli = resolveInsideRoot(config.root, path.join(config.root, 'node_modules', 'playwright', 'cli.js'));
  if (!existsSync(cli)) throw new Error(`локальный CLI Playwright не найден: ${cli}. Выполните npm ci`);

  mkdirSync(config.browsersPath, { recursive: true });
  // После создания: каталог всё ещё внутри проекта и без symlink.
  if (isolationConfig(config.root).browsersPath !== config.browsersPath) throw new Error('путь кеша изменился после создания');

  const before = readdirSync(config.browsersPath).sort();
  console.log(`[install] PLAYWRIGHT_BROWSERS_PATH=${config.browsersPath}`);
  console.log(`[install] before: ${JSON.stringify(before)}`);

  const result = spawnSync(process.execPath, [cli, 'install', 'chromium'], { stdio: 'inherit', env: process.env });
  if (result.status !== 0) throw new Error(`playwright install chromium: exit ${result.status ?? result.signal}`);

  const { chromium } = await import('playwright');
  const executable = assertLocalExecutable(chromium.executablePath(), config);
  console.log(`[install] after: ${JSON.stringify(readdirSync(config.browsersPath).sort())}`);
  console.log(`[install] chromium executable: ${executable}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
