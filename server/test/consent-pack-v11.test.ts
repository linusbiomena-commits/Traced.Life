import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { packSource } from '../src/content/consent-pack/index.ts';
import * as V10 from '../src/content/consent-pack/lbm-trc-con-001-v1.0.ts';
import * as V11 from '../src/content/consent-pack/lbm-trc-con-001-v1.1.ts';
import { packContentSha256 } from '../src/modules/consents/pack.ts';
import { planPackPublish, publishPack, withheldReference } from '../src/modules/consents/publish-pack.ts';
import { registrationReadiness } from '../src/modules/settings/customer-registration.ts';
import { register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, TestClient, type TestEnv } from './helpers/test-app.ts';

// Owner instruction (8 Dec 2026): "there is no id check by collection staff and change sex at birth to gender".
// v1.1 = v1.0 with exactly those two changes; production keeps serving v1.0 until v1.1 is published with its own
// approval record, and orders signed on v1.0 stay on v1.0. Synthetic data only.

let t: TestEnv;
let superAdmin: Awaited<ReturnType<TestEnv['staff']>>;
let prodApp: ReturnType<typeof createApp>;
let prodDeps: TestEnv['deps'];
beforeAll(async () => {
  t = await setupTestApp();
  superAdmin = await t.staff(['super_admin']);
  prodDeps = { ...t.deps, config: { ...t.config, env: 'production' as const, consentPack: true, consentPackRevision: 'r2' as const } };
  prodApp = createApp(prodDeps);
}, 120_000);
afterAll(async () => t.close());

const asProd = (c: TestClient) => { const p = new TestClient(prodApp, '198.51.100.231'); p.cookie = c.cookie; p.csrf = c.csrf; return p; };
/** v1.0 with the gender wording changed by plain text replacement (independent of the v1.1 implementation). */
const regendered = <V>(o: V): V => JSON.parse(JSON.stringify(o).split('Sex at birth').join('Gender').split('sex at birth').join('gender').split('الجنس عند الولادة').join('الجنس'));
const all = (o: unknown) => JSON.stringify(o);

describe('v1.1 text: v1.0 with exactly the two owner changes', () => {
  it('is version 1.1, based on v1.0, with its change history', () => {
    expect(V11.PACK).toMatchObject({ reference: 'LBM-TRC-CON-001', version: '1.1', sourceVersion: '1.0', sourceSha256: V10.PACK.sourceSha256 });
    expect(V11.CHANGE_HISTORY.map((c) => c.id)).toEqual(['v1.1-1', 'v1.1-2']);
  });

  it('has no "Identity check" row and no "sex at birth" in English or Arabic', () => {
    const s = all([V11.PRIVACY_NOTICE, V11.CONSENT_FORM, V11.QUESTIONNAIRE, V11.PART_D]);
    expect(s).not.toMatch(/Identity check|التحقق من الهوية|sex at birth|Sex at birth|الجنس عند الولادة/);
    const label = V11.QUESTIONNAIRE.section1.items.find((i) => i.key === 'gender')!;
    expect(label.text).toEqual({ en: 'Gender', ar: 'الجنس' });
    expect(all(V11.CONSENT_FORM)).toContain('(Kit ID, gender, date of birth,');
    // Unrelated identity wording is unchanged.
    expect(all(V11.PRIVACY_NOTICE)).toContain('Full name as on ID');
    expect(all(V11.PRIVACY_NOTICE)).toContain('We may ask you to confirm your identity');
  });

  it('nothing else differs from v1.0', () => {
    const tableIdx = V10.PRIVACY_NOTICE.blocks.findIndex((b) => b.kind === 'table' && b.rows.some((r) => r[0]!.en === 'Identity check'));
    const v10Without = { ...V10.PRIVACY_NOTICE, blocks: V10.PRIVACY_NOTICE.blocks.map((b, i) => (i !== tableIdx || b.kind !== 'table' ? b : { ...b, rows: b.rows.filter((r) => r[0]!.en !== 'Identity check') })) };
    expect(V11.PRIVACY_NOTICE).toEqual(regendered(v10Without));
    expect(V11.CONSENT_FORM).toEqual(regendered(V10.CONSENT_FORM));
    expect(V11.QUESTIONNAIRE).toEqual(regendered(V10.QUESTIONNAIRE));
    expect(V11.PART_D).toBe(V10.PART_D);
    expect(packContentSha256(packSource('v1.1'))).not.toBe(packContentSha256(packSource('v1.0')));
  });
});

