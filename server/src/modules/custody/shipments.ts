// Migration 0025 (owner instruction, 1 Dec 2026): LinusBio MENA international shipments to the laboratory.
//
// LinusBio MENA inventory staff select kits that were received and accepted at MENA (status ready_for_shipment), record
// the courier details MANUALLY (no courier integration, no booking, no charges) and dispatch the shipment. A consolidated
// shipment never merges customer records: every kit keeps its own sample, order, customer, partner, custody history and
// destination laboratory. The dispatch is all-or-nothing: every kit moves to "dispatched to the laboratory" in ONE
// transaction, each with its own custody event and audit entry. The courier tracking number is a logistics reference,
// not a business identifier.
import type { Deps, SessionInfo } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import type { AuditMeta } from '../accounts/accounts.service.ts';
import { audit } from '../audit/audit.service.ts';
import { recordCustodyAction } from './custody.service.ts';

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
const day = (d: Date | string | null | undefined) => (d ? (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10)) : null);

type ShipmentRow = {
  id: string; status: string; courier: string; tracking_number: string; shipment_date: Date; expected_delivery: Date | null; notes: string | null;
  laboratory_id: string; lab_code: string; lab_name: string; location_code: string; location_en: string; location_ar: string;
  prepared_at: Date; prepared_by: string | null; dispatched_at: Date | null; dispatched_by: string | null; cancelled_at: Date | null; cancel_reason: string | null;
};
const SHIPMENT_SELECT = `
  SELECT sh.id, sh.status, sh.courier, sh.tracking_number, sh.shipment_date, sh.expected_delivery, sh.notes, sh.laboratory_id,
         l.code AS lab_code, l.name AS lab_name, cl.code AS location_code, cl.name_en AS location_en, cl.name_ar AS location_ar,
         sh.prepared_at, pu.email AS prepared_by, sh.dispatched_at, du.email AS dispatched_by, sh.cancelled_at, sh.cancel_reason
    FROM lab_shipments sh JOIN laboratories l ON l.id = sh.laboratory_id JOIN central_locations cl ON cl.id = sh.central_location_id
    LEFT JOIN users pu ON pu.id = sh.prepared_by LEFT JOIN users du ON du.id = sh.dispatched_by`;

async function items(db: Queryable, shipmentId: string) {
  return (await db.query<{ sample_id: string; kit_code: string | null; tracking_id: string; customer_code: string | null; partner_ref: string | null; status: string; branch_code: string }>(
    `SELECT i.sample_id, k.kit_code, r.tracking_id, u.customer_code, s.status, b.code AS branch_code,
            (SELECT o.external_ref FROM order_partner_refs o WHERE o.registration_id = r.id AND o.superseded_at IS NULL LIMIT 1) AS partner_ref
       FROM lab_shipment_items i JOIN samples s ON s.id = i.sample_id JOIN registrations r ON r.id = s.registration_id JOIN users u ON u.id = r.account_user_id
       JOIN collection_branches b ON b.id = s.branch_id LEFT JOIN kits k ON k.id = s.kit_ref
      WHERE i.shipment_id = $1 AND i.removed_at IS NULL ORDER BY k.kit_code`, [shipmentId])).rows
    .map((x) => ({ sampleId: x.sample_id, kitId: x.kit_code, orderId: x.tracking_id, customerId: x.customer_code, partnerId: x.partner_ref, status: x.status, originBranch: x.branch_code }));
}

function shipmentOut(s: ShipmentRow) {
  return {
    id: s.id, status: s.status, courier: s.courier, trackingNumber: s.tracking_number, shipmentDate: day(s.shipment_date), expectedDelivery: day(s.expected_delivery), notes: s.notes,
    laboratory: { id: s.laboratory_id, code: s.lab_code, name: s.lab_name }, location: { code: s.location_code, nameEn: s.location_en, nameAr: s.location_ar },
    preparedAt: iso(s.prepared_at), preparedBy: s.prepared_by, dispatchedAt: iso(s.dispatched_at), dispatchedBy: s.dispatched_by, cancelledAt: iso(s.cancelled_at), cancelReason: s.cancel_reason,
  };
}

export async function getShipment(db: Queryable, id: string) {
  const s = (await db.query<ShipmentRow>(`${SHIPMENT_SELECT} WHERE sh.id = $1`, [id])).rows[0];
  if (!s) throw Errors.notFound();
  return { ...shipmentOut(s), items: await items(db, id) };
}

export async function listShipments(db: Queryable, status?: string) {
  const rows = (await db.query<ShipmentRow & { n: string }>(
    `${SHIPMENT_SELECT.replace('SELECT sh.id,', 'SELECT (SELECT count(*) FROM lab_shipment_items i WHERE i.shipment_id = sh.id AND i.removed_at IS NULL) AS n, sh.id,')}
      WHERE ($1::text IS NULL OR sh.status = $1) ORDER BY sh.prepared_at DESC LIMIT 200`, [status ?? null])).rows;
  return rows.map((r) => ({ ...shipmentOut(r), kits: Number(r.n) }));
}

