// Customer consent pack LBM-TRC-CON-001 (Phase 9 Milestone 2; approved v1.0 in production since 8 Dec 2026).
// Stores the exact pack text once (immutable, checksummed), records the signed consent of each order with
// its e-signature evidence, later withdrawals / changed choices, and the Part C questionnaire (encrypted).
//
// Production serves ONLY the approved v1.0 text, and only after a Super Administrator has published it with its
// approval record (publish-consent-pack command, migration 0039); nothing is stored automatically there. Outside
// production the build's revision is stored on first use as a draft (restricted synthetic pilot, local development).
import { createHash, hkdfSync } from 'node:crypto';
import type { Config } from '../../config.ts';
import type { Deps } from '../../context.ts';
import type { Queryable } from '../../db/pool.ts';
import { decrypt, encrypt } from '../../lib/crypto.ts';
import { AppError } from '../../lib/errors.ts';
import { hasResidence, packSource, type PackRevision, type PackSource } from '../../content/consent-pack/index.ts';
import { QUESTIONNAIRE as V10_QUESTIONNAIRE, type QItem } from '../../content/consent-pack/lbm-trc-con-001-v1.0.ts';
import { toAsciiDigits } from '../registrations/rules.ts';
import { COUNTRY_CODES, GEO_SOURCE, GEO_VERSION, regionById, SA_REGIONS, type Residence } from '../../content/geo/sa-geo.ts';

export const REQUIRED_ITEMS = ['C1', 'C2', 'C3', 'C4'] as const;
export const OPTIONAL_ITEMS = ['O1', 'O2', 'O3'] as const;
export type ConsentItem = (typeof REQUIRED_ITEMS)[number] | (typeof OPTIONAL_ITEMS)[number];
/** Children of this age and over give their own agreement (pack Part B §6). */
export const CHILD_AGREEMENT_AGE = 7;

type PackConfig = Pick<Config, 'env' | 'consentPackRevision'>;
/** The configured revision outside production (production: see servedPackSource). */
export const packRevision = (config: PackConfig): PackRevision => (config.env === 'production' ? 'v1.0' : config.consentPackRevision ?? 'v1.0');
export const activePackSource = (config: PackConfig): PackSource => packSource(packRevision(config));
/** Production serves the newest revision this build knows that is published (approved, identical text): v1.1, else v1.0. */
export const PRODUCTION_REVISIONS: readonly PackRevision[] = ['v1.1', 'v1.0'];
export async function servedPackSource(db: Queryable, config: PackConfig): Promise<PackSource> {
  if (config.env !== 'production') return activePackSource(config);
  for (const rev of PRODUCTION_REVISIONS) {
    const src = packSource(rev);
    const ok = await db.query(
      `SELECT 1 FROM consent_pack_versions WHERE reference = $1 AND version = $2 AND status = 'approved' AND content_sha256 = $3`,
      [src.PACK.reference, src.PACK.version, Buffer.from(packContentSha256(src), 'hex')]);
    if (ok.rowCount) return src;
  }
  return packSource('v1.0');
}
/** Declaration items of a revision (v1.0: 1, 2, 3, 4; the r2 draft: 1, 2, 4). */
export const declarationItems = (src: PackSource): string[] => src.CONSENT_FORM.declaration.map((d) => d.num);

/** The stored text of a revision. Key order is fixed by the source file, so the same text always gives the same checksum. */
export function packContent(src: PackSource) {
  const { PACK } = src;
  return {
    reference: PACK.reference, version: PACK.version, sourceVersion: PACK.sourceVersion,
    // The r2 draft's stored text carries its draft marker (unchanged, so existing pilot rows still match); v1.0's
    // approval is recorded on its row (approval reference, publisher, time), not inside the text.
    ...(PACK.version === '1.0' || PACK.version === '1.1' ? {} : { status: PACK.status }),
    privacyNotice: src.PRIVACY_NOTICE, consentForm: src.CONSENT_FORM, questionnaire: src.QUESTIONNAIRE,
  };
}
export function packContentSha256(src: PackSource): string {
  return createHash('sha256').update(JSON.stringify(packContent(src)), 'utf8').digest('hex');
}

