// E02 — Lifecycle & cleanup: метаданные уроков Interactive Learning Playground (DS-LAB-01.4).
// Код примеров — <id>/example.{html,js,css}; общий lab-only probe — modules/lifecycle-probe.js (read-only).
// kind: doc — официальная документация; source — вывод из pinned source; hypothesis — гипотеза до измерения.
import { DOCS, src } from '../e01-signals/scenarios.mjs';

const ENGINE = (/** @type {string} */ lines) => src('engine/engine.ts', lines);

const PROBE_NOTE = {
  kind: 'source',
  text: 'Probe `data-probe` регистрируется реальным экспортом `attribute({ name, requirement, apply })` (engine.ts L50–71): регистрация отложена через setTimeout, затем атрибут применяется к уже существующим элементам. `apply` возвращает cleanup; движок хранит его в карте removals по элементу и ключу атрибута.',
};
const ACK_NOTE = {
  kind: 'source',
  text: 'Синхронизация: `probe.ack()` добавляет служебный узел и ждёт его apply/cleanup. MutationObserver доставляет записи по порядку, поэтому все более ранние мутации к этому моменту обработаны. Это проверяемое состояние с пределом 2 с, а не sleep.',
};
const API_NOTE = {
  kind: 'doc',
  text: 'Документация описывает атрибуты, но не API плагинов `attribute()` и не жизненный цикл bindings при изменениях DOM. Всё ниже о cleanup — вывод из pinned source, проверяемый измерением.',
};

