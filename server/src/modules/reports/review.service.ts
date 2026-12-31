import { randomUUID } from 'node:crypto';
import type { Deps, SessionInfo } from '../../context.ts';
import { primaryRole } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { decrypt, encrypt } from '../../lib/crypto.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { log } from '../../lib/logger.ts';
import { audit } from '../audit/audit.service.ts';
import { buildLink } from '../auth/links.ts';
import { requireStepUp } from '../auth/step-up.ts';
import type { ReauthAction } from '../auth/mfa.ts';
import { consentState } from '../consents/pack.ts';
import { patientInitials } from '../identifiers/identifiers.service.ts';
import { enqueueEmail, kickOutbox } from '../mail/outbox.ts';
import { ageParts } from '../registrations/rules.ts';
import { composeReport, type Composed, type CoverDetails, type SavedWording } from './final/compose.ts';
import { cleanText, loadWording, sameSource, saveWording, withChanges, wordingProblem, type WordingChange } from './wording.store.ts';
import { scanWithClamd } from './clamav.ts';
import { inspectPdf } from './inspect.ts';
import { CHUNK_BYTES, reportStore, type ReportRow, displayKitId } from './reports.service.ts';
import { ReportStore, sha256Hex } from './storage.ts';
import { ReportStorageError } from './object-store.ts';
import { isReservedTestEmail } from '../../lib/synthetic.ts';
import { ROLE_PERMISSIONS, type RoleKey } from '../rbac/catalogue.ts';

// Phase 9 Milestone 5 (owner authorisation, 30 Nov 2026; restricted synthetic pilot only):
//   laboratory upload (coded PDF, Package 1) → LinusBio MENA QA review → physician review where required →
//   local personalisation (the final PDF is prepared in Saudi Arabia from the approved cover template and a
//   human-reviewed Arabic summary, then uploaded here) → authorised release (fresh authenticator code) →
//   customer My Reports + report-ready email, authorised partner viewing.
// Nothing here reads, interprets or generates clinical content. Routing uses only the patient's age at the report
// date and the laboratory's own declared flags. A missing flag never passes silently: it routes to a physician.

type AuditMeta = { actorUserId: string | null; actorRole: string | null; ip: string | null; userAgent: string | null; requestId: string };

export const REVIEW_STATES = ['awaiting_qa', 'quarantined', 'under_review', 'correction_required', 'awaiting_physician', 'physician_returned',
  'awaiting_personalisation', 'ready_for_release', 'released', 'revoked', 'replaced'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];
export const CORRECTION_CODES = ['wrong_association', 'file_unreadable', 'missing_information', 'laboratory_flags', 'personalisation_error', 'other'] as const;
// Revised workflow (owner authorisation, 7 Dec 2026; restricted synthetic pilot): the physician's decision always returns
// to LinusBio MENA. Only "approved" can lead to release; every other decision blocks release until resolved.
export const PHYSICIAN_DECISIONS = ['approved', 'further_investigation', 'corrections_required', 'not_approved'] as const;
export type PhysicianDecision = (typeof PHYSICIAN_DECISIONS)[number];
/** Why a MENA reviewer refers a report (no clinical threshold is defined here; the existing routing rule stays). */
export const REFERRAL_REASONS = ['clinical_assessment', 'laboratory_flag_query', 'further_investigation_follow_up', 'other'] as const;
/** Roles that hold the MENA review permission (owner / reassignment targets) and the physician permission. */
const REVIEWER_ROLES = (Object.keys(ROLE_PERMISSIONS) as RoleKey[]).filter((k) => ROLE_PERMISSIONS[k].includes('report.review'));
const PHYSICIAN_ROLES = (Object.keys(ROLE_PERMISSIONS) as RoleKey[]).filter((k) => ROLE_PERMISSIONS[k].includes('report.physician_review'));
/** Approved MENA cover template of the sample report (LBM-TRC-RPT-COV v1.0). */
export const COVER_TEMPLATES = ['LBM-TRC-RPT-COV v1.0'] as const;
/** Part size for report files sent to the browser: Vercel limits a proxied response to 4.5 MB. */
export const PART_BYTES = CHUNK_BYTES;
const NOTES_CONTEXT = 'report-review-notes';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const conflict = (code: string, message: string, details?: Record<string, unknown>) => new AppError(409, code, message, details);

export function releaseEnabled(deps: Deps) {
  if (!deps.config.reports || !deps.config.reportRelease) throw new AppError(404, 'REPORT_RELEASE_DISABLED', 'Report review and release are not available.');
}

// ---- Rows --------------------------------------------------------------------------------------------------------
type ReviewRow = {
  report_file_id: string; sample_id: string; registration_id: string; state: Exclude<ReviewState, 'awaiting_qa' | 'quarantined'>;
  physician_required: boolean | null; physician_reasons: string[]; consultation_offer: boolean | null;
  qa_by: string | null; qa_at: Date | null; physician_by: string | null; physician_at: Date | null;
  personalised_id: string | null; released_id: string | null; released_by: string | null; released_at: Date | null;
  revoked_by: string | null; revoked_at: Date | null; revoke_reason: string | null; created_at: Date; updated_at: Date;
  owner_reviewer_id: string | null; assigned_physician_id: string | null; referral_reason: string | null; referred_by: string | null; referred_at: Date | null;
  physician_decision: PhysicianDecision | null; physician_returned_at: Date | null; physician_accepted_by: string | null; physician_accepted_at: Date | null;
  release_policy: string | null;
};

/** A physician approval that counts: a recorded "approved" decision, or a historical approval (before decisions existed). */
export function physicianApproved(r: Pick<ReviewRow, 'physician_decision' | 'physician_at'>): boolean {
  return r.physician_decision === 'approved' || (r.physician_decision === null && r.physician_at !== null);
}
type PersonalisedRow = {
  id: string; report_file_id: string; sample_id: string; registration_id: string; version: number; status: string; cover_template: string;
  confirmations: Record<string, boolean>; file_name: string; size_bytes: number; sha256: string; storage_key: string; stored_bytes: number;
  scan_engine: string; scanned_at: Date; pages: number | null; uploaded_by: string; uploaded_at: Date;
};
type Context = {
  lab: ReportRow; review: ReviewRow | null; current: boolean;
  reg: { id: string; status: string; tracking_id: string | null; account_user_id: string; branch_id: string; locale: 'en' | 'ar'; email: string; customer_code: string | null };
  patient: { first_name: string; last_name: string; birth: string; gender: string; relationship: string };
  sample: { id: string; status: string; kit_code: string | null };
};

/** The report file carries the Kit ID of the sample it belongs to, and that sample has a permanent kit (not quarantined). */
function kitAssociationValid(ctx: Context): boolean {
  return Boolean(ctx.sample.kit_code) && ctx.lab.kit_id === ctx.sample.kit_code;
}

async function loadContext(db: Queryable, reportFileId: string, lock = false): Promise<Context> {
  const lab = (await db.query<ReportRow>(
    `SELECT rf.*, rf.report_date::text AS report_date FROM report_files rf WHERE rf.id = $1${lock ? ' FOR UPDATE' : ''}`, [reportFileId])).rows[0];
  if (!lab) throw Errors.notFound();
  const review = (await db.query<ReviewRow>(`SELECT * FROM report_reviews WHERE report_file_id = $1${lock ? ' FOR UPDATE' : ''}`, [reportFileId])).rows[0] ?? null;
  const reg = (await db.query<Context['reg'] & Context['patient']>(
    `SELECT r.id, r.status, r.tracking_id, r.account_user_id, r.branch_id, u.locale, u.email, u.customer_code,
            p.first_name, p.last_name, patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS birth, p.gender, p.relationship
       FROM registrations r JOIN users u ON u.id = r.account_user_id JOIN patients p ON p.id = r.patient_id WHERE r.id = $1`, [lab.registration_id])).rows[0]!;
  const sample = (await db.query<Context['sample']>(
    'SELECT s.id, s.status, k.kit_code FROM samples s LEFT JOIN kits k ON k.id = s.kit_ref WHERE s.id = $1', [lab.sample_id])).rows[0]!;
  return {
    lab, review, current: ['quarantined', 'pending_review', 'validated'].includes(lab.status),
    reg: { id: reg.id, status: reg.status, tracking_id: reg.tracking_id, account_user_id: reg.account_user_id, branch_id: reg.branch_id, locale: reg.locale, email: reg.email, customer_code: reg.customer_code },
    patient: { first_name: reg.first_name, last_name: reg.last_name, birth: reg.birth, gender: reg.gender, relationship: reg.relationship },
    sample,
  };
}

/** Effective workflow state of a laboratory report version. */
export function stateOf(ctx: Pick<Context, 'lab' | 'review'>): ReviewState {
  if (ctx.review) return ctx.review.state;
  if (ctx.lab.status === 'superseded') return 'replaced';
  if (ctx.lab.status === 'revoked') return 'revoked';
  return ctx.lab.status === 'quarantined' ? 'quarantined' : 'awaiting_qa';
}

