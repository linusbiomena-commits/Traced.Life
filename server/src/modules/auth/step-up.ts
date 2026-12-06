import type { Deps, SessionInfo } from '../../context.ts';
import type { AuditMeta } from '../accounts/accounts.service.ts';
import type { Queryable } from '../../db/pool.ts';
import { AppError, Errors } from '../../lib/errors.ts';
import { audit, auditSafe } from '../audit/audit.service.ts';
import { verifyStepUp, type ReauthAction } from './mfa.ts';

type Target = { action: ReauthAction; targetType: string; targetId: string };

/**
 * Sensitive-action step-up with audit. Accounts with two-step: fresh authenticator code (unchanged behaviour and
 * error). Accounts without two-step: a password confirmation from this session for this action, at most five minutes old, consumed
 * by this one action. Refusals are audited as `<action>_denied` (reason fresh_code / reauth); a password
 * confirmation that is used is audited as `auth.reauth_used` naming the action. Grants no permission.
 */
export async function requireStepUp(db: Queryable, deps: Deps, s: SessionInfo, code: string | undefined, meta: AuditMeta, t: Target,
  opts: { enrolledError?: () => AppError } = {}): Promise<'totp' | 'password'> {
  const method = await verifyStepUp(db, deps, s.userId, s.sessionId, code, t.action);
  if (!method) {
    await auditSafe(db, { ...meta, action: `${t.action}_denied`, outcome: 'denied', targetType: t.targetType, targetId: t.targetId, metadata: { reason: s.mfaEnrolled ? 'fresh_code' : 'reauth' } });
    if (s.mfaEnrolled) throw (opts.enrolledError ?? (() => new AppError(403, 'FRESH_CODE_REQUIRED', 'Enter a current code from your authenticator app.')))();
    throw Errors.reauthRequired();
  }
  if (method === 'password') {
    await audit(db, { ...meta, action: 'auth.reauth_used', outcome: 'success', targetType: t.targetType, targetId: t.targetId, metadata: { for: t.action } });
  }
  return method;
}
