// E02-03: удаление узла освобождает bindings всего удалённого subtree (engine.ts: removedNodes →
// cleanupEls(node) и cleanupEls(node.querySelectorAll('*'))). Отсоединённые узлы больше не реагируют.
import { attribute, effect, signal } from 'datastar';
import { lab } from 'lab';
import { installProbe, observationWindow } from 'lab/lifecycle-probe';

const probe = installProbe({ attribute, effect, signal }, { lab, verbose: true, intervalMs: 25 });
const stage = document.getElementById('stage');
const show = () => { document.getElementById('snapshot').textContent = JSON.stringify(probe.snapshot()); probe.report(); };
const el = (id, label) => { const n = document.createElement('div'); n.id = id; n.textContent = id; n.setAttribute('data-probe', label); return n; };

document.getElementById('run-sequence').addEventListener('click', async () => {
  await probe.ack(stage);
  const parent = el('P', 'P');
  const c1 = el('C1', 'C1');
  const c2 = el('C2', 'C2');
  parent.append(c1, c2);
  stage.append(parent);
  await probe.ack(stage);
  const mounted = probe.snapshot();

  c1.remove();
  await probe.ack(stage);
  const afterChild = probe.snapshot();
  const idsAfterChild = probe.activeIds().map((id) => id.split('#')[0]).join(',');

  parent.remove();
  await probe.ack(stage);
  const afterParent = probe.snapshot();

  // Контролируемые воздействия на отсоединённые узлы: событие, атрибут под observer, сигнал, окно таймеров.
  for (const n of [parent, c1, c2]) { probe.ping(n); probe.touch(n); }
  probe.bumpTick();
  await observationWindow(150);
  const end = probe.snapshot();
  show();
  lab.observe('result', {
    mounted: mounted.active,
    activeAfterChild: afterChild.active, cleanupsAfterChild: afterChild.cleanups - mounted.cleanups, idsAfterChild,
    activeAfterParent: afterParent.active, cleanupsAfterParent: afterParent.cleanups - afterChild.cleanups,
    listeners: end.listeners, intervals: end.intervals, timeouts: end.timeouts, observers: end.observers, effects: end.effects,
    handlerDelta: end.handler - afterParent.handler, effectDelta: end.effect - afterParent.effect,
    intervalDelta: end.interval - afterParent.interval, observerDelta: end.observer - afterParent.observer,
    zombie: end.zombie, maxCleanupsPerId: end.maxCleanupsPerId,
  });
});
