import { randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import { ensurePartnerRef } from './helpers/kits.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GEO_VERSION, SA_REGIONS } from '../src/content/geo/sa-geo.ts';
import { normaliseResidence } from '../src/modules/consents/pack.ts';
import { receivedKits } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Milestone 4 correction: the Part C questionnaire (section 1 + current residential location, optional Q1–Q10) is
// part of the order wizard and REQUIRED by the server at order creation. Synthetic data only.
let DEV_LAB = ''; // K1: every dispatch names its destination laboratory
let t: TestEnv;
let ruh: string;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  DEV_LAB = await t.devLabId();
  t.config.consentPack = true;
  ruh = (await t.db.query<{ id: string }>(`SELECT id FROM collection_branches WHERE code = 'DEV-RUH-01'`)).rows[0]!.id;
  admin = await t.mfaStaff(['admin']);
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, ruh);
}, 120_000);
afterAll(async () => t.close());

const ADULT = { relationship: 'self', patient: { firstName: 'Noura', lastName: 'Al-Qahtani', dateOfBirth: yearsAgo(30, 40), gender: 'female' }, contact: { fullName: 'Noura Al-Qahtani', phone: '0551234567' } };
const SAMPLE = { postalCode: '12286', hairTreatments4w: { answer: 'no' }, hairProducts48h: 'no' };
const RES = { country: 'SA', regionId: 'SA-01', cityId: 'SA-01-riyadh', district: 'Al Olaya' };
const q = (over: Record<string, unknown> = {}) => ({ questionnaire: { sample: SAMPLE, residence: RES, lifestyle: null, ...over } });

async function order(overrides: Record<string, unknown> = {}) {
  const cust = await t.customer();
  const res = await register(cust.c, { ...ADULT, ...q(), ...overrides });
  return { ...cust, res, reg: res.body.registration as { id: string; trackingId: string; customerId: string } };
}

