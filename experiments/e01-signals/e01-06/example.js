// E01-06: effect() возвращает disposer. Его вызов отписывает эффект от всех зависимостей.
// Функция, которую возвращает тело эффекта, Datastar не вызывает (в отличие, например, от React useEffect) — измеряем.
import { signal, effect } from 'datastar';
import { lab } from 'lab';

const a = signal(1);
let e1 = 0;
let e2 = 0;
let returnedCleanupCalls = 0;
const text = (id, v) => { document.getElementById(id).textContent = String(v); };

const disposeE1 = effect(() => {
  text('a-value', a());
  e1 += 1;
  text('e1-runs', e1);
  return () => { returnedCleanupCalls += 1; };   // значение, возвращённое телом эффекта
});
effect(() => { a(); e2 += 1; text('e2-runs', e2); });

document.getElementById('inc-a').addEventListener('click', () => a(a() + 1));
document.getElementById('dispose').addEventListener('click', () => { disposeE1(); lab.log('E1 освобождён'); });

document.getElementById('run-sequence').addEventListener('click', () => {
  const snap = () => `${e1}/${e2}`;
  const trace = [`initial:${snap()}`];
  a(2); trace.push(`A=2:${snap()}`);
  disposeE1(); trace.push(`dispose:${snap()}`);
  a(3); trace.push(`A=3:${snap()}`);
  let repeatError = 'none';
  try {
    disposeE1();                                  // повторный dispose: поведение измеряется
  } catch (err) {
    repeatError = err.name;
  }
  trace.push(`dispose2:${snap()}`);
  a(4); trace.push(`A=4:${snap()}`);
  // Формат: шаг:запуски E1/запуски E2 (накопительно).
  lab.observe('result', { trace: trace.join(' '), repeatError, returnedCleanupCalls, a: a() });
});
