// E01 — Reactive engine: метаданные уроков Interactive Learning Playground (DS-LAB-01.4).
// Код примеров лежит рядом в <id>/example.{html,js,css} и показывается без изменений.
// kind утверждений: doc — официальная документация; source — вывод из pinned source; hypothesis — гипотеза
// до измерения. Фактические измерения — только в evidence (reports/review/DS-LAB-01.4/), не здесь.

export const PINNED = 'fb03989a5fbb5584d15198e1a4bac151a848ef08';
const SRC = `https://github.com/starfederation/datastar/blob/${PINNED}/library/src`;
export const src = (/** @type {string} */ file, /** @type {string} */ lines) => `${SRC}/${file}#${lines}`;

export const DOCS = Object.freeze({
  signals: { title: 'Guide · Reactive Signals', url: 'https://data-star.dev/guide/reactive_signals' },
  attributes: { title: 'Reference · Attributes', url: 'https://data-star.dev/reference/attributes' },
  expressions: { title: 'Guide · Datastar Expressions', url: 'https://data-star.dev/guide/datastar_expressions' },
  attr: (/** @type {string} */ name) => ({ title: `Reference · data-${name}`, url: `https://data-star.dev/reference/attributes#data-${name}` }),
});

/** Общая оговорка для уроков, использующих JS API. */
export const JS_API_NOTE = {
  kind: 'doc',
  text: 'Официальная документация (data-star.dev, проверено 12.12.2026) описывает реактивность через data-* атрибуты и не документирует JS API `signal()`, `computed()`, `effect()`, `beginBatch()`/`endBatch()`, `root`, `mergePatch()`, `attribute()`. Эти функции реально экспортируются pinned bundle v1.0.5, но это не stable documented API: их семантика здесь выводится из pinned source и проверяется измерением.',
};

