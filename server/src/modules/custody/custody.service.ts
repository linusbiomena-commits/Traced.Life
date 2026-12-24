import { randomUUID } from 'node:crypto';
import type { Deps, SessionInfo } from '../../context.ts';
import { primaryRole } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import type { AuditMeta } from '../accounts/accounts.service.ts';
import { audit, auditSafe } from '../audit/audit.service.ts';
import { buildLink } from '../auth/links.ts';
import { enqueueEmail } from '../mail/outbox.ts';
import { issueCustomerQr } from '../qr/qr.service.ts';
import { ageParts, riyadhToday } from '../registrations/rules.ts';
import { latestReportSummary } from '../reports/reports.service.ts';
import { activeLisId } from '../identifiers/identifiers.service.ts';
import { releaseKitForRecollection } from '../identifiers/kit-link.ts';
import { parseKitCode, resolveKit } from '../identifiers/kits.ts';
import { consentState } from '../consents/pack.ts';
import { assertLabAccess, labQuestionnaireView } from '../operations/lab-view.ts';

// Chain of custody for physical samples (Phase 6).
//
// Sample status (physical) and registration status (customer journey) are kept separate: the
// registration mirrors its current sample (collected → sample_collected, packaged →
// sample_packaged, otherwise the same name), and keeps `cancelled` for itself. Every change is an
// append-only custody_events row written in the same transaction as the status change, the
// registration status history and the audit entry. Lock order everywhere: registration → sample.
//
// Nothing changes because a QR was scanned: every action is an explicit, server-validated request
// against the transition matrix below.

// Migration 0025 (owner instruction, 1 Dec 2026): mandatory LinusBio MENA Central Inventory between the partner and the
// laboratory. 'dispatched' now means "dispatched to the laboratory" by LinusBio MENA (international shipment).
// Migration 0026 (D16, 6 Dec 2026): partners no longer dispatch. 'ready_for_dispatch' means "Ready for MENA pickup"; LinusBio
// MENA collects at the branch ('picked_up_from_partner' = picked up, in transit to MENA Central Inventory) and confirms arrival
// ('received_at_mena'). 'dispatched_to_mena' remains only for historical records (courier data kept, still receivable).
export type SampleStatus = 'collected' | 'packaged' | 'ready_for_dispatch' | 'picked_up_from_partner' | 'dispatched_to_mena' | 'received_at_mena' | 'on_hold_at_mena'
  | 'ready_for_shipment' | 'dispatched' | 'in_transit' | 'received_by_laboratory' | 'analysis_in_progress' | 'analysis_completed' | 'report_available' | 'rejected';
export const SAMPLE_STATUSES: SampleStatus[] = ['collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena',
  'ready_for_shipment', 'dispatched', 'in_transit', 'received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available', 'rejected'];
/** Statuses before the international dispatch: never visible to any laboratory (K1). */
export const PRE_LAB_STATUSES: SampleStatus[] = ['collected', 'packaged', 'ready_for_dispatch', 'picked_up_from_partner', 'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena', 'ready_for_shipment'];
export const REJECTION_REASONS = ['damaged_packaging', 'missing_sample', 'unreadable_label', 'identification_mismatch', 'insufficient_sample', 'other'] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const registrationStatusFor = (s: SampleStatus) => (s === 'collected' ? 'sample_collected' : s === 'packaged' ? 'sample_packaged' : s);

export type Side = 'branch' | 'central' | 'laboratory';
/**
 * The transition matrix. `in_transit` is reserved: there are no transport accounts, so nobody records it (no fabricated
 * intermediate custody). Receipt is always independent of the dispatch record. Everything not listed is refused.
 * Migration 0025: partners dispatch ONLY to LinusBio MENA; only LinusBio MENA dispatches to a laboratory, through an
 * international shipment (see shipments.ts), which is also when the destination laboratory is fixed.
 */
export const ACTIONS = {
  package: { from: ['collected'], to: 'packaged', side: 'branch' },
  ready_for_dispatch: { from: ['packaged'], to: 'ready_for_dispatch', side: 'branch' },
  // D16: the partner's domestic dispatch ('dispatch_to_mena') is retired; LinusBio MENA picks the sample up at the branch.
  pickup_from_partner: { from: ['ready_for_dispatch'], to: 'picked_up_from_partner', side: 'central' },
  // Arrival at Central Inventory: after a MENA pickup, or for a historical partner dispatch (records kept as they were).
  receive_at_mena: { from: ['picked_up_from_partner', 'dispatched_to_mena'], to: 'received_at_mena', side: 'central' },
  accept_for_shipment: { from: ['received_at_mena', 'on_hold_at_mena'], to: 'ready_for_shipment', side: 'central' },
  hold_at_mena: { from: ['received_at_mena', 'ready_for_shipment'], to: 'on_hold_at_mena', side: 'central' },
  reject_at_mena: { from: ['received_at_mena', 'on_hold_at_mena', 'ready_for_shipment'], to: 'rejected', side: 'central' },
  dispatch_to_laboratory: { from: ['ready_for_shipment'], to: 'dispatched', side: 'central' },
  receive: { from: ['dispatched', 'in_transit'], to: 'received_by_laboratory', side: 'laboratory' },
  reject: { from: ['dispatched', 'in_transit', 'received_by_laboratory', 'analysis_in_progress'], to: 'rejected', side: 'laboratory' },
  start_analysis: { from: ['received_by_laboratory'], to: 'analysis_in_progress', side: 'laboratory' },
  complete_analysis: { from: ['analysis_in_progress'], to: 'analysis_completed', side: 'laboratory' },
  report_available: { from: ['analysis_completed'], to: 'report_available', side: 'laboratory' },
} as const satisfies Record<string, { from: readonly SampleStatus[]; to: SampleStatus; side: Side }>;
export type CustodyAction = keyof typeof ACTIONS;

