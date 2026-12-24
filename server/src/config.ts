import type { BlockList } from 'node:net';
import { z } from 'zod';
import { parseCidrs } from './lib/client-ip.ts';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const key32 = (name: string) =>
  z
    .string({ error: `${name} is required (run: npm run gen-keys)` })
    .transform((v) => Buffer.from(v, 'base64'))
    .refine((b) => b.length === 32, `${name} must be 32 bytes, base64-encoded (run: npm run gen-keys)`);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  // Listen address. Local default is loopback only; containers (Cloud Run) set HOST=0.0.0.0.
  HOST: z.union([z.literal('127.0.0.1'), z.literal('0.0.0.0'), z.literal('::')]).default('127.0.0.1'),
  APP_ORIGIN: z.url().transform((u) => new URL(u).origin),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  TOKEN_HMAC_KEY: key32('TOKEN_HMAC_KEY'),
  DATA_ENCRYPTION_KEY: key32('DATA_ENCRYPTION_KEY'),
  COOKIE_SECURE: bool.default(true),
  // Legacy switch: true = one proxy hop (same as TRUSTED_PROXY_HOPS=1). Prefer TRUSTED_PROXY_HOPS.
  TRUST_PROXY: bool.optional(),
  // Number of reverse proxies in front of the API (Cloud Run direct = 1; Vercel → Cloud Run = 2).
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional(),
  // Optional: the socket peer must be inside these CIDRs before X-Forwarded-For is read.
  TRUSTED_PROXY_CIDRS: z.string().max(2000).optional(),
  // Optional: shared secret the outermost proxy sends as x-traced-proxy-auth (see lib/client-ip.ts).
  TRUSTED_PROXY_SECRET: z.string().min(32).optional(),
  MAIL_TRANSPORT: z.enum(['dev', 'memory', 'resend']).default('dev'),
  MAIL_DEV_DIR: z.string().default('.dev-mail'),
  MAIL_FROM: z.string().max(200).optional(),
  MAIL_REPLY_TO: z.email().optional(),
  // Restricted preview only: comma-separated synthetic domains whose emails are captured to MAIL_DEV_DIR
  // instead of sent (automated end-to-end tests). Refused in production.
  MAIL_CAPTURE_DOMAINS: z.string().max(500).optional(),
  RESEND_API_KEY: z.string().regex(/^re_[A-Za-z0-9_]+$/, 'RESEND_API_KEY looks invalid').optional(),
  OUTBOX_INTERVAL_MS: z.coerce.number().int().min(1000).default(15000),
  // Development/test only: lets staff simulate identity-verification outcomes. Refused in production.
  DEV_IDENTITY_VERIFICATION: bool.default(false),
  // LBM-TRC-CON-001 v1.0 Part C §1 makes the staff 'area of collection' REQUIRED. 'not_collected' may only be set after an
  // approved amendment of that document; it is never defaulted to a value (no fabricated area).
  COLLECTION_AREA_POLICY: z.enum(['required', 'not_collected']).default('required'),
  // Cloud Run: keep the per-instance pool small (Cloud SQL f1-micro allows few connections).
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
  // Owner decision 7 Dec 2026 (pilot Kit ID retirement): production Kit IDs restart at TRC-SA-00001, so numbers up to the last
  // pilot kit (TRC-SA-00197: the closed pilot's kit_sequence when production went live, 7 Dec 2026) exist twice in the world. In production, such a Kit ID may NOT be typed for an identity-critical
  // step (a valid production QR is required), and the printed pilot numbers are not issued until the owner confirms the
  // physical labels are retired (PILOT_LABELS_RETIRED=true, set only after that confirmation).
  PILOT_KIT_SEQ_MAX: z.coerce.number().int().min(0).max(1000000).optional(),
  PILOT_LABELS_RETIRED: bool.default(false),
  // Shared secret for the scheduled outbox run (Cloud Scheduler → /api/v1/internal/outbox/run).
  INTERNAL_CRON_SECRET: z.string().min(32).optional(),
  SERVE_STATIC: bool.default(false),
  // Development only: apply pending migrations at start-up. Set false where the server connects with a
  // role that cannot run DDL (e.g. the OCI restricted preview as traced_app); migrations then run separately.
  AUTO_MIGRATE: bool.default(true),
  // NO EFFECT since migration 0028 (owner policy 6 Dec 2026: two-step verification is optional for every role and
  // accounts that turned it on always verify). Still parsed so existing environment files keep loading.
  PILOT_MFA_OPTIONAL: bool.default(false),
  // Restricted pilot only (Phase 9 Stage B): birth month + year (no day) and an optional mobile number at
  // registration. Refused in production until the approved consent pack and the laboratory accept it (K1/K2).
  PILOT_REGISTRATION_PHASE9: bool.default(false),
  // Phase 6 customer status emails (sample received, report available, recollection required).
  // Off by default until the wording is approved; the dashboard timeline works either way.
  CUSTOMER_STATUS_EMAILS: bool.default(false),
  // Phase 9 Package 1 (B6/B7/B8, restricted pilot only): laboratory PDF upload into encrypted storage on the
  // server's own disk. Refused in production: real reports need the approved Oracle bucket (B11).
  PILOT_REPORTS: bool.default(false),
  // Phase 9 Milestone 2 (restricted pilot only): customers choose from Wareed's published branch directory as a
  // clearly marked preview; orders are routed to synthetic test branches. Refused in production.
  PILOT_BRANCH_DIRECTORY: bool.default(false),
  // Phase 9 Milestone 2 (restricted pilot only): consent pack LBM-TRC-CON-001 DRAFT revision r1 (Part A notice,
  // C1-C4 + O1-O3 + declaration + guardian section, Part C questionnaire). Refused in production until approved.
  PILOT_CONSENT_PACK: bool.default(false),
  // 8 Dec 2026: which pack revision the pilot serves (v1.0 = the approved text; r2 = the earlier internal draft).
  // Production always serves v1.0, and only after it has been published with its approval record.
  PILOT_CONSENT_PACK_REVISION: z.enum(['v1.0', 'v1.1', 'r2']).default('v1.0'),
  // Phase 9 Milestone 5 (restricted pilot only): LinusBio MENA report review, physician review, local personalisation,
  // authorised release and customer/partner delivery of SYNTHETIC reports. Refused in production (no approved release policy).
  PILOT_REPORT_RELEASE: bool.default(false),
  // Owner instruction, 24 Dec 2026: 'reviewer_confirmed' (default, and always used in production): the reviewer's QA
  // confirmation creates the final report from the laboratory PDF and releases it. The older policies stay for the pilot:
  // 'synthetic_single_reviewer' lets the QA reviewer release eligible SYNTHETIC pilot records
  // (record-level checks in review.service.ts); everything else keeps the two-person release. Refused in production.
  PILOT_RELEASE_POLICY: z.enum(['reviewer_confirmed', 'two_person', 'synthetic_single_reviewer']).default('reviewer_confirmed'),
  REPORT_STORAGE_DIR: z.string().default('.dev-reports'),
  REPORT_MAX_MB: z.coerce.number().int().min(1).max(25).default(25),
  // Uploads are refused when the store would exceed this size, or when the disk would keep less than
  // REPORT_MIN_FREE_DISK_MB free, so reports can never fill the disk PostgreSQL and the API live on.
  REPORT_STORAGE_QUOTA_MB: z.coerce.number().int().min(10).max(200000).default(2048),
  REPORT_MIN_FREE_DISK_MB: z.coerce.number().int().min(100).max(200000).default(4096),
  // ClamAV daemon (clamd) for the virus scan; when unset or unreachable, uploads stay quarantined.
  CLAMD_HOST: z.string().max(200).optional(),
  CLAMD_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  // Production laboratory reports (owner approval 9 Dec 2026, docs/reports/production-report-storage-proposal-2026-12-09.md):
  // finished files in the private Oracle Object Storage bucket (instance principal, create + read only); review and
  // two-person release on. Refused unless the bucket and the virus scanner are configured.
  REPORTS_ENABLED: bool.default(false),
  REPORT_BUCKET: z.string().regex(/^[A-Za-z0-9._-]{1,256}$/).optional(),
  REPORT_BUCKET_NAMESPACE: z.string().regex(/^[a-z0-9]{1,64}$/).optional(),
  REPORT_BUCKET_REGION: z.string().regex(/^[a-z]{2}-[a-z]+-\d$/).default('me-riyadh-1'),
  // Phase 7: Cloud Scheduler may call /internal/* with a Google-signed OIDC token instead of (or
  // as well as) the shared secret. Audience = the service URL; the token must come from this SA.
  SCHEDULER_OIDC_AUDIENCE: z.url().optional(),
  SCHEDULER_OIDC_SERVICE_ACCOUNT: z.email().optional(),
  // Phase 7: independent audit checkpoints (HMAC key from Secret Manager; local file sink in dev).
  AUDIT_CHECKPOINT_KEY: z.string().min(32).optional(),
  AUDIT_CHECKPOINT_DIR: z.string().optional(),
  // Phase 7: personal-data export limits (super admin only).
  EXPORT_PII_MAX_DAYS: z.coerce.number().int().min(1).max(366).default(31),
  EXPORT_PII_MAX_ROWS: z.coerce.number().int().min(1).max(50000).default(2000),
});

