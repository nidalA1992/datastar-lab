// DS-LAB-01.4-R1 (DS-014-RV-01): ограниченный teardown и rollback частичного старта.
// Fake handles и внедрённые таймеры; реальный браузер не запускается, внешние процессы не создаются.
// Единственный реальный ресурс — loopback-сервер стенда (createLabServer) для проверки rollback.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CleanupError, CleanupTimeoutError, createResourceScope, startOwnedLab, withResources } from '../../scripts/lab-resources.mjs';
import { createLabServer } from '../../src/server.mjs';
import { connect } from '../helpers.mjs';

/** Fake ресурс с журналом закрытий. @param {string[]} log @param {string} name @param {'ok'|'reject'|'hang'} [mode] */
function fake(log, name, mode = 'ok') {
  return {
    name,
    closes: 0,
    close() {
      this.closes += 1;
      log.push(`close:${name}`);
      if (mode === 'reject') return Promise.reject(new Error(`${name} close failed`));
      if (mode === 'hang') return new Promise(() => {});
      return Promise.resolve({ forced: false });
    },
  };
}

/** Таймер на следующей macrotask: fake close завершается в microtasks раньше, зависший — нет. Без реального ожидания deadline. */
const instantTimer = { setTimer: (/** @type {() => void} */ cb) => setImmediate(cb), clearTimer: (/** @type {any} */ h) => clearImmediate(h) };

describe('resource scope', () => {
  test('закрывает в обратном порядке; повторный closeAll не вызывает close дважды', async () => {
    const log = [];
    const scope = createResourceScope();
    const a = scope.adopt('a', fake(log, 'a'), (r) => r.close());
    const b = scope.adopt('b', fake(log, 'b'), (r) => r.close());
    const first = await scope.closeAll();
    const second = await scope.closeAll();
    assert.deepEqual(log, ['close:b', 'close:a']);
    assert.deepEqual(first.closed, ['b', 'a']);
    assert.equal(first, second);
    assert.equal(a.closes + b.closes, 2);
  });

  test('отказ одного close не мешает закрыть остальные; ошибка сохраняется', async () => {
    const log = [];
    const scope = createResourceScope();
    scope.adopt('server', fake(log, 'server'), (r) => r.close());
    scope.adopt('browser', fake(log, 'browser', 'reject'), (r) => r.close());
    scope.adopt('context', fake(log, 'context'), (r) => r.close());
    const report = await scope.closeAll();
    assert.deepEqual(log, ['close:context', 'close:browser', 'close:server']);
    assert.deepEqual(report.closed, ['context', 'server']);
    assert.equal(report.errors.length, 1);
    assert.match(report.errors[0].message, /browser close failed/);
  });

  test('зависший close ограничен deadline (CLEANUP_TIMEOUT), следующие ресурсы всё равно закрываются', async () => {
    const log = [];
    const scope = createResourceScope({ closeTimeoutMs: 50, ...instantTimer });
    scope.adopt('server', fake(log, 'server'), (r) => r.close());
    scope.adopt('browser', fake(log, 'browser', 'hang'), (r) => r.close());
    const report = await scope.closeAll();
    assert.deepEqual(log, ['close:browser', 'close:server']);
    assert.deepEqual(report.closed, ['server']);
    assert.ok(report.errors[0] instanceof CleanupTimeoutError);
    assert.equal(/** @type {any} */ (report.errors[0]).code, 'CLEANUP_TIMEOUT');
  });

  test('регистрация после закрытия отвергается, а сам ресурс закрывается', async () => {
    const log = [];
    const scope = createResourceScope();
    await scope.closeAll();
    const late = fake(log, 'late');
    assert.throws(() => scope.adopt('late', late, (r) => r.close()), /scope закрыт/);
    await new Promise((r) => setImmediate(r));
    assert.equal(late.closes, 1);
  });

  test('release снимает штатно закрытый ресурс с учёта', async () => {
    const log = [];
    const scope = createResourceScope();
    scope.adopt('ctx', fake(log, 'ctx'), (r) => r.close());
    scope.release('ctx');
    assert.deepEqual(scope.pending(), []);
    assert.deepEqual((await scope.closeAll()).closed, []);
  });
});

