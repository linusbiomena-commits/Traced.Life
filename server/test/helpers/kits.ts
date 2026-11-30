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
