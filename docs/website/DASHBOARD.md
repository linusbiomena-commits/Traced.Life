# TRACED MENA digital marketing dashboard (Looker Studio / Data Studio)

Status (15 Dec 2026): 13 pages. Social media pages 10-13 added on 15 Dec 2026 (Instagram, Facebook, TikTok;
X and LinkedIn deferred), see "Social media pages" and `SOCIAL-MEDIA-INTEGRATION.md`. Earlier: 9 of 9 pages built. Geographic filtering correction done on 15 Dec 2026: the MENA pages
now show MENA countries only through fixed page filters on all three sources, and non-MENA organic search
moved to the Non-MENA page (see "Geographic scope"). All 9 pages re-checked in view mode. Advertising page is
a status page only (Google Ads not active, no ads data source).

- Report: "TRACED MENA Digital Marketing Dashboard", ID `bd514969-2c41-4f1c-9b9d-6fb821dede6a`
- Link (owner only): https://datastudio.google.com/u/4/reporting/bd514969-2c41-4f1c-9b9d-6fb821dede6a
- Owner info@tracedmena.life. Private: Share dialog shows the owner only, link setting "Restricted"
  (checked 14 Dec 2026). Not shared with anyone. Owner's data credentials.
- Screenshots (view mode, 15 Dec 2026, after the geographic correction): `dashboard-screenshots/01-…` to `09-…`;
  social pages `10-…` to `13-…` (top of page, view mode).

## Data sources (3, no duplicates)

| Name in the report | Connector | Settings |
|---|---|---|
| GA4 - Website visitors (consented analytics) | Google Analytics | Account Traced MENA (420312036), property 569433739 |
| Search Console - Site (Google Search, web) | Search Console | sc-domain:tracedmena.life, Site Impression, search type Web |
| Search Console - Pages (Google Search, web) | Search Console | sc-domain:tracedmena.life, URL Impression, search type Web |
| (Future) Google Ads | Google Ads | 758-007-3615, SAR. Not connected. Add only after billing, verification and campaign approval, with management authorisation |

GA4 only contains visitors who accepted analytics cookies (consent mode, analytics_storage). Aggregate figures
only: no user IDs, Kit IDs, portal records or customer data, and no blending with order or patient data.

## Geography (mutually exclusive groups)

| Group | Countries |
|---|---|
| GCC | Saudi Arabia, United Arab Emirates, Kuwait, Qatar, Bahrain, Oman |
| North Africa | Egypt, Libya, Tunisia, Algeria, Morocco, Sudan, Mauritania |
| Middle East (outside GCC) | Jordan, Lebanon, Iraq, Palestine, Yemen, Syria, Iran |
| Overall MENA | GCC + North Africa + Middle East |
| Non-MENA | every other country (including the US, Israel, Türkiye): monitoring only, not an advertising target |

Each country falls in exactly one group (a single CASE), so groups never double count.

## Geographic scope (fixed page filters, 15 Dec 2026)

Every page's scope is set by **page-level filters** (Page > Current page settings > Filter), not by
viewer-changeable controls. Viewers cannot remove them. Each source is filtered on its own, because a filter
applies only to charts that use its data source. Filters (Resource > Manage filters):

| Filter | Source | Condition |
|---|---|---|
| MENA only - GA4 | GA4 | Include Country In the 20 MENA country names (Saudi Arabia, United Arab Emirates, Kuwait, Qatar, Bahrain, Oman, Egypt, Libya, Tunisia, Algeria, Morocco, Sudan, Mauritania, Jordan, Lebanon, Iraq, Palestine, Yemen, Syria, Iran) |
| MENA only - Search Console Site | SC Site | Include Country In `sau,are,kwt,qat,bhr,omn,egy,lby,tun,dza,mar,sdn,mrt,jor,lbn,irq,pse,yem,syr,irn` |
| MENA only - Search Console Pages | SC Pages | same ISO-3 codes, Include |
| Non-MENA only - GA4 / - Search Console Site / - Search Console Pages | each source | Exclude, same lists |
| GCC / North Africa / Middle East countries (page filter) | GA4 | Include Country In the group (unchanged) |

