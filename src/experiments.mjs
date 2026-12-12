// Эксперименты DS-LAB-01.4 (E01/E02) и Interactive Learning Playground: загрузка fixture при старте сервера
// и явный allowlist маршрутов. Файлы читаются один раз; на запрос сервер не обращается к файловой системе.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { escapeHtml, layout } from './pages.mjs';
import { CSP_HEAP_HARNESS, CSP_PLAYGROUND_SHELL, CSP_STRICT, cspPlaygroundFrame } from './routes.mjs';

export const EXPERIMENTS_DIR = fileURLToPath(new URL('../experiments/', import.meta.url));
const PLAYGROUND_DIR = fileURLToPath(new URL('./playground/', import.meta.url));
export const FRAME_URL = '/experiments/playground/frame';
const SOURCE_FILES = /** @type {const} */ ({ html: 'example.html', js: 'example.js', css: 'example.css' });

/**
 * Реализованные эксперименты. modules — read-only модули fixture, доступные примерам как `lab/<name>`.
 *
 * extra — дополнительные статические файлы эксперимента (canonical harness вне Playground).
 *
 * @type {readonly { key: string, id: string, dir: string, title: string, modules: readonly string[], extra?: readonly { path: string, file: string, csp?: string }[] }[]}
 */
export const IMPLEMENTED = Object.freeze([
  { key: 'e01', id: 'E01', dir: 'e01-signals', title: 'Reactive engine: signals, computed, effects, batching', modules: [] },
  {
    key: 'e02',
    id: 'E02',
    dir: 'e02-lifecycle',
    title: 'Lifecycle: mount/unmount, cleanup, ресурсы bindings',
    modules: ['lifecycle-probe'],
    extra: [
      { path: '/experiments/e02/heap', file: 'heap/heap.html', csp: CSP_HEAP_HARNESS },
      { path: '/experiments/e02/heap/harness.js', file: 'heap/harness.js' },
    ],
  },
]);

/** @param {Buffer | string} data */
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
/** @param {Buffer | string} data */
const sha256Base64 = (data) => createHash('sha256').update(data).digest('base64');

/**
 * @typedef {import('./routes.mjs').Resource} Resource
 * @typedef {{ kind: 'doc' | 'source' | 'hypothesis', text: string }} Statement
 * @typedef {{ title: string, url: string }} Link
 */

/**
 * Инлайн-разметка уроков: только экранированный текст и `код` в обратных кавычках.
 *
 * @param {string} text
 */
export function inline(text) {
  return escapeHtml(text).replace(/`([^`]+)`/g, '<code>$1</code>');
}

const KIND_LABEL = Object.freeze({ doc: 'Документация', source: 'Вывод из source', hypothesis: 'Гипотеза' });

/** @param {Link} link */
const externalLink = (link) => `<a href="${escapeHtml(link.url)}" rel="noopener noreferrer" target="_blank">${escapeHtml(link.title)}</a>`;

/**
 * Textarea сохраняет ведущий перевод строки только если сразу после тега стоит ещё один.
 *
 * @param {string} id
 * @param {string} file
 * @param {string} value
 */
const sourceArea = (id, file, value) => `<textarea id="${id}" class="pg-code" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off" readonly aria-label="${escapeHtml(file)}">\n${escapeHtml(value)}</textarea>`;

/**
 * @param {object} args
 * @param {{ key: string, id: string, title: string }} args.experiment
 * @param {any} args.scenario
 * @param {Record<string, string>} args.canonical
 * @param {Record<string, string>} args.hashes
 * @param {Record<string, unknown>} args.runtime
 * @param {{ name: string, text: string, sha256: string }[]} args.harness Обвязка и модули fixture (read-only).
 */
