import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { planRelease, publishRelease, validateRelease } from '../src/modules/consents/publish.ts';
import { CONSENT_TYPES, registrationReadiness } from '../src/modules/settings/customer-registration.ts';
import { linkTestKit } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register } from './helpers/registration.ts';
import { GOOD_PASSWORD, setupTestApp, TestClient, type TestEnv } from './helpers/test-app.ts';

// Owner request (7 Dec 2026, "Customer Registration Availability"): a Super Administrator switch that opens or closes
// NEW customer registrations, enforced by the server and audited. Closing never affects existing registrations, the
// customer's tracking and QR codes, or staff processing previously registered orders. The switch never bypasses the
// production consent safeguard (approved texts only). Synthetic data only.

let t: TestEnv;
let superAdmin: Awaited<ReturnType<TestEnv['staff']>>;
let admin: Awaited<ReturnType<TestEnv['staff']>>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;
let branch: Record<string, string>;
const ROUTE = '/admin/settings/customer-registration';

beforeAll(async () => {
  t = await setupTestApp();
  superAdmin = await t.staff(['super_admin']);
  admin = await t.staff(['admin']);
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch['DEV-RUH-01']!);
}, 120_000);
afterAll(async () => t.close());

/** Changes the setting as the super administrator (password confirmation for this one action first). */
async function setState(state: 'open' | 'closed', reason = 'Synthetic test change') {
  const re = await superAdmin.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'settings.customer_registration' });
  expect(re.status, JSON.stringify(re.body)).toBe(200);
  return superAdmin.c.put(ROUTE, { state, reason });
}