| Page | Fixed filters |
|---|---|
| 1 Executive Summary | MENA only - GA4, - Search Console Site, - Search Console Pages |
| 2 Full MENA | MENA only - GA4 |
| 3 GCC / 4 North Africa / 5 Middle East | GCC / North Africa / Middle East countries (unchanged) |
| 6 Organic Search and SEO | MENA only - Search Console Site, - Search Console Pages |
| 7 Content and Language | MENA only - GA4, - Search Console Pages |
| 8 Non-MENA Traffic Monitoring | Non-MENA only - GA4, - Search Console Site, - Search Console Pages |
| 9 Advertising | none (text only) |
| 10 Social Media Executive Overview | Social referrals - GA4 (Instagram, Facebook, TikTok) |
| 11 Instagram / 12 Facebook / 13 TikTok | Instagram / Facebook / TikTok referrals - GA4 |

Because the filters restrict the data, the Country drop-downs on MENA pages list only MENA countries that have
data (checked on page 2: only Saudi Arabia). When there is no MENA organic data, the Search Console charts on
pages 1, 6 and 7 show "No data". US data is never substituted. Lists use Country (GA4 names / SC ISO-3 codes),
not the calculated region, because a page filter on the calculated GA4 field returned No data. The calculated
MENA region / Region fields keep the same 20 countries.

## Calculated fields

