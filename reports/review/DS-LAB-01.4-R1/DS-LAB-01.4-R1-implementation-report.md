# DS-LAB-01.4-R1 — Qualification & Evidence Hardening · Implementation Report

**Статус исполнителя: PASS — READY FOR INDEPENDENT TL REVIEW.** Приёмка DS-LAB-01.4 остаётся HOLD до TL review
и решения PO по историческому отклонению DS-014-DEV-01. Не делалось: изменения образовательной части, fixtures,
результатов и evidence R0; E03–E05; merge, force push, deploy; изменения общего кеша, версий, зависимостей.
Точный commit SHA — в Notion-версии отчёта (внутрь коммита не записывается).

## 1. Baseline

`feature/ds-lab-01.4` = `ab31543…` = remote, дерево чистое, fingerprint `7d1851c7…91bd` (= R0), integrity OK,
Node 22.17.1 / npm 11.6.2 / Playwright 1.65.2 / Chromium Headless Shell r1255 159.0.8154.6 / Datastar v1.0.5
(`7380e034…`). Подробно — `evidence/preflight.txt`. Dev-сервер, запущенный ранее по запросу PO, остановлен штатно.

## 2. Scoped diff (инфраструктура qualification/teardown/evidence и тесты)

Новые: `scripts/lab-resources.mjs`, `scripts/qualify-oracle.mjs`, `scripts/heap-series.mjs`,
`scripts/evidence-pipeline.mjs`, `scripts/lab-screenshots.mjs`; `tests/unit/{lab-resources,qualify-oracle,heap-series,evidence-pipeline}.test.mjs`.
Изменены: `tests/e2e/support.mjs` (resource scope; тексты assertion прежние), `scripts/lab-heap.mjs` (оркестрация
через heap-series + scope; параметры, пороги, GC, метрики R0 не менялись), `scripts/lab-qualify.mjs` (strict oracle,
стоп при отказе изоляции), `package.json` (скрипты `lab:screenshots`, `evidence:publish`; зависимости не менялись),
`README.md`, `AGENTS.md` (эксплуатация инструментов и правило evidence).

**Неизменность проверена:** `git diff ab31543 -- experiments src/playground docs reports/review/DS-LAB-01.4 vendor
package-lock.json src/experiments.mjs src/routes.mjs src/pages.mjs` — пусто. P00 isolation не ослаблялась.
Исторический `reports/review/DS-LAB-01.4/diagnostics/{sanitize,screenshots}.mjs` не редактировался; заменены
инструментами в `scripts/`.

## 3. Матрица замечаний

| ID | Статус | Доказательство |
| --- | --- | --- |
| DS-014-DEV-01 | MITIGATED / PO disposition pending | §4; guarded pipeline + 15 негативных тестов; весь комплект R1 опубликован pipeline |
| DS-014-RV-01 | RESOLVED (исполнитель) | resource scope во всех трёх entry points; 13 unit failure-injection, включая реальный loopback rollback |
| DS-014-RV-02 | RESOLVED (исполнитель) | strict oracle; 27 unit (матрица, счётчики, exit/signal/spawn, дубликаты, ложный успех); финальный прогон 15/15, 140 executions |
| DS-014-RV-03 | RESOLVED (исполнитель) | стоп-контракт heap; 9 unit на stub-метриках; штатная серия 3×3 PASS |
| DS-014-RV-04 | RESOLVED (исполнитель) | source/destination allowlist до чтения; 15 unit (sentinel, traversal, symlink parent/leaf, absolute, unlisted, destination, oversize, format, credentials) |

## 4. R1-01 — DS-014-DEV-01 (исторический scope, без реконструкции)

Известно из сессии R0: после финальных прогонов при подготовке evidence выполнены `mkdir -p .cache/review`,
`cp <scratchpad>/final/*.txt .cache/review/`, `cp` трёх файлов session-temp (`baseline-verify.txt`,
`shared-cache-before.txt`, `systmp-before.txt`) в `.cache/review/` и `diff … > .cache/review/shared-cache-diff.txt`.
Затронутый путь — только `<проект>/.cache/review/` (внутри проекта, в `.gitignore`, без symlink); источники —
временный каталог сессии исполнителя вне проекта (только чтение). Далее эти файлы очищались sanitizer R0
(запись через fs-guard). Записи вне проекта не установлены; отдельного журнала этих операций нет — он не
реконструируется. Стартовый снимок системного temp R0 некорректен (ls symlink): сравнение R0 доказывает только
окно финальной квалификации. Историческое отклонение сохранено; квалификация — за TL/PO.

Исправление процесса: `scripts/evidence-pipeline.mjs` (staging → sanitization → manifest → delivery через fs-guard,
staging `.cache/evidence-staging/<runId>` удаляется guardedRm). В R1 выводы команд переносились в
`reports/generated/r1-…/` только через `guardedWriteFile`; весь `reports/review/DS-LAB-01.4-R1/` записан
pipeline (`npm run evidence:publish -- <plan>`), MANIFEST — им же.

## 5. R1-02 — bounded teardown (RV-01)

