import { AppError, Errors } from '../../lib/errors.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import type { Deps, SessionInfo } from '../../context.ts';
import { audit } from '../audit/audit.service.ts';

// Phase 9 Package 2A (owner approval I1-I8): the five linked identifiers.
// TRACED generates Kit IDs, Customer IDs and Order IDs (= registration tracking IDs). Partner IDs and
// LIS IDs come from the partner's and the laboratory's own systems: they are entered, validated for
// uniqueness within the issuer, corrected only by superseding with a reason, and never generated here.

type AuditMeta = { actorUserId: string | null; actorRole: string | null; ip: string | null; userAgent: string | null; requestId: string };

const AR_MARKS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g;
/**
 * Patient initials, computed on the server only (owner decision D4, 1 Dec 2026): the literal first letter of the
 * recorded first-name field and of the recorded last-name field, formatted "M. A." / "م. أ.". Latin letters are
 * upper-cased; Arabic letters are kept as written without diacritics. Prefixes are NOT skipped ("Al-Qahtani" → "A",
 * "القحطاني" → "ا"). A missing name gives "–" (never any other data). Never an identifier: matching always uses
 * the Kit ID / sample ID.
 */
export function patientInitials(firstName: string | null | undefined, lastName: string | null | undefined): string {
  const first = (s: string | null | undefined) => {
    const clean = (s ?? '').normalize('NFKC').replace(AR_MARKS, '').trim();
    const ch = [...clean].find((c) => /\p{L}/u.test(c));
    return ch ? ch.toLocaleUpperCase('en') : '–';
  };
  return `${first(firstName)}. ${first(lastName)}.`;
}

const REF_RE = /^[A-Za-z0-9][A-Za-z0-9/._-]{1,39}$/;
function checkPattern(value: string, pattern: string | null, code: string, label: string) {
  if (!REF_RE.test(value)) throw new AppError(422, code, `Enter the ${label} exactly as it appears in the issuing system (letters, digits, - _ . /).`);
  if (pattern) {
    let ok = false;
    try { ok = new RegExp(`^(?:${pattern})$`).test(value); } catch { ok = true; } // a broken configured pattern never blocks work
    if (!ok) throw new AppError(422, code, `This ${label} does not match the issuer's format.`);
  }
}
const isUniqueViolation = (err: unknown) => (err as { code?: string }).code === '23505';

/** Partner staff enter their own reference for the order of an open or completed collection session. */
export async function recordPartnerRef(deps: Deps, actor: SessionInfo, sessionId: string, externalRef: string, correctionReason: string | undefined, meta: AuditMeta) {
  return withTx(deps.db, (tx) => recordPartnerRefTx(tx, actor, sessionId, externalRef, correctionReason, meta));
}

/** The same, inside the caller's transaction (used by the single "Link kit" action: Partner ID + kit in one transaction). */
export async function recordPartnerRefTx(tx: Queryable, actor: SessionInfo, sessionId: string, externalRef: string, correctionReason: string | undefined, meta: AuditMeta) {
  const ref = externalRef.trim();
  {
    const { rows } = await tx.query<{ registration_id: string; branch_id: string; staff_user_id: string; partner_id: string | null; ref_pattern: string | null }>(
      `SELECT cs.registration_id, cs.branch_id, cs.staff_user_id, b.partner_id, p.ref_pattern
         FROM collection_sessions cs JOIN collection_branches b ON b.id = cs.branch_id LEFT JOIN partners p ON p.id = b.partner_id
        WHERE cs.id = $1`, [sessionId]);
    const s = rows[0];
    if (!s || s.staff_user_id !== actor.userId) throw Errors.notFound();
    const assigned = await tx.query('SELECT 1 FROM staff_effective_branches WHERE user_id = $1 AND branch_id = $2 AND revoked_at IS NULL', [actor.userId, s.branch_id]);
    if (!assigned.rowCount) throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'You are no longer assigned to this branch.');
    if (!s.partner_id) throw new AppError(409, 'BRANCH_HAS_NO_PARTNER', 'This branch is not linked to a partner organisation.');
    checkPattern(ref, s.ref_pattern, 'PARTNER_REF_INVALID', 'partner reference');
    // Lock order: registration first (as everywhere else).
    await tx.query('SELECT 1 FROM registrations WHERE id = $1 FOR UPDATE', [s.registration_id]);
    const current = (await tx.query<{ id: number; external_ref: string }>(
      'SELECT id, external_ref FROM order_partner_refs WHERE registration_id = $1 AND partner_id = $2 AND superseded_at IS NULL', [s.registration_id, s.partner_id])).rows[0];
    if (current && current.external_ref.toUpperCase() === ref.toUpperCase()) return { partnerRef: ref, unchanged: true };
    if (current) {
      if (!correctionReason?.trim()) throw new AppError(409, 'PARTNER_REF_EXISTS', 'This order already has a partner reference. Give a reason to correct it.');
      await tx.query('UPDATE order_partner_refs SET superseded_at = now(), superseded_by = $2, correction_reason = $3 WHERE id = $1', [current.id, actor.userId, correctionReason.trim()]);
    }
    try {
      await tx.query('INSERT INTO order_partner_refs (registration_id, partner_id, branch_id, external_ref, entered_by) VALUES ($1, $2, $3, $4, $5)',
        [s.registration_id, s.partner_id, s.branch_id, ref, actor.userId]);
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(409, 'PARTNER_REF_IN_USE', 'This partner reference is already linked to another order.');
      throw err;
    }
    await audit(tx, { ...meta, action: current ? 'order.partner_ref_corrected' : 'order.partner_ref_recorded', outcome: 'success', targetType: 'registration', targetId: s.registration_id, metadata: { partnerRef: ref } });
    return { partnerRef: ref, unchanged: false };
  }
}