async function event(db: Queryable, deps: Deps, actor: SessionInfo, e: {
  reportFileId: string; action: string; from: string | null; to: string; version: number; personalisedId?: string | null; reasonCode?: string | null;
  notes?: string | null; details?: Record<string, unknown>; requestId: string;
}) {
  await db.query(
    `INSERT INTO report_review_events (report_file_id, action, from_state, to_state, report_version, personalised_id, reason_code, notes_enc, details, actor_user_id, actor_role, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [e.reportFileId, e.action, e.from, e.to, e.version, e.personalisedId ?? null, e.reasonCode ?? null,
      e.notes?.trim() ? encrypt(deps.config.dataEncryptionKey, e.notes.trim(), NOTES_CONTEXT) : null, JSON.stringify(e.details ?? {}),
      actor.userId, primaryRole(actor.roles) ?? 'unknown', e.requestId]);
}

function expectState(ctx: Context, allowed: ReviewState[]) {
  const s = stateOf(ctx);
  if (!ctx.current && s !== 'released') throw conflict('REPORT_VERSION_NOT_CURRENT', 'A newer laboratory version exists or this version was revoked.', { state: s });
  if (!allowed.includes(s)) throw conflict('REVIEW_STATE_INVALID', 'This action is not possible at the report’s current review stage.', { state: s });
  return s;
}

/** Internal "a report is waiting for you" e-mail to one staff account (generic text and a link; no report data). */
async function notifyStaff(db: Queryable, deps: Deps, userId: string | null, dedupeKey: string) {
  if (!userId) return;
  const u = (await db.query<{ email: string; locale: 'en' | 'ar'; status: string }>('SELECT email, locale, status FROM users WHERE id = $1', [userId])).rows[0];
  if (!u || u.status !== 'active') return;
  await enqueueEmail(db, deps, { kind: 'review_task', locale: u.locale, to: u.email, userId, dedupeKey, data: { link: buildLink(deps.config.appOrigin, 'reportReview', u.locale) } });
}

/** An active account holding one of the given roles (physician or MENA reviewer). */
async function activeWithRole(db: Queryable, userId: string, roles: RoleKey[]): Promise<boolean> {
  return Boolean((await db.query(
    `SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id WHERE u.id = $1 AND u.status = 'active' AND ur.role_key = ANY($2::text[])`, [userId, roles])).rowCount);
}

/** Active physicians and MENA reviewers (for referral and reassignment choices). E-mail and name only. */
export async function reviewStaff(deps: Deps, kind: 'physicians' | 'reviewers') {
  const roles = kind === 'physicians' ? PHYSICIAN_ROLES : REVIEWER_ROLES;
  const { rows } = await deps.db.query<{ id: string; email: string; full_name: string | null }>(
    `SELECT DISTINCT u.id, u.email, u.full_name FROM users u JOIN user_roles ur ON ur.user_id = u.id
      WHERE u.status = 'active' AND ur.role_key = ANY($1::text[]) ORDER BY u.email LIMIT 200`, [roles]);
  return rows.map((r) => ({ id: r.id, email: r.email, name: r.full_name }));
}

/**
 * Record-level scope (dashboard, record page, file reading): LinusBio MENA reviewers see every report; a physician only
 * reports assigned to them, unassigned ones awaiting a physician, and the ones they decided. Others: 404.
 */
function assertReviewScope(actor: SessionInfo, r: ReviewRow | null) {
  if (actor.permissions.has('report.review')) return;
  const inScope = Boolean(r) && (r!.assigned_physician_id === actor.userId || r!.physician_by === actor.userId
    || (r!.state === 'awaiting_physician' && r!.assigned_physician_id === null));
  if (!inScope) throw Errors.notFound();
}

/** A physician may act only on reports assigned to them or to no one in particular. */
function physicianMayAct(actor: SessionInfo, r: ReviewRow | null): boolean {
  if (actor.permissions.has('report.review')) return true;
  return Boolean(r) && (r!.assigned_physician_id === null || r!.assigned_physician_id === actor.userId);
}

/**
 * Synthetic single-reviewer release (owner authorisation for the restricted synthetic pilot only). EVERY condition must
 * hold, otherwise the two-person release applies (fails safe): pilot policy switched on and not production; the
 * customer account is on a domain reserved for testing; the patient's identity was verified with the synthetic
 * simulation method (a record-level fact the API refuses in production); first laboratory version (a corrected report
 * always needs two people). Release prerequisites (QA, physician approval, personalisation, checks) are unchanged.
 */
export async function singleReviewerEligibility(db: Queryable, deps: Deps, ctx: Context): Promise<{ eligible: boolean; reasons: string[] }> {
  const reasons: string[] = [];
  if (deps.config.env === 'production' || deps.config.releasePolicy !== 'synthetic_single_reviewer') reasons.push('POLICY_TWO_PERSON');
  if (!isReservedTestEmail(ctx.reg.email)) reasons.push('NOT_SYNTHETIC_ACCOUNT');
  const iv = (await db.query<{ method: string }>(
    `SELECT method FROM identity_verifications WHERE registration_id = $1 AND status = 'verified' ORDER BY id DESC LIMIT 1`, [ctx.reg.id])).rows[0];
  if (!iv || iv.method !== 'dev_simulated') reasons.push('IDENTITY_NOT_SYNTHETIC');
  if (ctx.lab.version !== 1) reasons.push('CORRECTED_VERSION');
  return { eligible: reasons.length === 0, reasons };
}

/** Owner instruction, 24 Dec 2026: one reviewer's QA confirmation creates the final report and releases it. */
const reviewerConfirmed = (deps: Deps) => (deps.config.releasePolicy ?? 'reviewer_confirmed') === 'reviewer_confirmed';
/** May the same person approve QA and release? */
const sameUserAllowed = async (db: Queryable, deps: Deps, ctx: Context) => reviewerConfirmed(deps) || (await singleReviewerEligibility(db, deps, ctx)).eligible;

// ---- Routing (age at report date + laboratory-declared flags only) -------------------------------------------------
export function routeFor(birth: string, reportDate: string, labFlags: { physician: boolean | null; toxicHigh: boolean | null }) {
  const age = ageParts(birth, reportDate);
  // A birth month uses the smallest possible age (the same rule as registration): uncertain = under 18.
  const minor = !age || age.years < 18;
  const reasons: string[] = [];
  if (minor) reasons.push('under_18');
  if (labFlags.physician === true) reasons.push('lab_flag');
  if (labFlags.physician === null) reasons.push('lab_flag_missing');
  // Adults: a "toxic element mainly High" laboratory flag means a doctor consultation is OFFERED (pack §3); it does not
  // by itself require a physician review. A missing toxic flag cannot be resolved by QA, so a physician decides.
  let consultationOffer: boolean | null = null;
  if (!minor) {
    if (labFlags.toxicHigh === null) reasons.push('toxic_flag_missing');
    else consultationOffer = labFlags.toxicHigh;
  }
  return { minor, physicianRequired: reasons.length > 0, reasons, consultationOffer };
}

// ---- Views ---------------------------------------------------------------------------------------------------------
function personalisedView(p: PersonalisedRow) {
  return { id: p.id, version: p.version, status: p.status, coverTemplate: p.cover_template, confirmations: p.confirmations, fileName: p.file_name, sizeBytes: p.size_bytes,
    sha256: p.sha256, pages: p.pages, scanEngine: p.scan_engine, uploadedAt: iso(p.uploaded_at) };
}

export type QueueFilter = {
  state?: ReviewState; orderId?: string; q?: string; physicianId?: string; mine?: boolean; blocked?: boolean;
  from?: string; to?: string; sort?: 'updated_desc' | 'uploaded_asc' | 'uploaded_desc'; page?: number; pageSize?: number;
};

/**
 * Reviewer dashboard: every current laboratory version plus reviews in progress, released and revoked. Initials only
 * (no names) in the list. MENA reviewers see everything; a physician sees only reports assigned to them, unassigned
 * reports awaiting a physician, and the reviews they decided. Counts are computed over the same authorised scope.
 */
export async function reviewQueue(deps: Deps, actor: SessionInfo, filter: QueueFilter) {
  const physicianOnly = !actor.permissions.has('report.review');
  const { rows } = await deps.db.query<{
    id: string; version: number; status: string; scan_status: string; privacy_status: string; kit_id: string; lab_test_id: string; report_date: string;
    flag_physician_review: boolean | null; flag_toxic_high: boolean | null; uploaded_at: Date; tracking_id: string | null; first_name: string; last_name: string;
    state: ReviewState | null; physician_required: boolean | null; consultation_offer: boolean | null; updated_at: Date | null;
    physician_decision: PhysicianDecision | null; assigned_physician_id: string | null; physician_email: string | null; owner_reviewer_id: string | null; owner_email: string | null;
    physician_by: string | null; lis_id: string | null; customer_code: string | null;
  }>(
    `SELECT rf.id, rf.version, rf.status, rf.scan_status, rf.privacy_status, rf.kit_id, rf.lab_test_id, rf.report_date::text AS report_date,
            rf.flag_physician_review, rf.flag_toxic_high, rf.uploaded_at, r.tracking_id, p.first_name, p.last_name,
            rv.state, rv.physician_required, rv.consultation_offer, rv.updated_at, rv.physician_decision, rv.assigned_physician_id, ph.email AS physician_email,
            rv.owner_reviewer_id, ow.email AS owner_email, rv.physician_by,
            (SELECT la.lis_id FROM lab_accessions la WHERE la.sample_id = rf.sample_id AND la.superseded_at IS NULL ORDER BY la.id DESC LIMIT 1) AS lis_id,
            cu.customer_code
       FROM report_files rf JOIN registrations r ON r.id = rf.registration_id JOIN patients p ON p.id = r.patient_id JOIN users cu ON cu.id = r.account_user_id
       LEFT JOIN report_reviews rv ON rv.report_file_id = rf.id
       LEFT JOIN users ph ON ph.id = rv.assigned_physician_id LEFT JOIN users ow ON ow.id = rv.owner_reviewer_id
      WHERE (rf.status IN ('quarantined', 'pending_review', 'validated') OR rv.state IN ('released', 'revoked'))
        AND ($1::text IS NULL OR r.tracking_id = upper($1))
        AND ($2::boolean IS FALSE OR rv.assigned_physician_id = $3 OR (rv.state = 'awaiting_physician' AND rv.assigned_physician_id IS NULL) OR rv.physician_by = $3)
        AND ($4::date IS NULL OR rf.uploaded_at >= $4::date) AND ($5::date IS NULL OR rf.uploaded_at < $5::date + 1)
      ORDER BY coalesce(rv.updated_at, rf.uploaded_at) DESC LIMIT 1000`,
    [filter.orderId ?? null, physicianOnly, actor.userId, filter.from ?? null, filter.to ?? null]);
  const all = rows.map((x) => {
    const state = x.state ?? (x.status === 'quarantined' ? 'quarantined' : 'awaiting_qa');
    return {
      reportFileId: x.id, orderId: x.tracking_id, kitId: displayKitId(x.kit_id), labTestId: x.lab_test_id, lisId: x.lis_id, customerId: x.customer_code, version: x.version,
      labStatus: x.status, scanStatus: x.scan_status, privacyStatus: x.privacy_status, reportDate: x.report_date, uploadedAt: iso(x.uploaded_at), updatedAt: iso(x.updated_at),
      patientInitials: patientInitials(x.first_name, x.last_name), state, physicianRequired: x.physician_required, consultationOffer: x.consultation_offer,
      physicianDecision: x.physician_decision, assignedPhysician: x.physician_email, assignedPhysicianId: x.assigned_physician_id, owner: x.owner_email,
      ownerId: x.owner_reviewer_id, assignedToMe: x.assigned_physician_id === actor.userId || x.owner_reviewer_id === actor.userId,
      blocked: state === 'physician_returned' && x.physician_decision !== 'approved',
      labFlags: { physicianReviewRequired: x.flag_physician_review, toxicHigh: x.flag_toxic_high },
    };
  });
  const counts: Record<string, number> = {};
  for (const i of all) counts[i.state] = (counts[i.state] ?? 0) + 1;
  counts.blocked = all.filter((i) => i.blocked).length;
  counts.mine = all.filter((i) => i.assignedToMe && !['released', 'revoked', 'replaced'].includes(i.state)).length;
  const notificationFailures = physicianOnly ? 0 : Number((await deps.db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM email_outbox WHERE kind = 'report_ready' AND status = 'failed'`)).rows[0]!.n);
  const q = filter.q?.trim().toUpperCase();
  let items = all.filter((i) => (!filter.state || i.state === filter.state) && (!filter.blocked || i.blocked) && (!filter.mine || i.assignedToMe)
    && (!filter.physicianId || i.assignedPhysicianId === filter.physicianId)
    && (!q || [i.kitId, i.orderId, i.lisId, i.customerId, i.labTestId].some((v) => (v ?? '').toUpperCase().includes(q))));
  if (filter.sort === 'uploaded_asc') items = [...items].sort((a, b) => (a.uploadedAt ?? '').localeCompare(b.uploadedAt ?? ''));
  else if (filter.sort === 'uploaded_desc') items = [...items].sort((a, b) => (b.uploadedAt ?? '').localeCompare(a.uploadedAt ?? ''));
  const pageSize = Math.min(Math.max(filter.pageSize ?? 50, 1), 200);
  const page = Math.max(filter.page ?? 1, 1);
  const total = items.length;
  return { items: items.slice((page - 1) * pageSize, page * pageSize), counts, total, page, pageSize, notificationFailures, scope: physicianOnly ? 'physician' : 'reviewer' };
}