/** Kits received and accepted at LinusBio MENA that are not in an open shipment yet. */
export async function readyForShipment(db: Queryable) {
  return (await db.query<{ id: string; kit_code: string | null; tracking_id: string; customer_code: string | null; partner_ref: string | null; branch_code: string; partner_code: string | null; laboratory_code: string | null; status_changed_at: Date }>(
    `SELECT s.id, k.kit_code, r.tracking_id, u.customer_code, b.code AS branch_code, pa.code AS partner_code, l.code AS laboratory_code, s.status_changed_at,
            (SELECT o.external_ref FROM order_partner_refs o WHERE o.registration_id = r.id AND o.superseded_at IS NULL LIMIT 1) AS partner_ref
       FROM samples s JOIN registrations r ON r.id = s.registration_id JOIN users u ON u.id = r.account_user_id JOIN collection_branches b ON b.id = s.branch_id
       LEFT JOIN partners pa ON pa.id = b.partner_id LEFT JOIN kits k ON k.id = s.kit_ref LEFT JOIN laboratories l ON l.id = s.laboratory_id
      WHERE s.status = 'ready_for_shipment' AND s.legacy_quarantined_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM lab_shipment_items i JOIN lab_shipments sh ON sh.id = i.shipment_id WHERE i.sample_id = s.id AND i.removed_at IS NULL AND sh.status = 'prepared')
      ORDER BY s.status_changed_at LIMIT 500`)).rows
    .map((x) => ({ sampleId: x.id, kitId: x.kit_code, orderId: x.tracking_id, customerId: x.customer_code, partnerId: x.partner_ref, originBranch: x.branch_code, originPartner: x.partner_code,
      fixedLaboratory: x.laboratory_code, readySince: iso(x.status_changed_at) }));
}

export type ShipmentInput = { laboratoryId: string; courier: string; trackingNumber: string; shipmentDate: string; expectedDelivery?: string; notes?: string; sampleIds: string[] };

