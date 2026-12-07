import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setUatSharedPassword, UatPasswordRefused } from '../src/cli/set-uat-password.ts';
import type { Deps } from '../src/context.ts';
import { assertDatabaseEnvironment, databaseEnvironment, environmentProblem } from '../src/lib/environment.ts';
import { seedDevData } from '../src/modules/dev/seed.ts';
import { generateKits, kitQrUrl, kitToken, kitTokenPrefix, parseKitCode, resolveKit } from '../src/modules/identifiers/kits.ts';
import { extractCustomerToken, newCustomerToken } from '../src/modules/qr/qr.service.ts';
import { assignBranch } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// 7 Dec 2026 (production preparation): pilot and production must never be confused.
//  * Migration 0036: each database is marked 'pilot' or 'production' once and permanently. A production server only
//    runs on the database marked 'production'; any other server, development seeding and the UAT tools refuse it.
//  * QR generations: pilot/development tokens are "k1_" (kit) and "c1_" (order); production issues "k2_" / "c2_" and
//    refuses every pilot-generation code with PILOT_QR_NOT_VALID, so a printed pilot label can never resolve to an
//    unrelated production kit or order.

let t: TestEnv;
let prodDeps: Deps;
let adminId = '';
const meta = () => ({ actorUserId: adminId, actorRole: 'admin', ip: null, userAgent: null, requestId: randomUUID() });
beforeAll(async () => {
  t = await setupTestApp();
  prodDeps = { ...t.deps, config: { ...t.config, env: 'production' } };
  adminId = (await t.staff(['admin'])).userId;
}, 120_000);
afterAll(async () => t.close());

