// Unit-тесты DS-LAB-01.4: маршруты экспериментов, CSP Playground, рендер страниц, целостность fixture.
// Поведение Datastar здесь не проверяется (только в браузере, E2E): Node-тесты покрывают логику стенда.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { FRAME_URL, IMPLEMENTED, inline, renderFrame, renderScenarioPage } from '../../src/experiments.mjs';
import { CSP_HEAP_HARNESS, CSP_PLAYGROUND_SHELL, CSP_SMOKE_TEMPORARY, CSP_STRICT, createRequestHandler, cspPlaygroundFrame } from '../../src/routes.mjs';
import { createLabServer } from '../../src/server.mjs';
import { scenarios as e01 } from '../../experiments/e01-signals/scenarios.mjs';
import { scenarios as e02 } from '../../experiments/e02-lifecycle/scenarios.mjs';
import { rawRequest } from '../helpers.mjs';

const PINNED = 'fb03989a5fbb5584d15198e1a4bac151a848ef08';
const HASH = `sha256-${createHash('sha256').update('x').digest('base64')}`;

describe('CSP Playground', () => {
  test('оболочка: без unsafe-*, скрипты и fetch только own origin, frame-src self, без внешних источников', () => {
    assert.doesNotMatch(CSP_PLAYGROUND_SHELL, /unsafe/);
    assert.match(CSP_PLAYGROUND_SHELL, /script-src 'self';/);
    assert.match(CSP_PLAYGROUND_SHELL, /connect-src 'self';/);
    assert.match(CSP_PLAYGROUND_SHELL, /frame-src 'self';/);
    assert.match(CSP_PLAYGROUND_SHELL, /frame-ancestors 'none'$/);
    assert.doesNotMatch(CSP_PLAYGROUND_SHELL, /https?:|\*/);
  });

  test('фрейм: скрипт по хешу + blob: + unsafe-eval, сеть и вложенные контексты запрещены, sandbox без same-origin', () => {
    const csp = cspPlaygroundFrame(HASH);
    assert.match(csp, new RegExp(`script-src '${HASH.replace(/[+/=]/g, '\\$&')}' blob: 'unsafe-eval';`));
    for (const d of ["connect-src 'none'", "frame-src 'none'", "child-src 'none'", "worker-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'none'", "img-src data:", "frame-ancestors 'self'"]) {
      assert.ok(csp.includes(d), d);
    }
    assert.match(csp, /sandbox allow-scripts$/);
    assert.doesNotMatch(csp, /allow-same-origin|allow-popups|allow-forms|allow-top-navigation|https?:|\*/);
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  });

  test('фрейм: некорректный хеш отклоняется', () => {
    for (const bad of ['', 'sha256-x', "sha256-abc'; script-src *", 'sha384-AAAA']) assert.throws(() => cspPlaygroundFrame(bad), /некорректный хеш/);
  });

  test('heap harness: без unsafe-* и без сети; strict/smoke CSP не изменены', () => {
    assert.doesNotMatch(CSP_HEAP_HARNESS, /unsafe|connect-src/);
    assert.match(CSP_HEAP_HARNESS, /default-src 'none'; script-src 'self';/);
    assert.equal(CSP_STRICT, "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    assert.equal(CSP_SMOKE_TEMPORARY, "default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  });
});

describe('рендер', () => {
  test('inline: экранирует HTML, `код` → <code>', () => {
    assert.equal(inline('<b>`a<b`</b>'), '&lt;b&gt;<code>a&lt;b</code>&lt;/b&gt;');
  });

  test('страница сценария: исходник в textarea без потерь, </textarea> экранирован, JSON-конфиг не закрывает тег', () => {
    const canonical = { html: '\n<p>x</p></textarea><script>alert(1)</script>', js: "const s = '</script>';\n", css: '' };
    const html = renderScenarioPage({
      experiment: { key: 'e01', id: 'E01', title: 't' },
      scenario: { ...e01[0], expectedResult: { x: '</script>' } },
      canonical,
      hashes: { html: 'h', js: 'j', css: 'c' },
      runtime: { version: '1.0.5', commit: PINNED, bundle: { url: '/vendor/datastar/datastar.js', sha256: 'x' }, probe: { url: '/p', sha256: 'y' }, modules: [] },
      harness: [{ name: 'lab', text: '<x>', sha256: 'z' }],
    });
    // Ведущий перевод строки исходника сохраняется: сразу после тега стоит дополнительный \n.
    assert.ok(html.includes('readonly aria-label="example.html">\n\n&lt;p&gt;x&lt;/p&gt;&lt;/textarea&gt;&lt;script&gt;'));
    assert.equal(html.match(/<\/textarea>/g)?.length, 3, 'только закрывающие теги трёх редакторов');
    const json = html.slice(html.indexOf('<script type="application/json" id="pg-config">'));
    assert.doesNotMatch(json.slice(json.indexOf('>') + 1, json.lastIndexOf('</script>')), /</);
    assert.equal(html.match(/<script/g)?.length, 2, 'shell.js + JSON-конфиг; никаких inline-скриптов');
  });

  test('frame-документ содержит только bootstrap; плейсхолдер bundle подставляется ровно один раз', async () => {
    const template = await readFile(new URL('../../src/playground/frame-bootstrap.js', import.meta.url), 'utf8');
    assert.equal(template.split('__BUNDLE_SHA256__').length, 2);
    const doc = renderFrame('/*boot*/');
    assert.match(doc, /<script>\/\*boot\*\/<\/script>/);
    assert.match(doc, /<body><\/body>/);
  });
});

describe('fixture и метаданные уроков', () => {
  const all = [...e01.map((s) => ['e01-signals', s]), ...e02.map((s) => ['e02-lifecycle', s])];

  test('8 сценариев E01 и 7 E02, id по порядку', () => {
    assert.deepEqual(e01.map((s) => s.id), ['e01-01', 'e01-02', 'e01-03', 'e01-04', 'e01-05', 'e01-06', 'e01-07', 'e01-08']);
    assert.deepEqual(e02.map((s) => s.id), ['e02-01', 'e02-02', 'e02-03', 'e02-04', 'e02-05', 'e02-06', 'e02-07']);
    assert.deepEqual(IMPLEMENTED.map((e) => e.id), ['E01', 'E02']);
  });

  for (const [dir, s] of all) {
    test(`${s.id}: исходники существуют, ссылки только на pinned source и data-star.dev, есть задания и теория`, async () => {
      for (const f of ['example.html', 'example.js', 'example.css']) {
        assert.ok((await readFile(new URL(`../../experiments/${dir}/${s.id}/${f}`, import.meta.url), 'utf8')).length > 0, f);
      }
      assert.ok(s.theory.length >= 3 && s.constructs.length >= 1 && s.tasks.length >= 1 && s.limitations.length >= 1);
      assert.ok(s.theory.every((/** @type {any} */ t) => ['doc', 'source', 'hypothesis'].includes(t.kind)));
      assert.ok(s.theory.some((/** @type {any} */ t) => t.kind === 'hypothesis'), 'гипотеза зафиксирована до измерения');
      for (const l of s.sources) assert.ok(l.url.startsWith(`https://github.com/starfederation/datastar/blob/${PINNED}/library/src/`), l.url);
      for (const l of s.docs) assert.match(l.url, /^https:\/\/data-star\.dev\//);
    });
  }

  test('lab-probe и lifecycle-probe не импортируют ничего (Datastar передаётся аргументом)', async () => {
    for (const f of ['../../src/playground/lab-probe.js', '../../experiments/e02-lifecycle/modules/lifecycle-probe.js']) {
      const src = await readFile(new URL(f, import.meta.url), 'utf8');
      assert.doesNotMatch(src, /^\s*import\s/m, f);
    }
  });

  test('примеры импортируют только datastar, lab и lab/<module>', async () => {
    for (const [dir, s] of all) {
      const js = await readFile(new URL(`../../experiments/${dir}/${s.id}/example.js`, import.meta.url), 'utf8');
      for (const m of js.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)) assert.match(m[1], /^(datastar|lab|lab\/lifecycle-probe)$/, `${s.id}: ${m[1]}`);
    }
  });
});

describe('маршруты экспериментов', () => {
  /** @type {import('../../src/server.mjs').LabServer} */
  let lab;
  before(async () => { lab = await createLabServer({ port: 0 }); });
  after(async () => { await lab.close({ forceAfterMs: 500 }); });

  test('страницы сценариев: CSP оболочки, исходники равны файлам fixture, SHA-256 в конфиге', async () => {
    for (const [key, dir, list] of /** @type {const} */ ([['e01', 'e01-signals', e01], ['e02', 'e02-lifecycle', e02]])) {
      for (const s of list) {
        const res = await fetch(`${lab.origin}/experiments/${key}/${s.id}`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('content-security-policy'), CSP_PLAYGROUND_SHELL);
        const html = await res.text();
        const config = JSON.parse(html.slice(html.indexOf('id="pg-config">') + 15, html.lastIndexOf('</script>')));
        for (const f of /** @type {const} */ (['html', 'js', 'css'])) {
          const file = await readFile(new URL(`../../experiments/${dir}/${s.id}/example.${f}`, import.meta.url));
          assert.equal(config.canonical[f], file.toString('utf8'), `${s.id} ${f}`);
          assert.equal(config.hashes[f], createHash('sha256').update(file).digest('hex'));
        }
        assert.equal(config.frameUrl, FRAME_URL);
        assert.equal(config.runtime.bundle.sha256, '7380e0344b7f937d80ad70ededa1c28578173157ee4748be1850991491d911fd');
      }
    }
  });

  test('frame: CSP разрешает ровно inline bootstrap по его sha256; bundle hash подставлен', async () => {
    const res = await fetch(`${lab.origin}${FRAME_URL}?session=x&run=y`);
    assert.equal(res.status, 200);
    const html = await res.text();
    const script = html.slice(html.indexOf('<script>') + 8, html.indexOf('</script>'));
    const hash = `sha256-${createHash('sha256').update(script).digest('base64')}`;
    assert.equal(res.headers.get('content-security-policy'), cspPlaygroundFrame(hash));
    assert.ok(script.includes("const EXPECTED_BUNDLE_SHA256 = '7380e0344b7f937d80ad70ededa1c28578173157ee4748be1850991491d911fd'"));
    assert.ok(!script.includes('__BUNDLE_SHA256__'));
  });

  test('обвязка и модули fixture отдаются как JavaScript; heap harness со своей CSP', async () => {
    for (const p of ['/assets/playground/shell.js', '/assets/playground/lab-probe.js', '/experiments/e02/modules/lifecycle-probe.js', '/experiments/e02/heap/harness.js']) {
      const res = await fetch(`${lab.origin}${p}`);
      assert.equal(res.status, 200, p);
      assert.equal(res.headers.get('content-type'), 'text/javascript; charset=utf-8');
      await res.arrayBuffer();
    }
    const heap = await fetch(`${lab.origin}/experiments/e02/heap`);
    assert.equal(heap.headers.get('content-security-policy'), CSP_HEAP_HARNESS);
    await heap.arrayBuffer();
  });

  for (const target of [
    '/experiments', '/experiments/', '/experiments/e03', '/experiments/e01/e01-09', '/experiments/e01/e01-01/', '/experiments/e01/e01-01/example.js',
    '/experiments/e02/modules/', '/experiments/e02/modules/../scenarios.mjs', '/experiments/e02/scenarios.mjs', '/src/playground/shell.js', '/experiments/playground/frame/',
  ]) {
    test(`вне allowlist: ${target} → 404/400`, async () => {
      const res = await rawRequest(lab.port, target);
      assert.ok([400, 404].includes(res.status), `${target}: ${res.status}`);
    });
  }

  test('extraRoutes не могут перекрыть базовые маршруты и должны быть нормализованы', () => {
    const base = { manifest: { version: '1' }, bundle: Buffer.from(''), bundleSha256: 'x', css: Buffer.from(''), allowedHosts: () => new Set() };
    const res = { contentType: 'text/plain', body: Buffer.from('') };
    for (const p of ['/', '/healthz', '/vendor/datastar/datastar.js', 'relative', '/a/../b', '/a//b']) {
      assert.throws(() => createRequestHandler({ ...base, extraRoutes: new Map([[p, res]]) }), /недопустимый или повторный маршрут/, p);
    }
  });
});
