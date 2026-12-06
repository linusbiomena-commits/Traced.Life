import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GOOD_PASSWORD, setupTestApp, totpCode, type TestEnv } from './helpers/test-app.ts';

// Owner decision (6 Dec 2026): two-step verification is optional. Accounts WITHOUT it confirm their password
// (POST /auth/reauth) before a sensitive action; the confirmation is bound to the session, lasts at most five
// minutes, covers one action, is rate limited and audited. Accounts WITH two-step keep the fresh authenticator code.
// Report release/revoke cases live in report-release.test.ts; this file covers the two-step reset and the export.

let t: TestEnv;
beforeAll(async () => { t = await setupTestApp(); });
afterAll(async () => t.close());

const reason = 'Lost phone, identity confirmed by phone call';
const today = new Date().toISOString().slice(0, 10);

describe('password confirmation for sensitive actions (accounts without two-step)', () => {
  it('two-step reset: refused without confirmation, allowed with one, consumed after one use; audited', async () => {
    const sa = await t.staff(['super_admin']);
    const lab = await t.mfaStaff(['lab_operator']);
    const lab2 = await t.mfaStaff(['lab_operator']);
    expect((await sa.c.post(`/admin/staff/${lab.userId}/mfa-reset`, { reason })).body.error.code).toBe('REAUTH_REQUIRED');
    const bad = await sa.c.post('/auth/reauth', { password: 'not-the-password-1', action: 'staff.mfa_reset' });
    expect(bad.status).toBe(401);
    expect((await sa.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'staff.mfa_reset' })).status).toBe(200);
    const ok = await sa.c.post(`/admin/staff/${lab.userId}/mfa-reset`, { reason });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await sa.c.post(`/admin/staff/${lab2.userId}/mfa-reset`, { reason })).body.error.code).toBe('REAUTH_REQUIRED'); // used up
    const actions = (await t.db.query(`SELECT action, outcome FROM audit_logs WHERE actor_user_id = $1 AND action LIKE 'auth.reauth%' ORDER BY id`, [sa.userId])).rows;
    expect(actions).toEqual([
      { action: 'auth.reauthenticated', outcome: 'failure' },
      { action: 'auth.reauthenticated', outcome: 'success' },
      { action: 'auth.reauth_used', outcome: 'success' },
    ]);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE actor_user_id = $1 AND action = 'staff.mfa_reset_denied'`, [sa.userId])).rows[0].n).toBe(2);
  });

  it('personal-data export works for a super admin without two-step after a confirmation (audited)', async () => {
    const sa = await t.staff(['super_admin']);
    const body = { from: today, to: today, reason: 'Synthetic export for verification', fields: ['gender'] };
    expect((await sa.c.post('/admin/exports/personal-data', body)).body.error.code).toBe('REAUTH_REQUIRED');
    await sa.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'report.exported_pii' });
    const res = await sa.c.post('/admin/exports/personal-data', body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE actor_user_id = $1 AND action = 'auth.reauth_used' AND metadata->>'for' = 'report.exported_pii'`, [sa.userId])).rowCount).toBe(1);
  });

  it('an enrolled super admin keeps the authenticator code; the password route refuses them', async () => {
    const sa = await t.mfaStaff(['super_admin']);
    const lab = await t.mfaStaff(['lab_operator']);
    expect((await sa.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'staff.mfa_reset' })).body.error.code).toBe('REAUTH_USE_AUTHENTICATOR');
    expect((await sa.c.post(`/admin/staff/${lab.userId}/mfa-reset`, { reason })).body.error.code).toBe('FRESH_CODE_REQUIRED');
    expect((await sa.c.post(`/admin/staff/${lab.userId}/mfa-reset`, { reason, code: totpCode(sa.secret, 1) })).status).toBe(200);
  });

  it('a confirmation grants no permission: an admin without admin.manage is still refused', async () => {
    const admin = await t.staff(['admin']);
    const lab = await t.mfaStaff(['lab_operator']);
    await admin.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'staff.mfa_reset' });
    expect((await admin.c.post(`/admin/staff/${lab.userId}/mfa-reset`, { reason })).status).toBe(403);
    await admin.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'report.exported_pii' });
    expect((await admin.c.post('/admin/exports/personal-data', { from: today, to: today, reason: 'Synthetic export attempt', fields: ['gender'] })).status).toBe(403);
  });

  it('a confirmation given for one action is refused for another, and is not used up by the refusal', async () => {
    const sa = await t.staff(['super_admin']);
    const lab = await t.mfaStaff(['lab_operator']);
    const body = { from: today, to: today, reason: 'Synthetic export for verification', fields: ['gender'] };
    expect((await sa.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'report.exported_pii' })).status).toBe(200);
    expect((await sa.c.post(`/admin/staff/${lab.userId}/mfa-reset`, { reason })).body.error.code).toBe('REAUTH_REQUIRED');
    expect((await sa.c.post('/admin/exports/personal-data', body)).status).toBe(200); // still valid for the export
    expect((await sa.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'not.an.action' })).status).toBe(422);
    expect((await sa.c.post('/auth/reauth', { password: GOOD_PASSWORD })).status).toBe(422); // action is required
  });

  it('password confirmation is rate limited (5 per 15 minutes per account)', async () => {
    const sa = await t.staff(['super_admin']);
    for (let i = 0; i < 5; i += 1) expect((await sa.c.post('/auth/reauth', { password: `wrong-password-${i}x`, action: 'staff.mfa_reset' })).status).toBe(401);
    expect((await sa.c.post('/auth/reauth', { password: GOOD_PASSWORD, action: 'staff.mfa_reset' })).status).toBe(429);
  });
});
