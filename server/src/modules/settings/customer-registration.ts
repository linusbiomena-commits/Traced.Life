import { Hono } from 'hono';
import { z } from 'zod';
import { actorFrom, type AppEnv, type Deps } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { parseBody } from '../../lib/validate.ts';
import { enforceRateLimit } from '../../middleware/rate-limit.ts';
import { requirePermission } from '../../middleware/rbac.ts';
import { audit } from '../audit/audit.service.ts';
import { requireStepUp } from '../auth/step-up.ts';
import { currentInstructions } from '../collection/instructions.ts';
import { currentConsentDocuments } from '../consents/consents.service.ts';
import { CUSTOMER_PARTNERS } from '../registrations/registrations.repo.ts';
import { packReadiness } from '../consents/pack.ts';
import { reasonField } from '../admin/common.ts';

// Owner request (7 Dec 2026): Super Administrator setting "Customer Registration" (migration 0037).
//   open   = customers can start and submit new registrations (every other safeguard still applies);
//   closed = new registrations are temporarily unavailable (REGISTRATION_CLOSED).
// Enforced here, on the server, for the registration form and the submission. Closing never affects existing
// registrations, the customer's tracking and QR codes, collection, custody, laboratory work or reports.

export type RegistrationState = 'open' | 'closed';
export const CONSENT_TYPES = ['privacy_policy', 'sample_collection_consent', 'accuracy_declaration', 'guardian_authorization'] as const;

export async function customerRegistrationSetting(db: Queryable): Promise<{ state: RegistrationState; updatedAt: string | null; updatedBy: string | null }> {
  const { rows } = await db.query<{ value: string; updated_at: Date; updated_by_email: string | null }>(
    `SELECT s.value, s.updated_at, u.email AS updated_by_email
       FROM platform_settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.key = 'customer_registration'`);
  const row = rows[0];
  // A missing row is treated as closed (fail safe); migration 0037 always creates it.
  return { state: row?.value === 'open' ? 'open' : 'closed', updatedAt: row ? row.updated_at.toISOString() : null, updatedBy: row?.updated_by_email ?? null };
}

/** Throws REGISTRATION_CLOSED while a Super Administrator has closed new customer registrations. */
export async function assertCustomerRegistrationOpen(db: Queryable): Promise<void> {
  if ((await customerRegistrationSetting(db)).state !== 'open') {
    throw new AppError(503, 'REGISTRATION_CLOSED', 'New registrations are temporarily unavailable. Please try again later.');
  }
}

/**
 * What still prevents a customer from completing a registration in THIS environment, independent of the switch
 * (read-only). Production accepts approved texts only; development and the pilot also accept provisional ones.
 */
