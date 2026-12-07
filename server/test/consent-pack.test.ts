import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensurePartnerRef } from './helpers/kits.ts';
import { CHANGE_HISTORY, CONSENT_FORM, PACK, PRIVACY_NOTICE, QUESTIONNAIRE } from '../src/content/consent-pack/lbm-trc-con-001-v1.0-r1.ts';
import { packContentSha256 } from '../src/modules/consents/pack.ts';
import { packSource } from '../src/content/consent-pack/index.ts';
import { receivedKits } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register, registrationBody, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Phase 9 Milestone 2: consent pack LBM-TRC-CON-001 draft r1 + Part C questionnaire (restricted pilot). Synthetic data.
let t: TestEnv;
let ruh: string;
beforeAll(async () => {
  t = await setupTestApp();
  ruh = (await t.db.query<{ id: string }>(`SELECT id FROM collection_branches WHERE code = 'DEV-RUH-01'`)).rows[0]!.id;
}, 120_000);
afterAll(async () => t.close());

const SAMPLE = { postalCode: '١٢٢٨٦', hairTreatments4w: { answer: 'yes', kinds: ['henna', 'dye'] }, hairProducts48h: 'no' };

async function packOrder(overrides: Record<string, unknown> = {}) {
  t.config.consentPack = true;
  const cust = await t.customer();
  const res = await register(cust.c, overrides);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { ...cust, registration: res.body.registration as { id: string; trackingId: string } };
}

async function staffAtRuh() {
  const s = await t.staff(['collection_staff']);
  await assignBranch(t, s.userId, ruh);
  return s;
}
async function scanReady(staff: TestClient, cust: TestClient, regId: string) {
  const png = await getBinary(t, cust, `/me/registrations/${regId}/qr.png`);
  const v = (await staff.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: ruh })).body;
  expect(v.qrValid).toBe(true);
  return (await staff.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
}
const collect = async (staff: TestClient, v: { collectionSessionId: string; collectionInstructions: { id: string; checklist: { id: string }[] } }) => {
  // Milestone 4: the guardian is verified at collection (staff blind match) and the area of collection is recorded.
  await staff.post(`/staff/collection-sessions/${v.collectionSessionId}/identity/check`, { subject: 'guardian', documentType: 'national_id', photoMatches: true, fullName: 'Fatimah Al-Harbi', relationshipConfirmed: true });
  await ensurePartnerRef(staff, v.collectionSessionId);
  return staff.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, { instructionsId: v.collectionInstructions.id, checklist: v.collectionInstructions.checklist.map((i) => i.id), collectionArea: 'back_of_head' });
};

describe('consent pack content (draft r1 of the approved v1.0)', () => {
  it('is marked as a draft revision with the source checksum and the two recorded changes', () => {
    expect(PACK).toMatchObject({ reference: 'LBM-TRC-CON-001', sourceVersion: '1.0', version: '1.0-r2', status: 'draft' });
    expect(PACK.sourceSha256).toBe('6e78b0ade8543ececacf309e2c31d974211c58990d289b2f08e2c5f6df400658');
    expect(CHANGE_HISTORY.map((c) => c.id)).toEqual(['r1-1', 'r1-2', 'r2-1', 'r2-2', 'r2-3']);
  });

  it('uses Gender / الجنس, never "sex at birth"', () => {
    const all = JSON.stringify({ PRIVACY_NOTICE, CONSENT_FORM, QUESTIONNAIRE });
    expect(all).not.toMatch(/sex at birth|الجنس عند الولادة|عند الولادة/i);
    expect(QUESTIONNAIRE.section1.items.find((i) => i.key === 'gender')?.text).toEqual({ en: 'Gender', ar: 'الجنس' });
    expect(JSON.stringify(CONSENT_FORM.required.find((c) => c.key === 'C3'))).toMatch(/gender.*الجنس/s);
  });

  it('keeps C1–C4 and O1–O3; only declaration item 3 (accuracy) is removed, numbers not reused', () => {
    expect(CONSENT_FORM.required.map((c) => c.key)).toEqual(['C1', 'C2', 'C3', 'C4']);
    expect(CONSENT_FORM.optional.map((c) => c.key)).toEqual(['O1', 'O2', 'O3']);
    expect(CONSENT_FORM.declaration.map((d) => d.num)).toEqual(['1', '2', '4']);
    expect(JSON.stringify(CONSENT_FORM.declaration)).not.toMatch(/true to the best of my knowledge|صحيحة على حد علمي/);
    expect(CONSENT_FORM.removedDeclaration.num).toBe('3');
  });

  it('has 14 Part A sections, Part C section 1 (required) and Q1–Q10 (optional) in order, every text in both languages', () => {
    const headings = PRIVACY_NOTICE.blocks.filter((b) => b.kind === 'heading');
    expect(headings).toHaveLength(14);
    expect(QUESTIONNAIRE.section2.items.map((i) => i.key)).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'Q9', 'Q10']);
    expect(QUESTIONNAIRE.section2.items.every((i) => !('required' in i) || !i.required)).toBe(true);
    const texts: { en: string; ar: string }[] = [];
    const walk = (v: unknown) => {
      if (v && typeof v === 'object') {
        if ('en' in v && 'ar' in v && Object.keys(v).length === 2) texts.push(v as { en: string; ar: string });
        else Object.values(v).forEach(walk);
      }
    };
    walk({ PRIVACY_NOTICE, CONSENT_FORM, QUESTIONNAIRE });
    expect(texts.length).toBeGreaterThan(200);
    for (const x of texts) {
      expect(x.en.trim().length, JSON.stringify(x)).toBeGreaterThan(0);
      expect(x.ar, x.en).toMatch(/[؀-ۿ]|^[\d–\-\s/]+$|\d/);
    }
  });
});

