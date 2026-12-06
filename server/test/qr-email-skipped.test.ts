import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enqueueEmail, processOutbox } from '../src/modules/mail/outbox.ts';
import { register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// QR e-mail outcomes: a QR e-mail whose QR code is no longer active when the sender processes it (used at a collection,
// replaced or revoked) is closed as 'skipped' with a reason and audited, never counted as a delivery failure and
// never sent with an inactive QR. Genuine provider failures stay 'failed'. Customers cannot request a QR e-mail when
// no active QR exists. Initial registration e-mails and valid resends are unchanged. Memory mailer: nothing is sent.

let t: TestEnv;
beforeAll(async () => { t = await setupTestApp(); });
afterAll(async () => t.close());

const tag = () => randomBytes(4).toString('hex');
const ADULT = { relationship: 'self', patient: { firstName: 'Qrmail', lastName: 'Skip', dateOfBirth: yearsAgo(30), gender: 'female' } };

async function registered(locale: 'en' | 'ar' = 'en') {
  const cust = await t.customer(`qr-skip-${tag()}@example.com`);
  if (locale === 'ar') await t.db.query(`UPDATE users SET locale = 'ar' WHERE id = $1`, [cust.userId]);
  const res = await register(cust.c, ADULT);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { cust, regId: res.body.registration.id as string };
}
const outboxRow = async (id: string) => (await t.db.query(`SELECT status, skip_reason, last_error, payload_enc FROM email_outbox WHERE id = $1`, [id])).rows[0];
const failures = async () => Number((await t.db.query(`SELECT count(*)::int AS n FROM email_outbox WHERE status = 'failed'`)).rows[0].n);

describe('QR e-mail outcomes', () => {
  it('the initial registration e-mail is still sent with the active QR (EN and AR)', async () => {
    for (const locale of ['en', 'ar'] as const) {
      const { cust } = await registered(locale);
      const mail = await t.waitForMail(cust.email, 'registration_confirmation');
      expect(mail.attachments?.[0]?.contentType).toBe('image/png');
    }
  });

  it('a customer resend while the QR is active is sent', async () => {
    const { cust, regId } = await registered();
    await t.settleMail();
    const before = t.mailer.sent.length;
    expect((await cust.c.post(`/me/registrations/${regId}/resend-email`)).status).toBe(202);
    await t.settleMail();
    const resent = t.mailer.sent.slice(before).filter((m) => m.template === 'registration_qr_resend' && m.to === cust.email);
    expect(resent).toHaveLength(1);
    expect(resent[0]!.attachments?.[0]?.contentType).toBe('image/png');
  });

  it('a QR e-mail whose QR was used before sending is skipped and audited, not failed, and nothing is sent', async () => {
    const { cust, regId } = await registered();
    await t.settleMail();
    const failedBefore = await failures();
    const id = (await enqueueEmail(t.db, t.deps, { kind: 'registration_qr_resend', locale: 'en', to: cust.email, userId: cust.userId, registrationId: regId, dedupeKey: `recollection_qr:test-${tag()}` }))!;
    // The collection consumes the QR before the sender gets to the job (the race seen on the pilot).
    await t.db.query(`UPDATE customer_qr_tokens SET status = 'used', used_at = now() WHERE registration_id = $1 AND status = 'active'`, [regId]);
    const before = t.mailer.sent.length;
    const r = await processOutbox(t.deps);
    expect(r.skipped).toBeGreaterThanOrEqual(1);
    expect(t.mailer.sent.slice(before).filter((m) => m.to === cust.email)).toHaveLength(0);
    expect(await outboxRow(id)).toEqual({ status: 'skipped', skip_reason: 'qr_no_longer_active', last_error: null, payload_enc: null });
    expect(await failures()).toBe(failedBefore); // the dashboard "Failed emails" count is not inflated
    const audit = await t.db.query(`SELECT metadata FROM audit_logs WHERE action = 'email.skipped' AND target_id = $1`, [id]);
    expect(audit.rows[0].metadata).toMatchObject({ kind: 'registration_qr_resend', reason: 'qr_no_longer_active', registrationId: regId });
    // Processing again changes nothing (no retry of a skipped e-mail).
    await processOutbox(t.deps);
    expect((await outboxRow(id)).status).toBe('skipped');
  });

  it('the customer cannot request a QR e-mail once no active QR exists', async () => {
    const { cust, regId } = await registered();
    await t.db.query(`UPDATE customer_qr_tokens SET status = 'used', used_at = now() WHERE registration_id = $1 AND status = 'active'`, [regId]);
    const res = await cust.c.post(`/me/registrations/${regId}/resend-email`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('QR_NOT_AVAILABLE');
    expect(Number((await t.db.query(`SELECT count(*)::int AS n FROM email_outbox WHERE registration_id = $1 AND kind = 'registration_qr_resend'`, [regId])).rows[0].n)).toBe(0);
  });

  it('a genuine provider failure is still recorded as failed (not hidden as skipped)', async () => {
    const id = (await enqueueEmail(t.db, t.deps, { kind: 'password_changed', locale: 'en', to: `fail-${tag()}@example.com`, data: {} }))!;
    await t.db.query(`UPDATE email_outbox SET max_attempts = 1 WHERE id = $1`, [id]);
    t.mailer.failNext = 1;
    await processOutbox(t.deps);
    const row = await outboxRow(id);
    expect(row.status).toBe('failed');
    expect(row.skip_reason).toBeNull();
    expect(row.last_error).toBeTruthy();
  });

  it('the admin e-mail monitor counts and filters skipped e-mails separately', async () => {
    const admin = await t.staff(['super_admin']);
    const res = await admin.c.get('/admin/emails?status=skipped');
    expect(res.status).toBe(200);
    expect(res.body.summary.skipped).toBeGreaterThanOrEqual(1);
    expect(res.body.items.every((e: { status: string; skipReason: string }) => e.status === 'skipped' && e.skipReason === 'qr_no_longer_active')).toBe(true);
    expect(res.body.items.every((e: { retryable: boolean }) => e.retryable === false)).toBe(true);
  });
});