`createResourceScope`: регистрация сразу после получения, LIFO, deadline на каждый close (Promise.race не отменяет
зависшую операцию → `CLEANUP_TIMEOUT`, ненулевой exit/BLOCKED), отказ одного close не прерывает остальные,
повторный closeAll идемпотентен. `withResources` сохраняет первичную ошибку (cleanup errors — отдельно), успех с
ошибкой cleanup → `CleanupError`. `startOwnedLab`: server → launch → verify; при отказе на любом шаге закрывается
всё полученное. Применено: `tests/e2e/support.mjs` (server, browser, каждый context), `scripts/lab-heap.mjs`
(server, browser, context, CDP), `scripts/lab-screenshots.mjs`. Unit: launch failure после старта сервера, version
mismatch, browser.close reject и timeout, отказ context/CDP, частичный старт, повторный cleanup, forced server close,
поздняя регистрация; реальный loopback-сервер: отказ launch → порт ECONNREFUSED. Процессы по имени/PID не
завершаются. Вне scope: `smoke.test.mjs`/`isolation.test.mjs` (accepted R2) — тот же порядок старта, не изменялись.

## 6. R1-03 — strict qualification oracle (RV-02)

`validateMatrix`: ровно 5 × {p00:11, e01:9, e02:8}; посторонние/дубликаты/пропуски → INVALID; exit≠0, signal,
spawn error/timeout, нераспознанная/повторная сводка, tests≠pass≠ожидаемое, fail/cancelled/skipped/todo≠0,
несогласованные счётчики, непустые отказы → FAIL; отказ изоляции → BLOCKED и остановка. Финал: PASS, 15 строк,
140/140 executions, retries 0. Разбор опирается на формат spec-reporter node 22 — не универсальная гарантия.
Mutation classifier не менялся.

## 7. R1-04 — heap safety gate (RV-03)

`runHeapSeries`: limit (usedSize/nodes), нарушение инварианта (active/zombie ≠ 0), blocked/pageerror, ошибка →
стоп всех дальнейших точек, прогонов, режимов; сохраняются точки до аварии, mode/run/point/threshold/observed,
`notExecuted`; `summarize` отвергает неполный набор; прогон всегда закрывается; exit ≠ 0. Unit на stub с
искусственно малыми лимитами (без выделения памяти). Штатная серия (те же 100/1000/0…1000/3×3/GC/пороги/fixture):
PASS; native +99 456 B, datastar +157 876 B, leak +4 262 984 B, DOM 0/0/2000 — **совпали с R0 байт-в-байт**
(наблюдение; детерминизм forced-GC на одинаковом fixture; не подгонялось). Не утверждение «утечек нет».

## 8. R1-05 — evidence source & destination (RV-04)

Источник: относительный путь, без абсолютных/`..`/`.`/`//`/`\`, запрещённые имена (.env, credentials, ключи, .git,
node_modules), только `.txt/.json/.jsonl/.md`, внутри `reports/generated` (canonical containment, без symlink в
компонентах и листе), обычный файл ≤ 4 MiB, только явный include. Назначение: только новые файлы внутри
`reports/review/DS-LAB-01.4-R1`. Весь план проверяется до первого чтения; при отказе read/write не вызываются.
Очистка: PROJECT_ROOT, HOME, USER_TMPDIR, USER, private IPv4; признаки credentials (GitHub/Notion/AWS-токены,
private key, bearer) после очистки отменяют публикацию всего набора. Отсутствие секретов не гарантируется.
Журнал замен: `evidence/redaction-log-*.jsonl` (без исходных значений). Прежние публичные пути R1 Bootstrap —
отдельное решение PO, история/visibility не менялись.

## 9. R1-06 — регрессия и квалификация (fingerprint `4ac5c4d8…24cd`)

| Команда | Exit | Результат |
| --- | --- | --- |
| verify:integrity | 0 | OK |
| verify | 0 | unit 216/216 (152 + 64 новых), e2e 33/33; 0 fail/cancel/skip/todo |
| lab:qualify | 0 | strict oracle PASS: 15/15 строк, 140/140 executions, без retry |
| lab:heap | 0 | PASS (sensitive, без аномалии) |
| verify:mutations | 0 | M0 CONTROL_PASS; M1–M6b KILLED 10/10 target-specific; sourcesUnchanged |
| env / fingerprint | 0 / 0 | fingerprint до = после |

Mapping: unit 152 → 216 (152 без изменений + lab-resources 13, qualify-oracle 27, heap-series 9,
evidence-pipeline 15); E2E 33 → 33 (P00 11/E01 9/E02 8 не менялись; support.mjs — только владение ресурсами).
Общий кеш Playwright: метаданные до/после R1 идентичны. Системный temp: записей по шаблону лаборатории нет
до/после (модель — счётчики + шаблон). Не заявляется OS sandbox / полная FS- или сетевая изоляция.

## 10. Ограничения и отклонения

Нет новых отклонений. Ограничения: CLEANUP_TIMEOUT фиксирует, но не завершает зависшую операцию;
текстовый parser сводки; шаблоны credentials не исчерпывающие; pre-existing порядок старта в smoke/isolation (R2)
не менялся. Исполнитель остановился; E03–E05 не начинались.
