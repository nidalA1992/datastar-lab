import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXPERIMENTS, escapeHtml, renderIndex, renderSmoke } from '../../src/pages.mjs';

test('escapeHtml экранирует спецсимволы', () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('индекс экранирует данные runtime', () => {
  const html = renderIndex({ version: '<x>', sha256: '"y"' });
  assert.ok(html.includes('Datastar Free v&lt;x&gt;'));
  assert.ok(html.includes('&quot;y&quot;'));
  assert.ok(!html.includes('<x>'));
});

test('индекс: E01/E02 Implemented / awaiting review со ссылками, E03–E05 Not implemented без ссылок', () => {
  assert.deepEqual(EXPERIMENTS.map((e) => e.id), ['E01', 'E02', 'E03', 'E04', 'E05']);
  const html = renderIndex({ version: '1.0.5', sha256: 'abc' });
  assert.equal(html.match(/class="status status-implemented">Implemented \/ awaiting review</g)?.length, 2);
  assert.equal(html.match(/class="status status-pending">Not implemented</g)?.length, 3);
  assert.match(html, /data-experiment="E01">[\s\S]*?<a class="experiment-title" href="\/experiments\/e01">/);
  assert.match(html, /data-experiment="E02">[\s\S]*?<a class="experiment-title" href="\/experiments\/e02">/);
  for (const id of ['E03', 'E04', 'E05']) {
    assert.match(html, new RegExp(`data-experiment="${id}">\\s*<span class="experiment-id">${id}</span>\\s*<span class="experiment-title">`));
  }
});

test('smoke: начальный текст счётчика не «0» (значение появляется только после инициализации Datastar)', () => {
  const html = renderSmoke({ version: '1.0.5' });
  const m = html.match(/<output id="count" data-text="\$count">([^<]*)<\/output>/);
  assert.ok(m);
  assert.notEqual(m[1], '0');
});