export type PackVersion = {
  id: string; reference: string; version: string; status: string; contentSha256: string; sourceSha256: string;
  declarationItems: string[]; residence: boolean; approvalReference: string | null; approvedAt: string | null;
};

const notConfigured = () => new AppError(503, 'CONSENT_NOT_CONFIGURED', 'Registration is not available yet. Please try again later.');

/**
 * The stored row for this environment's pack revision. Production: the row must exist and be approved (published
 * with its approval record); it is never created here. Elsewhere: stored on first use as a draft. If the stored row
 * holds different text, nothing is served: a changed wording must be a new revision.
 */
export async function currentPackVersion(db: Queryable, config: PackConfig): Promise<PackVersion> {
  const src = await servedPackSource(db, config);
  const { PACK } = src;
  const sha = packContentSha256(src);
  const production = config.env === 'production';
  const read = () => db.query<{ id: string; status: string; content_sha256: Buffer; source_sha256: Buffer; approval_reference: string | null; approved_at: Date | null }>(
    `SELECT id, status, content_sha256, source_sha256, approval_reference, approved_at
       FROM consent_pack_versions WHERE reference = $1 AND version = $2`, [PACK.reference, PACK.version]);
  let row = (await read()).rows[0];
  if (!row) {
    if (production) throw notConfigured();
    await db.query(
      `INSERT INTO consent_pack_versions (reference, version, source_version, status, source_sha256, content, content_sha256, change_history)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (reference, version) DO NOTHING`,
      [PACK.reference, PACK.version, PACK.sourceVersion, PACK.status, Buffer.from(PACK.sourceSha256, 'hex'), JSON.stringify(packContent(src)),
        Buffer.from(sha, 'hex'), JSON.stringify(src.CHANGE_HISTORY)],
    );
    row = (await read()).rows[0]!;
  }
  if (row.content_sha256.toString('hex') !== sha || row.status === 'retired') throw notConfigured();
  if (production && row.status !== 'approved') throw notConfigured();
  return {
    id: row.id, reference: PACK.reference, version: PACK.version, status: row.status, contentSha256: sha, sourceSha256: row.source_sha256.toString('hex'),
    declarationItems: declarationItems(src), residence: hasResidence(src),
    approvalReference: row.approval_reference, approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
  };
}

/** Read-only: is the approved text this environment needs published? (registration readiness; stores nothing). */
export async function packReadiness(db: Queryable, config: PackConfig) {
  const src = await servedPackSource(db, config);
  const row = (await db.query<{ status: string; same: boolean; approved_at: Date | null }>(
    `SELECT status, content_sha256 = $3 AS same, approved_at FROM consent_pack_versions WHERE reference = $1 AND version = $2`,
    [src.PACK.reference, src.PACK.version, Buffer.from(packContentSha256(src), 'hex')])).rows[0];
  const accepted = config.env === 'production' ? row?.status === 'approved' : row ? row.status !== 'retired' : true;
  return {
    reference: src.PACK.reference, version: src.PACK.version, status: row?.status ?? 'not_published', approvedAt: row?.approved_at ? row.approved_at.toISOString() : null,
    ready: Boolean(accepted && (!row || row.same)),
  };
}

/** What the registration form needs: the full bilingual pack text, its identity and change history. */
export async function packForForm(db: Queryable, config: PackConfig) {
  const v = await currentPackVersion(db, config);
  const src = await servedPackSource(db, config);
  return {
    id: v.id, reference: v.reference, version: v.version, sourceVersion: src.PACK.sourceVersion, status: v.status,
    draft: v.status !== 'approved', contentSha256: v.contentSha256, sourceSha256: v.sourceSha256,
    changeHistory: src.CHANGE_HISTORY, childAgreementAge: CHILD_AGREEMENT_AGE, declarationItems: v.declarationItems,
    privacyNotice: src.PRIVACY_NOTICE, consentForm: src.CONSENT_FORM, questionnaire: src.QUESTIONNAIRE,
    // r2-2 draft only: residence directory (regions complete; cities a curated starter list with "Other city"; countries via CLDR).
    ...(v.residence ? { geo: { version: GEO_VERSION, source: GEO_SOURCE, countries: COUNTRY_CODES, saRegions: SA_REGIONS } } : {}),
  };
}

