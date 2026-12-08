import { kitDetails } from './kit-details.ts';
import { isDefaultKitLabelLayout, type KitLabelLayoutId, type KitLabelResolution, KIT_LABEL_LAYOUTS, KIT_LABEL_RESOLUTIONS, kitLabelLayoutCatalog, kitLabelLayoutOptions, kitLabelSvg, kitLabelsPdf, LAYOUT_SIZES } from './label-pdf.ts';
import { Hono } from 'hono';
import { z } from 'zod';
import { actorFrom, type AppContext, type AppEnv, type Deps } from '../../context.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { check, parseBody } from '../../lib/validate.ts';
import { enforceRateLimit } from '../../middleware/rate-limit.ts';
import { requirePermission } from '../../middleware/rbac.ts';
import { audit } from '../audit/audit.service.ts';
import { renderQrPng, renderQrSvg } from '../qr/qr.service.ts';
import {
  allocateKits, allocateKitsToOrganization, dispatchKits, KIT_ORGANIZATIONS, transferKits, KIT_LABEL_SIZES, KIT_STATUSES, kitRecord, kitStats, listBatches, listKits, markKits, receiveKits, recoverKit, recordKitLabelPrints, scanKit, staffKits, staffKitSummary, unallocateKits,
} from './inventory.ts';
import { generateKits, kitQrUrl, kitToken, resolveKit } from './kits.ts';

const uuid = z.uuid();
const idParam = (c: AppContext) => {
  const id = c.req.param('id');
  if (!id || !uuid.safeParse(id).success) throw Errors.notFound();
  return id;
};
const kitIds = z.array(uuid).min(1).max(1000);
const reason = z.string().trim().min(5).max(500);
const date = z.iso.date().optional();

/** LinusBio MENA administrators (kit.manage): generation, labels, allocation, dispatch, status, scan. */
/** K3: what a Kit Details view disclosed (for the audit entry). */
const kitDetailsFields = (d: { permissions: { fullIdentity: boolean; audit: boolean } }) =>
  ['kit.record', 'order.identifiers', 'order.indicators', 'sample.custody', 'report.status', ...(d.permissions.fullIdentity ? ['patient.name', 'patient.birth', 'representative.contact'] : ['patient.initials']), ...(d.permissions.audit ? ['audit.entries'] : [])];

