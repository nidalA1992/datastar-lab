import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parsePathname, CSP_SMOKE_TEMPORARY, CSP_STRICT } from '../../src/routes.mjs';
import { createLabServer, parsePort, DEFAULT_PORT } from '../../src/server.mjs';
import { connect, rawRequest, waitForSocketClose } from '../helpers.mjs';

const PACKAGE_JSON = await readFile(new URL('../../package.json', import.meta.url), 'utf8');

describe('HTTP server', () => {
  /** @type {import('../../src/server.mjs').LabServer} */
  let lab;

  before(async () => {
    lab = await createLabServer({ port: 0, headersTimeoutMs: 300, requestTimeoutMs: 1_000 });
  });
  after(async () => {
    await lab.close({ forceAfterMs: 500 });
  });

  test('слушает только 127.0.0.1 на эфемерном порту', () => {
    const address = /** @type {import('node:net').AddressInfo} */ (lab.server.address());
    assert.equal(address.address, '127.0.0.1');
    assert.equal(address.family, 'IPv4');
    assert.ok(address.port > 0 && address.port !== DEFAULT_PORT);
    assert.equal(lab.origin, `http://127.0.0.1:${address.port}`);
  });

  test('GET /healthz → 200 JSON с версией и хешем runtime', async () => {
    const res = await fetch(`${lab.origin}/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.deepEqual(await res.json(), {
      status: 'ok',
      datastar: { version: '1.0.5', sha256: '7380e0344b7f937d80ad70ededa1c28578173157ee4748be1850991491d911fd' },
    });
  });

  test('GET / → индекс: версия runtime, статусы E01–E05, строгая CSP без скриптов', async () => {
    const res = await fetch(`${lab.origin}/`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('content-security-policy'), CSP_STRICT);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const html = await res.text();
    assert.match(html, /<h1>Datastar Lab<\/h1>/);
    assert.match(html, /Datastar Free v1\.0\.5/);
    for (const id of ['E01', 'E02']) {
      assert.match(html, new RegExp(`data-experiment="${id}"[\\s\\S]*?href="/experiments/${id.toLowerCase()}"[\\s\\S]*?Implemented / awaiting review`));
    }
    for (const id of ['E03', 'E04', 'E05']) {
      assert.match(html, new RegExp(`data-experiment="${id}"[^]*?<span class="status status-pending">Not implemented</span>`));
    }
    assert.equal(html.match(/Not implemented/g)?.length, 3);
    assert.equal(html.match(/Implemented \/ awaiting review/g)?.length, 2);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /https?:\/\//, 'никаких внешних URL в разметке');
  });

  test('GET /smoke → реальные data-атрибуты Datastar, локальный bundle, временная CSP с unsafe-eval', async () => {
    const res = await fetch(`${lab.origin}/smoke`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('content-security-policy'), CSP_SMOKE_TEMPORARY);
    const html = await res.text();
    assert.match(html, /data-signals="\{count: 0\}"/);
    assert.match(html, /data-text="\$count"/);
    assert.match(html, /data-on:click="\$count\+\+"/);
    assert.match(html, /data-on:click="\$count--"/);
    assert.match(html, /<script type="module" src="\/vendor\/datastar\/datastar\.js"><\/script>/);
    assert.doesNotMatch(html, /https?:\/\//);
  });

  test('CSP: unsafe-eval только на /smoke, unsafe-inline нигде', () => {
    assert.doesNotMatch(CSP_STRICT, /unsafe/);
    assert.match(CSP_SMOKE_TEMPORARY, /script-src 'self' 'unsafe-eval';/);
    assert.doesNotMatch(CSP_SMOKE_TEMPORARY, /unsafe-inline/);
    assert.match(CSP_SMOKE_TEMPORARY, /connect-src 'self'/);
  });

  test('allowlist ассетов: корректные content-type', async () => {
    const css = await fetch(`${lab.origin}/assets/lab.css`);
    assert.equal(css.status, 200);
    assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
    await css.arrayBuffer();

    const js = await fetch(`${lab.origin}/vendor/datastar/datastar.js`);
    assert.equal(js.status, 200);
    assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8');
    const body = await js.text();
    assert.equal(Number(js.headers.get('content-length')), 35673);
    assert.ok(body.startsWith('// Datastar v1.0.5\n'));
  });

  test('HEAD → заголовки без тела', async () => {
    const res = await rawRequest(lab.port, '/healthz', { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.ok(Number(res.headers['content-length']) > 0);
    assert.equal(res.body, '');
  });

  for (const target of [
    '/nope', '/index.html', '/assets/', '/assets/missing.css', '/vendor/datastar/manifest.json',
    '/vendor/datastar/LICENSE.md', '/vendor/datastar/datastar.js.map', '/src/server.mjs', '/package.json', '/healthz/',
  ]) {
    test(`неизвестный маршрут ${target} → 404 text/plain`, async () => {
      const res = await rawRequest(lab.port, target);
      assert.equal(res.status, 404);
      assert.equal(res.headers['content-type'], 'text/plain; charset=utf-8');
    });
  }

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE']) {
    test(`метод ${method} → 405 с Allow: GET, HEAD`, async () => {
      const res = await rawRequest(lab.port, '/', { method, body: method === 'POST' ? 'x=1' : undefined });
      assert.equal(res.status, 405);
      assert.equal(res.headers.allow, 'GET, HEAD');
    });
  }

  for (const target of [
    '/../package.json',
    '/assets/../package.json',
    '/assets/../../package.json',
    '/vendor/datastar/../../package.json',
    '/assets/%2e%2e/package.json',
    '/assets/%2E%2E/%2E%2E/package.json',
    '/assets/..%2fpackage.json',
    '/assets/%2e%2e%2fpackage.json',
    '/assets/%252e%252e/package.json',
    '/assets\\..\\package.json',
    '/assets/%5c..%5cpackage.json',
    '/assets/lab.css%00',
    '/./healthz',
    '//127.0.0.1/healthz',
    '/%zz',
  ]) {
    test(`path traversal / некорректный путь ${JSON.stringify(target)} → 400/404, без утечки файлов`, async () => {
      const res = await rawRequest(lab.port, target);
      assert.ok([400, 404].includes(res.status), `status ${res.status}`);
      assert.ok(!res.body.includes('"devDependencies"'));
      assert.ok(!res.body.includes(PACKAGE_JSON.slice(0, 40)));
    });
  }

  test('absolute-form request target → 400', async () => {
    const res = await rawRequest(lab.port, `http://127.0.0.1:${lab.port}/healthz`);
    assert.equal(res.status, 400);
  });

  test('чужой Host (DNS rebinding) → 421', async () => {
    const res = await rawRequest(lab.port, '/healthz', { host: 'attacker.example' });
    assert.equal(res.status, 421);
  });

  test('Host localhost:<port> допустим', async () => {
    const res = await rawRequest(lab.port, '/healthz', { host: `localhost:${lab.port}` });
    assert.equal(res.status, 200);
  });

  test('слишком длинный URL → 414', async () => {
    const res = await rawRequest(lab.port, `/${'a'.repeat(3000)}`);
    assert.equal(res.status, 414);
  });

  test('слишком большие заголовки → 431', async () => {
    const res = await rawRequest(lab.port, '/healthz', { headers: { 'x-big': 'b'.repeat(20_000) } });
    assert.equal(res.status, 431);
  });

  test('тело у GET → 413 и закрытие соединения', async () => {
    const res = await rawRequest(lab.port, '/healthz', { body: 'payload' });
    assert.equal(res.status, 413);
    assert.equal(res.headers.connection, 'close');
  });

  test('незавершённые заголовки → сервер закрывает соединение по headersTimeout', async () => {
    const socket = await connect(lab.port);
    socket.write('GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\n');
    /** @type {Buffer[]} */
    const chunks = [];
    socket.on('data', (c) => chunks.push(c));
    // 300 мс headersTimeout + интервал проверки 500 мс; 3 с — верхняя граница ожидания события close.
    const closed = await waitForSocketClose(socket, 3_000);
    socket.destroy();
    assert.ok(closed, 'сокет должен быть закрыт сервером');
    assert.match(Buffer.concat(chunks).toString(), /^HTTP\/1\.1 408/);
  });
});

describe('конфигурация', () => {
  test('host отличный от 127.0.0.1 запрещён', async () => {
    for (const host of ['0.0.0.0', '::', 'localhost', '192.168.1.10']) {
      await assert.rejects(createLabServer({ port: 0, host }), /только 127\.0\.0\.1/);
    }
  });

  test('parsePort: default, 0 и диапазон', () => {
    assert.equal(parsePort(undefined), DEFAULT_PORT);
    assert.equal(parsePort(''), DEFAULT_PORT);
    assert.equal(parsePort('0'), 0);
    assert.equal(parsePort('65535'), 65535);
    for (const bad of ['-1', '65536', 'abc', '80.5', ' 80']) assert.throws(() => parsePort(bad));
  });

  test('parsePathname', () => {
    assert.equal(parsePathname('/'), '/');
    assert.equal(parsePathname('/healthz?x=1'), '/healthz');
    assert.equal(parsePathname('/smoke#frag'), '/smoke');
    assert.equal(parsePathname('/a%20b'), '/a b');
    assert.equal(parsePathname('*'), null);
    assert.equal(parsePathname('//x'), null);
    assert.equal(parsePathname('/a/../b'), null);
    assert.equal(parsePathname('/%E0%A4%A'), null);
  });
});
