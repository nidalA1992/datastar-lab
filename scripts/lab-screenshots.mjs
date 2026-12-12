// npm run lab:screenshots — скриншоты Playground для ручного review UX (DS-LAB-01.4-R1).
// Заменяет исторический reports/review/DS-LAB-01.4/diagnostics/screenshots.mjs (R0 evidence не изменяется):
// server/browser/context регистрируются в resource scope (scripts/lab-resources.mjs) и закрываются при любой
// ошибке старта, сценария или записи; ошибка cleanup даёт ненулевой exit. Браузер — только launchIsolatedChromium,
// сеть — только loopback (route guard), запись — через fs-guard в reports/generated/screenshots-<run>/.
import path from 'node:path';
import { chromium } from 'playwright';
import { assertIsolatedEnv, launchIsolatedChromium } from './browser-isolation.mjs';
import { guardedMkdir, guardedWriteFile } from './fs-guard.mjs';
import { withResources, startOwnedLab } from './lab-resources.mjs';
import { createLabServer } from '../src/server.mjs';

const config = assertIsolatedEnv();
const OUT = path.join(config.root, 'reports', 'generated', `screenshots-${new Date().toISOString().replace(/[:.]/g, '-')}`);
const SHOTS = /** @type {const} */ ([
  ['index', { width: 1280, height: 900 }, '/', null],
  ['e01-01-research-desktop', { width: 1600, height: 1100 }, '/experiments/e01/e01-01', 'run'],
  ['e01-01-playground-desktop', { width: 1600, height: 1100 }, '/experiments/e01/e01-01', 'edit'],
  ['e02-02-research-desktop', { width: 1600, height: 1100 }, '/experiments/e02/e02-02', 'run'],
  ['e01-04-narrow', { width: 420, height: 900 }, '/experiments/e01/e01-04', 'run'],
]);

try {
  const blocked = await withResources(async (scope) => {
    guardedMkdir(config.root, OUT);
    const { lab, browser } = await startOwnedLab(scope, {
      createServer: () => createLabServer({ port: 0 }),
      launch: () => launchIsolatedChromium(chromium),
      verify: (b, iso) => {
        if (b.version() !== iso.pinned.browserVersion) throw new Error(`версия браузера ${b.version()} ≠ ${iso.pinned.browserVersion}`);
      },
    });
    /** @type {string[]} */
    const outside = [];
    for (const [name, viewport, url, action] of SHOTS) {
      const ctxName = `context:${name}`;
      const context = scope.adopt(ctxName, await browser.newContext({ viewport, serviceWorkers: 'block' }), (c) => c.close());
      await context.route('**/*', (r) => {
        if (new URL(r.request().url()).origin === lab.origin) return r.continue();
        outside.push(r.request().url());
        return r.abort('blockedbyclient');
      });
      const page = await context.newPage();
      await page.goto(`${lab.origin}${url}`);
      if (action) {
        await page.waitForFunction(() => document.body.dataset.ready === 'true', undefined, { timeout: 5000 });
        if (action === 'edit') {
          await page.click('[data-mode-button="playground"]');
          await page.click('[data-tab="js"]');
          const js = await page.inputValue('#pg-src-js');
          await page.fill('#pg-src-js', js.replace('const a = signal(1);', 'const a = signal(5);'));
        }
        await page.click('#pg-run');
        await page.waitForFunction(() => document.querySelector('#pg-run-status')?.getAttribute('data-state') === 'running', undefined, { timeout: 5000 });
        const frame = await (await page.$('#pg-frame'))?.contentFrame();
        await frame?.click('#run-sequence');
        await page.waitForFunction(() => document.querySelector('#pg-observed [data-name="result"]') !== null, undefined, { timeout: 10000 });
      }
      guardedWriteFile(config.root, path.join(OUT, `${name}.png`), await page.screenshot({ fullPage: true }));
      await context.close();
      scope.release(ctxName);
      console.log(`${name}: ok`);
    }
    return outside;
  }, { closeTimeoutMs: 15_000 });
  console.log(`blocked external requests: ${blocked.length}`);
  console.log(`out: reports/generated/${path.basename(OUT)}`);
  process.exitCode = blocked.length ? 1 : 0;
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  const cleanup = /** @type {any} */ (err).cleanupErrors;
  if (cleanup?.length) console.error(`cleanup errors: ${cleanup.map((/** @type {Error} */ e) => e.message).join('; ')}`);
  process.exitCode = 1;
}
