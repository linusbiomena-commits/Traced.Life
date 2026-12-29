import { resolveKit } from '../identifiers/kits.ts';
import { randomUUID } from 'node:crypto';
import { AppError, Errors } from '../../lib/errors.ts';
import { log } from '../../lib/logger.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import type { Deps, SessionInfo } from '../../context.ts';
import { audit } from '../audit/audit.service.ts';
import { buildLink } from '../auth/links.ts';
import { enqueueEmail, kickOutbox } from '../mail/outbox.ts';
import { riyadhToday } from '../registrations/rules.ts';
import { scanWithClamd } from './clamav.ts';
import { IDENTITY_FINDINGS, inspectPdf, REVIEW_FINDINGS, type Identifiers } from './inspect.ts';
import { ReportStore, sha256Hex } from './storage.ts';
import { ReportStorageError, ociObjectBackend } from './object-store.ts';

// Phase 9 Package 1 (B1-B14 approval, 29 Nov 2026): laboratory PDF upload into encrypted pilot storage.
// The laboratory uploads a finished PDF; nothing here reads results, interprets or generates reports.
// No report content leaves this server (no external AI or document service).

type AuditMeta = { actorUserId: string | null; actorRole: string | null; ip: string | null; userAgent: string | null; requestId: string };

/** 2 MiB of file per chunk: about 2.8 MB of base64 JSON per request, well under Vercel's request body limits. */
export const CHUNK_BYTES = 2 * 1024 * 1024;
export const CHUNK_BODY_LIMIT = 3_000_000;
const SESSION_TTL_MIN = 30;
const UPLOADABLE = ['analysis_completed', 'report_available'];
export const REPORT_STATUSES = ['quarantined', 'pending_review', 'validated', 'superseded', 'revoked'] as const;

