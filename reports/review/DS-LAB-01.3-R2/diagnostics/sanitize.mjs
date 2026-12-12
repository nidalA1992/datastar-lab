// DS-LAB-01.3-R2: очистка evidence перед публикацией в публичный репозиторий.
// Нормализует личные абсолютные пути (PROJECT_ROOT, HOME, USER_TMPDIR), имя локального пользователя и
// частные IPv4. Существенные результаты (exit codes, счётчики, причины) не меняются. Записывает через fs-guard
// и печатает число замен по каждому правилу — это журнал редактирования.
// Запуск: node reports/review/DS-LAB-01.3-R2/diagnostics/sanitize.mjs <src> <dest> (пути относительно корня)
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardedWriteFile } from '../../../../scripts/fs-guard.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('../../../../', import.meta.url)));
const HOME = os.homedir();
const USER = os.userInfo().username;
const escape = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** @type {[string, RegExp, string][]} Порядок важен: сначала самые длинные пути. */
const RULES = [
  ['PROJECT_ROOT', new RegExp(escape(ROOT), 'g'), 'PROJECT_ROOT'],
  ['USER_TMPDIR', /(?:\/private)?\/var\/folders\/[^\s"'/]+\/[^\s"'/]+\/T(?=[/\s"']|$)/g, 'USER_TMPDIR'],
  ['HOME', new RegExp(escape(HOME), 'g'), 'HOME'],
  ['USER', new RegExp(`\\b${escape(USER)}\\b`, 'g'), 'USER'],
  ['PRIVATE_IPV4', /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g, '<PRIVATE-IP>'],
];

const [src, dest] = process.argv.slice(2);
let text = readFileSync(path.join(ROOT, src), 'utf8');
/** @type {Record<string, number>} */
const counts = {};
for (const [name, re, replacement] of RULES) {
  text = text.replace(re, () => {
    counts[name] = (counts[name] ?? 0) + 1;
    return replacement;
  });
}
guardedWriteFile(ROOT, path.join(ROOT, dest), text);
console.log(JSON.stringify({ src: src.replace(/^reports\/generated\//, 'generated/'), dest, replacements: counts }));
