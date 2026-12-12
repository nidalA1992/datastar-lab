// Guarded evidence pipeline (DS-LAB-01.4-R1: DS-014-DEV-01, DS-014-RV-04).
// staging → sanitization → manifest → review delivery. Все записи, создание каталогов и cleanup собственного
// staging — через scripts/fs-guard.mjs; чтение — только после проверки источника.
//
// Источник: относительный POSIX-путь внутри явно указанного sourceRoot (по умолчанию reports/generated), только
// из явного списка include, обычный файл (не symlink, не каталог), без `..`/`.`/`//`/`\`, разрешённое расширение,
// размер ≤ MAX_FILE_BYTES; запрещённые имена (.env, credentials, ключи) отвергаются. Назначение: внутри
// destRoot (по умолчанию reports/review/DS-LAB-01.4-R1), файл ещё не существует (R0 и прежние evidence не
// перезаписываются), разрешённое расширение. Сначала проверяется ВЕСЬ план; при любом отказе ничего не читается
// и не пишется. Если после очистки остаются признаки credentials — публикация всего набора отменяется.
// Отсутствие секретов не гарантируется: правила покрывают известные шаблоны.
//
// CLI: node scripts/evidence-pipeline.mjs <plan.json>   (plan.json — внутри reports/generated)
//   plan: { "runId": "...", "include": ["lab-qualify-…/summary.json", …], "rename": { "<src>": "<dest>" } }
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODE_ROOT, IsolationError, resolveInsideRoot } from './browser-isolation.mjs';
import { guardedMkdir, guardedRm, guardedWriteFile } from './fs-guard.mjs';

export const SOURCE_ROOT_REL = 'reports/generated';
export const DEST_ROOT_REL = 'reports/review/DS-LAB-01.4-R1';
export const STAGING_ROOT_REL = '.cache/evidence-staging';
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const TEXT_EXTENSIONS = Object.freeze(['.txt', '.json', '.jsonl', '.md']);
const DENY_NAME = /(^|\/)(\.env(\..*)?|\.npmrc|credentials?(\..*)?|.*\.pem|.*\.key|id_(rsa|ed25519|ecdsa)(\.pub)?|\.git(\/|$)|node_modules(\/|$))/i;
const CREDENTIAL_PATTERNS = Object.freeze([
  ['GITHUB_TOKEN', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ['PRIVATE_KEY', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS_KEY', /\bAKIA[0-9A-Z]{16}\b/],
  ['BEARER', /\bauthorization:\s*bearer\s+[A-Za-z0-9._~+/-]{10,}/i],
  ['NOTION_TOKEN', /\b(?:secret_|ntn_)[A-Za-z0-9]{20,}\b/],
]);

export class EvidenceError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(`[evidence:${code}] ${message}`);
    this.name = 'EvidenceError';
    this.code = code;
  }
}

/**
 * Синтаксическая проверка относительного пути до любого обращения к FS.
 *
 * @param {string} rel
 * @param {string} what
 */
export function assertRelative(rel, what) {
  if (typeof rel !== 'string' || rel === '') throw new EvidenceError('BAD_PATH', `${what}: пустой путь`);
  if (path.isAbsolute(rel) || rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) throw new EvidenceError('ABSOLUTE', `${what}: абсолютный путь запрещён: ${rel}`);
  if (rel.includes('\\') || rel.includes('\0') || /[\u0000-\u001f]/.test(rel)) throw new EvidenceError('BAD_PATH', `${what}: недопустимые символы: ${JSON.stringify(rel)}`);
  const parts = rel.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) throw new EvidenceError('TRAVERSAL', `${what}: неоднозначные сегменты: ${rel}`);
  if (DENY_NAME.test(rel)) throw new EvidenceError('DENIED', `${what}: запрещённое имя: ${rel}`);
  if (!TEXT_EXTENSIONS.includes(path.posix.extname(rel))) throw new EvidenceError('EXTENSION', `${what}: расширение не разрешено: ${rel}`);
}

/**
 * Источник: внутри root/sourceRoot, без symlink, обычный файл, размер в пределах. Возвращает канонический путь.
 *
 * @param {string} root
 * @param {string} sourceRootRel
 * @param {string} rel
 * @param {{ lstat?: typeof lstatSync }} [io]
 */
