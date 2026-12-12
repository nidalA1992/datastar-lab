// Помощники для страниц Interactive Learning Playground в E2E.
import assert from 'node:assert/strict';
import { waitFor } from './support.mjs';

/**
 * Открывает страницу сценария и ждёт проверки исходников и runtime.
 *
 * @param {import('playwright').Page} page
 * @param {string} url
 */
export async function openScenario(page, url) {
  const response = await page.goto(url);
  assert.equal(response?.status(), 200);
  await waitFor(page, () => document.body.dataset.ready === 'true' || document.querySelector('#pg-runtime-check')?.getAttribute('data-ok') === 'false');
  return response;
}

/**
 * Run и ожидание конечного состояния запуска; возвращает Frame текущего preview.
 *
 * @param {import('playwright').Page} page
 * @param {string[]} [states] Допустимые конечные состояния.
 */
export async function runAndWait(page, states = ['running']) {
  const before = await page.evaluate(() => document.querySelector('#pg-frame')?.getAttribute('data-run-id') ?? '');
  await page.click('#pg-run');
  await waitFor(page, ({ prev, done }) => {
    const frame = document.querySelector('#pg-frame');
    const st = document.querySelector('#pg-run-status')?.getAttribute('data-state') ?? '';
    return frame && frame.getAttribute('data-run-id') !== prev && [...done, 'error', 'blocked'].includes(st);
  }, { prev: before, done: states });
  const status = await page.getAttribute('#pg-run-status', 'data-state');
  const handle = await page.$('#pg-frame');
  const frame = await handle?.contentFrame();
  assert.ok(frame, 'preview frame присутствует');
  return { frame, status };
}

/** @param {import('playwright').Page} page */
export const statusOf = (page) => page.getAttribute('#pg-run-status', 'data-state');

/** @param {import('playwright').Page} page */
export const verdictOf = (page) => page.getAttribute('#pg-verdict', 'data-verdict');

/** @param {import('playwright').Page} page @param {string} id */
export const listText = (page, id) => page.$$eval(`#${id} li`, (els) => els.map((e) => e.textContent ?? ''));

/** @param {import('playwright').Page} page @param {string} id */
export const kv = (page, id) => page.$$eval(`#${id} > div`, (rows) => Object.fromEntries(rows.map((r) => [r.getAttribute('data-name'), r.querySelector('dd')?.textContent ?? ''])));

/** Наблюдение по имени из таблицы оболочки, JSON-разбор. @param {import('playwright').Page} page @param {string} name */
export async function observed(page, name) {
  const value = (await kv(page, 'pg-observed'))[name];
  return value === undefined ? undefined : JSON.parse(value);
}

/**
 * Переключает в Playground Mode и заменяет текст файла.
 *
 * @param {import('playwright').Page} page
 * @param {'html' | 'js' | 'css'} file
 * @param {(text: string) => string} edit
 */
export async function editSource(page, file, edit) {
  if ((await page.getAttribute('body', 'data-mode')) !== 'playground') await page.click('[data-mode-button="playground"]');
  await page.click(`[data-tab="${file}"]`);
  const current = await page.inputValue(`#pg-src-${file}`);
  const next = edit(current);
  assert.notEqual(next, current, `правка ${file} должна изменить текст`);
  await page.fill(`#pg-src-${file}`, next);
}

/** @param {import('playwright').Frame} frame @param {string} selector */
export const frameText = (frame, selector) => frame.textContent(selector);
