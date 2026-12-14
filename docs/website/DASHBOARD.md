# TRACED MENA digital marketing dashboard (Looker Studio / Data Studio)

Status (14 Dec 2026): LIVE (GA4 part). Search Console part blocked on one authorisation.

- Report: "TRACED MENA Digital Marketing Dashboard", ID `bd514969-2c41-4f1c-9b9d-6fb821dede6a`
- Link (owner only): https://datastudio.google.com/u/4/reporting/bd514969-2c41-4f1c-9b9d-6fb821dede6a
- Owner info@tracedmena.life; private, not shared with anyone yet; owner's data credentials.
- Terms accepted by the owner on 14 Dec 2026 (Data Studio ToS; account setup).
- Blocker: the Search Console connector needs the owner to click Authorize (Add data > Search Console) and
  approve the Google pop-up as info@tracedmena.life. Until then pages 4-5 below are not built.
- Screenshots: `dashboard-screenshots/` (01-04).

## What is built (as of 14 Dec 2026)

Data source: embedded GA4 source "Traced MENA" (property 569433739) with calculated fields Region, MENA flag,
Site language. Responsive layout.

Page 1, "1. MENA overview":
- Header: title, date range control (all dates selectable; drill-down below gives day/week/month).
- Filter controls (drop-downs): Region, Country, Site language, MENA flag (default = MENA).
- Scorecards: Active users, New users, Sessions, Engagement rate, Average session duration.
- Time series: Active users, New users, Sessions; date drill-down Year Month > ISO Year Week > Date.
- Tables (each with Region as second dimension; metrics Active users, New users, Sessions, Engagement rate):
  Visitors by country and region; Traffic sources (channel) by region; Source / medium by region;
  New and returning visitors by region (GA4 "New / returning"); Top pages by region; Devices by region;
  Arabic vs English site by region.

Page 2, "2. Non-MENA traffic": copy of page 1 with MENA flag defaulting to Non-MENA, kept separate so it never
mixes into MENA figures. Not an advertising target.

Page 3, "3. Advertising (not active)": text only. No Google Ads data source until campaigns and billing are
approved; then spend in SAR, clicks and impressions by MENA country.

Not built yet: Search Console pages (organic clicks, impressions, CTR, position, queries, landing pages,
by country and device), the per-region sections (GCC / North Africa / Middle East) and a geo map. The filters
already give region and country views.

Notes found while building:
- GA4 connector field names: "Page path and screen class" (not "Page path"); "New / returning" exists;
  "Average engagement time" does not (Average session duration is used).
- Site language had to use STARTS_WITH; REGEXP_MATCH on "Page path and screen class" made the chart fail
  ("Data Set Configuration Error"). Current formula below.
- Current data is tiny (2 users, Saudi Arabia, /sa/en/). One source is "tagassistant.google.com / referral":
  our own GTM preview testing. Consider excluding it in GA4 later (internal-traffic rule), only with approval.

## Access and privacy

- Owner: info@tracedmena.life. Private; share only with named company accounts (Viewer). No public link.
- Data credentials: owner's. Aggregate figures only (GA4 + Search Console). No user IDs, Kit IDs, portal data or
  customer data; no blending with order or patient data.
- GA4 thresholds and 2-month retention apply: user-level detail older than 2 months is not available. Event
  aggregates (standard reports) are not affected by retention.
- Nothing is changed in GA4, GTM, Search Console or the consent banner by building the dashboard.

## Data sources

| Name | Connector | Settings |
|---|---|---|
| TRACED MENA GA4 | Google Analytics | Account Traced MENA (420312036), property 569433739 |
| TRACED MENA Search Console (site) | Search Console | sc-domain:tracedmena.life, Site Impression, Web |
| TRACED MENA Search Console (pages) | Search Console | sc-domain:tracedmena.life, URL Impression, Web |
| (Future) TRACED MENA Google Ads | Google Ads | 758-007-3615, cost in SAR; add only after billing and campaign approval |

## Calculated fields (GA4 source; Search Console uses the same on "Country")

Region (on `Country`):

```
CASE
  WHEN Country IN ("Saudi Arabia","United Arab Emirates","Kuwait","Qatar","Bahrain","Oman") THEN "GCC"
  WHEN Country IN ("Egypt","Libya","Tunisia","Algeria","Morocco","Sudan","Mauritania") THEN "North Africa"
  WHEN Country IN ("Jordan","Lebanon","Iraq","Palestine","Yemen","Syria","Iran") THEN "Middle East"
  ELSE "Non-MENA"
END
```

MENA flag: `CASE WHEN Region = "Non-MENA" THEN "Non-MENA" ELSE "MENA" END`

Site language (as built): `CASE WHEN STARTS_WITH(Page path and screen class, "/sa/ar") THEN "Arabic" WHEN STARTS_WITH(Page path and screen class, "/sa/en") THEN "English" ELSE "Other" END`

Public page (exclude portal from page rankings): `NOT REGEXP_MATCH(Page path, "^/(portal|sa/(en|ar)/account)/.*")`

Israel and Türkiye fall in Non-MENA until management decides (see `MENA-ADVERTISING-STRATEGY.md`).
Search Console country values are ISO-3 codes (e.g. "sau"); its Region field maps those codes the same way.

## Pages and charts

Every page: date range control (default last 28 days, compare to previous period), Region, Country and Site
language filters. Underlying data is never limited to Saudi Arabia.

1. **MENA overview**: scorecards for Total users, New users, Returning users (Total minus New), Sessions,
   Engaged sessions, Engagement rate, Average engagement time; time series by Date with a Day/Week/Month
   granularity control; Region bar chart; table by Country (users, sessions, engagement rate).
2. **Regions and countries**: one section each for GCC, North Africa, Middle East (scorecards + country table);
   geo map of MENA by users.
3. **Traffic sources**: Session default channel group, Session source / medium (table + pie); filtered to MENA.
4. **Arabic vs English**: users, sessions, engagement by Site language; top public pages per language.
5. **Top public pages**: Page path + Page title table (views, users, engagement time), public pages only.
6. **Devices**: Device category and Operating system, by Region.
7. **Organic search (Search Console)**: clicks, impressions, CTR, average position scorecards; time series;
   Query table (clicks, impressions, position); Landing page table; by Country and Device.
8. **Non-MENA organic traffic**: same organic and GA4 measures filtered to MENA flag = Non-MENA, reported
   separately so it does not dilute MENA figures.
9. **Advertising (placeholder)**: spend in SAR, impressions, clicks, CPC and per-country campaign results; shows
   "No campaigns yet" until a Google Ads data source is added after approval.