export type ConsentPackInput = {
  packVersionId: string;
  contentSha256: string;
  required: Record<(typeof REQUIRED_ITEMS)[number], true>;
  optional: Record<(typeof OPTIONAL_ITEMS)[number], boolean>;
  declaration: true;
  /** Optional since 7 Dec 2026 (owner decision): without it the signed-in account confirms ('account_confirmation'). */
  signatureName?: string;
  guardian?: { relationship: 'father' | 'mother' | 'legal_guardian'; childAgreement?: 'yes' | 'not_applicable' | null } | null;
};

const invalid = (code: string, message: string, details?: Record<string, unknown>) => new AppError(422, code, message, details);
const fold = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');

/** Checks a submitted consent against the current pack and the order details. Throws on any problem. */
export async function checkPackConsent(
  tx: Queryable, config: PackConfig, input: ConsentPackInput | undefined, order: { relationship: string; signerFullName: string; patientAgeYears: number },
): Promise<PackVersion> {
  if (!input) throw invalid('CONSENT_REQUIRED', 'Please complete the consent form.', { missing: ['consentPack'] });
  const v = await currentPackVersion(tx, config);
  if (input.packVersionId !== v.id || input.contentSha256 !== v.contentSha256) {
    throw new AppError(409, 'CONSENT_OUTDATED', 'The consent text has changed. Please review and accept the current version.');
  }
  if (input.signatureName !== undefined && fold(input.signatureName) !== fold(order.signerFullName)) {
    throw invalid('SIGNATURE_MISMATCH', 'Type your full name exactly as entered in the form to sign.', { fields: [{ path: 'consentPack.signatureName', code: 'mismatch' }] });
  }
  const minor = order.patientAgeYears < 18;
  if (order.relationship === 'self') {
    if (input.guardian) throw invalid('INVALID_CONSENTS', 'The guardian section is only for a customer under 18 or a dependent.');
  } else {
    if (!input.guardian) throw invalid('GUARDIAN_REQUIRED', 'The parent or legal guardian section must be completed.');
    const ca = input.guardian.childAgreement ?? null;
    if (!minor && ca) throw invalid('INVALID_CONSENTS', 'Child agreement applies only to a customer under 18.');
    if (minor && order.patientAgeYears >= CHILD_AGREEMENT_AGE && ca !== 'yes') {
      throw invalid('CHILD_AGREEMENT_REQUIRED', 'The test must be explained to the child and the child must agree.');
    }
    if (minor && order.patientAgeYears < CHILD_AGREEMENT_AGE && ca !== 'not_applicable') {
      throw invalid('INVALID_CONSENTS', 'Child agreement is not applicable under 7.');
    }
  }
  return v;
}

