import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createLabServer } from '../../src/server.mjs';
import { connect, waitForSocketClose } from '../helpers.mjs';

const SERVER_ENTRY = fileURLToPath(new URL('../../src/server.mjs', import.meta.url));

/**
 * @param {number} port
 * @returns {Promise<'refused' | 'connected'>}
 */
async function probe(port) {
  try {
    const s = await connect(port);
    s.destroy();
    return 'connected';
  } catch (err) {
    assert.equal(/** @type {NodeJS.ErrnoException} */ (err).code, 'ECONNREFUSED');
    return 'refused';
  }
}

describe('graceful shutdown', () => {
  test('idle keep-alive соединение закрывается, порт освобождается, forced=false', async () => {
    const lab = await createLabServer({ port: 0 });
    const res = await fetch(`${lab.origin}/healthz`);
    await res.json();
    const result = await lab.close({ forceAfterMs: 2_000 });
    assert.deepEqual(result, { forced: false });
    assert.equal(lab.server.listening, false);
    assert.equal(await probe(lab.port), 'refused');
  });

  // Контракт close() по состояниям соединения (DS-LAB-01.3-R2, Node 22.17.1). Idle — только соединение после
  // завершённого запроса (тест выше). Принятое сервером соединение без завершённого запроса — с частичными
  // заголовками или вовсе без данных — Node считает активным: graceful close его не рвёт, ограниченный
  // forced teardown закрывает его после forceAfterMs. Синхронизация — событие 'connection' на сервере
  // (соединение принято и учтено), а не порядок действий клиента. Соединение, ещё не принятое сервером
  // к моменту close(), сбрасывается вместе со слушающим сокетом; детерминированно воспроизвести это
  // состояние нельзя, поэтому оно не тестируется (см. отчёт R2, DS-R1-F-01).

  /**
   * @param {string | undefined} payload Данные клиента после принятия соединения сервером.
   */
  async function closeWithAcceptedConnection(payload) {
    const lab = await createLabServer({ port: 0, headersTimeoutMs: 60_000, requestTimeoutMs: 120_000 });
    const accepted = once(lab.server, 'connection');
    const socket = await connect(lab.port);
    socket.on('error', () => {});
    await accepted;
    if (payload !== undefined) socket.write(payload);
    const forceAfterMs = 200;
    const started = performance.now();
    const result = await lab.close({ forceAfterMs });
    const durationMs = performance.now() - started;
    return { lab, socket, result, durationMs, forceAfterMs };
  }

  test('принятое соединение с частичными заголовками активно: graceful close ждёт, forced teardown закрывает, forced=true', async () => {
    const { lab, socket, result, durationMs, forceAfterMs } = await closeWithAcceptedConnection(
      'GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\n',
    );
    assert.deepEqual(result, { forced: true });
    assert.ok(durationMs < forceAfterMs + 1_000, `teardown ограничен по времени: ${durationMs} ms`);
    assert.ok(await waitForSocketClose(socket, 1_000), 'клиентский сокет закрыт');
    assert.equal(lab.server.listening, false);
    assert.equal(await probe(lab.port), 'refused');
  });

  test('принятое соединение без единого байта тоже активно до первого запроса: forced=true, порт освобождён', async () => {
    const { lab, socket, result, durationMs, forceAfterMs } = await closeWithAcceptedConnection(undefined);
    assert.deepEqual(result, { forced: true });
    assert.ok(durationMs < forceAfterMs + 1_000, `teardown ограничен по времени: ${durationMs} ms`);
    assert.ok(await waitForSocketClose(socket, 1_000), 'клиентский сокет закрыт');
    assert.equal(lab.server.listening, false);
    assert.equal(await probe(lab.port), 'refused');
  });

  test('незавершённый ответ закрывается принудительно после forceAfterMs', async () => {
    const lab = await createLabServer({ port: 0, headersTimeoutMs: 60_000, requestTimeoutMs: 120_000 });
    // Все обработчики bootstrap синхронны, поэтому «зависший» ответ имитируется в тесте:
    // обработчик заменяется на никогда не отвечающий (модель будущего долгоживущего ответа, напр. SSE).
    // Проверяется механизм teardown в close(), а не поведение маршрутов.
    lab.server.removeAllListeners('request');
    const requestSeen = once(lab.server, 'request');
    lab.server.on('request', () => {});

    const socket = await connect(lab.port);
    socket.on('error', () => {});
    socket.write(`GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:${lab.port}\r\n\r\n`);
    await requestSeen;

    const started = performance.now();
    const result = await lab.close({ forceAfterMs: 200 });
    const elapsed = performance.now() - started;

    assert.deepEqual(result, { forced: true });
    assert.ok(elapsed >= 150 && elapsed < 2_000, `elapsed ${elapsed.toFixed(0)} ms`);
    assert.ok(await waitForSocketClose(socket, 1_000), 'клиентский сокет закрыт');
    assert.equal(await probe(lab.port), 'refused');
  });

  test('повторный close возвращает тот же результат', async () => {
    const lab = await createLabServer({ port: 0 });
    const [a, b] = await Promise.all([lab.close(), lab.close()]);
    assert.deepEqual(a, b);
  });
});

describe('CLI (npm start)', () => {
  test('PORT=0: печатает loopback URL, отвечает, по SIGTERM завершается с кодом 0', async () => {
    const child = spawn(process.execPath, [SERVER_ENTRY], {
      env: { ...process.env, PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stderr.on('data', (c) => { stderr += c; });

    const origin = await new Promise((resolve, reject) => {
      child.stdout.on('data', (c) => {
        stdout += c;
        const m = stdout.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/);
        if (m) resolve(m[1]);
      });
      child.once('exit', (code) => reject(new Error(`exited early: ${code}\n${stderr}`)));
    });

    const res = await fetch(`${origin}/healthz`);
    assert.equal(res.status, 200);
    await res.json();

    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const [code, signal] = await exited;
    assert.equal(code, 0, stderr);
    assert.equal(signal, null);
    assert.match(stdout, /SIGTERM: graceful shutdown\nstopped\n/);
    assert.equal(await probe(Number(new URL(origin).port)), 'refused');
  });

  test('некорректный PORT → exit code 1', async () => {
    const child = spawn(process.execPath, [SERVER_ENTRY], { env: { ...process.env, PORT: 'abc' }, stdio: 'pipe' });
    let stderr = '';
    child.stderr.on('data', (c) => { stderr += c; });
    const [code] = await once(child, 'exit');
    assert.equal(code, 1);
    assert.match(stderr, /Некорректный PORT/);
  });
});
