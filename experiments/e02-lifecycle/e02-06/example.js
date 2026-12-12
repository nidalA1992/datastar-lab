// E02-06: cleanup одного binding бросает контролируемую ошибку. Что происходит с остальными cleanup
// того же узла, его subtree и независимыми bindings? Наблюдаем, не предполагая глобального восстановления.
import { attribute, effect, signal, root } from 'datastar';
import { lab } from 'lab';
import { installProbe, until } from 'lab/lifecycle-probe';

const probe = installProbe({ attribute, effect, signal }, { lab, verbose: true });
const stage = document.getElementById('stage');
const show = () => { document.getElementById('snapshot').textContent = JSON.stringify(probe.snapshot()); probe.report(); };
const errors = [];
// Ожидаемая ошибка приходит из callback MutationObserver Datastar как неперехваченная; учитываем её отдельно.
addEventListener('error', (e) => { errors.push(e.error instanceof Error ? `${e.error.name}: ${e.error.message}` : String(e.message)); });

document.getElementById('run-sequence').addEventListener('click', async () => {
  let emergencyReleased = 0;
  try {
    await probe.ack(stage);
    const parent = document.createElement('div');
    parent.id = 'P';
    parent.setAttribute('data-probe', 'throw-P');
    parent.setAttribute('data-attr:title', '$label');      // второй binding на том же узле (не трогает детей)
    const child = document.createElement('span');
    child.setAttribute('data-probe', 'C');
    parent.append(child);
    const independent = document.createElement('div');
    independent.textContent = 'Z';
    independent.setAttribute('data-probe', 'Z');
    stage.append(parent, independent);
    await probe.ack(stage);
    const mounted = probe.snapshot();

    parent.remove();
    await until(() => errors.length > 0, 'ожидаемая ошибка cleanup');
    await probe.ack(stage);                                // observer продолжает работать после ошибки
    const after = probe.snapshot();
    const ids = probe.activeIds().map((id) => id.split('#')[0]).join(',');

    root.label = 'changed';                                // освобождён ли второй binding отсоединённого узла
    const secondBindingDisposed = parent.getAttribute('title') === 'text';
    const h0 = probe.snapshot().handler;
    probe.ping(independent);
    const independentPing = probe.snapshot().handler - h0;
    show();
    lab.observe('result', {
      mounted: mounted.active,
      errorCount: errors.length, error: errors[0],
      throwingCleanups: after.cleanupErrors,
      cleanupsAfterRemove: after.cleanups - mounted.cleanups,
      activeAfterRemove: after.active, activeIds: ids, detachedLive: after.detachedLive,
      secondBindingDisposed, independentPing, zombie: after.zombie,
    });
  } finally {
    // Аварийная очистка только собственных handles probe, оставшихся от отсоединённого subtree.
    emergencyReleased = probe.emergencyRelease();
    const s = probe.snapshot();
    lab.observe('emergency', { released: emergencyReleased, active: s.active, listeners: s.listeners, intervals: s.intervals, effects: s.effects });
    document.getElementById('error').textContent = errors[0] ?? '—';
    show();
  }
});
