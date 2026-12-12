// E02-04: перенос узла — это removedNodes + addedNodes. По source ожидается cleanup и повторный apply,
// т. е. новый binding на том же DOM-узле. Это не morph (E03): узел не пересоздаётся.
import { attribute, effect, signal, root } from 'datastar';
import { lab } from 'lab';
import { installProbe } from 'lab/lifecycle-probe';

const probe = installProbe({ attribute, effect, signal }, { lab, verbose: true });
const stage = document.getElementById('stage');
const x = document.getElementById('x');
const y = document.getElementById('y');
const show = () => { document.getElementById('ids').textContent = probe.activeIds().join(', ') || '—'; probe.report(); };

document.getElementById('run-sequence').addEventListener('click', async () => {
  await probe.ack(stage);
  const node = document.createElement('span');
  node.textContent = ' N ';
  node.setAttribute('data-probe', 'N');
  node.setAttribute('data-on:click', '$clicks++');
  x.append(node);
  await probe.ack(stage);
  const s0 = probe.snapshot();
  const id0 = probe.activeIds()[0];

  y.append(node);                                  // перенос X → Y в одном turn
  await probe.ack(stage);
  const s1 = probe.snapshot();
  const id1 = probe.activeIds()[0];
  const identityPreserved = y.firstElementChild === node;

  y.removeChild(node);                             // remove + reinsert в одном turn
  y.append(node);
  await probe.ack(stage);
  const s2 = probe.snapshot();

  node.remove();                                   // remove … reinsert в разных turns
  await probe.ack(stage);
  const s3 = probe.snapshot();
  x.append(node);
  await probe.ack(stage);
  const s4 = probe.snapshot();

  const c0 = root.clicks;
  node.click();
  const clicksDelta = root.clicks - c0;
  const h0 = probe.snapshot().handler;
  probe.ping(node);
  const pingDelta = probe.snapshot().handler - h0;
  show();
  lab.observe('result', {
    moveApply: s1.applies - s0.applies, moveCleanup: s1.cleanups - s0.cleanups, identityPreserved, idChanged: id0 !== id1,
    sameTurnApply: s2.applies - s1.applies, sameTurnCleanup: s2.cleanups - s1.cleanups,
    separateRemoveActive: s3.active, separateReinsertActive: s4.active,
    clicksDelta, pingDelta, active: probe.snapshot().active, zombie: probe.snapshot().zombie, maxCleanupsPerId: s4.maxCleanupsPerId,
  });
});