export const scenarios = [
  {
    id: 'e02-01',
    title: 'Mount узла и вложенного subtree',
    hypothesis: 'Каждый элемент с data-атрибутом получает ровно один binding; клик и запись сигнала вызывают по одной реакции на binding.',
    theory: [
      API_NOTE,
      PROBE_NOTE,
      { kind: 'source', text: 'Добавленный узел и все его потомки применяются из записи addedNodes (engine.ts L208–215); `addedApplied` предотвращает двойное применение потомка, который встречается и в записи родителя, и в своей.' },
      ACK_NOTE,
      { kind: 'hypothesis', text: 'applies 2, по 2 ресурса каждого вида, initial effect 2, clicks 1, tick → +2 effect callbacks, ping → +1 handler, zombie 0.' },
    ],
    constructs: [
      { code: "import { installProbe } from 'lab/lifecycle-probe'", text: 'Read-only модуль fixture (вкладка «Обвязка»). Получает экспорты Datastar аргументом.' },
      { code: "node.setAttribute('data-probe', 'n1')", text: 'Значение атрибута — метка binding; probe не вычисляет выражение.' },
      { code: "node.setAttribute('data-on:click', '$clicks++')", text: 'Нативный binding Datastar на том же узле.' },
      { code: 'await probe.ack(stage)', text: 'Checkpoint: Datastar обработал мутации.' },
      { code: 'probe.ping(node)', text: 'Контролируемое событие `probe-ping` без всплытия.' },
    ],
    docs: [DOCS.attributes, DOCS.attr('on')],
    sources: [
      { title: 'engine.ts L50–71: attribute()', url: ENGINE('L50-L71') },
      { title: 'engine.ts L167–244: observe (MutationObserver)', url: ENGINE('L167-L244') },
      { title: 'engine.ts L359–469: applyAttributePlugin', url: ENGINE('L359-L469') },
    ],
    expectedResult: {
      applies: 2, active: 2, listeners: 2, intervals: 2, timeouts: 2, observers: 2, effects: 2,
      initialEffectRuns: 2, clicks: 1, effectDeltaOnTick: 2, handlerDeltaOnPing: 1, zombie: 0,
    },
    expectedText: 'Два binding (узел и дочерний span), по одному ресурсу каждого вида на binding; одна реакция на каждое воздействие.',
    tasks: [
      { task: 'Добавьте второй `data-probe` на дочерний элемент через другой ключ, например оберните ещё одним span.', expect: 'applies растёт на число элементов с атрибутом.' },
      { task: 'Нажмите Mount дважды.', expect: 'Два независимых узла n1 — каждый со своим binding; клик по каждому даёт +1.' },
    ],
    limitations: ['Probe считает только свои ресурсы; внутренние ресурсы Datastar (например, listener data-on) подтверждаются поведением (клик).'],
  },
  {
    id: 'e02-02',
    title: 'Смена значения, удаление и повторная установка атрибута',
    hypothesis: 'Смена значения атрибута = cleanup старого binding + apply нового; после удаления атрибута реакции нет; запись того же значения тоже переприменяет binding.',
    theory: [
      API_NOTE,
      { kind: 'source', text: 'Запись attributes с непустым значением вызывает applyAttributePlugin; новый набор cleanup сохраняется, предыдущий выполняется (engine.ts L459–463). Удаление атрибута выполняет cleanup ключа (L227–235).' },
      { kind: 'source', text: 'MutationObserver создаёт запись attributes при каждом setAttribute, даже с тем же значением (DOM Standard), поэтому ожидается переприменение.' },
      ACK_NOTE,
      { kind: 'hypothesis', text: 'Смена v1→v2: +1 apply, +1 cleanup, ping только v2. Тот же v2: +1/+1. Смена выражения data-on:click: клик меняет только $b. После удаления: 0 активных, 0 реакций. Повторная установка: 1 активный.' },
    ],
    constructs: [
      { code: "node.setAttribute('data-probe', 'v2')", text: 'Смена значения — запись attributes.' },
      { code: "node.setAttribute('data-on:click', '$b++')", text: 'Старый listener должен быть снят.' },
      { code: "node.removeAttribute('data-probe')", text: 'Удаление binding без удаления узла.' },
    ],
    docs: [DOCS.attributes, DOCS.attr('on')],
    sources: [
      { title: 'engine.ts L216–242: attributes в observe', url: ENGINE('L216-L242') },
      { title: 'engine.ts L349–357: runAttributeCleanups', url: ENGINE('L349-L357') },
      { title: 'engine.ts L434–469: сохранение cleanup и запуск предыдущего', url: ENGINE('L434-L469') },
    ],
    expectedResult: {
      appliesAfterChange: 1, cleanupsAfterChange: 1, activeAfterChange: 1, pingV1: 0, pingV2: 1,
      sameValueApplies: 1, sameValueCleanups: 1, activeAfterSame: 1, clickA: 0, clickB: 1, a: 1, b: 1,
      activeAfterRemove: 0, handlerAfterRemove: 0, effectAfterRemove: 0, activeAfterReadd: 1, zombie: 0, maxCleanupsPerId: 1,
    },
    expectedText: 'Ровно один актуальный binding после каждой операции; удалённый не реагирует.',
    tasks: [
      { task: 'Удалите строку повторной записи того же значения.', expect: 'sameValueApplies станет 0 — проверьте, что вердикт «Отличается».' },
      { task: 'Замените смену data-on:click на `data-on:dblclick`.', expect: 'Это другой ключ атрибута: старый click-listener останется (два binding).' },
    ],
    limitations: ['Повторная запись того же значения переприменяет binding — следствие DOM Standard и реализации, не документированный контракт Datastar.'],
  },
  {
    id: 'e02-03',
    title: 'Удаление дочернего узла и целого subtree',
    hypothesis: 'После checkpoint все owned handles удалённого subtree освобождены, отсоединённые узлы не реагируют на событие, атрибут, сигнал и таймеры; cleanup без дублей.',
    theory: [
      API_NOTE,
      { kind: 'source', text: 'Для каждого удалённого элемента выполняются cleanupEls(node) и cleanupEls(node.querySelectorAll("*")) (engine.ts L195–205); cleanupEls удаляет запись removals до запуска cleanup, что исключает повторный cleanup (L114–133).' },
      ACK_NOTE,
      { kind: 'hypothesis', text: 'Удаление C1: 1 cleanup, активны P и C2. Удаление P: 2 cleanup, 0 активных, 0 ресурсов, 0 реакций и 0 zombie в окне 150 мс.' },
    ],
    constructs: [
      { code: 'c1.remove(); await probe.ack(stage)', text: 'Удаление дочернего узла.' },
      { code: 'for (const n of [parent, c1, c2]) { probe.ping(n); probe.touch(n); }', text: 'Воздействия на отсоединённые узлы: событие и атрибут под MutationObserver probe.' },
      { code: 'await observationWindow(150)', text: 'Окно наблюдения для таймеров (interval 25 мс) — не синхронизация.' },
    ],
    docs: [DOCS.attributes],
    sources: [
      { title: 'engine.ts L114–133: cleanupEls', url: ENGINE('L114-L133') },
      { title: 'engine.ts L195–205: removedNodes', url: ENGINE('L195-L205') },
    ],
    expectedResult: {
      mounted: 3, activeAfterChild: 2, cleanupsAfterChild: 1, idsAfterChild: 'P,C2', activeAfterParent: 0, cleanupsAfterParent: 2,
      listeners: 0, intervals: 0, timeouts: 0, observers: 0, effects: 0,
      handlerDelta: 0, effectDelta: 0, intervalDelta: 0, observerDelta: 0, zombie: 0, maxCleanupsPerId: 1,
    },
    expectedText: 'Все owned ресурсы возвращаются к 0; ни одного callback после dispose.',
    tasks: [
      { task: 'Перенесите C2 в stage до удаления P.', expect: 'C2 переживёт удаление P (но будет переприменён — см. E02-04).' },
      { task: 'Уберите `await probe.ack(stage)` после `parent.remove()`.', expect: 'Снимок будет сделан до обработки observer: активные bindings ещё видны — причина, по которой нужен checkpoint.' },
    ],
    limitations: ['Окно 150 мс доказывает отсутствие zombie-тиков только для interval 25 мс этого fixture.'],
  },
  {
    id: 'e02-04',
    title: 'Перенос узла между родителями',
    hypothesis: 'Перенос сохраняет DOM-узел, но не binding: каждый перенос и remove/reinsert дают cleanup + новый apply; в итоге ровно один handler.',
    theory: [
      API_NOTE,
      { kind: 'source', text: 'Перенос порождает removedNodes у старого родителя и addedNodes у нового. observe сначала выполняет cleanup, затем applyMissing для добавленного (engine.ts L195–215, L326–342). Сохранение binding identity не предполагается.' },
      { kind: 'source', text: 'Это не morph (E03): DOM-узел остаётся тем же объектом, меняется только привязка.' },
      ACK_NOTE,
      { kind: 'hypothesis', text: 'Каждая из трёх операций: +1 apply, +1 cleanup; узел тот же, id binding новый; финал: 1 активный, клик +1, ping +1.' },
    ],
    constructs: [
      { code: 'y.append(node)', text: 'Перенос: узел автоматически удаляется из X.' },
      { code: 'y.removeChild(node); y.append(node);', text: 'Remove + reinsert в одном turn — одна пачка записей observer.' },
      { code: 'identityPreserved: y.firstElementChild === node', text: 'Проверка идентичности узла (ссылка не попадает в журнал).' },
    ],
    docs: [DOCS.attributes],
    sources: [
      { title: 'engine.ts L167–244: observe', url: ENGINE('L167-L244') },
      { title: 'engine.ts L326–342: applyMissing', url: ENGINE('L326-L342') },
    ],
    expectedResult: {
      moveApply: 1, moveCleanup: 1, identityPreserved: true, idChanged: true, sameTurnApply: 1, sameTurnCleanup: 1,
      separateRemoveActive: 0, separateReinsertActive: 1, clicksDelta: 1, pingDelta: 1, active: 1, zombie: 0, maxCleanupsPerId: 1,
    },
    expectedText: 'Перенос = переприменение. Состояние, хранящееся внутри binding (например, в замыкании плагина), при переносе теряется.',
    tasks: [
      { task: 'Вставьте узел и удалите его в одном turn: `x.append(n); n.remove();`.', expect: 'По source возможен apply на отсоединённом узле с немедленным cleanup — проверьте applies/cleanups.' },
    ],
    limitations: ['Порядок записей observer для сложных перестановок не исследован; см. E03.'],
  },
  {
    id: 'e02-05',
    title: '1000 циклов mount/unmount',
    hypothesis: 'После каждого unmount owned ресурсы возвращаются к 0; монотонного роста нет; после 1000 циклов один handler на click и ping, zombie 0.',
    theory: [
      API_NOTE,
      { kind: 'source', text: 'Каждый цикл: addedNodes → apply, removedNodes → cleanup (engine.ts L195–215). Ожидается отсутствие накопления в removals и в ресурсах probe.' },
      { kind: 'source', text: 'Checkpoint после каждого шага — по счётчикам probe с пределом 2 с: 1000 действительно выполненных циклов, а не синхронная пачка DOM-операций до observer.' },
      { kind: 'hypothesis', text: 'cycles 1000, nonZeroAfterUnmount 0, maxActive 1, checkpoints «0:0 100:0 250:0 500:0 750:0 1000:0», финал 1/1/1, end-ресурсы 0, zombie 0.' },
    ],
    constructs: [
      { code: "await until(() => probe.snapshot().applies === base.applies + i, `apply ${i}`)", text: 'Ограниченное ожидание проверяемого состояния.' },
      { code: 'retained = active + listeners + intervals + timeouts + observers + effects', text: 'Удержанные ресурсы после unmount.' },
    ],
    docs: [DOCS.attributes],
    sources: [{ title: 'engine.ts L167–244: observe', url: ENGINE('L167-L244') }],
    expectedResult: {
      cycles: 1000, cleanups: 1000, nonZeroAfterUnmount: 0, maxActive: 1,
      checkpoints: '0:0 100:0 250:0 500:0 750:0 1000:0', finalClicks: 1, finalPing: 1, finalActive: 1,
      endActive: 0, endListeners: 0, endIntervals: 0, endTimeouts: 0, endObservers: 0, endEffects: 0, zombie: 0, maxCleanupsPerId: 1,
    },
    expectedText: 'Длительность выводится в журнал как справка об окружении preview и не является benchmark.',
    tasks: [
      { task: 'Уберите ожидание cleanup внутри цикла.', expect: 'Проверка удержания станет недостоверной: снимок делается до observer.' },
    ],
    limitations: [
      'Heap-серии E02-08 выполняются отдельным canonical harness (`npm run lab:heap`) без диагностической обвязки, не из Playground.',
      'Длительность цикла зависит от окружения и не сравнивается между запусками.',
    ],
  },
  {
    id: 'e02-06',
    title: 'Ошибка в cleanup',
    hypothesis: 'Наблюдение, а не предположение: по source ошибка cleanup на узле не мешает остальным cleanup того же узла, но прерывает cleanup его потомков в этой записи observer.',
    theory: [
      API_NOTE,
      { kind: 'source', text: 'cleanupEls ловит ошибку каждого cleanup, продолжает цикл по cleanup узла и в конце бросает AggregateError «Datastar attribute cleanup failed» (engine.ts L114–133).' },
      { kind: 'source', text: 'В observe вызов cleanupEls([node]) стоит перед cleanupEls(node.querySelectorAll("*")) без try (L197–199): исключение прерывает обработку — cleanup потомков не выполняется.' },
      { kind: 'hypothesis', text: 'Одна ошибка AggregateError; cleanup P выполнен (+1), второй binding P (data-attr:title) освобождён; дочерний C остаётся активным на отсоединённом узле (detachedLive 1); независимый Z работает; аварийная очистка освобождает оставшиеся handles probe.' },
    ],
    constructs: [
      { code: "parent.setAttribute('data-probe', 'throw-P')", text: 'Метка «throw-…» заставляет cleanup probe бросить ошибку после освобождения своих ресурсов.' },
      { code: "addEventListener('error', …)", text: 'Ожидаемая ошибка учитывается отдельно от неожиданных.' },
      { code: 'finally { probe.emergencyRelease() }', text: 'Внешняя аварийная очистка только собственных handles; результат публикуется отдельным наблюдением.' },
    ],
    docs: [{ title: 'Reference · Attributes — Error handling', url: 'https://data-star.dev/reference/attributes#error-handling' }],
    sources: [
      { title: 'engine.ts L114–133: cleanupEls / AggregateError', url: ENGINE('L114-L133') },
      { title: 'engine.ts L195–205: removedNodes без try', url: ENGINE('L195-L205') },
    ],
    expectedResult: {
      mounted: 3, errorCount: 1, error: 'AggregateError: Datastar attribute cleanup failed', throwingCleanups: 1, cleanupsAfterRemove: 1,
      activeAfterRemove: 2, activeIds: 'C,Z', detachedLive: 1, secondBindingDisposed: true, independentPing: 1, zombie: 0,
    },
    expectedText: 'Подтверждение гипотезы означает риск: бросающий cleanup плагина оставляет живые bindings у потомков удалённого узла.',
    tasks: [
      { task: 'Переименуйте метку в `P` (без throw).', expect: 'Ошибки нет, C освобождается вместе с P (detachedLive 0).' },
      { task: 'Поставьте `throw-C` на дочерний элемент вместо родителя.', expect: 'Ошибка возникнет на этапе потомков — сравните, что освобождено.' },
    ],
    limitations: ['Изолированный fixture; поведение других plugins при ошибке cleanup не обобщается.'],
  },
  {
    id: 'e02-07',
    title: 'Reset, повторный запуск и teardown',
    hypothesis: 'Reset освобождает собственные ресурсы через cleanup и возвращает исходное состояние; повтор даёт ту же картину; новый Run и навигация уничтожают фрейм вместе с таймерами.',
    theory: [
      API_NOTE,
      { kind: 'source', text: 'Reset реализован удалением узлов (`replaceChildren`) — освобождение идёт через cleanup Datastar, счётчики не обнуляются вручную.' },
      { kind: 'source', text: 'Каждый Run в Playground создаёт новый sandboxed iframe и удаляет предыдущий: документ, его таймеры и observers уничтожаются браузером. Автоматический тест также проверяет 5 последовательных свежих browser context.' },
      { kind: 'hypothesis', text: 'Mount 3, после каждого Reset снова 3 активных, cleanup 3 и 6; после unmount 0 активных, 0 owned, 0 zombie.' },
    ],
    constructs: [
      { code: 'stage.replaceChildren(); await probe.ack(stage)', text: 'Удаление всех узлов и checkpoint.' },
    ],
    docs: [DOCS.attributes],
    sources: [{ title: 'engine.ts L195–205: removedNodes', url: ENGINE('L195-L205') }],
    expectedResult: {
      activeAfterMount: 3, activeAfterReset1: 3, cleanupsAfterReset1: 3, activeAfterReset2: 3, cleanupsAfterReset2: 6,
      activeAfterUnmount: 0, owned: 0, zombie: 0, maxCleanupsPerId: 1, applies: 9,
    },
    expectedText: 'Reset идемпотентен по ресурсам: 3 активных после каждого Reset, 0 после unmount.',
    tasks: [
      { task: 'Замените Reset на обнуление счётчиков без удаления узлов.', expect: 'Ресурсы останутся активными — именно этого ТЗ запрещает.' },
    ],
    limitations: ['Отсутствие процессов браузера после teardown проверяет автоматический тест, не страница.'],
  },
];
