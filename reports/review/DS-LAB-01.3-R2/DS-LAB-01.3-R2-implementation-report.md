# DS-LAB-01.3-R2 — Implementation Report

**Status: PASS (gate исполнителя) — READY FOR INDEPENDENT TL REVIEW.** Bootstrap остаётся HOLD ACCEPTANCE: исполнитель не принимает его от имени TL.
Исполнитель: Claude Code. Дата: 2026-12-12 (UTC ≈00:53–01:20). Задание: DS-LAB-01.3-R2 — Bootstrap Final Qualification.
Не делалось: E01–E05, DS-LAB-01.4, SSE/nonce-CSP, merge, force push, deploy, ZIP, изменение visibility или истории.
Commit SHA, ветка и подтверждение remote ref — в Notion-версии отчёта.

## 1. Baseline / Preflight (до изменений)

| Проверка | Результат |
| --- | --- |
| Канонический корень | `PROJECT_ROOT` = `pwd -P`, без расхождений |
| Ветка, HEAD | `review/ds-lab-01.3-r1`, `fd6d7559f8154d207c161e7d87c3901f33f0937b` |
| Remote ref | `refs/heads/review/ds-lab-01.3-r1` = `fd6d755…`, `main` = `da7f295…` (`git ls-remote`) |
| Рабочее дерево | чистое (`git status --porcelain` пуст) |
| Fingerprint tracked source | 33 файла, `fd8e177d3a3fbbe9e4ee40679d3ce1661368fe796624527101cefbb420d01e79` — совпадает с R1 |
| Версии | Node v22.17.1, npm 11.6.2, Playwright 1.65.2, Datastar Free v1.0.5, Chromium r1255 / 159.0.8154.6 |
| Vendor integrity | `datastar.js` sha256 `7380e034…d911fd`, 35673 B — OK |
| Локальный кеш | `chromium-1255`, `chromium_headless_shell-1255`, `ffmpeg-1013` |
| Identity | `gh api user` → `nidalA1992`; локальные `user.name=nidalA1992`, `user.email=94831849+nidalA1992@users.noreply.github.com` |

Notion: всё чтение и запись — только через официальный Notion MCP. Одно чтение (Technical Review R1) вернуло `temporarily_unavailable`, повторное чтение тем же MCP прошло успешно. Браузер не использовался.

## 2. Изменения

Новые файлы:
- `scripts/fs-guard.mjs` — guard файловых операций;
- `scripts/mutation-classify.mjs` — классификатор мутаций;
- `tests/unit/launch-contract.test.mjs`, `tests/unit/fs-guard.test.mjs`, `tests/unit/mutation-classify.test.mjs`;
- `reports/review/DS-LAB-01.3-R2/` — отчёт, evidence, диагностика.

Изменённые файлы:
- `scripts/browser-isolation.mjs` — launch contract; удалён `assertPlaywrightIsolation`;
- `scripts/mutation-check.mjs` — per-run каталоги, guard, классификация, стоп при сбое M0;
- `scripts/env-report.mjs`, `scripts/install-browsers.mjs`, `scripts/run-isolated.mjs` — контракт и guard;
- `tests/e2e/isolation.test.mjs`, `tests/e2e/smoke.test.mjs`;
- `tests/unit/shutdown.test.mjs` — замена теста :37;
- `tests/unit/isolation.test.mjs`, `tests/unit/integrity.test.mjs` — очистка fixture через guard;
- `AGENTS.md`, `README.md`, `reports/README.md`.

Не менялись: `src/`, `vendor/`, `package.json`, `package-lock.json`, версии и браузер.

## 3. R2-01 — Actual browser executable (DS-R1-RV-01, High) — RESOLVED

Инвентаризация запусков Playwright: `tests/e2e/smoke.test.mjs`, `tests/e2e/isolation.test.mjs`, `scripts/env-report.mjs`. В мутационных копиях работает тот же код. `scripts/install-browsers.mjs` браузер не запускает, только квалифицирует путь; тест 4b в `isolation.test.mjs` намеренно запускает Playwright с пустым синтетическим кешем (это негативный тест R1). Прямых вызовов `chromium.launch()` в лаборатории больше нет.

