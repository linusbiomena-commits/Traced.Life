import { randomUUID } from 'node:crypto';
import { labQuestionnaireView } from '../src/modules/operations/lab-view.ts';
import { toLab } from './helpers/mena.ts';
import { ensurePartnerRef } from './helpers/kits.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { receivedKits } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Phase 9 Milestone 4: collection workflows, identity + guardian verification, payment, home visit, home kit, final
// role permissions (staff = indicators only; laboratory = questionnaire, no consent), lab kit-QR alignment, Part D,
// label PDF. Synthetic data only.
let DEV_LAB = ''; // K1: every dispatch names its destination laboratory
let t: TestEnv;
let branch: Record<string, string>;
let lab01: string;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;
let staffJed: Awaited<ReturnType<TestEnv['staff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  DEV_LAB = await t.devLabId();
  t.config.consentPack = true;
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  lab01 = (await t.db.query<{ id: string }>(`SELECT id FROM laboratories WHERE code = 'DEV-LAB-01'`)).rows[0]!.id;
  admin = await t.mfaStaff(['admin']);
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch['DEV-RUH-01']!);
  staffJed = await t.staff(['collection_staff']);
  await assignBranch(t, staffJed.userId, branch['DEV-JED-01']!);
}, 120_000);
afterAll(async () => t.close());

const SAMPLE = { postalCode: '12286', hairTreatments4w: { answer: 'yes', kinds: ['henna'] }, hairProducts48h: 'no' };
const ADULT = { relationship: 'self', patient: { firstName: 'Noura', lastName: 'Al-Qahtani', dateOfBirth: yearsAgo(30, 40), gender: 'female' }, contact: { fullName: 'Noura Al-Qahtani', phone: '0551234567' } };
const PRIVATE = /Layla|Al-Harbi|Fatimah|Noura|Qahtani|@example\.com|0551234567|\+9665|"C1"|"O1"|signature|consent|guardian/i;

async function order(overrides: Record<string, unknown> = {}) {
  const cust = await t.customer();
  const res = await register(cust.c, overrides);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { ...cust, reg: res.body.registration as { id: string; trackingId: string; customerId: string } };
}
async function openSession(s: TestClient, cust: TestClient, regId: string, code = 'DEV-RUH-01') {
  const png = await getBinary(t, cust, `/me/registrations/${regId}/qr.png`);
  const v = (await s.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: branch[code] })).body;
  expect(v.qrValid, JSON.stringify(v)).toBe(true);
  return v as { collectionSessionId: string; collectionInstructions: { id: string; checklist: { id: string }[] } };
}
const collect = async (s: TestClient, v: { collectionSessionId: string; collectionInstructions: { id: string; checklist: { id: string }[] } }, extra: Record<string, unknown> = {}) =>
  (await ensurePartnerRef(s, v.collectionSessionId), s).post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, { instructionsId: v.collectionInstructions.id, checklist: v.collectionInstructions.checklist.map((i) => i.id), ...extra });
const check = (s: TestClient, sid: string, body: Record<string, unknown>) => s.post(`/staff/collection-sessions/${sid}/identity/check`, { documentType: 'national_id', photoMatches: true, ...body });
const patientCheck = (s: TestClient, sid: string, first = 'Layla', last = 'Al-Harbi', dob = yearsAgo(7, 40)) =>
  check(s, sid, { subject: 'patient', documentType: 'birth_certificate', firstName: first, lastName: last, birthYear: Number(dob.slice(0, 4)), birthMonth: Number(dob.slice(5, 7)) });

