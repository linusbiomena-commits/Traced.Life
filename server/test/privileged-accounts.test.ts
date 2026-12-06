import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classify, deactivateApproved, deactivateSynthetic, inventory } from '../src/cli/privileged-accounts.ts';
import { GOOD_PASSWORD, setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Security hardening: privileged-account review. Read-only inventory; deactivation is a dry run unless
// confirmed, touches only synthetic (reserved-domain) seed/temporary accounts, never deletes, never touches a real
// domain, keeps the fixed UAT accounts, and refuses when no real-domain super admin would remain.

let t: TestEnv;
beforeAll(async () => { t = await setupTestApp(); });
afterAll(async () => t.close());

const D = '@preview.tracedmena.test';

describe('privileged-account review', () => {
  it('classifies by domain and name', () => {
    expect(classify('owner@tracedmena.life', ['super_admin'], 'active').category).toBe('real_domain_owner_to_confirm');
    expect(classify('owner@tracedmena.life', ['super_admin'], 'active').recommendation).not.toBe('deactivate');
    expect(classify(`uat-seed-admin${D}`, ['super_admin'], 'active')).toMatchObject({ category: 'seed_admin', recommendation: 'deactivate' });
    expect(classify(`uat-admin${D}`, ['admin'], 'active')).toMatchObject({ category: 'fixed_uat' });
    expect(classify(`uat-admin${D}`, ['super_admin'], 'active')).toMatchObject({ category: 'temporary_synthetic', recommendation: 'deactivate' });
    expect(classify(`superadmin-run123${D}`, ['super_admin'], 'active')).toMatchObject({ category: 'temporary_synthetic', recommendation: 'deactivate' });
    expect(classify(`superadmin-run123${D}`, ['super_admin'], 'deactivated').recommendation).toBe('none (already inactive)');
  });

  it('refuses production and refuses when no real-domain super admin would remain', async () => {
    await expect(deactivateSynthetic(t.db, 'production', true)).rejects.toThrow(/production/);
    await t.staff(['super_admin'], `journey-sa-lock${D}`);
    // The test database has no real-domain super admin yet.
    await t.db.query(`UPDATE users SET status = 'suspended' WHERE id IN (SELECT user_id FROM user_roles WHERE role_key = 'super_admin') AND email NOT LIKE '%.test'`);
    await expect(deactivateSynthetic(t.db, 'development', true)).rejects.toThrow(/lockout/);
  });

  it('dry run changes nothing; --yes deactivates only synthetic seed/temporary accounts and keeps history', async () => {
    const owner = await t.mfaStaff(['super_admin']); // staff_…@example.com is reserved too, so give the owner a real domain:
    await t.db.query(`UPDATE users SET email = 'owner.sec04@tracedmena.life' WHERE id = $1`, [owner.userId]);
    const seed = await t.staff(['super_admin'], `uat-seed-admin${D}`);
    const journey = await t.staff(['super_admin'], `superadmin-run9${D}`);
    const journeyAud = await t.staff(['auditor'], `auditor-run9${D}`);
    const fixed = await t.staff(['admin'], `uat-admin${D}`);
    const realAdmin = await t.mfaStaff(['admin']);
    await t.db.query(`UPDATE users SET email = 'ops.admin.sec04@tracedmena.life' WHERE id = $1`, [realAdmin.userId]);
    const auditBefore = Number((await t.db.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n);

    const dry = await deactivateSynthetic(t.db, 'development', false);
    expect(dry.done).toBe(0);
    const plannedIds = dry.planned.map((r) => r.id);
    expect(plannedIds).toEqual(expect.arrayContaining([seed.userId, journey.userId, journeyAud.userId]));
    expect(plannedIds).not.toContain(owner.userId);
    expect(plannedIds).not.toContain(realAdmin.userId);
    expect(plannedIds).not.toContain(fixed.userId);
    expect(Number((await t.db.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n)).toBe(auditBefore);
    expect((await t.db.query(`SELECT status FROM users WHERE id = $1`, [seed.userId])).rows[0].status).toBe('active');

    const run = await deactivateSynthetic(t.db, 'development', true);
    expect(run.done).toBe(run.planned.length);
    const status = async (id: string) => (await t.db.query(`SELECT status FROM users WHERE id = $1`, [id])).rows[0]?.status;
    for (const s of [seed, journey, journeyAud]) {
      expect(await status(s.userId)).toBe('deactivated');
      expect((await s.c.get('/auth/me')).status).toBe(401); // sessions revoked
      expect((await t.client().post('/auth/sign-in', { email: s.email, password: GOOD_PASSWORD })).status).toBe(401);
    }
    for (const s of [owner, realAdmin, fixed]) expect(await status(s.userId)).toBe('active');
    // Nothing deleted: users and roles remain; one audit entry per deactivation.
    expect(Number((await t.db.query(`SELECT count(*)::int AS n FROM user_roles WHERE user_id = $1 AND role_key = 'super_admin'`, [seed.userId])).rows[0].n)).toBe(1);
    const a = await t.db.query(`SELECT target_id FROM audit_logs WHERE action = 'staff.deactivated' AND user_agent = 'privileged-accounts-cli'`);
    expect(a.rows.map((r) => r.target_id)).toEqual(expect.arrayContaining([seed.userId, journey.userId, journeyAud.userId]));

    const inv = await inventory(t.db);
    expect(inv.find((r) => r.id === owner.userId)?.category).toBe('real_domain_owner_to_confirm');
    expect(inv.find((r) => r.id === fixed.userId)?.category).toBe('fixed_uat');
  });

  it('exact-list mode touches only listed accounts (incl. a listed non-reserved test-sink address), never unlisted or fixed UAT ones', async () => {
    const listedJourney = await t.staff(['super_admin'], `superadmin-list1${D}`);
    const unlistedJourney = await t.staff(['super_admin'], `superadmin-list2${D}`);
    const sink = await t.staff(['auditor'], `sink-${Date.now()}@example.com`);
    await t.db.query(`UPDATE users SET email = 'delivered+auditor.list@resend.dev' WHERE id = $1`, [sink.userId]);
    const fixed = await t.staff(['auditor'], `uat-auditor${D}`).catch(async () => ({ userId: (await t.db.query(`SELECT id FROM users WHERE email = $1`, [`uat-auditor${D}`])).rows[0].id as string }));
    const list = [`SuperAdmin-List1${D}`, 'delivered+auditor.list@resend.dev', `uat-auditor${D}`, 'missing@nowhere.example', '# comment', ''];

    await expect(deactivateApproved(t.db, 'production', list, true)).rejects.toThrow(/production/);
    await expect(deactivateApproved(t.db, 'development', ['', '# only a comment'], true)).rejects.toThrow(/empty/);

    const dry = await deactivateApproved(t.db, 'development', list, false);
    expect(dry.done).toBe(0);
    expect(dry.planned.map((r) => r.id).sort()).toEqual([listedJourney.userId, sink.userId].sort());
    expect(dry.notEligible).toEqual(expect.arrayContaining([`uat-auditor${D}`, 'missing@nowhere.example']));

    const run = await deactivateApproved(t.db, 'development', list, true);
    expect(run.done).toBe(2);
    const status = async (id: string) => (await t.db.query(`SELECT status FROM users WHERE id = $1`, [id])).rows[0]?.status;
    expect(await status(listedJourney.userId)).toBe('deactivated');
    expect(await status(sink.userId)).toBe('deactivated');
    expect(await status(unlistedJourney.userId)).toBe('active'); // looks synthetic, but not on the list
    expect(await status(fixed.userId)).toBe('active');
    expect((await listedJourney.c.get('/auth/me')).status).toBe(401);
  });

  it('exact-list mode refuses to remove the last real-domain super admin', async () => {
    const real = (await t.db.query(`SELECT u.email FROM users u JOIN user_roles r ON r.user_id = u.id
      WHERE r.role_key = 'super_admin' AND u.status = 'active' AND u.email NOT LIKE '%.test' AND u.email NOT LIKE '%example.com'`)).rows.map((r) => r.email as string);
    expect(real.length).toBeGreaterThan(0);
    await expect(deactivateApproved(t.db, 'development', real, false)).rejects.toThrow(/lockout/);
  });
});
