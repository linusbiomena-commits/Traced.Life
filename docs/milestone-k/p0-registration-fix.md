# P0 — "Patient details can't be changed after the sample has been collected" on a new registration (1 Dec 2026)

**Status:** fixed and tested locally. **Not deployed:** it waits for the owner's deployment approval together with K4 and the five-identifier correction (`deployment-plan-five-identifiers.md`).

## Report
The owner was testing a **new** registration on a mobile phone on the pilot. After *Submit registration* on *Review and submit*, the page showed: "Patient details can't be changed after the sample has been collected. Please contact support." No sample existed for that registration.

## Root cause (confirmed by reproduction)
- **Source:**
  - The message is the frontend translation of the backend error `409 PATIENT_LOCKED`.
  - It is raised by `applyPatientCorrection()` in `server/src/modules/registrations/registrations.service.ts`.
  - It is not a frontend mapping mistake. No other error is mapped to that message.
- **Mechanism:**
  1. Every *Myself* order reuses the account's single "self" patient record (`patients_one_self_per_account`).
  2. On each new self registration, `resolvePatient()` compared the submitted details with the stored ones using **strict string equality** and treated any difference as a *correction*.
  3. A correction is refused once any registration of that person has gone past pre-collection, which happens once a sample is collected.
  4. So a returning customer whose earlier "Myself" order had a collected sample was blocked by details that were **the same person's**.
- **What made identical details "different":**
  - **Birth date precision:** the pilot form (`PILOT_REGISTRATION_PHASE9`) sends a birth **month** `YYYY-MM`. Records created before 29 Nov hold a full date `YYYY-MM-DD`. Choosing the saved *Myself* person in the form even refills year and month from the stored full date, so the submission always "differed".
  - **Letter case and spacing:** for example `noura` vs `Noura`, or extra spaces.
- **Reproduced locally:** `server/test/registration-p0.test.ts` failed before the fix with exactly `409 PATIENT_LOCKED` for (a) the birth-month form and (b) the same name in different case and spacing, after a collected sample.
- **Live evidence:** not read. The Oracle session had expired, and no live data was accessed. The live request is consistent with this cause: the pilot uses birth month + year, and the owner's account has earlier orders. If wanted, a read-only check of the owner's own account (birth precision of the stored self record, statuses of earlier orders) can be run after sign-in.
- **Not the cause:**
  - The registration transaction is atomic: tracking ID, patient, consents, questionnaire snapshot, QR, confirmation email (outbox) and audit records all sit in one transaction. A refused submission therefore left **no** partial order, orphaned answers, consumed Order ID or email.
  - The idempotency key prevents duplicates.

## Fix
- **New registrations compare for consistency, not strict equality:**
  - Names match regardless of case and spacing (NFC, trimmed).
  - A birth month matches a full date in that month (both directions).
  - Gender must match.
  - A consistent submission **reuses the person and never modifies the stored record**, whether or not it is protected. The historical snapshot stays exactly as it was.
- **A genuinely different detail:**
  - **No collected sample yet:** applied as before, as an audited correction with an encrypted revision. This is the existing rule.
  - **After a collected sample:** refused with a **specific** error `409 PATIENT_DETAILS_DIFFER` and `details.fields` (for example `["dateOfBirth"]`). The page names the fields that differ and offers *Edit patient details* (EN/AR). No new policy is introduced: the protected record is never changed.
- **Correction endpoints** (`PATCH /me|/admin/registrations/:id/patient`) are unchanged and keep `PATIENT_LOCKED`.
- **Dependents:** the same child or adult dependent is found again even when one record holds a full date and the other the birth month, so no duplicate person record is created.
- **Nothing unlocked globally:** no patient, registration or sample was modified, and no new identifier was introduced.

## Disclaimer (Review and submit)
- **Placement:** a permanently visible information note directly above the *Submit registration* button.
- **Styling:**
  - neutral background with a subtle border (`p-alert--info`), and an information icon;
  - `role="note"`; not a validation error, no checkbox, never blocks submission;
  - responsive, EN left-to-right and AR right-to-left.
- **English:**
  > **Important information**
  > Please ensure that all patient information is correct before submitting your registration. Patient details cannot be changed after the sample has been collected. If you require assistance, please contact our support team.
- **Arabic:**
  > **معلومات مهمة**
  > يرجى التأكد من صحة جميع بيانات المريض قبل إرسال طلب التسجيل. لا يمكن تعديل بيانات المريض بعد جمع العينة. إذا كنت بحاجة إلى المساعدة، يرجى التواصل مع فريق الدعم.
- **Screenshots** (synthetic, from the browser suite; mobile = 375 px viewport simulation, **not a physical device**): `docs/phase-4/screenshots/customer/11b-register-review-note-en-{desktop,mobile}.png` and `18b-register-review-note-ar-{desktop,mobile}.png`.
- The approved consent documents are unchanged.

## Tests
- `server/test/registration-p0.test.ts` covers the owner's 14 scenarios:
  - new customer;
  - returning customer;
  - returning customer after a collected sample;
  - returning customer after a released report;
  - the same dependent several times;
  - self, child and adult dependent;
  - unchanged details;
  - a permitted correction;
  - a prohibited change, refused with nothing stored, consumed or emailed;
  - failure, then retry with the same key;
  - duplicate and parallel submissions;
  - verified account.
- It also checks that the correction endpoint keeps `PATIENT_LOCKED`.
- `decisions.test.ts`: the refused "Myself" change now expects `PATIENT_DETAILS_DIFFER`, and the record is still unchanged.
- Browser (`portal.spec.ts`, EN and AR):
  - the note is visible, neutral, with its icon and exact wording;
  - it sits immediately above *Submit*;
  - *Submit* stays enabled;
  - no horizontal scroll at 375 px;
  - submission succeeds.
- UAT seed: the customer of Scenario A registers *Myself* again after a collected sample and a released report (step "returning customer … accepted").
