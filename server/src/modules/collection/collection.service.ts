import type { Deps, SessionInfo } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { isReservedTestEmail } from '../../lib/synthetic.ts';
import type { AuditMeta } from '../accounts/accounts.service.ts';
import { audit, auditSafe } from '../audit/audit.service.ts';
import { CUSTOMER_TOKEN_PREFIX, customerTokenHmac, extractCustomerToken } from '../qr/qr.service.ts';
import { ageParts, riyadhToday } from '../registrations/rules.ts';
import { currentInstructions, type CollectionInstructions } from './instructions.ts';
import { recordInitialCustody } from '../custody/custody.service.ts';
import { CHECK_ERRORS, orderChecks, type OrderChecks } from '../consents/pack.ts';
import { activeKit, consumeKit } from '../identifiers/kit-link.ts';
import { partnerRefRequired } from '../operations/operations.service.ts';

// Sample collection by staff. PRIVACY: everything returned to staff is produced by the
// allowlist functions in this file (age, date of birth, gender and operational data only).
//
// Lock order used by every writer that touches a registration, to prevent deadlocks:
//   registrations row → patients row → customer_qr_tokens / sessions → audit chain.

const SESSION_MINUTES = 30;

export type VerificationStatus = 'not_verified' | 'pending' | 'verified' | 'failed';
export type InvalidReason = 'UNRECOGNISED' | 'NOT_FOUND' | 'REVOKED' | 'REPLACED' | 'ALREADY_COLLECTED' | 'REGISTRATION_INACTIVE';

type BranchView = { id: string; nameEn: string; nameAr: string; cityEn: string; cityAr: string; code?: string; regionEn?: string; regionAr?: string; districtEn?: string; districtAr?: string; viaOrganization?: boolean; primary?: boolean };

export type StaffScanView =
  | { qrValid: false; reason: InvalidReason; trackingId?: string; sampleStatus?: string }
  | {
      qrValid: true;
      collectionSessionId: string;
      trackingId: string;
      patientAge: { years: number; months: number };
      patientDateOfBirth: string;
      patientGender: 'male' | 'female';
      sampleType: 'hair';
      sampleStatus: string;
      branch: BranchView;
      /**
       * The approved clinical collection instructions for the staff member's language, or null when none are approved.
       * Null never blocks the scan, the Partner ID / kit link or the physical kit receipt (owner decision 8 Dec 2026);
       * it only means staff may not perform a clinical hair collection.
       */
      collectionInstructions: CollectionInstructions | null;
      clinicalCollectionAvailable: boolean;
      identityVerification: { status: VerificationStatus; method: string | null };
      devVerificationAvailable: boolean;
      /** Phase 9 Milestone 2: consent pack + questionnaire status flags only (never the answers). */
      orderChecks: Pick<OrderChecks, 'consentPack' | 'consent' | 'sampleQuestionnaire' | 'hairProducts48h' | 'kitLinked' | 'paymentEligible' | 'problems'>;
      canCollect: boolean;
      /** Same order conditions as canCollect, without the clinical instructions: physical kit receipt at the branch. */
      canReceiveKit: boolean;
      collectionAreaRequired: boolean;
    };

type ScanRow = {
  qr_id: string; qr_status: 'active' | 'revoked' | 'used'; registration_id: string; patient_id: string;
  tracking_id: string; status: string; sample_type: 'hair'; branch_id: string;
  date_of_birth: string; gender: 'male' | 'female'; has_newer_token: boolean;
};

const branchView = (b: { id: string; name_en: string; name_ar: string; city_en: string; city_ar: string }): BranchView =>
  ({ id: b.id, nameEn: b.name_en, nameAr: b.name_ar, cityEn: b.city_en, cityAr: b.city_ar });

/**
 * Active branches the staff member may currently work at: direct assignments plus, through an organisation-wide assignment
 * (migration 0038), every active TRACED-authorised branch of that organisation. Includes region and district for the
 * working-branch selector; the primary branch (if any) is flagged.
 */
export async function assignedBranches(db: Queryable, userId: string): Promise<BranchView[]> {
  const { rows } = await db.query<{ id: string; code: string; name_en: string; name_ar: string; city_en: string; city_ar: string; region_en: string; region_ar: string; district_en: string; district_ar: string; via_organization: boolean; is_primary: boolean }>(
    `SELECT b.id, b.code, b.name_en, b.name_ar, b.city_en, b.city_ar, b.region_en, b.region_ar, b.district_en, b.district_ar, a.via_organization,
            EXISTS (SELECT 1 FROM staff_partner_assignments pa WHERE pa.user_id = a.user_id AND pa.revoked_at IS NULL AND pa.primary_branch_id = b.id) AS is_primary
       FROM staff_effective_branches a JOIN collection_branches b ON b.id = a.branch_id
      WHERE a.user_id = $1 AND b.active
      ORDER BY b.region_key NULLS LAST, b.city_en, b.sort_order, b.name_en`,
    [userId],
  );
  return rows.map((b) => ({
    ...branchView(b), code: b.code, regionEn: b.region_en, regionAr: b.region_ar, districtEn: b.district_en, districtAr: b.district_ar,
    viaOrganization: b.via_organization, primary: b.is_primary,
  }));
}