GA4 source, field **MENA region** (named so it does not clash with GA4's built-in sub-national "Region"):

```
CASE
  WHEN Country IN ("Saudi Arabia","United Arab Emirates","Kuwait","Qatar","Bahrain","Oman") THEN "GCC"
  WHEN Country IN ("Egypt","Libya","Tunisia","Algeria","Morocco","Sudan","Mauritania") THEN "North Africa"
  WHEN Country IN ("Jordan","Lebanon","Iraq","Palestine","Yemen","Syria","Iran") THEN "Middle East"
  ELSE "Non-MENA"
END
```

GA4 **MENA flag**: `CASE WHEN MENA region = "Non-MENA" THEN "Non-MENA" ELSE "MENA" END`

GA4 **Site language** (from the real URL path):
`CASE WHEN STARTS_WITH(Page path and screen class, "/sa/ar") THEN "Arabic" WHEN STARTS_WITH(Page path and screen class, "/sa/en") THEN "English" ELSE "Other" END`
(REGEXP_MATCH on this field caused "Data Set Configuration Error"; STARTS_WITH works.)

Search Console sources: field **Region** (same grouping, on Search Console's ISO-3 country codes such as "sau")
and **MENA flag**; the Pages source also has **Page language** (English /sa/en, Arabic /sa/ar, Other) on
Landing Page. The root URL `https://www.tracedmena.life/` is "Other" by design.

## Pages (in this order)

Every page has a sage header band, a date range control (default last 28 days, excluding today) and notes
that name the data source.

1. **Executive Summary** (`p_80pqknm79d`). Two labelled sections, never added together:
   GA4 (scorecards active users, new users, sessions, engagement rate, average session duration; trend;
   visitors by country and MENA region; traffic sources; "MENA visitors (GA4)" (was "MENA vs Non-MENA");
   visitor map; regional comparison GCC / North Africa / Middle East) and Search Console (impressions, clicks,
   CTR, average position; trend). MENA only (fixed filters). Notes say so, point to page 8 for non-MENA, and
   state that advertising is NOT ACTIVE.
2. **Full MENA Performance Overview** (`TlJ0C`). GA4. Controls MENA region, Country, Site language,
   MENA flag (default MENA), plus the fixed "MENA only - GA4" page filter. Scorecards, trend, tables by country, channel, source/medium, new/returning,
   pages, devices, language; map; regional comparison.
3. **GCC Performance** (`p_ko06s7j79d`), 4. **North Africa Performance** (`p_x62ls8j79d`),
   5. **Middle East Performance** (`p_h89st9j79d`). Same layout as page 2. Each has a **fixed page filter**
   on the GA4 source (Include Country In the group's countries: "GCC countries (page filter)", "North Africa
   countries (page filter)", "Middle East countries (page filter)"), so the page cannot show another group.
   A page filter on the calculated MENA region returned No data (GA4 connector limitation), hence Country lists.
6. **Organic Search and SEO Performance** (`p_m38ioak79d`). Search Console only. Controls Region, Country,
   Device Category (Site source) and Page language (Pages source). Scorecards impressions, clicks, CTR,
   average position; trend; top queries (rare queries are anonymised by Google); organic search by country and
   MENA region; top organic landing pages (URL impressions); by device; geo map of impressions.
   MENA only (fixed filters on both Search Console sources); No data until Google records MENA impressions.
7. **Website Content and Language Performance** (`p_g4t9yxm79d`). GA4: page views over time by Site language;
   country and MENA region by language; top landing and content pages by language (page path, MENA region,
   language, active users, views, sessions, engagement rate); language performance EN / AR / Other.
   Search Console: top organic landing pages by Page language (separate table). MENA only (fixed filters).
8. **Non-MENA Traffic Monitoring – outside MENA (GA4 + Search Console, monitoring only)** (`p_mghor6i79d`).
   Fixed Non-MENA filters on all three sources. GA4: MENA region and MENA flag controls default Non-MENA;
   scorecards, trend and tables (country, channel, source/medium, new/returning, pages, devices, language).
   Search Console (added 15 Dec 2026, copies of the Organic page charts): scorecards impressions, clicks, CTR,
   average position; trend; top queries; country and region; top organic landing pages; device; impressions
   map. Monitoring only, not an advertising target.
9. **Advertising Performance — Not Active** (`p_abmua9i79d`). Text only: not active, no spend; Google Ads
   status (account created; billing not configured; advertiser verification pending; activation pending
   management approval; regulatory eligibility pending); no conversion tracking, remarketing or GA4 link;
   planned metrics (SAR spend, campaign, country / MENA region, impressions, clicks, CTR, CPC, approved
   conversions). No dummy data.

10. **Social Media Executive Overview** (`p_l485cwk89d`), 11. **Instagram Performance** (`p_qwixk8k89d`),
   12. **Facebook Performance** (`p_o58f6bl89d`), 13. **TikTok Performance** (`p_7q1j6fl89d`). See below.

## Social media pages (15 Dec 2026)

Scope: official MENA accounts Instagram @tracedmena.life, the TRACED MENA Facebook Page, TikTok
@tracedmena.life. X and LinkedIn deferred by management. No US LinusBio accounts.

**Account analytics are not connected** (needs the owner's Meta authorisation and a TikTok developer app or
export; see `SOCIAL-MEDIA-INTEGRATION.md`). Until then followers, reach, views, likes, comments, shares,
profile visits, link clicks and post performance are **unavailable, not zero**, and every page says so in
its notes box with the planned metrics and source. No figures are invented, and followers or reach are never
added across platforms.

What the pages show today: **website visits referred by each platform**, from GA4 (consented visitors,
aggregate). Built as copies of page 2 (same layout and controls), with the "MENA only - GA4" filter replaced
by a social referral page filter and the MENA flag default cleared, so all regions show, labelled by
MENA region (GCC / North Africa / Middle East / Non-MENA). Page 10 table "Visits by social platform and
region" uses the new field below. Visitor maps are Geo charts.

GA4 calculated field **Social platform**:
```
CASE WHEN CONTAINS_TEXT(LOWER(sessionSource), "instagram") THEN "Instagram"
     WHEN CONTAINS_TEXT(LOWER(sessionSource), "facebook") OR LOWER(sessionSource) = "fb" THEN "Facebook"
     WHEN CONTAINS_TEXT(LOWER(sessionSource), "tiktok") THEN "TikTok"
     ELSE "Other (not tracked)" END
```
(Use the field ID `sessionSource`; "Session source" with a space gave a syntax error.)

Resource filters (GA4, Include, Session source RegExp Contains):

| Filter | Regex |
|---|---|
| Social referrals - GA4 (Instagram, Facebook, TikTok) | `(?i)instagram\|facebook\|tiktok\|^fb$` |
| Instagram referrals - GA4 | `(?i)instagram` |
| Facebook referrals - GA4 | `(?i)facebook\|^fb$` |
| TikTok referrals - GA4 | `(?i)tiktok` |

Validation: temporarily adding `|google` to the social filter made page 10 show 4 users / 5 sessions
(Organic, google), proving the filter works; it was reverted. With the real regex all four pages show
0 / No data because GA4 has recorded no social referral visits yet: a valid empty state, not an error.
Checked in view mode 15 Dec 2026: pages 10-13 present in order after Advertising; Executive Summary
unchanged (7 MENA users, Saudi Arabia).

Known gaps: page 10-13 chart titles still say "by region" from the page 2 copy, and an empty band sits
between the map row and the notes (inherited layout).

## Metrics and aggregation

- Active users are distinct users in the period; a user seen in two countries or pages appears in both rows,
  so rows can add up to more than the total. Totals come from scorecards, not row sums.
- Engagement rate = engaged sessions / sessions (GA4). Views = page views.
- CTR = clicks / impressions (computed by the connector, not averaged). Average position is
  impression-weighted by the connector.
- Site impressions (Site source) and URL impressions (Pages source) are different counts and are never summed.
- GA4 and Search Console figures sit in separate charts with the source in the title; no blends.

## Filters: which control affects what

- GA4 controls (MENA region, Country, Site language, MENA flag) filter GA4 charts only. Before 15 Dec this let
  the Search Console table on page 7 show a Non-MENA row; the fixed per-source page filters now prevent that.
- Organic page: Region / Country / Device Category act on the Search Console Site charts; Page language on the
  Pages charts. These narrow further inside the fixed MENA scope.
- Fixed page filters (see "Geographic scope") act on every chart of their source on that page.
- Checked in view mode 15 Dec 2026: Full MENA Country drop-down lists only Saudi Arabia; Executive Summary,
  Full MENA, GCC and Content show MENA GA4 data only; North Africa and Middle East No data; Search Console
  No data on pages 1, 6 and 7; Non-MENA page shows the 2 non-MENA GA4 users and the 1 US impression.

## Data on 15 Dec 2026, last 28 days (valid, small)

- GA4 MENA: 7 active users, 7 new, 9 sessions, engagement rate 55.56%, average session 00:03:03, all Saudi
  Arabia (GCC). Channels Direct, Organic Search, Referral. Content: English 8 users / 12 views, Other 2 / 2
  (rows overlap). Includes our own testing; not excluded (a GA4 internal-traffic rule needs management approval).
- GA4 Non-MENA: 2 active users, 2 sessions, engagement 0%, desktop, root URL ("Other").
- Search Console: 1 impression, 0 clicks, CTR 0%, position 3, query "traced life", desktop, United States,
  root URL. It is shown only on the Non-MENA page. No MENA organic data yet, so MENA Search Console charts
  show No data.
- "No data" on North Africa and Middle East pages and in MENA Search Console charts is correct, not an error.

## Branding

Theme: text #201F1A, chart titles #413F32, palette colour 1 #413F32, colour 2 #C7D2AC, accent and header
bands #C7D2AC, white canvas. Arial.

## Fixes made during validation

- (Superseded 15 Dec 2026) The Organic page geo map used to show the one US impression; with the MENA filter
  it is now empty, and the US impression appears on the Non-MENA page map.
- 15 Dec 2026 geographic correction: added the six MENA / Non-MENA resource filters and attached them as page
  filters; copied the Search Console charts to page 8; renamed the Executive table to "MENA visitors (GA4)";
  updated the notes on pages 1, 6 and 7 and the page 8 header.
- North Africa and Middle East visitor maps were Google Maps charts showing "Can't show Google Maps / can't get
  latitude-longitude values" when the page has no data. Changed to Geo charts, which show an empty map.
- Unused resource filter "GCC only (page filter)" (on the calculated field) removed.

## Known limitations

- Narrow tables on pages 2-5 and 8 abbreviate column headers ("M…", "A…"); some chart titles end in "…" in
  half-width charts (map, regional comparison). Values are not affected; hover shows the full name.
- North Africa and Middle East header titles wrap to two lines.
- Page 2-5 and 8 tables are not filtered to public pages; no portal paths appear in the data today. If any
  appear, add a page-path exclusion.
- Country naming for Palestine and other Middle East countries is in the formulas but has not appeared in real
  data yet; check the GA4 country name when traffic arrives.
- GA4 2-month data retention and thresholds apply. Search Console data lags 2-3 days.
- Access is owner only; sharing with company viewers needs management authorisation.

Nothing in GA4, GTM, Search Console, Google Ads, the consent banner or the website was changed by the dashboard
work.
