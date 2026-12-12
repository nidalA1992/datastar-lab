# Datastar Lab (DS-LAB)

Локальный исследовательский стенд для изучения Datastar. Bootstrap **DS-LAB-01.3** принят PO (SHA f32a450);
текущий пакет — **DS-LAB-01.4 Reactive Engine & Lifecycle**: эксперименты E01/E02 в формате
**Interactive Learning Playground** (обязательный стандарт, `docs/INTERACTIVE-LEARNING-PLAYGROUND.md`).
E03–E05 не реализованы.

> Только синтетические данные. Не production. Сервер слушает исключительно `127.0.0.1`.

## Версии

| Компонент | Версия | Где зафиксировано |
| --- | --- | --- |
| Datastar (Free) | **v1.0.5**, `bundles/datastar.js` | `vendor/datastar/manifest.json` (URL, tag, commit, SHA-256, размер) |
| Node.js | 22.17.1 | `.node-version`, `package.json#engines` |
| npm | 11.6.2 | `package.json#engines` |
| Playwright | 1.65.2 (Chromium 159.0.8154.6, r1255) | `package.json`, `package-lock.json` |
| Chromium | r1255, **только** в `.cache/ms-playwright/` проекта | `node_modules/playwright-core/browsers.json` |

`engine-strict=true` в `.npmrc`: `npm ci` откажется работать на другой версии Node/npm.
Если нужна другая версия — обновите оба файла осознанно и зафиксируйте это в отчёте.

SHA-256 bundle: `7380e0344b7f937d80ad70ededa1c28578173157ee4748be1850991491d911fd`.
Это контроль целостности локальной копии, **не** подпись издателя. Происхождение подтверждено совпадением
git blob SHA-1 с GitHub API для тега `v1.0.5` (commit `fb03989a5fbb5584d15198e1a4bac151a848ef08`).

## Установка (единственный шаг, которому нужна сеть)

```sh
npm ci                     # playwright@1.65.2 из registry.npmjs.org или локального npm-кеша
npm run browsers:install   # Chromium r1255 в <проект>/.cache/ms-playwright (без sudo, без общего кеша)
```

Сетевые обращения при установке: `registry.npmjs.org` (пакеты `playwright`, `playwright-core`) и CDN Playwright
(`cdn.playwright.dev`: Chromium r1255, Chrome Headless Shell r1255, FFmpeg r1013). Datastar уже лежит в `vendor/`
и при установке/запуске не скачивается. Firefox и WebKit не устанавливаются.

**Не запускайте `npx playwright install`** (и любой `playwright install` вне `npm run browsers:install`): без
переменных изоляции он пишет в общий кеш `~/Library/Caches/ms-playwright` и удаляет оттуда ревизии,
на которые не ссылается ни одна установка Playwright (штатная сборка мусора). Именно так в R0 были удалены
`chromium-1228` и `chromium_headless_shell-1228` (finding DS-BS-DEV-01).

## Изоляция браузеров Playwright (R1)

Все команды, которые загружают Playwright или запускают тесты, идут через один механизм —
`scripts/run-isolated.mjs`. Он до старта дочернего процесса (т. е. до загрузки Playwright) выставляет:

| Переменная | Значение |
| --- | --- |
| `PLAYWRIGHT_BROWSERS_PATH` | `<realpath проекта>/.cache/ms-playwright` |
| `PLAYWRIGHT_SKIP_BROWSER_GC` | `1` — сборка мусора браузеров отключена |
| `TMPDIR`, `TMP`, `TEMP` | `<realpath проекта>/.cache/tmp` — профили браузера, загрузки установки, временные каталоги тестов |

Переменные действуют только в процессах лаборатории; shell profiles и глобальное окружение не меняются,
унаследованные значения этих переменных перекрываются. Выставлять их вручную не нужно.

Проверки (`scripts/browser-isolation.mjs`), все fail closed:

- путь кеша абсолютный, лежит строго внутри канонического корня проекта, ни один компонент пути не symlink
  (в том числе symlink внутри проекта), realpath не выходит за корень;
- код, запускающий браузер (E2E, `npm run env`, установка), сверяет переменные окружения с ожидаемыми и
  завершается с `[isolation:ENV_MISMATCH]`, если его запустили в обход npm-скриптов;
