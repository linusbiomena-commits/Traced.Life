import { CUSTOMER_PARTNERS } from './registrations.repo.ts';
import { createHash } from 'node:crypto';
import type { Deps } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { encrypt } from '../../lib/crypto.ts';
import { AppError } from '../../lib/errors.ts';
import type { AuditMeta } from '../accounts/accounts.service.ts';
import { audit } from '../audit/audit.service.ts';
import { currentConsentDocuments } from '../consents/consents.service.ts';
import { hasResidence } from '../../content/consent-pack/index.ts';
import { checkPackConsent, servedPackSource, normaliseLifestyle, normaliseResidence, normaliseSample, recordPackConsent, saveAnswers, type ConsentPackInput, type LifestyleAnswers, type PackVersion, type SampleAnswers } from '../consents/pack.ts';
import { enqueueEmail } from '../mail/outbox.ts';
import { issueCustomerQr } from '../qr/qr.service.ts';
import { allocateTrackingId } from '../tracking/tracking.ts';
import { normaliseHomeLocation, saveHomeLocation, type HomeLocationInput } from './home-location.ts';
import { ageParts, dateOfBirthProblem, isBirthMonth, normaliseName, requiredConsentTypes, riyadhToday, type Gender, type Relationship } from './rules.ts';

export type NewRegistration = {
  relationship: Relationship;
  patient: { firstName: string; lastName: string; dateOfBirth: string; gender: Gender };
  contact: { fullName: string; phone: string | null };
  /** Only for a Wareed branch collection or a home kit handed in at a branch (see branchRequired); ignored otherwise. */
  branchId?: string | null;
  consentDocumentIds: string[];
  /** Phase 9 Milestone 2 (PILOT_CONSENT_PACK): the signed consent pack replaces the legacy consent documents. */
  consentPack?: ConsentPackInput;
  /** Package 2C (approved B2 values). Defaults to a Wareed branch collection. */
  collectionMethod?: 'wareed_branch' | 'wareed_home' | 'home_kit';
  homeKitHandover?: 'wareed_dropoff' | 'dhl' | 'aramex' | null;
  /** 7 Dec 2026: required for a Wareed home visit (device pin or map link), refused for other methods. */
  homeLocation?: HomeLocationInput | null;
  /** Milestone 4 correction: with the consent pack the Part C questionnaire is part of the order (lifestyle may be null = skipped). */
  /** residence: only when the served pack revision asks for it (the r2 draft); the approved v1.0 has no residence section. */
  questionnaire?: { sample: SampleAnswers; residence?: Parameters<typeof normaliseResidence>[0] | null; lifestyle: LifestyleAnswers | null };
  saveToProfile: boolean;
};

export type PatientDetails = NewRegistration['patient'];

/** Statuses in which patient details may still be corrected (nothing has been collected yet). */
export const PRE_COLLECTION_STATUSES = ['registration_completed', 'awaiting_sample_collection', 'cancelled'] as const;

const invalid = (code: string, message: string, details?: Record<string, unknown>) => new AppError(422, code, message, details);

/**
 * 7 Dec 2026 (owner correction): the customer chooses a branch only where they go to one: a Wareed branch collection,
 * or a home kit handed in at a Wareed branch. A Wareed home visit (and a home kit returned by DHL or Aramex) is
 * registered without a branch; the branch is assigned internally after registration (never by proximity alone).
 */
export function branchRequired(method: string, handover: string | null | undefined): boolean {
  return method === 'wareed_branch' || (method === 'home_kit' && handover === 'wareed_dropoff');
}

/**
 * The order's operational branch. Normally the active branch the customer chose. In the restricted pilot with
 * the Wareed directory preview (PILOT_BRANCH_DIRECTORY), the customer may choose a PUBLISHED Wareed branch: it is
 * kept as the preferred branch only (still inactive and unauthorised for TRACED, never activated here), and the
 * order is routed to a synthetic test branch of the same broad region so collection stays testable.
 */
