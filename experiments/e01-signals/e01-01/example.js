// E01-01: два независимых сигнала и по одному эффекту на каждый.
// signal/effect — реальные экспорты pinned bundle Datastar v1.0.5 (не документированный stable API).
import { signal, effect } from 'datastar';
import { lab } from 'lab';

const a = signal(1);   // A = 1
const b = signal(10);  // B = 10

let eaRuns = 0;
let ebRuns = 0;
const text = (id, value) => { document.getElementById(id).textContent = String(value); };

// EA читает только a(): чтение внутри effect создаёт подписку EA → A.
effect(() => {
  const value = a();
  eaRuns += 1;
  text('a-value', value);
  text('ea-runs', eaRuns);
  lab.count('EA runs');
});

// EB читает только b().
effect(() => {
  const value = b();
  ebRuns += 1;
  text('b-value', value);
  text('eb-runs', ebRuns);
  lab.count('EB runs');
});

// Начальный запуск: effect() выполняет функцию сразу (initial run), до любых изменений.
lab.observe('initial', { a: a(), b: b(), ea: eaRuns, eb: ebRuns });

// Вызов сигнала с аргументом — запись; возвращает true, если значение изменилось (сравнение через !==).
function step(label, write) {
  const changed = write();
  const snapshot = { changed, a: a(), b: b(), ea: eaRuns, eb: ebRuns };
  lab.log(`${label}: changed=${changed} A=${snapshot.a} B=${snapshot.b} EA=${eaRuns} EB=${ebRuns}`);
  return snapshot;
}

document.getElementById('set-a-2').addEventListener('click', () => step('A ← 2', () => a(2)));
document.getElementById('set-b-11').addEventListener('click', () => step('B ← 11', () => b(11)));
document.getElementById('repeat-b-11').addEventListener('click', () => step('B ← 11 (повтор)', () => b(11)));

document.getElementById('run-sequence').addEventListener('click', () => {
  const start = { ea: eaRuns, eb: ebRuns };
  const s1 = step('A ← 2', () => a(2));
  const s2 = step('B ← 11', () => b(11));
  const s3 = step('B ← 11 (повтор)', () => b(11));
  // Дельты относительно старта сценария: тест сверяет их со своим независимым ожиданием.
  lab.observe('result', {
    aChanged: s1.changed, bChanged: s2.changed, repeatChanged: s3.changed,
    eaAfterA: s1.ea - start.ea, ebAfterA: s1.eb - start.eb,
    eaAfterB: s2.ea - s1.ea, ebAfterB: s2.eb - s1.eb,
    eaAfterRepeat: s3.ea - s2.ea, ebAfterRepeat: s3.eb - s2.eb,
    a: s3.a, b: s3.b,
  });
});
