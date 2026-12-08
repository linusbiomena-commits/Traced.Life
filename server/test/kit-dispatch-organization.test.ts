import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Migration 0041 (owner instruction, 8 Dec 2026): kits allocated to "Wareed – All Branches" are dispatched to Wareed as a
// whole, without choosing a branch. Staff of any Wareed branch see and receive them; a kit takes the branch where it is
// linked to an order. Synthetic data only.
let t: TestEnv;
let branch: Record<string, string>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let ruh: Awaited<ReturnType<TestEnv['staff']>>;
let jed: Awaited<ReturnType<TestEnv['staff']>>;
let none: Awaited<ReturnType<TestEnv['staff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  admin = await t.mfaStaff(['admin']);
  ruh = await t.staff(['collection_staff']);
  await assignBranch(t, ruh.userId, branch['DEV-RUH-01']!);
  jed = await t.staff(['collection_staff']);
  await assignBranch(t, jed.userId, branch['DEV-JED-01']!);
  none = await t.staff(['collection_staff']);
  t.config.consentPack = true;
}, 120_000);
afterAll(async () => t.close());

async function pooled(n: number) {
  const b = await admin.c.post('/admin/kits/batches', { quantity: n, note: 'synthetic test batch' });
  expect(b.status).toBe(201);
  const items = (await admin.c.get(`/admin/kits?batchId=${b.body.batchId}`)).body.items as { id: string; kitId: string }[];
  expect((await admin.c.post('/admin/kits/allocate', { kitIds: items.map((k) => k.id), organizationCode: 'WAREED' })).status).toBe(200);
  return items;
}
const qrOf = async (id: string) => decodeQrPng((await getBinary(t, admin.c, `/admin/kits/${id}/qr.png`)).body)!;
const kitRow = async (id: string) => (await t.db.query<{ status: string; branch_id: string | null }>('SELECT status, branch_id FROM kits WHERE id = $1', [id])).rows[0]!;

