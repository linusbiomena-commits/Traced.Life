# Wareed Medical Laboratories — branch directory verification

Retrieved **7 Dec 2026, 19:06 UTC** from Wareed's public website with a normal browser (read-only, one request at a time).
Files: `wareed-branches.json` (records, summary and the locator-only entries for review) and `wareed-branches.csv` (UTF-8
with BOM, opens in Excel with Arabic intact). Rebuild with:

```
# 1. In a browser on https://wareed.com.sa/our-branches/ run scripts/wareed-branches/browser-extract.js, save window.__wareedRaw as raw.json
node scripts/wareed-branches/build.mjs raw.json --out docs/wareed
```

**Listing on Wareed's website does not authorise a branch for TRACED.** Every record is imported **inactive** with
`traced_authorized = false`. An administrator approves and activates each branch in Admin → Branches. Each approval and
activation is audited.

## 1. Sources and data sources

| Source | What it gives | Used for |
|---|---|---|
| `https://wareed.com.sa/our-branches/` (Arabic) and `/en/our-branches/`: regional branch widget, the inline `var DATA = {regions, cities}` | 6 regions, 36 cities, 102 branches; Arabic and **official English** name, short address in both languages, Google Place ID | **Primary directory** (the list the page counts in its region headings) |
| WP Store Locator: `/wp-json/wp/v2/wpsl_stores` (published store list) and `/wp-admin/admin-ajax.php?action=store_search` (store details) | 69 map stores: coordinates, plus-code address, postal code, category | Coordinates, full address, postal code, category |
| `/wp-json/wp/v2/wpsl_store_category` | Categories 61 "الفرع الرئيسي" (Main branch), 63 "٢٤ ساعة" (24 hours) | Category |
| About-us and news pages | Marketing text ("more than 100 branches"); no branch-level data | Cross-check of the total only |

The locator answers at most 10 stores within 50 km per query. It was queried at every published store's position, and
**all 69 published store IDs were found** (none missing).

## 2. Totals

