// TRACED live check of the optional two-step policy on the RESTRICTED PREVIEW API (database traced_preview only).
// Runs inside a container on the server (deploy/oci/vm/vm_13_e2e.sh). Synthetic accounts only, at the
// captured domain @preview.tracedmena.test (emails are written to files, never sent). Prints no secrets.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash, randomUUID, randomBytes } from 'node:crypto';

const BASE = process.env.BASE;            // http://traced-api:8080/api/v1
const ORIGIN = process.env.ORIGIN;        // the preview origin (APP_ORIGIN)
const MAILDIR = process.env.MAILDIR;      // captured mail folder (read-only)
const RUN = process.env.RUN_ID;           // unique per run
const DOMAIN = 'preview.tracedmena.test';
const req = createRequire('/tmp/q/');
const jsQR = req('jsqr'); const { PNG } = req('pngjs');
const OTPAuth = createRequire('/app/')('otpauth');

const results = [];
const ok = (name, cond, detail = '') => { results.push({ name, pass: !!cond, detail }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const pw = () => `${randomBytes(18).toString('base64url')}Aa1!`;
const email = (who) => `${who}-${RUN}@${DOMAIN}`;
const totp = (secret) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' }).generate();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
/** Synthetic, coded, text-only PDF (Phase 9 Package 1 upload check). */
const journeyPdf = (text) => {
  const NL = String.fromCharCode(10);
  const content = `BT /F1 11 Tf 40 700 Td (${text}) Tj ET`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${content.length}>>${NL}stream${NL}${content}${NL}endstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let out = `%PDF-1.7${NL}`; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj${NL}${o}${NL}endobj${NL}`; });
  const x = out.length;
  out += `xref${NL}0 ${objs.length + 1}${NL}0000000000 65535 f ${NL}` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n ${NL}`).join('')
    + `trailer${NL}<</Size ${objs.length + 1}/Root 1 0 R>>${NL}startxref${NL}${x}${NL}%%EOF${NL}`;
  return Buffer.from(out, 'latin1');
};
const dob = (years) => { const [y, m, d] = today.split('-').map(Number); return new Date(Date.UTC(y - years, m - 1, d - 40)).toISOString().slice(0, 10); };

class Client {
  cookie = null; csrf = null;
  async req(method, path, body, headers = {}) {
    const h = { origin: ORIGIN, 'x-forwarded-for': '203.0.113.10', ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (this.csrf && method !== 'GET') h['x-csrf-token'] = this.csrf;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.getSetCookie?.() ?? [];
    for (const c of sc) { const v = c.split(';')[0]; if (/=$/.test(v) || /Max-Age=0/i.test(c)) this.cookie = null; else this.cookie = v; }
    const type = res.headers.get('content-type') ?? '';
    const out = { status: res.status, headers: res.headers };
    if (type.includes('json')) { out.body = await res.json(); if (typeof out.body?.csrfToken === 'string') this.csrf = out.body.csrfToken; }
    else out.buf = Buffer.from(await res.arrayBuffer());
    return out;
  }
  get(p, h) { return this.req('GET', p, undefined, h); }
  post(p, b, h) { return this.req('POST', p, b ?? {}, h); }
  put(p, b) { return this.req('PUT', p, b ?? {}); }
}

async function mail(to, template, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const files = readdirSync(MAILDIR).filter((f) => f.endsWith('.txt') && f.includes(`-${template}-`)).sort().reverse();
    for (const f of files) {
      const t = readFileSync(`${MAILDIR}/${f}`, 'utf8');
      if (t.startsWith(`To: ${to}\n`)) return { text: t, subject: t.split('\n')[1].replace(/^Subject: /, ''), token: t.match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? null };
    }
    await sleep(1000);
  }
  throw new Error(`no ${template} email for ${to}`);
}
const qrText = (buf) => { const png = PNG.sync.read(buf); return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null; };

async function staffFromInvite(addr, mfa) {
  const c = new Client(); const password = pw();
  const m = await mail(addr, 'account_setup');
  ok(`invitation email received (${addr.split('-')[0]})`, !!m.token);
  ok(`account setup (${addr.split('-')[0]})`, (await c.post('/auth/account-setup', { token: m.token, password })).status === 200);
  const s = await c.post('/auth/sign-in', { email: addr, password });
  ok(`sign-in (${addr.split('-')[0]})`, s.status === 200, `status ${s.status}`);
  let secret = null;
  if (mfa) {
    const setup = await c.post('/auth/mfa/setup'); secret = setup.body?.secret;
    const en = await c.post('/auth/mfa/enable', { code: totp(secret) });
    ok(`two-step verification enrolled (${addr.split('-')[0]})`, en.status === 200 && Array.isArray(en.body?.recoveryCodes));
  }
  return { c, secret, password, addr };
}

async function main() {
  // Super administrator invited by the wrapper WITHOUT two-step: password sign-in reaches protected pages.
  const sa = await staffFromInvite(email('oasuper'), false);
  const me = (await sa.c.get('/auth/me')).body?.user;
  ok('A1 sign-in with e-mail + password only; two-step not required', me?.mfa?.required === false && me?.mfa?.enrolled === false);
  ok('A2 no compulsory enrolment: admin staff list reachable without two-step', (await sa.c.get('/admin/staff')).status === 200);
  const branches = (await sa.c.get('/admin/branches')).body?.items ?? [];
  const ruh = branches.find((b) => b.code === 'DEV-RUH-01');
  // Partner Staff and a laboratory operator without two-step.
  ok('A3 invite Partner Staff', (await sa.c.post('/admin/staff', { email: email('oapartner'), fullName: 'Optional auth partner', roles: ['collection_staff'], branchIds: [ruh?.id] })).status === 201);
  const partner = await staffFromInvite(email('oapartner'), false);
  const pme = (await partner.c.get('/auth/me')).body?.user;
  ok('A4 Partner Staff signs in without two-step and is not asked to enrol', pme?.mfa?.required === false);
  ok('A5 Partner Staff keeps its role permissions (server-side)', Array.isArray(pme?.permissions) && pme.permissions.length > 0 && (pme.roles ?? []).includes('collection_staff'), `${pme?.permissions?.length} permissions`);

  // Voluntary enrolment on the super admin.
  const setup = await sa.c.post('/auth/mfa/setup');
  const en = await sa.c.post('/auth/mfa/enable', { code: totp(setup.body?.secret) });
  const codes = en.body?.recoveryCodes ?? [];
  ok('B1 voluntary enrolment from settings gives 10 recovery codes', en.status === 200 && codes.length === 10);
  const fresh = new Client();
  const b2 = await fresh.post('/auth/sign-in', { email: sa.addr, password: sa.password });
  ok('B2 fresh password sign-in', b2.status === 200, `status ${b2.status} ${b2.body?.error?.code ?? ''}`);
  const blocked = await fresh.get('/admin/staff');
  ok('B3 enrolled account must verify: protected page refused until the code', blocked.status === 403 && blocked.body?.error?.code === 'MFA_REQUIRED', `status ${blocked.status} ${blocked.body?.error?.code}`);
  ok('B4 recovery code accepted once', (await fresh.post('/auth/mfa/verify', { recoveryCode: codes[0] })).status === 200);
  ok('B5 protected page reachable after verification', (await fresh.get('/admin/staff')).status === 200);
  const again = new Client(); await again.post('/auth/sign-in', { email: sa.addr, password: sa.password });
  ok('B6 the same recovery code is refused a second time', (await again.post('/auth/mfa/verify', { recoveryCode: codes[0] })).status !== 200);
  // Secure voluntary turn-off: wrong password refused, then password + code.
  await sleep(31000); // a fresh 30-second step (each step works once)
  ok('C1 turn-off refused with a wrong password', (await fresh.post('/auth/mfa/disable', { password: 'Wrong-password-123!', code: totp(setup.body.secret) })).status === 401);
  await sleep(31000);
  const off = await fresh.post('/auth/mfa/disable', { password: sa.password, code: totp(setup.body.secret) });
  ok('C2 turn-off with password + current code', off.status === 200 && off.body?.status === 'mfa_disabled', `status ${off.status}`);
  const plain = new Client(); await plain.post('/auth/sign-in', { email: sa.addr, password: sa.password });
  ok('C3 after turning off: password sign-in reaches protected pages again', (await plain.get('/admin/staff')).status === 200);
  const audits = (await plain.get(`/admin/audit-logs?action=auth.mfa_disabled`)).body?.items ?? [];
  ok('C4 turn-off is in the audit log', audits.some((a) => a.action === 'auth.mfa_disabled' && a.outcome === 'success'));
  // E-mail monitor knows the "skipped" outcome.
  const em = await plain.get('/admin/emails?status=skipped');
  ok('D1 e-mail monitor accepts the skipped filter and reports a skipped count', em.status === 200 && typeof em.body?.summary?.skipped === 'number', `skipped=${em.body?.summary?.skipped} failed=${em.body?.summary?.failed}`);

  const passed = results.filter((r) => r.pass).length;
  console.log(`RESULT: ${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => { console.log(`FAIL  unexpected error: ${e.message}`); process.exit(1); });
