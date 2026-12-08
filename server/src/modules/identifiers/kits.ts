import { randomUUID } from 'node:crypto';
import type { Deps } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { decrypt, encrypt, hmac, randomToken } from '../../lib/crypto.ts';
import { AppError } from '../../lib/errors.ts';
import { audit } from '../audit/audit.service.ts';

// Phase 9 (I3/I4): permanent physical kits. Kit ID TRC-SA-00001 (no month/year, never reset, never reused,
// 6+ digits after 99999). One opaque QR per kit, same design as customer/sample QR codes but its own prefix
// ("k1_") and key context: the QR carries no identifier and no personal data, and scanning it alone grants
// nothing (every scan endpoint authenticates and authorises).

export const KIT_TOKEN_PREFIX = 'k1_';
// 7 Dec 2026 (production preparation): QR generations. The restricted pilot, development and tests issue "k1_";
// production issues "k2_". A production server refuses every "k1_" label explicitly (PILOT_QR_NOT_VALID), so a
// printed pilot label is never taken for a production kit, even where its Kit ID text equals a production Kit ID.
export const PRODUCTION_KIT_TOKEN_PREFIX = 'k2_';
export const kitTokenPrefix = (config: { env: string }) => (config.env === 'production' ? PRODUCTION_KIT_TOKEN_PREFIX : KIT_TOKEN_PREFIX);
const KIT_TOKEN_RE = /^k[12]_[A-Za-z0-9_-]{43}$/;
export const pilotQrRefusal = () => new AppError(409, 'PILOT_QR_NOT_VALID', 'This QR code is from the closed TRACED pilot and is not valid. Do not use this kit or order and do not type its ID; set it aside and contact LinusBio MENA.');
/** Pilot kit labels with a RECORDED print (vm_72, 7 Dec 2026). Not issued in production until physical retirement is confirmed. */
export const PRINTED_PILOT_KIT_IDS = ['TRC-SA-00090', 'TRC-SA-00091', 'TRC-SA-00092', 'TRC-SA-00093', 'TRC-SA-00094', 'TRC-SA-00095',
  'TRC-SA-00096', 'TRC-SA-00097', 'TRC-SA-00098', 'TRC-SA-00099', 'TRC-SA-00177', 'TRC-SA-00182'] as const;
const kitSeqOf = (code: string) => Number(code.slice('TRC-SA-'.length));
export const qrScanRequired = () => new AppError(409, 'KIT_QR_SCAN_REQUIRED',
  'This Kit ID number was also used in the closed TRACED pilot. Scan the QR code on the kit; typing this Kit ID is not accepted here.');
/** Typed Kit ID (fallback when a label can't be scanned). Distinct from Order IDs (which contain "/"). */
export const KIT_CODE_RE = /^TRC-SA-\d{5,}$/;
export const kitCode = (seq: number | bigint) => `TRC-SA-${BigInt(seq) < 100000n ? String(seq).padStart(5, '0') : String(seq)}`;

export const kitTokenHmac = (deps: Deps, token: string) => hmac(deps.config.tokenHmacKey, `qr:kit:${token}`);
const encContext = (kitId: string) => `kit_qr:${kitId}`;
// Labels printed before 8 Dec 2026 carry /traced/k/#…; the website redirects (301, fragment kept) to /sa/en/k/.
export const kitQrUrl = (appOrigin: string, token: string) => `${appOrigin}/sa/en/k/#${token}`;

export function parseKitCode(scanned: string): { kind: 'token'; value: string } | { kind: 'kit_id'; value: string } | null {
  const value = scanned.trim();
  if (!value || value.length > 300) return null;
  const candidate = value.includes('#') ? value.slice(value.lastIndexOf('#') + 1) : value;
  if (KIT_TOKEN_RE.test(candidate)) return { kind: 'token', value: candidate };
  const upper = value.toUpperCase();
  return KIT_CODE_RE.test(upper) ? { kind: 'kit_id', value: upper } : null;
}

type AuditMeta = { actorUserId: string | null; actorRole: string | null; ip: string | null; userAgent: string | null; requestId: string };

/**
 * Generates `quantity` kits as one batch in one transaction: the counter row lock makes concurrent
 * batches wait for each other, so numbers are unique and each batch is one consecutive range.
 */
