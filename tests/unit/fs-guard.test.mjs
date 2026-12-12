// Guard файловых операций (R2-04): при отказе destructive callback не вызывается, sentinel и его
// метаданные не меняются. Синтетический проект и соседний каталог с sentinel лежат внутри <lab>/.cache/tmp;
// ссылки на реальные внешние ресурсы не создаются.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { IsolationError, TMP_DIR_REL, isolationRootFor } from '../../scripts/browser-isolation.mjs';
import { assertGuardedPath, guardedCopyFile, guardedMkdir, guardedRm, guardedWriteFile } from '../../scripts/fs-guard.mjs';

const LAB = isolationRootFor();

describe('fs guard', () => {
  /** @type {string} */ let base;
  /** @type {string} */ let synth;
  /** @type {string} */ let neighbour;
  /** @type {string} */ let sentinel;
  /** @type {{ mtimeMs: number, size: number, ino: number }} */ let sentinelMeta;
  /** @type {string[]} */ let calls;
  const spy = (/** @type {string} */ p) => { calls.push(p); };

  before(() => {
    const tmpRoot = guardedMkdir(LAB, path.join(LAB, TMP_DIR_REL));
    base = realpathSync(mkdtempSync(path.join(tmpRoot, 'fs-guard-')));
  });
  after(() => {
    guardedRm(LAB, base);
  });

  beforeEach(() => {
    const run = realpathSync(mkdtempSync(path.join(base, 'case-')));
    synth = path.join(run, 'project');
    neighbour = path.join(run, 'neighbour');
    mkdirSync(synth);
    mkdirSync(neighbour);
    sentinel = path.join(neighbour, 'sentinel.txt');
    writeFileSync(sentinel, 'sentinel');
    const st = statSync(sentinel);
    sentinelMeta = { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino };
    calls = [];
  });

  /**
   * @param {() => unknown} fn
   * @param {string} code
   */
  function assertRefused(fn, code) {
    assert.throws(fn, (err) => err instanceof IsolationError && err.code === code);
    assert.deepEqual(calls, [], 'операция не должна вызываться при отказе');
    const st = statSync(sentinel);
    assert.deepEqual({ mtimeMs: st.mtimeMs, size: st.size, ino: st.ino }, sentinelMeta, 'sentinel не изменён');
    assert.equal(readFileSync(sentinel, 'utf8'), 'sentinel');
  }

  test('обычный путь внутри проекта разрешён: callback получает канонический путь', () => {
    const target = path.join(synth, 'reports', 'run-1');
    assert.equal(guardedRm(synth, target, spy), target);
    assert.deepEqual(calls, [target]);
  });

  test('symlink-родитель на соседний каталог с sentinel → SYMLINK, rm не вызывается', () => {
    symlinkSync(neighbour, path.join(synth, 'logs'));
    assertRefused(() => guardedRm(synth, path.join(synth, 'logs', 'sentinel.txt'), spy), 'SYMLINK');
    assertRefused(() => guardedRm(synth, path.join(synth, 'logs', 'mutation-run'), spy), 'SYMLINK');
  });

  test('symlink-лист на соседний каталог → SYMLINK (сам каталог ссылкой быть не может)', () => {
    mkdirSync(path.join(synth, 'reports'));
    symlinkSync(neighbour, path.join(synth, 'reports', 'generated'));
    assertRefused(() => guardedRm(synth, path.join(synth, 'reports', 'generated'), spy), 'SYMLINK');
    assertRefused(() => guardedMkdir(synth, path.join(synth, 'reports', 'generated', 'x'), spy), 'SYMLINK');
  });

  test('traversal и неоднозначные пути → AMBIGUOUS_PATH', () => {
    assertRefused(() => guardedRm(synth, `${synth}/../neighbour`, spy), 'AMBIGUOUS_PATH');
    assertRefused(() => guardedRm(synth, `${synth}/./x`, spy), 'AMBIGUOUS_PATH');
    assertRefused(() => guardedRm(synth, `${synth}//x`, spy), 'AMBIGUOUS_PATH');
    assertRefused(() => guardedRm(synth, `${synth}/x/`, spy), 'AMBIGUOUS_PATH');
  });

  test('сам корень, путь вне корня и относительный путь отклоняются', () => {
    assertRefused(() => guardedRm(synth, synth, spy), 'OUTSIDE_ROOT');
    assertRefused(() => guardedRm(synth, neighbour, spy), 'OUTSIDE_ROOT');
    assertRefused(() => guardedRm(synth, sentinel, spy), 'OUTSIDE_ROOT');
    assertRefused(() => guardedRm(synth, 'reports/generated', spy), 'NOT_ABSOLUTE');
  });

  test('запись и копирование тоже проходят guard: через symlink-родитель запись не выполняется', () => {
    symlinkSync(neighbour, path.join(synth, 'out'));
    assertRefused(() => guardedWriteFile(synth, path.join(synth, 'out', 'sentinel.txt'), 'x', spy), 'SYMLINK');
    writeFileSync(path.join(synth, 'src.txt'), 'data');
    assertRefused(() => guardedCopyFile(synth, path.join(synth, 'src.txt'), synth, path.join(synth, 'out', 'copy.txt'), spy), 'SYMLINK');
    assert.equal(existsSync(path.join(neighbour, 'copy.txt')), false);
  });

  test('реальные операции внутри проекта: mkdir, write, copy, rm только своего каталога', () => {
    const dir = guardedMkdir(synth, path.join(synth, 'a', 'b'));
    const file = guardedWriteFile(synth, path.join(dir, 'f.txt'), 'x');
    const copy = guardedCopyFile(synth, file, synth, path.join(synth, 'c', 'f.txt'));
    assert.equal(readFileSync(copy, 'utf8'), 'x');
    guardedRm(synth, path.join(synth, 'a'));
    assert.equal(existsSync(path.join(synth, 'a')), false);
    assert.equal(existsSync(copy), true);
    assert.equal(assertGuardedPath(synth, path.join(synth, 'c')), path.join(synth, 'c'));
  });
});
