// Owner decision D16 (6 Dec 2026): LinusBio MENA physical pickup at partner branches.
//
// Partner Staff mark packaged samples "Ready for MENA pickup" (status ready_for_dispatch; the sample stays in partner custody).
// A LinusBio MENA Inventory employee chooses the partner branch, visits it, scans each Kit QR (camera, USB scanner or typed
// Kit ID) and confirms the pickup of the kits they verified. Every kit is checked and recorded on its own (own custody event,
// own audit entry, own idempotency key); a kit that fails a check is reported and left unchanged, and kits that were not
// scanned are never touched. Kits confirmed together share an internal pickup batch reference, which is not a business
// identifier. Logistics data only: Kit ID, partner, branch, dates, package condition and notes; never patient data.
import { randomUUID } from 'node:crypto';
import type { Deps, SessionInfo } from '../../context.ts';
import type { Queryable } from '../../db/pool.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import type { AuditMeta } from '../accounts/accounts.service.ts';
import { recordCustodyAction, resolveSample } from './custody.service.ts';

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
/** Statuses after the sample left the partner branch (picked up, legacy dispatch, or later). */
const LEFT_BRANCH = ['picked_up_from_partner', 'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena', 'ready_for_shipment', 'dispatched', 'in_transit',
  'received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available', 'rejected'];

/** Partner branches with the number of samples waiting for a MENA pickup (database counts). */
export async function pickupBranches(db: Queryable) {
  return (await db.query<{ id: string; code: string; name_en: string; name_ar: string; city_en: string; city_ar: string; partner_code: string | null; partner_name: string | null; waiting: number; oldest: Date | null }>(
    `SELECT b.id, b.code, b.name_en, b.name_ar, b.city_en, b.city_ar, p.code AS partner_code, p.name_en AS partner_name,
            count(s.id) FILTER (WHERE s.status = 'ready_for_dispatch')::int AS waiting,
            min(s.status_changed_at) FILTER (WHERE s.status = 'ready_for_dispatch') AS oldest
       FROM collection_branches b LEFT JOIN partners p ON p.id = b.partner_id
       LEFT JOIN samples s ON s.branch_id = b.id AND s.legacy_quarantined_at IS NULL
      GROUP BY b.id, p.code, p.name_en ORDER BY p.code NULLS LAST, b.code`)).rows
    .map((x) => ({ id: x.id, code: x.code, nameEn: x.name_en, nameAr: x.name_ar, cityEn: x.city_en, cityAr: x.city_ar,
      partner: x.partner_code ? { code: x.partner_code, name: x.partner_name } : null, waiting: x.waiting, oldestReadyAt: iso(x.oldest) }));
}

export type PickupFilters = { status: 'ready' | 'picked_up' | 'received'; partner?: string; branchId?: string; q?: string };

