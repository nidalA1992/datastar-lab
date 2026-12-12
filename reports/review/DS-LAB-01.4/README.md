# DS-LAB-01.4 — review evidence

Отчёт: `DS-LAB-01.4-implementation-report.md` (копия Notion-версии; commit SHA — только в Notion).
Целостность: `MANIFEST.sha256` (`shasum -a 256 -c MANIFEST.sha256` из этого каталога).
Все финальные прогоны выполнены на одном source fingerprint `7d1851c73785bfa4a79620165a9c36b86268a9c9523a1ee63e4951ad6d6291bd`
(`evidence/fingerprint-before.txt` = `evidence/fingerprint.txt` = fingerprint в `summary.json` мутаций).

## Содержимое

| Путь | Что доказывает |
| --- | --- |
| `experiment-matrix.json`, `runs.jsonl` | Фактическая матрица E01/E02 и per-run записи (§6 ТЗ): run ID, сценарий, UTC, fingerprint, vendor hash, версии, флаги, SHA-256 fixture, observed, статус из журнала node --test, длительность, evidence path |
| `evidence/preflight.txt`, `evidence/baseline-verify.txt` | P01: accepted SHA, fingerprint `b7715437…`, версии, identity, baseline verify 112 + 5 на f32a450 |
| `evidence/verify.txt`, `evidence/exit-codes.txt` | Финальный `npm run verify`: integrity + unit 152/152 + e2e 33/33; коды выхода всех финальных команд |
| `evidence/e2e/` | Evidence финального verify: P00 (11 тестов), E01 (9), E02 (8), smoke, browser isolation — запросы, console, blocked, teardown, наблюдения |
| `evidence/qualify/lab-qualify-*/` | 5 независимых прогонов P00/E01/E02 (15 процессов), без retry: журнал каждого и `summary.json` |
| `evidence/heap/heap-2026-12-12T13-46-26-906Z/` | **Квалификационная** серия E02-08 (PASS): 3 режима × 3 прогона, точки 0/100/250/500/750/1000, пороги, медианы |
| `evidence/heap/heap-2026-12-12T13-{24,26,27,29}-*` | Три trial-прогона INVALID (дефекты positive control) и первый PASS до финального fingerprint — см. отчёт §7 |
| `evidence/mutations/qualification-*/` | Финальный прогон мутаций: M0 CONTROL_PASS, M1–M6b KILLED 10/10, журналы шагов и e2e evidence копий |
| `evidence/mutations/trial-2026-12-12T13-38-32-293Z/` | Trial FAIL 9/10: M6a INVALID из-за неверной сигнатуры (журнал M6a приложен) |
| `evidence/env.txt`, `evidence/fingerprint*.txt` | Версии окружения; fingerprint до и после квалификации |
| `evidence/shared-cache-*.txt` | Метаданные общего кеша Playwright (read-only) в начале сессии и после всех прогонов; diff пуст |
| `evidence/systmp-*.txt` | Системный temp и USER_TMPDIR до/после финальных прогонов: только счётчики и записи по шаблону лаборатории |
| `evidence/screenshots/` | UX: desktop (редактор и preview рядом), Playground Mode с изменённым кодом, узкий экран (вертикально) |
| `diagnostics/sanitize.mjs`, `evidence/redaction-log.jsonl` | Очистка и журнал замен |
| `diagnostics/build-runs.mjs` | Сборка `runs.jsonl`/матрицы из очищенных evidence |
| `diagnostics/screenshots.mjs` | Съёмка скриншотов (через run-isolated и launch contract) |

E02-07 в `runs.jsonl` представлен пятью записями (`context` 1–5): тест требует идентичного результата во всех
пяти свежих context; observed сохранён для первого, равенство остальных проверено assertion'ом теста.

## Очистка (репозиторий public)

Правила как в R2: абсолютный путь проекта → `PROJECT_ROOT`, домашний каталог → `HOME`, пользовательский TMPDIR →
`USER_TMPDIR`, имя пользователя → `USER`, частные IPv4 → `<PRIVATE-IP>`. Существенные результаты не менялись.
Снимки temp перечисляют только записи по шаблону лаборатории; сторонние записи — только счётчиком.
Не публикуются: Playwright traces, копии мутаций, сырые журналы `reports/generated/`, heap snapshots (не создавались).

## Mapping тестов 01.3-R2 → 01.4

| Было | Стало |
| --- | --- |
| unit 112 | unit 152: 110 без изменений; 2 теста индекса заменены точными ожиданиями статусов/ссылок (обоснованное изменение продукта: E01/E02 реализованы); 40 новых (`tests/unit/experiments.test.mjs`) |
| `pages.test.mjs` «пять будущих экспериментов, все Not implemented» | «индекс: E01/E02 Implemented / awaiting review со ссылками, E03–E05 Not implemented без ссылок» |
| `server.test.mjs` «GET / → индекс: …5 экспериментов Not implemented…» | «GET / → индекс: версия runtime, статусы E01–E05, строгая CSP без скриптов» (CSP, nosniff, no-store, отсутствие script и внешних URL сохранены) |
| e2e 5 | e2e 33: smoke 4 + isolation 1 сохранены; тест индекса smoke проверяет точные статусы и ссылки; новые P00 11, E01 9, E02 8 |
| мутации M0–M3b | M0–M3b сохранены; M2/M3a/M3b получили catch-all по той же причине для новых suites (новые страницы на общем layout/сервере), M3b `count: 4` (четыре CSP со `style-src 'self'`); новые M4a–M6b |
