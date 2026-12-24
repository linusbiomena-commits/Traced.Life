import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { ROLES, STAFF_SIDE_ROLES, type RoleKey } from '../src/modules/rbac/catalogue.ts';
import { GOOD_PASSWORD, setupTestApp, totpCode, type TestEnv } from './helpers/test-app.ts';

// Owner policy (6 Dec 2026, migration 0028): two-step verification is OPTIONAL for every role. Nobody is forced to
// enrol; password sign-in reaches every authorised area. An account that has turned it on must ALWAYS complete its
// second step (no bypass), and can turn it off only with password + current code (or an unused recovery code).
// Role permissions are unchanged.

let t: TestEnv;
beforeAll(async () => {
  t = await setupTestApp();
  // Report areas are behind pilot flags; switch them on (nothing is uploaded) so every role's area is reachable.
  t.config.reports = { dir: path.join(os.tmpdir(), 'traced-optional-2fa'), maxBytes: 1024 * 1024, quotaBytes: 1024 * 1024, minFreeBytes: 0 };
  t.config.reportRelease = true;
  t.config.releasePolicy = 'two_person'; // the older flow (upload, second person); the default is tested in report-automatic-release.test.ts
});
afterAll(async () => t.close());

const ROUTES: Partial<Record<RoleKey, string>> = {
  collection_staff: '/staff/samples',
  home_visit_coordinator: '/staff/home-visits',
  lab_operator: '/lab/dashboard',
  mena_inventory: '/admin/mena/summary',
  report_reviewer: '/admin/report-review',
  physician_reviewer: '/admin/report-review',
  partner_report_viewer: '/staff/reports',
  partner_report_downloader: '/staff/reports',
  admin: '/admin/registrations',
  super_admin: '/admin/registrations',
  auditor: '/admin/audit-logs',
};
const errCode = (res: { body: unknown }) => String((res.body as { error?: { code?: string } })?.error?.code ?? '');

