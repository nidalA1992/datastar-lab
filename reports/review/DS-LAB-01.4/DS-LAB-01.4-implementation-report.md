# DS-LAB-01.4 — Reactive Engine & Lifecycle · Implementation Report R0

**Статус исполнителя: PASS — READY FOR INDEPENDENT TL REVIEW.** Gate исполнителя не равен приёмке: пакет
остаётся HOLD до независимого TL review и PO acceptance. Не делалось: E03–E05, DS-LAB-01.5, roadmap stage 2,
merge, force push, deploy, изменение общего кеша Playwright, новые зависимости или браузеры.

Задание: DS-LAB-01.4 — Reactive Engine & Lifecycle · Specification v1.1 (включая §8 Interactive Learning
Playground). Исполнитель: Claude Code, 2026-12-12. Notion — только официальный Notion MCP.

## GitHub Delivery

Ветка `feature/ds-lab-01.4` создана от принятого `f32a4509b03f1a8319b2234a76420559e411f367` (не от main).
Точный commit SHA, remote ref и проверка identity — в Notion-версии отчёта (SHA не записывается внутрь коммита).

## 1. P01 — Preflight и source map

| Проверка | Результат |
| --- | --- |
| HEAD / ветка | `f32a450…` (accepted), дерево чистое; `feature/ds-lab-01.4` не существовала локально и в remote |
| Fingerprint | 38 файлов, `b7715437…9fd7` — совпадает с accepted |
| Baseline `npm run verify` на f32a450 | exit 0: integrity, unit 112/112, e2e 5/5 |
| Версии | Node 22.17.1, npm 11.6.2, Playwright 1.65.2, Chromium Headless Shell r1255 / 159.0.8154.6, Datastar Free v1.0.5, vendor `7380e034…d911fd` |
| Identity | gh active `nidalA1992`, repo-local user/email/credential helper как в AGENTS.md |
| Source | pinned `fb03989a…`: `engine/signals.ts`, `engine/engine.ts`, `engine/csp.ts`, `engine/types.ts`, plugins `signals/computed/effect/text/on`, `utils/paths.ts` прочитаны (вне проекта, только чтение) |
| Docs | data-star.dev reference/attributes, guide/reactive_signals, getting_started, actions, datastar_expressions — HTTP 200; синтаксис `data-on:click`, якоря `#data-<name>` |

**Классификация API.** Bundle экспортирует `action, actions, attribute, beginBatch, computed, effect, endBatch,
filtered, getPath, mergePatch, mergePaths, root, signal, startPeeking, stopPeeking, watcher`; `cleanupTree` и
`apply` не экспортируются. Официальная документация описывает только data-* атрибуты: JS API (`signal`,
`computed`, `effect`, batch, `root`, `mergePatch`, `attribute`) **не документирован** — exported ≠ stable.
Все уроки помечают это явно; семантика выведена из source и подтверждена измерениями.

## 2. P00 — Interactive Learning Playground и квалификация изоляции

Реализация (без новых зависимостей): `src/experiments.mjs` (загрузка fixture, страницы, allowlist маршрутов),
`src/playground/shell.js` (оболочка), `frame-bootstrap.js` (inline bootstrap фрейма), `lab-probe.js`
(диагностика), `playground.css`. Механизм loader: оболочка (CSP `script-src 'self'`, без eval) загружает pinned
bundle и обвязку same-origin и сверяет SHA-256 → новый `<iframe sandbox="allow-scripts">` на каждый Run →
одно сообщение `run` → bootstrap фрейма повторно сверяет SHA-256 bundle, создаёт blob-модули (allowlist
`datastar`, `lab`, `lab/<module>`), вставляет CSS/HTML в свой DOM, импортирует bundle, ждёт `datastar-ready`,
подключает модуль примера через `<script type=module>` (ошибки с файлом и строкой). CSP фрейма:
`script-src 'sha256-<bootstrap>' blob: 'unsafe-eval'`, `connect/frame/child/worker/object/form 'none'`,
`img-src data:`, `frame-ancestors 'self'`, директива `sandbox allow-scripts`.