describe('dispatch to the whole organisation (no branch)', () => {
  it('dispatches all-branch kits without a branch; they stay in the Wareed pool', async () => {
    const kits = await pooled(2);
    const sent = await admin.c.post('/admin/kits/dispatch', { kitIds: kits.map((k) => k.id), shipmentRef: 'SMSA 000777' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    for (const k of kits) expect(await kitRow(k.id)).toEqual({ status: 'dispatched', branch_id: null });
    const d = (await t.db.query('SELECT branch_id, kit_count FROM kit_dispatches WHERE id = $1', [sent.body.dispatchId])).rows[0];
    expect(d).toEqual({ branch_id: null, kit_count: 2 });
    const a = (await t.db.query(`SELECT metadata FROM audit_logs WHERE action = 'kit.dispatched' AND target_id = $1`, [sent.body.dispatchId])).rows[0]!;
    expect(a.metadata).toMatchObject({ kits: 2, scope: 'all_branches' });
  });

  it('dispatches with "Wareed – All Branches" chosen explicitly, and refuses it for kits of one branch', async () => {
    const kits = await pooled(2);
    const sent = await admin.c.post('/admin/kits/dispatch', { kitIds: kits.map((k) => k.id), organizationCode: 'WAREED' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    for (const k of kits) expect(await kitRow(k.id)).toEqual({ status: 'dispatched', branch_id: null });
    const b = await admin.c.post('/admin/kits/batches', { quantity: 1, note: 'synthetic test batch' });
    const [one] = (await admin.c.get(`/admin/kits?batchId=${b.body.batchId}`)).body.items as { id: string }[];
    await admin.c.post('/admin/kits/allocate', { kitIds: [one!.id], branchId: branch['DEV-RUH-01'] });
    expect((await admin.c.post('/admin/kits/dispatch', { kitIds: [one!.id], organizationCode: 'WAREED' })).body.error.code).toBe('KIT_ALLOCATED_TO_BRANCH');
    expect((await admin.c.post('/admin/kits/dispatch', { kitIds: [one!.id], organizationCode: 'TESTPART' })).body.error.code).toBe('PARTNER_NOT_SELECTABLE');
    expect(await kitRow(one!.id)).toEqual({ status: 'allocated', branch_id: branch['DEV-RUH-01'] });
  });

  it('still dispatches to one chosen branch when a branch is given', async () => {
    const [k] = await pooled(1);
    expect((await admin.c.post('/admin/kits/dispatch', { kitIds: [k!.id], branchId: branch['DEV-DMM-01'] })).status).toBe(200);
    expect(await kitRow(k!.id)).toEqual({ status: 'dispatched', branch_id: branch['DEV-DMM-01'] });
  });

  it('refuses to mix all-branch kits with kits allocated to one branch', async () => {
    const [p] = await pooled(1);
    const b = await admin.c.post('/admin/kits/batches', { quantity: 1, note: 'synthetic test batch' });
    const [one] = (await admin.c.get(`/admin/kits?batchId=${b.body.batchId}`)).body.items as { id: string }[];
    await admin.c.post('/admin/kits/allocate', { kitIds: [one!.id], branchId: branch['DEV-RUH-01'] });
    expect((await admin.c.post('/admin/kits/dispatch', { kitIds: [p!.id, one!.id] })).body.error.code).toBe('KIT_MIXED_BRANCHES');
  });

  it('staff of any Wareed branch see and receive the kit; staff without a branch do not', async () => {
    const [k] = await pooled(1);
    await admin.c.post('/admin/kits/dispatch', { kitIds: [k!.id] });
    for (const s of [ruh, jed]) {
      const row = ((await s.c.get('/staff/kits')).body.items as { id: string; branch: unknown; organization: { nameEn: string } | null }[]).find((x) => x.id === k!.id);
      expect(row).toMatchObject({ branch: null, organization: { nameEn: expect.any(String) } });
    }
    expect(((await none.c.get('/staff/kits')).body.items as { id: string }[]).some((x) => x.id === k!.id)).toBe(false);
    expect((await none.c.post('/staff/kits/receive', { kitIds: [k!.id] })).status).toBe(404);
    const before = (await jed.c.get('/staff/kits/summary')).body;
    const rec = await jed.c.post('/staff/kits/receive', { code: await qrOf(k!.id) });
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);
    expect(await kitRow(k!.id)).toEqual({ status: 'received', branch_id: null });
    const after = (await jed.c.get('/staff/kits/summary')).body;
    expect(after.available).toBe(before.available + 1);
    expect(after.incoming).toBe(before.incoming - 1);
  });

  it('a received all-branch kit is linked and received at another Wareed branch, which it then belongs to', async () => {
    const [k] = await pooled(1);
    await admin.c.post('/admin/kits/dispatch', { kitIds: [k!.id] });
    const qr = await qrOf(k!.id);
    expect((await jed.c.post('/staff/kits/receive', { code: qr })).status).toBe(200); // received by Jeddah staff
    const cust = await t.customer();
    const reg = await register(cust.c, { relationship: 'self', patient: { firstName: 'Reem', lastName: 'Al-Harbi', dateOfBirth: yearsAgo(29), gender: 'female' } });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    const custQr = decodeQrPng((await getBinary(t, cust.c, `/me/registrations/${reg.body.registration.id}/qr.png`)).body)!;
    const v = (await ruh.c.post('/staff/qr/validate', { code: custQr, branchId: branch['DEV-RUH-01'] })).body;
    const link = await ruh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/link`, { partnerRef: `WRD-${randomUUID().slice(0, 8)}`, code: qr });
    expect(link.status, JSON.stringify(link.body)).toBe(200);
    expect(await kitRow(k!.id)).toEqual({ status: 'assigned', branch_id: branch['DEV-RUH-01'] });
    const done = await ruh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/receive-kit`, { kitId: k!.kitId, kitCondition: 'intact' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(await kitRow(k!.id)).toEqual({ status: 'consumed', branch_id: branch['DEV-RUH-01'] });
    // Now tied to Riyadh: no longer listed for Jeddah staff.
    expect(((await jed.c.get('/staff/kits')).body.items as { id: string }[]).some((x) => x.id === k!.id)).toBe(false);
  });
});
