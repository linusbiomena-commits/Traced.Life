// Consent pack LBM-TRC-CON-001 revisions known to this build (8 Dec 2026).
//   v1.0 — the legally approved text, unmodified (owner instruction 8 Dec 2026). Production serves it (published with its
//          approval record via publish-consent-pack) until v1.1 is published.
//   v1.1 — v1.0 with the owner's two changes of 8 Dec 2026 (no staff ID-check row; "gender" instead of "sex at birth").
//          Production serves it only once a Super Administrator has published it with its own approval record.
//   r2   — the earlier internal draft (r1 + r2 owner amendments: "Gender", no declaration item 3, residence section).
//          Kept for the restricted synthetic pilot and for orders already signed on it; never used in production.
import * as v10 from './lbm-trc-con-001-v1.0.ts';
import * as v11 from './lbm-trc-con-001-v1.1.ts';
import * as r2 from './lbm-trc-con-001-v1.0-r1.ts';

export type PackRevision = 'v1.0' | 'v1.1' | 'r2';
export const PACK_REVISIONS: readonly PackRevision[] = ['v1.0', 'v1.1', 'r2'];

type Residence = (typeof r2.QUESTIONNAIRE)['residence'];
export type PackSource = {
  PACK: { reference: string; sourceVersion: string; version: string; status: 'draft'; sourceSha256: string; sourceFile: string };
  CHANGE_HISTORY: { id: string; date: string; requestedBy: string; status: string; change: string }[];
  PRIVACY_NOTICE: typeof v10.PRIVACY_NOTICE;
  CONSENT_FORM: typeof v10.CONSENT_FORM;
  QUESTIONNAIRE: typeof v10.QUESTIONNAIRE & { residence?: Residence };
  PART_D: typeof v10.PART_D;
};

const SOURCES: Record<PackRevision, PackSource> = { 'v1.0': v10, 'v1.1': v11, r2 };

export function packSource(revision: PackRevision): PackSource {
  return SOURCES[revision];
}

/** The draft r2 asks for the current residential location; the approved v1.0 does not. */
export const hasResidence = (src: PackSource): src is PackSource & { QUESTIONNAIRE: { residence: Residence } } => Boolean(src.QUESTIONNAIRE.residence);
