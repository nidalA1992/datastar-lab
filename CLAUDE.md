# CLAUDE.md

Обязательный источник правил проекта — [AGENTS.md](AGENTS.md). Прочитай его целиком до начала работы
и следуй ему: роли и gate, Evidence-first, границы изменений, изоляция браузеров Playwright
(только `.cache/ms-playwright` проекта, Fail Closed), Notion Access Policy и GitHub Identity & Delivery Policy.

Кратко, без замены AGENTS.md:

- Notion — только через официальный Notion MCP. Браузер, Claude in Chrome, Browser Automation и Computer Use
  как альтернативный доступ запрещены. MCP недоступен — остановиться и сообщить PO.
- Эксперименты оформляются по Interactive Learning Playground Standard (`docs/INTERACTIVE-LEARNING-PLAYGROUND.md`,
  раздел AGENTS.md): Research Mode ≠ Playground Mode, P00 isolation gate, без ослабления защиты.
- GitHub — только аккаунт `nidalA1992` и репозиторий `https://github.com/nidalA1992/datastar-lab`.
  Перед каждым commit/push проверить identity и remote. Без merge, force push и deploy.

Этот файл не содержит собственных правил. При любом расхождении действует AGENTS.md и последнее решение PO.
Команды и устройство стенда — [README.md](README.md).
