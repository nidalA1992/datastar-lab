// Маршрутизация стенда: точные совпадения путей, без обращения к файловой системе на запрос.
// Все ассеты загружаются в память при старте, поэтому path traversal невозможен по построению;
// дополнительная валидация URL отсекает подозрительные запросы до маршрутизации.
import { renderIndex, renderSmoke } from './pages.mjs';

export const MAX_URL_LENGTH = 2048;

const COMMON_HEADERS = Object.freeze({
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
});

/** Строгая CSP для страниц без скриптов. */
export const CSP_STRICT = "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * Временная CSP только для /smoke: Datastar без nonce компилирует выражения через Function,
 * поэтому нужен 'unsafe-eval'. Это не заявление о CSP security readiness; nonce-режим — E05.
 */
export const CSP_SMOKE_TEMPORARY = "default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * CSP оболочки Interactive Learning Playground (DS-LAB-01.4): скрипты только с own origin и без eval;
 * fetch только к own origin (pinned bundle и обвязка для проверки SHA-256); frame-src только own origin
 * (preview-фрейм, в том числе его последующие навигации).
 */
export const CSP_PLAYGROUND_SHELL = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * CSP canonical heap harness E02-08: только own-origin модули, без eval (используется лишь data-probe,
 * выражения Datastar не компилируются), без сети.
 */
export const CSP_HEAP_HARNESS = "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * CSP sandboxed preview-фрейма. Inline bootstrap — только по хешу; blob: — модули, созданные bootstrap
 * из проверенных байтов; 'unsafe-eval' — default expression mode Datastar (Function). style-src
 * 'unsafe-inline' — CSS примера во фрейме. Сеть, вложенные фреймы, workers, формы и base запрещены.
 * Директива sandbox дублирует атрибут iframe: документ остаётся в opaque origin, даже если открыт напрямую.
 *
 * @param {string} scriptHash Например, sha256-<base64>.
 */
export function cspPlaygroundFrame(scriptHash) {
  if (!/^sha256-[A-Za-z0-9+/]{43}=$/.test(scriptHash)) throw new Error(`некорректный хеш скрипта: ${scriptHash}`);
  return `default-src 'none'; script-src '${scriptHash}' blob: 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; manifest-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts`;
}

/**
 * @typedef {object} Resource
 * @property {string} contentType
 * @property {Buffer} body
 * @property {string} [csp]
 */

/**
 * @typedef {object} HandlerOptions
 * @property {{ version: string }} manifest
 * @property {Buffer} bundle Проверенный datastar.js.
 * @property {string} bundleSha256
 * @property {Buffer} css
 * @property {() => Set<string>} allowedHosts Допустимые значения заголовка Host (защита от DNS rebinding).
 * @property {Map<string, Resource>} [extraRoutes] Маршруты экспериментов (src/experiments.mjs); не перекрывают базовые.
 */

/**
 * @param {HandlerOptions} opts
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void}
 */
export function createRequestHandler(opts) {
  const runtime = { version: opts.manifest.version, sha256: opts.bundleSha256 };
  const html = 'text/html; charset=utf-8';

  /** @type {Map<string, Resource>} Явный allowlist маршрутов. */
  const routes = new Map([
    ['/', { contentType: html, body: Buffer.from(renderIndex(runtime)), csp: CSP_STRICT }],
    ['/smoke', { contentType: html, body: Buffer.from(renderSmoke(runtime)), csp: CSP_SMOKE_TEMPORARY }],
    ['/healthz', {
      contentType: 'application/json; charset=utf-8',
      body: Buffer.from(JSON.stringify({ status: 'ok', datastar: { version: runtime.version, sha256: runtime.sha256 } })),
    }],
    ['/assets/lab.css', { contentType: 'text/css; charset=utf-8', body: opts.css }],
    ['/vendor/datastar/datastar.js', { contentType: 'text/javascript; charset=utf-8', body: opts.bundle }],
  ]);
  for (const [pathname, resource] of opts.extraRoutes ?? []) {
    if (routes.has(pathname) || !pathname.startsWith('/') || pathname.includes('//') || parsePathname(pathname) !== pathname) {
      throw new Error(`недопустимый или повторный маршрут: ${pathname}`);
    }
    routes.set(pathname, resource);
  }

  return function handle(req, res) {
    const rawUrl = req.url ?? '';

    if (rawUrl.length > MAX_URL_LENGTH) return sendText(res, 414, 'URI Too Long');

    const host = req.headers.host;
    if (!host || !opts.allowedHosts().has(host.toLowerCase())) return sendText(res, 421, 'Misdirected Request');

    const pathname = parsePathname(rawUrl);
    if (pathname === null) return sendText(res, 400, 'Bad Request');

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('allow', 'GET, HEAD');
      res.setHeader('connection', 'close');
      return sendText(res, 405, 'Method Not Allowed');
    }

    // Тело у GET/HEAD не принимается: закрываем соединение, не читая его.
    if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) > 0) {
      res.setHeader('connection', 'close');
      return sendText(res, 413, 'Request body not allowed');
    }

    const resource = routes.get(pathname);
    if (!resource) return sendText(res, 404, 'Not Found');

    res.writeHead(200, {
      ...COMMON_HEADERS,
      'content-type': resource.contentType,
      'content-length': resource.body.length,
      ...(resource.csp ? { 'content-security-policy': resource.csp } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : resource.body);
  };
}

/**
 * Возвращает путь запроса либо null для небезопасных/некорректных request-target.
 * Отклоняются: absolute-form и authority-form, «//», обратные слэши, управляющие символы,
 * сегменты «.»/«..» (включая percent-encoded), некорректное percent-кодирование.
 *
 * @param {string} rawUrl
 * @returns {string | null}
 */
export function parsePathname(rawUrl) {
  if (!rawUrl.startsWith('/') || rawUrl.startsWith('//')) return null;
  const q = rawUrl.search(/[?#]/);
  const rawPath = q === -1 ? rawUrl : rawUrl.slice(0, q);

  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  // Повторное кодирование (%252e) после одного декодирования оставляет '%': такие пути не нужны стенду.
  if (/[\\%\u0000-\u001f\u007f]/.test(decoded)) return null;
  if (decoded.split('/').some((seg) => seg === '.' || seg === '..')) return null;
  return decoded;
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {string} text
 */
function sendText(res, status, text) {
  const body = Buffer.from(`${status} ${text}\n`);
  res.writeHead(status, {
    ...COMMON_HEADERS,
    'content-type': 'text/plain; charset=utf-8',
    'content-length': body.length,
    'content-security-policy': CSP_STRICT,
  });
  res.end(res.req.method === 'HEAD' ? undefined : body);
}
