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
