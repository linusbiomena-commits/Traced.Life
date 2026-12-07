import type { Queryable } from '../../db/pool.ts';
import { ageParts, riyadhToday } from './rules.ts';
import { PRE_COLLECTION_STATUSES } from './registrations.service.ts';
import { customerTimeline } from '../custody/custody.service.ts';

// Customer-facing reads. Every query is scoped by account_user_id: a customer can only ever load
// their own rows, and someone else's registration id behaves exactly like a non-existent one.

type Row = {
  id: string;
  created_at: Date;
  status: string;
  tracking_id: string | null;
  product: string;
  sample_type: string;
  collection_country: string;
  relationship: string;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  gender: string;
  contact_full_name: string;
  contact_email: string;
  contact_phone: string;
  branch_id: string;
  branch_code: string;
  name_en: string;
  name_ar: string;
  city_en: string;
  city_ar: string;
  address_en: string;
  address_ar: string;
  pilot_preview: boolean;
  map_url: string | null;
  collection_method: string;
  home_kit_handover: string | null;
  kit_code: string | null;
  customer_code: string | null;
};

const SELECT = `
  SELECT r.id, r.created_at, r.status, r.tracking_id, r.product, r.sample_type, r.collection_country,
         p.relationship, p.first_name, p.last_name, patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS date_of_birth, p.gender,
         r.contact_full_name, r.contact_email, r.contact_phone,
         b.id AS branch_id, b.code AS branch_code, b.name_en, b.name_ar, b.city_en, b.city_ar, b.address_en, b.address_ar,
         (r.preferred_branch_id IS NOT NULL) AS pilot_preview, b.map_url,
         r.collection_method, r.home_kit_handover, u.customer_code,
         -- Package 2C: the kit linked to the order (active link, else the most recent one)
         (SELECT k.kit_code FROM kit_assignments ka JOIN kits k ON k.id = ka.kit_id WHERE ka.registration_id = r.id ORDER BY ka.released_at IS NULL DESC, ka.id DESC LIMIT 1) AS kit_code
    FROM registrations r
    JOIN users u ON u.id = r.account_user_id
    JOIN patients p ON p.id = r.patient_id
    -- Phase 9 pilot: customers see the Wareed branch they chose (directory preview), not the synthetic test branch.
    -- 7 Dec 2026: a home visit / courier-returned home kit may have no branch yet (assigned internally): LEFT JOIN.
    LEFT JOIN collection_branches b ON b.id = coalesce(r.preferred_branch_id, r.branch_id)`;

function age(dob: string) {
  const a = ageParts(dob, riyadhToday());
  return a ? { years: a.years, months: a.months, ...(a.approximate ? { approximate: true } : {}) } : null; // approximate: birth month only (Phase 9)
}

/** Explicit allowlist of what a customer sees about their own registration (summary). */
function summary(r: Row) {
  return {
    id: r.id,
    createdAt: r.created_at.toISOString(),
    status: r.status,
    trackingId: r.tracking_id,
    orderId: r.tracking_id, // Phase 9: the tracking ID is the Order ID
    customerId: r.customer_code,
    collectionMethod: r.collection_method,
    homeKitHandover: r.home_kit_handover,
    kitId: r.kit_code,
    patient: { firstName: r.first_name, lastName: r.last_name, relationship: r.relationship, gender: r.gender, age: age(r.date_of_birth) },
    // A home visit never shows a branch to the customer (Wareed contacts them; the branch is internal). Null = none yet.
    branch: r.branch_id && r.collection_method !== 'wareed_home'
      ? { id: r.branch_id, nameEn: r.name_en, nameAr: r.name_ar, cityEn: r.city_en, cityAr: r.city_ar, ...(r.pilot_preview ? { pilotPreview: true, mapUrl: r.map_url } : {}) }
      : null,
    qrCode: r.tracking_id && (r.status === 'awaiting_sample_collection' || r.status === 'registration_completed')
      ? { available: true, svgUrl: `/api/v1/me/registrations/${r.id}/qr.svg`, pngUrl: `/api/v1/me/registrations/${r.id}/qr.png` }
      : { available: false },
  };
}