/** The laboratory enters its own LIS/accession ID for a received sample. */
export async function recordLisId(deps: Deps, actor: SessionInfo, sampleId: string, lisId: string, correctionReason: string | undefined, meta: AuditMeta) {
  const value = lisId.trim();
  return withTx(deps.db, async (tx) => {
    const labs = (await tx.query<{ laboratory_id: string; lis_pattern: string | null }>(
      `SELECT a.laboratory_id, l.lis_pattern FROM staff_lab_assignments a JOIN laboratories l ON l.id = a.laboratory_id
        WHERE a.user_id = $1 AND a.revoked_at IS NULL AND l.active`, [actor.userId])).rows;
    if (labs.length !== 1) throw new AppError(403, 'LAB_NOT_ASSIGNED', 'Your account is not assigned to a laboratory. Ask an administrator.');
    const lab = labs[0]!;
    const sample = (await tx.query<{ registration_id: string; status: string; laboratory_id: string | null; kit_ref: string | null }>('SELECT registration_id, status, laboratory_id, kit_ref FROM samples WHERE id = $1', [sampleId])).rows[0];
    // K1: only a sample routed to the operator's own laboratory (another laboratory's or an unrouted sample looks unknown).
    if (!sample || sample.laboratory_id !== lab.laboratory_id) throw Errors.notFound();
    // D10: the LIS ID is recorded against a sample with a permanent Kit ID (a quarantined legacy record cannot receive one).
    if (!sample.kit_ref) throw new AppError(409, 'LEGACY_SAMPLE_QUARANTINED', 'This historical sample has no permanent Kit ID and is quarantined. Contact LinusBio MENA.');
    if (!['received_by_laboratory', 'analysis_in_progress', 'analysis_completed', 'report_available'].includes(sample.status)) {
      throw new AppError(409, 'LIS_NOT_ALLOWED', 'Enter the laboratory ID after the sample has been received.', { currentStatus: sample.status });
    }
    checkPattern(value, lab.lis_pattern, 'LIS_ID_INVALID', 'laboratory ID');
    await tx.query('SELECT 1 FROM registrations WHERE id = $1 FOR UPDATE', [sample.registration_id]);
    const current = (await tx.query<{ id: number; lis_id: string }>(
      'SELECT id, lis_id FROM lab_accessions WHERE sample_id = $1 AND laboratory_id = $2 AND superseded_at IS NULL', [sampleId, lab.laboratory_id])).rows[0];
    if (current && current.lis_id.toUpperCase() === value.toUpperCase()) return { lisId: current.lis_id, unchanged: true };
    if (current) {
      if (!correctionReason?.trim()) throw new AppError(409, 'LIS_ID_EXISTS', 'This sample already has a laboratory ID. Give a reason to correct it.');
      await tx.query('UPDATE lab_accessions SET superseded_at = now(), superseded_by = $2, correction_reason = $3 WHERE id = $1', [current.id, actor.userId, correctionReason.trim()]);
    }
    try {
      await tx.query('INSERT INTO lab_accessions (sample_id, laboratory_id, lis_id, entered_by) VALUES ($1, $2, $3, $4)', [sampleId, lab.laboratory_id, value.toUpperCase(), actor.userId]);
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(409, 'LIS_ID_IN_USE', 'This laboratory ID is already linked to another sample.');
      throw err;
    }
    await audit(tx, { ...meta, action: current ? 'sample.lis_id_corrected' : 'sample.lis_id_recorded', outcome: 'success', targetType: 'sample', targetId: sampleId, metadata: { lisId: value.toUpperCase() } });
    return { lisId: value.toUpperCase(), unchanged: false };
  });
}