export type ActionInput = {
  code: string; // scanned permanent Kit QR content or typed Kit ID (identifies the physical sample)
  action: CustodyAction | 'dispatch' | 'dispatch_to_mena';
  expectedStatus: SampleStatus; // what the operator saw; a different current status is a conflict
  idempotencyKey: string;
  courier?: string;
  shipmentTrackingNumber?: string;
  laboratoryId?: string; // Milestone 4: destination laboratory, set once at dispatch
  shipmentReference?: string;
  custodyNote?: string;
  condition?: 'intact' | 'damaged';
  reasonCategory?: RejectionReason;
  remarks?: string;
  reportDeliveryConfirmed?: boolean;
  centralLocationId?: string; // receiving LinusBio MENA location (defaults to the only active one)
  pickupBranchId?: string; // D16: the partner branch the MENA employee is collecting from (must be the kit's own branch)
  pickupBatch?: string; // D16: internal reference shared by kits confirmed together (never a business identifier)
};

type SampleRow = {
  id: string; registration_id: string; status: SampleStatus; status_changed_at: Date; legacy_quarantined_at: Date | null;
  collected_at: Date; branch_id: string; collected_by: string; tracking_id: string; reg_status: string; dob: string; gender: string;
  b_code: string; b_name_en: string; b_name_ar: string; b_city_en: string; b_city_ar: string;
  kit_code: string | null; laboratory_id: string | null;
  customer_code: string | null; partner_ref: string | null; partner_code: string | null; partner_name: string | null;
};
const SAMPLE_SELECT = `
  SELECT s.id, s.registration_id, s.status, s.status_changed_at, s.legacy_quarantined_at, s.collected_at, s.branch_id, s.collected_by,
         r.tracking_id, r.status AS reg_status, patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS dob, p.gender,
         b.code AS b_code, b.name_en AS b_name_en, b.name_ar AS b_name_ar, b.city_en AS b_city_en, b.city_ar AS b_city_ar,
         k.kit_code, s.laboratory_id, u.customer_code, pa.code AS partner_code, pa.name_en AS partner_name,
         (SELECT o.external_ref FROM order_partner_refs o WHERE o.registration_id = r.id AND o.superseded_at IS NULL LIMIT 1) AS partner_ref
    FROM samples s JOIN users u ON u.id = (SELECT account_user_id FROM registrations WHERE id = s.registration_id) JOIN registrations r ON r.id = s.registration_id JOIN patients p ON p.id = r.patient_id
    JOIN collection_branches b ON b.id = s.branch_id LEFT JOIN partners pa ON pa.id = b.partner_id LEFT JOIN kits k ON k.id = s.kit_ref`;

/**
 * Resolves scanned/typed text to a sample. Owner decision D10 (final, 1 Dec 2026): the permanent Kit QR, or the Kit ID
 * typed from it, is the ONLY physical tracking code. There is no separate sample ID or sample QR. Unknown, malformed and
 * revoked codes look the same.
 */
export async function resolveSample(db: Queryable, deps: Deps, code: string, opts: { allowTypedPilotRange?: boolean } = {}): Promise<{ sample: SampleRow; identifiedBy: 'kit_qr' | 'kit_id_entry' }> {
  const kit = parseKitCode(code) ? await resolveKit(db, deps, code, opts) : null;
  const row = kit ? (await db.query<SampleRow>(`${SAMPLE_SELECT} WHERE s.kit_ref = $1`, [kit.id])).rows[0] : undefined;
  if (!row) throw new AppError(404, 'SAMPLE_NOT_RECOGNISED', 'This is not a recognised TRACED kit label.');
  return { sample: row, identifiedBy: kit!.identifiedBy === 'token' ? 'kit_qr' : 'kit_id_entry' };
}

/**
 * Migration 0024: a sample recorded before the five-identifier architecture without a permanent kit cannot be mapped to a
 * Kit ID safely. It is quarantined: kept for history, refused by every operational workflow until resolved.
 */
export function assertNotQuarantined(s: { legacy_quarantined_at: Date | null }): void {
  if (s.legacy_quarantined_at) throw new AppError(409, 'LEGACY_SAMPLE_QUARANTINED', 'This historical sample has no permanent Kit ID and is quarantined. Contact LinusBio MENA.');
}

export async function loadSample(db: Queryable, id: string): Promise<SampleRow | null> {
  return (await db.query<SampleRow>(`${SAMPLE_SELECT} WHERE s.id = $1`, [id])).rows[0] ?? null;
}

async function assignedTo(db: Queryable, userId: string, branchId: string): Promise<boolean> {
  const r = await db.query(
    `SELECT 1 FROM staff_effective_branches a JOIN collection_branches b ON b.id = a.branch_id
      WHERE a.user_id = $1 AND a.branch_id = $2 AND a.revoked_at IS NULL`, [userId, branchId]);
  return Boolean(r.rowCount);
}

/** Collection staff may only see and act on samples of their assigned branches. */
export async function assertBranchAccess(db: Queryable, staff: SessionInfo, sample: SampleRow, meta: AuditMeta): Promise<void> {
  if (await assignedTo(db, staff.userId, sample.branch_id)) return;
  await auditSafe(db, { ...meta, action: 'custody.branch_denied', outcome: 'denied', targetType: 'sample', targetId: sample.id });
  throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'This sample belongs to a branch you are not assigned to.');
}

