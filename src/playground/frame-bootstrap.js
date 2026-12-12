// Trusted bootstrap sandboxed preview-frame (DS-LAB-01.4, P00). Встраивается сервером inline в
// /experiments/playground/frame; CSP фрейма разрешает только этот скрипт по sha256-хешу, blob: и 'unsafe-eval'
// (Datastar expression mode). Фрейм открывается с sandbox="allow-scripts" без allow-same-origin: opaque origin,
// нет доступа к DOM/storage оболочки. Это не абсолютный sandbox: см. docs/INTERACTIVE-LEARNING-PLAYGROUND.md.
//
// Протокол: фрейм → parent: {channel:'ds-lab', v:1, session, runId, type, ...}; parent → фрейм: один 'run'.
// Единственный плейсхолдер SHA-256 bundle (константа ниже) подставляется сервером из vendor manifest до вычисления CSP-хеша.
(() => {
  'use strict';
  const EXPECTED_BUNDLE_SHA256 = '__BUNDLE_SHA256__';
  const MAX_SOURCE_CHARS = 65536;
  const MAX_BUNDLE_CHARS = 262144;
  const MAX_TEXT = 500;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  const params = new URLSearchParams(location.search);
  const session = params.get('session') ?? '';
  const runId = params.get('run') ?? '';
  if (!UUID.test(session) || !UUID.test(runId)) return;

  const text = (value) => String(value).slice(0, MAX_TEXT);
  const post = (type, data = {}) => {
    try {
      parent.postMessage({ channel: 'ds-lab', v: 1, session, runId, type, ...data }, '*');
    } catch {
      // parent недоступен — фрейм удалён оболочкой
    }
  };

  // blob URL → логическое имя файла: ошибки показываются как example.js:12, а не blob:null/<uuid>.
  /** @type {Map<string, string>} */
  const files = new Map();
  const where = (file, line, column) => ({
    file: file ? (files.get(file) ?? 'другой источник') : '',
    line: Number(line) || 0,
    column: Number(column) || 0,
  });

  addEventListener('error', (e) => {
    const message = e.error instanceof Error ? `${e.error.name}: ${e.error.message}` : (e.message || 'error');
    post('error', { kind: 'error', message: text(message), ...where(e.filename, e.lineno, e.colno) });
  });
  addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    post('error', { kind: 'unhandledrejection', message: text(r instanceof Error ? `${r.name}: ${r.message}` : r), ...where('', 0, 0) });
  });
  addEventListener('securitypolicyviolation', (e) => {
    post('csp', { directive: text(e.effectiveDirective), blocked: text(e.blockedURI), ...where(e.sourceFile, e.lineNumber, e.columnNumber) });
  });
  for (const level of /** @type {const} */ (['error', 'warn'])) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      post('console', { level, message: text(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join(' ')) });
      original(...args);
    };
  }

  // Defense in depth, не гарантия: WebRTC не покрывается CSP connect-src.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCSessionDescription']) {
    try {
      delete window[name];
    } catch {
      // неудаляемое свойство — ограничение задокументировано
    }
  }

  const sha256Hex = async (value) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  };

  const blobUrl = (source, name) => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    files.set(url, name);
    return url;
  };

  // Минимальный allowlisted loader: статические спецификаторы заменяются blob URL проверенных модулей.
  // Распознаются только операторы import/export в начале строки (комментарии не затрагиваются):
  // `import … from 'x'`, `import 'x'`, `export … from 'x'`. Любой другой спецификатор — ошибка до выполнения.
  // Это текстовый loader, а не парсер JS; динамический import(url) ограничивает CSP фрейма.
  const rewrite = (source, name, specifiers) => source.replace(
    /^([ \t]*(?:import[^'";]*?\bfrom\s*|import\s*|export[^'";]*?\bfrom\s*))(['"])([^'"\n]+)\2/gm,
    (match, keyword, quote, spec) => {
      const url = specifiers.get(spec);
      if (!url) throw new Error(`${name}: импорт «${spec}» запрещён; доступны: ${[...specifiers.keys()].join(', ')}`);
      return `${keyword}${quote}${url}${quote}`;
    },
  );

  const isRunMessage = (m) => m && typeof m === 'object'
    && m.channel === 'ds-lab' && m.v === 1 && m.type === 'run' && m.session === session && m.runId === runId
    && typeof m.bundle === 'string' && m.bundle.length <= MAX_BUNDLE_CHARS
    && typeof m.probe === 'string' && m.probe.length <= MAX_SOURCE_CHARS
    && ['html', 'js', 'css'].every((k) => typeof m[k] === 'string' && m[k].length <= MAX_SOURCE_CHARS)
    && Array.isArray(m.modules) && m.modules.length <= 8
    && m.modules.every((x) => Array.isArray(x) && x.length === 2 && /^lab\/[a-z0-9-]{1,40}$/.test(x[0])
      && typeof x[1] === 'string' && x[1].length <= MAX_SOURCE_CHARS);

  // Модуль примера подключается <script type="module">, а не import(): тогда синтаксические ошибки
  // приходят в window 'error' с файлом и строкой.
  const runModuleScript = (url) => new Promise((resolve) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = url;
    script.addEventListener('load', () => resolve(true), { once: true });
    script.addEventListener('error', () => resolve(false), { once: true });
    document.head.append(script);
  });

  const withTimeout = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve('timeout'), ms))]);

  const run = async (m) => {
    const actual = await sha256Hex(m.bundle);
    if (actual !== EXPECTED_BUNDLE_SHA256) {
      post('status', { state: 'blocked', reason: text(`bundle sha256 ${actual} не совпадает с pinned ${EXPECTED_BUNDLE_SHA256}`) });
      return;
    }
    /** @type {Map<string, string>} */
    const specifiers = new Map();
    specifiers.set('datastar', blobUrl(m.bundle, 'datastar.js (pinned v1.0.5)'));
    specifiers.set('lab', blobUrl(rewrite(m.probe, 'lab-probe.js', specifiers), 'lab-probe.js'));
    for (const [name, source] of m.modules) {
      specifiers.set(name, blobUrl(rewrite(source, `${name}.js`, specifiers), `${name}.js`));
    }
    const exampleUrl = m.js.trim() ? blobUrl(rewrite(m.js, 'example.js', specifiers), 'example.js') : '';

    const style = document.createElement('style');
    style.textContent = m.css;
    document.head.append(style);
    // Разметка пользователя попадает только в DOM этого фрейма; <script> внутри innerHTML не исполняется.
    document.body.innerHTML = m.html;

    const ready = new Promise((resolve) => document.addEventListener('datastar-ready', () => resolve('ready'), { once: true }));
    await import(/** @type {string} */ (specifiers.get('datastar')));
    if (await withTimeout(ready, 3000) === 'timeout') {
      post('status', { state: 'error', reason: 'Datastar не инициализировался за 3 с' });
      return;
    }
    post('status', { state: 'datastar-ready' });
    if (exampleUrl && !(await runModuleScript(exampleUrl))) {
      post('status', { state: 'error', reason: 'example.js не загрузился' });
      return;
    }
    post('status', { state: 'running' });
  };

  let started = false;
  addEventListener('message', (event) => {
    if (event.source !== parent || started || !isRunMessage(event.data)) return;
    started = true;
    run(event.data).catch((err) => {
      post('error', { kind: 'bootstrap', message: text(err instanceof Error ? err.message : err), ...where('', 0, 0) });
      post('status', { state: 'error', reason: 'ошибка загрузки' });
    });
  });
  post('ready');
})();
