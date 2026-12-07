import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensurePartnerRef } from './helpers/kits.ts';
import { renderTemplate } from '../src/modules/mail/templates.ts';
import { receivedKits } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Phase 9 Package 2C: customer orders (collection method, saved people, confirmation email) and partner kit
// linking with read-only consent/questionnaire visibility. Synthetic data only.
let t: TestEnv;
let branch: Record<string, string>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staffRuh: Awaited<ReturnType<TestEnv['staff']>>;
let staffJed: Awaited<ReturnType<TestEnv['staff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  admin = await t.mfaStaff(['admin']);
  staffRuh = await t.staff(['collection_staff']);
  await assignBranch(t, staffRuh.userId, branch['DEV-RUH-01']!);
  staffJed = await t.staff(['collection_staff']);
  await assignBranch(t, staffJed.userId, branch['DEV-JED-01']!);
}, 120_000);
afterAll(async () => t.close());

const SAMPLE = { postalCode: '12286', hairTreatments4w: { answer: 'no' }, hairProducts48h: 'no' };
const ADULT = { relationship: 'self', patient: { firstName: 'Fatimah', lastName: 'Al-Harbi', dateOfBirth: yearsAgo(30), gender: 'female' } };

async function packOrder(overrides: Record<string, unknown> = {}) {
  t.config.consentPack = true;
  const cust = await t.customer();
  const res = await register(cust.c, overrides);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { ...cust, registration: res.body.registration as { id: string; trackingId: string; customerId: string } };
}
async function session(staff: TestClient, cust: TestClient, regId: string, branchCode = 'DEV-RUH-01') {
  const png = await getBinary(t, cust, `/me/registrations/${regId}/qr.png`);
  const v = (await staff.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: branch[branchCode] })).body;
  expect(v.qrValid, JSON.stringify(v)).toBe(true);
  return (await staff.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
}
const collect = async (staff: TestClient, v: { collectionSessionId: string; collectionInstructions: { id: string; checklist: { id: string }[] } }) => {
  // Milestone 4: the guardian is verified at collection (staff blind match) and the area of collection is recorded.
  await staff.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/check`, { subject: 'guardian', documentType: 'national_id', photoMatches: true, fullName: 'Fatimah Al-Harbi', relationshipConfirmed: true });
  await ensurePartnerRef(staff, v.collectionSessionId);
  return staff.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, { instructionsId: v.collectionInstructions.id, checklist: v.collectionInstructions.checklist.map((i) => i.id), collectionArea: 'back_of_head' });
};

describe('customer orders', () => {
  it('records the collection method; enforces the approved home-visit and home-kit rules', async () => {
    t.config.consentPack = false;
    const cu = await t.customer();
    const def = await register(cu.c, ADULT);
    expect(def.status).toBe(201);
    expect(def.body.registration).toMatchObject({ collectionMethod: 'wareed_branch', homeKitHandover: null, orderId: def.body.registration.trackingId, kitId: null });
    expect(def.body.registration.customerId).toMatch(/^CUS-SA-\d{5}$/);
    const kit = await register(cu.c, { ...ADULT, collectionMethod: 'home_kit', homeKitHandover: 'aramex' });
    expect(kit.body.registration).toMatchObject({ collectionMethod: 'home_kit', homeKitHandover: 'aramex' });
    expect((await register(cu.c, { ...ADULT, collectionMethod: 'home_kit' })).body.error.code).toBe('VALIDATION_FAILED'); // hand-over required
    expect((await register(cu.c, { ...ADULT, homeKitHandover: 'dhl' })).body.error.code).toBe('VALIDATION_FAILED'); // only for home kits
    expect((await register(cu.c, { collectionMethod: 'home_kit', homeKitHandover: 'dhl' })).body.error.code).toBe('HOME_KIT_NOT_FOR_MINORS'); // default: a 7-year-old
    const home = await register(cu.c, { collectionMethod: 'wareed_home' });
    expect(home.body.registration.collectionMethod).toBe('wareed_home');
    // 7 Dec 2026: a home visit needs the home location (device pin or Google/Apple Maps link); other methods refuse one.
    expect((await register(cu.c, { collectionMethod: 'wareed_home', homeLocation: null })).body.error.code).toBe('HOME_LOCATION_REQUIRED');
    expect((await register(cu.c, { collectionMethod: 'wareed_home', homeLocation: { directions: 'Near the mosque' } })).body.error.code).toBe('HOME_LOCATION_REQUIRED');
    expect((await register(cu.c, { collectionMethod: 'wareed_home', homeLocation: { mapUrl: 'https://evil.example/maps/x' } })).body.error.code).toBe('HOME_LOCATION_LINK_INVALID');
    expect((await register(cu.c, { collectionMethod: 'wareed_home', homeLocation: { mapUrl: 'http://maps.app.goo.gl/abc' } })).body.error.code).toBe('HOME_LOCATION_LINK_INVALID');
    expect((await register(cu.c, { ...ADULT, homeLocation: { mapUrl: 'https://maps.app.goo.gl/abc' } })).body.error.code).toBe('VALIDATION_FAILED');
    const linkOnly = await register(cu.c, { collectionMethod: 'wareed_home', homeLocation: { mapUrl: 'https://maps.app.goo.gl/AbCdEf123', directions: 'Building 4, second floor' } });
    expect(linkOnly.status, JSON.stringify(linkOnly.body)).toBe(201);
    const enc = (await t.db.query<{ source: string; location_enc: string }>('SELECT source, location_enc FROM home_visit_locations WHERE registration_id = $1', [home.body.registration.id])).rows[0]!;
    expect(enc.source).toBe('device');
    expect(enc.location_enc).not.toMatch(/24\.71|46\.67|Synthetic/); // encrypted at rest
    expect((await t.db.query('SELECT source FROM home_visit_locations WHERE registration_id = $1', [linkOnly.body.registration.id])).rows[0]).toEqual({ source: 'map_link' });
    t.config.registrationPhase9 = true; // pilot: optional mobile, but a home visit still needs one
    try {
      const noPhone = await register(cu.c, { ...ADULT, contact: { fullName: 'Fatimah Al-Harbi', phone: null }, collectionMethod: 'wareed_home' });
      expect(noPhone.body.error.code).toBe('MOBILE_REQUIRED_FOR_HOME');
    } finally { t.config.registrationPhase9 = false; }
    // Multiple orders, newest first, current orders tracked.
    const list = (await cu.c.get('/me/registrations')).body.items;
    expect(list.length).toBe(4);
    expect(list.every((o: { orderId: string; customerId: string }) => /^TRC-SA-/.test(o.orderId) && o.customerId === def.body.registration.customerId)).toBe(true);
  });

  it('branch only where the customer goes to one (7 Dec 2026): home visit and courier home kit need none; switching restores the requirement', async () => {
    t.config.consentPack = false;
    const cu = await t.customer();
    const regBranch = async (id: string) => (await t.db.query<{ branch_id: string | null }>('SELECT branch_id FROM registrations WHERE id = $1', [id])).rows[0]!.branch_id;
    // Wareed home visit: no branch needed (omitted, null, or a stale one ignored), location and mobile still required.
    const h1 = await register(cu.c, { collectionMethod: 'wareed_home', branchId: undefined });
    expect(h1.status, JSON.stringify(h1.body)).toBe(201);
    expect(await regBranch(h1.body.registration.id)).toBeNull();
    expect(h1.body.registration.trackingId).toMatch(/^TRC-SA-/);
    const h2 = await register(cu.c, { collectionMethod: 'wareed_home', branchId: null });
    expect(h2.status).toBe(201);
    expect((await register(cu.c, { collectionMethod: 'wareed_home', branchId: null, homeLocation: null })).body.error.code).toBe('HOME_LOCATION_REQUIRED');
    // Switching back to a branch collection restores the requirement.
    const noBranch = await register(cu.c, { ...ADULT, collectionMethod: 'wareed_branch', branchId: null });
    expect(noBranch.body.error).toMatchObject({ code: 'VALIDATION_FAILED', details: { fields: [{ path: 'branchId', code: 'required' }] } });
    expect((await register(cu.c, { ...ADULT, branchId: undefined })).body.error.code).toBe('VALIDATION_FAILED'); // default method = branch
    expect((await register(cu.c, { ...ADULT, branchId: '00000000-0000-4000-8000-000000000000' })).body.error.code).toBe('INVALID_BRANCH');
    // Home kit: a branch only for the Wareed drop-off hand-over; none for DHL/Aramex (courier from home).
    expect((await register(cu.c, { ...ADULT, collectionMethod: 'home_kit', homeKitHandover: 'wareed_dropoff', branchId: null })).body.error.code).toBe('VALIDATION_FAILED');
    const drop = await register(cu.c, { ...ADULT, collectionMethod: 'home_kit', homeKitHandover: 'wareed_dropoff' });
    expect(drop.status).toBe(201);
    expect(await regBranch(drop.body.registration.id)).not.toBeNull();
    const courier = await register(cu.c, { ...ADULT, collectionMethod: 'home_kit', homeKitHandover: 'dhl', branchId: null });
    expect(courier.status).toBe(201);
    expect(await regBranch(courier.body.registration.id)).toBeNull();
    // The database enforces the same rule: only a home visit or a courier home kit may lack a branch.
    await expect(t.db.query(`UPDATE registrations SET branch_id = NULL WHERE id = $1`, [drop.body.registration.id])).rejects.toThrow(/registrations_branch_required/);
    // Customer views: no branch for the home visit; the location stays private (never in the customer's order view).
    const view = (await cu.c.get(`/me/registrations/${h1.body.registration.id}`)).body.registration;
    expect(view.branch).toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/24\.71|46\.67|Synthetic test location|latitude/);
    expect((await cu.c.get('/me/registrations')).body.items.find((x: { id: string }) => x.id === h1.body.registration.id).branch).toBeNull();
  });

  it('lists the people registered on this account (own only) for picking the patient', async () => {
    t.config.consentPack = false;
    const a = await t.customer();
    await register(a.c);
    await register(a.c, ADULT);
    const people = (await a.c.get('/me/patients')).body.items;
    expect(people.map((p: { relationship: string; firstName: string }) => [p.relationship, p.firstName])).toEqual([['self', 'Fatimah'], ['child', 'Layla']]);
    const b = await t.customer();
    expect((await b.c.get('/me/patients')).body.items).toEqual([]);
  });

  it('sends one branded order confirmation with Customer ID, Order ID, date, status and a Track link; nothing confidential', async () => {
    const { email, registration, c } = await packOrder();
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'lifestyle', answers: { Q10: 'kidney' } });
    await t.settleMail();
    const mails = t.mailer.sent.filter((m) => m.to === email && m.template === 'registration_confirmation');
    expect(mails).toHaveLength(1); // dedupe key: one per order
    const d = mails[0]!.data;
    expect(d).toMatchObject({ trackingId: registration.trackingId, customerId: registration.customerId, orderStatus: 'Awaiting sample collection', collectionMethod: 'At a Wareed branch' });
    expect(d.orderDate).toMatch(/\d{4}/);
    expect(d.link).toContain(`?id=${registration.id}`);
    const html = renderTemplate('registration_confirmation', 'en', d).html;
    expect(html).toContain('traced-mena-logo.png');
    expect(html).toContain('Track my order');
    expect(html).toContain(registration.customerId);
    expect(JSON.stringify(d) + html).not.toMatch(/kidney|12286|postal|"C1"|"O1"|consent/i); // quoted: a random UUID can contain "c1"
    const ar = renderTemplate('registration_confirmation', 'ar', { ...d, orderStatus: 'بانتظار جمع العينة' });
    expect(ar.html).toContain('رقم العميل');
    expect(ar.html).toContain('تتبّع طلبي');
  });
});

describe('partner kit linking', () => {
  it('links a received kit at the right branch; consent/questionnaire status is read-only; the kit is consumed at collection', async () => {
    const { c, registration } = await packOrder();
    const [kit, other] = await receivedKits(t, admin.c, staffRuh.c, branch['DEV-RUH-01']!, 2);
    const v = await session(staffRuh.c, c, registration.id);
    expect(v.orderChecks.problems).toEqual(['KIT_NOT_LINKED']); // questionnaire answered in the order wizard
    expect(v.orderChecks.paymentEligible).toBe(true);

    // Read-only order view (Milestone 4 final rule): identifiers and completion INDICATORS only, never choices or answers.
    let o = (await staffRuh.c.get(`/staff/collection-sessions/${v.collectionSessionId}/order`)).body.order;
    expect(o).toMatchObject({ identifiers: { orderId: registration.trackingId, customerId: registration.customerId, kitId: null }, collectionMethod: 'wareed_branch',
      indicators: { mandatoryConsent: { status: 'completed', given: 4, total: 4 }, requiredQuestionnaire: 'completed', residenceSection: 'completed', optionalQuestionnaire: 'skipped', guardianAuthorization: 'completed' } });
    expect(JSON.stringify(o)).not.toMatch(/Layla|Al-Harbi|"O1"|mother|childAgreement/);
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'sample', answers: SAMPLE });
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'lifestyle', answers: { Q10: 'kidney' } });
    o = (await staffRuh.c.get(`/staff/collection-sessions/${v.collectionSessionId}/order`)).body.order;
    expect(o.indicators).toMatchObject({ requiredQuestionnaire: 'completed', optionalQuestionnaire: 'partial' });
    expect(JSON.stringify(o)).not.toMatch(/kidney|12286/); // no answers reach partner staff
    // Partner staff can never sign or change consent.
    expect((await staffRuh.c.post(`/me/registrations/${registration.id}/consent/changes`, { item: 'O1', value: true })).status).toBe(403);
    expect((await staffRuh.c.post(`/admin/registrations/${registration.id}/consent-pack/changes`, { item: 'O1', value: true, channel: 'dpo', reason: 'not allowed here' })).status).toBe(403);

    // Kit not received yet / another branch / unknown look the same or are refused.
    const [jedKit] = await receivedKits(t, admin.c, staffJed.c, branch['DEV-JED-01']!, 1);
    const link = (code: string, extra: Record<string, unknown> = {}) => staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/kit`, { code, ...extra });
    expect((await link(jedKit!.qr)).body.error.code).toBe('KIT_NOT_RECOGNISED');
    expect((await link('TRC-SA-99999')).body.error.code).toBe('KIT_NOT_RECOGNISED');
    const ok = (await link(kit!.qr)).body;
    expect(ok).toMatchObject({ kitId: kit!.kitId, orderId: registration.trackingId, unchanged: false });
    expect((await link(kit!.kitId)).body.unchanged).toBe(true); // repeat scan (typed Kit ID): no change
    expect((await link(other!.qr)).body.error.code).toBe('ORDER_HAS_KIT');
    expect((await link(other!.qr, { replaceReason: 'label torn, used a new kit' })).body).toMatchObject({ kitId: other!.kitId, replacedKitId: kit!.kitId });
    expect((await t.db.query('SELECT status FROM kits WHERE id = $1', [kit!.id])).rows[0].status).toBe('received'); // back in stock

    // Partner ID + lookup by kit identifies the order.
    expect((await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/partner-ref`, { externalRef: 'WRD-778899' })).status).toBe(200);
    const look = (await staffRuh.c.post('/staff/kits/lookup', { code: other!.qr })).body;
    expect(look).toMatchObject({ kit: { kitId: other!.kitId, status: 'assigned' }, order: { identifiers: { orderId: registration.trackingId, customerId: registration.customerId, partnerRef: 'WRD-778899' }, patient: { initials: 'L. A.' } } }); // K1 D4 format
    expect((await staffJed.c.post('/staff/kits/lookup', { code: other!.qr })).body.error.code).toBe('KIT_NOT_RECOGNISED'); // cross-branch

    // Collect: kit goes with the sample and is consumed; never reusable.
    const v2 = (await staffRuh.c.get(`/staff/collection-sessions/${v.collectionSessionId}`)).body;
    expect(v2.orderChecks).toMatchObject({ kitLinked: true, problems: [] });
    expect((await collect(staffRuh.c, v2)).status).toBe(200);
    const k = (await t.db.query('SELECT k.status, s.id FROM kits k JOIN samples s ON s.kit_ref = k.id WHERE k.id = $1', [other!.id])).rows[0];
    expect(k.status).toBe('consumed');
    expect((await c.get(`/me/registrations/${registration.id}`)).body.registration.kitId).toBe(other!.kitId);
    await expect(t.db.query(`UPDATE kits SET status = 'received' WHERE id = $1`, [other!.id])).rejects.toThrow(/cannot be reused/);
    const second = await packOrder();
    const v3 = await session(staffRuh.c, second.c, second.registration.id);
    expect((await staffRuh.c.post(`/staff/collection-sessions/${v3.collectionSessionId}/kit`, { code: other!.qr })).body.error.code).toBe('KIT_CONSUMED');
    const audits = (await t.db.query(`SELECT action FROM audit_logs WHERE target_id = $1 AND action LIKE 'kit.%' ORDER BY id`, [registration.id])).rows.map((r) => r.action);
    expect(audits).toEqual(['kit.linked', 'kit.relinked', 'kit.looked_up']);
  });

  it('collection is refused without a linked kit; a withdrawn consent blocks payment eligibility', async () => {
    const { c, registration } = await packOrder();
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'sample', answers: SAMPLE });
    const v = await session(staffRuh.c, c, registration.id);
    expect((await collect(staffRuh.c, v)).body.error.code).toBe('KIT_NOT_LINKED');
    await c.post(`/me/registrations/${registration.id}/consent/changes`, { item: 'C2', value: false, confirm: true });
    const o = (await staffRuh.c.get(`/staff/collection-sessions/${v.collectionSessionId}/order`)).body.order;
    expect(o.indicators.mandatoryConsent).toMatchObject({ status: 'withdrawn', given: 3 });
    expect(o.payment.eligible).toBe(false);
    expect(o.collection).toMatchObject({ eligible: false });
    expect(o.collection.blockedReasons).toContain('CONSENT_WITHDRAWN');
  });

  it('recollection keeps the consumed kit with the rejected sample and needs a new kit', async () => {
    const { c, registration } = await packOrder();
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'sample', answers: SAMPLE });
    const [k1, k2] = await receivedKits(t, admin.c, staffRuh.c, branch['DEV-RUH-01']!, 2);
    const v = await session(staffRuh.c, c, registration.id);
    await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/kit`, { code: k1!.qr });
    const done = await collect(staffRuh.c, (await staffRuh.c.get(`/staff/collection-sessions/${v.collectionSessionId}`)).body);
    expect(done.status).toBe(200);
    const sampleId = done.body.collection.sample.id;
    await t.db.query(`UPDATE samples SET status = 'rejected' WHERE id = $1`, [sampleId]);
    await t.db.query(`UPDATE registrations SET status = 'rejected' WHERE id = $1`, [registration.id]);
    const sa = await t.mfaStaff(['super_admin']);
    expect((await sa.c.post(`/admin/registrations/${registration.id}/recollection`, { reason: 'Synthetic: sample damaged in transit' })).status).toBe(200);
    const links = (await t.db.query('SELECT kit_id, released_at IS NOT NULL AS released, release_reason FROM kit_assignments WHERE registration_id = $1 ORDER BY id', [registration.id])).rows;
    expect(links).toEqual([{ kit_id: k1!.id, released: true, release_reason: 'recollection: Synthetic: sample damaged in transit' }]);
    expect((await t.db.query('SELECT kit_ref FROM samples WHERE id = $1', [sampleId])).rows[0].kit_ref).toBe(k1!.id); // history kept
    await t.settleMail();
    const v2 = await session(staffRuh.c, c, registration.id);
    expect(v2.orderChecks.problems).toEqual(['KIT_NOT_LINKED']);
    expect((await staffRuh.c.post(`/staff/collection-sessions/${v2.collectionSessionId}/kit`, { code: k1!.qr })).body.error.code).toBe('KIT_CONSUMED');
    expect((await staffRuh.c.post(`/staff/collection-sessions/${v2.collectionSessionId}/kit`, { code: k2!.qr })).body.kitId).toBe(k2!.kitId);
  });
});