export function renderScenarioPage({ experiment, scenario, canonical, hashes, runtime, harness }) {
  const files = /** @type {('html' | 'js' | 'css')[]} */ (Object.keys(SOURCE_FILES)).filter((f) => canonical[f] !== undefined);
  const config = {
    scenario: scenario.id,
    frameUrl: FRAME_URL,
    canonical,
    hashes,
    runtime,
    expectedResult: scenario.expectedResult ?? null,
  };
  // JSON в data-блоке не исполняется; '<' экранируется, чтобы текст не закрыл тег.
  const configJson = JSON.stringify(config).replace(/</g, '\\u003c');

  const tabs = [
    ...files.map((f) => `<button type="button" role="tab" data-tab="${f}" aria-selected="${f === 'html'}">${SOURCE_FILES[f]}</button>`),
    '<button type="button" role="tab" data-tab="harness" aria-selected="false">Обвязка (read-only)</button>',
  ].join('');
  const panels = [
    ...files.map((f) => `<div class="pg-panel" id="pg-panel-${f}" role="tabpanel"${f === 'html' ? '' : ' hidden'}>
        <p class="pg-file">${SOURCE_FILES[f]} · sha256 <code>${hashes[f]}</code></p>
        ${sourceArea(`pg-src-${f}`, SOURCE_FILES[f], canonical[f])}
      </div>`),
    `<div class="pg-panel" id="pg-panel-harness" role="tabpanel" hidden>
        <p class="muted">Не часть примера: диагностическая обвязка и модули fixture. Только чтение, в Run передаются байты, проверенные по SHA-256.</p>
        ${harness.map((h) => `<p class="pg-file">${escapeHtml(h.name)} · sha256 <code>${h.sha256}</code></p>
        <pre class="pg-code pg-readonly" data-harness="${escapeHtml(h.name)}">${escapeHtml(h.text)}</pre>`).join('\n        ')}
      </div>`,
  ].join('\n      ');

  const statements = scenario.theory.map((/** @type {Statement} */ s) => `<li class="kind-${s.kind}"><span class="kind">${KIND_LABEL[s.kind]}</span> ${inline(s.text)}</li>`).join('\n          ');
  const constructs = scenario.constructs.map((/** @type {{ code: string, text: string }} */ c) => `<dt><code>${escapeHtml(c.code)}</code></dt><dd>${inline(c.text)}</dd>`).join('\n          ');
  const tasks = scenario.tasks.map((/** @type {{ task: string, expect: string }} */ t) => `<li><p>${inline(t.task)}</p><p class="muted">Ожидаемо: ${inline(t.expect)}</p></li>`).join('\n          ');

  return layout({
    title: `${experiment.id} · ${scenario.title}`,
    stylesheets: ['/assets/playground/playground.css'],
    scripts: '<script type="module" src="/assets/playground/shell.js"></script>\n',
    bodyAttrs: ' class="playground" data-mode="research"',
    body: `<header class="pg-header">
  <p class="muted"><a href="/">Datastar Lab</a> / <a href="/experiments/${experiment.key}">${experiment.id}</a> / ${escapeHtml(scenario.id.toUpperCase())}</p>
  <h1>${escapeHtml(scenario.id.toUpperCase())} · ${escapeHtml(scenario.title)}</h1>
  <p class="pg-hypothesis"><strong>Гипотеза:</strong> ${inline(scenario.hypothesis)}</p>
  <div class="pg-modes" role="group" aria-label="Режим">
    <button type="button" data-mode-button="research" aria-pressed="true">Research Mode</button>
    <button type="button" data-mode-button="playground" aria-pressed="false">Playground Mode</button>
  </div>
  <p class="pg-mode-note research-only">Research Mode: неизменяемый канонический пример — тот же, что используют автоматические тесты и evidence.</p>
  <p class="pg-mode-note playground-only">Playground Mode: временная копия в памяти вкладки. Изменения не сохраняются в файлы, git или отчёты и не являются qualification evidence.</p>
</header>
<main class="pg-layout">
  <section class="pg-editor" aria-label="Исходный код">
    <div class="pg-tabs" role="tablist">${tabs}</div>
    ${panels}
    <div class="pg-toolbar">
      <button type="button" id="pg-run" data-requires-runtime disabled>Run</button>
      <button type="button" id="pg-stop" data-requires-runtime disabled>Stop</button>
      <button type="button" id="pg-reset" disabled>Reset to original</button>
      <button type="button" id="pg-copy">Copy</button>
      <span id="pg-copy-status" class="muted" aria-live="polite"></span>
    </div>
    <p class="pg-check">Состояние: <span id="pg-modified">оригинал (только чтение)</span></p>
    <p class="pg-check" id="pg-source-check" data-ok="pending">проверка исходников…</p>
    <p class="pg-check" id="pg-runtime-check" data-ok="pending">проверка runtime…</p>
  </section>
  <section class="pg-preview-wrap" aria-label="Preview">
    <p class="pg-runline">Run: <code id="pg-run-id">—</code> · <span id="pg-run-mode">—</span></p>
    <p class="pg-runline">Статус: <span id="pg-run-status" data-state="Not run">Not run</span> · Вердикт: <span id="pg-verdict" data-verdict="Not run">Not run</span></p>
    <div id="pg-preview" class="pg-preview"></div>
  </section>
  <section class="pg-diagnostics" aria-label="Диагностика">
    <h2>Диагностика</h2>
    <div class="pg-grid">
      <div><h3>Наблюдаемые значения</h3><dl id="pg-observed" class="pg-kv"></dl></div>
      <div><h3>Счётчики</h3><dl id="pg-counters" class="pg-kv"></dl></div>
      <div><h3>Ресурсы (owned)</h3><dl id="pg-resources" class="pg-kv"></dl></div>
    </div>
    <h3>Ошибки и CSP</h3><ol id="pg-errors" class="pg-list pg-errors"></ol>
    <h3>Lifecycle</h3><ol id="pg-lifecycle" class="pg-list"></ol>
    <h3>Журнал</h3><ol id="pg-log" class="pg-list"></ol>
    <p class="muted">Отклонённых сообщений фрейма: <span id="pg-rejected">0</span></p>
  </section>
  <article class="pg-docs">
    <h2>Теория</h2>
    <ul class="pg-statements">
          ${statements}
    </ul>
    <h2>Что делает каждая конструкция</h2>
    <dl class="pg-constructs">
          ${constructs}
    </dl>
    <h2>Ожидаемый результат</h2>
    <p>${inline(scenario.expectedText)}</p>
    <h2>Попробуй изменить</h2>
    <ol class="pg-tasks">
          ${tasks}
    </ol>
    <h2>Ограничения</h2>
    <ul>${scenario.limitations.map((/** @type {string} */ l) => `<li>${inline(l)}</li>`).join('')}</ul>
    <h2>Документация и pinned source</h2>
    <p class="muted">Live-документация может отличаться от v1.0.5; source — pinned commit <code>${escapeHtml(String(runtime.commit))}</code>.</p>
    <ul>${scenario.docs.map((/** @type {Link} */ d) => `<li>${externalLink(d)}</li>`).join('')}</ul>
    <ul>${scenario.sources.map((/** @type {Link} */ s) => `<li>${externalLink(s)}</li>`).join('')}</ul>
  </article>
</main>
<script type="application/json" id="pg-config">${configJson}</script>`,
  });
}

