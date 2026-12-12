// E02-08 heap harness (DS-LAB-01.4 §4). Три режима с одинаковой формой fixture и одинаковой асинхронной
// структурой цикла: native — DOM без Datastar; datastar — тот же узел с минимальным data-probe (без lab);
// leak — positive control: native + удержание удалённых узлов с payload 4 KiB в V8 heap (ограничено).
// Управляется только из scripts/lab-heap.mjs через window.heapLab; на странице ничего не измеряется.
const MODES = new Set(['native', 'datastar', 'leak']);
const MAX_RETAINED = 1200;
const PAYLOAD_DOUBLES = 512;   // 512 × 8 байт = 4 KiB на удержанный узел

const mode = new URLSearchParams(location.search).get('mode') ?? '';
const stage = document.getElementById('stage');
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
/** @type {any[]} */
let retained = [];
let total = 0;
let probe = null;
let until = null;

async function setup() {
  if (!MODES.has(mode)) throw new Error(`unknown mode ${mode}`);
  document.getElementById('mode').textContent = mode;
  if (mode === 'datastar') {
    const ds = await import('/vendor/datastar/datastar.js');
    const m = await import('/experiments/e02/modules/lifecycle-probe.js');
    probe = m.installProbe(ds, { intervalMs: 1000, track: false });   // без диагностических карт
    until = m.until;
    await probe.ack(stage);
  }
}

/**
 * Payload positive control, гарантированно лежащий в V8 heap: упакованный массив double
 * (PAYLOAD_DOUBLES × 8 байт). Строковые варианты не подошли: 'x'.repeat()/Array(n).join() V8 хранит
 * компактно, а строки TextDecoder Blink делает external (вне usedSize) — три trial-прогона INVALID, см. отчёт.
 *
 * @param {number} seed
 */
function payload(seed) {
  return Array.from({ length: PAYLOAD_DOUBLES }, (_, i) => seed + i / PAYLOAD_DOUBLES);
}

function makeNode(i) {
  const node = document.createElement('div');
  node.className = 'cycle';
  node.textContent = `cycle ${i}`;
  if (mode === 'datastar') node.setAttribute('data-probe', 'heap');
  return node;
}

/** @param {number} n */
async function cycles(n) {
  for (let k = 0; k < n; k++) {
    total += 1;
    const node = makeNode(total);
    const base = probe?.snapshot();
    stage.append(node);
    if (probe) await until(() => probe.snapshot().applies === base.applies + 1, `apply ${total}`);
    else await turn();
    node.remove();
    if (probe) await until(() => probe.snapshot().cleanups === base.cleanups + 1, `cleanup ${total}`);
    else await turn();
    if (mode === 'leak') {
      if (retained.length >= MAX_RETAINED) throw new Error('leak control limit');
      node.payload = payload(total);
      retained.push(node);
    }
  }
  document.getElementById('cycles').textContent = String(total);
  const s = probe?.snapshot();
  return { total, retained: retained.length, active: s ? s.active + s.listeners + s.intervals + s.timeouts + s.observers + s.effects : 0, zombie: s?.zombie ?? 0 };
}

function release() {
  retained = [];
}

window.heapLab = Object.freeze({ ready: setup(), cycles, release, mode });
