import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkTestKit } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register, registrationBody, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// P0 (owner report, 1 Dec 2026): a returning customer's NEW registration was refused with "Patient details can't be
// changed after the sample has been collected" although nothing was being changed. Root cause: every "Myself" order
// reuses the account's single self patient, and the submitted details were compared to the stored ones with strict
// string equality. The pilot form sends a birth MONTH (YYYY-MM) while earlier records hold a full date (YYYY-MM-DD),
// so identical details looked like a correction of a record that already has a collected sample (PATIENT_LOCKED).
// These tests cover the owner's 14 regression scenarios with synthetic data only.
let t: TestEnv;
let branch: Record<string, string>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  t.config.consentPack = true; // as on the pilot
  t.config.registrationPhase9 = true; // birth month + year allowed (pilot)
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch['DEV-RUH-01']!);
}, 120_000);
afterAll(async () => t.close());

const DOB = yearsAgo(34, 40); // full date YYYY-MM-DD
const self = (over: Record<string, unknown> = {}) => ({ relationship: 'self', patient: { firstName: 'Noura', lastName: 'Alqasim', dateOfBirth: DOB, gender: 'female', ...over }, contact: { fullName: 'Noura Alqasim', phone: '0551234567' } });
const counts = async (userId: string) => (await t.db.query<{ regs: number; patients: number; revisions: number; mails: number }>(
  `SELECT (SELECT count(*)::int FROM registrations WHERE account_user_id = $1) AS regs,
          (SELECT count(*)::int FROM patients WHERE account_user_id = $1) AS patients,
          (SELECT count(*)::int FROM patient_revisions pr JOIN patients p ON p.id = pr.patient_id WHERE p.account_user_id = $1) AS revisions,
          (SELECT count(*)::int FROM email_outbox WHERE user_id = $1 AND kind = 'registration_confirmation') AS mails`, [userId])).rows[0]!;
const trackingCounter = async () => Number((await t.db.query<{ n: string }>('SELECT coalesce(sum(last_value), 0) AS n FROM tracking_sequences')).rows[0]!.n);
const selfPatient = async (userId: string) => (await t.db.query(`SELECT id, first_name, last_name, patient_birth_text(date_of_birth, birth_year, birth_month, dob_precision) AS dob, gender FROM patients WHERE account_user_id = $1 AND relationship = 'self'`, [userId])).rows[0];

