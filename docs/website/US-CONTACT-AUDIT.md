# TRACED MENA: US contact information audit (EN + AR), 14 Dec 2026

Status: AUDIT + PROPOSALS ONLY. Nothing on the website was changed (no website work or redeploy authorised).
Scope: every public HTML page in `dist/` (sa/en, sa/ar, country selector), excluding `dist/portal/`. Visible text
and links scanned with a script for US phones, US time zones, US addresses, US emails/domains, USD prices,
SMS STOP/HELP keywords and US-regulator wording.

## Verified MENA contact details (sources in the repo)

| Detail | Value | Where it is already used |
|---|---|---|
| Customer support phone | +966 55 141 5599 | contact page (EN/AR), portal, emails |
| Email | info@tracedmena.life | 317 occurrences, the only email on the site |
| Social | Instagram, X, TikTok, Facebook (tracedmena.life), LinkedIn (linusbio-mena) | footer of 56 pages, `scripts/social-links.mjs` |
| Operator | LinusBio MENA (no legal name / CR on record) | footer "Traced Saudi Arabia is operated by LinusBio MENA" |
| Laboratory | Linus Biotechnology, Inc., North Brunswick, New Jersey, USA | Terms and Privacy Policy (correct, approved text) |

Not verified anywhere: MENA support hours, a MENA SMS service, a Saudi office address. These must come from management.

## Findings and proposed corrections

| # | Where | Current (EN / AR) | Problem | Proposed correction | Needs |
|---|---|---|---|---|---|
| 1 | Contact page, EN + AR | "Monday to Friday, 9am to 6pm ET" / "من الاثنين إلى الجمعة، من 9 صباحًا إلى 6 مساءً بالتوقيت الشرقي" | US Eastern hours and US working week | EN: "Sunday to Thursday, [start] to [end] (Saudi time, GMT+3)". AR: "من الأحد إلى الخميس، من [البداية] إلى [النهاية] بتوقيت السعودية" | Management to confirm real support days and hours (none on record; do not guess) |
| 2 | Contact page form disclaimer, EN + AR | "To opt-out of text messages, text STOP to (862) 350-4254. For help, text HELP to (862) 350-4254." (+ Arabic) | US SMS short-code programme of Traced US; no MENA SMS service exists | Remove the whole SMS consent sentence (EN + AR). If a MENA SMS service is launched later, add its own Saudi number and opt-out wording | Owner approval to remove |
| 3 | FAQ + Report pages, EN | "Testing is performed by LinusBio MENA located in North Brunswick, NJ." | Wrong entity: the lab is Linus Biotechnology, Inc. (matches Terms §2 and Privacy §1.3) | "Testing is performed by our partner laboratory, Linus Biotechnology, Inc., in North Brunswick, New Jersey, USA." | Owner approval (wording aligns with approved legal text) |
| 4 | FAQ, AR | "يُجري الاختبار LinusBio الكائنة في نورث برونزويك بولاية نيوجيرسي." | Same, entity unclear | "يُجري التحليل مختبرنا الشريك Linus Biotechnology, Inc. في نورث برونزويك، نيوجيرسي، الولايات المتحدة الأمريكية." | Owner approval |
| 5 | Footer of 88 pages, EN + AR | "LinusBio Lab: 675 US-1, North Brunswick Township, NJ 08902" | Accurate as the lab address, but reads like a customer contact address | EN: "Laboratory (USA): Linus Biotechnology, Inc., 675 US-1, North Brunswick Township, NJ 08902". AR: "المختبر (الولايات المتحدة): ..." Keep Saudi contact (phone/email) beside it | Owner approval |
| 6 | Terms of Service, EN + AR (DPO contact) | "info@tracedmena.life or +966554322699" | Second number differs from support +966 55 141 5599 (open item K9) | Keep only if +966554322699 is the DPO's line; otherwise use +966 55 141 5599. Format as "+966 55 432 2699" | Management to confirm which number; legal text, so Legal sign-off |
| 7 | Press release (EN; AR copy too) | Dateline "NORTH BRUNSWICK, N.J. – July 7, 2026"; "Traced will retail for $299 in the U.S." | US press release republished; US price may confuse Saudi buyers | Add an editor's note at the top: "This announcement was issued in the United States. Prices and availability in Saudi Arabia are shown on our shop page." (AR equivalent) or remove the US price sentence | Owner decision |

Not problems (left as is): account-page footer "Accounts are separate from traced.life (US)" (intentional); FDA
disclaimer and blog citations of FDA/EPA/California sources (scientific references, not contact details);
`linusbio.com` footer link (parent company); `brand-contact.js` already formats phone input as +966.

## How to apply (once approved)

Corrections 1–5 and 7 are text edits in the static HTML (`dist/sa/{en,ar}/...`) plus the footer generator; 6 is
legal text and must also update the privacy/terms source scripts. After editing: `npm test`, `patch-seo --check`,
`publish-privacy-notice --check`, then a production deploy from 78a6d2d or later with the deploy-window protocol.
