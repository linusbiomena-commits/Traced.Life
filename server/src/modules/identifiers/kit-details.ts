// K3 (owner approval 1 Dec 2026): the central Kit Details view for authorised administrators. One aggregated read of
// everything linked to a permanent Kit ID, so the administrator never has to search for each identifier separately:
// orders (current and history), customer and patient, consent / questionnaire / identity / payment indicators,
// collection, laboratory, reports and one chronological chain-of-custody timeline, plus relevant audit entries.
// Permissions apply per section:
//   * kit.manage (route): kit, identifiers, indicators, collection, laboratory, report STATUS, timeline;
//   * registration.read_full: full patient name, birth information and representative contact (else initials only);
//   * audit.read: audit entries.
// Never returned: consent choices, signatures, questionnaire answers, report contents (they stay on their own audited pages).
import type { Queryable } from '../../db/pool.ts';
import type { SessionInfo } from '../../context.ts';
import { staffOrderIndicators } from '../operations/operations.service.ts';
import { ageParts, riyadhToday } from '../registrations/rules.ts';
import { patientInitials } from './identifiers.service.ts';

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

type Ev = { at: string | null; kind: 'kit' | 'custody' | 'report' | 'order'; event: string; from: string | null; to: string | null; by: string | null; role: string | null; reason: string | null; ref: string | null };

