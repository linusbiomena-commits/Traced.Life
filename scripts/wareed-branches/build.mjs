#!/usr/bin/env node
// TRACED (8 Dec 2026): turns the raw Wareed extract (saved from scripts/wareed-branches/browser-extract.js, run in a normal
// browser on https://wareed.com.sa/our-branches/) into docs/wareed/wareed-branches.json, wareed-branches.csv and
// WAREED-BRANCH-VERIFICATION.md. Offline: makes no network request.
//
// Nothing is invented: fields Wareed does not publish stay empty (no per-branch phone; the locator's opening hours are
// the plugin's default template and are NOT used). Listing on Wareed's website does not authorise a branch for TRACED:
// every record has traced_authorized = false; the administrator approves branches in the Admin portal.
//
// Usage: node scripts/wareed-branches/build.mjs <raw.json> [--out docs/wareed]
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const RAW = process.argv[2];
const OUT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'docs/wareed';
const PAGE_AR = 'https://wareed.com.sa/our-branches/';
const PAGE_EN = 'https://wareed.com.sa/en/our-branches/';
// Directory branch ↔ locator store where the published names differ (checked by name, district and map position, 7 Dec 2026).
const MANUAL_MATCH = { 'فرع الزلفي - طريق الملك عبدالله': 26520, 'فرع الطائف - السحيلي': 44984, 'فرع الطائف - شهار': 46479 };
const CAT_EN = { '٢٤ ساعة': '24 hours', 'الفرع الرئيسي': 'Main branch' };

export const norm = (s) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/&#8211;/g, '-').replace(/[ً-ْـ]/g, '')
  .replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[٠-٩0-9]/g, '').replace(/ساعه/g, '')
  .replace(/فرع|مختبرات|وريد|الطبيه|الرئيسي/g, '').replace(/[-–():\s]+/g, ' ').trim();