export type Config = {
  env: 'development' | 'test' | 'production';
  port: number;
  host?: string;
  appOrigin: string;
  databaseUrl: string;
  tokenHmacKey: Buffer;
  dataEncryptionKey: Buffer;
  cookieSecure: boolean;
  /** Reverse proxies in front of the API; 0 = use the socket address only. */
  trustedProxyHops: number;
  trustedProxyCidrs?: BlockList | null;
  trustedProxySecret?: string;
  mailTransport: 'dev' | 'memory' | 'resend';
  mailDevDir: string;
  mailFrom?: string;
  mailReplyTo?: string;
  mailCaptureDomains: string[];
  resendApiKey?: string;
  outboxIntervalMs?: number;
  devIdentityVerification?: boolean;
  /** Staff 'area of collection' (Part C §1): required (approved document) or not collected (only after an approved amendment). */
  collectionAreaPolicy?: 'required' | 'not_collected';
  dbPoolMax?: number;
  /** Kit IDs up to this sequence number also existed in the pilot: typed entry refused for identity-critical steps (null = off). */
  pilotKitSeqMax?: number | null;
  /** Refuse issuing the printed pilot Kit IDs until their physical retirement is confirmed. */
  pilotPrintedKitGuard?: boolean;
  internalCronSecret?: string;
  serveStatic: boolean;
  autoMigrate: boolean;
  pilotMfaOptional: boolean;
  /** Phase 9 Stage B: birth month/year and optional mobile at registration (pilot only). */
  registrationPhase9?: boolean;
  customerStatusEmails?: boolean;
  /** Phase 9 Package 1: laboratory PDF reports (pilot storage). Undefined = feature off. */
  /** Phase 9 Milestone 2: Wareed directory preview in the customer branch choice (pilot only). */
  branchDirectory?: boolean;
  /**
   * The consent pack LBM-TRC-CON-001 + Part C questionnaire replace the legacy consent documents. Always on in
   * production since 8 Dec 2026 (approved v1.0 only, published by a Super Administrator); pilot: PILOT_CONSENT_PACK.
   */
  consentPack?: boolean;
  /** Pack revision served outside production (production serves the newest published approved revision: v1.1, else v1.0). */
  consentPackRevision?: 'v1.0' | 'v1.1' | 'r2';
  /** Phase 9 Milestone 5: report review, release and delivery (pilot only; needs `reports`). */
  reportRelease?: boolean;
  releasePolicy?: 'reviewer_confirmed' | 'two_person' | 'synthetic_single_reviewer';
  reports?: { dir: string; maxBytes: number; quotaBytes: number; minFreeBytes: number; clamd?: { host: string; port: number };
    objectStorage?: { namespace: string; bucket: string; region: string } };
  schedulerOidcAudience?: string;
  schedulerOidcServiceAccount?: string;
  auditCheckpointKey?: string;
  auditCheckpointDir?: string;
  exportPiiMaxDays?: number;
  exportPiiMaxRows?: number;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${problems}`);
  }
  const e = parsed.data;
  if (e.MAIL_TRANSPORT === 'resend' && (!e.RESEND_API_KEY || !e.MAIL_FROM)) {
    throw new Error('MAIL_TRANSPORT=resend requires RESEND_API_KEY and MAIL_FROM');
  }
  if (e.NODE_ENV === 'production') {
    if (!e.COOKIE_SECURE) throw new Error('COOKIE_SECURE must be true in production');
    if (!e.APP_ORIGIN.startsWith('https://')) throw new Error('APP_ORIGIN must be https in production');
    // Production must use a real provider; local capture transports are refused.
    if (e.MAIL_TRANSPORT !== 'resend') throw new Error('MAIL_TRANSPORT must be resend in production');
    if (e.SERVE_STATIC) throw new Error('SERVE_STATIC is for local development only');
    if (e.DEV_IDENTITY_VERIFICATION) throw new Error('DEV_IDENTITY_VERIFICATION must never be enabled in production');
    if (e.MAIL_CAPTURE_DOMAINS?.trim()) throw new Error('MAIL_CAPTURE_DOMAINS is for the restricted preview only, never production');
    if (e.PILOT_REGISTRATION_PHASE9) throw new Error('PILOT_REGISTRATION_PHASE9 is for the restricted pilot only; the approved consent pack requires a full date of birth and a mobile number');
    // Production serves the consent pack v1.0 by design (published approved text only); the pilot switches stay off.
    if (e.PILOT_CONSENT_PACK) throw new Error('PILOT_CONSENT_PACK is for the restricted pilot only; production always uses the published, approved consent pack v1.0');
    if (e.PILOT_CONSENT_PACK_REVISION !== 'v1.0') throw new Error('PILOT_CONSENT_PACK_REVISION is for the restricted pilot only; production serves the approved v1.0');
    if (e.PILOT_BRANCH_DIRECTORY) throw new Error('PILOT_BRANCH_DIRECTORY is for the restricted pilot only; real branches must be authorised by the partner first');
    if (e.PILOT_RELEASE_POLICY !== 'reviewer_confirmed') throw new Error('PILOT_RELEASE_POLICY is for the restricted synthetic pilot only; production always uses the owner-approved reviewer-confirmed release');
    if (e.PILOT_REPORT_RELEASE) throw new Error('PILOT_REPORT_RELEASE is for the restricted pilot only; real report release needs the approved clinical release policy and storage');
    if (e.PILOT_REPORTS) throw new Error('PILOT_REPORTS is for the restricted pilot only (synthetic reports on the server disk); production reports need the approved private bucket');
    if (e.REPORTS_ENABLED && (!e.REPORT_BUCKET || !e.REPORT_BUCKET_NAMESPACE)) throw new Error('REPORTS_ENABLED needs REPORT_BUCKET and REPORT_BUCKET_NAMESPACE: production reports are stored only in the approved private bucket');
    if (e.REPORTS_ENABLED && !e.CLAMD_HOST) throw new Error('REPORTS_ENABLED needs CLAMD_HOST: production reports are never stored or released unscanned');
    // Production must state its proxy chain explicitly; a guessed value either trusts forgeable
    // headers or puts every client into one rate-limit bucket.
    if (e.TRUSTED_PROXY_HOPS === undefined) throw new Error('TRUSTED_PROXY_HOPS must be set explicitly in production');
    if (e.TRUST_PROXY !== undefined) throw new Error('TRUST_PROXY is not supported in production; set TRUSTED_PROXY_HOPS');
    // On Cloud Run the in-process outbox timer stops when the service scales to zero, so a
    // scheduler credential must exist for queued emails and checkpoints to be processed.
    if (!e.INTERNAL_CRON_SECRET && !e.SCHEDULER_OIDC_AUDIENCE) throw new Error('Production needs INTERNAL_CRON_SECRET or SCHEDULER_OIDC_AUDIENCE for scheduled jobs');
    if (e.SCHEDULER_OIDC_AUDIENCE && !e.SCHEDULER_OIDC_SERVICE_ACCOUNT) throw new Error('SCHEDULER_OIDC_SERVICE_ACCOUNT is required with SCHEDULER_OIDC_AUDIENCE');
    if (!e.APP_ORIGIN.startsWith('https://') || /localhost|127\.0\.0\.1/.test(e.APP_ORIGIN)) throw new Error('APP_ORIGIN must be the public https origin in production');
  }
  if (e.TRUST_PROXY !== undefined && e.TRUSTED_PROXY_HOPS !== undefined) {
    throw new Error('Set either TRUSTED_PROXY_HOPS or the legacy TRUST_PROXY, not both');
  }
  const trustedProxyHops = e.TRUSTED_PROXY_HOPS ?? (e.TRUST_PROXY ? 1 : 0);
  if (trustedProxyHops === 0 && (e.TRUSTED_PROXY_CIDRS || e.TRUSTED_PROXY_SECRET)) {
    throw new Error('TRUSTED_PROXY_CIDRS / TRUSTED_PROXY_SECRET need TRUSTED_PROXY_HOPS >= 1');
  }
  const trustedProxyCidrs = parseCidrs(e.TRUSTED_PROXY_CIDRS);
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    host: e.HOST,
    appOrigin: e.APP_ORIGIN,
    databaseUrl: e.DATABASE_URL,
    tokenHmacKey: e.TOKEN_HMAC_KEY,
    dataEncryptionKey: e.DATA_ENCRYPTION_KEY,
    cookieSecure: e.COOKIE_SECURE,
    trustedProxyHops,
    trustedProxyCidrs,
    trustedProxySecret: e.TRUSTED_PROXY_SECRET,
    mailTransport: e.MAIL_TRANSPORT,
    mailDevDir: e.MAIL_DEV_DIR,
    mailFrom: e.MAIL_FROM,
    mailReplyTo: e.MAIL_REPLY_TO,
    mailCaptureDomains: (e.MAIL_CAPTURE_DOMAINS ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
    resendApiKey: e.RESEND_API_KEY,
    outboxIntervalMs: e.OUTBOX_INTERVAL_MS,
    devIdentityVerification: e.NODE_ENV !== 'production' && e.DEV_IDENTITY_VERIFICATION,
    collectionAreaPolicy: e.COLLECTION_AREA_POLICY,
    dbPoolMax: e.DB_POOL_MAX,
    // Owner, 9 Dec 2026 ("solve similar issue in all the portals"): typed Kit IDs are accepted in production again. The
    // refusal of typed pilot-range IDs (7 Dec) blocked every live kit (TRC-SA-00001…) in the laboratory, MENA and partner
    // portals. Pilot labels stay safe without it: pilot QR codes (k1_) are refused, the 12 printed pilot numbers are not
    // issued until their retirement is confirmed (pilotPrintedKitGuard), and production cannot reach the pilot database.
    // PILOT_KIT_SEQ_MAX=197 switches the refusal back on.
    pilotKitSeqMax: e.PILOT_KIT_SEQ_MAX ?? null,
    pilotPrintedKitGuard: e.NODE_ENV === 'production' && !e.PILOT_LABELS_RETIRED,
    internalCronSecret: e.INTERNAL_CRON_SECRET,
    serveStatic: e.SERVE_STATIC,
    autoMigrate: e.AUTO_MIGRATE,
    pilotMfaOptional: e.NODE_ENV !== 'production' && e.PILOT_MFA_OPTIONAL,
    registrationPhase9: e.NODE_ENV !== 'production' && e.PILOT_REGISTRATION_PHASE9,
    customerStatusEmails: e.CUSTOMER_STATUS_EMAILS,
    branchDirectory: e.NODE_ENV !== 'production' && e.PILOT_BRANCH_DIRECTORY,
    reportRelease: e.NODE_ENV === 'production' ? e.REPORTS_ENABLED : e.PILOT_REPORTS && e.PILOT_REPORT_RELEASE,
    releasePolicy: e.NODE_ENV !== 'production' && e.PILOT_REPORTS && e.PILOT_REPORT_RELEASE ? e.PILOT_RELEASE_POLICY : 'reviewer_confirmed',
    consentPack: e.NODE_ENV === 'production' || e.PILOT_CONSENT_PACK,
    consentPackRevision: e.NODE_ENV === 'production' ? 'v1.0' : e.PILOT_CONSENT_PACK_REVISION,
    reports: (e.NODE_ENV === 'production' ? e.REPORTS_ENABLED : e.PILOT_REPORTS) ? {
      dir: e.REPORT_STORAGE_DIR, maxBytes: e.REPORT_MAX_MB * 1024 * 1024, quotaBytes: e.REPORT_STORAGE_QUOTA_MB * 1024 * 1024,
      minFreeBytes: e.REPORT_MIN_FREE_DISK_MB * 1024 * 1024, ...(e.CLAMD_HOST ? { clamd: { host: e.CLAMD_HOST, port: e.CLAMD_PORT } } : {}),
      ...(e.REPORT_BUCKET && e.REPORT_BUCKET_NAMESPACE ? { objectStorage: { namespace: e.REPORT_BUCKET_NAMESPACE, bucket: e.REPORT_BUCKET, region: e.REPORT_BUCKET_REGION } } : {}),
    } : undefined,
    schedulerOidcAudience: e.SCHEDULER_OIDC_AUDIENCE,
    schedulerOidcServiceAccount: e.SCHEDULER_OIDC_SERVICE_ACCOUNT,
    auditCheckpointKey: e.AUDIT_CHECKPOINT_KEY,
    auditCheckpointDir: e.AUDIT_CHECKPOINT_DIR,
    exportPiiMaxDays: e.EXPORT_PII_MAX_DAYS,
    exportPiiMaxRows: e.EXPORT_PII_MAX_ROWS,
  };
}
