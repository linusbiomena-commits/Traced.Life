import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { ageParts, dateOfBirthProblem, riyadhToday } from '../src/modules/registrations/rules.ts';
import { register, registrationBody } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Phase 9 Stage B (owner request, 29 Nov 2026), restricted pilot only: birth MONTH + YEAR without a day and an
// optional mobile number. Production refuses the switch (approved consent pack conflicts K1/K2). Synthetic data.

const BROWSER_RULES = '../../dist/portal/js/core/rules.js';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let browserRules: any;
let t: TestEnv;
beforeAll(async () => { t = await setupTestApp(); browserRules = await import(BROWSER_RULES); });
afterAll(async () => t.close());

/** 'YYYY-MM' for the month `monthsAgo` months before the current Riyadh month. */
function monthAgo(monthsAgo: number): string {
  const [y, m] = riyadhToday().split('-').map(Number) as [number, number];
  const total = y * 12 + (m - 1) - monthsAgo;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

describe('rules: birth month (no day)', () => {
  it('uses the smallest possible age and never treats someone in their 18th birthday month as an adult', () => {
    const today = riyadhToday();
    const exactly18 = monthAgo(18 * 12); // the 18th birthday falls somewhere in the current month
    expect(ageParts(exactly18, today)).toMatchObject({ years: 17, months: 11, approximate: true });
    expect(dateOfBirthProblem(exactly18, 'self', today)).toBe('SELF_MUST_BE_ADULT');
    expect(dateOfBirthProblem(exactly18, 'child', today)).toBeNull(); // must register through a guardian
    const over18 = monthAgo(18 * 12 + 1); // the 18th birthday month has fully passed
    expect(dateOfBirthProblem(over18, 'self', today)).toBeNull();
    expect(dateOfBirthProblem(over18, 'child', today)).toBe('CHILD_MUST_BE_UNDER_18');
    expect(dateOfBirthProblem(monthAgo(-1), 'child', today)).toBe('FUTURE_DATE'); // next month
    expect(dateOfBirthProblem(monthAgo(0), 'child', today)).toBeNull(); // born this month
    expect(dateOfBirthProblem('2020-13', 'child', today)).toBe('INVALID_DATE');
    expect(dateOfBirthProblem('1899-12', 'authorized_dependent', today)).toBe('INVALID_DATE');
  });

  it('the browser copy of the rules agrees with the server for month and day forms', () => {
    const today = riyadhToday();
    for (const v of [monthAgo(0), monthAgo(1), monthAgo(18 * 12), monthAgo(18 * 12 + 1), monthAgo(-1), '2019-03', '2019-03-15']) {
      for (const rel of ['self', 'child', 'authorized_dependent'] as const) {
        expect(browserRules.dateOfBirthProblem(v, rel, today), `${v}/${rel}`).toBe(dateOfBirthProblem(v, rel, today));
      }
      expect(browserRules.ageParts(v, today)).toEqual(ageParts(v, today));
    }
  });
});

describe('switch OFF (default; what production enforces)', () => {
  it('refuses a birth month and a missing mobile; the form asks for the full date and a mobile', async () => {
    t.config.registrationPhase9 = false;
    const cu = await t.customer();
    expect((await cu.c.get('/me/registration-form?locale=en')).body.rules).toMatchObject({ birthPrecision: 'day', mobileRequired: true });
    const body = await registrationBody(cu.c);
    const month = await register(cu.c, { patient: { ...body.patient, dateOfBirth: monthAgo(7 * 12) } });
    expect(month.status).toBe(422);
    expect(month.body.error.code).toBe('BIRTH_MONTH_NOT_ENABLED');
    const noPhone = await register(cu.c, { contact: { fullName: 'Fatimah Al-Harbi' } });
    expect(noPhone.status).toBe(422);
    expect(JSON.stringify(noPhone.body)).toContain('contact.phone');
    expect((await register(cu.c)).status).toBe(201); // unchanged behaviour
  });

  it('production refuses PILOT_REGISTRATION_PHASE9', () => {
    const base = { APP_ORIGIN: 'https://traced.example.sa', DATABASE_URL: 'postgres://x', TOKEN_HMAC_KEY: randomBytes(32).toString('base64'), DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
    const prod = { ...base, NODE_ENV: 'production', COOKIE_SECURE: 'true', MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_test_123', MAIL_FROM: 'TRACED <a@b.sa>', TRUSTED_PROXY_HOPS: '1', INTERNAL_CRON_SECRET: 'x'.repeat(32) };
    expect(() => loadConfig({ ...prod, PILOT_REGISTRATION_PHASE9: 'true' })).toThrow(/PILOT_REGISTRATION_PHASE9/);
    expect(loadConfig({ ...base, PILOT_REGISTRATION_PHASE9: 'true' }).registrationPhase9).toBe(true);
    expect(loadConfig(base).registrationPhase9).toBe(false);
  });
});

describe('switch ON (restricted pilot)', () => {
  it('stores month + year without inventing a day, accepts no mobile, and shows an approximate age', async () => {
    t.config.registrationPhase9 = true;
    const cu = await t.customer();
    expect((await cu.c.get('/me/registration-form?locale=en')).body.rules).toMatchObject({ birthPrecision: 'day', mobileRequired: false }); // full date asked since 7 Dec 2026
    const body = await registrationBody(cu.c);
    const dob = monthAgo(7 * 12 + 2);
    const res = await register(cu.c, { patient: { ...body.patient, dateOfBirth: dob }, contact: { fullName: 'Fatimah Al-Harbi', phone: null } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.registration.id;
    const row = (await t.db.query(
      `SELECT p.dob_precision, p.date_of_birth, p.birth_year, p.birth_month, r.contact_phone
         FROM registrations r JOIN patients p ON p.id = r.patient_id WHERE r.id = $1`, [id])).rows[0];
    expect(row).toEqual({ dob_precision: 'month', date_of_birth: null, birth_year: Number(dob.slice(0, 4)), birth_month: Number(dob.slice(5, 7)), contact_phone: null });
    const detail = (await cu.c.get(`/me/registrations/${id}`)).body.registration;
    expect(detail.patient.dateOfBirth).toBe(dob);
    expect(detail.patient.age).toMatchObject({ years: 7, approximate: true });
    expect(detail.contact.phone).toBeNull();
  });

  it('a registration without a mobile never erases the mobile saved in the profile', async () => {
    t.config.registrationPhase9 = true;
    const cu = await t.customer();
    await register(cu.c); // saves 0551234567 to the profile
    const res = await register(cu.c, { contact: { fullName: 'Fatimah Al-Harbi', phone: null }, patient: { firstName: 'Noor', lastName: 'Al-Harbi', dateOfBirth: monthAgo(60), gender: 'female' } });
    expect(res.status).toBe(201);
    expect((await cu.c.get('/me/profile')).body.profile.phone).toBe('+966551234567');
  });

  it('enforces the guardian rule at the 18th-birthday month and refuses future months', async () => {
    t.config.registrationPhase9 = true;
    const cu = await t.customer();
    const body = await registrationBody(cu.c, { relationship: 'self' });
    const self18 = await register(cu.c, { relationship: 'self', consentDocumentIds: body.consentDocumentIds, patient: { firstName: 'Sara', lastName: 'Ali', dateOfBirth: monthAgo(18 * 12), gender: 'female' } });
    expect(self18.status).toBe(422);
    expect(self18.body.error.details.reason).toBe('SELF_MUST_BE_ADULT');
    const future = await register(cu.c, { patient: { firstName: 'Omar', lastName: 'Ali', dateOfBirth: monthAgo(-1), gender: 'male' } });
    expect(future.body.error.details.reason).toBe('FUTURE_DATE');
    expect((await register(cu.c, { relationship: 'self', consentDocumentIds: body.consentDocumentIds, patient: { firstName: 'Sara', lastName: 'Ali', dateOfBirth: monthAgo(18 * 12 + 1), gender: 'female' } })).status).toBe(201);
  });

  it('corrections keep month precision; historical day-precision records are untouched', async () => {
    t.config.registrationPhase9 = true;
    const cu = await t.customer();
    const day = await register(cu.c); // full date (still accepted in the pilot)
    const body = await registrationBody(cu.c);
    const month = await register(cu.c, { patient: { ...body.patient, firstName: 'Huda', dateOfBirth: monthAgo(100) } });
    const fix = await cu.c.patch(`/me/registrations/${month.body.registration.id}/patient`, { patient: { firstName: 'Huda', lastName: 'Al-Harbi', dateOfBirth: monthAgo(101), gender: 'female' }, reason: 'birth month typo' });
    expect(fix.status, JSON.stringify(fix.body)).toBe(200);
    expect(fix.body.registration.patient.dateOfBirth).toBe(monthAgo(101));
    expect((await cu.c.get(`/me/registrations/${day.body.registration.id}`)).body.registration.patient.dateOfBirth).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // With the switch off again, a month correction is refused (production behaviour).
    t.config.registrationPhase9 = false;
    const refused = await cu.c.patch(`/me/registrations/${month.body.registration.id}/patient`, { patient: { firstName: 'Huda', lastName: 'Al-Harbi', dateOfBirth: monthAgo(102), gender: 'female' } });
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('BIRTH_MONTH_NOT_ENABLED');
  });

  it('the database refuses an invented day or a half-filled month record', async () => {
    const owner = (await t.db.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    await expect(t.db.query(`INSERT INTO patients (account_user_id, relationship, first_name, last_name, date_of_birth, birth_year, birth_month, dob_precision, gender) VALUES ($1, 'child', 'A', 'B', '2019-03-01', 2019, 3, 'month', 'male')`, [owner])).rejects.toThrow(/patients_birth_precision/);
    await expect(t.db.query(`INSERT INTO patients (account_user_id, relationship, first_name, last_name, birth_year, dob_precision, gender) VALUES ($1, 'child', 'A', 'B', 2019, 'month', 'male')`, [owner])).rejects.toThrow(/patients_birth_precision/);
  });
});