describe('withResources', () => {
  test('ошибка сценария: бросается первичная ошибка, cleanup errors прикреплены, все close вызваны', async () => {
    const log = [];
    const primary = new Error('scenario failed');
    await assert.rejects(withResources(async (scope) => {
      scope.adopt('server', fake(log, 'server'), (r) => r.close());
      scope.adopt('browser', fake(log, 'browser', 'reject'), (r) => r.close());
      throw primary;
    }), (err) => {
      assert.equal(err, primary, 'первичная ошибка не подменена');
      assert.equal(/** @type {any} */ (err).cleanupErrors.length, 1);
      return true;
    });
    assert.deepEqual(log, ['close:browser', 'close:server']);
  });

  test('успешный сценарий с ошибкой cleanup НЕ засчитывается как успех', async () => {
    const log = [];
    await assert.rejects(withResources(async (scope) => {
      scope.adopt('browser', fake(log, 'browser', 'reject'), (r) => r.close());
      return 'PASS';
    }), (err) => err instanceof CleanupError && /cleanup failed/.test(err.message));
  });
});

describe('startOwnedLab: rollback частичного старта', () => {
  /** @param {string[]} log */
  const serverDeps = (log) => ({ createServer: async () => ({ origin: 'http://127.0.0.1:1', port: 1, server: {}, ...fake(log, 'server') }) });

  test('launch падает после старта сервера → сервер закрыт, ошибка launch сохранена', async () => {
    const log = [];
    const scope = createResourceScope();
    await assert.rejects(
      startOwnedLab(scope, { ...serverDeps(log), launch: async () => { throw new Error('[isolation:BROWSER_MISSING] нет браузера'); } }),
      /BROWSER_MISSING/,
    );
    assert.deepEqual(scope.pending(), ['server']);
    const report = await scope.closeAll();
    assert.deepEqual(log, ['close:server']);
    assert.deepEqual(report.errors, []);
  });

  test('version mismatch после launch → закрыты браузер и сервер', async () => {
    const log = [];
    const scope = createResourceScope();
    await assert.rejects(startOwnedLab(scope, {
      ...serverDeps(log),
      launch: async () => ({ browser: { ...fake(log, 'browser'), version: () => '1.0' }, isolation: { pinned: { browserVersion: '2.0' } } }),
      verify: (b, iso) => assert.equal(b.version(), iso.pinned.browserVersion),
    }), /'1\.0' !== '2\.0'/);
    await scope.closeAll();
    assert.deepEqual(log, ['close:browser', 'close:server']);
  });

  test('browser.close отклонён при teardown → сервер всё равно закрыт, ошибка в отчёте', async () => {
    const log = [];
    const scope = createResourceScope();
    await startOwnedLab(scope, { ...serverDeps(log), launch: async () => ({ browser: { ...fake(log, 'browser', 'reject'), version: () => 'x' }, isolation: {} }) });
    const report = await scope.closeAll();
    assert.deepEqual(log, ['close:browser', 'close:server']);
    assert.equal(report.errors.length, 1);
  });

  test('ошибка создания context/CDP после старта → закрыто всё полученное', async () => {
    const log = [];
    await assert.rejects(withResources(async (scope) => {
      const { browser } = await startOwnedLab(scope, { ...serverDeps(log), launch: async () => ({ browser: { ...fake(log, 'browser'), version: () => 'x' }, isolation: {} }) });
      scope.adopt('context', fake(log, 'context'), (r) => r.close());
      void browser;
      throw new Error('CDP session failed');
    }), /CDP session failed/);
    assert.deepEqual(log, ['close:context', 'close:browser', 'close:server']);
  });

  test('сервер с принудительным закрытием соединений считается ошибкой cleanup', async () => {
    const log = [];
    const scope = createResourceScope();
    await startOwnedLab(scope, {
      createServer: async () => ({ origin: '', port: 1, server: {}, close: async () => { log.push('close:server'); return { forced: true }; } }),
      launch: async () => ({ browser: { ...fake(log, 'browser'), version: () => 'x' }, isolation: {} }),
    });
    const report = await scope.closeAll();
    assert.match(report.errors[0].message, /принудительно/);
  });

  test('реальный loopback-сервер: отказ launch → сервер закрыт, порт отвергает соединения', async () => {
    const scope = createResourceScope();
    /** @type {number} */
    let port = 0;
    await assert.rejects(startOwnedLab(scope, {
      createServer: async () => {
        const lab = await createLabServer({ port: 0 });
        port = lab.port;
        return lab;
      },
      launch: async () => { throw new Error('synthetic launch failure'); },
    }), /synthetic launch failure/);
    (await connect(port)).destroy();
    const report = await scope.closeAll();
    assert.deepEqual(report, { closed: ['server'], errors: [] });
    await assert.rejects(connect(port), (err) => /** @type {any} */ (err).code === 'ECONNREFUSED');
  });
});