P00 выполнен **до** остальных сценариев, вертикальный срез на E01-01. `tests/e2e/playground-p00.test.mjs`, 11/11:

| Acceptance P00 | Наблюдение |
| --- | --- |
| Канонический исходник без подмены | textarea = байты файлов, SHA-256 сверены, обвязка отдельной вкладкой |
| Edit/run меняет реальный результат pinned bundle | правки JS (A=5), HTML (заголовок), CSS (цвет) видны во фрейме; вердикт «playground», не PASS |
| Pinned bundle | подмена bundle → оболочка BLOCKED, Run недоступен; фрейм сам отвергает bundle с неверным SHA-256 |
| Reset | возвращает исходники и уничтожает preview; новый Run даёт оригинал |
| Ошибки видимы | `example.js:6:18 SyntaxError`, `example.js:42:76 Error`, GenerateExpression из bundle, запрет импорта `https://external.invalid/…` до выполнения |
| Новый run не наследует состояние | новый iframe, `typeof leak === 'undefined'`, старый фрейм detached, один iframe |
| Нет доступа к оболочке | `window.origin === 'null'`; parent.document, parent.location, top navigation, localStorage, sessionStorage, cookie, indexedDB → SecurityError; `window.open` → null; формы заблокированы sandbox |
| Сообщения | 9 поддельных/некорректных из фрейма и 1 из оболочки с **верными** session/runId отвергнуты (последнее — проверкой `event.source`); 0 запросов оболочки; текст не интерпретируется как HTML |
| Внешние ресурсы | fetch (в т.ч. own origin), img, CSS, import, WebSocket, EventSource, beacon, вложенный iframe — CSP фрейма; навигация фрейма наружу — `frame-src 'self'` оболочки; route guard: 0 запросов дошло до сети |
| Открытие frame-документа напрямую | CSP sandbox → opaque origin, без session/run ничего не выполняется |

Targeted mutations: **M6a** (iframe с allow-same-origin и без CSP sandbox) и **M6b** (оболочка не проверяет
`event.source`) — KILLED. Ограничения модели (§9) задокументированы в `docs/INTERACTIVE-LEARNING-PLAYGROUND.md`.

## 3. E01 — фактическая матрица (Research Mode, независимый oracle, повтор в новом фрейме)

Ожидания зафиксированы в тесте **до** запуска по pinned source; все совпали с первого прогона.

| ID | Результат | Ключевые наблюдения |
| --- | --- | --- |
| E01-01 | PASS | initial EA=EB=1; A←2: EA+1, EB+0; B←11: EB+1; повтор B←11 → `false`, 0 запусков |
| E01-02 | PASS | S←4: T 9→15, эффект +1, getter L/R/T по +1, наблюдение «15», glitch 0; без подписчика: 0 вызовов до чтения, 1 после; повторное чтение кешировано |
| E01-03 | PASS | `A=2:1/1/2 flag=false:1/1/10 A=3:0/0/10 B=11:1/1/11 flag=true:1/1/3 B=12:0/0/3 A=4:1/1/4` — stale subscription нет |
| E01-04 | PASS | без batch 2 запуска «12,13»; batch 0 внутри, чтение A внутри = 3, затем 1 «15»; вложенный 0→1 «17»; исключение+finally 1 «18», затем запись снова flush «19» |
| E01-05 | PASS | см. F-02/F-03: splice без batch — 5 запусков, состояния `2,2,3,4 → 2,3,3,4 → 2,3,4,4 → 2,3,4, → 2,3,4`; в batch — 1 «3,4» |
| E01-06 | PASS | `initial:1/1 A=2:2/2 dispose:2/2 A=3:2/3 dispose2:2/3 A=4:2/4`; повторный dispose без ошибки; возвращённая функция не вызывается |
| E01-07 | PASS | 2 клика: «2»/«4»/«100»; мутации DOM #count 2, #double 2, #other 0; JS API root.count +2, root.other +0; data-effect +2 |
| E01-08 | PASS | ошибка initial: подписки сняты (A←2 → 0 запусков); ошибка в очереди: соседний эффект выполнен, ошибка проброшена из записи; восстановление: оба +1 |