- launch contract (R2, `launchIsolatedChromium`): `chromium.launch({ headless: true })` по умолчанию
  запускает **Chrome Headless Shell**, а не полный Chromium из `chromium.executablePath()`. Поэтому до запуска
  проверяется именно `chromium_headless_shell-<rev>/…/chrome-headless-shell` (ревизия из `browsers.json`
  playwright-core, платформа darwin-arm64): абсолютный путь, наличие, ни одного symlink, realpath в локальном
  кеше; реестр Playwright обязан разрешать chromium в тот же кеш и ревизию. В `launch()` уходит ровно
  `{ headless: true, executablePath: <проверенный путь> }`, другие опции запрещены. При отказе
  (`BROWSER_MISSING`, `SYMLINK`, `LAUNCH_OPTIONS`, `ENV_MISMATCH`, `REGISTRY_MISMATCH`, `UNSUPPORTED_PLATFORM`)
  браузер не запускается. Общий кеш как fallback **не используется**;
- E2E-тест `tests/e2e/isolation.test.mjs` дополнительно (не как защита) сверяет проверенный путь с реально
  запущенным процессом (`ps`: executable, профиль в TMPDIR лаборатории, потомки) и проверяет их завершение.
  Проверки путей — не OS sandbox и не исключают TOCTOU.

Файловые операции с удалением/созданием/записью идут через `scripts/fs-guard.mjs`.

`.cache/` в `.gitignore` и исключён из `npm run fingerprint`. Копии проекта для мутационных проверок
(`.cache/mutation/<runId>/<id>`) используют тот же кеш лаборатории.

## Запуск (офлайн)

```sh
npm start             # http://127.0.0.1:8640
PORT=9000 npm start   # другой порт; PORT=0 — эфемерный
```

Остановка — `Ctrl+C` / `SIGTERM`: graceful shutdown, через 3 с незавершённые соединения закрываются
принудительно, через 5 с процесс завершается с кодом 1, если закрытие зависло.

Маршруты (полный allowlist, всё остальное — 404; методы кроме GET/HEAD — 405):

| Путь | Назначение |
| --- | --- |
| `GET /` | Индекс: версия runtime; E01/E02 *Implemented / awaiting review* (ссылки), E03–E05 *Not implemented* |
| `GET /healthz` | JSON `{status, datastar: {version, sha256}}` |
| `GET /smoke` | Счётчик на `data-signals` / `data-on:click` / `data-text` |
| `GET /assets/lab.css` | Стили |
| `GET /vendor/datastar/datastar.js` | Pinned bundle Datastar |
| `GET /experiments/e01`, `/experiments/e02` | Списки сценариев E01 (8) и E02 (7), строгая CSP |
| `GET /experiments/e01/e01-0N`, `/experiments/e02/e02-0N` | Оболочка Playground: теория, код, Research/Playground Mode, preview, диагностика (CSP оболочки без eval) |
| `GET /experiments/playground/frame?session=…&run=…` | Sandboxed preview-документ: inline bootstrap по sha256, `sandbox allow-scripts` |
| `GET /assets/playground/{shell.js,lab-probe.js,playground.css}` | Оболочка, диагностическая обвязка, стили |
| `GET /experiments/e02/modules/lifecycle-probe.js` | Read-only модуль fixture E02 (`data-probe`) |
| `GET /experiments/e02/heap`, `/experiments/e02/heap/harness.js` | Canonical heap harness E02-08 (без Playground) |

## Interactive Learning Playground (DS-LAB-01.4)

Каждый сценарий E01/E02 открывается как урок: теория на русском с пометками «Документация / Вывод из source /
Гипотеза», ссылки на data-star.dev и pinned source, настоящий код (HTML/JS/CSS), объяснение конструкций,
задания «попробуй изменить», ограничения. **Research Mode** выполняет неизменяемый канонический fixture
(его же используют тесты и evidence); **Playground Mode** — редактируемая копия в памяти вкладки с Run/Stop/
Reset to original/Copy, результат которой не является qualification. Изменённый код выполняется на настоящем
pinned Datastar в sandboxed iframe (opaque origin, отдельная CSP, сеть запрещена). Подробно, включая модель
изоляции и её ограничения, — `docs/INTERACTIVE-LEARNING-PLAYGROUND.md`.

Запуск редактируемого кода предназначен только для кода, который вы написали или проверили сами
(сторонние snippets не выполнять): iframe не защищает от бесконечного цикла и не является OS sandbox.

