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

async function open(page: Page, lang: 'en' | 'ar', first: ReturnType<typeof review>, approve: Record<string, unknown>) {
  let current = first;
  const sent: Record<string, unknown>[] = [];
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname.replace('/api/v1', '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/auth/me') return json({ user: { id: 'u1', email: 'reviewer@example.test', emailVerified: true, locale: lang, roles: ['report_reviewer'], permissions: PERMS, mfa: { required: false, enrolled: true, verified: true } }, csrfToken: 'x' });
    if (p === `/admin/report-review/${ID}`) return json({ review: current });
    if (p.endsWith('/preview/summary')) return json({ pages: 3, arabic: true, untranslated: [{ page: 1, text: 'A laboratory sentence without approved Arabic.' }], printed: { name: ['Coded Sample'], testId: ['LB999'] } });
    if (p.endsWith('/preview')) return json({ fileName: 'r.pdf', sizeBytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex'), partCount: 1, part: 0, data: pdf.toString('base64') });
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
  await expect(page.getByText('no approved Arabic wording yet: 1')).toBeVisible();
  await page.screenshot({ path: 'test-results/report-review-en.png', fullPage: true });
  const card = page.locator('.p-card', { hasText: 'This is exactly what the customer will receive' }).last();
  await card.getByRole('button', { name: 'View' }).click();
  await expect(page.locator('dialog.p-pdfv')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel(/Kit ID/).first().fill('TRC-SA-000001');
  await page.getByLabel('I have checked that this report belongs to this patient, order and sample.').check();
  await page.getByRole('button', { name: 'Confirm QA & Send Report to Customer' }).click();
  expect(sent).toEqual([]); // the authenticator code is still missing
  await page.locator('[data-step-up=code]').first().fill('123456');
  await page.getByRole('button', { name: 'Confirm QA & Send Report to Customer' }).click();
  await expect(page.getByText('Report released. The customer has been notified.')).toBeVisible();
  expect(sent).toEqual([{ path: 'approve', confirmKitId: 'TRC-SA-000001', associationVerified: true, code: '123456' }]);
  expect(problems).toEqual([]);
});

test('reviewer: when the report could not be sent, the page says why and offers to send it again', async ({ page }) => {
  const { sent } = await open(page, 'en', review(), { state: 'awaiting_personalisation', released: false, sendError: 'FINAL_SCAN_UNAVAILABLE' });
  await page.getByLabel(/Kit ID/).first().fill('TRC-SA-000001');
  await page.getByLabel('I have checked that this report belongs to this patient, order and sample.').check();
  await page.locator('[data-step-up=code]').first().fill('123456');
  await page.getByRole('button', { name: 'Confirm QA & Send Report to Customer' }).click();
  await expect(page.getByText('QA is approved, but the report was not sent. The virus scanner is not available.')).toBeVisible();
  await page.locator('[data-step-up=code]').first().fill('654321');
  await page.getByRole('button', { name: 'Create & Send Report to Customer' }).click();
  await expect(page.getByText('Report released. The customer has been notified.')).toBeVisible();
  expect(sent.at(-1)).toEqual({ path: 'send', code: '654321' });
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
