/// <reference lib="dom" />
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { makePdf } from '../helpers/pdf.ts';

// Reviewer's screen (owner instruction, 24 Dec 2026): no upload step; one confirmation creates the customer's report and
// sends it. The API answers are synthetic here; the server flow is covered by report-automatic-release.test.ts.
const ID = '11111111-1111-4111-8111-111111111111';
const PERMS = ['report.review', 'report.personalise', 'report.release', 'report.read_content', 'report.view_status'];
const pdf = makePdf({ pages: [{ text: 'Synthetic customer report' }] });

const review = (over: Record<string, unknown> = {}, minor = false) => ({
  reportFileId: ID, state: 'under_review', current: true, kitAssociationValid: true,
  laboratoryReport: { version: 1, status: 'validated', scanStatus: 'clean', privacyStatus: 'passed', reasonCodes: [], labTestId: 'LB000149EXP', reportDate: '2026-12-20', fileName: 'lab.pdf', sizeBytes: 1000,
    sha256: 'a', uploadedAt: '2026-12-20T08:00:00.000Z', flags: { physicianReviewRequired: false, toxicHigh: false }, openable: true },
  identifiers: { kitId: 'TRC-SA-000001', customerId: 'TRC-C-1', orderId: 'TRC-O-1', partnerRef: null, lisId: null },
  patient: { firstName: 'Noura', lastName: 'Example', dateOfBirth: '1990-12-05', gender: 'female', relationship: 'self', ageAtReportDate: { years: minor ? 9 : 36 } },
  order: { status: 'confirmed', sampleStatus: 'analysis_completed', processingPermitted: true },
  routing: { physicianRequired: minor, reasons: minor ? ['under_18'] : [], consultationOffer: minor ? null : false, decided: false },
  review: null, releasePolicy: { policy: 'reviewer_confirmed', singleReviewerEligible: false, reasons: [], problems: null }, personalised: [], history: [], ...over,
});

const SHA = 'b'.repeat(64);
const NEW = 'A laboratory sentence without approved Arabic.';
const RESULT = 'Your zinc levels were ELEVATED throughout.';
const box = (y: number, block = true) => ({ x0: 60, x1: 540, y0: y, y1: y + 40, size: 11, block });
const REGIONS = [{ page: 1, lang: 'en', units: [0, 1], ...box(600) }, { page: 1, lang: 'en', units: [2], ...box(500) }, { page: 1, lang: 'ar', units: [0, 1], ...box(400) }, { page: 1, lang: 'ar', units: [2], ...box(200) }];
const startTexts = () => [
  { source: 'Zinc is an essential mineral found in foods.', kind: 'text', pages: [5], arabic: 'الزنك معدن أساسي يوجد في الأطعمة.', arabicSaved: false, draftArabic: null, english: null },
  { source: RESULT, kind: 'result', pages: [5], arabic: null, arabicSaved: false, draftArabic: 'كانت مستويات الزنك لديك مرتفعة طوال الفترة.', english: null },
  { source: NEW, kind: 'text', pages: [11], arabic: null, arabicSaved: false, draftArabic: null, english: null },
];

