// Phase 9 Milestone 4: laboratory alignment (owner rules of 30 Nov 2026, superseding earlier ones).
//   * The laboratory scans the same permanent Kit QR (or a historical sample label) and sees identifiers, patient
//     initials, age, date of birth, gender, the questionnaire QUESTIONS and ANSWERS (section A required, section B Q1–Q10) and
//     operational data. Restricted synthetic pilot only.
//   * NO consent information of any kind (no status, count, choices, documents, signatures, guardian data), no full
//     name, no contact data, no ID numbers. Explicit allowlist below.
//   * A sample dispatched to a laboratory is visible only to operators assigned to that laboratory.
//   * PRODUCTION (approved pack v1.0, 8 Dec 2026): only what consent C3 and Privacy Notice §5.1 allow to be sent —
//     Kit ID, sex at birth, date of birth (shown in full since 24 Dec 2026, owner), collection date, recent hair treatments, home postal code.
//     Plus the patient's initials ("M. A."; owner, 29 Dec 2026; NOT listed in consent C3 / Privacy Notice §5.1 v1.0 and v1.1).
//     No lifestyle answers (they stay in Saudi Arabia), no other identifiers or answers.
import type { Deps } from '../../context.ts';
import type { Queryable } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { QUESTIONNAIRE as V10_QUESTIONNAIRE, type T } from '../../content/consent-pack/lbm-trc-con-001-v1.0.ts';
import { QUESTIONNAIRE as R2_QUESTIONNAIRE } from '../../content/consent-pack/lbm-trc-con-001-v1.0-r1.ts';
import { QUESTIONNAIRE as V11_QUESTIONNAIRE } from '../../content/consent-pack/lbm-trc-con-001-v1.1.ts';
import { readAnswers, residenceText, type LifestyleAnswers, type SampleAnswers } from '../consents/pack.ts';
import { patientInitials } from '../identifiers/identifiers.service.ts';

type Item = { key: string; question: T; answer: T | null; state: 'answered' | 'unanswered' | 'skipped' | 'not_applicable' | 'restricted' | 'pending' };
const plain = (s: string): T => ({ en: s, ar: s });
/** C3 / §5.1 of the approved pack: section 1 items the laboratory may receive in production. */
export const LAB_C3_ITEMS = ['kit_id', 'gender', 'date_of_birth', 'collection_date', 'postal_code', 'hair_treatments_4w'];

/**
 * K1 (owner approval 1 Dec 2026): the laboratory may see or act on a sample ONLY when it is routed to one of the
 * operator's laboratories. Unrouted samples (no destination laboratory) are not visible to laboratories at all; an
 * administrator assigns the laboratory first. Another laboratory's or an unrouted sample looks exactly like an unknown label.
 */