export async function registrationReadiness(deps: Deps) {
  const { db, config } = deps;
  const docs = await currentConsentDocuments(db, config);
  const typesFor = (locale: 'en' | 'ar') => CONSENT_TYPES.filter((t) => docs.some((d) => d.type === t && d.locale === locale));
  // Consent pack mode (always in production since 8 Dec 2026): the approved pack v1.0 must be published.
  const pack = config.consentPack ? await packReadiness(db, config) : null;
  const consentReady = pack ? pack.ready : (typesFor('en').length === CONSENT_TYPES.length && typesFor('ar').length === CONSENT_TYPES.length);
  // Same rule as the customer branch list (listCustomerBranches): active branches of an active customer partner
  // (Wareed) authorised for TRACED collection or drop-off. Imported directory rows stay inactive until activated.
  const branches = Number((await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM collection_branches b JOIN partners p ON p.id = b.partner_id
      WHERE b.active AND p.active AND p.code = ANY($1::text[]) AND (b.traced_collection OR b.traced_dropoff)`, [[...CUSTOMER_PARTNERS]])).rows[0]!.n);
  const instructions = await currentInstructions(db, config);
  // Approved-only counts, whatever this environment accepts (what production will need).
  const approved = await db.query<{ locale: 'en' | 'ar'; n: number }>(
    `SELECT locale, count(DISTINCT doc_type)::int AS n FROM consent_documents WHERE status = 'approved' AND effective_from <= now() GROUP BY locale`);
  const approvedFor = (l: 'en' | 'ar') => approved.rows.find((r) => r.locale === l)?.n ?? 0;
  const approvedInstr = (await db.query<{ locale: string }>(
    `SELECT DISTINCT locale FROM collection_instructions WHERE status = 'approved' AND effective_from <= now()`)).rows.map((r) => r.locale).sort();
  const instructionsReady = (['en', 'ar'] as const).every((l) => instructions.some((i) => i.locale === l));
  const blockers: string[] = [];
  if (!consentReady) blockers.push('consent_documents');
  if (branches === 0) blockers.push('active_branch');
  // Registration does not need them. They block CLINICAL collection by staff only (both languages needed); physical kit
  // receipt at a partner branch never depends on them (owner decision 8 Dec 2026).
  const collectionBlockers = instructionsReady ? [] : ['collection_instructions'];
  return {
    environment: config.env === 'production' ? 'production' : 'non_production',
    acceptedConsentStatus: config.env === 'production' ? 'approved' : 'approved_or_provisional',
    consents: {
      mode: config.consentPack ? 'pack' : 'documents',
      pack,
      requiredPerLanguage: CONSENT_TYPES.length,
      en: typesFor('en').length,
      ar: typesFor('ar').length,
      approvedEn: approvedFor('en'),
      approvedAr: approvedFor('ar'),
      missing: config.consentPack ? [] : CONSENT_TYPES.flatMap((t) => (['en', 'ar'] as const).filter((l) => !docs.some((d) => d.type === t && d.locale === l)).map((l) => `${t}.${l}`)),
      ready: consentReady,
    },
    branches: { active: branches, ready: branches > 0 },
    collectionInstructions: { locales: instructions.map((i) => i.locale).sort(), approvedLocales: approvedInstr, ready: instructionsReady },
    blockers,
    collectionBlockers,
  };
}

export function adminSettingsRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();
  const control = requirePermission(deps, 'registration.control');

  const view = async () => {
    const setting = await customerRegistrationSetting(db);
    const readiness = await registrationReadiness(deps);
    return { ...setting, ready: readiness.blockers.length === 0, customersCanRegister: setting.state === 'open' && readiness.blockers.length === 0, readiness };
  };

  r.get('/settings/customer-registration', control, async (c) => c.json(await view()));

  r.put('/settings/customer-registration', control, async (c) => {
    const body = await parseBody(c, z.strictObject({ state: z.enum(['open', 'closed']), reason: reasonField, code: z.string().trim().max(32).optional() }));
    const s = c.get('session')!;
    await enforceRateLimit(db, { key: `settings_registration:user:${s.userId}`, limit: 20, windowSeconds: 3600 });
    const meta = actorFrom(c);
    // Sensitive: a fresh authenticator code (two-step accounts) or a password confirmation for this one action.
    await requireStepUp(db, deps, s, body.code, meta, { action: 'settings.customer_registration', targetType: 'setting', targetId: 'customer_registration' });
    await withTx(db, async (tx) => {
      const before = (await tx.query<{ value: string }>(`SELECT value FROM platform_settings WHERE key = 'customer_registration' FOR UPDATE`)).rows[0];
      if (!before) throw new AppError(409, 'SETTING_MISSING', 'The Customer Registration setting is missing (migration 0037).');
      if (before.value === body.state) return;
      await tx.query(`UPDATE platform_settings SET value = $1, updated_by = $2, updated_at = now() WHERE key = 'customer_registration'`, [body.state, s.userId]);
      await audit(tx, { ...meta, action: 'settings.customer_registration_changed', outcome: 'success', targetType: 'setting', targetId: 'customer_registration',
        metadata: { from: before.value, to: body.state, reason: body.reason } });
    });
    return c.json(await view());
  });

  return r;
}
