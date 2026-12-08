import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';
import { authorizePartnerBranches } from '../src/modules/identifiers/branch-authorize.ts';

// Owner-approved bulk activation + authorisation (8 Dec 2026). Synthetic partner and branches only.
let t: TestEnv;
const ids: Record<string, string> = {};
const opts = { partnerCode: 'TSTAUTH', services: { collection: true, dropoff: true, home: false }, excludeExternalRefs: ['ref-excluded'], reason: 'synthetic owner approval reference' };
const row = async (code: string) => (await t.db.query('SELECT active, traced_collection, traced_dropoff, traced_home, traced_authorized_at FROM collection_branches WHERE code = $1', [code])).rows[0];
const audits = async (action: string) => Number((await t.db.query(
  `SELECT count(*) AS n FROM audit_logs WHERE action = $1 AND target_id = ANY($2::text[])`, [action, Object.values(ids)])).rows[0].n);

beforeAll(async () => {
  t = await setupTestApp();
  await t.db.query(`INSERT INTO partners (code, name_en, name_ar) VALUES ('TSTAUTH', 'Synthetic auth partner', 'شريك تجريبي') ON CONFLICT (code) DO NOTHING`);
  for (const [code, ref, active, home] of [['TSA-01', 'ref-a', false, false], ['TSA-02', 'ref-excluded', false, false], ['TSA-03', 'ref-c', true, true]] as const) {
    ids[code] = (await t.db.query<{ id: string }>(
      `INSERT INTO collection_branches (code, partner_id, external_ref, name_en, name_ar, city_en, city_ar, active, traced_home)
       VALUES ($1, (SELECT id FROM partners WHERE code = 'TSTAUTH'), $2, '[TEST] ' || $1, '[تجريبي] ' || $1, 'Riyadh', 'الرياض', $3, $4) RETURNING id`,
      [code, ref, active, home])).rows[0]!.id;
  }
}, 120_000);
afterAll(async () => t.close());

describe('bulk branch authorisation', () => {
  it('dry run changes nothing and writes no audit', async () => {
    const r = await authorizePartnerBranches(t.db, { ...opts, dryRun: true });
    expect(r).toMatchObject({ considered: 3, activated: 1, authorizationChanged: 2, excluded: [{ code: 'TSA-02' }] });
    expect((await row('TSA-01')).active).toBe(false);
    expect(await audits('branch.activated')).toBe(0);
  });

  it('activates and authorises, keeps the excluded branch, never narrows services, audits each change', async () => {
    const r = await authorizePartnerBranches(t.db, { ...opts, dryRun: false });
    expect(r).toMatchObject({ activated: 1, authorizationChanged: 2, unchanged: 0 });
    expect(await row('TSA-01')).toMatchObject({ active: true, traced_collection: true, traced_dropoff: true, traced_home: false });
    expect((await row('TSA-01')).traced_authorized_at).not.toBeNull();
    expect(await row('TSA-02')).toMatchObject({ active: false, traced_collection: false, traced_dropoff: false });
    expect(await row('TSA-03')).toMatchObject({ active: true, traced_home: true, traced_collection: true });
    expect(await audits('branch.activated')).toBe(1);
    expect(await audits('branch.authorization_changed')).toBe(2);
  });

  it('is idempotent', async () => {
    const r = await authorizePartnerBranches(t.db, { ...opts, dryRun: false });
    expect(r).toMatchObject({ activated: 0, authorizationChanged: 0, unchanged: 2 });
    expect(await audits('branch.authorization_changed')).toBe(2);
  });

  it('refuses without a reason or a service', async () => {
    await expect(authorizePartnerBranches(t.db, { ...opts, reason: 'short', dryRun: true })).rejects.toThrow();
    await expect(authorizePartnerBranches(t.db, { ...opts, services: { collection: false, dropoff: false, home: false }, dryRun: true })).rejects.toThrow();
  });
});
