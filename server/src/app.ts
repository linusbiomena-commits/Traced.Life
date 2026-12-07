import { adminOperationRoutes, meOperationRoutes, staffOperationRoutes } from './modules/operations/operations.routes.ts';
import { Hono, type Context, type ErrorHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv, Deps } from './context.ts';
import { AppError } from './lib/errors.ts';
import { log } from './lib/logger.ts';
import { safeEqual } from './lib/crypto.ts';
import { PROXY_AUTH_HEADER } from './lib/client-ip.ts';
import { enforceRateLimits } from './middleware/rate-limit.ts';
import { csrfProtection, requestContext, sessionLoader } from './middleware/request.ts';
import { adminRoutes } from './modules/admin/index.ts';
import { authRoutes } from './modules/auth/auth.routes.ts';
import { meRoutes } from './modules/registrations/me.routes.ts';
import { staffRoutes } from './modules/qr/staff.routes.ts';
import { labRoutes, staffCustodyRoutes } from './modules/custody/custody.routes.ts';
import { menaRoutes } from './modules/custody/mena.routes.ts';
import { internalRoutes } from './modules/mail/internal.routes.ts';
import { adminLabReportRoutes, labReportRoutes } from './modules/reports/reports.routes.ts';
import { adminReviewRoutes, meReportRoutes, staffReportRoutes } from './modules/reports/review.routes.ts';
import { adminIdentifierRoutes, labIdentifierRoutes, staffIdentifierRoutes } from './modules/identifiers/identifiers.routes.ts';
import { adminKitRoutes, staffKitRoutes } from './modules/identifiers/kits.routes.ts';
import { CHUNK_BODY_LIMIT } from './modules/reports/reports.service.ts';
import { adminSettingsRoutes } from './modules/settings/customer-registration.ts';

export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  const requestId = c.get('requestId');
  if (err instanceof AppError) {
    for (const [k, v] of Object.entries(err.headers ?? {})) c.header(k, v);
    return c.json({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}), requestId } }, err.status);
  }
  if (err instanceof HTTPException) {
    return c.json({ error: { code: `HTTP_${err.status}`, message: err.message || 'Request failed.', requestId } }, err.status);
  }
  log.error('unhandled error', { requestId, path: c.req.path, error: err.message, stack: err.stack });
  return c.json({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.', requestId } }, 500);
};

/** The TRACED API, mounted at /api/v1. Pure (no listening, no static files) so tests can drive it directly. */
export function createApi(deps: Deps): Hono<AppEnv> {
  const api = new Hono<AppEnv>();

  api.use('*', requestContext(deps));
  api.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      xFrameOptions: 'DENY',
      referrerPolicy: 'no-referrer',
      crossOriginResourcePolicy: 'same-origin',
    }),
  );
  api.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  const tooLarge = (c: Context) => c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' } }, 413);
  const smallBody = bodyLimit({ maxSize: 32 * 1024, onError: tooLarge });
  // Phase 9 Package 1: only report upload chunks (base64 JSON, ≤ 2 MiB of file each) may be larger.
  const chunkBody = bodyLimit({ maxSize: CHUNK_BODY_LIMIT, onError: tooLarge });
  const CHUNK_PATH = /^\/api\/v1\/lab\/reports\/uploads\/[0-9a-f-]{36}\/chunks$/;
  api.use('*', (c, next) => (c.req.method === 'POST' && CHUNK_PATH.test(c.req.path) ? chunkBody(c, next) : smallBody(c, next)));
  api.use('*', sessionLoader(deps));
  api.use('*', csrfProtection(deps));

  api.get('/health', async (c) => {
    await deps.db.query('SELECT 1');
    return c.json({ status: 'ok' });
  });
  // Restricted-pilot gate (middleware.ts on Vercel): counts each pilot-password attempt per client so the
  // shared pilot password cannot be brute-forced. Only the Vercel middleware can call it (proxy secret);
  // the password itself never reaches the API. Disabled (404) when no proxy secret is configured.
  api.post('/pilot/attempt', async (c) => {
    const secret = deps.config.trustedProxySecret;
    if (!secret) return c.json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }, 404);
    if (!safeEqual(c.req.header(PROXY_AUTH_HEADER) ?? '', secret)) return c.json({ error: { code: 'FORBIDDEN', message: 'Forbidden.' } }, 403);
    await enforceRateLimits(deps.db, [
      { key: `pilot:ip:${c.get('ip') ?? 'unknown'}`, limit: 10, windowSeconds: 900 },
      { key: 'pilot:global', limit: 300, windowSeconds: 900 },
    ]);
    return c.body(null, 204);
  });
  api.route('/auth', authRoutes(deps));
  api.route('/admin', adminRoutes(deps));
  api.route('/me', meRoutes(deps));
  api.route('/staff', staffRoutes(deps));
  api.route('/staff', staffCustodyRoutes(deps));
  api.route('/lab', labRoutes(deps));
  api.route('/lab', labReportRoutes(deps));
  api.route('/admin', adminLabReportRoutes(deps));
  api.route('/staff', staffIdentifierRoutes(deps));
  api.route('/lab', labIdentifierRoutes(deps));
  api.route('/admin', adminIdentifierRoutes(deps));
  api.route('/admin', adminKitRoutes(deps));
  api.route('/admin', menaRoutes(deps)); // migration 0025: LinusBio MENA central inventory
  api.route('/staff', staffKitRoutes(deps));
  api.route('/staff', staffOperationRoutes(deps));
  api.route('/admin', adminOperationRoutes(deps));
  api.route('/me', meOperationRoutes(deps));
  // Phase 9 Milestone 5: report review, release and delivery (pilot only).
  api.route('/admin', adminReviewRoutes(deps));
  api.route('/me', meReportRoutes(deps));
  api.route('/staff', staffReportRoutes(deps));
  api.route('/admin', adminSettingsRoutes(deps)); // migration 0037: Customer Registration setting
  api.route('/internal', internalRoutes(deps));

  api.onError(errorHandler);
  return api;
}

export function createApp(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.route('/api/v1', createApi(deps));
  // Hono uses the top-level notFound for mounted apps.
  app.notFound((c) =>
    c.req.path.startsWith('/api/')
      ? c.json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }, 404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      : c.text('Not found', 404),
  );
  app.onError(errorHandler);
  return app;
}
