// E01-05: глобальное хранилище root — Proxy, где каждое поле объекта/массива обёрнуто в собственный signal.
// mergePatch(patch) — JSON Merge Patch: null удаляет ключ. Эффект подписан только на прочитанные поля.
import { root, mergePatch, signal, effect, beginBatch, endBatch } from 'datastar';
import { lab } from 'lab';

mergePatch({ user: { name: 'Ann', age: 30 }, list: [1, 2, 3], other: 1 });

const runs = { name: 0, age: 0, other: 0, keys: 0, join: 0, plain: 0 };
const joins = [];
const text = (id, v) => { document.getElementById(id).textContent = String(v); };
const show = () => { text('runs', Object.entries(runs).map(([k, v]) => `${k}:${v}`).join(' ')); };

effect(() => { text('user', `${root.user.name}`); runs.name += 1; show(); });      // читает только user.name
effect(() => { root.user.age; runs.age += 1; show(); });                            // только user.age
effect(() => { text('other', root.other); runs.other += 1; show(); });             // только other
effect(() => { Object.keys(root.user).length; runs.keys += 1; show(); });          // множество ключей user
effect(() => { const j = root.list.join(','); joins.push(j); text('list', j); runs.join += 1; show(); });

// Обычный JS-объект внутри signal(): глубокой реактивности нет, отслеживается только сама ссылка.
const plain = signal({ x: 1 });
effect(() => { plain().x; runs.plain += 1; show(); });

document.getElementById('age').addEventListener('click', () => { root.user.age += 1; });
document.getElementById('push').addEventListener('click', () => { root.list.push(root.list.length + 1); });

document.getElementById('run-sequence').addEventListener('click', () => {
  const trace = [];
  const step = (label, fn) => {
    const before = { ...runs };
    const j = joins.length;
    fn();
    const d = Object.keys(runs).filter((k) => runs[k] !== before[k]).map((k) => `${k}+${runs[k] - before[k]}`);
    trace.push(`${label}[${d.join(',') || '-'}]`);
    lab.log(`${label}: ${d.join(', ') || 'нет запусков'}${joins.length > j ? `; list наблюдался: ${joins.slice(j).join(' | ')}` : ''}`);
    return joins.slice(j);
  };
  step('age=31', () => { root.user.age = 31; });
  step('other=2', () => { root.other = 2; });
  step('user=same', () => { root.user = { name: 'Ann', age: 31 }; });
  step('user.name=Bob', () => { root.user = { name: 'Bob', age: 31 }; });
  step('add email', () => { root.user.email = 'a@example.invalid'; });
  step('patch email=null', () => mergePatch({ user: { email: null } }));
  step('list[0]=10', () => { root.list[0] = 10; });
  step('push 4', () => { root.list.push(4); });
  const spliced = step('splice', () => { root.list.splice(0, 1); });
  const batched = step('batch splice', () => { beginBatch(); try { root.list.splice(0, 1); } finally { endBatch(); } });
  step('patch other=null', () => mergePatch({ other: null }));
  step('plain.x=2', () => { plain().x = 2; });
  lab.observe('result', {
    trace: trace.join(' '),
    splicedStates: spliced.join(' | '),
    batchedStates: batched.join(' | '),
    otherAfterDelete: document.getElementById('other').textContent,
    hasOther: Object.hasOwn(root, 'other') ? 'yes' : 'no',
    list: root.list.join(','),
  });
});