export function allowedActions(side: Side, status: SampleStatus): CustodyAction[] {
  return (Object.keys(ACTIONS) as CustodyAction[]).filter((a) => ACTIONS[a].side === side && (ACTIONS[a].from as readonly string[]).includes(status));
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const branchOut = (s: SampleRow) => ({ code: s.b_code, nameEn: s.b_name_en, nameAr: s.b_name_ar, cityEn: s.b_city_en, cityAr: s.b_city_ar });
const age = (dob: string) => {
  const a = ageParts(dob, riyadhToday());
  return a ? { years: a.years, months: a.months, ...(a.approximate ? { approximate: true } : {}) } : null; // approximate: birth month only (Phase 9)
};

/** Operational core shared by every audience: no personal data at all. */
function core(s: SampleRow) {
  // D10 (final, 1 Dec 2026): five business identifiers only. `id` is the internal record reference (UUID), not an identifier.
  return { id: s.id, trackingId: s.tracking_id, kitId: s.kit_code, sampleType: 'hair' as const, status: s.status, statusChangedAt: iso(s.status_changed_at), collectedAt: iso(s.collected_at), branch: branchOut(s) };
}

async function custodyFacts(db: Queryable, sampleId: string) {
  const { rows } = await db.query<{ id: string; to_status: string; occurred_at: Date; handover: Record<string, string>; condition: string | null; reason_category: string | null; remarks: string | null }>(
    `SELECT id, to_status, occurred_at, handover, condition, reason_category, remarks FROM custody_events WHERE sample_id = $1 ORDER BY id`, [sampleId]);
  const last = (st: string) => [...rows].reverse().find((r) => r.to_status === st);
  const d = last('dispatched');
  const rcv = last('received_by_laboratory');
  const rej = last('rejected');
  return {
    dispatch: d ? { at: iso(d.occurred_at), courier: d.handover.courier ?? null, shipmentTrackingNumber: d.handover.shipmentTrackingNumber ?? null } : null,
    receipt: rcv ? { at: iso(rcv.occurred_at), condition: rcv.condition } : rej && rej.condition ? { at: iso(rej.occurred_at), condition: rej.condition } : null,
    rejection: rej ? { at: iso(rej.occurred_at), reasonCategory: rej.reason_category } : null,
    steps: rows.map((r) => ({ status: r.to_status, at: iso(r.occurred_at) })),
    // Migration 0025: partner → LinusBio MENA leg (logistics only).
    menaDispatch: (() => { const m = last('dispatched_to_mena'); return m ? { at: iso(m.occurred_at), courier: m.handover.courier ?? null, trackingNumber: m.handover.shipmentTrackingNumber ?? null, packageCondition: m.condition, location: m.handover.centralLocation ?? null } : null; })(),
    menaReceipt: (() => { const m = last('received_at_mena'); return m ? { at: iso(m.occurred_at), condition: m.condition, notes: m.remarks } : null; })(),
    // D16: ready for MENA pickup (partner) and the physical pickup by LinusBio MENA, with the partner's acknowledgement.
    readyForPickup: (() => { const m = last('ready_for_dispatch'); return m && m.handover.readyFor === 'mena_pickup' ? { at: iso(m.occurred_at), packageCondition: m.condition, notes: m.remarks } : null; })(),
    menaPickup: await (async () => {
      const m = last('picked_up_from_partner');
      if (!m) return null;
      const ack = (await db.query<{ acknowledged_at: Date }>('SELECT acknowledged_at FROM custody_handover_acknowledgements WHERE custody_event_id = $1', [m.id])).rows[0];
      return { at: iso(m.occurred_at), packageCondition: m.condition, discrepancies: m.remarks, location: m.handover.pickupLocation ?? null, partnerAcknowledgedAt: ack ? iso(ack.acknowledged_at) : null };
    })(),
    menaHold: (() => { const m = last('on_hold_at_mena'); return m ? { at: iso(m.occurred_at), reason: m.remarks } : null; })(),
    shipment: d && d.handover.shipmentId ? { id: d.handover.shipmentId, laboratory: d.handover.destinationLaboratory ?? null } : null,
  };
}

/**
 * LinusBio MENA inventory view (migration 0025): logistics data and the four business identifiers known at that stage
 * (the LIS ID is entered later by the laboratory). Never a name, initials, age, gender, birth data, answers or consent.
 */
export async function menaSampleView(db: Queryable, s: SampleRow) {
  const f = await custodyFacts(db, s.id);
  return {
    ...core(s), identifiers: { kitId: s.kit_code, customerId: s.customer_code, orderId: s.tracking_id, partnerId: s.partner_ref },
    originPartner: s.partner_code ? { code: s.partner_code, name: s.partner_name } : null,
    readyForPickup: f.readyForPickup, menaPickup: f.menaPickup, menaDispatch: f.menaDispatch, menaReceipt: f.menaReceipt, menaHold: f.menaHold, rejection: f.rejection,
    internationalDispatch: f.dispatch ? { ...f.dispatch, laboratory: f.shipment?.laboratory ?? null, shipmentId: f.shipment?.id ?? null } : null,
    // The pickup is confirmed from the Partner Pickups page (partner branch chosen first); shipments from their own page.
    steps: f.steps, allowedActions: allowedActions('central', s.status).filter((a) => a !== 'dispatch_to_laboratory' && a !== 'pickup_from_partner'),
  };
}
export const MENA_SAMPLE_KEYS = ['allowedActions', 'branch', 'collectedAt', 'id', 'identifiers', 'internationalDispatch', 'kitId', 'menaDispatch', 'menaHold', 'menaPickup', 'menaReceipt', 'originPartner', 'readyForPickup', 'rejection', 'sampleType', 'status', 'statusChangedAt', 'steps', 'trackingId'];

/** Collection staff view: operational data plus the patient's age, date of birth (owner, 24 Dec 2026) and gender only. */
export async function staffSampleView(db: Queryable, s: SampleRow) {
  const f = await custodyFacts(db, s.id);
  // Migration 0025: the branch's own dispatch is the one to LinusBio MENA (a legacy direct dispatch is shown as before).
  // D16: historical partner dispatches keep their courier data (read-only); new samples are picked up by LinusBio MENA.
  const dispatch = f.menaDispatch ? { to: 'mena', at: f.menaDispatch.at, courier: f.menaDispatch.courier, shipmentTrackingNumber: f.menaDispatch.trackingNumber } : f.dispatch;
  const pickup = f.menaPickup ? { at: f.menaPickup.at, packageCondition: f.menaPickup.packageCondition, partnerAcknowledgedAt: f.menaPickup.partnerAcknowledgedAt } : null;
  return { ...core(s), patientAge: age(s.dob), patientDateOfBirth: s.dob, patientGender: s.gender, readyForPickup: f.readyForPickup, pickup, dispatch, steps: f.steps, allowedActions: allowedActions('branch', s.status) };
}

/**
 * Laboratory age (Phase 9 D12): whole years only; the date of birth is
 * returned next to it (owner, 24 Dec 2026). Birth month records (no day) give the smallest possible age, marked approximate.
 */
const labAge = (dob: string) => {
  const a = ageParts(dob, riyadhToday());
  return a ? { years: a.years, ...(a.approximate ? { approximate: true as const } : {}) } : null;
};

/**
 * Laboratory view (Phase 9 D12, owner-approved; date of birth added by the owner on 24 Dec 2026, as consent C3 covers): operational data plus the patient's age, date of birth and gender
 * only (the registration form's Gender value, same key as the staff view). Never a name, ID numbers, contacts, address, guardian data,
 * questionnaires or consent responses. Keys are fixed by LAB_SAMPLE_KEYS (tested).
 */
export async function labSampleView(db: Queryable, s: SampleRow, deps?: Deps) {
  const f = await custodyFacts(db, s.id);
  // Milestone 4: identifiers, initials and the questionnaire (questions + answers), never consent information.
  const q = deps ? await labQuestionnaireView(deps, s.id) : null;
  return {
    // Identifiers (Kit ID, Customer ID, Order ID, Partner ID), initials ("M. A." format, K1 D4), age, date of birth and gender; never a name.
    ...(q ? { identifiers: q.identifiers, patientInitials: q.patientInitials, questionnaire: q.questionnaire } : {}),
    ...core(s), patientAge: labAge(s.dob), patientDateOfBirth: s.dob, patientGender: s.gender === 'male' || s.gender === 'female' ? s.gender : null,
    dispatch: f.dispatch, receipt: f.receipt, rejection: f.rejection, steps: f.steps,
    // With LinusBio MENA review and release on, the laboratory is not offered "report available" (it is refused below).
    allowedActions: allowedActions('laboratory', s.status).filter((a) => !(a === 'report_available' && deps?.config.reportRelease)),
    report: await latestReportSummary(db, s.id), // Phase 9 Package 1: upload status only (version, status, time)
    lisId: await activeLisId(db, s.id), // Phase 9 Package 2A: the laboratory's own ID (entered, never generated)
  };
}

export const STAFF_SAMPLE_KEYS = ['allowedActions', 'branch', 'collectedAt', 'dispatch', 'id', 'kitId', 'patientAge', 'patientDateOfBirth', 'patientGender', 'pickup', 'readyForPickup', 'sampleType', 'status', 'statusChangedAt', 'steps', 'trackingId'];
export const LAB_SAMPLE_KEYS = ['allowedActions', 'branch', 'collectedAt', 'dispatch', 'id', 'identifiers', 'kitId', 'lisId', 'patientAge', 'patientDateOfBirth', 'patientGender', 'patientInitials', 'questionnaire', 'receipt', 'rejection', 'report', 'sampleType', 'status', 'statusChangedAt', 'steps', 'trackingId'];

function invalid(code: string, message: string) {
  return new AppError(422, code, message);
}

/**
 * Records one custody step. Validates the actor's side and permission, branch assignment (branch
 * side), the matrix, the operator's expected status (conflicting double actions fail), required
 * handover data, and is idempotent per request key (a retried request returns the same result).
 */
export async function recordCustodyAction(deps: Deps, actor: SessionInfo, side: Side, input: ActionInput, meta: AuditMeta,
  opts: { shipment?: { id: string; courier: string; trackingNumber: string; laboratoryId: string; laboratoryCode: string; locationCode: string }; tx?: Queryable } = {}) {
  // Migration 0025: the former direct partner-to-laboratory dispatch is retired (every sample goes through LinusBio MENA).
  if (input.action === 'dispatch') throw invalid('DIRECT_LAB_DISPATCH_NOT_ALLOWED', 'Samples are dispatched to LinusBio MENA, never directly to the laboratory.');
  // D16: partners do not arrange couriers or dispatch; LinusBio MENA collects ready samples at the branch.
  if (input.action === 'dispatch_to_mena') throw invalid('DOMESTIC_DISPATCH_RETIRED', 'Partners no longer dispatch samples. Mark the sample ready for MENA pickup; LinusBio MENA collects it at the branch.');
  const rule = ACTIONS[input.action];
  if (!rule || rule.side !== side) throw invalid('ACTION_NOT_ALLOWED', 'This action is not available here.');
  // The international dispatch happens only through a LinusBio MENA shipment (all kits of the shipment together).
  if (input.action === 'dispatch_to_laboratory' && !opts.shipment) throw invalid('SHIPMENT_REQUIRED', 'Dispatch to the laboratory from an international shipment.');
  const needed = side === 'branch' ? 'custody.record_branch' : side === 'laboratory' ? 'custody.record_lab'
    : input.action === 'dispatch_to_laboratory' ? 'mena.ship' : input.action === 'pickup_from_partner' ? 'mena.pickup' : 'mena.receive';
  if (!actor.permissions.has(needed)) throw Errors.forbidden();

  if (input.action === 'receive' && !input.condition) throw invalid('CONDITION_REQUIRED', 'Record the condition of the sample on receipt.');
  if ((input.action === 'ready_for_dispatch' || input.action === 'pickup_from_partner' || input.action === 'receive_at_mena') && !input.condition) {
    throw invalid('CONDITION_REQUIRED', 'Record the package condition.');
  }
  if (input.action === 'pickup_from_partner' && !input.pickupBranchId) throw invalid('PICKUP_BRANCH_REQUIRED', 'Choose the partner branch you are collecting from.');
  let centralLocation: { id: string; code: string } | null = null;
  if (input.action === 'pickup_from_partner') {
    const locs = (await deps.db.query<{ id: string; code: string }>('SELECT id, code FROM central_locations WHERE active ORDER BY code')).rows;
    centralLocation = input.centralLocationId ? locs.find((l) => l.id === input.centralLocationId) ?? null : locs.length === 1 ? locs[0]! : null;
    if (!centralLocation) throw invalid('CENTRAL_LOCATION_REQUIRED', 'Choose the LinusBio MENA receiving location.');
  }
  if (input.action === 'hold_at_mena' && !input.remarks?.trim()) throw invalid('REMARKS_REQUIRED', 'Describe why the sample is on hold.');
  if (input.action === 'reject' || input.action === 'reject_at_mena') {
    if (!input.reasonCategory) throw invalid('REJECTION_REASON_REQUIRED', 'Choose a rejection reason.');
    if (input.reasonCategory === 'other' && !input.remarks?.trim()) throw invalid('REMARKS_REQUIRED', 'Describe the reason when choosing "Other".');
  }
  // Milestone 5: with LinusBio MENA review and release on, "report available" follows ONLY an authorised release
  // (never a laboratory action or upload), and the report-ready email is sent by that release.
  if (input.action === 'report_available' && deps.config.reportRelease) {
    throw invalid('REPORT_RELEASED_BY_LINUSBIO', 'Reports are released by LinusBio MENA after review. Upload the completed PDF instead.');
  }
  if (input.action === 'report_available' && input.reportDeliveryConfirmed !== true) {
    throw invalid('REPORT_CONFIRMATION_REQUIRED', 'Confirm that the report is available through the approved delivery process.');
  }

  // A shipment dispatch is server-side: its kits were identified by Kit QR at MENA receipt and are passed here by their
  // stored Kit ID, so the production refusal of TYPED pilot-range Kit IDs (KIT_QR_SCAN_REQUIRED) must not apply (9 Dec 2026).
  const { sample: found, identifiedBy } = await resolveSample(deps.db, deps, input.code, { allowTypedPilotRange: !!opts.shipment });
  if (side === 'branch') await assertBranchAccess(deps.db, actor, found, meta);
  // D16: a kit is collected only at its own partner branch (a kit of another branch scanned there is refused, unchanged).
  if (input.action === 'pickup_from_partner' && found.branch_id !== input.pickupBranchId) {
    await auditSafe(deps.db, { ...meta, action: 'custody.pickup_wrong_branch', outcome: 'denied', targetType: 'sample', targetId: found.id });
    throw new AppError(409, 'PICKUP_WRONG_BRANCH', 'This kit belongs to another partner branch. Do not collect it here.');
  }

  const run = <T>(fn: (tx: Queryable) => Promise<T>) => (opts.tx ? fn(opts.tx) : withTx(deps.db, fn));
  try {
    return await run(async (tx) => {
      await tx.query('SELECT 1 FROM registrations WHERE id = $1 FOR UPDATE', [found.registration_id]);
      const cur = (await tx.query<{ status: SampleStatus; branch_id: string }>('SELECT status, branch_id FROM samples WHERE id = $1 FOR UPDATE', [found.id])).rows[0]!;
      // Idempotent replay, checked AFTER taking the locks (a fresh statement sees a request with the
      // same key that committed while we waited): the same key returns the recorded result.
      const replay = await tx.query<{ to_status: SampleStatus }>('SELECT to_status FROM custody_events WHERE sample_id = $1 AND idempotency_key = $2', [found.id, input.idempotencyKey]);
      if (replay.rows[0]) return { replayed: true, status: replay.rows[0].to_status };
      if (cur.status !== input.expectedStatus) {
        throw new AppError(409, 'STATUS_CHANGED', 'This sample’s status has changed since you scanned it. Scan it again.', { currentStatus: cur.status });
      }
      if (!(rule.from as readonly string[]).includes(cur.status)) {
        throw new AppError(409, 'TRANSITION_NOT_ALLOWED', 'This action isn’t possible at the sample’s current stage.', { currentStatus: cur.status });
      }
      // Accepting a kit that is on hold records how the hold was resolved (kept on the custody record).
      if (input.action === 'accept_for_shipment' && cur.status === 'on_hold_at_mena' && !input.remarks?.trim()) {
        throw invalid('HOLD_RESOLUTION_REQUIRED', 'Record how the hold was resolved before accepting the kit.');
      }
      if (side === 'branch' && !(await assignedTo(tx, actor.userId, cur.branch_id))) throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'You are no longer assigned to this branch.');
      // K1: laboratory assignment re-checked inside the transaction (an assignment revoked meanwhile is refused).
      if (side === 'laboratory') await assertLabAccess(tx, actor.userId, { id: found.id });
      // Milestone 4: after a required consent is withdrawn, no further laboratory processing (Part A §10.2). The lab learns
      // only that processing is not permitted, never the consent details. Receipt and rejection stay possible.
      // D16: "Ready for MENA pickup" only when the collection requirements are still met (Partner ID where required, as at
      // collection: partnerRefRequired in operations.service; required consents not withdrawn). Kit, customer and order
      // association come from the resolved sample itself.
      if (input.action === 'ready_for_dispatch') {
        const c = await consentState(tx, found.registration_id);
        if (c && c.requiredWithdrawn.length) throw new AppError(409, 'PROCESSING_NOT_PERMITTED', 'A required consent was withdrawn. This sample cannot be released for pickup. Contact LinusBio MENA.');
        const reg = (await tx.query<{ collection_method: string; partner_id: string | null }>(
          'SELECT r.collection_method, b.partner_id FROM registrations r JOIN collection_branches b ON b.id = $2 WHERE r.id = $1', [found.registration_id, cur.branch_id])).rows[0]!;
        if (c && reg.collection_method !== 'home_kit' && reg.partner_id && !found.partner_ref) {
          throw new AppError(409, 'PARTNER_REF_MISSING', 'Enter the Partner ID for this order before marking the sample ready for pickup.');
        }
        if (!found.kit_code || !found.tracking_id || !found.customer_code) throw new AppError(409, 'IDENTIFIERS_INCOMPLETE', 'This sample is missing its Kit ID, Customer ID or Order ID. Contact LinusBio MENA.');
      }
      if (side === 'laboratory' && ['start_analysis', 'complete_analysis', 'report_available'].includes(input.action)) {
        const c = await consentState(tx, found.registration_id);
        if (c && c.requiredWithdrawn.length) throw new AppError(409, 'PROCESSING_NOT_PERMITTED', 'Further processing of this sample is not permitted. Contact LinusBio MENA.');
      }

      const handover: Record<string, string> = {};
      if (input.action === 'ready_for_dispatch') {
        // D16: the sample stays in partner custody until LinusBio MENA physically collects it. Identifier snapshot for the record.
        handover.readyFor = 'mena_pickup';
        handover.packagingStatus = 'packaged';
        handover.originBranch = found.b_code;
        if (found.partner_code) handover.originPartner = found.partner_code;
        handover.kitId = found.kit_code!;
        handover.customerId = found.customer_code!;
        handover.orderId = found.tracking_id;
        if (found.partner_ref) handover.partnerId = found.partner_ref;
        handover.custody = 'partner';
      }
      if (input.action === 'pickup_from_partner') {
        // D16: physical collection at the branch by the signed-in LinusBio MENA employee (recorded_by). The responsible
        // partner employee is the one who marked the kit ready (system record); their own acknowledgement is separate.
        const ready = (await tx.query<{ recorded_by: string }>(
          `SELECT recorded_by FROM custody_events WHERE sample_id = $1 AND to_status = 'ready_for_dispatch' ORDER BY id DESC LIMIT 1`, [found.id])).rows[0];
        handover.pickedUpBy = 'linusbio_mena';
        handover.originBranch = found.b_code;
        if (found.partner_code) handover.originPartner = found.partner_code;
        handover.pickupLocation = `partner_branch:${found.b_code}`;
        if (ready) handover.readyMarkedBy = ready.recorded_by;
        handover.centralLocation = centralLocation!.code;
        if (input.pickupBatch) handover.pickupBatch = input.pickupBatch;
        handover.verification = identifiedBy === 'kit_qr' ? 'kit_label_scanned_at_pickup' : 'kit_id_entered_at_pickup';
        await tx.query('UPDATE samples SET central_location_id = $2 WHERE id = $1', [found.id, centralLocation!.id]);
      }
      if (input.action === 'receive_at_mena') {
        const loc = (await tx.query<{ code: string }>('SELECT l.code FROM samples s JOIN central_locations l ON l.id = s.central_location_id WHERE s.id = $1', [found.id])).rows[0];
        handover.receivedFrom = cur.status === 'picked_up_from_partner' ? 'mena_pickup' : 'partner_branch_shipment';
        if (loc) handover.centralLocation = loc.code;
        handover.verification = identifiedBy === 'kit_qr' ? 'kit_label_scanned_on_receipt' : 'kit_id_entered_on_receipt';
      }
      if (input.action === 'dispatch_to_laboratory') {
        const sh = opts.shipment!;
        // K1: the destination laboratory is fixed here (set once; a legacy sample keeps the laboratory it already had).
        const lab = (await tx.query<{ laboratory_id: string | null }>('SELECT laboratory_id FROM samples WHERE id = $1', [found.id])).rows[0]!;
        if (lab.laboratory_id && lab.laboratory_id !== sh.laboratoryId) throw new AppError(409, 'LABORATORY_FIXED', 'This kit is already assigned to another laboratory.');
        if (!lab.laboratory_id) await tx.query('UPDATE samples SET laboratory_id = $2 WHERE id = $1 AND laboratory_id IS NULL', [found.id, sh.laboratoryId]);
        handover.courier = sh.courier;
        handover.shipmentTrackingNumber = sh.trackingNumber;
        handover.shipmentId = sh.id;
        handover.destinationLaboratory = sh.laboratoryCode;
        handover.centralLocation = sh.locationCode;
        handover.handedOverBy = 'linusbio_mena';
        handover.verification = 'dispatch_record_only';
      }
      if (input.action === 'receive' || (input.action === 'reject' && (cur.status === 'dispatched' || cur.status === 'in_transit'))) {
        handover.receivedFrom = 'courier_or_branch_shipment';
        handover.verification = identifiedBy === 'kit_qr' ? 'kit_label_scanned_on_receipt' : 'kit_id_entered_on_receipt';
      }
      const role = primaryRole(actor.roles) ?? 'unknown';
      const ev = await tx.query<{ id: string }>(
        `INSERT INTO custody_events (sample_id, registration_id, event_type, from_status, to_status, recorded_by, actor_role, location_type, branch_id,
                                     identified_by, handover, condition, reason_category, remarks, idempotency_key, request_id)
         VALUES ($1, $2, 'transition', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
        [found.id, found.registration_id, cur.status, rule.to, actor.userId, role,
          side === 'branch' || input.action === 'pickup_from_partner' ? 'branch' : side === 'central' ? 'central_inventory' : 'laboratory',
          side === 'branch' || input.action === 'pickup_from_partner' ? cur.branch_id : null, identifiedBy, JSON.stringify(handover), input.condition ?? null,
          input.action === 'reject' || input.action === 'reject_at_mena' ? input.reasonCategory : null, (input.remarks ?? input.custodyNote)?.trim().slice(0, 1000) || null, input.idempotencyKey, meta.requestId]);
      // Milestone 4: a home self-collection kit is "forwarded to the laboratory" when its sample leaves the branch.
      if (input.action === 'pickup_from_partner') {
        await tx.query(
          `INSERT INTO home_kit_events (registration_id, status, courier, tracking_number, actor_user_id, actor_role)
           SELECT r.id, 'forwarded_to_laboratory', NULL, NULL, $2, $3 FROM registrations r WHERE r.id = $1 AND r.collection_method = 'home_kit'`,
          [found.registration_id, actor.userId, role]);
      }
      await applyStatus(tx, deps, found.id, found.registration_id, cur.status, rule.to, actor.userId, role, `custody: ${input.action}`);
      await audit(tx, {
        ...meta, action: `custody.${input.action}`, outcome: 'success', targetType: 'sample', targetId: found.id,
        metadata: { kitId: found.kit_code, from: cur.status, to: rule.to, custodyEventId: Number(ev.rows[0]!.id), identifiedBy, reasonCategory: input.reasonCategory ?? null },
      });
      return { replayed: false, status: rule.to as SampleStatus };
    });
  } catch (err) {
    // Two simultaneous requests with the same key: the loser hits the idempotency index.
    if ((err as { code?: string }).code === '23505') {
      const again = await deps.db.query<{ to_status: SampleStatus }>('SELECT to_status FROM custody_events WHERE sample_id = $1 AND idempotency_key = $2', [found.id, input.idempotencyKey]);
      if (again.rows[0]) return { replayed: true, status: again.rows[0].to_status };
    }
    if (err instanceof AppError && err.status === 409) {
      await auditSafe(deps.db, { ...meta, action: 'custody.action_refused', outcome: 'failure', targetType: 'sample', targetId: found.id, metadata: { action: input.action, reason: err.code } });
    }
    throw err;
  }
}

/** Sample status + mirrored registration status + registration history + customer email. */
export async function applyStatus(tx: Queryable, deps: Deps, sampleId: string, registrationId: string, from: SampleStatus | null, to: SampleStatus, actorId: string, role: string, reason: string) {
  await tx.query('UPDATE samples SET status = $2, status_changed_at = now() WHERE id = $1', [sampleId, to]);
  const reg = (await tx.query<{ status: string; tracking_id: string; email: string; locale: 'en' | 'ar'; account_user_id: string }>(
    `SELECT r.status, r.tracking_id, u.email, u.locale, r.account_user_id FROM registrations r JOIN users u ON u.id = r.account_user_id WHERE r.id = $1`, [registrationId])).rows[0]!;
  const next = registrationStatusFor(to);
  if (reg.status !== next) {
    await tx.query('UPDATE registrations SET status = $2 WHERE id = $1', [registrationId, next]);
    await tx.query(
      `INSERT INTO registration_status_history (registration_id, from_status, to_status, changed_by, actor_role, reason) VALUES ($1, $2, $3, $4, $5, $6)`,
      [registrationId, reg.status, next, actorId, role, reason.slice(0, 500)]);
  }
  const kind = to === 'received_by_laboratory' ? 'sample_received' : to === 'report_available' ? 'report_available' : null;
  if (kind && deps.config.customerStatusEmails && from !== to) {
    await enqueueEmail(tx, deps, {
      kind, locale: reg.locale, to: reg.email, userId: reg.account_user_id, registrationId, dedupeKey: `${kind}:${sampleId}`,
      data: { trackingId: reg.tracking_id, link: `${buildLink(deps.config.appOrigin, 'registration', reg.locale)}?id=${registrationId}` },
    });
  }
}

/** First custody event at the branch. A physical kit receipt also records the package condition and optional notes. */
export async function recordInitialCustody(tx: Queryable, sample: { id: string; registrationId: string; branchId: string }, staffId: string,
  receipt?: { condition: 'intact' | 'damaged'; remarks: string | null }) {
  await tx.query(
    `INSERT INTO custody_events (sample_id, registration_id, event_type, from_status, to_status, recorded_by, actor_role, location_type, branch_id, identified_by, condition, remarks)
     VALUES ($1, $2, 'transition', NULL, 'collected', $3, 'collection_staff', 'branch', $4, 'collection_session', $5, $6)`,
    [sample.id, sample.registrationId, staffId, sample.branchId, receipt?.condition ?? null, receipt?.remarks ?? null]);
}

// ---- Administration: corrections and recollection -----------------------------------------
/** Appends a correcting event (never edits history). Sets the sample to the corrected status. */
export async function correctCustody(deps: Deps, actor: SessionInfo, sampleId: string, input: { eventId: number; toStatus: SampleStatus; reason: string }, meta: AuditMeta) {
  // K2: "report available" follows only an authorised report release, never a custody correction.
  if (input.toStatus === 'report_available') throw new AppError(422, 'CORRECTION_NOT_ALLOWED', 'A report becomes available only through an authorised release.');
  return withTx(deps.db, async (tx) => {
    const sample = await loadSample(tx, sampleId);
    if (!sample) throw Errors.notFound();
    await tx.query('SELECT 1 FROM registrations WHERE id = $1 FOR UPDATE', [sample.registration_id]);
    const cur = (await tx.query<{ status: SampleStatus }>('SELECT status FROM samples WHERE id = $1 FOR UPDATE', [sampleId])).rows[0]!;
    const target = (await tx.query<{ id: string }>('SELECT id FROM custody_events WHERE id = $1 AND sample_id = $2', [input.eventId, sampleId])).rows[0];
    if (!target) throw new AppError(422, 'EVENT_NOT_FOUND', 'Choose an event of this sample to correct.');
    const recollected = await tx.query('SELECT 1 FROM recollection_authorizations WHERE rejected_sample_id = $1', [sampleId]);
    if (recollected.rowCount && input.toStatus !== 'rejected') throw new AppError(409, 'RECOLLECTION_EXISTS', 'A recollection was already authorised for this rejected sample; its status can’t be reopened.');
    const role = primaryRole(actor.roles) ?? 'unknown';
    await tx.query(
      `INSERT INTO custody_events (sample_id, registration_id, event_type, from_status, to_status, recorded_by, actor_role, location_type, identified_by, remarks, corrects_event_id, reason_category, request_id)
       VALUES ($1, $2, 'correction', $3, $4, $5, $6, 'administration', 'admin_record', $7, $8, $9, $10)`,
      [sampleId, sample.registration_id, cur.status, input.toStatus, actor.userId, role, input.reason.slice(0, 1000), input.eventId, input.toStatus === 'rejected' ? 'other' : null, meta.requestId]);
    await applyStatus(tx, deps, sampleId, sample.registration_id, cur.status, input.toStatus, actor.userId, role, `custody correction: ${input.reason}`);
    await audit(tx, { ...meta, action: 'custody.corrected', outcome: 'success', targetType: 'sample', targetId: sampleId, metadata: { correctsEventId: input.eventId, from: cur.status, to: input.toStatus, reason: input.reason } });
  });
}

/**
 * Admin-authorised recollection after a rejected sample. Keeps the tracking ID and the rejected
 * sample and its consumed Kit ID; returns the registration (same Order ID) to "awaiting sample collection" and issues a
 * NEW customer QR (a spent QR is never reactivated). The next collection goes through the full Phase 4 flow (fresh scan,
 * fresh identity verification, current instructions) with a NEW permanent kit; a consumed Kit ID is never reused.
 */
export async function authorizeRecollection(deps: Deps, actor: SessionInfo, registrationId: string, reason: string, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const reg = (await tx.query<{ status: string; tracking_id: string; email: string; locale: 'en' | 'ar'; account_user_id: string }>(
      `SELECT r.status, r.tracking_id, u.email, u.locale, r.account_user_id FROM registrations r JOIN users u ON u.id = r.account_user_id WHERE r.id = $1 FOR UPDATE OF r`, [registrationId])).rows[0];
    if (!reg) throw Errors.notFound();
    const latest = (await tx.query<{ id: string; status: string; kit_code: string | null }>(
      `SELECT s.id, s.status, k.kit_code FROM samples s LEFT JOIN kits k ON k.id = s.kit_ref
        WHERE s.registration_id = $1 ORDER BY s.collected_at DESC, s.id DESC LIMIT 1 FOR UPDATE OF s`, [registrationId])).rows[0];
    if (!latest || latest.status !== 'rejected' || reg.status !== 'rejected') throw new AppError(409, 'RECOLLECTION_NOT_ALLOWED', 'A recollection can only be authorised after the current sample was rejected.');
    const already = await tx.query('SELECT 1 FROM recollection_authorizations WHERE rejected_sample_id = $1', [latest.id]);
    if (already.rowCount) throw new AppError(409, 'RECOLLECTION_EXISTS', 'A recollection was already authorised for this sample.');
    const role = primaryRole(actor.roles) ?? 'unknown';
    await tx.query('INSERT INTO recollection_authorizations (registration_id, rejected_sample_id, reason, authorized_by, actor_role) VALUES ($1, $2, $3, $4, $5)',
      [registrationId, latest.id, reason, actor.userId, role]);
    await tx.query(`UPDATE registrations SET status = 'awaiting_sample_collection' WHERE id = $1`, [registrationId]);
    // Package 2C: the consumed kit stays with the rejected sample (history kept); the recollection needs a new kit.
    await releaseKitForRecollection(tx, registrationId, actor.userId, reason);
    await tx.query(
      `INSERT INTO registration_status_history (registration_id, from_status, to_status, changed_by, actor_role, reason) VALUES ($1, 'rejected', 'awaiting_sample_collection', $2, $3, $4)`,
      [registrationId, actor.userId, role, `recollection authorised: ${reason}`.slice(0, 500)]);
    await tx.query(`UPDATE customer_qr_tokens SET status = 'revoked', revoked_at = now(), revoked_by = $2, revoke_reason = 'superseded by recollection QR' WHERE registration_id = $1 AND status = 'active'`, [registrationId, actor.userId]);
    await issueCustomerQr(tx, deps, registrationId, actor.userId);
    await enqueueEmail(tx, deps, { kind: 'registration_qr_resend', locale: reg.locale, to: reg.email, userId: reg.account_user_id, registrationId, dedupeKey: `recollection_qr:${latest.id}` });
    if (deps.config.customerStatusEmails) {
      await enqueueEmail(tx, deps, {
        kind: 'recollection_required', locale: reg.locale, to: reg.email, userId: reg.account_user_id, registrationId, dedupeKey: `recollection_required:${latest.id}`,
        data: { trackingId: reg.tracking_id, link: `${buildLink(deps.config.appOrigin, 'registration', reg.locale)}?id=${registrationId}` },
      });
    }
    await audit(tx, { ...meta, action: 'custody.recollection_authorized', outcome: 'success', targetType: 'registration', targetId: registrationId, metadata: { rejectedKitId: latest.kit_code, reason } });
    return { trackingId: reg.tracking_id, rejectedKitId: latest.kit_code };
  });
}

/** Customer timeline (own registration only, enforced by the caller). Dates only, no internals. */
export async function customerTimeline(db: Queryable, registrationId: string, createdAt: Date) {
  const { rows } = await db.query<{ to_status: string; occurred_at: Date }>(
    `SELECT e.to_status, e.occurred_at FROM custody_events e JOIN samples s ON s.id = e.sample_id
      WHERE e.registration_id = $1 ORDER BY e.id`, [registrationId]);
  const recollections = await db.query<{ created_at: Date }>('SELECT created_at FROM recollection_authorizations WHERE registration_id = $1 ORDER BY id', [registrationId]);
  const map: Record<string, string> = {
    // Migration 0025: partner → LinusBio MENA → laboratory. A legacy direct dispatch shows as "sent to the laboratory".
    // D16: the MENA pickup at the branch is the moment the sample leaves the partner (same customer step as the old dispatch).
    collected: 'sample_collected', picked_up_from_partner: 'sample_dispatched', dispatched_to_mena: 'sample_dispatched', received_at_mena: 'received_at_linusbio', dispatched: 'sent_to_laboratory',
    received_by_laboratory: 'received_by_laboratory',
    analysis_in_progress: 'analysis_in_progress', analysis_completed: 'analysis_completed', report_available: 'report_available', rejected: 'sample_issue',
  };
  const steps: { step: string; at: string }[] = [{ step: 'registration_completed', at: createdAt.toISOString() }];
  for (const r of rows) {
    const step = map[r.to_status];
    if (step) steps.push({ step, at: r.occurred_at.toISOString() });
  }
  for (const r of recollections.rows) steps.push({ step: 'recollection_required', at: r.created_at.toISOString() });
  steps.sort((a, b) => a.at.localeCompare(b.at));
  return steps;
}

/**
 * D16: partner-side acknowledgement of the physical handover, by the signed-in partner employee of the kit's branch, AFTER
 * LinusBio MENA confirmed the pickup. Append-only evidence (one per pickup); never changes the status and never stands in
 * for the pickup itself. Nobody can acknowledge on someone else's behalf: the acknowledging account is the session's.
 */
export async function acknowledgeHandover(deps: Deps, actor: SessionInfo, code: string, note: string | undefined, meta: AuditMeta) {
  if (!actor.permissions.has('custody.record_branch')) throw Errors.forbidden();
  const { sample } = await resolveSample(deps.db, deps, code);
  assertNotQuarantined(sample);
  await assertBranchAccess(deps.db, actor, sample, meta);
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM samples WHERE id = $1 FOR UPDATE', [sample.id]);
    const ev = (await tx.query<{ id: string; branch_id: string | null }>(
      `SELECT id, branch_id FROM custody_events WHERE sample_id = $1 AND to_status = 'picked_up_from_partner' AND event_type = 'transition' ORDER BY id DESC LIMIT 1`, [sample.id])).rows[0];
    if (!ev) throw new AppError(409, 'PICKUP_NOT_CONFIRMED', 'LinusBio MENA has not confirmed a pickup of this kit yet. Hand it over only to LinusBio MENA staff, who confirm the pickup first.');
    const done = (await tx.query<{ acknowledged_at: Date }>('SELECT acknowledged_at FROM custody_handover_acknowledgements WHERE custody_event_id = $1', [ev.id])).rows[0];
    if (done) return { acknowledged: true, replayed: true, at: iso(done.acknowledged_at) };
    const role = primaryRole(actor.roles) ?? 'unknown';
    const row = (await tx.query<{ acknowledged_at: Date }>(
      `INSERT INTO custody_handover_acknowledgements (custody_event_id, sample_id, branch_id, acknowledged_by, actor_role, note, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING acknowledged_at`,
      [ev.id, sample.id, sample.branch_id, actor.userId, role, note?.trim().slice(0, 1000) || null, meta.requestId])).rows[0]!;
    await audit(tx, { ...meta, action: 'custody.handover_acknowledged', outcome: 'success', targetType: 'sample', targetId: sample.id, metadata: { kitId: sample.kit_code, custodyEventId: Number(ev.id) } });
    return { acknowledged: true, replayed: false, at: iso(row.acknowledged_at) };
  });
}

export const newIdempotencyKey = () => randomUUID();