/** Stores the signed consent of a new order with a hash over everything that was signed. */
export async function recordPackConsent(
  tx: Queryable, v: PackVersion, input: ConsentPackInput,
  ctx: { registrationId: string; trackingId: string; userId: string; patientId: string; locale: 'en' | 'ar'; relationship: string; ip: string | null; userAgent: string | null; signerFullName: string },
): Promise<string> {
  const method = input.signatureName !== undefined ? 'typed_name' : 'account_confirmation';
  const signerName = (input.signatureName ?? ctx.signerFullName).trim().replace(/\s+/g, ' ');
  const customerCode = (await tx.query<{ customer_code: string | null }>('SELECT customer_code FROM users WHERE id = $1', [ctx.userId])).rows[0]?.customer_code ?? null;
  const signedAt = new Date().toISOString();
  const signerRole = ctx.relationship === 'self' ? 'customer' : 'guardian';
  const evidence = {
    pack: { id: v.id, reference: v.reference, version: v.version, contentSha256: v.contentSha256 },
    order: { registrationId: ctx.registrationId, orderId: ctx.trackingId, customerId: customerCode, patientId: ctx.patientId, accountUserId: ctx.userId },
    required: input.required, optional: input.optional, declarationItems: v.declarationItems,
    signer: { role: signerRole, name: signerName, method, guardian: input.guardian ?? null },
    locale: ctx.locale, signedAt, ip: ctx.ip, userAgent: ctx.userAgent,
  };
  const evidenceSha = createHash('sha256').update(JSON.stringify(evidence), 'utf8').digest();
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO order_consents (registration_id, user_id, patient_id, pack_version_id, customer_code, tracking_id, locale, signer_role,
                                 guardian_relationship, child_agreement, c1, c2, c3, c4, o1, o2, o3, declaration_items,
                                 signature_name, signature_method, signed_at, ip, user_agent, evidence_sha256)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,true,true,true,$11,$12,$13,$14,$15,$20,$16,$17,$18,$19) RETURNING id`,
    [ctx.registrationId, ctx.userId, ctx.patientId, v.id, customerCode, ctx.trackingId, ctx.locale, signerRole,
      input.guardian?.relationship ?? null, input.guardian?.childAgreement ?? null, input.optional.O1, input.optional.O2, input.optional.O3,
      v.declarationItems, signerName, signedAt, ctx.ip, ctx.userAgent, evidenceSha, method],
  );
  return rows[0]!.id;
}

// ---- Current consent state -------------------------------------------------------------------

type ConsentRow = {
  id: string; registration_id: string; pack_version_id: string; version: string; reference: string; pack_status: string;
  customer_code: string | null; tracking_id: string; locale: string; signer_role: string; guardian_relationship: string | null;
  child_agreement: string | null; o1: boolean; o2: boolean; o3: boolean; declaration_items: string[]; signature_name: string; signature_method: string;
  signed_at: Date; evidence_sha256: Buffer;
};

export type ConsentState = {
  id: string; packVersion: string; packReference: string; packStatus: string; draft: boolean;
  customerId: string | null; orderId: string; locale: string; signedAt: string;
  signer: { role: string; name: string; method: string; guardianRelationship: string | null; childAgreement: string | null };
  declarationItems: string[]; evidenceSha256: string;
  items: Record<ConsentItem, { value: boolean; changedAt: string | null; channel: string | null }>;
  requiredWithdrawn: ConsentItem[];
  history: { item: string; value: boolean; at: string; byRole: string; channel: string }[];
};

export async function consentState(db: Queryable, registrationId: string): Promise<ConsentState | null> {
  const row = (await db.query<ConsentRow>(
    `SELECT oc.id, oc.registration_id, oc.pack_version_id, v.version, v.reference, v.status AS pack_status, oc.customer_code, oc.tracking_id,
            oc.locale, oc.signer_role, oc.guardian_relationship, oc.child_agreement, oc.o1, oc.o2, oc.o3, oc.declaration_items,
            oc.signature_name, oc.signature_method, oc.signed_at, oc.evidence_sha256
       FROM order_consents oc JOIN consent_pack_versions v ON v.id = oc.pack_version_id WHERE oc.registration_id = $1`, [registrationId])).rows[0];
  if (!row) return null;
  const events = (await db.query<{ item: ConsentItem; value: boolean; created_at: Date; actor_role: string; channel: string }>(
    'SELECT item, value, created_at, actor_role, channel FROM consent_choice_events WHERE order_consent_id = $1 ORDER BY id', [row.id])).rows;
  const items = {} as ConsentState['items'];
  for (const k of REQUIRED_ITEMS) items[k] = { value: true, changedAt: null, channel: null };
  items.O1 = { value: row.o1, changedAt: null, channel: null };
  items.O2 = { value: row.o2, changedAt: null, channel: null };
  items.O3 = { value: row.o3, changedAt: null, channel: null };
  for (const e of events) items[e.item] = { value: e.value, changedAt: e.created_at.toISOString(), channel: e.channel };
  return {
    id: row.id, packVersion: row.version, packReference: row.reference, packStatus: row.pack_status, draft: row.pack_status !== 'approved',
    customerId: row.customer_code, orderId: row.tracking_id, locale: row.locale, signedAt: row.signed_at.toISOString(),
    signer: { role: row.signer_role, name: row.signature_name, method: row.signature_method, guardianRelationship: row.guardian_relationship, childAgreement: row.child_agreement },
    declarationItems: row.declaration_items, evidenceSha256: row.evidence_sha256.toString('hex'), items,
    requiredWithdrawn: REQUIRED_ITEMS.filter((k) => !items[k].value),
    history: events.map((e) => ({ item: e.item, value: e.value, at: e.created_at.toISOString(), byRole: e.actor_role, channel: e.channel })),
  };
}

/** Withdraws a consent item or changes an optional choice. A required consent can only be withdrawn. */
export async function changeConsentItem(
  tx: Queryable, registrationId: string,
  change: { item: ConsentItem; value: boolean; actorUserId: string; actorRole: 'customer' | 'admin'; channel: 'portal' | 'part_d_form' | 'dpo'; reason?: string | null },
): Promise<ConsentState> {
  const state = await consentState(tx, registrationId);
  if (!state) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  if ((REQUIRED_ITEMS as readonly string[]).includes(change.item) && change.value) {
    throw invalid('CONSENT_CANNOT_BE_REGIVEN', 'A withdrawn required consent cannot be given again for this order. Please place a new order.');
  }
  if (state.items[change.item].value === change.value) throw new AppError(409, 'NO_CHANGE', 'This choice is already recorded.');
  await tx.query(
    `INSERT INTO consent_choice_events (order_consent_id, item, value, actor_user_id, actor_role, channel, reason) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [state.id, change.item, change.value, change.actorUserId, change.actorRole, change.channel, change.reason ?? null],
  );
  return (await consentState(tx, registrationId))!;
}

