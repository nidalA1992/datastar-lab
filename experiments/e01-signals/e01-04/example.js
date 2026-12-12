// E01-04: beginBatch/endBatch откладывают запуск эффектов до внешнего endBatch.
// Без batch каждая запись сразу выполняет очередь эффектов (flush) — подписчик видит промежуточное состояние.
import { signal, effect, beginBatch, endBatch } from 'datastar';
import { lab } from 'lab';

const a = signal(1);
const b = signal(10);
let runs = 0;
const observed = [];

effect(() => {
  const sum = a() + b();
  runs += 1;
  observed.push(sum);
  document.getElementById('effect-runs').textContent = String(runs);
  document.getElementById('observed').textContent = observed.join(', ');
  lab.count('effect runs');
});
const render = () => { document.getElementById('ab-value').textContent = `${a()} / ${b()}`; };
render();

// Баланс batch гарантируется try/finally: исключение внутри не должно оставить batchDepth > 0.
function batch(fn) {
  beginBatch();
  try {
    return fn();
  } finally {
    endBatch();
  }
}

document.getElementById('no-batch').addEventListener('click', () => { a(a() + 1); b(b() + 1); render(); });
document.getElementById('with-batch').addEventListener('click', () => { batch(() => { a(a() + 1); b(b() + 1); }); render(); });

document.getElementById('run-sequence').addEventListener('click', () => {
  const mark = () => ({ runs, seen: observed.length });
  const delta = (m) => ({ runs: runs - m.runs, seen: observed.slice(m.seen).join(',') });

  // 1. Без batch: две записи — два flush.
  let m = mark();
  a(2); b(11);
  const plain = delta(m);

  // 2. В batch: эффект не запускается до endBatch; прямое чтение внутри batch — измеряется.
  m = mark();
  beginBatch();
  a(3); b(12);
  const runsInsideBatch = runs - m.runs;
  const readInsideBatch = a();
  endBatch();
  const batched = delta(m);

  // 3. Вложенный batch: внутренний endBatch не выполняет flush.
  m = mark();
  beginBatch();
  beginBatch();
  a(4);
  endBatch();
  const runsAfterInnerEnd = runs - m.runs;
  b(13);
  endBatch();
  const nested = delta(m);

  // 4. Исключение внутри batch: finally закрывает batch, эффект выполняется один раз.
  m = mark();
  let caught = '';
  try {
    batch(() => { a(5); throw new Error('внутри batch'); });
  } catch (err) {
    caught = err.message;
  }
  const afterThrow = delta(m);
  m = mark();
  a(6);                                    // depth сбалансирован → запись снова вызывает flush сразу
  const afterBalanced = delta(m);

  render();
  lab.observe('result', {
    plainRuns: plain.runs, plainSeen: plain.seen,
    batchRunsInside: runsInsideBatch, batchReadInside: readInsideBatch, batchRuns: batched.runs, batchSeen: batched.seen,
    nestedRunsAfterInner: runsAfterInnerEnd, nestedRuns: nested.runs, nestedSeen: nested.seen,
    throwCaught: caught, throwRuns: afterThrow.runs, throwSeen: afterThrow.seen,
    balancedRuns: afterBalanced.runs, balancedSeen: afterBalanced.seen,
  });
});