/** Full review record for authorised reviewers (identity is needed to verify the association). */
export async function reviewDetail(deps: Deps, actor: SessionInfo, reportFileId: string, meta: AuditMeta) {
  const ctx = await loadContext(deps.db, reportFileId);
  const db = deps.db;
  // A physician opens only reports assigned to them, unassigned ones awaiting a physician, or ones they decided.
  assertReviewScope(actor, ctx.review);
  const partnerRef = (await db.query<{ external_ref: string }>('SELECT external_ref FROM order_partner_refs WHERE registration_id = $1 AND superseded_at IS NULL ORDER BY id DESC LIMIT 1', [ctx.reg.id])).rows[0];
  const lis = (await db.query<{ lis_id: string }>('SELECT lis_id FROM lab_accessions WHERE sample_id = $1 AND superseded_at IS NULL ORDER BY id DESC LIMIT 1', [ctx.sample.id])).rows[0];
  const personalised = (await db.query<PersonalisedRow>('SELECT * FROM report_personalised_files WHERE report_file_id = $1 ORDER BY version DESC', [reportFileId])).rows;
  const events = (await db.query<{ id: string; action: string; from_state: string | null; to_state: string; report_version: number; reason_code: string | null; notes_enc: string | null;
    details: Record<string, unknown>; actor_role: string; created_at: Date; email: string }>(
    `SELECT e.id, e.action, e.from_state, e.to_state, e.report_version, e.reason_code, e.notes_enc, e.details, e.actor_role, e.created_at, u.email
       FROM report_review_events e JOIN users u ON u.id = e.actor_user_id WHERE e.report_file_id = $1 ORDER BY e.id`, [reportFileId])).rows;
  const consent = await consentState(db, ctx.reg.id);
  const age = ageParts(ctx.patient.birth, ctx.lab.report_date);
  const route = routeFor(ctx.patient.birth, ctx.lab.report_date, { physician: ctx.lab.flag_physician_review, toxicHigh: ctx.lab.flag_toxic_high });
  await audit(db, { ...meta, action: 'report.review_opened', outcome: 'success', targetType: 'report', targetId: reportFileId, fieldsAccessed: ['patient_name', 'birth', 'identifiers'] });
  const who = async (id: string | null | undefined) => (id ? (await db.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [id])).rows[0]?.email ?? null : null);
  const rv = ctx.review;
  const single = await singleReviewerEligibility(db, deps, ctx);
  const problems = stateOf(ctx) === 'ready_for_release' ? await releaseProblems(db, ctx, actor.userId, reviewerConfirmed(deps) || single.eligible) : null;
  return {
    reportFileId, state: stateOf(ctx), current: ctx.current,
    laboratoryReport: {
      version: ctx.lab.version, status: ctx.lab.status, scanStatus: ctx.lab.scan_status, privacyStatus: ctx.lab.privacy_status, reasonCodes: ctx.lab.findings,
      labTestId: ctx.lab.lab_test_id, reportDate: ctx.lab.report_date, fileName: ctx.lab.file_name, sizeBytes: ctx.lab.size_bytes, sha256: ctx.lab.sha256,
      uploadedAt: iso(ctx.lab.uploaded_at), flags: { physicianReviewRequired: ctx.lab.flag_physician_review, toxicHigh: ctx.lab.flag_toxic_high },
      openable: ctx.lab.status !== 'quarantined' && ctx.lab.scan_status === 'clean',
    },
    // D10 (final): the five business identifiers. kitAssociationValid: the report was filed under this sample's permanent kit.
    identifiers: { kitId: ctx.sample.kit_code, customerId: ctx.reg.customer_code, orderId: ctx.reg.tracking_id, partnerRef: partnerRef?.external_ref ?? null, lisId: lis?.lis_id ?? null },
    kitAssociationValid: kitAssociationValid(ctx),
    patient: { firstName: ctx.patient.first_name, lastName: ctx.patient.last_name, dateOfBirth: ctx.patient.birth, gender: ctx.patient.gender, relationship: ctx.patient.relationship,
      ageAtReportDate: age ? { years: age.years, ...(age.approximate ? { approximate: true } : {}) } : null },
    order: { status: ctx.reg.status, sampleStatus: ctx.sample.status, processingPermitted: !consent || consent.requiredWithdrawn.length === 0 },
    routing: ctx.review?.qa_at
      ? { physicianRequired: ctx.review.physician_required, reasons: ctx.review.physician_reasons, consultationOffer: ctx.review.consultation_offer, decided: true }
      : { physicianRequired: route.physicianRequired, reasons: route.reasons, consultationOffer: route.consultationOffer, decided: false },
    review: rv && {
      qaAt: iso(rv.qa_at), qaBy: await who(rv.qa_by), physicianAt: iso(rv.physician_at), releasedAt: iso(rv.released_at), releasedBy: await who(rv.released_by), revokedAt: iso(rv.revoked_at),
      revokeReason: rv.revoke_reason, personalisedId: rv.personalised_id, releasedId: rv.released_id,
      owner: await who(rv.owner_reviewer_id), ownerId: rv.owner_reviewer_id, assignedPhysician: await who(rv.assigned_physician_id), assignedPhysicianId: rv.assigned_physician_id,
      referralReason: rv.referral_reason, referredBy: await who(rv.referred_by), referredAt: iso(rv.referred_at),
      physicianDecision: rv.physician_decision ?? (rv.physician_at ? 'approved' : null), physicianBy: await who(rv.physician_by), physicianReturnedAt: iso(rv.physician_returned_at),
      physicianAcceptedAt: iso(rv.physician_accepted_at), physicianAcceptedBy: await who(rv.physician_accepted_by), releasePolicy: rv.release_policy,
      releaseBlocked: Boolean(rv.physician_decision && rv.physician_decision !== 'approved'),
    },
    // Release policy for this record: two people, unless every synthetic single-reviewer condition holds (fails safe).
    releasePolicy: { policy: deps.config.releasePolicy ?? 'reviewer_confirmed', singleReviewerEligible: single.eligible, reasons: single.reasons, problems },
    personalised: personalised.map(personalisedView),
    history: events.map((e) => ({
      id: Number(e.id), action: e.action, from: e.from_state, to: e.to_state, reportVersion: e.report_version, reasonCode: e.reason_code, details: e.details,
      notes: e.notes_enc ? decrypt(deps.config.dataEncryptionKey, e.notes_enc, NOTES_CONTEXT) : null, actor: e.email, actorRole: e.actor_role, at: iso(e.created_at),
    })),
  };
}

// ---- QA review -----------------------------------------------------------------------------------------------------
export async function startReview(deps: Deps, actor: SessionInfo, reportFileId: string, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    const from = expectState(ctx, ['awaiting_qa', 'correction_required']);
    if (from === 'awaiting_qa') {
      await tx.query(`INSERT INTO report_reviews (report_file_id, sample_id, registration_id, state, owner_reviewer_id) VALUES ($1, $2, $3, 'under_review', $4)`,
        [reportFileId, ctx.lab.sample_id, ctx.lab.registration_id, actor.userId]);
    } else {
      // Reopened after a correction request: earlier QA and physician outcomes do not carry over (renewed review).
      await tx.query(`UPDATE report_reviews SET state = 'under_review', qa_by = NULL, qa_at = NULL, physician_by = NULL, physician_at = NULL, physician_decision = NULL,
                        physician_returned_at = NULL, physician_accepted_by = NULL, physician_accepted_at = NULL, assigned_physician_id = NULL, referral_reason = NULL,
                        referred_by = NULL, referred_at = NULL, owner_reviewer_id = coalesce(owner_reviewer_id, $2) WHERE report_file_id = $1`, [reportFileId, actor.userId]);
    }
    await event(tx, deps, actor, { reportFileId, action: from === 'awaiting_qa' ? 'qa_started' : 'qa_reopened', from, to: 'under_review', version: ctx.lab.version, requestId: meta.requestId });
    await audit(tx, { ...meta, action: 'report.review_started', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { from } });
    return { state: 'under_review' as const };
  });
}

export type ReferralInput = { physicianId?: string; reasonCode: (typeof REFERRAL_REASONS)[number]; notes?: string };
function checkReferral(r: ReferralInput | undefined) {
  if (r && r.reasonCode === 'other' && !r.notes?.trim()) throw new AppError(422, 'NOTES_REQUIRED', 'Describe the reason for the referral when choosing "Other".');
}
async function checkPhysician(db: Queryable, physicianId: string | undefined) {
  if (physicianId && !(await activeWithRole(db, physicianId, PHYSICIAN_ROLES))) throw new AppError(422, 'PHYSICIAN_NOT_AVAILABLE', 'Choose an active physician reviewer.');
}

type QaInput = { confirmKitId: string; associationVerified: boolean; privacyReviewCleared?: boolean };
async function checkQa(db: Queryable, ctx: Context, input: QaInput, reportFileId: string, meta: AuditMeta) {
  if (input.associationVerified !== true) throw new AppError(422, 'ASSOCIATION_NOT_VERIFIED', 'Confirm that the report belongs to this patient, order and sample.');
  // D10: the reviewer confirms the permanent Kit ID of the physical sample, and the report must be filed under that kit.
  if (!kitAssociationValid(ctx) || input.confirmKitId.trim().toUpperCase() !== ctx.sample.kit_code) {
    await audit(db, { ...meta, action: 'report.review_kit_mismatch', outcome: 'failure', targetType: 'report', targetId: reportFileId });
    throw new AppError(422, 'KIT_ID_MISMATCH', 'The Kit ID you typed does not match the Kit ID of this report.');
  }
  if (ctx.lab.scan_status !== 'clean' || ctx.lab.status === 'quarantined') throw conflict('REPORT_NOT_SAFE', 'The laboratory file is quarantined or not scanned. It cannot be approved.');
  // The automated privacy check was inconclusive (images, no text layer…): a person confirms it carries no identity.
  if (ctx.lab.status === 'pending_review' && input.privacyReviewCleared !== true) throw new AppError(422, 'PRIVACY_REVIEW_REQUIRED', 'The automated privacy check was inconclusive. Open the file and confirm it carries no patient identity.');
}

export async function approveQa(deps: Deps, actor: SessionInfo, reportFileId: string, input: { confirmKitId: string; associationVerified: boolean; privacyReviewCleared?: boolean; notes?: string;
  physicianId?: string; referral?: ReferralInput }, meta: AuditMeta) {
  if (input.associationVerified !== true) throw new AppError(422, 'ASSOCIATION_NOT_VERIFIED', 'Confirm that the report belongs to this patient, order and sample.');
  checkReferral(input.referral);
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    expectState(ctx, ['under_review']);
    await checkQa(tx, ctx, input, reportFileId, meta);
    if (ctx.lab.status === 'pending_review') {
      await tx.query(`UPDATE report_files SET status = 'validated', status_changed_at = now() WHERE id = $1`, [reportFileId]);
      await event(tx, deps, actor, { reportFileId, action: 'privacy_review_cleared', from: 'under_review', to: 'under_review', version: ctx.lab.version, details: { reasonCodes: ctx.lab.findings }, requestId: meta.requestId });
    }
    const route = routeFor(ctx.patient.birth, ctx.lab.report_date, { physician: ctx.lab.flag_physician_review, toxicHigh: ctx.lab.flag_toxic_high });
    // The routing rule can only ADD a physician review; a reviewer's referral adds one too. Nothing removes a required one.
    const physicianId = input.referral?.physicianId ?? input.physicianId;
    await checkPhysician(tx, physicianId);
    const toPhysician = route.physicianRequired || Boolean(input.referral);
    const to = toPhysician ? 'awaiting_physician' : 'awaiting_personalisation';
    const referralReason = route.physicianRequired ? 'routing_rule' : input.referral?.reasonCode ?? null;
    await tx.query(
      `UPDATE report_reviews SET state = $2, physician_required = $3, physician_reasons = $4, consultation_offer = $5, qa_by = $6, qa_at = now(),
              owner_reviewer_id = coalesce(owner_reviewer_id, $6), assigned_physician_id = $7, referral_reason = $8,
              referred_by = CASE WHEN $9 THEN $6::uuid END, referred_at = CASE WHEN $9 THEN now() END WHERE report_file_id = $1`,
      [reportFileId, to, toPhysician, route.reasons, route.consultationOffer, actor.userId, toPhysician ? physicianId ?? null : null, referralReason, toPhysician]);
    await event(tx, deps, actor, { reportFileId, action: 'qa_approved', from: 'under_review', to, version: ctx.lab.version, notes: input.notes,
      details: { physicianRequired: toPhysician, reasons: route.reasons, consultationOffer: route.consultationOffer }, requestId: meta.requestId });
    if (toPhysician) {
      await event(tx, deps, actor, { reportFileId, action: 'physician_referred', from: 'under_review', to, version: ctx.lab.version, reasonCode: referralReason,
        notes: input.referral?.notes, details: { assignedPhysician: physicianId ?? null, byRule: route.physicianRequired }, requestId: meta.requestId });
      await notifyStaff(tx, deps, physicianId ?? null, `review_task:refer:${reportFileId}:${physicianId}:${Date.now()}`);
    }
    await audit(tx, { ...meta, action: 'report.qa_approved', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { to, reasons: route.reasons, referred: Boolean(input.referral) } });
    return { state: to, physicianRequired: toPhysician, reasons: route.reasons, consultationOffer: route.consultationOffer };
  });
}

/**
 * A MENA reviewer sends the report back to the laboratory (correction_required): the laboratory uploads a new version,
 * or QA reopens the review. A physician never sends a report to the laboratory directly: "corrections required" is
 * recorded as the physician's decision and returns to LinusBio MENA, who decides the next step.
 */
export async function requireCorrection(deps: Deps, actor: SessionInfo, reportFileId: string, input: { reasonCode: string; notes?: string }, meta: AuditMeta) {
  if (input.reasonCode === 'other' && !input.notes?.trim()) throw new AppError(422, 'NOTES_REQUIRED', 'Describe the correction needed when choosing "Other".');
  if (!actor.permissions.has('report.review')) {
    if (!actor.permissions.has('report.physician_review')) throw Errors.forbidden();
    return physicianDecide(deps, actor, reportFileId, { decision: 'corrections_required', reviewConfirmed: true, notes: input.notes, correctionCode: input.reasonCode }, meta);
  }
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    const from = expectState(ctx, ['under_review', 'physician_returned', 'awaiting_personalisation', 'ready_for_release']);
    await tx.query(`UPDATE report_reviews SET state = 'correction_required' WHERE report_file_id = $1`, [reportFileId]);
    await event(tx, deps, actor, { reportFileId, action: 'correction_required', from, to: 'correction_required', version: ctx.lab.version, reasonCode: input.reasonCode, notes: input.notes, requestId: meta.requestId });
    await audit(tx, { ...meta, action: 'report.correction_required', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { from, reasonCode: input.reasonCode } });
    return { state: 'correction_required' as const };
  });
}

