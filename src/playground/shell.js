// Оболочка Interactive Learning Playground (DS-LAB-01.4, P00). Страница со строгой CSP: script-src 'self',
// без eval. Оболочка не исполняет код пользователя: она проверяет pinned bundle и обвязку по SHA-256,
// создаёт новый sandboxed iframe на каждый Run и передаёт ему исходники одним сообщением.
// Сообщения фрейма принимаются только от текущего iframe, с текущими session/runId и по строгой схеме;
// оболочка лишь отображает их как текст и никогда не выполняет по ним операций.

const config = JSON.parse(/** @type {HTMLElement} */ (document.getElementById('pg-config')).textContent ?? '{}');

const LIMITS = Object.freeze({ sourceChars: 65536, messagesPerRun: 2000, logEntries: 300, errorEntries: 50, lifecycleEntries: 200, text: 500, readyMs: 5000 });
const FILES = /** @type {const} */ (['html', 'js', 'css']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sessionId = crypto.randomUUID();

const state = {
  mode: /** @type {'research' | 'playground'} */ ('research'),
  /** @type {Record<string, string>} */
  edits: { ...config.canonical },
  /** @type {HTMLIFrameElement | null} */
  frame: null,
  runId: '',
  runMode: '',
  messages: 0,
  rejected: 0,
  truncated: false,
  /** @type {{ bundle: string, probe: string, modules: [string, string][] } | null} */
  runtime: null,
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  readyTimer: undefined,
  /** @type {Record<string, string> | null} */
  pendingSources: null,
};

const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const textareas = Object.fromEntries(FILES.map((f) => [f, /** @type {HTMLTextAreaElement | null} */ (document.getElementById(`pg-src-${f}`))]));

/** @param {ArrayBuffer | Uint8Array} bytes */
async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** @param {string} value */
const sha256Text = (value) => sha256Hex(new TextEncoder().encode(value));

/** Загрузка с того же origin и сверка SHA-256 по байтам ответа. @param {string} url @param {string} expected */
async function loadVerified(url, expected) {
  const res = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'error' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bytes = await res.arrayBuffer();
  const actual = await sha256Hex(bytes);
  if (actual !== expected) throw new Error(`${url}: sha256 ${actual} ≠ ожидаемого ${expected}`);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function setStatus(/** @type {string} */ value, /** @type {string} */ detail = '') {
  const node = el('pg-run-status');
  node.dataset.state = value;
  node.textContent = detail ? `${value}: ${detail}` : value;
}

function setVerdict(/** @type {string} */ value) {
  const node = el('pg-verdict');
  node.dataset.verdict = value;
  node.textContent = value;
}

/** @param {HTMLElement} list @param {string} line @param {number} max */
function appendLine(list, line, max) {
  const item = document.createElement('li');
  item.textContent = line.slice(0, LIMITS.text);
  list.append(item);
  while (list.children.length > max) list.firstElementChild?.remove();
}

function clearDiagnostics() {
  for (const id of ['pg-observed', 'pg-counters', 'pg-resources']) el(id).replaceChildren();
  for (const id of ['pg-log', 'pg-errors', 'pg-lifecycle']) el(id).replaceChildren();
  state.messages = 0;
  state.truncated = false;
  setVerdict('Not run');
}

/** Строка name → value в таблице (dl), без HTML. @param {string} listId @param {string} name @param {string} value */
function upsertRow(listId, name, value) {
  const list = el(listId);
  let row = /** @type {HTMLElement | null} */ (list.querySelector(`[data-name="${CSS.escape(name)}"]`));
  if (!row) {
    row = document.createElement('div');
    row.dataset.name = name;
    const dt = document.createElement('dt');
    dt.textContent = name;
    row.append(dt, document.createElement('dd'));
    list.append(row);
  }
  /** @type {HTMLElement} */ (row.querySelector('dd')).textContent = value;
}

// ---------- Схема сообщений фрейма ----------

const isText = (/** @type {unknown} */ v, max = LIMITS.text) => typeof v === 'string' && v.length <= max;
const isPrimitive = (/** @type {unknown} */ v) => v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || isText(v);
const isFlat = (/** @type {unknown} */ v) => isPrimitive(v) || (typeof v === 'object' && v !== null && !Array.isArray(v)
  && Object.keys(v).length <= 20 && Object.entries(v).every(([k, x]) => isText(k, 64) && isPrimitive(x)));
const isPosition = (/** @type {any} */ m) => isText(m.file, 120) && Number.isInteger(m.line) && Number.isInteger(m.column);

/** @type {Record<string, { keys: string[], valid: (m: any) => boolean }>} */
const SCHEMA = {
  ready: { keys: [], valid: () => true },
  status: { keys: ['state', 'reason'], valid: (m) => ['datastar-ready', 'running', 'blocked', 'error'].includes(m.state) && (m.reason === undefined || isText(m.reason)) },
  log: { keys: ['text'], valid: (m) => isText(m.text) },
  observe: { keys: ['name', 'value'], valid: (m) => isText(m.name, 64) && isFlat(m.value) },
  count: { keys: ['name', 'value'], valid: (m) => isText(m.name, 64) && Number.isFinite(m.value) },
  lifecycle: { keys: ['event', 'id', 'detail'], valid: (m) => isText(m.event, 32) && isText(m.id, 64) && isText(m.detail, 200) },
  resources: { keys: ['active'], valid: (m) => typeof m.active === 'object' && m.active !== null && !Array.isArray(m.active)
    && Object.keys(m.active).length <= 20 && Object.entries(m.active).every(([k, v]) => isText(k, 64) && Number.isFinite(v)) },
  error: { keys: ['kind', 'message', 'file', 'line', 'column'], valid: (m) => isText(m.kind, 32) && isText(m.message) && isPosition(m) },
  console: { keys: ['level', 'message'], valid: (m) => ['error', 'warn'].includes(m.level) && isText(m.message) },
  csp: { keys: ['directive', 'blocked', 'file', 'line', 'column'], valid: (m) => isText(m.directive, 64) && isText(m.blocked) && isPosition(m) },
};
const ENVELOPE = ['channel', 'v', 'session', 'runId', 'type'];

/** @param {unknown} data @returns {string | null} причина отказа или null */
function validateMessage(data) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return 'не объект';
  const m = /** @type {Record<string, unknown>} */ (data);
  if (m.channel !== 'ds-lab' || m.v !== 1) return 'чужой канал';
  if (typeof m.type !== 'string' || !Object.hasOwn(SCHEMA, m.type)) return 'неизвестный тип';
  const spec = SCHEMA[m.type];
  const allowed = new Set([...ENVELOPE, ...spec.keys]);
  if (Object.keys(m).some((k) => !allowed.has(k))) return 'лишние поля';
  if (!isText(m.session, 36) || !UUID.test(/** @type {string} */ (m.session))) return 'session';
  if (!isText(m.runId, 36) || !UUID.test(/** @type {string} */ (m.runId))) return 'runId';
  if (!spec.valid(m)) return 'схема';
  return null;
}

function reject(/** @type {string} */ reason) {
  state.rejected += 1;
  el('pg-rejected').textContent = String(state.rejected);
  el('pg-rejected').dataset.lastReason = reason;
}

window.addEventListener('message', (event) => {
  // event.origin фрейма — "null" (opaque); это не удостоверение. Доверие — только к текущему iframe.
  if (!state.frame || event.source !== state.frame.contentWindow) return reject('source');
  const problem = validateMessage(event.data);
  if (problem) return reject(problem);
  const m = event.data;
  if (m.session !== sessionId || m.runId !== state.runId) return reject('устаревший run');
  state.messages += 1;
  if (state.messages > LIMITS.messagesPerRun) {
    if (!state.truncated) {
      state.truncated = true;
      appendLine(el('pg-log'), `… журнал ограничен ${LIMITS.messagesPerRun} сообщениями, остальные отброшены`, LIMITS.logEntries);
    }
    return;
  }
  handle(m);
});

/** @param {any} m */
function handle(m) {
  switch (m.type) {
    case 'ready':
      clearTimeout(state.readyTimer);
      sendRun();
      break;
    case 'status':
      if (m.state === 'blocked') setVerdict('BLOCKED');
      setStatus(m.state, m.reason ?? '');
      break;
    case 'log':
      appendLine(el('pg-log'), m.text, LIMITS.logEntries);
      break;
    case 'observe':
      upsertRow('pg-observed', m.name, JSON.stringify(m.value));
      if (m.name === 'result') judge(m.value);
      break;
    case 'count':
      upsertRow('pg-counters', m.name, String(m.value));
      break;
    case 'lifecycle':
      appendLine(el('pg-lifecycle'), `${m.event} ${m.id}${m.detail ? ` — ${m.detail}` : ''}`, LIMITS.lifecycleEntries);
      break;
    case 'resources':
      for (const [k, v] of Object.entries(m.active)) upsertRow('pg-resources', k, String(v));
      break;
    case 'error':
      appendLine(el('pg-errors'), `${m.file ? `${m.file}:${m.line}:${m.column} ` : ''}${m.kind}: ${m.message}`, LIMITS.errorEntries);
      break;
    case 'console':
      appendLine(el('pg-errors'), `console.${m.level}: ${m.message}`, LIMITS.errorEntries);
      break;
    case 'csp':
      appendLine(el('pg-errors'), `CSP заблокировала ${m.blocked || '(inline)'} [${m.directive}]${m.file ? ` ${m.file}:${m.line}` : ''}`, LIMITS.errorEntries);
      break;
    default:
      break;
  }
}

/** Сравнение итогового наблюдения с каноническим ожиданием (только для отображения; тесты имеют свой oracle). */
function judge(/** @type {unknown} */ value) {
  if (!config.expectedResult) return;
  const same = canonicalJson(value) === canonicalJson(config.expectedResult);
  if (state.runMode === 'research') setVerdict(same ? 'PASS' : 'FAIL');
  else setVerdict(same ? 'Совпадает с каноническим ожиданием (playground, не qualification)' : 'Отличается от канонического ожидания (playground)');
}

/** @param {unknown} value @returns {string} */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(/** @type {any} */ (value)[k])}`).join(',')}}`;
}

