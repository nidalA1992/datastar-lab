import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { TMP_DIR_REL, isolationRootFor } from '../../scripts/browser-isolation.mjs';
import { guardedMkdir, guardedRm } from '../../scripts/fs-guard.mjs';
import { DEFAULT_VENDOR_DIR, loadVerifiedVendor, sha256 } from '../../src/integrity.mjs';
import { createLabServer } from '../../src/server.mjs';

const EXPECTED_SHA256 = '7380e0344b7f937d80ad70ededa1c28578173157ee4748be1850991491d911fd';

describe('vendor manifest integrity', () => {
  /** @type {string} */
  let tmp;

  // Fixture — во временном каталоге лаборатории, удаление — только через guard (R2-04).
  const LAB = isolationRootFor();

  before(async () => {
    const tmpRoot = guardedMkdir(LAB, path.join(LAB, TMP_DIR_REL));
    tmp = await realpath(await mkdtemp(path.join(tmpRoot, 'ds-lab-vendor-')));
  });
  after(() => {
    guardedRm(LAB, tmp);
  });

  /** Копия vendor-каталога для порчи. */
  async function copyVendor(name) {
    const dir = path.join(tmp, name);
    await cp(DEFAULT_VENDOR_DIR, dir, { recursive: true });
    return dir;
  }

  test('pinned bundle: v1.0.5, ожидаемый SHA-256 и размер', async () => {
    const { manifest, files } = await loadVerifiedVendor();
    assert.equal(manifest.version, '1.0.5');
    assert.equal(manifest.source.tag, 'v1.0.5');
    const entry = manifest.files.find((f) => f.path === 'datastar.js');
    assert.ok(entry);
    assert.equal(entry.sha256, EXPECTED_SHA256);
    const bundle = /** @type {Buffer} */ (files.get('datastar.js'));
    assert.equal(sha256(bundle), EXPECTED_SHA256);
    assert.match(bundle.subarray(0, 40).toString(), /^\/\/ Datastar v1\.0\.5\n/);
    assert.ok(files.has('LICENSE.md'));
  });

  test('изменение одного байта bundle → ошибка целостности', async () => {
    const dir = await copyVendor('byte-flip');
    const file = path.join(dir, 'datastar.js');
    const buf = await readFile(file);
    buf[100] ^= 0x01;
    await writeFile(file, buf);
    await assert.rejects(loadVerifiedVendor(dir), /datastar\.js: sha256/);
  });

  test('подмена bundle другим содержимым → ошибка size и sha256', async () => {
    const dir = await copyVendor('swap');
    await writeFile(path.join(dir, 'datastar.js'), 'export {};\n');
    await assert.rejects(loadVerifiedVendor(dir), (err) => {
      assert.match(String(err), /size 11 != 35673/);
      assert.match(String(err), /sha256/);
      return true;
    });
  });

  test('отсутствующий файл → ошибка', async () => {
    const dir = await copyVendor('missing');
    await unlink(path.join(dir, 'LICENSE.md'));
    await assert.rejects(loadVerifiedVendor(dir), /LICENSE\.md: не удалось прочитать/);
  });

  test('путь с выходом из каталога в manifest → ошибка', async () => {
    const dir = await copyVendor('bad-path');
    const manifestPath = path.join(dir, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.files.push({ path: '../package.json', sha256: '0', size: 0, url: '' });
    await writeFile(manifestPath, JSON.stringify(manifest));
    await assert.rejects(loadVerifiedVendor(dir), /недопустимый путь/);
  });

  test('сервер не стартует с подменённым bundle', async () => {
    const dir = await copyVendor('server-swap');
    await writeFile(path.join(dir, 'datastar.js'), 'export {};\n');
    await assert.rejects(createLabServer({ port: 0, vendorDir: dir }), /vendor integrity check failed/);
  });
});
