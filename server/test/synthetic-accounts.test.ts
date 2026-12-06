import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deactivateList, isSyntheticAddress, refusal, retireRun } from '../src/cli/synthetic-accounts.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Pilot housekeeping: non-privileged synthetic test accounts. Exact list or one journey run only; dry run unless
// confirmed; never production, real domains, privileged accounts, fixed UAT accounts or a reserved-kit customer;
// nothing deleted; one audit record per account.

let t: TestEnv;
beforeAll(async () => { t = await setupTestApp(); });
afterAll(async () => t.close());

const D = '@preview.tracedmena.test';
const status = async (id: string) => (await t.db.query('SELECT status FROM users WHERE id = $1', [id])).rows[0]?.status;
const audits = async (id: string) => Number((await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'account.deactivated' AND target_id = $1`, [id])).rows[0].n);

describe('synthetic account housekeeping', () => {
  it('classifies addresses and refusals', () => {
    expect(isSyntheticAddress(`collector-12345678${D}`)).toBe(true);
    expect(isSyntheticAddress('delivered+lab@resend.dev')).toBe(true);
    expect(isSyntheticAddress('someone@resend.dev')).toBe(false);
    expect(isSyntheticAddress('person@gmail.com')).toBe(false);
    const base = { id: 'x', status: 'active', roles: ['customer'], protectedKit: false };
    expect(refusal({ ...base, email: 'person@gmail.com' })).toMatch(/real e-mail/);
    expect(refusal({ ...base, email: `a-12345678${D}`, roles: ['auditor'] })).toMatch(/privileged/);
    expect(refusal({ ...base, email: `uat-lab${D}` })).toMatch(/fixed UAT/);
    expect(refusal({ ...base, email: `c-12345678${D}`, protectedKit: true })).toMatch(/reserved owner test kit/);
    expect(refusal({ ...base, email: `c-12345678${D}`, status: 'deactivated' })).toMatch(/not active/);
    expect(refusal({ ...base, email: `c-12345678${D}` })).toBeNull();
  });

  it('refuses production, an empty list and a malformed run id', async () => {
    await expect(deactivateList(t.db, 'production', [`a${D}`], true)).rejects.toThrow(/production/);
    await expect(retireRun(t.db, 'production', '12345678', true)).rejects.toThrow(/production/);
    await expect(deactivateList(t.db, 'development', ['', '# comment'], true)).rejects.toThrow(/empty/);
    await expect(retireRun(t.db, 'development', '1234', true)).rejects.toThrow(/8 digits/);
  });

  it('exact list: dry run changes nothing; --yes deactivates only eligible listed accounts and keeps history', async () => {
    const cust = await t.customer(`customer-11112222${D}`);
    const lab = await t.staff(['lab_operator'], `lab-11112222${D}`);
    const sink = await t.staff(['collection_staff'], 'delivered+collection-test@resend.dev');
    const real = await t.customer('real.person.housekeeping@gmail.com');
    const fixed = await t.staff(['lab_operator'], `uat-lab${D}`);
    const priv = await t.staff(['auditor'], `auditor-11112222${D}`);
    const notListed = await t.staff(['lab_operator'], `lab-other-11112222${D}`);
    const list = [cust.email, `lab-11112222${D}`, 'delivered+collection-test@resend.dev', real.email, `uat-lab${D}`, `auditor-11112222${D}`, `missing-11112222${D}`];
    const before = Number((await t.db.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n);

    const dry = await deactivateList(t.db, 'development', list, false);
    expect(dry.done).toBe(0);
    expect(dry.planned.map((p) => p.id).sort()).toEqual([cust.userId, lab.userId, sink.userId].sort());
    expect(dry.refused.map((r) => r.reason).join('|')).toMatch(/real e-mail.*|fixed UAT|privileged|no such account/);
    expect(Number((await t.db.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n)).toBe(before);
    expect(await status(cust.userId)).toBe('active');

    const res = await deactivateList(t.db, 'development', list, true);
    expect(res.done).toBe(3);
    for (const a of [cust, lab, sink]) {
      expect(await status(a.userId)).toBe('deactivated');
      expect(await audits(a.userId)).toBe(1);
      expect((await a.c.get('/auth/me')).status).toBe(401); // sessions revoked
    }
    for (const a of [real, fixed, priv, notListed]) expect(await status(a.userId)).toBe('active');
    expect((await t.db.query('SELECT count(*)::int AS n FROM users WHERE id = $1', [cust.userId])).rows[0].n).toBe(1); // not deleted
    // Repeating is harmless: already deactivated accounts are reported, not changed again.
    const again = await deactivateList(t.db, 'development', list, true);
    expect(again.done).toBe(0);
    expect(await audits(cust.userId)).toBe(1);
  });

  it('retire-run: only this run\'s non-privileged accounts', async () => {
    const mine = await t.staff(['report_reviewer'], `reviewer-33334444${D}`);
    const mineCust = await t.customer(`customer-33334444${D}`);
    const minePriv = await t.staff(['super_admin'], `superadmin-33334444${D}`);
    const otherRun = await t.staff(['report_reviewer'], `reviewer-55556666${D}`);
    const res = await retireRun(t.db, 'development', '33334444', true);
    expect(res.done).toBe(2);
    expect(await status(mine.userId)).toBe('deactivated');
    expect(await status(mineCust.userId)).toBe('deactivated');
    expect(await status(minePriv.userId)).toBe('active'); // privileged-accounts.ts retires it
    expect(await status(otherRun.userId)).toBe('active');
  });
});
