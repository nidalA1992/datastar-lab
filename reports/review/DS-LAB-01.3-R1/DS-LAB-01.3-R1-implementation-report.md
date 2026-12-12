# DS-LAB-01.3-R1 — Implementation Report

**Status: IMPLEMENTED — READY FOR TL REVIEW.** Не является приёмкой: Bootstrap остаётся HOLD ACCEPTANCE до TL review.
Исполнитель: Claude Code. Дата: 2026-12-12. Сессия 1 (UTC 00:05–00:35) остановлена PO из-за DS-R1-DEV-01. Сессия 2 (UTC 00:38–00:50, по команде PO «Приступай к реализации R1») исправила дефект и завершила R1.
E01–E05 и DS-LAB-01.4 не начинались. Merge и deploy не выполнялись. ZIP не создавался.
Commit SHA и подтверждение remote ref указаны в Notion-версии отчёта, потому что SHA не может содержаться в собственном коммите.

## 1. Executive Summary

- **Изоляция:** Chromium r1255 установлен только в `<проект>/.cache/ms-playwright`. Реально запущенный процесс взят из локального кеша, fallback на общий кеш отсутствует. Метаданные общего кеша `~/Library/Caches/ms-playwright` идентичны снимку начала R1 (00:07:49Z).
- **DS-R1-DEV-01 исправлен:** тесты больше не удаляют `TMPDIR` у дочерних процессов, а направляют его внутрь проекта. Тест 4b дополнительно проверяет, что временные каталоги Playwright созданы в синтетическом TMPDIR проекта. После полной регрессии в `/private/tmp` нет записей `playwright*`.
- **Регрессия:** `npm run verify` exit 0. Unit 76/76 (64 из R0 + 12 новых), E2E 5/5 (4 из R0 + 1 новый), 0 skip. `verify:mutations`: run 1 exit 1 (M0 CONTROL_FAIL из-за флака R0), runs 2–3 exit 0 (M0 CONTROL_PASS, M1/M2/M3a/M3b KILLED).
- **Новый finding DS-R1-F-01 (R0, flaky):** `tests/unit/shutdown.test.mjs:37` нестабилен: 4 fail из 40 изолированных запусков на R1 и 3 из 40 на R0 baseline `da7f295`. Тест и `src/` в R1 не менялись. Решение — за TL.
- **Политики:** Notion Access Policy (только официальный Notion MCP) и GitHub Identity & Delivery Policy (только `nidalA1992`) закреплены в `AGENTS.md`, указатели на них добавлены в `CLAUDE.md`.
- **GitHub:** https://github.com/nidalA1992/datastar-lab, ветки `main` (baseline R0) и `review/ds-lab-01.3-r1` (R1).

## 2. Scope & Constraints

Работа шла только в `/Users/nidal/WebstormProjects/datastar-lab`. Соседние проекты не читались. Общий кеш Playwright не изменялся, r1228 не восстанавливался. Не менялись глобальные Git, gh, SSH, credentials, shell profiles, Node, npm, Playwright и Datastar. sudo не использовался. Firefox и WebKit не устанавливались. SSE и nonce-CSP вне R1.
Notion: сессия 2 работала исключительно через официальный Notion MCP (`notion-fetch`, `notion-create-pages`). Браузер, Claude in Chrome и Computer Use не использовались.
Согласованное отклонение: репозиторий **публичный** (R1 требует приватный), это осознанное решение PO.

## 3. Preflight (сессия 2, до изменений)

