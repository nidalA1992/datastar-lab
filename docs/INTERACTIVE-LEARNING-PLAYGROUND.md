# Interactive Learning Playground Standard (DS-LAB)

Статус: **обязательный стандарт Datastar Lab**, утверждён PO 12.12.2026 в DS-LAB-01.4 (Specification v1.1, раздел 8).
Первая реализация — E01/E02 (DS-LAB-01.4). Расширения (подсветка синтаксиса, сохранение, серверные примеры)
требуют отдельного согласования.

## 1. Что обязан содержать каждый применимый эксперимент

| Элемент | Требование |
| --- | --- |
| Теория | На русском. Каждое утверждение помечено: **Документация** (официальная, с проверкой соответствия pinned версии), **Вывод из source** (pinned commit + диапазон строк), **Гипотеза** (зафиксирована до измерения). Измерения — только в evidence отчёта. |
| Ссылки | Официальная документация (`data-star.dev`, live — может отличаться от pinned версии) и pinned source (`github.com/starfederation/datastar/blob/<commit>/…#Lx-Ly`). |
| Код | Настоящий исходный код примера (HTML, JS, CSS — только применимые файлы), показанный без подмены; SHA-256 каждого файла сверяется с fixture (no drift). |
| Объяснения | Что делает каждая конструкция и зачем. |
| Редактирование | Временная копия того же fixture; явные **Run**, **Stop**, **Reset to original**, **Copy**; индикатор «изменено». |
| Preview | Выполнение на настоящем pinned Datastar (байты `vendor/`, проверенные по SHA-256), без фальшивой реактивности оболочки. |
| Диагностика | Ошибки с файлом и строкой, нарушения CSP, наблюдаемые значения, счётчики, lifecycle-события, owned-ресурсы, журнал с run ID, отклонённые сообщения. Только явные probes примера; без private maps Datastar и без обещаний «полного DevTools». |
| Практика | Задания «попробуй изменить» с ожидаемым результатом. |
| Ограничения | Реальные ограничения примера и метода. |

## 2. Research Mode и Playground Mode

- **Research Mode** — неизменяемый канонический fixture. Именно его выполняют автоматические тесты и он
  является источником evidence. Вердикт PASS/FAIL на странице — вспомогательный; qualification определяют
  тесты с собственным независимым oracle.
- **Playground Mode** — копия в памяти вкладки. Результат помечается «playground, не qualification».
  Изменения не пишутся в файлы, git, отчёты и не сохраняются автоматически.
- Серверный код будущих server-driven экспериментов можно показывать для чтения; изменять и выполнять его
  из браузера запрещено. Backend eval, shell, произвольные пути и запись файлов отсутствуют.

## 3. Модель изоляции (P00)

```
оболочка  /experiments/<exp>/<scenario>        CSP: script-src 'self' (без eval), connect-src 'self', frame-src 'self'
  │  fetch pinned bundle + обвязки → SHA-256 → postMessage(run)   (одно сообщение, targetOrigin '*': opaque origin)
  ▼
preview   <iframe sandbox="allow-scripts">  →  /experiments/playground/frame?session=<uuid>&run=<uuid>
          CSP: script-src 'sha256-<bootstrap>' blob: 'unsafe-eval'; connect/frame/child/worker/object/form 'none';
               img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox allow-scripts
          bootstrap: повторная сверка SHA-256 bundle → blob-модули (allowlist: datastar, lab, lab/<module>) →
                     CSS и HTML в DOM фрейма → import bundle → datastar-ready → <script type=module> примера
```

Правила:

1. Новый iframe на каждый Run/Reset, предыдущий удаляется (таймеры, observers и состояние не наследуются).
2. Сообщения фрейма принимаются только если `event.source` — текущий iframe, `session`/`runId` совпадают и
   сообщение проходит строгую схему (тип, набор полей, типы и длины). `origin` `"null"` не считается
   удостоверением. Оболочка только отображает данные как текст и никогда не выполняет по ним операций.
3. Лимиты: 64 KiB на файл исходника, 2000 сообщений на run, ограниченные журналы.
4. Никаких внешних module imports; loader заменяет только статические спецификаторы из allowlist.
5. При невозможности квалифицировать изоляцию — **BLOCKED**, без ослабления ограничений и без небезопасного fallback.

Что **не** обещается (честные ограничения):

- Это не абсолютный sandbox. Бесконечный цикл или тяжёлый код может подвесить общий процесс браузера;
  жёсткого timeout нет.
- CSP не покрывает WebRTC; bootstrap удаляет конструкторы `RTCPeerConnection` — это defense in depth, не гарантия.
  DNS-префетч и другие каналы на уровне браузера/ОС не исследовались. Строгий no-network для произвольного
  кода в обычном браузере не гарантируется, поэтому runnable mode ограничен **локальным выполнением кода,
  который PO написал или проверил сам**. Сторонние snippets не выполняются.
- После блокировки навигации CSP Chromium показывает во фрейме собственную страницу ошибки (`chrome-error://`).
- Квалификация выполнена в Chromium Headless Shell r1255 (Playwright 1.65.2); другие браузеры не проверялись.

## 4. Acceptance P00 (обязательный gate до запуска редактируемого кода)

Канонический исходник показан без подмены; edit/run меняет реальный результат pinned bundle; reset возвращает
оригинал; ошибки видимы; новый run не наследует состояние; sandbox не имеет доступа к DOM/storage оболочки;
оболочка не выполняет запросы/операции по произвольным сообщениям; внешние ресурсы блокируются в заявленной
модели; нет регрессии baseline; общий кеш Playwright не изменяется; различие source/evidence подтверждено.
Автоматическая проверка: `npm run test:p00` (`tests/e2e/playground-p00.test.mjs`), targeted mutations M6a/M6b.

## 5. Как добавить эксперимент

1. `experiments/<exp-dir>/<id>/example.{html,js,css}` — канонический код (CSS опционален).
2. `experiments/<exp-dir>/scenarios.mjs` — метаданные: `hypothesis`, `theory[{kind,text}]`, `constructs`, `docs`,
   `sources` (только pinned commit), `expectedResult` (или `null`, если oracle сложнее равенства), `expectedText`,
   `tasks`, `limitations`.
3. Read-only модули fixture — `experiments/<exp-dir>/modules/<name>.js` (без импортов; Datastar передаётся
   аргументом), регистрация в `IMPLEMENTED` (`src/experiments.mjs`).
4. E2E-тест с независимым oracle (ожидания в тесте, а не из метаданных) и проверкой чистой сети/console.
5. Тяжёлые canonical-серии (heap, длительные циклы) — отдельный harness вне Playground, не запускаемый при вводе кода.

Без новых зависимостей: textarea вместо редактора; подсветка синтаксиса/CodeMirror — отдельным решением.
Не строить универсальную IDE, package manager или component framework.