describe('Customer Registration setting (Super Administrator)', () => {
  it('defaults to open, with the readiness of this environment', async () => {
    const res = await superAdmin.c.get(ROUTE);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'open', ready: true, customersCanRegister: true,
      readiness: { environment: 'non_production', acceptedConsentStatus: 'approved_or_provisional', consents: { ready: true, requiredPerLanguage: 4, en: 4, ar: 4, approvedEn: 0, approvedAr: 0 },
        branches: { ready: true }, collectionInstructions: { ready: true, approvedLocales: [] }, blockers: [], collectionBlockers: [] } });
  });

  it('only the super administrator may read or change it (an administrator may not)', async () => {
    expect((await admin.c.get(ROUTE)).status).toBe(403);
    expect((await admin.c.put(ROUTE, { state: 'closed', reason: 'not allowed here' })).status).toBe(403);
    const cust = await t.customer();
    expect((await cust.c.get(ROUTE)).status).toBe(403);
    expect((await t.client().get(ROUTE)).status).toBe(401);
  });

  it('a change needs a reason and a fresh password confirmation', async () => {
    const noStepUp = await superAdmin.c.put(ROUTE, { state: 'closed', reason: 'Synthetic test change' });
    expect(noStepUp.status).toBe(403);
    expect((await superAdmin.c.get(ROUTE)).body.state).toBe('open');
    await superAdmin.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'settings.customer_registration' });
    expect((await superAdmin.c.put(ROUTE, { state: 'closed' })).status).toBe(422);
    expect((await superAdmin.c.put(ROUTE, { state: 'paused', reason: 'Synthetic test change' })).status).toBe(422);
  });

  it('closing: new registrations refused (form and submission); existing registrations, tracking, QR and staff processing continue; every change audited', async () => {
    // An existing customer with an order placed while open.
    const cust = await t.customer();
    const first = await register(cust.c, { relationship: 'child' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const regId = first.body.registration.id as string;
    const formBefore = await cust.c.get('/me/registration-form?locale=en'); // the form a customer may already have open

    const closed = await setState('closed', 'Temporarily closed for synthetic test');
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toMatchObject({ state: 'closed', customersCanRegister: false, updatedBy: superAdmin.email });
    const auditRows = (await t.db.query(`SELECT actor_user_id, outcome, target_type, target_id, metadata FROM audit_logs WHERE action = 'settings.customer_registration_changed' ORDER BY occurred_at, id`)).rows;
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({ actor_user_id: superAdmin.userId, outcome: 'success', target_type: 'setting', target_id: 'customer_registration',
      metadata: { from: 'open', to: 'closed', reason: 'Temporarily closed for synthetic test' } });

    // New registrations: refused by the server (also a form loaded before closing cannot be submitted).
    const form = await cust.c.get('/me/registration-form?locale=ar');
    expect(form.status).toBe(503);
    expect(form.body.error.code).toBe('REGISTRATION_CLOSED');
    const other = await t.customer();
    expect((await other.c.get('/me/registration-form?locale=en')).body.error.code).toBe('REGISTRATION_CLOSED');
    const before = (await t.db.query<{ n: number }>('SELECT count(*)::int AS n FROM registrations')).rows[0]!.n;
    const late = await cust.c.post('/me/registrations', { relationship: 'self', branchId: formBefore.body.branches[0].id }, { headers: { 'idempotency-key': crypto.randomUUID() } });
    expect(late.status).toBe(503);
    expect(late.body.error.code).toBe('REGISTRATION_CLOSED');
    expect((await t.db.query<{ n: number }>('SELECT count(*)::int AS n FROM registrations')).rows[0]!.n).toBe(before);

    // Existing customers: their registrations, tracking and QR code are unaffected.
    const list = await cust.c.get('/me/registrations');
    expect(list.status).toBe(200);
    expect(list.body.items.map((r: { id: string }) => r.id)).toContain(regId);
    const one = await cust.c.get(`/me/registrations/${regId}`);
    expect(one.status).toBe(200);
    expect(one.body.registration.trackingId).toMatch(/^TRC-SA-(0[1-9]|1[0-2])\/\d{2}-\d{5}$/);
    const qr = decodeQrPng((await getBinary(t, cust.c, `/me/registrations/${regId}/qr.png`)).body);
    expect(qr).toMatch(/#c1_/);

    // Staff: a previously registered order is still scanned and linked to a kit.
    const v = await staff.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    const kit = await linkTestKit(t, staff.c, v.body.collectionSessionId);
    expect(kit.kitId).toMatch(/^TRC-SA-\d{5}$/);

    // The administrator's view shows it closed; closing again is a no-op without a second audit row.
    expect((await setState('closed')).body.state).toBe('closed');
    expect((await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'settings.customer_registration_changed'`)).rows[0]!.n).toBe(1);

    // Reopening: a returning customer and a brand-new customer register again (tracking ID, QR, confirmation e-mail).
    const reopened = await setState('open', 'Reopened after synthetic test');
    expect(reopened.body).toMatchObject({ state: 'open', customersCanRegister: true });
    expect((await t.db.query(`SELECT metadata->>'to' AS to FROM audit_logs WHERE action = 'settings.customer_registration_changed' ORDER BY occurred_at, id`)).rows.map((r) => r.to)).toEqual(['closed', 'open']);
    for (const c of [cust, other]) {
      const again = await register(c.c, { relationship: 'self', patient: { firstName: 'Omar', lastName: 'Saleh', dateOfBirth: '1990-05-14', gender: 'male' }, contact: { fullName: 'Omar Saleh', phone: '0551234567' } });
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      expect(again.body.registration.trackingId).toMatch(/^TRC-SA-(0[1-9]|1[0-2])\/\d{2}-\d{5}$/);
      expect(decodeQrPng((await getBinary(t, c.c, `/me/registrations/${again.body.registration.id}/qr.png`)).body)).toMatch(/#c1_/);
      const mail = await t.waitForMail(c.email, 'registration_confirmation');
      expect(JSON.stringify(mail.data)).toContain(again.body.registration.trackingId);
    }
  });

  it('a missing setting row fails safe (closed)', async () => {
    const cust = await t.customer();
    await t.db.query(`DELETE FROM platform_settings WHERE key = 'customer_registration'`);
    try {
      expect((await cust.c.get('/me/registration-form?locale=en')).body.error.code).toBe('REGISTRATION_CLOSED');
      expect((await superAdmin.c.get(ROUTE)).body.state).toBe('closed');
    } finally {
      await t.db.query(`INSERT INTO platform_settings (key, value) VALUES ('customer_registration', 'open')`);
    }
    expect((await cust.c.get('/me/registration-form?locale=en')).status).toBe(200);
  });

  it('the database accepts only open or closed', async () => {
    await expect(t.db.query(`UPDATE platform_settings SET value = 'maybe' WHERE key = 'customer_registration'`)).rejects.toThrow(/check constraint/);
  });
});

describe('production: the switch never bypasses the approved-consent safeguard (root cause of "Registration is not open yet")', () => {
  it('open + no approved consent texts = still blocked (CONSENT_NOT_CONFIGURED); with approved texts EN+AR registration succeeds', async () => {
    const prodDeps = { ...t.deps, config: { ...t.config, env: 'production' as const } };
    const prodApp = createApp(prodDeps);
    // The test database holds provisional texts only, exactly like production's empty consent table for this check.
    const r0 = await registrationReadiness(prodDeps);
    expect(r0).toMatchObject({ environment: 'production', acceptedConsentStatus: 'approved', consents: { ready: false, en: 0, ar: 0 } });
    expect(r0.blockers).toContain('consent_documents');
    expect(r0.collectionBlockers).toEqual(['collection_instructions']); // production ignores the provisional instructions
    const adminView = createApp(prodDeps);
    const sa = new TestClient(adminView, '198.51.100.241');
    sa.cookie = superAdmin.c.cookie; sa.csrf = superAdmin.c.csrf;
    const v0 = await sa.get(ROUTE);
    expect(v0.status).toBe(200);
    expect(v0.body).toMatchObject({ state: 'open', ready: false, customersCanRegister: false, readiness: { consents: { approvedEn: 0, approvedAr: 0 } } });

    // A customer of the production-mode app (same database; sessions are shared through the cookie).
    const cust = await t.customer();
    const pc = new TestClient(prodApp, '198.51.100.240');
    pc.cookie = cust.c.cookie; pc.csrf = cust.c.csrf;
    const blocked = await pc.get('/me/registration-form?locale=en');
    expect(blocked.status).toBe(503);
    expect(blocked.body.error.code).toBe('CONSENT_NOT_CONFIGURED');

    // Owner-approved texts (here: SYNTHETIC test texts, never legal wording) for all 4 types in English and Arabic.
    // Published through the real publish-consent path (validate -> plan -> publish, with an approval reference).
    const documents = CONSENT_TYPES.flatMap((type) => (['en', 'ar'] as const).map((locale) => ({ type, locale,
      title: locale === 'en' ? `Synthetic ${type}` : `اختبار ${type}`, body: locale === 'en' ? `SYNTHETIC TEST TEXT ${type}. Not legal wording.` : `نص اختبار اصطناعي ${type}.` })));
    const release = validateRelease({ version: '9.0', effectiveFrom: new Date().toISOString(), approvalReference: 'SYNTHETIC-REF-0099', documents }, { baseDir: '.', target: 'development' });
    await publishRelease(t.db, await planRelease(t.db, release, { publisherEmail: superAdmin.email, target: 'development' }));
    const r1 = await registrationReadiness(prodDeps);
    expect(r1).toMatchObject({ consents: { ready: true, en: 4, ar: 4, approvedEn: 4, approvedAr: 4, missing: [] }, blockers: [] });
    expect((await sa.get(ROUTE)).body).toMatchObject({ ready: true, customersCanRegister: true });
    const ar = await pc.get('/me/registration-form?locale=ar');
    expect(ar.status, JSON.stringify(ar.body)).toBe(200);
    expect(ar.body.consents.every((d: { provisional: boolean }) => !d.provisional)).toBe(true);
    const ok = await register(pc, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.registration.trackingId).toMatch(/^TRC-SA-(0[1-9]|1[0-2])\/\d{2}-\d{5}$/);
    expect(decodeQrPng((await getBinary(t, pc, `/me/registrations/${ok.body.registration.id}/qr.png`)).body)).toMatch(/#c2_/); // production QR generation
  });
});