/** A child pack order ready for collection at DEV-RUH-01: section 1 answered, kit linked, identities verified. */
async function readyChildOrder() {
  const o = await order();
  await o.c.put(`/me/registrations/${o.reg.id}/questionnaire`, { section: 'sample', answers: SAMPLE });
  const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
  const v = await openSession(staff.c, o.c, o.reg.id);
  expect((await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/kit`, { code: kit!.qr })).status).toBe(200);
  return { ...o, kit: kit!, v };
}

describe('final collection-staff permissions: indicators only', () => {
  it('order view and kit scan show identifiers, initials and completion indicators; never choices, answers or signatures', async () => {
    const o = await readyChildOrder();
    await o.c.put(`/me/registrations/${o.reg.id}/questionnaire`, { section: 'lifestyle', answers: { Q10: 'kidney' } });
    const view = (await staff.c.get(`/staff/collection-sessions/${o.v.collectionSessionId}/order`)).body.order;
    // Owner correction (1 Dec 2026): collection staff see all six identifiers when available, plus initials, age and gender.
    expect(view.identifiers).toEqual({ kitId: o.kit.kitId, customerId: o.reg.customerId, orderId: o.reg.trackingId, partnerRef: null, lisId: null });
    expect(view.patient).toMatchObject({ initials: 'L. A.', gender: 'female', age: { years: 7 } });
    expect(view.indicators).toMatchObject({
      mandatoryConsent: { status: 'completed', given: 4, total: 4 }, requiredQuestionnaire: 'completed', optionalQuestionnaire: 'partial',
      guardianAuthorization: 'completed', guardianVerification: 'pending', identityVerification: 'pending', kitAssociation: 'valid',
    });
    expect(view.payment).toMatchObject({ status: 'unpaid', eligible: true });
    const raw = JSON.stringify(view);
    expect(raw).not.toMatch(/kidney|12286|henna|"O1"|"O2"|"O3"|signature|mother|childAgreement|Layla|Al-Harbi|Fatimah/i);
    const look = (await staff.c.post('/staff/kits/lookup', { code: o.kit.qr })).body;
    expect(JSON.stringify(look)).not.toMatch(/kidney|12286|henna|"O1"|signature|Layla|Fatimah/i);
    expect(look.order.identifiers).toMatchObject({ kitId: o.kit.kitId, orderId: o.reg.trackingId, customerId: o.reg.customerId });
    expect(look.order.indicators.mandatoryConsent.given).toBe(4);
    // Permission removed server-side, not just hidden.
    expect((await t.db.query(`SELECT 1 FROM role_permissions WHERE role_key = 'collection_staff' AND permission_key LIKE 'questionnaire.%'`)).rowCount).toBe(0);
    expect((await staff.c.get(`/admin/registrations/${o.reg.id}/consent-pack`)).status).toBe(403);
  });
});

describe('Wareed branch collection: identity, guardian, area, payment', () => {
  it('blind match: failures reveal nothing and are limited; guardian + area are required for pack orders', async () => {
    const o = await readyChildOrder();
    const sid = o.v.collectionSessionId;
    await t.db.query('DELETE FROM rate_limits'); // the 15-per-hour limit is shared across this file's tests
    const bad = (await patientCheck(staff.c, sid, 'Laila')).body;
    expect(bad).toEqual({ subject: 'patient', status: 'failed', attemptsLeft: 2 }); // which field failed is not disclosed
    expect((await patientCheck(staff.c, sid, 'Layla', 'Al-Harbi', yearsAgo(9))).body.status).toBe('failed');
    expect((await patientCheck(staff.c, sid, 'لَيلى')).body).toMatchObject({ status: 'failed', attemptsLeft: 0 });
    expect((await patientCheck(staff.c, sid)).body.error.code).toBe('IDENTITY_ATTEMPTS_EXCEEDED'); // no override
    const o2 = await readyChildOrder();
    const s2 = o2.v.collectionSessionId;
    expect((await patientCheck(staff.c, s2, '  layla ', 'AL-HARBI')).body.status).toBe('verified');
    const v1 = (await staff.c.get(`/staff/collection-sessions/${s2}`)).body;
    expect((await check(staff.c, s2, { subject: 'guardian', fullName: 'Fatimah Al-Harbi', relationshipConfirmed: false })).body.status).toBe('failed');
    expect((await check(staff.c, s2, { subject: 'guardian', fullName: 'fatimah  al-harbi', relationshipConfirmed: true })).body.status).toBe('verified');
    expect((await collect(staff.c, v1)).body.error.code).toBe('COLLECTION_AREA_REQUIRED');
    const done = await collect(staff.c, v1, { collectionArea: 'back_of_head' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const s = (await t.db.query('SELECT collection_area, collection_mode, identity_verification_id IS NOT NULL AS idv FROM samples WHERE id = $1', [done.body.collection.sample.id])).rows[0];
    expect(s).toEqual({ collection_area: 'back_of_head', collection_mode: 'staff_collected', idv: false }); // no identity link since 7 Dec 2026
    expect((await collect(staff.c, v1, { collectionArea: 'back_of_head' })).status).toBe(409); // no duplicate collection
    const ev = (await t.db.query(`SELECT subject, method, status, document_type FROM identity_verifications WHERE registration_id = $1 ORDER BY id`, [o2.reg.id])).rows;
    expect(ev.map((e) => `${e.subject}:${e.status}`)).toEqual(['patient:verified', 'guardian:failed', 'guardian:verified']);
    expect(JSON.stringify(ev)).not.toMatch(/\d{10}/); // no document number is ever stored
  });

  it('payment: paid needs valid mandatory consent; transitions are enforced and audited; other branches cannot record', async () => {
    const o = await order(ADULT);
    const sv = await openSession(staff.c, o.c, o.reg.id);
    const pay = (body: Record<string, unknown>, who = staff.c) => who.post(`/staff/collection-sessions/${sv.collectionSessionId}/payment`, body);
    expect((await pay({ status: 'refunded' })).body.error.code).toBe('PAYMENT_TRANSITION_NOT_ALLOWED');
    const paid = (await pay({ status: 'paid', reference: 'POS-123456' })).body.payment;
    expect(paid).toMatchObject({ status: 'paid', reference: 'POS-123456' });
    expect((await pay({ status: 'paid' })).body.error.code).toBe('PAYMENT_TRANSITION_NOT_ALLOWED');
    expect((await pay({ status: 'refunded', note: 'Synthetic refund' })).body.payment.status).toBe('refunded');
    expect((await staffJed.c.post(`/staff/home-visits/${o.reg.id}/payment`, { status: 'paid' })).status).toBe(403); // collection staff: payment only through their own session
    const o2 = await order(ADULT);
    await o2.c.post(`/me/registrations/${o2.reg.id}/consent/changes`, { item: 'C1', value: false, confirm: true });
    const s2 = await openSession(staff.c, o2.c, o2.reg.id);
    expect((await staff.c.post(`/staff/collection-sessions/${s2.collectionSessionId}/payment`, { status: 'paid' })).body.error.code).toBe('PAYMENT_NOT_ELIGIBLE');
    const audits = (await t.db.query(`SELECT action FROM audit_logs WHERE target_id = $1 AND action LIKE 'payment.%' ORDER BY id`, [o.reg.id])).rows.map((r) => r.action);
    expect(audits).toEqual(['payment.paid', 'payment.refunded']);
  });
});

describe('Wareed home visit', () => {
  it('registered WITHOUT a branch; the coordinator assigns the Wareed branch explicitly, then staff; assigned staff see no contact; collection completes the visit', async () => {
    // 7 Dec 2026 (owner correction): a branch sent with a home visit (picked earlier, then hidden in the form) is ignored.
    const o = await order({ ...ADULT, collectionMethod: 'wareed_home', branchId: branch['DEV-JED-01'] });
    expect((await t.db.query('SELECT branch_id, preferred_branch_id FROM registrations WHERE id = $1', [o.reg.id])).rows[0]).toEqual({ branch_id: null, preferred_branch_id: null });
    expect(o.reg.trackingId).toMatch(/^TRC-SA-\d{2}\/\d{2}-\d{5}$/); // Tracking ID (and QR) issued without a branch
    const custView = async () => (await o.c.get(`/me/registrations/${o.reg.id}`)).body.registration;
    expect(await custView()).toMatchObject({ branch: null, branchChangedAt: null, qrCode: { available: true } });
    const coord = await t.staff(['home_visit_coordinator']);
    await assignBranch(t, coord.userId, branch['DEV-RUH-01']!);
    expect((await staff.c.get('/staff/home-visits')).status).toBe(403); // ordinary collection staff: no contact list
    expect((await staff.c.post(`/staff/home-visits/${o.reg.id}/branch`, { branchId: branch['DEV-RUH-01'] })).status).toBe(403); // nor branch assignment
    // The QR cannot be used before a branch is assigned (clear reason, audited).
    const png0 = await getBinary(t, o.c, `/me/registrations/${o.reg.id}/qr.png`);
    expect((await staff.c.post('/staff/qr/validate', { code: decodeQrPng(png0.body)!, branchId: branch['DEV-RUH-01'] })).body.error.code).toBe('BRANCH_NOT_ASSIGNED');
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'qr.validated' AND outcome = 'denied' AND target_id = $1 AND metadata->>'reason' = 'branch_not_assigned'`, [o.reg.id])).rowCount).toBe(1);
    const list = (await coord.c.get('/staff/home-visits')).body.items;
    const mine = list.find((x: { orderId: string }) => x.orderId === o.reg.trackingId);
    expect(mine).toMatchObject({ branchId: null, branchCode: null, patientInitials: 'N. A.', customerId: o.reg.customerId, contact: { name: 'Noura Al-Qahtani', mobile: '+966551234567' }, visit: { status: 'requested' },
      homeLocation: { source: 'device', latitude: 24.711667, longitude: 46.674167, directions: 'Synthetic test location', openUrl: 'https://www.google.com/maps/search/?api=1&query=24.711667,46.674167' } });
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'home_visit.list_viewed' AND actor_user_id = $1`, [coord.userId])).rowCount).toBeGreaterThan(0);
    expect(JSON.stringify(mine)).not.toMatch(/12286|"O1"|signature|@example\.com/);
    // Requests without a branch: every home-visit coordinator of a Wareed home-visit branch sees them (to assign one).
    const coordJed = await t.staff(['home_visit_coordinator']);
    await assignBranch(t, coordJed.userId, branch['DEV-JED-01']!);
    const jedSees = async () => (await coordJed.c.get('/staff/home-visits')).body.items.some((x: { orderId: string }) => x.orderId === o.reg.trackingId);
    expect(await jedSees()).toBe(true);
    const ev = (body: Record<string, unknown>) => coord.c.post(`/staff/home-visits/${o.reg.id}/events`, body);
    expect((await ev({ status: 'contact_attempted', note: 'No answer' })).body.visit.contactAttempts).toBe(1); // contact before the branch: allowed
    const when = new Date(Date.now() + 86_400_000).toISOString();
    expect((await ev({ status: 'scheduled', appointmentAt: when })).body.error.code).toBe('BRANCH_NOT_ASSIGNED');
    expect((await ev({ status: 'staff_assigned', assignedUserId: staff.userId })).body.error.code).toBe('BRANCH_NOT_ASSIGNED');
    // Assignment: an explicit choice among the coordinator's OWN active home-visit branches; never automatic.
    expect((await coord.c.get('/staff/home-visits/branches')).body.items.map((b: { code: string }) => b.code)).toEqual(['DEV-RUH-01']);
    const assignTo = (who: TestClient, id: string | undefined) => who.post(`/staff/home-visits/${o.reg.id}/branch`, id ? { branchId: id } : {});
    expect((await assignTo(coord.c, undefined)).status).toBe(422);
    expect((await assignTo(coord.c, branch['DEV-JED-01'])).body.error.code).toBe('BRANCH_NOT_AUTHORIZED');
    expect((await t.db.query('SELECT branch_id FROM registrations WHERE id = $1', [o.reg.id])).rows[0].branch_id).toBeNull();
    expect((await assignTo(coord.c, branch['DEV-RUH-01'])).body).toMatchObject({ branchCode: 'DEV-RUH-01', branchId: branch['DEV-RUH-01'] });
    expect((await assignTo(coord.c, branch['DEV-RUH-01'])).body.error.code).toBe('BRANCH_ALREADY_ASSIGNED');
    expect((await assignTo(coordJed.c, branch['DEV-JED-01'])).status).toBe(404); // now another branch's order
    expect((await t.db.query('SELECT from_branch_id, to_branch_id, transferred_by FROM registration_branch_transfers WHERE registration_id = $1', [o.reg.id])).rows)
      .toEqual([{ from_branch_id: null, to_branch_id: branch['DEV-RUH-01'], transferred_by: coord.userId }]);
    expect((await t.db.query(`SELECT actor_user_id FROM audit_logs WHERE action = 'home_visit.branch_assigned' AND target_id = $1`, [o.reg.id])).rows).toEqual([{ actor_user_id: coord.userId }]);
    expect(await custView()).toMatchObject({ branch: null, branchChangedAt: null }); // the customer still sees no branch and no "changed" notice
    expect((await t.db.query(`SELECT 1 FROM email_outbox WHERE registration_id = $1 AND kind = 'registration_branch_changed'`, [o.reg.id])).rowCount).toBe(0);
    // From now on only that branch's coordinators see and arrange it.
    expect(await jedSees()).toBe(false);
    expect((await coordJed.c.post(`/staff/home-visits/${o.reg.id}/events`, { status: 'contacted' })).status).toBe(404);
    expect((await ev({ status: 'scheduled' })).status).toBe(422);
    expect((await ev({ status: 'scheduled', appointmentAt: when })).body.visit.appointmentAt).toBe(when);
    expect((await ev({ status: 'staff_assigned', assignedUserId: staffJed.userId })).body.error.code).toBe('STAFF_NOT_AUTHORIZED');
    expect((await ev({ status: 'staff_assigned', assignedUserId: staff.userId })).body.visit.assignedTo.userId).toBe(staff.userId);
    expect((await ev({ status: 'completed' })).status).toBe(422); // only collection completes a visit
    // Assigned collection staff: order, initials, appointment; never contact data.
    const assigned = (await staff.c.get('/staff/home-visits/assigned')).body.items.find((x: { orderId: string }) => x.orderId === o.reg.trackingId);
    expect(assigned).toEqual({ orderId: o.reg.trackingId, patientInitials: 'N. A.', orderStatus: 'awaiting_sample_collection', visit: { status: 'staff_assigned', appointmentAt: when } });
    expect((await coord.c.post(`/staff/home-visits/${o.reg.id}/payment`, { status: 'paid', reference: 'HV-PAY-1' })).body.payment.status).toBe('paid');
    expect((await coord.c.post(`/staff/collection-sessions/00000000-0000-4000-8000-000000000000/collect`, {})).status).toBe(403); // coordinators never collect
    // Collection at home (same QR + kit flow).
    await o.c.put(`/me/registrations/${o.reg.id}/questionnaire`, { section: 'sample', answers: SAMPLE });
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    const v = await openSession(staff.c, o.c, o.reg.id);
    await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/kit`, { code: kit!.qr });
    await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' });
    expect((await collect(staff.c, v, { collectionArea: 'other' })).body.error.code).toBe('COLLECTION_AREA_NOTE_REQUIRED');
    expect((await collect(staff.c, v, { collectionArea: 'other', collectionAreaNote: 'Crown, scalp end marked' })).status).toBe(200);
    const progress = (await o.c.get(`/me/registrations/${o.reg.id}/progress`)).body.progress;
    expect(progress).toMatchObject({ collectionMethod: 'wareed_home', homeVisit: { status: 'completed', appointmentAt: when }, collection: { mode: 'staff_collected' } });
  });
});