async function open(page: Page, lang: 'en' | 'ar', first: ReturnType<typeof review>, approve: Record<string, unknown>) {
  let current = first;
  let texts: Record<string, unknown>[] = startTexts();
  const sent: Record<string, unknown>[] = [];
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname.replace('/api/v1', '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/auth/me') return json({ user: { id: 'u1', email: 'reviewer@example.test', emailVerified: true, locale: lang, roles: ['report_reviewer'], permissions: PERMS, mfa: { required: false, enrolled: true, verified: true } }, csrfToken: 'x' });
    if (p === `/admin/report-review/${ID}`) return json({ review: current });
    if (p.endsWith('/preview/summary')) return json({ pages: 3, arabic: true, untranslated: texts.filter((x) => !x.arabic).map((x) => ({ page: 1, text: x.source })), printed: { name: ['Coded Sample'], testId: ['LB999'] },
      sha256: SHA, texts, regions: REGIONS, notFitting: [], wordingEditable: true, ...(current.state === 'released' ? { upToDate: approve.upToDate ?? false } : {}) });
    if (p.endsWith('/wording')) {
      const body = route.request().postDataJSON() as { remember: boolean; changes: { lang: string; source: string; text: string }[] };
      sent.push({ path: 'wording', ...body });
      if (body.changes.some((c) => c.text.includes('منخفضة'))) return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: { code: 'RESULT_CHANGED', message: 'x', details: { source: RESULT } } }) });
      texts = texts.map((x) => { const c = body.changes.find((y) => y.source === x.source && y.lang === 'ar'); const e = body.changes.find((y) => y.source === x.source && y.lang === 'en'); return { ...x, ...(c ? { arabic: c.text, arabicSaved: true } : {}), ...(e ? { english: e.text } : {}) }; });
      return json({ saved: body.changes.length, remembered: body.remember });
    }
    if (p.endsWith('/preview')) return json({ fileName: 'r.pdf', sizeBytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex'), partCount: 1, part: 0, data: pdf.toString('base64') });
    if (p.endsWith('/update-sent')) { sent.push({ path: 'update-sent', ...route.request().postDataJSON() }); approve.upToDate = true; return json({ state: 'released', released: true, version: 2 }); }
    if (p.endsWith('/approve') || p.endsWith('/send')) {
      sent.push({ path: p.split('/').at(-1), ...route.request().postDataJSON() });
      current = review({ state: p.endsWith('/send') ? 'released' : approve.state });
      return json(p.endsWith('/send') ? { state: 'released', released: true } : approve);
    }
    return json({ items: [], physicians: [], reviewers: [] });
  });
  await page.goto(`/sa/${lang}/admin/report/?id=${ID}`);
  return { sent, problems };
}

test('reviewer: checks the customer report and sends it with one confirmation; there is no upload', async ({ page }) => {
  const { sent, problems } = await open(page, 'en', review(), { state: 'released', released: true });
  await expect(page.getByRole('button', { name: 'Confirm QA & Send Report to Customer' })).toBeVisible();
  await expect(page.locator('input[type=file]')).toHaveCount(0);
  await expect(page.getByText('Upload final report')).toHaveCount(0);
  await expect(page.getByText('The test ID in the laboratory file is not the one entered')).toBeVisible();
  await expect(page.getByText('no approved Arabic wording yet: 2')).toBeVisible();
  await page.screenshot({ path: 'test-results/report-review-en.png', fullPage: true });
  const card = page.locator('.p-card', { hasText: 'This is exactly what the customer will receive' }).last();
  await card.getByRole('button', { name: 'Open & edit report' }).click();
  await expect(page.locator('dialog.p-pdfv')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: /Kit ID/ }).first().fill('TRC-SA-000001');
  await page.getByLabel('I have checked that this report belongs to this patient, order and sample.').check();
  await page.getByRole('button', { name: 'Confirm QA & Send Report to Customer' }).click();
  expect(sent).toEqual([]); // the authenticator code is still missing
  await page.locator('[data-step-up=code]').first().fill('123456');
  await page.getByRole('button', { name: 'Confirm QA & Send Report to Customer' }).click();
  await expect(page.getByText('Report released. The customer has been notified.')).toBeVisible();
  expect(sent).toEqual([{ path: 'approve', confirmKitId: 'TRC-SA-000001', associationVerified: true, code: '123456', previewSha256: SHA }]);
  expect(problems).toEqual([]);
});

test('reviewer: when the report could not be sent, the page says why and offers to send it again', async ({ page }) => {
  const { sent } = await open(page, 'en', review(), { state: 'awaiting_personalisation', released: false, sendError: 'FINAL_SCAN_UNAVAILABLE' });
  await page.getByRole('textbox', { name: /Kit ID/ }).first().fill('TRC-SA-000001');
  await page.getByLabel('I have checked that this report belongs to this patient, order and sample.').check();
  await page.locator('[data-step-up=code]').first().fill('123456');
  await page.getByRole('button', { name: 'Confirm QA & Send Report to Customer' }).click();
  await expect(page.getByText('QA is approved, but the report was not sent. The virus scanner is not available.')).toBeVisible();
  await page.locator('[data-step-up=code]').first().fill('654321');
  await page.getByRole('button', { name: 'Create & Send Report to Customer' }).click();
  await expect(page.getByText('Report released. The customer has been notified.')).toBeVisible();
  expect(sent.at(-1)).toEqual({ path: 'send', code: '654321', previewSha256: SHA });
});

