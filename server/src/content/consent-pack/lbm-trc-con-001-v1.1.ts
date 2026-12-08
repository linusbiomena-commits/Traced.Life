// TRACED customer consent pack LBM-TRC-CON-001, VERSION 1.1 (DRAFT until the owner publishes it with its approval record).
//
// Owner instruction (8 Dec 2026): "there is no id check by collection staff and change sex at birth to gender".
// v1.1 is v1.0 (the legally approved text, content/consent-pack/lbm-trc-con-001-v1.0.ts) with EXACTLY these changes and
// nothing else. It is derived from v1.0 in code, so no other wording can drift:
//   1. Privacy Notice §2 table: the "Identity check" row is removed (partner staff no longer check an ID, since 7 Dec 2026).
//   2. "sex at birth" → "gender" and "الجنس عند الولادة" → "الجنس" at its four places: Privacy Notice §2 table
//      ("Sample information"), Privacy Notice §5.1, Part B consent C3 and the Part C sample questionnaire label.
// Every other word (including "Full name as on ID", "ID number … not sent" and "We may ask you to confirm your identity")
// is unchanged. Orders signed on v1.0 keep v1.0.

import * as v10 from './lbm-trc-con-001-v1.0.ts';
import type { Block, T } from './lbm-trc-con-001-v1.0-r1.ts';
export type { Block, QItem, QOption, T } from './lbm-trc-con-001-v1.0-r1.ts';

export const PACK = { ...v10.PACK, version: '1.1', sourceVersion: '1.0' };
export const FINAL_VALUES = v10.FINAL_VALUES;

/** The complete list of differences from v1.0 (owner instruction, 8 Dec 2026). */
export const CHANGES_FROM_V10 = [
  { id: 'v1.1-1', change: 'Privacy Notice §2: "Identity check" row removed (no ID check by collection staff).' },
  { id: 'v1.1-2', change: '"sex at birth" → "Gender" / "الجنس عند الولادة" → "الجنس" (Privacy Notice §2 and §5.1, consent C3, questionnaire label).' },
] as const;
export const CHANGE_HISTORY: { id: string; date: string; requestedBy: string; status: string; change: string }[] =
  CHANGES_FROM_V10.map((c) => ({ id: c.id, date: '2026-12-08', requestedBy: 'owner', status: 'approved_by_owner', change: c.change }));

const EN: [RegExp, string][] = [[/\bSex at birth\b/g, 'Gender'], [/\bsex at birth\b/g, 'gender']];
const AR: [RegExp, string][] = [[/الجنس عند الولادة/g, 'الجنس']];
let replaced = { en: 0, ar: 0 };

/** Deep copy of a v1.0 structure with the gender wording replaced in English and Arabic strings only. */
function regender<V>(value: V): V {
  if (Array.isArray(value)) return value.map((v) => regender(v)) as V;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === 'string' && (k === 'en' || k === 'ar')) {
        let s = v;
        for (const [re, to] of k === 'en' ? EN : AR) s = s.replace(re, () => { replaced[k as 'en' | 'ar'] += 1; return to; });
        out[k] = s;
      } else out[k] = regender(v);
    }
    return out as V;
  }
  return value;
}

const isIdentityCheckRow = (row: unknown) => Array.isArray(row) && (row[0] as T | undefined)?.en === 'Identity check';
let removedRows = 0;
const notice = regender(v10.PRIVACY_NOTICE);
export const PRIVACY_NOTICE: typeof v10.PRIVACY_NOTICE = {
  ...notice,
  blocks: notice.blocks.map((b: Block) => {
    if (b.kind !== 'table') return b;
    const rows = b.rows.filter((r) => !isIdentityCheckRow(r));
    removedRows += b.rows.length - rows.length;
    return { ...b, rows };
  }),
};
export const CONSENT_FORM: typeof v10.CONSENT_FORM = regender(v10.CONSENT_FORM);
export const QUESTIONNAIRE: typeof v10.QUESTIONNAIRE = regender(v10.QUESTIONNAIRE);
export const PART_D: typeof v10.PART_D = v10.PART_D; // unchanged (no gender or ID-check wording)

// Build-time guard: exactly the instructed changes, or the module refuses to load.
if (removedRows !== 1 || replaced.en !== 4 || replaced.ar !== 4) {
  throw new Error(`LBM-TRC-CON-001 v1.1 derivation changed ${removedRows} row(s), ${replaced.en} English and ${replaced.ar} Arabic passage(s); expected 1, 4 and 4`);
}
replaced = { en: 0, ar: 0 };
