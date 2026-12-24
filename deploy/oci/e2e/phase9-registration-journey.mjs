// TRACED Phase 9 Stage B deployed journey: birth month/year + optional mobile on the RESTRICTED PREVIEW only.
// Runs inside a container on the server (deploy/oci/vm/vm_28_phase9_journey.sh). Synthetic accounts at the captured
// domain @preview.tracedmena.test (emails written to files, never sent). Prints no secrets, tokens or QR codes.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID, randomBytes } from 'node:crypto';

const BASE = process.env.BASE; const ORIGIN = process.env.ORIGIN; const MAILDIR = process.env.MAILDIR; const RUN = process.env.RUN_ID;
const DOMAIN = 'preview.tracedmena.test';
const OTPAuth = createRequire('/app/')('otpauth');
const req = createRequire('/tmp/q/'); const jsQR = req('jsqr'); const { PNG } = req('pngjs');
const results = [];
const ok = (name, cond, detail = '') => { results.push({ name, pass: !!cond }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const pw = () => `${randomBytes(18).toString('base64url')}Aa1!`;
const email = (who) => `${who}-${RUN}@${DOMAIN}`;
const totp = (s) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(s), digits: 6, period: 30, algorithm: 'SHA1' }).generate();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const monthAgo = (n) => { const [y, m] = today.split('-').map(Number); const t = y * 12 + (m - 1) - n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const fullDob = (years) => { const [y, m, d] = today.split('-').map(Number); return new Date(Date.UTC(y - years, m - 1, d - 40)).toISOString().slice(0, 10); };
const qrText = (buf) => { const png = PNG.sync.read(buf); return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null; };

class Client {
  cookie = null; csrf = null;
  async req(method, path, body, headers = {}) {
    const h = { origin: ORIGIN, 'x-forwarded-for': '203.0.113.11', ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (this.csrf && method !== 'GET') h['x-csrf-token'] = this.csrf;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie?.() ?? []) { const v = c.split(';')[0]; if (/=$/.test(v) || /Max-Age=0/i.test(c)) this.cookie = null; else this.cookie = v; }
    const out = { status: res.status };
    if ((res.headers.get('content-type') ?? '').includes('json')) { out.body = await res.json(); if (typeof out.body?.csrfToken === 'string') this.csrf = out.body.csrfToken; }
    else out.buf = Buffer.from(await res.arrayBuffer());
    return out;
  }
  get(p) { return this.req('GET', p); }
  post(p, b, h) { return this.req('POST', p, b ?? {}, h); }
  patch(p, b) { return this.req('PATCH', p, b ?? {}); }
}
async function mail(to, template, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const f of readdirSync(MAILDIR).filter((x) => x.endsWith('.txt') && x.includes(`-${template}-`)).sort().reverse()) {
      const t = readFileSync(`${MAILDIR}/${f}`, 'utf8');
      if (t.startsWith(`To: ${to}\n`)) return { token: t.match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? null };
    }
    await sleep(1000);
  }
  throw new Error(`no ${template} email for ${to}`);
}
async function staffFromInvite(addr, mfa) {
  const c = new Client(); const password = pw();
  const m = await mail(addr, 'account_setup');
  await c.post('/auth/account-setup', { token: m.token, password });
  const s = await c.post('/auth/sign-in', { email: addr, password });
  if (mfa) { const st = await c.post('/auth/mfa/setup'); await c.post('/auth/mfa/enable', { code: totp(st.body.secret) }); }
  ok(`staff ready (${addr.split('-')[0]})`, s.status === 200);
  return c;
}