/** A MENA reviewer refers a report to a physician (after QA, or again after a physician's return). */
export async function referToPhysician(deps: Deps, actor: SessionInfo, reportFileId: string, input: ReferralInput, meta: AuditMeta) {
  checkReferral(input);
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    const from = expectState(ctx, ['awaiting_personalisation', 'ready_for_release', 'physician_returned']);
    await checkPhysician(tx, input.physicianId);
    await tx.query(
      `UPDATE report_reviews SET state = 'awaiting_physician', physician_required = true, assigned_physician_id = $2, referral_reason = $3, referred_by = $4, referred_at = now(),
              physician_decision = NULL, physician_by = NULL, physician_at = NULL, physician_returned_at = NULL, physician_accepted_by = NULL, physician_accepted_at = NULL,
              owner_reviewer_id = coalesce(owner_reviewer_id, $4) WHERE report_file_id = $1`,
      [reportFileId, input.physicianId ?? null, input.reasonCode, actor.userId]);
    await event(tx, deps, actor, { reportFileId, action: 'physician_referred', from, to: 'awaiting_physician', version: ctx.lab.version, reasonCode: input.reasonCode,
      notes: input.notes, details: { assignedPhysician: input.physicianId ?? null, byRule: false }, requestId: meta.requestId });
    await notifyStaff(tx, deps, input.physicianId ?? null, `review_task:refer:${reportFileId}:${input.physicianId}:${Date.now()}`);
    await audit(tx, { ...meta, action: 'report.physician_referred', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { from, reasonCode: input.reasonCode } });
    return { state: 'awaiting_physician' as const };
  });
}

// ---- Physician review: the decision returns to LinusBio MENA ------------------------------------------------------
export async function physicianDecide(deps: Deps, actor: SessionInfo, reportFileId: string,
  input: { decision: PhysicianDecision; reviewConfirmed: boolean; consultationOffer?: boolean; notes?: string; correctionCode?: string }, meta: AuditMeta) {
  if (input.reviewConfirmed !== true) throw new AppError(422, 'REVIEW_NOT_CONFIRMED', 'Confirm that you have reviewed the report.');
  if (input.decision !== 'approved' && !input.notes?.trim() && !input.correctionCode) throw new AppError(422, 'NOTES_REQUIRED', 'Explain the decision for LinusBio MENA.');
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    expectState(ctx, ['awaiting_physician']);
    const r = ctx.review!;
    if (!physicianMayAct(actor, r)) throw Errors.forbidden();
    // The physician decides the consultation offer only where the laboratory flag was missing; otherwise the flag stands.
    const needsDecision = input.decision === 'approved' && r.consultation_offer === null && !r.physician_reasons.includes('under_18');
    if (needsDecision && typeof input.consultationOffer !== 'boolean') {
      throw new AppError(422, 'CONSULTATION_DECISION_REQUIRED', 'The laboratory did not state the toxic-element flag. Record whether a doctor consultation is offered.');
    }
    const offer = needsDecision ? input.consultationOffer! : r.consultation_offer;
    await tx.query(
      `UPDATE report_reviews SET state = 'physician_returned', physician_decision = $2, physician_by = $3, physician_at = now(), physician_returned_at = now(),
              consultation_offer = $4, physician_accepted_by = NULL, physician_accepted_at = NULL WHERE report_file_id = $1`,
      [reportFileId, input.decision, actor.userId, offer]);
    await event(tx, deps, actor, { reportFileId, action: 'physician_decision', from: 'awaiting_physician', to: 'physician_returned', version: ctx.lab.version,
      reasonCode: input.correctionCode ?? null, notes: input.notes, details: { decision: input.decision, consultationOffer: offer, decidedByPhysician: needsDecision }, requestId: meta.requestId });
    await notifyStaff(tx, deps, r.owner_reviewer_id ?? r.qa_by, `review_task:returned:${reportFileId}:${Date.now()}`);
    await audit(tx, { ...meta, action: 'report.physician_decision', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { decision: input.decision } });
    return { state: 'physician_returned' as const, decision: input.decision, consultationOffer: offer };
  });
}

/** Compatibility: the former "complete physician review" endpoint records an "approved" decision (returns to MENA). */
export async function physicianApprove(deps: Deps, actor: SessionInfo, reportFileId: string, input: { consultationOffer?: boolean; reviewConfirmed: boolean; notes?: string }, meta: AuditMeta) {
  return physicianDecide(deps, actor, reportFileId, { ...input, decision: 'approved' }, meta);
}

/** The MENA reviewer accepts an APPROVED physician decision; any other decision blocks release and cannot be accepted. */
export async function acceptPhysicianDecision(deps: Deps, actor: SessionInfo, reportFileId: string, input: { notes?: string }, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    expectState(ctx, ['physician_returned']);
    const r = ctx.review!;
    if (r.physician_decision !== 'approved') {
      await audit(tx, { ...meta, action: 'report.physician_accept_refused', outcome: 'failure', targetType: 'report', targetId: reportFileId, metadata: { decision: r.physician_decision } });
      throw conflict('PHYSICIAN_DECISION_BLOCKS_RELEASE', 'The physician did not approve this report. Resolve the concern (refer again or request a laboratory correction).', { decision: r.physician_decision });
    }
    const pf = r.personalised_id ? (await tx.query<{ status: string }>('SELECT status FROM report_personalised_files WHERE id = $1', [r.personalised_id])).rows[0] : undefined;
    const to = pf?.status === 'current' ? 'ready_for_release' : 'awaiting_personalisation';
    await tx.query(`UPDATE report_reviews SET state = $2, physician_accepted_by = $3, physician_accepted_at = now() WHERE report_file_id = $1`, [reportFileId, to, actor.userId]);
    await event(tx, deps, actor, { reportFileId, action: 'physician_accepted', from: 'physician_returned', to, version: ctx.lab.version, notes: input.notes, requestId: meta.requestId });
    await audit(tx, { ...meta, action: 'report.physician_accepted', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { to } });
    return { state: to };
  });
}

/**
 * Controlled reassignment of the responsible MENA reviewer: by the current owner, or by another reviewer when the
 * owner is no longer active or authorised (or none was recorded). The new owner must be an active MENA reviewer.
 */
export async function reassignReviewer(deps: Deps, actor: SessionInfo, reportFileId: string, input: { reviewerId: string; reason: string }, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    const from = expectState(ctx, ['under_review', 'correction_required', 'awaiting_physician', 'physician_returned', 'awaiting_personalisation', 'ready_for_release']);
    const owner = ctx.review!.owner_reviewer_id;
    const ownerAvailable = owner ? await activeWithRole(tx, owner, REVIEWER_ROLES) : false;
    if (owner && owner !== actor.userId && ownerAvailable) {
      throw new AppError(403, 'REASSIGNMENT_NOT_ALLOWED', 'Only the responsible reviewer can hand this report over while they are active.');
    }
    if (!(await activeWithRole(tx, input.reviewerId, REVIEWER_ROLES))) throw new AppError(422, 'REVIEWER_NOT_AVAILABLE', 'Choose an active LinusBio MENA report reviewer.');
    if (input.reviewerId === owner) throw new AppError(422, 'REVIEWER_UNCHANGED', 'This reviewer is already responsible for the report.');
    await tx.query('UPDATE report_reviews SET owner_reviewer_id = $2 WHERE report_file_id = $1', [reportFileId, input.reviewerId]);
    await event(tx, deps, actor, { reportFileId, action: 'reviewer_reassigned', from, to: from, version: ctx.lab.version, notes: input.reason,
      details: { fromReviewer: owner, toReviewer: input.reviewerId, ownerWasAvailable: ownerAvailable }, requestId: meta.requestId });
    await notifyStaff(tx, deps, input.reviewerId, `review_task:reassigned:${reportFileId}:${input.reviewerId}:${Date.now()}`);
    await audit(tx, { ...meta, action: 'report.reviewer_reassigned', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { fromReviewer: owner, toReviewer: input.reviewerId } });
    return { state: from, owner: input.reviewerId };
  });
}

type FinalFile = { pdf: Buffer; fileName: string; coverTemplate: string; confirmations: Record<string, unknown>; scanEngine: string | null; pages: number;
  action: 'personalised_uploaded' | 'personalised_generated'; details?: Record<string, unknown> };
/** Stores a scanned final report as the current version and moves the review to "ready for release" (one transaction). */
const storeFinal = (deps: Deps, actor: SessionInfo, reportFileId: string, f: FinalFile, meta: AuditMeta) =>
  storeVersion(deps, actor, reportFileId, f, meta, ['awaiting_personalisation', 'ready_for_release'], async (tx, _ctx, id) => {
    await tx.query(`UPDATE report_reviews SET state = 'ready_for_release', personalised_id = $2 WHERE report_file_id = $1`, [reportFileId, id]);
    return 'ready_for_release';
  });
/** Stores the next version of the final report; `then` moves the review in the same transaction and returns its new state. */
async function storeVersion(deps: Deps, actor: SessionInfo, reportFileId: string, f: FinalFile, meta: AuditMeta, allowed: ReviewState[],
  then: (tx: Queryable, ctx: Context, id: string) => Promise<ReviewState>) {
  const store = reportStore(deps);
  const id = randomUUID();
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    const from = expectState(ctx, allowed);
    const version = (await tx.query<{ v: number }>('SELECT coalesce(max(version), 0) + 1 AS v FROM report_personalised_files WHERE report_file_id = $1', [ctx.lab.id])).rows[0]!.v;
    const put = await store.putReport(id, version, f.pdf);
    try {
      await tx.query(`UPDATE report_personalised_files SET status = 'superseded', status_changed_at = now() WHERE report_file_id = $1 AND status = 'current'`, [ctx.lab.id]);
      await tx.query(
        `INSERT INTO report_personalised_files (id, report_file_id, sample_id, registration_id, version, status, cover_template, confirmations, file_name, size_bytes, sha256,
           storage_driver, storage_key, stored_bytes, scan_engine, scanned_at, pages, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, 'current', $6, $7, $8, $9, $10, $16, $11, $12, $13, now(), $14, $15)`,
        [id, ctx.lab.id, ctx.lab.sample_id, ctx.lab.registration_id, version, f.coverTemplate, JSON.stringify(f.confirmations), f.fileName, f.pdf.length, put.sha256,
          put.storageKey, put.storedBytes, f.scanEngine, f.pages, actor.userId, store.driver]);
      const to = await then(tx, ctx, id);
      await event(tx, deps, actor, { reportFileId: ctx.lab.id, action: f.action, from, to, version: ctx.lab.version, personalisedId: id,
        details: { personalisedVersion: version, coverTemplate: f.coverTemplate, sha256: put.sha256, pages: f.pages, ...f.details }, requestId: meta.requestId });
      return { id, version, from };
    } catch (err) {
      await store.removeReport(put.storageKey);
      throw err;
    }
  });
}

// ---- Automatic final report (owner instruction, 24 Dec 2026) -------------------------------------------------------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-05" → "05 Dec 2026" (the cover's date style); "2010-06" → "Jun 2010". */
export function coverDate(v: string): string {
  const [y, m, d] = v.split('-');
  const month = MONTHS[Number(m) - 1];
  return !month ? v : d ? `${d} ${month} ${y}` : `${month} ${y}`;
}

/** A few recent previews in memory only (no patient PDF on disk before it is approved, scanned and encrypted). */
const previews = new WeakMap<object, Map<string, { at: number; value: Promise<Composed & { sha256: string }> }>>();
const PREVIEW_STATES: ReviewState[] = ['under_review', 'awaiting_physician', 'physician_returned', 'awaiting_personalisation', 'ready_for_release'];
const PREVIEW_MS = 10 * 60_000;

