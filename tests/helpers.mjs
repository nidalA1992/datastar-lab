// Общие помощники тестов. Только loopback.
import net from 'node:net';

/**
 * @typedef {object} RawResponse
 * @property {number} status
 * @property {Record<string, string>} headers Имена в нижнем регистре.
 * @property {string} body
 */

/**
 * Отправляет request-target «как есть» (без нормализации клиентом) и читает ответ до закрытия сокета.
 *
 * @param {number} port
 * @param {string} target
 * @param {{ method?: string, host?: string, headers?: Record<string, string>, body?: string }} [opts]
 * @returns {Promise<RawResponse>}
 */
export function rawRequest(port, target, opts = {}) {
  const method = opts.method ?? 'GET';
  const lines = [
    `${method} ${target} HTTP/1.1`,
    `Host: ${opts.host ?? `127.0.0.1:${port}`}`,
    'Connection: close',
    ...Object.entries(opts.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
  ];
  if (opts.body !== undefined) lines.push(`Content-Length: ${Buffer.byteLength(opts.body)}`);
  const payload = `${lines.join('\r\n')}\r\n\r\n${opts.body ?? ''}`;

  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    /** @type {Buffer[]} */
    const chunks = [];
    socket.on('data', (c) => chunks.push(c));
    socket.on('error', reject);
    socket.on('close', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const sep = text.indexOf('\r\n\r\n');
      const head = sep === -1 ? text : text.slice(0, sep);
      const [statusLine, ...headerLines] = head.split('\r\n');
      const status = Number(statusLine.split(' ')[1]);
      /** @type {Record<string, string>} */
      const headers = {};
      for (const line of headerLines) {
        const i = line.indexOf(':');
        if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
      }
      resolve({ status, headers, body: sep === -1 ? '' : text.slice(sep + 4) });
    });
    socket.write(payload);
  });
}

/**
 * Ждёт закрытия сокета, возвращает false, если он не закрылся за timeoutMs.
 *
 * @param {net.Socket} socket
 * @param {number} timeoutMs
 * @returns {Promise<boolean>}
 */
export function waitForSocketClose(socket, timeoutMs) {
  if (socket.closed) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    socket.once('close', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/**
 * Открывает TCP-соединение к loopback-порту.
 *
 * @param {number} port
 * @returns {Promise<net.Socket>}
 */
export function connect(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => resolve(socket));
    socket.once('error', reject);
  });
}
