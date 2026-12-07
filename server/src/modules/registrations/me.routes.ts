import { Hono } from 'hono';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { actorFrom, type AppContext, type AppEnv, type Deps } from '../../context.ts';
import { enqueueEmail, kickOutbox } from '../mail/outbox.ts';
import { activeCustomerToken, qrUrl, renderQrPng, renderQrSvg } from '../qr/qr.service.ts';
import { replaceCustomerQr } from '../qr/lifecycle.ts';
import { trackingIdForFilename } from '../tracking/tracking.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { check, parseBody } from '../../lib/validate.ts';
import { enforceRateLimit, enforceRateLimits } from '../../middleware/rate-limit.ts';
import { requirePermission, requireSession, requireVerifiedEmail } from '../../middleware/rbac.ts';
import { audit } from '../audit/audit.service.ts';
import { currentConsentDocuments } from '../consents/consents.service.ts';
import {
  changeConsentItem, consentState, currentPackVersion, normaliseLifestyle, normaliseResidence, normaliseSample, orderChecks, packForForm, readAnswers, residenceText, saveAnswers,
} from '../consents/pack.ts';
import { hkdfSync } from 'node:crypto';
import { decrypt, encrypt } from '../../lib/crypto.ts';
import { withTx } from '../../db/pool.ts';
import { getOwnRegistration, listCustomerBranches, listCustomerPartners, listOwnRegistrations } from './registrations.repo.ts';
import { correctPatientForRegistration, createRegistration } from './registrations.service.ts';
import { AGE_OF_MAJORITY, isValidName, MIN_DATE_OF_BIRTH, normaliseName, normaliseSaudiMobile, riyadhToday } from './rules.ts';
import { assertCustomerRegistrationOpen } from '../settings/customer-registration.ts';

const name = (max: number) =>
  z.string().max(max * 2).transform(normaliseName).refine((v) => isValidName(v, max), { message: 'INVALID_NAME' });
const phone = z.string().max(40).transform((v, ctx) => {
  const n = normaliseSaudiMobile(v);
  if (!n) {
    ctx.addIssue({ code: 'custom', message: 'INVALID_SAUDI_MOBILE' });
    return z.NEVER;
  }
  return n;
});