/** Creates the customer's report from the stored laboratory PDF and the customer's own details. */
async function composeFinal(deps: Deps, ctx: Context, candidate?: SavedWording[]): Promise<Composed & { sha256: string }> {
  if (ctx.lab.status === 'quarantined' || ctx.lab.scan_status !== 'clean') throw conflict('REPORT_NOT_SAFE', 'This file is quarantined or not scanned and cannot be used.');
  const c = (await deps.db.query<{ phone: string | null; email: string; collected: string | null }>(
    `SELECT coalesce(r.contact_phone, u.phone) AS phone, coalesce(r.contact_email, u.email) AS email, to_char(s.collected_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') AS collected
       FROM registrations r JOIN users u ON u.id = r.account_user_id JOIN samples s ON s.id = $2 WHERE r.id = $1`, [ctx.reg.id, ctx.sample.id])).rows[0]!;
  const cover = {
    fullName: `${ctx.patient.first_name} ${ctx.patient.last_name}`.trim(), phone: c.phone ?? '', email: String(c.email), birth: coverDate(ctx.patient.birth),
    kitId: ctx.sample.kit_code ?? '', labTestId: ctx.lab.lab_test_id, collectionDate: c.collected ? coverDate(c.collected) : '', reportDate: coverDate(ctx.lab.report_date),
    stamp: ctx.lab.uploaded_at.toISOString(),
  };
  const wording = candidate ?? await loadWording(deps.db, deps, ctx.lab.id);
  const cache = previews.get(deps.db) ?? new Map();
  previews.set(deps.db, cache);
  for (const [k, v] of cache) if (Date.now() - v.at > PREVIEW_MS) cache.delete(k);
  const key = sha256Hex(Buffer.from(JSON.stringify([ctx.lab.id, ctx.lab.sha256, cover, wording])));
  const hit = cache.get(key);
  if (hit) return hit.value;
  // The promise is kept, so opening the page and the file at the same moment builds the report once. Failures are not kept.
  const value = buildFinal(deps, ctx, cover, wording);
  while (cache.size >= 3) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}

async function buildFinal(deps: Deps, ctx: Context, cover: CoverDetails, wording: SavedWording[]): Promise<Composed & { sha256: string }> {
  const laboratory = await reportStore(deps).getReport(ctx.lab.storage_key, ctx.lab.id, ctx.lab.version, ctx.lab.sha256).catch((err: unknown) => {
    if (!(err instanceof ReportStorageError)) throw err;
    log.error('report storage failed', { reportFileId: ctx.lab.id, error: err.message });
    throw new AppError(503, 'REPORT_STORAGE_UNAVAILABLE', 'The report could not be read right now. Nothing was sent. Try again in a few minutes.');
  });
  let made: Composed;
  try {
    made = await composeReport(laboratory, cover, { wording });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'compose_failed';
    if (reason.startsWith('unsupported_characters:')) throw new AppError(422, 'WORDING_CHARACTERS', 'The text contains characters that cannot be printed in the report.');
    if (reason === 'english_not_editable') throw new AppError(422, 'WORDING_NOT_EDITABLE', 'The English text of this page cannot be replaced in this laboratory file.');
    log.error('final report could not be created', { reportFileId: ctx.lab.id, error: reason.slice(0, 80) });
    throw new AppError(422, 'REPORT_CREATE_FAILED', 'The customer report could not be created from the laboratory file. Nothing was sent.');
  }
  if (made.pdf.length > deps.config.reports!.maxBytes) throw new AppError(422, 'REPORT_CREATE_FAILED', 'The customer report is too large to store. Nothing was sent.');
  return { ...made, sha256: sha256Hex(made.pdf) };
}

/** The cover carries the customer's phone and email: only the reviewers who send reports see it (not the physician). */
function assertPreview(actor: SessionInfo, ctx: Context) {
  if (!actor.permissions.has('report.personalise')) throw Errors.forbidden();
  assertReviewScope(actor, ctx.review);
  expectState(ctx, [...PREVIEW_STATES, 'released']);
}

/** A sent report can be updated while its laboratory file is current. One a physician approved is never changed this way. */
const updatable = (ctx: Context) => ctx.current && ctx.review?.state === 'released' && !ctx.review.physician_at;
const releasedSha = async (db: Queryable, ctx: Context) =>
  (await db.query<{ sha256: string }>('SELECT sha256 FROM report_personalised_files WHERE id = $1', [ctx.review?.released_id ?? null])).rows[0]?.sha256;

/** Facts about the report before it is opened: what the laboratory printed, and what stays in English. No file content. */
export async function previewSummary(deps: Deps, actor: SessionInfo, reportFileId: string) {
  const ctx = await loadContext(deps.db, reportFileId);
  assertPreview(actor, ctx);
  const f = await composeFinal(deps, ctx);
  return { pages: f.pages, arabic: f.arabic, untranslated: f.untranslated, printed: f.printed, sha256: f.sha256, texts: f.texts, regions: f.regions, notFitting: f.notFitting,
    wordingEditable: WORDING_STATES.includes(stateOf(ctx)) || updatable(ctx), ...(stateOf(ctx) === 'released' ? { upToDate: (await releasedSha(deps.db, ctx)) === f.sha256 } : {}) };
}

// ---- The reviewer's corrections to the wording (owner instruction, 24 Dec 2026) -----------------------------------
/** Not while a physician is reading the report. */
const WORDING_STATES: ReviewState[] = ['under_review', 'physician_returned', 'awaiting_personalisation', 'ready_for_release'];

/**
 * Saves corrections to the report's wording. The report is first built with them, so a text that cannot be printed or does not
 * fit is never saved. Remembered corrections are used in every later report with exactly the same laboratory sentence; reports
 * already sent change only when a reviewer updates them (updateSent).
 */
export async function correctWording(deps: Deps, actor: SessionInfo, reportFileId: string, input: { changes: WordingChange[]; remember: boolean }, meta: AuditMeta) {
  if (!reviewerConfirmed(deps)) throw Errors.notFound();
  const ctx = await loadContext(deps.db, reportFileId);
  assertPreview(actor, ctx);
  if (!updatable(ctx)) expectState(ctx, WORDING_STATES);
  const now = await composeFinal(deps, ctx);
  const personal = [`${ctx.patient.first_name} ${ctx.patient.last_name}`, ctx.reg.email, ctx.sample.kit_code, ctx.lab.lab_test_id, ctx.reg.tracking_id, ctx.reg.customer_code]
    .flatMap((v) => (v && v.trim().length >= 4 ? [v.trim().toLowerCase()] : []));
  const refuse = (code: string, source: string) => new AppError(422, code, 'This correction cannot be saved.', { source });
  const changes: WordingChange[] = [];
  for (const c of input.changes) {
    const unit = now.texts.find((u) => sameSource(u.source, c.source));
    if (!unit) throw refuse('WORDING_UNKNOWN_TEXT', c.source);
    // The physician approved the laboratory's English; it does not change after that decision.
    if (c.lang === 'en' && ctx.review?.physician_at) throw refuse('WORDING_PHYSICIAN_APPROVED', unit.source);
    const text = c.text === null ? null : cleanText(c.text);
    if (text !== null) {
      const problem = text ? wordingProblem(unit, c.lang, text) : 'WORDING_EMPTY';
      if (problem) throw refuse(problem, unit.source);
      if (personal.some((p) => text.toLowerCase().includes(p)) || /[\w.+-]+@[\w-]+\.\w/.test(text)) throw refuse('WORDING_PERSONAL_DATA', unit.source);
    }
    if (changes.some((x) => x.lang === c.lang && sameSource(x.source, unit.source))) throw refuse('WORDING_UNKNOWN_TEXT', unit.source);
    changes.push({ lang: c.lang, source: unit.source, text });
  }
  const next = await composeFinal(deps, ctx, withChanges(await loadWording(deps.db, deps, reportFileId), changes, input.remember));
  const tooLong = next.notFitting.find((n) => changes.some((c) => c.text !== null && c.lang === n.lang && sameSource(c.source, n.source)));
  if (tooLong) throw refuse('WORDING_TOO_LONG', tooLong.source);
  await withTx(deps.db, async (tx) => {
    const locked = await loadContext(tx, reportFileId, true);
    assertReviewScope(actor, locked.review);
    if (!updatable(locked)) expectState(locked, WORDING_STATES);
    await saveWording(tx, deps, actor, reportFileId, changes, input.remember, meta.requestId);
    const details = { english: changes.filter((c) => c.lang === 'en').length, arabic: changes.filter((c) => c.lang === 'ar').length, remembered: input.remember };
    await event(tx, deps, actor, { reportFileId, action: 'wording_corrected', from: stateOf(locked), to: stateOf(locked), version: locked.lab.version, details, requestId: meta.requestId });
    await audit(tx, { ...meta, action: 'report.wording_corrected', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: details });
  });
  return { saved: changes.length, remembered: input.remember };
}

/** For the physician: where the customer's English differs from the laboratory's (texts only, no contact details). */
export async function englishChanges(deps: Deps, actor: SessionInfo, reportFileId: string, meta: AuditMeta) {
  const ctx = await loadContext(deps.db, reportFileId);
  assertReviewScope(actor, ctx.review);
  expectState(ctx, PREVIEW_STATES);
  const f = await composeFinal(deps, ctx);
  await audit(deps.db, { ...meta, action: 'report.content_opened', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { kind: 'wording' } });
  return { changes: f.texts.flatMap((u) => (u.english ? [{ laboratory: u.source, corrected: u.english }] : [])) };
}

/** What is sent must be what the reviewer had on screen (another reviewer may have changed a remembered text meanwhile). */
async function assertSeen(deps: Deps, ctx: Context, previewSha256: string | undefined) {
  if (previewSha256 && (await composeFinal(deps, ctx)).sha256 !== previewSha256) throw conflict('PREVIEW_CHANGED', 'The report has changed since you opened it. Reload the page and check it again. Nothing was sent.');
}

/** Exactly what the customer will receive, shown to the reviewer before the confirmation (nothing is stored or sent). */
export async function previewFinal(deps: Deps, actor: SessionInfo, reportFileId: string, partIndex: number, meta: AuditMeta) {
  const ctx = await loadContext(deps.db, reportFileId);
  assertPreview(actor, ctx);
  const f = await composeFinal(deps, ctx);
  const partCount = Math.max(1, Math.ceil(f.pdf.length / PART_BYTES));
  if (partIndex >= partCount) throw new AppError(422, 'PART_INVALID', 'Unknown part of the file.');
  await audit(deps.db, { ...meta, action: 'report.content_opened', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { kind: 'preview', part: partIndex } });
  return { fileName: finalName(ctx), sizeBytes: f.pdf.length, sha256: f.sha256, partCount, part: partIndex, data: f.pdf.subarray(partIndex * PART_BYTES, (partIndex + 1) * PART_BYTES).toString('base64') };
}
const finalName = (ctx: Context) => `TRACED-Report-${ctx.reg.tracking_id ?? ctx.sample.kit_code ?? 'final'}.pdf`;

/** Conditions that no later step can fix; checked before anything changes and before the confirmation code is used. */
const LATER = new Set(['NOT_READY_FOR_RELEASE', 'PERSONALISATION_MISSING', 'QA_REVIEW_MISSING', 'LAB_FILE_NOT_VALIDATED', 'PHYSICIAN_REVIEW_MISSING', 'PHYSICIAN_DECISION_NOT_ACCEPTED',
  'CONSULTATION_DECISION_MISSING']);
async function assertCanSend(deps: Deps, actor: SessionInfo, ctx: Context, meta: AuditMeta) {
  if (!actor.permissions.has('report.release') || !actor.permissions.has('report.personalise')) throw Errors.forbidden();
  const problems = (await releaseProblems(deps.db, ctx, actor.userId, true)).filter((x) => !LATER.has(x));
  if (!problems.length) return;
  await audit(deps.db, { ...meta, action: 'report.release_refused', outcome: 'failure', targetType: 'report', targetId: ctx.lab.id, metadata: { problems, codeChecked: false } });
  throw conflict('RELEASE_NOT_ALLOWED', 'This report cannot be released yet.', { problems });
}

