// HTML-страницы стенда. Только статическая разметка и синтетические данные.

/**
 * Эксперименты DS-LAB-01. E01/E02 реализованы в DS-LAB-01.4 и ожидают независимого review;
 * E03–E05 не реализованы. href — только для реализованных.
 */
export const EXPERIMENTS = Object.freeze([
  { id: 'E01', title: 'Локальная реактивность: signals, computed, effects, batching', status: 'implemented', href: '/experiments/e01' },
  { id: 'E02', title: 'Lifecycle: mount/unmount, cleanup, listeners', status: 'implemented', href: '/experiments/e02' },
  { id: 'E03', title: 'Morph и DOM ownership', status: 'pending' },
  { id: 'E04', title: 'HTTP / SSE transport', status: 'pending' },
  { id: 'E05', title: 'CSP, nonce, Trusted Types', status: 'pending' },
]);

export const STATUS_LABEL = Object.freeze({ implemented: 'Implemented / awaiting review', pending: 'Not implemented' });

/**
 * @param {string} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

/**
 * @param {{ title: string, body: string, scripts?: string, stylesheets?: string[], bodyAttrs?: string }} parts
 * @returns {string}
 */
export function layout({ title, body, scripts = '', stylesheets = [], bodyAttrs = '' }) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/assets/lab.css">
${stylesheets.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">\n`).join('')}${scripts}</head>
<body${bodyAttrs}>
${body}
</body>
</html>
`;
}

/**
 * @param {{ version: string, sha256: string }} runtime
 * @returns {string}
 */
export function renderIndex(runtime) {
  const rows = EXPERIMENTS.map((e) => `      <li class="experiment" data-experiment="${e.id}">
        <span class="experiment-id">${e.id}</span>
        ${e.href ? `<a class="experiment-title" href="${e.href}">${escapeHtml(e.title)}</a>` : `<span class="experiment-title">${escapeHtml(e.title)}</span>`}
        <span class="status status-${e.status}">${STATUS_LABEL[e.status]}</span>
      </li>`).join('\n');

  return layout({
    title: 'Datastar Lab',
    body: `<header>
  <h1>Datastar Lab</h1>
  <p class="runtime">Исследуемый runtime: <strong id="runtime-version">Datastar Free v${escapeHtml(runtime.version)}</strong>
    <br><span class="muted">bundle sha256: <code id="runtime-sha">${escapeHtml(runtime.sha256)}</code></span></p>
  <p class="muted">Локальный стенд DS-LAB (bootstrap DS-LAB-01.3, эксперименты DS-LAB-01.4). Только синтетические данные. Не production.</p>
</header>
<main>
  <section>
    <h2>Эксперименты</h2>
    <p class="muted">Метрики на странице не показываются: результаты измерений — только в evidence отчёта. Каждый эксперимент открывается в Interactive Learning Playground.</p>
    <ul class="experiments">
${rows}
    </ul>
  </section>
  <section>
    <h2>Служебное</h2>
    <ul>
      <li><a href="/smoke">Smoke: локальный счётчик на Datastar</a></li>
      <li><a href="/healthz">/healthz</a></li>
    </ul>
  </section>
</main>`,
  });
}

/**
 * Smoke-страница: счётчик на настоящих data-signals / data-on / data-text.
 * Начальный текст вывода намеренно не «0»: значение «0» появляется только
 * после инициализации Datastar, иначе тест не отличил бы рабочий runtime от сломанного.
 *
 * @param {{ version: string }} runtime
 * @returns {string}
 */
export function renderSmoke(runtime) {
  return layout({
    title: 'Datastar Lab · Smoke',
    scripts: '<script type="module" src="/vendor/datastar/datastar.js"></script>\n',
    body: `<header>
  <h1>Smoke</h1>
  <p class="muted">Datastar Free v${escapeHtml(runtime.version)} · <a href="/">← индекс</a></p>
  <p class="muted">CSP этой страницы временно разрешает <code>'unsafe-eval'</code>: Datastar без nonce компилирует выражения через <code>Function</code>. Проверка nonce-режима — E05.</p>
</header>
<main>
  <section class="counter" data-signals="{count: 0}">
    <output id="count" data-text="$count">not initialized</output>
    <div class="buttons">
      <button type="button" id="dec" data-on:click="$count--">−1</button>
      <button type="button" id="inc" data-on:click="$count++">+1</button>
    </div>
  </section>
</main>`,
  });
}