async function resolveOrderBranch(tx: Queryable, deps: Deps, branchId: string, service: 'collection' | 'dropoff' = 'collection') {
  const b = (await tx.query<{ id: string; code: string; active: boolean; source_ref: string | null; city_en: string; offered: boolean }>(
    `SELECT b.id, b.code, b.active, b.source_ref, b.city_en,
            (p.active AND p.code = ANY($2::text[]) AND CASE WHEN $3 = 'dropoff' THEN b.traced_dropoff ELSE b.traced_collection END) AS offered
       FROM collection_branches b LEFT JOIN partners p ON p.id = b.partner_id WHERE b.id = $1`, [branchId, [...CUSTOMER_PARTNERS], service])).rows[0];
  if (b && b.source_ref && deps.config.branchDirectory) {
    const preferred = b.city_en.startsWith('Western') ? 'DEV-JED-01' : b.city_en.startsWith('Eastern') ? 'DEV-DMM-01' : 'DEV-RUH-01';
    const op = (await tx.query<{ id: string; code: string }>(
      `SELECT id, code FROM collection_branches WHERE active AND code LIKE 'DEV-%' ORDER BY (code = $1) DESC, sort_order LIMIT 1`, [preferred])).rows[0];
    if (!op) throw invalid('INVALID_BRANCH', 'Choose an available collection branch.');
    return { rows: [op], preferredId: b.id as string | null };
  }
  // Migration 0038: only an active branch of the offered partner, authorised for TRACED for this service.
  if (!b || !b.active || !b.offered) throw invalid('INVALID_BRANCH', 'Choose an available collection branch.');
  return { rows: [{ id: b.id, code: b.code }], preferredId: null as string | null };
}

/** Phase 9: database columns for a birth text ('YYYY-MM-DD' = day precision, 'YYYY-MM' = month precision, no day invented). */
export function birthColumns(text: string): [string | null, number | null, number | null, 'day' | 'month'] {
  if (isBirthMonth(text)) { const [y, m] = text.split('-').map(Number) as [number, number]; return [null, y, m, 'month']; }
  return [text, null, null, 'day'];
}

/** Month-precision birth dates are accepted only in the restricted pilot (PILOT_REGISTRATION_PHASE9; refused in production). */
function assertBirthPrecisionAllowed(deps: Deps, dateOfBirth: string): void {
  if (isBirthMonth(dateOfBirth) && !deps.config.registrationPhase9) {
    throw invalid('BIRTH_MONTH_NOT_ENABLED', 'Please enter the full date of birth.', { reason: 'BIRTH_MONTH_NOT_ENABLED' });
  }
}

function fingerprint(input: NewRegistration): Buffer {
  const canonical = JSON.stringify({ ...input, consentDocumentIds: [...input.consentDocumentIds].sort() });
  return createHash('sha256').update(canonical).digest();
}

/**
 * Creates a registration for the signed-in customer in ONE transaction: patient, registration
 * with its tracking ID (TRC-SA-MM/YY-XXXXX), status history, consent records, the customer QR
 * token, the confirmation email (outbox) and audit entries. If anything fails, nothing is kept
 * and no tracking number is consumed. The same Idempotency-Key always returns the same
 * registration, so retries can never allocate a second tracking ID.
 */
