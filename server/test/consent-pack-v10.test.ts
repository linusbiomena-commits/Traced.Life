import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { packSource } from '../src/content/consent-pack/index.ts';
import { CHANGE_HISTORY, CONSENT_FORM, FINAL_VALUES, PACK, PART_D, PRIVACY_NOTICE, QUESTIONNAIRE } from '../src/content/consent-pack/lbm-trc-con-001-v1.0.ts';
import * as R2 from '../src/content/consent-pack/lbm-trc-con-001-v1.0-r1.ts';
import { orderChecks, packContentSha256 } from '../src/modules/consents/pack.ts';
import { describePackPlan, planPackPublish, publishPack, withheldReference } from '../src/modules/consents/publish-pack.ts';
import { registrationReadiness } from '../src/modules/settings/customer-registration.ts';
import { decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, TestClient, type TestEnv } from './helpers/test-app.ts';

// Owner instruction (8 Dec 2026): production uses the legally approved consent pack LBM-TRC-CON-001 v1.0 exactly as
// approved (English and Arabic), published by a Super Administrator with its approval record. Customers accept it
// during registration (self and dependant); acceptance, version and time are recorded. Synthetic data only.

let t: TestEnv;
let superAdmin: Awaited<ReturnType<TestEnv['staff']>>;
let prodApp: ReturnType<typeof createApp>;
let prodDeps: TestEnv['deps'];
beforeAll(async () => {
  t = await setupTestApp();
  superAdmin = await t.staff(['super_admin']);
  // Production as loadConfig builds it: consent pack always on; the pilot revision switch is ignored (v1.0 only).
  prodDeps = { ...t.deps, config: { ...t.config, env: 'production' as const, consentPack: true, consentPackRevision: 'r2' as const } };
  prodApp = createApp(prodDeps);
}, 120_000);
afterAll(async () => t.close());

const asProd = (c: TestClient) => { const p = new TestClient(prodApp, '198.51.100.230'); p.cookie = c.cookie; p.csrf = c.csrf; return p; };
const all = (o: unknown) => JSON.stringify(o);
/** Every customer-facing text value ({ en, ar }) of a structure, without keys or identifiers. */
/** The text with the three owner-approved final values put back to the PDF's placeholders (per language). */
const unfill = (o: unknown): unknown => (typeof o !== 'object' || o === null ? o : Array.isArray(o) ? o.map(unfill)
  : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (k === 'en' || k === 'ar') && typeof v === 'string'
    ? FINAL_VALUES.reduce((acc, f) => acc.split(f.final[k]).join(f.pdf[k]), v) : unfill(v)])));
const texts = (o: unknown): string[] => (typeof o !== 'object' || o === null ? [] : Object.entries(o).flatMap(([k, v]) => ((k === 'en' || k === 'ar') && typeof v === 'string' ? [v] : texts(v))));

