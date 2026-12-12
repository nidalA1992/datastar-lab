// E01-08: что происходит с подписками и очередью, когда эффект бросает исключение.
// Ошибки ожидаемые: пример ловит их сам и сообщает текст, а не оставляет неперехваченными.
import { signal, effect } from 'datastar';
import { lab } from 'lab';

const a = signal(1);
const b = signal(1);
const runs = { initialFail: 0, bad: 0, good: 0 };
const text = (id, v) => { document.getElementById(id).textContent = String(v); };
const show = () => { text('b-value', b()); text('runs', `${runs.bad} / ${runs.good}`); };

document.getElementById('run-sequence').addEventListener('click', () => {
  // 1. Ошибка при начальном запуске: effect() бросает синхронно, disposer не возвращается.
  let initialError = '';
  try {
    effect(() => { a(); runs.initialFail += 1; throw new Error('initial'); });
  } catch (err) {
    initialError = err.message;
  }
  const failRunsBefore = runs.initialFail;
  a(2);                                                   // подписка упавшего эффекта должна быть снята
  const initialAfterWrite = runs.initialFail - failRunsBefore;

  // 2. Ошибка в эффекте из очереди и соседний независимый consumer того же сигнала.
  effect(() => { const v = b(); runs.bad += 1; if (v === 2) throw new Error('queued'); show(); });
  effect(() => { b(); runs.good += 1; show(); });
  const r0 = { ...runs };
  let queuedError = '';
  try {
    b(2);
  } catch (err) {
    queuedError = err.message;
  }
  const r1 = { ...runs };
  // 3. Состояние после ошибки: очередь и batchDepth восстановлены, «плохой» эффект всё ещё подписан.
  b(3);
  const r2 = { ...runs };
  show();
  text('last-error', queuedError || '—');
  lab.observe('result', {
    initialError, initialRuns: failRunsBefore, initialAfterWrite,
    queuedError, badAfterError: r1.bad - r0.bad, goodAfterError: r1.good - r0.good,
    badAfterRecovery: r2.bad - r1.bad, goodAfterRecovery: r2.good - r1.good, b: b(),
  });
});
