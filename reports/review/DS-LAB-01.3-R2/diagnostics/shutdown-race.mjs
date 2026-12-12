// DS-LAB-01.3-R2 диагностика DS-R1-F-01 (не входит в тестовый набор).
// Для каждого прогона фиксирует, принял ли сервер TCP-соединение (событие 'connection') до вызова close(),
// и итог close(): forced, закрыт ли клиентский сокет. Короткий forceAfterMs только ради скорости диагностики.
// Запуск: node scripts/run-isolated.mjs node reports/review/DS-LAB-01.3-R2/diagnostics/shutdown-race.mjs [N] [mode]
// mode:
//   r1        — как R1-тест: connect → write частичных заголовков → close() сразу, без синхронизации с сервером;
//   accepted  — дождаться 'connection' на сервере, затем write частичных заголовков → close();
//   silent    — дождаться 'connection', ничего не отправлять → close();
//   completed — полный запрос/ответ keep-alive, затем close() (idle keep-alive).
import { once } from 'node:events';
import { createLabServer } from '../../../../src/server.mjs';
import { connect, waitForSocketClose } from '../../../../tests/helpers.mjs';

const N = Number(process.argv[2] ?? 200);
const MODE = process.argv[3] ?? 'r1';
const FORCE_AFTER_MS = 100;
const table = new Map();

for (let i = 1; i <= N; i++) {
  const lab = await createLabServer({ port: 0, headersTimeoutMs: 60_000, requestTimeoutMs: 120_000 });
  let acceptedBeforeClose = false;
  lab.server.on('connection', () => { acceptedBeforeClose = true; });
  const accepted = once(lab.server, 'connection');
  /** @type {import('node:net').Socket} */
  let socket;
  if (MODE === 'completed') {
    const res = await fetch(`${lab.origin}/healthz`);
    await res.json();
  } else {
    socket = await connect(lab.port);
    socket.on('error', () => {});
    if (MODE !== 'r1') await accepted;
    if (MODE !== 'silent') socket.write(`GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:${lab.port}\r\n`);
  }
  const acceptedAtClose = acceptedBeforeClose;
  const started = performance.now();
  const { forced } = await lab.close({ forceAfterMs: FORCE_AFTER_MS });
  const ms = performance.now() - started;
  const closed = socket ? await waitForSocketClose(socket, 1_000) : 'n/a';
  const key = `acceptedBeforeClose=${acceptedAtClose} forced=${forced} clientSocketClosed=${closed} closeMs${ms >= FORCE_AFTER_MS ? '>=' : '<'}${FORCE_AFTER_MS}`;
  table.set(key, (table.get(key) ?? 0) + 1);
}
console.log(JSON.stringify({ node: process.version, mode: MODE, runs: N, forceAfterMs: FORCE_AFTER_MS, outcomes: Object.fromEntries(table) }));