/** Collects a sample for a registration (kit linked, development identity check). */
async function collect(cust: TestClient, regId: string) {
  const qr = decodeQrPng((await getBinary(t, cust, `/me/registrations/${regId}/qr.png`)).body)!;
  const v = (await staff.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] })).body;
  await linkTestKit(t, staff.c, v.collectionSessionId);
  const ready = (await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
  const reg = (await t.db.query('SELECT r.contact_full_name, p.relationship FROM registrations r JOIN patients p ON p.id = r.patient_id WHERE r.id = $1', [regId])).rows[0];
  if (reg.relationship !== 'self') await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/check`, { subject: 'guardian', documentType: 'national_id', photoMatches: true, fullName: reg.contact_full_name, relationshipConfirmed: true });
  const col = await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, {
    instructionsId: ready.collectionInstructions.id, checklist: ready.collectionInstructions.checklist.map((i: { id: string }) => i.id), collectionArea: 'back_of_head' });
  expect(col.status, JSON.stringify(col.body)).toBe(200);
}

describe('P0: new registrations of returning customers', () => {
  it('scenarios 1, 3, 9, 14: a verified customer with a collected sample registers again with the same details (incl. the pilot birth-month form)', async () => {
    const cust = await t.customer(); // scenario 14: existing verified account
    const first = await register(cust.c, self());
    expect(first.status, JSON.stringify(first.body)).toBe(201); // scenario 1: new customer
    const reg1 = first.body.registration as { id: string; trackingId: string; customerId: string };
    await collect(cust.c, reg1.id);
    const before = await selfPatient(cust.userId);

    // THE REPORTED DEFECT: same person, birth month + year as the pilot form sends it.
    const second = await register(cust.c, self({ dateOfBirth: DOB.slice(0, 7) }));
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    // Scenario 9: unchanged details (full date, different letter case and spacing) are not a modification.
    const third = await register(cust.c, self({ firstName: '  NOURA ', lastName: 'alqasim' }));
    expect(third.status, JSON.stringify(third.body)).toBe(201);
    // The protected record is untouched: same person, same stored values, no revision written.
    expect(await selfPatient(cust.userId)).toEqual(before);
    const c = await counts(cust.userId);
    expect(c).toMatchObject({ regs: 3, patients: 1, revisions: 0, mails: 3 });
    // Distinct Order IDs, one Customer ID, every order has its own registration QR.
    const ids = [reg1, second.body.registration, third.body.registration] as { trackingId: string; customerId: string; id: string }[];
    expect(new Set(ids.map((r) => r.trackingId)).size).toBe(3);
    expect(new Set(ids.map((r) => r.customerId))).toEqual(new Set([reg1.customerId]));
    for (const r of ids.slice(1)) expect(decodeQrPng((await getBinary(t, cust.c, `/me/registrations/${r.id}/qr.png`)).body)).toMatch(/#c1_/);
  });

  it('scenario 4: a customer whose earlier order has a released report registers again', async () => {
    const cust = await t.customer();
    const first = (await register(cust.c, self())).body.registration as { id: string };
    await collect(cust.c, first.id);
    await t.db.query(`UPDATE registrations SET status = 'report_available' WHERE id = $1`, [first.id]); // fixture: completed report
    const again = await register(cust.c, self({ dateOfBirth: DOB.slice(0, 7) }));
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect((await t.db.query('SELECT status FROM registrations WHERE id = $1', [first.id])).rows[0].status).toBe('report_available'); // history unchanged
  });

  it('scenarios 2, 5, 6, 7, 8: returning customers, the same dependent several times, self + child + authorised adult dependent', async () => {
    const cust = await t.customer();
    expect((await register(cust.c, self())).status).toBe(201); // 6: self
    expect((await register(cust.c, self())).status).toBe(201); // 2: returning, earlier order not collected
    const child = { relationship: 'child', patient: { firstName: 'Layla', lastName: 'Alqasim', dateOfBirth: yearsAgo(7, 40), gender: 'female' } };
    const c1 = await register(cust.c, child); // 7: dependent child
    expect(c1.status, JSON.stringify(c1.body)).toBe(201);
    await collect(cust.c, c1.body.registration.id);
    // 5: the same child again, collected before, birth month form: the same person record is reused (no duplicate).
    const c2 = await register(cust.c, { ...child, patient: { ...child.patient, dateOfBirth: child.patient.dateOfBirth.slice(0, 7) } });
    expect(c2.status, JSON.stringify(c2.body)).toBe(201);
    const ids = (await t.db.query(`SELECT DISTINCT patient_id FROM registrations WHERE id = ANY($1::uuid[])`, [[c1.body.registration.id, c2.body.registration.id]])).rows;
    expect(ids).toHaveLength(1);
    // 8: authorised adult dependent (representative ordering for another adult).
    const depBody = await registrationBody(cust.c, { relationship: 'authorized_dependent', patient: { firstName: 'Huda', lastName: 'Alqasim', dateOfBirth: yearsAgo(61, 40), gender: 'female' } });
    (depBody.consentPack as { guardian: unknown }).guardian = { relationship: 'mother' }; // an adult: no child agreement
    const dep = await cust.c.post('/me/registrations', depBody, { headers: { 'idempotency-key': randomUUID() } });
    expect(dep.status, JSON.stringify(dep.body)).toBe(201);
    expect((await counts(cust.userId)).patients).toBe(3);
  });

  it('scenario 10: a permitted correction (no collected sample yet) is applied with a revision and audit', async () => {
    const cust = await t.customer();
    expect((await register(cust.c, self())).status).toBe(201);
    const fixed = await register(cust.c, self({ lastName: 'Al-Qasim' }));
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(201);
    expect((await selfPatient(cust.userId)).last_name).toBe('Al-Qasim');
    expect((await counts(cust.userId)).revisions).toBe(1);
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'patient.corrected' AND actor_user_id = $1`, [cust.userId])).rowCount).toBe(1);
  });

  it('scenarios 11, 12, 13: a real change to a protected record is refused precisely and leaves nothing behind; a retry and duplicates are safe', async () => {
    const cust = await t.customer();
    const first = (await register(cust.c, self())).body.registration as { id: string };
    await collect(cust.c, first.id);
    const before = await selfPatient(cust.userId);
    const c0 = await counts(cust.userId);
    const seq0 = await trackingCounter();

    // 11: a different date of birth for "Myself" after a sample was collected.
    const key = randomUUID();
    const other = yearsAgo(36, 40);
    const refused = await register(cust.c, self({ dateOfBirth: other }), key);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('PATIENT_DETAILS_DIFFER');
    expect(refused.body.error.details).toEqual({ fields: ['dateOfBirth'] });
    // Nothing stored or consumed: no order, no patient change, no revision, no email, no Order ID used.
    expect(await selfPatient(cust.userId)).toEqual(before);
    expect(await counts(cust.userId)).toEqual(c0);
    expect(await trackingCounter()).toBe(seq0);
    // A different name and gender are reported field by field.
    const many = await register(cust.c, self({ firstName: 'Nora', gender: 'male' }));
    expect(many.body.error).toMatchObject({ code: 'PATIENT_DETAILS_DIFFER', details: { fields: ['firstName', 'gender'] } });

    // 12: the same submission key works for the corrected retry (the failed attempt left no trace).
    const retry = await register(cust.c, self(), key);
    expect(retry.status, JSON.stringify(retry.body)).toBe(201);
    // 13: repeating the same key gives the same order; parallel repeats create exactly one.
    const again = await register(cust.c, self(), key);
    expect(again.body.registration.id).toBe(retry.body.registration.id);
    const k2 = randomUUID();
    const burst = await Promise.all(Array.from({ length: 5 }, () => register(cust.c, self(), k2)));
    expect(new Set(burst.map((r) => r.body.registration?.id)).size).toBe(1);
    expect(await counts(cust.userId)).toMatchObject({ regs: c0.regs + 2, mails: c0.mails + 2, revisions: 0 });
  });

  it('the correction endpoint keeps the collected-sample protection (PATIENT_LOCKED) for a real change', async () => {
    const cust = await t.customer();
    const first = (await register(cust.c, self())).body.registration as { id: string };
    await collect(cust.c, first.id);
    const res = await cust.c.patch(`/me/registrations/${first.id}/patient`, { patient: { firstName: 'Noura', lastName: 'Alqasim', dateOfBirth: yearsAgo(36, 40), gender: 'female' }, reason: 'typo' });
    expect([404, 409]).toContain(res.status);
    if (res.status === 409) expect(res.body.error.code).toBe('PATIENT_LOCKED');
  });
});
