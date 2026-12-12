# AGENTS.md — правила для исполнителей (Claude Code и др.)

## Роли

PO — пользователь. Technical Lead — ChatGPT. Исполнитель — агент. Задания и отчёты — в Notion (проект Datastar Lab).
Работа идёт только по утверждённому заданию; следующий пакет не начинается без команды PO.

## Evidence-first

- Любое утверждение о поведении подтверждается командой, её фактическим exit code и выводом,
  тестом или артефактом в `reports/generated/` (локально) или `reports/review/<задача>/` (в GitHub).
- Fail, skip, ограничения и отклонения от спецификации указываются явно. Нельзя менять тесты ради
  зелёного статуса, нельзя заменять ожидание состояния на `sleep`.
- Метрики показываются только после реальных измерений с указанием окружения.
- Негативный результат — допустимый finding.

## Границы изменений

- Менять только файлы этого каталога. Не трогать другие проекты, глобальные инструменты, глобальный Node.
- Без `sudo`. Зависимости — только локальные, с точными версиями и lockfile. Новая зависимость — только
  с обоснованием и согласованием TL.
- Datastar — только `vendor/datastar/` v1.0.5 по manifest. Никаких CDN, `latest` и неявной смены версии.
  Обновление bundle — отдельная задача с новым manifest.
- Запрещено: React, HeroUI, Tailwind, Vite/бандлеры, Docker, БД, Datastar Pro и Rocket (до решения PO).
- Сервер — только `127.0.0.1`. Никакого public ingress, внешних URL, прокси, production-адресов.
- Только синтетические данные. Никаких секретов, токенов и персональных данных в коде, логах и отчётах.

## Браузеры Playwright: только локальный кеш (Fail Closed)

- Браузеры живут только в `<проект>/.cache/ms-playwright`. Общий кеш `~/Library/Caches/ms-playwright`
  не изменять, не чистить, не восстанавливать и не использовать как fallback.
- Установка браузера — только `npm run browsers:install`. Запрещены `npx playwright install` и любой
  `playwright install` в обход `scripts/run-isolated.mjs`.
- Тесты и вспомогательные команды — только через npm-скрипты (`npm test`, `npm run test:e2e`, `npm run verify`,
  `npm run env`, `npm run verify:mutations`, `npm run test:p00|test:e01|test:e02`, `npm run lab:qualify`, `npm run lab:heap`,
  `npm run lab:screenshots`). Новый код, создающий сервер/браузер/context, регистрирует их в resource scope
  (`scripts/lab-resources.mjs`) сразу после получения. Новая команда, которая загружает Playwright или запускает тесты,
  обязана идти через `scripts/run-isolated.mjs`, а браузер запускается только через
  `launchIsolatedChromium()` (launch contract R2: до запуска проверяется именно запускаемый headless shell,
  опции запуска фиксированы). Прямой `chromium.launch()` запрещён.
- Рекурсивное удаление, создание каталогов и запись evidence/временных файлов — только через
  `scripts/fs-guard.mjs` (canonical root, strict containment, без symlink, без `..`). Новые прогоны пишут
  в уникальные per-run каталоги и не удаляют старые evidence.
- Evidence для `reports/review/` готовится только через `scripts/evidence-pipeline.mjs` (`npm run evidence:publish`):
  без `cp`/`mkdir`/`rm` в обход fs-guard, без перезаписи прежних evidence.
- Ошибка изоляции (`[isolation:*]`), отказ в доступе или признаки записи за пределы проекта — остановиться и
  сообщить PO, не обходить.

## Запрещено без явной команды PO

- Создание репозиториев на GitHub, merge, force push, изменение защиты веток.
- Commit/push вне правил раздела «GitHub Identity & Delivery Policy» или без разрешения текущего задания.
- Deploy, публикация вне подтверждённого репозитория, любые действия в production.
- Переход к экспериментам E01–E05 и к следующим пакетам DS-LAB.
- Изменение архитектуры стенда v0.1.

## Interactive Learning Playground Standard

Обязательный стандарт Datastar Lab (утверждён PO 12.12.2026, DS-LAB-01.4 v1.1 §8). Полный текст —
`docs/INTERACTIVE-LEARNING-PLAYGROUND.md`. Кратко:

- Каждый применимый эксперимент: теория на русском (пометки «Документация / Вывод из source / Гипотеза»), ссылки
  на официальную документацию и pinned source, настоящий код, объяснения, редактируемая временная копия,
  явные Run/Reset, preview на pinned Datastar, диагностика, задания для самостоятельной практики, ограничения.
