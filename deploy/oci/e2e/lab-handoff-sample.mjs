// TRACED (owner request, 1 Dec 2026): ONE dedicated SYNTHETIC sample through the corrected route
//   Wareed collection → Dispatch to LinusBio MENA → MENA receipt → inspection (accepted) → international shipment →
//   Dispatch to Laboratory DEV-LAB-01
// and LEFT awaiting laboratory receipt, for the owner's manual laboratory test. Runs inside the API image on the server
// (deploy/oci/vm/vm_51_lab_handoff_sample.sh), through the normal API only (permission-checked and audited).
// Helper accounts are throwaway synthetic accounts (random passwords, discarded) and are DEACTIVATED at the end.
// Prints identifiers and statuses; the kit label PNG (the same image an admin can download) is printed base64 between
// markers so the owner gets a scannable Kit QR. Existing records and accounts are not changed.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID, randomBytes } from 'node:crypto';

const BASE = process.env.BASE; const ORIGIN = process.env.ORIGIN; const MAILDIR = process.env.MAILDIR; const STAMP = process.env.STAMP;
const DOMAIN = 'preview.tracedmena.test';
const req = createRequire(process.env.QDIR ?? '/tmp/q/'); const jsQR = req('jsqr'); const { PNG } = req('pngjs');
const OTPAuth = createRequire(process.env.APPDIR ?? '/app/')('otpauth');
const pw = () => `${randomBytes(18).toString('base64url')}Aa1!`;
const addr = (who) => `labprep-${who}-${STAMP}@${DOMAIN}`;
const totp = (secret) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' }).generate();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const monthsAgo = (n) => { const [y, m] = today.split('-').map(Number); const t = y * 12 + (m - 1) - n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const qrText = (buf) => { const png = PNG.sync.read(buf); return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null; };
let failures = 0;
const step = (name, cond, detail = '') => { if (!cond) failures++; console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); return cond; };

class Client {
  cookie = null; csrf = null;
  async req(method, path, body, headers = {}) {
    const h = { origin: ORIGIN, 'x-forwarded-for': '203.0.113.78', ...headers };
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
}
async function mail(to, template, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    let files = []; try { files = readdirSync(MAILDIR); } catch { /* not yet */ }
    for (const f of files.filter((x) => x.endsWith('.txt') && x.includes(`-${template}-`)).sort().reverse()) {
      const t = readFileSync(`${MAILDIR}/${f}`, 'utf8');
      if (t.startsWith(`To: ${to}\n`)) return { token: t.match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? null };
    }
    await sleep(1000);
  }
  throw new Error(`no ${template} email for ${to}`);
}
async function fromInvite(email, mfa) {
  const c = new Client(); const password = pw();
  await c.post('/auth/account-setup', { token: (await mail(email, 'account_setup')).token, password });
  const s = await c.post('/auth/sign-in', { email, password });
  if (mfa) { const secret = (await c.post('/auth/mfa/setup')).body?.secret; await c.post('/auth/mfa/enable', { code: totp(secret) }); }
  step(`helper account ready: ${email}`, s.status === 200);
  return c;
}