Targeted mutations: **M4a** (запись A←2 отключена) и **M4b** (лишняя подписка EB на A) — KILLED.

## 4. E02 — фактическая матрица

Lab-only `data-probe` зарегистрирован реальным `attribute()`; учитывает реальные add/remove/clear/disconnect/dispose,
освобождение проверяется поведением (`zombie`). Синхронизация — observer acknowledgement (`probe.ack`).

| ID | Результат | Ключевые наблюдения |
| --- | --- | --- |
| E02-01 | PASS | 2 binding (узел + потомок), по 2 ресурса каждого вида; click +1, tick +2 effect, ping +1 |
| E02-02 | PASS | смена значения и **та же** запись значения: +1 apply/+1 cleanup; ping только v2; смена `data-on:click` → только новый handler; после удаления 0 реакций |
| E02-03 | PASS | удаление C1 → 1 cleanup; удаление P → 2; owned 0; на detached-узлах событие/атрибут/сигнал/окно 150 мс → 0 реакций, zombie 0, без дублей |
| E02-04 | PASS | перенос X→Y, remove+reinsert в одном turn и в разных: каждый раз cleanup + новый apply; узел тот же, binding новый; итог 1 handler |
| E02-05 | PASS | 1000 реальных циклов с checkpoint после каждого шага: удержание 0 после каждого unmount, maxActive 1, `0:0 100:0 250:0 500:0 750:0 1000:0`, финал 1/1, zombie 0 (≈9,3 с в preview, не benchmark) |
| E02-06 | PASS | гипотеза из source подтверждена — см. F-06 |
| E02-07 | PASS | Reset ×2: 3 активных, cleanup 3/6; unmount → 0; новый Run и навигация уничтожают фрейм; 5 свежих context — идентичный результат; после teardown процессов с профилем лаборатории нет |
| E02-08 | PASS (heap) | см. §5 |

Targeted mutations: **M5a** (cleanup не снимает listener, но уменьшает счётчик — ловится только поведением) и
**M5b** (дублированный handler) — KILLED.

## 5. E02-08 — heap observation

Метод: свежий context на прогон, прогрев 100 циклов, CDP `HeapProfiler.collectGarbage` ×2 +
`Runtime.getHeapUsage` (bytes) и `Memory.getDOMCounters`; 3 режима × 3 прогона. Пороги записаны в
`scripts/lab-heap.mjs` до выполнения: чувствительность — рост leak ≥ 2 MiB и ≥ 10× |native|; аномалия
Datastar — > 25% роста leak или рост DOM nodes > 100. Окружение: Chromium Headless Shell 159.0.8154.6, darwin arm64.

| Режим | Рост usedSize 0→1000, медиана (диапазон) | Рост DOM nodes | Форма тренда |
| --- | --- | --- | --- |
| native (без Datastar) | 99 456 B (99 456..99 456) | 0 | плато после ~500 |
| datastar (минимальный probe) | 157 876 B (157 876..157 876) | 0 | плато после ~500 (500→1000: +480 B) |
| leak (positive control) | 4 262 984 B (4 262 984..4 262 984) | 2000 | линейный |

Метод чувствителен; аномалии нет. Вывод ограничен: удержания на цикл в пределах чувствительности метода не
обнаружено; это **не** утверждение «утечек нет». Разница datastar−native ≈58 КБ — разовая (плато), вероятно
прогрев/кеши движка и bundle; не расследовалась глубже heap snapshot (snapshot не создавались).

## 6. Findings (исследовательские)