export async function createRegistration(
  deps: Deps,
  owner: { userId: string; email: string; locale: 'en' | 'ar' },
  idempotencyKey: string,
  input: NewRegistration,
  meta: AuditMeta,
): Promise<{ id: string; replayed: boolean }> {
  const today = riyadhToday();
  assertBirthPrecisionAllowed(deps, input.patient.dateOfBirth);
  if (!input.contact.phone && !deps.config.registrationPhase9) throw invalid('VALIDATION_FAILED', 'A mobile number is required.', { fields: [{ path: 'contact.phone', code: 'required' }] });
  const dobProblem = dateOfBirthProblem(input.patient.dateOfBirth, input.relationship, today);
  if (dobProblem) throw invalid('INVALID_DATE_OF_BIRTH', 'Check the date of birth.', { reason: dobProblem });
  const age = ageParts(input.patient.dateOfBirth, today)!;
  const method = input.collectionMethod ?? 'wareed_branch';
  checkCollectionMethod(method, input.homeKitHandover ?? null, age.years, input.contact.phone);
  if (method !== 'wareed_home' && input.homeLocation) throw invalid('VALIDATION_FAILED', 'A home location applies only to a Wareed home visit.', { fields: [{ path: 'homeLocation', code: 'invalid' }] });
  const homeLocation = method === 'wareed_home' ? normaliseHomeLocation(input.homeLocation) : null;
  const needsBranch = branchRequired(method, input.homeKitHandover);
  if (needsBranch && !input.branchId) throw invalid('VALIDATION_FAILED', 'Choose a collection branch.', { fields: [{ path: 'branchId', code: 'required' }] });
  // The required questionnaire is validated BEFORE anything is stored: a direct API call cannot bypass it.
  let answers: { sample: SampleAnswers; residence: ReturnType<typeof normaliseResidence> | null; lifestyle: { answers: LifestyleAnswers; complete: boolean } | null } | null = null;
  if (deps.config.consentPack) {
    if (!input.questionnaire) throw invalid('QUESTIONNAIRE_REQUIRED', 'Complete the required customer questionnaire before confirming the order.', { fields: [{ path: 'questionnaire', code: 'required' }] });
    const askResidence = hasResidence(await servedPackSource(deps.db, deps.config));
    if (askResidence && !input.questionnaire.residence) throw invalid('QUESTIONNAIRE_REQUIRED', 'Complete the required customer questionnaire before confirming the order.', { fields: [{ path: 'questionnaire.residence', code: 'required' }] });
    if (!askResidence && input.questionnaire.residence) throw invalid('VALIDATION_FAILED', 'This consent form has no residence section.', { fields: [{ path: 'questionnaire.residence', code: 'invalid' }] });
    const residence = askResidence ? normaliseResidence(input.questionnaire.residence!) : null;
    answers = { residence, sample: normaliseSample(input.questionnaire.sample, residence?.country ?? 'SA'), lifestyle: input.questionnaire.lifestyle ? normaliseLifestyle(input.questionnaire.lifestyle) : null };
  } else if (input.questionnaire) {
    throw invalid('INVALID_CONSENTS', 'The consent pack is not enabled.');
  }
  const print = fingerprint(input);

  return withTx(deps.db, async (tx) => {
    // Serialise requests carrying the same key, then answer repeats with the original result.
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`registration:${owner.userId}:${idempotencyKey}`]);
    const prior = await tx.query<{ id: string; request_fingerprint: Buffer }>(
      'SELECT id, request_fingerprint FROM registrations WHERE account_user_id = $1 AND idempotency_key = $2',
      [owner.userId, idempotencyKey],
    );
    if (prior.rows[0]) {
      if (!prior.rows[0].request_fingerprint.equals(print)) {
        throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This submission key was already used for different details. Reload the form and try again.');
      }
      return { id: prior.rows[0].id, replayed: true };
    }

    // A branch sent for a home visit (e.g. chosen earlier and then hidden in the form) is ignored: it never decides the
    // assignment. Such orders start without a branch.
    const branch = needsBranch ? await resolveOrderBranch(tx, deps, input.branchId!, method === 'home_kit' ? 'dropoff' : 'collection') : null;

    // Consent pack mode (production: approved v1.0; pilot: PILOT_CONSENT_PACK): C1-C4 + O1-O3 + declaration + e-signature replace the legacy documents (incl. the
    // retired accuracy declaration). Otherwise the legacy approved/provisional documents apply unchanged.
    let pack: PackVersion | null = null;
    if (deps.config.consentPack) {
      if (input.consentDocumentIds.length) throw invalid('INVALID_CONSENTS', 'This form uses the consent pack.', { extra: input.consentDocumentIds.length });
      pack = await checkPackConsent(tx, deps.config, input.consentPack, { relationship: input.relationship, signerFullName: input.contact.fullName, patientAgeYears: age.years });
    } else {
      if (input.consentPack) throw invalid('INVALID_CONSENTS', 'The consent pack is not enabled.');
      await checkConsents(tx, deps, input);
    }

    // Lock order matters: take this month's counter row BEFORE any audit write (audit inserts
    // take the audit-chain lock), so concurrent registrations always lock in the same order and
    // cannot deadlock. If anything below fails, the increment rolls back with the transaction.
    const tracking = await allocateTrackingId(tx);
    const patientId = await resolvePatient(tx, deps, owner.userId, input, meta);

    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO registrations (account_user_id, patient_id, branch_id, contact_full_name, contact_email, contact_phone,
                                  patient_age_months_at_registration, idempotency_key, request_fingerprint,
                                  tracking_id, tracking_period, tracking_seq, status, preferred_branch_id, collection_method, home_kit_handover)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'awaiting_sample_collection', $13, $14, $15) RETURNING id`,
      [owner.userId, patientId, branch?.rows[0]!.id ?? null, input.contact.fullName, owner.email, input.contact.phone, age.totalMonths,
        idempotencyKey, print, tracking.trackingId, tracking.period, tracking.seq, branch?.preferredId ?? null, method, method === 'home_kit' ? input.homeKitHandover : null],
    );
    const id = rows[0]!.id;

    await tx.query(
      `INSERT INTO registration_status_history (registration_id, from_status, to_status, changed_by, actor_role, reason) VALUES
         ($1, NULL, 'registration_completed', $2, 'customer', NULL),
         ($1, 'registration_completed', 'awaiting_sample_collection', NULL, 'system', 'tracking ID and QR code issued')`,
      [id, owner.userId],
    );
    for (const docId of input.consentDocumentIds) {
      await tx.query(
        `INSERT INTO consent_records (registration_id, user_id, patient_id, consent_document_id, ip, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, owner.userId, patientId, docId, meta.ip, meta.userAgent?.slice(0, 512) ?? null],
      );
    }
    // Milestone 4: home workflows start in their first status.
    if (method === 'wareed_home') await tx.query(`INSERT INTO home_visit_events (registration_id, status, actor_user_id, actor_role) VALUES ($1, 'requested', $2, 'customer')`, [id, owner.userId]);
    if (homeLocation) await saveHomeLocation(tx, deps, id, homeLocation);
    if (method === 'home_kit') await tx.query(`INSERT INTO home_kit_events (registration_id, status, actor_user_id, actor_role) VALUES ($1, 'requested', $2, 'customer')`, [id, owner.userId]);
    if (pack) {
      await recordPackConsent(tx, pack, input.consentPack!, {
        registrationId: id, trackingId: tracking.trackingId, userId: owner.userId, patientId, locale: owner.locale, relationship: input.relationship,
        ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 512) ?? null, signerFullName: input.contact.fullName,
      });
      // Order-specific questionnaire snapshot (encrypted; later profile changes never rewrite it). Lifestyle skipped = no row.
      const reg = { id, patientId, packVersionId: pack.id };
      const by = { userId: owner.userId, role: 'customer' as const };
      await saveAnswers(tx, deps, reg, 'sample', answers!.sample, true, by);
      if (answers!.residence) await saveAnswers(tx, deps, reg, 'residence', answers!.residence, true, by);
      if (answers!.lifestyle) await saveAnswers(tx, deps, reg, 'lifestyle', answers!.lifestyle.answers, answers!.lifestyle.complete, by);
      await tx.query('DELETE FROM order_drafts WHERE user_id = $1', [owner.userId]);
    }
    if (input.saveToProfile) {
      await tx.query('UPDATE users SET full_name = $2, phone = COALESCE($3, phone) WHERE id = $1', [owner.userId, input.contact.fullName, input.contact.phone]); // an omitted mobile never erases the saved one
    }

    await issueCustomerQr(tx, deps, id, owner.userId);
    await enqueueEmail(tx, deps, {
      kind: 'registration_confirmation', locale: owner.locale, to: owner.email, userId: owner.userId,
      registrationId: id, dedupeKey: `registration_confirmation:${id}`,
    });

    await audit(tx, {
      ...meta,
      action: 'registration.created',
      outcome: 'success',
      targetType: 'registration',
      targetId: id,
      metadata: { relationship: input.relationship, branch: branch?.rows[0]!.code ?? null, collectionMethod: method, consents: pack ? `pack:${pack.version}` : input.consentDocumentIds.length, trackingId: tracking.trackingId },
    });
    await audit(tx, { ...meta, action: 'qr.issued', outcome: 'success', targetType: 'registration', targetId: id, metadata: { tokenType: 'customer' } });
    return { id, replayed: false };
  });
}

