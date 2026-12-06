import { randomUUID } from 'node:crypto';
import type { TestClient, TestEnv } from './test-app.ts';

// Migration 0025 (owner instruction, 1 Dec 2026) + D16 (6 Dec 2026): a sample reaches a laboratory ONLY through LinusBio MENA:
// partner "Mark ready for MENA pickup" → MENA pickup at the branch (Kit QR) → MENA arrival (Kit QR) → accepted for shipment
// → international shipment → dispatch. Tests that are not about logistics use this to move a ready_for_dispatch sample to
// "dispatched" for one laboratory.
const menaUsers = new WeakMap<TestEnv, Promise<TestClient>>();
export function menaClient(t: TestEnv): Promise<TestClient> {
  if (!menaUsers.has(t)) menaUsers.set(t, t.mfaStaff(['mena_inventory']).then((u) => u.c));
  return menaUsers.get(t)!;
}

type Extra = { courier?: string; shipmentTrackingNumber?: string; laboratoryId?: string; shipmentReference?: string; custodyNote?: string };

/** MENA pickup at the branch, MENA arrival + acceptance, international shipment to `laboratoryId`. Returns the last response. */
export async function toLab(t: TestEnv, staff: TestClient, code: string, extra: Extra) {
  const step = async (res: { status: number; body: any }, what: string) => {
    if (res.status !== 200 && res.status !== 201) throw new Error(`${what} failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res;
  };
  void staff; // the partner no longer dispatches (D16); kept in the signature for the callers
  const mena = await menaClient(t);
  const branchId = await sampleBranch(t, mena, code);
  const pu = await step(await mena.post('/admin/mena/pickups/confirm', { branchId, items: [{ code, idempotencyKey: randomUUID(), condition: 'intact' }] }), 'MENA pickup');
  if (!pu.body.results[0].ok) throw new Error(`MENA pickup refused: ${JSON.stringify(pu.body)}`);
  const rec = await step(await mena.post('/admin/mena/samples/action', { code, action: 'receive_at_mena', expectedStatus: 'picked_up_from_partner', idempotencyKey: randomUUID(), condition: 'intact' }), 'MENA receipt');
  await step(await mena.post('/admin/mena/samples/action', { code, action: 'accept_for_shipment', expectedStatus: 'received_at_mena', idempotencyKey: randomUUID() }), 'MENA acceptance');
  const sh = await step(await mena.post('/admin/mena/shipments', {
    laboratoryId: extra.laboratoryId, courier: extra.courier ?? 'DHL Express', trackingNumber: extra.shipmentTrackingNumber ?? `AWB-${randomUUID().slice(0, 8)}`,
    shipmentDate: new Date().toISOString().slice(0, 10), sampleIds: [rec.body.sample.id],
  }), 'shipment prepared');
  return step(await mena.post(`/admin/mena/shipments/${sh.body.shipment.id}/dispatch`, {}), 'shipment dispatched');
}

/** The partner branch (id) of the sample identified by `code` (Kit QR or Kit ID), via the MENA logistics scan. */
export async function sampleBranch(t: TestEnv, mena: TestClient, code: string): Promise<string> {
  const scan = await mena.post('/admin/mena/scan', { code });
  if (scan.status !== 200 || !scan.body.sample) throw new Error(`MENA scan failed: ${scan.status} ${JSON.stringify(scan.body)}`);
  return (await t.db.query<{ id: string }>('SELECT id FROM collection_branches WHERE code = $1', [scan.body.sample.branch.code])).rows[0]!.id;
}

/** D16: MENA pickup of one ready kit at its own branch. Returns the confirm response. */
export async function menaPickup(t: TestEnv, code: string, extra: { condition?: string; remarks?: string } = {}) {
  const mena = await menaClient(t);
  const branchId = await sampleBranch(t, mena, code);
  return mena.post('/admin/mena/pickups/confirm', { branchId, items: [{ code, idempotencyKey: randomUUID(), condition: extra.condition ?? 'intact', ...(extra.remarks ? { remarks: extra.remarks } : {}) }] });
}
