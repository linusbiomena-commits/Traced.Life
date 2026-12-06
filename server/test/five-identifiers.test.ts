import { randomUUID } from 'node:crypto';
import { toLab } from './helpers/mena.ts';
import { ensurePartnerRef } from './helpers/kits.ts';
import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { migrate, MIGRATIONS_DIR } from '../src/db/migrate.ts';
import { receivedKits } from './helpers/kits.ts';
import { assignBranch, decodeQrPng, getBinary, register, yearsAgo } from './helpers/registration.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';

// Owner decision D10 (final, 1 Dec 2026): exactly FIVE business identifiers (Kit ID, Customer ID, Order ID, external
// Partner ID, external Laboratory LIS ID). No separate Sample ID, no sample QR. Synthetic data only.
let t: TestEnv;
let branch: Record<string, string>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;
let lab: Awaited<ReturnType<TestEnv['labOperator']>>;
let LAB = '';
const SAMPLE_ID_SHAPE = /TRC-SA-\d{2}\/\d{2}-\d{5}-S\d{2}/;

beforeAll(async () => {
  t = await setupTestApp();
  t.config.consentPack = true;
  branch = Object.fromEntries((await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches')).rows.map((r) => [r.code, r.id]));
  admin = await t.mfaStaff(['admin']);
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, branch['DEV-RUH-01']!);
  lab = await t.labOperator();
  LAB = await t.devLabId();
}, 120_000);
afterAll(async () => t.close());

async function order() {
  const cust = await t.customer();
  const res = await register(cust.c, { relationship: 'self', patient: { firstName: 'Reem', lastName: 'Alqasim', dateOfBirth: yearsAgo(41), gender: 'female' }, contact: { fullName: 'Reem Alqasim', phone: '0551234567' } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { cust, reg: res.body.registration as { id: string; trackingId: string; customerId: string } };
}
async function openSession(cust: TestClient, regId: string) {
  const qr = decodeQrPng((await getBinary(t, cust, `/me/registrations/${regId}/qr.png`)).body)!;
  const v = (await staff.c.post('/staff/qr/validate', { code: qr, branchId: branch['DEV-RUH-01'] })).body;
  expect(v.qrValid, JSON.stringify(v)).toBe(true);
  return v.collectionSessionId as string;
}
async function collect(sid: string) {
  const ready = (await staff.c.post(`/staff/collection-sessions/${sid}/identity/dev`, { outcome: 'verified' })).body;
  return staff.c.post(`/staff/collection-sessions/${sid}/collect`, {
    instructionsId: ready.collectionInstructions.id, checklist: ready.collectionInstructions.checklist.map((i: { id: string }) => i.id), collectionArea: 'back_of_head' });
}
const act0 = (c: TestClient, side: string, code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  c.post(`/${side}/samples/action`, { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });

// Migration 0025: a staff 'dispatch' means the full route through LinusBio MENA to the given laboratory.
const act = (c: TestClient, side: string, code: string, action: string, expectedStatus: string, extra: Record<string, unknown> = {}) =>
  side === 'staff' && action === 'dispatch' ? toLab(t, c, code, extra as never) : act0(c, side as never, code, action, expectedStatus, extra);

describe('D10: five business identifiers, no Sample ID', () => {
  it('collection needs a permanent kit; no Sample ID or sample QR is generated; staff and lab see the five identifiers', async () => {
    const { cust, reg } = await order();
    const sid = await openSession(cust.c, reg.id);
    // Without a linked kit the sample cannot be recorded.
    const refused = await collect(sid);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toMatch(/KIT_REQUIRED|KIT_NOT_LINKED/);

    const before = Number((await t.db.query('SELECT count(*) AS n FROM sample_qr_tokens')).rows[0].n);
    const [kit] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 1);
    expect((await staff.c.post(`/staff/collection-sessions/${sid}/kit`, { code: kit!.qr })).status).toBe(200);
    await staff.c.post(`/staff/collection-sessions/${sid}/partner-ref`, { externalRef: 'WRD-D10-0001' });
    const col = await collect(sid);
    expect(col.status, JSON.stringify(col.body)).toBe(200);
    expect(col.body.collection.sample).toEqual({ id: expect.any(String), kitId: kit!.kitId });
    expect(JSON.stringify(col.body)).not.toMatch(SAMPLE_ID_SHAPE);

    // Database: the sample carries the permanent kit; no sample-code columns exist; no sample QR was issued.
    const row = (await t.db.query('SELECT kit_ref, legacy_quarantined_at FROM samples WHERE id = $1', [col.body.collection.sample.id])).rows[0];
    expect(row).toEqual({ kit_ref: kit!.id, legacy_quarantined_at: null });
    const cols = (await t.db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'samples' AND column_name IN ('sample_code', 'sample_seq', 'kit_id')`)).rows;
    expect(cols).toEqual([]);
    expect(Number((await t.db.query('SELECT count(*) AS n FROM sample_qr_tokens')).rows[0].n)).toBe(before);

    // External identifiers are entered by the partner / laboratory, never generated: no LIS ID exists yet.
    expect((await t.db.query('SELECT count(*)::int AS n FROM lab_accessions WHERE sample_id = $1', [col.body.collection.sample.id])).rows[0].n).toBe(0);

    // Collection staff: Kit ID + Order ID visible, no sample ID.
    const staffView = (await staff.c.post('/staff/samples/scan', { code: kit!.qr })).body.sample;
    expect(staffView).toMatchObject({ kitId: kit!.kitId, trackingId: reg.trackingId });
    expect(staffView).not.toHaveProperty('sampleId');
    // A typed Kit ID works the same as the QR; anything shaped like the old sample ID is not recognised.
    expect((await staff.c.post('/staff/samples/scan', { code: kit!.kitId })).body.sample.id).toBe(staffView.id);
    expect((await staff.c.post('/staff/samples/scan', { code: `${reg.trackingId}-S01` })).status).toBe(404);

    await act(staff.c, 'staff', kit!.qr, 'package', 'collected');
    await act(staff.c, 'staff', kit!.qr, 'ready_for_dispatch', 'packaged', { condition: 'intact' });
    expect((await act(staff.c, 'staff', kit!.qr, 'dispatch', 'ready_for_dispatch', { courier: 'SMSA Express', shipmentTrackingNumber: 'D10-1', laboratoryId: LAB })).status).toBe(200);
    expect((await act(lab.c, 'lab', kit!.kitId, 'receive', 'dispatched', { condition: 'intact' })).status).toBe(200);
    const labView = (await lab.c.post('/lab/samples/scan', { code: kit!.qr })).body.sample;
    expect((await lab.c.post(`/lab/samples/${labView.id}/lis-id`, { lisId: 'LBD10000001' })).status).toBe(200);
    const labAfter = (await lab.c.post('/lab/samples/scan', { code: kit!.qr })).body.sample;
    expect(labAfter).not.toHaveProperty('sampleId');
    expect(labAfter).toMatchObject({ kitId: kit!.kitId, trackingId: reg.trackingId, lisId: 'LBD10000001' });
    expect(Object.keys(labAfter.identifiers ?? {})).not.toContain('sampleId');
    expect(JSON.stringify(labAfter)).not.toMatch(SAMPLE_ID_SHAPE);

    // Kit Details: exactly the five business identifiers.
    const d = (await admin.c.post('/admin/kits/scan', { code: kit!.qr })).body.details;
    expect(d.orders[0].identifiers).toEqual({ kitId: kit!.kitId, customerId: reg.customerId, orderId: reg.trackingId, partnerId: 'WRD-D10-0001', lisId: 'LBD10000001' });
    expect(d.samples[0]).not.toHaveProperty('sampleId');
    expect(JSON.stringify(d)).not.toMatch(SAMPLE_ID_SHAPE);
    // Lab history search by Kit ID and by Order ID.
    for (const q of [kit!.kitId, reg.trackingId]) {
      const items = (await lab.c.get(`/lab/history?q=${encodeURIComponent(q)}`)).body.items;
      expect(items.map((x: { kitId: string }) => x.kitId)).toEqual([kit!.kitId]);
    }
    // Sample label endpoints are gone.
    expect((await staff.c.get(`/staff/samples/${labView.id}/label`)).status).toBe(404);
  });

  it('rejection and recollection: same Customer ID and Order ID, new permanent Kit ID, rejected kit keeps its history', async () => {
    const { cust, reg } = await order();
    const [k1, k2] = await receivedKits(t, admin.c, staff.c, branch['DEV-RUH-01']!, 2);
    const sid = await openSession(cust.c, reg.id);
    await staff.c.post(`/staff/collection-sessions/${sid}/kit`, { code: k1!.qr });
    await ensurePartnerRef(staff.c, sid);
    const first = await collect(sid);
    expect(first.status).toBe(200);
    await act(staff.c, 'staff', k1!.qr, 'package', 'collected');
    await act(staff.c, 'staff', k1!.qr, 'ready_for_dispatch', 'packaged', { condition: 'intact' });
    await act(staff.c, 'staff', k1!.qr, 'dispatch', 'ready_for_dispatch', { courier: 'SMSA Express', shipmentTrackingNumber: 'D10-2', laboratoryId: LAB });
    const rej = await act(lab.c, 'lab', k1!.qr, 'reject', 'dispatched', { reasonCategory: 'damaged_packaging', remarks: 'Synthetic: tube cracked' });
    expect(rej.status, JSON.stringify(rej.body)).toBe(200);
    const sa = await t.mfaStaff(['super_admin']);
    const rc = await sa.c.post(`/admin/registrations/${reg.id}/recollection`, { reason: 'Synthetic: replacement sample needed' });
    expect(rc.status, JSON.stringify(rc.body)).toBe(200);
    expect(rc.body).toMatchObject({ trackingId: reg.trackingId, rejectedKitId: k1!.kitId });
    expect(rc.body).not.toHaveProperty('rejectedSampleId');
    await t.settleMail();

    const sid2 = await openSession(cust.c, reg.id);
    // The consumed (rejected) kit can never be reused.
    expect((await staff.c.post(`/staff/collection-sessions/${sid2}/kit`, { code: k1!.qr })).body.error.code).toBe('KIT_CONSUMED');
    expect((await staff.c.post(`/staff/collection-sessions/${sid2}/kit`, { code: k2!.qr })).status).toBe(200);
    await ensurePartnerRef(staff.c, sid2);
    const second = await collect(sid2);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.collection.sample.kitId).toBe(k2!.kitId);

    const samples = (await t.db.query(`SELECT s.status, k.kit_code FROM samples s JOIN kits k ON k.id = s.kit_ref WHERE s.registration_id = $1 ORDER BY s.collected_at, s.id`, [reg.id])).rows;
    expect(samples).toEqual([{ status: 'rejected', kit_code: k1!.kitId }, { status: 'collected', kit_code: k2!.kitId }]);
    // Same Order ID and Customer ID; the order's identifiers list both kits in order.
    const ids = (await sa.c.get(`/admin/registrations/${reg.id}`)).body;
    expect(JSON.stringify(ids)).not.toMatch(SAMPLE_ID_SHAPE);
    // The rejected kit's Kit Details still show the rejected sample and its custody history.
    const d1 = (await admin.c.post('/admin/kits/scan', { code: k1!.qr })).body.details;
    expect(d1.samples).toHaveLength(1);
    expect(d1.samples[0].status).toBe('rejected');
    expect(d1.timeline.map((e: { event: string }) => e.event)).toEqual(expect.arrayContaining(['consumed', 'collected', 'dispatched', 'rejected']));
    expect(d1.orders[0].identifiers.orderId).toBe(reg.trackingId);
    const d2 = (await admin.c.post('/admin/kits/scan', { code: k2!.qr })).body.details;
    expect(d2.orders[0].identifiers).toMatchObject({ kitId: k2!.kitId, orderId: reg.trackingId, customerId: reg.customerId });
  });
});

describe('migration 0024: historical samples', () => {
  it('archives the retired values read-only, quarantines samples without a kit and never invents Kit IDs', async () => {
    const base = inject('pgBaseUrl');
    const name = `traced_mig24_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const root = new pg.Client({ connectionString: `${base}/postgres` });
    await root.connect();
    await root.query(`CREATE DATABASE ${name}`);
    await root.end();
    const pool = new pg.Pool({ connectionString: `${base}/${name}`, max: 1 });
    try {
      // Apply 0001..0023 only.
      const dir = await mkdtemp(path.join(tmpdir(), 'traced-mig24-'));
      const files = (await readdir(MIGRATIONS_DIR)).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
      for (const f of files.filter((x) => x < '0024')) await copyFile(path.join(MIGRATIONS_DIR, f), path.join(dir, f));
      await migrate(pool as never, dir);
      // Two historical samples (FK and trigger checks off for the fixture only): one with a permanent kit, one without.
      const c = await pool.connect();
      const withKit = randomUUID(); const noKit = randomUUID(); const kitId = randomUUID();
      await c.query(`SET session_replication_role = replica`);
      for (const [id, reg, code, kit] of [[withKit, randomUUID(), 'TRC-SA-11/26-00001-S01', kitId], [noKit, randomUUID(), 'TRC-SA-11/26-00002-S01', null]] as const) {
        await c.query(`INSERT INTO samples (id, registration_id, branch_id, collected_by, collection_session_id, identity_verification_id, instructions_id, checklist, sample_seq, sample_code, kit_ref)
                       VALUES ($1, $2, $3, $4, $5, 1, $6, '[]'::jsonb, 1, $7, $8)`, [id, reg, randomUUID(), randomUUID(), randomUUID(), randomUUID(), code, kit]);
      }
      await c.query(`SET session_replication_role = origin`);
      c.release();
      // Apply 0024.
      await copyFile(path.join(MIGRATIONS_DIR, files.find((f) => f.startsWith('0024'))!), path.join(dir, files.find((f) => f.startsWith('0024'))!));
      const res = await migrate(pool as never, dir);
      expect(res.applied).toEqual([files.find((f) => f.startsWith('0024'))]);

      const archived = (await pool.query('SELECT sample_id, legacy_sample_code, legacy_sample_seq FROM sample_legacy_refs ORDER BY legacy_sample_code')).rows;
      expect(archived).toEqual([
        { sample_id: withKit, legacy_sample_code: 'TRC-SA-11/26-00001-S01', legacy_sample_seq: 1 },
        { sample_id: noKit, legacy_sample_code: 'TRC-SA-11/26-00002-S01', legacy_sample_seq: 1 },
      ]);
      const rows = (await pool.query('SELECT id, kit_ref, legacy_quarantined_at IS NOT NULL AS quarantined FROM samples ORDER BY id')).rows;
      expect(rows.find((r) => r.id === withKit)).toEqual({ id: withKit, kit_ref: kitId, quarantined: false });
      expect(rows.find((r) => r.id === noKit)).toEqual({ id: noKit, kit_ref: null, quarantined: true }); // no invented Kit ID
      const cols = (await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'samples' AND column_name IN ('sample_code', 'sample_seq', 'kit_id')`)).rows;
      expect(cols).toEqual([]);
      // The archive is evidence: append-only.
      await expect(pool.query(`UPDATE sample_legacy_refs SET legacy_sample_code = 'X' WHERE sample_id = $1`, [noKit])).rejects.toThrow(/append-only/);
      await expect(pool.query('DELETE FROM sample_legacy_refs')).rejects.toThrow(/append-only/);
      // A quarantined sample cannot be "un-quarantined" silently, and a new sample without a kit is impossible.
      await expect(pool.query('UPDATE samples SET legacy_quarantined_at = NULL WHERE id = $1', [noKit])).rejects.toThrow();
      const c2 = await pool.connect();
      await c2.query(`SET session_replication_role = replica`); // FKs off only; CHECK constraints still apply
      await expect(c2.query(`INSERT INTO samples (registration_id, branch_id, collected_by, collection_session_id, identity_verification_id, instructions_id, checklist)
                             VALUES ($1, $2, $3, $4, 1, $5, '[]'::jsonb)`, [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()])).rejects.toThrow(/samples_kit_or_quarantine/);
      c2.release();
    } finally {
      await pool.end();
      const r2 = new pg.Client({ connectionString: `${base}/postgres` });
      await r2.connect();
      await r2.query(`DROP DATABASE IF EXISTS ${name}`);
      await r2.end();
    }
  }, 120_000);
});