Механизм (playwright-core 1.65.2, `lib/coreBundle.js`): при `headless: true` без `executablePath` реестр выбирает `chromium-headless-shell`, а `chromium.executablePath()` возвращает полный Chromium. Аргументы Chromium (`--headless` и др.) от выбора бинарника не зависят. Публичная опция `executablePath` позволяет запустить ровно проверенный файл.

Контракт `prepareChromiumLaunch` / `launchIsolatedChromium` выполняет до запуска:
1. окружение = `isolationEnv` (иначе `ENV_MISMATCH`);
2. опции вызывающего кода пусты (иначе `LAUNCH_OPTIONS`);
3. ревизии chromium и headless shell из `browsers.json` совпадают (иначе `PIN_MISMATCH`);
4. реестр Playwright разрешает chromium внутри `<кеш>/chromium-<rev>` (иначе `REGISTRY_MISMATCH`, то есть нет fallback);
5. ожидаемый путь `chromium_headless_shell-<rev>/chrome-headless-shell-mac-arm64/chrome-headless-shell`. Квалифицирована только платформа darwin-arm64, иначе `UNSUPPORTED_PLATFORM`;
6. путь абсолютный, без symlink в любом компоненте, файл существует, realpath совпадает и лежит в кеше (`SYMLINK`, `BROWSER_MISSING`, `OUTSIDE_CACHE`);
7. в `launch()` уходит ровно `{ headless: true, executablePath: <проверенный путь> }` (frozen).

Доказательства:
- Unit `launch-contract.test.mjs` (11 тестов) использует подменённый launcher: при каждом отказе launch вызывается 0 раз. Покрыты: нет headless shell при наличии полного Chromium; symlink-лист на внешний sentinel (sentinel не изменён); symlink каталога ревизии; 4 подмены опций; 4 варианта неправильного env; 3 варианта реестра вне кеша или с другой ревизией; неподдерживаемая платформа; рассогласование ревизий. Все пути синтетические внутри `.cache/tmp` лаборатории, ничего не запускается.
- E2E `browser-isolation-2026-12-12T01-16-08-294Z.json`: `expectedExecutable` = `launchOptions.executablePath` = `PROJECT_ROOT/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`. Главный процесс найден по контексту: прямой потомок, командная строка начинается с проверенного пути и содержит `--user-data-dir` в TMPDIR лаборатории. Найдено 3 процесса (главный и 2 потомка), версия 159.0.8154.6. После `close()` ни один из них не жив (сверка по паре pid+command), процессов с профилем лаборатории нет.
- `npm run env`: `launchedExecutable` — headless shell, версия 159.0.8154.6. Полный Chromium указан отдельно как `executable`.
- Проверки путей — не OS sandbox и не исключают TOCTOU между проверкой и запуском. `ps` служит дополнительным доказательством, а не защитой.

## 4. R2-02 — Deterministic shutdown (DS-R1-F-01, Medium) — RESOLVED

Причина установлена диагностикой `diagnostics/shutdown-race.mjs` на Node 22.17.1: 4 режима по 200 прогонов, результаты в `diagnostics/shutdown-race-results.txt`. Гипотеза R1 о гонке write/close с частичными заголовками **опровергнута**.

| Режим | Результат |
| --- | --- |
| r1 (как R1-тест, без синхронизации) | 195: сервер **не успел принять** соединение до `close()` → `forced=false`; 5: принял → `forced=true`. Совпадение полное |
| accepted (дождаться `connection`, затем частичные заголовки) | 200/200 `forced=true` |
| silent (дождаться `connection`, без данных) | 200/200 `forced=true` |
| completed (полный запрос/ответ keep-alive) | 200/200 `forced=false` |

Контракт `close()` по состояниям:
- соединение idle только после завершённого запроса;
- принятое сервером соединение без завершённого запроса — с частичными заголовками или вовсе без данных — Node считает активным: graceful close его не рвёт, ограниченный forced teardown закрывает через `forceAfterMs`;
- соединение, не принятое к моменту `close()`, сбрасывается вместе со слушающим сокетом.