// ---------- Run / Reset ----------

function destroyFrame() {
  clearTimeout(state.readyTimer);
  if (state.frame) {
    state.frame.src = 'about:blank';
    state.frame.remove();
  }
  state.frame = null;
  state.runId = '';
}

function currentSources() {
  return state.mode === 'research' ? { ...config.canonical } : { ...state.edits };
}

function run() {
  if (!state.runtime) return;
  const sources = currentSources();
  for (const f of FILES) {
    if ((sources[f] ?? '').length > LIMITS.sourceChars) {
      setStatus('error', `${f}: больше ${LIMITS.sourceChars} символов`);
      return;
    }
  }
  destroyFrame();
  clearDiagnostics();
  state.runId = crypto.randomUUID();
  state.runMode = state.mode;
  el('pg-run-id').textContent = state.runId;
  el('pg-run-mode').textContent = state.mode === 'research' ? 'Research Mode — канонический fixture' : 'Playground Mode — изменённая копия, не qualification';
  const frame = document.createElement('iframe');
  frame.id = 'pg-frame';
  frame.title = 'Preview (sandbox)';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'; usb 'none'; serial 'none'; bluetooth 'none'; payment 'none'");
  frame.dataset.runId = state.runId;
  frame.src = `${config.frameUrl}?session=${sessionId}&run=${state.runId}`;
  state.frame = frame;
  el('pg-preview').replaceChildren(frame);
  setStatus('starting');
  state.readyTimer = setTimeout(() => setStatus('error', `фрейм не ответил за ${LIMITS.readyMs} мс`), LIMITS.readyMs);
  state.pendingSources = sources;
}

