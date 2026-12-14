# TRACED MENA digital marketing dashboard (Looker Studio / Data Studio)

Status (14 Dec 2026, ~14:30 Riyadh): 9 of 9 pages built and checked in view mode. GA4 and Search Console
connected. Advertising page is a status page only (Google Ads not active, no ads data source).

- Report: "TRACED MENA Digital Marketing Dashboard", ID `bd514969-2c41-4f1c-9b9d-6fb821dede6a`
- Link (owner only): https://datastudio.google.com/u/4/reporting/bd514969-2c41-4f1c-9b9d-6fb821dede6a
- Owner info@tracedmena.life. Private: Share dialog shows the owner only, link setting "Restricted"
  (checked 14 Dec 2026). Not shared with anyone. Owner's data credentials.
- Screenshots (view mode, 14 Dec 2026): `dashboard-screenshots/01-…` to `09-…`.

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
   visitors by country and MENA region; traffic sources; MENA vs Non-MENA; visitor map; regional comparison
   GCC / North Africa / Middle East) and Search Console (impressions, clicks, CTR, average position; trend).
   Notes state that advertising is NOT ACTIVE.
2. **Full MENA Performance Overview** (`TlJ0C`). GA4. Controls MENA region, Country, Site language,
   MENA flag (default MENA). Scorecards, trend, tables by country, channel, source/medium, new/returning,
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
7. **Website Content and Language Performance** (`p_g4t9yxm79d`). GA4: page views over time by Site language;
   country and MENA region by language; top landing and content pages by language (page path, MENA region,
   language, active users, views, sessions, engagement rate); language performance EN / AR / Other.
   Search Console: top organic landing pages by Page language (separate table).
8. **Non-MENA Traffic Monitoring** (`p_mghor6i79d`). GA4, MENA region control default Non-MENA, MENA flag
   default Non-MENA; scorecards, trend and tables (country, channel, source/medium, new/returning, pages,
   devices, language) use MENA region. No map on this page. Monitoring only.
9. **Advertising Performance — Not Active** (`p_abmua9i79d`). Text only: not active, no spend; Google Ads
   status (account created; billing not configured; advertiser verification pending; activation pending
   management approval; regulatory eligibility pending); no conversion tracking, remarketing or GA4 link;
   planned metrics (SAR spend, campaign, country / MENA region, impressions, clicks, CTR, CPC, approved
   conversions). No dummy data.

## Metrics and aggregation

- Active users are distinct users in the period; a user seen in two countries or pages appears in both rows,
  so rows can add up to more than the total. Totals come from scorecards, not row sums.
- Engagement rate = engaged sessions / sessions (GA4). Views = page views.
- CTR = clicks / impressions (computed by the connector, not averaged). Average position is
  impression-weighted by the connector.
- Site impressions (Site source) and URL impressions (Pages source) are different counts and are never summed.
- GA4 and Search Console figures sit in separate charts with the source in the title; no blends.

## Filters: which control affects what

- GA4 controls (MENA region, Country, Site language, MENA flag) filter GA4 charts only. Checked on page 7: with
  MENA flag = MENA, the Search Console table still shows its Non-MENA row.
- Organic page: Region / Country / Device Category act on the Search Console Site charts; Page language on the
  Pages charts.
- Fixed page filters on pages 3-5 act on the GA4 source of that page.
- Checked in view mode: Full MENA region drop-down lists only GCC (the only group with data); GCC page 2 users;
  North Africa and Middle East pages No data; Non-MENA page No data.

## Data on 14 Dec 2026 (valid, small)

- GA4: 2 active users, 2 sessions, Saudi Arabia (GCC), /sa/en/ (English), 4 views, engagement rate 100%,
  average session 00:12:49. Sources Direct and tagassistant.google.com / referral (our own GTM preview testing;
  not excluded, a GA4 internal-traffic rule needs management approval).
- Search Console: 1 impression, 0 clicks, CTR 0%, position 3, desktop, Non-MENA, landing page the root URL.
- "No data" on North Africa, Middle East and Non-MENA pages is correct, not an error.

## Branding

Theme: text #201F1A, chart titles #413F32, palette colour 1 #413F32, colour 2 #C7D2AC, accent and header
bands #C7D2AC, white canvas. Arial.

## Fixes made during validation

- Organic page geo map (Search Console impressions by country) shows the one US impression, consistent with
  the Non-MENA rows in its tables.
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
