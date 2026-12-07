import type { Deps } from '../../context.ts';
import type { Queryable } from '../../db/pool.ts';
import { decrypt, encrypt } from '../../lib/crypto.ts';
import { log } from '../../lib/logger.ts';
import { auditSafe } from '../audit/audit.service.ts';
import { activeCustomerToken, qrUrl, renderQrPng } from '../qr/qr.service.ts';
import { buildLink } from '../auth/links.ts';
import { MailSendError, type MailMessage } from './mailer.ts';
import { QR_CID, type Locale, type TemplateName } from './templates.ts';

// Transactional outbox: an email is a row written in the same transaction as the event that
// causes it, then delivered in the background with retries. Registration therefore succeeds
// even when the provider is down, and the unique dedupe_key stops duplicate automatic emails.
// Template data that contains one-time links is encrypted and erased once sent. QR images are
// rendered at send time from the registration's current active token (never stored in the row).

export type OutboxEntry = {
  kind: TemplateName;
  locale: Locale;
  to: string;
  userId?: string | null;
  registrationId?: string | null;
  data?: Record<string, string>;
  dedupeKey?: string | null;
};

/** The e-mail is no longer needed (for example its QR code was already used): closed as 'skipped', not a failure. */
export class MailSkipped extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'MailSkipped';
  }
}

const BACKOFF_SECONDS = [60, 5 * 60, 15 * 60, 60 * 60, 6 * 60 * 60];
const PAYLOAD_CONTEXT = 'email_outbox.payload';