function sendRun() {
  if (!state.frame?.contentWindow || !state.runtime) return;
  const sources = /** @type {Record<string, string>} */ (state.pendingSources);
  state.frame.contentWindow.postMessage({
    channel: 'ds-lab', v: 1, type: 'run', session: sessionId, runId: state.runId,
    bundle: state.runtime.bundle, probe: state.runtime.probe, modules: state.runtime.modules,
    html: sources.html ?? '', js: sources.js ?? '', css: sources.css ?? '',
  }, '*'); // opaque origin фрейма нельзя адресовать иначе; данные — публичный bundle и код самого пользователя
  setStatus('loading');
}

function stop() {
  destroyFrame();
  clearDiagnostics();
  el('pg-preview').replaceChildren();
  el('pg-run-id').textContent = '—';
  el('pg-run-mode').textContent = '—';
  setStatus('Not run');
}

function resetToOriginal() {
  state.edits = { ...config.canonical };
  for (const f of FILES) if (textareas[f]) /** @type {HTMLTextAreaElement} */ (textareas[f]).value = config.canonical[f];
  updateModified();
  stop();
}

function updateModified() {
  let any = false;
  for (const f of FILES) {
    const tab = document.querySelector(`[data-tab="${f}"]`);
    if (!tab) continue;
    const modified = state.edits[f] !== config.canonical[f];
    any ||= modified;
    tab.toggleAttribute('data-modified', modified);
  }
  el('pg-modified').textContent = state.mode === 'research' ? 'оригинал (только чтение)' : (any ? 'изменено — Run покажет изменённую копию' : 'совпадает с оригиналом');
  el('pg-modified').dataset.modified = String(any && state.mode === 'playground');
}

