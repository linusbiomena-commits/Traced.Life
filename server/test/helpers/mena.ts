import { randomUUID } from 'node:crypto';
import type { TestClient, TestEnv } from './test-app.ts';

// Migration 0025 (owner instruction, 1 Dec 2026): a sample reaches a laboratory ONLY through LinusBio MENA:
// partner "Dispatch to LinusBio MENA" → MENA receipt (Kit QR) → accepted for shipment → international shipment → dispatch.
// Tests that are not about logistics use this to move a ready_for_dispatch sample to "dispatched" for one laboratory.
const menaUsers = new WeakMap<TestEnv, Promise<TestClient>>();
export function menaClient(t: TestEnv): Promise<TestClient> {
  if (!menaUsers.has(t)) menaUsers.set(t, t.mfaStaff(['mena_inventory']).then((u) => u.c));
  return menaUsers.get(t)!;
}

type Extra = { courier?: string; shipmentTrackingNumber?: string; laboratoryId?: string; shipmentReference?: string; custodyNote?: string };

/** Partner dispatch to MENA, MENA receipt + acceptance, international shipment to `laboratoryId`. Returns the last response. */
export async function toLab(t: TestEnv, staff: TestClient, code: string, extra: Extra) {
  const step = async (res: { status: number; body: any }, what: string) => {
    if (res.status !== 200 && res.status !== 201) throw new Error(`${what} failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res;
  };
  await step(await staff.post('/staff/samples/action', {
    code, action: 'dispatch_to_mena', expectedStatus: 'ready_for_dispatch', idempotencyKey: randomUUID(), condition: 'intact',
    ...(extra.courier ? { courier: extra.courier } : {}), ...(extra.shipmentTrackingNumber ? { shipmentTrackingNumber: `DOM-${extra.shipmentTrackingNumber}` } : {}),
  }), 'dispatch to MENA');
  const mena = await menaClient(t);
  const rec = await step(await mena.post('/admin/mena/samples/action', { code, action: 'receive_at_mena', expectedStatus: 'dispatched_to_mena', idempotencyKey: randomUUID(), condition: 'intact' }), 'MENA receipt');
  await step(await mena.post('/admin/mena/samples/action', { code, action: 'accept_for_shipment', expectedStatus: 'received_at_mena', idempotencyKey: randomUUID() }), 'MENA acceptance');
  const sh = await step(await mena.post('/admin/mena/shipments', {
    laboratoryId: extra.laboratoryId, courier: extra.courier ?? 'DHL Express', trackingNumber: extra.shipmentTrackingNumber ?? `AWB-${randomUUID().slice(0, 8)}`,
    shipmentDate: new Date().toISOString().slice(0, 10), sampleIds: [rec.body.sample.id],
  }), 'shipment prepared');
  return step(await mena.post(`/admin/mena/shipments/${sh.body.shipment.id}/dispatch`, {}), 'shipment dispatched');
}