const clean = (s) => String(s ?? '').replace(/&#8211;/g, '–').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const district = (addrAr, addrEn) => {
  const ar = /حي\s+[^،,\-–]+/.exec(addrAr)?.[0]?.trim() ?? '';
  const en = /–\s*([A-Za-z' -]+?)\s+District/.exec(addrEn)?.[1]?.trim() ?? '';
  return { ar, en: en ? `${en} District` : '' };
};
const mapUrl = (name, placeId) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`Wareed ${name}`)}&query_place_id=${encodeURIComponent(placeId)}`;

export function build(raw) {
  const day = raw.retrieved_at.slice(0, 10);
  const loc = Object.fromEntries(raw.locator.map((l) => [l.id, l]));
  const missing = raw.published_store_ids.filter((id) => !loc[id]);
  const catsOf = (id) => (raw.store_categories[id] ?? []).map((c) => clean(raw.category_names[c])).filter(Boolean);
  const regionOf = {};
  for (const r of raw.regions) for (const c of r.c) regionOf[c] = r;
  const used = new Set();
  const records = [];
  for (const [ck, c] of Object.entries(raw.cities)) {
    for (const b of c.b) {
      const reg = regionOf[ck];
      let l = null; let how = null;
      if (MANUAL_MATCH[b.n] && loc[MANUAL_MATCH[b.n]]) { l = loc[MANUAL_MATCH[b.n]]; how = 'manual (name, district, map position)'; }
      else {
        const cands = raw.locator.filter((x) => !used.has(x.id) && norm(x.store) === norm(b.n));
        if (cands.length === 1) { l = cands[0]; how = 'name'; }
      }
      if (l) used.add(l.id);
      const d = district(b.a, b.ae);
      const cat = l ? catsOf(l.id) : [];
      records.push({
        external_ref: b.p, google_place_id: b.p, wpsl_store_id: l?.id ?? null, locator_match: how,
        name_en: clean(b.ne), name_en_status: b.ne ? 'official' : 'missing', name_ar: clean(b.n),
        region_key: reg.k, region_en: reg.en, region_ar: reg.ar, city_key: ck, city_en: c.en, city_ar: c.ar,
        district_en: d.en, district_ar: d.ar, address_en: clean(b.ae), address_ar: clean(b.a),
        full_address: l ? clean([l.address, l.address2].filter(Boolean).join(', ')) : '',
        // Only a Saudi 5-digit postal code; the map's zip field sometimes holds a plus code or a short number (not used).
        postal_code: /^[0-9]{5}$/.test(String(l?.zip ?? '').trim()) ? String(l.zip).trim() : '',
        latitude: l ? Number(l.lat) : null, longitude: l ? Number(l.lng) : null,
        map_url: mapUrl(clean(b.ne) || clean(b.n), b.p), locator_map_url: l?.url || '',
        phone: clean(l?.phone), operating_hours: '', operating_hours_status: 'not verified: Wareed publishes no branch hours (its map shows a default template)',
        category_en: cat.map((x) => CAT_EN[x] ?? x).join(', '), category_ar: cat.join('، '),
        source_url: PAGE_AR, last_verified: day, listed_on_source: true, active_on_source: true, traced_authorized: false, notes: '',
      });
    }
  }
  const near = (a, b) => Math.abs(Number(a.lat) - Number(b.lat)) < 0.0002 && Math.abs(Number(a.lng) - Number(b.lng)) < 0.0002;
  const locatorOnly = raw.locator.filter((x) => !used.has(x.id)).map((x) => ({
    wpsl_store_id: x.id, name_ar: clean(x.store), city: clean(x.city), full_address: clean([x.address, x.address2].filter(Boolean).join(', ')),
    latitude: Number(x.lat), longitude: Number(x.lng), postal_code: /^[0-9]{5}$/.test(String(x.zip ?? '').trim()) ? String(x.zip).trim() : '', category_ar: catsOf(x.id).join('، '),
    same_position_as: raw.locator.filter((y) => y.id !== x.id && near(x, y)).map((y) => y.id),
  }));
  for (const r of records) {
    const twin = locatorOnly.find((x) => r.wpsl_store_id && x.same_position_as.includes(r.wpsl_store_id));
    if (twin) r.notes = `Wareed's map also lists store ${twin.wpsl_store_id} ("${twin.name_ar}") at the same position: probable duplicate map entry.`;
    if (!r.wpsl_store_id) r.notes = `${r.notes ? `${r.notes} ` : ''}Not on Wareed's map: no coordinates published (Google Place ID and map link only).`;
  }
  const heading = raw.heading ?? {};
  const byRegion = raw.regions.map((r) => ({ key: r.k, en: r.en, ar: r.ar, page_count: heading[r.ar] ?? null, extracted: records.filter((x) => x.region_key === r.k).length }));
  const sameName = Object.values(records.reduce((a, r) => { const k = `${r.city_key}|${norm(r.name_ar)}`; (a[k] ??= []).push(r.name_ar); return a; }, {})).filter((v) => v.length > 1);
  const summary = {
    retrieved_at: raw.retrieved_at, source_page: PAGE_AR, directory_branches: records.length,
    page_total: Object.values(heading).reduce((a, n) => a + n, 0), regions: byRegion, cities: Object.keys(raw.cities).length,
    locator_published_stores: raw.published_store_ids.length, locator_found: raw.locator.length, locator_missing: missing,
    locator_matched_to_directory: used.size, locator_only: locatorOnly.length,
    duplicate_place_ids: records.length - new Set(records.map((r) => r.google_place_id)).size, same_name_in_city: sameName,
    with_coordinates: records.filter((r) => r.latitude != null).length, without_coordinates: records.filter((r) => r.latitude == null).length,
    with_english_name: records.filter((r) => r.name_en).length, with_district: records.filter((r) => r.district_ar).length,
    with_phone: records.filter((r) => r.phone).length, with_verified_hours: 0,
  };
  return { summary, records, locatorOnly };
}

async function main() {
  if (!RAW) { console.error('usage: node scripts/wareed-branches/build.mjs <raw.json> [--out docs/wareed]'); process.exit(2); }
  const raw = JSON.parse(await readFile(RAW, 'utf8'));
  const { summary, records, locatorOnly } = build(raw);
  await mkdir(OUT, { recursive: true });
  await writeFile(path.join(OUT, 'wareed-branches.json'), `${JSON.stringify({
    organization: { code: 'WAREED', name_en: 'Wareed Medical Laboratories', name_ar: 'مختبرات وريد الطبية', country: 'Saudi Arabia', country_code: 'SA' },
    summary, branches: records, locator_only_for_review: locatorOnly }, null, 2)}\n`);
  const cols = ['external_ref', 'wpsl_store_id', 'name_en', 'name_ar', 'region_en', 'region_ar', 'city_en', 'city_ar', 'district_en', 'district_ar', 'address_en', 'address_ar', 'full_address', 'postal_code', 'latitude', 'longitude', 'map_url', 'phone', 'operating_hours', 'category_en', 'category_ar', 'source_url', 'last_verified', 'active_on_source', 'traced_authorized', 'notes'];
  const cell = (v) => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  await writeFile(path.join(OUT, 'wareed-branches.csv'), `﻿${[cols.join(','), ...records.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n')}\r\n`);
  console.log(JSON.stringify(summary, null, 2));
}
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '/$1:')}` || process.argv[1]?.endsWith('build.mjs')) main().catch((e) => { console.error(e.message); process.exit(1); });
