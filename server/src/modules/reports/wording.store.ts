import type { Deps, SessionInfo } from '../../context.ts';
import type { Queryable } from '../../db/pool.ts';
import { decrypt, encrypt, hmac } from '../../lib/crypto.ts';
import type { ReportText, SavedWording, WordingLang } from './final/compose.ts';
import * as rules from './final/wording.mjs';

// The reviewers' saved corrections to the report wording (migration 0044). Append-only; the newest row counts.
const CONTEXT = 'report-wording';
const lookup = (deps: Deps, source: string) => hmac(deps.config.tokenHmacKey, `${CONTEXT}:${rules.key(rules.normalise(source))}`).toString('hex');

/** Corrections that apply to a report: the remembered ones, then the ones made for this report only (they win). */
export async function loadWording(db: Queryable, deps: Deps, reportFileId: string): Promise<SavedWording[]> {
  const { rows } = await db.query<{ lang: WordingLang; scope: SavedWording['scope']; source_enc: string; text_enc: string | null }>(
    `SELECT * FROM (SELECT DISTINCT ON (scope, lang, source_key) id, lang, scope, source_enc, text_enc FROM report_wording_corrections
       WHERE scope = 'all_reports' OR report_file_id = $1 ORDER BY scope, lang, source_key, id DESC) x ORDER BY scope, id`, [reportFileId]);
  return rows.flatMap((r) => (r.text_enc === null ? [] : [{ lang: r.lang, scope: r.scope, source: decrypt(deps.config.dataEncryptionKey, r.source_enc, CONTEXT), text: decrypt(deps.config.dataEncryptionKey, r.text_enc, CONTEXT) }]));
}

export type WordingChange = { lang: WordingLang; source: string; text: string | null };
/** The corrections as they would be after these changes (used to try the report before anything is saved). */
export function withChanges(current: SavedWording[], changes: WordingChange[], remember: boolean): SavedWording[] {
  const same = (a: { lang: string; source: string }, b: { lang: string; source: string }) => a.lang === b.lang && rules.key(rules.normalise(a.source)) === rules.key(rules.normalise(b.source));
  const scope = remember ? 'all_reports' as const : 'this_report' as const;
  const kept = current.filter((w) => !changes.some((c) => same(w, c) && (remember || w.scope === 'this_report')));
  const next = [...kept, ...changes.flatMap((c) => (c.text === null ? [] : [{ lang: c.lang, scope, source: c.source, text: c.text }]))];
  return next.sort((a, b) => (a.scope === b.scope ? 0 : a.scope === 'all_reports' ? -1 : 1));
}

export async function saveWording(tx: Queryable, deps: Deps, actor: SessionInfo, reportFileId: string, changes: WordingChange[], remember: boolean, requestId: string) {
  const key = deps.config.dataEncryptionKey;
  const insert = (c: WordingChange, scope: SavedWording['scope'], text: string | null) => tx.query(
    `INSERT INTO report_wording_corrections (lang, scope, source_key, report_file_id, source_enc, text_enc, actor_user_id, request_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [c.lang, scope, lookup(deps, c.source), reportFileId, encrypt(key, c.source, CONTEXT), text === null ? null : encrypt(key, text, CONTEXT), actor.userId, requestId]);
  for (const c of changes) {
    if (remember) {
      await insert(c, 'all_reports', c.text);
      // An older correction made for this report only must not hide the new one.
      const own = await tx.query(`SELECT 1 FROM report_wording_corrections WHERE scope = 'this_report' AND report_file_id = $1 AND lang = $2 AND source_key = $3 LIMIT 1`, [reportFileId, c.lang, lookup(deps, c.source)]);
      if (own.rowCount) await insert(c, 'this_report', null);
    } else await insert(c, 'this_report', c.text);
  }
}

export const wordingProblem = (unit: ReportText, lang: WordingLang, text: string): string | null => rules.wordingProblem(unit, lang, text);
export const sameSource = (a: string, b: string) => rules.key(rules.normalise(a)) === rules.key(rules.normalise(b));
/** One line, no invisible control or direction characters. */
export const cleanText = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
