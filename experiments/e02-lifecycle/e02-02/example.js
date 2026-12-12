// E02-02: смена значения data-атрибута — это cleanup старого binding и apply нового.
// Проверяем, что после смены работает только актуальный handler, а после удаления — ни одного.
import { attribute, effect, signal, root } from 'datastar';
import { lab } from 'lab';
import { installProbe } from 'lab/lifecycle-probe';

const probe = installProbe({ attribute, effect, signal }, { lab, verbose: true });
const stage = document.getElementById('stage');
const show = () => { document.getElementById('ids').textContent = probe.activeIds().join(', ') || '—'; probe.report(); };

document.getElementById('run-sequence').addEventListener('click', async () => {
  await probe.ack(stage);
  const node = document.createElement('div');
  node.textContent = 'node';
  node.setAttribute('data-probe', 'v1');
  node.setAttribute('data-on:click', '$a++');
  stage.append(node);
  await probe.ack(stage);
  const s0 = probe.snapshot();
  node.click();                                         // $a = 1

  node.setAttribute('data-probe', 'v2');                // смена значения
  await probe.ack(stage);
  const s1 = probe.snapshot();
  probe.ping(node);
  const pingV1 = probe.handlerFor('v1');
  const pingV2 = probe.handlerFor('v2');

  node.setAttribute('data-probe', 'v2');                // то же значение ещё раз
  await probe.ack(stage);
  const s2 = probe.snapshot();

  node.setAttribute('data-on:click', '$b++');           // смена выражения обработчика
  await probe.ack(stage);
  const a0 = root.a;
  const b0 = root.b;
  node.click();
  const clickA = root.a - a0;
  const clickB = root.b - b0;

  node.removeAttribute('data-probe');                   // удаление binding
  await probe.ack(stage);
  const s3 = probe.snapshot();
  const h0 = probe.snapshot().handler;
  probe.ping(node);
  probe.bumpTick();
  const afterRemove = probe.snapshot();

  node.setAttribute('data-probe', 'v3');                // повторная установка
  await probe.ack(stage);
  const s4 = probe.snapshot();
  show();
  lab.observe('result', {
    appliesAfterChange: s1.applies - s0.applies, cleanupsAfterChange: s1.cleanups - s0.cleanups, activeAfterChange: s1.active,
    pingV1, pingV2,
    sameValueApplies: s2.applies - s1.applies, sameValueCleanups: s2.cleanups - s1.cleanups, activeAfterSame: s2.active,
    clickA, clickB, a: root.a, b: root.b,
    activeAfterRemove: s3.active, handlerAfterRemove: afterRemove.handler - h0, effectAfterRemove: afterRemove.effect - s3.effect,
    activeAfterReadd: s4.active, zombie: s4.zombie, maxCleanupsPerId: s4.maxCleanupsPerId,
  });
});
