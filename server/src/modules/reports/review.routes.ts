import { Hono } from 'hono';
import { z } from 'zod';
import { actorFrom, type AppContext, type AppEnv, type Deps } from '../../context.ts';
import { Errors } from '../../lib/errors.ts';
import { check, parseBody } from '../../lib/validate.ts';
import { enforceRateLimit } from '../../middleware/rate-limit.ts';
import { requireAnyPermission, requirePermission, requireVerifiedEmail } from '../../middleware/rbac.ts';
import { CHUNK_BYTES, putChunk } from './reports.service.ts';
import {
  completePersonalisedUpload, confirmPhysician, confirmQa, correctWording, englishChanges, CORRECTION_CODES, COVER_TEMPLATES, createPersonalisedUpload, customerFilePart, customerReports, partnerFilePart,
  partnerReports, physicianApprove, physicianDecide, PHYSICIAN_DECISIONS, reassignReviewer, referToPhysician, REFERRAL_REASONS, releaseEnabled, releaseReport, requireCorrection,
  previewFinal, previewSummary, REVIEW_STATES, sendFinal, reviewDetail, reviewerFilePart, reviewQueue, reviewStaff, revokeReview, startReview, updateSent,
} from './review.service.ts';

// Phase 9 Milestone 5 routes (restricted synthetic pilot; 404 unless PILOT_REPORTS + PILOT_REPORT_RELEASE).
// Every route is permission-checked here; record-level checks (own orders, assigned branches) are in the service.