export const registrationBody = z.strictObject({
  relationship: z.enum(['self', 'child', 'authorized_dependent']),
  patient: z.strictObject({
    firstName: name(100),
    lastName: name(100),
    // 'YYYY-MM-DD', or 'YYYY-MM' (birth month only) where PILOT_REGISTRATION_PHASE9 allows it (checked in the service).
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/),
    gender: z.enum(['male', 'female']),
  }),
  contact: z.strictObject({ fullName: name(200), phone: phone.nullable().optional().transform((v) => v ?? null) }),
  // 7 Dec 2026: required only for a Wareed branch collection or a home kit handed in at a Wareed branch (checked in the
  // service). A Wareed home visit or a courier-returned home kit has no customer-chosen branch (null or omitted).
  branchId: z.uuid().nullable().optional(),
  // Legacy consent documents (at least one is required by the service unless the pilot consent pack is on).
  consentDocumentIds: z.array(z.uuid()).max(10).default([]),
  // Consent pack (production: approved v1.0): every optional choice must be answered Yes or No (no preselection).
  consentPack: z.strictObject({
    packVersionId: z.uuid(),
    contentSha256: z.string().regex(/^[0-9a-f]{64}$/),
    required: z.strictObject({ C1: z.literal(true), C2: z.literal(true), C3: z.literal(true), C4: z.literal(true) }),
    optional: z.strictObject({ O1: z.boolean(), O2: z.boolean(), O3: z.boolean() }),
    declaration: z.literal(true),
    signatureName: name(200).optional(), // 7 Dec 2026: no typed name in the form; older clients may still send one
    guardian: z.strictObject({
      relationship: z.enum(['father', 'mother', 'legal_guardian']),
      childAgreement: z.enum(['yes', 'not_applicable']).nullable().optional(),
    }).nullable().optional(),
  }).optional(),
  // Package 2C: collection method (approved B2 values) and the home-kit hand-over (B13).
  collectionMethod: z.enum(['wareed_branch', 'wareed_home', 'home_kit']).optional(),
  homeKitHandover: z.enum(['wareed_dropoff', 'dhl', 'aramex']).nullable().optional(),
  // 7 Dec 2026: home location for a Wareed home visit (device pin or map link, optional directions).
  homeLocation: z.strictObject({
    latitude: z.number().min(-90).max(90).nullable().optional(), longitude: z.number().min(-180).max(180).nullable().optional(),
    accuracyM: z.number().min(0).max(100000).nullable().optional(), mapUrl: z.string().trim().max(500).nullable().optional(), directions: z.string().max(500).nullable().optional(),
  }).nullable().optional(),
  // Milestone 4 correction: the Part C questionnaire is completed in the order wizard (required with the consent pack).
  questionnaire: z.strictObject({
    sample: z.strictObject({ postalCode: z.string().max(20), hairTreatments4w: z.union([z.strictObject({ answer: z.literal('no') }), z.strictObject({ answer: z.literal('yes'), kinds: z.array(z.enum(['dye', 'henna', 'bleach', 'keratin'])).min(1).max(4) })]), hairProducts48h: z.enum(['no', 'yes']) }),
    residence: z.strictObject({ country: z.string().max(2), regionId: z.string().max(8).nullable().optional(), regionText: z.string().max(200).nullable().optional(), cityId: z.string().max(60).nullable().optional(), cityText: z.string().max(200).nullable().optional(), district: z.string().max(200).nullable().optional() }).nullable().optional(), // r2 draft only
    lifestyle: z.record(z.string().regex(/^Q(10|[1-9])$/), z.string().max(40).nullable()).nullable(),
  }).optional(),
  saveToProfile: z.boolean().default(true),
});

const profileBody = z
  .strictObject({ fullName: name(200).nullable().optional(), phone: phone.nullable().optional(), locale: z.enum(['en', 'ar']).optional() })
  .refine((b) => Object.keys(b).length > 0, { message: 'EMPTY_UPDATE' });

