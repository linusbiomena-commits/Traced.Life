# TRACED MENA: social media analytics integration assessment (15 Dec 2026)

**Scope decision (15 Dec 2026, management): Instagram, Facebook and TikTok only. X and LinkedIn are deferred
(out of scope for now); their research is kept below for later.**

Scope: organic analytics for the official MENA accounts only (source of truth `scripts/social-links.mjs`):

| Platform | Account | Status |
|---|---|---|
| Instagram | @tracedmena.life | Not connected |
| Facebook | TRACED MENA / LinusBio MENA Page (repo has only a share link; the canonical Page URL is still needed) | Not connected |
| X | @tracedmenalife | Deferred (out of scope for now) |
| TikTok | @tracedmena.life | Not connected |
| LinkedIn | linkedin.com/company/linusbio-mena (access to be confirmed) | Deferred (out of scope for now) |

US LinusBio / traced.life accounts are out of scope. No pixel, tag, ads, remarketing, private messages or
follower identities. Nothing was purchased, no trial was started, no account or app was created.

Prices: vendor pages fetched 15 Dec 2026, 3.75 SAR/USD. **[unverified]** marks facts not confirmed on an
official page.

## 1. Platform APIs

| | Instagram | Facebook Page | X | TikTok | LinkedIn |
|---|---|---|---|---|---|
| Official API | Instagram Graph API (v27.0) | Graph API Page Insights (v27.0) | X API v2, pay-per-use | Display API v2 (Login Kit); or API for Business (Accounts / organic) | Community Management API (`Linkedin-Version` YYYYMM) |
| Account requirement | Professional (Business or Creator) account linked to the Facebook Page | Page; token holder needs the Analyze task | Own account; app owned by the account owner ("owned reads") | Any account (Display) / Business account (Business API) | Page super admin verifies the app; registered legal entity, business email, privacy policy |
| Read-only permissions | `instagram_basic`, `instagram_manage_insights`, `pages_read_engagement` | `read_insights`, `pages_read_engagement` | `tweet.read`, `users.read`, `offline.access` | `user.info.basic`, `user.info.stats`, `video.list` | `rw_organization_admin` (the documented scope for page stats; we only read) |
| Approval | None for own accounts (Standard Access for app-role users) | None for own Page | None; prepaid credits | App review required for production **[timeline unverified]** | Access form, then Development tier; Standard tier needs review **[no SLA]** |
| Metrics | views (replaced impressions 21 Apr 2025), reach, accounts engaged, total interactions, likes, comments, shares, saves, reposts, follows/unfollows, profile link taps, followers; per-post insights | page_media_view (views), page_follows, daily follows, post engagements, total actions (link/CTA clicks); per-post metrics. Impressions and page_fans removed 15 Nov 2025 | followers (current only); per post: impressions, likes, replies, reposts, quotes, bookmarks, URL link clicks, profile clicks | Display: followers, likes, video count; per video views, likes, comments, shares. Business API adds daily followers, profile views, audience countries **[third-party docs]** | follower gains by day (organic/paid), total followers; per-post impressions, clicks, reactions, comments, shares |
| Country data | follower / engaged audience by country, top 45, needs ≥100 followers or engagements | top 45 countries, needs ≥100 people | **none** | Display: none; Business API: last 60 days, ≥100 followers **[third-party]** | follower counts by country, lifetime only, top 100 |
| History | about 2 years, 30-day query window **[unverified]**; up to 48 h lag | 2 years, 90 days per query | private/organic metrics only for posts < 30 days old | about 60 days (Business API) **[third-party]** | last 12 months, to 2 days before today |
| Token (automation) | Page token from Facebook Login does not expire (can be invalidated) | long-lived Page token, no expiry | 2 h access + refresh token | 2 h access, 180-day refresh token | 60-day access token; refresh tokens only for approved partners → re-authorise every 60 days |
| API cost | Free | Free | about $0.001 per owned read; estimated $1–3/month ≈ **4–11 SAR** (estimate; legacy Basic $200 / Pro $5,000 plans being phased out **[secondary sources]**) | Free | Free |

