// E02-05: 1000 реально выполненных циклов. После каждого mount ждём apply, после каждого unmount — cleanup
// (checkpoint по состоянию probe с ограничением), а не пачку синхронных DOM-операций до observer.
import { attribute, effect, signal, root } from 'datastar';
import { lab } from 'lab';
import { installProbe, until, observationWindow } from 'lab/lifecycle-probe';

const CYCLES = 1000;
const CHECKPOINTS = new Set([100, 250, 500, 750, 1000]);   // формат «цикл:удержано ресурсов»
const probe = installProbe({ attribute, effect, signal }, { lab, verbose: false, intervalMs: 1000 });
const stage = document.getElementById('stage');
const show = (i) => { document.getElementById('cycle').textContent = String(i); document.getElementById('snapshot').textContent = JSON.stringify(probe.snapshot()); };

function makeNode(i) {
  const node = document.createElement('div');
  node.textContent = `cycle ${i}`;
  node.setAttribute('data-probe', 'cycle');
  node.setAttribute('data-on:click', '$clicks++');
  return node;
}

document.getElementById('run-sequence').addEventListener('click', async () => {
  await probe.ack(stage);
  const base = probe.snapshot();
  const started = performance.now();
  const checkpoints = ['0:0'];
  let nonZeroAfterUnmount = 0;
  let maxActive = 0;
  for (let i = 1; i <= CYCLES; i++) {
    const node = makeNode(i);
    stage.append(node);
    await until(() => probe.snapshot().applies === base.applies + i, `apply ${i}`);
    maxActive = Math.max(maxActive, probe.snapshot().active);
    node.remove();
    await until(() => probe.snapshot().cleanups === base.cleanups + i, `cleanup ${i}`);
    const s = probe.snapshot();
    const retained = s.active + s.listeners + s.intervals + s.timeouts + s.observers + s.effects;
    if (retained !== 0) nonZeroAfterUnmount += 1;
    if (CHECKPOINTS.has(i)) {
      checkpoints.push(`${i}:${retained}`);
      show(i);
      probe.report();
    }
  }
  const durationMs = Math.round(performance.now() - started);
  // Финальная проверка: один mount → ровно один handler на click и на ping.
  const node = makeNode(CYCLES + 1);
  stage.append(node);
  await probe.ack(stage);
  const c0 = root.clicks;
  node.click();
  const h0 = probe.snapshot().handler;
  probe.ping(node);
  const final = { clicks: root.clicks - c0, ping: probe.snapshot().handler - h0, active: probe.snapshot().active };
  node.remove();
  await probe.ack(stage);
  probe.bumpTick();
  await observationWindow(100);
  const end = probe.snapshot();
  show(CYCLES);
  probe.report();
  lab.log(`1000 циклов за ${durationMs} мс (окружение preview; не benchmark)`);
  lab.observe('result', {
    cycles: end.applies - base.applies - 1,
    cleanups: end.cleanups - base.cleanups - 1,
    nonZeroAfterUnmount, maxActive,
    checkpoints: checkpoints.join(' '),
    finalClicks: final.clicks, finalPing: final.ping, finalActive: final.active,
    endActive: end.active, endListeners: end.listeners, endIntervals: end.intervals, endTimeouts: end.timeouts,
    endObservers: end.observers, endEffects: end.effects, zombie: end.zombie, maxCleanupsPerId: end.maxCleanupsPerId,
  });
  lab.observe('duration', { ms: durationMs });
});