export async function listOwnRegistrations(db: Queryable, userId: string) {
  const { rows } = await db.query<Row>(`${SELECT} WHERE r.account_user_id = $1 ORDER BY r.created_at DESC LIMIT 200`, [userId]);
  return rows.map(summary);
}

export async function getOwnRegistration(db: Queryable, userId: string, id: string) {
  const { rows } = await db.query<Row>(`${SELECT} WHERE r.id = $1 AND r.account_user_id = $2`, [id, userId]);
  const r = rows[0];
  if (!r) return null;
  const consents = await db.query<{ type: string; version: string; title: string; status: string; locale: string; accepted_at: Date }>(
    `SELECT d.doc_type AS type, d.version, d.title, d.status, d.locale, c.accepted_at
       FROM consent_records c JOIN consent_documents d ON d.id = c.consent_document_id
      WHERE c.registration_id = $1 ORDER BY d.doc_type`,
    [id],
  );
  // Phase 9 Milestone 2: orders signed with the consent pack (pilot).
  const pack = await db.query<{ version: string }>(
    'SELECT v.version FROM order_consents oc JOIN consent_pack_versions v ON v.id = oc.pack_version_id WHERE oc.registration_id = $1', [id]);
  const history = await db.query<{ to_status: string; created_at: Date }>(
    'SELECT to_status, created_at FROM registration_status_history WHERE registration_id = $1 ORDER BY id',
    [id],
  );
  const qr = await db.query<{ created_at: Date }>(
    `SELECT created_at FROM customer_qr_tokens WHERE registration_id = $1 AND status = 'active'`, [id]);
  const email = await db.query<{ status: string; sent_at: Date | null; created_at: Date }>(
    `SELECT status, sent_at, created_at FROM email_outbox
      WHERE registration_id = $1 AND kind IN ('registration_confirmation', 'registration_qr_resend')
      ORDER BY created_at DESC LIMIT 1`, [id]);
  const locked = await db.query(
    `SELECT 1 FROM registrations WHERE patient_id = (SELECT patient_id FROM registrations WHERE id = $1)
        AND status <> ALL($2::text[]) LIMIT 1`, [id, PRE_COLLECTION_STATUSES]);
  const preCollection = r.status === 'registration_completed' || r.status === 'awaiting_sample_collection';
  const active = preCollection; // a QR only authorises collection before the sample is taken
  const sample = await db.query<{ collected_at: Date; name_en: string; name_ar: string; city_en: string; city_ar: string }>(
    `SELECT s.collected_at, b.name_en, b.name_ar, b.city_en, b.city_ar
       FROM samples s JOIN registrations rr ON rr.id = s.registration_id
       -- Phase 9 pilot: the customer sees the Wareed branch they chose, never the synthetic test branch.
       JOIN collection_branches b ON b.id = coalesce(rr.preferred_branch_id, s.branch_id)
      WHERE s.registration_id = $1 AND s.status <> 'rejected'`, [id]);
  // Phase 5: an administrator may move the registration to another branch before collection. The first internal
  // assignment of a branch (home visit / courier home kit, from no branch) is not a change for the customer.
  const transfer = await db.query<{ created_at: Date }>(
    'SELECT created_at FROM registration_branch_transfers WHERE registration_id = $1 AND from_branch_id IS NOT NULL ORDER BY id DESC LIMIT 1', [id]);
  const base = summary(r);
  return {
    ...base,
    product: r.product,
    sampleType: r.sample_type,
    collectionCountry: r.collection_country,
    patient: { ...base.patient, dateOfBirth: r.date_of_birth },
    contact: { fullName: r.contact_full_name, email: r.contact_email, phone: r.contact_phone },
    branch: base.branch ? { ...base.branch, code: r.branch_code, mapUrl: r.map_url, addressEn: r.address_en, addressAr: r.address_ar } : null,
    consents: consents.rows.map((c) => ({ type: c.type, version: c.version, title: c.title, locale: c.locale, provisional: c.status !== 'approved', acceptedAt: c.accepted_at.toISOString() })),
    consentPack: pack.rows[0] ? { version: pack.rows[0].version } : null,
    statusHistory: history.rows.map((h) => ({ status: h.to_status, at: h.created_at.toISOString() })),
    qrCode: qr.rows[0] && active
      ? { available: true, issuedAt: qr.rows[0].created_at.toISOString(), pngUrl: `/api/v1/me/registrations/${id}/qr.png`, svgUrl: `/api/v1/me/registrations/${id}/qr.svg` }
      : { available: false },
    email: email.rows[0] ? { status: email.rows[0].status, sentAt: email.rows[0].sent_at?.toISOString() ?? null } : null,
    canCorrectPatient: !locked.rowCount,
    canRegenerateQr: preCollection,
    collection: sample.rows[0]
      ? { collectedAt: sample.rows[0].collected_at.toISOString(), branch: { nameEn: sample.rows[0].name_en, nameAr: sample.rows[0].name_ar, cityEn: sample.rows[0].city_en, cityAr: sample.rows[0].city_ar } }
      : null,
    canResendEmail: active && Boolean(qr.rows[0]),
    branchChangedAt: base.branch ? transfer.rows[0]?.created_at.toISOString() ?? null : null,
    // Phase 6: simplified custody timeline (dates only; no staff, courier, remarks or internal codes).
    timeline: await customerTimeline(db, id, r.created_at),
  };
}

