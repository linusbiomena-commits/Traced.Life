import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignBranch, decodeQrPng, getBinary } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Phase 9 Package 2B: admin kit inventory, labels, allocation, dispatch, partner receipt. Synthetic data only.
let t: TestEnv;
let branch: Record<string, string>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let auditor: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staffRuh: Awaited<ReturnType<TestEnv['staff']>>;
let staffJed: Awaited<ReturnType<TestEnv['staff']>>;
let lab: Awaited<ReturnType<TestEnv['mfaStaff']>>;

beforeAll(async () => {
  t = await setupTestApp();
  const { rows } = await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches');
  branch = Object.fromEntries(rows.map((r) => [r.code, r.id]));
  admin = await t.mfaStaff(['admin']);
  auditor = await t.mfaStaff(['auditor']);
  lab = await t.mfaStaff(['lab_operator']);
  staffRuh = await t.staff(['collection_staff']);
  await assignBranch(t, staffRuh.userId, branch['DEV-RUH-01']!);
  staffJed = await t.staff(['collection_staff']);
  await assignBranch(t, staffJed.userId, branch['DEV-JED-01']!);
}, 120_000);
afterAll(async () => t.close());

async function newBatch(quantity: number) {
  const res = await admin.c.post('/admin/kits/batches', { quantity, note: 'synthetic test batch' });
  expect(res.status).toBe(201);
  const list = await admin.c.get(`/admin/kits?batchId=${res.body.batchId}`);
  return { batch: res.body, kits: (list.body.items as { id: string; kitId: string; status: string }[]).sort((a, b) => a.kitId.localeCompare(b.kitId)) };
}

