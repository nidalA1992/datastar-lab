// Диагностическая обвязка Playground (DS-LAB-01.4). Импортируется примерами как `import { lab } from 'lab'`.
// Это не часть Datastar: модуль только отправляет оболочке явные наблюдения примера (примитивы и плоские
// объекты из примитивов). Он не читает внутренние структуры Datastar и не подменяет его реактивность.
const params = new URLSearchParams(location.search);
const session = params.get('session') ?? '';
const runId = params.get('run') ?? '';

/** @param {string} type @param {Record<string, unknown>} data */
function post(type, data) {
  try {
    parent.postMessage({ channel: 'ds-lab', v: 1, session, runId, type, ...data }, '*');
  } catch {
    // фрейм уже отсоединён
  }
}

/** @param {unknown} value */
function primitive(value) {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

/** @param {unknown} value */
function plain(value) {
  if (primitive(value)) return value;
  if (value === undefined) return null;
  if (typeof value === 'object' && !Array.isArray(value)) {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 20)) out[k] = primitive(v) ? v : String(v);
    return out;
  }
  return String(value);
}

/** @type {Map<string, number>} */
const counters = new Map();

export const lab = Object.freeze({
  /** Текстовая запись в журнал оболочки. @param {...unknown} parts */
  log(...parts) {
    post('log', { text: parts.map(String).join(' ').slice(0, 500) });
  },
  /** Именованное наблюдаемое значение. @param {string} name @param {unknown} value */
  observe(name, value) {
    post('observe', { name: String(name).slice(0, 64), value: plain(value) });
  },
  /** Счётчик вызовов (например, запусков effect). @param {string} name @param {number} [delta] */
  count(name, delta = 1) {
    const key = String(name).slice(0, 64);
    const value = (counters.get(key) ?? 0) + delta;
    counters.set(key, value);
    post('count', { name: key, value });
    return value;
  },
  /** Событие lifecycle (apply/cleanup и т. п.). @param {string} event @param {string} id @param {string} [detail] */
  lifecycle(event, id, detail = '') {
    post('lifecycle', { event: String(event).slice(0, 32), id: String(id).slice(0, 64), detail: String(detail).slice(0, 200) });
  },
  /** Снимок собственных ресурсов probe. @param {Record<string, number>} active */
  resources(active) {
    /** @type {Record<string, number>} */
    const out = {};
    for (const [k, v] of Object.entries(active).slice(0, 20)) out[k] = Number(v) || 0;
    post('resources', { active: out });
  },
});
