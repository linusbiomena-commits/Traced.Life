import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setUatSharedPassword, UAT_DOMAIN } from '../src/cli/set-uat-password.ts';
import { GOOD_PASSWORD, setupTestApp, type TestEnv } from './helpers/test-app.ts';

let t: TestEnv;
beforeAll(async () => { t = await setupTestApp(); });
afterAll(async () => t.close());

const SHARED = 'Shared uat pass 2026!';

describe('set-uat-password CLI (restricted preview)', () => {
  it('refuses production and weak passwords', async () => {
    await expect(setUatSharedPassword(t.db, 'production', SHARED)).rejects.toThrow(/production/);
    await expect(setUatSharedPassword(t.db, 'development', 'short')).rejects.toThrow(/TOO_SHORT/);
    await expect(setUatSharedPassword(t.db, 'development', '')).rejects.toThrow(/TOO_SHORT/);
    await expect(setUatSharedPassword(t.db, 'development', 'xx uat-reviewer xx')).rejects.toThrow(/account name/);
  });

  it('sets the password only on allowlisted active non-super-admin uat accounts, revokes sessions, audits', async () => {
    const reviewer = await t.staff(['report_reviewer'], `uat-reviewer${UAT_DOMAIN}`);
    const mena = await t.staff(['mena_inventory'], `uat-mena${UAT_DOMAIN}`);
    const lab = await t.staff(['lab_operator'], `uat-lab${UAT_DOMAIN}`);
    await t.db.query(`UPDATE users SET status = 'deactivated' WHERE id = $1`, [lab.userId]);
    const sa = await t.staff(['super_admin'], `uat-admin${UAT_DOMAIN}`); // allowlisted name but super admin → skipped
    const other = await t.staff(['report_reviewer'], `someone-else${UAT_DOMAIN}`); // not on the allowlist

    const out = await setUatSharedPassword(t.db, 'development', SHARED);
    const res = Object.fromEntries(out.map((o) => [o.local, o.result]));
    expect(res['uat-reviewer']).toMatch(/^set \(sessions revoked: [1-9]/);
    expect(res['uat-mena']).toMatch(/^set/);
    expect(res['uat-lab']).toBe('skipped (deactivated)');
    expect(res['uat-admin']).toBe('skipped (super admin)');
    expect(res['uat-physician']).toBe('not found');

    // Old sessions are gone; the shared password works; the old one no longer does.
    expect((await reviewer.c.get('/auth/me')).status).toBe(401);
    expect((await t.client().post('/auth/sign-in', { email: reviewer.email, password: SHARED })).status).toBe(200);
    expect((await t.client().post('/auth/sign-in', { email: mena.email, password: GOOD_PASSWORD })).status).toBe(401);
    // Untouched: super admin, deactivated, non-allowlisted.
    for (const s of [sa, other]) expect((await t.client().post('/auth/sign-in', { email: s.email, password: GOOD_PASSWORD })).status).toBe(200);
    expect((await t.client().post('/auth/sign-in', { email: other.email, password: SHARED })).status).toBe(401);

    const a = await t.db.query(`SELECT target_id FROM audit_logs WHERE action = 'auth.uat_shared_password_set' ORDER BY target_id`);
    expect(a.rows.map((r) => r.target_id).sort()).toEqual([reviewer.userId, mena.userId].sort());
    expect(JSON.stringify(a.rows)).not.toContain(SHARED);
  });
});