function setMode(/** @type {'research' | 'playground'} */ mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  for (const btn of document.querySelectorAll('[data-mode-button]')) {
    btn.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (btn).dataset.modeButton === mode));
  }
  for (const f of FILES) {
    const ta = textareas[f];
    if (!ta) continue;
    ta.readOnly = mode === 'research';
    ta.value = mode === 'research' ? config.canonical[f] : state.edits[f];
  }
  el('pg-reset').toggleAttribute('disabled', mode === 'research');
  updateModified();
  stop();
}

function selectTab(/** @type {string} */ name) {
  for (const tab of document.querySelectorAll('[data-tab]')) {
    const active = /** @type {HTMLElement} */ (tab).dataset.tab === name;
    tab.setAttribute('aria-selected', String(active));
    const panel = document.getElementById(`pg-panel-${/** @type {HTMLElement} */ (tab).dataset.tab}`);
    if (panel) panel.hidden = !active;
  }
}

async function copyCurrent() {
  const active = /** @type {HTMLElement | null} */ (document.querySelector('[data-tab][aria-selected="true"]'));
  const panel = active ? document.getElementById(`pg-panel-${active.dataset.tab}`) : null;
  const area = /** @type {HTMLTextAreaElement | null} */ (panel?.querySelector('textarea') ?? null);
  if (!area) return;
  try {
    await navigator.clipboard.writeText(area.value);
    el('pg-copy-status').textContent = 'скопировано';
  } catch {
    area.select();
    el('pg-copy-status').textContent = 'буфер обмена недоступен — текст выделен, скопируйте вручную';
  }
}

// ---------- Инициализация ----------

async function init() {
  // No drift: текст в редакторе и canonical-копия обязаны совпадать с SHA-256 файла fixture, вычисленным сервером.
  const checks = [];
  for (const f of FILES) {
    if (config.canonical[f] === undefined) continue;
    const ok = (await sha256Text(config.canonical[f])) === config.hashes[f]
      && (!textareas[f] || /** @type {HTMLTextAreaElement} */ (textareas[f]).value === config.canonical[f]);
    checks.push([f, ok]);
  }
  const drift = checks.filter(([, ok]) => !ok).map(([f]) => f);
  el('pg-source-check').dataset.ok = String(drift.length === 0);
  el('pg-source-check').textContent = drift.length === 0
    ? `исходники совпадают с fixture (sha256 проверен: ${checks.map(([f]) => f).join(', ')})`
    : `РАСХОЖДЕНИЕ исходников с fixture: ${drift.join(', ')}`;

  try {
    const [bundle, probe, ...modules] = await Promise.all([
      loadVerified(config.runtime.bundle.url, config.runtime.bundle.sha256),
      loadVerified(config.runtime.probe.url, config.runtime.probe.sha256),
      ...config.runtime.modules.map((/** @type {{ url: string, sha256: string }} */ m) => loadVerified(m.url, m.sha256)),
    ]);
    if (drift.length) throw new Error('исходники не совпадают с fixture');
    state.runtime = {
      bundle,
      probe,
      modules: config.runtime.modules.map((/** @type {{ name: string }} */ m, /** @type {number} */ i) => [m.name, modules[i]]),
    };
    el('pg-runtime-check').dataset.ok = 'true';
    el('pg-runtime-check').textContent = `pinned Datastar v${config.runtime.version} проверен (sha256 ${config.runtime.bundle.sha256.slice(0, 12)}…), обвязка проверена`;
    for (const btn of document.querySelectorAll('[data-requires-runtime]')) btn.removeAttribute('disabled');
  } catch (err) {
    el('pg-runtime-check').dataset.ok = 'false';
    el('pg-runtime-check').textContent = `BLOCKED: ${err instanceof Error ? err.message : err}`;
    setVerdict('BLOCKED');
    return;
  }

  for (const f of FILES) {
    textareas[f]?.addEventListener('input', () => {
      if (state.mode !== 'playground') return;
      state.edits[f] = /** @type {HTMLTextAreaElement} */ (textareas[f]).value;
      updateModified();
    });
  }
  for (const tab of document.querySelectorAll('[data-tab]')) {
    tab.addEventListener('click', () => selectTab(/** @type {string} */ (/** @type {HTMLElement} */ (tab).dataset.tab)));
  }
  for (const btn of document.querySelectorAll('[data-mode-button]')) {
    btn.addEventListener('click', () => setMode(/** @type {any} */ (/** @type {HTMLElement} */ (btn).dataset.modeButton)));
  }
  el('pg-run').addEventListener('click', run);
  el('pg-stop').addEventListener('click', stop);
  el('pg-reset').addEventListener('click', resetToOriginal);
  el('pg-copy').addEventListener('click', copyCurrent);
  setMode('research');
  document.body.dataset.ready = 'true';
}

init();
