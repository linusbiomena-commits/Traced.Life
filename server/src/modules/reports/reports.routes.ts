import { assertLabAccess } from '../operations/lab-view.ts';
import { Hono } from 'hono';
import { z } from 'zod';
import { actorFrom, type AppContext, type AppEnv, type Deps } from '../../context.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { check, parseBody } from '../../lib/validate.ts';
import { enforceRateLimit } from '../../middleware/rate-limit.ts';
import { requirePermission } from '../../middleware/rbac.ts';
import { audit } from '../audit/audit.service.ts';
import { verifyFreshTotp } from '../auth/mfa.ts';
import {
  completeUpload, createUpload, labReportView, loadReport, putChunk, REPORT_STATUSES, reportStore, rescanReport, revokeReport, type ReportRow, displayKitId,
} from './reports.service.ts';
import { reviewStates, withdrawReviewForRevokedReport } from './review.service.ts';

const uuid = z.uuid();
const idParam = (c: AppContext) => {
  const id = c.req.param('id');
  if (!id || !uuid.safeParse(id).success) throw Errors.notFound();
  return id;
};
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const enabled = (deps: Deps) => {
  if (!deps.config.reports) throw new AppError(404, 'REPORTS_DISABLED', 'Report upload is not available.');
};

const uploadBody = z.strictObject({
  sampleRecordId: uuid, // internal record reference of the sample (not a business identifier)
  confirmKitId: z.string().trim().min(4).max(300), // K4: the scanned permanent kit label or the Kit ID typed from it
  labTestId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9-]{3,39}$/),
  reportDate: z.iso.date(),
  physicianReviewRequired: z.boolean().nullable(),
  toxicHigh: z.boolean().nullable(),
  replaceReason: z.string().trim().max(500).optional(),
  fileName: z.string().trim().min(5).max(200).regex(/^[^\\/:*?"<>|\u0000-\u001f]+$/),
  sizeBytes: z.number().int().min(100).max(25 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
});
const chunkBody = z.strictObject({ index: z.number().int().min(0).max(63), data: z.string().min(4).max(2_900_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) });

/** Laboratory operators: upload finished PDFs for received, analysed samples. Operational data only. */
export function labReportRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const upload = requirePermission(deps, 'report.upload');
  /** K1: the upload session's sample must still be routed to one of the operator's laboratories. */
  const sessionLabAccess = async (uploadId: string, userId: string) => {
    const s = (await deps.db.query<{ sample_id: string }>('SELECT sample_id FROM report_upload_sessions WHERE id = $1', [uploadId])).rows[0];
    if (!s) throw Errors.notFound();
    await assertLabAccess(deps.db, userId, { id: s.sample_id });
  };

  r.post('/reports/uploads', upload, async (c) => {
    enabled(deps);
    const body = await parseBody(c, uploadBody);
    await enforceRateLimit(deps.db, { key: `report_upload:user:${c.get('session')!.userId}`, limit: 30, windowSeconds: 3600 });
    // K1: only a sample routed to one of the operator's laboratories (others look unknown).
    await assertLabAccess(deps.db, c.get('session')!.userId, { id: body.sampleRecordId });
    return c.json(await createUpload(deps, c.get('session')!, body, actorFrom(c)), 201);
  });

  r.post('/reports/uploads/:id/chunks', upload, async (c) => {
    enabled(deps);
    const id = idParam(c);
    const body = await parseBody(c, chunkBody);
    await enforceRateLimit(deps.db, { key: `report_chunk:user:${c.get('session')!.userId}`, limit: 400, windowSeconds: 3600 });
    await sessionLabAccess(id, c.get('session')!.userId);
    return c.json(await putChunk(deps, c.get('session')!, id, body.index, body.data));
  });

  r.post('/reports/uploads/:id/complete', upload, async (c) => {
    enabled(deps);
    const id = idParam(c);
    await sessionLabAccess(id, c.get('session')!.userId); // K1: an assignment revoked during the upload is refused
    const row = await completeUpload(deps, c.get('session')!, id, actorFrom(c));
    return c.json({ report: labReportView(row) }, 201);
  });

  /** Version history of one sample's reports (metadata only; the lab never downloads files here). */
  r.get('/samples/:id/reports', upload, async (c) => {
    enabled(deps);
    const id = idParam(c);
    await assertLabAccess(deps.db, c.get('session')!.userId, { id }); // K1: own laboratory's samples only
    const { rows } = await deps.db.query<ReportRow>(
      `SELECT rf.id, rf.version, rf.status, rf.scan_status, rf.privacy_status, rf.findings, rf.lab_test_id, rf.report_date::text AS report_date,
              rf.file_name, rf.size_bytes, rf.uploaded_at, rf.flag_physician_review, rf.flag_toxic_high
         FROM report_files rf WHERE rf.sample_id = $1 ORDER BY rf.version DESC`, [id]);
    return c.json({ items: rows.map(labReportView) });
  });
  return r;
}

