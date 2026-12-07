import type pg from 'pg';
import { withTx, type Queryable } from '../../db/pool.ts';
import { audit } from '../audit/audit.service.ts';

// Migration 0038 (8 Dec 2026): imports a partner's published branch directory (docs/wareed/wareed-branches.json, built by
// scripts/wareed-branches/build.mjs) into the ONE central branch table. Rules:
//   * matching key: the partner's own stable branch reference (`external_ref`, Wareed: the Google Place ID), so running the
//     import again never duplicates a branch; a branch imported earlier from the old Phase 9 CSV (no reference yet) is
//     adopted when its published Arabic name is the same;
//   * NEW branches arrive INACTIVE with every TRACED authorisation flag OFF (listing on the partner's website is not a
//     TRACED authorisation) and get a permanent code (WAR-001, WAR-002, ...) that is never reused;
//   * EXISTING branches: only the published directory fields are refreshed. Activation, authorisation, opening hours,
//     staff, kits, registrations and history are never touched;
//   * a branch that is no longer listed is flagged (source_missing_since), never deleted or deactivated;
//   * the dry run produces the same change report without writing anything, for review before the real import.

export type DirectoryBranch = {
  external_ref: string; wpsl_store_id?: number | null; name_en: string; name_ar: string;
  region_key: string; region_en: string; region_ar: string; city_key: string; city_en: string; city_ar: string;
  district_en?: string; district_ar?: string; address_en?: string; address_ar?: string; postal_code?: string;
  latitude?: number | null; longitude?: number | null; map_url?: string; locator_map_url?: string; phone?: string;
  category_en?: string; category_ar?: string; source_url?: string; last_verified?: string;
};
export type DirectoryFile = { organization: { code: string }; branches: DirectoryBranch[] };

type Change = { code: string | null; externalRef: string; nameEn: string; nameAr: string; cityEn: string; fields?: string[]; how?: string };
export type DirectoryReport = {
  partner: string; dryRun: boolean; read: number;
  added: Change[]; updated: Change[]; unchanged: number; noLongerListed: Change[]; relisted: Change[]; problems: string[];
  /** Branches imported earlier without a reference that no published record matched unambiguously: kept as they are, for review. */
  earlierNotMatched: Change[];
};

const norm = (s: string) => s.replace(/[ً-ْـ]/g, '').replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/[٠-٩0-9]/g, '').replace(/فرع|مختبرات|وريد|الطبيه|ساعه|تم الافتتاح|افتتاح جديد/g, '').replace(/[-–():\s]+/g, ' ').trim();
const t = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const key = (v: unknown, re: RegExp) => { const s = String(v ?? '').trim(); return re.test(s) ? s : null; };

/** The directory columns an import owns, from one published record (validated; nothing invented). */
function columns(b: DirectoryBranch) {
  const lat = Number(b.latitude); const lng = Number(b.longitude);
  const hasPos = b.latitude != null && b.longitude != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const url = (u: unknown, max: number) => { const s = t(u, max + 1); return /^https:\/\/\S+$/.test(s) && s.length <= max ? s : null; };
  return {
    name_en: t(b.name_en || b.name_ar, 200), name_ar: t(b.name_ar, 200),
    city_en: t(b.city_en || b.city_ar, 100), city_ar: t(b.city_ar || b.city_en, 100),
    address_en: t(b.address_en, 500), address_ar: t(b.address_ar, 500),
    region_key: key(b.region_key, /^[a-z0-9_]{2,40}$/), region_en: t(b.region_en, 100), region_ar: t(b.region_ar, 100),
    city_key: key(b.city_key, /^[a-z0-9_]{2,60}$/), district_en: t(b.district_en, 100), district_ar: t(b.district_ar, 100),
    postal_code: key(b.postal_code, /^[0-9]{5}$/),
    latitude: hasPos ? lat.toFixed(6) : null, longitude: hasPos ? lng.toFixed(6) : null,
    source_listing_id: Number.isInteger(b.wpsl_store_id) && Number(b.wpsl_store_id) > 0 ? Number(b.wpsl_store_id) : null,
    category_en: t(b.category_en, 100), category_ar: t(b.category_ar, 100),
    phone: key(b.phone, /^\+?[0-9 ]{6,20}$/), map_url: url(b.map_url, 1000), source_url: url(b.source_url, 500),
    source_verified_on: key(b.last_verified, /^\d{4}-\d{2}-\d{2}$/),
  };
}
type Cols = ReturnType<typeof columns>;
const COMPARED: (keyof Cols)[] = ['name_en', 'name_ar', 'city_en', 'city_ar', 'address_en', 'address_ar', 'region_key', 'region_en', 'region_ar', 'city_key',
  'district_en', 'district_ar', 'postal_code', 'latitude', 'longitude', 'source_listing_id', 'category_en', 'category_ar', 'phone', 'map_url', 'source_url'];
