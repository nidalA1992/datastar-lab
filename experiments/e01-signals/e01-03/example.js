// E01-03: динамические зависимости. Computed подписан только на сигналы, прочитанные в последнем вычислении.
// После flag ← false ветка A не читается — изменение A не должно будить consumer (нет stale subscription).
import { signal, computed, effect } from 'datastar';
import { lab } from 'lab';

const flag = signal(true);
const a = signal(1);
const b = signal(10);
let cCalls = 0;
let runs = 0;

const c = computed(() => { cCalls += 1; return flag() ? a() : b(); });

effect(() => {
  const value = c();
  runs += 1;
  document.getElementById('c-value').textContent = String(value);
  document.getElementById('effect-runs').textContent = String(runs);
  lab.count('consumer runs');
});

const render = () => {
  document.getElementById('flag-value').textContent = String(flag());
  document.getElementById('ab-value').textContent = `${a()} / ${b()}`;
  document.getElementById('c-calls').textContent = String(cCalls);
};
render();
lab.observe('initial', { c: c(), runs, cCalls });

document.getElementById('toggle').addEventListener('click', () => { flag(!flag()); render(); });
document.getElementById('inc-a').addEventListener('click', () => { a(a() + 1); render(); });
document.getElementById('inc-b').addEventListener('click', () => { b(b() + 1); render(); });

document.getElementById('run-sequence').addEventListener('click', () => {
  // Каждая запись — шаг; фиксируются дельты запусков consumer и вызовов getter, а также значение C.
  const steps = [
    ['A=2', () => a(2)],
    ['flag=false', () => flag(false)],
    ['A=3', () => a(3)],
    ['B=11', () => b(11)],
    ['flag=true', () => flag(true)],
    ['B=12', () => b(12)],
    ['A=4', () => a(4)],
  ];
  const trace = [];
  for (const [label, write] of steps) {
    const before = { runs, cCalls };
    write();
    trace.push(`${label}:${runs - before.runs}/${cCalls - before.cCalls}/${c()}`);
    lab.log(`${label}: consumer +${runs - before.runs}, getter +${cCalls - before.cCalls}, C=${c()}`);
  }
  render();
  // Формат шага: метка:Δconsumer/Δgetter/C.
  lab.observe('result', { trace: trace.join(' ') });
});
