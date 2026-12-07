import { Hono } from 'hono';
import { z } from 'zod';
import { actorFrom, type AppEnv, type Deps } from '../../context.ts';
import { isUniqueViolation, withTx } from '../../db/pool.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { parseBody } from '../../lib/validate.ts';
import { enforceRateLimit } from '../../middleware/rate-limit.ts';
import { requirePermission } from '../../middleware/rbac.ts';
import { audit } from '../audit/audit.service.ts';
import { idParam, reasonField } from './common.ts';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const branchFields = {
  nameEn: text(1, 200), nameAr: text(1, 200), cityEn: text(1, 100), cityAr: text(1, 100),
  addressEn: text(0, 500).default(''), addressAr: text(0, 500).default(''), sortOrder: z.number().int().min(0).max(10_000).default(0),
};
const COLS: Record<string, string> = {
  nameEn: 'name_en', nameAr: 'name_ar', cityEn: 'city_en', cityAr: 'city_ar', addressEn: 'address_en', addressAr: 'address_ar', sortOrder: 'sort_order',
  regionEn: 'region_en', regionAr: 'region_ar', districtEn: 'district_en', districtAr: 'district_ar', mapUrl: 'map_url', phone: 'phone',
  latitude: 'latitude', longitude: 'longitude', hoursEn: 'hours_en', hoursAr: 'hours_ar',
};
/** Migration 0038: directory fields an administrator may correct (published data; leave empty when unknown). */
const directoryFields = {
  regionEn: text(0, 100).optional(), regionAr: text(0, 100).optional(), districtEn: text(0, 100).optional(), districtAr: text(0, 100).optional(),
  mapUrl: z.string().trim().regex(/^https:\/\/\S+$/).max(1000).nullable().optional(), phone: z.string().trim().regex(/^\+?[0-9 ]{6,20}$/).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(), longitude: z.number().min(-180).max(180).nullable().optional(),
  hoursEn: text(0, 300).optional(), hoursAr: text(0, 300).optional(),
  /** Opening hours are shown to customers only when confirmed (true) by an administrator. */
  hoursVerified: z.boolean().optional(),
};
const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * Collection branches (`branch.manage`). Branches are never deleted (registrations, samples and
 * staff history reference them); deactivation hides them from new registrations and blocks
 * collection there. Pending registrations must be transferred, so deactivating a branch that
 * still has them requires an explicit acknowledgement.
 */
