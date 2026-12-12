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

test('пять будущих экспериментов, все Not implemented', () => {
  assert.deepEqual(EXPERIMENTS.map((e) => e.id), ['E01', 'E02', 'E03', 'E04', 'E05']);
  const html = renderIndex({ version: '1.0.5', sha256: 'abc' });
  assert.equal(html.match(/class="status status-pending">Not implemented</g)?.length, 5);
});

test('smoke: начальный текст счётчика не «0» (значение появляется только после инициализации Datastar)', () => {
  const html = renderSmoke({ version: '1.0.5' });
  const m = html.match(/<output id="count" data-text="\$count">([^<]*)<\/output>/);
  assert.ok(m);
  assert.notEqual(m[1], '0');
});