const stores = new Map<string, ReportStore>();
const testStores = new WeakMap<object, ReportStore>();
export function reportStore(deps: Deps): ReportStore {
  const cfg = deps.config.reports;
  if (!cfg) throw new AppError(404, 'REPORTS_DISABLED', 'Report upload is not available.');
  if (deps.reportObjects) { // tests: one store per injected backend
    let t = testStores.get(deps.reportObjects);
    if (!t) { t = new ReportStore(cfg.dir, deps.config.dataEncryptionKey, deps.reportObjects); testStores.set(deps.reportObjects, t); }
    return t;
  }
  const id = `${cfg.dir}|${cfg.objectStorage ? `${cfg.objectStorage.region}/${cfg.objectStorage.namespace}/${cfg.objectStorage.bucket}` : 'local'}`;
  let s = stores.get(id);
  if (!s) {
    s = new ReportStore(cfg.dir, deps.config.dataEncryptionKey, cfg.objectStorage ? ociObjectBackend(cfg.objectStorage) : undefined);
    stores.set(id, s);
  }
  return s;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const day = (d: Date | string | null) => (d == null ? null : typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

export type ReportRow = {
  id: string; sample_id: string; registration_id: string; kit_id: string; version: number; status: string; lab_test_id: string; report_date: string;
  flag_physician_review: boolean | null; flag_toxic_high: boolean | null; file_name: string; size_bytes: number; sha256: string;
  storage_driver: string; storage_key: string; stored_bytes: number; scan_status: string; scan_engine: string | null; scanned_at: Date | null;
  privacy_status: string; findings: string[]; processing: Record<string, unknown>; replace_reason: string | null; uploaded_by: string;
  uploaded_at: Date; status_changed_at: Date; revoked_by: string | null; revoke_reason: string | null;
};
/**
 * Five business identifiers only (D10 final, 1 Dec 2026): a report file's frozen `kit_id` is shown only when it is a
 * permanent Kit ID. Reports uploaded before the permanent-kit era carry an old sample code; that historical value stays
 * in the database as evidence but is never displayed as an identifier.
 */
export const displayKitId = (v: string | null | undefined) => (v && /^TRC-SA-\d{5,}$/.test(v) ? v : null);
const REPORT_COLS = `rf.id, rf.sample_id, rf.registration_id, rf.kit_id, rf.version, rf.status, rf.lab_test_id, rf.report_date::text AS report_date,
  rf.flag_physician_review, rf.flag_toxic_high, rf.file_name, rf.size_bytes, rf.sha256, rf.storage_driver, rf.storage_key, rf.stored_bytes,
  rf.scan_status, rf.scan_engine, rf.scanned_at, rf.privacy_status, rf.findings, rf.processing, rf.replace_reason, rf.uploaded_by,
  rf.uploaded_at, rf.status_changed_at, rf.revoked_by, rf.revoke_reason`;

/** What the laboratory sees about its uploads: operational status only. */
export function labReportView(r: ReportRow) {
  return {
    id: r.id, version: r.version, status: r.status, scanStatus: r.scan_status, privacyStatus: r.privacy_status, reasonCodes: r.findings,
    labTestId: r.lab_test_id, reportDate: day(r.report_date), fileName: r.file_name, sizeBytes: r.size_bytes, uploadedAt: iso(r.uploaded_at),
    physicianReviewRequired: r.flag_physician_review, toxicHigh: r.flag_toxic_high,
  };
}
export const LAB_REPORT_KEYS = ['fileName', 'id', 'labTestId', 'physicianReviewRequired', 'privacyStatus', 'reasonCodes', 'reportDate', 'scanStatus', 'sizeBytes', 'status', 'toxicHigh', 'uploadedAt', 'version'];

/** Latest version for the lab sample view (null when nothing was uploaded). */
export async function latestReportSummary(db: Queryable, sampleId: string) {
  const { rows } = await db.query<{ version: number; status: string; uploaded_at: Date }>(
    'SELECT version, status, uploaded_at FROM report_files WHERE sample_id = $1 ORDER BY version DESC LIMIT 1', [sampleId]);
  const r = rows[0];
  return r ? { version: r.version, status: r.status, uploadedAt: iso(r.uploaded_at) } : null;
}

async function storageGuard(deps: Deps, store: ReportStore, incoming: number, meta: AuditMeta) {
  const cfg = deps.config.reports!;
  await store.ensure();
  const u = await store.usage();
  // Room for the encrypted chunks and the encrypted file at the same time.
  const needed = incoming * 2 + 1024 * 1024;
  if (u.usedBytes + needed > cfg.quotaBytes || u.freeBytes - needed < cfg.minFreeBytes) {
    log.warn('report storage refused', { usedBytes: u.usedBytes, freeBytes: u.freeBytes, needed });
    await audit(deps.db, { ...meta, action: 'report.storage_refused', outcome: 'failure', metadata: { usedBytes: u.usedBytes, freeBytes: u.freeBytes, needed } });
    throw new AppError(507, 'REPORT_STORAGE_FULL', 'Report storage is full. Ask an administrator to free space before uploading.');
  }
}

async function expireSessions(deps: Deps, store: ReportStore) {
  const { rows } = await deps.db.query<{ id: string }>(
    `UPDATE report_upload_sessions SET status = 'expired' WHERE status = 'open' AND expires_at < now() RETURNING id`);
  for (const r of rows) await store.dropSession(r.id);
  await store.sweepTmp(2 * 3600 * 1000);
}

type SampleForUpload = { id: string; registration_id: string; kit_code: string | null; status: string; collected_day: string };
async function sampleForUpload(db: Queryable, sampleId: string): Promise<SampleForUpload> {
  const { rows } = await db.query<SampleForUpload>(
    `SELECT s.id, s.registration_id, k.kit_code, s.status, (s.collected_at AT TIME ZONE 'Asia/Riyadh')::date::text AS collected_day
       FROM samples s LEFT JOIN kits k ON k.id = s.kit_ref WHERE s.id = $1`, [sampleId]);
  if (!rows[0]) throw Errors.notFound();
  // D10 (final, 1 Dec 2026): a report is always associated with the sample's permanent Kit ID. A historical sample
  // without one is quarantined (migration 0024) and cannot receive reports.
  if (!rows[0].kit_code) throw new AppError(409, 'LEGACY_SAMPLE_QUARANTINED', 'This historical sample has no permanent Kit ID and is quarantined. Contact LinusBio MENA.');
  return rows[0];
}

export type UploadInput = {
  sampleRecordId: string; confirmKitId: string; labTestId: string; reportDate: string; physicianReviewRequired: boolean | null; toxicHigh: boolean | null;
  replaceReason?: string; fileName: string; sizeBytes: number; sha256: string;
};

export async function createUpload(deps: Deps, actor: SessionInfo, input: UploadInput, meta: AuditMeta) {
  const cfg = deps.config.reports;
  if (!cfg) throw new AppError(404, 'REPORTS_DISABLED', 'Report upload is not available.');
  const store = reportStore(deps);
  await expireSessions(deps, store);
  const s = await sampleForUpload(deps.db, input.sampleRecordId);
  if (!UPLOADABLE.includes(s.status)) {
    throw new AppError(409, 'REPORT_NOT_ALLOWED', 'A report can be uploaded only after the analysis is marked complete.', { currentStatus: s.status });
  }
  // K4 + D10: the operator confirms the PHYSICAL permanent kit: its scanned QR (resolved here to its Kit ID) or the Kit ID
  // typed from the label. Only this sample's own Kit ID matches; nothing else (no sample ID) is accepted.
  const scannedKit = /k[12]_/.test(input.confirmKitId) ? await resolveKit(deps.db, deps, input.confirmKitId) : null;
  const typed = scannedKit ? scannedKit.kit_code : input.confirmKitId.trim().toUpperCase();
  if (!scannedKit && deps.config.pilotKitSeqMax != null && s.kit_code && Number(s.kit_code.slice('TRC-SA-'.length)) <= deps.config.pilotKitSeqMax) {
    throw new AppError(409, 'KIT_QR_SCAN_REQUIRED', 'This Kit ID number was also used in the closed TRACED pilot. Confirm the kit by scanning its QR code.');
  }
  if (typed !== s.kit_code) {
    await audit(deps.db, { ...meta, action: 'report.kit_mismatch', outcome: 'failure', targetType: 'sample', targetId: s.id });
    throw new AppError(422, 'KIT_ID_MISMATCH', 'The Kit ID you typed does not match this sample.');
  }
  const lis = (await deps.db.query<{ lis_id: string }>('SELECT lis_id FROM lab_accessions WHERE sample_id = $1 AND superseded_at IS NULL ORDER BY id DESC LIMIT 1', [s.id])).rows[0];
  if (lis && lis.lis_id.toUpperCase() !== input.labTestId.trim().toUpperCase()) {
    throw new AppError(422, 'LIS_ID_MISMATCH', 'The laboratory test ID must match the laboratory ID recorded for this sample.');
  }
  if (input.reportDate > riyadhToday() || input.reportDate < s.collected_day) {
    throw new AppError(422, 'REPORT_DATE_INVALID', 'The report date must be between the collection date and today.');
  }
  if (input.sizeBytes > cfg.maxBytes) throw new AppError(413, 'REPORT_TOO_LARGE', `The PDF is larger than ${Math.round(cfg.maxBytes / 1048576)} MB.`);
  if (!/\.pdf$/i.test(input.fileName)) throw new AppError(422, 'REPORT_NOT_PDF', 'Only PDF files can be uploaded.');
  const existing = (await deps.db.query<{ n: number }>('SELECT count(*)::int AS n FROM report_files WHERE sample_id = $1', [s.id])).rows[0]!.n;
  if (existing > 0 && !input.replaceReason?.trim()) {
    throw new AppError(422, 'REPLACE_REASON_REQUIRED', 'This sample already has a report. Give a reason for the new version.');
  }
  await storageGuard(deps, store, input.sizeBytes, meta);
  const chunkCount = Math.ceil(input.sizeBytes / CHUNK_BYTES);
  const { rows } = await deps.db.query<{ id: string; expires_at: Date }>(
    `INSERT INTO report_upload_sessions (sample_id, uploaded_by, lab_test_id, report_date, flag_physician_review, flag_toxic_high, replace_reason,
       file_name, size_bytes, sha256, chunk_bytes, chunk_count, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now() + make_interval(mins => $13)) RETURNING id, expires_at`,
    [s.id, actor.userId, input.labTestId.toUpperCase(), input.reportDate, input.physicianReviewRequired, input.toxicHigh, input.replaceReason?.trim() || null,
      input.fileName.slice(0, 200), input.sizeBytes, input.sha256.toLowerCase(), CHUNK_BYTES, chunkCount, SESSION_TTL_MIN]);
  await audit(deps.db, { ...meta, action: 'report.upload_started', outcome: 'success', targetType: 'sample', targetId: s.id, metadata: { uploadId: rows[0]!.id, sizeBytes: input.sizeBytes, chunkCount } });
  return { uploadId: rows[0]!.id, chunkBytes: CHUNK_BYTES, chunkCount, expiresAt: iso(rows[0]!.expires_at) };
}

type SessionRow = {
  id: string; sample_id: string; uploaded_by: string; lab_test_id: string; report_date: string; flag_physician_review: boolean | null; flag_toxic_high: boolean | null;
  replace_reason: string | null; file_name: string; size_bytes: number; sha256: string; chunk_bytes: number; chunk_count: number; received: number[];
  status: string; expired: boolean;
};
const SESSION_SELECT = `SELECT id, sample_id, uploaded_by, lab_test_id, report_date::text AS report_date, flag_physician_review, flag_toxic_high, replace_reason,
  file_name, size_bytes, sha256, chunk_bytes, chunk_count, received, status, expires_at < now() AS expired FROM report_upload_sessions WHERE id = $1`;

function openSession(row: SessionRow | undefined, actor: SessionInfo): SessionRow {
  // Another operator's upload looks like an unknown one.
  if (!row || row.uploaded_by !== actor.userId) throw Errors.notFound();
  if (row.status !== 'open' || row.expired) throw new AppError(409, 'UPLOAD_CLOSED', 'This upload has expired or finished. Start the upload again.');
  return row;
}

export async function putChunk(deps: Deps, actor: SessionInfo, uploadId: string, index: number, data: string) {
  const store = reportStore(deps);
  const sess = openSession((await deps.db.query<SessionRow>(SESSION_SELECT, [uploadId])).rows[0], actor);
  if (index >= sess.chunk_count) throw new AppError(422, 'CHUNK_INVALID', 'Unexpected part of the file.');
  const buf = Buffer.from(data, 'base64');
  const expected = index === sess.chunk_count - 1 ? sess.size_bytes - sess.chunk_bytes * (sess.chunk_count - 1) : sess.chunk_bytes;
  if (buf.length !== expected) throw new AppError(422, 'CHUNK_INVALID', 'A part of the file arrived damaged. Try again.');
  await store.putChunk(uploadId, index, buf);
  const { rows } = await deps.db.query<{ received: number[] }>(
    `UPDATE report_upload_sessions SET received = ARRAY(SELECT DISTINCT x FROM unnest(array_append(received, $2::int)) AS x ORDER BY x)
      WHERE id = $1 AND status = 'open' RETURNING received`, [uploadId, index]);
  return { received: rows[0]?.received.length ?? 0, chunkCount: sess.chunk_count };
}

async function identifiersFor(db: Queryable, registrationId: string): Promise<Identifiers> {
  const { rows } = await db.query<{ first_name: string; last_name: string; dob: string | null; contact_full_name: string; contact_email: string; contact_phone: string | null; account_email: string; account_name: string | null }>(
    `SELECT p.first_name, p.last_name, p.date_of_birth::text AS dob, r.contact_full_name, r.contact_email, r.contact_phone, u.email AS account_email, u.full_name AS account_name
       FROM registrations r JOIN patients p ON p.id = r.patient_id JOIN users u ON u.id = r.account_user_id WHERE r.id = $1`, [registrationId]);
  const x = rows[0]!;
  return {
    names: [[x.first_name, x.last_name]],
    fullNames: [x.contact_full_name, x.account_name].filter((v): v is string => Boolean(v)),
    emails: [x.contact_email, x.account_email],
    phones: x.contact_phone ? [x.contact_phone] : [],
    dates: x.dob ? [x.dob] : [],
  };
}

function decideStatus(scan: 'clean' | 'pending', privacy: 'passed' | 'review' | 'identity_found') {
  if (privacy === 'identity_found' || scan === 'pending') return 'quarantined';
  return privacy === 'review' ? 'pending_review' : 'validated';
}

/** Tells every active report reviewer that a laboratory report is ready for QA (generic text and a link; no report data). */
async function notifyReviewers(db: Queryable, deps: Deps, reportId: string, status: string) {
  if (!deps.config.reportRelease || !['validated', 'pending_review'].includes(status)) return; // quarantined: nothing to review yet
  const { rows } = await db.query<{ id: string; email: string; locale: 'en' | 'ar' }>(
    `SELECT u.id, u.email, u.locale FROM users u JOIN user_roles ur ON ur.user_id = u.id WHERE ur.role_key = 'report_reviewer' AND u.status = 'active'`);
  for (const u of rows) {
    await enqueueEmail(db, deps, { kind: 'review_task', locale: u.locale, to: u.email, userId: u.id, dedupeKey: `review_task:arrived:${reportId}:${u.id}`,
      data: { link: buildLink(deps.config.appOrigin, 'reportReview', u.locale) } });
  }
}

/** Assembles, verifies, inspects, scans and stores one upload. Refused files are never stored. */
export async function completeUpload(deps: Deps, actor: SessionInfo, uploadId: string, meta: AuditMeta) {
  const store = reportStore(deps);
  const started = Date.now();
  // Claim the session so a double "complete" cannot process it twice.
  const claimed = await deps.db.query<SessionRow>(
    `UPDATE report_upload_sessions SET status = 'completed' WHERE id = $1 AND uploaded_by = $2 AND status = 'open' AND expires_at >= now() AND purpose = 'laboratory'
     RETURNING id, sample_id, uploaded_by, lab_test_id, report_date::text AS report_date, flag_physician_review, flag_toxic_high, replace_reason,
       file_name, size_bytes, sha256, chunk_bytes, chunk_count, received, status, false AS expired`, [uploadId, actor.userId]);
  const sess = claimed.rows[0];
  if (!sess) openSession((await deps.db.query<SessionRow>(SESSION_SELECT, [uploadId])).rows[0], actor); // throws the right error
  if (!sess) throw new AppError(409, 'UPLOAD_CLOSED', 'This upload has expired or finished. Start the upload again.');

  const fail = async (status: ConstructorParameters<typeof AppError>[0], code: string, message: string, details: Record<string, unknown> = {}) => {
    await deps.db.query(`UPDATE report_upload_sessions SET status = 'failed', failure_code = $2 WHERE id = $1`, [uploadId, code]);
    await store.dropSession(uploadId);
    await audit(deps.db, { ...meta, action: 'report.rejected', outcome: 'failure', targetType: 'sample', targetId: sess.sample_id, metadata: { uploadId, code, ...details } });
    return new AppError(status, code, message, Object.keys(details).length ? details : undefined);
  };

  if (sess.received.length !== sess.chunk_count) throw await fail(422, 'UPLOAD_INCOMPLETE', 'Some parts of the file are missing. Start the upload again.');
  const pdf = await store.readChunks(uploadId, sess.chunk_count);
  await store.dropSession(uploadId); // temporary parts are removed as soon as they are read
  if (pdf.length !== sess.size_bytes || sha256Hex(pdf) !== sess.sha256) throw await fail(422, 'CHECKSUM_MISMATCH', 'The file changed during the upload. Start the upload again.');

  const sample = await sampleForUpload(deps.db, sess.sample_id);
  const inspection = await inspectPdf(pdf, await identifiersFor(deps.db, sample.registration_id), { extraTexts: [sess.file_name] });
  if (!inspection.ok) {
    throw await fail(422, 'PDF_REJECTED', 'This file can’t be accepted. Upload a standard, unprotected PDF without scripts, attachments or forms.', { reasons: inspection.rejects });
  }
  const scan = await scanWithClamd(deps.config.reports!.clamd, pdf);
  if (scan.status === 'infected') {
    throw await fail(422, 'REPORT_INFECTED', 'The virus scan found a threat in this file. It was not stored.', { signature: scan.signature });
  }
  const findings = inspection.findings.filter((f) => IDENTITY_FINDINGS.has(f) || REVIEW_FINDINGS.has(f)).sort();
  const privacy = findings.some((f) => IDENTITY_FINDINGS.has(f)) ? 'identity_found' : findings.length ? 'review' : 'passed';
  const scanStatus = scan.status === 'clean' ? 'clean' : 'pending';
  const status = decideStatus(scanStatus, privacy);
  const processing = {
    inspectMs: inspection.ms, scanMs: scan.ms, pages: inspection.pages, textChars: inspection.textChars, imagePages: inspection.imagePages,
    scannedPages: inspection.scannedPages, ...(scan.status === 'unavailable' ? { scanUnavailable: scan.reason } : {}),
  };

  const reportId = randomUUID();
  const row = await withTx(deps.db, async (tx) => {
    // Lock order: registration → sample → reports (same as custody).
    await tx.query('SELECT 1 FROM registrations WHERE id = $1 FOR UPDATE', [sample.registration_id]);
    const cur = (await tx.query<{ status: string }>('SELECT status FROM samples WHERE id = $1 FOR UPDATE', [sample.id])).rows[0]!;
    if (!UPLOADABLE.includes(cur.status)) throw new AppError(409, 'REPORT_NOT_ALLOWED', 'The sample’s status changed during the upload.', { currentStatus: cur.status });
    const version = (await tx.query<{ v: number }>('SELECT coalesce(max(version), 0) + 1 AS v FROM report_files WHERE sample_id = $1', [sample.id])).rows[0]!.v;
    if (version > 1 && !sess.replace_reason) throw new AppError(422, 'REPLACE_REASON_REQUIRED', 'This sample already has a report. Give a reason for the new version.');
    const put = await store.putReport(reportId, version, pdf);
    try {
      await tx.query(`UPDATE report_files SET status = 'superseded', status_changed_at = now() WHERE sample_id = $1 AND status IN ('quarantined', 'pending_review', 'validated')`, [sample.id]);
      const inserted = (await tx.query<ReportRow>(
        `INSERT INTO report_files AS rf (id, sample_id, registration_id, kit_id, version, status, lab_test_id, report_date, flag_physician_review, flag_toxic_high,
           file_name, size_bytes, sha256, storage_driver, storage_key, stored_bytes, scan_status, scan_engine, scanned_at, privacy_status, findings, processing,
           replace_reason, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $24, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
         RETURNING ${REPORT_COLS}`,
        [reportId, sample.id, sample.registration_id, sample.kit_code!, version, status, sess.lab_test_id, sess.report_date, sess.flag_physician_review,
          sess.flag_toxic_high, sess.file_name, sess.size_bytes, put.sha256, put.storageKey, put.storedBytes, scanStatus,
          scan.status === 'clean' ? scan.engine : null, scan.status === 'clean' ? new Date() : null, privacy, findings, processing, sess.replace_reason, actor.userId, store.driver])).rows[0]!;
      // Milestone 5: a new laboratory version replaces every unreleased review of the earlier versions (history kept).
      const open = (await tx.query<{ report_file_id: string; state: string; version: number }>(
        `SELECT rv.report_file_id, rv.state, rf.version FROM report_reviews rv JOIN report_files rf ON rf.id = rv.report_file_id
          WHERE rv.sample_id = $1 AND rv.state NOT IN ('released', 'revoked', 'replaced') FOR UPDATE OF rv`, [sample.id])).rows;
      for (const o of open) {
        await tx.query(`UPDATE report_reviews SET state = 'replaced' WHERE report_file_id = $1`, [o.report_file_id]);
        await tx.query(
          `INSERT INTO report_review_events (report_file_id, action, from_state, to_state, report_version, details, actor_user_id, actor_role, request_id)
           VALUES ($1, 'replaced', $2, 'replaced', $3, $4, $5, 'lab_operator', $6)`,
          [o.report_file_id, o.state, o.version, JSON.stringify({ replacedBy: reportId, by: 'laboratory_new_version' }), actor.userId, meta.requestId]);
      }
      await notifyReviewers(tx, deps, reportId, status);
      return inserted;
    } catch (err) {
      await store.removeReport(put.storageKey); // never leave an orphaned file
      throw err;
    }
  }).catch(async (err) => {
    // G7: the remote store was unreachable or refused the write. Nothing is recorded; the laboratory simply uploads again.
    if (err instanceof ReportStorageError) {
      log.error('report storage failed', { reportId, error: err.message });
      throw await fail(503, 'REPORT_STORAGE_UNAVAILABLE', 'The report could not be stored right now. Nothing was saved. Upload it again in a few minutes.');
    }
    throw err;
  });
  kickOutbox(deps);
  const totalMs = Date.now() - started;
  log.info('report processed', { reportId, version: row.version, status, sizeBytes: sess.size_bytes, ...processing, totalMs });
  const auditBase = { ...meta, targetType: 'report', targetId: row.id };
  await audit(deps.db, { ...auditBase, action: 'report.uploaded', outcome: 'success', metadata: { kitId: sample.kit_code, version: row.version, sha256: row.sha256, sizeBytes: row.size_bytes, replaced: row.version > 1 } });
  await audit(deps.db, { ...auditBase, action: `report.${status}`, outcome: 'success', metadata: { scanStatus, privacyStatus: privacy, findings, totalMs } });
  return row;
}

export async function loadReport(db: Queryable, id: string): Promise<ReportRow | null> {
  return (await db.query<ReportRow>(`SELECT ${REPORT_COLS} FROM report_files rf WHERE rf.id = $1`, [id])).rows[0] ?? null;
}

/** Re-runs the virus scan for a quarantined report whose scan could not run. Never exposes the file. */
export async function rescanReport(deps: Deps, reportId: string, meta: AuditMeta) {
  const store = reportStore(deps);
  const r = await loadReport(deps.db, reportId);
  if (!r) throw Errors.notFound();
  if (r.status !== 'quarantined' || r.scan_status !== 'pending') throw new AppError(409, 'RESCAN_NOT_NEEDED', 'This report does not need a new scan.');
  const pdf = await store.getReport(r.storage_key, r.id, r.version, r.sha256);
  const scan = await scanWithClamd(deps.config.reports!.clamd, pdf);
  if (scan.status === 'unavailable') {
    await audit(deps.db, { ...meta, action: 'report.rescan_failed', outcome: 'failure', targetType: 'report', targetId: r.id, metadata: { reason: scan.reason } });
    throw new AppError(503, 'SCANNER_UNAVAILABLE', 'The virus scanner is not available. The report stays quarantined.');
  }
  if (scan.status === 'infected') {
    await deps.db.query(`UPDATE report_files SET status = 'revoked', revoke_reason = 'virus_found', status_changed_at = now() WHERE id = $1`, [r.id]);
    await store.removeReport(r.storage_key);
    await audit(deps.db, { ...meta, action: 'report.revoked', outcome: 'success', targetType: 'report', targetId: r.id, metadata: { reason: 'virus_found', signature: scan.signature } });
    return loadReport(deps.db, r.id);
  }
  const status = decideStatus('clean', r.privacy_status as 'passed' | 'review' | 'identity_found');
  await withTx(deps.db, async (tx) => {
    await tx.query(
      `UPDATE report_files SET scan_status = 'clean', scan_engine = $2, scanned_at = now(), status = $3, status_changed_at = now(),
         processing = processing || jsonb_build_object('rescanMs', $4::int) WHERE id = $1`, [r.id, scan.engine, status, scan.ms]);
    await notifyReviewers(tx, deps, r.id, status);
  });
  kickOutbox(deps);
  await audit(deps.db, { ...meta, action: 'report.rescanned', outcome: 'success', targetType: 'report', targetId: r.id, metadata: { status, scanMs: scan.ms } });
  return loadReport(deps.db, r.id);
}

/** Revokes a report (e.g. uploaded against the wrong sample). The file and the audit trail are kept. */
/** Withdraws the report's review in the caller's transaction (passed in by the route: review.service imports this module). */
export type WithdrawReview = (tx: Queryable, deps: Deps, actor: SessionInfo, reportFileId: string, reason: string, requestId: string) => Promise<string | null>;
export async function revokeReport(deps: Deps, actor: SessionInfo, reportId: string, reason: string, meta: AuditMeta, withdrawReview: WithdrawReview) {
  // K2 (D7): one locked transaction: the laboratory file AND any (released) review are revoked together.
  await withTx(deps.db, async (tx) => {
    const reg = (await tx.query<{ registration_id: string }>('SELECT registration_id FROM report_files WHERE id = $1', [reportId])).rows[0];
    if (!reg) throw Errors.notFound();
    await tx.query('SELECT 1 FROM registrations WHERE id = $1 FOR UPDATE', [reg.registration_id]);
    const r = (await tx.query<{ id: string; status: string; version: number }>('SELECT id, status, version FROM report_files WHERE id = $1 FOR UPDATE', [reportId])).rows[0]!;
    if (r.status === 'revoked' || r.status === 'superseded') throw new AppError(409, 'REPORT_NOT_ACTIVE', 'This report version is no longer active.');
    await tx.query(`UPDATE report_files SET status = 'revoked', revoked_by = $2, revoke_reason = $3, status_changed_at = now() WHERE id = $1`, [r.id, actor.userId, reason]);
    const withdrawn = await withdrawReview(tx, deps, actor, r.id, reason, meta.requestId);
    await audit(tx, { ...meta, action: 'report.revoked', outcome: 'success', targetType: 'report', targetId: r.id, metadata: { reason, version: r.version, reviewWithdrawnFrom: withdrawn } });
  });
  return loadReport(deps.db, reportId);
}
