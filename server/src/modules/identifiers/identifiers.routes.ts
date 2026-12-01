import { Hono } from 'hono';
import { z } from 'zod';
import { actorFrom, type AppContext, type AppEnv, type Deps } from '../../context.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { parseBody } from '../../lib/validate.ts';
import { enforceRateLimit } from '../../middleware/rate-limit.ts';
import { requirePermission } from '../../middleware/rbac.ts';
import { audit } from '../audit/audit.service.ts';
import { orderIdentifiers, recordLisId, recordPartnerRef } from './identifiers.service.ts';
import { linkKitToSession, linkPartnerAndKit, lookupKitForStaff, sessionOrderDetails } from './kit-link.ts';

const uuid = z.uuid();
const idParam = (c: AppContext, name = 'id') => {
  const id = c.req.param(name);
  if (!id || !uuid.safeParse(id).success) throw Errors.notFound();
  return id;
};
const refBody = (key: 'externalRef' | 'lisId') => z.strictObject({ [key]: z.string().trim().min(2).max(40), correctionReason: z.string().trim().max(500).optional() });

/** Partner (collection) staff: their own reference number for the order of a collection session. */
export function staffIdentifierRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  r.post('/collection-sessions/:id/partner-ref', requirePermission(deps, 'partner_ref.record'), async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, refBody('externalRef')) as { externalRef: string; correctionReason?: string };
    await enforceRateLimit(deps.db, { key: `partner_ref:user:${c.get('session')!.userId}`, limit: 120, windowSeconds: 3600 });
    return c.json(await recordPartnerRef(deps, c.get('session')!, id, body.externalRef, body.correctionReason, actorFrom(c)));
  });

  // Phase 9 Package 2C: link the permanent Kit QR to the scanned order; read-only order consent/questionnaire status.
  const link = requirePermission(deps, 'kit.link');
  r.post('/collection-sessions/:id/kit', link, async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.strictObject({ code: z.string().trim().min(1).max(300), replaceReason: z.string().trim().max(500).optional() }));
    await enforceRateLimit(deps.db, { key: `kit_link:user:${c.get('session')!.userId}`, limit: 240, windowSeconds: 3600 });
    return c.json(await linkKitToSession(deps, c.get('session')!, id, body.code, body.replaceReason, actorFrom(c)));
  });
  // Single "Link kit" action: Partner ID (first) + permanent kit, saved together in one transaction or not at all.
  r.post('/collection-sessions/:id/link', link, requirePermission(deps, 'partner_ref.record'), async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.strictObject({
      partnerRef: z.string().trim().min(2).max(40), code: z.string().trim().min(1).max(300),
      replaceReason: z.string().trim().max(500).optional(), partnerRefCorrectionReason: z.string().trim().max(500).optional(),
    }));
    await enforceRateLimit(deps.db, { key: `kit_link:user:${c.get('session')!.userId}`, limit: 240, windowSeconds: 3600 });
    return c.json(await linkPartnerAndKit(deps, c.get('session')!, id, body, actorFrom(c)));
  });
  r.get('/collection-sessions/:id/order', link, async (c) => {
    const id = idParam(c);
    await enforceRateLimit(deps.db, { key: `order_view:user:${c.get('session')!.userId}`, limit: 600, windowSeconds: 3600 });
    return c.json({ order: await sessionOrderDetails(deps, c.get('session')!, id, actorFrom(c)) });
  });
  r.post('/kits/lookup', link, async (c) => {
    const body = await parseBody(c, z.strictObject({ code: z.string().trim().min(1).max(300) }));
    await enforceRateLimit(deps.db, { key: `kit_lookup:user:${c.get('session')!.userId}`, limit: 600, windowSeconds: 3600 });
    return c.json(await lookupKitForStaff(deps, c.get('session')!, body.code, actorFrom(c)));
  });
  return r;
}

/** Laboratory operators: the laboratory's own LIS/accession ID for a received sample. */
export function labIdentifierRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  r.post('/samples/:id/lis-id', requirePermission(deps, 'lab.accession'), async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, refBody('lisId')) as { lisId: string; correctionReason?: string };
    await enforceRateLimit(deps.db, { key: `lis_id:user:${c.get('session')!.userId}`, limit: 300, windowSeconds: 3600 });
    return c.json(await recordLisId(deps, c.get('session')!, id, body.lisId, body.correctionReason, actorFrom(c)));
  });
  return r;
}