describe('home self-collection kit (adults only, customer-declared)', () => {
  it('assign → prepare → dispatch → received → declared → return → branch receipt → lab dispatch; never staff identity-verified', async () => {
    const o = await order({ ...ADULT, collectionMethod: 'home_kit', homeKitHandover: 'dhl' });
    const kits = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    const ev = (body: Record<string, unknown>) => admin.c.post(`/admin/home-kits/${o.reg.id}/events`, body);
    expect((await ev({ status: 'kit_prepared' })).body.error.code).toBe('HOME_KIT_TRANSITION_NOT_ALLOWED'); // no kit yet
    // 7 Dec 2026: a courier-returned home kit is registered without a branch; the receiving branch is assigned first.
    expect((await t.db.query('SELECT branch_id FROM registrations WHERE id = $1', [o.reg.id])).rows[0].branch_id).toBeNull();
    expect((await admin.c.post(`/admin/home-kits/${o.reg.id}/assign`, { code: kits[0]!.qr })).body.error.code).toBe('BRANCH_NOT_ASSIGNED');
    const asg = await admin.c.post(`/admin/registrations/${o.reg.id}/transfer`, { branchId: branch['DEV-RUH-01'], reason: 'Receiving branch for the courier return (synthetic)', notifyCustomer: true });
    expect(asg.body).toMatchObject({ status: 'assigned', registration: { branch: { code: 'DEV-RUH-01' } } });
    expect((await t.db.query(`SELECT 1 FROM email_outbox WHERE registration_id = $1 AND kind = 'registration_branch_changed'`, [o.reg.id])).rowCount).toBe(0); // first assignment: no e-mail
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'registration.branch_assigned' AND target_id = $1`, [o.reg.id])).rowCount).toBe(1);
    expect((await admin.c.post(`/admin/home-kits/${o.reg.id}/assign`, { code: kits[0]!.qr })).body.kit).toMatchObject({ status: 'kit_assigned', kitId: kits[0]!.kitId });
    expect((await ev({ status: 'kit_prepared' })).body.kit.status).toBe('kit_prepared');
    expect((await ev({ status: 'kit_dispatched', courier: 'aramex' })).body.error.code).toBe('DISPATCH_DETAILS_REQUIRED');
    expect((await ev({ status: 'kit_dispatched', courier: 'aramex', trackingNumber: 'ARX123456' })).body.kit.outbound).toMatchObject({ courier: 'aramex', trackingNumber: 'ARX123456' });
    const hk = (body: Record<string, unknown>) => o.c.post(`/me/registrations/${o.reg.id}/home-kit`, body);
    expect((await hk({ action: 'received' })).body.homeKit.status).toBe('kit_received_by_customer');
    const declared = new Date(Date.now() - 3_600_000).toISOString();
    await o.c.put(`/me/registrations/${o.reg.id}/questionnaire`, { section: 'sample', answers: { ...SAMPLE, hairProducts48h: 'yes' } });
    expect((await hk({ action: 'declare_collection', declaredAt: declared, confirm: true })).body.error.code).toBe('HAIR_PRODUCTS_48H');
    await o.c.put(`/me/registrations/${o.reg.id}/questionnaire`, { section: 'sample', answers: SAMPLE });
    expect((await hk({ action: 'declare_collection', declaredAt: declared, confirm: true })).body.homeKit).toMatchObject({ status: 'awaiting_sample_return', declaredCollectionAt: declared });
    expect((await hk({ action: 'return', courier: 'dhl' })).status).toBe(422); // tracking number needed for a courier
    expect((await hk({ action: 'return', courier: 'dhl', trackingNumber: 'DHL998877' })).body.homeKit.return).toMatchObject({ courier: 'dhl', trackingNumber: 'DHL998877' });
    // Staff can never "collect" a home kit through a collection session.
    const v = await openSession(staff.c, o.c, o.reg.id);
    await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' });
    expect((await collect(staff.c, v, { collectionArea: 'back_of_head' })).body.error.code).toBe('COLLECTION_METHOD_HOME_KIT');
    expect((await staffJed.c.post('/staff/home-kits/return', { code: kits[0]!.qr })).body.error.code).toBe('KIT_NOT_RECOGNISED'); // other branch
    const ret = (await staff.c.post('/staff/home-kits/return', { code: kits[0]!.qr })).body;
    expect(ret).toMatchObject({ orderId: o.reg.trackingId, collectionMode: 'customer_declared' });
    expect((await staff.c.post('/staff/home-kits/return', { code: kits[0]!.qr })).status).toBe(409); // once
    const s = (await t.db.query('SELECT collection_mode, identity_verification_id, collection_session_id, declared_collected_at, kit_ref FROM samples WHERE id = $1', [ret.sample.id])).rows[0];
    expect(s).toMatchObject({ collection_mode: 'customer_declared', identity_verification_id: null, collection_session_id: null, kit_ref: kits[0]!.id });
    expect(s.declared_collected_at.toISOString()).toBe(declared);
    expect((await t.db.query('SELECT status FROM kits WHERE id = $1', [kits[0]!.id])).rows[0].status).toBe('consumed');
    // Package, ready, dispatch (via the permanent Kit QR) → forwarded to laboratory.
    const act = (action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
      staff.c.post('/staff/samples/action', { code: kits[0]!.qr, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
    expect((await act('package', 'collected')).status).toBe(200);
    expect((await act('ready_for_dispatch', 'packaged', { condition: 'intact' })).status).toBe(200);
    expect((await toLab(t, staff.c, kits[0]!.qr, { courier: 'Aramex', shipmentTrackingNumber: 'ARX-LAB-1', laboratoryId: lab01 })).status).toBe(200);
    const st = (await o.c.get(`/me/registrations/${o.reg.id}/progress`)).body.progress;
    expect(st.homeKit.status).toBe('forwarded_to_laboratory');
    expect(st.collection.mode).toBe('customer_declared');
  });

  it('home kits are refused for customers under 18', async () => {
    const cu = await t.customer();
    expect((await register(cu.c, { collectionMethod: 'home_kit', homeKitHandover: 'aramex' })).body.error.code).toBe('HOME_KIT_NOT_FOR_MINORS');
  });
});

describe('laboratory: permanent Kit QR, questionnaire, no consent, lab isolation', () => {
  it('shows identifiers, initials, age, gender and all questions with answers; date of birth; no consent, names or contacts', async () => {
    const o = await readyChildOrder();
    await o.c.put(`/me/registrations/${o.reg.id}/questionnaire`, { section: 'lifestyle', answers: { Q1: 'riyadh', Q10: 'kidney' } });
    const sid = o.v.collectionSessionId;
    await staff.c.post(`/staff/collection-sessions/${sid}/identity/dev`, { outcome: 'verified' });
    await check(staff.c, sid, { subject: 'guardian', fullName: 'Fatimah Al-Harbi', relationshipConfirmed: true });
    const v = (await staff.c.get(`/staff/collection-sessions/${sid}`)).body;
    expect((await collect(staff.c, v, { collectionArea: 'back_of_head' })).status).toBe(200);
    const act = (who: TestClient, base: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
      who.post(`${base}/samples/action`, { code: o.kit.qr, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
    await act(staff.c, '/staff', 'package', 'collected');
    await act(staff.c, '/staff', 'ready_for_dispatch', 'packaged', { condition: 'intact' });
    expect((await toLab(t, staff.c, o.kit.qr, { courier: 'DHL', shipmentTrackingNumber: 'DHL-LAB-77', laboratoryId: lab01 })).status).toBe(200);

    const labOther = await t.mfaStaff(['lab_operator']); // not assigned to DEV-LAB-01
    expect((await labOther.c.post('/lab/samples/scan', { code: o.kit.qr })).body.error.code).toBe('SAMPLE_NOT_RECOGNISED');
    const lab = await t.labOperator(); // assigned to DEV-LAB-01 (lab01)
    const scan = (await lab.c.post('/lab/samples/scan', { code: o.kit.qr })).body.sample;
    // Owner correction (1 Dec 2026): the laboratory sees the identifiers, the "M. A." initials, age and gender.
    expect(scan.identifiers).toEqual({ kitId: o.kit.kitId, customerId: o.reg.customerId, orderId: o.reg.trackingId, partnerRef: expect.stringMatching(/^WRD-T/) });
    expect(scan.kitId).toBe(o.kit.kitId);
    expect(scan.trackingId).toBe(o.reg.trackingId);
    expect(scan.patientInitials).toBe('L. A.');
    expect(scan.patientAge).toEqual({ years: 7 });
    const A = Object.fromEntries(scan.questionnaire.sectionA.items.map((i: { key: string }) => [i.key, i]));
    expect(A.postal_code).toMatchObject({ question: { en: 'Home postal code (5 digits)' }, answer: { en: '12286' }, state: 'answered' });
    expect(A.gender.question).toEqual({ en: 'Gender', ar: 'الجنس' });
    expect(A.date_of_birth).toMatchObject({ state: 'answered', answer: { en: yearsAgo(7, 40), ar: yearsAgo(7, 40) } });
    expect(scan.patientDateOfBirth).toBe(yearsAgo(7, 40));
    expect(A.collection_area.answer.en).toBe('Back of head, scalp end marked');
    expect(A.hair_treatments_4w.answer.en).toBe('Yes: Henna');
    const B = scan.questionnaire.sectionB;
    expect(B.items).toHaveLength(10);
    expect(B.items[0]).toMatchObject({ key: 'Q1', question: { en: 'Where have you lived most of the last 3 months?' }, answer: { en: 'Riyadh' }, state: 'answered' });
    expect(B.items[1]).toMatchObject({ key: 'Q2', state: 'unanswered', answer: null });
    expect(B.items[9].answer.en).toBe('Kidney disease');
    const raw = JSON.stringify(scan);
    expect(raw).not.toMatch(/consent|"C1"|"O1"|signature|mandatory|guardian|mother|Layla|Al-Harbi|Fatimah|@example|0551234567/i);
    // Production (approved pack v1.0, C3 / §5.1): only Kit ID, sex at birth, date of birth, collection date,
    // hair treatments and postal code, plus the initials (owner, 29 Dec 2026); no other identifiers, no lifestyle answers, no residence.
    const prod = await labQuestionnaireView({ ...t.deps, config: { ...t.config, env: 'production' } }, scan.id);
    expect(prod.identifiers).toEqual({ kitId: o.kit.kitId, customerId: null, orderId: null, partnerRef: null });
    expect(prod.patientInitials).toBe('L. A.');
    expect(prod.questionnaire).toMatchObject({ residence: null, sectionB: null });
    const PA = Object.fromEntries(prod.questionnaire!.sectionA.items.map((i) => [i.key, i]));
    expect(PA.postal_code).toMatchObject({ answer: { en: '12286' }, state: 'answered' });
    expect(PA.date_of_birth).toMatchObject({ answer: { en: yearsAgo(7, 40) }, state: 'answered' });
    expect(PA.hair_treatments_4w!.answer!.en).toBe('Yes: Henna');
    expect(PA.collection_area).toMatchObject({ answer: null, state: 'restricted' });
    expect(PA.hair_products_48h).toMatchObject({ answer: null, state: 'restricted' });
    expect(JSON.stringify(prod)).not.toMatch(/Riyadh|Kidney|Layla|Al-Harbi/);
    // Receipt, LIS ID, and the processing restriction after a withdrawal (operational message only).
    expect((await act(lab.c, '/lab', 'receive', 'dispatched', { condition: 'intact' })).status).toBe(200);
    expect((await lab.c.post(`/lab/samples/${scan.id}/lis-id`, { lisId: 'LIS-000123' })).status).toBeLessThan(300);
    await o.c.post(`/me/registrations/${o.reg.id}/consent/changes`, { item: 'C2', value: false, confirm: true });
    const blocked = (await act(lab.c, '/lab', 'start_analysis', 'received_by_laboratory')).body;
    expect(blocked.error.code).toBe('PROCESSING_NOT_PERMITTED');
    expect(JSON.stringify(blocked)).not.toMatch(/"C2"|consent|withdraw/i); // quoted: the random request id may contain c2
  });

  it('a skipped lifestyle questionnaire is shown as skipped, never invented', async () => {
    const o = await readyChildOrder();
    const sid = o.v.collectionSessionId;
    await staff.c.post(`/staff/collection-sessions/${sid}/identity/dev`, { outcome: 'verified' });
    await check(staff.c, sid, { subject: 'guardian', fullName: 'Fatimah Al-Harbi', relationshipConfirmed: true });
    const done = await collect(staff.c, (await staff.c.get(`/staff/collection-sessions/${sid}`)).body, { collectionArea: 'other', collectionAreaNote: 'Nape, scalp end marked' });
    expect(done.status).toBe(200);
    await staff.c.post('/staff/samples/action', { code: o.kit.qr, action: 'package', expectedStatus: 'collected', idempotencyKey: randomUUID() });
    await staff.c.post('/staff/samples/action', { code: o.kit.qr, action: 'ready_for_dispatch', expectedStatus: 'packaged', idempotencyKey: randomUUID(), condition: 'intact' });
    await toLab(t, staff.c, o.kit.qr, { courier: 'Wareed', laboratoryId: DEV_LAB, shipmentTrackingNumber: 'WRD-1' });
    const lab = await t.labOperator();
    const q = (await lab.c.post('/lab/samples/scan', { code: o.kit.qr })).body.sample.questionnaire;
    expect(q.sectionB.status).toBe('skipped');
    expect(q.sectionB.items.every((i: { state: string; answer: unknown }) => i.state === 'skipped' && i.answer === null)).toBe(true);
  });
});

describe('digital Part D: withdrawal and data-rights requests', () => {
  it('withdrawal takes effect at once and blocks payment/collection; other rights go to the admin queue (details encrypted)', async () => {
    const o = await order(ADULT);
    const form = (await o.c.get('/me/data-rights/form')).body.form;
    expect(form.requests.map((r: { value: string }) => r.value)).toEqual(['withdraw_required', 'withdraw_o1', 'stop_news_offers', 'access', 'copy', 'correct', 'destroy']);
    expect(form.intro.en).toContain('Data Protection Officer at support@tracedmena.life.'); // owner-approved final value (8 Dec 2026)
    const submit = (body: Record<string, unknown>) => o.c.post('/me/data-rights', { requesterRole: 'customer', replyChannel: 'account_email', signatureName: 'Noura Al-Qahtani', confirm: true, ...body });
    expect((await submit({ requests: ['withdraw_required'] })).body.error.code).toBe('ORDER_REQUIRED');
    expect((await submit({ registrationId: o.reg.id, requests: ['access'], signatureName: 'Someone Else' })).body.error.code).toBe('SIGNATURE_MISMATCH');
    const res = await submit({ registrationId: o.reg.id, requests: ['stop_news_offers', 'access'], details: 'Synthetic: please send my data' });
    expect(res.status).toBe(201);
    expect(res.body.request).toMatchObject({ reference: expect.stringMatching(/^DRR-SA-\d{5}$/), withdrawn: ['O2'], status: 'withdrawal_applied' });
    expect((await o.c.get(`/me/registrations/${o.reg.id}/consent`)).body.consent.items.O2).toMatchObject({ value: false, channel: 'portal' });
    const enc = (await t.db.query('SELECT details_enc FROM data_rights_requests WHERE id = $1', [res.body.request.id])).rows[0].details_enc;
    expect(enc).toMatch(/^v1\./);
    expect(enc).not.toContain('Synthetic');
    const queue = (await admin.c.get('/admin/data-rights')).body.items;
    expect(queue.some((x: { id: string }) => x.id === res.body.request.id)).toBe(true);
    const one = (await admin.c.get(`/admin/data-rights/${res.body.request.id}`)).body.request;
    expect(one).toMatchObject({ details: 'Synthetic: please send my data', requests: ['stop_news_offers', 'access'] });
    expect((await admin.c.post(`/admin/data-rights/${res.body.request.id}/events`, { status: 'completed', note: 'Copy sent (synthetic)' })).body.request.status).toBe('completed');
    expect((await admin.c.post(`/admin/data-rights/${res.body.request.id}/events`, { status: 'in_review', note: 'reopen' })).body.error.code).toBe('REQUEST_CLOSED');
    expect((await staff.c.get('/admin/data-rights')).status).toBe(403);
    // Withdrawing the required consents blocks payment and collection (staff see the status, not the request).
    await submit({ registrationId: o.reg.id, requests: ['withdraw_required'] });
    const sv = await openSession(staff.c, o.c, o.reg.id);
    const ind = (await staff.c.get(`/staff/collection-sessions/${sv.collectionSessionId}/order`)).body.order;
    expect(ind.indicators.mandatoryConsent).toMatchObject({ status: 'withdrawn', given: 0 });
    expect(ind.payment.eligible).toBe(false);
    expect(JSON.stringify(ind)).not.toMatch(/DRR-|access|request/i);
  });
});

describe('kit label PDF (45 × 25 mm trial size)', () => {
  it('downloads an actual-size PDF per kit, records the print and needs a reason to reprint', async () => {
    const batch = await admin.c.post('/admin/kits/batches', { quantity: 2, note: 'label test' });
    const ids = ((await admin.c.get(`/admin/kits?batchId=${batch.body.batchId}`)).body.items as { id: string }[]).map((k) => k.id);
    const dl = async (body: Record<string, unknown>) => t.app.request('/api/v1/admin/kits/labels.pdf', {
      method: 'POST', headers: { cookie: admin.c.cookie!, origin: 'http://localhost:8787', 'content-type': 'application/json', 'x-csrf-token': admin.c.csrf ?? '' }, body: JSON.stringify(body) });
    const res = await dl({ kitIds: ids, size: '45x25' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    const pdf = Buffer.from(await res.arrayBuffer()).toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.match(/\/Type \/Page /g)).toHaveLength(2);
    expect(pdf).toContain('/MediaBox [0 0 127.559 70.866]'); // 45 x 25 mm
    expect(pdf).toContain('/PrintScaling /None');
    expect(pdf).toContain(`(${batch.body.firstKitId}) Tj`);
    expect(pdf).not.toMatch(/k1_/); // the QR payload is drawn as modules, never written as text
    expect((await dl({ kitIds: [ids[0]], size: '45x25' })).status).toBe(422); // reprint without a reason
    expect((await dl({ kitIds: [ids[0]], size: '45x25', reason: 'label smudged in test' })).status).toBe(200);
    expect((await admin.c.get(`/admin/kits/labels?ids=${ids.join(',')}`)).body.sizes).toContain('45x25');
  });
});