describe('database environment marker (migration 0036)', () => {
  it('pairing rules: production only with production; nothing else with production', () => {
    expect(environmentProblem('production', 'production')).toBeNull();
    expect(environmentProblem('production', 'pilot')).toMatch(/marked 'pilot'/);
    expect(environmentProblem('production', null)).toMatch(/not marked/);
    expect(environmentProblem('development', 'production')).toMatch(/never use/);
    expect(environmentProblem('test', 'production')).toMatch(/never use/);
    expect(environmentProblem('development', 'pilot')).toBeNull();
    expect(environmentProblem('development', null)).toBeNull();
  });

  it('an unmarked database: a production server refuses to start, a development server starts', async () => {
    expect(await databaseEnvironment(t.db)).toBeNull();
    await expect(assertDatabaseEnvironment(t.db, 'production')).rejects.toThrow(/Refusing to start: .*not marked/);
    await expect(assertDatabaseEnvironment(t.db, 'development')).resolves.toBeUndefined();
  });

  it('the pilot marker: a production server refuses the pilot database; the marker cannot be changed or removed', async () => {
    const c = await t.db.connect();
    try {
      await c.query('BEGIN');
      await c.query(`INSERT INTO deployment_environment (environment, marked_by) VALUES ('pilot', 'test')`);
      expect(await databaseEnvironment(c)).toBe('pilot');
      await expect(assertDatabaseEnvironment(c, 'production')).rejects.toThrow(/marked 'pilot'/);
      await expect(assertDatabaseEnvironment(c, 'development')).resolves.toBeUndefined();
      for (const sql of [`UPDATE deployment_environment SET environment = 'production'`, 'DELETE FROM deployment_environment', 'TRUNCATE deployment_environment']) {
        await c.query('SAVEPOINT s');
        await expect(c.query(sql)).rejects.toMatchObject({ code: 'TRX20' });
        await c.query('ROLLBACK TO SAVEPOINT s');
      }
      await c.query('SAVEPOINT s');
      await expect(c.query(`INSERT INTO deployment_environment (environment, marked_by) VALUES ('production', 'test')`)).rejects.toMatchObject({ code: '23505' });
      await c.query('ROLLBACK TO SAVEPOINT s');
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    expect(await databaseEnvironment(t.db)).toBeNull();
  });
});

describe('QR generations: pilot codes are never valid in production', () => {
  it('pilot/development issue c1_/k1_; production issues c2_/k2_; both formats are recognised (the server decides)', () => {
    expect(newCustomerToken()).toMatch(/^c1_[A-Za-z0-9_-]{43}$/);
    expect(newCustomerToken(t.config)).toMatch(/^c1_/);
    expect(newCustomerToken(prodDeps.config)).toMatch(/^c2_[A-Za-z0-9_-]{43}$/);
    expect(kitTokenPrefix(t.config)).toBe('k1_');
    expect(kitTokenPrefix(prodDeps.config)).toBe('k2_');
    const c2 = newCustomerToken(prodDeps.config);
    expect(extractCustomerToken(`https://www.tracedmena.life/traced/c/#${c2}`)).toBe(c2);
    expect(parseKitCode(`https://www.tracedmena.life/traced/k/#k2_${'A'.repeat(43)}`)).toEqual({ kind: 'token', value: `k2_${'A'.repeat(43)}` });
    expect(parseKitCode('k3_' + 'A'.repeat(43))).toBeNull();
  });

  it('a pilot kit label (k1_) is refused by a production server; production kits get k2_ labels that resolve', async () => {
    const pilot = await generateKits(t.deps, adminId, 1, 'pilot label', meta());
    const pilotKit = (await t.db.query<{ id: string }>('SELECT id FROM kits WHERE kit_code = $1', [pilot.firstKitId])).rows[0]!;
    const pilotToken = (await kitToken(t.db, t.deps, pilotKit.id))!;
    expect(pilotToken).toMatch(/^k1_/);
    expect((await resolveKit(t.db, t.deps, kitQrUrl(t.config.appOrigin, pilotToken)))?.id).toBe(pilotKit.id); // still valid in the pilot
    await expect(resolveKit(t.db, prodDeps, kitQrUrl(t.config.appOrigin, pilotToken))).rejects.toMatchObject({ status: 409, code: 'PILOT_QR_NOT_VALID' });
    await expect(resolveKit(t.db, prodDeps, pilotToken)).rejects.toMatchObject({ code: 'PILOT_QR_NOT_VALID' }); // keyboard-wedge scanners send the bare token

    const prod = await generateKits(prodDeps, adminId, 2, 'production labels', meta());
    for (const code of [prod.firstKitId, prod.lastKitId]) {
      const k = (await t.db.query<{ id: string }>('SELECT id FROM kits WHERE kit_code = $1', [code])).rows[0]!;
      const token = (await kitToken(t.db, prodDeps, k.id))!;
      expect(token).toMatch(/^k2_[A-Za-z0-9_-]{43}$/);
      expect(await resolveKit(t.db, prodDeps, kitQrUrl(prodDeps.config.appOrigin, token))).toMatchObject({ id: k.id, kit_code: code, identifiedBy: 'token' });
    }
    // Residual risk (documented for the owner): a TYPED Kit ID is plain text, so it cannot show which environment printed
    // it. In a clean production database it resolves only to the production kit with that number.
    expect(await resolveKit(t.db, prodDeps, prod.firstKitId)).toMatchObject({ kit_code: prod.firstKitId, identifiedBy: 'kit_id' });
  });

  it('a pilot order QR (c1_) scanned on a production server is refused and audited; a production code is looked up normally', async () => {
    const branchId = (await t.db.query<{ id: string }>(`SELECT id FROM collection_branches WHERE code = 'DEV-RUH-01'`)).rows[0]!.id;
    const staff = await t.staff(['collection_staff']);
    await assignBranch(t, staff.userId, branchId);
    const scan = (code: string) => staff.c.post('/staff/qr/validate', { code, branchId });
    const before = (await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'qr.validated' AND metadata->>'reason' = 'pilot_qr'`)).rowCount;
    t.config.env = 'production'; // the app shares this config object: simulate the production server for these calls only
    try {
      const r = await scan(`https://www.tracedmena.life/traced/c/#${newCustomerToken()}`);
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('PILOT_QR_NOT_VALID');
      expect((await scan(newCustomerToken(prodDeps.config))).body).toEqual({ qrValid: false, reason: 'NOT_FOUND' });
    } finally {
      t.config.env = 'test';
    }
    const after = (await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'qr.validated' AND outcome = 'denied' AND metadata->>'reason' = 'pilot_qr'`)).rowCount;
    expect(after).toBe(before! + 1);
    expect((await scan(newCustomerToken())).body).toEqual({ qrValid: false, reason: 'NOT_FOUND' }); // the pilot itself keeps c1_
  });
});

describe('the production database refuses synthetic-data tools (runs last: the marker is permanent)', () => {
  it('after marking production: production server starts, any other server, seeding and the UAT password tool refuse', async () => {
    await t.db.query(`INSERT INTO deployment_environment (environment, marked_by) VALUES ('production', 'test')`);
    expect(await databaseEnvironment(t.db)).toBe('production');
    await expect(assertDatabaseEnvironment(t.db, 'production')).resolves.toBeUndefined();
    await expect(assertDatabaseEnvironment(t.db, 'development')).rejects.toThrow(/never use the database marked 'production'/);
    await expect(seedDevData(t.db, 'development')).rejects.toThrow(/Refusing to seed development data: this database is marked 'production'/);
    await expect(setUatSharedPassword(t.db, 'development', 'a-long-unique-test-passphrase')).rejects.toBeInstanceOf(UatPasswordRefused);
  });
});