| Проверка | Результат |
| --- | --- |
| Канонический путь | `pwd -P` = `/Users/nidal/WebstormProjects/datastar-lab` |
| Baseline `da7f295` (штатный `fingerprint.mjs` R0 на `git archive`) | 25 файлов, `8abc7d583ca3b24b02bec434aa4f3f270993b0cd04978b9a97c1e65ac437e09b` — **совпадает с R0** |
| Новая логика перечня на дереве baseline | тот же хеш `8abc7d58…e09b` |
| Рабочее дерево на входе | 33 файла, `bf86412e…19b4f6` — совпадает с состоянием на момент остановки сессии 1 |
| Версии | Node v22.17.1, npm 11.6.2, Playwright 1.65.2, Datastar 1.0.5, Chromium r1255 (159.0.8154.6) |
| Общий кеш | идентичен снимку начала R1 (`evidence/shared-cache-before.txt`, `evidence/history/shared-cache-r1-start.txt`) |
| `/private/tmp` | записей `playwright*` нет: 20 каталогов инцидента удалены в сессии 1 по разрешению PO |
| Identity | `gh auth status`: активный аккаунт `nidalA1992`; локально `user.name=nidalA1992`, `user.email=94831849+nidalA1992@users.noreply.github.com`; origin `https://github.com/nidalA1992/datastar-lab.git` |
| Remote | пуст (0 refs) до push |

Методическая заметка: первая попытка проверить baseline дала другой хеш (`5a357201…`), потому что я подложил в копию новые `fingerprint.mjs` и `source-files.mjs`, а они сами входят в перечень. Пересчёт штатным скриптом baseline совпал с R0.

## 4. Baseline R0

Commit `da7f295399b1959740eaba4f484748282542ccc5` «chore(lab): establish DS-LAB-01.3 bootstrap baseline» на `main`, создан в сессии 1. В нём 25 файлов из allowlist, author и committer `nidalA1992 <94831849+nidalA1992@users.noreply.github.com>`. Отправлен в сессии 2.

## 5. GitHub Identity Verification

| Параметр | Значение |
| --- | --- |
| Repository | https://github.com/nidalA1992/datastar-lab (URL подтверждён PO) |
| Owner | `nidalA1992` (`gh repo view`: owner.login=nidalA1992) |
| Видимость | public — решение PO |
| Транспорт | HTTPS, `credential.helper=!gh auth git-credential` только в `.git/config` (до него `credential.helper=` сбрасывает системный osxkeychain) |
| gh | активный аккаунт `nidalA1992`. Второй аккаунт gh неактивен и не использовался |
| Глобальный git user | другой, **не менялся** |
| Email | официальный noreply `<id>+<login>@users.noreply.github.com`, id из `gh api user`, подтверждён PO |

## 6. Изменения R1

Изменены: `.gitignore` (`.cache/`), `.npmrc` (`logs-max=0`, `update-notifier=false`), `AGENTS.md`, `README.md`, `package.json` (только scripts), `reports/README.md`, `scripts/env-report.mjs`, `scripts/fingerprint.mjs`, `tests/e2e/smoke.test.mjs` (+5 строк: guard изоляции перед `launch()`, executable в evidence; assertions не менялись).
Новые: `CLAUDE.md`, `scripts/browser-isolation.mjs`, `scripts/run-isolated.mjs`, `scripts/install-browsers.mjs`, `scripts/source-files.mjs`, `scripts/mutation-check.mjs`, `tests/unit/isolation.test.mjs`, `tests/e2e/isolation.test.mjs`, `reports/review/DS-LAB-01.3-R1/` (отчёт и evidence с `MANIFEST.sha256`).
Зависимости и версии не менялись, `package-lock.json` не тронут.

Сессия 2 добавила:
- `tests/unit/isolation.test.mjs`: `envWithout()` удаляет только переменные Playwright, а `TMPDIR/TMP/TEMP` задаёт на каталог внутри проекта (`<lab>/.cache/tmp`, для 4b — синтетический `tmp-4b`). Тест 4b теперь проверяет, что каталоги `playwright*` появились в этом TMPDIR. Это усиление: проверок не убавилось.
- `AGENTS.md`: раздел **Notion Access Policy**.
- `CLAUDE.md`: перечислены обе политики и краткая сводка (без собственных правил).

## 7. Browser Isolation Architecture

