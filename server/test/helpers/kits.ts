import { decodeQrPng, getBinary } from './registration.ts';
import type { TestClient, TestEnv } from './test-app.ts';

/** Generates `n` kits, allocates and dispatches them to a branch, and has that branch's staff receive them. */
export async function receivedKits(t: TestEnv, admin: TestClient, staff: TestClient, branchId: string, n = 1) {
  const batch = await admin.post('/admin/kits/batches', { quantity: n, note: 'synthetic test batch' });
  if (batch.status !== 201) throw new Error(`batch failed: ${JSON.stringify(batch.body)}`);
  const items = ((await admin.get(`/admin/kits?batchId=${batch.body.batchId}`)).body.items as { id: string; kitId: string }[]).sort((a, b) => a.kitId.localeCompare(b.kitId));
  const ids = items.map((k) => k.id);
  await admin.post('/admin/kits/allocate', { kitIds: ids, branchId });
  await admin.post('/admin/kits/dispatch', { kitIds: ids, shipmentRef: 'SMSA 000001' });
  const rec = await staff.post('/staff/kits/receive', { kitIds: ids });
  if (rec.status !== 200) throw new Error(`receive failed: ${JSON.stringify(rec.body)}`);
  const out: { id: string; kitId: string; qr: string }[] = [];
  for (const k of items) out.push({ ...k, qr: decodeQrPng((await getBinary(t, admin, `/admin/kits/${k.id}/qr.png`)).body)! });
  return out;
}

// D10 (final, 1 Dec 2026): a sample can only be collected with a permanent kit linked to the order. Tests that are not
// about kits use this to link a fresh, received kit to an open collection session (one synthetic admin per test app).
const kitAdmins = new WeakMap<TestEnv, Promise<TestClient>>();
export async function linkTestKit(t: TestEnv, staff: TestClient, sessionId: string): Promise<{ id: string; kitId: string; qr: string }> {
  if (!kitAdmins.has(t)) kitAdmins.set(t, t.mfaStaff(['admin']).then((a) => a.c));
  const admin = await kitAdmins.get(t)!;
  const branchId = (await t.db.query<{ branch_id: string }>('SELECT branch_id FROM collection_sessions WHERE id = $1', [sessionId])).rows[0]!.branch_id;
  const [kit] = await receivedKits(t, admin, staff, branchId, 1);
  // Owner instruction (1 Dec 2026): staff link the Partner ID and the kit in one action.
  // The staff screen pre-fills an order's existing Partner ID (e.g. at recollection); a new order gets a unique one.
  const existing = (await t.db.query<{ external_ref: string }>(
    `SELECT o.external_ref FROM order_partner_refs o JOIN collection_sessions cs ON cs.registration_id = o.registration_id
      WHERE cs.id = $1 AND o.superseded_at IS NULL LIMIT 1`, [sessionId])).rows[0]?.external_ref;
  const partnerRef = existing ?? `WRD-T${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const linked = await staff.post(`/staff/collection-sessions/${sessionId}/link`, { partnerRef, code: kit!.qr });
  if (linked.status !== 200) throw new Error(`kit link failed: ${JSON.stringify(linked.body)}`);
  return kit!;
}

// Owner instruction (1 Dec 2026): a consent-pack order at a partner branch needs the Partner ID before collection.
// Tests that link kits through the older kit-only endpoint record a unique synthetic Partner ID with this.
export async function ensurePartnerRef(staff: TestClient, sessionId: string) {
  const externalRef = `WRD-T${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  await staff.post(`/staff/collection-sessions/${sessionId}/partner-ref`, { externalRef }); // an existing one is kept
}