async function main() {
  const sa = await staffFromInvite(email('p9admin'), true);
  const ruh = ((await sa.get('/admin/branches')).body?.items ?? []).find((b) => b.code === 'DEV-RUH-01');
  await sa.post('/admin/staff', { email: email('p9collector'), fullName: 'Preview collector', roles: ['collection_staff'], branchIds: [ruh.id] });
  const collector = await staffFromInvite(email('p9collector'), true); // two-step verification required since migration 0027

  // Customer: sign-up, email verification, sign-in.
  const cust = new Client(); const custPw = pw(); const custEmail = email('p9customer');
  ok('customer sign-up', (await cust.post('/auth/sign-up', { email: custEmail, password: custPw, locale: 'ar', confirmAdult: true })).status === 202);
  const v = await mail(custEmail, 'verify_email');
  ok('email verification (mandatory) succeeds', (await cust.post('/auth/verify-email', { token: v.token })).status === 200);
  ok('customer sign-in', (await cust.post('/auth/sign-in', { email: custEmail, password: custPw })).status === 200);

  const form = (await cust.get('/me/registration-form?locale=ar')).body;
  ok('pilot form asks for the full date of birth and an optional mobile', form?.rules?.birthPrecision === 'day' && form?.rules?.mobileRequired === false);
  const docs = (types) => (form.consents ?? []).filter((d) => types.includes(d.type)).map((d) => d.id);
  const ADULT = ['privacy_policy', 'sample_collection_consent', 'accuracy_declaration'];
  const CHILD = [...ADULT, 'guardian_authorization'];
  // Phase 9 Milestone 2: with PILOT_CONSENT_PACK the signed pack replaces the legacy documents; "without guardian
  // authorisation" then means the guardian section is missing (GUARDIAN_REQUIRED).
  const pack = form?.consentMode === 'pack' ? form.consentPack : null;
  const consents = (relationship, patient, types) => (pack ? { consentDocumentIds: [], consentPack: {
    packVersionId: pack.id, contentSha256: pack.contentSha256, required: { C1: true, C2: true, C3: true, C4: true },
    optional: { O1: false, O2: false, O3: false }, declaration: true, signatureName: 'نورة الحربي',
    guardian: relationship === 'self' || !types.includes('guardian_authorization') ? null : { relationship: 'mother', childAgreement: yearsOld(patient.dateOfBirth) >= 7 ? 'yes' : 'not_applicable' } },
    // Milestone 4 correction: the required questionnaire + current residence are part of the order.
    questionnaire: { sample: { postalCode: '12286', hairTreatments4w: { answer: 'no' }, hairProducts48h: 'no' }, residence: { country: 'SA', regionId: 'SA-01', cityId: 'SA-01-riyadh', district: 'Synthetic District' }, lifestyle: null } } : { consentDocumentIds: docs(types) });
  function yearsOld(d) { const [y, m = 12] = d.split('-').map(Number); const now = new Date(); return Math.floor(((now.getUTCFullYear() - y) * 12 + (now.getUTCMonth() + 1 - m) - 1) / 12); }
  const body = (relationship, patient, phone, types) => ({ relationship, patient: { gender: 'female', ...patient }, contact: { fullName: 'نورة الحربي', phone }, branchId: ruh.id, ...consents(relationship, patient, types) });
  const post = (b, key = randomUUID()) => cust.post('/me/registrations', b, { 'idempotency-key': key });

  // Adult (self), birth month only, NO mobile.
  const adultDob = monthAgo(30 * 12 + 4);
  const adult = await post(body('self', { firstName: 'نورة', lastName: 'الحربي', dateOfBirth: adultDob }, null, ADULT));
  ok('adult registration with birth month/year and no mobile', adult.status === 201, `status ${adult.status} ${adult.body?.error?.code ?? ''}`);
  const ad = (await cust.get(`/me/registrations/${adult.body?.registration?.id}`)).body?.registration;
  ok('first and last name stored separately', ad?.patient?.firstName === 'نورة' && ad?.patient?.lastName === 'الحربي');
  ok('birth month stored without a day', ad?.patient?.dateOfBirth === adultDob);
  ok('approximate age shown', ad?.patient?.age?.approximate === true && ad?.patient?.age?.years === 30);
  ok('no mobile stored', ad?.contact?.phone === null);

  // 18th-birthday month: never an adult.
  const self18 = await post(body('self', { firstName: 'سارة', lastName: 'علي', dateOfBirth: monthAgo(18 * 12) }, null, ADULT));
  ok('person in their 18th-birthday month cannot register as an adult', self18.status === 422 && self18.body?.error?.details?.reason === 'SELF_MUST_BE_ADULT');

  // Child WITH mobile, guardian authorisation required.
  const childDob = monthAgo(9 * 12 + 1);
  const noGuardian = await post(body('child', { firstName: 'ليان', lastName: 'الحربي', dateOfBirth: childDob }, '0551234567', ADULT));
  ok('child registration refused without guardian authorisation', noGuardian.status === 422 && noGuardian.body?.error?.code === (pack ? 'GUARDIAN_REQUIRED' : 'CONSENT_REQUIRED'));
  const childKey = randomUUID();
  const child = await post(body('child', { firstName: 'ليان', lastName: 'الحربي', dateOfBirth: childDob }, '0551234567', CHILD), childKey);
  ok('child registration with birth month/year, mobile and guardian authorisation', child.status === 201, `status ${child.status}`);
  const childId = child.body?.registration?.id;
  const replay = await post(body('child', { firstName: 'ليان', lastName: 'الحربي', dateOfBirth: childDob }, '0551234567', CHILD), childKey);
  ok('duplicate submission returns the same registration', replay.body?.registration?.id === childId);
  const cd = (await cust.get(`/me/registrations/${childId}`)).body?.registration;
  ok('child: mobile stored and approximate age', cd?.contact?.phone === '+966551234567' && cd?.patient?.age?.approximate === true && cd?.patient?.age?.years === 9);

  // Customer correction keeps month precision.
  const fix = await cust.patch(`/me/registrations/${childId}/patient`, { patient: { firstName: 'ليان', lastName: 'الحربي', dateOfBirth: monthAgo(9 * 12 + 2), gender: 'female' }, reason: 'birth month correction' });
  ok('customer correction of the birth month', fix.status === 200 && fix.body?.registration?.patient?.dateOfBirth === monthAgo(9 * 12 + 2));

  // Administrator correction (with reason) and audited view.
  const adm = await sa.patch(`/admin/registrations/${childId}/patient`, { patient: { firstName: 'ليان', lastName: 'الحربي', dateOfBirth: monthAgo(9 * 12 + 3), gender: 'female' }, reason: 'synthetic admin correction' });
  ok('administrator correction of the birth month', adm.status === 200, `status ${adm.status}`);
  const ar = (await sa.get(`/admin/registrations/${childId}`)).body?.registration;
  ok('admin record shows month precision and correction history', ar?.patient?.dateOfBirth === monthAgo(9 * 12 + 3) && (ar?.patientCorrections?.length ?? 0) >= 2);

  // Historical full-date record still accepted and displayed unchanged.
  const full = await post(body('child', { firstName: 'ريم', lastName: 'الحربي', dateOfBirth: fullDob(6) }, '0551234567', CHILD));
  const fd = (await cust.get(`/me/registrations/${full.body?.registration?.id}`)).body?.registration;
  ok('full-date record still works (historical format)', full.status === 201 && /^\d{4}-\d{2}-\d{2}$/.test(fd?.patient?.dateOfBirth ?? '') && !fd?.patient?.age?.approximate);

  // Collection staff see an approximate age, the birth month and gender only.
  const qr = await cust.get(`/me/registrations/${childId}/qr.png`);
  const val = await collector.post('/staff/qr/validate', { code: qrText(qr.buf), branchId: ruh.id });
  const s = JSON.stringify(val.body ?? {});
  ok('staff scan: approximate age and birth month, no name', val.status === 200 && val.body?.patientAge?.approximate === true && !s.includes('ليان') && val.body?.patientDateOfBirth === monthAgo(9 * 12 + 3), `status ${val.status}`);

  const passed = results.filter((r) => r.pass).length;
  console.log(`\nRESULT: ${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
}
main().catch((e) => { console.log(`FAIL  journey aborted: ${e.message}`); process.exit(1); });