/**
 * Package 2C, approved decisions B2/B3/B13: a Wareed home visit needs a mobile number (for that order only); no
 * home kits for customers under 18 (K3 pending); a home kit needs its hand-over choice (Wareed drop-off, DHL or
 * Aramex); the other methods have none.
 */
function checkCollectionMethod(method: string, handover: string | null, ageYears: number, phone: string | null): void {
  if (method === 'wareed_home' && !phone) {
    throw invalid('MOBILE_REQUIRED_FOR_HOME', 'A mobile number is required for a Wareed home visit.', { fields: [{ path: 'contact.phone', code: 'required' }] });
  }
  if (method === 'home_kit' && ageYears < 18) throw invalid('HOME_KIT_NOT_FOR_MINORS', 'Home kits are not available for customers under 18.');
  if (method === 'home_kit' && !handover) throw invalid('VALIDATION_FAILED', 'Choose how the kit will be handed over.', { fields: [{ path: 'homeKitHandover', code: 'required' }] });
  if (method !== 'home_kit' && handover) throw invalid('VALIDATION_FAILED', 'A hand-over option applies only to home kits.', { fields: [{ path: 'homeKitHandover', code: 'invalid' }] });
}

/** Every required consent must be accepted, each must be a current document, and nothing extra. */
async function checkConsents(tx: Queryable, deps: Deps, input: NewRegistration): Promise<void> {
  const ids = input.consentDocumentIds;
  if (new Set(ids).size !== ids.length) throw invalid('INVALID_CONSENTS', 'Duplicate consent.');
  const current = await currentConsentDocuments(tx, deps.config);
  const byId = new Map(current.map((d) => [d.id, d]));
  const acceptedTypes = new Set<string>();
  for (const id of ids) {
    const doc = byId.get(id);
    if (!doc) throw new AppError(409, 'CONSENT_OUTDATED', 'The consent text has changed. Please review and accept the current version.');
    if (acceptedTypes.has(doc.type)) throw invalid('INVALID_CONSENTS', 'Duplicate consent type.');
    acceptedTypes.add(doc.type);
  }
  const required = requiredConsentTypes(input.relationship);
  const missing = required.filter((t) => !acceptedTypes.has(t));
  const extra = [...acceptedTypes].filter((t) => !(required as string[]).includes(t));
  if (missing.length || extra.length) throw invalid('CONSENT_REQUIRED', 'Please accept all required statements.', { missing, extra });
}