export async function enqueueEmail(db: Queryable, deps: Deps, e: OutboxEntry): Promise<string | null> {
  const payload = e.data && Object.keys(e.data).length ? encrypt(deps.config.dataEncryptionKey, JSON.stringify(e.data), PAYLOAD_CONTEXT) : null;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO email_outbox (kind, locale, to_email, user_id, registration_id, payload_enc, dedupe_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (dedupe_key) DO NOTHING
     RETURNING id`,
    [e.kind, e.locale, e.to, e.userId ?? null, e.registrationId ?? null, payload, e.dedupeKey ?? null],
  );
  return rows[0]?.id ?? null; // null = duplicate automatic email suppressed
}

type Job = {
  id: string; kind: TemplateName; locale: Locale; to_email: string; registration_id: string | null;
  payload_enc: string | null; attempts: number; max_attempts: number;
};

const ORDER_STATUS: Record<string, Record<Locale, string>> = {
  registration_completed: { en: 'Order received', ar: 'تم استلام الطلب' },
  awaiting_sample_collection: { en: 'Awaiting sample collection', ar: 'بانتظار جمع العينة' },
  sample_collected: { en: 'Sample collected', ar: 'تم جمع العينة' },
};
const COLLECTION_METHOD: Record<string, Record<Locale, string>> = {
  wareed_branch: { en: 'At a Wareed branch', ar: 'في أحد فروع وريد' },
  wareed_home: { en: 'Wareed home visit', ar: 'زيارة منزلية من وريد' },
  home_kit: { en: 'Home collection kit', ar: 'عدّة الجمع المنزلي' },
};

async function buildMessage(deps: Deps, job: Job): Promise<MailMessage> {
  const data: Record<string, string> = job.payload_enc ? JSON.parse(decrypt(deps.config.dataEncryptionKey, job.payload_enc, PAYLOAD_CONTEXT)) : {};
  const msg: MailMessage = { to: job.to_email, template: job.kind, locale: job.locale, data, idempotencyKey: `traced-email/${job.id}` };
  if (job.kind === 'registration_confirmation' || job.kind === 'registration_qr_resend') {
    const { rows } = await deps.db.query<{ tracking_id: string | null; contact_full_name: string; name_en: string | null; name_ar: string | null; city_en: string | null; city_ar: string | null; address_en: string | null; address_ar: string | null; preview: boolean;
      customer_code: string | null; created_at: Date; status: string; collection_method: string }>(
      `SELECT r.tracking_id, r.contact_full_name, b.name_en, b.name_ar, b.city_en, b.city_ar, b.address_en, b.address_ar, (r.preferred_branch_id IS NOT NULL) AS preview,
              u.customer_code, r.created_at, r.status, r.collection_method
         FROM registrations r JOIN users u ON u.id = r.account_user_id LEFT JOIN collection_branches b ON b.id = coalesce(r.preferred_branch_id, r.branch_id) WHERE r.id = $1`,
      [job.registration_id],
    );
    const r = rows[0];
    if (!r || !r.tracking_id) throw new MailSendError('registration has no tracking ID', false);
    const token = await activeCustomerToken(deps.db, deps, job.registration_id!);
    // The QR was used at a collection, replaced or revoked before this e-mail was processed: sending an inactive QR
    // would only mislead the customer, and this is an expected outcome, not a delivery failure.
    if (!token) throw new MailSkipped('qr_no_longer_active');
    const ar = job.locale === 'ar';
    // 7 Dec 2026: a home visit names no branch (Wareed contacts the customer); a courier-returned home kit may have none yet.
    const showBranch = r.collection_method !== 'wareed_home' && r.name_en !== null;
    msg.data = {
      name: r.contact_full_name, // the account holder / guardian, never the patient
      trackingId: r.tracking_id,
      // Package 2C order details (no questionnaire answers, consent choices or findings).
      ...(r.customer_code ? { customerId: r.customer_code } : {}),
      orderDate: new Intl.DateTimeFormat(ar ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'long', year: 'numeric' }).format(r.created_at),
      orderStatus: ORDER_STATUS[r.status]?.[job.locale] ?? r.status,
      collectionMethod: COLLECTION_METHOD[r.collection_method]?.[job.locale] ?? r.collection_method,
      method: r.collection_method,
      ...(showBranch ? {
        branchName: (ar ? r.name_ar : r.name_en)!,
        branchCity: (ar ? r.city_ar : r.city_en)!,
        branchAddress: (r.preview
          ? (ar ? 'معاينة المرحلة التجريبية المقيّدة: هذا الفرع غير معتمد بعد لـ TRACED، ولا يعني الاختيار تأكيد موعد.' : 'Restricted pilot preview: this branch is not yet authorised for TRACED; choosing it is not a confirmed appointment.')
          : (ar ? r.address_ar : r.address_en)) ?? '',
      } : {}),
      link: `${buildLink(deps.config.appOrigin, 'registration', job.locale)}?id=${job.registration_id}`,
    };
    msg.attachments = [{ filename: `TRACED-${r.tracking_id.replace('/', '-')}.png`, contentType: 'image/png', content: await renderQrPng(qrUrl(deps.config.appOrigin, job.locale, token), 440), contentId: QR_CID }];
  }
  return msg;
}

/** Sends due emails. Safe to run concurrently (rows are claimed with SKIP LOCKED). */
export async function processOutbox(deps: Deps, limit = 20): Promise<{ sent: number; retried: number; failed: number; skipped: number }> {
  const result = { sent: 0, retried: 0, failed: 0, skipped: 0 };
  // Phase 7: a message whose sender died mid-send (instance stopped, crash) is retried after its
  // lock expires, but only up to max_attempts; one that keeps killing the sender is failed here
  // instead of being retried forever. The provider idempotency key stops a duplicate delivery
  // when the send itself succeeded before the crash.
  const exhausted = await deps.db.query(
    `UPDATE email_outbox SET status = 'failed', locked_until = NULL, payload_enc = NULL,
            last_error = 'gave up: sender stopped during the last attempt'
      WHERE status = 'sending' AND locked_until < now() AND attempts >= max_attempts`);
  result.failed += exhausted.rowCount ?? 0;
  const { rows: jobs } = await deps.db.query<Job>(
    `UPDATE email_outbox SET status = 'sending', locked_until = now() + interval '2 minutes', attempts = attempts + 1
      WHERE id IN (
        SELECT id FROM email_outbox
         WHERE (status = 'queued' AND next_attempt_at <= now()) OR (status = 'sending' AND locked_until < now() AND attempts < max_attempts)
         ORDER BY next_attempt_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED)
      RETURNING id, kind, locale, to_email, registration_id, payload_enc, attempts, max_attempts`,
    [limit],
  );
  for (const job of jobs) {
    try {
      const sent = await deps.mailer.send(await buildMessage(deps, job));
      await deps.db.query(
        `UPDATE email_outbox SET status = 'sent', sent_at = now(), provider = $2, provider_message_id = $3,
                payload_enc = NULL, last_error = NULL, locked_until = NULL WHERE id = $1`,
        [job.id, sent.provider, sent.messageId],
      );
      result.sent++;
    } catch (err) {
      if (err instanceof MailSkipped) {
        await deps.db.query(
          `UPDATE email_outbox SET status = 'skipped', skip_reason = $2, last_error = NULL, locked_until = NULL, payload_enc = NULL WHERE id = $1`,
          [job.id, err.reason],
        );
        await auditSafe(deps.db, { actorUserId: null, actorRole: 'system', action: 'email.skipped', outcome: 'success', targetType: 'email', targetId: job.id,
          metadata: { kind: job.kind, reason: err.reason, registrationId: job.registration_id } });
        result.skipped++;
        continue;
      }
      const retryable = !(err instanceof MailSendError) || err.retryable;
      const final = !retryable || job.attempts >= job.max_attempts;
      const message = (err instanceof MailSendError ? err.message : `${(err as Error).name}: ${(err as Error).message}`).slice(0, 300);
      await deps.db.query(
        `UPDATE email_outbox SET status = $2, last_error = $3, locked_until = NULL,
                next_attempt_at = now() + make_interval(secs => $4),
                payload_enc = CASE WHEN $2 = 'failed' THEN NULL ELSE payload_enc END
          WHERE id = $1`,
        [job.id, final ? 'failed' : 'queued', message, BACKOFF_SECONDS[Math.min(job.attempts - 1, BACKOFF_SECONDS.length - 1)]],
      );
      if (final) result.failed++;
      else result.retried++;
      log.warn('email delivery failed', { outboxId: job.id, kind: job.kind, attempt: job.attempts, final, error: message });
    }
  }
  return result;
}

let running: Promise<void> | null = null;
let again = false;

/** Delivers due emails now in the background (coalesces concurrent calls). Never throws. */
export function kickOutbox(deps: Deps): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      try {
        const r = await processOutbox(deps);
        if (r.sent + r.retried + r.failed === 20) again = true;
      } catch (err) {
        log.error('outbox run failed', { error: (err as Error).message });
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Periodic worker for retries and anything enqueued by other processes. Returns a stop function. */
export function startOutboxWorker(deps: Deps, intervalMs = 15_000): () => void {
  const timer = setInterval(() => void kickOutbox(deps), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