/** The Partner Pickups queue: ready kits (default), kits picked up and on the way, or kits that arrived at MENA. */
export async function pickupQueue(db: Queryable, f: PickupFilters) {
  const statuses = f.status === 'ready' ? ['ready_for_dispatch'] : f.status === 'picked_up' ? ['picked_up_from_partner'] : LEFT_BRANCH.filter((s) => s !== 'picked_up_from_partner' && s !== 'dispatched_to_mena');
  const rows = (await db.query<{ id: string; kit_code: string; status: string; status_changed_at: Date; b_id: string; b_code: string; b_en: string; b_ar: string; p_code: string | null; p_name: string | null;
    ready_at: Date | null; ready_condition: string | null; ready_notes: string | null; pickup_at: Date | null; pickup_condition: string | null; pickup_notes: string | null; pickup_by: string | null; ack_at: Date | null }>(
    `SELECT s.id, k.kit_code, s.status, s.status_changed_at, b.id AS b_id, b.code AS b_code, b.name_en AS b_en, b.name_ar AS b_ar, p.code AS p_code, p.name_en AS p_name,
            r.occurred_at AS ready_at, r.condition AS ready_condition, r.remarks AS ready_notes,
            pu.occurred_at AS pickup_at, pu.condition AS pickup_condition, pu.remarks AS pickup_notes, uu.email AS pickup_by, a.acknowledged_at AS ack_at
       FROM samples s JOIN kits k ON k.id = s.kit_ref JOIN collection_branches b ON b.id = s.branch_id LEFT JOIN partners p ON p.id = b.partner_id
       LEFT JOIN LATERAL (SELECT e.occurred_at, e.condition, e.remarks FROM custody_events e WHERE e.sample_id = s.id AND e.to_status = 'ready_for_dispatch' ORDER BY e.id DESC LIMIT 1) r ON true
       LEFT JOIN LATERAL (SELECT e.id, e.occurred_at, e.condition, e.remarks, e.recorded_by FROM custody_events e WHERE e.sample_id = s.id AND e.to_status = 'picked_up_from_partner' AND e.event_type = 'transition' ORDER BY e.id DESC LIMIT 1) pu ON true
       LEFT JOIN users uu ON uu.id = pu.recorded_by
       LEFT JOIN custody_handover_acknowledgements a ON a.custody_event_id = pu.id
      WHERE s.status = ANY($1::text[]) AND s.legacy_quarantined_at IS NULL
        AND ($2::text IS NULL OR p.code = $2) AND ($3::uuid IS NULL OR b.id = $3) AND ($4::text IS NULL OR k.kit_code = upper($4))
        AND ($5 OR pu.id IS NOT NULL)
      ORDER BY coalesce(r.occurred_at, s.status_changed_at) LIMIT 500`,
    [statuses, f.partner ?? null, f.branchId ?? null, f.q ?? null, f.status === 'ready'])).rows;
  return rows.map((x) => ({
    sampleId: x.id, kitId: x.kit_code, status: x.status, statusChangedAt: iso(x.status_changed_at),
    partner: x.p_code ? { code: x.p_code, name: x.p_name } : null, branch: { id: x.b_id, code: x.b_code, nameEn: x.b_en, nameAr: x.b_ar },
    readyAt: iso(x.ready_at), packageCondition: x.ready_condition, notes: x.ready_notes,
    pickup: x.pickup_at ? { at: iso(x.pickup_at), packageCondition: x.pickup_condition, discrepancies: x.pickup_notes, by: x.pickup_by, partnerAcknowledgedAt: iso(x.ack_at) } : null,
  }));
}

type Check = { kitId: string | null; sampleId: string | null; branchId?: string | null; eligible: boolean; problem: string | null; status: string | null; branchCode: string | null; readyAt?: string | null; packageCondition?: string | null };

/**
 * Where the MENA employee is collecting: one partner branch, or (owner decision 7 Dec 2026) a whole partner, in which case
 * kits of every branch of that partner are accepted and each is recorded against its own branch.
 */
export type PickupScope = { branchId: string; partner?: undefined } | { partner: string; branchId?: undefined };

/** Verifies one scanned kit for a pickup in `scope`. Changes nothing. */
export async function checkPickup(deps: Deps, scope: PickupScope, code: string): Promise<Check> {
  let found;
  try { found = (await resolveSample(deps.db, deps, code)).sample; } catch {
    return { kitId: null, sampleId: null, eligible: false, problem: 'KIT_NOT_RECOGNISED', status: null, branchCode: null };
  }
  const base = { kitId: found.kit_code, sampleId: found.id, status: found.status, branchCode: found.b_code };
  if (found.legacy_quarantined_at) return { ...base, eligible: false, problem: 'LEGACY_SAMPLE_QUARANTINED' };
  if (scope.branchId !== undefined && found.branch_id !== scope.branchId) return { ...base, kitId: found.kit_code, eligible: false, problem: 'PICKUP_WRONG_BRANCH', status: null, branchCode: null };
  if (scope.partner !== undefined) {
    const p = (await deps.db.query<{ code: string | null }>('SELECT p.code FROM collection_branches b LEFT JOIN partners p ON p.id = b.partner_id WHERE b.id = $1', [found.branch_id])).rows[0];
    if (p?.code !== scope.partner) return { ...base, kitId: found.kit_code, eligible: false, problem: 'PICKUP_WRONG_PARTNER', status: null, branchCode: null };
  }
  if (found.status === 'collected' || found.status === 'packaged') return { ...base, eligible: false, problem: 'NOT_READY_FOR_PICKUP' };
  if (found.status !== 'ready_for_dispatch') return { ...base, eligible: false, problem: 'ALREADY_PICKED_UP' };
  const r = (await deps.db.query<{ occurred_at: Date; condition: string | null }>(
    `SELECT occurred_at, condition FROM custody_events WHERE sample_id = $1 AND to_status = 'ready_for_dispatch' ORDER BY id DESC LIMIT 1`, [found.id])).rows[0];
  return { ...base, branchId: found.branch_id, eligible: true, problem: null, readyAt: iso(r?.occurred_at), packageCondition: r?.condition ?? null };
}