type PatientRow = { id: string; relationship: Relationship; first_name: string; last_name: string; date_of_birth: string; gender: Gender };
const FIELD_MAP = { first_name: 'firstName', last_name: 'lastName', date_of_birth: 'dateOfBirth', gender: 'gender' } as const;

/**
 * P0 fix (1 Dec 2026): "the same details" for a NEW registration. Names match regardless of letter case and spacing; a
 * birth MONTH (YYYY-MM, the pilot form) matches a full date in that month (YYYY-MM-DD) and vice versa. Such submissions
 * describe the same person and never modify the stored record.
 */
const sameName = (a: string, b: string) => normaliseName(a).toLocaleLowerCase('en-US') === normaliseName(b).toLocaleLowerCase('en-US');
const sameBirth = (a: string, b: string) => a === b || (a.length !== b.length && a.slice(0, 7) === b.slice(0, 7));
function inconsistentFields(current: PatientRow, next: PatientDetails): (keyof typeof FIELD_MAP)[] {
  const out: (keyof typeof FIELD_MAP)[] = [];
  if (!sameName(current.first_name, next.firstName)) out.push('first_name');
  if (!sameName(current.last_name, next.lastName)) out.push('last_name');
  if (!sameBirth(current.date_of_birth, next.dateOfBirth)) out.push('date_of_birth');
  if (current.gender !== next.gender) out.push('gender');
  return out;
}

/** Reuses an identical existing patient; the single "myself" patient is corrected (protected). */
async function resolvePatient(tx: Queryable, deps: Deps, userId: string, input: NewRegistration, meta: AuditMeta): Promise<string> {
  const p = input.patient;
  if (input.relationship === 'self') {
    const self = await tx.query<PatientRow>(
      `SELECT id, relationship, first_name, last_name, patient_birth_text(date_of_birth, birth_year, birth_month, dob_precision) AS date_of_birth, gender
         FROM patients WHERE account_user_id = $1 AND relationship = 'self' FOR UPDATE`,
      [userId],
    );
    if (self.rows[0]) {
      await applyPatientCorrection(tx, deps, self.rows[0], p, { meta, registrationId: null, reason: 'updated during a new registration', newRegistration: true });
      return self.rows[0].id;
    }
  } else {
    // The same dependent again (also when one record holds a full date and the other the birth month): reuse it.
    const same = await tx.query<{ id: string }>(
      `SELECT id FROM (SELECT id, patient_birth_text(date_of_birth, birth_year, birth_month, dob_precision) AS b FROM patients
                         WHERE account_user_id = $1 AND relationship = $2 AND lower(first_name) = lower($3) AND lower(last_name) = lower($4) AND gender = $6) x
        WHERE b = $5 OR (length(b) <> length($5) AND left(b, 7) = left($5, 7))
        ORDER BY (b = $5) DESC LIMIT 1`,
      [userId, input.relationship, p.firstName, p.lastName, p.dateOfBirth, p.gender],
    );
    if (same.rows[0]) return same.rows[0].id;
  }
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO patients (account_user_id, relationship, first_name, last_name, date_of_birth, birth_year, birth_month, dob_precision, gender)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [userId, input.relationship, p.firstName, p.lastName, ...birthColumns(p.dateOfBirth), p.gender],
  );
  await audit(tx, { ...meta, action: 'patient.created', outcome: 'success', targetType: 'patient', targetId: rows[0]!.id, metadata: { relationship: input.relationship } });
  return rows[0]!.id;
}