// ---- Part C questionnaire (encrypted) ------------------------------------------------------------

export type SampleAnswers = {
  postalCode: string;
  hairTreatments4w: { answer: 'no' } | { answer: 'yes'; kinds: ('dye' | 'henna' | 'bleach' | 'keratin')[] };
  hairProducts48h: 'no' | 'yes';
};
export type LifestyleAnswers = Partial<Record<'Q1' | 'Q2' | 'Q3' | 'Q4' | 'Q5' | 'Q6' | 'Q7' | 'Q8' | 'Q9' | 'Q10', string | null>>;

// Section 1 options and section 2 (Q1–Q10) are identical in every revision.
const LIFESTYLE = V10_QUESTIONNAIRE.section2.items.filter((i): i is Extract<QItem, { kind: 'single' }> => i.kind === 'single');
const TREATMENT_KINDS = V10_QUESTIONNAIRE.section1.treatmentOptions.kinds.map((k) => k.value);

/**
 * Section 1. The home postal code is the ONLY postal code field (the residence section reuses it): five digits in
 * Saudi Arabia; elsewhere 2-12 letters/digits, or none where the country has no postal codes (the approved pack asks
 * for a 5-digit code, which a foreign address cannot always satisfy: recorded in docs/phase-9/milestone-4.md).
 */
export function normaliseSample(a: SampleAnswers, country = 'SA'): SampleAnswers {
  const raw = toAsciiDigits(a.postalCode ?? '').trim();
  const postalCode = country === 'SA' ? raw.replace(/\s/g, '') : raw.toUpperCase().replace(/\s+/g, ' ');
  // 7 Dec 2026 (owner): optional everywhere; when entered it must still be valid (5 digits in Saudi Arabia).
  if (postalCode !== '' && (country === 'SA' ? !/^\d{5}$/.test(postalCode) : !/^[A-Z0-9][A-Z0-9 -]{0,10}[A-Z0-9]$/.test(postalCode))) {
    throw invalid('VALIDATION_FAILED', country === 'SA' ? 'Enter a 5-digit postal code or leave it empty.' : 'Enter a valid postal code or leave it empty.', { fields: [{ path: 'answers.postalCode', code: 'invalid' }] });
  }
  const t = a.hairTreatments4w;
  if (t.answer === 'yes') {
    const kinds = [...new Set(t.kinds)];
    if (!kinds.length || kinds.some((k) => !TREATMENT_KINDS.includes(k))) {
      throw invalid('VALIDATION_FAILED', 'Choose which hair treatments were used.', { fields: [{ path: 'answers.hairTreatments4w.kinds', code: 'required' }] });
    }
    return { postalCode, hairTreatments4w: { answer: 'yes', kinds: kinds.sort() as never }, hairProducts48h: a.hairProducts48h };
  }
  return { postalCode, hairTreatments4w: { answer: 'no' }, hairProducts48h: a.hairProducts48h };
}