- `scripts/run-isolated.mjs` — единая точка запуска. До старта дочернего процесса, то есть до загрузки Playwright, выставляет `PLAYWRIGHT_BROWSERS_PATH=<realpath>/.cache/ms-playwright`, `PLAYWRIGHT_SKIP_BROWSER_GC=1` и `TMPDIR/TMP/TEMP=<realpath>/.cache/tmp`, перекрывая унаследованные значения. Через него идут `browsers:install`, `test`, `test:e2e` (а значит, и `verify`), `env` и `verify:mutations`.
- `scripts/browser-isolation.mjs` проверяет путь: абсолютный, строго внутри канонического корня, без symlink в компонентах, realpath не выходит за корень. Перед запуском браузера код вызывает `assertIsolatedEnv` (иначе `ENV_MISMATCH`) и `assertLocalExecutable` (`BROWSER_MISSING` или `OUTSIDE_CACHE`).
- Fail closed подтверждён до установки (сессия 1, `evidence/history/`): `e2e-before-install.log.txt` → `BROWSER_MISSING`, exit 1; `e2e-bare-no-wrapper.log.txt` и `env-bare-no-wrapper.log.txt` → `ENV_MISMATCH`, exit 1.
- `npm run browsers:install` вызывает локальный CLI `node_modules/playwright/cli.js install chromium` (не npx) и завершился с exit 0. Установлены `chromium-1255`, `chromium_headless_shell-1255`, `ffmpeg-1013` и `.links`, все внутри локального кеша. Сеть при установке: `cdn.playwright.dev`. Подробно — `evidence/history/browsers-install.log.txt`.
- Мутационные копии в `.cache/mutation/<id>` используют кеш лаборатории (`isolationRootFor`).

## 8. Shared Cache Before/After

Снимаются только метаданные: имена, число записей, `du`, mtime. Содержимое `.links` не читалось.
`evidence/shared-cache-diff.txt`: снимки до и после регрессии сессии 2 — IDENTICAL. Сверка с началом R1 (00:07:49Z) по записям — IDENTICAL.
R1 не восстанавливает историческое состояние: удалённые в R0 `chromium-1228` и `chromium_headless_shell-1228` по-прежнему отсутствуют (DS-BS-DEV-01).

## 9. System temp

`evidence/systmp-before.txt` и `evidence/systmp-after.txt`: в `/private/tmp` нет записей `playwright*`. Новые записи в `/private/tmp` за время регрессии принадлежат сторонним процессам (`lsof`): `unblocked-mcp.log` (unblocked), `boost_interprocess/CefRaster…` (WebStorm/`cef_server`), `.s.PGSQL.5432*` (сокет PostgreSQL; в лаборатории нет БД). В `$TMPDIR` появился только системный `TemporaryItems` macOS; `playwright-transform-cache-501` датирован 8 декабря и создан не лабораторией.
Каталог `.cache/tmp` проекта после прогонов содержит только `node-compile-cache` и маркер проверки.

## 10. Isolation Tests

`tests/unit/isolation.test.mjs`, 12 тестов, все PASS:
- (1) локальный путь принимается и канонизируется; конфигурация проекта;
- (2) путь вне проекта, `..`, сам корень и относительный путь отклоняются;
- (3) symlink наружу (промежуточный и конечный) и symlink внутри проекта отклоняются; правило корня для копий в `<lab>/.cache`;
- (4a) `BROWSER_MISSING` и `OUTSIDE_CACHE`;
- (4b) Playwright с пустым синтетическим кешем падает с `Executable doesn't exist at <синтетический путь>`, без обращения к общему кешу; временные файлы — в TMPDIR проекта;
- без run-isolated → `ENV_MISMATCH`, `npm run env` exit 1;
- (6a) все команды с Playwright идут через run-isolated, без `npx` и прямого `playwright install`;
- (6b) run-isolated выставляет одинаковые переменные и перекрывает унаследованные; проброс exit code.

Ни один негативный тест не обращается к общему кешу.
`tests/e2e/isolation.test.mjs`: executable из локального кеша, версия 159.0.8154.6. Путь реально запущенного процесса по `ps`: `…/datastar-lab/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`. После `close()` процесс завершён, дочерних процессов нет (`evidence/browser-isolation-2026-12-12T00-40-33-843Z.json`).

## 11. Regression Results (сессия 2, старт 2026-12-12T00:40:32Z)