/**
 * Migration 0038: the branches a CUSTOMER may choose. One central directory (no list in the frontend): active branches of
 * an active partner offered to customers (Wareed), authorised for TRACED for the service in question. Opening hours only
 * when an administrator has verified them; never coordinates the partner did not publish.
 */
export const CUSTOMER_PARTNERS = ['WAREED'] as const;
export async function listCustomerBranches(db: Queryable) {
  const { rows } = await db.query(
    `SELECT b.id, b.code, b.name_en, b.name_ar, b.city_en, b.city_ar, b.city_key, b.region_key, b.region_en, b.region_ar, b.district_en, b.district_ar,
            b.address_en, b.address_ar, b.map_url, b.traced_collection, b.traced_dropoff, b.hours_verified_at IS NOT NULL AS hours_verified, b.hours_en, b.hours_ar,
            p.code AS partner
       FROM collection_branches b JOIN partners p ON p.id = b.partner_id
      WHERE b.active AND p.active AND p.code = ANY($1::text[]) AND (b.traced_collection OR b.traced_dropoff)
      ORDER BY b.region_key NULLS LAST, b.sort_order, b.city_en, b.name_en`, [[...CUSTOMER_PARTNERS]]);
  return rows.map((b) => ({
    id: b.id, code: b.code, nameEn: b.name_en, nameAr: b.name_ar, cityEn: b.city_en, cityAr: b.city_ar, addressEn: b.address_en, addressAr: b.address_ar,
    partner: b.partner, regionKey: b.region_key, regionEn: b.region_en || null, regionAr: b.region_ar || null, cityKey: b.city_key,
    districtEn: b.district_en || null, districtAr: b.district_ar || null, mapUrl: b.map_url,
    hours: b.hours_verified ? { en: b.hours_en || null, ar: b.hours_ar || null } : null,
    services: { collection: b.traced_collection, dropoff: b.traced_dropoff },
  }));
}

export async function listCustomerPartners(db: Queryable) {
  const { rows } = await db.query('SELECT code, name_en, name_ar FROM partners WHERE active AND code = ANY($1::text[]) ORDER BY code', [[...CUSTOMER_PARTNERS]]);
  return rows.map((p) => ({ code: p.code, nameEn: p.name_en, nameAr: p.name_ar }));
}

export async function listActiveBranches(db: Queryable) {
  const { rows } = await db.query<{ id: string; code: string; name_en: string; name_ar: string; city_en: string; city_ar: string; address_en: string; address_ar: string }>(
    `SELECT id, code, name_en, name_ar, city_en, city_ar, address_en, address_ar
       FROM collection_branches WHERE active ORDER BY sort_order, name_en`,
  );
  return rows.map((b) => ({ id: b.id, code: b.code, nameEn: b.name_en, nameAr: b.name_ar, cityEn: b.city_en, cityAr: b.city_ar, addressEn: b.address_en, addressAr: b.address_ar }));
}