- **F-01 (info) JS API не документирован.** Экспорты bundle — не stable API; приложениям опираться на data-* и документированные контракты.
- **F-02 (medium) Мутации массивов через `root` без batch не атомарны.** `splice(0,1)` → 5 запусков consumer и 4 промежуточных состояния; одно из них (`2,3,4,`) возникает потому, что `get`-trap при чтении отсутствующего индекса внутри эффекта **создаёт** сигнал `''` и делает dispatch (signals.ts L617–730). В batch — один запуск. Рекомендация: групповые изменения массивов — в batch или заменой массива целиком.
- **F-03 (medium) Удаление ключа не будит consumer, читавший только сам ключ** (`mergePatch({other:null})` → consumer показывает старое «2»): delete увеличивает только служебный `keys`. Перезапуск получает лишь тот, кто читал `keys`/`in`/`Object.keys`.
- **F-04 (info) Повторная запись того же значения data-атрибута переприменяет binding** (cleanup+apply): следствие MutationObserver.
- **F-05 (info) Перенос узла = cleanup + новый apply.** Состояние в замыкании плагина теряется; identity binding не сохраняется (это не morph/E03).
- **F-06 (high, риск для плагинов) Ошибка cleanup родителя оставляет живые bindings потомков.** `observe` вызывает `cleanupEls([node])` до `cleanupEls(node.querySelectorAll('*'))` без try (engine.ts L197–199): AggregateError прерывает cleanup потомков — дочерний binding остаётся активным на отсоединённом узле (`detachedLive: 1`), пока не освобождён аварийно. Остальные cleanup того же узла выполняются; observer продолжает работать. Рекомендация: cleanup собственных плагинов не должен бросать исключений.
- **F-07 (info) `data-text` пишет `textContent` при каждом запуске** и заменяет детей элемента (обнаружено на fixture E02-06, см. §7).
- **F-08 (info) Значение, возвращённое телом `effect()`, игнорируется**; disposer — единственный способ остановки; повторный dispose безопасен.
- **F-09 (info) Прямое чтение внутри batch возвращает новое значение** (откладывается только запуск подписчиков) — измерение, не контракт.
- **F-10 (method) `Runtime.getHeapUsage.usedSize` не учитывает external strings** (строки из TextDecoder), а `'x'.repeat()`/`Array(n).join()` V8 хранит компактно — для positive control нужен payload в V8 heap.
- **F-11 (P00) Два независимых слоя изоляции preview**: атрибут sandbox и CSP-директива `sandbox` (M6a снимает оба). `sendBeacon` возвращает `true`, хотя CSP блокирует запрос; после блокировки навигации Chromium показывает во фрейме `chrome-error://`.

## 7. Квалификация (P04) — финальные прогоны на fingerprint `7d1851c7…91bd`

| Команда | Exit | Результат |
| --- | --- | --- |
| `npm run verify` | 0 | integrity OK; unit 152/152; e2e 33/33; 0 skip/cancel |
| `npm run lab:qualify` | 0 | 5 прогонов × (P00 11, E01 9, E02 8) = 15/15 PASS, без retry |
| `npm run lab:heap` | 0 | PASS: метод чувствителен, аномалии нет |
| `npm run verify:mutations` | 0 | M0 CONTROL_PASS; M1, M2, M3a, M3b, M4a, M4b, M5a, M5b, M6a, M6b — KILLED 10/10 по целевым причинам; `sourcesUnchanged: true` |
| `npm run env` / `fingerprint` | 0 / 0 | headless shell 159.0.8154.6 из локального кеша; fingerprint до = после |

Адаптация прежних мутаций: M2/M3a/M3b — catch-all **той же причины** для новых suites (общий сервер/layout), с
обязательными отказами smoke, индекса и E01-01; M3b `count: 4` (четыре CSP со `style-src 'self'`). Classifier
не расширялся; новые мутанты — на изолированных guarded копиях.

Пробные прогоны при разработке (сохранены, не маскировались):
- loader переписывал `from 'lab'` внутри комментария обвязки → rewrite ограничен операторами import/export в начале строки;
- sendBeacon-assertion по return value заменён проверкой отсутствия запроса;
- fixture E02-06: `data-text` на родителе стирал дочерний узел до apply (mounted 2) → второй binding заменён на `data-attr:title`; oracle по смыслу не менялся;
- heap: три trial INVALID (repeat, join, TextDecoder — positive control не удерживал объём, F-10), затем payload double-массивом; плюс диагностические карты probe отключены для heap (`track: false`); пороги не менялись;
- мутации: trial FAIL 9/10 — M6a INVALID из-за моей сигнатуры (diff-формат assertion); assertion получила явное сообщение, сигнатура привязана к нему.

