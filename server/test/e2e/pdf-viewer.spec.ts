/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { makePdf } from '../helpers/pdf.ts';

// Shared in-page PDF viewer (core/pdf-viewer.js, bundled pdf.js). Runs on a real portal page so the page's strict
// Content-Security-Policy applies: no CSP change, no new tab, no blob: URL. Synthetic two-page PDF only.

const PDF_B64 = makePdf({ pages: [{ text: 'TRACED synthetic report page one' }, { text: 'TRACED synthetic report page two' }] }).toString('base64');

async function openViewer(page: Page, url: string) {
  const problems: string[] = [];
  // The signed-out sign-in page's own /auth/me check answers 401 by design; every other console error counts.
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('popup', () => problems.push('a new tab was opened'));
  await page.goto(url);
  await page.waitForFunction(() => document.documentElement.lang !== '');
  await page.evaluate(async (b64) => {
    const { openPdfViewer } = await import(`${'/portal/js/core'}/pdf-viewer.js`);
    const { h } = await import(`${'/portal/js/core'}/dom.js`);
    const { t } = await import(`${'/portal/js/core'}/i18n.js`);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const opener = document.createElement('button');
    opener.id = 'opener';
    opener.textContent = 'open';
    document.body.append(opener);
    opener.focus();
    openPdfViewer({ h, t, title: 'Synthetic report', load: async (p: (i: number, n: number) => void) => { p(1, 1); return { blob: new Blob([bytes], { type: 'application/pdf' }) }; } });
  }, PDF_B64);
  return problems;
}

for (const [lang, url, pageText, nextName] of [
  ['en', '/traced/account/sign-in/', 'Page 1 of 2', 'Next page'],
  ['ar', '/ar/traced/account/sign-in/', 'الصفحة 1 من 2', 'الصفحة التالية'],
] as const) {
  test(`report viewer renders a multi-page PDF in the page (${lang}), with paging, zoom and close`, async ({ page }) => {
    const problems = await openViewer(page, url);
    const dialog = page.locator('dialog.p-pdfv');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.p-pdfv__page')).toHaveText(pageText, { timeout: 20_000 });
    const size = await dialog.locator('canvas').evaluate((c: HTMLCanvasElement) => ({ w: c.width, h: c.height }));
    expect(size.w).toBeGreaterThan(200);
    expect(size.h).toBeGreaterThan(200);
    await dialog.getByRole('button', { name: nextName }).click();
    await expect(dialog.locator('.p-pdfv__page')).toContainText('2');
    const before = await dialog.locator('canvas').evaluate((c: HTMLCanvasElement) => c.width);
    await dialog.locator('.p-pdfv__tools button[aria-label]').nth(1).click(); // zoom in
    await expect.poll(async () => dialog.locator('canvas').evaluate((c: HTMLCanvasElement) => c.width)).not.toBe(before);
    expect(await dialog.locator('.p-pdfv__stage').getAttribute('dir')).toBe('ltr'); // report content never mirrored
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.p-pdfv')).toHaveCount(0);
    await expect(page.locator('#opener')).toBeFocused(); // focus returns to the button that opened it
    expect(problems.filter((p) => !/favicon/i.test(p))).toEqual([]);
  });
}

test('report viewer fits a phone screen and shows a clear error for a damaged file', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const problems = await openViewer(page, '/traced/account/sign-in/');
  const dialog = page.locator('dialog.p-pdfv');
  await expect(dialog.locator('.p-pdfv__page')).toHaveText('Page 1 of 2', { timeout: 20_000 });
  const box = await dialog.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(375);
  const canvasWidth = await dialog.locator('canvas').evaluate((c: HTMLCanvasElement) => c.getBoundingClientRect().width);
  expect(canvasWidth).toBeLessThanOrEqual(375);
  await dialog.getByRole('button', { name: 'Close' }).click();
  expect(problems).toEqual([]);

  await page.evaluate(async () => {
    const { openPdfViewer } = await import(`${'/portal/js/core'}/pdf-viewer.js`);
    const { h } = await import(`${'/portal/js/core'}/dom.js`);
    const { t } = await import(`${'/portal/js/core'}/i18n.js`);
    openPdfViewer({ h, t, title: 'Damaged', load: async () => ({ blob: new Blob([new TextEncoder().encode('not a pdf')], { type: 'application/pdf' }) }) });
  });
  await expect(page.locator('dialog.p-pdfv .p-alert--error')).toContainText('could not be displayed');
});