describe('approved v1.0 text (transcription of the approved PDF, unmodified)', () => {
  it('is version 1.0 of LBM-TRC-CON-001, from the approved PDF, with no change history', () => {
    expect(PACK).toMatchObject({ reference: 'LBM-TRC-CON-001', sourceVersion: '1.0', version: '1.0' });
    expect(PACK.sourceSha256).toBe('6e78b0ade8543ececacf309e2c31d974211c58990d289b2f08e2c5f6df400658');
    expect(CHANGE_HISTORY).toEqual([]);
  });

  it('says "sex at birth" / "الجنس عند الولادة" at its four places, never "gender"', () => {
    const text = all({ PRIVACY_NOTICE, CONSENT_FORM, QUESTIONNAIRE });
    expect(text.match(/sex at birth/gi)).toHaveLength(4);
    expect(text.match(/الجنس عند الولادة/g)).toHaveLength(4);
    expect(texts({ PRIVACY_NOTICE, CONSENT_FORM, QUESTIONNAIRE }).join('\n')).not.toMatch(/\bgender\b/i); // 'gender' is only an internal item key
    expect(QUESTIONNAIRE.section1.items.find((i) => i.key === 'gender')!.text).toEqual({ en: 'Sex at birth', ar: 'الجنس عند الولادة' });
    expect(all(CONSENT_FORM.required.find((c) => c.key === 'C3'))).toMatch(/Kit ID, sex at birth, date of birth, collection date, hair treatments and postal code/);
  });

  it('keeps all four declaration items, including item 3, and has no residence section', () => {
    expect(CONSENT_FORM.declaration.map((d) => d.num)).toEqual(['1', '2', '3', '4']);
    expect(CONSENT_FORM.declaration[2]!.text).toEqual({ en: 'The information I have given is true to the best of my knowledge.', ar: 'المعلومات التي قدّمتها صحيحة على حد علمي.' });
    expect('residence' in QUESTIONNAIRE).toBe(false);
    expect('removedDeclaration' in CONSENT_FORM).toBe(false);
  });

  it('differs from the earlier r2 draft only in the documented r1/r2 changes', () => {
    const strip = (s: string) => s.replace(/sex at birth/gi, 'X').replace(/\bgender\b/gi, 'X').replace(/الجنس عند الولادة/g, 'X').replace(/الجنس(?=[،)"])/g, 'X');
    expect(strip(all(unfill(PRIVACY_NOTICE)))).toBe(strip(all(R2.PRIVACY_NOTICE))); // apart from the three final values
    const { declaration, ...form } = CONSENT_FORM;
    const { declaration: d2, removedDeclaration, ...form2 } = R2.CONSENT_FORM;
    expect(strip(all(unfill(form)))).toBe(strip(all(form2)));
    expect(declaration.filter((d) => d.num !== '3')).toEqual(d2);
    expect(declaration.find((d) => d.num === '3')).toEqual(removedDeclaration);
    const { residence, ...q2 } = R2.QUESTIONNAIRE;
    expect(residence).toBeTruthy();
    expect(strip(all(QUESTIONNAIRE))).toBe(strip(all(q2)));
  });

  it('carries the owner-approved final values in place of the PDF placeholders (EN and AR), nothing else', () => {
    const text = all({ PRIVACY_NOTICE, CONSENT_FORM, QUESTIONNAIRE, PART_D });
    expect(texts({ PRIVACY_NOTICE, CONSENT_FORM, QUESTIONNAIRE, PART_D }).join('\n')).not.toMatch(/\[[^\]]*\]|●/); // no brackets or "●" left
    for (const v of FINAL_VALUES) for (const l of ['en', 'ar'] as const) expect(text).toContain(v.final[l]);
    expect(PRIVACY_NOTICE.blocks.some((b) => 'text' in b && b.text?.en.includes('effective 1 December 2026.') && b.text.ar.includes('اعتباراً من 1 ديسمبر 2026م.'))).toBe(true);
    expect(text).toContain('no later than ninety (90) days');
    expect(text).toContain('موعد أقصاه تسعون (90) يوماً');
    expect(PART_D.intro.en).toContain('Data Protection Officer at support@tracedmena.life.');
    expect(PART_D.intro.ar).toContain('على support@tracedmena.life.');
    // Undo the three fills: the text is the r2 draft's PDF wording again (proves no other change).
    expect(all(unfill(PART_D))).toBe(all(R2.PART_D));
  });
});

describe('production: approved v1.0 only, published by a Super Administrator', () => {
  it('before publication: registration is refused (CONSENT_NOT_CONFIGURED), nothing is stored, readiness says so', async () => {
    const cust = await t.customer();
    const res = await asProd(cust.c).get('/me/registration-form?locale=en');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('CONSENT_NOT_CONFIGURED');
    expect((await t.db.query(`SELECT 1 FROM consent_pack_versions WHERE version = '1.0'`)).rowCount).toBe(0); // never auto-stored in production
    const r = await registrationReadiness(prodDeps);
    expect(r.consents).toMatchObject({ mode: 'pack', ready: false, pack: { reference: 'LBM-TRC-CON-001', version: '1.0', status: 'not_published', ready: false } });
    expect(r.blockers).toContain('consent_documents');
  });

  it('the publisher must be an active Super Administrator; a draft can never become approved', async () => {
    const admin = await t.staff(['admin']);
    await expect(planPackPublish(t.db, { publisherEmail: admin.email, target: 'development', approvalReference: 'X-1' })).rejects.toThrow(/consent\.manage/);
    await expect(planPackPublish(t.db, { publisherEmail: superAdmin.email, target: 'production', approvalReference: 'X-1' })).rejects.toThrow(/production database "traced"/);
    await expect(planPackPublish(t.db, { publisherEmail: superAdmin.email, target: 'development', approvalReference: ' ' })).rejects.toThrow(/approval reference/);
    await expect(t.db.query(`INSERT INTO consent_pack_versions (reference, version, source_version, status, source_sha256, content, content_sha256)
      VALUES ('LBM-TRC-CON-001', 'x-test', '1.0', 'approved', $1, '{}', $1)`, [Buffer.alloc(32)])).rejects.toThrow(/approval_record/);
  });

  it('publishes the exact build text with the owner-confirmed approval record, once, immutably, audited', async () => {
    const ref = withheldReference(new Date('2026-12-08T00:00:00Z'));
    expect(ref).toBe('Legal approval confirmed by the owner; approval reference withheld by the owner as confidential. Publication of v1.0 with its final values approved by the owner on 2026-12-08 (recorded 2026-12-08)');
    const plan = await planPackPublish(t.db, { publisherEmail: superAdmin.email, target: 'development', approvalReference: ref });
    expect(describePackPlan(plan).join('\n')).toContain('LBM-TRC-CON-001 v1.0');
    const { id } = await publishPack(t.db, plan);
    const row = (await t.db.query<{ status: string; approval_reference: string; approved_by: string; published_by: string; approved_at: Date; content_sha256: Buffer }>(
      'SELECT status, approval_reference, approved_by, published_by, approved_at, content_sha256 FROM consent_pack_versions WHERE id = $1', [id])).rows[0]!;
    expect(row).toMatchObject({ status: 'approved', approval_reference: ref, approved_by: superAdmin.userId, published_by: superAdmin.userId });
    expect(row.content_sha256.toString('hex')).toBe(packContentSha256(packSource('v1.0')));
    const ev = (await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_logs WHERE action = 'consent_pack.published' AND target_id = $1`, [id])).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]!.metadata).toMatchObject({ publisherMfaEnrolled: false, finalValues: expect.any(Array) }); // owner decision: two-step not required, but recorded
    await expect(planPackPublish(t.db, { publisherEmail: superAdmin.email, target: 'development', approvalReference: ref })).rejects.toThrow(/already stored/);
    await expect(t.db.query(`UPDATE consent_pack_versions SET approval_reference = 'changed' WHERE id = $1`, [id])).rejects.toThrow(/immutable/);
    const r = await registrationReadiness(prodDeps);
    expect(r.consents).toMatchObject({ ready: true, pack: { status: 'approved', ready: true } });
    expect(r.blockers).not.toContain('consent_documents');
  });

  it('the form serves the approved v1.0 (no residence, declaration 1–4, original Part titles)', async () => {
    const cust = await t.customer();
    const f = (await asProd(cust.c).get('/me/registration-form?locale=ar')).body;
    expect(f.consentMode).toBe('pack');
    expect(f.consentPack).toMatchObject({ reference: 'LBM-TRC-CON-001', version: '1.0', status: 'approved', draft: false, declarationItems: ['1', '2', '3', '4'], changeHistory: [] });
    expect(f.consentPack.questionnaire.residence).toBeUndefined();
    expect(f.consentPack.geo).toBeUndefined();
    expect(f.consentPack.privacyNotice.title.en).toBe('Part A — Privacy Notice: how we use your information');
  });

  it('self-registration: acceptance, document version and time are recorded; tracking ID, QR and confirmation e-mail', async () => {
    const cust = await t.customer();
    const pc = asProd(cust.c);
    const before = Date.now();
    const res = await register(pc, { relationship: 'self', patient: { firstName: 'Fatimah', lastName: 'Al-Harbi', dateOfBirth: yearsAgo(30), gender: 'female' } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const reg = res.body.registration as { id: string; trackingId: string };
    expect(reg.trackingId).toMatch(/^TRC-SA-(0[1-9]|1[0-2])\/\d{2}-\d{5}$/);
    const oc = (await t.db.query<{ version: string; status: string; signer_role: string; declaration_items: string[]; signed_at: Date; locale: string; c1: boolean; c4: boolean }>(
      `SELECT v.version, v.status, oc.signer_role, oc.declaration_items, oc.signed_at, oc.locale, oc.c1, oc.c4
         FROM order_consents oc JOIN consent_pack_versions v ON v.id = oc.pack_version_id WHERE oc.registration_id = $1`, [reg.id])).rows[0]!;
    expect(oc).toMatchObject({ version: '1.0', status: 'approved', signer_role: 'customer', declaration_items: ['1', '2', '3', '4'], c1: true, c4: true });
    expect(oc.signed_at.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect((await t.db.query(`SELECT 1 FROM questionnaire_answers WHERE registration_id = $1 AND section = 'residence'`, [reg.id])).rowCount).toBe(0);
    expect(await orderChecks(t.db, reg.id)).toMatchObject({ consentPack: true, consent: 'complete', sampleQuestionnaire: 'complete' });
    expect(decodeQrPng((await getBinary(t, pc, `/me/registrations/${reg.id}/qr.png`)).body)).toMatch(/#c2_/);
    expect((await t.db.query(`SELECT 1 FROM email_outbox WHERE kind = 'registration_confirmation' AND registration_id = $1`, [reg.id])).rowCount).toBe(1);
  });

  it('dependant registration: the parent or guardian accepts for the child, with the child agreement (7 and over)', async () => {
    const cust = await t.customer();
    const res = await register(asProd(cust.c), {}); // a 7-year-old child, mother, child agreement yes
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const oc = (await t.db.query<{ signer_role: string; guardian_relationship: string; child_agreement: string; version: string }>(
      `SELECT oc.signer_role, oc.guardian_relationship, oc.child_agreement, v.version FROM order_consents oc JOIN consent_pack_versions v ON v.id = oc.pack_version_id
        WHERE oc.registration_id = $1`, [res.body.registration.id])).rows[0]!;
    expect(oc).toEqual({ signer_role: 'guardian', guardian_relationship: 'mother', child_agreement: 'yes', version: '1.0' });
  });

  it('a residence section cannot be submitted with v1.0; an outdated text is refused', async () => {
    const cust = await t.customer();
    const pc = asProd(cust.c);
    const withRes = await register(pc, { questionnaire: { sample: { postalCode: '12286', hairTreatments4w: { answer: 'no' }, hairProducts48h: 'no' }, residence: { country: 'SA', regionId: 'SA-01', cityId: 'SA-01-riyadh' }, lifestyle: null } });
    expect(withRes.status).toBe(422);
    const f = (await pc.get('/me/registration-form?locale=en')).body;
    const stale = await register(pc, { consentPack: { packVersionId: f.consentPack.id, contentSha256: '0'.repeat(64), required: { C1: true, C2: true, C3: true, C4: true }, optional: { O1: false, O2: false, O3: false }, declaration: true, guardian: { relationship: 'mother', childAgreement: 'yes' } } });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('CONSENT_OUTDATED');
  });
});
