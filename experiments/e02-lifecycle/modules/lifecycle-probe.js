// Lab-only attribute plugin `data-probe` для E02 (DS-LAB-01.4). Регистрируется через реальный экспорт
// Datastar `attribute()`; модуль без импортов — Datastar API передаётся аргументом, поэтому один и тот же
// файл работает в Playground (`lab/lifecycle-probe`) и в heap-harness.
//
// При apply binding создаёт СОБСТВЕННЫЕ ресурсы: listener `probe-ping` на своём элементе, interval, timeout,
// MutationObserver и effect-подписку на сигнал probe.tick, — и возвращает cleanup, освобождающий их.
// Учёт меняется только после фактического remove/clear/disconnect/dispose. Освобождение дополнительно
// проверяется поведением: любой callback уже освобождённого binding увеличивает `zombie`.
// Глобальные browser API не инструментируются; DOM-ссылки не попадают в журнал.

/**
 * @param {{ attribute: Function, effect: Function, signal: Function }} ds Экспорты pinned bundle.
 * @param {{ lab?: any, verbose?: boolean, intervalMs?: number, name?: string, track?: boolean }} [opts]
 *   track=false — без диагностических карт по меткам/id (heap-серии E02-08 не должны удерживать их).
 */
export function installProbe(ds, opts = {}) {
  const lab = opts.lab ?? null;
  const verbose = opts.verbose ?? false;
  const intervalMs = opts.intervalMs ?? 50;
  const track = opts.track ?? true;
  const tick = ds.signal(0);
  let seq = 0;

  /** @type {Map<string, { id: string, label: string, el: Element, disposed: boolean, release: () => void }>} */
  const active = new Map();
  const owned = { listeners: 0, intervals: 0, timeouts: 0, observers: 0, effects: 0 };
  const totals = { applies: 0, cleanups: 0, cleanupErrors: 0, handler: 0, effect: 0, interval: 0, observer: 0, zombie: 0 };
  /** @type {Map<string, number>} */
  const handlerByLabel = new Map();
  /** @type {Map<string, number>} */
  const cleanupsById = new Map();

  const isAck = (/** @type {string} */ label) => label.startsWith('__ack');

  ds.attribute({
    name: opts.name ?? 'probe',
    requirement: { key: 'denied', value: 'must' },
    apply({ el, value }) {
      const label = String(value);
      const id = `${label}#${++seq}`;
      const rec = { id, label, el, disposed: false, release: () => {} };
      const ack = isAck(label);
      if (!ack) totals.applies += 1;

      const onPing = () => {
        if (rec.disposed) totals.zombie += 1;
        else {
          totals.handler += 1;
          if (track) handlerByLabel.set(label, (handlerByLabel.get(label) ?? 0) + 1);
        }
      };
      el.addEventListener('probe-ping', onPing);
      owned.listeners += 1;
      const interval = setInterval(() => {
        if (rec.disposed) totals.zombie += 1;
        else totals.interval += 1;
      }, intervalMs);
      owned.intervals += 1;
      const timeout = setTimeout(() => {
        if (rec.disposed) totals.zombie += 1;
      }, 3_600_000);
      owned.timeouts += 1;
      const observer = new MutationObserver(() => {
        if (rec.disposed) totals.zombie += 1;
        else totals.observer += 1;
      });
      observer.observe(el, { attributes: true, attributeFilter: ['data-probe-touch'] });
      owned.observers += 1;
      const disposeEffect = ds.effect(() => {
        tick();
        if (rec.disposed) totals.zombie += 1;
        else if (!ack) totals.effect += 1;
      });
      owned.effects += 1;

      let released = false;
      rec.release = () => {
        if (released) return;
        released = true;
        rec.disposed = true;
        el.removeEventListener('probe-ping', onPing);
        owned.listeners -= 1;
        clearInterval(interval);
        owned.intervals -= 1;
        clearTimeout(timeout);
        owned.timeouts -= 1;
        observer.disconnect();
        owned.observers -= 1;
        disposeEffect();
        owned.effects -= 1;
        active.delete(id);
      };
      active.set(id, rec);
      if (verbose && !ack) lab?.lifecycle('apply', id);

      return () => {
        rec.release();
        if (!ack) {
          totals.cleanups += 1;
          if (track) cleanupsById.set(id, (cleanupsById.get(id) ?? 0) + 1);
          if (verbose) lab?.lifecycle('cleanup', id);
        }
        if (label.startsWith('throw')) {
          totals.cleanupErrors += 1;
          throw new Error(`controlled cleanup error ${id}`);
        }
      };
    },
  });

  const probe = {
    tick,
    /** Синхронная запись сигнала: каждый активный binding должен получить ровно один effect callback. */
    bumpTick() {
      tick(tick() + 1);
    },
    /** Контролируемое событие на элементе (не всплывает). @param {Element} el */
    ping(el) {
      el.dispatchEvent(new CustomEvent('probe-ping'));
    },
    /** Атрибут, на который подписан MutationObserver binding. @param {Element} el */
    touch(el) {
      el.setAttribute('data-probe-touch', String(Date.now()));
    },
    snapshot() {
      const ids = [...active.values()].filter((r) => !isAck(r.label));
      return {
        active: ids.length,
        detachedLive: ids.filter((r) => !r.el.isConnected).length,
        ...owned,
        ...totals,
        maxCleanupsPerId: Math.max(0, ...cleanupsById.values()),
      };
    },
    /** @param {string} label */
    handlerFor: (label) => handlerByLabel.get(label) ?? 0,
    activeIds: () => [...active.values()].filter((r) => !isAck(r.label)).map((r) => r.id),
    /** Сообщить оболочке счётчики (только когда пример явно просит). */
    report() {
      const s = probe.snapshot();
      lab?.resources({ active: s.active, listeners: s.listeners, intervals: s.intervals, timeouts: s.timeouts, observers: s.observers, effects: s.effects, zombie: s.zombie });
    },
    /**
     * Аварийная очистка собственных handles (для сценария ошибки cleanup). Возвращает число освобождённых.
     * Используется только в finally и всегда попадает в отчёт.
     */
    emergencyRelease() {
      let released = 0;
      for (const rec of [...active.values()]) {
        if (isAck(rec.label)) continue;
        rec.release();
        released += 1;
      }
      return released;
    },
  };

  let ackSeq = 0;
  /**
   * Observer acknowledgement: добавляет служебный узел data-probe="__ack…" и ждёт его apply, затем удаляет
   * и ждёт cleanup. MutationObserver доставляет записи по порядку, поэтому к этому моменту все более
   * ранние мутации документа обработаны Datastar. Ожидание ограничено timeoutMs.
   *
   * @param {Element} parent
   * @param {number} [timeoutMs]
   */
  probe.ack = async (parent, timeoutMs = 2000) => {
    const label = `__ack${++ackSeq}`;
    const marker = document.createElement('i');
    marker.hidden = true;
    marker.setAttribute('data-probe', label);
    parent.append(marker);
    await until(() => [...active.values()].some((r) => r.label === label), `ack apply ${label}`, timeoutMs);
    marker.remove();
    await until(() => ![...active.values()].some((r) => r.label === label), `ack cleanup ${label}`, timeoutMs);
  };
  return probe;
}

/**
 * Ожидание проверяемого условия по макрозадачам с жёстким пределом (не sleep фиксированной длины).
 *
 * @param {() => boolean} predicate
 * @param {string} label
 * @param {number} [timeoutMs]
 */
export async function until(predicate, label, timeoutMs = 2000) {
  const deadline = performance.now() + timeoutMs;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(`checkpoint timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * Окно наблюдения фиксированной длины — только для проверки отсутствия запоздалых callbacks
 * (таймеры освобождённых bindings), не как синхронизация.
 *
 * @param {number} ms
 */
export function observationWindow(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
