// Phase 9 Milestone 4: digital Part D (pack page 15) — consent withdrawal and data-rights requests.
// Withdrawal choices take effect at once (withdrawing is as easy as giving consent, Part A §10.1) through the existing
// consent change records; access / copy / correct / destroy requests go to an administrator queue (reply within 30
// days, Part A §9). Nothing is deleted automatically: records under retention stay (Part A §7).
import { hkdfSync, randomUUID } from 'node:crypto';
import type { Deps, SessionInfo } from '../../context.ts';
import { primaryRole } from '../../context.ts';
import { withTx, type Queryable } from '../../db/pool.ts';
import { decrypt, encrypt } from '../../lib/crypto.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { audit } from '../audit/audit.service.ts';
import { changeConsentItem, consentState, type ConsentItem } from '../consents/pack.ts';

type AuditMeta = { actorUserId: string | null; actorRole: string | null; ip: string | null; userAgent: string | null; requestId: string };
export const REQUEST_KINDS = ['withdraw_required', 'withdraw_o1', 'stop_news_offers', 'access', 'copy', 'correct', 'destroy'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
const WITHDRAWALS: Partial<Record<RequestKind, ConsentItem[]>> = { withdraw_required: ['C1', 'C2', 'C3', 'C4'], withdraw_o1: ['O1'], stop_news_offers: ['O2', 'O3'] };
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const reference = (seq: number) => `DRR-SA-${String(seq).padStart(5, '0')}`;

let derived: { src: Buffer; key: Buffer } | null = null;
function detailsKey(deps: Pick<Deps, 'config'>): Buffer {
  const src = deps.config.dataEncryptionKey;
  if (!derived || !derived.src.equals(src)) derived = { src, key: Buffer.from(hkdfSync('sha256', src, Buffer.alloc(0), 'traced/data-rights-details/v1', 32)) };
  return derived.key;
}

export async function submitRequest(deps: Deps, owner: { userId: string },
  input: { registrationId?: string | null; requesterRole: 'customer' | 'guardian'; requests: RequestKind[]; details?: string | null; replyChannel: 'account_email' | 'account_mobile'; signatureName: string },
  meta: AuditMeta) {
  const kinds = [...new Set(input.requests)];
  if (!kinds.length) throw new AppError(422, 'VALIDATION_FAILED', 'Choose at least one request.');
  const withdrawals = kinds.flatMap((k) => WITHDRAWALS[k] ?? []);
  if (withdrawals.length && !input.registrationId) throw new AppError(422, 'ORDER_REQUIRED', 'Choose the order whose consent you want to withdraw.');
  return withTx(deps.db, async (tx) => {
    if (input.registrationId) {
      // Registration lock: a withdrawal and a concurrent payment or collection are serialised.
      const own = await tx.query('SELECT 1 FROM registrations WHERE id = $1 AND account_user_id = $2 FOR UPDATE', [input.registrationId, owner.userId]);
      if (!own.rowCount) throw Errors.notFound();
    }
    const fullName = (await tx.query<{ full_name: string | null }>('SELECT full_name FROM users WHERE id = $1', [owner.userId])).rows[0]?.full_name;
    const contact = input.registrationId ? (await tx.query<{ contact_full_name: string }>('SELECT contact_full_name FROM registrations WHERE id = $1', [input.registrationId])).rows[0]?.contact_full_name : null;
    const fold = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
    if (![fullName, contact].filter(Boolean).some((n) => fold(n!) === fold(input.signatureName))) {
      throw new AppError(422, 'SIGNATURE_MISMATCH', 'Type your full name exactly as recorded on your account or order to sign.');
    }
    // Free-text details are personal data: AES-256-GCM, bound to this request's id.
    const id = randomUUID();
    const detailsEnc = input.details?.trim() ? encrypt(detailsKey(deps), input.details.trim().slice(0, 2000), `data_rights:${id}`) : null;
    const row = (await tx.query<{ id: string; seq: string; created_at: Date }>(
      `INSERT INTO data_rights_requests (id, user_id, registration_id, requester_role, requests, details_enc, reply_channel, signature_name, channel)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'portal') RETURNING id, seq, created_at`,
      [id, owner.userId, input.registrationId ?? null, input.requesterRole, kinds, detailsEnc, input.replyChannel, input.signatureName.trim()])).rows[0]!;
    await tx.query(`INSERT INTO data_rights_events (request_id, status, actor_user_id, actor_role) VALUES ($1, 'submitted', $2, 'customer')`, [row.id, owner.userId]);
    let applied: ConsentItem[] = [];
    if (withdrawals.length) {
      const state = await consentState(tx, input.registrationId!);
      if (!state) throw new AppError(404, 'CONSENT_PACK_NOT_USED', 'This order was placed with the earlier consent form.');
      for (const item of withdrawals) {
        if (!state.items[item].value) continue; // already withdrawn / already No
        await changeConsentItem(tx, input.registrationId!, { item, value: false, actorUserId: owner.userId, actorRole: 'customer', channel: 'portal', reason: `Part D request ${reference(Number(row.seq))}` });
        applied.push(item);
      }
      await tx.query(`INSERT INTO data_rights_events (request_id, status, note, actor_user_id, actor_role) VALUES ($1, 'withdrawal_applied', $2, $3, 'system')`,
        [row.id, applied.length ? `Withdrawn: ${applied.join(', ')}` : 'Nothing to change: already withdrawn', owner.userId]);
    }
    const needsReview = kinds.some((k) => !WITHDRAWALS[k]);
    if (!needsReview) await tx.query(`INSERT INTO data_rights_events (request_id, status, note, actor_role) VALUES ($1, 'completed', 'Withdrawal applied in the portal', 'system')`, [row.id]);
    await audit(tx, {
      ...meta, action: 'data_rights.submitted', outcome: 'success', targetType: input.registrationId ? 'registration' : 'user', targetId: input.registrationId ?? owner.userId,
      metadata: { reference: reference(Number(row.seq)), requests: kinds, withdrawn: applied },
    });
    return { id: row.id, reference: reference(Number(row.seq)), withdrawn: applied, status: needsReview ? (withdrawals.length ? 'withdrawal_applied' : 'submitted') : 'completed' };
  });
}

async function requestView(db: Queryable, deps: Deps, id: string, withDetails: boolean) {
  const r = (await db.query<{ id: string; seq: string; registration_id: string | null; tracking_id: string | null; requester_role: string; requests: string[]; reply_channel: string;
    signature_name: string; created_at: Date; email: string; customer_code: string | null; details_enc: string | null }>(
    `SELECT q.id, q.seq, q.details_enc, q.registration_id, r.tracking_id, q.requester_role, q.requests, q.reply_channel, q.signature_name, q.created_at, u.email, u.customer_code
       FROM data_rights_requests q JOIN users u ON u.id = q.user_id LEFT JOIN registrations r ON r.id = q.registration_id WHERE q.id = $1`, [id])).rows[0];
  if (!r) return null;
  const ev = (await db.query<{ status: string; note: string | null; actor_role: string | null; created_at: Date }>(
    'SELECT status, note, actor_role, created_at FROM data_rights_events WHERE request_id = $1 ORDER BY id', [id])).rows;
  const visible = ev;
  return {
    id: r.id, reference: reference(Number(r.seq)), orderId: r.tracking_id, requesterRole: r.requester_role, requests: r.requests, replyChannel: r.reply_channel,
    submittedAt: iso(r.created_at), status: visible.at(-1)!.status, dueBy: iso(new Date(r.created_at.getTime() + 30 * 86_400_000)),
    history: visible.map((e) => ({ status: e.status, note: e.note, byRole: e.actor_role, at: iso(e.created_at) })),
    ...(withDetails ? { customer: { email: r.email, customerId: r.customer_code, signatureName: r.signature_name }, details: r.details_enc ? decrypt(detailsKey(deps), r.details_enc, `data_rights:${r.id}`) : null } : {}),
  };
}

export async function ownRequests(deps: Deps, userId: string) {
  const ids = (await deps.db.query<{ id: string }>('SELECT id FROM data_rights_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [userId])).rows;
  return Promise.all(ids.map((x) => requestView(deps.db, deps, x.id, false)));
}

export async function adminRequests(deps: Deps, open: boolean) {
  const ids = (await deps.db.query<{ id: string }>(
    `SELECT q.id FROM data_rights_requests q
      WHERE NOT $1 OR (SELECT e.status FROM data_rights_events e WHERE e.request_id = q.id ORDER BY e.id DESC LIMIT 1) NOT IN ('completed', 'rejected')
      ORDER BY q.created_at LIMIT 200`, [open])).rows;
  return Promise.all(ids.map((x) => requestView(deps.db, deps, x.id, false)));
}

export async function adminRequest(deps: Deps, id: string, meta: AuditMeta) {
  const v = await requestView(deps.db, deps, id, true);
  if (!v) throw Errors.notFound();
  await audit(deps.db, { ...meta, action: 'data_rights.viewed', outcome: 'success', targetType: 'data_rights_request', targetId: id, fieldsAccessed: ['data_rights.details', 'user.email'] });
  return v;
}

export async function resolveRequest(deps: Deps, actor: SessionInfo, id: string, input: { status: 'in_review' | 'completed' | 'rejected'; note: string }, meta: AuditMeta) {
  return withTx(deps.db, async (tx) => {
    const cur = (await tx.query<{ status: string }>(
      `SELECT e.status FROM data_rights_requests q JOIN data_rights_events e ON e.request_id = q.id WHERE q.id = $1 ORDER BY e.id DESC LIMIT 1 FOR UPDATE OF q`, [id])).rows[0];
    if (!cur) throw Errors.notFound();
    if (cur.status === 'completed' || cur.status === 'rejected') throw new AppError(409, 'REQUEST_CLOSED', 'This request is already closed.');
    await tx.query('INSERT INTO data_rights_events (request_id, status, note, actor_user_id, actor_role) VALUES ($1, $2, $3, $4, $5)',
      [id, input.status, input.note.trim(), actor.userId, primaryRole(actor.roles)]);
    await audit(tx, { ...meta, action: `data_rights.${input.status}`, outcome: 'success', targetType: 'data_rights_request', targetId: id });
    return requestView(tx, deps, id, true);
  });
}
