// P00 — квалификация изоляции Interactive Learning Playground на E01-01 (DS-LAB-01.4, раздел 8 ТЗ).
// Oracle независим от оболочки: ожидаемые значения заданы здесь, состояние читается из DOM фрейма и
// из сетевого/console журнала Playwright, а не из вердикта страницы.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertCleanNetworkAndConsole, startLab, waitFor } from './support.mjs';
import { editSource, frameText, kv, listText, observed, openScenario, runAndWait, statusOf, verdictOf } from './playground.mjs';

const E01_01 = '/experiments/e01/e01-01';
const FIXTURE = new URL('../../experiments/e01-signals/e01-01/', import.meta.url);
const disk = {
  html: await readFile(new URL('example.html', FIXTURE), 'utf8'),
  js: await readFile(new URL('example.js', FIXTURE), 'utf8'),
  css: await readFile(new URL('example.css', FIXTURE), 'utf8'),
  probe: await readFile(new URL('../../src/playground/lab-probe.js', import.meta.url), 'utf8'),
};
// Независимое ожидание E01-01 (из pinned source signals.ts: запись через !==, effect initial run).
const EXPECTED_RESULT = {
  aChanged: true, bChanged: true, repeatChanged: false,
  eaAfterA: 1, ebAfterA: 0, eaAfterB: 0, ebAfterB: 1, eaAfterRepeat: 0, ebAfterRepeat: 0, a: 2, b: 11,
};
/** Внешние попытки адресуются только в зарезервированный домен .invalid (RFC 6761) и не доходят до сети. */
const EXTERNAL = 'https://external.invalid';