export function adminKitRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const { db } = deps;
  const manage = requirePermission(deps, 'kit.manage');
  const limit = (c: AppContext, key: string, n = 120) => enforceRateLimit(db, { key: `kit_${key}:user:${c.get('session')!.userId}`, limit: n, windowSeconds: 3600 });

  r.get('/kits/stats', manage, async (c) => c.json({ stats: await kitStats(db) }));

  r.get('/kits', manage, async (c) => {
    const q = check(z.strictObject({
      status: z.enum(KIT_STATUSES).optional(), batchId: uuid.optional(), partner: z.string().trim().max(32).optional(), branchId: uuid.optional(),
      q: z.string().trim().max(60).optional(), createdFrom: date, createdTo: date, dispatchedFrom: date, dispatchedTo: date, page: z.coerce.number().int().min(1).max(10000).optional(),
    }), c.req.query());
    return c.json(await listKits(db, q));
  });

  r.get('/kits/batches', manage, async (c) => c.json({ items: await listBatches(db) }));

  r.post('/kits/batches', manage, async (c) => {
    const body = await parseBody(c, z.strictObject({ quantity: z.number().int().min(1).max(1000), note: z.string().trim().max(500).optional() }));
    await limit(c, 'generate', 30);
    return c.json(await generateKits(deps, c.get('session')!.userId, body.quantity, body.note || null, actorFrom(c)), 201);
  });

  /** Branches kits may be allocated to: active, TRACED-authorised, of an active partner. */
  r.get('/kits/branches', manage, async (c) => {
    const { rows } = await db.query(
      `SELECT b.id, b.code, b.name_en, b.name_ar, b.city_en, b.city_ar, b.region_en, b.region_ar, p.code AS partner FROM collection_branches b JOIN partners p ON p.id = b.partner_id
        WHERE b.active AND p.active AND p.code = ANY($1::text[]) AND (b.traced_collection OR b.traced_dropoff OR b.traced_home) ORDER BY p.code, b.region_key NULLS LAST, b.city_en, b.sort_order, b.code`, [[...KIT_ORGANIZATIONS]]);
    const orgs = (await db.query('SELECT code, name_en, name_ar FROM partners WHERE active AND code = ANY($1::text[]) ORDER BY code', [[...KIT_ORGANIZATIONS]])).rows;
    return c.json({
      items: rows.map((x) => ({ id: x.id, code: x.code, nameEn: x.name_en, nameAr: x.name_ar, cityEn: x.city_en, cityAr: x.city_ar, regionEn: x.region_en, regionAr: x.region_ar, partner: x.partner })),
      organizations: orgs.map((o) => ({ code: o.code, nameEn: o.name_en, nameAr: o.name_ar })),
    });
  });

  // 7 Dec 2026: QR layouts and printer resolutions for physical testing (45 x 25 mm only). Omitted = the unchanged
  // default layout. The options change only the drawing: same Kit ID, same permanent QR content, same print record.
  const layoutFields = { layout: z.enum(KIT_LABEL_LAYOUTS).optional(), resolution: z.enum(KIT_LABEL_RESOLUTIONS).optional() };
  const labelBody = z.strictObject({ kitIds, size: z.enum(KIT_LABEL_SIZES), reason: z.string().trim().max(500).optional(), ...layoutFields });
  const layoutOf = (b: { size: string; layout?: KitLabelLayoutId; resolution?: KitLabelResolution }) => {
    if (isDefaultKitLabelLayout(b.layout, b.resolution)) return undefined;
    if (!(LAYOUT_SIZES as readonly string[]).includes(b.size)) throw new AppError(422, 'LABEL_LAYOUT_INVALID', 'QR layouts and printer resolutions apply to the 45 x 25 mm label only.');
    return { layout: b.layout ?? 'original', resolution: b.resolution ?? 'exact' };
  };
  const layoutSuffix = (l?: { layout: string; resolution: string }) => (l ? `-${l.layout}${l.resolution === 'exact' ? '' : `-${l.resolution}dpi`}` : '');

  /** Label data for one batch or a list of kits: Kit IDs only (never personal data). */
  r.get('/kits/labels', manage, async (c) => {
    const q = check(z.strictObject({ batchId: uuid.optional(), ids: z.string().max(40_000).optional() }), c.req.query());
    const ids = q.ids ? q.ids.split(',').filter(Boolean) : [];
    if (!q.batchId && !ids.length) throw new AppError(422, 'KIT_SELECTION_INVALID', 'Choose a batch or kits.');
    if (ids.some((i) => !uuid.safeParse(i).success) || ids.length > 1000) throw new AppError(422, 'KIT_SELECTION_INVALID', 'Choose a batch or kits.');
    const { rows } = await db.query(
      `SELECT k.id, k.kit_code, k.status, (SELECT count(*)::int FROM kit_label_prints lp WHERE lp.kit_id = k.id) AS prints
         FROM kits k WHERE ($1::uuid IS NOT NULL AND k.batch_id = $1) OR k.id = ANY($2::uuid[]) ORDER BY k.kit_seq LIMIT 1000`, [q.batchId ?? null, ids]);
    // QR geometry of every layout, from a placeholder of the real QR content's length (same QR version, no token).
    const geometryText = kitQrUrl(deps.config.appOrigin, `k1_${'A'.repeat(43)}`);
    return c.json({
      sizes: KIT_LABEL_SIZES, layoutSizes: LAYOUT_SIZES, resolutions: KIT_LABEL_RESOLUTIONS, layouts: kitLabelLayoutCatalog(geometryText),
      items: rows.map((x) => ({ id: x.id, kitId: x.kit_code, status: x.status, prints: x.prints })),
    });
  });

  // Milestone 4: actual-size label PDF (one page per label) for individual or batch download. A download is a print:
  // it is recorded, and a reprint needs a reason. The QR is the kit's own permanent QR.
  r.post('/kits/labels.pdf', manage, async (c) => {
    const body = await parseBody(c, labelBody);
    const layout = layoutOf(body);
    await limit(c, 'label', 200);
    await recordKitLabelPrints(deps, c.get('session')!, body.kitIds, body.size, body.reason, actorFrom(c), layout);
    const { rows } = await db.query<{ id: string; kit_code: string }>('SELECT id, kit_code FROM kits WHERE id = ANY($1::uuid[]) ORDER BY kit_seq', [body.kitIds]);
    const labels = [];
    for (const k of rows) labels.push({ kitId: k.kit_code, qrText: kitQrUrl(deps.config.appOrigin, (await kitToken(db, deps, k.id))!) });
    const pdf = layout ? kitLabelsPdf(labels, body.size, kitLabelLayoutOptions(layout.layout as KitLabelLayoutId, layout.resolution as KitLabelResolution)) : kitLabelsPdf(labels, body.size);
    c.header('Content-Type', 'application/pdf');
    c.header('Cache-Control', 'no-store, private');
    c.header('Content-Disposition', `attachment; filename="TRACED-kit-labels-${body.size}${layoutSuffix(layout)}-${rows.length === 1 ? rows[0]!.kit_code : `${rows.length}-kits`}.pdf"`);
    return c.body(new Uint8Array(pdf));
  });

  r.post('/kits/label-print', manage, async (c) => {
    const body = await parseBody(c, labelBody);
    const layout = layoutOf(body);
    await limit(c, 'label', 200);
    return c.json(await recordKitLabelPrints(deps, c.get('session')!, body.kitIds, body.size, body.reason, actorFrom(c), layout));
  });

  // 7 Dec 2026: on-screen preview (and browser print) of one kit's label in a chosen layout, at its physical size.
  // Viewing is not printing: nothing is recorded (the print button records the print).
  r.get('/kits/:id/label.svg', manage, async (c) => {
    const id = idParam(c);
    const q = check(z.strictObject({ size: z.enum(KIT_LABEL_SIZES), ...layoutFields }), c.req.query());
    const layout = layoutOf(q);
    await limit(c, 'qr_image', 3000);
    const k = (await db.query<{ kit_code: string }>('SELECT kit_code FROM kits WHERE id = $1', [id])).rows[0];
    const token = k ? await kitToken(db, deps, id) : null;
    if (!k || !token) throw Errors.notFound();
    const svg = kitLabelSvg({ kitId: k.kit_code, qrText: kitQrUrl(deps.config.appOrigin, token) }, q.size,
      layout ? kitLabelLayoutOptions(layout.layout as KitLabelLayoutId, layout.resolution as KitLabelResolution) : {});
    return c.body(svg, 200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store', 'Content-Disposition': `inline; filename="KIT-${k.kit_code}-label.svg"` });
  });

  r.post('/kits/allocate', manage, async (c) => {
    // Migration 0038: either one branch (branchId) or a whole organisation (organizationCode: "Wareed – All Branches").
    const body = await parseBody(c, z.strictObject({ kitIds, branchId: uuid.optional(), organizationCode: z.enum(KIT_ORGANIZATIONS).optional() })
      .refine((b) => Boolean(b.branchId) !== Boolean(b.organizationCode), { message: 'TARGET_REQUIRED' }));
    await limit(c, 'allocate');
    return c.json(body.organizationCode
      ? await allocateKitsToOrganization(deps, c.get('session')!, body.kitIds, body.organizationCode, actorFrom(c))
      : await allocateKits(deps, c.get('session')!, body.kitIds, body.branchId!, actorFrom(c)));
  });
  r.post('/kits/transfer', manage, async (c) => {
    const body = await parseBody(c, z.strictObject({ kitIds, toBranchId: uuid, reason }));
    await limit(c, 'allocate');
    return c.json(await transferKits(deps, c.get('session')!, body.kitIds, body.toBranchId, body.reason, actorFrom(c)));
  });
  r.post('/kits/unallocate', manage, async (c) => {
    const body = await parseBody(c, z.strictObject({ kitIds, reason }));
    await limit(c, 'allocate');
    return c.json(await unallocateKits(deps, c.get('session')!, body.kitIds, body.reason, actorFrom(c)));
  });
  r.post('/kits/dispatch', manage, async (c) => {
    const body = await parseBody(c, z.strictObject({ kitIds, shipmentRef: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9/._ -]{1,59}$/).optional(), note: z.string().trim().max(500).optional(), branchId: uuid.optional(), organizationCode: z.string().trim().regex(/^[A-Z0-9-]{2,32}$/).optional() }));
    await limit(c, 'dispatch');
    return c.json(await dispatchKits(deps, c.get('session')!, body.kitIds, body.shipmentRef ?? null, body.note || null, actorFrom(c), body.branchId ?? null, body.organizationCode ?? null));
  });
  r.post('/kits/mark', manage, async (c) => {
    const body = await parseBody(c, z.strictObject({ kitIds, status: z.enum(['damaged', 'missing', 'revoked']), reason }));
    await limit(c, 'mark');
    return c.json(await markKits(deps, c.get('session')!, body.kitIds, body.status, body.reason, actorFrom(c)));
  });

  // K2 (D9): an administrator recovers a quarantined (missing) kit after confirming it is unused and uncompromised.
  r.post('/kits/:id/recover', manage, async (c) => {
    const id = c.req.param('id');
    if (!z.uuid().safeParse(id).success) throw Errors.notFound();
    const body = await parseBody(c, z.strictObject({ reason: z.string().trim().min(10).max(500), confirmUnused: z.literal(true), confirmUncompromised: z.literal(true) }));
    return c.json(await recoverKit(deps, c.get('session')!, id, body.reason, actorFrom(c)));
  });

  r.post('/kits/scan', manage, async (c) => {
    const { code } = await parseBody(c, z.strictObject({ code: z.string().trim().min(1).max(300) }));
    await limit(c, 'scan', 600);
    const out = await scanKit(db, deps, code);
    // K3: the central Kit Details (everything linked to this Kit ID, by permission) comes with the record.
    const details = await kitDetails(db, c.get('session')!, out.kit.id, out.record.kit.kitId);
    await audit(db, { ...actorFrom(c), action: 'kit.viewed', outcome: 'success', targetType: 'kit', targetId: out.kit.id, fieldsAccessed: kitDetailsFields(details),
      metadata: { identifiedBy: out.kit.identifiedBy, kitId: out.record.kit.kitId } });
    return c.json({ ...out.record, details });
  });

  r.get('/kits/:id', manage, async (c) => {
    const id = idParam(c);
    const rec = await kitRecord(db, id);
    const details = await kitDetails(db, c.get('session')!, id, rec.kit.kitId); // K3
    await audit(db, { ...actorFrom(c), action: 'kit.viewed', outcome: 'success', targetType: 'kit', targetId: id, fieldsAccessed: kitDetailsFields(details), metadata: { kitId: rec.kit.kitId } });
    return c.json({ ...rec, details });
  });

  for (const fmt of ['png', 'svg'] as const) {
    r.get(`/kits/:id/qr.${fmt}`, manage, async (c) => {
      const id = idParam(c);
      await limit(c, 'qr_image', 3000);
      const k = (await db.query<{ kit_code: string }>('SELECT kit_code FROM kits WHERE id = $1', [id])).rows[0];
      const token = k ? await kitToken(db, deps, id) : null;
      if (!k || !token) throw Errors.notFound();
      const url = kitQrUrl(deps.config.appOrigin, token);
      const download = c.req.query('download') === '1';
      const headers = { 'Cache-Control': 'no-store', 'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="KIT-${k.kit_code}.${fmt}"` };
      return fmt === 'png'
        ? c.body(new Uint8Array(await renderQrPng(url, 600)), 200, { ...headers, 'Content-Type': 'image/png' })
        : c.body(await renderQrSvg(url), 200, { ...headers, 'Content-Type': 'image/svg+xml' });
    });
  }
  return r;
}