/** Creates, scans and stores the final report with the given store step. */
async function createFinal(deps: Deps, actor: SessionInfo, ctx: Context, meta: AuditMeta, store: (f: FinalFile) => Promise<{ id: string; version: number }>) {
  const reportFileId = ctx.lab.id;
  const f = await composeFinal(deps, ctx);
  const scan = await scanWithClamd(deps.config.reports!.clamd, f.pdf);
  if (scan.status === 'infected') throw new AppError(422, 'REPORT_INFECTED', 'The virus scan found a threat in this file. It was not stored.');
  if (scan.status !== 'clean') throw new AppError(503, 'FINAL_SCAN_UNAVAILABLE', 'The virus scanner is not available. Nothing was sent. Try again in a few minutes.');
  let stored: { id: string; version: number };
  try {
    stored = await store({ pdf: f.pdf, fileName: finalName(ctx), coverTemplate: COVER_TEMPLATES[0], confirmations: { createdAutomatically: true, reviewerConfirmed: true },
      scanEngine: scan.engine, pages: f.pages, action: 'personalised_generated', details: { arabic: f.arabic, translated: f.translated, inEnglish: f.untranslated.length } });
  } catch (err) {
    if (!(err instanceof ReportStorageError)) throw err;
    log.error('report storage failed', { reportFileId, error: err.message });
    throw new AppError(503, 'REPORT_STORAGE_UNAVAILABLE', 'The report could not be stored right now. Nothing was sent. Try again in a few minutes.');
  }
  await audit(deps.db, { ...meta, action: 'report.personalised_generated', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { personalisedId: stored.id, version: stored.version, sha256: f.sha256 } });
  return stored;
}

/** Creates, scans, stores and releases. The caller has already checked the fresh confirmation. */
async function createAndRelease(deps: Deps, actor: SessionInfo, reportFileId: string, seen: string | undefined, meta: AuditMeta) {
  const ctx = await loadContext(deps.db, reportFileId);
  expectState(ctx, ['awaiting_personalisation', 'ready_for_release']);
  await assertSeen(deps, ctx, seen);
  await createFinal(deps, actor, ctx, meta, (f) => storeFinal(deps, actor, reportFileId, f, meta));
  return releaseNow(deps, actor, reportFileId, meta);
}

type SendResult = { state: ReviewState; released: boolean; sendError?: string };
/** After a recorded approval: a failure to create or send never undoes the approval; the reviewer can try again. */
async function trySend(deps: Deps, actor: SessionInfo, reportFileId: string, seen: string | undefined, meta: AuditMeta): Promise<SendResult> {
  try {
    const out = await createAndRelease(deps, actor, reportFileId, seen, meta);
    return { state: out.state, released: true };
  } catch (err) {
    const code = err instanceof AppError ? err.code : 'INTERNAL';
    if (code === 'INTERNAL') log.error('automatic release failed', { reportFileId, error: err instanceof Error ? err.message : 'unknown' });
    await audit(deps.db, { ...meta, action: 'report.release_refused', outcome: 'failure', targetType: 'report', targetId: reportFileId, metadata: { code, automatic: true } });
    return { state: stateOf(await loadContext(deps.db, reportFileId)), released: false, sendError: code };
  }
}

/** Reviewer's QA confirmation. When no physician is needed, the customer's report is created and sent straight away. */
export async function confirmQa(deps: Deps, actor: SessionInfo, reportFileId: string, input: Parameters<typeof approveQa>[3] & { code?: string; previewSha256?: string }, meta: AuditMeta) {
  const { code, previewSha256, ...qa } = input;
  if (!reviewerConfirmed(deps)) return approveQa(deps, actor, reportFileId, qa, meta);
  const ctx = await loadContext(deps.db, reportFileId);
  expectState(ctx, ['under_review']);
  const route = routeFor(ctx.patient.birth, ctx.lab.report_date, { physician: ctx.lab.flag_physician_review, toxicHigh: ctx.lab.flag_toxic_high });
  if (route.physicianRequired || qa.referral) return approveQa(deps, actor, reportFileId, qa, meta);
  // The same checks approveQa repeats under lock, first here, so a typing mistake does not use up the code.
  await checkQa(deps.db, ctx, qa, reportFileId, meta);
  await assertCanSend(deps, actor, ctx, meta);
  await assertSeen(deps, ctx, previewSha256);
  await freshCode(deps, actor, code, reportFileId, 'report.release', meta);
  const approved = await approveQa(deps, actor, reportFileId, qa, meta);
  return { ...approved, ...(await trySend(deps, actor, reportFileId, previewSha256, meta)) };
}

/** Accepting the physician's approval sends the report in the same step. */
export async function confirmPhysician(deps: Deps, actor: SessionInfo, reportFileId: string, input: { notes?: string; code?: string; previewSha256?: string }, meta: AuditMeta) {
  const { code, previewSha256, ...rest } = input;
  const ctx = await loadContext(deps.db, reportFileId);
  if (!reviewerConfirmed(deps) || stateOf(ctx) !== 'physician_returned' || ctx.review?.physician_decision !== 'approved') return acceptPhysicianDecision(deps, actor, reportFileId, rest, meta);
  await assertCanSend(deps, actor, ctx, meta);
  await assertSeen(deps, ctx, previewSha256);
  await freshCode(deps, actor, code, reportFileId, 'report.release', meta);
  await acceptPhysicianDecision(deps, actor, reportFileId, rest, meta);
  return trySend(deps, actor, reportFileId, previewSha256, meta);
}

/** Try again after a failure (storage, scanner), or for a report approved before 24 Dec 2026. Fails with the exact reason. */
export async function sendFinal(deps: Deps, actor: SessionInfo, reportFileId: string, { code, previewSha256 }: { code?: string; previewSha256?: string }, meta: AuditMeta) {
  if (!reviewerConfirmed(deps)) throw Errors.notFound();
  const ctx = await loadContext(deps.db, reportFileId);
  expectState(ctx, ['awaiting_personalisation', 'ready_for_release']);
  await assertCanSend(deps, actor, ctx, meta);
  await assertSeen(deps, ctx, previewSha256);
  await freshCode(deps, actor, code, reportFileId, 'report.release', meta);
  return { ...(await createAndRelease(deps, actor, reportFileId, previewSha256, meta)), released: true };
}

/**
 * Updates a report the customer already has (owner instruction, 31 Dec 2026): builds it again from the same laboratory file
 * with today's wording, and My Reports shows the new version at once. The reviewer confirms it like a first release; the old
 * file, its history and the audit trail stay. The customer keeps the old version until the new one is stored.
 */
export async function updateSent(deps: Deps, actor: SessionInfo, reportFileId: string, { code, previewSha256 }: { code?: string; previewSha256: string }, meta: AuditMeta) {
  if (!reviewerConfirmed(deps)) throw Errors.notFound();
  if (!actor.permissions.has('report.review')) throw Errors.forbidden();
  const verify = (ctx: Context) => {
    expectState(ctx, ['released']);
    if (!ctx.current) throw conflict('REPORT_VERSION_NOT_CURRENT', 'A newer laboratory version exists or this version was revoked.', { state: 'released' });
    if (ctx.review!.physician_at) throw conflict('UPDATE_NEEDS_PHYSICIAN', 'A physician approved this report. It can only be changed through a new laboratory version and a new physician review.');
  };
  const ctx = await loadContext(deps.db, reportFileId);
  verify(ctx);
  await assertCanSend(deps, actor, ctx, meta);
  await assertSeen(deps, ctx, previewSha256);
  if ((await releasedSha(deps.db, ctx)) === previewSha256) throw conflict('UPDATE_NOT_NEEDED', 'The customer already has this version. Nothing was sent.');
  await freshCode(deps, actor, code, reportFileId, 'report.release', meta);
  const previous = ctx.review!.released_id!;
  const stored = await createFinal(deps, actor, ctx, meta, (f) => {
    // The reviewer confirmed one exact file; nothing else is ever stored here.
    if (sha256Hex(f.pdf) !== previewSha256) throw conflict('PREVIEW_CHANGED', 'The report has changed since you opened it. Reload the page and check it again. Nothing was sent.');
    return storeVersion(deps, actor, reportFileId, f, meta, ['released'], async (tx, locked, id) => {
      verify(locked);
      const problems = (await releaseProblems(tx, locked, actor.userId, true)).filter((x) => x !== 'NOT_READY_FOR_RELEASE' && x !== 'PERSONALISATION_MISSING');
      if (problems.length) throw conflict('RELEASE_NOT_ALLOWED', 'This report cannot be released yet.', { problems });
      if (locked.review!.released_id !== previous) throw conflict('PREVIEW_CHANGED', 'The report has changed since you opened it. Reload the page and check it again. Nothing was sent.');
      await tx.query('UPDATE report_reviews SET personalised_id = $2, released_id = $2, released_by = $3, released_at = clock_timestamp() WHERE report_file_id = $1', [reportFileId, id, actor.userId]);
      await event(tx, deps, actor, { reportFileId, action: 'released', from: 'released', to: 'released', version: locked.lab.version, personalisedId: id,
        details: { updatedSentReport: true, previous }, requestId: meta.requestId });
      await enqueueEmail(tx, deps, {
        kind: 'report_ready', locale: locked.reg.locale, to: locked.reg.email, userId: locked.reg.account_user_id, registrationId: locked.reg.id, dedupeKey: `report_ready:${id}`,
        data: { trackingId: locked.reg.tracking_id ?? '', link: buildLink(deps.config.appOrigin, 'reports', locked.reg.locale) },
      });
      await audit(tx, { ...meta, action: 'report.released', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { personalisedId: id, updatedSentReport: true, previous } });
      return 'released';
    });
  });
  kickOutbox(deps);
  return { state: 'released' as const, released: true, version: stored.version };
}

// ---- Local personalisation (upload of the final PDF prepared in Saudi Arabia) -------------------------------------
export type PersonalisedInput = {
  fileName: string; sizeBytes: number; sha256: string; coverTemplate: string;
  confirmations: { patientNameVerified: boolean; identifiersVerified: boolean; arabicSummaryHumanReviewed: boolean; approvedTemplateUsed: boolean };
};

export async function createPersonalisedUpload(deps: Deps, actor: SessionInfo, reportFileId: string, input: PersonalisedInput, meta: AuditMeta) {
  if (reviewerConfirmed(deps)) throw conflict('UPLOAD_NOT_USED', 'The final report is created automatically. No upload is needed.');
  const cfg = deps.config.reports!;
  const missing = Object.entries(input.confirmations).filter(([, v]) => v !== true).map(([k]) => k);
  if (missing.length) throw new AppError(422, 'CONFIRMATIONS_REQUIRED', 'Confirm every personalisation check before uploading.', { missing });
  if (!(COVER_TEMPLATES as readonly string[]).includes(input.coverTemplate)) throw new AppError(422, 'TEMPLATE_NOT_APPROVED', 'Use the approved report cover template.');
  if (input.sizeBytes > cfg.maxBytes) throw new AppError(413, 'REPORT_TOO_LARGE', `The PDF is larger than ${Math.round(cfg.maxBytes / 1048576)} MB.`);
  if (!/\.pdf$/i.test(input.fileName)) throw new AppError(422, 'REPORT_NOT_PDF', 'Only PDF files can be uploaded.');
  const ctx = await loadContext(deps.db, reportFileId);
  expectState(ctx, ['awaiting_personalisation', 'ready_for_release']);
  const store = reportStore(deps);
  await store.ensure();
  const u = await store.usage();
  if (u.usedBytes + input.sizeBytes * 2 > cfg.quotaBytes || u.freeBytes - input.sizeBytes * 2 < cfg.minFreeBytes) {
    throw new AppError(507, 'REPORT_STORAGE_FULL', 'Report storage is full. Ask an administrator to free space before uploading.');
  }
  const chunkCount = Math.ceil(input.sizeBytes / CHUNK_BYTES);
  const { rows } = await deps.db.query<{ id: string; expires_at: Date }>(
    `INSERT INTO report_upload_sessions (sample_id, uploaded_by, lab_test_id, report_date, file_name, size_bytes, sha256, chunk_bytes, chunk_count, expires_at,
       purpose, source_report_id, confirmations, replace_reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + interval '30 minutes', 'personalised', $10, $11, $12) RETURNING id, expires_at`,
    [ctx.lab.sample_id, actor.userId, ctx.lab.lab_test_id, ctx.lab.report_date, input.fileName.slice(0, 200), input.sizeBytes, input.sha256.toLowerCase(), CHUNK_BYTES, chunkCount,
      reportFileId, JSON.stringify({ ...input.confirmations, coverTemplate: input.coverTemplate }), null]);
  await audit(deps.db, { ...meta, action: 'report.personalised_upload_started', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { uploadId: rows[0]!.id, sizeBytes: input.sizeBytes } });
  return { uploadId: rows[0]!.id, chunkBytes: CHUNK_BYTES, chunkCount, expiresAt: iso(rows[0]!.expires_at) };
}

