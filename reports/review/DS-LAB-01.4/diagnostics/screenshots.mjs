// DS-LAB-01.4: скриншоты Playground для ручного review UX (desktop: редактор и preview рядом; узкий экран — вертикально).
// Запуск: node scripts/run-isolated.mjs node reports/review/DS-LAB-01.4/diagnostics/screenshots.mjs
// Браузер — только launchIsolatedChromium; сеть — только loopback (route guard); запись — через fs-guard.
import path from 'node:path';
import { chromium } from 'playwright';
import { assertIsolatedEnv, launchIsolatedChromium } from '../../../../scripts/browser-isolation.mjs';
import { guardedMkdir, guardedWriteFile } from '../../../../scripts/fs-guard.mjs';
import { createLabServer } from '../../../../src/server.mjs';

const config = assertIsolatedEnv();
const OUT = path.join(config.root, 'reports', 'generated', `screenshots-${new Date().toISOString().replace(/[:.]/g, '-')}`);
guardedMkdir(config.root, OUT);
const lab = await createLabServer({ port: 0 });
const { browser } = await launchIsolatedChromium(chromium);
/** @type {string[]} */
const blocked = [];
try {
  for (const [name, viewport, url, action] of /** @type {const} */ ([
    ['index', { width: 1280, height: 900 }, '/', null],
    ['e01-01-research-desktop', { width: 1600, height: 1100 }, '/experiments/e01/e01-01', 'run'],
    ['e01-01-playground-desktop', { width: 1600, height: 1100 }, '/experiments/e01/e01-01', 'edit'],
    ['e02-02-research-desktop', { width: 1600, height: 1100 }, '/experiments/e02/e02-02', 'run'],
    ['e01-04-narrow', { width: 420, height: 900 }, '/experiments/e01/e01-04', 'run'],
  ])) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    await context.route('**/*', (r) => {
      if (new URL(r.request().url()).origin === lab.origin) return r.continue();
      blocked.push(r.request().url());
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
    console.log(`${name}: ok`);
  }
} finally {
  await browser.close();
  await lab.close({ forceAfterMs: 2000 });
}
console.log(`blocked external requests: ${blocked.length}`);
console.log(`out: reports/generated/${path.basename(OUT)}`);
process.exitCode = blocked.length ? 1 : 0;