test('reviewer: updates a report the customer already has (EN, AR)', async ({ page }) => {
  const { sent, problems } = await open(page, 'en', review({ state: 'released' }), {});
  await expect(page.getByRole('button', { name: 'Update & Send New Version to Customer' })).toBeHidden();
  await page.getByText('Update the report the customer already has').click();
  const button = page.getByRole('button', { name: 'Update & Send New Version to Customer' });
  await expect(button).toBeVisible();
  await button.click();
  expect(sent).toEqual([]); // the authenticator code is still missing
  await expect(page.getByText('Enter your code or password to confirm.')).toBeVisible();
  await page.locator('form', { has: button }).locator('[data-step-up=code]').fill('123456');
  await page.screenshot({ path: 'test-results/report-update-en.png', fullPage: true });
  await button.click();
  await expect(page.getByText('Report updated. The customer now sees the new version and has been notified.')).toBeVisible();
  expect(sent).toEqual([{ path: 'update-sent', previewSha256: SHA, code: '123456' }]);
  await page.getByText('Update the report the customer already has').click();
  await expect(page.getByText('The customer already has the latest version.')).toBeVisible();
  await expect(button).toBeHidden();
  expect(problems).toEqual([]);
  await page.unrouteAll();
  await open(page, 'ar', review({ state: 'released' }), {});
  await page.getByText('تحديث التقرير الموجود لدى العميل').click();
  await expect(page.getByRole('button', { name: 'تحديث التقرير وإرسال النسخة الجديدة إلى العميل' })).toBeVisible();
  await page.screenshot({ path: 'test-results/report-update-ar.png', fullPage: true });
});

test('reviewer: referring to a physician, or a child’s report, does not ask for a code or promise to send (EN, AR)', async ({ page }) => {
  await open(page, 'en', review(), { state: 'awaiting_physician' });
  await page.getByLabel(/refer/i).first().check();
  await expect(page.getByRole('button', { name: 'Approve QA review' })).toBeVisible();
  await expect(page.locator('form', { hasText: 'QA review' }).locator('[data-step-up=code]').first()).toBeHidden();
  await page.unrouteAll();
  await open(page, 'ar', review({}, true), { state: 'awaiting_physician' });
  await expect(page.getByRole('button', { name: 'اعتماد مراجعة الجودة' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'تأكيد مراجعة الجودة وإرسال التقرير إلى العميل' })).toHaveCount(0);
  await expect(page.getByText('هذا ما سيتلقاه العميل تمامًا')).toBeVisible();
  await page.screenshot({ path: 'test-results/report-review-ar.png', fullPage: true });
});