describe('optional two-step verification', () => {
  it('no role requires it, in the catalogue and in the database after migration 0028', async () => {
    for (const r of Object.keys(ROLES) as RoleKey[]) expect(ROLES[r].requiresMfa, r).toBe(false);
    expect(Object.keys(ROUTES).sort()).toEqual([...STAFF_SIDE_ROLES].sort());
    const { rows } = await t.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM roles WHERE requires_mfa = true`);
    expect(rows[0]!.n).toBe(0);
  });

  it('the old pilot switch has no effect; production accepts an environment that still sets it', () => {
    const base = { APP_ORIGIN: 'https://traced.example.sa', DATABASE_URL: 'postgres://x', TOKEN_HMAC_KEY: randomBytes(32).toString('base64'), DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
    const prod = { ...base, NODE_ENV: 'production', COOKIE_SECURE: 'true', MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_test_123', MAIL_FROM: 'TRACED <a@b.sa>', TRUSTED_PROXY_HOPS: '1', INTERNAL_CRON_SECRET: 'x'.repeat(32) };
    expect(() => loadConfig({ ...prod, PILOT_MFA_OPTIONAL: 'true' })).not.toThrow();
  });

  for (const [role, path] of Object.entries(ROUTES) as [RoleKey, string][]) {
    it(`${role}: password sign-in works without enrolment; once enrolled the code is always required`, async () => {
      try {
        for (const pilot of [true, false]) {
          t.config.pilotMfaOptional = pilot; // no effect either way
          const s = await t.staff([role], undefined, { mfa: false });
          expect((await s.c.get('/auth/me')).body.user.mfa).toEqual({ required: false, enrolled: false, verified: false });
          const before = await s.c.get(path);
          expect(errCode(before)).not.toMatch(/^MFA_/);
          expect(before.status, JSON.stringify(before.body)).toBe(200);
          if (pilot) continue;

          // Voluntary enrolment.
          const secret: string = (await s.c.post('/auth/mfa/setup')).body.secret;
          expect((await s.c.post('/auth/mfa/enable', { code: totpCode(secret) })).status).toBe(200);
          expect((await s.c.get(path)).status).toBe(200);

          // Password alone is no longer enough for this account.
          const c = t.client();
          expect((await c.post('/auth/sign-in', { email: s.email, password: GOOD_PASSWORD })).status).toBe(200);
          expect((await c.get('/auth/me')).body.user.mfa).toEqual({ required: true, enrolled: true, verified: false });
          const half = await c.get(path);
          expect(half.status).toBe(403);
          expect(half.body.error.code).toBe('MFA_REQUIRED');
          expect((await c.post('/auth/mfa/verify', { code: '000000' })).status).not.toBe(200);
          expect((await c.post('/auth/mfa/verify', { code: totpCode(secret, 1) })).status).toBe(200);
          expect((await c.get(path)).status).toBe(200);
        }
      } finally {
        t.config.pilotMfaOptional = false;
      }
    });
  }

  it('unauthorised areas stay closed without two-step (permissions unchanged)', async () => {
    const staff = await t.staff(['collection_staff']);
    expect((await staff.c.get('/admin/registrations')).status).toBe(403);
    const lab = await t.staff(['lab_operator']);
    expect((await lab.c.get('/admin/audit-logs')).status).toBe(403);
    const cust = await t.customer();
    expect((await cust.c.get('/auth/me')).body.user.mfa.required).toBe(false);
    expect((await cust.c.get('/admin/registrations')).status).toBe(403);
  });

  it('turning it off needs a verified session, the password and a current code; audited; other sessions end', async () => {
    const s = await t.mfaStaff(['admin']); // enrolled with the current step
    const other = t.client();
    expect((await other.post('/auth/sign-in', { email: s.email, password: GOOD_PASSWORD })).status).toBe(200);
    expect((await other.post('/auth/mfa/verify', { recoveryCode: s.recoveryCodes[0] })).status).toBe(200);

    // A password-only session cannot turn it off.
    const half = t.client();
    await half.post('/auth/sign-in', { email: s.email, password: GOOD_PASSWORD });
    expect(errCode(await half.post('/auth/mfa/disable', { password: GOOD_PASSWORD, code: totpCode(s.secret, 1) }))).toBe('MFA_NOT_VERIFIED');
    // Wrong password, then wrong code.
    expect((await s.c.post('/auth/mfa/disable', { password: 'Wrong-password-123!', code: totpCode(s.secret, 1) })).status).toBe(401);
    expect((await s.c.post('/auth/mfa/disable', { password: GOOD_PASSWORD, code: '000000' })).status).not.toBe(200);
    expect((await t.db.query(`SELECT mfa_enabled_at FROM users WHERE id = $1`, [s.userId])).rows[0].mfa_enabled_at).not.toBeNull();

    const ok = await s.c.post('/auth/mfa/disable', { password: GOOD_PASSWORD, code: totpCode(s.secret, 1) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const row = (await t.db.query(`SELECT mfa_enabled_at, mfa_totp_secret_enc FROM users WHERE id = $1`, [s.userId])).rows[0];
    expect(row).toEqual({ mfa_enabled_at: null, mfa_totp_secret_enc: null });
    expect(Number((await t.db.query(`SELECT count(*)::int AS n FROM mfa_recovery_codes WHERE user_id = $1`, [s.userId])).rows[0].n)).toBe(0);
    expect((await other.get('/auth/me')).status).toBe(401); // other sessions ended
    const a = await t.db.query(`SELECT outcome FROM audit_logs WHERE action = 'auth.mfa_disabled' AND target_id = $1 ORDER BY id`, [s.userId]);
    expect(a.rows.map((r) => r.outcome)).toEqual(['failure', 'failure', 'success']);
    expect((await s.c.get('/admin/registrations')).status).toBe(200); // the current (rotated) session continues

    // Afterwards the password alone signs in again.
    const c = t.client();
    expect((await c.post('/auth/sign-in', { email: s.email, password: GOOD_PASSWORD })).status).toBe(200);
    expect((await c.get('/admin/registrations')).status).toBe(200);
  });

  it('an unused recovery code can replace the authenticator code to turn it off', async () => {
    const s = await t.staff(['report_reviewer'], undefined, { mfa: false });
    const secret: string = (await s.c.post('/auth/mfa/setup')).body.secret;
    const enable = await s.c.post('/auth/mfa/enable', { code: totpCode(secret) });
    const recovery: string = enable.body.recoveryCodes[0];
    expect((await s.c.post('/auth/mfa/disable', { password: GOOD_PASSWORD, recoveryCode: recovery })).status).toBe(200);
    expect((await s.c.get('/auth/me')).body.user.mfa).toEqual({ required: false, enrolled: false, verified: false });
  });
});