describe('registration form and signing', () => {
  it('off: the legacy consent documents apply and a pack consent is refused', async () => {
    t.config.consentPack = false;
    const cu = await t.customer();
    const form = (await cu.c.get('/me/registration-form?locale=en')).body;
    expect(form.consentMode).toBe('documents');
    expect(form.consentPack).toBeUndefined();
    const res = await register(cu.c, { consentPack: { packVersionId: '00000000-0000-4000-8000-000000000000', contentSha256: '0'.repeat(64), required: { C1: true, C2: true, C3: true, C4: true }, optional: { O1: false, O2: false, O3: false }, declaration: true, signatureName: 'Fatimah Al-Harbi' } });
    expect(res.body.error.code).toBe('INVALID_CONSENTS');
  });

  it('on: the form serves the draft pack (stored once, immutable) and no legacy documents', async () => {
    t.config.consentPack = true;
    const cu = await t.customer();
    const form = (await cu.c.get('/me/registration-form?locale=ar')).body;
    expect(form.consentMode).toBe('pack');
    expect(form.consents).toEqual([]);
    expect(form.consentPack).toMatchObject({ reference: 'LBM-TRC-CON-001', version: '1.0-r2', draft: true, contentSha256: packContentSha256(packSource('r2')), declarationItems: ['1', '2', '4'] });
    expect(form.consentPack.sourceSha256).toBe(PACK.sourceSha256);
    const rows = (await t.db.query(`SELECT status FROM consent_pack_versions WHERE reference = 'LBM-TRC-CON-001'`)).rows;
    expect(rows).toEqual([{ status: 'draft' }]);
    await expect(t.db.query(`UPDATE consent_pack_versions SET content = '{}'::jsonb`)).rejects.toThrow(/immutable/);
    await expect(t.db.query(`UPDATE consent_pack_versions SET status = 'approved'`)).rejects.toThrow(/not allowed/);
    await expect(t.db.query(`DELETE FROM consent_pack_versions`)).rejects.toThrow();
  });

  it('records the signed consent with Customer ID, Order ID, patient, version, language and evidence hash', async () => {
    const { registration, userId } = await packOrder();
    const row = (await t.db.query(
      `SELECT oc.*, u.customer_code AS cc, v.version FROM order_consents oc JOIN users u ON u.id = oc.user_id JOIN consent_pack_versions v ON v.id = oc.pack_version_id WHERE registration_id = $1`,
      [registration.id])).rows[0];
    expect(row).toMatchObject({ user_id: userId, tracking_id: registration.trackingId, version: '1.0-r2', locale: 'en', signer_role: 'guardian', guardian_relationship: 'mother',
      child_agreement: 'yes', c1: true, c2: true, c3: true, c4: true, o1: false, o2: true, o3: false, declaration_items: ['1', '2', '4'], signature_name: 'Fatimah Al-Harbi', signature_method: 'typed_name' });
    expect(row.customer_code).toMatch(/^CUS-SA-\d{5}$/);
    expect(row.customer_code).toBe(row.cc);
    expect(row.evidence_sha256).toHaveLength(32);
    expect((await t.db.query('SELECT count(*)::int AS n FROM consent_records WHERE registration_id = $1', [registration.id])).rows[0].n).toBe(0);
    await expect(t.db.query('UPDATE order_consents SET o1 = true WHERE registration_id = $1', [registration.id])).rejects.toThrow();
    await expect(t.db.query('DELETE FROM order_consents WHERE registration_id = $1', [registration.id])).rejects.toThrow();
  });

  it('without a typed name the signed-in account confirms (7 Dec 2026): the order-form name and method are recorded', async () => {
    t.config.consentPack = true;
    const cust = await t.customer();
    const body = await registrationBody(cust.c);
    delete (body.consentPack as Record<string, unknown>).signatureName;
    const res = await cust.c.post('/me/registrations', body, { headers: { 'idempotency-key': crypto.randomUUID() } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const row = (await t.db.query('SELECT signature_name, signature_method, c1, c2, c3, c4 FROM order_consents WHERE registration_id = $1', [res.body.registration.id])).rows[0];
    expect(row).toEqual({ signature_name: 'Fatimah Al-Harbi', signature_method: 'account_confirmation', c1: true, c2: true, c3: true, c4: true });
  });

  it('a self (adult) order is signed by the customer without a guardian section', async () => {
    const { registration } = await packOrder({ relationship: 'self', patient: { firstName: 'Fatimah', lastName: 'Al-Harbi', dateOfBirth: yearsAgo(30), gender: 'female' } });
    const row = (await t.db.query('SELECT signer_role, guardian_relationship, child_agreement FROM order_consents WHERE registration_id = $1', [registration.id])).rows[0];
    expect(row).toEqual({ signer_role: 'customer', guardian_relationship: null, child_agreement: null });
  });

  it('refuses incomplete, unanswered, stale, mismatched or inconsistent consents', async () => {
    t.config.consentPack = true;
    const cu = await t.customer();
    const base = await registrationBody(cu.c);
    const pack = base.consentPack as Record<string, unknown>;
    const attempt = async (consentPack: Record<string, unknown>, extra: Record<string, unknown> = {}) => (await register(cu.c, { consentPack, ...extra })).body.error?.code;
    expect(await attempt({ ...pack, required: { C1: true, C2: true, C3: false, C4: true } })).toBe('VALIDATION_FAILED'); // all four required
    expect(await attempt({ ...pack, required: { C1: true, C2: true, C4: true } })).toBe('VALIDATION_FAILED');
    expect(await attempt({ ...pack, optional: { O1: true, O2: false } })).toBe('VALIDATION_FAILED'); // no preselection: each choice answered
    expect(await attempt({ ...pack, declaration: false })).toBe('VALIDATION_FAILED');
    expect(await attempt({ ...pack, contentSha256: 'a'.repeat(64) })).toBe('CONSENT_OUTDATED');
    expect(await attempt({ ...pack, signatureName: 'Someone Else' })).toBe('SIGNATURE_MISMATCH');
    expect(await attempt({ ...pack, guardian: null })).toBe('GUARDIAN_REQUIRED');
    expect(await attempt({ ...pack, guardian: { relationship: 'father', childAgreement: 'not_applicable' } })).toBe('CHILD_AGREEMENT_REQUIRED'); // child is 7
    expect(await attempt({ ...pack, guardian: { relationship: 'father', childAgreement: 'yes' } }, { patient: { firstName: 'Omar', lastName: 'Al-Harbi', dateOfBirth: yearsAgo(4), gender: 'male' } })).toBe('INVALID_CONSENTS');
    expect(await attempt(pack, { relationship: 'self', patient: { firstName: 'Fatimah', lastName: 'Al-Harbi', dateOfBirth: yearsAgo(30), gender: 'female' } })).toBe('INVALID_CONSENTS');
    expect((await register(cu.c, { consentPack: undefined })).body.error.code).toBe('CONSENT_REQUIRED');
    const legacy = (await t.db.query<{ id: string }>(`SELECT id FROM consent_documents LIMIT 1`)).rows[0]!.id;
    expect(await attempt(pack, { consentDocumentIds: [legacy] })).toBe('INVALID_CONSENTS');
    expect((await t.db.query('SELECT count(*)::int AS n FROM registrations WHERE account_user_id = $1', [cu.userId])).rows[0].n).toBe(0);
  });
});

describe('Part C questionnaire', () => {
  it('stores encrypted answers per order; section 1 validated; lifestyle optional; only the owner can read', async () => {
    const { c, registration } = await packOrder();
    const empty = (await c.get(`/me/registrations/${registration.id}/questionnaire`)).body;
    // Milestone 4 correction: the required section 1 + residence are answered in the order wizard (lifestyle skipped here).
    expect(empty.answers).toMatchObject({ sample: { complete: true }, lifestyle: null, residence: { answers: { country: 'SA', regionId: 'SA-01', cityId: 'SA-01-riyadh' } } });
    expect(empty.checks).toMatchObject({ consentPack: true, sampleQuestionnaire: 'complete', canCollect: false });
    const put = (section: string, answers: unknown) => c.put(`/me/registrations/${registration.id}/questionnaire`, { section, answers });
    expect((await put('sample', { ...SAMPLE, postalCode: '1234' })).body.error.code).toBe('VALIDATION_FAILED');
    expect((await put('sample', { ...SAMPLE, hairTreatments4w: { answer: 'yes', kinds: [] } })).body.error.code).toBe('VALIDATION_FAILED');
    const ok = (await put('sample', SAMPLE)).body;
    expect(ok.answers.sample).toMatchObject({ complete: true, blocksCollection: false, answers: { postalCode: '12286', hairTreatments4w: { answer: 'yes', kinds: ['dye', 'henna'] }, hairProducts48h: 'no' } });
    expect((await put('lifestyle', { Q1: 'riyadh', Q2: 'not-an-option' })).body.error.code).toBe('VALIDATION_FAILED');
    expect((await put('lifestyle', { Q11: 'x' })).body.error.code).toBe('VALIDATION_FAILED');
    const life = (await put('lifestyle', { Q1: 'riyadh', Q10: 'prefer_not', Q4: null })).body;
    expect(life.answers.lifestyle).toMatchObject({ complete: false, answers: { Q1: 'riyadh', Q10: 'prefer_not' } });
    const stored = (await t.db.query<{ answers_enc: string; section: string }>('SELECT section, answers_enc FROM questionnaire_answers WHERE registration_id = $1', [registration.id])).rows;
    expect(stored.map((r) => r.section).sort()).toEqual(['lifestyle', 'residence', 'sample', 'sample']); // order-time sample + residence, then the update (append-only)
    for (const r of stored) expect(r.answers_enc).not.toMatch(/12286|riyadh|SA-01|prefer_not|henna/);
    await expect(t.db.query('UPDATE questionnaire_answers SET complete = false WHERE registration_id = $1', [registration.id])).rejects.toThrow();
    const other = await t.customer();
    expect((await other.c.get(`/me/registrations/${registration.id}/questionnaire`)).status).toBe(404);
  });

  it('collection needs section 1; hair products in the last 48 h block collection; answers lock after collection', async () => {
    const { c, registration } = await packOrder();
    const s = await staffAtRuh();
    let v = await scanReady(s.c, c, registration.id);
    expect(v.orderChecks).toEqual({ consentPack: true, consent: 'complete', sampleQuestionnaire: 'complete', hairProducts48h: false, kitLinked: false, paymentEligible: true, problems: ['KIT_NOT_LINKED'] });
    expect(v.canCollect).toBe(false);
    expect(JSON.stringify(v)).not.toMatch(/postal|henna|12286/i); // staff see flags only, never the answers
    expect((await collect(s.c, v)).body.error.code).toBe('KIT_NOT_LINKED');
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'sample', answers: { ...SAMPLE, hairProducts48h: 'yes' } });
    v = await scanReady(s.c, c, registration.id);
    expect(v.orderChecks.problems).toEqual(['HAIR_PRODUCTS_48H', 'KIT_NOT_LINKED']);
    expect((await collect(s.c, v)).body.error.code).toBe('HAIR_PRODUCTS_48H');
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'sample', answers: SAMPLE });
    v = await scanReady(s.c, c, registration.id);
    expect(v.orderChecks.problems).toEqual(['KIT_NOT_LINKED']); // Package 2C: a kit received at the branch must be linked
    const admin = await t.mfaStaff(['admin']);
    const [kit] = await receivedKits(t, admin.c, s.c, ruh, 1);
    expect((await s.c.post(`/staff/collection-sessions/${v.collectionSessionId}/kit`, { code: kit!.qr })).status).toBe(200);
    v = (await s.c.get(`/staff/collection-sessions/${v.collectionSessionId}`)).body;
    expect(v.canCollect).toBe(true);
    expect((await collect(s.c, v)).status).toBe(200);
    expect((await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'lifestyle', answers: { Q1: 'riyadh' } })).body.error.code).toBe('QUESTIONNAIRE_LOCKED');
  });
});

