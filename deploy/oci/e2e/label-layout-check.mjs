// TRACED (7 Dec 2026, Account 2): live check of the Admin ERP kit-label layouts on the RESTRICTED PILOT, through the normal
// API. Uses ONE existing pilot kit (KIT env, e.g. TRC-SA-00115) and only the PREVIEW endpoint (label.svg), which records no
// print: no PDF is downloaded and no print is recorded, so the pilot label-retirement inventory is not changed.
// Checks: the layout catalogue (nominal and actual drawn QR size per printer resolution), every layout × resolution preview
// (45 × 25 mm SVG containing the Kit ID), refusal of a layout on another label size, and an unchanged print count.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';

const BASE = process.env.BASE; const ORIGIN = process.env.ORIGIN; const MAILDIR = process.env.MAILDIR; const STAMP = process.env.STAMP; const KIT = process.env.KIT;
const OTPAuth = createRequire(process.env.APPDIR ?? '/app/')('otpauth');
const pw = () => `${randomBytes(18).toString('base64url')}Aa1!`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const step = (name, cond, detail = '') => { if (!cond) failures++; console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); return cond; };
class Client {
  cookie = null; csrf = null;
  async req(method, path, body) {
    const h = { origin: ORIGIN, 'x-forwarded-for': '203.0.113.79' };
    if (this.cookie) h.cookie = this.cookie;
    if (this.csrf && method !== 'GET') h['x-csrf-token'] = this.csrf;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie?.() ?? []) { const v = c.split(';')[0]; if (/=$/.test(v) || /Max-Age=0/i.test(c)) this.cookie = null; else this.cookie = v; }
    const out = { status: res.status, type: res.headers.get('content-type') ?? '' };
    if (out.type.includes('json')) { out.body = await res.json(); if (typeof out.body?.csrfToken === 'string') this.csrf = out.body.csrfToken; } else out.text = await res.text();
    return out;
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b ?? {}); }
}
async function mail(to, template) {
  for (let i = 0; i < 30; i++) {
    let files = []; try { files = readdirSync(MAILDIR); } catch { /* not yet */ }
    for (const f of files.filter((x) => x.endsWith('.txt') && x.includes(`-${template}-`)).sort().reverse()) {
      const t = readFileSync(`${MAILDIR}/${f}`, 'utf8');
      if (t.startsWith(`To: ${to}\n`)) return t.match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? null;
    }
    await sleep(1000);
  }
  throw new Error(`no ${template} email for ${to}`);
}

async function main() {
  const email = `labelcheck-admin-${STAMP}@preview.tracedmena.test`; const password = pw();
  const sa = new Client();
  await sa.post('/auth/account-setup', { token: await mail(email, 'account_setup'), password });
  step('temporary admin signed in', (await sa.post('/auth/sign-in', { email, password })).status === 200);
  const secret = (await sa.post('/auth/mfa/setup')).body?.secret;
  await sa.post('/auth/mfa/enable', { code: new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' }).generate() });

  const kit = ((await sa.get(`/admin/kits?q=${encodeURIComponent(KIT)}`)).body?.items ?? []).find((k) => k.kitId === KIT);
  step(`pilot kit ${KIT} found`, !!kit);
  const opts = (await sa.get(`/admin/kits/labels?ids=${kit.id}`)).body;
  const printsBefore = opts.items?.[0]?.prints;
  step('label options list 6 layouts and 3 printer resolutions', opts.layouts?.length === 6 && opts.resolutions?.join() === 'exact,203,300', `${opts.layouts?.map((l) => l.id).join(',')} | ${opts.resolutions?.join(',')}`);
  console.log('== layout | nominal QR mm | drawn QR mm at exact / 203 dpi / 300 dpi | flag panel mm');
  for (const l of opts.layouts ?? []) {
    console.log(`${l.id} | ${l.nominalMm} | ${l.resolutions.exact.drawnMm} / ${l.resolutions['203'].drawnMm} / ${l.resolutions['300'].drawnMm} | ${l.flag ? `${l.tubePanelMm} + ${l.flagPanelMm}` : '-'}`);
  }
  let ok = 0; let n = 0;
  for (const l of opts.layouts ?? []) {
    for (const r of opts.resolutions ?? []) {
      n++;
      const s = await sa.get(`/admin/kits/${kit.id}/label.svg?size=45x25&layout=${l.id}&resolution=${r}`);
      const good = s.status === 200 && s.type.includes('image/svg+xml') && /width="45mm" height="25mm"/.test(s.text ?? '') && (s.text ?? '').includes(KIT);
      if (good) ok++; else console.log(`FAIL preview ${l.id} ${r}: status ${s.status} ${s.type}`);
    }
  }
  step(`every layout x resolution preview is a 45 x 25 mm label with the Kit ID (${ok}/${n})`, ok === n && n === 18);
  const def = await sa.get(`/admin/kits/${kit.id}/label.svg?size=45x25`);
  step('default preview (no layout chosen) unchanged and available', def.status === 200 && (def.text ?? '').includes(KIT));
  const other = (opts.sizes ?? []).find((x) => x !== '45x25');
  if (other) step(`a QR layout on another label size (${other}) is refused`, (await sa.get(`/admin/kits/${kit.id}/label.svg?size=${other}&layout=qr15`)).body?.error?.code === 'LABEL_LAYOUT_INVALID');
  const printsAfter = (await sa.get(`/admin/kits/labels?ids=${kit.id}`)).body?.items?.[0]?.prints;
  step('previewing recorded no print (pilot label inventory unchanged)', printsBefore === printsAfter, `${printsBefore} -> ${printsAfter}`);
  console.log(failures ? `RESULT: ${failures} FAILED` : 'RESULT: all steps OK');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.log(`FAIL fatal: ${e.message}`); process.exit(1); });