/**
 * The only way patient details change. Allowed only while none of the patient's registrations has
 * progressed past "awaiting sample collection". The previous values are kept (encrypted) in the
 * append-only patient_revisions table; the audit log records which fields changed, never values.
 */
export async function applyPatientCorrection(
  tx: Queryable, deps: Deps, current: PatientRow, next: PatientDetails,
  ctx: { meta: AuditMeta; registrationId: string | null; reason: string | null; newRegistration?: boolean },
): Promise<string[]> {
  // A new registration that describes the same person (case, spacing, birth-month form) never touches the stored record,
  // locked or not (P0 fix: identical details used to be refused as a "change" after an earlier collection).
  if (ctx.newRegistration && !inconsistentFields(current, next).length) return [];
  const changed = (Object.keys(FIELD_MAP) as (keyof typeof FIELD_MAP)[]).filter((col) => current[col] !== next[FIELD_MAP[col]]);
  if (!changed.length) return [];

  const locked = await tx.query(
    `SELECT 1 FROM registrations WHERE patient_id = $1 AND status <> ALL($2::text[]) LIMIT 1`,
    [current.id, PRE_COLLECTION_STATUSES],
  );
  if (locked.rowCount) {
    if (ctx.newRegistration) {
      // A genuinely different detail for a person whose earlier sample was collected: the historical record stays as it
      // is (no new policy), and the customer is told exactly which details differ.
      throw new AppError(409, 'PATIENT_DETAILS_DIFFER', 'These details differ from the details used for an earlier collected sample of this person.',
        { fields: inconsistentFields(current, next).map((c) => FIELD_MAP[c]) });
    }
    throw new AppError(409, 'PATIENT_LOCKED', 'Patient details can’t be changed after a sample has been collected. Please contact support.');
  }
  assertBirthPrecisionAllowed(deps, next.dateOfBirth);
  const problem = dateOfBirthProblem(next.dateOfBirth, current.relationship, riyadhToday());
  if (problem) throw invalid('INVALID_DATE_OF_BIRTH', 'Check the date of birth.', { reason: problem });

  const previous = Object.fromEntries(changed.map((c) => [FIELD_MAP[c], current[c]]));
  await tx.query(
    `INSERT INTO patient_revisions (patient_id, registration_id, changed_fields, previous_enc, changed_by, actor_role, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [current.id, ctx.registrationId, changed, encrypt(deps.config.dataEncryptionKey, JSON.stringify(previous), `patient_revisions:${current.id}`),
      ctx.meta.actorUserId, ctx.meta.actorRole, ctx.reason?.slice(0, 500) ?? null],
  );
  await tx.query('UPDATE patients SET first_name = $2, last_name = $3, date_of_birth = $4, birth_year = $5, birth_month = $6, dob_precision = $7, gender = $8 WHERE id = $1',
    [current.id, next.firstName, next.lastName, ...birthColumns(next.dateOfBirth), next.gender]);
  await audit(tx, { ...ctx.meta, action: 'patient.corrected', outcome: 'success', targetType: 'patient', targetId: current.id, fieldsAccessed: changed, metadata: ctx.registrationId ? { registrationId: ctx.registrationId } : {} });
  return changed;
}

/** Customer correction of the patient on one of their own registrations. */
export async function correctPatientForRegistration(
  deps: Deps, userId: string, registrationId: string, next: PatientDetails, reason: string | null, meta: AuditMeta,
): Promise<string[] | null> {
  return withTx(deps.db, async (tx) => {
    const { rows } = await tx.query<PatientRow>(
      `SELECT p.id, p.relationship, p.first_name, p.last_name, patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS date_of_birth, p.gender
         FROM registrations r JOIN patients p ON p.id = r.patient_id
        WHERE r.id = $1 AND r.account_user_id = $2
        FOR UPDATE OF p`,
      [registrationId, userId],
    );
    if (!rows[0]) return null;
    return applyPatientCorrection(tx, deps, rows[0], next, { meta, registrationId, reason });
  });
}