describe('the required questionnaire cannot be bypassed', () => {
  it('an order without the questionnaire is refused and nothing is stored (no order, no consent, no email)', async () => {
    const cust = await t.customer();
    const res = await register(cust.c, { ...ADULT, questionnaire: undefined });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('QUESTIONNAIRE_REQUIRED');
    expect((await t.db.query('SELECT 1 FROM registrations WHERE account_user_id = $1', [cust.userId])).rowCount).toBe(0);
    expect((await t.db.query(`SELECT 1 FROM email_outbox WHERE user_id = $1 AND kind = 'registration_confirmation'`, [cust.userId])).rowCount).toBe(0);
  });

  it.each([
    ['missing hair-treatment kinds', { sample: { ...SAMPLE, hairTreatments4w: { answer: 'yes', kinds: [] } } }],
    ['Saudi postal code entered but not 5 digits', { sample: { ...SAMPLE, postalCode: '1228' } }],
    ['unknown country', { residence: { ...RES, country: 'XX' } }],
    ['unknown region', { residence: { ...RES, regionId: 'SA-13' } }],
    ['city of another region', { residence: { ...RES, regionId: 'SA-02' } }],
    ['Saudi city missing', { residence: { country: 'SA', regionId: 'SA-01', cityId: null, cityText: null } }],
    ['foreign city missing', { residence: { country: 'AE', cityText: '' } }],
    ['foreign postal code malformed', { residence: { country: 'AE', cityText: 'Dubai' }, sample: { ...SAMPLE, postalCode: '##' } }],
  ])('refuses %s (422, no order)', async (_name, over) => {
    const o = await order(q(over));
    expect(o.res.status, JSON.stringify(o.res.body)).toBe(422);
    expect((await t.db.query('SELECT 1 FROM registrations WHERE account_user_id = $1', [o.userId])).rowCount).toBe(0);
  });

  it('the home postal code is optional (7 Dec 2026): an order without one is accepted and section 1 is complete', async () => {
    const o = await order(q({ sample: { ...SAMPLE, postalCode: '' } }));
    expect(o.res.status, JSON.stringify(o.res.body)).toBe(201);
    const view = (await o.c.get(`/me/registrations/${o.reg.id}/questionnaire`)).body;
    expect(view.answers.sample.answers.postalCode).toBe('');
    expect(view.checks.sampleQuestionnaire).toBe('complete');
  });

  it('stores the order-specific snapshot: sample, residence (with dataset version) and lifestyle; skipped lifestyle = no row', async () => {
    const a = await order(q({ lifestyle: { Q1: 'riyadh', Q10: null } }));
    expect(a.res.status).toBe(201);
    const view = (await a.c.get(`/me/registrations/${a.reg.id}/questionnaire`)).body;
    expect(view.answers.residence.answers).toEqual({ country: 'SA', regionId: 'SA-01', regionText: null, cityId: 'SA-01-riyadh', cityText: null, district: 'Al Olaya', geoVersion: GEO_VERSION });
    expect(view.answers.sample.answers.postalCode).toBe('12286');
    expect(view.answers.lifestyle.answers.Q1).toBe('riyadh');
    expect(view.checks.sampleQuestionnaire).toBe('complete');
    const b = await order();
    expect(b.res.status).toBe(201);
    expect((await t.db.query(`SELECT section FROM questionnaire_answers WHERE registration_id = $1 ORDER BY section`, [b.reg.id])).rows.map((r) => r.section)).toEqual(['residence', 'sample']);
    // Encrypted at rest: no plaintext answers in the table.
    const raw = JSON.stringify((await t.db.query('SELECT answers_enc FROM questionnaire_answers WHERE registration_id = $1', [a.reg.id])).rows);
    expect(raw).not.toMatch(/Olaya|12286|riyadh/i);
  });

  it('accepts "Other city" in a Saudi region and a foreign residence with optional region and postal code', async () => {
    const other = await order(q({ residence: { country: 'SA', regionId: 'SA-01', cityId: null, cityText: 'Al-Muzahmiyah' } }));
    expect(other.res.status).toBe(201);
    const foreign = await order(q({ residence: { country: 'ae', regionText: 'Dubai', cityText: 'Dubai' }, sample: { ...SAMPLE, postalCode: '' } }));
    expect(foreign.res.status, JSON.stringify(foreign.res.body)).toBe(201);
    const r = (await foreign.c.get(`/me/registrations/${foreign.reg.id}/questionnaire`)).body.answers.residence.answers;
    expect(r).toMatchObject({ country: 'AE', regionId: null, regionText: 'Dubai', cityText: 'Dubai' });
  });
});

