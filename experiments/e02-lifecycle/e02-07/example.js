// E02-07: Reset уничтожает собственные ресурсы (через удаление узлов → cleanup Datastar) и возвращает исходное
// состояние; счётчики не обнуляются вручную. Повтор Reset даёт ту же картину.
import { attribute, effect, signal } from 'datastar';
import { lab } from 'lab';
import { installProbe, observationWindow } from 'lab/lifecycle-probe';

const probe = installProbe({ attribute, effect, signal }, { lab, verbose: true, intervalMs: 25 });
const stage = document.getElementById('stage');
const show = () => { document.getElementById('ids').textContent = probe.activeIds().join(', ') || '—'; probe.report(); };

function mount3() {
  for (const label of ['r1', 'r2', 'r3']) {
    const n = document.createElement('div');
    n.textContent = label;
    n.setAttribute('data-probe', label);
    stage.append(n);
  }
}
async function reset() {
  stage.replaceChildren();
  await probe.ack(stage);
  mount3();
  await probe.ack(stage);
}

document.getElementById('mount').addEventListener('click', async () => { mount3(); await probe.ack(stage); show(); });
document.getElementById('reset').addEventListener('click', async () => { await reset(); show(); });

document.getElementById('run-sequence').addEventListener('click', async () => {
  await probe.ack(stage);
  const base = probe.snapshot();
  mount3();
  await probe.ack(stage);
  const m = probe.snapshot();
  await reset();
  const r1 = probe.snapshot();
  await reset();
  const r2 = probe.snapshot();
  stage.replaceChildren();
  await probe.ack(stage);
  probe.bumpTick();
  await observationWindow(100);
  const end = probe.snapshot();
  show();
  lab.observe('result', {
    activeAfterMount: m.active,
    activeAfterReset1: r1.active, cleanupsAfterReset1: r1.cleanups - base.cleanups,
    activeAfterReset2: r2.active, cleanupsAfterReset2: r2.cleanups - base.cleanups,
    activeAfterUnmount: end.active, owned: end.listeners + end.intervals + end.timeouts + end.observers + end.effects,
    zombie: end.zombie, maxCleanupsPerId: end.maxCleanupsPerId, applies: end.applies - base.applies,
  });
});
