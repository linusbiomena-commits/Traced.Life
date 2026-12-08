import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import middleware, { LEGACY_PILOT_COOKIE } from '../../middleware.ts';

// The Vercel Routing Middleware (repository root). Owner decision 8 Dec 2026: the restricted-pilot gate is removed.
// Every page (Customer, Account, all portals) is reached directly; only the same-origin API rewrite remains.

const ENV = { TRACED_API_ORIGIN: 'https://api.tracedmena.life', TRACED_PROXY_SECRET: 'proxy-secret-value-123456' };
const KEYS = [...Object.keys(ENV), 'TRACED_PILOT_PASSWORD', 'TRACED_PILOT_GATE', 'TRACED_LAUNCH_APPROVED'];
let saved: Record<string, string | undefined>;
beforeEach(() => { saved = { ...process.env }; Object.assign(process.env, ENV); });
afterEach(() => { for (const k of KEYS) delete process.env[k]; Object.assign(process.env, saved); });

const WWW = 'https://www.tracedmena.life';
const HOSTS = [WWW, 'https://tracedmena.life', 'https://tracedlife.vercel.app', 'https://tracedlife-abc123-linus-bio-mena.vercel.app'];
const PAGES = ['/traced/account/', '/traced/account/sign-in/', '/traced/account/register/', '/ar/traced/account/sign-in/', '/traced/c/', '/traced/s/', '/traced/k/',
  '/traced/admin/accept-invite/', '/traced/staff/scan/', '/traced/lab/', '/portal/js/core/api.js', '/', '/traced/', '/traced/pages/faqs/'];
const get = (url: string, headers: Record<string, string> = {}) => middleware(new Request(url, { headers }));

describe('no pilot gate', () => {
  it('serves every page and portal asset directly on every host, without any pilot cookie', async () => {
    for (const h of HOSTS) for (const p of PAGES) {
      const r = await get(`${h}${p}`);
      expect(r.status, h + p).toBe(200);
      expect(r.headers.get('x-middleware-next'), h + p).toBe('1');
      expect(r.headers.get('location')).toBeNull();
    }
  });

  it('ignores any former pilot variables: a leftover password or switch never brings a gate back', async () => {
    Object.assign(process.env, { TRACED_PILOT_PASSWORD: 'pilot-password-1234', TRACED_PILOT_GATE: 'on' });
    expect((await get(`${WWW}/traced/account/sign-in/`)).headers.get('x-middleware-next')).toBe('1');
    expect((await get(`${WWW}/api/v1/auth/me`)).headers.get('x-middleware-rewrite')).toBe('https://api.tracedmena.life/api/v1/auth/me');
  });

  it('the former access endpoint is gone', async () => {
    const r = await middleware(new Request(`${WWW}/api/pilot/access`, { method: 'POST', headers: { origin: WWW }, body: '{"password":"x"}' }));
    expect(r.status).toBe(200);
    expect(r.headers.get('x-middleware-next')).toBe('1'); // falls through to the static site, which has no such file (404)
    expect(r.headers.get('set-cookie')).toBeNull();
  });

  it('old links to the former access page go to the page they were meant for (same site only), else home', async () => {
    const loc = async (p: string) => { const r = await get(`${WWW}${p}`); expect(r.status, p).toBe(308); return r.headers.get('location'); };
    expect(await loc(`/traced/pilot-access/?next=${encodeURIComponent('/traced/account/sign-in/?x=1')}`)).toBe('/traced/account/sign-in/?x=1');
    expect(await loc(`/ar/traced/pilot-access/?next=${encodeURIComponent('/ar/traced/account/')}`)).toBe('/ar/traced/account/');
    expect(await loc('/traced/pilot-access/')).toBe('/traced/');
    expect(await loc('/ar/traced/pilot-access')).toBe('/ar/traced/');
    for (const bad of ['https://evil.example/', '//evil.example/traced/', '/traced//evil', '/other/', '/traced/pilot-access/']) {
      expect(await loc(`/traced/pilot-access/?next=${encodeURIComponent(bad)}`), bad).toBe('/traced/');
    }
  });
});

describe('API rewrite', () => {
  it('forwards ALL original headers (Origin, X-CSRF-Token, Content-Type...), sets the proxy secret, strips a leftover pilot cookie and Authorization', async () => {
    const r = await middleware(new Request(`${WWW}/api/v1/auth/mfa/setup?x=1`, {
      method: 'POST',
      headers: { cookie: `${LEGACY_PILOT_COOKIE}=v1.1.x; __Host-traced_sid=abc; _clck=1`, origin: WWW, 'x-csrf-token': 'csrf-123', 'content-type': 'application/json', 'x-traced-proxy-auth': 'forged', authorization: 'Basic eA==', 'accept-language': 'ar' },
      body: '{}',
    }));
    expect(r.headers.get('x-middleware-rewrite')).toBe('https://api.tracedmena.life/api/v1/auth/mfa/setup?x=1');
    const list = r.headers.get('x-middleware-override-headers')!.split(',');
    for (const h of ['origin', 'x-csrf-token', 'content-type', 'accept-language', 'cookie', 'x-traced-proxy-auth']) expect(list, h).toContain(h);
    expect(r.headers.get('x-middleware-request-origin')).toBe(WWW);
    expect(r.headers.get('x-middleware-request-x-csrf-token')).toBe('csrf-123');
    expect(r.headers.get('x-middleware-request-x-traced-proxy-auth')).toBe(ENV.TRACED_PROXY_SECRET);
    expect(r.headers.get('x-middleware-request-cookie')).toBe('__Host-traced_sid=abc; _clck=1');
    expect(list).not.toContain('authorization');
  });

  it('blocks internal routes and fails closed without API configuration', async () => {
    expect((await get(`${WWW}/api/v1/internal/outbox/run`)).status).toBe(404);
    delete process.env.TRACED_PROXY_SECRET;
    expect((await get(`${WWW}/api/v1/auth/me`)).status).toBe(503);
  });
});