/** r2-2: current residential location of the person tested. Saudi region/city must match the directory. */
export function normaliseResidence(r: { country: string; regionId?: string | null; regionText?: string | null; cityId?: string | null; cityText?: string | null; district?: string | null }): Residence {
  const bad = (path: string, message: string) => invalid('VALIDATION_FAILED', message, { fields: [{ path: `residence.${path}`, code: 'invalid' }] });
  const clean = (v?: string | null, max = 100) => { const t = (v ?? '').normalize('NFC').trim().replace(/\s+/g, ' '); if (t.length > max) throw bad('text', 'Text is too long.'); return t || null; };
  const country = (r.country ?? '').toUpperCase();
  if (!COUNTRY_CODES.includes(country)) throw bad('country', 'Choose the country of residence.');
  const district = clean(r.district);
  if (country === 'SA') {
    const region = regionById(r.regionId ?? '');
    if (!region) throw bad('regionId', 'Choose the region.');
    if (r.cityId) {
      if (!region.cities.some((c) => c.id === r.cityId)) throw bad('cityId', 'The city does not belong to the chosen region.');
      return { country, regionId: region.id, regionText: null, cityId: r.cityId, cityText: null, district, geoVersion: GEO_VERSION };
    }
    const other = clean(r.cityText);
    if (!other || other.length < 2) throw bad('cityText', 'Choose the city or type its name.');
    return { country, regionId: region.id, regionText: null, cityId: null, cityText: other, district, geoVersion: GEO_VERSION };
  }
  const city = clean(r.cityText);
  if (!city || city.length < 2) throw bad('cityText', 'Enter the city.');
  return { country, regionId: null, regionText: clean(r.regionText), cityId: null, cityText: city, district, geoVersion: GEO_VERSION };
}

/** Display text (EN/AR) of a stored residence; district only when asked for (restricted by default). */
export function residenceText(r: Residence, withDistrict: boolean) {
  const names = (loc: 'en' | 'ar') => new Intl.DisplayNames([loc], { type: 'region' }).of(r.country) ?? r.country;
  const region = r.regionId ? regionById(r.regionId) : null;
  const city = region?.cities.find((c) => c.id === r.cityId);
  return {
    country: { code: r.country, en: names('en'), ar: names('ar') },
    region: region ? { en: region.en, ar: region.ar } : r.regionText ? { en: r.regionText, ar: r.regionText } : null,
    city: city ? { en: city.en, ar: city.ar } : r.cityText ? { en: r.cityText, ar: r.cityText } : null,
    ...(withDistrict ? { district: r.district } : {}),
  };
}

export function normaliseLifestyle(a: LifestyleAnswers): { answers: LifestyleAnswers; complete: boolean } {
  const out: LifestyleAnswers = {};
  for (const [k, v] of Object.entries(a)) {
    const q = LIFESTYLE.find((i) => i.key === k);
    if (!q) throw invalid('VALIDATION_FAILED', 'Unknown question.', { fields: [{ path: `answers.${k}`, code: 'unknown' }] });
    if (v === null || v === undefined) continue; // skipped (every lifestyle question is optional)
    if (!q.options.some((o) => o.value === v)) throw invalid('VALIDATION_FAILED', 'Choose one of the listed answers.', { fields: [{ path: `answers.${k}`, code: 'invalid' }] });
    out[k as keyof LifestyleAnswers] = v;
  }
  return { answers: out, complete: LIFESTYLE.every((q) => out[q.key as keyof LifestyleAnswers]) };
}