const same = (a: unknown, b: unknown) => (a == null || a === '' ? null : String(a)) === (b == null || b === '' ? null : String(b));

export async function importBranchDirectory(db: pg.Pool | Queryable, file: DirectoryFile, opts: { dryRun?: boolean; actorUserId?: string | null } = {}): Promise<DirectoryReport> {
  const partnerCode = t(file?.organization?.code, 32).toUpperCase();
  const run = async (tx: Queryable): Promise<DirectoryReport> => {
    const partner = (await tx.query<{ id: string }>('SELECT id FROM partners WHERE code = $1 FOR UPDATE', [partnerCode])).rows[0];
    if (!partner) throw new Error(`unknown partner ${partnerCode}`);
    const report: DirectoryReport = { partner: partnerCode, dryRun: Boolean(opts.dryRun), read: 0, added: [], updated: [], unchanged: 0, noLongerListed: [], relisted: [], problems: [], earlierNotMatched: [] };
    const list = Array.isArray(file.branches) ? file.branches : [];
    report.read = list.length;
    const existing = (await tx.query<Record<string, unknown> & { id: string; code: string; external_ref: string | null; source_ref: string | null; name_ar: string; source_missing_since: Date | null }>(
      'SELECT * FROM collection_branches WHERE partner_id = $1 ORDER BY code', [partner.id])).rows;
    const byRef = new Map(existing.filter((b) => b.external_ref).map((b) => [b.external_ref!, b]));
    const adoptable = existing.filter((b) => !b.external_ref && b.source_ref);
    const prefix = partnerCode.slice(0, 3);
    let next = Math.max(0, ...existing.map((b) => new RegExp(`^${prefix}-(\\d{3,})$`).exec(b.code)?.[1]).filter(Boolean).map(Number)) + 1;
    const seen = new Set<string>();
    for (const [i, b] of list.entries()) {
      const ref = key(b?.external_ref, /^[A-Za-z0-9_-]{4,200}$/);
      const c = columns(b ?? ({} as DirectoryBranch));
      if (!ref || !c.name_ar || !c.city_en) { report.problems.push(`record ${i + 1}: missing reference, Arabic name or city`); continue; }
      if (seen.has(ref)) { report.problems.push(`record ${i + 1}: duplicate reference ${ref} (skipped)`); continue; }
      seen.add(ref);
      let row = byRef.get(ref);
      let how: string | undefined;
      if (!row) {
        // Adopt a branch imported earlier (Phase 9 CSV, no reference): first by the same published map link, then by the
        // same Arabic name once status suffixes ("24 hours", "newly opened") are ignored. Only an unambiguous match counts.
        const links = [b.locator_map_url, b.map_url].map((u) => String(u ?? '').trim()).filter(Boolean);
        const byLink = adoptable.filter((x) => x.map_url && links.includes(String(x.map_url).trim()));
        let byName = adoptable.filter((x) => norm(String(x.name_ar)) === norm(c.name_ar));
        if (byName.length > 1) byName = byName.filter((x) => String(x.city_en).toLowerCase() === c.city_en.toLowerCase());
        const pick = byLink.length === 1 ? { x: byLink[0]!, why: 'same published map link' } : byName.length === 1 ? { x: byName[0]!, why: 'same published Arabic name' } : null;
        if (pick) { row = pick.x; adoptable.splice(adoptable.indexOf(pick.x), 1); how = `adopted earlier directory branch (${pick.why})`; }
      }
      const summary = { externalRef: ref, nameEn: c.name_en, nameAr: c.name_ar, cityEn: c.city_en };
      if (!row) {
        const code = `${prefix}-${String(next++).padStart(3, '0')}`;
        report.added.push({ code, ...summary });
        if (!opts.dryRun) {
          await tx.query(
            `INSERT INTO collection_branches (code, partner_id, active, traced_collection, traced_dropoff, traced_home, sort_order, external_ref, source_verified_on,
               ${COMPARED.join(', ')})
             VALUES ($1, $2, false, false, false, false, $3, $4, $5, ${COMPARED.map((_, k) => `$${k + 6}`).join(', ')})`,
            [code, partner.id, 1000 + i, ref, c.source_verified_on, ...COMPARED.map((k) => c[k])]);
        }
        continue;
      }
      const fields: string[] = COMPARED.filter((k) => !same(row![k], c[k]));
      if (!row.external_ref) fields.unshift('external_ref');
      if (row.source_missing_since) report.relisted.push({ code: row.code, ...summary });
      if (fields.length) report.updated.push({ code: row.code, ...summary, fields, ...(how ? { how } : {}) });
      else if (!row.source_missing_since) report.unchanged += 1;
      if (!opts.dryRun && (fields.length || row.source_missing_since || !same(row.source_verified_on instanceof Date ? (row.source_verified_on as Date).toISOString().slice(0, 10) : row.source_verified_on, c.source_verified_on))) {
        await tx.query(
          `UPDATE collection_branches SET external_ref = $2, source_verified_on = $3, source_missing_since = NULL, ${COMPARED.map((k, n) => `${k} = $${n + 4}`).join(', ')} WHERE id = $1`,
          [row.id, ref, c.source_verified_on, ...COMPARED.map((k) => c[k])]);
      }
    }
    for (const row of adoptable) report.earlierNotMatched.push({ code: row.code, externalRef: '', nameEn: String(row.name_en ?? ''), nameAr: String(row.name_ar), cityEn: String(row.city_en ?? '') });
    // Listed before, missing now: flagged for review, never deleted or deactivated.
    for (const row of existing) {
      if (!row.external_ref || seen.has(row.external_ref)) continue;
      report.noLongerListed.push({ code: row.code, externalRef: row.external_ref, nameEn: String(row.name_en), nameAr: String(row.name_ar), cityEn: String(row.city_en) });
      if (!opts.dryRun && !row.source_missing_since) await tx.query(`UPDATE collection_branches SET source_missing_since = (now() AT TIME ZONE 'Asia/Riyadh')::date WHERE id = $1`, [row.id]);
    }
    if (!opts.dryRun) {
      await audit(tx, {
        actorUserId: opts.actorUserId ?? null, actorRole: opts.actorUserId ? 'admin' : 'system', ip: null, userAgent: 'branch-directory-import', requestId: `branch-import-${Date.now()}`,
        action: 'branch.directory_imported', outcome: 'success', targetType: 'partner', targetId: partner.id,
        metadata: { partner: partnerCode, read: report.read, added: report.added.length, updated: report.updated.length, unchanged: report.unchanged, noLongerListed: report.noLongerListed.length, relisted: report.relisted.length, problems: report.problems.length, earlierNotMatched: report.earlierNotMatched.length },
      });
    }
    return report;
  };
  // A dry run reads only; a real import is one transaction (all or nothing).
  if (opts.dryRun) return run(db);
  return typeof (db as pg.Pool).connect === 'function' ? withTx(db as pg.Pool, run) : run(db);
}