R1-тест проходил только тогда, когда сервер ещё не успел принять соединение. Его утверждение «частичные заголовки — idle» неверно. Дефекта сервера нет, `src/` не менялся.

Исправление: тест :37 заменён двумя тестами, синхронизированными с событием `connection` на сервере (http-обработчик регистрируется раньше, поэтому соединение уже учтено):
- принятое соединение с частичными заголовками → `forced:true`;
- принятое соединение без данных → `forced:true`.

Оба проверяют ограниченный teardown (меньше `forceAfterMs + 1000` мс), закрытие клиентского сокета, `listening=false` и отказ соединения по порту. Без sleep, retry, skip и увеличения таймаутов. Тесты graceful (idle keep-alive) и forced (зависший ответ) сохранены без изменений. Состояние «ещё не принято» детерминированно воспроизвести нельзя, поэтому оно не тестируется и задокументировано.

Сам `socket.bytesRead` для синхронизации непригоден: пока сокет читает HTTP-парсер, счётчик не растёт. Это проверено (диагностический режим завис и был остановлен).

## 5. Матрица стабильности 100 / 20

| Серия | Команда | Выполнено | PASS | FAIL / skip / cancel | Длительность, мс (min / median / max) |
| --- | --- | --- | --- | --- | --- |
| shutdown-100 | `node --test --test-name-pattern="^принятое соединение" tests/unit/shutdown.test.mjs` (через run-isolated) | 100 | 100 | 0 / 0 / 0 | 539 / 579 / 728 |
| unit-20 | `npm test` (112 тестов) | 20 | 20 | 0 / 0 / 0 | 1025 / 1053 / 1223 |

По строке на каждый прогон (номер, exit, signal, длительность, счётчики): `evidence/stability/*/runs.jsonl`. Retry не применялись, остановка на первом FAIL не потребовалась. Каждый прогон shutdown-100 выполняет 2 теста (200 исполнений). Это не доказательство абсолютного отсутствия флаков.

## 6. R2-03 — Mutation runner (DS-R1-RV-02, Medium) — RESOLVED

Исходы шагов: PASS, TARGET_FAIL, UNEXPECTED_FAIL, UNEXPECTED_PASS, UNRELATED_FAIL, INFRA_ERROR, INVALID. Исходы мутаций: CONTROL_PASS, CONTROL_FAIL, KILLED, SURVIVED, INVALID, INFRA_ERROR.

Правила классификации:
- spawn error, timeout (`ETIMEDOUT`), signal, null status, `[isolation:*]` и неожиданный exit code дают INFRA_ERROR;
- отсутствие сводки `node --test` или 0 тестов тоже дают INFRA_ERROR;
- шаг засчитывается как TARGET_FAIL только если упали ожидаемые тесты с ожидаемой причиной (regex по тексту ошибки), каждый обязательный отказ присутствует и нет посторонних отказов;
- отменённые тесты допустимы только там, где это следствие отказа родителя (M2).

Если M0 не CONTROL_PASS, мутанты не запускаются, прогон INVALID, exit 1. Self-тесты: `mutation-classify.test.mjs`, 17 тестов на синтетических результатах — normal pass, target failure, unrelated failure, ENOENT, signal, timeout, null status, отсутствие сводки, bad/missing evidence, сбой M0, survivor, неизменность исходников.

Сигнатуры: M1 — `#count после клика #inc: ожидается 1 … '2' !== '1'`. Для этого сценарий счётчика усилен: ожидание изменения значения плюс точное сравнение вместо ожидания точного значения с таймаутом; мутант теперь даёт AssertionError по значению, а не TimeoutError. M2 — сигнатура `vendor integrity check failed … sha256 … != 7380e034…` в integrity, во всех отказах unit и в hook e2e-suite. M3a — `нет console errors … Content Security Policy` плюс evidence (CSP-ошибка есть, `blocked=[]`). M3b — `внешние запросы заблокированы … x.css` плюс evidence (`blocked` содержит URL, CSP-ошибок нет).

Квалификационный прогон `2026-12-12T01-16-10-424Z` (exit 0, PASS, KILLED 4/4, `sourcesUnchanged: true`, fingerprint до и после `b7715437…`):