export type PickupItem = { code: string; idempotencyKey: string; condition: 'intact' | 'damaged'; remarks?: string };

/**
 * "Confirm pickup from Partner" for the kits the employee scanned at the branch. Each kit is verified again and recorded
 * on its own; one kit's refusal never blocks or implies anything for the others. Returns one result per submitted kit.
 */
export async function confirmPickups(deps: Deps, actor: SessionInfo, scope: PickupScope, items: PickupItem[], meta: AuditMeta) {
  if (!actor.permissions.has('mena.pickup')) throw Errors.forbidden();
  if (scope.partner !== undefined) {
    if (!(await deps.db.query('SELECT 1 FROM partners WHERE code = $1', [scope.partner])).rowCount) throw new AppError(422, 'PICKUP_PARTNER_REQUIRED', 'Choose the partner you are collecting from.');
  } else if (!(await deps.db.query('SELECT 1 FROM collection_branches WHERE id = $1', [scope.branchId])).rowCount) {
    throw new AppError(422, 'PICKUP_BRANCH_REQUIRED', 'Choose the partner branch you are collecting from.');
  }
  const pickupBatch = items.length > 1 ? `PB-${randomUUID()}` : undefined; // internal only
  const seen = new Set<string>();
  const results: { kitId: string | null; ok: boolean; status?: string; replayed?: boolean; error?: string }[] = [];
  for (const it of items) {
    const chk = await checkPickup(deps, scope, it.code);
    if (chk.sampleId && seen.has(chk.sampleId)) { results.push({ kitId: chk.kitId, ok: false, error: 'DUPLICATE_IN_BATCH' }); continue; }
    if (chk.sampleId) seen.add(chk.sampleId);
    if (!chk.eligible) {
      // A retried request for a kit this employee already picked up with the same key returns the recorded result.
      if (chk.problem === 'ALREADY_PICKED_UP' && chk.sampleId) {
        const replay = (await deps.db.query<{ to_status: string }>('SELECT to_status FROM custody_events WHERE sample_id = $1 AND idempotency_key = $2', [chk.sampleId, it.idempotencyKey])).rows[0];
        if (replay) { results.push({ kitId: chk.kitId, ok: true, status: replay.to_status, replayed: true }); continue; }
      }
      results.push({ kitId: chk.problem === 'PICKUP_WRONG_BRANCH' || chk.problem === 'PICKUP_WRONG_PARTNER' ? null : chk.kitId, ok: false, error: chk.problem! });
      continue;
    }
    try {
      const r = await recordCustodyAction(deps, actor, 'central', {
        code: it.code, action: 'pickup_from_partner', expectedStatus: 'ready_for_dispatch', idempotencyKey: it.idempotencyKey,
        condition: it.condition, remarks: it.remarks, pickupBranchId: chk.branchId!, pickupBatch, // the kit's own branch
      }, meta);
      results.push({ kitId: chk.kitId, ok: true, status: r.status, replayed: r.replayed });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      results.push({ kitId: chk.kitId, ok: false, error: err.code });
    }
  }
  return { results, confirmed: results.filter((r) => r.ok).length, refused: results.filter((r) => !r.ok).length };
}
