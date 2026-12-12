# E02 — Lifecycle & cleanup (DS-LAB-01.4)

Жизненный цикл DOM bindings pinned Datastar v1.0.5: apply/cleanup при mount, смене атрибутов, удалении,
переносе узлов, 1000 циклах, ошибке cleanup и reset. Стандарт оформления — `docs/INTERACTIVE-LEARNING-PLAYGROUND.md`.

- Страницы: `GET /experiments/e02` и `/experiments/e02/e02-0N`.
- Канонический код: `e02-0N/example.{html,js,css}`; метаданные уроков: `scenarios.mjs`.
- `modules/lifecycle-probe.js` — lab-only плагин `data-probe`, регистрируется реальным экспортом `attribute()`.
  Создаёт собственные listener, interval, timeout, MutationObserver и effect; учитывает реальные
  remove/clear/disconnect/dispose и отдельно — callbacks после освобождения (`zombie`).
- Автотесты: `npm run test:e02` (`tests/e2e/e02-lifecycle.test.mjs`).
- E02-08 heap: отдельный canonical harness `heap/` (`GET /experiments/e02/heap?mode=native|datastar|leak`),
  запуск `npm run lab:heap` → `reports/generated/heap-<runId>/results.json`. Не запускается из Playground.

| ID | Сценарий | Что измеряется |
| --- | --- | --- |
| E02-01 | Mount узла и subtree | один binding на узел, реакции на click/signal/event |
| E02-02 | Смена/удаление/повторная установка атрибута | cleanup + reapply, только актуальный handler |
| E02-03 | Удаление дочернего узла и subtree | освобождение owned handles, отсутствие реакций detached-узлов |
| E02-04 | Перенос узла | identity узла сохраняется, binding — нет (cleanup + новый apply) |
| E02-05 | 1000 циклов mount/unmount | возврат к baseline после каждого цикла, один handler в конце |
| E02-06 | Ошибка в cleanup | AggregateError, судьба остальных cleanup узла и потомков, аварийная очистка |
| E02-07 | Reset, новый Run, навигация, 5 свежих context | идемпотентность reset, teardown, отсутствие процессов |
| E02-08 | Heap: native / datastar / leak (3×3) | CDP `HeapProfiler.collectGarbage` + `Runtime.getHeapUsage`, `Memory.getDOMCounters` |

Синхронизация — `probe.ack()` (observer acknowledgement) и ограниченные ожидания проверяемого состояния;
фиксированное окно используется только для проверки отсутствия запоздалых callbacks таймеров.