| Команда | Exit | Итог |
| --- | --- | --- |
| `npm run verify` | 0 | integrity OK; unit 76 / pass 76 / fail 0 / skip 0; e2e 5 / pass 5 / fail 0 / skip 0 |
| `npm run verify:mutations` run 1 | **1** | M0 CONTROL_FAIL: в копии M0 упал R0-тест `shutdown.test.mjs:37` (см. DS-R1-F-01); M1–M3b KILLED |
| `npm run verify:mutations` run 2 | 0 | M0 CONTROL_PASS, M1/M2/M3a/M3b KILLED |
| `npm run verify:mutations` run 3 | 0 | M0 CONTROL_PASS, M1/M2/M3a/M3b KILLED |
| `npm run env` | 0 | см. §15 |
| `npm run fingerprint` | 0 | 33 файла, `fd8e177d3a3fbbe9e4ee40679d3ce1661368fe796624527101cefbb420d01e79` |

Все 64 unit и 4 E2E из R0 сохранены без ослабления. Сохранены все три прогона мутаций, включая неуспешный (`evidence/mutations/run1..3`).

## 12. Mutation Testing

`scripts/mutation-check.mjs` делает копии в `.cache/mutation/<id>`. Fingerprint исходников до и после совпадает (`project sources unchanged: true`).

| ID | Мутация | Результат |
| --- | --- | --- |
| M0 | контроль, без изменений | runs 2–3: integrity/unit/e2e exit 0; run 1: unit exit 1 (флак DS-R1-F-01) |
| M1 | `$count++` → `$count+=2` | e2e exit 1 |
| M2 | XOR 1 байта в `datastar.js` | integrity, unit и e2e exit 1 |
| M3a | внешний stylesheet, CSP без изменений | e2e exit 1: CSP violation, route guard не сработал — блокировала **CSP** |
| M3b | тот же stylesheet, CSP разрешает его origin | e2e exit 1: `blocked` содержит URL, CSP-ошибок нет — блокировал **route guard** |

## 13. Network Qualification

Слои защиты: (1) сервер слушает только `127.0.0.1`; (2) CSP ответов; (3) route guard Playwright. M3a и M3b разделяют слои 2 и 3. Сетевая изоляция на уровне ОС **не заявляется**: процессы Node и Chromium технически могут открыть внешнее соединение, тесты только фиксируют такие запросы браузерного контекста.

## 14. Loopback & Teardown

`evidence/loopback-teardown.txt` (00:43:11Z): `lsof` показывает только `127.0.0.1:8640 (LISTEN)`. curl по LAN IP → exit 7, по loopback → `/healthz` 200. После SIGTERM сервер завершился с exit 0: порт свободен, pid завершён, curl → exit 7. Оставшихся процессов из `.cache` и `src/server` нет. LAN IP заменён на `<LAN-IP>`.

## 15. Integrity & Environment

`vendor/datastar` не изменён: sha256 `7380e0344b7f937d80ad70ededa1c28578173157ee4748be1850991491d911fd`, v1.0.5. Окружение (`npm run env`, `evidence/env.txt`): macOS 15.6, Darwin 24.6.0 arm64, Node v22.17.1, npm 11.6.2, Playwright 1.65.2. Chromium r1255 из локального кеша. Firefox и WebKit не установлены, их пути тоже указывают в локальный кеш.

## 16. Source Fingerprint

- R0 и baseline `da7f295`: 25 файлов, `8abc7d583ca3b24b02bec434aa4f3f270993b0cd04978b9a97c1e65ac437e09b`.
- R1 (сессия 1, остановка): 33 файла, `bf86412e98e004612fffb0d4b6e07bf185c45a09b6fcd9207abdf6072e19b4f6`.
- R1 (финал, совпадает с R1 commit): 33 файла, `fd8e177d3a3fbbe9e4ee40679d3ce1661368fe796624527101cefbb420d01e79`.

Исключены `.git`, `node_modules`, `.cache`, `reports/generated`, `reports/review`. Symlink в дереве исходников даёт ошибку.