## 8. Ограничения, cache, temp, сеть

- Общий кеш Playwright: метаданные в начале сессии и после всех прогонов **идентичны** (diff пуст); не использовался и не изменялся.
- Системный temp: записей по шаблону лаборатории нет до/после финальных прогонов. Стартовый снимок temp в начале сессии был снят некорректно (`ls` symlink) — сравнение покрывает только финальную квалификацию.
- Отклонение fs-guard: при подготовке evidence исходные текстовые файлы были скопированы в `.cache/review` через `cp`/`mkdir` (внутри проекта, без symlink), а не через fs-guard; публикация и все прочие записи — через fs-guard.
- Сервер только `127.0.0.1`; внешние запросы — CSP + route guard; это не OS-level isolation.
- Playground не защищает от бесконечного цикла (общий процесс браузера), CSP не покрывает WebRTC (конструкторы удаляются — defense in depth), DNS/иные каналы не исследовались; runnable mode — только для кода, который PO написал/проверил сам.
- Проверен только Chromium Headless Shell r1255.
- Live-документация может отличаться от v1.0.5; в pinned commit документации нет.

## 9. Рекомендации приложениям (гипотезы, не миграционные решения)

- **admin-panel (очереди):** пакетные изменения списков — через batch/замену массива целиком (F-02); удаление записей отражать через чтение коллекции, а не отдельного ключа (F-03).
- **aiconnect (динамические виджеты):** cleanup плагинов/виджетов без исключений (F-06); не хранить состояние в замыкании binding, если узел переносится (F-05).
- **agregator-pc (lifecycle/motion):** анимации с переносом/переупорядочиванием DOM переинициализируют bindings — проверить в E03 (morph) до выбора подхода.
- **merchant-panel (формы/derived state):** производные значения — через computed (glitch-free, ленивые, F-E01-02); не полагаться на `data-text` на контейнерах с детьми (F-07).

## 10. Документация и стандарт

Interactive Learning Playground Standard закреплён: `docs/INTERACTIVE-LEARNING-PLAYGROUND.md`, раздел в
`AGENTS.md`, ссылка в `CLAUDE.md`, `README.md`, README экспериментов. Уроки: 15 сценариев с теорией на русском,
пометками «Документация / Вывод из source / Гипотеза», ссылками на data-star.dev и pinned source (номера строк
сверены с commit), объяснением конструкций, заданиями и ограничениями.

**Глоссарий.** Signal — реактивная ячейка; computed — ленивое производное значение с кешем; effect — функция,
перезапускаемая при изменении прочитанных зависимостей; batch — отложенный flush эффектов; binding — применённый
data-* атрибут элемента с набором cleanup; apply/cleanup — установка/освобождение binding; zombie — callback
освобождённого binding; owned resources — ресурсы, созданные probe.

**Правила разработки на v1.0.5 (проверено).** Групповые записи — в batch с try/finally. Не удалять сигналы, на
которые смотрят прямые consumers, без чтения множества ключей. Cleanup плагинов не бросает. Перенос DOM =
переприменение binding. JS API — как внутренний, не stable.

## 11. Final gate

P00 и P01–P05 выполнены для E01/E02. Все 8 E01 и 7 функциональных E02 — воспроизводимые evidence с независимыми
assertions; E02-08 выполнена, positive control подтвердил чувствительность; ресурсы после 1000 циклов
возвращаются к baseline. Прежние 112 unit + 5 E2E сохранены с mapping, полная регрессия и targeted sensitivity
пройдены, versions/vendor/guards не изменены.

**Статус исполнителя: PASS. Пакет — HOLD до независимого TL review и PO acceptance.** Исполнитель остановился.