describe('production: v1.0 until v1.1 is published; then v1.1 for new orders only', () => {
  it('serves v1.0 while only v1.0 is published, and switches to v1.1 after its publication', async () => {
    const p10 = await planPackPublish(t.db, { publisherEmail: superAdmin.email, target: 'development', approvalReference: withheldReference(new Date(), 'v1.0') });
    await publishPack(t.db, p10);
    const cust = await t.customer();
    expect((await asProd(cust.c).get('/me/registration-form?locale=en')).body.consentPack.version).toBe('1.0');
    const old = await register(asProd(cust.c), { relationship: 'self', patient: { firstName: 'Huda', lastName: 'Al-Otaibi', dateOfBirth: yearsAgo(31), gender: 'female' } });
    expect(old.status, JSON.stringify(old.body)).toBe(201);
    expect((await registrationReadiness(prodDeps)).consents.pack).toMatchObject({ version: '1.0', ready: true });

    const ref = withheldReference(new Date('2026-12-08T00:00:00Z'), 'v1.1');
    expect(ref).toContain('Publication of v1.1');
    const plan = await planPackPublish(t.db, { publisherEmail: superAdmin.email, target: 'development', approvalReference: ref, revision: 'v1.1' });
    expect(plan).toMatchObject({ version: '1.1', revision: 'v1.1' });
    const { id } = await publishPack(t.db, plan);
    const row = (await t.db.query<{ status: string; change_history: unknown[] }>('SELECT status, change_history FROM consent_pack_versions WHERE id = $1', [id])).rows[0]!;
    expect(row.status).toBe('approved');
    expect(row.change_history).toHaveLength(2);
    const audit = (await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_logs WHERE action = 'consent_pack.published' AND target_id = $1`, [id])).rows[0]!;
    expect(audit.metadata).toMatchObject({ version: '1.1', basedOn: '1.0', changesFromV10: expect.any(Array) });
    await expect(planPackPublish(t.db, { publisherEmail: superAdmin.email, target: 'development', approvalReference: ref, revision: 'v1.1' })).rejects.toThrow(/already stored/);

    const f = (await asProd(cust.c).get('/me/registration-form?locale=en')).body.consentPack;
    expect(f).toMatchObject({ version: '1.1', status: 'approved', declarationItems: ['1', '2', '3', '4'] });
    expect(all([f.privacyNotice, f.consentForm, f.questionnaire])).not.toMatch(/Identity check|sex at birth/i); // (the change history quotes the old wording)
    expect((await registrationReadiness(prodDeps)).consents.pack).toMatchObject({ version: '1.1', ready: true });
    const fresh = await register(asProd(cust.c), { relationship: 'self', patient: { firstName: 'Huda', lastName: 'Al-Otaibi', dateOfBirth: yearsAgo(31), gender: 'female' } });
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(201);
    const versions = (await t.db.query<{ id: string; version: string }>(
      `SELECT oc.registration_id AS id, v.version FROM order_consents oc JOIN consent_pack_versions v ON v.id = oc.pack_version_id WHERE oc.registration_id = ANY($1)`,
      [[old.body.registration.id, fresh.body.registration.id]])).rows;
    expect(Object.fromEntries(versions.map((r) => [r.id, r.version]))).toEqual({ [old.body.registration.id]: '1.0', [fresh.body.registration.id]: '1.1' });
  });
});