export async function generateKits(deps: Deps, actorUserId: string, quantity: number, note: string | null, meta: AuditMeta) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) throw new AppError(422, 'KIT_QUANTITY_INVALID', 'Generate between 1 and 1,000 kits at a time.');
  return withTx(deps.db, async (tx) => {
    const range = (await tx.query<{ first_seq: string; last_seq: string }>('SELECT first_seq, last_seq FROM allocate_kit_range($1)', [quantity])).rows[0]!;
    const first = Number(range.first_seq); const last = Number(range.last_seq);
    // Owner decision 7 Dec 2026: the printed pilot numbers are issued only after their physical retirement is confirmed.
    // Refusing rolls the whole transaction back, so the counter is not advanced.
    if (deps.config.pilotPrintedKitGuard) {
      const blocked = PRINTED_PILOT_KIT_IDS.filter((c) => kitSeqOf(c) >= first && kitSeqOf(c) <= last);
      if (blocked.length) {
        throw new AppError(409, 'PILOT_LABEL_RETIREMENT_PENDING', `This batch would issue Kit IDs that exist on printed pilot labels (${blocked.join(', ')}). Generate a smaller batch, or confirm the physical retirement of the pilot labels first.`, { blocked, nextKitId: kitCode(first) });
      }
    }
    const batch = (await tx.query<{ id: string }>('INSERT INTO kit_batches (first_seq, last_seq, note, created_by) VALUES ($1, $2, $3, $4) RETURNING id',
      [first, last, note, actorUserId])).rows[0]!;
    const ids: string[] = []; const seqs: number[] = []; const codes: string[] = []; const hmacs: Buffer[] = []; const encs: string[] = [];
    for (let seq = first; seq <= last; seq++) {
      const id = randomUUID();
      const token = `${kitTokenPrefix(deps.config)}${randomToken(32)}`;
      ids.push(id); seqs.push(seq); codes.push(kitCode(seq)); hmacs.push(kitTokenHmac(deps, token)); encs.push(encrypt(deps.config.dataEncryptionKey, token, encContext(id)));
    }
    await tx.query(
      `INSERT INTO kits (id, kit_seq, kit_code, batch_id, token_hmac, token_enc)
       SELECT u.id, u.seq, u.code, $6, u.h, u.e FROM unnest($1::uuid[], $2::bigint[], $3::text[], $4::bytea[], $5::text[]) AS u(id, seq, code, h, e)`,
      [ids, seqs, codes, hmacs, encs, batch.id]);
    await tx.query(
      `INSERT INTO kit_events (kit_id, event_type, to_status, actor_user_id, actor_role) SELECT u.id, 'generated', 'generated', $2, $3 FROM unnest($1::uuid[]) AS u(id)`,
      [ids, actorUserId, meta.actorRole]);
    await audit(tx, { ...meta, action: 'kit.batch_generated', outcome: 'success', targetType: 'kit_batch', targetId: batch.id, metadata: { quantity, firstKitId: kitCode(first), lastKitId: kitCode(last) } });
    return { batchId: batch.id, quantity, firstKitId: kitCode(first), lastKitId: kitCode(last) };
  });
}

/**
 * Resolves a scanned QR or typed Kit ID. Unknown and malformed codes look the same.
 * Production (owner decision 7 Dec 2026): a TYPED Kit ID within the pilot range is refused (KIT_QR_SCAN_REQUIRED) unless the
 * caller is a read-only administrator/MENA lookup (`allowTypedPilotRange`). A scanned production QR is always accepted.
 */
export async function resolveKit(db: Queryable, deps: Deps, code: string, opts: { allowTypedPilotRange?: boolean } = {}) {
  const parsed = parseKitCode(code);
  if (!parsed) return null;
  if (parsed.kind === 'token' && deps.config.env === 'production' && parsed.value.startsWith(KIT_TOKEN_PREFIX)) throw pilotQrRefusal();
  const { rows } = parsed.kind === 'token'
    ? await db.query<{ id: string; kit_code: string; status: string }>('SELECT id, kit_code, status FROM kits WHERE token_hmac = $1', [kitTokenHmac(deps, parsed.value)])
    : await db.query<{ id: string; kit_code: string; status: string }>('SELECT id, kit_code, status FROM kits WHERE kit_code = $1', [parsed.value]);
  if (rows[0] && parsed.kind === 'kit_id' && !opts.allowTypedPilotRange && deps.config.pilotKitSeqMax != null && kitSeqOf(rows[0].kit_code) <= deps.config.pilotKitSeqMax) {
    throw qrScanRequired();
  }
  return rows[0] ? { ...rows[0], identifiedBy: parsed.kind } : null;
}

/** The kit's token, decrypted only to render its label QR. Never logged or returned as text. */
export async function kitToken(db: Queryable, deps: Deps, kitId: string): Promise<string | null> {
  const { rows } = await db.query<{ token_enc: string }>('SELECT token_enc FROM kits WHERE id = $1', [kitId]);
  return rows[0] ? decrypt(deps.config.dataEncryptionKey, rows[0].token_enc, encContext(kitId)) : null;
}
