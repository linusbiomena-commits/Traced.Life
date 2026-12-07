import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRINTED_PILOT_KIT_IDS } from '../src/modules/identifiers/kits.ts';
import { assignBranch, decodeQrPng, getBinary } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Owner decision (7 Dec 2026): production Kit IDs restart at TRC-SA-00001, continuous, while TRC-SA-00001…00187 also
// existed in the closed pilot (12 of them on printed labels). Production therefore
//   - refuses a TYPED Kit ID within the pilot range for identity-critical steps (a valid production QR is required),
//   - still lets administrators / MENA look such a Kit ID up (read-only),
//   - does not issue the printed pilot numbers until the owner confirms their physical retirement.
// The production settings are switched on here explicitly (the test server is not NODE_ENV=production).
let t: TestEnv;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let staff: Awaited<ReturnType<TestEnv['staff']>>;
let ruh = '';

beforeAll(async () => {
  t = await setupTestApp();
  ruh = (await t.db.query<{ id: string }>(`SELECT id FROM collection_branches WHERE code = 'DEV-RUH-01'`)).rows[0]!.id;
  admin = await t.mfaStaff(['admin']);
  staff = await t.staff(['collection_staff']);
  await assignBranch(t, staff.userId, ruh);
}, 120_000);
afterAll(async () => { t.config.pilotKitSeqMax = null; t.config.pilotPrintedKitGuard = false; await t.close(); });

async function dispatchedKit() {
  const b = await admin.c.post('/admin/kits/batches', { quantity: 1, note: 'safeguard test' });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  const kit = (await admin.c.get(`/admin/kits?batchId=${b.body.batchId}`)).body.items[0] as { id: string; kitId: string };
  await admin.c.post('/admin/kits/allocate', { kitIds: [kit.id], branchId: ruh });
  await admin.c.post('/admin/kits/dispatch', { kitIds: [kit.id], shipmentRef: 'SAFE 1' });
  const qr = decodeQrPng((await getBinary(t, admin.c, `/admin/kits/${kit.id}/qr.png`)).body)!;
  return { ...kit, qr };
}

describe('production Kit ID safeguards (pilot range reused)', () => {
  it('a typed pilot-range Kit ID is refused for receipt; the kit QR is accepted; read-only lookups still work', async () => {
    t.config.pilotKitSeqMax = 187;
    try {
      const kit = await dispatchedKit();
      expect(Number(kit.kitId.slice(7))).toBeLessThanOrEqual(187);
      const typed = await staff.c.post('/staff/kits/receive', { code: kit.kitId });
      expect(typed.status).toBe(409);
      expect(typed.body.error.code).toBe('KIT_QR_SCAN_REQUIRED');
      expect((await staff.c.post('/staff/kits/receipt-lookup', { code: kit.kitId })).body.error.code).toBe('KIT_QR_SCAN_REQUIRED');
      // Administrators may look the typed Kit ID up (nothing changes).
      expect((await admin.c.post('/admin/kits/scan', { code: kit.kitId })).status).toBe(200);
      // The production QR on the kit identifies it.
      expect((await staff.c.post('/staff/kits/receive', { code: kit.qr })).status).toBe(200);
    } finally { t.config.pilotKitSeqMax = null; }
  });

  it('outside the pilot range (or with the setting off) a typed Kit ID works as before', async () => {
    const kit = await dispatchedKit();
    t.config.pilotKitSeqMax = 0; // every kit is beyond the "pilot range"
    try {
      expect((await staff.c.post('/staff/kits/receive', { code: kit.kitId })).status).toBe(200);
    } finally { t.config.pilotKitSeqMax = null; }
  });

  it('the printed pilot numbers are not issued before their physical retirement is confirmed; the counter stays continuous', async () => {
    t.config.pilotPrintedKitGuard = true;
    try {
      const next = Number((await t.db.query<{ last_value: string }>('SELECT last_value FROM kit_sequence')).rows[0]!.last_value) + 1;
      const toEdge = 90 - next; // stop just before TRC-SA-00090 (the first printed pilot label)
      if (toEdge > 0) expect((await admin.c.post('/admin/kits/batches', { quantity: toEdge, note: 'up to the edge' })).status).toBe(201);
      const refused = await admin.c.post('/admin/kits/batches', { quantity: 2, note: 'would cross 00090' });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('PILOT_LABEL_RETIREMENT_PENDING');
      expect(refused.body.error.details.blocked).toEqual(['TRC-SA-00090', 'TRC-SA-00091']);
      // Refusal rolls back: the counter did not move, so the sequence stays continuous.
      expect(Number((await t.db.query<{ last_value: string }>('SELECT last_value FROM kit_sequence')).rows[0]!.last_value)).toBe(89);
      // After the owner confirms retirement (PILOT_LABELS_RETIRED=true → guard off), the next Kit ID is TRC-SA-00090.
      t.config.pilotPrintedKitGuard = false;
      const ok = await admin.c.post('/admin/kits/batches', { quantity: 1, note: 'after retirement' });
      expect(ok.body.firstKitId).toBe('TRC-SA-00090');
      expect(PRINTED_PILOT_KIT_IDS).toHaveLength(12);
    } finally { t.config.pilotPrintedKitGuard = false; }
  });
});