export async function assertLabAccess(db: Queryable, userId: string, sample: { id: string }) {
  const r = (await db.query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM staff_lab_assignments a WHERE a.user_id = $2 AND a.laboratory_id = s.laboratory_id AND a.revoked_at IS NULL) AS ok
       FROM samples s WHERE s.id = $1 AND s.laboratory_id IS NOT NULL
        -- Migration 0025: a sample becomes visible to its laboratory only after LinusBio MENA's international dispatch.
        AND s.status NOT IN ('collected', 'packaged', 'ready_for_dispatch', 'dispatched_to_mena', 'received_at_mena', 'on_hold_at_mena', 'ready_for_shipment')`, [sample.id, userId])).rows[0];
  if (!r?.ok) throw new AppError(404, 'SAMPLE_NOT_RECOGNISED', 'This is not a recognised TRACED sample label.');
}

/** Identifiers + initials + questionnaire for one sample. Consent is never read here. */
export async function labQuestionnaireView(deps: Deps, sampleId: string) {
  const db = deps.db;
  const r = (await db.query<{ registration_id: string; tracking_id: string; customer_code: string | null; first_name: string; last_name: string; gender: string; dob: string;
    collected_at: Date; collection_area: string | null; collection_area_note: string | null; collection_mode: string; kit_code: string | null; partner_ref: string | null; pack: boolean; pack_version: string | null }>(
    `SELECT s.registration_id, r.tracking_id, u.customer_code, p.first_name, p.last_name, p.gender, patient_birth_text(p.date_of_birth, p.birth_year, p.birth_month, p.dob_precision) AS dob, s.collected_at, s.collection_area, s.collection_area_note, s.collection_mode, k.kit_code,
            (SELECT o.external_ref FROM order_partner_refs o WHERE o.registration_id = r.id AND o.superseded_at IS NULL LIMIT 1) AS partner_ref,
            EXISTS (SELECT 1 FROM questionnaire_answers qa WHERE qa.registration_id = r.id) OR EXISTS (SELECT 1 FROM order_consents oc WHERE oc.registration_id = r.id) AS pack,
            (SELECT v.version FROM order_consents oc JOIN consent_pack_versions v ON v.id = oc.pack_version_id WHERE oc.registration_id = r.id) AS pack_version
       FROM samples s JOIN registrations r ON r.id = s.registration_id JOIN users u ON u.id = r.account_user_id JOIN patients p ON p.id = r.patient_id
       LEFT JOIN kits k ON k.id = s.kit_ref WHERE s.id = $1`, [sampleId])).rows[0]!;
  const production = deps.config.env === 'production';
  const ids = production
    ? { kitId: r.kit_code, customerId: null, orderId: null, partnerRef: null }
    : { kitId: r.kit_code, customerId: r.customer_code, orderId: r.tracking_id, partnerRef: r.partner_ref };
  const initials = patientInitials(r.first_name, r.last_name);
  if (!r.pack) return { identifiers: ids, patientInitials: initials, questionnaire: null };
  // Question wording of the revision this order was signed on (v1.0: "Sex at birth"; the r2 draft: "Gender").
  const QUESTIONNAIRE = r.pack_version === '1.1' ? V11_QUESTIONNAIRE : r.pack_version === '1.0' || !r.pack_version ? V10_QUESTIONNAIRE : R2_QUESTIONNAIRE;
  const S1 = QUESTIONNAIRE.section1;
  const q1 = (key: string) => S1.items.find((i) => i.key === key)!.text;

  const answers = await readAnswers(db, deps, r.registration_id, ['sample', 'lifestyle', 'residence']);
  const s = answers.sample?.answers as SampleAnswers | undefined;
  const opt = (key: string, value: string | undefined): T | null => {
    const item = [...S1.items, ...QUESTIONNAIRE.section2.items].find((i) => i.key === key);
    const o = item && 'options' in item ? item.options.find((x) => x.value === value) : undefined;
    return o ? o.text : null;
  };
  const treatments = (): T | null => {
    if (!s) return null;
    const t = s.hairTreatments4w;
    if (t.answer === 'no') return S1.treatmentOptions.no;
    const kinds = t.kinds.map((k) => S1.treatmentOptions.kinds.find((x) => x.value === k)!.text);
    return { en: `${S1.treatmentOptions.yes.en} ${kinds.map((k) => k.en).join(', ')}`, ar: `${S1.treatmentOptions.yes.ar} ${kinds.map((k) => k.ar).join('، ')}` };
  };
  const genderText: Record<string, T> = { male: { en: 'Male', ar: 'ذكر' }, female: { en: 'Female', ar: 'أنثى' } };
  const collectedOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(r.collected_at);
  const sectionA: Item[] = ([
    { key: 'kit_id', question: q1('kit_id'), answer: r.kit_code ? plain(r.kit_code) : null, state: r.kit_code ? 'answered' : 'not_applicable' },
    { key: 'gender', question: q1('gender'), answer: genderText[r.gender] ?? null, state: genderText[r.gender] ? 'answered' : 'unanswered' },
    // Owner, 24 Dec 2026: the laboratory sees the date of birth (YYYY-MM for historical month-only records).
    { key: 'date_of_birth', question: q1('date_of_birth'), answer: plain(r.dob), state: 'answered' },
    { key: 'collection_date', question: q1('collection_date'), answer: plain(collectedOn), state: 'answered' },
    { key: 'postal_code', question: q1('postal_code'), answer: s?.postalCode ? plain(s.postalCode) : null, state: s?.postalCode ? 'answered' : 'unanswered' }, // optional since 7 Dec 2026
    { key: 'hair_treatments_4w', question: q1('hair_treatments_4w'), answer: treatments(), state: s ? 'answered' : 'unanswered' },
    { key: 'hair_products_48h', question: q1('hair_products_48h'), answer: s ? opt('hair_products_48h', s.hairProducts48h) : null, state: s ? 'answered' : 'unanswered' },
    { key: 'collection_area', question: q1('collection_area'), answer: (() => { const a = opt('collection_area', r.collection_area ?? undefined); return a && r.collection_area_note ? { en: `${a.en} ${r.collection_area_note}`, ar: `${a.ar} ${r.collection_area_note}` } : a; })(),
      state: r.collection_area ? 'answered' : r.collection_mode === 'customer_declared' || r.collection_mode === 'kit_received' ? 'not_applicable' : 'unanswered' },
  ] as Item[]).map((i): Item => (production && !LAB_C3_ITEMS.includes(i.key) ? { ...i, answer: null, state: 'restricted' } : i));
  if (production) {
    return {
      identifiers: ids, patientInitials: initials,
      questionnaire: { packVersion: r.pack_version, collectionMode: r.collection_mode, sectionA: { title: S1.title, items: sectionA }, residence: null, sectionB: null },
    };
  }
  // r2-2 (synthetic pilot only): country, region, city of residence; district restricted; never an exact address.
  const res = answers.residence?.answers;
  const rt = res ? residenceText(res, false) : null;
  const R = R2_QUESTIONNAIRE.residence;
  const residenceItems: Item[] = [
    { key: 'residence_country', question: R.fields.country, answer: rt ? { en: rt.country.en, ar: rt.country.ar } : null, state: rt ? 'answered' : 'unanswered' },
    { key: 'residence_region', question: R.fields.region, answer: rt?.region ?? null, state: rt?.region ? 'answered' : rt ? 'not_applicable' : 'unanswered' },
    { key: 'residence_city', question: R.fields.city, answer: rt?.city ?? null, state: rt?.city ? 'answered' : 'unanswered' },
    { key: 'residence_district', question: R.fields.district, answer: null, state: 'restricted' },
  ];
  const life = answers.lifestyle?.answers as LifestyleAnswers | undefined;
  const sectionB: Item[] = QUESTIONNAIRE.section2.items.map((it) => {
    const v = life?.[it.key as keyof LifestyleAnswers];
    return { key: it.key, question: it.text, answer: v ? opt(it.key, v) : null, state: !life ? 'skipped' : v ? 'answered' : 'unanswered' };
  });
  return {
    identifiers: ids, patientInitials: initials,
    questionnaire: {
      packVersion: r.pack_version, collectionMode: r.collection_mode, // customer_declared = home self-collection, not staff-verified
      sectionA: { title: S1.title, items: sectionA },
      residence: rt ? { title: R.title, items: residenceItems } : null,
      sectionB: { title: QUESTIONNAIRE.section2.title, status: !life ? 'skipped' : answers.lifestyle!.complete ? 'completed' : 'partial', items: sectionB },
    },
  };
}