/** Prepares an individual or consolidated shipment (status "prepared"). Nothing moves physically yet. */
export async function prepareShipment(deps: Deps, actor: SessionInfo, input: ShipmentInput, meta: AuditMeta) {
  if (!actor.permissions.has('mena.ship')) throw Errors.forbidden();
  const ids = [...new Set(input.sampleIds)];
  if (!ids.length) throw new AppError(422, 'SHIPMENT_EMPTY', 'Select at least one kit for the shipment.');
  if (input.expectedDelivery && input.expectedDelivery < input.shipmentDate) throw new AppError(422, 'EXPECTED_DELIVERY_INVALID', 'The expected delivery date cannot be before the shipment date.');
  return withTx(deps.db, async (tx) => {
    const lab = (await tx.query<{ id: string }>('SELECT id FROM laboratories WHERE id = $1 AND active', [input.laboratoryId])).rows[0];
    if (!lab) throw new AppError(422, 'LABORATORY_INVALID', 'Choose an active destination laboratory.');
    const loc = (await tx.query<{ id: string }>('SELECT id FROM central_locations WHERE active ORDER BY code LIMIT 1')).rows[0];
    if (!loc) throw new AppError(409, 'CENTRAL_LOCATION_REQUIRED', 'No active LinusBio MENA location is configured.');
    for (const id of ids) {
      const s = (await tx.query<{ status: string; laboratory_id: string | null; legacy_quarantined_at: Date | null }>(
        'SELECT status, laboratory_id, legacy_quarantined_at FROM samples WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!s || s.legacy_quarantined_at) throw new AppError(404, 'SAMPLE_NOT_RECOGNISED', 'A selected kit is not a recognised sample.');
      if (s.status !== 'ready_for_shipment') throw new AppError(409, 'NOT_READY_FOR_SHIPMENT', 'Only kits received and accepted at LinusBio MENA can be shipped.', { sampleId: id, status: s.status });
      if (s.laboratory_id && s.laboratory_id !== input.laboratoryId) throw new AppError(409, 'LABORATORY_FIXED', 'A selected kit is already assigned to another laboratory.', { sampleId: id });
      const open = await tx.query(`SELECT 1 FROM lab_shipment_items i JOIN lab_shipments sh ON sh.id = i.shipment_id WHERE i.sample_id = $1 AND i.removed_at IS NULL AND sh.status = 'prepared'`, [id]);
      if (open.rowCount) throw new AppError(409, 'ALREADY_IN_SHIPMENT', 'A selected kit is already in another prepared shipment.', { sampleId: id });
    }
    const sh = (await tx.query<{ id: string }>(
      `INSERT INTO lab_shipments (central_location_id, laboratory_id, courier, tracking_number, shipment_date, expected_delivery, notes, prepared_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [loc.id, lab.id, input.courier.trim(), input.trackingNumber.trim(), input.shipmentDate, input.expectedDelivery ?? null, input.notes?.trim() || null, actor.userId])).rows[0]!;
    for (const id of ids) await tx.query('INSERT INTO lab_shipment_items (shipment_id, sample_id, added_by) VALUES ($1, $2, $3)', [sh.id, id, actor.userId]);
    await audit(tx, { ...meta, action: 'shipment.prepared', outcome: 'success', targetType: 'shipment', targetId: sh.id, metadata: { kits: ids.length, courier: input.courier.trim() } });
    return getShipment(tx, sh.id);
  });
}

/** "Dispatch to Laboratory": every kit of a prepared shipment, all-or-nothing, each with its own custody event. */
export async function dispatchShipment(deps: Deps, actor: SessionInfo, shipmentId: string, meta: AuditMeta) {
  if (!actor.permissions.has('mena.ship')) throw Errors.forbidden();
  return withTx(deps.db, async (tx) => {
    const sh = (await tx.query<ShipmentRow>(`${SHIPMENT_SELECT} WHERE sh.id = $1 FOR UPDATE OF sh`, [shipmentId])).rows[0];
    if (!sh) throw Errors.notFound();
    if (sh.status !== 'prepared') throw new AppError(409, 'SHIPMENT_NOT_OPEN', 'This shipment was already dispatched or cancelled.');
    const list = await items(tx, shipmentId);
    if (!list.length) throw new AppError(422, 'SHIPMENT_EMPTY', 'This shipment has no kits.');
    for (const it of list) {
      if (it.status !== 'ready_for_shipment') throw new AppError(409, 'NOT_READY_FOR_SHIPMENT', `Kit ${it.kitId} is not ready for shipment (on hold, rejected or already moved).`, { kitId: it.kitId, status: it.status });
      await recordCustodyAction(deps, actor, 'central', {
        code: it.kitId!, action: 'dispatch_to_laboratory', expectedStatus: 'ready_for_shipment', idempotencyKey: crypto.randomUUID(),
      }, meta, { tx, shipment: { id: sh.id, courier: sh.courier, trackingNumber: sh.tracking_number, laboratoryId: sh.laboratory_id, laboratoryCode: sh.lab_code, locationCode: sh.location_code } });
    }
    await tx.query(`UPDATE lab_shipments SET status = 'dispatched', dispatched_by = $2, dispatched_at = now() WHERE id = $1`, [shipmentId, actor.userId]);
    await audit(tx, { ...meta, action: 'shipment.dispatched', outcome: 'success', targetType: 'shipment', targetId: shipmentId, metadata: { kits: list.length, laboratory: sh.lab_code } });
    return getShipment(tx, shipmentId);
  });
}

/** Cancels a prepared shipment (its kits stay at LinusBio MENA, ready for another shipment). History is kept. */
export async function cancelShipment(deps: Deps, actor: SessionInfo, shipmentId: string, reason: string, meta: AuditMeta) {
  if (!actor.permissions.has('mena.ship')) throw Errors.forbidden();
  return withTx(deps.db, async (tx) => {
    const sh = (await tx.query<{ status: string }>('SELECT status FROM lab_shipments WHERE id = $1 FOR UPDATE', [shipmentId])).rows[0];
    if (!sh) throw Errors.notFound();
    if (sh.status !== 'prepared') throw new AppError(409, 'SHIPMENT_NOT_OPEN', 'Only a prepared shipment can be cancelled.');
    await tx.query('UPDATE lab_shipment_items SET removed_at = now(), removed_by = $2 WHERE shipment_id = $1 AND removed_at IS NULL', [shipmentId, actor.userId]);
    await tx.query(`UPDATE lab_shipments SET status = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1`, [shipmentId, actor.userId, reason.slice(0, 500)]);
    await audit(tx, { ...meta, action: 'shipment.cancelled', outcome: 'success', targetType: 'shipment', targetId: shipmentId, metadata: { reason: reason.slice(0, 200) } });
    return getShipment(tx, shipmentId);
  });
}

/** LinusBio MENA inventory: counts and lists per stage (logistics data only; never patient data). */
export const SAMPLE_VIEWS = {
  // D16: ready at the partner branch (partner custody) → picked up and on the way to Central Inventory (or a historical
  // partner dispatch) → arrived.
  awaiting_pickup: ['ready_for_dispatch'],
  awaiting_receipt: ['picked_up_from_partner', 'dispatched_to_mena'],
  received: ['received_at_mena'],
  on_hold: ['on_hold_at_mena'],
  ready_for_shipment: ['ready_for_shipment'],
  dispatched: ['dispatched'],
  in_transit: ['in_transit'],
  at_laboratory: ['received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available'],
  rejected: ['rejected'],
} as const;
export const KIT_VIEWS = {
  unused: ['generated'],
  allocated: ['allocated', 'dispatched'],
  partner_received: ['received'],
  linked: ['assigned'],
  damaged: ['damaged', 'missing', 'revoked'],
} as const;

export async function inventorySummary(db: Queryable) {
  const k = (await db.query<{ status: string; n: string }>('SELECT status, count(*) AS n FROM kits GROUP BY status')).rows;
  const s = (await db.query<{ status: string; n: string }>('SELECT status, count(*) AS n FROM samples WHERE legacy_quarantined_at IS NULL GROUP BY status')).rows;
  const sum = (rows: { status: string; n: string }[], st: readonly string[]) => rows.filter((r) => st.includes(r.status)).reduce((a, r) => a + Number(r.n), 0);
  return {
    kits: Object.fromEntries(Object.entries(KIT_VIEWS).map(([v, st]) => [v, sum(k, st)])),
    samples: Object.fromEntries(Object.entries(SAMPLE_VIEWS).map(([v, st]) => [v, sum(s, st)])),
  };
}

export async function inventorySamples(db: Queryable, view: keyof typeof SAMPLE_VIEWS) {
  return (await db.query<{ id: string; kit_code: string | null; tracking_id: string; customer_code: string | null; partner_ref: string | null; status: string; status_changed_at: Date;
    branch_code: string; branch_en: string; branch_ar: string; partner_code: string | null; lab_code: string | null; mena: Record<string, string> | null; mena_at: Date | null;
    pickup: { at: string; condition: string | null } | null; intl: Record<string, string> | null }>(
    `SELECT s.id, k.kit_code, r.tracking_id, u.customer_code, s.status, s.status_changed_at, b.code AS branch_code, b.name_en AS branch_en, b.name_ar AS branch_ar,
            pa.code AS partner_code, l.code AS lab_code,
            (SELECT o.external_ref FROM order_partner_refs o WHERE o.registration_id = r.id AND o.superseded_at IS NULL LIMIT 1) AS partner_ref,
            (SELECT e.handover FROM custody_events e WHERE e.sample_id = s.id AND e.to_status = 'dispatched_to_mena' ORDER BY e.id DESC LIMIT 1) AS mena,
            (SELECT e.occurred_at FROM custody_events e WHERE e.sample_id = s.id AND e.to_status = 'dispatched_to_mena' ORDER BY e.id DESC LIMIT 1) AS mena_at,
            (SELECT json_build_object('at', e.occurred_at, 'condition', e.condition) FROM custody_events e WHERE e.sample_id = s.id AND e.to_status = 'picked_up_from_partner' AND e.event_type = 'transition' ORDER BY e.id DESC LIMIT 1) AS pickup,
            (SELECT e.handover FROM custody_events e WHERE e.sample_id = s.id AND e.to_status = 'dispatched' ORDER BY e.id DESC LIMIT 1) AS intl
       FROM samples s JOIN registrations r ON r.id = s.registration_id JOIN users u ON u.id = r.account_user_id JOIN collection_branches b ON b.id = s.branch_id
       LEFT JOIN partners pa ON pa.id = b.partner_id LEFT JOIN kits k ON k.id = s.kit_ref LEFT JOIN laboratories l ON l.id = s.laboratory_id
      WHERE s.status = ANY($1::text[]) AND s.legacy_quarantined_at IS NULL ORDER BY s.status_changed_at LIMIT 500`, [SAMPLE_VIEWS[view]])).rows
    .map((x) => ({
      sampleId: x.id, kitId: x.kit_code, customerId: x.customer_code, orderId: x.tracking_id, partnerId: x.partner_ref, originPartner: x.partner_code,
      originBranch: { code: x.branch_code, nameEn: x.branch_en, nameAr: x.branch_ar }, status: x.status, statusChangedAt: iso(x.status_changed_at),
      dispatchToMena: x.mena ? { at: iso(x.mena_at), courier: x.mena.courier ?? null, trackingNumber: x.mena.shipmentTrackingNumber ?? null } : null, // historical only
      menaPickup: x.pickup ? { at: iso(new Date(x.pickup.at)), packageCondition: x.pickup.condition } : null,
      laboratory: x.lab_code, internationalDispatch: x.intl ? { courier: x.intl.courier ?? null, trackingNumber: x.intl.shipmentTrackingNumber ?? null, shipmentId: x.intl.shipmentId ?? null } : null,
    }));
}
