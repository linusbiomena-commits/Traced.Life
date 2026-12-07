import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensurePartnerRef } from './helpers/kits.ts';
import { receivedKits } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// K2 (owner approval 1 Dec 2026): permanent Kit ID lifecycle integrity. Synthetic data only.
//   * Cancelled / transferred orders release their kit (back to stock); a cancelled home kit that left TRACED is quarantined.
//   * A replacement kit's link records the link it replaced; links and sample↔kit associations are permanent in the database.
//   * Custody corrections never make a report "available".
let t: TestEnv;
let branch: Record<string, string>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staffRuh: Awaited<ReturnType<TestEnv['staff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  t.config.consentPack = true;
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  admin = await t.mfaStaff(['admin']);
  staffRuh = await t.staff(['collection_staff']);
  await assignBranch(t, staffRuh.userId, branch['DEV-RUH-01']!);
}, 120_000);
afterAll(async () => t.close());

const ADULT = { relationship: 'self', patient: { firstName: 'Lina', lastName: 'Alharbi', dateOfBirth: yearsAgo(30), gender: 'female' }, contact: { fullName: 'Lina Alharbi', phone: '0551234567' } };

async function linkedOrder(overrides: Record<string, unknown> = {}) {
  const cust = await t.customer();
  const res = await register(cust.c, { ...ADULT, ...overrides });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const reg = res.body.registration as { id: string; trackingId: string };
  const png = await getBinary(t, cust.c, `/me/registrations/${reg.id}/qr.png`);
  const v = (await staffRuh.c.post('/staff/qr/validate', { code: decodeQrPng(png.body)!, branchId: branch['DEV-RUH-01'] })).body;
  const [kit, spare] = await receivedKits(t, admin.c, staffRuh.c, branch['DEV-RUH-01']!, 2);
  expect((await staffRuh.c.post(`/staff/collection-sessions/${v.collectionSessionId}/kit`, { code: kit!.qr })).status).toBe(200);
  return { cust, reg, kit: kit!, spare: spare!, sid: v.collectionSessionId as string };
}
const kitStatus = async (id: string) => (await t.db.query('SELECT status FROM kits WHERE id = $1', [id])).rows[0].status as string;
const events = async (id: string) => (await t.db.query('SELECT event_type FROM kit_events WHERE kit_id = $1 ORDER BY id', [id])).rows.map((r) => r.event_type as string);