export function resolveSource(root, sourceRootRel, rel, io = {}) {
  assertRelative(rel, 'source');
  const lstat = io.lstat ?? lstatSync;
  const base = wrap(() => resolveInsideRoot(root, path.join(root, ...sourceRootRel.split('/'))));
  const abs = wrap(() => resolveInsideRoot(base, path.join(base, ...rel.split('/'))));
  /** @type {import('node:fs').Stats} */
  let st;
  try {
    st = lstat(abs);
  } catch {
    throw new EvidenceError('MISSING', `source не найден: ${rel}`);
  }
  if (st.isSymbolicLink()) throw new EvidenceError('SYMLINK', `source — symlink: ${rel}`);
  if (!st.isFile()) throw new EvidenceError('NOT_FILE', `source — не обычный файл: ${rel}`);
  if (st.size > MAX_FILE_BYTES) throw new EvidenceError('TOO_LARGE', `source больше ${MAX_FILE_BYTES} B: ${rel}`);
  return abs;
}

/**
 * Назначение: внутри root/destRoot, без symlink, файл не существует (без перезаписи).
 *
 * @param {string} root
 * @param {string} destRootRel
 * @param {string} rel
 * @param {{ lstat?: typeof lstatSync }} [io]
 */
export function resolveDestination(root, destRootRel, rel, io = {}) {
  assertRelative(rel, 'destination');
  const lstat = io.lstat ?? lstatSync;
  const destRoot = path.join(root, ...destRootRel.split('/'));
  const abs = wrap(() => resolveInsideRoot(root, path.join(destRoot, ...rel.split('/'))));
  const relToDest = path.relative(wrap(() => resolveInsideRoot(root, destRoot)), abs);
  if (relToDest.startsWith('..') || path.isAbsolute(relToDest)) throw new EvidenceError('OUTSIDE_DEST', `destination вне ${destRootRel}: ${rel}`);
  let exists = true;
  try {
    lstat(abs);
  } catch {
    exists = false;
  }
  if (exists) throw new EvidenceError('EXISTS', `destination уже существует (перезапись запрещена): ${rel}`);
  return abs;
}

/** @template T @param {() => T} fn @returns {T} */
function wrap(fn) {
  try {
    return fn();
  } catch (err) {
    if (err instanceof IsolationError) throw new EvidenceError(err.code, err.message);
    throw err;
  }
}

/**
 * Правила очистки. Порядок важен: сначала самые длинные пути. Числовые результаты не затрагиваются.
 *
 * @param {{ root: string, home?: string, user?: string }} ctx
 * @returns {[string, RegExp, string][]}
 */
export function redactionRules(ctx) {
  const esc = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const home = ctx.home ?? os.homedir();
  const user = ctx.user ?? os.userInfo().username;
  return [
    ['PROJECT_ROOT', new RegExp(esc(ctx.root), 'g'), 'PROJECT_ROOT'],
    ['USER_TMPDIR', /(?:\/private)?\/var\/folders\/[^\s"'/]+\/[^\s"'/]+\/T(?=[/\s"']|$)/g, 'USER_TMPDIR'],
    ['HOME', new RegExp(esc(home), 'g'), 'HOME'],
    ['USER', new RegExp(`\\b${esc(user)}\\b`, 'g'), 'USER'],
    ['PRIVATE_IPV4', /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g, '<PRIVATE-IP>'],
  ];
}

/**
 * @param {string} text
 * @param {[string, RegExp, string][]} rules
 * @returns {{ text: string, counts: Record<string, number>, credentialHits: string[] }}
 */
export function sanitizeText(text, rules) {
  /** @type {Record<string, number>} */
  const counts = {};
  let out = text;
  for (const [name, re, replacement] of rules) {
    out = out.replace(re, () => {
      counts[name] = (counts[name] ?? 0) + 1;
      return replacement;
    });
  }
  const credentialHits = CREDENTIAL_PATTERNS.filter(([, re]) => re.test(out)).map(([name]) => name);
  return { text: out, counts, credentialHits };
}

/**
 * Публикация набора: all-or-nothing.
 *
 * @param {object} args
 * @param {string} args.root Канонический корень проекта.
 * @param {string} args.runId
 * @param {string[]} args.include Относительно sourceRoot.
 * @param {Record<string, string>} [args.rename] src → dest (относительно destRoot).
 * @param {string} [args.sourceRoot]
 * @param {string} [args.destRoot]
 * @param {{ read?: (p: string) => Buffer, write?: (p: string, d: string | Uint8Array) => void, lstat?: typeof lstatSync, rules?: [string, RegExp, string][] }} [args.io]
 * @returns {{ written: string[], log: object[] }}
 */
