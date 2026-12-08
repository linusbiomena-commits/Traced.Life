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
// URL structure (owner decision 8 Dec 2026): tracedmena.life/ is the country and language selector; pages live
// under /<country>/<language>/ (/sa/ar/, /sa/en/; later /ae/ar/, /ae/en/ ...). Every old URL is sent with a
// PERMANENT 301 to its new equivalent, keeping the query (browsers keep the #fragment, so QR links such as
// /traced/c/#c1_... and printed kit labels /traced/k/#k1_... keep working):
//   /ar/traced/<rest>  -> /sa/ar/<rest>      /traced/<rest> -> /sa/en/<rest>      /ar/ -> /sa/ar/
//
// Vercel environment (Sensitive; never in Git): TRACED_API_ORIGIN, TRACED_PROXY_SECRET.

// The edge runtime provides process.env; declared here because the build installs no @types/node.
declare const process: { env: Record<string, string | undefined> };

export const config = { matcher: ['/:path*'] };

/** Cookie name of the former restricted pilot; only stripped before forwarding to the API. */
export const LEGACY_PILOT_COOKIE = '__Host-traced_pilot';
const FORMER_ACCESS_PAGE = /^\/(ar\/)?traced\/pilot-access(\/|\/index\.html)?$/i;
const LEGACY_AR = /^\/ar\/traced(?=\/|$)/i;
const LEGACY_EN = /^\/traced(?=\/|$)/i;
const LEGACY_AR_ROOT = /^\/ar(\/|\/index\.html)?$/i;

/** New path for an old (pre-8 Dec 2026) site path, or null if the path is not an old one. */
export function legacyPath(pathname: string): string | null {
  if (LEGACY_AR_ROOT.test(pathname)) return '/sa/ar/';
  if (LEGACY_AR.test(pathname)) return `/sa/ar${pathname.replace(LEGACY_AR, '') || '/'}`;
  if (LEGACY_EN.test(pathname)) return `/sa/en${pathname.replace(LEGACY_EN, '') || '/'}`;
  return null;
}

const err = (status: number, code: string, message: string) =>
  new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/** Same-site target for an old access-page link (?next=/traced/...), else the TRACED home page in that language. */
export function formerAccessTarget(url: URL): string {
  const home = /^\/ar\//i.test(url.pathname) ? '/sa/ar/' : '/sa/en/';
  const next = url.searchParams.get('next') ?? '';
  if (!/^\/(ar\/)?traced\/[A-Za-z0-9\/._~%-]*(\?[^#\s]*)?$/.test(next) || next.includes('//') || /pilot-access/i.test(next)) return home;
  const q = next.indexOf('?');
  const p = q < 0 ? next : next.slice(0, q);
  return (legacyPath(p) ?? home) + (q < 0 ? '' : next.slice(q));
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
  const moved = legacyPath(url.pathname);
  if (moved) return new Response(null, { status: 301, headers: { location: moved + url.search } });
  if (url.pathname.startsWith('/api/v1/')) return apiRewrite(request, url);
  return new Response(null, { headers: { 'x-middleware-next': '1' } });
}