/**
 * @param {{ key: string, id: string, title: string }} experiment
 * @param {any[]} scenarios
 */
export function renderExperimentIndex(experiment, scenarios) {
  return layout({
    title: `${experiment.id} · ${experiment.title}`,
    body: `<header>
  <p class="muted"><a href="/">Datastar Lab</a> / ${experiment.id}</p>
  <h1>${experiment.id} · ${escapeHtml(experiment.title)}</h1>
  <p class="muted">Каждый сценарий: теория, настоящий код, Research Mode (канонический) и Playground Mode (редактируемая копия).</p>
</header>
<main>
  <ul class="experiments">
${scenarios.map((s) => `    <li class="experiment" data-scenario="${s.id}"><span class="experiment-id">${escapeHtml(s.id.toUpperCase())}</span>
      <a class="experiment-title" href="/experiments/${experiment.key}/${s.id}">${escapeHtml(s.title)}</a></li>`).join('\n')}
  </ul>
</main>`,
  });
}

/**
 * Документ preview-фрейма. Inline bootstrap разрешён CSP только по sha256 своего текста.
 *
 * @param {string} bootstrap
 */
export function renderFrame(bootstrap) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DS-LAB preview</title>
<script>${bootstrap}</script>
</head>
<body></body>
</html>
`;
}

/**
 * Загружает fixture и обвязку, возвращает дополнительные маршруты сервера.
 *
 * @param {{ version: string, sha256: string, commit: string }} runtime pinned bundle
 * @param {{ experimentsDir?: string }} [opts]
 * @returns {Promise<Map<string, Resource>>}
 */
export async function loadExperimentRoutes(runtime, opts = {}) {
  const experimentsDir = opts.experimentsDir ?? EXPERIMENTS_DIR;
  const html = 'text/html; charset=utf-8';
  const js = 'text/javascript; charset=utf-8';
  /** @type {Map<string, Resource>} */
  const routes = new Map();

  const read = (/** @type {string} */ file) => readFile(file);
  const shell = await read(path.join(PLAYGROUND_DIR, 'shell.js'));
  const probe = await read(path.join(PLAYGROUND_DIR, 'lab-probe.js'));
  const css = await read(path.join(PLAYGROUND_DIR, 'playground.css'));
  const bootstrapTemplate = (await read(path.join(PLAYGROUND_DIR, 'frame-bootstrap.js'))).toString('utf8');
  if (bootstrapTemplate.split('__BUNDLE_SHA256__').length !== 2) throw new Error('frame-bootstrap: ожидается один плейсхолдер __BUNDLE_SHA256__');
  const bootstrap = bootstrapTemplate.replace('__BUNDLE_SHA256__', runtime.sha256);

  routes.set('/assets/playground/shell.js', { contentType: js, body: shell });
  routes.set('/assets/playground/lab-probe.js', { contentType: js, body: probe });
  routes.set('/assets/playground/playground.css', { contentType: 'text/css; charset=utf-8', body: css });
  routes.set(FRAME_URL, { contentType: html, body: Buffer.from(renderFrame(bootstrap)), csp: cspPlaygroundFrame(`sha256-${sha256Base64(bootstrap)}`) });

  for (const experiment of IMPLEMENTED) {
    const dir = path.join(experimentsDir, experiment.dir);
    const { scenarios } = await import(pathToFileURL(path.join(dir, 'scenarios.mjs')).href);

    /** @type {{ name: string, url: string, sha256: string, text: string }[]} */
    const modules = [];
    for (const name of experiment.modules) {
      const body = await read(path.join(dir, 'modules', `${name}.js`));
      const url = `/experiments/${experiment.key}/modules/${name}.js`;
      routes.set(url, { contentType: js, body });
      modules.push({ name: `lab/${name}`, url, sha256: sha256(body), text: body.toString('utf8') });
    }
    const harness = [
      { name: 'lab (src/playground/lab-probe.js)', text: probe.toString('utf8'), sha256: sha256(probe) },
      ...modules.map((m) => ({ name: `${m.name} (experiments/${experiment.dir}/modules/${m.name.slice(4)}.js)`, text: m.text, sha256: m.sha256 })),
    ];
    const pageRuntime = {
      version: runtime.version,
      commit: runtime.commit,
      bundle: { url: '/vendor/datastar/datastar.js', sha256: runtime.sha256 },
      probe: { url: '/assets/playground/lab-probe.js', sha256: sha256(probe) },
      modules: modules.map(({ name, url, sha256: hash }) => ({ name, url, sha256: hash })),
    };

    for (const scenario of scenarios) {
      if (!/^e0[12]-\d{2}$/.test(scenario.id)) throw new Error(`недопустимый id сценария: ${scenario.id}`);
      /** @type {Record<string, string>} */
      const canonical = {};
      /** @type {Record<string, string>} */
      const hashes = {};
      for (const [kind, file] of Object.entries(SOURCE_FILES)) {
        let buf;
        try {
          buf = await read(path.join(dir, scenario.id, file));
        } catch (err) {
          if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT' && kind === 'css') continue;
          throw err;
        }
        canonical[kind] = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        hashes[kind] = sha256(buf);
      }
      routes.set(`/experiments/${experiment.key}/${scenario.id}`, {
        contentType: html,
        body: Buffer.from(renderScenarioPage({ experiment, scenario, canonical, hashes, runtime: pageRuntime, harness })),
        csp: CSP_PLAYGROUND_SHELL,
      });
    }
    for (const extra of experiment.extra ?? []) {
      const contentType = extra.file.endsWith('.html') ? html : js;
      routes.set(extra.path, { contentType, body: await read(path.join(dir, extra.file)), ...(extra.csp ? { csp: extra.csp } : {}) });
    }
    routes.set(`/experiments/${experiment.key}`, { contentType: html, body: Buffer.from(renderExperimentIndex(experiment, scenarios)), csp: CSP_STRICT });
  }
  return routes;
}
