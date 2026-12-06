import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLES, STAFF_SIDE_ROLES, type RoleKey } from '../src/modules/rbac/catalogue.ts';
import { GOOD_PASSWORD, setupTestApp, totpCode, type TestEnv } from './helpers/test-app.ts';

// Security hardening (6 Dec 2026): two-step verification is mandatory for EVERY staff-side role,
// enforced by the server (requirePermission → assertMfa), not only by the portal. Partner Staff joined the list in
// migration 0027. Protected operations are refused until the account has enrolled AND verified in this session.

let t: TestEnv;
beforeAll(async () => { t = await setupTestApp(); });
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

describe('mandatory two-step verification for staff', () => {
  it('every staff-side role requires it in the catalogue; customers do not', () => {
    for (const r of STAFF_SIDE_ROLES) expect(ROLES[r].requiresMfa, r).toBe(true);
    expect(ROLES.customer.requiresMfa).toBe(false);
    expect(Object.keys(ROUTES).sort()).toEqual([...STAFF_SIDE_ROLES].sort());
  });

  for (const [role, path] of Object.entries(ROUTES) as [RoleKey, string][]) {
    it(`${role}: refused until enrolled, refused again after a password-only sign-in, allowed after the code`, async () => {
      t.config.pilotMfaOptional = false;
      const s = await t.staff([role], undefined, { mfa: false });
      const before = await s.c.get(path);
      expect(before.status).toBe(403);
      expect(before.body.error.code).toBe('MFA_SETUP_REQUIRED');

      // Self-service enrolment is allowed from the password session (no lockout).
      const secret: string = (await s.c.post('/auth/mfa/setup')).body.secret;
      expect((await s.c.post('/auth/mfa/enable', { code: totpCode(secret) })).status).toBe(200);
      expect(String((await s.c.get(path)).body?.error?.code ?? '')).not.toMatch(/^MFA_/);

      // A new sign-in with only the password is not enough.
      const c = t.client();
      expect((await c.post('/auth/sign-in', { email: s.email, password: GOOD_PASSWORD })).status).toBe(200);
      const half = await c.get(path);
      expect(half.status).toBe(403);
      expect(half.body.error.code).toBe('MFA_REQUIRED');
      expect((await c.post('/auth/mfa/verify', { code: totpCode(secret, 1) })).status).toBe(200);
      expect(String((await c.get(path)).body?.error?.code ?? '')).not.toMatch(/^MFA_/);
    });
  }

  it('the database seed agrees after migration 0027', async () => {
    const { rows } = await t.db.query<{ key: string }>(`SELECT key FROM roles WHERE requires_mfa = false ORDER BY key`);
    expect(rows.map((r) => r.key)).toEqual(['customer']);
  });
});
