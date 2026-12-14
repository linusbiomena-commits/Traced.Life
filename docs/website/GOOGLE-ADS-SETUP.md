# TRACED MENA: Google Ads account (setup record, 14 Dec 2026)

Status: account CREATED, setup INCOMPLETE at the billing step (by design). No campaign, no payment method, no spend.
Owner instruction: "Independent Google Ads and Google Business Profile Setup" (14 Dec 2026). No paid advertising without
separate approval.

> Update 14 Dec 2026: management chose a full MENA advertising strategy (supersedes Saudi-only). Targeting rules,
> market assessment and blocked countries: `MENA-ADVERTISING-STRATEGY.md`. Billing and advertiser verification stay
> pending until management supplies company documents. Account security: 2-Step Verification is now ON (see below).

## Account

| Item | Value |
|---|---|
| Customer ID | **758-007-3615** (account name "TRACED MENA") |
| Google account | info@tracedmena.life (the only user; the account was created from it, so it is the owner/admin) |
| Manager (MCC) | none. Not linked to any LinusBio / Traced US manager or account (the sign-in had no other Ads accounts) |
| Billing country | Saudi Arabia (permanent) |
| Time zone | (GMT+03:00) Saudi Arabia Time (permanent) |
| Currency | Saudi Riyal (SAR) (permanent) |
| Business name entered | TRACED MENA; website https://www.tracedmena.life |
| Campaigns | 0 (used "Not ready for a campaign? Set up an account only") |
| Spend | SAR 0. No payments profile, no payment method, no offer code |
| GA4 link | NOT linked. The sign-up offered GA4 "Traced MENA" with metric and audience import on by default; both were switched off and the step was skipped. GA4 → Google Ads links: 0 (checked after) |
| Tags | none installed; GTM-PGWWG4K9 version 2 unchanged; ad consent signals stay denied |

Before 14 Dec the Google account had no Google Ads account ("You do not have any Google Ads accounts"), so this is not a duplicate.

## Blocker (needs management)

The last sign-up step "Confirm your account and payment settings" requires **Create new payments profile** before
Submit. Every Google Ads page (campaigns, access, settings) redirects to it, so account access, policy and advertiser
verification screens cannot be opened yet. Not done, as instructed: the payments profile needs the registered legal
name, address, tax/VAT details and a payment method, none of which are in the project records.

To finish (owner, when advertising is approved), in Google Ads 758-007-3615:
1. Create the payments profile as **Organization**, with the registered legal name and address exactly as on the
   Commercial Registration (advertiser verification fails if the name or country differ), VAT number if registered.
2. Add a payment method only when spend is approved. Answer the two optional marketing questions (No is fine), Submit.
3. Then: Admin → Access and security: add a second administrator from the MENA organisation; turn on the account's
   2-Step Verification requirement.
4. Complete Advertiser verification when Google asks (organisation registration document showing the legal name,
   location and registration number + government photo ID of an authorised representative; up to 5 business days).

## Security finding

Resolved 14 Dec 2026 ~10:28: the owner turned on 2-Step Verification (phone 055 141 5599 + Google prompt) and added a
verified recovery email. Still open: recovery phone, backup codes. Earlier the same day it was OFF with no recovery options. This one account is the sole owner of GA4, GTM, Search Console and Google Ads. Recommended (owner, needs
the owner's phone): turn on 2-Step Verification, add recovery phone and email, add a second admin to each product.

## Healthcare advertising findings (to be confirmed by Legal / Regulatory)

- Google Ads "Healthcare and medicines" policy: some health content is restricted or needs Google certification and
  approved countries; at-home test kits are allowed subject to country regulation. TRACED is a hair test analysed by a
  laboratory (Linus Biotechnology, US). Google may review ads under this policy; no certification is known to be
  required for an environmental-exposure / wellness test, but this depends on how the product is classified.
- Google "Personalized advertising" policy: health conditions and sensitive categories cannot be used for targeting;
  matches our rule of no health audiences, no Customer Match, no remarketing.
- Saudi Arabia, SFDA: medical devices (including IVDs) may not be advertised without prior SFDA advertising approval
  (requirement MDS-REQ 8), and the device needs an SFDA marketing authorisation (MDMA). Whether the TRACED kit is a
  medical device / IVD in Saudi Arabia is NOT established in the project records (the website states no SFDA approval;
  a draft "wellness / environmental exposure" classification statement is still awaiting approval). **Management must
  obtain a regulatory determination before any ad runs.** Public-facing ads must also be in Arabic.
- Ad content must not claim diagnosis or treatment, use SFDA or other regulator names/logos, or imply approval.

## Not done (by instruction)

No campaign, payment method, charges, GA4 link, conversion/remarketing tags, enhanced conversions, Customer Match,
health audiences, data uploads or auto-applied campaigns. Microsoft Clarity excluded by management decision (14 Dec 2026).

Sources: Google Ads Healthcare and medicines policy (support.google.com/adspolicy/answer/176031), Advertiser verification
(support.google.com/adspolicy/answer/9703665, /9872280), SFDA medical device advertising (sfda.gov.sa, MDS-REQ 8 V4).
Screenshots: `docs/website/google-ads-gbp-screenshots/` 1–4.