export function publishEvidence({ root, runId, include, rename = {}, sourceRoot = SOURCE_ROOT_REL, destRoot = DEST_ROOT_REL, io = {} }) {
  if (!/^[A-Za-z0-9T:._-]{1,64}$/.test(runId)) throw new EvidenceError('BAD_RUN_ID', `runId: ${runId}`);
  if (!Array.isArray(include) || include.length === 0) throw new EvidenceError('EMPTY', 'include пуст');
  if (new Set(include).size !== include.length) throw new EvidenceError('DUPLICATE', 'повторяющиеся источники');
  for (const k of Object.keys(rename)) if (!include.includes(k)) throw new EvidenceError('UNLISTED', `rename для источника вне include: ${k}`);

  // 1. Проверка всего плана до любого чтения/записи.
  const plan = include.map((rel) => ({
    rel,
    src: resolveSource(root, sourceRoot, rel, io),
    destRel: rename[rel] ?? rel,
    dest: resolveDestination(root, destRoot, rename[rel] ?? rel, io),
  }));
  const dests = new Set(plan.map((p) => p.dest));
  if (dests.size !== plan.length) throw new EvidenceError('DUPLICATE', 'несколько источников в одно назначение');

  const read = io.read ?? ((/** @type {string} */ p) => readFileSync(p));
  const write = io.write;
  const rules = io.rules ?? redactionRules({ root });
  const staging = path.join(root, ...STAGING_ROOT_REL.split('/'), runId);

  // 2. Staging сырых копий (локально), 3. очистка в памяти, проверка credentials.
  /** @type {{ dest: string, destRel: string, text: string, log: object }[]} */
  const out = [];
  guardedMkdir(root, staging);
  try {
    for (const p of plan) {
      const raw = read(p.src);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
      guardedWriteFile(root, path.join(staging, ...p.rel.split('/')), raw);
      const s = sanitizeText(text, rules);
      if (s.credentialHits.length) throw new EvidenceError('CREDENTIALS', `${p.rel}: признаки credentials после очистки (${s.credentialHits.join(', ')}) — набор не публикуется`);
      out.push({ dest: p.dest, destRel: p.destRel, text: s.text, log: { src: `${sourceRoot.replace(/^reports\//, '')}/${p.rel}`, dest: p.destRel, replacements: s.counts, sha256: sha256(s.text) } });
    }
  } finally {
    guardedRm(root, staging);
  }

  // 4. Доставка (назначения проверены, перезаписи нет).
  for (const o of out) guardedWriteFile(root, o.dest, o.text, write);
  return { written: out.map((o) => o.destRel), log: out.map((o) => o.log) };
}

/** @param {string | Uint8Array} data */
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/**
 * MANIFEST.sha256 по всем обычным файлам destRoot (symlink — ошибка).
 *
 * @param {string} root
 * @param {string} [destRoot]
 */
export function writeManifest(root, destRoot = DEST_ROOT_REL) {
  const dir = wrap(() => resolveInsideRoot(root, path.join(root, ...destRoot.split('/'))));
  /** @type {string[]} */
  const files = [];
  const walk = (/** @type {string} */ d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isSymbolicLink()) throw new EvidenceError('SYMLINK', `symlink в evidence: ${abs}`);
      if (e.isDirectory()) walk(abs);
      else if (e.isFile() && e.name !== 'MANIFEST.sha256') files.push(path.relative(dir, abs).split(path.sep).join('/'));
    }
  };
  walk(dir);
  files.sort();
  const lines = files.map((f) => `${sha256(readFileSync(path.join(dir, f)))}  ${f}`);
  guardedWriteFile(root, path.join(dir, 'MANIFEST.sha256'), `${lines.join('\n')}\n`);
  return files.length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [planRel] = process.argv.slice(2);
  try {
    if (!planRel) throw new EvidenceError('USAGE', 'usage: node scripts/evidence-pipeline.mjs <plan.json внутри reports/generated>');
    const planPath = resolveSource(CODE_ROOT, SOURCE_ROOT_REL, planRel);
    const plan = JSON.parse(readFileSync(planPath, 'utf8'));
    const res = publishEvidence({ root: CODE_ROOT, runId: plan.runId, include: plan.include, rename: plan.rename ?? {} });
    const logRel = `evidence/redaction-log-${plan.runId}.jsonl`;
    guardedWriteFile(CODE_ROOT, resolveDestination(CODE_ROOT, DEST_ROOT_REL, logRel), `${res.log.map((l) => JSON.stringify(l)).join('\n')}\n`);
    console.log(`published ${res.written.length} files; redaction log ${logRel}`);
    if (plan.manifest) console.log(`manifest: ${writeManifest(CODE_ROOT)} files`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