export async function completePersonalisedUpload(deps: Deps, actor: SessionInfo, uploadId: string, meta: AuditMeta) {
  const store = reportStore(deps);
  const sess = (await deps.db.query<{ id: string; source_report_id: string; file_name: string; size_bytes: number; sha256: string; chunk_count: number; received: number[];
    confirmations: Record<string, unknown> }>(
    `UPDATE report_upload_sessions SET status = 'completed' WHERE id = $1 AND uploaded_by = $2 AND status = 'open' AND expires_at >= now() AND purpose = 'personalised'
     RETURNING id, source_report_id, file_name, size_bytes, sha256, chunk_count, received, confirmations`, [uploadId, actor.userId])).rows[0];
  if (!sess) throw conflict('UPLOAD_CLOSED', 'This upload has expired or finished. Start the upload again.');
  const fail = async (status: ConstructorParameters<typeof AppError>[0], code: string, message: string, details?: Record<string, unknown>) => {
    await deps.db.query(`UPDATE report_upload_sessions SET status = 'failed', failure_code = $2 WHERE id = $1`, [uploadId, code]);
    await store.dropSession(uploadId);
    await audit(deps.db, { ...meta, action: 'report.personalised_rejected', outcome: 'failure', targetType: 'report', targetId: sess.source_report_id, metadata: { uploadId, code, ...details } });
    return new AppError(status, code, message, details);
  };
  if (sess.received.length !== sess.chunk_count) throw await fail(422, 'UPLOAD_INCOMPLETE', 'Some parts of the file are missing. Start the upload again.');
  const pdf = await store.readChunks(uploadId, sess.chunk_count);
  await store.dropSession(uploadId);
  if (pdf.length !== sess.size_bytes || sha256Hex(pdf) !== sess.sha256) throw await fail(422, 'CHECKSUM_MISMATCH', 'The file changed during the upload. Start the upload again.');
  // Structure and safety checks only: the personalised report is EXPECTED to carry the patient's name.
  const inspection = await inspectPdf(pdf, { names: [], fullNames: [], emails: [], phones: [], dates: [] });
  if (!inspection.ok) throw await fail(422, 'PDF_REJECTED', 'This file can’t be accepted. Upload a standard, unprotected PDF without scripts, attachments or forms.', { reasons: inspection.rejects });
  const scan = await scanWithClamd(deps.config.reports!.clamd, pdf);
  if (scan.status === 'infected') throw await fail(422, 'REPORT_INFECTED', 'The virus scan found a threat in this file. It was not stored.', { signature: scan.signature });
  // A final report is never stored unscanned: it can be released to a customer.
  if (scan.status !== 'clean') throw await fail(503, 'SCANNER_UNAVAILABLE', 'The virus scanner is not available. Try again later; nothing was stored.');

  const { coverTemplate, ...confirmations } = sess.confirmations as Record<string, unknown> & { coverTemplate: string };
  const out = await storeFinal(deps, actor, sess.source_report_id, { pdf, fileName: sess.file_name, coverTemplate, confirmations, scanEngine: scan.engine, pages: inspection.pages,
    action: 'personalised_uploaded' }, meta).catch(async (err) => {
    // G7: remote store unreachable or write refused. Nothing is recorded; the reviewer uploads again.
    if (err instanceof ReportStorageError) {
      log.error('report storage failed', { reportFileId: sess.source_report_id, error: err.message });
      throw await fail(503, 'REPORT_STORAGE_UNAVAILABLE', 'The report could not be stored right now. Nothing was saved. Upload it again in a few minutes.');
    }
    throw err;
  });
  await audit(deps.db, { ...meta, action: 'report.personalised_uploaded', outcome: 'success', targetType: 'report', targetId: sess.source_report_id, metadata: { personalisedId: out.id, version: out.version, sha256: sha256Hex(pdf) } });
  return { state: 'ready_for_release' as const, personalised: { id: out.id, version: out.version } };
}

// ---- Release -------------------------------------------------------------------------------------------------------
// Fresh authenticator code (two-step accounts) or a password confirmation from this session (accounts without
// two-step; owner decision 6 Dec 2026). Every release/revoke rule and permission stays as it is.
async function freshCode(deps: Deps, actor: SessionInfo, code: string | undefined, reportFileId: string, action: Extract<ReauthAction, 'report.release' | 'report.review_revoke'>, meta: AuditMeta) {
  await requireStepUp(deps.db, deps, actor, code, meta, { action, targetType: 'report', targetId: reportFileId });
}

/** Every condition of the release rule; returns the list of unmet ones (codes only). */
export async function releaseProblems(db: Queryable, ctx: Context, releaserId?: string, singleReviewerAllowed = false): Promise<string[]> {
  const p: string[] = [];
  const r = ctx.review;
  // K2 (owner decision D6): two different authorised users: the QA approver never releases the same report version,
  // EXCEPT under the synthetic single-reviewer pilot policy when every record-level condition holds (fails safe).
  if (releaserId && r?.qa_by && r.qa_by === releaserId && !singleReviewerAllowed) p.push('SAME_USER_APPROVED');
  // D10: never release a report that is not filed under the sample's permanent Kit ID (or whose sample is quarantined).
  if (!kitAssociationValid(ctx)) p.push('KIT_ASSOCIATION_INVALID');
  if (stateOf(ctx) !== 'ready_for_release') p.push('NOT_READY_FOR_RELEASE');
  if (!ctx.current || ctx.lab.status !== 'validated') p.push('LAB_FILE_NOT_VALIDATED');
  if (ctx.lab.scan_status !== 'clean') p.push('LAB_FILE_NOT_SCANNED');
  if (!r?.qa_at) p.push('QA_REVIEW_MISSING');
  if (r?.physician_required && !physicianApproved(r)) p.push('PHYSICIAN_REVIEW_MISSING');
  // A negative or unresolved physician decision always blocks release; an approved one must have been accepted by MENA.
  if (r?.physician_decision && r.physician_decision !== 'approved') p.push('PHYSICIAN_DECISION_NOT_APPROVED');
  if (r?.physician_decision === 'approved' && !r.physician_accepted_at) p.push('PHYSICIAN_DECISION_NOT_ACCEPTED');
  if (r && r.consultation_offer === null && !r.physician_reasons.includes('under_18')) p.push('CONSULTATION_DECISION_MISSING');
  const pf = r?.personalised_id ? (await db.query<{ status: string }>('SELECT status FROM report_personalised_files WHERE id = $1', [r.personalised_id])).rows[0] : undefined;
  if (!pf || pf.status !== 'current') p.push('PERSONALISATION_MISSING');
  if (['cancelled'].includes(ctx.reg.status)) p.push('ORDER_CANCELLED');
  if (!['analysis_completed', 'report_available'].includes(ctx.sample.status)) p.push('SAMPLE_NOT_ANALYSED');
  const consent = await consentState(db, ctx.reg.id);
  if (consent && consent.requiredWithdrawn.length) p.push('PROCESSING_NOT_PERMITTED');
  return p;
}

export async function releaseReport(deps: Deps, actor: SessionInfo, reportFileId: string, code: string | undefined, meta: AuditMeta) {
  // Milestone 6 (UX, no weakening): unmet conditions are reported BEFORE the authenticator code is checked, so a refused
  // release does not use up the code. The code is still single-use, and every condition is checked again under lock.
  const preCtx = await loadContext(deps.db, reportFileId);
  const pre = await releaseProblems(deps.db, preCtx, actor.userId, await sameUserAllowed(deps.db, deps, preCtx));
  if (pre.length) {
    await audit(deps.db, { ...meta, action: 'report.release_refused', outcome: 'failure', targetType: 'report', targetId: reportFileId, metadata: { problems: pre, codeChecked: false } });
    throw conflict('RELEASE_NOT_ALLOWED', 'This report cannot be released yet.', { problems: pre });
  }
  await freshCode(deps, actor, code, reportFileId, 'report.release', meta);
  return releaseNow(deps, actor, reportFileId, meta);
}

/** The release itself: every condition is checked again under lock. */
async function releaseNow(deps: Deps, actor: SessionInfo, reportFileId: string, meta: AuditMeta) {
  const out = await withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    await tx.query('SELECT 1 FROM samples WHERE id = (SELECT sample_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    const problems = await releaseProblems(tx, ctx, actor.userId, await sameUserAllowed(tx, deps, ctx));
    if (problems.length) {
      await audit(tx, { ...meta, action: 'report.release_refused', outcome: 'failure', targetType: 'report', targetId: reportFileId, metadata: { problems } });
      throw conflict('RELEASE_NOT_ALLOWED', 'This report cannot be released yet.', { problems });
    }
    const personalisedId = ctx.review!.personalised_id!;
    // A previous release for the same sample is replaced (its history stays).
    const prev = (await tx.query<{ report_file_id: string; report_version: number }>(
      `SELECT rv.report_file_id, rf.version AS report_version FROM report_reviews rv JOIN report_files rf ON rf.id = rv.report_file_id
        WHERE rv.sample_id = $1 AND rv.state = 'released' AND rv.report_file_id <> $2`, [ctx.lab.sample_id, reportFileId])).rows;
    for (const x of prev) {
      await tx.query(`UPDATE report_reviews SET state = 'replaced' WHERE report_file_id = $1`, [x.report_file_id]);
      await event(tx, deps, actor, { reportFileId: x.report_file_id, action: 'replaced', from: 'released', to: 'replaced', version: x.report_version, details: { replacedBy: reportFileId }, requestId: meta.requestId });
    }
    const releasePolicy = reviewerConfirmed(deps) ? 'reviewer_confirmed' : ctx.review!.qa_by === actor.userId ? 'synthetic_single_reviewer' : 'two_person';
    await tx.query(`UPDATE report_reviews SET state = 'released', released_id = $2, released_by = $3, released_at = now(), release_policy = $4 WHERE report_file_id = $1`,
      [reportFileId, personalisedId, actor.userId, releasePolicy]);
    await event(tx, deps, actor, { reportFileId, action: 'released', from: 'ready_for_release', to: 'released', version: ctx.lab.version, personalisedId,
      details: { releasePolicy, physicianDecision: ctx.review!.physician_decision ?? (ctx.review!.physician_at ? 'approved' : null) }, requestId: meta.requestId });
    // The sample reaches "report available" only through this authorised release (never by a laboratory upload).
    if (ctx.sample.status === 'analysis_completed') {
      await tx.query(
        `INSERT INTO custody_events (sample_id, registration_id, event_type, from_status, to_status, recorded_by, actor_role, location_type, identified_by, handover, request_id)
         VALUES ($1, $2, 'transition', 'analysis_completed', 'report_available', $3, $4, 'administration', 'admin_record', $5, $6)`,
        [ctx.sample.id, ctx.reg.id, actor.userId, primaryRole(actor.roles) ?? 'unknown', JSON.stringify({ reportReleased: true, reportFileId }), meta.requestId]);
      await tx.query(`UPDATE samples SET status = 'report_available', status_changed_at = now() WHERE id = $1`, [ctx.sample.id]);
      if (ctx.reg.status !== 'report_available') {
        await tx.query('UPDATE registrations SET status = $2 WHERE id = $1', [ctx.reg.id, 'report_available']);
        await tx.query(`INSERT INTO registration_status_history (registration_id, from_status, to_status, changed_by, actor_role, reason) VALUES ($1, $2, 'report_available', $3, $4, 'report released')`,
          [ctx.reg.id, ctx.reg.status, actor.userId, primaryRole(actor.roles) ?? 'unknown']);
      }
    }
    // Report-ready email: once per released file; no attachment, no findings, a link to My Reports only.
    await enqueueEmail(tx, deps, {
      kind: 'report_ready', locale: ctx.reg.locale, to: ctx.reg.email, userId: ctx.reg.account_user_id, registrationId: ctx.reg.id, dedupeKey: `report_ready:${personalisedId}`,
      data: { trackingId: ctx.reg.tracking_id ?? '', link: buildLink(deps.config.appOrigin, 'reports', ctx.reg.locale) },
    });
    await audit(tx, { ...meta, action: 'report.released', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { personalisedId, releasePolicy, replaced: prev.map((x) => x.report_file_id) } });
    return { state: 'released' as const, personalisedId, releasePolicy };
  });
  kickOutbox(deps);
  log.info('report released', { reportFileId });
  return out;
}

