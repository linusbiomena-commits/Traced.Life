import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { isReservedTestEmail } from '../src/lib/synthetic.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Security hardening (6 Dec 2026): the simulated identity check ("Verified / Failed" without a document)
// must never act on a real customer's record. It needs the development flag (refused in production) AND an order whose
// customer account uses an IETF-reserved test domain. Real verification paths are unchanged. Customers here use a
// memory mailer: nothing is sent.

let t: TestEnv;
let branch: string;
let staff: Awaited<ReturnType<TestEnv['staff']>>;
const ADULT = { relationship: 'self', patient: { firstName: 'Sim', lastName: 'Guard', dateOfBirth: yearsAgo(30), gender: 'female' } };

beforeAll(async () => {
  t = await setupTestApp();
  branch = (await t.db.query<{ id: string }>(`SELECT id FROM collection_branches WHERE code = 'DEV-RUH-01'`)).rows[0]!.id;
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch);
}, 120_000);
afterAll(async () => t.close());

async function scanFor(email: string) {
  const cust = await t.customer(email);
  const res = await register(cust.c, ADULT);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const regId = res.body.registration.id as string;
  const png = await getBinary(t, cust.c, `/me/registrations/${regId}/qr.png`);
  const v = (await staff.c.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: branch })).body;
  expect(v.qrValid, JSON.stringify(v)).toBe(true);
  return { v, regId, cust };
}
const simulate = (sid: string) => staff.c.post(`/staff/collection-sessions/${sid}/identity/dev`, { outcome: 'verified' });
const verificationRows = async (regId: string) =>
  Number((await t.db.query(`SELECT count(*)::int AS n FROM identity_verifications WHERE registration_id = $1 AND method = 'dev_simulated'`, [regId])).rows[0].n);
const tag = () => randomBytes(4).toString('hex');

describe('identity simulation guard', () => {
  it('recognises only IETF-reserved test domains as synthetic', () => {
    for (const e of ['a@preview.tracedmena.test', 'x@example.com', 'y@sub.example.org', 'z@foo.example', 'q@x.invalid', 'w@host.localhost'])
      expect(isReservedTestEmail(e), e).toBe(true);
    for (const e of ['a@tracedmena.life', 'b@gmail.com', 'c@example.com.sa', 'd@notexample.com', 'e@test.com', 'f@x.testing', '', null, 'noat', '@example.com'])
      expect(isReservedTestEmail(e as string), String(e)).toBe(false);
  });

  it('production refuses the development flag outright', () => {
    const base = { APP_ORIGIN: 'https://traced.example.sa', DATABASE_URL: 'postgres://x', TOKEN_HMAC_KEY: randomBytes(32).toString('base64'), DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
    const prod = { ...base, NODE_ENV: 'production', COOKIE_SECURE: 'true', MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_test_123', MAIL_FROM: 'TRACED <a@b.sa>', TRUSTED_PROXY_HOPS: '1', INTERNAL_CRON_SECRET: 'x'.repeat(32) };
    expect(() => loadConfig({ ...prod, DEV_IDENTITY_VERIFICATION: 'true' })).toThrow(/DEV_IDENTITY_VERIFICATION/);
    expect(loadConfig(prod).devIdentityVerification).toBe(false);
  });

  it('a non-synthetic customer: control hidden, request refused and audited, nothing recorded', async () => {
    t.config.devIdentityVerification = true;
    const { v, regId } = await scanFor(`real.customer.${tag()}@tracedmena.life`);
    expect(v.devVerificationAvailable).toBe(false);
    const res = await simulate(v.collectionSessionId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SIMULATION_NOT_ALLOWED');
    expect(await verificationRows(regId)).toBe(0);
    const audit = await t.db.query(`SELECT outcome FROM audit_logs WHERE action = 'identity.dev_simulation_refused' AND target_id = $1`, [v.collectionSessionId]);
    expect(audit.rows).toEqual([{ outcome: 'denied' }]);
    // The refused simulation records nothing (identity is no longer a collection requirement since 7 Dec 2026).
    const after = (await staff.c.get(`/staff/collection-sessions/${v.collectionSessionId}`)).body;
    expect(after.identityVerification.status).not.toBe('verified');
  });

  it('a synthetic test account in the pilot: control shown and usable', async () => {
    t.config.devIdentityVerification = true;
    const { v, regId } = await scanFor(`uat-sim-${tag()}@preview.tracedmena.test`);
    expect(v.devVerificationAvailable).toBe(true);
    expect((await simulate(v.collectionSessionId)).status).toBe(200);
    expect(await verificationRows(regId)).toBe(1);
  });

  it('flag off: hidden and 404 even for a synthetic account', async () => {
    t.config.devIdentityVerification = false;
    try {
      const { v, regId } = await scanFor(`uat-sim-${tag()}@preview.tracedmena.test`);
      expect(v.devVerificationAvailable).toBe(false);
      expect((await simulate(v.collectionSessionId)).status).toBe(404);
      expect(await verificationRows(regId)).toBe(0);
    } finally {
      t.config.devIdentityVerification = true;
    }
  });

  it('collection no longer depends on an identity check (owner decision 7 Dec 2026), simulated or not', async () => {
    t.config.devIdentityVerification = true;
    const { v, cust } = await scanFor(`uat-sim-${tag()}@preview.tracedmena.test`);
    expect((await simulate(v.collectionSessionId)).status).toBe(200);
    await t.db.query(`UPDATE users SET email = $2 WHERE id = $1`, [cust.userId, `moved.${tag()}@tracedmena.life`]);
    const res = await staff.c.post(`/staff/collection-sessions/${v.collectionSessionId}/collect`, {
      instructionsId: v.collectionInstructions.id, checklist: v.collectionInstructions.checklist.map((i: { id: string }) => i.id), collectionArea: 'back_of_head',
    });
    expect(res.body.error?.code).not.toBe('IDENTITY_NOT_VERIFIED');
  });
});