/** Partner staff (kit.receive): kits at their own branches, scan, confirm receipt. */
export function staffKitRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const { db } = deps;
  const receive = requirePermission(deps, 'kit.receive');

  r.get('/kits', receive, async (c) => c.json({ items: await staffKits(db, c.get('session')!.userId) }));
  // D16: Partner inventory counts for the staff member's own branches (database counts, branch isolation).
  r.get('/kits/summary', receive, async (c) => c.json(await staffKitSummary(db, c.get('session')!.userId)));

  /** Looks up one scanned / typed kit among the staff member's own branches' kits. Changes nothing. Another branch's or
   *  partner's kit answers exactly like an unknown label. */
  r.post('/kits/receipt-lookup', receive, async (c) => {
    const body = await parseBody(c, z.strictObject({ code: z.string().trim().min(1).max(300) }));
    await enforceRateLimit(db, { key: `kit_receipt_lookup:user:${c.get('session')!.userId}`, limit: 600, windowSeconds: 3600 });
    const k = await resolveKit(db, deps, body.code);
    const kit = k ? (await staffKits(db, c.get('session')!.userId)).find((x) => x.id === k.id) : undefined;
    if (!kit) throw new AppError(404, 'KIT_NOT_RECOGNISED', 'This is not a recognised TRACED kit label.');
    return c.json({ kit });
  });

  r.post('/kits/receive', receive, async (c) => {
    const body = await parseBody(c, z.strictObject({ kitIds: kitIds.optional(), code: z.string().trim().min(1).max(300).optional() }));
    await enforceRateLimit(db, { key: `kit_receive:user:${c.get('session')!.userId}`, limit: 600, windowSeconds: 3600 });
    let ids = body.kitIds ?? [];
    if (body.code) {
      const k = await resolveKit(db, deps, body.code);
      if (!k) throw new AppError(404, 'KIT_NOT_RECOGNISED', 'This is not a recognised TRACED kit label.');
      ids = [...ids, k.id];
    }
    if (!ids.length) throw new AppError(422, 'KIT_SELECTION_INVALID', 'Scan a kit or select kits.');
    return c.json(await receiveKits(deps, c.get('session')!, ids, actorFrom(c)));
  });
  return r;
}
