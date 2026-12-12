# DS-LAB-01.3-R2 — review evidence

Отчёт: `DS-LAB-01.3-R2-implementation-report.md` (копия Notion-версии; commit SHA — только в Notion).
Целостность: `MANIFEST.sha256` (`shasum -a 256 -c MANIFEST.sha256` из этого каталога).

## Содержимое

| Путь | Что доказывает |
| --- | --- |
| `evidence/verify.txt`, `evidence/exit-codes.txt` | `npm run verify`: integrity + unit 112/112 + e2e 5/5; коды выхода всех финальных команд |
| `evidence/stability/shutdown-100/` | 100 последовательных прогонов детерминированных замен теста DS-R1-F-01 (по строке на прогон) |
| `evidence/stability/unit-20/` | 20 последовательных прогонов полного unit-набора |
| `evidence/mutations/qualification-2026-12-12T01-16-10-424Z/` | квалификационный прогон мутаций: `summary.json` (исходы и причины), журналы шагов, e2e evidence копий |
| `evidence/mutations/trial-*/` | два пробных прогона при разработке классификатора (первый — FAIL 2/4, см. отчёт §6) |
| `evidence/e2e-evidence-*.json`, `evidence/browser-isolation-*.json` | e2e из `verify`: проверенный до запуска executable, launch options, фактические процессы, teardown |
| `evidence/env.txt`, `evidence/fingerprint*.txt` | версии окружения; source fingerprint до квалификации и после |
| `evidence/loopback-teardown.txt` | loopback-only, SIGTERM, освобождение порта, отсутствие оставшихся процессов |
| `evidence/shared-cache-*.txt`, `evidence/systmp-*.txt` | read-only метаданные общего кеша и системного temp до/после |
| `diagnostics/shutdown-race.mjs`, `diagnostics/shutdown-race-results.txt` | воспроизведение и причина DS-R1-F-01 (4 режима × 200 прогонов) |
| `diagnostics/stability.mjs` | раннер серий 100/20 (без retry, стоп на первом FAIL) |
| `diagnostics/sanitize.mjs`, `evidence/redaction-log.jsonl` | очистка evidence и журнал замен |

## Очистка (репозиторий public)

Evidence отредактированы перед публикацией; существенные результаты (exit codes, счётчики, причины, хеши) не менялись.

- Абсолютный путь проекта → `PROJECT_ROOT`; домашний каталог → `HOME`; пользовательский TMPDIR → `USER_TMPDIR`;
  имя локального пользователя → `USER`; частные IPv4 → `<PRIVATE-IP>` (журнал: `evidence/redaction-log.jsonl`).
- `evidence/systmp-after.txt`: имя записи стороннего приложения в `/private/tmp` заменено категорией.
- В `evidence/loopback-teardown.txt` исправлена одна строка с пометкой: первичный счётчик процессов с профилем
  лаборатории (3) совпадал с командной строкой самой проверки; повторная проверка — 0.
- LAN IP в `loopback-teardown.txt` заменён на `<LAN-IP>` при записи.

Не публикуются: Playwright traces (`trace-*.zip`), копии мутаций, сырые журналы в `reports/generated/`.

## Mapping тестов R1 → R2

| R1 | R2 |
| --- | --- |
| unit 76 | unit 112: 75 сохранены без изменения assertions + 37 новых |
| `shutdown.test.mjs:37` «незавершённые заголовки считаются idle и закрываются сразу, forced=false» | заменён двумя детерминированными тестами контракта: «принятое соединение с частичными заголовками активно … forced=true» и «принятое соединение без единого байта тоже активно … forced=true» (причина — отчёт §4) |
| — | `tests/unit/launch-contract.test.mjs` — 11 (R2-01) |
| — | `tests/unit/fs-guard.test.mjs` — 7 (R2-04) |
| — | `tests/unit/mutation-classify.test.mjs` — 17 (R2-03) |
| `tests/unit/isolation.test.mjs` 12, `integrity.test.mjs` 6 | те же тесты; очистка fixture через fs-guard, fixture integrity — в TMPDIR лаборатории |
| e2e 5 | e2e 5: `isolation.test.mjs` — запуск через launch contract, сверка проверенного executable с процессом, потомки по pid+command и профилю; `smoke.test.mjs` — запуск через контракт, счётчик: ожидание изменения + точное сравнение значения (вместо ожидания точного значения с таймаутом) |