/** Withdraws a report from the customer (released) or stops a review. History and files are kept. */
export async function revokeReview(deps: Deps, actor: SessionInfo, reportFileId: string, input: { reason: string; code?: string }, meta: AuditMeta) {
  const pre = await loadContext(deps.db, reportFileId);
  if (!pre.review || ['revoked', 'replaced'].includes(stateOf(pre))) throw conflict('REVIEW_STATE_INVALID', 'There is no active review to revoke.', { state: stateOf(pre) });
  await freshCode(deps, actor, input.code, reportFileId, 'report.review_revoke', meta);
  return withTx(deps.db, async (tx) => {
    await tx.query('SELECT 1 FROM registrations WHERE id = (SELECT registration_id FROM report_files WHERE id = $1) FOR UPDATE', [reportFileId]);
    const ctx = await loadContext(tx, reportFileId, true);
    const from = stateOf(ctx);
    if (!ctx.review || ['revoked', 'replaced'].includes(from)) throw conflict('REVIEW_STATE_INVALID', 'There is no active review to revoke.', { state: from });
    await tx.query(`UPDATE report_reviews SET state = 'revoked', revoked_by = $2, revoked_at = now(), revoke_reason = $3 WHERE report_file_id = $1`, [reportFileId, actor.userId, input.reason]);
    await event(tx, deps, actor, { reportFileId, action: 'revoked', from, to: 'revoked', version: ctx.lab.version, notes: input.reason, requestId: meta.requestId });
    await audit(tx, { ...meta, action: 'report.review_revoked', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { from, wasReleased: from === 'released' } });
    return { state: 'revoked' as const };
  });
}

/**
 * K2 (owner decision D7): when a laboratory report is revoked, its review (released or not) is revoked in the SAME
 * transaction, so the customer and partner lose access at once. Files, versions, reasons and history are kept.
 * Reports are served only through authenticated API parts (no signed or public URLs), so nothing stays reachable.
 */
export async function withdrawReviewForRevokedReport(tx: Queryable, deps: Deps, actor: SessionInfo, reportFileId: string, reason: string, requestId: string) {
  const rv = (await tx.query<{ state: string; version: number }>(
    `SELECT rv.state, rf.version FROM report_reviews rv JOIN report_files rf ON rf.id = rv.report_file_id WHERE rv.report_file_id = $1 FOR UPDATE OF rv`, [reportFileId])).rows[0];
  if (!rv || ['revoked', 'replaced'].includes(rv.state)) return null;
  await tx.query(`UPDATE report_reviews SET state = 'revoked', revoked_by = $2, revoked_at = now(), revoke_reason = $3 WHERE report_file_id = $1`, [reportFileId, actor.userId, reason]);
  await event(tx, deps, actor, { reportFileId, action: 'revoked', from: rv.state, to: 'revoked', version: rv.version, notes: `laboratory report revoked: ${reason}`, requestId });
  return rv.state;
}

// ---- Files in parts (no public URL; Vercel limits proxied responses to 4.5 MB) ------------------------------------
type FileRef = { id: string; version: number; sha256: string; storage_key: string; file_name: string; size_bytes: number };

async function part(deps: Deps, f: FileRef, partIndex: number) {
  const partCount = Math.max(1, Math.ceil(f.size_bytes / PART_BYTES));
  if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex >= partCount) throw new AppError(422, 'PART_INVALID', 'Unknown part of the file.');
  const pdf = await reportStore(deps).getReport(f.storage_key, f.id, f.version, f.sha256);
  return { fileName: f.file_name, sizeBytes: f.size_bytes, sha256: f.sha256, partCount, part: partIndex, data: pdf.subarray(partIndex * PART_BYTES, (partIndex + 1) * PART_BYTES).toString('base64') };
}

/** Reviewer access to a laboratory or personalised file (report.read_content). Quarantined/unscanned files never open. */
export async function reviewerFilePart(deps: Deps, actor: SessionInfo, reportFileId: string, kind: 'laboratory' | 'personalised', personalisedId: string | undefined, partIndex: number, meta: AuditMeta) {
  const ctx = await loadContext(deps.db, reportFileId);
  assertReviewScope(actor, ctx.review);
  let f: FileRef;
  if (kind === 'laboratory') {
    if (ctx.lab.status === 'quarantined' || ctx.lab.scan_status !== 'clean' || (ctx.lab.status === 'revoked' && ctx.lab.revoke_reason === 'virus_found')) {
      throw conflict('REPORT_NOT_SAFE', 'This file is quarantined or not scanned and cannot be opened.');
    }
    f = ctx.lab;
  } else {
    const p = (await deps.db.query<PersonalisedRow>('SELECT * FROM report_personalised_files WHERE id = $1 AND report_file_id = $2', [personalisedId ?? '', reportFileId])).rows[0];
    if (!p) throw Errors.notFound();
    f = p;
  }
  await audit(deps.db, { ...meta, action: 'report.content_opened', outcome: 'success', targetType: 'report', targetId: reportFileId, metadata: { kind, fileId: f.id, version: f.version, part: partIndex } });
  return part(deps, f, partIndex);
}

// ---- Customer ------------------------------------------------------------------------------------------------------
export type CustomerStage = 'laboratory' | 'analysis_completed' | 'in_review' | 'released';

/** Customer-facing report stage of an order (never shows unreleased, quarantined or revoked reports as available). */
export async function customerReportStage(db: Queryable, registrationId: string): Promise<CustomerStage | null> {
  const s = (await db.query<{ id: string; status: string }>('SELECT id, status FROM samples WHERE registration_id = $1 ORDER BY collected_at DESC, id DESC LIMIT 1', [registrationId])).rows[0];
  if (!s) return null;
  const rel = (await db.query('SELECT 1 FROM report_reviews WHERE sample_id = $1 AND state = $2', [s.id, 'released'])).rowCount;
  if (rel) return 'released';
  const cur = (await db.query<{ state: string | null }>(
    `SELECT rv.state FROM report_files rf LEFT JOIN report_reviews rv ON rv.report_file_id = rf.id
      WHERE rf.sample_id = $1 AND rf.status IN ('quarantined', 'pending_review', 'validated') ORDER BY rf.version DESC LIMIT 1`, [s.id])).rows[0];
  // Owner decision (7 Dec 2026): internal stages (QA, physician referral, awaiting release, corrections) are shown to the
  // customer as one neutral "Report in review" stage; staff keep the detailed states.
  if (cur) return 'in_review';
  if (s.status === 'analysis_completed' || s.status === 'report_available') return 'analysis_completed';
  return ['received_by_laboratory', 'analysis_in_progress'].includes(s.status) ? 'laboratory' : null;
}

type ReleasedRow = PersonalisedRow & { tracking_id: string | null; first_name: string; last_name: string; relationship: string; released_at: Date;
  physician_at: Date | null; physician_required: boolean | null; consultation_offer: boolean | null; branch_id: string; account_user_id: string; registration_id: string; kit_code: string | null };
const RELEASED_SELECT = `SELECT pf.*, r.tracking_id, p.first_name, p.last_name, p.relationship, rv.released_at, rv.physician_at, rv.physician_required, rv.consultation_offer,
    r.branch_id, r.account_user_id, k.kit_code
  FROM report_reviews rv JOIN report_personalised_files pf ON pf.id = rv.released_id JOIN registrations r ON r.id = rv.registration_id
  JOIN patients p ON p.id = r.patient_id JOIN samples s ON s.id = rv.sample_id LEFT JOIN kits k ON k.id = s.kit_ref
 WHERE rv.state = 'released'`;

/** My Reports: the account's own orders (self and the dependents it registered). */
export async function customerReports(deps: Deps, userId: string) {
  const regs = (await deps.db.query<{ id: string; tracking_id: string | null; first_name: string; last_name: string; relationship: string; created_at: Date }>(
    `SELECT r.id, r.tracking_id, p.first_name, p.last_name, p.relationship, r.created_at FROM registrations r JOIN patients p ON p.id = r.patient_id
      WHERE r.account_user_id = $1 AND r.status <> 'cancelled' AND r.tracking_id IS NOT NULL ORDER BY r.created_at DESC LIMIT 100`, [userId])).rows;
  const released = (await deps.db.query<ReleasedRow>(`${RELEASED_SELECT} AND r.account_user_id = $1`, [userId])).rows;
  const items = [];
  for (const r of regs) {
    const stage = await customerReportStage(deps.db, r.id);
    const rel = released.find((x) => x.registration_id === r.id);
    items.push({
      orderId: r.tracking_id, patient: { firstName: r.first_name, lastName: r.last_name, relationship: r.relationship }, stage,
      report: rel ? { id: rel.id, version: rel.version, releasedAt: iso(rel.released_at), sizeBytes: rel.size_bytes, physicianReviewed: Boolean(rel.physician_at),
        consultationOffered: rel.consultation_offer === true } : null,
    });
  }
  return items;
}

async function releasedFile(deps: Deps, personalisedId: string): Promise<ReleasedRow | null> {
  return (await deps.db.query<ReleasedRow>(`${RELEASED_SELECT} AND pf.id = $1`, [personalisedId])).rows[0] ?? null;
}

export async function customerFilePart(deps: Deps, userId: string, personalisedId: string, purpose: 'view' | 'download', partIndex: number, meta: AuditMeta) {
  const f = await releasedFile(deps, personalisedId);
  // Another customer's report, an unreleased, revoked or replaced one: all look unknown.
  if (!f || f.account_user_id !== userId) throw Errors.notFound();
  await audit(deps.db, { ...meta, action: purpose === 'download' ? 'report.downloaded' : 'report.viewed', outcome: 'success', targetType: 'report', targetId: f.report_file_id, metadata: { personalisedId: f.id, version: f.version, by: 'customer', part: partIndex } });
  return part(deps, f, partIndex);
}

// ---- Partner (authorised report viewers at assigned branches) -------------------------------------------------------
/** K1 (owner decision D5, 1 Dec 2026): partner access to named report files is OFF until a documented need is approved. */
const partnerFilesApproved = false;
export async function partnerReports(deps: Deps, userId: string) {
  const rows = (await deps.db.query<ReleasedRow>(
    `${RELEASED_SELECT} AND r.branch_id IN (SELECT branch_id FROM staff_effective_branches WHERE user_id = $1 AND revoked_at IS NULL) ORDER BY rv.released_at DESC LIMIT 200`, [userId])).rows;
  // K1 (D5): operational status only (the kit's report is completed and released). No initials, names, Order ID,
  // clinical flags or files: named PDFs are not available through partner accounts unless the owner approves a documented need.
  return rows.map((x) => ({ kitId: x.kit_code, status: 'completed' as const, releasedAt: iso(x.released_at) }));
}

export async function partnerFilePart(deps: Deps, actor: SessionInfo, personalisedId: string, purpose: 'view' | 'download', partIndex: number, meta: AuditMeta) {
  // K1 (D5): named report PDFs are not available to partner accounts (refused before anything is read). The former
  // branch-scoped file path is kept below, unreachable, until the owner approves a documented partner need.
  await audit(deps.db, { ...meta, action: 'report.partner_file_refused', outcome: 'failure', targetType: 'report', targetId: null, metadata: { personalisedId, purpose, part: partIndex } });
  if (!partnerFilesApproved) throw new AppError(403, 'PARTNER_REPORT_FILES_DISABLED', 'Report files are not available to partner accounts.');
  if (purpose === 'download' && !actor.permissions.has('report.partner_download')) throw Errors.forbidden();
  const f = await releasedFile(deps, personalisedId);
  const assigned = f ? (await deps.db.query('SELECT 1 FROM staff_effective_branches WHERE user_id = $1 AND branch_id = $2 AND revoked_at IS NULL', [actor.userId, f.branch_id])).rowCount : 0;
  if (!f || !assigned) throw Errors.notFound(); // another branch's report looks unknown
  await audit(deps.db, { ...meta, action: purpose === 'download' ? 'report.downloaded' : 'report.viewed', outcome: 'success', targetType: 'report', targetId: f.report_file_id, metadata: { personalisedId: f.id, version: f.version, by: 'partner' } });
  return part(deps, f, partIndex);
}

/** Admin metadata view: review state per laboratory report (no names, no notes, no files). */
export async function reviewStates(db: Queryable, reportFileIds: string[]): Promise<Record<string, string>> {
  if (!reportFileIds.length) return {};
  const { rows } = await db.query<{ report_file_id: string; state: string }>('SELECT report_file_id, state FROM report_reviews WHERE report_file_id = ANY($1::uuid[])', [reportFileIds]);
  return Object.fromEntries(rows.map((r) => [r.report_file_id, r.state]));
}

export { ReportStore };