## Тесты и проверки

```sh
npm run verify:integrity  # SHA-256 и размер vendor-файлов против manifest
npm test                  # node:test: сервер, маршруты, traversal, лимиты, shutdown, integrity, изоляция кеша
npm run test:e2e          # Playwright Chromium: изоляция, счётчик 0→1→2→1, сеть только loopback, teardown
npm run verify            # всё вышеперечисленное; ненулевой exit code при любой ошибке
npm run verify:mutations  # M0–M3b + M4a–M6b на копиях; CONTROL_PASS + 10/10 KILLED по целевым причинам, иначе exit 1
npm run test:p00          # P00: квалификация изоляции Playground (E01-01)
npm run test:e01          # E01: 8 сценариев, независимый oracle, повтор в новом фрейме
npm run test:e02          # E02: 7 функциональных сценариев (включая 1000 циклов), teardown, 5 свежих context
npm run lab:qualify       # 5 независимых прогонов P00/E01/E02 без retry → reports/generated/lab-qualify-<run>/
npm run lab:heap          # E02-08: heap-серии native/datastar/leak 3×3 через CDP → reports/generated/heap-<run>/
npm run lab:screenshots   # скриншоты Playground для ручного review UX → reports/generated/screenshots-<run>/
npm run evidence:publish -- <plan.json>   # guarded публикация evidence в reports/review/DS-LAB-01.4-R1 (см. ниже)
npm run env               # версии OS/Node/npm/Playwright/Datastar, путь и версия Chromium из локального кеша
npm run fingerprint       # SHA-256 исходников (без .git, node_modules, .cache, reports/generated, reports/review)
```

E2E пишет доказательства в `reports/generated/`: `e2e-evidence-<run>.json` (все запросы, консоль, teardown),
`browser-isolation-<run>.json` (executable, версия Chromium, путь запущенного процесса, его завершение) и
Playwright traces `trace-*.zip`; мутации — `mutation-runs/<runId>/` (журналы шагов, evidence копий,
`summary.json` с исходами KILLED/SURVIVED/INVALID/INFRA_ERROR и причинами). Каталог не коммитится. Проверенные доказательства для review лежат в
`reports/review/<задача>/` с manifest SHA-256.

После установки тесты и сервер не используют сеть, кроме loopback. Внешние запросы страниц стенда
блокируются двумя независимыми слоями: CSP сервера и route guard Playwright (любой запрос не к собственному
origin прерывается и роняет тест). Мутации M3a/M3b проверяют каждый слой отдельно. Это изоляция браузерного
контекста, а **не** сетевая изоляция на уровне ОС: процессы Node и браузера технически могут открыть
соединение, просто тесты такие соединения фиксируют и падают.

## Квалификация и evidence (DS-LAB-01.4-R1)

- **Владение ресурсами** (`scripts/lab-resources.mjs`): E2E-хелпер, `lab:heap` и `lab:screenshots` регистрируют
  сервер, браузер, contexts и CDP сразу после получения; при отказе старта (launch, версия браузера), сценария
  или записи evidence уже полученные ресурсы закрываются в обратном порядке, каждый close ограничен deadline,
  отказ одного close не мешает остальным. Первичная ошибка сохраняется, ошибки cleanup — отдельно; ошибка
  cleanup никогда не даёт PASS. Зависший close помечается `CLEANUP_TIMEOUT` (процессы по имени/PID не убиваются).
- **Квалификация** (`scripts/qualify-oracle.mjs`): `lab:qualify` принимает только полную матрицу 5 × (P00 11,
  E01 9, E02 8) — 15 строк, 140 test executions, exit 0, без signal/spawn error, сводка однозначно распознана,
  fail/cancelled/skipped/todo = 0. Отказ изоляции останавливает выполнение (BLOCKED).
- **Heap** (`scripts/heap-series.mjs`): превышение лимита, нарушение инварианта ресурсов, pageerror/blocked или
  ошибка останавливают все дальнейшие точки, прогоны и режимы; сохраняются данные до аварийной точки и список
  невыполненных серий; вердикт для неполного набора не вычисляется; exit ≠ 0.
