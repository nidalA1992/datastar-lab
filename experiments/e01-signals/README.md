# E01 — Reactive engine (DS-LAB-01.4)

Fine-grained реактивность pinned Datastar v1.0.5: модель зависимостей, computed, момент наблюдения изменений,
batching, disposer, HTML-слой и ошибки. Стандарт оформления — `docs/INTERACTIVE-LEARNING-PLAYGROUND.md`.

- Страницы: `GET /experiments/e01` и `/experiments/e01/e01-0N` (Research Mode и Playground Mode).
- Канонический код: `e01-0N/example.{html,js,css}`; метаданные уроков: `scenarios.mjs`.
- Автотесты: `npm run test:e01` (`tests/e2e/e01-signals.test.mjs`) — независимый oracle, повтор в новом фрейме.

| ID | Сценарий | Что измеряется |
| --- | --- | --- |
| E01-01 | Независимые сигналы A/B и эффекты EA/EB | initial run, изоляция подписок, same-value semantics (`!==`) |
| E01-02 | Computed diamond S → L, R → T | glitch-free наблюдение, число вызовов getter, ленивость и кеш без подписчика |
| E01-03 | Условная зависимость `flag ? A : B` | отсутствие stale subscription, повторное переключение |
| E01-04 | beginBatch/endBatch, вложенность, исключение | запуски до/после внешнего endBatch, чтение внутри batch, баланс try/finally |
| E01-05 | `root` и `mergePatch`: объекты, массивы, удаление | карта запусков по полям, замена тем же значением, push/splice, удаление ключа, plain object |
| E01-06 | Disposer эффекта | реакция после dispose, повторный dispose, игнорирование возвращаемой функции |
| E01-07 | data-signals / data-computed / data-text / data-effect / data-on | DOM-мутации, запуски эффектов JS API и data-effect — три разные метрики |
| E01-08 | Ошибки начального и очередного эффекта | снятие подписок, drain очереди, восстановление |

JS API (`signal`, `computed`, `effect`, `beginBatch`, `endBatch`, `root`, `mergePatch`) реально экспортируется
pinned bundle, но **не документирован** на data-star.dev (проверено 12.12.2026): это не stable API, семантика —
вывод из pinned source, подтверждённый измерениями. Результаты и findings — отчёт `reports/review/DS-LAB-01.4/`.