describe('kit generation, labels and stats', () => {
  it('generates single and bulk batches with permanent opaque QR codes; statistics come from the database', async () => {
    const before = (await admin.c.get('/admin/kits/stats')).body.stats;
    const one = await newBatch(1);
    const many = await newBatch(5);
    expect(one.kits[0]!.kitId).toMatch(/^TRC-SA-\d{5}$/);
    expect(many.kits.map((k) => Number(k.kitId.slice(7)))).toEqual(Array.from({ length: 5 }, (_, i) => Number(many.batch.firstKitId.slice(7)) + i));
    const stats = (await admin.c.get('/admin/kits/stats')).body.stats;
    expect(stats.total - before.total).toBe(6);
    expect(stats.byStatus.generated - before.byStatus.generated).toBe(6);
    expect((await admin.c.get('/admin/kits/batches')).body.items[0]).toMatchObject({ id: many.batch.batchId, quantity: 5 });
    const png = await getBinary(t, admin.c, `/admin/kits/${one.kits[0]!.id}/qr.png`);
    expect(png.status).toBe(200);
    const qr = decodeQrPng(png.body)!;
    expect(qr).toMatch(/\/traced\/k\/#k1_[A-Za-z0-9_-]{43}$/);
    expect(qr).not.toContain(one.kits[0]!.kitId); // opaque: no identifier in the QR
    const again = decodeQrPng((await getBinary(t, admin.c, `/admin/kits/${one.kits[0]!.id}/qr.png`)).body);
    expect(again).toBe(qr); // permanent
    expect((await admin.c.post('/admin/kits/scan', { code: qr })).body.kit.kitId).toBe(one.kits[0]!.kitId);
    expect((await admin.c.post('/admin/kits/scan', { code: 'TRC-SA-11/26-00001' })).body.error.code).toBe('KIT_NOT_RECOGNISED');
  });

  it('first label print is free, reprints need a reason; both are recorded and never change the Kit ID', async () => {
    const { kits } = await newBatch(3);
    const ids = kits.map((k) => k.id);
    expect((await admin.c.post('/admin/kits/label-print', { kitIds: ids, size: '50x30' })).body).toEqual({ printed: 3, reprints: 0 });
    expect((await admin.c.post('/admin/kits/label-print', { kitIds: ids, size: '50x30' })).body.error.code).toBe('REPRINT_REASON_REQUIRED');
    expect((await admin.c.post('/admin/kits/label-print', { kitIds: ids, size: '62x29', reason: 'Printer jammed on the first run' })).body).toEqual({ printed: 3, reprints: 3 });
    const rec = (await admin.c.get(`/admin/kits/${ids[0]}`)).body;
    expect(rec.labelPrints.map((p: { reprint: boolean }) => p.reprint)).toEqual([false, true]);
    expect(rec.kit.kitId).toBe(kits[0]!.kitId);
    const labels = (await admin.c.get(`/admin/kits/labels?ids=${ids.join(',')}`)).body;
    expect(labels.items.map((x: { kitId: string }) => x.kitId)).toEqual(kits.map((k) => k.kitId));
    expect(JSON.stringify(labels)).not.toMatch(/@|name|patient/i);
  });
});

describe('allocation, dispatch and partner receipt', () => {
  it('allocates only to active, authorised branches; dispatches per branch; the branch receives once', async () => {
    const { kits } = await newBatch(4);
    const ids = kits.map((k) => k.id);
    const wareedImported = (await t.db.query<{ id: string }>(
      `INSERT INTO collection_branches (code, name_en, name_ar, city_en, city_ar, active, partner_id, source_ref)
       VALUES ('WAR-TEST1', 'فرع', 'فرع', 'Riyadh', 'الرياض', false, (SELECT id FROM partners WHERE code = 'WAREED'), 'TEST1') RETURNING id`)).rows[0]!.id;
    expect((await admin.c.post('/admin/kits/allocate', { kitIds: ids, branchId: wareedImported })).body.error.code).toBe('BRANCH_NOT_AUTHORIZED_FOR_KITS');
    const allowed = (await admin.c.get('/admin/kits/branches')).body.items.map((b: { code: string }) => b.code);
    expect(allowed).toContain('DEV-RUH-01');
    expect(allowed).not.toContain('WAR-TEST1');
    expect((await admin.c.post('/admin/kits/allocate', { kitIds: ids.slice(0, 3), branchId: branch['DEV-RUH-01'] })).body).toEqual({ changed: 3, unchanged: 0 });
    expect((await admin.c.post('/admin/kits/allocate', { kitIds: ids.slice(0, 3), branchId: branch['DEV-RUH-01'] })).body).toEqual({ changed: 0, unchanged: 3 }); // repeat: no change
    expect((await admin.c.post('/admin/kits/allocate', { kitIds: [ids[0]], branchId: branch['DEV-JED-01'] })).body.error.code).toBe('KIT_NOT_ALLOCATABLE'); // no double allocation
    await admin.c.post('/admin/kits/allocate', { kitIds: [ids[3]], branchId: branch['DEV-JED-01'] });
    expect((await admin.c.post('/admin/kits/dispatch', { kitIds: ids })).body.error.code).toBe('KIT_MIXED_BRANCHES');
    const d = await admin.c.post('/admin/kits/dispatch', { kitIds: ids.slice(0, 3), shipmentRef: 'SMSA 123456', note: 'Pilot consignment' });
    expect(d.body.changed).toBe(3);
    // Another branch's staff cannot see or receive them; the right branch receives once.
    expect((await staffJed.c.get('/staff/kits')).body.items.some((k: { id: string }) => ids.slice(0, 3).includes(k.id))).toBe(false);
    expect((await staffJed.c.post('/staff/kits/receive', { kitIds: [ids[0]] })).status).toBe(404);
    const mine = (await staffRuh.c.get('/staff/kits')).body.items.filter((k: { id: string }) => ids.includes(k.id));
    expect(mine.map((k: { status: string; shipmentRef: string }) => [k.status, k.shipmentRef])).toEqual([['dispatched', 'SMSA 123456'], ['dispatched', 'SMSA 123456'], ['dispatched', 'SMSA 123456']]);
    const qr = decodeQrPng((await getBinary(t, admin.c, `/admin/kits/${ids[0]}/qr.png`)).body)!;
    // Lookup before receipt: the scanned QR resolves to the branch's own kit and changes nothing; another branch sees "unknown".
    expect((await staffRuh.c.post('/staff/kits/receipt-lookup', { code: qr })).body.kit).toMatchObject({ id: ids[0], status: 'dispatched' });
    expect((await staffJed.c.post('/staff/kits/receipt-lookup', { code: qr })).body.error.code).toBe('KIT_NOT_RECOGNISED');
    expect((await staffRuh.c.post('/staff/kits/receipt-lookup', { code: 'not-a-kit' })).status).toBe(404);
    expect((await staffRuh.c.get('/staff/kits')).body.items.find((k: { id: string }) => k.id === ids[0]).status).toBe('dispatched');
    expect((await staffRuh.c.post('/staff/kits/receive', { code: qr })).body).toMatchObject({ changed: 1, unchanged: 0 });
    expect((await staffRuh.c.post('/staff/kits/receive', { code: qr })).body).toMatchObject({ changed: 0, unchanged: 1 }); // repeated scan
    expect((await staffRuh.c.post('/staff/kits/receive', { kitIds: ids.slice(0, 3) })).body).toMatchObject({ changed: 2, unchanged: 1 });
    expect((await staffRuh.c.post('/staff/kits/receive', { kitIds: [ids[3]] })).status).toBe(404); // JED's kit
    const ev = (await t.db.query(`SELECT count(*)::int AS n FROM kit_events WHERE kit_id = $1 AND event_type = 'received'`, [ids[0]])).rows[0].n;
    expect(ev).toBe(1);
    const rec = (await admin.c.get(`/admin/kits/${ids[0]}`)).body;
    expect(rec.history.map((h: { event: string }) => h.event)).toEqual(['generated', 'allocated', 'dispatched', 'received']);
    expect(rec.history.find((h: { event: string }) => h.event === 'dispatched').shipmentRef).toBe('SMSA 123456');
    expect(rec.orders).toEqual([]); // no customer order linked yet
    // Back to stock only before dispatch, with a reason.
    expect((await admin.c.post('/admin/kits/unallocate', { kitIds: [ids[3]], reason: 'Wrong branch chosen' })).body.changed).toBe(1);
    expect((await admin.c.post('/admin/kits/unallocate', { kitIds: [ids[0]], reason: 'Wrong branch chosen' })).body.error.code).toBe('KIT_NOT_ALLOCATED');
  });

  it('damaged, missing and revoked kits keep their history and never return to circulation', async () => {
    const { kits } = await newBatch(3);
    const [a, b, c] = kits.map((k) => k.id) as [string, string, string];
    expect((await admin.c.post('/admin/kits/mark', { kitIds: [a], status: 'damaged', reason: 'x' })).status).toBe(422); // reason too short
    expect((await admin.c.post('/admin/kits/mark', { kitIds: [a], status: 'damaged', reason: 'Tube cracked in storage' })).body.changed).toBe(1);
    expect((await admin.c.post('/admin/kits/mark', { kitIds: [b], status: 'missing', reason: 'Not found at stock count' })).body.changed).toBe(1);
    expect((await admin.c.post('/admin/kits/mark', { kitIds: [c], status: 'revoked', reason: 'Label misprinted, destroyed' })).body.changed).toBe(1);
    expect((await admin.c.post('/admin/kits/allocate', { kitIds: [a], branchId: branch['DEV-RUH-01'] })).body.error.code).toBe('KIT_NOT_ALLOCATABLE');
    // K2 (D9): a damaged kit is permanently retired: no further status change, in the application and in the database.
    expect((await admin.c.post('/admin/kits/mark', { kitIds: [a], status: 'revoked', reason: 'Damaged kit destroyed' })).body.error.code).toBe('KIT_STATUS_NOT_ALLOWED');
    await expect(t.db.query(`UPDATE kits SET status = 'received' WHERE id = $1`, [a])).rejects.toThrow(/cannot be reused/);
    expect((await admin.c.post('/admin/kits/mark', { kitIds: [c], status: 'damaged', reason: 'Try to change a revoked kit' })).body.error.code).toBe('KIT_STATUS_NOT_ALLOWED');
    const rec = (await admin.c.get(`/admin/kits/${a}`)).body;
    expect(rec.history.map((h: { event: string }) => h.event)).toEqual(['generated', 'damaged']);
    expect((await admin.c.get('/admin/kits?status=missing')).body.items.some((k: { id: string }) => k.id === b)).toBe(true);
    // A missing kit is quarantined: only an administrator recovers it, with a reason and both confirmations.
    expect((await admin.c.post(`/admin/kits/${b}/recover`, { reason: 'Found in the branch fridge', confirmUnused: true })).status).toBe(422);
    expect((await admin.c.post(`/admin/kits/${b}/recover`, { reason: 'Found', confirmUnused: true, confirmUncompromised: true })).status).toBe(422);
    expect((await staffRuh.c.post(`/admin/kits/${b}/recover`, { reason: 'Found in the branch fridge', confirmUnused: true, confirmUncompromised: true })).status).toBe(403);
    await expect(t.db.query(`UPDATE kits SET status = 'consumed' WHERE id = $1`, [b])).rejects.toThrow(/missing kit/);
    expect((await admin.c.post(`/admin/kits/${b}/recover`, { reason: 'Found unopened in the branch store, seal intact', confirmUnused: true, confirmUncompromised: true })).body).toEqual({ kitId: kits[1]!.kitId, status: 'generated' });
    expect((await admin.c.post(`/admin/kits/${b}/recover`, { reason: 'Found unopened in the branch store, seal intact', confirmUnused: true, confirmUncompromised: true })).body.error.code).toBe('KIT_NOT_QUARANTINED');
    expect((await admin.c.get(`/admin/kits/${b}`)).body.history.map((h: { event: string }) => h.event)).toEqual(['generated', 'missing', 'recovered']);
    expect((await t.db.query(`SELECT 1 FROM audit_logs WHERE action = 'kit.recovered'`)).rowCount).toBe(1);
  });
});

describe('permissions and search', () => {
  it('only kit managers use the inventory; staff only receive; search is paged and filterable', async () => {
    const { kits, batch } = await newBatch(2);
    for (const c of [auditor.c, lab.c, staffRuh.c, (await t.customer()).c]) {
      expect((await c.get('/admin/kits')).status).toBe(403);
      expect((await c.post('/admin/kits/batches', { quantity: 1 })).status).toBe(403);
      expect((await c.post('/admin/kits/scan', { code: kits[0]!.kitId })).status).toBe(403);
    }
    for (const c of [admin.c, lab.c]) expect((await c.post('/staff/kits/receive', { kitIds: [kits[0]!.id] })).status).toBe(403);
    expect((await t.client().get('/admin/kits')).status).toBe(401);
    const byCode = (await admin.c.get(`/admin/kits?q=${kits[1]!.kitId.toLowerCase()}`)).body;
    expect(byCode.items.map((k: { kitId: string }) => k.kitId)).toEqual([kits[1]!.kitId]);
    const page = (await admin.c.get(`/admin/kits?batchId=${batch.batchId}&status=generated`)).body;
    expect(page).toMatchObject({ page: 1, pageSize: 50, total: 2 });
    expect((await admin.c.get('/admin/kits?status=nonsense')).status).toBe(422);
    const views = (await t.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'kit.viewed'`)).rows[0].n;
    expect(views).toBeGreaterThan(0);
  });
});
