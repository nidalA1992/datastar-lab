# reports

`generated/` — сырые артефакты прогонов (`npm run test:e2e`, `npm run verify:mutations`): `e2e-evidence-<run>.json`,
`browser-isolation-<run>.json`, Playwright `trace-*.zip`, прогоны мутаций `mutation-runs/<runId>/`, сохранённый вывод команд.
Каталог игнорируется (`.gitignore`), не коммитится и остаётся локально.

`review/<задача>/` — проверенные и очищенные доказательства для независимого review в GitHub, с `MANIFEST.sha256`.
Попадают туда только по явному allowlist; что удалено при очистке — указано в README каталога.
Оба каталога исключены из `npm run fingerprint`.

Итоговые отчёты этапов публикуются в Notion: Datastar Lab → Implementation Reports.