export async function kitDetails(db: Queryable, session: SessionInfo, kitId: string, kitCode: string) {
  const full = session.permissions.has('registration.read_full');
  const canAudit = session.permissions.has('audit.read');

  // Orders linked to this kit (most recent first) and the samples taken with it.
  const links = (await db.query<{ registration_id: string; assigned_at: Date; released_at: Date | null; release_reason: string | null; replaces_assignment_id: string | null; assigned_by: string | null }>(
    `SELECT a.registration_id, a.assigned_at, a.released_at, a.release_reason, a.replaces_assignment_id::text, u.email AS assigned_by
       FROM kit_assignments a LEFT JOIN users u ON u.id = a.assigned_by WHERE a.kit_id = $1 ORDER BY a.id DESC`, [kitId])).rows;
  const samples = (await db.query<{ id: string; registration_id: string; sample_type: string; status: string; collected_at: Date; collection_mode: string;
    collection_area: string | null; collected_by: string | null; branch_code: string; branch_en: string; lab_code: string | null; lab_name: string | null; lis_id: string | null }>(
    `SELECT s.id, s.registration_id, s.sample_type, s.status, s.collected_at, s.collection_mode, s.collection_area, u.email AS collected_by,
            b.code AS branch_code, b.name_en AS branch_en, l.code AS lab_code, l.name AS lab_name,
            (SELECT la.lis_id FROM lab_accessions la WHERE la.sample_id = s.id AND la.superseded_at IS NULL LIMIT 1) AS lis_id
       FROM samples s JOIN collection_branches b ON b.id = s.branch_id LEFT JOIN users u ON u.id = s.collected_by LEFT JOIN laboratories l ON l.id = s.laboratory_id
      WHERE s.kit_ref = $1 ORDER BY s.collected_at, s.id`, [kitId])).rows;
  const regIds = [...new Set([...links.map((l) => l.registration_id), ...samples.map((s) => s.registration_id)])];

  const orders = [];
  for (const regId of regIds) {
    const r = (await db.query<{ tracking_id: string; status: string; product: string; created_at: Date; collection_method: string; customer_code: string | null; relationship: string;
      first_name: string; last_name: string; dob: string; gender: string; contact_full_name: string; contact_phone: string | null; contact_email: string | null; partner_code: string | null; partner_en: string | null;
      branch_code: string | null; branch_en: string | null }>(
      `SELECT r.tracking_id, r.status, r.product, r.created_at, r.collection_method, u.customer_code, p.relationship, p.first_name, p.last_name, p.gender,
              patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS dob,
              r.contact_full_name, r.contact_phone, r.contact_email, pt.code AS partner_code, pt.name_en AS partner_en, b.code AS branch_code, b.name_en AS branch_en
         FROM registrations r JOIN users u ON u.id = r.account_user_id JOIN patients p ON p.id = r.patient_id LEFT JOIN collection_branches b ON b.id = r.branch_id
         LEFT JOIN partners pt ON pt.id = b.partner_id WHERE r.id = $1`, [regId])).rows[0];
    if (!r) continue;
    const ind = await staffOrderIndicators(db, regId, null); // identifiers + completion indicators only (no choices or answers)
    const idv = (await db.query<{ subject: string | null; status: string; method: string; created_at: Date }>(
      `SELECT subject, status, method, created_at FROM identity_verifications WHERE registration_id = $1 ORDER BY id DESC LIMIT 10`, [regId])).rows;
    const latest = (subject: string) => idv.find((v) => (v.subject ?? 'patient') === subject) ?? null;
    const a = ageParts(r.dob, riyadhToday());
    const link = links.find((l) => l.registration_id === regId);
    orders.push({
      registrationId: regId,
      identifiers: { kitId: kitCode, customerId: r.customer_code, orderId: r.tracking_id, partnerId: ind.identifiers.partnerRef, lisId: ind.identifiers.lisId },
      product: r.product, orderStatus: r.status, orderedAt: iso(r.created_at), collectionMethod: r.collection_method,
      partner: r.partner_code ? { code: r.partner_code, name: r.partner_en } : null, branch: r.branch_code ? { code: r.branch_code, name: r.branch_en } : null,
      link: link ? { assignedAt: iso(link.assigned_at), assignedBy: link.assigned_by, releasedAt: iso(link.released_at), releaseReason: link.release_reason, replacesEarlierLink: Boolean(link.replaces_assignment_id) } : null,
      patient: {
        relationship: r.relationship, initials: patientInitials(r.first_name, r.last_name), gender: r.gender, age: a ? { years: a.years, ...(a.approximate ? { approximate: true } : {}) } : null,
        ...(full ? { firstName: r.first_name, lastName: r.last_name, birth: r.dob } : {}),
      },
      // The representative is the account holder / guardian who ordered for a dependent (contact snapshot of the order).
      representative: r.relationship === 'self' ? null : full ? { name: r.contact_full_name, mobile: r.contact_phone, email: r.contact_email } : { restricted: true },
      indicators: ind.indicators,
      identityVerification: { patient: latest('patient') && { status: latest('patient')!.status, method: latest('patient')!.method, at: iso(latest('patient')!.created_at) },
        guardian: latest('guardian') && { status: latest('guardian')!.status, method: latest('guardian')!.method, at: iso(latest('guardian')!.created_at) } },
      payment: ind.payment, collection: ind.collection, shipmentStatus: ind.shipmentStatus, homeVisit: ind.homeVisit,
    });
  }

  // Laboratory receipt / condition / rejection and reports per sample.
  const sampleOut = [];
  for (const s of samples) {
    const receipt = (await db.query<{ occurred_at: Date; condition: string | null; email: string | null }>(
      `SELECT e.occurred_at, e.condition, u.email FROM custody_events e LEFT JOIN users u ON u.id = e.recorded_by
        WHERE e.sample_id = $1 AND e.to_status = 'received_by_laboratory' ORDER BY e.id DESC LIMIT 1`, [s.id])).rows[0];
    const rejection = (await db.query<{ occurred_at: Date; reason_category: string | null }>(
      `SELECT occurred_at, reason_category FROM custody_events WHERE sample_id = $1 AND to_status = 'rejected' ORDER BY id DESC LIMIT 1`, [s.id])).rows[0];
    const reports = (await db.query<{ id: string; version: number; status: string; scan_status: string; privacy_status: string; uploaded_at: Date; uploaded_by: string | null;
      state: string | null; qa_at: Date | null; qa_by: string | null; physician_at: Date | null; released_at: Date | null; released_by: string | null; revoked_at: Date | null; revoke_reason: string | null; file_revoke_reason: string | null }>(
      `SELECT rf.id, rf.version, rf.status, rf.scan_status, rf.privacy_status, rf.uploaded_at, up.email AS uploaded_by, rv.state, rv.qa_at, qa.email AS qa_by, rv.physician_at,
              rv.released_at, rl.email AS released_by, rv.revoked_at, rv.revoke_reason, rf.revoke_reason AS file_revoke_reason
         FROM report_files rf LEFT JOIN users up ON up.id = rf.uploaded_by LEFT JOIN report_reviews rv ON rv.report_file_id = rf.id
         LEFT JOIN users qa ON qa.id = rv.qa_by LEFT JOIN users rl ON rl.id = rv.released_by
        WHERE rf.sample_id = $1 ORDER BY rf.version DESC`, [s.id])).rows;
    sampleOut.push({
      id: s.id, sampleType: s.sample_type, status: s.status, collectedAt: iso(s.collected_at), collectionMode: s.collection_mode,
      collectionArea: s.collection_area, collectedBy: s.collected_by, branch: { code: s.branch_code, name: s.branch_en },
      laboratory: s.lab_code ? { code: s.lab_code, name: s.lab_name } : null, lisId: s.lis_id,
      receipt: receipt ? { at: iso(receipt.occurred_at), condition: receipt.condition, by: receipt.email } : null,
      rejection: rejection ? { at: iso(rejection.occurred_at), reason: rejection.reason_category } : null,
      reports: reports.map((x) => ({
        reportId: x.id, version: x.version, fileStatus: x.status, scanStatus: x.scan_status, privacyStatus: x.privacy_status, uploadedAt: iso(x.uploaded_at), uploadedBy: x.uploaded_by,
        reviewState: x.state, qaAt: iso(x.qa_at), qaBy: x.qa_by, physicianAt: iso(x.physician_at), releasedAt: iso(x.released_at), releasedBy: x.released_by,
        revokedAt: iso(x.revoked_at), revokeReason: x.revoke_reason ?? x.file_revoke_reason,
      })),
    });
  }

  // One chronological chain-of-custody timeline: kit events, sample custody events, report events, order status changes.
  const sampleIds = samples.map((s) => s.id);
  const reportIds = sampleOut.flatMap((s) => s.reports.map((r) => r.reportId));
  const tl: Ev[] = [];
  for (const e of (await db.query<{ occurred_at: Date; event_type: string; from_status: string | null; to_status: string | null; email: string | null; actor_role: string | null; reason: string | null }>(
    `SELECT e.occurred_at, e.event_type, e.from_status, e.to_status, u.email, e.actor_role, e.reason FROM kit_events e LEFT JOIN users u ON u.id = e.actor_user_id WHERE e.kit_id = $1 ORDER BY e.id`, [kitId])).rows) {
    tl.push({ at: iso(e.occurred_at), kind: 'kit', event: e.event_type, from: e.from_status, to: e.to_status, by: e.email, role: e.actor_role, reason: e.reason, ref: kitCode });
  }
  if (sampleIds.length) {
    for (const e of (await db.query<{ occurred_at: Date; event_type: string; from_status: string | null; to_status: string; email: string | null; actor_role: string; remarks: string | null; reason_category: string | null; location_type: string; handover: Record<string, string>; partner: string | null; lab: string | null; branch: string | null }>(
      `SELECT e.occurred_at, e.event_type, e.from_status, e.to_status, u.email, e.actor_role, e.remarks, e.reason_category, e.location_type, e.handover,
              p.code AS partner, l.code AS lab, b.code AS branch
         FROM custody_events e JOIN samples s ON s.id = e.sample_id LEFT JOIN users u ON u.id = e.recorded_by
         LEFT JOIN collection_branches b ON b.id = s.branch_id LEFT JOIN partners p ON p.id = b.partner_id LEFT JOIN laboratories l ON l.id = s.laboratory_id
        WHERE e.sample_id = ANY($1::uuid[]) ORDER BY e.id`, [sampleIds])).rows) {
      // Migration 0025: the responsible organisation of each custody step, and the transport reference where recorded.
      // D16: the MENA pickup happens at the partner branch but is done by LinusBio MENA (organisation + location).
      const org = e.to_status === 'picked_up_from_partner' && e.event_type === 'transition' ? `LinusBio MENA @ ${e.partner ?? 'partner'} ${e.branch ?? ''}`.trim()
        : e.location_type === 'branch' ? `${e.partner ?? 'partner'}${e.branch ? ` ${e.branch}` : ''}` : e.location_type === 'central_inventory' ? 'LinusBio MENA' : e.location_type === 'laboratory' ? (e.lab ?? 'laboratory') : 'LinusBio MENA (administration)';
      const transport = [e.handover?.courier, e.handover?.shipmentTrackingNumber].filter(Boolean).join(' / ');
      tl.push({ at: iso(e.occurred_at), kind: 'custody', event: e.event_type === 'correction' ? 'correction' : e.to_status, from: e.from_status, to: e.to_status, by: e.email, role: e.actor_role,
        reason: e.reason_category ?? e.remarks, ref: `${kitCode} · ${org}${transport ? ` · ${transport}` : ''}` });
    }
    // D16: the partner employee's own acknowledgement of the physical handover (evidence only).
    for (const a of (await db.query<{ acknowledged_at: Date; email: string | null; actor_role: string; note: string | null; partner: string | null; branch: string }>(
      `SELECT a.acknowledged_at, u.email, a.actor_role, a.note, p.code AS partner, b.code AS branch FROM custody_handover_acknowledgements a
         LEFT JOIN users u ON u.id = a.acknowledged_by JOIN collection_branches b ON b.id = a.branch_id LEFT JOIN partners p ON p.id = b.partner_id
        WHERE a.sample_id = ANY($1::uuid[]) ORDER BY a.id`, [sampleIds])).rows) {
      tl.push({ at: iso(a.acknowledged_at), kind: 'custody', event: 'handover_acknowledged', from: null, to: null, by: a.email, role: a.actor_role, reason: a.note,
        ref: `${kitCode} · ${a.partner ?? 'partner'} ${a.branch}` });
    }
  }
  if (reportIds.length) {
    for (const e of (await db.query<{ created_at: Date; action: string; from_state: string | null; to_state: string; email: string | null; actor_role: string; report_version: number }>(
      `SELECT e.created_at, e.action, e.from_state, e.to_state, u.email, e.actor_role, e.report_version FROM report_review_events e LEFT JOIN users u ON u.id = e.actor_user_id
        WHERE e.report_file_id = ANY($1::uuid[]) ORDER BY e.id`, [reportIds])).rows) {
      tl.push({ at: iso(e.created_at), kind: 'report', event: e.action, from: e.from_state, to: e.to_state, by: e.email, role: e.actor_role, reason: null, ref: `v${e.report_version}` });
    }
    for (const s of sampleOut) for (const r of s.reports) tl.push({ at: r.uploadedAt, kind: 'report', event: 'uploaded', from: null, to: r.fileStatus, by: r.uploadedBy, role: 'lab_operator', reason: null, ref: `v${r.version}` });
  }
  if (regIds.length) {
    for (const e of (await db.query<{ created_at: Date; from_status: string | null; to_status: string; email: string | null; actor_role: string | null; reason: string | null; tracking_id: string }>(
      `SELECT h.created_at, h.from_status, h.to_status, u.email, h.actor_role, h.reason, r.tracking_id FROM registration_status_history h
         JOIN registrations r ON r.id = h.registration_id LEFT JOIN users u ON u.id = h.changed_by WHERE h.registration_id = ANY($1::uuid[]) ORDER BY h.id`, [regIds])).rows) {
      tl.push({ at: iso(e.created_at), kind: 'order', event: e.to_status, from: e.from_status, to: e.to_status, by: e.email, role: e.actor_role, reason: e.reason, ref: e.tracking_id });
    }
  }
  tl.sort((x, y) => (x.at ?? '').localeCompare(y.at ?? '')); // stable: same-time events keep their recorded order

  // Audit entries about this kit, its orders, samples and reports (audit.read only). Metadata is not returned.
  let auditRows: { at: string | null; action: string; outcome: string; by: string | null; role: string | null; targetType: string | null }[] | null = null;
  if (canAudit) {
    const targets = [kitId, ...regIds, ...sampleIds, ...reportIds];
    auditRows = (await db.query<{ occurred_at: Date; action: string; outcome: string; email: string | null; actor_role: string | null; target_type: string | null }>(
      `SELECT a.occurred_at, a.action, a.outcome, u.email, a.actor_role, a.target_type FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.target_id = ANY($1::text[]) OR a.metadata->>'kitId' = $2 ORDER BY a.chain_seq DESC LIMIT 200`, [targets, kitCode])).rows
      .map((a) => ({ at: iso(a.occurred_at), action: a.action, outcome: a.outcome, by: a.email, role: a.actor_role, targetType: a.target_type }));
  }

  return {
    permissions: { fullIdentity: full, audit: canAudit },
    orders, samples: sampleOut, timeline: tl, audit: auditRows,
  };
}
