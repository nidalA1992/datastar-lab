// Владение ресурсами и ограниченный teardown (DS-LAB-01.4-R1, DS-014-RV-01).
// Ресурс регистрируется сразу после получения; закрытие — в обратном порядке (LIFO), каждый close
// ограничен deadline и выполняется независимо от отказа остальных. Первичная ошибка сохраняется,
// ошибки cleanup прикрепляются отдельно (AggregateError с cause). Ошибка cleanup никогда не превращается в PASS.
//
// Ограничение: Promise.race с таймером не отменяет зависшую операцию — ресурс помечается как
// CLEANUP_TIMEOUT, вызывающий код обязан завершиться с ненулевым кодом (BLOCKED), а не «досрочно убивать»
// процессы. Процессы по именам/PID не завершаются: только через собственные handles (browser.close, server.close).
// Это не process supervisor.

export const DEFAULT_CLOSE_TIMEOUT_MS = 10_000;

export class CleanupError extends AggregateError {
  /** @param {Error[]} errors @param {string} message @param {unknown} [cause] */
  constructor(errors, message, cause) {
    super(errors, message, cause === undefined ? undefined : { cause });
    this.name = 'CleanupError';
  }
}

export class CleanupTimeoutError extends Error {
  /** @param {string} name @param {number} ms */
  constructor(name, ms) {
    super(`[cleanup:TIMEOUT] ${name}: close не завершился за ${ms} мс`);
    this.name = 'CleanupTimeoutError';
    this.code = 'CLEANUP_TIMEOUT';
    this.resource = name;
  }
}

/**
 * @typedef {object} ScopeOptions
 * @property {number} [closeTimeoutMs] Deadline одного close по умолчанию.
 * @property {(cb: () => void, ms: number) => unknown} [setTimer] Подмена таймера в тестах.
 * @property {(handle: unknown) => void} [clearTimer]
 */

/**
 * @typedef {object} CloseReport
 * @property {string[]} closed Имена закрытых ресурсов в порядке закрытия.
 * @property {Error[]} errors Ошибки отдельных close (включая CleanupTimeoutError).
 */

/**
 * Область владения ресурсами.
 *
 * @param {ScopeOptions} [opts]
 */
export function createResourceScope(opts = {}) {
  const defaultTimeout = opts.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;
  const setTimer = opts.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(/** @type {any} */ (h)));
  /** @type {{ name: string, close: () => unknown, timeoutMs: number }[]} */
  const stack = [];
  /** @type {Promise<CloseReport> | null} */
  let closing = null;

  /** @param {{ name: string, close: () => unknown, timeoutMs: number }} entry */
  async function closeOne(entry) {
    /** @type {unknown} */
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimer(() => reject(new CleanupTimeoutError(entry.name, entry.timeoutMs)), entry.timeoutMs);
    });
    try {
      await Promise.race([Promise.resolve().then(entry.close), timeout]);
    } finally {
      clearTimer(timer);
    }
  }

  return {
    /**
     * Регистрирует ресурс и возвращает его. Регистрация после начала закрытия — ошибка (ресурс закрывается сразу).
     *
     * @template T
     * @param {string} name
     * @param {T} resource
     * @param {(r: T) => unknown} close
     * @param {{ timeoutMs?: number }} [o]
     * @returns {T}
     */
    adopt(name, resource, close, o = {}) {
      if (closing) {
        Promise.resolve().then(() => close(resource)).catch(() => {});
        throw new Error(`scope закрыт: ресурс ${name} не может быть зарегистрирован`);
      }
      stack.push({ name, close: () => close(resource), timeoutMs: o.timeoutMs ?? defaultTimeout });
      return resource;
    },
    /** Снять ресурс с учёта после успешного штатного закрытия вызывающим кодом. @param {string} name */
    release(name) {
      const i = stack.findLastIndex((e) => e.name === name);
      if (i !== -1) stack.splice(i, 1);
    },
    /** Имена зарегистрированных, ещё не закрытых ресурсов. */
    pending: () => stack.map((e) => e.name),
    /**
     * Закрывает все ресурсы (LIFO). Повторный вызов возвращает тот же результат, close не вызывается дважды.
     *
     * @returns {Promise<CloseReport>}
     */
    closeAll() {
      closing ??= (async () => {
        /** @type {CloseReport} */
        const report = { closed: [], errors: [] };
        while (stack.length) {
          const entry = /** @type {typeof stack[number]} */ (stack.pop());
          try {
            await closeOne(entry);
            report.closed.push(entry.name);
          } catch (err) {
            report.errors.push(err instanceof Error ? err : new Error(String(err)));
          }
        }
        return report;
      })();
      return closing;
    },
  };
}

/**
 * Выполняет fn с областью ресурсов и всегда закрывает её.
 * - fn упала: бросается ПЕРВИЧНАЯ ошибка; ошибки cleanup — в `error.cleanupErrors` и `error.cleanup`.
 * - fn успешна, cleanup с ошибками: бросается CleanupError (успех не засчитывается).
 *
 * @template T
 * @param {(scope: ReturnType<typeof createResourceScope>) => Promise<T>} fn
 * @param {ScopeOptions} [opts]
 * @returns {Promise<T>}
 */
export async function withResources(fn, opts) {
  const scope = createResourceScope(opts);
  /** @type {T} */
  let result;
  try {
    result = await fn(scope);
  } catch (primary) {
    const report = await scope.closeAll();
    if (report.errors.length && primary && typeof primary === 'object') {
      Object.assign(primary, { cleanupErrors: report.errors, cleanup: report });
    }
    throw primary;
  }
  const report = await scope.closeAll();
  if (report.errors.length) throw new CleanupError(report.errors, `cleanup failed: ${report.errors.map((e) => e.message).join('; ')}`);
  return result;
}

/**
 * Старт стенда для браузерных сценариев: сервер регистрируется сразу после создания; если запуск
 * браузера или проверка версии падает, ранее полученные ресурсы закрываются тем же scope.
 *
 * @param {ReturnType<typeof createResourceScope>} scope
 * @param {object} deps
 * @param {() => Promise<{ close: (o?: object) => Promise<unknown>, origin: string, port: number, server: any }>} deps.createServer
 * @param {() => Promise<{ browser: { close: () => Promise<unknown>, version: () => string }, isolation: any }>} deps.launch
 * @param {(browser: any, isolation: any) => void} [deps.verify] Проверка версии и т. п. после launch.
 * @param {{ serverForceAfterMs?: number }} [o]
 */
export async function startOwnedLab(scope, deps, o = {}) {
  const lab = scope.adopt('server', await deps.createServer(), async (l) => {
    const r = await l.close({ forceAfterMs: o.serverForceAfterMs ?? 2_000 });
    if (r && /** @type {any} */ (r).forced) throw new Error('server close: соединения закрыты принудительно');
  });
  const launched = await deps.launch();
  const browser = scope.adopt('browser', launched.browser, (b) => b.close());
  deps.verify?.(browser, launched.isolation);
  return { lab, browser, isolation: launched.isolation };
}
