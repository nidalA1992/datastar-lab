# Datastar Lab (DS-LAB)

Локальный исследовательский стенд для изучения Datastar. Текущий этап — **DS-LAB-01.3 Bootstrap**:
минимальный каркас без экспериментов E01–E05.

> Только синтетические данные. Не production. Сервер слушает исключительно `127.0.0.1`.

## Версии

| Компонент | Версия | Где зафиксировано |
| --- | --- | --- |
| Datastar (Free) | **v1.0.5**, `bundles/datastar.js` | `vendor/datastar/manifest.json` (URL, tag, commit, SHA-256, размер) |
| Node.js | 22.17.1 | `.node-version`, `package.json#engines` |
| npm | 11.6.2 | `package.json#engines` |
| Playwright | 1.65.2 (Chromium 159.0.8154.6, r1255) | `package.json`, `package-lock.json` |

`engine-strict=true` в `.npmrc`: `npm ci` откажется работать на другой версии Node/npm.
Если нужна другая версия — обновите оба файла осознанно и зафиксируйте это в отчёте.

SHA-256 bundle: `7380e0344b7f937d80ad70ededa1c28578173157ee4748be1850991491d911fd`.
Это контроль целостности локальной копии, **не** подпись издателя. Происхождение подтверждено совпадением
git blob SHA-1 с GitHub API для тега `v1.0.5` (commit `fb03989a5fbb5584d15198e1a4bac151a848ef08`).

## Установка (единственный шаг, которому нужна сеть)

```sh
npm ci                          # playwright@1.65.2 из registry.npmjs.org или локального npm-кеша
npx playwright install chromium # браузер в ~/Library/Caches/ms-playwright (без sudo)
```

Сетевые обращения при установке: `registry.npmjs.org` (пакеты `playwright`, `playwright-core`) и CDN Playwright
(Chromium r1255). Datastar уже лежит в `vendor/` и при установке/запуске не скачивается.

Внимание: `npx playwright install` удаляет из общего кеша ревизии браузеров, на которые не ссылается
ни одна установка Playwright (штатная сборка мусора Playwright).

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
npm test                  # node:test: сервер, маршруты, traversal, лимиты, shutdown, integrity
npm run test:e2e          # Playwright Chromium: счётчик 0→1→2→1, сеть только loopback, teardown
npm run verify            # всё вышеперечисленное; ненулевой exit code при любой ошибке
npm run env               # версии OS/Node/npm/Playwright/браузеров
npm run fingerprint       # SHA-256 исходников (без node_modules и reports/generated)
```

E2E пишет доказательства в `reports/generated/`: `e2e-evidence-<run>.json` (все запросы, консоль, teardown)
и Playwright traces `trace-*.zip` (`npx playwright show-trace <file>`). Каталог не предназначен для коммита.

После установки тесты и сервер не используют сеть, кроме loopback: E2E блокирует любой запрос
не к собственному origin и падает, если такой запрос был.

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
scripts/                 verify-vendor, fingerprint, env-report
tests/unit/              node:test
tests/e2e/               node:test + Playwright
reports/                 README; generated/ — артефакты прогонов (игнорируются)
```

Каталоги `experiments/`, `src/transport/`, `src/fixtures/` из предложенной архитектуры v0.1 **не созданы**:
пустые пакеты будущих этапов не создаются (E01–E05 — следующие задачи).

## Ограничения

- CSP на `/smoke` временно содержит `'unsafe-eval'`: Datastar без `data-nonce` компилирует выражения через
  `Function`. Это не заявление о CSP security readiness; nonce-режим проверяется в E05.
  Индекс и ответы с ошибками отдаются со строгой CSP без скриптов.
- Проверен только Chromium. Firefox и WebKit для Playwright 1.65.2 не установлены и не прогонялись.
- Принудительный teardown проверен в unit-тесте с подменённым «никогда не отвечающим» обработчиком:
  все маршруты bootstrap синхронны, реального долгоживущего ответа пока нет (появится с SSE в E04).
- Хранилища, SSE, fault-сценарии, `/api/e04/*`, `/experiments/*` отсутствуют намеренно.
- Нет git-репозитория; воспроизводимость фиксируется через `npm run fingerprint`.