## 17. Review Evidence

`reports/review/DS-LAB-01.3-R1/evidence/` с `MANIFEST.sha256`: verify output, коды выхода, env, fingerprint, E2E JSON, isolation JSON, 3 прогона мутаций с логами, loopback/teardown, метаданные общего кеша и temp до и после, замер флака. В `history/` — журналы сессии 1: установка, fail closed до установки, снимок кеша на старте R1, инцидент `/tmp`.
Журналы `*.log` хранятся как `*.log.txt`: корневой `.gitignore` игнорирует `*.log`, а исключения для review evidence не добавлялись.
Сырые трассы (`trace-*.zip`), журналы и копии мутаций остаются локально в `reports/generated/` и не публикуются.

## 18. Findings & Deviations

| ID | Выполнено | Доказательства | Остаточный риск | Статус |
| --- | --- | --- | --- | --- |
| DS-BS-DEV-01 (R0, удалены r1228 в общем кеше) | локальный кеш, GC отключён, run-isolated, fail closed, запрет `npx playwright install` в AGENTS/README | §7–8 | r1228 не восстановлен (вне R1); прямой запуск Playwright в обход npm-скриптов не защищён на уровне ОС | MITIGATED (историю не стирать) |
| DS-BS-RV-01 (evidence для TL) | GitHub: baseline + R1, evidence с manifest | §4, §17 | — | RESOLVED, ожидает TL |
| DS-BS-RV-02 (сеть) | M3a/M3b разделяют CSP и route guard | §12–13 | изоляции на уровне ОС нет, не заявляется | PARTIAL (квалифицировано) |
| DS-BS-RV-03 (pin runtime) | версии не менялись | §3, §15 | — | RESOLVED |
| DS-R1-DEV-01 (сессия 1, High, procedural: тест 4b писал в `/tmp`) | 20 пустых каталогов удалены по разрешению PO; `envWithout()` исправлен; 4b проверяет TMPDIR проекта; сверка `/tmp` до и после | `history/tmp-incident.txt`, `systmp-*.txt` | прочие пути записи Chromium вне TMPDIR не трассировались | RESOLVED |
| **DS-R1-F-01 (новый, Medium, R0 flaky test)** | измерено и подтверждено на R0 baseline; тест не менялся | `flaky-shutdown.txt`, `mutations/run1/M0-test.log.txt` | `npm run verify` и M0 могут падать без дефекта кода | OPEN — решение TL |

Причина DS-R1-F-01 (гипотеза, не доказана): тест ожидает, что соединение с незавершёнными заголовками всегда idle при `close()`. Если байты успели дойти до HTTP-парсера, Node считает соединение активным, и `close()` возвращает `forced: true` после `forceAfterMs`. Результат зависит от тайминга. Замеры: 36 pass / 4 fail из 40 изолированных запусков на R1, 6 pass / 4 fail из 10 запусков `npm test`, 37 pass / 3 fail из 40 на R0 `da7f295`. Возможные варианты (не реализованы, требуют решения TL): дождаться приёма байтов сервером перед `close()` или разделить два сценария — до и после начала парсинга.

Прочие отклонения: репозиторий public (решение PO); author email — noreply по id (подтверждён PO); добавлен 5-й E2E-тест; в `.npmrc` добавлены `logs-max=0` и `update-notifier=false`.

## 19. Remaining Limitations

Побочные записи проверялись выборочно (общий кеш, `$TMPDIR`, `/tmp`, `~/.npm/_logs`), без трассировки ФС. Проверен только Chromium. SSE, nonce-CSP, Firefox и WebKit вне R1. Исторический baseline общего кеша до R0 неизвестен. Отсутствие исторического ущерба не утверждается.

## 20. Final Status

**IMPLEMENTED — READY FOR TL REVIEW.** Требования R1-01…R1-05 выполнены, кроме приватности репозитория (решение PO). Открыт finding DS-R1-F-01. Нужны решения TL по DS-R1-F-01 и по приёмке Bootstrap. Исполнитель останавливается и ожидает TL review.