export function adminBranchRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();
  const manage = requirePermission(deps, 'branch.manage');

  const view = async (id?: string) => {
    const { rows } = await db.query(
      `SELECT b.*, p.code AS partner_code, p.name_en AS partner_en, p.name_ar AS partner_ar,
              (SELECT count(*) FROM registrations r WHERE r.branch_id = b.id) AS registrations,
              (SELECT count(*) FROM samples s JOIN registrations r ON r.id = s.registration_id WHERE s.branch_id = b.id AND r.branch_id IS DISTINCT FROM b.id) AS collected_cross_branch,
              (SELECT json_object_agg(k.status, k.n) FROM (SELECT status, count(*)::int AS n FROM kits WHERE branch_id = b.id GROUP BY status) k) AS kits,
              (SELECT count(*) FROM registrations r WHERE r.branch_id = b.id AND r.status IN ('registration_completed', 'awaiting_sample_collection')) AS pending,
              (SELECT count(*) FROM samples s WHERE s.branch_id = b.id AND s.status <> 'rejected') AS collected,
              (SELECT count(*) FROM samples s WHERE s.branch_id = b.id AND date_trunc('month', s.collected_at AT TIME ZONE 'Asia/Riyadh') = date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')) AS collected_month,
              COALESCE((SELECT json_agg(json_build_object('id', u.id, 'email', u.email, 'fullName', u.full_name, 'status', u.status) ORDER BY u.full_name)
                          FROM staff_branch_assignments a JOIN users u ON u.id = a.user_id WHERE a.branch_id = b.id AND a.revoked_at IS NULL), '[]') AS staff,
              (SELECT count(*)::int FROM staff_effective_branches e WHERE e.branch_id = b.id AND e.via_organization) AS staff_via_org
         FROM collection_branches b LEFT JOIN partners p ON p.id = b.partner_id ${id ? 'WHERE b.id = $1' : ''}
        ORDER BY b.active DESC, b.region_key NULLS LAST, b.city_en, b.sort_order, b.name_en`, id ? [id] : []);
    return rows.map((b) => ({
      id: b.id, code: b.code, nameEn: b.name_en, nameAr: b.name_ar, cityEn: b.city_en, cityAr: b.city_ar, addressEn: b.address_en, addressAr: b.address_ar,
      active: b.active, sortOrder: b.sort_order, createdAt: iso(b.created_at), updatedAt: iso(b.updated_at),
      partner: b.partner_code ? { code: b.partner_code, nameEn: b.partner_en, nameAr: b.partner_ar } : null,
      regionKey: b.region_key, regionEn: b.region_en, regionAr: b.region_ar, cityKey: b.city_key, districtEn: b.district_en, districtAr: b.district_ar,
      postalCode: b.postal_code, latitude: b.latitude == null ? null : Number(b.latitude), longitude: b.longitude == null ? null : Number(b.longitude),
      mapUrl: b.map_url, phone: b.phone, categoryEn: b.category_en, categoryAr: b.category_ar, externalRef: b.external_ref,
      hoursEn: b.hours_en, hoursAr: b.hours_ar, hoursVerifiedAt: iso(b.hours_verified_at),
      source: { url: b.source_url, verifiedOn: b.source_verified_on ? String(b.source_verified_on instanceof Date ? b.source_verified_on.toISOString().slice(0, 10) : b.source_verified_on) : null, missingSince: b.source_missing_since ? (b.source_missing_since instanceof Date ? b.source_missing_since.toISOString().slice(0, 10) : String(b.source_missing_since)) : null },
      authorization: { collection: b.traced_collection, dropoff: b.traced_dropoff, home: b.traced_home, authorized: b.active && (b.traced_collection || b.traced_dropoff || b.traced_home), authorizedAt: iso(b.traced_authorized_at) },
      kits: b.kits ?? {},
      stats: { registrations: Number(b.registrations), pending: Number(b.pending), collected: Number(b.collected), collectedThisMonth: Number(b.collected_month), collectedCrossBranch: Number(b.collected_cross_branch) },
      staff: b.staff, staffViaOrganization: b.staff_via_org,
    }));
  };

  r.get('/branches', manage, async (c) => c.json({ items: await view() }));

  r.post('/branches', manage, async (c) => {
    const body = await parseBody(c, z.strictObject({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,32}$/), partnerCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,32}$/).default('WAREED'), ...branchFields }));
    // Phase 9 (I6): every branch belongs to a partner organisation (Wareed unless another is named).
    const partner = (await db.query<{ id: string }>('SELECT id FROM partners WHERE code = $1 AND active', [body.partnerCode])).rows[0];
    if (!partner) throw new AppError(422, 'PARTNER_UNKNOWN', 'Choose an existing partner organisation.');
    await enforceRateLimit(db, { key: `admin_branch:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    try {
      const id = await withTx(db, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO collection_branches (code, name_en, name_ar, city_en, city_ar, address_en, address_ar, sort_order, partner_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [body.code, body.nameEn, body.nameAr, body.cityEn, body.cityAr, body.addressEn, body.addressAr, body.sortOrder, partner.id]);
        await audit(tx, { ...actorFrom(c), action: 'branch.created', outcome: 'success', targetType: 'branch', targetId: rows[0]!.id, metadata: { code: body.code } });
        return rows[0]!.id;
      });
      return c.json({ branch: (await view(id))[0] }, 201);
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(409, 'BRANCH_CODE_IN_USE', 'A branch with this code already exists.');
      throw err;
    }
  });

  // The code is a permanent reference (CLI, reports), so it can't be edited.
  r.patch('/branches/:id', manage, async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.strictObject({
      nameEn: branchFields.nameEn.optional(), nameAr: branchFields.nameAr.optional(), cityEn: branchFields.cityEn.optional(), cityAr: branchFields.cityAr.optional(),
      addressEn: text(0, 500).optional(), addressAr: text(0, 500).optional(), sortOrder: z.number().int().min(0).max(10_000).optional(), ...directoryFields,
    }).refine((b) => Object.keys(b).length > 0, { message: 'NO_CHANGES' }));
    await enforceRateLimit(db, { key: `admin_branch:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    await withTx(db, async (tx) => {
      const before = (await tx.query('SELECT * FROM collection_branches WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!before) throw Errors.notFound();
      const sets: string[] = [];
      const params: unknown[] = [id];
      const changed: string[] = [];
      for (const [k, v] of Object.entries(body)) {
        if (k === 'hoursVerified' || v === undefined || (before[COLS[k]!] == null ? null : String(before[COLS[k]!])) === (v == null ? null : String(v))) continue;
        params.push(v);
        sets.push(`${COLS[k]} = $${params.length}`);
        changed.push(k);
      }
      // Changing the hours clears their verification unless this same request confirms them.
      const hoursChanged = changed.includes('hoursEn') || changed.includes('hoursAr');
      const verify = body.hoursVerified ?? (hoursChanged ? false : undefined);
      if (verify !== undefined && verify !== (before.hours_verified_at !== null)) {
        if (verify && !(body.hoursEn ?? before.hours_en) && !(body.hoursAr ?? before.hours_ar)) throw new AppError(422, 'HOURS_EMPTY', 'Enter the opening hours before confirming them.');
        sets.push(verify ? 'hours_verified_at = now()' : 'hours_verified_at = NULL');
        changed.push(verify ? 'hoursVerified' : 'hoursUnverified');
      }
      if (!changed.length) throw new AppError(422, 'NO_CHANGES', 'Nothing was changed.');
      await tx.query(`UPDATE collection_branches SET ${sets.join(', ')} WHERE id = $1`, params);
      await audit(tx, { ...actorFrom(c), action: 'branch.updated', outcome: 'success', targetType: 'branch', targetId: id, metadata: { changed } });
    });
    return c.json({ branch: (await view(id))[0] });
  });

  // Migration 0038: TRACED authorisation per service. Listing on the partner's website never authorises a branch; an
  // administrator approves it here (audited). Staff with organisation-wide access gain or lose the branch automatically.
  r.post('/branches/:id/authorization', manage, requirePermission(deps, 'branch.authorize'), async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.strictObject({ collection: z.boolean(), dropoff: z.boolean(), home: z.boolean(), reason: reasonField }));
    await enforceRateLimit(db, { key: `admin_branch:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    await withTx(db, async (tx) => {
      const b = (await tx.query<{ code: string; partner_id: string | null; traced_collection: boolean; traced_dropoff: boolean; traced_home: boolean }>(
        'SELECT code, partner_id, traced_collection, traced_dropoff, traced_home FROM collection_branches WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!b) throw Errors.notFound();
      if (!b.partner_id) throw new AppError(422, 'BRANCH_HAS_NO_PARTNER', 'This branch is not linked to a partner organisation.');
      const before = { collection: b.traced_collection, dropoff: b.traced_dropoff, home: b.traced_home };
      const after = { collection: body.collection, dropoff: body.dropoff, home: body.home };
      if (JSON.stringify(before) === JSON.stringify(after)) throw new AppError(422, 'NO_CHANGES', 'Nothing was changed.');
      const any = after.collection || after.dropoff || after.home;
      await tx.query(
        `UPDATE collection_branches SET traced_collection = $2, traced_dropoff = $3, traced_home = $4,
                traced_authorized_at = CASE WHEN $5 THEN coalesce(traced_authorized_at, now()) ELSE NULL END,
                traced_authorized_by = CASE WHEN $5 THEN coalesce(traced_authorized_by, $6) ELSE NULL END WHERE id = $1`,
        [id, after.collection, after.dropoff, after.home, any, c.get('session')!.userId]);
      if (!any) await tx.query('UPDATE collection_sessions SET expires_at = now() WHERE branch_id = $1 AND completed_at IS NULL AND expires_at > now()', [id]);
      await audit(tx, { ...actorFrom(c), action: any ? 'branch.authorization_changed' : 'branch.authorization_withdrawn', outcome: 'success', targetType: 'branch', targetId: id, metadata: { code: b.code, before, after, reason: body.reason } });
    });
    return c.json({ branch: (await view(id))[0] });
  });

  // Branch audit history (activation, authorisation, edits, imports) and recent collection activity (no personal data).
  r.get('/branches/:id/history', manage, async (c) => {
    const id = idParam(c);
    if (!(await db.query('SELECT 1 FROM collection_branches WHERE id = $1', [id])).rowCount) throw Errors.notFound();
    const events = (await db.query(
      `SELECT a.action, a.outcome, a.occurred_at, a.actor_role, u.email AS actor, a.metadata FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.target_type = 'branch' AND a.target_id = $1 ORDER BY a.chain_seq DESC LIMIT 200`, [id])).rows;
    const activity = (await db.query(
      `SELECT to_char(s.collected_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') AS day, count(*)::int AS collected,
              count(*) FILTER (WHERE r.branch_id IS DISTINCT FROM s.branch_id)::int AS cross_branch
         FROM samples s JOIN registrations r ON r.id = s.registration_id WHERE s.branch_id = $1 AND s.collected_at > now() - interval '90 days'
        GROUP BY 1 ORDER BY 1 DESC`, [id])).rows;
    return c.json({
      events: events.map((e) => ({ action: e.action, outcome: e.outcome, at: iso(e.occurred_at), role: e.actor_role, by: e.actor, reason: e.metadata?.reason ?? null, details: e.metadata })),
      activity: activity.map((x) => ({ day: x.day, collected: x.collected, crossBranch: x.cross_branch })),
    });
  });

  // CSV export of the branch directory (no personal data). Spreadsheet formula characters are neutralised.
  r.get('/branches/export.csv', manage, async (c) => {
    const items = await view();
    const cols = ['code', 'partner', 'nameEn', 'nameAr', 'regionEn', 'regionAr', 'cityEn', 'cityAr', 'districtEn', 'districtAr', 'addressEn', 'addressAr', 'postalCode',
      'latitude', 'longitude', 'mapUrl', 'phone', 'hoursEn', 'hoursAr', 'hoursVerified', 'active', 'tracedCollection', 'tracedDropoff', 'tracedHome', 'authorized',
      'kitsAvailable', 'registrations', 'collected', 'externalRef', 'sourceVerifiedOn', 'sourceMissingSince'];
    const lines = items.map((b) => [b.code, b.partner?.code, b.nameEn, b.nameAr, b.regionEn, b.regionAr, b.cityEn, b.cityAr, b.districtEn, b.districtAr, b.addressEn, b.addressAr,
      b.postalCode, b.latitude, b.longitude, b.mapUrl, b.phone, b.hoursEn, b.hoursAr, Boolean(b.hoursVerifiedAt), b.active, b.authorization.collection, b.authorization.dropoff,
      b.authorization.home, b.authorization.authorized, (b.kits as Record<string, number>).received ?? 0, b.stats.registrations, b.stats.collected, b.externalRef, b.source.verifiedOn,
      b.source.missingSince].map(csvCell).join(','));
    await audit(db, { ...actorFrom(c), action: 'branch.exported', outcome: 'success', targetType: 'branch', metadata: { rows: items.length } });
    return c.body(`\ufeff${[cols.join(','), ...lines].join('\r\n')}\r\n`, 200, {
      'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="TRACED-branches-${new Date().toISOString().slice(0, 10)}.csv"`,
    });
  });

  r.post('/branches/:id/status', manage, async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.strictObject({ active: z.boolean(), reason: reasonField, acknowledgePending: z.boolean().default(false) }));
    await enforceRateLimit(db, { key: `admin_branch:user:${c.get('session')!.userId}`, limit: 60, windowSeconds: 3600 });
    const result = await withTx(db, async (tx) => {
      const b = (await tx.query<{ active: boolean; code: string }>('SELECT active, code FROM collection_branches WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!b) throw Errors.notFound();
      if (b.active === body.active) throw new AppError(409, 'STATUS_UNCHANGED', 'The branch already has this status.');
      const pending = Number((await tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM registrations WHERE branch_id = $1 AND status IN ('registration_completed', 'awaiting_sample_collection')`, [id])).rows[0]!.n);
      if (!body.active && pending > 0 && !body.acknowledgePending) {
        throw new AppError(409, 'BRANCH_HAS_PENDING', 'This branch still has registrations awaiting collection. Transfer them, or confirm that you understand they can’t be collected here.', { pending });
      }
      if (!body.active) {
        // Close open collection sessions at this branch; collection re-checks the branch is active.
        await tx.query('UPDATE collection_sessions SET expires_at = now() WHERE branch_id = $1 AND completed_at IS NULL AND expires_at > now()', [id]);
      }
      await tx.query('UPDATE collection_branches SET active = $2 WHERE id = $1', [id, body.active]);
      await audit(tx, { ...actorFrom(c), action: body.active ? 'branch.activated' : 'branch.deactivated', outcome: 'success', targetType: 'branch', targetId: id, metadata: { code: b.code, reason: body.reason, pendingRegistrations: pending } });
      return { pending };
    });
    return c.json({ branch: (await view(id))[0], pendingRegistrations: result.pending });
  });

  return r;
}