| ID | Verdict | Шаги (исход, exit, счётчики) |
| --- | --- | --- |
| M0 | CONTROL_PASS | integrity PASS 0; unit PASS 0 (112/112); e2e PASS 0 (5/5); evidence smoke/index/guard есть, teardown graceful |
| M1 | KILLED | e2e TARGET_FAIL 1 (4 pass / 1 fail: счётчик, `'2' !== '1'`), evidence без console errors, blocked и pageerror |
| M2 | KILLED | integrity TARGET_FAIL 1; unit TARGET_FAIL 1 (60 pass / 7 fail / 45 cancelled, все отказы — integrity); e2e TARGET_FAIL 1 (suite hook — integrity, 4 cancelled) |
| M3a | KILLED | e2e TARGET_FAIL 1 (счётчик + индекс: CSP), route guard не сработал |
| M3b | KILLED | e2e TARGET_FAIL 1 (счётчик + индекс: route guard), CSP-ошибок нет |

Пробные прогоны во время разработки (сохранены в `evidence/mutations/trial-*`):
- `01-12-12` — FAIL, KILLED 2/4: M1 INVALID, потому что ожидаемая сигнатура не совпала с форматом Node `'2' !== '1'`; M2 INVALID, потому что отказ hook'а suite даёт `fail 0` / `cancelled 4`, а классификатор требовал `fail > 0`. Исправлены сигнатура и критерий (наличие разобранных отказов). Отказы не маскировались.
- `01-13-25` — PASS 4/4.

Журналы R1 (`reports/generated/mutations-r1`, каталоги `.cache/mutation/m0…m3b`) не удалялись.

## 7. R2-04 — Filesystem boundary (DS-R1-RV-03, High) — RESOLVED

`scripts/fs-guard.mjs` проверяет путь непосредственно перед операцией: `assertGuardedPath` требует абсолютный нормализованный путь без `.`/`..`/`//`/завершающего `/`, строго внутри канонического корня (не сам корень), без symlink в существующих компонентах и с realpath внутри корня. Обёртки `guardedRm`, `guardedMkdir` (с повторной проверкой после создания), `guardedWriteFile`, `guardedCopyFile` вызывают операцию только после успешной проверки. Fallback нет.

Покрыты все рекурсивные удаления и создания каталогов, связанные с мутациями, evidence, temp и кешем:
- мутации: WORK, LOGS, копирование, правки копий, `summary.json`, удаление собственного каталога копий;
- e2e: запись evidence;
- `run-isolated`: TMPDIR;
- `install-browsers`: кеш;
- очистка fixture в `isolation`, `integrity`, `launch-contract` и `fs-guard`. Fixture `integrity` перенесены из `os.tmpdir()` в TMPDIR лаборатории.

Прогоны мутаций пишут в новые per-run каталоги: `.cache/mutation/<runId>/` и `reports/generated/mutation-runs/<runId>/`. Удаляется только собственный каталог копий текущего прогона. Старые evidence не трогаются.

Тесты `fs-guard.test.mjs` (7) работают на синтетическом проекте и соседнем каталоге с sentinel внутри `.cache/tmp`. Проверены: symlink в родителе и в листе, traversal, `.`, `//`, завершающий `/`, сам корень, путь вне корня, относительный путь, запись и копирование через symlink-родитель. При отказе callback вызывается 0 раз, а содержимое, mtime, size и ino sentinel не меняются. Отдельный тест проверяет обычный разрешённый путь и реальные операции. Остаточный риск TOCTOU есть, системной изоляции нет.

## 8. Integrity / Loopback / Teardown / Cache / Temp