- Research Mode (канонический fixture, им пользуются тесты и evidence) и Playground Mode (копия, не qualification)
  разделены. Пользовательские изменения не пишутся в файлы, git и отчёты и не заменяют evidence.
- Изоляция P00 — обязательный gate до запуска редактируемого кода: sandboxed iframe без allow-same-origin,
  отдельная CSP без сети, проверка сообщений (source + session/run + схема), без доступа к файлам и credentials,
  без заявлений об абсолютном sandbox. Невозможно квалифицировать — BLOCKED, ограничения не ослаблять.
- Серверный код можно показывать для чтения; изменять и выполнять его из браузера запрещено.
- Без новых зависимостей ради редактора; расширения стандарта — по отдельному согласованию.

## Notion Access Policy

Постоянное правило для всех сессий (утверждено PO в DS-LAB-01.3-R1).

1. Notion — источник заданий, отчётов и решений. Доступ — исключительно через официальный Notion MCP
   (`mcp__notion__*`, сервер `https://mcp.notion.com/mcp`).
2. Запрещены как альтернативный доступ к Notion: браузер, Claude in Chrome, Browser Automation, Computer Use,
   парсинг публичных страниц и любые другие обходные пути.
3. В начале сессии проверить подключение (`claude mcp list` → `notion … Connected`) и восстановить контекст
   с проектной страницы Datastar Lab: `https://app.notion.com/p/43387b7df3b28190b902ce5496f3d5c4`.
4. Чтение — по умолчанию. Запись (новые страницы, правки) — только когда этого требует задание или PO:
   Implementation Reports публикуются в разделе Implementation Reports.
5. Если Notion MCP недоступен или запись отклонена — Fail Closed: остановить операции с Notion, сообщить PO,
   отчёт сохранить локально в `reports/review/<задача>/` и не использовать браузер как fallback.
6. Не изменять чужие страницы, статусы и решения TL/PO, если задание этого прямо не требует.

## GitHub Identity & Delivery Policy

Постоянное правило для всех сессий Claude Code и других исполнителей (утверждено PO в DS-LAB-01.3-R1).

1. Разрешённый GitHub-аккаунт: `nidalA1992`.
2. Перед каждым commit/push проверять author, committer, email, аккаунт аутентификации и remote.
3. Использовать исключительно подтверждённый репозиторий Datastar Lab: `https://github.com/nidalA1992/datastar-lab`.
4. Не менять глобальные настройки Git (а также gh, SSH, credentials). Identity и credential helper задаются
   только в `.git/config` этого репозитория: `user.name=nidalA1992`,
   `user.email=94831849+nidalA1992@users.noreply.github.com` (официальный noreply, id из `gh api user`),
   `credential.helper=!gh auth git-credential` (активный аккаунт gh должен быть `nidalA1992`).
5. Не забывать фиксировать завершённые рабочие пакеты отдельными осмысленными коммитами.
6. Перед commit проверять staged diff, границы задачи, секреты и результаты тестирования. Stage — только по явному
   allowlist, без `git add .` вслепую. Не коммитить `node_modules/`, `.cache/`, браузеры, `.env`, credentials,
   сырые журналы и непроверенные traces, symlinks на внешние ресурсы.
7. После выполнения задачи отправлять согласованные изменения в GitHub, если push разрешён текущим заданием.
8. Указывать точный commit SHA и ветку в Implementation Report (SHA — в Notion после push, не внутри коммита).
9. Не выполнять merge, force push, deploy или дальнейшие задачи без соответствующего разрешения.
10. При расхождении идентичности или отсутствии доступа останавливаться.

Проверка identity перед commit/push (без вывода секретов):

```sh
gh auth status                      # активный аккаунт: nidalA1992
git config --local --get user.name  # nidalA1992
git config --local --get user.email # 94831849+nidalA1992@users.noreply.github.com
git remote get-url origin           # https://github.com/nidalA1992/datastar-lab.git
git log -1 --format='%an <%ae> / %cn <%ce>'   # после commit
git ls-remote origin <branch>       # после push: SHA совпадает с локальным
```

## Перед сдачей

```sh
npm run verify            # integrity + unit + e2e, должен завершиться с exit code 0
npm run verify:mutations  # M0–M3b + M4a–M6b на копиях, exit 0 только при CONTROL_PASS и всех KILLED
npm run fingerprint       # приложить итоговый fingerprint к отчёту
npm run env               # приложить версии окружения и путь Chromium из локального кеша
```
