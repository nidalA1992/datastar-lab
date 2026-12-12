// Локальный HTTP-сервер стенда: node:http, только loopback 127.0.0.1, без runtime-зависимостей.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { DEFAULT_VENDOR_DIR, loadVerifiedVendor } from './integrity.mjs';
import { loadExperimentRoutes } from './experiments.mjs';
import { createRequestHandler } from './routes.mjs';

export const LOOPBACK_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8640;

const CSS_PATH = fileURLToPath(new URL('./public/lab.css', import.meta.url));

/**
 * @typedef {object} LabServerOptions
 * @property {number} [port] 0 — эфемерный порт (для тестов).
 * @property {string} [host] Допускается только 127.0.0.1.
 * @property {string} [vendorDir] Каталог vendor/datastar (для тестов целостности).
 * @property {number} [requestTimeoutMs]
 * @property {number} [headersTimeoutMs]
 * @property {number} [keepAliveTimeoutMs]
 * @property {number} [maxHeaderSize]
 */

/**
 * @typedef {object} LabServer
 * @property {http.Server} server
 * @property {number} port
 * @property {string} origin Например, http://127.0.0.1:8640
 * @property {(opts?: { forceAfterMs?: number }) => Promise<{ forced: boolean }>} close
 */

/**
 * @param {string | undefined} value
 * @returns {number}
 */
export function parsePort(value) {
  if (value === undefined || value === '') return DEFAULT_PORT;
  if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) {
    throw new Error(`Некорректный PORT: ${JSON.stringify(value)} (ожидается 0..65535)`);
  }
  return Number(value);
}

/**
 * Проверяет vendor-артефакты и запускает сервер. При несовпадении SHA-256 сервер не стартует.
 *
 * @param {LabServerOptions} [options]
 * @returns {Promise<LabServer>}
 */
export async function createLabServer(options = {}) {
  const host = options.host ?? LOOPBACK_HOST;
  if (host !== LOOPBACK_HOST) {
    throw new Error(`Стенд слушает только ${LOOPBACK_HOST}; получено ${host}`);
  }

  const { manifest, files } = await loadVerifiedVendor(options.vendorDir ?? DEFAULT_VENDOR_DIR);
  const bundleEntry = manifest.files.find((f) => f.path === 'datastar.js');
  const bundle = files.get('datastar.js');
  if (!bundleEntry || !bundle) throw new Error('vendor manifest не содержит datastar.js');
  const css = await readFile(CSS_PATH);
  const extraRoutes = await loadExperimentRoutes({ version: manifest.version, sha256: bundleEntry.sha256, commit: manifest.source.commitSha });

  /** @type {Set<string>} */
  let allowedHosts = new Set();

  const server = http.createServer({
    requestTimeout: options.requestTimeoutMs ?? 10_000,
    headersTimeout: options.headersTimeoutMs ?? 5_000,
    keepAliveTimeout: options.keepAliveTimeoutMs ?? 5_000,
    maxHeaderSize: options.maxHeaderSize ?? 16 * 1024,
    // По умолчанию Node проверяет таймауты раз в 30 с; уменьшаем, чтобы лимиты срабатывали предсказуемо.
    connectionsCheckingInterval: 500,
  }, createRequestHandler({
    manifest,
    bundle,
    bundleSha256: bundleEntry.sha256,
    css,
    allowedHosts: () => allowedHosts,
    extraRoutes,
  }));
  server.maxRequestsPerSocket = 100;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? DEFAULT_PORT, host, () => {
      server.off('error', reject);
      resolve(undefined);
    });
  });

  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  allowedHosts = new Set([`${LOOPBACK_HOST}:${address.port}`, `localhost:${address.port}`]);

  /** @type {Promise<{ forced: boolean }> | undefined} */
  let closing;

  return {
    server,
    port: address.port,
    origin: `http://${LOOPBACK_HOST}:${address.port}`,
    close({ forceAfterMs = 3_000 } = {}) {
      closing ??= new Promise((resolve, reject) => {
        let forced = false;
        // Ограниченный по времени принудительный teardown для зависших соединений.
        const timer = setTimeout(() => {
          forced = true;
          server.closeAllConnections();
        }, forceAfterMs);
        server.close((err) => {
          clearTimeout(timer);
          if (err) reject(err);
          else resolve({ forced });
        });
        server.closeIdleConnections();
      });
      return closing;
    },
  };
}

/** CLI: `npm start` / `node src/server.mjs`; порт из PORT (0 — эфемерный). */
async function main() {
  const lab = await createLabServer({ port: parsePort(process.env.PORT) });
  console.log(`Datastar Lab listening on ${lab.origin}`);

  /** @param {NodeJS.Signals} signal */
  const shutdown = (signal) => {
    console.log(`${signal}: graceful shutdown`);
    // Жёсткий предел на случай, если закрытие зависнет.
    setTimeout(() => {
      console.error('shutdown timeout, forcing exit');
      process.exit(1);
    }, 5_000).unref();
    lab.close({ forceAfterMs: 3_000 }).then(
      ({ forced }) => {
        console.log(forced ? 'stopped (connections force-closed)' : 'stopped');
      },
      (err) => {
        console.error(err);
        process.exitCode = 1;
      },
    );
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