/** Customer area: own profile and own registrations only. */
export function meRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();

  // ---- Profile (any signed-in account) ---------------------------------------------------
  r.get('/profile', requireSession, async (c) => {
    const s = c.get('session')!;
    const { rows } = await db.query<{ full_name: string | null; phone: string | null; customer_code: string | null }>('SELECT full_name, phone, customer_code FROM users WHERE id = $1', [s.userId]);
    return c.json({ profile: {
      email: s.email, emailVerified: s.emailVerified, fullName: rows[0]?.full_name ?? null, phone: rows[0]?.phone ?? null, locale: s.locale,
      customerId: rows[0]?.customer_code ?? null, // Phase 9 (I1): permanent Customer ID
    } });
  });

  r.patch('/profile', requireSession, async (c) => {
    const s = c.get('session')!;
    const body = await parseBody(c, profileBody);
    await enforceRateLimit(db, { key: `profile:user:${s.userId}`, limit: 30, windowSeconds: 3600 });
    const sets: string[] = [];
    const params: unknown[] = [s.userId];
    const changed: string[] = [];
    for (const [field, column] of [['fullName', 'full_name'], ['phone', 'phone'], ['locale', 'locale']] as const) {
      if (body[field] !== undefined) {
        params.push(body[field]);
        sets.push(`${column} = $${params.length}`);
        changed.push(column);
      }
    }
    await db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $1`, params);
    await audit(db, { ...actorFrom(c), action: 'account.profile_updated', outcome: 'success', targetType: 'user', targetId: s.userId, fieldsAccessed: changed });
    return c.json({ status: 'updated' });
  });

  // ---- Registration (verified customers) ------------------------------------------------
  const canCreate = [requireVerifiedEmail, requirePermission(deps, 'registration.create_own')] as const;
  const canRead = [requireVerifiedEmail, requirePermission(deps, 'registration.read_own')] as const;

  r.get('/registration-form', ...canCreate, async (c) => {
    await assertCustomerRegistrationOpen(db); // Customer Registration setting (migration 0037)
    const { locale } = check(z.strictObject({ locale: z.enum(['en', 'ar']).default('en') }), c.req.query());
    const s = c.get('session')!;
    const [branches, partners, documents, profile] = await Promise.all([
      listCustomerBranches(db),
      listCustomerPartners(db),
      currentConsentDocuments(db, deps.config),
      db.query<{ full_name: string | null; phone: string | null }>('SELECT full_name, phone FROM users WHERE id = $1', [s.userId]),
    ]);
    const forLocale = deps.config.consentPack ? [] : documents.filter((d) => d.locale === locale);
    const consentPack = deps.config.consentPack ? await packForForm(db, deps.config) : null;
    if (!consentPack && forLocale.length < 4) {
      throw new AppError(503, 'CONSENT_NOT_CONFIGURED', 'Registration is not available yet. Please try again later.');
    }
    // Phase 9 pilot: the Wareed directory preview replaces the operational (synthetic [DEV]) branch list in the
    // customer UI. Directory branches stay inactive/unauthorised; the server routes orders to test branches.
    const directory = deps.config.branchDirectory
      ? (await db.query<{ id: string; name_ar: string; region: string; area_ar: string; map_url: string | null; ref: string }>(
        `SELECT b.id, b.name_ar, b.city_en AS region, b.city_ar AS area_ar, b.map_url, b.source_ref AS ref
           FROM collection_branches b JOIN partners p ON p.id = b.partner_id
          WHERE b.source_ref IS NOT NULL AND p.code = 'WAREED' ORDER BY b.sort_order, b.source_ref`)).rows
        .map((b) => ({ id: b.id, nameAr: b.name_ar, region: b.region, areaAr: b.area_ar, mapUrl: b.map_url, ref: b.ref }))
      : null;
    return c.json({
      product: { code: 'traced', sampleType: 'hair', collectionCountry: 'SA' },
      branches: directory ? [] : branches,
      // Migration 0038: Wareed is the only partner offered; it is selected automatically (the UI shows it, no choice).
      partners: directory ? [] : partners,
      ...(directory ? { branchMode: 'directory_preview', directory } : { branchMode: 'operational' }),
      consents: forLocale.map(({ id, type, version, title, body, status }) => ({ id, type, version, title, body, provisional: status !== 'approved' })),
      ...(consentPack ? { consentMode: 'pack', consentPack } : { consentMode: 'documents' }),
      profile: { email: s.email, fullName: profile.rows[0]?.full_name ?? null, phone: profile.rows[0]?.phone ?? null },
      rules: {
        today: riyadhToday(), minDateOfBirth: MIN_DATE_OF_BIRTH, ageOfMajority: AGE_OF_MAJORITY,
        // Owner decision 7 Dec 2026: the form always asks for the full date of birth (day, month, year). Month-only
        // records created earlier in the pilot stay valid. Phase 9 (pilot only) keeps the mobile number optional.
        birthPrecision: 'day',
        mobileRequired: !deps.config.registrationPhase9,
      },
    });
  });

  r.post('/registrations', ...canCreate, async (c) => {
    const s = c.get('session')!;
    const key = c.req.header('idempotency-key') ?? '';
    if (!z.uuid().safeParse(key).success) {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Missing or invalid Idempotency-Key header.');
    }
    await assertCustomerRegistrationOpen(db); // Customer Registration setting (migration 0037)
    const body = await parseBody(c, registrationBody);
    await enforceRateLimit(db, { key: `registration:user:${s.userId}`, limit: 20, windowSeconds: 3600 });
    const result = await createRegistration(deps, { userId: s.userId, email: s.email, locale: s.locale }, key, body, actorFrom(c));
    if (!result.replayed) void kickOutbox(deps); // deliver the confirmation email now (retries run in the background)
    const registration = await getOwnRegistration(db, s.userId, result.id);
    return c.json({ registration, replayed: result.replayed }, result.replayed ? 200 : 201);
  });

  // Package 2C: the people this account has registered before, to pick the right patient or dependent.
  r.get('/patients', ...canRead, async (c) => {
    const { rows } = await db.query<{ id: string; relationship: string; first_name: string; last_name: string; dob: string; gender: string; orders: number }>(
      `SELECT p.id, p.relationship, p.first_name, p.last_name, patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS dob, p.gender,
              (SELECT count(*)::int FROM registrations r WHERE r.patient_id = p.id) AS orders
         FROM patients p WHERE p.account_user_id = $1 ORDER BY (p.relationship = 'self') DESC, p.first_name, p.last_name LIMIT 50`, [c.get('session')!.userId]);
    return c.json({ items: rows.map((p) => ({ id: p.id, relationship: p.relationship, firstName: p.first_name, lastName: p.last_name, dateOfBirth: p.dob, gender: p.gender, orders: p.orders })) });
  });

  // Milestone 4 correction: reuse (confirm or correct) the residence saved with this person's latest order.
  // Read only from the caller's own records; each new order still stores its own snapshot.
  r.get('/patients/:id/last-residence', ...canRead, async (c) => {
    const id = c.req.param('id');
    if (!z.uuid().safeParse(id).success) throw Errors.notFound();
    const reg = (await db.query<{ id: string }>(
      `SELECT r.id FROM registrations r JOIN patients p ON p.id = r.patient_id
        WHERE p.id = $1 AND p.account_user_id = $2
          AND EXISTS (SELECT 1 FROM questionnaire_answers qa WHERE qa.registration_id = r.id AND qa.section = 'residence')
        ORDER BY r.created_at DESC LIMIT 1`, [id, c.get('session')!.userId])).rows[0];
    if (!reg) return c.json({ residence: null, postalCode: null });
    const a = await readAnswers(db, deps, reg.id, ['sample', 'residence']);
    const res = a.residence?.answers ?? null;
    return c.json({ residence: res ? { country: res.country, regionId: res.regionId, regionText: res.regionText, cityId: res.cityId, cityText: res.cityText, district: res.district } : null,
      postalCode: a.sample?.answers.postalCode ?? null });
  });

  r.get('/registrations', ...canRead, async (c) => {
    return c.json({ items: await listOwnRegistrations(db, c.get('session')!.userId) });
  });

  r.get('/registrations/:id', ...canRead, async (c) => {
    const id = c.req.param('id');
    if (!z.uuid().safeParse(id).success) throw Errors.notFound();
    const registration = await getOwnRegistration(db, c.get('session')!.userId, id);
    if (!registration) throw Errors.notFound(); // someone else's id looks exactly like a missing one
    return c.json({ registration });
  });

  // ---- QR codes, emails and corrections for one of the customer's own registrations -------
  /** Loads the caller's own registration (tracking ID, status, locale needs) or 404s. */
  async function ownRegistration(c: AppContext) {
    const id = c.req.param('id') ?? '';
    if (!z.uuid().safeParse(id).success) throw Errors.notFound();
    const { rows } = await db.query<{ id: string; tracking_id: string | null; status: string }>(
      'SELECT id, tracking_id, status FROM registrations WHERE id = $1 AND account_user_id = $2',
      [id, c.get('session')!.userId],
    );
    if (!rows[0]) throw Errors.notFound(); // someone else's registration looks exactly like a missing one
    return rows[0];
  }

  async function qrImage(c: AppContext, format: 'png' | 'svg') {
    const reg = await ownRegistration(c);
    if (!reg.tracking_id || (reg.status !== 'awaiting_sample_collection' && reg.status !== 'registration_completed')) throw Errors.notFound();
    const token = await activeCustomerToken(db, deps, reg.id);
    if (!token) throw Errors.notFound();
    const url = qrUrl(deps.config.appOrigin, c.get('session')!.locale, token);
    const download = c.req.query('download') === '1';
    const filename = `TRACED-${trackingIdForFilename(reg.tracking_id)}.${format}`;
    c.header('Cache-Control', 'no-store, private');
    c.header('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${filename}"`);
    c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    if (format === 'png') {
      c.header('Content-Type', 'image/png');
      return c.body(new Uint8Array(await renderQrPng(url)));
    }
    c.header('Content-Type', 'image/svg+xml; charset=utf-8');
    return c.body(await renderQrSvg(url));
  }

  r.get('/registrations/:id/qr.png', ...canRead, (c) => qrImage(c, 'png'));
  r.get('/registrations/:id/qr.svg', ...canRead, (c) => qrImage(c, 'svg'));

  r.post('/registrations/:id/resend-email', ...canRead, async (c) => {
    const s = c.get('session')!;
    const reg = await ownRegistration(c);
    if (!reg.tracking_id || (reg.status !== 'awaiting_sample_collection' && reg.status !== 'registration_completed')) throw new AppError(409, 'QR_NOT_AVAILABLE', 'There is no active QR code for this registration.');
    // Never e-mail a QR that was used, replaced or revoked.
    if (!(await activeCustomerToken(db, deps, reg.id))) throw new AppError(409, 'QR_NOT_AVAILABLE', 'There is no active QR code for this registration.');
    await enforceRateLimits(db, [
      { key: `qr_resend:registration:${reg.id}`, limit: 3, windowSeconds: 3600 },
      { key: `qr_resend:user:${s.userId}`, limit: 10, windowSeconds: 86_400 },
    ]);
    await enqueueEmail(db, deps, {
      kind: 'registration_qr_resend', locale: s.locale, to: s.email, userId: s.userId, registrationId: reg.id,
      dedupeKey: `registration_qr_resend:${reg.id}:${randomUUID()}`,
    });
    await audit(db, { ...actorFrom(c), action: 'registration.email_resent', outcome: 'success', targetType: 'registration', targetId: reg.id });
    void kickOutbox(deps);
    return c.json({ status: 'email_queued' }, 202);
  });

  r.post('/registrations/:id/qr/regenerate', ...canRead, async (c) => {
    const s = c.get('session')!;
    const reg = await ownRegistration(c);
    await enforceRateLimit(db, { key: `qr_regenerate:registration:${reg.id}`, limit: 3, windowSeconds: 86_400 });
    await replaceCustomerQr(deps, { registrationId: reg.id, reason: 'customer_requested', regenerate: true, notify: true, meta: actorFrom(c) });
    void kickOutbox(deps);
    return c.json({ registration: await getOwnRegistration(db, s.userId, reg.id) });
  });

  r.patch('/registrations/:id/patient', ...canRead, async (c) => {
    const s = c.get('session')!;
    const reg = await ownRegistration(c);
    const body = await parseBody(c, z.strictObject({ patient: registrationBody.shape.patient, reason: z.string().trim().max(500).optional() }));
    await enforceRateLimit(db, { key: `patient_correct:user:${s.userId}`, limit: 20, windowSeconds: 3600 });
    const changed = await correctPatientForRegistration(deps, s.userId, reg.id, body.patient, body.reason ?? null, actorFrom(c));
    return c.json({ changed: changed ?? [], registration: await getOwnRegistration(db, s.userId, reg.id) });
  });

  // ---- Phase 9 Milestone 2: consent pack + questionnaire of one of the customer's own orders ----------
  async function ownPackOrder(c: AppContext) {
    const reg = await ownRegistration(c);
    const row = (await db.query<{ patient_id: string; pack_version_id: string | null }>(
      'SELECT r.patient_id, oc.pack_version_id FROM registrations r LEFT JOIN order_consents oc ON oc.registration_id = r.id WHERE r.id = $1', [reg.id])).rows[0]!;
    if (!row.pack_version_id) throw new AppError(404, 'CONSENT_PACK_NOT_USED', 'This order was placed with the earlier consent form.');
    return { ...reg, patientId: row.patient_id, packVersionId: row.pack_version_id };
  }

  // The pack text for the customer's consent and questionnaire screens.
  r.get('/consent-pack', ...canRead, async (c) => {
    if (!deps.config.consentPack) throw Errors.notFound();
    return c.json({ consentPack: await packForForm(db, deps.config) });
  });

  r.get('/registrations/:id/consent', ...canRead, async (c) => {
    const reg = await ownPackOrder(c);
    const [consent, checks] = await Promise.all([consentState(db, reg.id), orderChecks(db, reg.id)]);
    return c.json({ consent, checks });
  });

  const choiceBody = z.strictObject({
    item: z.enum(['C1', 'C2', 'C3', 'C4', 'O1', 'O2', 'O3']),
    value: z.boolean(),
    confirm: z.literal(true).optional(),
  });
  r.post('/registrations/:id/consent/changes', ...canRead, async (c) => {
    const s = c.get('session')!;
    const reg = await ownPackOrder(c);
    const body = await parseBody(c, choiceBody);
    if (body.item.startsWith('C') && !body.confirm) throw new AppError(422, 'CONFIRMATION_REQUIRED', 'Confirm that you want to withdraw this required consent.');
    await enforceRateLimit(db, { key: `consent_change:user:${s.userId}`, limit: 30, windowSeconds: 3600 });
    const consent = await withTx(db, async (tx) => {
      await tx.query('SELECT 1 FROM registrations WHERE id = $1 FOR UPDATE', [reg.id]);
      const next = await changeConsentItem(tx, reg.id, { item: body.item, value: body.value, actorUserId: s.userId, actorRole: 'customer', channel: 'portal' });
      await audit(tx, {
        ...actorFrom(c), action: body.item.startsWith('C') ? 'consent.withdrawn' : 'consent.choice_changed', outcome: 'success',
        targetType: 'registration', targetId: reg.id, metadata: { item: body.item, value: body.value, channel: 'portal', packVersion: next.packVersion },
      });
      return next;
    });
    return c.json({ consent, checks: await orderChecks(db, reg.id) });
  });

  r.get('/registrations/:id/questionnaire', ...canRead, async (c) => {
    const reg = await ownPackOrder(c);
    const answers = await readAnswers(db, deps, reg.id, ['sample', 'lifestyle', 'residence']);
    await audit(db, { ...actorFrom(c), action: 'questionnaire.viewed', outcome: 'success', targetType: 'registration', targetId: reg.id, fieldsAccessed: ['questionnaire.sample', 'questionnaire.lifestyle', 'questionnaire.residence'] });
    return c.json({ answers, checks: await orderChecks(db, reg.id), editable: reg.status === 'awaiting_sample_collection' || reg.status === 'registration_completed' });
  });

  const treatments = z.union([
    z.strictObject({ answer: z.literal('no') }),
    z.strictObject({ answer: z.literal('yes'), kinds: z.array(z.enum(['dye', 'henna', 'bleach', 'keratin'])).min(1).max(4) }),
  ]);
  const answersBody = z.discriminatedUnion('section', [
    z.strictObject({ section: z.literal('sample'), answers: z.strictObject({ postalCode: z.string().max(20), hairTreatments4w: treatments, hairProducts48h: z.enum(['no', 'yes']) }) }),
    z.strictObject({ section: z.literal('lifestyle'), answers: z.record(z.string().regex(/^Q(10|[1-9])$/), z.string().max(40).nullable()) }),
    z.strictObject({ section: z.literal('residence'), answers: z.strictObject({ country: z.string().max(2), regionId: z.string().max(8).nullable().optional(), regionText: z.string().max(200).nullable().optional(), cityId: z.string().max(60).nullable().optional(), cityText: z.string().max(200).nullable().optional(), district: z.string().max(200).nullable().optional() }) }),
  ]);
  r.put('/registrations/:id/questionnaire', ...canRead, async (c) => {
    const s = c.get('session')!;
    const reg = await ownPackOrder(c);
    const body = await parseBody(c, answersBody);
    if (reg.status !== 'awaiting_sample_collection' && reg.status !== 'registration_completed') {
      throw new AppError(409, 'QUESTIONNAIRE_LOCKED', 'Answers can no longer be changed after the sample was collected.');
    }
    await enforceRateLimit(db, { key: `questionnaire:user:${s.userId}`, limit: 60, windowSeconds: 3600 });
    await currentPackVersion(db, deps.config); // the pack text must still be the stored one
    if (body.section === 'residence') {
      // Only an order signed on a revision with a residence section (the r2 draft) has one; v1.0 has none.
      const asks = (await db.query<{ asks: boolean }>(`SELECT content #> '{questionnaire,residence}' IS NOT NULL AS asks FROM consent_pack_versions WHERE id = $1`, [reg.packVersionId])).rows[0]?.asks;
      if (!asks) throw new AppError(422, 'VALIDATION_FAILED', 'This consent form has no residence section.', { fields: [{ path: 'section', code: 'invalid' }] });
    }
    // The postal code (section 1) is validated for the order's residence country (one postal code field).
    const country = (await readAnswers(db, deps, reg.id, ['residence'])).residence?.answers.country ?? 'SA';
    const [answers, complete] = body.section === 'sample'
      ? [normaliseSample(body.answers, country), true] as const
      : body.section === 'residence' ? [normaliseResidence(body.answers), true] as const
      : (() => { const l = normaliseLifestyle(body.answers); return [l.answers, l.complete] as const; })();
    await withTx(db, async (tx) => {
      await tx.query('SELECT 1 FROM registrations WHERE id = $1 FOR UPDATE', [reg.id]);
      await saveAnswers(tx, deps, reg, body.section, answers, complete, { userId: s.userId, role: 'customer' });
      await audit(tx, {
        ...actorFrom(c), action: 'questionnaire.answered', outcome: 'success', targetType: 'registration', targetId: reg.id,
        metadata: { section: body.section, complete }, fieldsAccessed: [`questionnaire.${body.section}`],
      });
    });
    return c.json({ answers: await readAnswers(db, deps, reg.id, ['sample', 'lifestyle', 'residence']), checks: await orderChecks(db, reg.id) });
  });

  // Milestone 4 correction: an unfinished order survives a refresh as an encrypted server-side draft (never URLs or browser storage).
  const draftKey = () => Buffer.from(hkdfSync('sha256', deps.config.dataEncryptionKey, Buffer.alloc(0), 'traced/order-draft/v1', 32));
  r.get('/order-draft', ...canCreate, async (c) => {
    const s = c.get('session')!;
    const row = (await db.query<{ data_enc: string; updated_at: Date }>('SELECT data_enc, updated_at FROM order_drafts WHERE user_id = $1', [s.userId])).rows[0];
    return c.json({ draft: row ? { data: JSON.parse(decrypt(draftKey(), row.data_enc, `order_draft:${s.userId}`)), updatedAt: row.updated_at.toISOString() } : null });
  });
  r.put('/order-draft', ...canCreate, async (c) => {
    const s = c.get('session')!;
    const body = await parseBody(c, z.strictObject({ data: z.record(z.string(), z.unknown()) }));
    const json = JSON.stringify(body.data);
    if (json.length > 100_000) throw new AppError(413, 'DRAFT_TOO_LARGE', 'The draft is too large.');
    await enforceRateLimit(db, { key: `order_draft:user:${s.userId}`, limit: 300, windowSeconds: 3600 });
    await db.query(`INSERT INTO order_drafts (user_id, data_enc) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET data_enc = EXCLUDED.data_enc, updated_at = now()`,
      [s.userId, encrypt(draftKey(), json, `order_draft:${s.userId}`)]);
    return c.json({ saved: true });
  });
  r.delete('/order-draft', ...canCreate, async (c) => {
    await db.query('DELETE FROM order_drafts WHERE user_id = $1', [c.get('session')!.userId]);
    return c.json({ deleted: true });
  });

  return r;
}
