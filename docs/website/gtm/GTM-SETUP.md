TRACED MENA – Google Tag Manager setup before publication (GTM-PGWWG4K9)

Prepared 14 Dec 2026. The website side is finished and verified (`docs/website/COOKIE-CONSENT.md`). These are the only
changes needed inside Google Tag Manager. Nothing here loads Google before consent: the website requests GTM only
after "Accept All" or a saved yes, and stays off on www.tracedmena.life until the go-live release.

1. Import the consent template
   - Templates > Tag Templates > New > three-dot menu (top right) > Import.
   - Choose `docs/website/gtm/traced-mena-consent-mode.tpl` from this repository. Save.
   - Check the Permissions tab shows exactly two permissions:
     - Accesses consent state: ad_storage, analytics_storage, ad_user_data, ad_personalization (write only).
     - Accesses local storage: key `traced-consent`, read only.
   - What it does: sets all four signals to denied (setDefaultConsentState), then grants analytics_storage only if the
     visitor's saved TRACED MENA choice is a yes that is under 180 days old (updateConsentState). Advertising signals
     are never granted. It sends nothing to Google itself.

2. Create the consent tag
   - Tags > New > Tag configuration: "TRACED MENA – Consent Mode". Name it "Consent Mode – TRACED MENA".
   - Triggering: "Consent Initialization - All Pages" (built in).
   - Advanced Settings > Consent Settings: "No additional consent required". Tag firing options: Once per page.

3. Create three Data Layer Variables (Variables > User-Defined > New > Data Layer Variable, version 2)
   - "DLV – mena_page_location", name `mena_page_location`
   - "DLV – mena_page_referrer", name `mena_page_referrer`
   - "DLV – mena_page_title", name `mena_page_title`

4. Check the GA4 tag "GA4 – TRACED MENA" (type Google Tag)
   - Tag ID `G-WX8FDHWF1B`.
   - Configuration parameters: `page_location` = {{DLV – mena_page_location}}, `page_referrer` = {{DLV – mena_page_referrer}},
     `page_title` = {{DLV – mena_page_title}}, `allow_google_signals` = false, `allow_ad_personalization_signals` = false.
   - Trigger: Custom Event, event name `mena_analytics_consent_granted` (exact match, not regex), All Custom Events.
   - Advanced Settings > Consent Settings: "Require additional consent for tag to fire": `analytics_storage`.
   - Tag firing options: Once per page.

5. Nothing else in the container
   - No other tags (no Google Ads, Conversion Linker, Floodlight, Clarity, Meta, TikTok, LinkedIn, custom HTML).
   - No tag on All Pages, Initialization, DOM Ready or Window Loaded. Only the consent tag uses Consent Initialization.
   - Admin > Container Settings > tick "Enable consent overview". In Tags, the shield icon should show:
     "Consent Mode – TRACED MENA": no additional consent; "GA4 – TRACED MENA": additional consent analytics_storage.

6. Preview with Tag Assistant (Preview button) on the protected preview, signed in to Vercel in the same browser:
   https://tracedlife-rek6j8mo3-linus-bio-mena.vercel.app/sa/en/pages/faqs/?utm_source=tagtest (see COOKIE-CONSENT.md)
   - Click Accept All on the cookie card.
   - Consent Initialization event: "Consent Mode – TRACED MENA" fired; Consent tab shows On-page Default denied for all four.
   - Consent tab on the later events: analytics_storage Granted, the three ad signals Denied.
   - `mena_analytics_consent_granted`: "GA4 – TRACED MENA" fired once; its consent check is met.
   - The GA4 hit: `gcs=G101`; `dl` is the page address without `?utm_source=tagtest`; `npa=1`.
   - Open a new preview session, click Reject Non-Essential: no tag fires and nothing is sent.
   - Open https://tracedlife-rek6j8mo3-linus-bio-mena.vercel.app/sa/en/account/sign-in/: Tag Assistant cannot connect
     (no Google code on portal pages), which is expected.

7. Publish
   - Submit > Publish, version name "TRACED MENA consent + GA4 v1", description "Consent template + GA4 tag, basic mode".
   - Then tell the developer. The website switches on in one release (LIVE_HOSTS, approved policy section 15).

GA4 property settings (Admin) to finish first, as recorded in COOKIE-CONSENT.md: Enhanced measurement off; Google
signals off; user-provided data off; granular location and device data off; data retention 2 months; no Google Ads or
BigQuery link; ads personalisation off for all regions.

## Status 2026-12-13 (done in the GTM UI, signed in as the TRACED MENA account)

Container GTM-PGWWG4K9 (account 6437397125, container 327523409):

- Template "TRACED MENA – Consent Mode" imported; permissions checked (consent: write only, 4 signals; local storage: `traced-consent`, read only).
- Tag "Consent Mode – TRACED MENA": trigger Consent Initialization - All Pages, once per page, no additional consent.
- Data Layer Variables: DLV – mena_page_location / mena_page_referrer / mena_page_title (v2).
- Tag "GA4 – TRACED MENA" (Google tag G-WX8FDHWF1B): page_location, page_referrer, page_title from the DLVs; allow_google_signals=false; allow_ad_personalization_signals=false; once per page; additional consent analytics_storage; trigger "TRACED MENA – Analytics Consent" (custom event `mena_analytics_consent_granted`) unchanged.
- Container Settings: consent overview enabled. Submit dialog shows "All tags have been configured for consent".
- No other tags, triggers or templates in the container.
- Version 2 "TRACED MENA consent + GA4 v1" CREATED, NOT PUBLISHED. Live is still version 1 (empty container).

GTM-WMTHWXZ9 (shown next to G-WX8FDHWF1B in the "Google tags" card): this is the Google tag ID Google created for the GA4 web stream itself. It appears in the stream's own gtag/js config ("GTM-WMTHWXZ9|G-WX8FDHWF1B") and has no other destination. It is not a US or third-party ID and nothing loads it on the site (the site loads only gtm.js?id=GTM-PGWWG4K9).

Container diagnostics (2 items, neither a defect):
1. "0% consent rate detected" – expected: no visitor has consented yet and advertising signals are denied by design.
2. "Add another administrator" – owner decision.

GA4 property "Traced MENA" (a420312036 / p569433739, stream 16539139888), checked in Admin:
- Enhanced measurement: OFF (page views only). Redact data: email active.
- Google signals: OFF ("Turn on" offered).
- User-ID / user-provided data: user-provided data collection is not available for this industry category.
- Granular location and device data: OFF.
- Ads personalization: allowed in 0 of 307 regions.
- Data retention: event 2 months, user 2 months, reset on new activity OFF.
- Google Ads links: none.

## Published 2026-12-14
- Tag Assistant on the preview (GTM Preview of version 2): consent default denied x4, update analytics only, both tags fired once, GA4 hit gcs=G101 / npa=1 / no query.
- Version 2 "TRACED MENA consent + GA4 v1" PUBLISHED by info@tracedmena.life (version 1 = empty container, kept for rollback).
- Live gtm.js reports version 2 and contains only GTM-PGWWG4K9, G-WX8FDHWF1B and the consent template.
- Website go-live in the same release window: `dpl_EpxdTqqJwddhhLDve22tUCvXXZ1k` (`78a6d2d`).