- `npm run verify` exit 0: integrity OK, unit 112/112, e2e 5/5, 0 skip / 0 cancel. `npm run env` exit 0. `npm run fingerprint` exit 0: 38 файлов, `b7715437462e05d35ab2b94d6ac435041e5fc3fad080386cbdb232cd829c9fd7` — совпадает до и после квалификации и с fingerprint мутационного прогона.
- Loopback: слушатель только `127.0.0.1:8640`. Запрос по LAN IP даёт curl exit 7, по loopback — 200. SIGTERM: exit 0, «graceful shutdown → stopped», порт свободен, процессов лаборатории 0. Одна строка evidence исправлена с пометкой: первичный счётчик «3» совпадал с командной строкой самой проверки, повторная проверка — 0.
- Network guard: M3a/M3b разделяют CSP и route guard, guard self-test PASS. OS-level network isolation не заявляется.
- Общий кеш (read-only metadata, `.links` не читались): до и после R2 IDENTICAL; сверка с началом R1 IDENTICAL. r1228 не восстанавливался.
- Системный temp: записей `playwright*` в `/private/tmp` нет. Новые записи за время R2 — одна стороннего приложения и одна системная macOS, обе не от лаборатории.

## 9. Findings

| ID | Severity | Итог R2 | Доказательства | Остаточный риск |
| --- | --- | --- | --- | --- |
| DS-R1-RV-01 | High | RESOLVED: единый launch contract, запускается проверенный headless shell | §3, launch-contract tests, browser-isolation JSON | path checks ≠ OS sandbox; TOCTOU; квалифицирована одна платформа |
| DS-R1-F-01 | Medium | RESOLVED: причина установлена, тест детерминирован, 100/100 + 20/20 | §4–5, diagnostics, stability | состояние «ещё не принято» не тестируется |
| DS-R1-RV-02 | Medium | RESOLVED: явная классификация, M0 gate, 4/4 KILLED по целевым причинам | §6, summary.json | сигнатуры зависят от формата вывода node --test 22.17.1 |
| DS-R1-RV-03 | High | RESOLVED: fs-guard на всех рекурсивных и создающих операциях, per-run каталоги | §7, fs-guard tests | TOCTOU; не OS sandbox |
| DS-BS-DEV-01 | историческое | MITIGATED, история сохранена; r1228 не восстановлен | shared-cache-* | исторический ущерб не устранён |
| DS-R1-DEV-01 | историческое | MITIGATED, история сохранена; новых записей вне проекта нет | systmp-* | — |

## 10. Deviations

- Тест `shutdown.test.mjs:37` заменён, а не исправлен: его утверждение противоречит фактическому контракту Node (§4). Гарантии graceful и forced close не ослаблены, добавлено покрытие двух состояний.
- Сценарий счётчика в smoke изменён ради диагностируемости M1: ожидание изменения плюс точное сравнение. Строгость не снижена — неверное или неизменившееся значение по-прежнему роняет тест.
- `assertPlaywrightIsolation` удалён и заменён контрактом. Правило в `AGENTS.md` обновлено.
- Второе обращение MCP к Notion повторено после `temporarily_unavailable` (§1).

## 11. Privacy limitations

R2 evidence очищены (см. README каталога): `PROJECT_ROOT`, `HOME`, `USER_TMPDIR`, `USER`, `<PRIVATE-IP>`, обезличены сторонние записи temp. Журнал замен: `evidence/redaction-log.jsonl`.
**Отдельно для PO:** ранее опубликованные R1 evidence (`reports/review/DS-LAB-01.3-R1/`, commit `fd6d755`) содержат личные абсолютные пути (35 файлов), путь пользовательского TMPDIR (2 файла), имена и PID сторонних процессов и приложений (перечень передан PO отдельно, вне репозитория). LAN IP там заменён. История и visibility не менялись; решение о дальнейших действиях — за PO.

## 12. Evidence

`reports/review/DS-LAB-01.3-R2/` с `MANIFEST.sha256`: отчёт, README (содержимое, очистка, mapping тестов), `evidence/` и `diagnostics/`. Сырые журналы и traces остаются локально в `reports/generated/`.

## 13. Final gate

Все 4 замечания квалифицированы. 100/100 и 20/20 PASS. Full verify PASS. M0 CONTROL_PASS, M1/M2/M3a/M3b KILLED по целевым причинам. Новых нарушений изоляции нет, vendor и версии сохранены. **Статус исполнителя: PASS. Bootstrap — HOLD ACCEPTANCE до независимого TL review.** Исполнитель остановился; E01–E05 и следующие этапы не начинались.