There is no free Google-built Looker Studio connector for Meta, X, TikTok or LinkedIn **[could not load
Google's connector list to confirm]**.

## 2. Connectors for Looker Studio

| Vendor | Covers all 5 | Cheapest suitable plan | Free | SAR / month |
|---|---|---|---|---|
| Windsor.ai | Yes | Standard (7 sources) $99 annual / $118 monthly; Basic (3 sources) $19 / $23 | 30-day trial, then Forever Free (1 source, 1 account); card requirement not confirmed | Standard **371.25** / 442.50; Basic 71.25 / 86.25 |
| Supermetrics | Yes | Growth (7 sources) €159 annual / €199 monthly | 14-day trial, no card; no free plan | about 700–875 (EUR, rate not verified) |
| Porter Metrics | 4 of 5 (no X organic) | $12.50 per account/month annual; 4 accounts $50 | **Free forever: 3 accounts, 30-day history, no card** | 187.50 (4 accounts); free 0 |
| Power My Analytics | **[coverage unverified]** | Business $41.63 annual / $49.95 monthly **[third-party]** | 14-day trial **[third-party]** | 156.11 / 187.31 **[unverified]** |
| Catchr | Instagram + Facebook only listed | Starter $239/yr | 14-day trial, no card | 74.69 (does not cover all 5) |
| Dataslayer | Instagram confirmed only | Starter €29/mo annual | Free: 1 connector, manual refresh | EUR |

"Free trial" ≠ free: Windsor (30 days), Supermetrics, Power My Analytics and Catchr (14 days) are trials.
Genuinely free: Porter Free (3 accounts, 30-day history), Windsor Forever Free (1 source), Dataslayer Free
(1 connector, manual refresh), and the DIY Apps Script route below.

## 3. Recommendation

**In-scope summary (Instagram, Facebook, TikTok): free route = 0 SAR/month.** Paid options for these three:
Windsor.ai Basic (3 sources: Facebook Page, Instagram, TikTok organic **[confirm TikTok organic is a
selectable Basic source before buying]**) **71.25 SAR/month** annual / 86.25 monthly; Porter Free (3
accounts, 30-day history) 0 SAR, or Porter paid 3 accounts × $12.50 = **140.63 SAR/month** annual for
longer history. Recommended: the free route first; nothing is bought without management approval.

**Free route (0–11 SAR/month, all five platforms; X and LinkedIn steps are deferred)** — recommended to start:

1. **Instagram + Facebook:** Google Apps Script → Google Sheet (company Drive) → Looker Studio. Daily time
   trigger; long-lived Page token stored in Script Properties (never in code, never in chat). No app review.
2. **LinkedIn (deferred):** apply for Community Management API (Development tier). Until approved, monthly page
   analytics export (up to 365 days) uploaded to the same Sheet. Expect re-authorisation every 60 days.
3. **TikTok:** Display API via Apps Script after TikTok app review (followers, per-video counts; no country
   data), or monthly TikTok Studio export (60 days).
4. **X (deferred):** no free automated option. Either approve ~4–11 SAR/month pay-per-use credits (hard spending limit,
   no auto-recharge) or record post metrics manually.

**Paid alternatives for all five (deferred with X/LinkedIn; need management approval):**
- Windsor.ai Standard: all five, **371.25 SAR/month** annual (442.50 monthly).
- Porter (Facebook, Instagram, LinkedIn, TikTok) + X DIY: **about 192–199 SAR/month**.
- Windsor Basic (Facebook, Instagram, LinkedIn) + TikTok/X DIY or export: **about 75–83 SAR/month**.

Total expected monthly cost for the current scope (Instagram, Facebook, TikTok): **0 SAR**. If X is added
later with API credits: 4–11 SAR.

## 4. Privacy and security

- Read-only scopes only; tokens belong to company accounts and live in Apps Script Properties or the
  vendor's OAuth store, never in the repository, scripts or chat. No passwords anywhere.
- Only aggregate account and post metrics. No follower identities, comments text, messages or customer data.
- Audience country data is aggregate with platform thresholds (≥100). Do not present worldwide account
  metrics as MENA-only.
- Connector vendors (Windsor, Supermetrics, Porter) process the data on their servers: review their data
  processing terms before connecting.

## 5. Owner / management actions

1. **Meta:** confirm @tracedmena.life is a Business/Creator account linked to the TRACED MENA Facebook Page;
   send the canonical Page URL. Create a Meta developer app (Business type) in the company Business
   portfolio, owner holds the app role, generate a long-lived Page token and paste it into Script Properties
   yourself.
2. **LinkedIn (deferred):** a super admin of the LinusBio MENA page creates a developer app, verifies it from the Page
   and submits the Community Management access form (legal name, address, business email, website,
   privacy policy URL). Meanwhile export page analytics monthly.
3. **TikTok:** switch @tracedmena.life to a Business account; register at developers.tiktok.com, add Login
   Kit (`user.info.basic`, `user.info.stats`, `video.list`) and submit for review; or export monthly.
4. **X (deferred):** decide: ~4–11 SAR/month API credits (account owner creates the app, hard limit, no auto-recharge)
   or manual tracking.
5. **Paid connector (optional):** approve budget first; only no-card trials; connect via the vendor's OAuth
   with the owner's login.
6. **UTM:** adopt the convention below for bio links and posts.

## 6. UTM convention (future posts)

- `utm_source` = `instagram` | `facebook` | `tiktok` (lowercase; `x` / `linkedin` reserved for later)
- `utm_medium` = `social` (a GA4 Organic Social medium value; do not use `organic_social`)
- `utm_campaign` = `YYYYMM_topic`, e.g. `202612_lab_reports`; optional `utm_content` = post slug
- Never put names, emails, Kit IDs, patient or health information or user IDs in UTMs.
- Example: `https://www.tracedmena.life/sa/en/?utm_source=instagram&utm_medium=social&utm_campaign=202612_launch`
- The website's existing URL sanitisation and consent mode are unchanged; whether UTM parameters reach GA4
  under the current sanitisation needs the separate technical and privacy review before relying on them.
  Untagged social clicks are still classified by GA4 from the referrer (Organic Social channel).

## 7. Dashboard pages built (report bd514969-2c41-4f1c-9b9d-6fb821dede6a)

| # | Page | Page ID | Fixed page filter | Today |
|---|---|---|---|---|
| 10 | Social Media Executive Overview | p_l485cwk89d | Social referrals - GA4 (Instagram, Facebook, TikTok) | GA4 social referral visits, all regions labelled; 0 / No data so far |
| 11 | Instagram Performance | p_qwixk8k89d | Instagram referrals - GA4 | same, Instagram only |
| 12 | Facebook Performance | p_o58f6bl89d | Facebook referrals - GA4 | same, Facebook only |
| 13 | TikTok Performance | p_7q1j6fl89d | TikTok referrals - GA4 | same, TikTok only |

Each page states in its notes box that account analytics (followers, reach, views, engagement, posts)
are **not connected yet, so unavailable, not zero**, lists the planned metrics and source, and never adds
followers or reach across platforms. Account-level metrics, once connected, are worldwide; only
platform audience-country breakdowns can be grouped into GCC / North Africa / Middle East / Non-MENA.

## Sources

Meta: developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights,
/docs/instagram-platform/changelog, /docs/graph-api/reference/insights,
/blog/post/2025/08/15/page-insights-api-updates/, /docs/graph-api/overview/access-levels,
/docs/facebook-login/guides/access-tokens/get-long-lived.
X: docs.x.com/x-api/getting-started/pricing, docs.x.com/x-api/fundamentals/metrics.
LinkedIn: learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/follower-statistics,
/community-management-app-review, /shared/authentication/programmatic-refresh-tokens.
TikTok: developers.tiktok.com/doc/tiktok-api-scopes/, /doc/oauth-user-access-token-management,
/doc/tiktok-api-v2-video-object; docs.supermetrics.com (TikTok organic).
GA4: support.google.com/analytics/answer/9756891.
Pricing: windsor.ai/pricing, supermetrics.com/pricing/looker-studio, portermetrics.com/pricing,
catchr.io/pricing, dataslayer.ai/pricing, capterra.com (Power My Analytics).