/** Active LIS ID of a sample (any laboratory; one laboratory in the pilot). */
export async function activeLisId(db: Queryable, sampleId: string): Promise<string | null> {
  const { rows } = await db.query<{ lis_id: string }>('SELECT lis_id FROM lab_accessions WHERE sample_id = $1 AND superseded_at IS NULL ORDER BY id DESC LIMIT 1', [sampleId]);
  return rows[0]?.lis_id ?? null;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** The linked identifiers of one order, for authorised administrators (registration.read_full). */
export async function orderIdentifiers(db: Queryable, registrationId: string) {
  const reg = (await db.query<{ tracking_id: string | null; customer_code: string | null; first_name: string; last_name: string }>(
    `SELECT r.tracking_id, u.customer_code, p.first_name, p.last_name FROM registrations r JOIN users u ON u.id = r.account_user_id
       JOIN patients p ON p.id = r.patient_id WHERE r.id = $1`, [registrationId])).rows[0];
  if (!reg) throw Errors.notFound();
  const refs = (await db.query<{ external_ref: string; code: string; entered_at: Date; superseded_at: Date | null; correction_reason: string | null }>(
    `SELECT o.external_ref, p.code, o.entered_at, o.superseded_at, o.correction_reason FROM order_partner_refs o JOIN partners p ON p.id = o.partner_id
      WHERE o.registration_id = $1 ORDER BY o.id`, [registrationId])).rows;
  const kits = (await db.query<{ kit_code: string; status: string; assigned_at: Date; released_at: Date | null; release_reason: string | null }>(
    `SELECT k.kit_code, k.status, a.assigned_at, a.released_at, a.release_reason FROM kit_assignments a JOIN kits k ON k.id = a.kit_id
      WHERE a.registration_id = $1 ORDER BY a.id`, [registrationId])).rows;
  const samples = (await db.query<{ id: string; kit_code: string | null }>(
    `SELECT s.id, k.kit_code FROM samples s LEFT JOIN kits k ON k.id = s.kit_ref WHERE s.registration_id = $1 ORDER BY s.collected_at, s.id`, [registrationId])).rows;
  const lis = (await db.query<{ sample_id: string; lis_id: string; code: string; entered_at: Date; superseded_at: Date | null; correction_reason: string | null }>(
    `SELECT a.sample_id, a.lis_id, l.code, a.entered_at, a.superseded_at, a.correction_reason FROM lab_accessions a JOIN laboratories l ON l.id = a.laboratory_id
      JOIN samples s ON s.id = a.sample_id WHERE s.registration_id = $1 ORDER BY a.id`, [registrationId])).rows;
  return {
    customerId: reg.customer_code,
    orderId: reg.tracking_id,
    patientInitials: patientInitials(reg.first_name, reg.last_name),
    partnerRefs: refs.map((r) => ({ partner: r.code, partnerRef: r.external_ref, enteredAt: iso(r.entered_at), supersededAt: iso(r.superseded_at), correctionReason: r.correction_reason })),
    kits: kits.map((k) => ({ kitId: k.kit_code, status: k.status, assignedAt: iso(k.assigned_at), releasedAt: iso(k.released_at), releaseReason: k.release_reason })),
    samples: samples.map((s) => ({
      kitId: s.kit_code, // D10: the permanent Kit ID identifies the sample (null only for a quarantined legacy record)
      lisIds: lis.filter((l) => l.sample_id === s.id).map((l) => ({ laboratory: l.code, lisId: l.lis_id, enteredAt: iso(l.entered_at), supersededAt: iso(l.superseded_at), correctionReason: l.correction_reason })),
    })),
  };
}