test('reviewer: corrects the text on the report page itself; results stay locked, nothing is lost by accident (EN, AR)', async ({ page }) => {
  const { sent, problems } = await open(page, 'en', review(), { state: 'released', released: true });
  await expect(page.locator('[data-wording]')).toHaveCount(0); // no separate list of texts
  await page.getByRole('button', { name: 'Open & edit report' }).click();
  const viewer = page.locator('dialog.p-pdfv');
  const text = (lang: 'en' | 'ar', source: string) => viewer.getByRole('textbox', { name: `${lang === 'en' ? 'English' : 'Arabic'} text: ${source}` });
  await expect(text('ar', NEW)).toBeAttached();
  await expect(viewer.getByRole('button', { name: 'Save text changes' })).toBeDisabled();
  // A result's English is the laboratory's: it is explained, not editable.
  await expect(text('en', RESULT)).toHaveCount(0);
  await viewer.locator('.is-locked[data-wording=result]').click();
  await expect(viewer.getByText('so its English cannot be changed')).toBeVisible();
  // "Next text without Arabic" opens the place on the page; a draft is only used when asked for.
  const next = viewer.getByRole('button', { name: /Next text without Arabic/ });
  await next.click();
  await expect(text('ar', RESULT)).toBeFocused();
  await expect(text('ar', RESULT)).toHaveText('');
  // A refused text is explained at once and nothing is lost.
  await page.keyboard.type('كانت مستويات الزنك لديك منخفضة طوال الفترة.');
  await viewer.getByRole('button', { name: 'Save text changes (1)' }).click();
  await expect(viewer.getByText('The numbers, levels and element names must stay the same')).toBeVisible();
  await expect(text('ar', RESULT)).toBeFocused();
  await expect(text('ar', RESULT)).toHaveText('كانت مستويات الزنك لديك منخفضة طوال الفترة.');
  await viewer.getByRole('button', { name: 'Use this draft' }).click();
  await expect(next).toHaveText('Next text without Arabic (1)');
  await text('ar', NEW).click();
  await page.keyboard.type('جملة صححها المراجع.');
  await text('en', NEW).click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+B'); // bold is typed as in any editor and saved with stars
  await page.keyboard.type('A clearer sentence.');
  await page.screenshot({ path: 'test-results/report-wording-en.png' });
  // Leaving with unsaved text asks first (Close and Escape), and zooming keeps it.
  await page.keyboard.press('Escape');
  await expect(viewer.getByText('You have text changes that are not saved.')).toBeVisible();
  await viewer.getByRole('button', { name: 'Zoom in' }).click();
  await expect(text('en', NEW)).toHaveText('A clearer sentence.');
  await expect(viewer.getByLabel('Also use these corrections in future reports')).toBeChecked();
  await viewer.getByRole('button', { name: 'Save text changes (3)' }).click();
  await expect(viewer.getByText('Saved: 3. The report is updated, and future reports will use these corrections.')).toBeVisible();
  expect(sent.at(-1)).toEqual({ path: 'wording', remember: true, changes: [
    { lang: 'ar', source: RESULT, text: 'كانت مستويات الزنك لديك مرتفعة طوال الفترة.' }, { lang: 'ar', source: NEW, text: 'جملة صححها المراجع.' }, { lang: 'en', source: NEW, text: '**A clearer sentence.**' }] });
  await expect(next).toBeHidden();
  // Back to the original, then changed one's mind: closing without saving sends nothing.
  await text('ar', NEW).click();
  await viewer.getByRole('button', { name: 'Go back to the original text' }).click();
  await expect(text('ar', NEW)).toHaveText('');
  await viewer.getByRole('button', { name: 'Close', exact: true }).click();
  await viewer.getByRole('button', { name: 'Close without saving' }).click();
  await expect(viewer).toHaveCount(0);
  expect(sent.filter((x) => x.path === 'wording')).toHaveLength(2);
  await expect(page.getByText('no approved Arabic wording yet')).toHaveCount(0);
  await page.getByRole('textbox', { name: /Kit ID/ }).first().fill('TRC-SA-000001');
  await page.getByLabel('I have checked that this report belongs to this patient, order and sample.').check();
  await page.locator('[data-step-up=code]').first().fill('123456');
  await page.getByRole('button', { name: 'Confirm QA & Send Report to Customer' }).click();
  await expect(page.getByText('Report released. The customer has been notified.')).toBeVisible();
  expect(problems).toEqual([]);

  await page.unrouteAll();
  await open(page, 'ar', review(), { state: 'released', released: true });
  await page.getByRole('button', { name: 'فتح التقرير وتعديله' }).click();
  await page.getByRole('button', { name: 'النص التالي بلا صياغة عربية (2)' }).click();
  await expect(page.locator('[contenteditable]:focus')).toHaveAttribute('lang', 'ar'); // also when pressed while the report loads
  await expect(page.getByRole('button', { name: 'حفظ تعديلات النص' })).toBeVisible();
  await page.screenshot({ path: 'test-results/report-wording-ar.png' });
});
