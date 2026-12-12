// E02-01: один binding на узел. Mount узла с дочерним элементом → Datastar применяет data-* через
// MutationObserver; probe регистрирует ресурсы каждого binding. Клик и запись сигнала дают ровно одну реакцию.
import { attribute, effect, signal, root } from 'datastar';
import { lab } from 'lab';
import { installProbe } from 'lab/lifecycle-probe';

const probe = installProbe({ attribute, effect, signal }, { lab, verbose: true });
const stage = document.getElementById('stage');
const show = () => { document.getElementById('snapshot').textContent = JSON.stringify(probe.snapshot()); probe.report(); };
let node = null;

function mount() {
  node = document.createElement('div');
  node.id = 'n1';
  node.textContent = 'n1';
  node.setAttribute('data-probe', 'n1');
  node.setAttribute('data-on:click', '$clicks++');
  const child = document.createElement('span');
  child.id = 'n1c';
  child.setAttribute('data-probe', 'n1c');
  child.textContent = ' · child';
  node.append(child);
  stage.append(node);
}

document.getElementById('mount').addEventListener('click', async () => { mount(); await probe.ack(stage); show(); });
document.getElementById('unmount').addEventListener('click', async () => { node?.remove(); await probe.ack(stage); show(); });
document.getElementById('tick').addEventListener('click', () => { probe.bumpTick(); show(); });

document.getElementById('run-sequence').addEventListener('click', async () => {
  await probe.ack(stage);                         // plugin установлен, предыдущие мутации обработаны
  const base = probe.snapshot();
  mount();
  await probe.ack(stage);
  const mounted = probe.snapshot();
  const clicksBefore = root.clicks;
  node.click();                                   // data-on:click на смонтированном узле
  const clicks = root.clicks - clicksBefore;
  const e0 = probe.snapshot().effect;
  probe.bumpTick();
  const effectDelta = probe.snapshot().effect - e0;
  const h0 = probe.snapshot().handler;
  probe.ping(node);                               // не всплывает: только listener самого n1
  const pingDelta = probe.snapshot().handler - h0;
  show();
  lab.observe('result', {
    applies: mounted.applies - base.applies,
    active: mounted.active,
    listeners: mounted.listeners, intervals: mounted.intervals, timeouts: mounted.timeouts,
    observers: mounted.observers, effects: mounted.effects,
    initialEffectRuns: mounted.effect - base.effect,
    clicks, effectDeltaOnTick: effectDelta, handlerDeltaOnPing: pingDelta,
    zombie: probe.snapshot().zombie,
  });
});