/** Administrators: linked identifiers of an order; partner organisations; laboratories and their staff. */
export function adminIdentifierRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const { db } = deps;
  const orgs = requirePermission(deps, 'org.manage');

  r.get('/registrations/:id/identifiers', requirePermission(deps, 'registration.read_full'), async (c) => {
    const id = idParam(c);
    const out = await orderIdentifiers(db, id);
    await audit(db, { ...actorFrom(c), action: 'order.identifiers_viewed', outcome: 'success', targetType: 'registration', targetId: id });
    return c.json({ identifiers: out });
  });

  r.get('/partners', orgs, async (c) => {
    const { rows } = await db.query(
      `SELECT p.id, p.code, p.name_en, p.name_ar, p.active, p.ref_pattern,
              count(b.id)::int AS branches, count(b.id) FILTER (WHERE b.traced_collection OR b.traced_dropoff OR b.traced_home)::int AS authorised_branches
         FROM partners p LEFT JOIN collection_branches b ON b.partner_id = p.id GROUP BY p.id ORDER BY p.code`);
    return c.json({ items: rows.map((x) => ({ id: x.id, code: x.code, nameEn: x.name_en, nameAr: x.name_ar, active: x.active, refPattern: x.ref_pattern, branches: x.branches, authorisedBranches: x.authorised_branches })) });
  });

  r.get('/laboratories', orgs, async (c) => {
    const { rows } = await db.query(
      `SELECT l.id, l.code, l.name, l.country, l.active, l.lis_pattern,
              coalesce(json_agg(json_build_object('userId', u.id, 'email', u.email)) FILTER (WHERE u.id IS NOT NULL), '[]') AS operators
         FROM laboratories l LEFT JOIN staff_lab_assignments a ON a.laboratory_id = l.id AND a.revoked_at IS NULL LEFT JOIN users u ON u.id = a.user_id
        GROUP BY l.id ORDER BY l.code`);
    return c.json({ items: rows.map((x) => ({ id: x.id, code: x.code, name: x.name, country: x.country, active: x.active, lisPattern: x.lis_pattern, operators: x.operators })) });
  });

  r.post('/laboratories/:id/operators', orgs, async (c) => {
    const labId = idParam(c);
    const { userId } = await parseBody(c, z.strictObject({ userId: uuid }));
    const lab = (await db.query('SELECT 1 FROM laboratories WHERE id = $1 AND active', [labId])).rowCount;
    if (!lab) throw Errors.notFound();
    const isOperator = (await db.query(`SELECT 1 FROM user_roles WHERE user_id = $1 AND role_key = 'lab_operator'`, [userId])).rowCount;
    if (!isOperator) throw new AppError(422, 'NOT_A_LAB_OPERATOR', 'Only laboratory operator accounts can be assigned to a laboratory.');
    await db.query(`INSERT INTO staff_lab_assignments (user_id, laboratory_id, assigned_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [userId, labId, c.get('session')!.userId]);
    await audit(db, { ...actorFrom(c), action: 'laboratory.operator_assigned', outcome: 'success', targetType: 'user', targetId: userId, metadata: { laboratoryId: labId } });
    return c.json({ status: 'assigned' });
  });

  r.post('/laboratories/:id/operators/:userId/revoke', orgs, async (c) => {
    const labId = idParam(c);
    const userId = idParam(c, 'userId');
    await parseBody(c, z.strictObject({}));
    const res = await db.query('UPDATE staff_lab_assignments SET revoked_at = now() WHERE laboratory_id = $1 AND user_id = $2 AND revoked_at IS NULL', [labId, userId]);
    if (!res.rowCount) throw Errors.notFound();
    await audit(db, { ...actorFrom(c), action: 'laboratory.operator_revoked', outcome: 'success', targetType: 'user', targetId: userId, metadata: { laboratoryId: labId } });
    return c.json({ status: 'revoked' });
  });
  return r;
}
