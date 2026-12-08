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
const PAGES = ['/sa/en/account/', '/sa/en/account/sign-in/', '/sa/en/account/register/', '/sa/ar/account/sign-in/', '/sa/en/c/', '/sa/en/s/', '/sa/en/k/',
  '/sa/en/admin/accept-invite/', '/sa/en/staff/scan/', '/sa/en/lab/', '/portal/js/core/api.js', '/', '/sa/en/', '/sa/en/pages/faqs/'];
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
    expect((await get(`${WWW}/sa/en/account/sign-in/`)).headers.get('x-middleware-next')).toBe('1');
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
    expect(await loc(`/traced/pilot-access/?next=${encodeURIComponent('/traced/account/sign-in/?x=1')}`)).toBe('/sa/en/account/sign-in/?x=1');
    expect(await loc(`/ar/traced/pilot-access/?next=${encodeURIComponent('/ar/traced/account/')}`)).toBe('/sa/ar/account/');
    expect(await loc('/traced/pilot-access/')).toBe('/sa/en/');
    expect(await loc('/ar/traced/pilot-access')).toBe('/sa/ar/');
    for (const bad of ['https://evil.example/', '//evil.example/traced/', '/traced//evil', '/other/', '/traced/pilot-access/']) {
      expect(await loc(`/traced/pilot-access/?next=${encodeURIComponent(bad)}`), bad).toBe('/sa/en/');
    }
  });
});

describe('URL structure /<country>/<language>/ (owner, 8 Dec 2026)', () => {
  const moved = async (p: string) => { const r = await get(`${WWW}${p}`); expect(r.status, p).toBe(301); return r.headers.get('location'); };

  it('every old URL is sent permanently (301) to its new equivalent, query kept', async () => {
    for (const h of HOSTS) {
      const r = await get(`${h}/ar/traced/products/test/`);
      expect(r.status, h).toBe(301);
      expect(r.headers.get('location')).toBe('/sa/ar/products/test/');
    }
    expect(await moved('/traced/')).toBe('/sa/en/');
    expect(await moved('/traced')).toBe('/sa/en/');
    expect(await moved('/ar/traced')).toBe('/sa/ar/');
    expect(await moved('/ar/traced/')).toBe('/sa/ar/');
    expect(await moved('/ar/')).toBe('/sa/ar/');
    expect(await moved('/ar')).toBe('/sa/ar/');
    expect(await moved('/ar/index.html')).toBe('/sa/ar/');
    expect(await moved('/traced/pages/faqs/')).toBe('/sa/en/pages/faqs/');
    expect(await moved('/ar/traced/blogs/press/')).toBe('/sa/ar/blogs/press/');
    expect(await moved('/traced/account/sign-in/?next=%2Fsa%2Fen%2Faccount%2F')).toBe('/sa/en/account/sign-in/?next=%2Fsa%2Fen%2Faccount%2F');
    expect(await moved('/traced/products/test/index.html')).toBe('/sa/en/products/test/index.html');
  });

  it('QR links and printed kit labels keep working: the path moves, the browser keeps the #token', async () => {
    expect(await moved('/traced/c/')).toBe('/sa/en/c/');
    expect(await moved('/ar/traced/c/')).toBe('/sa/ar/c/');
    expect(await moved('/traced/k/')).toBe('/sa/en/k/');
    expect(await moved('/traced/s/')).toBe('/sa/en/s/');
    expect(await moved('/traced/account/verify-email/')).toBe('/sa/en/account/verify-email/');
  });

  it('new URLs, the selector root and unrelated paths are served as they are', async () => {
    for (const p of ['/', '/sa/en/', '/sa/ar/', '/sa/ar/products/test/', '/media/traced-mena-logo.png', '/traced-account-nav.css', '/tracedx/', '/arabic/', '/language-switch.js']) {
      expect((await get(`${WWW}${p}`)).headers.get('x-middleware-next'), p).toBe('1');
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