| | Count |
|---|---|
| Directory branches extracted | **102** (equals the sum of the page's region headings: 102) |
| Cities | 36 |
| Duplicate Google Place IDs | 0 |
| With official English name | 102 (no transliteration was needed; `name_en_status = official` on all) |
| With coordinates (matched to the map) | 66 |
| **Without coordinates** (not on Wareed's map) | **36**: map link built from the Google Place ID only |
| With district parsed from the address | 50 (Arabic) / 25 (English) |
| With a valid 5-digit postal code | 54 (3 map entries hold a plus code or a 4-digit number in the postal-code field: not used) |
| With a published phone number | **0**: Wareed publishes only its central number, no per-branch phone |
| With verified opening hours | **0**: see §5 |
| Map stores matched to a directory branch | 66 (63 by normalised name, 3 manual) |
| Map stores **not** in the directory | 3 (§4) |

## 3. Regional breakdown

| Region | Page heading | Extracted | Cities (branches) |
|---|---|---|---|
| Riyadh Region / منطقة الرياض | 26 | 26 | Riyadh 26 |
| Central Region / المنطقة الوسطى | 26 | 26 | Al Qassim 6, Shaqra 2, Al Zulfi 2, Al Kharj 2, Wadi Al-Dawasir & Al Sulayyil 2, and 1 each in Al Majmaah, Marrat, Al Duwadimi, Afif, Sajir, Ad Dilam, Hotat Bani Tamim, Al Aflaj, Al Quwayiyah, Al Muzahimiyah, Thadiq, Rumah |
| Western Region / المنطقة الغربية | 23 | 23 | Jeddah 9, Makkah 5, Madinah 5, Taif 2, Khulais 1, Al Qunfudhah 1 |
| Eastern Province / المنطقة الشرقية | 10 | 10 | Dammam & Saihat 3, Al Ahsa & Al Mubarraz 2, Qatif 1, Al Khobar 1, Al Nuairyah 1, Abqaiq 1, Hafar Al-Batin 1 |
| Northern Region / المنطقة الشمالية | 4 | 4 | Hail 2, Tabuk 1, Al Jouf 1 |
| Southern Region / المنطقة الجنوبية | 13 | 13 | Jazan 7, Asir 6 |
| **Total** | **102** | **102** | |

Region and city names are Wareed's own grouping. For example, Hafar Al-Batin sits under "Eastern Province" on Wareed's
page, and the Central Region list includes the Qassim cities. TRACED keeps Wareed's grouping as published.

## 4. Discrepancies and items for administrator review

1. **Western Region count:** the brief expected **19**; Wareed's page shows and lists **23** today (Jeddah 9, Makkah 5,
   Madinah 5, Taif 2, Khulais 1, Al Qunfudhah 1). The live figure is used.
2. **Probable duplicate map entries** (the same coordinates under two store IDs):
   - Jeddah: store 33192 "فرع جدة" and store 38254 (matched to directory branch **Al Muhammadiyah**, فرع المحمدية). They are
     at exactly the same position.
   - Hail: store 29903 "فرع حائل – طريق جدة" and store 41173 (matched to directory branch **Hail**, فرع حائل).
   - Neither 33192 nor 29903 is imported as a separate branch. Both are kept in `locator_only_for_review`.
3. **Map store not in the directory:** 29689 "فرع حائل – طريق الملك سعود" (Hail, King Saud Rd). The directory lists two
   Hail branches ("فرع حائل" and "فرع حائل 2"), and "فرع حائل 2" has no map entry. **29689 may be "Hail 2", but the names
   don't prove it**, so it was not merged. The administrator should confirm with Wareed before authorising "Hail 2".
4. **Three manual matches** (name differs between the directory and the map; confirmed by district and map position):
   Al Zulfi – King Abdullah Rd → store 26520; Taif – Al Suhaili → 44984; Taif – Shihar → 46479.
5. **36 branches without coordinates.** These are mostly Western, Eastern, Northern and Southern towns: Madinah, Khaybar,
   Al Hanakiyah, Badr, Mahd Al Thahab, Khulais, Al Qunfudhah, Qatif, Al Khobar, Al Mubarraz, Al Nuairyah, Abqaiq, Hail 2,
   Tabuk, Sakaka, the Asir and Jazan branches, and some Jeddah, Makkah and Riyadh districts. Their map link uses the
   Google Place ID that Wareed publishes. Coordinates stay empty: they are **not** guessed.
6. Districts are taken only from the address text Wareed publishes (for example "حي النرجس"). Where the address names no
   district, the field is empty.

## 5. Fields Wareed does not publish (left empty; not fabricated)

- **Opening hours:** 68 of 69 map stores show the store-locator plugin's default template ("Mon–Fri 9:00 AM–5:00 PM,
  Sat–Sun closed"). That contradicts the "24 hours" category on 9 branches, so it is **not** used. `operating_hours` is
  empty with `operating_hours_status = "not verified"`. The customer portal shows hours only when an administrator enters
  and verifies them.
- **Branch phone numbers:** none published.
- **Category:** published only for 9 branches ("24 hours"; Al Narjis is also the "Main branch").

## 6. Import rules (TRACED)

- **Organisation:** one parent organisation `WAREED`, "Wareed Medical Laboratories" / "مختبرات وريد الطبية", Saudi Arabia (SA).
- **Matching:** each branch has a permanent internal TRACED ID. Imports match on the Google Place ID
  (`external_ref`), so re-running the import never duplicates a branch.
- **New branches** arrive **inactive and not authorised**.
- **Existing branches:** only the source fields (names, address, coordinates, source date) are refreshed. The import never
  changes activation, authorisation, kits, staff or history.
- **Branches missing from a later Wareed listing** are flagged "no longer listed" in the change report. **They are never
  deleted or deactivated automatically.**
- Each import produces a reviewable change report: new / changed / unchanged / no longer listed.