export const scenarios = [
  {
    id: 'e01-01',
    title: 'Независимые сигналы и эффекты',
    hypothesis: 'Эффект перезапускается только при изменении сигналов, которые он прочитал; запись того же значения не вызывает перезапуск.',
    theory: [
      { kind: 'doc', text: 'Guide «Reactive Signals»: сигналы — «reactive variables that automatically track and propagate changes» в выражениях Datastar. data-effect «executes an expression on page load and whenever any signals in the expression change».' },
      JS_API_NOTE,
      { kind: 'source', text: '`signal(initial)` возвращает функцию-аксессор: вызов без аргумента — чтение, с аргументом — запись. Чтение при активном подписчике (`activeSub`) создаёт link «сигнал → подписчик» (signals.ts, signalOper).' },
      { kind: 'source', text: 'Запись сравнивает значения через `!==`. Только при изменении сигнал помечается Dirty, `propagate()` ставит подписчиков в очередь, и вне batch очередь сразу выполняется `flush()`. Возвращаемое значение записи: `true`, если значение изменилось, иначе `false`.' },
      { kind: 'source', text: '`effect(fn)` выполняет `fn` сразу (initial run) внутри собственного batch и возвращает disposer. Повторные запуски — только когда изменилась зависимость.' },
      { kind: 'hypothesis', text: 'При A ← 2 растёт только счётчик EA; при B ← 11 — только EB; повторная запись B ← 11 не запускает ни один эффект и возвращает false.' },
    ],
    constructs: [
      { code: "import { signal, effect } from 'datastar'", text: 'Импорт из проверенного pinned bundle. В Playground спецификатор «datastar» заменяется на blob URL байтов vendor/datastar/datastar.js после сверки SHA-256.' },
      { code: 'const a = signal(1)', text: 'Создаёт реактивную ячейку со значением 1. `a` — функция: `a()` читает, `a(2)` пишет.' },
      { code: 'effect(() => { const value = a(); … })', text: 'Эффект запускается сразу и запоминает прочитанные сигналы. Здесь — только A, поэтому изменение B его не касается.' },
      { code: 'const changed = a(2)', text: 'Запись. Возвращает true/false — это используется, чтобы наблюдать same-value semantics без доступа к внутренностям.' },
      { code: "lab.count('EA runs')", text: 'Диагностическая обвязка: сообщает оболочке счётчик. Не влияет на реактивность (обвязка не читает сигналы).' },
    ],
    docs: [DOCS.signals, DOCS.attr('effect')],
    sources: [
      { title: 'signals.ts L100–109: signal()', url: src('engine/signals.ts', 'L100-L109') },
      { title: 'signals.ts L145–169: effect(), initial run и disposer', url: src('engine/signals.ts', 'L145-L169') },
      { title: 'signals.ts L266–294: signalOper — чтение/запись, сравнение !==, flush', url: src('engine/signals.ts', 'L266-L294') },
    ],
    expectedResult: {
      aChanged: true, bChanged: true, repeatChanged: false,
      eaAfterA: 1, ebAfterA: 0, eaAfterB: 0, ebAfterB: 1, eaAfterRepeat: 0, ebAfterRepeat: 0,
      a: 2, b: 11,
    },
    expectedText: 'На свежем Run: initial EA=1, EB=1. «Прогнать сценарий»: после A ← 2 — EA +1, EB +0; после B ← 11 — EA +0, EB +1; повтор B ← 11 — changed=false, оба +0. Итог A=2, B=11.',
    tasks: [
      { task: 'В example.js добавьте в эффект EB чтение `a()` (например, `const x = a();`). Run → «Прогнать сценарий».', expect: 'EB начнёт расти и при A ← 2: появилась лишняя зависимость. Вердикт оболочки станет «Отличается».' },
      { task: 'Замените `b(11)` в обработчике «повтор» на `b(12)`.', expect: 'repeatChanged=true, EB +1: запись нового значения запускает эффект.' },
      { task: 'Сохраните disposer: `const stopA = effect(...)`, добавьте кнопку в HTML, вызывающую `stopA()`.', expect: 'После dispose A ← 2 больше не увеличивает EA (подробно — E01-06).' },
      { task: 'Запишите объект: `const o = signal({n: 1}); o({n: 1})`.', expect: 'changed=true: сравнение по ссылке (`!==`), новый объект — новое значение.' },
    ],
    limitations: [
      'Счётчики считают запуски функций эффектов, а не изменения DOM: это разные метрики.',
      'Результат в Playground Mode не является qualification evidence — только Research Mode и автоматические тесты.',
      'Нажатие отдельных кнопок до «Прогнать сценарий» меняет исходное состояние: для сравнения с ожиданием используйте свежий Run.',
    ],
  },

  {
    id: 'e01-02',
    title: 'Computed diamond: согласованность, ленивость, кеш',
    hypothesis: 'При S ← 4 эффект на T запускается один раз и видит только согласованное T = L + R; каждый getter вызывается один раз; computed без подписчика ленив и кеширует значение.',
    theory: [
      { kind: 'doc', text: 'data-computed: «creates a signal that is computed based on an expression… read-only, and its value is automatically updated when any signals in the expression are updated». О ленивости и кешировании документация не говорит.' },
      JS_API_NOTE,
      { kind: 'source', text: 'computed создаётся с флагом Dirty и не вычисляется до первого чтения (signals.ts L112–121). При чтении `computedOper` пересчитывает только если узел Dirty или Pending и `checkDirty` подтвердил изменение зависимостей (L296–315).' },
      { kind: 'source', text: 'Запись в S помечает подписчиков Pending через `propagate`; эффект выполняется в `flush` один раз (флаг Queued), а вычисления по ромбу подтягиваются «pull»-проходом `checkDirty` — промежуточное состояние «новый L, старый R» не должно быть видно.' },
      { kind: 'hypothesis', text: 'Δ запусков эффекта = 1, Δ вызовов L, R, T = 1, наблюдение «15», glitches = 0. Граф без эффекта: 0 вызовов после записи, 1 вызов T после чтения.' },
    ],
    constructs: [
      { code: 'computed(() => s() * 2)', text: 'Производное значение. Getter вызывается лениво — при чтении, если зависимости изменились.' },
      { code: 'const t = computed(() => l() + r())', text: 'T зависит от S двумя путями: классическая проверка на glitch.' },
      { code: 'total === l() + r()', text: 'Проверка согласованности внутри эффекта. Дополнительные чтения L, R, S берут кешированные значения.' },
      { code: 't2(); t2();', text: 'Два чтения без изменений: второй вызов не должен запускать getter (кеш).' },
    ],
    docs: [DOCS.attr('computed'), DOCS.signals],
    sources: [
      { title: 'signals.ts L112–121: computed()', url: src('engine/signals.ts', 'L112-L121') },
      { title: 'signals.ts L205–215: updateComputed', url: src('engine/signals.ts', 'L205-L215') },
      { title: 'signals.ts L296–315: computedOper', url: src('engine/signals.ts', 'L296-L315') },
      { title: 'signals.ts L409–577: propagate / checkDirty', url: src('engine/signals.ts', 'L409-L577') },
    ],
    expectedResult: {
      t: 15, effectDelta: 1, lDelta: 1, rDelta: 1, tDelta: 1, observed: '15', glitches: 0,
      unsubscribedDeltaAfterWrite: 0, unsubscribedT: 15, unsubscribedDeltaAfterRead: 1,
      lazyBeforeRead: 0, afterFirstRead: 1, afterRepeatRead: 1,
    },
    expectedText: 'Initial: T=9, эффект 1, getter L/R/T по 1. После S ← 4: T=15, по одному вызову каждого getter, один запуск эффекта, наблюдение «15», glitches 0. Граф без подписчика: 0 вызовов до чтения, затем 1 вызов T.',
    tasks: [
      { task: 'Уберите эффект: закомментируйте `effect(...)`. Run → «Прогнать сценарий».', expect: 'Граф 1 тоже станет ленивым: Δ вызовов после записи 0, пока T не прочитан (вердикт «Отличается»).' },
      { task: 'Сделайте L = `s() * 0 + 7` (не зависит от изменения S по значению).', expect: 'L пересчитается, но значение не изменится; проверьте, вызывается ли getter T (Δ T).' },
      { task: 'Нажмите «Прочитать T ещё раз» несколько раз.', expect: 'Счётчик вызовов getter T не растёт: значение кешировано.' },
    ],
    limitations: [
      'Счётчики getter измеряют вызовы функций в этом fixture; это не профилирование производительности.',
      'Проверка согласованности сама читает L, R и S внутри эффекта и добавляет прямые зависимости эффекта от них.',
    ],
  },
  {
    id: 'e01-03',
    title: 'Условные зависимости без stale subscription',
    hypothesis: 'После переключения flag неиспользуемая ветка перестаёт быть зависимостью: изменение A при flag=false не пересчитывает C и не запускает consumer.',
    theory: [
      { kind: 'doc', text: 'Документация говорит, что computed обновляется при изменении сигналов «in the expression»; поведение при ветвлении явно не описано.' },
      JS_API_NOTE,
      { kind: 'source', text: '`startTracking` перед каждым вычислением сбрасывает хвост списка зависимостей, а `endTracking` удаляет связи, которые не были прочитаны в этом вычислении (signals.ts L482–502). Зависимости динамические.' },
      { kind: 'hypothesis', text: 'Трасса: A=2:1/1/2 flag=false:1/1/10 A=3:0/0/10 B=11:1/1/11 flag=true:1/1/3 B=12:0/0/3 A=4:1/1/4 (метка:Δconsumer/Δgetter/C).' },
    ],
    constructs: [
      { code: 'computed(() => flag() ? a() : b())', text: 'Читается только одна ветка; вторая не становится зависимостью в этом вычислении.' },
      { code: 'trace.push(`${label}:${Δruns}/${ΔcCalls}/${c()}`)', text: 'Компактная запись шага для сравнения с ожиданием.' },
    ],
    docs: [DOCS.attr('computed'), DOCS.signals],
    sources: [
      { title: 'signals.ts L482–502: startTracking / endTracking', url: src('engine/signals.ts', 'L482-L502') },
      { title: 'signals.ts L329–408: link / unlink', url: src('engine/signals.ts', 'L329-L408') },
    ],
    expectedResult: { trace: 'A=2:1/1/2 flag=false:1/1/10 A=3:0/0/10 B=11:1/1/11 flag=true:1/1/3 B=12:0/0/3 A=4:1/1/4' },
    expectedText: 'Изменения неактивной ветки дают 0/0, активной — 1/1; повторное переключение восстанавливает подписку на A.',
    tasks: [
      { task: 'Перепишите getter так, чтобы всегда читать обе ветки: `const x = a(), y = b(); return flag() ? x : y;`.', expect: 'A=3 при flag=false даст Δgetter 1, но Δconsumer 0: значение C не изменилось, эффект не запускается.' },
      { task: 'Добавьте третью ветку через ещё один сигнал-селектор.', expect: 'Подписка всегда равна множеству реально прочитанных сигналов.' },
    ],
    limitations: ['Δconsumer и Δgetter — разные метрики: getter может пересчитаться без запуска эффекта, если значение не изменилось.'],
  },
  {
    id: 'e01-04',
    title: 'Batching: beginBatch/endBatch и вложенность',
    hypothesis: 'Без batch каждая запись сразу запускает эффект; внутри batch подписчик запускается один раз после внешнего endBatch и не видит промежуточного состояния.',
    theory: [
      { kind: 'doc', text: 'Документация не описывает beginBatch/endBatch. data-on (обработчик события) в source сам оборачивает выражение в batch.' },
      JS_API_NOTE,
      { kind: 'source', text: '`beginBatch` увеличивает batchDepth; `endBatch` уменьшает и только при 0 вызывает `flush()` (signals.ts L74–83). Запись вне batch вызывает flush сразу (L273–275).' },
      { kind: 'source', text: 'Значение сигнала записывается немедленно, откладывается только запуск подписчиков; поэтому прямое чтение внутри batch, по source, вернёт новое значение. Это вывод, а не документированная гарантия — измеряется.' },
      { kind: 'hypothesis', text: 'Без batch: 2 запуска, «12,13». Batch: 0 внутри, чтение 3, затем 1 запуск, «15». Вложенный: 0 после внутреннего endBatch, затем 1, «17». Исключение в batch с try/finally: 1 запуск «18», затем запись снова вызывает flush сразу («19»).' },
    ],
    constructs: [
      { code: 'beginBatch(); a(3); b(12); endBatch();', text: 'Две записи — один flush.' },
      { code: 'function batch(fn) { beginBatch(); try { return fn(); } finally { endBatch(); } }', text: 'Безопасная обёртка: исключение не оставит batch открытым (иначе все последующие эффекты «замёрзнут»).' },
    ],
    docs: [DOCS.attr('on'), DOCS.signals],
    sources: [
      { title: 'signals.ts L74–83: beginBatch/endBatch', url: src('engine/signals.ts', 'L74-L83') },
      { title: 'signals.ts L171–196: flush', url: src('engine/signals.ts', 'L171-L196') },
      { title: 'plugins/attributes/on.ts L28–36: обработчик в batch', url: src('plugins/attributes/on.ts', 'L28-L36') },
    ],
    expectedResult: {
      plainRuns: 2, plainSeen: '12,13',
      batchRunsInside: 0, batchReadInside: 3, batchRuns: 1, batchSeen: '15',
      nestedRunsAfterInner: 0, nestedRuns: 1, nestedSeen: '17',
      throwCaught: 'внутри batch', throwRuns: 1, throwSeen: '18',
      balancedRuns: 1, balancedSeen: '19',
    },
    expectedText: 'См. гипотезу: промежуточная сумма 14 (A=3, B=11) в batch не наблюдается.',
    tasks: [
      { task: 'Удалите `finally` в функции batch (оставьте endBatch только после fn()).', expect: 'После исключения batch не закроется: следующая запись a(6) не запустит эффект (balancedRuns 0).' },
      { task: 'Нажимайте «без batch» и «в batch» и сравните «Наблюдённые суммы».', expect: 'Без batch появляются промежуточные суммы.' },
    ],
    limitations: ['batchReadInside — измеренное поведение pinned версии, а не документированный контракт.'],
  },
  {
    id: 'e01-05',
    title: 'root namespace: объекты, массивы, mergePatch',
    hypothesis: 'Изменение поля будит только consumers этого поля; замена объекта теми же значениями ничего не запускает; удаление ключа не будит consumer, который читал только сам ключ; мутации массива без batch не атомарны.',
    theory: [
      { kind: 'doc', text: 'data-signals «patches (adds, updates or removes) one or more signals»; вложенные сигналы доступны через точку (`$foo.bar`).' },
      JS_API_NOTE,
      { kind: 'source', text: '`root` — Proxy (signals.ts `deep`, L617–730): каждое поле — отдельный signal; плюс служебный сигнал `keys` для множества ключей. `get` создаёт отсутствующее поле со значением "" (побочный эффект чтения).' },
      { kind: 'source', text: 'Присваивание объекта существующему объекту не заменяет proxy, а поэлементно пишет только отличающиеся поля (L682–695). Удаление (`null`/deleteProperty) увеличивает `keys`, но не пишет в сигнал поля.' },
      { kind: 'source', text: 'Array.prototype.splice выполняет несколько отдельных Set/Delete через Proxy; вне batch каждая запись вызывает flush.' },
      { kind: 'hypothesis', text: 'Трасса до splice: age+1, other+1, «user=same» без запусков, name+1, keys+1 (add), keys+1 (patch null), join+1 (list[0]), join+1 (push). splice: несколько запусков с промежуточными «2,2,3,4», «2,3,3,4», «2,3,4,4», финал «2,3,4». splice в batch: один запуск «3,4». После удаления other consumer не перезапускается и показывает «2».' },
    ],
    constructs: [
      { code: "mergePatch({ user: { name: 'Ann', age: 30 }, list: [1, 2, 3], other: 1 })", text: 'Создаёт сигналы по JSON Merge Patch. `null` в patch удаляет ключ.' },
      { code: 'effect(() => { root.user.age; … })', text: 'Подписка на сигналы `user` и `user.age`, но не на `user.name`.' },
      { code: 'Object.keys(root.user)', text: 'ownKeys trap читает служебный сигнал `keys`: эффект узнаёт о добавлении/удалении полей.' },
      { code: 'const plain = signal({ x: 1 }); plain().x = 2', text: 'Обычный объект внутри signal() не реактивен в глубину.' },
    ],
    docs: [DOCS.attr('signals'), DOCS.signals],
    sources: [
      { title: 'signals.ts L617–730: deep() Proxy', url: src('engine/signals.ts', 'L617-L730') },
      { title: 'signals.ts L747–802: mergePatch / mergeInner', url: src('engine/signals.ts', 'L747-L802') },
      { title: 'signals.ts L123–143: replaceAccessor', url: src('engine/signals.ts', 'L123-L143') },
    ],
    expectedResult: null,
    expectedText: 'Вердикт оболочки здесь не вычисляется: сравнение трассы со всеми промежуточными состояниями выполняет автоматический тест (oracle в tests/e2e/e01-signals.test.mjs). Смотрите «Журнал» и наблюдение result.',
    tasks: [
      { task: 'Оберните «push 4» в beginBatch/endBatch.', expect: 'Число запусков join не изменится (уже 1), а splice в batch — 1 вместо нескольких.' },
      { task: 'Добавьте эффект, читающий `\'other\' in root`.', expect: 'has trap читает `keys`: такой эффект перезапустится при удалении other.' },
      { task: 'Замените `plain` на `root.plain = { x: 1 }` и измените `root.plain.x`.', expect: 'Через root вложенное поле реактивно.' },
    ],
    limitations: [
      'Чтение отсутствующего поля через root создаёт сигнал "" и dispatch — это побочный эффект чтения.',
      'Промежуточные состояния массива зависят от алгоритма Array.prototype в V8; зафиксированы на Chromium из evidence.',
    ],
  },
  {
    id: 'e01-06',
    title: 'Disposer эффекта',
    hypothesis: 'После вызова disposer эффект больше не реагирует, независимый эффект продолжает работать; повторный dispose безопасен; значение, возвращённое телом эффекта, не вызывается.',
    theory: [
      { kind: 'doc', text: 'Документация не описывает disposer: data-effect живёт, пока существует атрибут; удаление атрибута/элемента освобождает эффект (см. E02).' },
      JS_API_NOTE,
      { kind: 'source', text: '`effect()` возвращает `effectOper.bind(0, e)` (signals.ts L168); `effectOper` удаляет все связи с зависимостями и обнуляет флаги (L317–327). Повторный вызов проходит по пустому списку.' },
      { kind: 'source', text: 'Возвращаемое значение `e.fn_()` игнорируется (L156, L244): cleanup-функция в стиле React useEffect здесь не поддерживается.' },
      { kind: 'hypothesis', text: 'Трасса: initial:1/1 A=2:2/2 dispose:2/2 A=3:2/3 dispose2:2/3 A=4:2/4; repeatError none; returnedCleanupCalls 0.' },
    ],
    constructs: [
      { code: 'const disposeE1 = effect(() => { … })', text: 'Сохраняем disposer — единственный способ остановить эффект JS API.' },
      { code: 'return () => { returnedCleanupCalls += 1; }', text: 'Проверка: Datastar не вызывает такую функцию.' },
    ],
    docs: [DOCS.attr('effect')],
    sources: [
      { title: 'signals.ts L145–169: effect()', url: src('engine/signals.ts', 'L145-L169') },
      { title: 'signals.ts L317–327: effectOper', url: src('engine/signals.ts', 'L317-L327') },
    ],
    expectedResult: { trace: 'initial:1/1 A=2:2/2 dispose:2/2 A=3:2/3 dispose2:2/3 A=4:2/4', repeatError: 'none', returnedCleanupCalls: 0, a: 4 },
    expectedText: 'E1 замирает на 2 запусках после dispose, E2 продолжает считать.',
    tasks: [
      { task: 'Освободите E2 вместо E1.', expect: 'Счётчики поменяются ролями.' },
      { task: 'Создайте эффект внутри другого эффекта и освободите внешний.', expect: 'Исследуйте: по source внутренний эффект связывается с внешним как dep (L150–152).' },
    ],
    limitations: ['Поведение повторного dispose — измерение pinned версии.'],
  },
  {
    id: 'e01-07',
    title: 'HTML-слой: data-signals, data-computed, data-text, data-effect, data-on',
    hypothesis: 'Клик через data-on:click меняет $count и производный текст; независимый data-text="$other" не получает ни одной мутации DOM; JS API видит тот же store.',
    theory: [
      { kind: 'doc', text: 'data-signals — создаёт/патчит сигналы; data-computed:foo — read-only производный сигнал; data-text — «binds the text content of an element to an expression»; data-effect — выполняется при загрузке и при изменении сигналов; data-on:click — обработчик события. Синтаксис `data-on:click` сверен со страницей Reference · Attributes.' },
      { kind: 'source', text: 'data-text создаёт effect, который при каждом запуске присваивает `el.textContent` (plugins/attributes/text.ts). data-on выполняет выражение внутри beginBatch/endBatch.' },
      { kind: 'source', text: 'Выражения компилируются через `Function` (engine/csp.ts) — поэтому CSP фрейма содержит `unsafe-eval`; nonce-режим исследуется в E05.' },
      { kind: 'hypothesis', text: 'Два клика: count «2», double «4», other «100»; мутаций #count 2, #double 2, #other 0; JS API: effect на root.count +2, на root.other +0; data-effect +2.' },
    ],
    constructs: [
      { code: 'data-signals="{count: 0, other: 100}"', text: 'Создаёт сигналы $count и $other в root при применении атрибута.' },
      { code: 'data-computed:double="$count * 2"', text: 'Производный сигнал $double.' },
      { code: 'data-text="$count"', text: 'Эффект, записывающий textContent.' },
      { code: 'data-on:click="$count++"', text: 'Обработчик клика; выражение выполняется в batch.' },
      { code: 'new MutationObserver(…)', text: 'Измерение изменений DOM — отдельная метрика от запусков эффектов.' },
    ],
    docs: [DOCS.attr('signals'), DOCS.attr('computed'), DOCS.attr('text'), DOCS.attr('effect'), DOCS.attr('on'), DOCS.expressions],
    sources: [
      { title: 'plugins/attributes/text.ts', url: src('plugins/attributes/text.ts', 'L1-L35') },
      { title: 'plugins/attributes/signals.ts', url: src('plugins/attributes/signals.ts', 'L1-L24') },
      { title: 'plugins/attributes/computed.ts', url: src('plugins/attributes/computed.ts', 'L1-L31') },
      { title: 'plugins/attributes/on.ts', url: src('plugins/attributes/on.ts', 'L1-L78') },
      { title: 'engine/csp.ts: compileExpression', url: src('engine/csp.ts', 'L38-L59') },
    ],
    expectedResult: { count: '2', double: '4', other: '100', countMutations: 2, doubleMutations: 2, otherMutations: 0, apiCountRuns: 2, apiOtherRuns: 0, htmlEffectRuns: 2 },
    expectedText: 'См. гипотезу. Начальный текст «not initialized» исчезает только после применения атрибутов Datastar.',
    tasks: [
      { task: 'Замените data-text у #other на `$other + $count * 0`.', expect: '#other начнёт получать мутацию на каждый клик, хотя текст не меняется: data-text пишет textContent при каждом запуске.' },
      { task: 'Добавьте `<input data-bind:count>` в HTML.', expect: 'Двусторонняя привязка к тому же сигналу.' },
    ],
    limitations: ['Подсчёт мутаций включает только наблюдаемые MutationObserver записи; браузерный рендеринг не измеряется.'],
  },
  {
    id: 'e01-08',
    title: 'Ошибки в эффектах и восстановление',
    hypothesis: 'Ошибка начального запуска снимает подписки упавшего эффекта; ошибка эффекта из очереди не мешает выполнить соседние эффекты, а затем пробрасывается из записи; после этого граф продолжает работать.',
    theory: [
      { kind: 'doc', text: 'Reference · Attributes, раздел Error handling, описывает ошибки выражений атрибутов; поведение JS API при исключениях не документировано.' },
      JS_API_NOTE,
      { kind: 'source', text: 'Начальный запуск: catch вызывает `effectOper(e)` и пробрасывает ошибку (signals.ts L157–160). Очередь: `flush` ловит ошибку каждого эффекта, выполняет остальные и бросает первую (L171–196).' },
      { kind: 'hypothesis', text: 'initialError «initial», initialRuns 1, initialAfterWrite 0; queuedError «queued», badAfterError 1, goodAfterError 1; badAfterRecovery 1, goodAfterRecovery 1.' },
    ],
    constructs: [
      { code: 'try { effect(() => { …; throw … }) } catch', text: 'Ошибка начального запуска выбрасывается из самого effect().' },
      { code: 'try { b(2) } catch', text: 'Ошибка эффекта из очереди выбрасывается из записи сигнала — после выполнения остальных эффектов.' },
    ],
    docs: [{ title: 'Reference · Attributes — Error handling', url: 'https://data-star.dev/reference/attributes#error-handling' }],
    sources: [
      { title: 'signals.ts L145–169: effect() catch', url: src('engine/signals.ts', 'L145-L169') },
      { title: 'signals.ts L171–196: flush — drain и первая ошибка', url: src('engine/signals.ts', 'L171-L196') },
    ],
    expectedResult: {
      initialError: 'initial', initialRuns: 1, initialAfterWrite: 0,
      queuedError: 'queued', badAfterError: 1, goodAfterError: 1, badAfterRecovery: 1, goodAfterRecovery: 1, b: 3,
    },
    expectedText: 'Ошибки пойманы примером; в «Ошибки и CSP» не должно появиться неперехваченных ошибок.',
    tasks: [
      { task: 'Уберите try/catch вокруг `b(2)`.', expect: 'Ошибка станет неперехваченной и появится в «Ошибки и CSP» с файлом и строкой; «хороший» эффект всё равно выполнится.' },
      { task: 'Поменяйте порядок регистрации эффектов.', expect: 'Порядок выполнения в очереди следует порядку подписок; результат не меняется.' },
    ],
    limitations: ['Изолированный fixture: выводы не обобщаются на восстановление ошибок во всех plugins Datastar.'],
  },
];