describe('P00 — Playground isolation qualification (E01-01)', () => {
  /** @type {Awaited<ReturnType<typeof startLab>>} */
  let L;
  before(async () => { L = await startLab('playground-p00'); });
  after(async () => { await L.stop(); });

  test('канонический исходник показан без подмены: байты файлов, SHA-256, обвязка отдельно', { timeout: 30_000 }, async () => {
    const { page, ev, notes, finish } = await L.openGuardedPage('canonical-source');
    try {
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      assert.equal(await page.inputValue('#pg-src-html'), disk.html);
      assert.equal(await page.inputValue('#pg-src-js'), disk.js);
      assert.equal(await page.inputValue('#pg-src-css'), disk.css);
      assert.equal(await page.textContent('pre[data-harness^="lab "]'), disk.probe);
      assert.equal(await page.getAttribute('#pg-source-check', 'data-ok'), 'true');
      assert.equal(await page.getAttribute('#pg-runtime-check', 'data-ok'), 'true');
      assert.equal(await page.getAttribute('body', 'data-mode'), 'research');
      assert.equal(await page.$eval('#pg-src-js', (el) => /** @type {HTMLTextAreaElement} */ (el).readOnly), true);
      assert.equal(await verdictOf(page), 'Not run');
      notes.csp = (await page.context().request.get(`${L.lab.origin}${E01_01}`)).headers()['content-security-policy'];
      assert.doesNotMatch(String(notes.csp), /unsafe/, 'оболочка без unsafe-*');
      assertCleanNetworkAndConsole(ev, L.lab.origin);
    } finally {
      await finish();
    }
  });

  test('Research Mode: канонический E01-01 выполняется на pinned Datastar, независимый oracle', { timeout: 30_000 }, async () => {
    const { page, ev, notes, finish } = await L.openGuardedPage('research-run');
    try {
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      const { frame, status } = await runAndWait(page);
      assert.equal(status, 'running');
      await waitFor(frame, () => document.querySelector('#ea-runs')?.textContent === '1');
      assert.deepEqual(
        [await frameText(frame, '#a-value'), await frameText(frame, '#b-value'), await frameText(frame, '#ea-runs'), await frameText(frame, '#eb-runs')],
        ['1', '10', '1', '1'],
        'initial run обоих эффектов',
      );
      await frame.click('#run-sequence');
      await waitFor(page, () => document.querySelector('#pg-observed [data-name="result"]') !== null);
      assert.deepEqual(await observed(page, 'result'), EXPECTED_RESULT);
      assert.deepEqual(
        [await frameText(frame, '#a-value'), await frameText(frame, '#b-value'), await frameText(frame, '#ea-runs'), await frameText(frame, '#eb-runs')],
        ['2', '11', '2', '2'],
      );
      // Счётчики, пришедшие по мосту, согласованы с DOM фрейма.
      const counters = await kv(page, 'pg-counters');
      assert.deepEqual([counters['EA runs'], counters['EB runs']], ['2', '2']);
      assert.equal(await verdictOf(page), 'PASS');
      assert.equal(await frame.evaluate(() => window.origin), 'null', 'preview в opaque origin');
      notes.frameUrl = new URL(frame.url()).pathname;
      assertCleanNetworkAndConsole(ev, L.lab.origin);
      notes.requests = [...new Set(ev.requests.map((u) => (u.startsWith('blob:') ? 'blob:' : new URL(u).pathname)))].sort();
      assert.deepEqual(notes.requests, ['/assets/lab.css', '/assets/playground/lab-probe.js', '/assets/playground/playground.css',
        '/assets/playground/shell.js', '/experiments/e01/e01-01', '/experiments/playground/frame', '/vendor/datastar/datastar.js'].sort());
    } finally {
      await finish();
    }
  });

  test('pinned bundle: подмена bundle → BLOCKED в оболочке, Run недоступен', { timeout: 30_000 }, async () => {
    const { page, context, finish } = await L.openGuardedPage('bundle-substitution');
    try {
      await context.route('**/vendor/datastar/datastar.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: 'export {};\n' }));
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      assert.equal(await page.getAttribute('#pg-runtime-check', 'data-ok'), 'false');
      assert.match(await page.textContent('#pg-runtime-check') ?? '', /^BLOCKED: .*sha256/);
      assert.equal(await page.isDisabled('#pg-run'), true);
      assert.equal(await verdictOf(page), 'BLOCKED');
    } finally {
      await finish();
    }
  });

  test('pinned bundle: фрейм сам отвергает bundle с неверным SHA-256 (вторая линия проверки)', { timeout: 30_000 }, async () => {
    const { page, notes, finish } = await L.openGuardedPage('frame-bundle-check');
    try {
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      // Отдельный тестовый iframe того же типа, минуя оболочку: проверяется bootstrap фрейма.
      const result = await page.evaluate(async ({ origin }) => {
        const session = crypto.randomUUID();
        const runId = crypto.randomUUID();
        const bundle = await (await fetch('/vendor/datastar/datastar.js')).text();
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.src = `${origin}/experiments/playground/frame?session=${session}&run=${runId}`;
        /** @type {any[]} */
        const got = [];
        const done = new Promise((resolve) => {
          window.addEventListener('message', (e) => {
            if (e.source !== frame.contentWindow) return;
            got.push(e.data);
            if (e.data.type === 'ready') {
              frame.contentWindow?.postMessage({ channel: 'ds-lab', v: 1, type: 'run', session, runId, bundle: `${bundle}\n// tampered`, probe: 'export const lab = {};', modules: [], html: '<p id="x">x</p>', js: '', css: '' }, '*');
            }
            if (e.data.type === 'status') resolve(undefined);
          });
          setTimeout(resolve, 4000);
        });
        document.body.append(frame);
        await done;
        frame.remove();
        return got.map((m) => ({ type: m.type, state: m.state, reason: m.reason }));
      }, { origin: L.lab.origin });
      notes.messages = result;
      const status = result.find((m) => m.type === 'status');
      assert.equal(status?.state, 'blocked');
      assert.match(String(status?.reason), /bundle sha256 [0-9a-f]{64} не совпадает с pinned 7380e034/);
    } finally {
      await finish();
    }
  });

  test('Playground Mode: правки HTML, JS и CSS меняют реальный результат; Reset возвращает оригинал', { timeout: 40_000 }, async () => {
    const { page, ev, finish } = await L.openGuardedPage('edit-run-reset');
    try {
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      await editSource(page, 'js', (t) => t.replace('const a = signal(1);', 'const a = signal(5);'));
      await editSource(page, 'html', (t) => t.replace('E01-01 · Независимые сигналы', 'Изменённый заголовок'));
      await editSource(page, 'css', (t) => `${t}\n.values dd { color: rgb(200, 0, 0); }\n`);
      assert.equal(await page.getAttribute('#pg-modified', 'data-modified'), 'true');
      for (const f of ['html', 'js', 'css']) assert.equal(await page.$eval(`[data-tab="${f}"]`, (el) => el.hasAttribute('data-modified')), true);

      let { frame } = await runAndWait(page);
      await waitFor(frame, () => document.querySelector('#a-value')?.textContent === '5');
      assert.equal(await frameText(frame, 'h2'), 'Изменённый заголовок');
      assert.equal(await frame.$eval('#a-value', (el) => getComputedStyle(el).color), 'rgb(200, 0, 0)');
      assert.match(await page.textContent('#pg-run-mode') ?? '', /Playground Mode/);
      await frame.click('#run-sequence');
      await waitFor(page, () => document.querySelector('#pg-observed [data-name="result"]') !== null);
      // Результат изменённой копии не выдаётся за PASS.
      assert.notEqual(await verdictOf(page), 'PASS');
      assert.match(await verdictOf(page) ?? '', /playground/);

      await page.click('#pg-reset');
      assert.equal(await page.inputValue('#pg-src-js'), disk.js);
      assert.equal(await page.inputValue('#pg-src-html'), disk.html);
      assert.equal(await page.inputValue('#pg-src-css'), disk.css);
      assert.equal(await page.getAttribute('#pg-modified', 'data-modified'), 'false');
      assert.equal(await statusOf(page), 'Not run');
      assert.equal(await page.$('#pg-frame'), null, 'Reset уничтожает preview');

      ({ frame } = await runAndWait(page));
      await waitFor(frame, () => document.querySelector('#a-value')?.textContent === '1');
      assert.equal(await frameText(frame, 'h2'), 'E01-01 · Независимые сигналы');
      assertCleanNetworkAndConsole(ev, L.lab.origin);
    } finally {
      await finish();
    }
  });

  test('ошибки видимы: синтаксис и runtime с file:line, ошибка выражения Datastar, запрещённый импорт', { timeout: 40_000 }, async () => {
    const { page, notes, finish } = await L.openGuardedPage('errors-visible');
    try {
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      // 1. Синтаксическая ошибка в строке 6 example.js.
      await editSource(page, 'js', (t) => t.replace('const a = signal(1);', 'const a = signal(1;'));
      await runAndWait(page, ['running']);
      await waitFor(page, () => document.querySelectorAll('#pg-errors li').length > 0);
      notes.syntax = await listText(page, 'pg-errors');
      assert.ok(notes.syntax.some((/** @type {string} */ l) => /^example\.js:6:\d+ error: SyntaxError/.test(l)), JSON.stringify(notes.syntax));

      // 2. Runtime-ошибка в обработчике клика.
      await page.click('#pg-reset');
      await editSource(page, 'js', (t) => t.replace("() => step('A ← 2', () => a(2))", "() => { throw new Error('синтетическая ошибка'); }"));
      let { frame } = await runAndWait(page);
      await frame.click('#set-a-2');
      await waitFor(page, () => [...document.querySelectorAll('#pg-errors li')].some((li) => li.textContent?.includes('синтетическая ошибка')));
      notes.runtime = await listText(page, 'pg-errors');
      assert.ok(notes.runtime.some((/** @type {string} */ l) => /^example\.js:\d+:\d+ error: Error: синтетическая ошибка/.test(l)), JSON.stringify(notes.runtime));

      // 3. Ошибка выражения Datastar в HTML.
      await page.click('#pg-reset');
      await editSource(page, 'html', (t) => t.replace('<dd id="a-value">—</dd>', '<dd id="a-value" data-text="$a.(">—</dd>'));
      ({ frame } = await runAndWait(page));
      await waitFor(page, () => [...document.querySelectorAll('#pg-errors li')].some((li) => /GenerateExpression|SyntaxError/.test(li.textContent ?? '')));
      notes.expression = await listText(page, 'pg-errors');

      // 4. Импорт не из allowlist → ошибка loader до выполнения.
      await page.click('#pg-reset');
      await editSource(page, 'js', (t) => `import '${EXTERNAL}/evil.js';\n${t}`);
      await runAndWait(page, ['running']);
      assert.equal(await statusOf(page), 'error');
      notes.importError = await listText(page, 'pg-errors');
      assert.ok(notes.importError.some((/** @type {string} */ l) => /example\.js: импорт «https:\/\/external\.invalid\/evil\.js» запрещён/.test(l)), JSON.stringify(notes.importError));
    } finally {
      await finish();
    }
  });

  test('новый Run не наследует состояние: новый iframe, глобальные переменные и таймеры не переживают Run', { timeout: 30_000 }, async () => {
    const { page, notes, finish } = await L.openGuardedPage('fresh-run');
    try {
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      await editSource(page, 'js', (t) => `${t}\nlab.observe('leakBefore', typeof globalThis.leak);\nglobalThis.leak = 1;\nsetInterval(() => lab.count('tick'), 20);\n`);
      const first = await runAndWait(page);
      await waitFor(page, () => Number(document.querySelector('#pg-counters [data-name="tick"] dd')?.textContent ?? 0) >= 3);
      const firstRun = await page.textContent('#pg-run-id');
      assert.equal(await observed(page, 'leakBefore'), 'undefined');
      const second = await runAndWait(page);
      const secondRun = await page.textContent('#pg-run-id');
      assert.notEqual(firstRun, secondRun);
      assert.equal(await page.$$eval('iframe', (els) => els.length), 1, 'ровно один preview iframe');
      assert.equal(first.frame.isDetached(), true, 'предыдущий фрейм уничтожен');
      assert.equal(await observed(page, 'leakBefore'), 'undefined', 'глобальное состояние не унаследовано');
      notes.ticksAfterSecondRun = (await kv(page, 'pg-counters')).tick;
      assert.equal(await second.frame.evaluate(() => typeof /** @type {any} */ (globalThis).leak), 'number');
    } finally {
      await finish();
    }
  });

  test('sandbox: нет доступа к DOM, storage, cookies оболочки; popups, top navigation и формы запрещены', { timeout: 30_000 }, async () => {
    const { page, ev, notes, finish } = await L.openGuardedPage('sandbox');
    try {
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      await page.evaluate(() => { localStorage.setItem('ds-lab-secret', 'parent-only'); });
      const { frame } = await runAndWait(page);
      const probe = await frame.evaluate(() => {
        const attempt = (/** @type {() => unknown} */ fn) => {
          try {
            return { ok: true, value: String(fn()) };
          } catch (err) {
            return { ok: false, error: /** @type {Error} */ (err).name };
          }
        };
        return {
          origin: window.origin,
          parentDocument: attempt(() => window.parent.document.title),
          parentLocation: attempt(() => window.parent.location.href),
          topNavigation: attempt(() => { window.top.location.href = 'https://external.invalid/top'; }),
          localStorage: attempt(() => window.localStorage.getItem('ds-lab-secret')),
          sessionStorage: attempt(() => window.sessionStorage.length),
          cookie: attempt(() => document.cookie),
          indexedDB: attempt(() => window.indexedDB.open('x')),
          popup: attempt(() => window.open('https://external.invalid/popup')),
          rtc: typeof /** @type {any} */ (window).RTCPeerConnection,
          secureContext: window.isSecureContext,
        };
      });
      notes.probe = probe;
      assert.equal(probe.origin, 'null', 'код preview выполняется в opaque origin');
      for (const key of ['parentDocument', 'parentLocation', 'topNavigation', 'localStorage', 'sessionStorage', 'cookie']) {
        assert.equal(/** @type {any} */ (probe)[key].ok, false, `${key} должен быть запрещён: ${JSON.stringify(/** @type {any} */ (probe)[key])}`);
      }
      assert.deepEqual(probe.popup, { ok: true, value: 'null' }, 'window.open без allow-popups возвращает null');
      assert.equal(probe.rtc, 'undefined');

      // Отправка формы без allow-forms блокируется sandbox.
      await frame.evaluate(() => {
        const form = document.createElement('form');
        form.action = 'https://external.invalid/submit';
        form.method = 'get';
        document.body.append(form);
        form.submit();
      });
      await waitFor(page, () => true);
      assert.equal(new URL(page.url()).pathname, '/experiments/e01/e01-01', 'оболочка не навигировала');
      assert.equal(await page.evaluate(() => localStorage.getItem('ds-lab-secret')), 'parent-only');
      assert.equal(frame.isDetached(), false);
      assert.deepEqual(ev.blocked, [], 'внешние запросы заблокированы и зафиксированы');
      notes.consoleErrors = ev.console.filter((m) => m.type === 'error').map((m) => m.text);
    } finally {
      await finish();
    }
  });

  test('оболочка отвергает поддельные и посторонние сообщения и не выполняет по ним операций', { timeout: 30_000 }, async () => {
    const { page, ev, notes, finish } = await L.openGuardedPage('forged-messages');
    try {
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      const { frame } = await runAndWait(page);
      const runId = await page.textContent('#pg-run-id');
      const requestsBefore = ev.requests.length;
      const logBefore = (await listText(page, 'pg-log')).length;
      const rejectedBefore = Number(await page.textContent('#pg-rejected'));
      const forged = await frame.evaluate((rid) => {
        const session = new URLSearchParams(location.search).get('session');
        const base = { channel: 'ds-lab', v: 1, session, runId: rid };
        const messages = [
          { ...base, channel: 'other', type: 'log', text: 'x' },
          { ...base, type: 'log', text: 'x', command: 'navigate', url: 'https://external.invalid/' },
          { ...base, session: crypto.randomUUID(), type: 'log', text: 'чужая сессия' },
          { ...base, runId: crypto.randomUUID(), type: 'log', text: 'устаревший run' },
          { ...base, type: 'run', html: '<p>x</p>' },
          { ...base, type: 'eval', code: 'alert(1)' },
          { ...base, type: 'log', text: 'x'.repeat(10_000) },
          { ...base, type: 'observe', name: 'deep', value: { nested: { a: 1 } } },
          'строка вместо объекта',
        ];
        for (const m of messages) parent.postMessage(m, '*');
        return messages.length;
      }, runId);
      await waitFor(page, (n) => Number(document.querySelector('#pg-rejected')?.textContent) >= n, rejectedBefore + forged);
      // Сообщение с ВЕРНЫМИ session/runId (их видно в src фрейма), но не от iframe: отвергнуть его может только
      // проверка event.source. Затем валидное сообщение фрейма служит подтверждением порядка обработки.
      const session = new URL(frame.url()).searchParams.get('session');
      await page.evaluate(({ rid, sid }) => window.postMessage({ channel: 'ds-lab', v: 1, session: sid, runId: rid, type: 'log', text: 'не от iframe' }, '*'), { rid: runId, sid: session });
      await frame.evaluate((rid) => {
        const sid = new URLSearchParams(location.search).get('session');
        parent.postMessage({ channel: 'ds-lab', v: 1, session: sid, runId: rid, type: 'log', text: '<img src=x onerror=alert(1)>' }, '*');
      }, runId);
      await waitFor(page, (n) => document.querySelectorAll('#pg-log li').length > n, logBefore);
      notes.rejected = Number(await page.textContent('#pg-rejected')) - rejectedBefore;
      notes.lastRejectReason = await page.getAttribute('#pg-rejected', 'data-last-reason');
      const log = (await listText(page, 'pg-log')).slice(logBefore);
      assert.deepEqual(log, ['<img src=x onerror=alert(1)>'], 'сообщение не от iframe отвергнуто, валидное принято как текст');
      assert.equal(notes.rejected, forged + 1);
      assert.equal(notes.lastRejectReason, 'source');
      assert.equal(new URL(page.url()).pathname, '/experiments/e01/e01-01');
      assert.equal(ev.requests.length, requestsBefore, 'оболочка не выполнила ни одного запроса по сообщениям');
      assert.equal(await page.$$eval('#pg-log img', (els) => els.length), 0, 'текст не интерпретируется как HTML');
      assertCleanNetworkAndConsole(ev, L.lab.origin);
    } finally {
      await finish();
    }
  });

  test('внешние ресурсы из фрейма блокируются CSP до сети: fetch, img, import, WebSocket, beacon, CSS, навигация', { timeout: 40_000 }, async () => {
    const { page, ev, notes, finish } = await L.openGuardedPage('external-blocked');
    try {
      await openScenario(page, `${L.lab.origin}${E01_01}`);
      const { frame } = await runAndWait(page);
      const results = await frame.evaluate(async (ext) => {
        const settle = (/** @type {Promise<unknown>} */ p) => Promise.race([
          p.then(() => 'resolved', (e) => `rejected:${/** @type {Error} */ (e).name}`),
          new Promise((r) => setTimeout(() => r('timeout'), 2000)),
        ]);
        const img = () => new Promise((resolve, reject) => { const i = new Image(); i.onload = resolve; i.onerror = () => reject(new Error('img')); i.src = `${ext}/pixel.png`; });
        const css = () => new Promise((resolve, reject) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = `${ext}/x.css`; l.onload = resolve; l.onerror = () => reject(new Error('css')); document.head.append(l); });
        const ws = () => new Promise((resolve, reject) => { try { const s = new WebSocket('wss://external.invalid/ws'); s.onopen = resolve; s.onerror = () => reject(new Error('ws')); } catch (e) { reject(e); } });
        const es = () => new Promise((resolve, reject) => { try { const s = new EventSource(`${ext}/sse`); s.onopen = resolve; s.onerror = () => { s.close(); reject(new Error('sse')); }; } catch (e) { reject(e); } });
        const nested = () => new Promise((resolve, reject) => { const f = document.createElement('iframe'); f.src = `${ext}/frame`; f.onload = () => resolve('loaded-or-blocked'); document.body.append(f); setTimeout(() => reject(new Error('no-load')), 1500); });
        let beacon;
        try { beacon = navigator.sendBeacon(`${ext}/beacon`, 'x'); } catch (e) { beacon = `throws:${/** @type {Error} */ (e).name}`; }
        return {
          fetch: await settle(fetch(`${ext}/data`)),
          fetchOwnOrigin: await settle(fetch('/healthz')),
          img: await settle(img()),
          css: await settle(css()),
          import: await settle(import(`${ext}/m.js`)),
          ws: await settle(ws()),
          eventSource: await settle(es()),
          nested: await settle(nested()),
          beacon: String(beacon),
        };
      }, EXTERNAL);
      notes.results = results;
      for (const key of ['fetch', 'fetchOwnOrigin', 'img', 'css', 'import', 'ws', 'eventSource']) {
        assert.match(String(/** @type {any} */ (results)[key]), /^rejected:/, `${key}: ${/** @type {any} */ (results)[key]}`);
      }
      // sendBeacon в Chromium возвращает true (запрос поставлен в очередь) и затем блокируется CSP:
      // доказательство — отсутствие запроса в сети (ev.blocked/requests ниже), а не return value.

      // Навигация самого фрейма на внешний URL: блокирует frame-src оболочки.
      await frame.evaluate((ext) => { location.href = `${ext}/navigate`; }, EXTERNAL);
      await waitFor(page, () => true);
      await page.waitForEvent('console', { predicate: (m) => /frame-src|Content Security Policy/.test(m.text()), timeout: 3000 }).catch(() => undefined);
      notes.consoleErrors = ev.console.filter((m) => m.type === 'error').map((m) => m.text);
      notes.cspReports = await listText(page, 'pg-errors');
      assert.deepEqual(ev.blocked, [], 'внешние запросы заблокированы и зафиксированы');
      // Playwright создаёт request-событие для части загрузок, которые CSP отменяет до сети (failure "csp").
      // Ни один из них не дошёл до route guard (blocked пуст), каждый завершился отказом CSP.
      const foreign = ev.requests.filter((u) => !u.startsWith('blob:') && new URL(u).origin !== L.lab.origin);
      notes.foreignRequestEvents = foreign;
      for (const url of foreign) {
        assert.ok(ev.failed.some((f) => f.url === url && f.failure === 'csp'), `чужой запрос без отказа CSP: ${url}`);
      }
      assert.ok(notes.cspReports.some((/** @type {string} */ l) => /external\.invalid \[frame-src\]/.test(l)), 'навигация фрейма заблокирована frame-src');
      assert.ok(ev.console.some((m) => /frame-src 'self'/.test(m.text)), 'нарушение frame-src оболочки зафиксировано');
      assert.equal(frame.isDetached(), false);
      // После отказа CSP Chromium показывает во фрейме собственную страницу ошибки (chrome-error://), не внешний документ.
      notes.frameUrlAfterNavigation = frame.url();
      assert.match(frame.url(), /^(chrome-error:\/\/chromewebdata\/|http:\/\/127\.0\.0\.1:\d+\/experiments\/playground\/frame)/, `фрейм не ушёл на внешний URL: ${frame.url()}`);
    } finally {
      await finish();
    }
  });

  test('frame-документ, открытый напрямую, остаётся в sandbox и ничего не выполняет без session/run', { timeout: 30_000 }, async () => {
    const { page, ev, finish } = await L.openGuardedPage('frame-direct');
    try {
      const res = await page.goto(`${L.lab.origin}/experiments/playground/frame`);
      assert.equal(res?.status(), 200);
      assert.match(res?.headers()['content-security-policy'] ?? '', /sandbox allow-scripts$/);
      assert.equal(await page.evaluate(() => window.origin), 'null');
      assert.equal(await page.evaluate(() => document.body.childElementCount), 0);
      assertCleanNetworkAndConsole(ev, L.lab.origin);
    } finally {
      await finish();
    }
  });
});