export async function requireAssignedBranch(db: Queryable, userId: string, branchId: string, meta: AuditMeta): Promise<BranchView> {
  const branch = (await assignedBranches(db, userId)).find((b) => b.id === branchId);
  if (!branch) {
    await auditSafe(db, { ...meta, action: 'staff.branch_denied', outcome: 'denied', targetType: 'branch', targetId: branchId });
    throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'You are not assigned to this branch.');
  }
  return branch;
}

async function latestVerification(db: Queryable, sessionId: string, patientId: string): Promise<{ id: number | null; status: VerificationStatus; method: string | null }> {
  const { rows } = await db.query<{ id: string; status: 'pending' | 'verified' | 'failed'; method: string; current: boolean }>(
    `SELECT v.id, v.status, v.method, (v.patient_version_at = p.updated_at) AS current
       FROM identity_verifications v JOIN patients p ON p.id = v.patient_id
      WHERE v.collection_session_id = $1 AND v.patient_id = $2 AND v.subject = 'patient'
      ORDER BY v.id DESC LIMIT 1`,
    [sessionId, patientId],
  );
  const v = rows[0];
  if (!v) return { id: null, status: 'not_verified', method: null };
  // A correction to the patient's details after verification means it must be done again.
  if (!v.current) return { id: null, status: 'not_verified', method: null };
  return { id: Number(v.id), status: v.status, method: v.method };
}

const areaRequired = (deps: Deps) => deps.config.collectionAreaPolicy !== 'not_collected';

/**
 * The clinical collection instructions to show, or null when none are available. Owner decision (8 Dec 2026): the partner
 * portal's primary job is physical kit receipt, identification and chain of custody, so missing clinical instructions
 * must not block the scan; they are enforced only where staff actually collect the hair sample (confirmCollection).
 */
function instructionsFor(all: CollectionInstructions[], locale: 'en' | 'ar'): CollectionInstructions | null {
  return all.find((i) => i.locale === locale) ?? all[0] ?? null;
}

/** The only function that builds what staff see after a valid scan (explicit allowlist). */
function toScanView(
  deps: Deps, r: Pick<ScanRow, 'tracking_id' | 'status' | 'sample_type' | 'date_of_birth' | 'gender'>, sessionId: string,
  branch: BranchView, instructions: CollectionInstructions | null, verification: { status: VerificationStatus; method: string | null }, checks: OrderChecks,
  devSimulation = false,
): StaffScanView {
  const age = ageParts(r.date_of_birth, riyadhToday())!;
  return {
    qrValid: true,
    collectionSessionId: sessionId,
    trackingId: r.tracking_id,
    patientAge: { years: age.years, months: age.months, ...(age.approximate ? { approximate: true } : {}) },
    patientDateOfBirth: r.date_of_birth, // owner, 24 Dec 2026: full date of birth (YYYY-MM for month-only records)
    patientGender: r.gender,
    sampleType: r.sample_type,
    sampleStatus: r.status,
    branch,
    collectionInstructions: instructions,
    clinicalCollectionAvailable: Boolean(instructions),
    identityVerification: { status: verification.status, method: verification.method },
    // identity-simulation guard: shown only when the development flag is on AND the order belongs to a synthetic test account.
    devVerificationAvailable: devSimulation,
    // Required exactly when the server requires it at collection (consent-pack orders, policy 'required').
    collectionAreaRequired: areaRequired(deps) && checks.consentPack,
    orderChecks: { consentPack: checks.consentPack, consent: checks.consent, sampleQuestionnaire: checks.sampleQuestionnaire, hairProducts48h: checks.hairProducts48h, kitLinked: checks.kitLinked, paymentEligible: checks.paymentEligible, problems: checks.problems },
    canCollect: Boolean(instructions) && r.status === 'awaiting_sample_collection' && checks.canCollect && Boolean(checks.kitLinked), // no identity check since 7 Dec 2026; a linked kit is still required
    canReceiveKit: r.status === 'awaiting_sample_collection' && checks.canCollect && Boolean(checks.kitLinked),
  };
}

/**
 * Validates a scanned customer QR for the staff member's selected branch and opens (or resumes)
 * a collection session. Never marks identity as verified: a QR proves possession, not identity.
 */