describe('Saudi geographic directory', () => {
  it('has the 13 regions (ISO 3166-2:SA) with unique stable ids, each city valid only in its own region', () => {
    expect(SA_REGIONS.map((r) => r.id)).toEqual(['SA-01', 'SA-02', 'SA-03', 'SA-04', 'SA-05', 'SA-06', 'SA-07', 'SA-08', 'SA-09', 'SA-10', 'SA-11', 'SA-12', 'SA-14']);
    const ids = SA_REGIONS.flatMap((r) => r.cities.map((c) => c.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const region of SA_REGIONS) {
      expect(region.ar).toMatch(/[؀-ۿ]/);
      for (const city of region.cities) {
        expect(normaliseResidence({ country: 'SA', regionId: region.id, cityId: city.id }).cityId).toBe(city.id);
        const wrong = SA_REGIONS.find((x) => x.id !== region.id)!;
        expect(() => normaliseResidence({ country: 'SA', regionId: wrong.id, cityId: city.id })).toThrow();
      }
    }
  });
});

describe('48-hour hair-product rule: order allowed, collection blocked, authorised reassessment only', () => {
  it('blocks collection until staff record a reassessment; history is kept; staff never see answers', async () => {
    const o = await order(q({ sample: { ...SAMPLE, hairProducts48h: 'yes' } }));
    expect(o.res.status).toBe(201); // the order itself is allowed
    const [kit] = await receivedKits(t, admin.c, staff.c, ruh, 1);
    const png = await getBinary(t, o.c, `/me/registrations/${o.reg.id}/qr.png`);
    const v = (await staff.c.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: ruh })).body;
    const sid = v.collectionSessionId as string;
    await staff.c.post(`/staff/collection-sessions/${sid}/kit`, { code: kit!.qr });
    await staff.c.post(`/staff/collection-sessions/${sid}/identity/dev`, { outcome: 'verified' });
    const view = (await staff.c.get(`/staff/collection-sessions/${sid}/order`)).body.order;
    expect(view.collection.blockedReasons).toContain('HAIR_PRODUCTS_48H');
    expect(view.indicators.residenceSection).toBe('completed');
    expect(JSON.stringify(view)).not.toMatch(/Olaya|SA-01|12286|"yes"|riyadh/i);
    const fresh = (await staff.c.get(`/staff/collection-sessions/${sid}`)).body;
    const collect = () => staff.c.post(`/staff/collection-sessions/${sid}/collect`, { instructionsId: fresh.collectionInstructions.id, checklist: fresh.collectionInstructions.checklist.map((i: { id: string }) => i.id), collectionArea: 'back_of_head' });
    expect((await collect()).body.error.code).toBe('HAIR_PRODUCTS_48H');
    // Must be an explicit confirmation.
    expect((await staff.c.post(`/staff/collection-sessions/${sid}/hair-products-reassessment`, {})).status).toBe(422);
    const re = await staff.c.post(`/staff/collection-sessions/${sid}/hair-products-reassessment`, { customerConfirmsNoProducts48h: true });
    expect(re.body).toEqual({ reassessed: true });
    expect((await staff.c.post(`/staff/collection-sessions/${sid}/hair-products-reassessment`, { customerConfirmsNoProducts48h: true })).body.error.code).toBe('NO_REASSESSMENT_NEEDED');
    const rows = (await t.db.query(`SELECT answered_by_role, blocks_collection FROM questionnaire_answers WHERE registration_id = $1 AND section = 'sample' ORDER BY id`, [o.reg.id])).rows;
    expect(rows).toEqual([{ answered_by_role: 'customer', blocks_collection: true }, { answered_by_role: 'collection_staff', blocks_collection: false }]);
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'questionnaire.hair_products_reassessed' AND target_id = $1`, [o.reg.id])).rowCount).toBe(1);
    await ensurePartnerRef(staff.c, sid);
    expect((await collect()).status).toBe(200);
  });

  it('another branch’s staff cannot reassess', async () => {
    const o = await order(q({ sample: { ...SAMPLE, hairProducts48h: 'yes' } }));
    const png = await getBinary(t, o.c, `/me/registrations/${o.reg.id}/qr.png`);
    const sid = (await staff.c.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: ruh })).body.collectionSessionId;
    const other = await t.staff(['collection_staff']);
    await assignBranch(t, other.userId, ruh);
    expect((await other.c.post(`/staff/collection-sessions/${sid}/hair-products-reassessment`, { customerConfirmsNoProducts48h: true })).status).toBe(404);
  });
});

describe('who sees the residence', () => {
  it('laboratory: country, region, city; district restricted. Admin: full record with district', async () => {
    const o = await order(q({ lifestyle: { Q2: 'bottled' } }));
    const [kit] = await receivedKits(t, admin.c, staff.c, ruh, 1);
    const png = await getBinary(t, o.c, `/me/registrations/${o.reg.id}/qr.png`);
    const sid = (await staff.c.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: ruh })).body.collectionSessionId;
    await staff.c.post(`/staff/collection-sessions/${sid}/kit`, { code: kit!.qr });
    await staff.c.post(`/staff/collection-sessions/${sid}/identity/dev`, { outcome: 'verified' });
    const v = (await staff.c.get(`/staff/collection-sessions/${sid}`)).body;
    await ensurePartnerRef(staff.c, sid);
    const done = await staff.c.post(`/staff/collection-sessions/${sid}/collect`, { instructionsId: v.collectionInstructions.id, checklist: v.collectionInstructions.checklist.map((i: { id: string }) => i.id), collectionArea: 'back_of_head' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    for (const [action, expectedStatus] of [['package', 'collected'], ['ready_for_dispatch', 'packaged']] as const) {
      expect((await staff.c.post('/staff/samples/action', { code: kit!.qr, action, expectedStatus, idempotencyKey: randomUUID(), ...(action === 'ready_for_dispatch' ? { condition: 'intact' } : {}) })).status).toBe(200);
    }
    await toLab(t, staff.c, kit!.qr, { courier: 'DHL', laboratoryId: DEV_LAB, shipmentTrackingNumber: 'DHL-R-1' });
    const lab = await t.labOperator();
    const scan = (await lab.c.post('/lab/samples/scan', { code: kit!.qr })).body.sample;
    const R = Object.fromEntries(scan.questionnaire.residence.items.map((i: { key: string }) => [i.key, i]));
    expect(R.residence_country).toMatchObject({ answer: { en: 'Saudi Arabia' }, state: 'answered' });
    expect(R.residence_region).toMatchObject({ answer: { en: 'Riyadh', ar: 'الرياض' }, state: 'answered' });
    expect(R.residence_city.answer.en).toBe('Riyadh');
    expect(R.residence_district).toMatchObject({ answer: null, state: 'restricted' });
    expect(JSON.stringify(scan)).not.toMatch(/Olaya/i);

    const adm = (await admin.c.get(`/admin/registrations/${o.reg.id}/consent-pack`)).body;
    expect(adm.residence).toMatchObject({ country: { code: 'SA' }, region: { en: 'Riyadh' }, city: { en: 'Riyadh' }, district: 'Al Olaya', geoVersion: GEO_VERSION });
  });

  it('a later order of the same person can reuse the saved residence; only the owner can read it', async () => {
    const a = await order();
    const people = (await a.c.get('/me/patients')).body.items;
    const last = (await a.c.get(`/me/patients/${people[0].id}/last-residence`)).body;
    expect(last).toMatchObject({ residence: { country: 'SA', regionId: 'SA-01', cityId: 'SA-01-riyadh', district: 'Al Olaya' }, postalCode: '12286' });
    const stranger = await t.customer();
    expect((await stranger.c.get(`/me/patients/${people[0].id}/last-residence`)).body).toEqual({ residence: null, postalCode: null });
  });
});

describe('unfinished order drafts', () => {
  it('are encrypted per user, private, and removed when the order is placed', async () => {
    const cust = await t.customer();
    const data = { v: 1, step: 'questionnaire', q: { residence: RES } };
    expect((await cust.c.put('/me/order-draft', { data })).body).toEqual({ saved: true });
    expect((await cust.c.get('/me/order-draft')).body.draft.data).toEqual(data);
    const raw = JSON.stringify((await t.db.query('SELECT data_enc FROM order_drafts WHERE user_id = $1', [cust.userId])).rows);
    expect(raw).not.toMatch(/Olaya|questionnaire/);
    const other = await t.customer();
    expect((await other.c.get('/me/order-draft')).body.draft).toBeNull();
    expect((await cust.c.put('/me/order-draft', { data: { big: 'x'.repeat(120_000) } })).status).toBe(413);
    expect((await register(cust.c, { ...ADULT, ...q() })).status).toBe(201);
    expect((await cust.c.get('/me/order-draft')).body.draft).toBeNull();
    expect((await cust.c.request('DELETE', '/me/order-draft')).body).toEqual({ deleted: true });
  });
});
