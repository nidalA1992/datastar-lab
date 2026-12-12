# Datastar Lab (DS-LAB)

Локальный исследовательский стенд для изучения Datastar. Текущий этап — **DS-LAB-01.3 Bootstrap**
(с корректирующей задачей R1: изоляция кеша браузеров): минимальный каркас без экспериментов E01–E05.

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
| `GET /` | Индекс: версия runtime, пять будущих экспериментов (все *Not implemented*) |
| `GET /healthz` | JSON `{status, datastar: {version, sha256}}` |
| `GET /smoke` | Счётчик на `data-signals` / `data-on:click` / `data-text` |
| `GET /assets/lab.css` | Стили |
| `GET /vendor/datastar/datastar.js` | Pinned bundle Datastar |

## Тесты и проверки

```sh
npm run verify:integrity  # SHA-256 и размер vendor-файлов против manifest
npm test                  # node:test: сервер, маршруты, traversal, лимиты, shutdown, integrity, изоляция кеша
npm run test:e2e          # Playwright Chromium: изоляция, счётчик 0→1→2→1, сеть только loopback, teardown
npm run verify            # всё вышеперечисленное; ненулевой exit code при любой ошибке
npm run verify:mutations  # M0–M3b на копиях; CONTROL_PASS + 4/4 KILLED по целевым причинам, иначе exit 1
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

## Структура

```
.node-version, .npmrc, package.json, package-lock.json
AGENTS.md                правила для агентов-исполнителей
vendor/datastar/         datastar.js, LICENSE.md (MIT, Star Federation), manifest.json
src/server.mjs           node:http, loopback-only, таймауты, graceful shutdown, CLI
src/routes.mjs           allowlist маршрутов, валидация URL, CSP, заголовки
src/pages.mjs            HTML индекса и smoke
src/integrity.mjs        проверка vendor по manifest (сервер не стартует при расхождении)
src/public/lab.css       стили
scripts/                 verify-vendor, fingerprint (+ source-files), env-report,
                         browser-isolation, run-isolated, install-browsers, fs-guard,
                         mutation-check (+ mutation-classify)
tests/unit/              node:test
tests/e2e/               node:test + Playwright
reports/                 README; generated/ — артефакты прогонов (игнорируются); review/ — проверенные evidence
.cache/                  локальный кеш браузеров, TMPDIR, копии для мутаций (игнорируется)
CLAUDE.md                ссылка на AGENTS.md для Claude Code
```

Каталоги `experiments/`, `src/transport/`, `src/fixtures/` из предложенной архитектуры v0.1 **не созданы**:
пустые пакеты будущих этапов не создаются (E01–E05 — следующие задачи).

## Ограничения

- CSP на `/smoke` временно содержит `'unsafe-eval'`: Datastar без `data-nonce` компилирует выражения через
  `Function`. Это не заявление о CSP security readiness; nonce-режим проверяется в E05.
  Индекс и ответы с ошибками отдаются со строгой CSP без скриптов.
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
- Хранилища, SSE, fault-сценарии, `/api/e04/*`, `/experiments/*` отсутствуют намеренно.
- Исходники и review evidence — в GitHub-репозитории Datastar Lab (правила — `AGENTS.md`);
  `npm run fingerprint` не зависит от git и остаётся основной сверкой исходников.