export async function scanCustomerQr(deps: Deps, staff: SessionInfo, scanned: string, branchId: string | null, meta: AuditMeta): Promise<StaffScanView> {
  const { db } = deps;
  const invalid = async (reason: InvalidReason, registrationId?: string, extra: Partial<StaffScanView> = {}) => {
    await auditSafe(db, { ...meta, action: 'qr.validated', outcome: 'failure', targetType: registrationId ? 'registration' : null, targetId: registrationId ?? null, metadata: { reason: reason.toLowerCase() } });
    return { qrValid: false as const, reason, ...extra } as StaffScanView;
  };

  const token = extractCustomerToken(scanned);
  if (!token) return invalid('UNRECOGNISED');
  // 7 Dec 2026: a pilot order QR ("c1_") is never valid on a production server.
  if (deps.config.env === 'production' && token.startsWith(CUSTOMER_TOKEN_PREFIX)) {
    await auditSafe(db, { ...meta, action: 'qr.validated', outcome: 'denied', targetType: null, targetId: null, metadata: { reason: 'pilot_qr' } });
    throw new AppError(409, 'PILOT_QR_NOT_VALID', 'This QR code is from the closed TRACED pilot and is not valid. Do not use this kit or order and do not type its ID; set it aside and contact LinusBio MENA.');
  }
  const { rows } = await db.query<ScanRow>(
    `SELECT q.id AS qr_id, q.status AS qr_status, r.id AS registration_id, r.patient_id, r.tracking_id, r.status, r.sample_type, r.branch_id,
            patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS date_of_birth, p.gender,
            EXISTS (SELECT 1 FROM customer_qr_tokens n WHERE n.registration_id = r.id AND n.created_at > q.created_at) AS has_newer_token
       FROM customer_qr_tokens q JOIN registrations r ON r.id = q.registration_id JOIN patients p ON p.id = r.patient_id
      WHERE q.token_hmac = $1`,
    [customerTokenHmac(deps, token)],
  );
  const row = rows[0];
  if (!row) return invalid('NOT_FOUND');

  // 7 Dec 2026: a home visit without an assigned Wareed branch cannot be collected yet (the coordinator assigns it first).
  if (!row.branch_id) {
    await auditSafe(db, { ...meta, action: 'qr.validated', outcome: 'denied', targetType: 'registration', targetId: row.registration_id, metadata: { reason: 'branch_not_assigned' } });
    throw new AppError(409, 'BRANCH_NOT_ASSIGNED', 'No Wareed branch is assigned to this order yet. The home-visit coordinator assigns it first.');
  }
  // Branch authorisation before revealing anything else about the registration.
  // Migration 0038: the staff member works at their selected WORKING branch (validated here, never trusted from the
  // client). The customer's chosen branch is only their preference: collection may happen at any other authorised branch
  // of the SAME organisation (the actual branch is recorded on the session, the sample and custody). Never across
  // organisations, whatever IDs are sent.
  const branches = await assignedBranches(db, staff.userId);
  const workingId = branchId ?? (branches.some((b) => b.id === row.branch_id) ? row.branch_id : null);
  const working = workingId ? branches.find((b) => b.id === workingId) : undefined;
  if (!working || !(await samePartner(db, working.id, row.branch_id))) {
    await auditSafe(db, { ...meta, action: 'qr.validated', outcome: 'denied', targetType: 'registration', targetId: row.registration_id, metadata: { reason: 'branch_not_authorized', workingBranchId: workingId } });
    throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'This registration is for a branch you are not assigned to or have not selected.');
  }
  const regBranch = working;
  if (row.qr_status === 'used' || row.status === 'sample_collected' || (await hasLiveSample(db, row.registration_id))) {
    return invalid('ALREADY_COLLECTED', row.registration_id, { trackingId: row.tracking_id, sampleStatus: row.status });
  }
  if (row.qr_status === 'revoked') return invalid(row.has_newer_token ? 'REPLACED' : 'REVOKED', row.registration_id);
  if (row.status !== 'awaiting_sample_collection') return invalid('REGISTRATION_INACTIVE', row.registration_id);

  const instructions = instructionsFor(await currentInstructions(db, deps.config), staff.locale);

  // Resume this staff member's open session for the same token, or start a new one.
  const existing = await db.query<{ id: string }>(
    `SELECT id FROM collection_sessions
      WHERE registration_id = $1 AND qr_token_id = $2 AND staff_user_id = $3 AND branch_id = $4
        AND completed_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`,
    [row.registration_id, row.qr_id, staff.userId, working.id],
  );
  const sessionId = existing.rows[0]?.id ?? (await db.query<{ id: string }>(
    `INSERT INTO collection_sessions (registration_id, qr_token_id, staff_user_id, branch_id, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5)) RETURNING id`,
    [row.registration_id, row.qr_id, staff.userId, working.id, SESSION_MINUTES],
  )).rows[0]!.id;

  await db.query('UPDATE customer_qr_tokens SET last_validated_at = now() WHERE id = $1', [row.qr_id]);
  await audit(db, {
    ...meta, action: 'qr.validated', outcome: 'success', targetType: 'registration', targetId: row.registration_id,
    fieldsAccessed: ['patient.age', 'patient.date_of_birth', 'patient.gender', 'registration.tracking_id', 'registration.status'],
    metadata: { collectionSessionId: sessionId, workingBranchId: working.id, preferredBranchId: row.branch_id, crossBranch: working.id !== row.branch_id },
  });
  const verification = await latestVerification(db, sessionId, row.patient_id);
  const view = toScanView(deps, row, sessionId, regBranch, instructions, verification, await orderChecks(db, row.registration_id), await devSimulationAllowed(deps, db, row.registration_id));
  return withPreferred(db, view, row.branch_id);
}

