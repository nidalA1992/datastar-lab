// E01-02: «ромб» зависимостей. T зависит от S двумя путями (через L и R).
// Вопросы: увидит ли эффект смесь старого L и нового R (glitch)? Сколько раз вызываются getter'ы?
// Ленив ли computed без подписчика и кеширует ли он значение при повторном чтении?
import { signal, computed, effect } from 'datastar';
import { lab } from 'lab';

const calls = { l: 0, r: 0, t: 0, l2: 0, r2: 0, t2: 0 };
const s = signal(2);

// Граф 1: с подписчиком-эффектом.
const l = computed(() => { calls.l += 1; return s() * 2; });
const r = computed(() => { calls.r += 1; return s() + 3; });
const t = computed(() => { calls.t += 1; return l() + r(); });

// Граф 2: те же формулы, но без единого эффекта — только ручные чтения.
const l2 = computed(() => { calls.l2 += 1; return s() * 2; });
const r2 = computed(() => { calls.r2 += 1; return s() + 3; });
const t2 = computed(() => { calls.t2 += 1; return l2() + r2(); });

const lazyBeforeRead = calls.t2;          // computed ещё ни разу не читали
const firstRead = t2();
const afterFirstRead = calls.t2;
t2();                                     // повторное чтение без изменений
const afterRepeatRead = calls.t2;

let effectRuns = 0;
let glitches = 0;
const seen = [];
effect(() => {
  const total = t();
  effectRuns += 1;
  // Наблюдение внутри эффекта: T обязан равняться L + R текущего S.
  const consistent = total === l() + r() && total === s() * 2 + s() + 3;
  if (!consistent) glitches += 1;
  seen.push(total);
  document.getElementById('t-value').textContent = String(total);
  document.getElementById('effect-runs').textContent = String(effectRuns);
  document.getElementById('glitches').textContent = String(glitches);
  lab.count('effect runs');
});

const render = () => {
  document.getElementById('s-value').textContent = String(s());
  document.getElementById('calls').textContent = `${calls.l} / ${calls.r} / ${calls.t}`;
};
render();
lab.observe('initial', { t: t(), effectRuns, l: calls.l, r: calls.r, tCalls: calls.t, lazyBeforeRead, afterFirstRead, afterRepeatRead, firstRead });

document.getElementById('set-s-4').addEventListener('click', () => { s(4); render(); lab.log(`S ← 4, T=${t()}`); });
document.getElementById('read-t').addEventListener('click', () => { const before = calls.t; t(); render(); lab.log(`повторное чтение T: вызовов getter +${calls.t - before}`); });

document.getElementById('run-sequence').addEventListener('click', () => {
  const before = { ...calls, effectRuns, seen: seen.length };
  s(4);
  const afterWrite = { ...calls };
  const unsubscribedT = t2();             // ленивое вычисление графа 2 только сейчас
  render();
  lab.observe('result', {
    t: t(),
    effectDelta: effectRuns - before.effectRuns,
    lDelta: afterWrite.l - before.l,
    rDelta: afterWrite.r - before.r,
    tDelta: afterWrite.t - before.t,
    observed: seen.slice(before.seen).join(','),
    glitches,
    unsubscribedDeltaAfterWrite: afterWrite.t2 - before.t2 + afterWrite.l2 - before.l2 + afterWrite.r2 - before.r2,
    unsubscribedT,
    unsubscribedDeltaAfterRead: calls.t2 - before.t2,
    lazyBeforeRead, afterFirstRead, afterRepeatRead,
  });
});
