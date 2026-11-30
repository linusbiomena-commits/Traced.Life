import type { Queryable } from '../../db/pool.ts';

// Phase 9 (I6): imports a partner's published branch directory (docs/phase-9/wareed-branch-directory.csv).
// Every imported branch is INACTIVE with all TRACED authorisation flags OFF; the owner (or Wareed) switches
// branches on in the admin portal once Wareed confirms them. Nothing is invented: the directory has no
// English names, addresses, phones or hours, so the published Arabic name is used for both name fields and
// the address stays empty. Re-running only adds missing branches; it never changes existing ones.

/** Minimal RFC 4180 CSV parser (quoted fields, doubled quotes, CRLF/LF). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let field = ''; let row: string[] = []; let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some((f) => f !== '')) rows.push(row); }
  const [header, ...data] = rows;
  if (!header) return [];
  return data.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

export type ImportResult = { read: number; added: number; skipped: number; problems: string[] };

export async function importPartnerBranches(db: Queryable, partnerCode: string, csv: string, opts: { dryRun?: boolean } = {}): Promise<ImportResult> {
  const partner = (await db.query<{ id: string }>('SELECT id FROM partners WHERE code = $1', [partnerCode])).rows[0];
  if (!partner) throw new Error(`unknown partner ${partnerCode}`);
  const rows = parseCsv(csv);
  const result: ImportResult = { read: rows.length, added: 0, skipped: 0, problems: [] };
  for (const [i, r] of rows.entries()) {
    const ref = r.ref ?? '';
    const name = r.branch_name_ar_as_published ?? '';
    const region = r.region ?? '';
    const page = r.directory_page_ar ?? '';
    const link = (r.location_link ?? '').startsWith('https://') ? r.location_link! : null;
    if (!/^[A-Za-z0-9-]{1,40}$/.test(ref) || !name || !region || !page) { result.problems.push(`row ${i + 2}: missing ref, name, region or directory page`); continue; }
    if (opts.dryRun) {
      const exists = (await db.query('SELECT 1 FROM collection_branches WHERE source_ref = $1', [ref])).rowCount;
      if (exists) result.skipped += 1; else result.added += 1;
      continue;
    }
    const res = await db.query(
      `INSERT INTO collection_branches (code, name_en, name_ar, city_en, city_ar, address_en, address_ar, active, sort_order, partner_id, source_ref, map_url,
                                        traced_collection, traced_dropoff, traced_home)
       VALUES ($1, $2, $2, $3, $4, '', '', false, $5, $6, $7, $8, false, false, false)
       ON CONFLICT (source_ref) DO NOTHING`,
      [`${partnerCode.slice(0, 3)}-${ref}`.toUpperCase().slice(0, 32), name.slice(0, 200), region.slice(0, 100), page.slice(0, 100), 1000 + i, partner.id, ref, link]);
    if (res.rowCount) result.added += 1; else result.skipped += 1;
  }
  return result;
}