describe('K2: kits are released when an order can no longer use them', () => {
  it('order cancellation returns the unused kit to stock (reason, event, audit); the kit can serve another order', async () => {
    const o = await linkedOrder();
    const res = await admin.c.post(`/admin/registrations/${o.reg.id}/cancel`, { reason: 'Customer cancelled the synthetic order' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await kitStatus(o.kit.id)).toBe('received');
    expect((await events(o.kit.id)).slice(-2)).toEqual(['linked', 'unlinked']);
    const a = (await t.db.query('SELECT released_at IS NOT NULL AS released, release_reason FROM kit_assignments WHERE kit_id = $1', [o.kit.id])).rows[0];
    expect(a).toEqual({ released: true, release_reason: 'order cancelled: Customer cancelled the synthetic order' });
    expect((await t.db.query(`SELECT metadata->>'kitReleased' AS k FROM audit_logs WHERE action = 'registration.cancelled' AND target_id = $1`, [o.reg.id])).rows[0].k).toBe(o.kit.kitId);
    // The same physical kit can now be linked to a different order (never to a cancelled one).
    const other = await linkedOrder();
    expect((await staffRuh.c.post(`/staff/collection-sessions/${other.sid}/kit`, { code: o.kit.qr, replaceReason: 'reuse the unused kit from a cancelled order' })).status).toBe(200);
  });

  it('two concurrent cancellations: exactly one succeeds and the kit is released once', async () => {
    const o = await linkedOrder();
    const results = await Promise.all([0, 1, 2].map(() => admin.c.post(`/admin/registrations/${o.reg.id}/cancel`, { reason: 'Concurrent synthetic cancellation' })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM kit_events WHERE kit_id = $1 AND event_type = 'unlinked'`, [o.kit.id])).rows[0].n).toBe(1);
  });

  it('a branch transfer leaves the kit in its branch stock; the replacement lineage of a relinked kit is recorded', async () => {
    const o = await linkedOrder();
    // Replacement first: the new link points to the link it replaced.
    expect((await staffRuh.c.post(`/staff/collection-sessions/${o.sid}/kit`, { code: o.spare.qr, replaceReason: 'label torn, used a new kit' })).status).toBe(200);
    const links = (await t.db.query('SELECT id, kit_id, replaces_assignment_id, released_at IS NOT NULL AS released FROM kit_assignments WHERE registration_id = $1 ORDER BY id', [o.reg.id])).rows;
    expect(links).toHaveLength(2);
    expect(links[1]).toMatchObject({ kit_id: o.spare.id, replaces_assignment_id: links[0].id, released: false });
    const tr = await admin.c.post(`/admin/registrations/${o.reg.id}/transfer`, { branchId: branch['DEV-JED-01'], reason: 'Customer moved to Jeddah (synthetic)', notifyCustomer: false });
    expect(tr.status, JSON.stringify(tr.body)).toBe(200);
    expect(await kitStatus(o.spare.id)).toBe('received');
    expect((await t.db.query('SELECT count(*)::int AS n FROM kit_assignments WHERE registration_id = $1 AND released_at IS NULL', [o.reg.id])).rows[0].n).toBe(0);
  });

  it('a home kit cancelled after dispatch to the customer is quarantined (missing) until an administrator recovers it', async () => {
    const cust = await t.customer();
    const res = await register(cust.c, { ...ADULT, collectionMethod: 'home_kit', homeKitHandover: 'aramex' });
    const reg = res.body.registration as { id: string };
    const [kit] = await receivedKits(t, admin.c, staffRuh.c, branch['DEV-RUH-01']!, 1);
    // 7 Dec 2026: a courier-returned home kit gets its receiving branch from an administrator first.
    expect((await admin.c.post(`/admin/registrations/${reg.id}/transfer`, { branchId: branch['DEV-RUH-01'], reason: 'Receiving branch (synthetic)', notifyCustomer: false })).status).toBe(200);
    expect((await admin.c.post(`/admin/home-kits/${reg.id}/assign`, { code: kit!.qr })).status).toBe(200);
    expect((await admin.c.post(`/admin/home-kits/${reg.id}/events`, { status: 'kit_prepared' })).status).toBe(200);
    expect((await admin.c.post(`/admin/home-kits/${reg.id}/events`, { status: 'kit_dispatched', courier: 'dhl', trackingNumber: 'K2-DHL-1' })).status).toBe(200);
    expect((await admin.c.post(`/admin/home-kits/${reg.id}/events`, { status: 'cancelled', note: 'customer withdrew' })).status).toBe(200);
    expect(await kitStatus(kit!.id)).toBe('missing');
    expect((await events(kit!.id)).at(-1)).toBe('quarantined');
    // Quarantined: cannot be linked; only recovery by an administrator with both confirmations.
    const o = await linkedOrder();
    expect((await staffRuh.c.post(`/staff/collection-sessions/${o.sid}/kit`, { code: kit!.qr, replaceReason: 'trying the quarantined kit' })).body.error.code).toBe('KIT_UNAVAILABLE');
    expect((await admin.c.post(`/admin/kits/${kit!.id}/recover`, { reason: 'Returned unopened by courier, seal intact', confirmUnused: true, confirmUncompromised: true })).body.status).toBe('received');
  });
});

describe('K2: permanent links in the database and custody corrections', () => {
  it('kit links cannot be re-pointed or reopened; a collected sample keeps its kit; corrections never make a report available', async () => {
    const o = await linkedOrder();
    const id = (await t.db.query('SELECT id FROM kit_assignments WHERE registration_id = $1', [o.reg.id])).rows[0].id;
    await expect(t.db.query('UPDATE kit_assignments SET registration_id = (SELECT id FROM registrations WHERE id <> $2 LIMIT 1) WHERE id = $1', [id, o.reg.id])).rejects.toThrow(/permanent/);
    await expect(t.db.query(`UPDATE kit_assignments SET released_at = now() WHERE id = $1`, [id])).rejects.toThrow(/kit_assignments_release_complete/);
    await admin.c.post(`/admin/registrations/${o.reg.id}/cancel`, { reason: 'Synthetic cancellation for the guard test' });
    await expect(t.db.query(`UPDATE kit_assignments SET released_at = NULL, released_by = NULL, release_reason = NULL WHERE id = $1`, [id])).rejects.toThrow(/cannot be reopened/);
    await expect(t.db.query('DELETE FROM kit_assignments WHERE id = $1', [id])).rejects.toThrow();

    // A collected sample: its kit can never change.
    const c = await linkedOrder();
    const v = (await staffRuh.c.get(`/staff/collection-sessions/${c.sid}`)).body;
    await staffRuh.c.post(`/staff/collection-sessions/${c.sid}/identity/dev`, { outcome: 'verified' });
    await ensurePartnerRef(staffRuh.c, c.sid);
    const col = await staffRuh.c.post(`/staff/collection-sessions/${c.sid}/collect`, { instructionsId: v.collectionInstructions.id, checklist: v.collectionInstructions.checklist.map((i: { id: string }) => i.id), collectionArea: 'back_of_head' });
    expect(col.status, JSON.stringify(col.body)).toBe(200);
    const sampleId = col.body.collection.sample.id as string;
    await expect(t.db.query('UPDATE samples SET kit_ref = $2 WHERE id = $1', [sampleId, c.spare.id])).rejects.toThrow(/kit of a collected sample/);
    await expect(t.db.query('UPDATE samples SET kit_ref = NULL WHERE id = $1', [sampleId])).rejects.toThrow(/kit of a collected sample/);
    expect(await kitStatus(c.kit.id)).toBe('consumed');
    await expect(t.db.query(`UPDATE kits SET status = 'received' WHERE id = $1`, [c.kit.id])).rejects.toThrow(/cannot be reused/);

    const sa = await t.mfaStaff(['super_admin']);
    const ev = (await t.db.query('SELECT id FROM custody_events WHERE sample_id = $1 ORDER BY id DESC LIMIT 1', [sampleId])).rows[0].id;
    const corr = await sa.c.post(`/admin/samples/${sampleId}/correct`, { eventId: ev, toStatus: 'report_available', reason: 'Trying to skip the release (synthetic)' });
    expect(corr.status).toBe(422);
    expect(['VALIDATION_FAILED', 'CORRECTION_NOT_ALLOWED']).toContain(corr.body.error.code); // refused at the route and again in the service
    void (c.cust as unknown as TestClient);
  });
});