- **Evidence** (`scripts/evidence-pipeline.mjs`): staging → очистка → manifest → доставка, всё через fs-guard.
  План `reports/generated/<…>/plan.json`: `{ "runId", "include": [пути относительно reports/generated],
  "rename": { src: dest }, "manifest": true }`. Источник — только явный список обычных текстовых файлов
  (`.txt/.json/.jsonl/.md`, ≤ 4 MiB) внутри `reports/generated`, без symlink/`..`/абсолютных путей и запрещённых
  имён; назначение — только новые файлы в `reports/review/DS-LAB-01.4-R1` (без перезаписи R0). План проверяется
  целиком до чтения; признаки credentials после очистки отменяют публикацию всего набора.

## Структура

```
.node-version, .npmrc, package.json, package-lock.json
AGENTS.md                правила для агентов-исполнителей
vendor/datastar/         datastar.js, LICENSE.md (MIT, Star Federation), manifest.json
src/server.mjs           node:http, loopback-only, таймауты, graceful shutdown, CLI
src/routes.mjs           allowlist маршрутов, валидация URL, CSP, заголовки
src/pages.mjs            HTML индекса и smoke, общий layout
src/experiments.mjs      загрузка fixture E01/E02, страницы Playground, allowlist маршрутов экспериментов
src/playground/          shell.js (оболочка), frame-bootstrap.js (inline bootstrap фрейма), lab-probe.js, playground.css
experiments/             e01-signals/, e02-lifecycle/: README, scenarios.mjs (уроки), <id>/example.{html,js,css};
                         e02-lifecycle/modules/lifecycle-probe.js, e02-lifecycle/heap/ (harness E02-08)
docs/                    INTERACTIVE-LEARNING-PLAYGROUND.md — обязательный стандарт
src/integrity.mjs        проверка vendor по manifest (сервер не стартует при расхождении)
src/public/lab.css       стили
scripts/                 verify-vendor, fingerprint (+ source-files), env-report,
                         browser-isolation, run-isolated, install-browsers, fs-guard,
                         mutation-check (+ mutation-classify), lab-qualify (+ qualify-oracle),
                         lab-heap (+ heap-series), lab-screenshots, lab-resources, evidence-pipeline
tests/unit/              node:test
tests/e2e/               node:test + Playwright
reports/                 README; generated/ — артефакты прогонов (игнорируются); review/ — проверенные evidence
.cache/                  локальный кеш браузеров, TMPDIR, копии для мутаций (игнорируется)
CLAUDE.md                ссылка на AGENTS.md для Claude Code
```

Каталоги `src/transport/`, `src/fixtures/` из предложенной архитектуры v0.1 **не созданы**: пустые пакеты
будущих этапов не создаются (E03–E05 — следующие задачи).

## Ограничения

- CSP на `/smoke` и в sandboxed preview-фрейме Playground содержит `'unsafe-eval'`: Datastar без `data-nonce`
  компилирует выражения через `Function`. Это не заявление о CSP security readiness; nonce-режим — E05.
  Индекс, списки экспериментов, оболочка Playground, heap harness и ответы с ошибками — без `unsafe-*`.
- Проверен только Chromium. Firefox и WebKit для Playwright 1.65.2 не установлены и не прогонялись.
- Изоляция кеша гарантируется для команд из `package.json`. Прямой запуск `npx playwright …` или
  `node --test tests/e2e/…` в обход npm-скриптов не защищён от записи в общий кеш на уровне ОС;
  E2E и `npm run env` в этом случае падают на проверке окружения до запуска браузера.
- Отсутствие побочных записей вне проекта проверено выборочно (общий кеш до/после, системный TMPDIR),
  а не трассировкой файловой системы. Chromium может писать в пользовательские каталоги macOS вне TMPDIR;
  это не исследовалось.
- `.npmrc` отключает файлы логов npm (`logs-max=0`) и update-notifier, чтобы `npm run` не писал в `~/.npm`.
- Принудительный teardown проверен в unit-тесте с подменённым «никогда не отвечающим» обработчиком:
  все маршруты bootstrap синхронны, реального долгоживущего ответа пока нет (появится с SSE в E04).
- Хранилища, SSE, fault-сценарии и `/api/e04/*` отсутствуют намеренно; `/experiments/*` — только E01/E02.
- Исходники и review evidence — в GitHub-репозитории Datastar Lab (правила — `AGENTS.md`);
  `npm run fingerprint` не зависит от git и остаётся основной сверкой исходников.
