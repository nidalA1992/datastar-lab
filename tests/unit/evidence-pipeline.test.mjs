// DS-LAB-01.4-R1 (DS-014-DEV-01, DS-014-RV-04): guarded evidence pipeline на синтетическом проекте.
// Синтетический корень и соседний каталог с sentinel лежат внутри <lab>/.cache/tmp; реальные чужие файлы
// не читаются. При отказе read/write callbacks не вызываются, sentinel не меняется, назначение не создаётся.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { TMP_DIR_REL, isolationRootFor } from '../../scripts/browser-isolation.mjs';
import { guardedMkdir, guardedRm } from '../../scripts/fs-guard.mjs';
import { EvidenceError, MAX_FILE_BYTES, publishEvidence, redactionRules, sanitizeText, writeManifest } from '../../scripts/evidence-pipeline.mjs';

const LAB = isolationRootFor();

describe('evidence pipeline', () => {
  /** @type {string} */ let base;
  /** @type {string} */ let root;
  /** @type {string} */ let sentinel;
  /** @type {{ mtimeMs: number, size: number }} */ let sentinelMeta;
  /** @type {string[]} */ let reads;
  /** @type {string[]} */ let writes;
  /** @type {any} */ let io;

  before(() => {
    const tmpRoot = guardedMkdir(LAB, path.join(LAB, TMP_DIR_REL));
    base = realpathSync(mkdtempSync(path.join(tmpRoot, 'evidence-')));
  });
  after(() => { guardedRm(LAB, base); });

  beforeEach(() => {
    const run = realpathSync(mkdtempSync(path.join(base, 'case-')));
    root = path.join(run, 'project');
    const neighbour = path.join(run, 'neighbour');
    mkdirSync(path.join(root, 'reports', 'generated', 'run-1'), { recursive: true });
    mkdirSync(path.join(root, 'reports', 'review', 'DS-LAB-01.4'), { recursive: true });
    mkdirSync(neighbour);
    writeFileSync(path.join(root, 'reports', 'review', 'DS-LAB-01.4', 'r0.txt'), 'R0 evidence');
    writeFileSync(path.join(root, 'secret.txt'), 'project source');
    sentinel = path.join(neighbour, 'sentinel.txt');
    writeFileSync(sentinel, 'sentinel');
    sentinelMeta = { mtimeMs: statSync(sentinel).mtimeMs, size: statSync(sentinel).size };
    writeFileSync(path.join(root, 'reports', 'generated', 'run-1', 'ok.json'), JSON.stringify({ path: `${root}/x`, exit: 0, count: 140 }));
    reads = [];
    writes = [];
    io = {
      read: (/** @type {string} */ p) => { reads.push(p); return readFileSync(p); },
      write: (/** @type {string} */ p, /** @type {any} */ d) => { writes.push(p); writeFileSync(p, d); },
      rules: redactionRules({ root, home: '/home/synthetic', user: 'synthuser' }),
    };
  });

  /** @param {Partial<Parameters<typeof publishEvidence>[0]>} args @param {string} code */
  function assertRefused(args, code) {
    assert.throws(() => publishEvidence({ root, runId: 'r1', include: ['run-1/ok.json'], io, ...args }), (err) => err instanceof EvidenceError && err.code === code);
    assert.deepEqual(reads, [], 'read не вызывался');
    assert.deepEqual(writes, [], 'write не вызывался');
    assert.equal(existsSync(path.join(root, 'reports', 'review', 'DS-LAB-01.4-R1')), false, 'назначение не создано');
    assert.equal(existsSync(path.join(root, '.cache', 'evidence-staging', 'r1')), false, 'staging не создан');
    assert.deepEqual({ mtimeMs: statSync(sentinel).mtimeMs, size: statSync(sentinel).size }, sentinelMeta);
    assert.equal(readFileSync(sentinel, 'utf8'), 'sentinel');
  }

  test('валидный allowlisted файл: очищен, исходник не изменён, журнал без исходных значений, staging удалён', () => {
    const src = path.join(root, 'reports', 'generated', 'run-1', 'ok.json');
    const before = readFileSync(src, 'utf8');
    const res = publishEvidence({ root, runId: 'r1', include: ['run-1/ok.json'], rename: { 'run-1/ok.json': 'evidence/ok.json' }, io });
    assert.deepEqual(res.written, ['evidence/ok.json']);
    const out = readFileSync(path.join(root, 'reports', 'review', 'DS-LAB-01.4-R1', 'evidence', 'ok.json'), 'utf8');
    assert.deepEqual(JSON.parse(out), { path: 'PROJECT_ROOT/x', exit: 0, count: 140 }, 'числа сохранены, путь нормализован');
    assert.equal(readFileSync(src, 'utf8'), before, 'исходник не изменён');
    assert.deepEqual(res.log[0].replacements, { PROJECT_ROOT: 1 });
    assert.ok(!JSON.stringify(res.log).includes(root), 'журнал не содержит исходного пути');
    assert.equal(existsSync(path.join(root, '.cache', 'evidence-staging', 'r1')), false);
    assert.equal(writeManifest(root), 1);
    assert.match(readFileSync(path.join(root, 'reports', 'review', 'DS-LAB-01.4-R1', 'MANIFEST.sha256'), 'utf8'), /^[0-9a-f]{64} {2}evidence\/ok\.json\n$/);
  });

  test('абсолютный источник', () => assertRefused({ include: [sentinel] }, 'ABSOLUTE'));
  test('traversal к sentinel и к исходникам проекта', () => {
    assertRefused({ include: ['../../../neighbour/sentinel.txt'] }, 'TRAVERSAL');
    assertRefused({ include: ['../../secret.txt'] }, 'TRAVERSAL');
  });
  test('неоднозначные сегменты и обратный слэш', () => {
    assertRefused({ include: ['run-1/./ok.json'] }, 'TRAVERSAL');
    assertRefused({ include: ['run-1//ok.json'] }, 'TRAVERSAL');
    assertRefused({ include: ['run-1\\ok.json'] }, 'BAD_PATH');
  });
  test('symlink-родитель на соседний каталог', () => {
    symlinkSync(path.dirname(sentinel), path.join(root, 'reports', 'generated', 'linkdir'));
    assertRefused({ include: ['linkdir/sentinel.txt'] }, 'SYMLINK');
  });
  test('symlink-лист на sentinel', () => {
    symlinkSync(sentinel, path.join(root, 'reports', 'generated', 'run-1', 'leaf.txt'));
    assertRefused({ include: ['run-1/leaf.txt'] }, 'SYMLINK');
  });
  test('каталог вместо файла', () => {
    mkdirSync(path.join(root, 'reports', 'generated', 'run-1', 'dir.json'));
    assertRefused({ include: ['run-1/dir.json'] }, 'NOT_FILE');
  });
  test('неразрешённое расширение и запрещённые имена', () => {
    writeFileSync(path.join(root, 'reports', 'generated', 'run-1', 'trace.zip'), 'zip');
    assertRefused({ include: ['run-1/trace.zip'] }, 'EXTENSION');
    assertRefused({ include: ['run-1/.env.txt'] }, 'DENIED');
    assertRefused({ include: ['run-1/credentials.json'] }, 'DENIED');
  });
  test('слишком большой файл', () => {
    writeFileSync(path.join(root, 'reports', 'generated', 'run-1', 'big.txt'), Buffer.alloc(MAX_FILE_BYTES + 1, 97));
    assertRefused({ include: ['run-1/big.txt'] }, 'TOO_LARGE');
  });
  test('rename для источника вне include (unlisted)', () => assertRefused({ rename: { 'run-1/other.json': 'x.json' } }, 'UNLISTED'));
  test('назначение вне каталога R1 и перезапись R0', () => {
    assertRefused({ rename: { 'run-1/ok.json': '../DS-LAB-01.4/r0.txt' } }, 'TRAVERSAL');
    assertRefused({ destRoot: 'reports/review/DS-LAB-01.4', rename: { 'run-1/ok.json': 'r0.txt' } }, 'EXISTS');
    assert.equal(readFileSync(path.join(root, 'reports', 'review', 'DS-LAB-01.4', 'r0.txt'), 'utf8'), 'R0 evidence');
  });
  test('all-or-nothing: один невалидный источник — ни один файл не публикуется', () => {
    assertRefused({ include: ['run-1/ok.json', '../../secret.txt'] }, 'TRAVERSAL');
  });
  test('признаки credentials после очистки → набор не публикуется, staging удалён', () => {
    writeFileSync(path.join(root, 'reports', 'generated', 'run-1', 'tok.txt'), `token=ghp_${'a'.repeat(36)}`);
    assert.throws(() => publishEvidence({ root, runId: 'r1', include: ['run-1/ok.json', 'run-1/tok.txt'], io }), (e) => e instanceof EvidenceError && e.code === 'CREDENTIALS');
    assert.deepEqual(writes, [], 'в назначение ничего не записано');
    assert.equal(existsSync(path.join(root, 'reports', 'review', 'DS-LAB-01.4-R1')), false);
    assert.equal(existsSync(path.join(root, '.cache', 'evidence-staging', 'r1')), false);
  });
  test('некорректный runId и пустой план', () => {
    assertRefused({ runId: '../x' }, 'BAD_RUN_ID');
    assertRefused({ include: [] }, 'EMPTY');
  });

  test('sanitizeText: пути, user, private IP; числа не меняются', () => {
    const rules = redactionRules({ root: '/p/root', home: '/home/u', user: 'u1' });
    const s = sanitizeText('/p/root/a /home/u/b u1 10.1.2.3 127.0.0.1 exit=0 140', rules);
    assert.equal(s.text, 'PROJECT_ROOT/a HOME/b USER <PRIVATE-IP> 127.0.0.1 exit=0 140');
    assert.deepEqual(s.credentialHits, []);
    assert.deepEqual(readdirSync(base).length > 0, true);
  });
});
