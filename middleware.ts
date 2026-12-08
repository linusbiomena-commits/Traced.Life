// Vercel Routing Middleware for TRACED: same-origin API.
// Dependency-free on purpose (the Vercel project skips `npm install`): it uses the Routing Middleware
// response headers directly (the same headers `rewrite()`/`next()` from @vercel/functions emit).
//
// Owner decision 8 Dec 2026: the restricted-pilot access gate is REMOVED from production. There is no pilot
// password, pilot cookie or pilot access page any more: the customer pages (Customer, Account: sign-in and
// account creation) and every portal are reached directly. Each portal keeps TRACED's own sign-in, roles and
// permissions (server-enforced on every API call); two-step verification stays optional per owner policy.
//
// /api/v1/* is rewritten to TRACED_API_ORIGIN with all original request headers, x-traced-proxy-auth =
// TRACED_PROXY_SECRET (server/src/lib/client-ip.ts); Authorization and any leftover pilot cookie are not
// forwarded. Old links to the former access page are sent (308) to the page they were meant for, or to the
// TRACED home page.
//
// Vercel environment (Sensitive; never in Git): TRACED_API_ORIGIN, TRACED_PROXY_SECRET.

// The edge runtime provides process.env; declared here because the build installs no @types/node.
declare const process: { env: Record<string, string | undefined> };

export const config = { matcher: ['/:path*'] };

/** Cookie name of the former restricted pilot; only stripped before forwarding to the API. */
export const LEGACY_PILOT_COOKIE = '__Host-traced_pilot';
const FORMER_ACCESS_PAGE = /^\/(ar\/)?traced\/pilot-access(\/|\/index\.html)?$/i;

const err = (status: number, code: string, message: string) =>
  new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/** Same-site target for an old access-page link (?next=/traced/...), else the TRACED home page in that language. */
export function formerAccessTarget(url: URL): string {
  const home = /^\/ar\//i.test(url.pathname) ? '/ar/traced/' : '/traced/';
  const next = url.searchParams.get('next') ?? '';
  return /^\/(ar\/)?traced\/[A-Za-z0-9\/._~%-]*(\?[^#\s]*)?$/.test(next) && !next.includes('//') && !/pilot-access/i.test(next) ? next : home;
}

/**
 * Rewrites /api/v1 to the API. Vercel's x-middleware-override-headers is the COMPLETE list of request headers
 * to forward (any header not listed is dropped), so every original header is re-listed with its value,
 * then: x-traced-proxy-auth is set (overwriting anything the client sent), a leftover pilot cookie from the
 * former restricted pilot is removed from Cookie, and Authorization is dropped. (Fix 28 Nov 2026: listing only the changed headers dropped Origin,
 * X-CSRF-Token and Content-Type, so every signed-in write failed the CSRF check.)
 */
const NOT_FORWARDED = new Set(['host', 'connection', 'content-length', 'authorization', 'cookie', 'x-traced-proxy-auth']);
export function apiRewrite(request: Request, url: URL): Response {
  const origin = process.env.TRACED_API_ORIGIN;
  const secret = process.env.TRACED_PROXY_SECRET;
  if (!origin || !secret) return err(503, 'API_NOT_CONFIGURED', 'API not configured.');
  if (url.pathname.startsWith('/api/v1/internal/')) return new Response('Not found', { status: 404 });
  const headers: Record<string, string> = { 'x-middleware-rewrite': new URL(url.pathname + url.search, origin).toString() };
  const names: string[] = [];
  request.headers.forEach((value, name) => {
    const n = name.toLowerCase();
    if (NOT_FORWARDED.has(n) || n.startsWith('x-middleware-')) return;
    names.push(n);
    headers[`x-middleware-request-${n}`] = value;
  });
  names.push('x-traced-proxy-auth');
  headers['x-middleware-request-x-traced-proxy-auth'] = secret;
  const cookie = (request.headers.get('cookie') ?? '').split(/;\s*/).filter((c) => c && !c.startsWith(`${LEGACY_PILOT_COOKIE}=`)).join('; ');
  if (cookie) { names.push('cookie'); headers['x-middleware-request-cookie'] = cookie; }
  headers['x-middleware-override-headers'] = names.join(',');
  return new Response(null, { headers });
}

export default async function middleware(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (FORMER_ACCESS_PAGE.test(url.pathname)) {
    return new Response(null, { status: 308, headers: { location: formerAccessTarget(url), 'cache-control': 'no-store' } });
  }
  if (url.pathname.startsWith('/api/v1/')) return apiRewrite(request, url);
  return new Response(null, { headers: { 'x-middleware-next': '1' } });
}