describe('withdrawal and changed choices', () => {
  it('the customer changes an optional choice and withdraws a required consent (which blocks collection, cannot be re-given)', async () => {
    const { c, registration } = await packOrder();
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'sample', answers: SAMPLE });
    const url = `/me/registrations/${registration.id}/consent`;
    const start = (await c.get(url)).body;
    expect(start.consent).toMatchObject({ packVersion: '1.0-r2', draft: true, orderId: registration.trackingId, requiredWithdrawn: [] });
    expect(start.consent.items.O1).toEqual({ value: false, changedAt: null, channel: null });
    expect((await c.post(`${url}/changes`, { item: 'O1', value: true })).body.consent.items.O1.value).toBe(true);
    expect((await c.post(`${url}/changes`, { item: 'O1', value: true })).body.error.code).toBe('NO_CHANGE');
    expect((await c.post(`${url}/changes`, { item: 'C3', value: false })).body.error.code).toBe('CONFIRMATION_REQUIRED');
    const w = (await c.post(`${url}/changes`, { item: 'C3', value: false, confirm: true })).body;
    expect(w.consent.requiredWithdrawn).toEqual(['C3']);
    expect(w.checks).toMatchObject({ consent: 'withdrawn', canCollect: false, paymentEligible: false, problems: ['CONSENT_WITHDRAWN', 'KIT_NOT_LINKED'] });
    expect((await c.post(`${url}/changes`, { item: 'C3', value: true, confirm: true })).body.error.code).toBe('CONSENT_CANNOT_BE_REGIVEN');
    const s = await staffAtRuh();
    const v = await scanReady(s.c, c, registration.id);
    expect(v.orderChecks.problems).toEqual(['CONSENT_WITHDRAWN', 'KIT_NOT_LINKED']);
    expect((await collect(s.c, v)).body.error.code).toBe('CONSENT_WITHDRAWN');
    const audits = (await t.db.query(`SELECT action FROM audit_logs WHERE target_id = $1 AND action LIKE 'consent.%' ORDER BY id`, [registration.id])).rows.map((r) => r.action);
    expect(audits).toEqual(['consent.choice_changed', 'consent.withdrawn']);
  });

  it('admins see consent and both questionnaire sections and record a Part D withdrawal; other roles cannot', async () => {
    const { c, registration } = await packOrder();
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'sample', answers: SAMPLE });
    await c.put(`/me/registrations/${registration.id}/questionnaire`, { section: 'lifestyle', answers: { Q10: 'kidney' } });
    const admin = await t.mfaStaff(['admin']);
    const view = (await admin.c.get(`/admin/registrations/${registration.id}/consent-pack`)).body;
    expect(view.permissions).toEqual({ sample: true, lifestyle: true, recordWithdrawal: true });
    expect(view.questionnaire.sample.answers.postalCode).toBe('12286');
    expect(view.questionnaire.lifestyle.answers.Q10).toBe('kidney');
    expect(view.consent.signer).toMatchObject({ role: 'guardian', name: 'Fatimah Al-Harbi', method: 'typed_name' });
    const ch = await admin.c.post(`/admin/registrations/${registration.id}/consent-pack/changes`, { item: 'O2', value: false, channel: 'part_d_form', reason: 'Part D form received at branch' });
    expect(ch.body.consent.items.O2).toMatchObject({ value: false, channel: 'part_d_form' });
    expect((await admin.c.post(`/admin/registrations/${registration.id}/consent-pack/changes`, { item: 'O3', value: true, channel: 'dpo' })).status).toBe(422); // reason required
    const staff = await t.staff(['collection_staff']);
    expect((await staff.c.get(`/admin/registrations/${registration.id}/consent-pack`)).status).toBe(403);
    const lab = await t.labOperator();
    expect((await lab.c.get(`/admin/registrations/${registration.id}/consent-pack`)).status).toBe(403);
    const auditRow = (await t.db.query(`SELECT fields_accessed FROM audit_logs WHERE target_id = $1 AND action = 'consent_pack.viewed'`, [registration.id])).rows[0];
    expect(auditRow.fields_accessed).toEqual(expect.arrayContaining(['questionnaire.sample', 'questionnaire.lifestyle']));
  });

  it('legacy orders (placed before the pack) are unaffected', async () => {
    t.config.consentPack = false;
    const cu = await t.customer();
    const res = await register(cu.c);
    expect(res.status).toBe(201);
    t.config.consentPack = true;
    expect((await cu.c.get(`/me/registrations/${res.body.registration.id}/consent`)).body.error.code).toBe('CONSENT_PACK_NOT_USED');
    const s = await staffAtRuh();
    const v = await scanReady(s.c, cu.c, res.body.registration.id);
    expect(v.orderChecks).toEqual({ consentPack: false, consent: 'not_applicable', sampleQuestionnaire: 'not_applicable', hairProducts48h: false, kitLinked: false, paymentEligible: true, problems: [] });
    expect(v.canCollect).toBe(false); // only the kit is missing (identity is no longer checked since 7 Dec 2026)
  });
});
