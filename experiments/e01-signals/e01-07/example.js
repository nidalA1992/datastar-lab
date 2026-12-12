// E01-07: тот же store через HTML (data-signals/data-computed/data-text/data-effect/data-on) и через JS API.
// Атрибуты уже применены: bootstrap запускает этот модуль после события datastar-ready.
import { root, effect } from 'datastar';
import { lab } from 'lab';

// Три разные метрики: изменения DOM (MutationObserver), запуски эффектов JS API, запуски data-effect.
const mutations = { count: 0, double: 0, other: 0 };
for (const id of Object.keys(mutations)) {
  new MutationObserver((records) => { mutations[id] += records.length; })
    .observe(document.getElementById(id), { childList: true, characterData: true, subtree: true });
}
const api = { count: 0, other: 0 };
effect(() => { root.count; api.count += 1; });
effect(() => { root.other; api.other += 1; });

const textOf = (id) => document.getElementById(id).textContent;
lab.observe('initial', { count: textOf('count'), double: textOf('double'), other: textOf('other'), htmlEffect: window.htmlEffectRuns });

const snapshot = () => ({
  count: textOf('count'), double: textOf('double'), other: textOf('other'),
  mCount: mutations.count, mDouble: mutations.double, mOther: mutations.other,
  apiCount: api.count, apiOther: api.other, htmlEffect: window.htmlEffectRuns,
});

document.getElementById('run-sequence').addEventListener('click', async () => {
  const before = snapshot();
  // Настоящий пользовательский путь: click → data-on:click → $count++ → data-text/data-computed.
  document.getElementById('inc').click();
  document.getElementById('inc').click();
  // MutationObserver доставляет записи микрозадачей; ждём проверяемое состояние DOM с ограничением.
  const deadline = performance.now() + 2000;
  while ((textOf('count') !== String(Number(before.count) + 2) || mutations.count < before.mCount + 2) && performance.now() < deadline) {
    await new Promise((r) => setTimeout(r, 0));
  }
  await new Promise((r) => setTimeout(r, 0));
  const after = snapshot();
  lab.observe('result', {
    count: after.count, double: after.double, other: after.other,
    countMutations: after.mCount - before.mCount,
    doubleMutations: after.mDouble - before.mDouble,
    otherMutations: after.mOther - before.mOther,
    apiCountRuns: after.apiCount - before.apiCount,
    apiOtherRuns: after.apiOther - before.apiOther,
    htmlEffectRuns: after.htmlEffect - before.htmlEffect,
  });
});