/** True when both branches belong to the same (non-null) partner organisation. */
export async function samePartner(db: Queryable, a: string, b: string): Promise<boolean> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(DISTINCT partner_id)::int AS n FROM collection_branches WHERE id = ANY($1::uuid[]) AND partner_id IS NOT NULL HAVING count(*) = $2`,
    [[a, b], a === b ? 1 : 2]);
  return rows[0]?.n === 1;
}

/** Adds the customer's preferred branch (names only) when the scan happens at another branch. */
async function withPreferred(db: Queryable, view: StaffScanView, preferredId: string): Promise<StaffScanView> {
  if (!view.qrValid || view.branch.id === preferredId) return view.qrValid ? { ...view, crossBranch: false } as StaffScanView : view;
  const b = (await db.query<{ id: string; name_en: string; name_ar: string; city_en: string; city_ar: string }>(
    'SELECT id, name_en, name_ar, city_en, city_ar FROM collection_branches WHERE id = $1', [preferredId])).rows[0];
  return { ...view, crossBranch: true, preferredBranch: b ? branchView(b) : null } as StaffScanView;
}

async function hasLiveSample(db: Queryable, registrationId: string): Promise<boolean> {
  return Boolean((await db.query(`SELECT 1 FROM samples WHERE registration_id = $1 AND status <> 'rejected'`, [registrationId])).rowCount);
}

type SessionRow = {
  id: string; registration_id: string; qr_token_id: string; staff_user_id: string; branch_id: string;
  expires_at: Date; completed_at: Date | null; expired: boolean;
};

/** Loads a session owned by this staff member (someone else's session id behaves like a missing one). */
async function ownSession(db: Queryable, staffUserId: string, sessionId: string, lock = false): Promise<SessionRow> {
  const { rows } = await db.query<SessionRow>(
    `SELECT id, registration_id, qr_token_id, staff_user_id, branch_id, expires_at, completed_at, (expires_at <= now()) AS expired
       FROM collection_sessions WHERE id = $1 AND staff_user_id = $2 ${lock ? 'FOR UPDATE' : ''}`,
    [sessionId, staffUserId],
  );
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  return rows[0];
}

/** Current state of a collection session (same allowlist as a scan). */
export async function sessionView(deps: Deps, staff: SessionInfo, sessionId: string, meta: AuditMeta): Promise<StaffScanView> {
  const s = await ownSession(deps.db, staff.userId, sessionId);
  const branch = await requireAssignedBranch(deps.db, staff.userId, s.branch_id, meta);
  if (s.completed_at) throw new AppError(409, 'SESSION_COMPLETED', 'This collection has already been confirmed.');
  if (s.expired) throw new AppError(409, 'SESSION_EXPIRED', 'This scan has expired. Please scan the QR code again.');
  const { rows } = await deps.db.query<Pick<ScanRow, 'tracking_id' | 'status' | 'sample_type' | 'date_of_birth' | 'gender' | 'patient_id'>>(
    `SELECT r.tracking_id, r.status, r.sample_type, r.patient_id, patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS date_of_birth, p.gender
       FROM registrations r JOIN patients p ON p.id = r.patient_id WHERE r.id = $1`,
    [s.registration_id],
  );
  const r = rows[0]!;
  const instructions = instructionsFor(await currentInstructions(deps.db, deps.config), staff.locale);
  return toScanView(deps, r, s.id, branch, instructions, await latestVerification(deps.db, s.id, r.patient_id), await orderChecks(deps.db, s.registration_id), await devSimulationAllowed(deps, deps.db, s.registration_id));
}

/**
 * identity-simulation guard: the simulated identity check exists for synthetic testing only. It is allowed when ALL hold:
 * DEV_IDENTITY_VERIFICATION is on (the configuration refuses it in production), the environment is not production,
 * and the order's customer account uses an IETF-reserved test domain (lib/synthetic.ts), so it can never be used
 * on a real customer's record. Real verification (staff-led document check, guardian check) is unchanged.
 */
export async function devSimulationAllowed(deps: Deps, db: Queryable, registrationId: string): Promise<boolean> {
  if (!deps.config.devIdentityVerification || deps.config.env === 'production') return false;
  const { rows } = await db.query<{ email: string }>(
    'SELECT u.email FROM registrations r JOIN users u ON u.id = r.account_user_id WHERE r.id = $1', [registrationId]);
  return isReservedTestEmail(rows[0]?.email);
}

/**
 * DEVELOPMENT ONLY: records a simulated identity-verification outcome (synthetic test accounts only, see
 * devSimulationAllowed). Never available in production.
 */
export async function recordDevVerification(deps: Deps, staff: SessionInfo, sessionId: string, outcome: 'pending' | 'verified' | 'failed', meta: AuditMeta) {
  if (!deps.config.devIdentityVerification || deps.config.env === 'production') {
    throw new AppError(404, 'NOT_FOUND', 'Not found.');
  }
  try {
    await withTx(deps.db, async (tx) => {
      const s = await ownSession(tx, staff.userId, sessionId, true);
      if (s.completed_at || s.expired) throw new AppError(409, 'SESSION_CLOSED', 'This scan is no longer open. Please scan again.');
      if (!(await devSimulationAllowed(deps, tx, s.registration_id))) {
        throw new AppError(403, 'SIMULATION_NOT_ALLOWED', 'Simulated identity checks are only for synthetic test accounts. Use the staff identity check.');
      }
      // patient_version_at is copied inside SQL: a JavaScript Date would drop PostgreSQL's
      // microseconds and the "still current?" comparison would then always fail.
      await tx.query(
        `INSERT INTO identity_verifications (collection_session_id, registration_id, patient_id, method, status, patient_version_at, performed_by)
         SELECT $1, r.id, p.id, 'dev_simulated', $3, p.updated_at, $4
           FROM registrations r JOIN patients p ON p.id = r.patient_id WHERE r.id = $2`,
        [s.id, s.registration_id, outcome, staff.userId],
      );
      await audit(tx, { ...meta, action: 'identity.verification_recorded', outcome: 'success', targetType: 'registration', targetId: s.registration_id, metadata: { method: 'dev_simulated', status: outcome, collectionSessionId: s.id } });
    });
  } catch (err) {
    if (err instanceof AppError && err.code === 'SIMULATION_NOT_ALLOWED') {
      await auditSafe(deps.db, { ...meta, action: 'identity.dev_simulation_refused', outcome: 'denied', targetType: 'collection_session', targetId: sessionId, metadata: { reason: 'not_synthetic_account' } });
    }
    throw err;
  }
  return sessionView(deps, staff, sessionId, meta);
}

type ClinicalInput = { instructionsId: string; checklist: string[]; collectionArea?: 'back_of_head' | 'other'; collectionAreaNote?: string };
/** Physical kit receipt: the Kit ID shown to staff (must still be the order's linked kit) and the package condition. */
type KitReceiptInput = { kitId: string; kitCondition: 'intact' | 'damaged'; notes?: string };
type BranchRecord = { trackingId: string; status: 'sample_collected'; collectedAt: string; branch: BranchView; sample: { id: string; kitId: string }; collectionMode: 'staff_collected' | 'kit_received' };

/**
 * CLINICAL collection (staff collect the hair sample) in ONE transaction that re-checks everything: session ownership and
 * expiry, staff still active with collect permission, branch assignment, QR token still the active one, registration
 * still awaiting collection, no live sample, the order checks and the complete checklist of the current APPROVED
 * instructions (mandatory whenever staff perform a clinical collection).
 */
export async function confirmCollection(deps: Deps, staff: SessionInfo, sessionId: string, input: ClinicalInput, meta: AuditMeta): Promise<BranchRecord> {
  return recordAtBranch(deps, staff, sessionId, { mode: 'staff_collected', ...input }, meta);
}

/**
 * PHYSICAL KIT RECEIPT at the branch (owner decision 8 Dec 2026): the customer presents the order QR and hands over the
 * kit; staff link the Partner ID and the permanent kit (existing "Link kit" step), then acknowledge receipt here. Same
 * transaction and re-checks as a clinical collection (session, permission, branch authorisation, single-use QR, consent,
 * required questionnaire and the 48-hour hair-product rule, Partner ID, linked kit, home-kit refusal) EXCEPT the clinical
 * instructions and checklist, because staff did not collect the sample. Starts the same chain of custody (kit consumed,
 * custody event at the branch, order status sample_collected) so LinusBio MENA pickup, MENA receipt and laboratory
 * shipment work unchanged.
 */
export async function confirmKitReceipt(deps: Deps, staff: SessionInfo, sessionId: string, input: KitReceiptInput, meta: AuditMeta): Promise<BranchRecord> {
  return recordAtBranch(deps, staff, sessionId, { mode: 'kit_received', ...input }, meta);
}

async function recordAtBranch(
  deps: Deps, staff: SessionInfo, sessionId: string, input: ({ mode: 'staff_collected' } & ClinicalInput) | ({ mode: 'kit_received' } & KitReceiptInput), meta: AuditMeta,
): Promise<BranchRecord> {
  const clinical = input.mode === 'staff_collected';
  try {
    return await withTx(deps.db, async (tx) => {
      const s0 = await ownSession(tx, staff.userId, sessionId);
      // 1) registration row first (same lock order as QR replacement and corrections)
      const reg = (await tx.query<{ id: string; tracking_id: string; status: string; patient_id: string; branch_id: string; collection_method: string }>(
        'SELECT id, tracking_id, status, patient_id, branch_id, collection_method FROM registrations WHERE id = $1 FOR UPDATE', [s0.registration_id])).rows[0]!;
      // 2) patient row, so a concurrent correction can't slip in after the verification check
      await tx.query('SELECT 1 FROM patients WHERE id = $1 FOR UPDATE', [reg.patient_id]);
      const s = await ownSession(tx, staff.userId, sessionId, true);

      if (s.completed_at) throw new AppError(409, 'ALREADY_COLLECTED', 'This sample has already been collected.');
      if (s.expired) throw new AppError(409, 'SESSION_EXPIRED', 'This scan has expired. Please scan the QR code again.');

      const allowed = await tx.query(
        `SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN role_permissions rp ON rp.role_key = ur.role_key
          WHERE u.id = $1 AND u.status = 'active' AND rp.permission_key = 'collection.collect' LIMIT 1`, [staff.userId]);
      if (!allowed.rowCount) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.');

      // Migration 0038: the working branch must still be one of the staff member's effective branches (direct or through
      // the organisation) and active; the order's preferred branch must belong to the same organisation. The branch row is
      // locked so a concurrent deactivation waits for (or blocks) this collection.
      await tx.query('SELECT 1 FROM collection_branches WHERE id = $1 FOR SHARE', [s.branch_id]);
      const assignment = await tx.query(
        `SELECT 1 FROM staff_effective_branches a JOIN collection_branches b ON b.id = a.branch_id
          WHERE a.user_id = $1 AND a.branch_id = $2 AND b.active`, [staff.userId, s.branch_id]);
      if (!assignment.rowCount || !reg.branch_id || !(await samePartner(tx, s.branch_id, reg.branch_id))) throw new AppError(403, 'BRANCH_NOT_AUTHORIZED', 'You are no longer assigned to this branch.');

      if (reg.status === 'sample_collected' || (await hasLiveSample(tx, reg.id))) throw new AppError(409, 'ALREADY_COLLECTED', 'This sample has already been collected.');
      if (reg.status !== 'awaiting_sample_collection') throw new AppError(409, 'REGISTRATION_INACTIVE', 'This registration can no longer be collected.');

      const token = (await tx.query<{ status: string }>('SELECT status FROM customer_qr_tokens WHERE id = $1 FOR UPDATE', [s.qr_token_id])).rows[0]!;
      if (token.status !== 'active') throw new AppError(409, 'QR_REPLACED', 'The QR code was replaced or revoked. Please scan the customer’s current QR code.');

      // Owner decision 7 Dec 2026: partner staff no longer check the patient's or the guardian's identity document before
      // collection (no identity step, no identity record). Samples collected earlier keep their recorded verification.

      // Phase 9 Milestone 2: consent pack orders need every required consent in force and the sample information.
      const checks = await orderChecks(tx, reg.id);
      if (!checks.canCollect) throw new AppError(409, checks.problems[0]!, CHECK_ERRORS[checks.problems[0]!], { problems: checks.problems });
      // Milestone 4: a home self-collection kit is never collected by staff (its sample is customer-declared).
      if (reg.collection_method === 'home_kit') throw new AppError(409, 'COLLECTION_METHOD_HOME_KIT', 'This order is a home self-collection kit: receive the returned kit instead.');
      if (checks.consentPack) {
        // The staff-entered area of collection is validated at a clinical collection.
        // Partner ID: saved together with the kit by the single "Link kit" action.
        const partner = (await tx.query<{ partner_id: string | null; ref: boolean }>(
          `SELECT b.partner_id, EXISTS (SELECT 1 FROM order_partner_refs o WHERE o.registration_id = $1 AND o.superseded_at IS NULL) AS ref
             FROM collection_branches b WHERE b.id = $2`, [reg.id, s.branch_id])).rows[0];
        if (partnerRefRequired(true, reg.collection_method, partner?.partner_id ?? null) && !partner?.ref) {
          throw new AppError(409, 'PARTNER_REF_MISSING', 'Enter the Partner ID and link the kit before collecting the sample.');
        }
        // Area of collection (LBM-TRC-CON-001 v1.0 Part C §1, staff, REQUIRED). Only an approved amendment may switch the
        // policy to 'not_collected'; then nothing is stored (never a default such as "Back of head").
        if (input.mode === 'staff_collected' && areaRequired(deps)) {
          if (!input.collectionArea) throw new AppError(422, 'COLLECTION_AREA_REQUIRED', 'Record the area of collection.');
          if (input.collectionArea === 'other' && (input.collectionAreaNote?.trim().length ?? 0) < 2) throw new AppError(422, 'COLLECTION_AREA_NOTE_REQUIRED', 'Describe the other area of collection.');
        }
      }
      // Kit receipt: staff did not collect the sample, so no area of collection is recorded (never a default).
      const area = input.mode === 'staff_collected' && areaRequired(deps) ? input.collectionArea ?? null : null;

      // Clinical collection only: the current APPROVED instructions and their complete checklist are mandatory.
      let instructions: CollectionInstructions | null = null;
      let given: string[] = [];
      if (input.mode === 'staff_collected') {
        instructions = (await currentInstructions(tx, deps.config)).find((i) => i.id === input.instructionsId) ?? null;
        if (!instructions) throw new AppError(409, 'INSTRUCTIONS_OUTDATED', 'The collection instructions have changed. Please review the current version.');
        const required = instructions.checklist.map((c) => c.id).sort();
        given = [...new Set(input.checklist)].sort();
        if (required.length !== given.length || required.some((id, i) => id !== given[i])) {
          throw new AppError(422, 'CHECKLIST_INCOMPLETE', 'Complete every item on the collection checklist.', { required });
        }
      }

      // D10 (final, 1 Dec 2026): the permanent Kit ID is the sample's only physical identifier. A sample can only be
      // recorded with the order's linked kit; no separate sample ID or sample QR is generated. The kit is consumed
      // (never reused) in this transaction.
      const kit = await activeKit(tx, reg.id);
      if (!kit) throw new AppError(409, 'KIT_REQUIRED', 'Scan the permanent kit QR to link the kit to this order before collecting the sample.');
      // Kit receipt: the kit in the staff member's hands (shown on their screen) must still be the order's linked kit.
      if (input.mode === 'kit_received' && input.kitId.trim().toUpperCase() !== kit.kit_code.toUpperCase()) {
        throw new AppError(409, 'KIT_MISMATCH', 'This kit is not the kit linked to this order. Scan the order QR again and check the kit.');
      }
      const sample = await tx.query<{ id: string; collected_at: Date }>(
        `INSERT INTO samples (registration_id, branch_id, collected_by, collection_session_id, identity_verification_id, instructions_id, checklist, kit_ref, collection_area, collection_area_note, collection_mode)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, collected_at`,
        [reg.id, s.branch_id, staff.userId, s.id, null, instructions?.id ?? null, JSON.stringify(given), kit.kit_id, area,
          input.mode === 'staff_collected' && area === 'other' ? input.collectionAreaNote!.trim().slice(0, 200) : null, input.mode],
      );
      const sampleRowId = sample.rows[0]!.id;
      await consumeKit(tx, kit, staff.userId, meta.actorRole);
      if (reg.collection_method === 'wareed_home') {
        await tx.query(`INSERT INTO home_visit_events (registration_id, status, actor_user_id, actor_role) VALUES ($1, 'completed', $2, 'collection_staff')`, [reg.id, staff.userId]);
      }
      await recordInitialCustody(tx, { id: sampleRowId, registrationId: reg.id, branchId: s.branch_id }, staff.userId,
        input.mode === 'kit_received' ? { condition: input.kitCondition, remarks: input.notes?.trim() || null } : undefined);
      await tx.query(`UPDATE registrations SET status = 'sample_collected' WHERE id = $1`, [reg.id]);
      await tx.query(
        `INSERT INTO registration_status_history (registration_id, from_status, to_status, changed_by, actor_role, reason)
         VALUES ($1, 'awaiting_sample_collection', 'sample_collected', $2, 'collection_staff', $3)`,
        [reg.id, staff.userId, clinical ? 'sample collected at branch' : 'kit received at branch'],
      );
      // The customer QR has done its job: it can never authorise another collection.
      await tx.query(`UPDATE customer_qr_tokens SET status = 'used', used_at = now() WHERE id = $1`, [s.qr_token_id]);
      await tx.query('UPDATE collection_sessions SET completed_at = now() WHERE id = $1', [s.id]);
      const actualPartner = (await tx.query<{ partner_id: string | null }>('SELECT partner_id FROM collection_branches WHERE id = $1', [s.branch_id])).rows[0]?.partner_id ?? null;
      await audit(tx, {
        ...meta, action: clinical ? 'sample.collected' : 'sample.kit_received', outcome: 'success', targetType: 'registration', targetId: reg.id,
        metadata: {
          trackingId: reg.tracking_id, kitId: kit.kit_code, branchId: s.branch_id, actualBranchId: s.branch_id, preferredBranchId: reg.branch_id,
          crossBranch: s.branch_id !== reg.branch_id, partnerId: actualPartner, previousStatus: 'awaiting_sample_collection', newStatus: 'sample_collected',
          collectionSessionId: s.id, collectionMode: input.mode, instructionsVersion: instructions?.version ?? null, identityCheck: 'not_required',
          ...(input.mode === 'kit_received' ? { clinicalCollection: false, kitCondition: input.kitCondition } : {}),
        },
      });
      const branch = (await tx.query<{ id: string; name_en: string; name_ar: string; city_en: string; city_ar: string }>(
        'SELECT id, name_en, name_ar, city_en, city_ar FROM collection_branches WHERE id = $1', [s.branch_id])).rows[0]!;
      return {
        trackingId: reg.tracking_id, status: 'sample_collected' as const, collectedAt: sample.rows[0]!.collected_at.toISOString(), branch: branchView(branch),
        sample: { id: sampleRowId, kitId: kit.kit_code }, collectionMode: input.mode,
      };
    });
  } catch (err) {
    // A simultaneous confirmation that lost the race hits the one-live-sample unique index.
    if ((err as { code?: string; constraint?: string }).code === '23505') {
      throw new AppError(409, 'ALREADY_COLLECTED', 'This sample has already been collected.');
    }
    if (err instanceof AppError && err.status !== 422) {
      await auditSafe(deps.db, { ...meta, action: clinical ? 'sample.collect_refused' : 'sample.kit_receipt_refused', outcome: 'failure', metadata: { reason: err.code, collectionSessionId: sessionId } });
    }
    throw err;
  }
}

/** Collection history for the staff member's assigned branches (explicit allowlist per row). */
export async function collectionHistory(
  deps: Deps, staff: SessionInfo,
  q: { from?: string; to?: string; branchId?: string; status?: string; trackingId?: string; limit: number; before?: string },
  meta: AuditMeta,
) {
  const branches = await assignedBranches(deps.db, staff.userId);
  let branchIds = branches.map((b) => b.id);
  if (q.branchId) {
    await requireAssignedBranch(deps.db, staff.userId, q.branchId, meta);
    branchIds = [q.branchId];
  }
  if (!branchIds.length) return { items: [], branches };
  const where = ['s.branch_id = ANY($1::uuid[])'];
  const params: unknown[] = [branchIds];
  const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (q.from) add(`s.collected_at >= (?::date)::timestamp AT TIME ZONE 'Asia/Riyadh'`, q.from);
  if (q.to) add(`s.collected_at < ((?::date) + 1)::timestamp AT TIME ZONE 'Asia/Riyadh'`, q.to);
  if (q.status) add('r.status = ?', q.status);
  if (q.trackingId) add('r.tracking_id = ?', q.trackingId);
  if (q.before) add('s.collected_at < ?::timestamptz', q.before);
  params.push(q.limit);
  const { rows } = await deps.db.query<{ tracking_id: string; status: string; sample_type: 'hair'; collected_at: Date; date_of_birth: string; gender: 'male' | 'female'; branch_id: string; collected_by: string; collected_day: string }>(
    `SELECT r.tracking_id, r.status, s.sample_type, s.collected_at, s.branch_id, s.collected_by,
            patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS date_of_birth, p.gender,
            to_char(s.collected_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') AS collected_day
       FROM samples s JOIN registrations r ON r.id = s.registration_id JOIN patients p ON p.id = r.patient_id
      WHERE ${where.join(' AND ')}
      ORDER BY s.collected_at DESC LIMIT $${params.length}`,
    params,
  );
  const byId = new Map(branches.map((b) => [b.id, b]));
  const items = rows.map((r) => {
    const age = ageParts(r.date_of_birth, r.collected_day)!; // age on the day of collection
    return {
      trackingId: r.tracking_id,
      patientAge: { years: age.years, months: age.months, ...(age.approximate ? { approximate: true } : {}) },
      patientDateOfBirth: r.date_of_birth,
      patientGender: r.gender,
      sampleType: r.sample_type,
      sampleStatus: r.status,
      collectedAt: r.collected_at.toISOString(),
      branch: byId.get(r.branch_id)!,
      collectedByMe: r.collected_by === staff.userId,
    };
  });
  return { items, branches, nextBefore: items.length === q.limit ? items.at(-1)!.collectedAt : null };
}

/** Today's figures (Asia/Riyadh day) for one assigned branch, plus recent activity. */
export async function staffDashboard(deps: Deps, staff: SessionInfo, branchId: string, meta: AuditMeta) {
  const branch = await requireAssignedBranch(deps.db, staff.userId, branchId, meta);
  const { rows } = await deps.db.query<{ at_branch: number; by_me: number; awaiting: number }>(
    `SELECT
       (SELECT count(*)::int FROM samples WHERE branch_id = $1 AND collected_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh') AS at_branch,
       (SELECT count(*)::int FROM samples WHERE branch_id = $1 AND collected_by = $2 AND collected_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh') AS by_me,
       (SELECT count(*)::int FROM registrations WHERE branch_id = $1 AND status = 'awaiting_sample_collection') AS awaiting`,
    [branchId, staff.userId],
  );
  const recent = await collectionHistory(deps, staff, { branchId, limit: 5 }, meta);
  return {
    branch,
    today: { date: riyadhToday(), collectedAtBranch: rows[0]!.at_branch, collectedByMe: rows[0]!.by_me, awaitingAtBranch: rows[0]!.awaiting },
    recent: recent.items,
  };
}