let derived: { src: Buffer; key: Buffer } | null = null;
/** A separate key for questionnaire answers, derived from the data key (HKDF-SHA256). */
function questionnaireKey(deps: Pick<Deps, 'config'>): Buffer {
  const src = deps.config.dataEncryptionKey;
  if (!derived || !derived.src.equals(src)) derived = { src, key: Buffer.from(hkdfSync('sha256', src, Buffer.alloc(0), 'traced/questionnaire-answers/v1', 32)) };
  return derived.key;
}
const qContext = (registrationId: string, section: string) => `questionnaire_answers:${registrationId}:${section}`;

export async function saveAnswers(
  tx: Queryable, deps: Pick<Deps, 'config'>, reg: { id: string; patientId: string; packVersionId: string },
  section: 'sample' | 'lifestyle' | 'residence', answers: SampleAnswers | LifestyleAnswers | Residence, complete: boolean,
  by: { userId: string; role: 'customer' | 'collection_staff' | 'admin' },
): Promise<void> {
  const blocks = section === 'sample' && (answers as SampleAnswers).hairProducts48h === 'yes';
  await tx.query(
    `INSERT INTO questionnaire_answers (registration_id, patient_id, pack_version_id, section, answers_enc, complete, blocks_collection, answered_by, answered_by_role)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [reg.id, reg.patientId, reg.packVersionId, section, encrypt(questionnaireKey(deps), JSON.stringify(answers), qContext(reg.id, section)), complete, blocks, by.userId, by.role],
  );
}

export type QuestionnaireView = {
  sample: { answers: SampleAnswers; complete: boolean; blocksCollection: boolean; answeredAt: string; answeredByRole: string } | null;
  lifestyle: { answers: LifestyleAnswers; complete: boolean; answeredAt: string; answeredByRole: string } | null;
  residence?: { answers: Residence; answeredAt: string; answeredByRole: string } | null;
};

export async function readAnswers(db: Queryable, deps: Pick<Deps, 'config'>, registrationId: string, sections: ('sample' | 'lifestyle' | 'residence')[]): Promise<QuestionnaireView> {
  const view: QuestionnaireView = { sample: null, lifestyle: null, ...(sections.includes('residence') ? { residence: null } : {}) };
  for (const section of sections) {
    const r = (await db.query<{ answers_enc: string; complete: boolean; blocks_collection: boolean; created_at: Date; answered_by_role: string }>(
      `SELECT answers_enc, complete, blocks_collection, created_at, answered_by_role FROM questionnaire_answers
        WHERE registration_id = $1 AND section = $2 ORDER BY id DESC LIMIT 1`, [registrationId, section])).rows[0];
    if (!r) continue;
    const answers = JSON.parse(decrypt(questionnaireKey(deps), r.answers_enc, qContext(registrationId, section)));
    if (section === 'sample') view.sample = { answers, complete: r.complete, blocksCollection: r.blocks_collection, answeredAt: r.created_at.toISOString(), answeredByRole: r.answered_by_role };
    else if (section === 'residence') view.residence = { answers, answeredAt: r.created_at.toISOString(), answeredByRole: r.answered_by_role };
    else view.lifestyle = { answers, complete: r.complete, answeredAt: r.created_at.toISOString(), answeredByRole: r.answered_by_role };
  }
  return view;
}

// ---- Order eligibility --------------------------------------------------------------------------

export type OrderChecks = {
  consentPack: boolean;
  consent: 'complete' | 'withdrawn' | 'renewal_required' | 'not_applicable';
  sampleQuestionnaire: 'complete' | 'missing' | 'not_applicable';
  hairProducts48h: boolean;
  /** Package 2C: a kit received at the branch is linked to the order (required before collection for pack orders). */
  kitLinked: boolean;
  /** Package 2C: mandatory consent valid (4/4 in force): the order may be paid. Payment itself is not built. */
  paymentEligible: boolean;
  canCollect: boolean;
  problems: ('CONSENT_WITHDRAWN' | 'CONSENT_RENEWAL_REQUIRED' | 'QUESTIONNAIRE_INCOMPLETE' | 'HAIR_PRODUCTS_48H' | 'KIT_NOT_LINKED')[];
};

/**
 * Collection eligibility from the consent pack and questionnaire. Orders placed without the pack (legacy consent
 * documents) are not affected. Uses only clear-text flags: no answers are decrypted here.
 */
export async function orderChecks(db: Queryable, registrationId: string): Promise<OrderChecks> {
  const r = (await db.query<{ oc: string | null; withdrawn: boolean; sample_complete: boolean | null; blocks: boolean | null; kit: boolean; retired: boolean | null; residence: boolean }>(
    `SELECT oc.id AS oc,
            -- The residence section is required only by a pack revision that asks for it (the r2 draft; not v1.0).
            EXISTS (SELECT 1 FROM questionnaire_answers ra WHERE ra.registration_id = reg.id AND ra.section = 'residence')
              OR NOT EXISTS (SELECT 1 FROM consent_pack_versions v WHERE v.id = oc.pack_version_id AND v.content #> '{questionnaire,residence}' IS NOT NULL) AS residence,
            -- Milestone 4: a consent signed on a retired pack revision must be renewed before payment or collection.
            (SELECT v.status = 'retired' FROM consent_pack_versions v WHERE v.id = oc.pack_version_id) AS retired,
            EXISTS (SELECT 1 FROM kit_assignments ka WHERE ka.registration_id = reg.id AND ka.released_at IS NULL) AS kit,
            EXISTS (SELECT 1 FROM consent_choice_events e WHERE e.order_consent_id = oc.id AND e.item LIKE 'C%' AND NOT e.value) AS withdrawn,
            q.complete AS sample_complete, q.blocks_collection AS blocks
       FROM registrations reg
       LEFT JOIN order_consents oc ON oc.registration_id = reg.id
       LEFT JOIN LATERAL (SELECT complete, blocks_collection FROM questionnaire_answers a WHERE a.registration_id = reg.id AND a.section = 'sample'
                          ORDER BY a.id DESC LIMIT 1) q ON true
      WHERE reg.id = $1`, [registrationId])).rows[0];
  if (!r?.oc) {
    return { consentPack: false, consent: 'not_applicable', sampleQuestionnaire: 'not_applicable', hairProducts48h: false, kitLinked: Boolean(r?.kit), paymentEligible: true, canCollect: true, problems: [] };
  }
  const problems: OrderChecks['problems'] = [];
  if (r.withdrawn) problems.push('CONSENT_WITHDRAWN');
  else if (r.retired) problems.push('CONSENT_RENEWAL_REQUIRED');
  if (!r.sample_complete || !r.residence) problems.push('QUESTIONNAIRE_INCOMPLETE');
  if (r.blocks) problems.push('HAIR_PRODUCTS_48H');
  if (!r.kit) problems.push('KIT_NOT_LINKED');
  return {
    consentPack: true, consent: r.withdrawn ? 'withdrawn' : r.retired ? 'renewal_required' : 'complete', sampleQuestionnaire: r.sample_complete && r.residence ? 'complete' : 'missing',
    hairProducts48h: Boolean(r.blocks), kitLinked: r.kit, paymentEligible: !r.withdrawn && !r.retired, canCollect: problems.length === 0, problems,
  };
}

export const CHECK_ERRORS: Record<OrderChecks['problems'][number], string> = {
  CONSENT_WITHDRAWN: 'A required consent for this order was withdrawn. The sample cannot be collected.',
  CONSENT_RENEWAL_REQUIRED: 'The consent for this order must be renewed on the current consent form before payment or collection.',
  QUESTIONNAIRE_INCOMPLETE: 'The required part of the customer questionnaire must be completed before collection.',
  HAIR_PRODUCTS_48H: 'Hair oils, sprays or other products were used in the last 48 hours. The sample cannot be taken until an authorised reassessment is recorded at collection.',
  KIT_NOT_LINKED: 'Scan and link a kit received at this branch before collecting the sample.',
};
