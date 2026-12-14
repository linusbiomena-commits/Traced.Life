# TRACED MENA digital marketing dashboard (Looker Studio / Data Studio)

Status (14 Dec 2026): IN PROGRESS. Data Studio API and the Google Analytics connector are authorised for
info@tracedmena.life; the GA4 property is selected. **Blocked:** Data Studio's first-use account setup requires
accepting the Data Studio Terms of Service and the Google Ads Data Processing Terms, which only the owner may do.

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

Site language (on `Page path`): `CASE WHEN REGEXP_MATCH(Page path, "^/sa/ar/.*") THEN "Arabic" WHEN REGEXP_MATCH(Page path, "^/sa/en/.*") THEN "English" ELSE "Other" END`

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