async function main() {
  const sa = await fromInvite(addr('admin'), true); // created by the wrapper with the CLI (super admin)
  const ruh = ((await sa.get('/admin/branches')).body?.items ?? []).find((b) => b.code === 'DEV-RUH-01');
  const lab = ((await sa.get('/admin/laboratories')).body?.items ?? []).find((l) => l.code === 'DEV-LAB-01');
  step('DEV-RUH-01 and DEV-LAB-01 exist', !!ruh && !!lab);
  // Owner request: the owner's own laboratory-operator account (passed by the wrapper, never stored in the repository) is
  // assigned to DEV-LAB-01 — the one assignment K1 needs to show that laboratory's samples. No role is changed.
  if (process.env.OWNER_LAB_EMAIL) {
    const u = ((await sa.get('/admin/staff')).body?.items ?? []).find((x) => x.email === process.env.OWNER_LAB_EMAIL.toLowerCase());
    step('owner laboratory account exists with the lab_operator role', !!u && (u.roles ?? []).includes('lab_operator'));
    if (u) { const r = await sa.post(`/admin/laboratories/${lab.id}/operators`, { userId: u.id }); step('owner laboratory account assigned to DEV-LAB-01', r.status === 200, `status ${r.status} ${r.body?.error?.code ?? ''}`); }
  }
  for (const [who, roles, extra] of [['collector', ['collection_staff'], { branchIds: [ruh.id] }], ['mena', ['mena_inventory'], {}]]) {
    const r = await sa.post('/admin/staff', { email: addr(who), fullName: `Lab handoff ${who}`, roles, ...extra });
    step(`helper invited: ${who}`, r.status === 201 || r.status === 200, `status ${r.status}`);
  }
  const collector = await fromInvite(addr('collector'), true); // two-step verification required since migration 0027
  const mena = await fromInvite(addr('mena'), true);

  // Customer + order (adult, self, consent pack + required questionnaire).
  const cust = new Client(); const custEmail = addr('customer'); const custPw = pw();
  step('customer sign-up', (await cust.post('/auth/sign-up', { email: custEmail, password: custPw, locale: 'en', confirmAdult: true })).status === 202);
  await cust.post('/auth/verify-email', { token: (await mail(custEmail, 'verify_email')).token });
  step('customer sign-in', (await cust.post('/auth/sign-in', { email: custEmail, password: custPw })).status === 200);
  const form = (await cust.get('/me/registration-form?locale=en')).body;
  const pack = form.consentPack;
  const reg = (await cust.post('/me/registrations', {
    relationship: 'self', patient: { firstName: 'Labtest', lastName: 'Handoff', dateOfBirth: monthsAgo(35 * 12 + 2), gender: 'female' },
    contact: { fullName: 'Labtest Handoff', phone: '0551234567' }, branchId: (form.directory ?? [])[0]?.id ?? ruh.id, consentDocumentIds: [],
    consentPack: { packVersionId: pack.id, contentSha256: pack.contentSha256, required: { C1: true, C2: true, C3: true, C4: true }, optional: { O1: false, O2: false, O3: false }, declaration: true, signatureName: 'Labtest Handoff', guardian: null },
    questionnaire: { sample: { postalCode: '12286', hairTreatments4w: { answer: 'no' }, hairProducts48h: 'no' }, residence: { country: 'SA', regionId: 'SA-01', cityId: 'SA-01-riyadh' }, lifestyle: null },
  }, { 'idempotency-key': randomUUID() }));
  const order = reg.body?.registration;
  step('order created', reg.status === 201, `status ${reg.status} ${reg.body?.error?.code ?? ''}`);

  // Permanent kit: generate → allocate to DEV-RUH-01 → dispatch → partner receipt.
  const batch = await sa.post('/admin/kits/batches', { quantity: 1, note: 'Laboratory handoff test kit (pilot, synthetic)' });
  const kit = ((await sa.get(`/admin/kits?batchId=${batch.body?.batchId}`)).body?.items ?? [])[0];
  await sa.post('/admin/kits/allocate', { kitIds: [kit.id], branchId: ruh.id });
  await sa.post('/admin/kits/dispatch', { kitIds: [kit.id], shipmentRef: `LABPREP-${STAMP}` });
  step(`kit ${kit.kitId} generated, allocated, dispatched and received at DEV-RUH-01`, (await collector.post('/staff/kits/receive', { kitIds: [kit.id] })).status === 200);
  const png = (await sa.get(`/admin/kits/${kit.id}/qr.png`)).buf;
  const kq = qrText(png);

  // Collection: registration QR → Partner ID + Kit (one action) → identity (blind match) → collect.
  const v = (await collector.post('/staff/qr/validate', { code: qrText((await cust.get(`/me/registrations/${order.id}/qr.png`)).buf), branchId: ruh.id })).body;
  const sid = v.collectionSessionId;
  const partnerRef = `WRD-LAB-${STAMP}`;
  step('Partner ID + Kit linked (single action)', (await collector.post(`/staff/collection-sessions/${sid}/link`, { partnerRef, code: kq })).status === 200);
  const [y, m] = monthsAgo(35 * 12 + 2).split('-').map(Number);
  step('patient identity verified (blind match)', (await collector.post(`/staff/collection-sessions/${sid}/identity/check`, { subject: 'patient', documentType: 'national_id', photoMatches: true, firstName: 'Labtest', lastName: 'Handoff', birthYear: y, birthMonth: m })).body?.status === 'verified');
  await collector.post(`/staff/collection-sessions/${sid}/payment`, { status: 'paid', reference: `POS-${STAMP}` });
  const col = await collector.post(`/staff/collection-sessions/${sid}/collect`, { instructionsId: v.collectionInstructions?.id, checklist: (v.collectionInstructions?.checklist ?? []).map((i) => i.id), collectionArea: 'back_of_head' });
  step('sample collected', col.status === 200, `status ${col.status} ${col.body?.error?.code ?? ''}`);
  const act = (c, base, action, expectedStatus, extra = {}) => c.post(`${base}/samples/action`, { code: kq, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
  step('packaged', (await act(collector, '/staff', 'package', 'collected')).status === 200);
  step('ready for MENA pickup', (await act(collector, '/staff', 'ready_for_dispatch', 'packaged', { condition: 'intact' })).status === 200);
  // D16: LinusBio MENA collects the kit at the partner branch (no partner courier), the partner acknowledges, MENA confirms arrival.
  const pu = await mena.post('/admin/mena/pickups/confirm', { branchId: ruh.id, items: [{ code: kq, idempotencyKey: randomUUID(), condition: 'intact', remarks: 'Synthetic pickup' }] });
  step('LinusBio MENA: Confirm pickup from Partner (Kit QR)', pu.body?.results?.[0]?.status === 'picked_up_from_partner');
  step('Partner Staff: handover acknowledged', (await collector.post('/staff/samples/acknowledge-handover', { code: kq, note: 'Synthetic handover' })).body?.acknowledged === true);
  const rec = await act(mena, '/admin/mena', 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact', remarks: 'Seal intact (synthetic)' });
  step('LinusBio MENA arrival (Kit QR)', rec.body?.status === 'received_at_mena');
  step('inspection: accepted for shipment preparation', (await act(mena, '/admin/mena', 'accept_for_shipment', 'received_at_mena')).body?.status === 'ready_for_shipment');
  const awb = `LABTEST-${STAMP}`;
  const sh = await mena.post('/admin/mena/shipments', { laboratoryId: lab.id, courier: 'DHL Express', trackingNumber: awb, shipmentDate: today, notes: 'Laboratory handoff test (synthetic)', sampleIds: [rec.body?.sample?.id] });
  step('international shipment prepared', sh.status === 201);
  const d = await mena.post(`/admin/mena/shipments/${sh.body?.shipment?.id}/dispatch`, {});
  step('Dispatch to Laboratory DEV-LAB-01', d.body?.shipment?.status === 'dispatched');
  const scan = (await sa.post('/admin/kits/scan', { code: kq })).body;
  const final = scan?.details?.samples?.[0] ?? scan?.details?.orders?.[0]?.sample ?? null;

  // Deactivate the throwaway helper staff accounts (the customer account stays; its password is discarded).
  const staff = (await sa.get('/admin/staff')).body?.items ?? [];
  for (const who of ['collector', 'mena']) {
    const u = staff.find((x) => x.email === addr(who));
    if (u) step(`helper deactivated: ${who}`, (await sa.post(`/admin/staff/${u.id}/status`, { status: 'deactivated', reason: 'Laboratory handoff sample prepared; helper account no longer needed' })).status === 200);
  }

  console.log('== HANDOFF');
  console.log(JSON.stringify({ kitId: kit.kitId, orderId: order.trackingId, customerId: order.customerId, partnerId: partnerRef, laboratory: 'DEV-LAB-01', courier: 'DHL Express', awb,
    sampleStatus: final?.status ?? d.body?.shipment?.items?.[0]?.status ?? null, shipmentId: sh.body?.shipment?.id }));
  console.log('== KIT_LABEL_PNG_BASE64_BEGIN');
  console.log(png.toString('base64'));
  console.log('== KIT_LABEL_PNG_BASE64_END');
  console.log(failures ? `RESULT: ${failures} step(s) FAILED` : 'RESULT: all steps OK');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.log(`FAIL fatal: ${e.message}`); process.exit(1); });