const uuid = z.uuid();
const idParam = (c: AppContext, name = 'id') => {
  const id = c.req.param(name);
  if (!id || !uuid.safeParse(id).success) throw Errors.notFound();
  return id;
};
const partQuery = z.strictObject({ part: z.coerce.number().int().min(0).max(63).default(0), purpose: z.enum(['view', 'download']).default('view') });
const notes = z.string().trim().max(2000).optional();
const code = z.string().trim().max(32).optional();
/** The report the reviewer had on screen (from the preview summary); what is sent must be the same file. */
const previewSha256 = z.string().regex(/^[0-9a-f]{64}$/).optional();
const referral = z.strictObject({ physicianId: uuid.optional(), reasonCode: z.enum(REFERRAL_REASONS), notes });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const flag = z.enum(['true', 'false']).transform((v) => v === 'true').optional();
const queueQuery = z.strictObject({
  state: z.enum(REVIEW_STATES).optional(), orderId: z.string().trim().max(40).optional(), q: z.string().trim().max(80).optional(),
  physicianId: uuid.optional(), mine: flag, blocked: flag, from: isoDate, to: isoDate,
  sort: z.enum(['updated_desc', 'uploaded_asc', 'uploaded_desc']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(), pageSize: z.coerce.number().int().min(5).max(100).optional(),
});
const NO_STORE = { 'Cache-Control': 'no-store, private', Pragma: 'no-cache', 'X-Content-Type-Options': 'nosniff' };

/** LinusBio MENA reviewers, physicians and releasers (admin portal). */
export function adminReviewRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const anyReviewer = requireAnyPermission(deps, 'report.review', 'report.physician_review');

  r.get('/report-review', anyReviewer, async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const q = check(queueQuery, c.req.query());
    return c.json(await reviewQueue(deps, c.get('session')!, q));
  });

  // Active staff for referral and reassignment choices (names and emails of staff only; no patient data).
  r.get('/report-review/staff/:kind', requirePermission(deps, 'report.review'), async (c) => {
    releaseEnabled(deps);
    const kind = c.req.param('kind');
    if (kind !== 'physicians' && kind !== 'reviewers') throw Errors.notFound();
    return c.json({ items: await reviewStaff(deps, kind) }, 200, NO_STORE);
  });

  r.get('/report-review/:id', anyReviewer, async (c) => { releaseEnabled(deps); return c.json({ review: await reviewDetail(deps, c.get('session')!, idParam(c), actorFrom(c)) }); });

  r.post('/report-review/:id/start', requirePermission(deps, 'report.review'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    await parseBody(c, z.strictObject({}));
    return c.json(await startReview(deps, c.get('session')!, idParam(c), actorFrom(c)));
  });

  r.post('/report-review/:id/approve', requirePermission(deps, 'report.review'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const body = await parseBody(c, z.strictObject({ confirmKitId: z.string().trim().min(4).max(60), associationVerified: z.boolean(), privacyReviewCleared: z.boolean().optional(), notes,
      physicianId: uuid.optional(), referral: referral.optional(), code, previewSha256 }));
    await enforceRateLimit(deps.db, { key: `report_release:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    return c.json(await confirmQa(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  r.post('/report-review/:id/refer', requirePermission(deps, 'report.review'), async (c) => {
    releaseEnabled(deps);
    const body = await parseBody(c, referral);
    return c.json(await referToPhysician(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  r.post('/report-review/:id/physician-decision', requirePermission(deps, 'report.physician_review'), async (c) => {
    releaseEnabled(deps);
    const body = await parseBody(c, z.strictObject({ decision: z.enum(PHYSICIAN_DECISIONS), reviewConfirmed: z.boolean(), consultationOffer: z.boolean().optional(), notes,
      correctionCode: z.enum(CORRECTION_CODES).optional() }));
    return c.json(await physicianDecide(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  r.post('/report-review/:id/physician-accept', requirePermission(deps, 'report.review'), async (c) => {
    releaseEnabled(deps);
    const body = await parseBody(c, z.strictObject({ notes, code, previewSha256 }));
    await enforceRateLimit(deps.db, { key: `report_release:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    return c.json(await confirmPhysician(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  // The customer's report exactly as it will be sent (created in memory; nothing is stored or released).
  r.get('/report-review/:id/preview', requirePermission(deps, 'report.read_content'), async (c) => {
    releaseEnabled(deps);
    const q = check(partQuery, c.req.query());
    await enforceRateLimit(deps.db, { key: `report_read:user:${c.get('session')!.userId}`, limit: 600, windowSeconds: 3600 });
    return c.json(await previewFinal(deps, c.get('session')!, idParam(c), q.part, actorFrom(c)), 200, NO_STORE);
  });

  r.get('/report-review/:id/preview/summary', requirePermission(deps, 'report.read_content'), async (c) => {
    releaseEnabled(deps);
    await enforceRateLimit(deps.db, { key: `report_read:user:${c.get('session')!.userId}`, limit: 600, windowSeconds: 3600 });
    return c.json(await previewSummary(deps, c.get('session')!, idParam(c)), 200, NO_STORE);
  });

  r.post('/report-review/:id/send', requirePermission(deps, 'report.release'), async (c) => {
    releaseEnabled(deps);
    const body = await parseBody(c, z.strictObject({ code, previewSha256 }));
    await enforceRateLimit(deps.db, { key: `report_release:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    return c.json(await sendFinal(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  // A report the customer already has: built again with today's wording and shown in My Reports as a new version.
  r.post('/report-review/:id/update-sent', requirePermission(deps, 'report.release'), async (c) => {
    releaseEnabled(deps);
    const body = await parseBody(c, z.strictObject({ code, previewSha256: z.string().regex(/^[0-9a-f]{64}$/) }));
    await enforceRateLimit(deps.db, { key: `report_release:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    return c.json(await updateSent(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  // The reviewer's own corrections to the wording; `remember` uses them in later reports with the same sentence.
  r.post('/report-review/:id/wording', requirePermission(deps, 'report.personalise'), async (c) => {
    releaseEnabled(deps);
    if (!c.get('session')!.permissions.has('report.review')) throw Errors.forbidden();
    const body = await parseBody(c, z.strictObject({ remember: z.boolean(),
      changes: z.array(z.strictObject({ lang: z.enum(['en', 'ar']), source: z.string().min(1).max(4000), text: z.string().max(4000).nullable() })).min(1).max(100) }));
    await enforceRateLimit(deps.db, { key: `report_wording:user:${c.get('session')!.userId}`, limit: 120, windowSeconds: 3600 });
    return c.json(await correctWording(deps, c.get('session')!, idParam(c), body, actorFrom(c)), 200, NO_STORE);
  });

  r.get('/report-review/:id/english-changes', anyReviewer, async (c) => {
    releaseEnabled(deps);
    await enforceRateLimit(deps.db, { key: `report_read:user:${c.get('session')!.userId}`, limit: 600, windowSeconds: 3600 });
    return c.json(await englishChanges(deps, c.get('session')!, idParam(c), actorFrom(c)), 200, NO_STORE);
  });

  r.post('/report-review/:id/reassign', requirePermission(deps, 'report.review'), async (c) => {
    releaseEnabled(deps);
    const body = await parseBody(c, z.strictObject({ reviewerId: uuid, reason: z.string().trim().min(5).max(500) }));
    return c.json(await reassignReviewer(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  r.post('/report-review/:id/correction', anyReviewer, async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const body = await parseBody(c, z.strictObject({ reasonCode: z.enum(CORRECTION_CODES), notes }));
    return c.json(await requireCorrection(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  r.post('/report-review/:id/physician-approve', requirePermission(deps, 'report.physician_review'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const body = await parseBody(c, z.strictObject({ reviewConfirmed: z.boolean(), consultationOffer: z.boolean().optional(), notes }));
    return c.json(await physicianApprove(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  r.post('/report-review/:id/personalised', requirePermission(deps, 'report.personalise'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const body = await parseBody(c, z.strictObject({
      fileName: z.string().trim().min(5).max(200).regex(/^[^\\/:*?"<>|\u0000-\u001f]+$/),
      sizeBytes: z.number().int().min(100).max(25 * 1024 * 1024),
      sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
      coverTemplate: z.enum(COVER_TEMPLATES),
      confirmations: z.strictObject({ patientNameVerified: z.boolean(), identifiersVerified: z.boolean(), arabicSummaryHumanReviewed: z.boolean(), approvedTemplateUsed: z.boolean() }),
    }));
    await enforceRateLimit(deps.db, { key: `report_personalise:user:${c.get('session')!.userId}`, limit: 30, windowSeconds: 3600 });
    return c.json(await createPersonalisedUpload(deps, c.get('session')!, idParam(c), body, actorFrom(c)), 201);
  });

  r.post('/report-review/uploads/:id/chunks', requirePermission(deps, 'report.personalise'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const body = await parseBody(c, z.strictObject({ index: z.number().int().min(0).max(63), data: z.string().min(4).max(2_900_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) }));
    await enforceRateLimit(deps.db, { key: `report_chunk:user:${c.get('session')!.userId}`, limit: 400, windowSeconds: 3600 });
    return c.json(await putChunk(deps, c.get('session')!, idParam(c), body.index, body.data));
  });

  r.post('/report-review/uploads/:id/complete', requirePermission(deps, 'report.personalise'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    await parseBody(c, z.strictObject({}));
    return c.json(await completePersonalisedUpload(deps, c.get('session')!, idParam(c), actorFrom(c)), 201);
  });

  r.post('/report-review/:id/release', requirePermission(deps, 'report.release'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const body = await parseBody(c, z.strictObject({ code }));
    await enforceRateLimit(deps.db, { key: `report_release:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    return c.json(await releaseReport(deps, c.get('session')!, idParam(c), body.code, actorFrom(c)));
  });

  r.post('/report-review/:id/revoke', requireAnyPermission(deps, 'report.release', 'report.correct'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const body = await parseBody(c, z.strictObject({ reason: z.string().trim().min(10).max(500), code }));
    return c.json(await revokeReview(deps, c.get('session')!, idParam(c), body, actorFrom(c)));
  });

  r.get('/report-review/:id/files/laboratory', requirePermission(deps, 'report.read_content'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const q = check(partQuery, c.req.query());
    await enforceRateLimit(deps.db, { key: `report_read:user:${c.get('session')!.userId}`, limit: 600, windowSeconds: 3600 });
    return c.json(await reviewerFilePart(deps, c.get('session')!, idParam(c), 'laboratory', undefined, q.part, actorFrom(c)), 200, NO_STORE);
  });

  r.get('/report-review/:id/files/personalised/:pid', requirePermission(deps, 'report.read_content'), async (c) => {
    releaseEnabled(deps); // after authentication and authorisation (no feature disclosure to others)
    const q = check(partQuery, c.req.query());
    await enforceRateLimit(deps.db, { key: `report_read:user:${c.get('session')!.userId}`, limit: 600, windowSeconds: 3600 });
    return c.json(await reviewerFilePart(deps, c.get('session')!, idParam(c), 'personalised', idParam(c, 'pid'), q.part, actorFrom(c)), 200, NO_STORE);
  });
  return r;
}

/** Customer My Reports: own orders only (self and the dependents the account registered). */
export function meReportRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const canRead = [requireVerifiedEmail, requirePermission(deps, 'registration.read_own')] as const;
  r.get('/reports', ...canRead, async (c) => {
    releaseEnabled(deps);
    return c.json({ items: await customerReports(deps, c.get('session')!.userId), partBytes: CHUNK_BYTES }, 200, NO_STORE);
  });
  r.get('/reports/:id/file', ...canRead, async (c) => {
    releaseEnabled(deps);
    const q = check(partQuery, c.req.query());
    await enforceRateLimit(deps.db, { key: `report_read:user:${c.get('session')!.userId}`, limit: 300, windowSeconds: 3600 });
    return c.json(await customerFilePart(deps, c.get('session')!.userId, idParam(c), q.purpose, q.part, actorFrom(c)), 200, NO_STORE);
  });
  return r;
}

/** Authorised partner report viewers (assigned branches only). Ordinary collection staff have no access. */
export function staffReportRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  r.get('/reports', requirePermission(deps, 'report.partner_view'), async (c) => {
    releaseEnabled(deps);
    return c.json({ items: await partnerReports(deps, c.get('session')!.userId), canDownload: false }, 200, NO_STORE); // K1 D5
  });
  r.get('/reports/:id/file', requirePermission(deps, 'report.partner_view'), async (c) => {
    releaseEnabled(deps);
    const q = check(partQuery, c.req.query());
    await enforceRateLimit(deps.db, { key: `report_read:user:${c.get('session')!.userId}`, limit: 300, windowSeconds: 3600 });
    return c.json(await partnerFilePart(deps, c.get('session')!, idParam(c), q.purpose, q.part, actorFrom(c)), 200, NO_STORE);
  });
  return r;
}