/** Administrator view: status and metadata only. No route here returns or opens a report file. */
function adminView(r: ReportRow & { tracking_id?: string; uploader_email?: string }) {
  return {
    ...labReportView(r), trackingId: r.tracking_id ?? null, kitId: displayKitId(r.kit_id), sha256: r.sha256,
    storedBytes: r.stored_bytes, scanEngine: r.scan_engine, scannedAt: iso(r.scanned_at), processing: r.processing, replaceReason: r.replace_reason,
    uploadedBy: r.uploader_email ?? null, statusChangedAt: iso(r.status_changed_at), revokeReason: r.revoke_reason,
  };
}
const ADMIN_SELECT = `SELECT rf.*, rf.report_date::text AS report_date, r.tracking_id, u.email AS uploader_email
  FROM report_files rf JOIN samples s ON s.id = rf.sample_id JOIN registrations r ON r.id = rf.registration_id JOIN users u ON u.id = rf.uploaded_by`;

export function adminLabReportRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const view = requirePermission(deps, 'report.view_status');

  r.get('/lab-reports', view, async (c) => {
    enabled(deps);
    const q = check(z.strictObject({ status: z.enum(REPORT_STATUSES).optional(), q: z.string().trim().max(40).optional() }), c.req.query());
    const { rows } = await deps.db.query(
      `${ADMIN_SELECT} WHERE ($1::text IS NULL OR rf.status = $1) AND ($2::text IS NULL OR rf.kit_id = upper($2) OR r.tracking_id = upper($2))
        ORDER BY rf.uploaded_at DESC LIMIT 200`, [q.status ?? null, q.q ?? null]);
    const counts = (await deps.db.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM report_files GROUP BY status')).rows;
    const states = await reviewStates(deps.db, rows.map((x) => x.id as string));
    return c.json({ items: rows.map((x) => ({ ...adminView(x), reviewState: states[x.id as string] ?? null })), counts: Object.fromEntries(counts.map((x) => [x.status, x.n])) });
  });

  r.get('/lab-reports/storage', view, async (c) => {
    enabled(deps);
    const u = await reportStore(deps).ensure().then(() => reportStore(deps).usage());
    const cfg = deps.config.reports!;
    return c.json({ storage: { ...u, quotaBytes: cfg.quotaBytes, minFreeBytes: cfg.minFreeBytes, maxReportBytes: cfg.maxBytes, scanner: cfg.clamd ? 'clamd' : 'not_configured' } });
  });

  r.get('/lab-reports/:id', view, async (c) => {
    enabled(deps);
    const id = idParam(c);
    const row = (await deps.db.query(`${ADMIN_SELECT} WHERE rf.id = $1`, [id])).rows[0];
    if (!row) throw Errors.notFound();
    const versions = (await deps.db.query(`${ADMIN_SELECT} WHERE rf.sample_id = $1 ORDER BY rf.version DESC`, [row.sample_id])).rows;
    return c.json({ report: adminView(row), versions: versions.map(adminView) });
  });

  r.post('/lab-reports/:id/rescan', requirePermission(deps, 'report.manage'), async (c) => {
    enabled(deps);
    const id = idParam(c);
    await parseBody(c, z.strictObject({}));
    await enforceRateLimit(deps.db, { key: `report_rescan:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    const row = await rescanReport(deps, id, actorFrom(c));
    return c.json({ report: row ? labReportView(row) : null });
  });

  r.post('/lab-reports/:id/revoke', requirePermission(deps, 'report.correct'), async (c) => {
    enabled(deps);
    const id = idParam(c);
    const body = await parseBody(c, z.strictObject({ reason: z.string().trim().min(10).max(500), code: z.string().trim().max(32) }));
    const s = c.get('session')!;
    if (!(await verifyFreshTotp(deps.db, deps, s.userId, body.code))) {
      await audit(deps.db, { ...actorFrom(c), action: 'report.revoke_denied', outcome: 'denied', targetType: 'report', targetId: id, metadata: { reason: 'fresh_code' } });
      throw new AppError(403, 'FRESH_CODE_REQUIRED', 'Enter a current code from your authenticator app.');
    }
    const row = await revokeReport(deps, s, id, body.reason, actorFrom(c), withdrawReviewForRevokedReport); // K2 D7: same transaction
    return c.json({ report: row ? labReportView(row) : null });
  });
  return r;
}

export { loadReport };
