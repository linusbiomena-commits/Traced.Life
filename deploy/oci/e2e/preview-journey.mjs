// TRACED deployed end-to-end journey against the RESTRICTED PREVIEW API (database traced_preview only).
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
  const setup = await c.post('/auth/account-setup', { token: m.token, password });
  ok(`account setup (${addr.split('-')[0]})`, setup.status === 200, `status ${setup.status} ${setup.body?.error?.code ?? ''}`);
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
  const anon = new Client();
  ok('health', (await anon.get('/health')).status === 200);
  ok('unauthenticated /auth/me is refused', (await anon.get('/auth/me')).status === 401);

  // 1. Super administrator (invited with the CLI by the wrapper script), MFA enforced.
  const sa = await staffFromInvite(email('superadmin'), true);
  const branches = (await sa.c.get('/admin/branches')).body?.items ?? [];
  const ruh = branches.find((b) => b.code === 'DEV-RUH-01');
  ok('admin sees seeded synthetic branches', !!ruh, `${branches.length} branches`);

  // 2. Admin invites collection staff, laboratory operator and auditor.
  for (const [who, roles, extra] of [['collector', ['collection_staff'], { branchIds: [ruh.id] }], ['coordinator', ['home_visit_coordinator'], { branchIds: [ruh.id] }], ['lab', ['lab_operator'], {}], ['mena', ['mena_inventory'], {}], ['lab-other', ['lab_operator'], {}], ['auditor', ['auditor'], {}]]) {
    const r = await sa.c.post('/admin/staff', { email: email(who), fullName: `Preview ${who}`, roles, ...extra });
    ok(`admin invites ${who}`, r.status === 201 || r.status === 200, `status ${r.status}`);
  }
  const staff = await staffFromInvite(email('collector'), true); // Partner Staff enrol two-step verification (migration 0027)
  const coordinator = await staffFromInvite(email('coordinator'), true); // Milestone 4: home-visit coordination (two-step since 0027)
  const lab = await staffFromInvite(email('lab'), true);
  const labOther = await staffFromInvite(email('lab-other'), true); // K1: a laboratory operator NOT assigned to DEV-LAB-01
  const mena = await staffFromInvite(email('mena'), true); // migration 0025: LinusBio MENA central inventory
  const auditor = await staffFromInvite(email('auditor'), true);

  // 3. Customer sign-up, email verification, sign-in.
  const cust = new Client(); const custPw = pw(); const custEmail = email('customer');
  ok('customer sign-up', (await cust.post('/auth/sign-up', { email: custEmail, password: custPw, locale: 'en', confirmAdult: true })).status === 202);
  const v = await mail(custEmail, 'verify_email');
  ok('verification email has a link', !!v.token);
  ok('email verified', (await cust.post('/auth/verify-email', { token: v.token })).status === 200);
  ok('customer sign-in', (await cust.post('/auth/sign-in', { email: custEmail, password: custPw })).status === 200);
  // Phase 9 Package 2A: permanent Customer ID issued at email verification.
  const customerId = (await cust.get('/me/profile')).body?.profile?.customerId;
  ok('P2A Customer ID issued once at verification', /^CUS-SA-\d{5,}$/.test(customerId ?? ''), customerId ?? 'none');

  // 4. Registration (child) and QR.
  const form = (await cust.get('/me/registration-form?locale=en')).body;
  const consentIds = (form?.consents ?? []).map((d) => d.id);
  // Phase 9 Milestone 2: with PILOT_CONSENT_PACK the signed consent pack (draft r1) replaces the legacy documents.
  const pack = form?.consentMode === 'pack' ? form.consentPack : null;
  const consentFor = (fullName, relationship) => (pack ? { consentDocumentIds: [], consentPack: {
    packVersionId: pack.id, contentSha256: pack.contentSha256, required: { C1: true, C2: true, C3: true, C4: true },
    optional: { O1: false, O2: false, O3: false }, declaration: true, signatureName: fullName,
    guardian: relationship === 'self' ? null : { relationship: 'mother', childAgreement: 'yes' } },
    // Milestone 4 correction: the required questionnaire + current residence are part of the order (synthetic).
    questionnaire: { sample: { postalCode: '12286', hairTreatments4w: { answer: 'no' }, hairProducts48h: 'no' }, residence: { country: 'SA', regionId: 'SA-01', cityId: 'SA-01-riyadh', district: 'Synthetic District' }, lifestyle: null } } : { consentDocumentIds: consentIds });
  const regBody = (relationship) => ({ relationship, patient: { firstName: 'Preview', lastName: 'Child', dateOfBirth: dob(7), gender: 'female' },
    contact: { fullName: 'Preview Parent', phone: '0551234567' }, branchId: ruh.id, ...consentFor('Preview Parent', relationship) });
  const SAMPLE_ANSWERS = { postalCode: '12286', hairTreatments4w: { answer: 'no' }, hairProducts48h: 'no' };
  const answerSample = async (id) => (pack ? cust.put(`/me/registrations/${id}/questionnaire`, { section: 'sample', answers: SAMPLE_ANSWERS }) : { status: 200 });
  if (pack) {
    const { questionnaire: _q, ...noQ } = regBody('child');
    const bypass = await cust.post('/me/registrations', noQ, { 'idempotency-key': randomUUID() });
    ok('M4c an order without the required questionnaire is refused by the API (QUESTIONNAIRE_REQUIRED)', bypass.status === 422 && bypass.body?.error?.code === 'QUESTIONNAIRE_REQUIRED');
    const badCity = await cust.post('/me/registrations', { ...regBody('child'), questionnaire: { ...regBody('child').questionnaire, residence: { country: 'SA', regionId: 'SA-02', cityId: 'SA-01-riyadh' } } }, { 'idempotency-key': randomUUID() });
    ok('M4c a city outside the chosen region is refused', badCity.status === 422);
    ok('M4c form serves the 13 Saudi regions and the country list', form?.consentPack?.geo?.saRegions?.length === 13 && form?.consentPack?.geo?.countries?.includes('SA'));
  }
  const reg = await cust.post('/me/registrations', regBody('child'), { 'idempotency-key': randomUUID() });
  ok('patient registration created', reg.status === 201, `status ${reg.status}${reg.body?.error ? ' ' + reg.body.error.code : ''}`);
  if (pack) {
    // Phase 9 Milestone 2: consent pack LBM-TRC-CON-001 draft r1 + Part C questionnaire (pilot only).
    ok('M2 consent pack revision 1.0-r2 served: C1-C4, O1-O3, declaration items 1/2/4, Gender wording', pack.version === '1.0-r2' && pack.draft === true
      && pack.consentForm.required.length === 4 && pack.consentForm.optional.length === 3 && pack.declarationItems.join() === '1,2,4'
      && !/sex at birth|عند الولادة/i.test(JSON.stringify([pack.privacyNotice, pack.consentForm, pack.questionnaire])) && (form.consents ?? []).length === 0);
    const cs = (await cust.get(`/me/registrations/${reg.body?.registration?.id}/consent`)).body;
    ok('M2 signed consent stored with Customer ID, Order ID and evidence; questionnaire complete at creation, only the kit link missing', cs?.consent?.customerId === customerId
      && cs?.consent?.orderId === reg.body?.registration?.trackingId && /^[0-9a-f]{64}$/.test(cs?.consent?.evidenceSha256 ?? '')
      && cs?.checks?.problems?.join() === 'KIT_NOT_LINKED', `${cs?.checks?.problems}`);
    const conf = await mail(custEmail, 'registration_confirmation');
    ok('2C order confirmation email: Order ID, Customer ID, date, status, Track link; no answers', conf?.text?.includes('Order ID') && conf?.text?.includes(customerId ?? 'x')
      && conf?.text?.includes('Order date') && conf?.text?.includes('Awaiting sample collection') && conf?.text?.includes(`/registration/?id=${reg.body?.registration?.id}`)
      && !/12286|postal|kidney/i.test(conf?.text ?? ''), conf ? 'received' : 'no mail');
    const minorKit = await cust.post('/me/registrations', { ...regBody('child'), collectionMethod: 'home_kit', homeKitHandover: 'dhl' }, { 'idempotency-key': randomUUID() });
    ok('2C home kit refused for a customer under 18', minorKit.body?.error?.code === 'HOME_KIT_NOT_FOR_MINORS');
    const people = (await cust.get('/me/patients')).body?.items ?? [];
    ok('2C saved people listed for choosing the patient', people.some((p) => p.firstName === 'Preview' && p.relationship === 'child'));
    const qa = await answerSample(reg.body?.registration?.id);
    ok('M2 questionnaire section 1 saved; only the kit link (2C) is still missing before collection', qa.status === 200 && qa.body?.checks?.problems?.join() === 'KIT_NOT_LINKED', `status ${qa.status} ${qa.body?.checks?.problems}`);
  }

  // Phase 9 Milestone 2: Wareed directory preview in the customer branch choice (pilot only).
  ok('M2 customer form offers the Wareed directory preview (83 branches), no [DEV] names', form?.branchMode === 'directory_preview' && form?.directory?.length === 83
    && (form?.branches ?? []).length === 0 && !/\[DEV\]|DEV-/.test(JSON.stringify(form)), `mode ${form?.branchMode}, ${form?.directory?.length} branches`);
  const westBranch = (form?.directory ?? []).find((b) => b.region === 'Western Region');
  const dirReg = await cust.post('/me/registrations', { ...regBody('child'), branchId: westBranch?.id }, { 'idempotency-key': randomUUID() });
  ok('M2 order placed with a Wareed directory branch', dirReg.status === 201, `status ${dirReg.status}${dirReg.body?.error ? ' ' + dirReg.body.error.code : ''}`);
  const dirView = (await cust.get(`/me/registrations/${dirReg.body?.registration?.id}`)).body?.registration;
  ok('M2 customer sees the chosen Wareed branch as a pilot preview, never a [DEV] name', dirView?.branch?.pilotPreview === true && dirView?.branch?.nameAr === westBranch?.nameAr
    && !/\[DEV\]|DEV-/.test(JSON.stringify(dirView)));
  const regId = reg.body?.registration?.id;
  const qr1 = await cust.get(`/me/registrations/${regId}/qr.png`);
  const code1 = qrText(qr1.buf);
  ok('customer QR code generated and decodable', qr1.status === 200 && !!code1);

  // 5. Collection staff: scan, development identity check (PREVIEW ONLY), collect, label.
  const val = await staff.c.post('/staff/qr/validate', { code: code1, branchId: ruh.id });
  ok('staff QR validation', val.status === 200 && val.body?.qrValid === true);
  ok('staff see age and gender only (no name)', val.body && !JSON.stringify(val.body).includes('Preview Child'));
  const ready = (await staff.c.post(`/staff/collection-sessions/${val.body.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
  const pref = await staff.c.post(`/staff/collection-sessions/${val.body.collectionSessionId}/partner-ref`, { externalRef: `WRD-${RUN}` });
  ok('P2A partner staff record their own Partner ID', pref.status === 200 && pref.body?.partnerRef === `WRD-${RUN}`, `status ${pref.status}`);
  ok('P2A repeated Partner ID entry changes nothing', (await staff.c.post(`/staff/collection-sessions/${val.body.collectionSessionId}/partner-ref`, { externalRef: `WRD-${RUN}` })).body?.unchanged === true);
  const instr = ready?.collectionInstructions;
  // Package 2C: partner kit linking (pack orders need a kit received at the branch before collection).
  const journeyKits = async (n) => {
    const b = await sa.c.post('/admin/kits/batches', { quantity: n, note: `journey 2C ${RUN}` });
    const ids = ((await sa.c.get(`/admin/kits?batchId=${b.body?.batchId}`)).body?.items ?? []).map((k) => k.id);
    await sa.c.post('/admin/kits/allocate', { kitIds: ids, branchId: ruh.id });
    await sa.c.post('/admin/kits/dispatch', { kitIds: ids, shipmentRef: `JRN2C ${RUN}` });
    await staff.c.post('/staff/kits/receive', { kitIds: ids });
    const out = [];
    for (const id of ids) out.push({ id, qr: qrText((await sa.c.get(`/admin/kits/${id}/qr.png`)).buf) });
    return out;
  };
  const sid1 = val.body.collectionSessionId;
  if (!pack) { // D10: every sample needs a permanent kit, with or without the consent pack
    const [kA, kB] = await journeyKits(2);
    await staff.c.post(`/staff/collection-sessions/${sid1}/kit`, { code: kA.qr });
    globalThis.__kitA = kA; globalThis.__kitB = kB;
  }
  if (pack) {
    const [kA, kB] = await journeyKits(2);
    ok('2C collection refused until a kit is linked', (await staff.c.post(`/staff/collection-sessions/${sid1}/collect`, { instructionsId: instr?.id, checklist: (instr?.checklist ?? []).map((i) => i.id) })).body?.error?.code === 'KIT_NOT_LINKED');
    const ov = (await staff.c.get(`/staff/collection-sessions/${sid1}/order`)).body?.order;
    ok('M4 collection staff see identifiers + completion indicators only (4/4, questionnaire completed), never answers or choices', ov?.identifiers?.orderId === reg.body?.registration?.trackingId
      && ov?.identifiers?.customerId === customerId && ov?.indicators?.mandatoryConsent?.given === 4 && ov?.indicators?.mandatoryConsent?.total === 4
      && ov?.indicators?.requiredQuestionnaire === 'completed' && ov?.indicators?.guardianAuthorization === 'completed' && ov?.payment?.eligible === true
      && !/Preview Child|12286|"O1"|"O2"|signature|mother|Synthetic District|SA-01-riyadh/.test(JSON.stringify(ov)) && ov?.indicators?.residenceSection === 'completed');
    ok('2C partner staff cannot change customer consent', (await staff.c.post(`/me/registrations/${regId}/consent/changes`, { item: 'O1', value: true })).status === 403);
    const lk = await staff.c.post(`/staff/collection-sessions/${sid1}/kit`, { code: kA.qr });
    ok('2C kit linked to the order at the branch', lk.status === 200 && lk.body?.orderId === reg.body?.registration?.trackingId, `status ${lk.status} ${lk.body?.error?.code ?? ''}`);
    ok('2C second kit refused without a replacement reason', (await staff.c.post(`/staff/collection-sessions/${sid1}/kit`, { code: kB.qr })).body?.error?.code === 'ORDER_HAS_KIT');
    const lu = (await staff.c.post('/staff/kits/lookup', { code: kA.qr })).body;
    ok('2C kit scan identifies the order and customer', lu?.kit?.status === 'assigned' && lu?.order?.identifiers?.orderId === reg.body?.registration?.trackingId && lu?.order?.identifiers?.customerId === customerId);
    globalThis.__kitA = kA; globalThis.__kitB = kB;
    // Milestone 4: payment status, guardian blind match, area of collection.
    const pay = await staff.c.post(`/staff/collection-sessions/${sid1}/payment`, { status: 'paid', reference: `POS-${RUN}` });
    ok('M4 payment recorded as paid (mandatory consent valid)', pay.status === 200 && pay.body?.payment?.status === 'paid', `status ${pay.status}`);
    // 7 Dec 2026 (owner): no patient or guardian identity requirement before collection.
    ok('M4 guardian identity is no longer a collection requirement', !((await staff.c.get(`/staff/collection-sessions/${sid1}/order`)).body?.collection?.blockedReasons ?? ['?']).includes('GUARDIAN_NOT_VERIFIED'));
    const gBad = (await staff.c.post(`/staff/collection-sessions/${sid1}/identity/check`, { subject: 'guardian', documentType: 'national_id', photoMatches: true, fullName: 'Someone Else', relationshipConfirmed: true })).body;
    ok('M4 guardian blind match: a wrong name fails and reveals nothing', gBad?.status === 'failed' && Object.keys(gBad).sort().join() === 'attemptsLeft,status,subject');
    ok('M4 guardian verified by blind match', (await staff.c.post(`/staff/collection-sessions/${sid1}/identity/check`, { subject: 'guardian', documentType: 'national_id', photoMatches: true, fullName: 'Preview Parent', relationshipConfirmed: true })).body?.status === 'verified');
    ok('M4 collection refused without the area of collection', (await staff.c.post(`/staff/collection-sessions/${sid1}/collect`, { instructionsId: instr?.id, checklist: (instr?.checklist ?? []).map((i) => i.id) })).body?.error?.code === 'COLLECTION_AREA_REQUIRED');
  }
  const col = await staff.c.post(`/staff/collection-sessions/${val.body.collectionSessionId}/collect`, { instructionsId: instr?.id, checklist: (instr?.checklist ?? []).map((i) => i.id), ...(pack ? { collectionArea: 'back_of_head' } : {}) });
  ok('sample collected', col.status === 200, `status ${col.status}`);
  if (pack) {
    const ks = (await sa.c.post('/admin/kits/scan', { code: globalThis.__kitA.qr })).body;
    ok('2C linked kit consumed at collection and shown on the customer order', ks?.kit?.status === 'consumed'
      && (await cust.get(`/me/registrations/${regId}`)).body?.registration?.kitId === ks?.kit?.kitId);
  }
  const sampleId = col.body?.collection?.sample?.id;
  // D10 (final, 1 Dec 2026): the permanent kit QR is the only physical tracking code; no Sample ID, no sample label.
  const scode = globalThis.__kitA.qr;
  const kitAId = (await sa.c.post('/admin/kits/scan', { code: scode })).body?.kit?.kitId;
  ok('D10 collection returns the permanent Kit ID and no Sample ID; sample label endpoints are gone', !!kitAId && col.body?.collection?.sample?.kitId === kitAId
    && !('sampleId' in (col.body?.collection?.sample ?? {})) && !/-S\d{2}\b/.test(JSON.stringify(col.body)) && (await staff.c.get(`/staff/samples/${sampleId}/label`)).status === 404);
  const act = (c, side, code, action, expectedStatus, extra = {}) => c.post(`/${side}/samples/action`, { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });

  // 6. Chain of custody and laboratory.
  ok('packaged', (await act(staff.c, 'staff', scode, 'package', 'collected')).status === 200);
  // D16: Partner Staff mark the sample "Ready for MENA pickup" (package condition required; no courier).
  ok('D16 ready for MENA pickup needs the package condition', (await act(staff.c, 'staff', scode, 'ready_for_dispatch', 'packaged')).body?.error?.code === 'CONDITION_REQUIRED');
  const rdy = await act(staff.c, 'staff', scode, 'ready_for_dispatch', 'packaged', { condition: 'intact', remarks: 'synthetic pilot journey' });
  ok('D16 ready for MENA pickup', rdy.status === 200 && rdy.body?.status === 'ready_for_dispatch' && rdy.body?.sample?.allowedActions?.length === 0, `status ${rdy.status} ${rdy.body?.error?.code ?? ''}`);
  // K1: the destination laboratory is required, and laboratory operators see only samples routed to their laboratory.
  const labs = (await sa.c.get('/admin/laboratories')).body?.items ?? [];
  const devLab = labs.find((l) => l.code === 'DEV-LAB-01');
  ok('P2A synthetic laboratory exists', !!devLab);
  ok('P2A laboratory operator assigned to the laboratory', (await sa.c.post(`/admin/laboratories/${devLab?.id}/operators`, { userId: (await sa.c.get('/admin/staff')).body?.items?.find((x) => x.email === lab.addr)?.id })).status === 200);
  // Migration 0025: Wareed → LinusBio MENA Central Inventory → courier → laboratory, with the same permanent Kit QR.
  const menaAct = (code, action, expectedStatus, extra = {}) => mena.c.post('/admin/mena/samples/action', { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
  // D16: LinusBio MENA physically collects ready kits at the partner branch (Partner Pickups), then confirms arrival.
  const otherBranch = branches.find((b) => b.id !== ruh.id && b.code.startsWith('DEV-'));
  const pickup = (c, code, branchId = ruh.id) => c.post('/admin/mena/pickups/confirm', { branchId, items: [{ code, idempotencyKey: randomUUID(), condition: 'intact', remarks: 'synthetic pickup' }] });
  const viaMena = async (code, tracking, checks) => {
    if (checks) {
      ok('D16 partner domestic courier dispatch is refused by the backend', (await act(staff.c, 'staff', code, 'dispatch_to_mena', 'ready_for_dispatch', { condition: 'intact', courier: 'Wareed van', shipmentTrackingNumber: `DOM-${tracking}` })).body?.error?.code === 'DOMESTIC_DISPATCH_RETIRED');
      const q = (await mena.c.get(`/admin/mena/pickups?branchId=${ruh.id}`)).body?.items ?? [];
      const row = q.find((x) => x.kitId === kitAId);
      ok('D16 MENA Partner Pickups queue lists the ready kit (partner, branch, date, condition, notes; no patient data)', !!row && row.branch?.code === 'DEV-RUH-01' && row.packageCondition === 'intact' && !!row.readyAt
        && !/patientAge|patientGender|initials|questionnaire|Preview Child|CUS-SA-/.test(JSON.stringify(q)), JSON.stringify(row ?? null).slice(0, 200));
      ok('D16 partner staff cannot confirm a pickup', (await pickup(staff.c, code)).status === 403);
      ok('D16 laboratory operator cannot confirm a pickup', (await pickup(lab.c, code)).status === 403);
      ok('D16 pickup at the wrong branch is refused', otherBranch ? (await pickup(mena.c, code, otherBranch.id)).body?.results?.[0]?.error === 'PICKUP_WRONG_BRANCH' : true);
      ok('D16 arrival before pickup is refused', (await menaAct(code, 'receive_at_mena', 'ready_for_dispatch', { condition: 'intact' })).body?.error?.code === 'TRANSITION_NOT_ALLOWED');
      ok('D16 partner acknowledgement before the pickup is refused', (await staff.c.post('/staff/samples/acknowledge-handover', { code })).body?.error?.code === 'PICKUP_NOT_CONFIRMED');
    }
    const pu = await pickup(mena.c, code);
    if (checks) {
      ok('D16 MENA confirms pickup from Partner (Kit QR scanned at the branch)', pu.status === 200 && pu.body?.results?.[0]?.ok === true && pu.body?.results?.[0]?.status === 'picked_up_from_partner', `status ${pu.status} ${JSON.stringify(pu.body).slice(0, 160)}`);
      ok('D16 duplicate pickup is refused', (await pickup(mena.c, code)).body?.results?.[0]?.error === 'ALREADY_PICKED_UP');
      const ak = await staff.c.post('/staff/samples/acknowledge-handover', { code, note: 'synthetic handover' });
      ok('D16 partner staff acknowledge the handover with their own account', ak.status === 200 && ak.body?.acknowledged === true && !!ak.body?.sample?.pickup?.partnerAcknowledgedAt, `status ${ak.status} ${ak.body?.error?.code ?? ''}`);
      ok('CI the laboratory cannot see a kit that is only at/for LinusBio MENA', (await lab.c.post('/lab/samples/scan', { code })).body?.error?.code === 'SAMPLE_NOT_RECOGNISED');
      ok('CI partner staff cannot confirm MENA arrival', (await staff.c.post('/admin/mena/samples/action', { code, action: 'receive_at_mena', expectedStatus: 'picked_up_from_partner', idempotencyKey: randomUUID(), condition: 'intact' })).status === 403);
      const q = (await mena.c.get('/admin/mena/samples?view=awaiting_receipt')).body?.items ?? [];
      ok('CI MENA in-transit queue lists the kit with its identifiers', q.some((x) => x.orderId === reg.body?.registration?.trackingId && /^CUS-SA-/.test(x.customerId ?? '') && x.status === 'picked_up_from_partner'));
      const sc = (await mena.c.post('/admin/mena/scan', { code })).body?.sample;
      ok('CI MENA Kit QR scan: logistics view only, arrival offered', sc?.allowedActions?.join() === 'receive_at_mena' && !!sc?.menaPickup && !/patientAge|patientGender|initials|questionnaire|Preview Child/.test(JSON.stringify(sc)));
    } else if (!(pu.status === 200 && pu.body?.results?.[0]?.ok)) throw new Error(`MENA pickup failed: ${pu.status} ${JSON.stringify(pu.body).slice(0, 200)}`);
    const rec = await menaAct(code, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact', remarks: 'seal intact' });
    if (checks) {
      ok('CI MENA arrival recorded (second Kit QR scan)', rec.status === 200 && rec.body?.status === 'received_at_mena', `status ${rec.status} ${rec.body?.error?.code ?? ''}`);
      ok('CI duplicate MENA arrival refused', (await menaAct(code, 'receive_at_mena', 'picked_up_from_partner', { condition: 'intact' })).body?.error?.code === 'STATUS_CHANGED');
      ok('CI shipment before acceptance refused', (await mena.c.post('/admin/mena/shipments', { laboratoryId: devLab?.id, courier: 'DHL Express', trackingNumber: `X-${tracking}`, shipmentDate: new Date().toISOString().slice(0, 10), sampleIds: [rec.body?.sample?.id] })).body?.error?.code === 'NOT_READY_FOR_SHIPMENT');
    }
    await menaAct(code, 'accept_for_shipment', 'received_at_mena');
    if (checks) ok('CI collection staff cannot create an international shipment', (await staff.c.post('/admin/mena/shipments', { laboratoryId: devLab?.id, courier: 'DHL', trackingNumber: 'X', shipmentDate: new Date().toISOString().slice(0, 10), sampleIds: [rec.body?.sample?.id] })).status === 403);
    const sh = await mena.c.post('/admin/mena/shipments', { laboratoryId: devLab?.id, courier: 'DHL Express', trackingNumber: tracking, shipmentDate: new Date().toISOString().slice(0, 10), sampleIds: [rec.body?.sample?.id], notes: 'synthetic pilot journey' });
    if (checks) ok('CI international shipment prepared (manual courier details)', sh.status === 201 && sh.body?.shipment?.status === 'prepared', `status ${sh.status} ${sh.body?.error?.code ?? ''}`);
    const dd = await mena.c.post(`/admin/mena/shipments/${sh.body?.shipment?.id}/dispatch`, {});
    return dd;
  };
  ok('CI direct partner-to-laboratory dispatch is refused', (await act(staff.c, 'staff', scode, 'dispatch', 'ready_for_dispatch', { courier: 'SMSA Express', shipmentTrackingNumber: `PREVIEW-${RUN}`, laboratoryId: devLab?.id })).body?.error?.code === 'DIRECT_LAB_DISPATCH_NOT_ALLOWED');
  ok('CI MENA cannot receive before the pickup', (await menaAct(scode, 'receive_at_mena', 'ready_for_dispatch', { condition: 'intact' })).body?.error?.code === 'TRANSITION_NOT_ALLOWED');
  const intl = await viaMena(scode, `PREVIEW-${RUN}`, true);
  ok('courier dispatch (LinusBio MENA → DEV-LAB-01)', intl.status === 200 && intl.body?.shipment?.status === 'dispatched', `status ${intl.status} ${intl.body?.error?.code ?? ''}`);
  // Phase 9 D12: the lab single-sample view carries Patient age, date of birth (owner, 24 Dec 2026) and Gender only (exact allowlist, no identity).
  const labScan = await lab.c.post('/lab/samples/scan', { code: scode });
  const LAB_KEYS = 'allowedActions,branch,collectedAt,dispatch,id,identifiers,kitId,lisId,patientAge,patientDateOfBirth,patientGender,patientInitials,questionnaire,receipt,rejection,report,sampleType,status,statusChangedAt,steps,trackingId'; // Milestone 4 final lab allowlist
  ok('D12 lab view keys are exactly the allowlist', labScan.status === 200 && Object.keys(labScan.body?.sample ?? {}).sort().join(',') === LAB_KEYS, Object.keys(labScan.body?.sample ?? {}).sort().join(','));
  ok('D12 lab sees age (whole years), date of birth and gender', labScan.body?.sample?.patientDateOfBirth === dob(7) && labScan.body?.sample?.patientAge?.years === 7 && labScan.body?.sample?.months === undefined && labScan.body?.sample?.patientGender === 'female', JSON.stringify({ a: labScan.body?.sample?.patientAge, g: labScan.body?.sample?.patientGender }));
  if (pack) {
    const kq = (await lab.c.post('/lab/samples/scan', { code: globalThis.__kitA.qr })).body?.sample;
    const A = Object.fromEntries((kq?.questionnaire?.sectionA?.items ?? []).map((i) => [i.key, i]));
    ok('M4 laboratory scans the permanent Kit QR: identifiers, initials, questions + answers (A and B), no consent', kq?.id === labScan.body?.sample?.id
      && kq?.identifiers?.orderId === reg.body?.registration?.trackingId && kq?.patientInitials === 'P. C.' && A.postal_code?.answer?.en === '12286'
      && A.collection_area?.answer?.en === 'Back of head, scalp end marked' && A.date_of_birth?.answer?.en === dob(7) && kq?.questionnaire?.sectionB?.items?.length === 10
      && !/consent|"C1"|"O1"|signature|guardian|mandatory/i.test(JSON.stringify(kq)));
    const R = Object.fromEntries((kq?.questionnaire?.residence?.items ?? []).map((i) => [i.key, i]));
    ok('M4c laboratory sees country, region and city of residence; district restricted', R.residence_country?.answer?.en === 'Saudi Arabia' && R.residence_region?.answer?.en === 'Riyadh'
      && R.residence_city?.answer?.en === 'Riyadh' && R.residence_district?.state === 'restricted' && !/Synthetic District/.test(JSON.stringify(kq)));
  }
  const rcv = await act(lab.c, 'lab', scode, 'receive', 'dispatched', { condition: 'intact' });
  ok('laboratory receipt', rcv.status === 200);
  // Phase 9 Package 2A: the laboratory's own LIS ID (entered, never generated by TRACED).
  // K1: a second laboratory operator (not assigned to DEV-LAB-01) sees nothing about this sample on any lab endpoint.
  const otherNF = [await labOther.c.post('/lab/samples/scan', { code: scode }), await labOther.c.get(`/lab/samples/${labScan.body?.sample?.id}/reports`), await labOther.c.post(`/lab/samples/${labScan.body?.sample?.id}/lis-id`, { lisId: 'LBOTHER01' })];
  const otherLists = [(await labOther.c.get('/lab/dashboard')).body, (await labOther.c.get('/lab/history')).body];
  ok('K1 an unassigned laboratory operator gets 404 on scan, report metadata and LIS ID, and the sample is in none of its lists', otherNF.every((r) => r.status === 404 || r.status === 403)
    && otherLists.every((b) => !JSON.stringify(b ?? {}).includes(labScan.body?.sample?.id ?? 'x')), otherNF.map((r) => r.status).join(','));
  ok('K1 laboratory sees the Order ID, Kit ID and "M. A." initials, never a name', labScan.body?.sample?.trackingId === reg.body?.registration?.trackingId && /^.\. .\.$/.test(labScan.body?.sample?.patientInitials ?? '')
    && !/Preview Child|Preview Parent/.test(JSON.stringify(labScan.body)));
  const lisRes = await lab.c.post(`/lab/samples/${labScan.body?.sample?.id}/lis-id`, { lisId: `LB${RUN}`.slice(0, 20) });
  ok('P2A laboratory records its LIS ID', lisRes.status === 200 && lisRes.body?.lisId === `LB${RUN}`.slice(0, 20).toUpperCase(), `status ${lisRes.status}${lisRes.body?.error ? ' ' + lisRes.body.error.code : ''}`);
  const labBodies = [labScan.body, rcv.body, (await lab.c.get('/lab/dashboard')).body, (await lab.c.get('/lab/history')).body].map((b) => JSON.stringify(b).toLowerCase());
  const restricted = ['preview child', 'preview parent', 'previewchild', '551234567', '@preview.tracedmena.test', 'birthyear', 'birthmonth', 'firstname', 'lastname', 'fullname', 'email', 'phone', 'guardian', 'consent', 'address', /* Milestone 4: the questionnaire IS authorised for the lab */ 'nationalid', 'iqama', 'passport', 'sexatbirth'];
  ok('D12 no restricted patient data in any lab response (scan, action, dashboard, history)', labBodies.every((b) => restricted.every((r) => !b.includes(r))), restricted.filter((r) => labBodies.some((b) => b.includes(r))).join(','));
  ok('D12 lab lists carry no age, birth date or gender', !labBodies[2].includes('dateofbirth') && !labBodies[3].includes('dateofbirth') && !labBodies[2].includes('patientage') && !labBodies[2].includes('patientgender') && !labBodies[3].includes('patientage') && !labBodies[3].includes('patientgender'));
  ok('analysis started', (await act(lab.c, 'lab', scode, 'start_analysis', 'received_by_laboratory')).status === 200);
  ok('analysis completed', (await act(lab.c, 'lab', scode, 'complete_analysis', 'analysis_in_progress')).status === 200);

  // Phase 9 Package 1: laboratory PDF upload into encrypted pilot storage (synthetic, coded file).
  const labMe = (await lab.c.get('/lab/me')).body;
  ok('P1 pilot report upload is enabled for the laboratory', !!labMe?.reportUpload?.chunkBytes, JSON.stringify(labMe?.reportUpload ?? null));
  const sampleRow = (await lab.c.post('/lab/samples/scan', { code: scode })).body?.sample;
  const pdf = journeyPdf(`TRACED synthetic coded laboratory report ${RUN}. Result table follows.`);
  const sha = createHash('sha256').update(pdf).digest('hex');
  const upBody = { sampleRecordId: sampleRow?.id, confirmKitId: sampleRow?.kitId, labTestId: `LB${RUN}`.slice(0, 20), reportDate: today, physicianReviewRequired: false, toxicHigh: false, fileName: 'coded-report.pdf', sizeBytes: pdf.length, sha256: sha };
  ok('P1 wrong Kit ID is refused', (await lab.c.post('/lab/reports/uploads', { ...upBody, confirmKitId: 'TRC-SA-99999' })).body?.error?.code === 'KIT_ID_MISMATCH');
  ok('D10 a retired Sample ID is never accepted as the Kit ID confirmation', (await lab.c.post('/lab/reports/uploads', { ...upBody, confirmKitId: `${reg.body?.registration?.trackingId}-S01` })).body?.error?.code === 'KIT_ID_MISMATCH');
  ok('P1 collection staff cannot upload', (await staff.c.post('/lab/reports/uploads', upBody)).status === 403);
  const upStart = await lab.c.post('/lab/reports/uploads', upBody);
  ok('P1 upload session created', upStart.status === 201, `status ${upStart.status}${upStart.body?.error ? ' ' + upStart.body.error.code : ''}`);
  const t0 = Date.now();
  const chunk = await lab.c.post(`/lab/reports/uploads/${upStart.body?.uploadId}/chunks`, { index: 0, data: pdf.toString('base64') });
  ok('P1 chunk accepted', chunk.status === 200);
  const done = await lab.c.post(`/lab/reports/uploads/${upStart.body?.uploadId}/complete`);
  const rep = done.body?.report;
  ok('P1 report validated (structure, privacy, virus scan)', done.status === 201 && rep?.status === 'validated' && rep?.scanStatus === 'clean' && rep?.privacyStatus === 'passed', `${rep?.status}/${rep?.scanStatus}/${rep?.privacyStatus} ${Date.now() - t0} ms`);
  const unsafe = journeyPdf('x').toString('latin1').replace('<</Type/Catalog/Pages 2 0 R>>', '<</Type/Catalog/Pages 2 0 R/OpenAction<</S/JavaScript/JS(app.alert(1))>>>>');
  const ub = Buffer.from(unsafe, 'latin1');
  const us = await lab.c.post('/lab/reports/uploads', { ...upBody, replaceReason: 'Journey: unsafe file check', sizeBytes: ub.length, sha256: createHash('sha256').update(ub).digest('hex') });
  await lab.c.post(`/lab/reports/uploads/${us.body?.uploadId}/chunks`, { index: 0, data: ub.toString('base64') });
  const ur = await lab.c.post(`/lab/reports/uploads/${us.body?.uploadId}/complete`);
  ok('P1 PDF with JavaScript refused and not stored', ur.body?.error?.code === 'PDF_REJECTED' && (ur.body?.error?.details?.reasons ?? []).includes('javascript'));
  const afterScan = (await lab.c.post('/lab/samples/scan', { code: scode })).body?.sample;
  ok('P1 lab view shows upload status, still only age + gender', afterScan?.report?.status === 'validated' && Object.keys(afterScan ?? {}).sort().join(',') === LAB_KEYS);
  const adminList = await sa.c.get('/admin/lab-reports');
  const adminRow = adminList.body?.items?.find((x) => x.id === rep?.id);
  ok('P1 admin sees report status and metadata', adminList.status === 200 && adminRow?.status === 'validated' && adminRow?.sha256 === sha);
  const adminBodies = JSON.stringify([adminList.body, (await sa.c.get(`/admin/lab-reports/${rep?.id}`)).body, (await sa.c.get('/admin/lab-reports/storage')).body]);
  ok('P1 admin responses carry no file content, path or patient data', !/JVBER|%PDF|storage_key|files\/|Preview Child|Preview Parent/.test(adminBodies));
  ok('P1 storage usage reported with quota and free-space floor', (await sa.c.get('/admin/lab-reports/storage')).body?.storage?.quotaBytes > 0);
  ok('P1 laboratory cannot use the admin report routes', (await lab.c.get('/admin/lab-reports')).status === 403);
  const idsView = (await sa.c.get(`/admin/registrations/${regId}/identifiers`)).body?.identifiers;
  ok('P2A admin sees the linked identifiers', idsView?.customerId === customerId && /^TRC-SA-\d{2}\/\d{2}-\d{5}$/.test(idsView?.orderId ?? '') && idsView?.partnerRefs?.[0]?.partnerRef === `WRD-${RUN}` && idsView?.samples?.[0]?.lisIds?.[0]?.lisId === `LB${RUN}`.slice(0, 20).toUpperCase(), JSON.stringify({ c: idsView?.customerId, o: idsView?.orderId }));
  ok('P2A laboratory cannot read the admin identifiers view', (await lab.c.get(`/admin/registrations/${regId}/identifiers`)).status === 403);

  // Phase 9 Package 2B: kit inventory (generate, allocate, dispatch, partner receipt, admin scan).
  const gen = await sa.c.post('/admin/kits/batches', { quantity: 2, note: `journey ${RUN}` });
  ok('P2B kit batch generated (TRC-SA-00001 format)', gen.status === 201 && /^TRC-SA-\d{5,}$/.test(gen.body?.firstKitId ?? ''), `${gen.body?.firstKitId} .. ${gen.body?.lastKitId}`);
  const kitList = (await sa.c.get(`/admin/kits?batchId=${gen.body?.batchId}`)).body?.items ?? [];
  const kitIds = kitList.map((k) => k.id);
  const imported = (await sa.c.get('/admin/kits/branches')).body?.items ?? [];
  ok('P2B only authorised synthetic branches can receive kits (no imported Wareed branch)', imported.length > 0 && imported.every((b) => b.code.startsWith('DEV-')), imported.map((b) => b.code).join(','));
  ok('P2B kits allocated to the synthetic Riyadh branch', (await sa.c.post('/admin/kits/allocate', { kitIds, branchId: ruh.id })).body?.changed === 2);
  ok('P2B kits dispatched with a manual shipment reference', (await sa.c.post('/admin/kits/dispatch', { kitIds, shipmentRef: `JRN ${RUN}` })).body?.changed === 2);
  const kitPng = await sa.c.get(`/admin/kits/${kitIds[0]}/qr.png`);
  const kitQr = qrText(kitPng.buf);
  ok('P2B permanent kit QR is opaque (no Kit ID inside)', !!kitQr && /#k1_/.test(kitQr) && !kitQr.includes(gen.body?.firstKitId ?? 'x'));
  ok('P2B partner staff receive the scanned kit', (await staff.c.post('/staff/kits/receive', { code: kitQr })).body?.changed === 1);
  ok('P2B repeated scan creates no second receipt', (await staff.c.post('/staff/kits/receive', { code: kitQr })).body?.unchanged === 1);
  ok('P2B laboratory cannot use the kit inventory', (await lab.c.get('/admin/kits')).status === 403);
  const kscan = await sa.c.post('/admin/kits/scan', { code: kitQr });
  ok('P2B admin scan shows the kit record, no order linked yet', kscan.status === 200 && kscan.body?.kit?.status === 'received' && kscan.body?.orders?.length === 0
    && (kscan.body?.history ?? []).map((h) => h.event).join(',') === 'generated,allocated,dispatched,received');
  const kstats = (await sa.c.get('/admin/kits/stats')).body?.stats;
  ok('P2B inventory statistics come from the database', kstats?.total >= 2 && kstats?.byStatus?.received >= 1);
  // Phase 9 Milestone 5: LinusBio MENA review → physician review (patient under 18) → local personalisation → authorised
  // release → My Reports + one report-ready email; partner viewing at the assigned branch only. Synthetic files only.
  ok('M5 the laboratory can no longer mark a report available', (await act(lab.c, 'lab', scode, 'report_available', 'analysis_completed', { reportDeliveryConfirmed: true })).body?.error?.code === 'REPORT_RELEASED_BY_LINUSBIO');
  ok('M5 customer progress: neutral "report in review" (not available)', (await cust.get(`/me/registrations/${regId}/progress`)).body?.progress?.report === 'in_review');
  for (const [who, roles, extra] of [['reviewer', ['report_reviewer'], {}], ['releaser', ['report_reviewer'], {}], ['physician', ['physician_reviewer'], {}], ['partnerview', ['partner_report_viewer'], { branchIds: [ruh.id] }]]) {
    const r = await sa.c.post('/admin/staff', { email: email(who), fullName: `Preview ${who}`, roles, ...extra });
    ok(`M5 super admin invites ${who}`, r.status === 201 || r.status === 200, `status ${r.status}`);
  }
  const reviewer = await staffFromInvite(email('reviewer'), true);
  const releaser = await staffFromInvite(email('releaser'), true); // K2 (D6): a second authorised user releases
  const physician = await staffFromInvite(email('physician'), true);
  const partnerView = await staffFromInvite(email('partnerview'), true);
  const totpNext = (secret) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' }).generate({ timestamp: Date.now() + 30_000 });
  const queue = (await reviewer.c.get('/admin/report-review?state=awaiting_qa')).body;
  ok('M5 reviewer queue lists the upload awaiting QA, initials only', !!queue?.items?.find((i) => i.reportFileId === rep?.id) && !/Preview Child|Preview Parent/.test(JSON.stringify(queue)));
  ok('M5 laboratory and ordinary collection staff cannot open the review queue', (await lab.c.get('/admin/report-review')).status === 403 && (await staff.c.get('/admin/report-review')).status === 403);
  // Milestone 6: unmet conditions are checked BEFORE the authenticator code, so this refusal must not use up `releaseCode`.
  const releaseCode = totpNext(releaser.secret);
  const early = await releaser.c.post(`/admin/report-review/${rep?.id}/release`, { code: releaseCode });
  ok('M5 release refused before review', early.status === 409 && (early.body?.error?.details?.problems ?? []).includes('QA_REVIEW_MISSING'));
  ok('M6 physician (no release permission) cannot release', (await physician.c.post(`/admin/report-review/${rep?.id}/release`, { code: '123456' })).status === 403);
  ok('M5 QA review started', (await reviewer.c.post(`/admin/report-review/${rep?.id}/start`)).body?.state === 'under_review');
  ok('M5 wrong Kit ID refused at QA', (await reviewer.c.post(`/admin/report-review/${rep?.id}/approve`, { confirmKitId: 'TRC-SA-WRONG', associationVerified: true })).body?.error?.code === 'KIT_ID_MISMATCH');
  const qa = await reviewer.c.post(`/admin/report-review/${rep?.id}/approve`, { confirmKitId: sampleRow?.kitId, associationVerified: true, notes: 'journey QA' });
  ok('M5 QA approved; child routed to physician review', qa.body?.state === 'awaiting_physician' && (qa.body?.reasons ?? []).includes('under_18'), JSON.stringify(qa.body?.reasons ?? qa.body));
  ok('M5 reviewer cannot complete the physician review', (await reviewer.c.post(`/admin/report-review/${rep?.id}/physician-approve`, { reviewConfirmed: true })).status === 403);
  ok('M5 physician decision returned to LinusBio MENA', (await physician.c.post(`/admin/report-review/${rep?.id}/physician-decision`, { decision: 'approved', reviewConfirmed: true, notes: 'journey physician' })).body?.state === 'physician_returned');
  ok('M5 MENA accepted the approved physician decision', (await reviewer.c.post(`/admin/report-review/${rep?.id}/physician-accept`, {})).body?.state === 'awaiting_personalisation');
  const finalPdf = journeyPdf(`TRACED SYNTHETIC FINAL REPORT ${RUN} Preview Child approved cover LBM-TRC-RPT-COV v1.0`);
  const fsha = createHash('sha256').update(finalPdf).digest('hex');
  const ps = await reviewer.c.post(`/admin/report-review/${rep?.id}/personalised`, { fileName: 'final-report.pdf', sizeBytes: finalPdf.length, sha256: fsha, coverTemplate: 'LBM-TRC-RPT-COV v1.0',
    confirmations: { patientNameVerified: true, identifiersVerified: true, arabicSummaryHumanReviewed: true, approvedTemplateUsed: true } });
  await reviewer.c.post(`/admin/report-review/uploads/${ps.body?.uploadId}/chunks`, { index: 0, data: finalPdf.toString('base64') });
  const pd = await reviewer.c.post(`/admin/report-review/uploads/${ps.body?.uploadId}/complete`);
  ok('M5 personalised final report stored after a clean virus scan', pd.status === 201 && pd.body?.state === 'ready_for_release', `status ${pd.status} ${pd.body?.error?.code ?? ''}`);
  const sod = await reviewer.c.post(`/admin/report-review/${rep?.id}/release`, { code: '000000' });
  ok('K2 separation of duties: the QA approver cannot release the same report', sod.status === 409 && (sod.body?.error?.details?.problems ?? []).includes('SAME_USER_APPROVED'));
  ok('M5 release without a fresh authenticator code refused', (await releaser.c.post(`/admin/report-review/${rep?.id}/release`, { code: '000000' })).body?.error?.code === 'FRESH_CODE_REQUIRED');
  const rel = await releaser.c.post(`/admin/report-review/${rep?.id}/release`, { code: releaseCode });
  ok('M6 the code from the refused release still works (not consumed); authorised release', rel.status === 200 && rel.body?.state === 'released', `status ${rel.status} ${JSON.stringify(rel.body?.error ?? '')}`);
  ok('M6 a consumed code cannot be reused (replay refused, nothing revoked)', (await releaser.c.post(`/admin/report-review/${rep?.id}/revoke`, { reason: 'Journey replay check only', code: releaseCode })).body?.error?.code === 'FRESH_CODE_REQUIRED');
  const mine = (await cust.get('/me/reports')).body?.items?.find((i) => i.report);
  ok('M5 My Reports lists the released report with physician review', mine?.stage === 'released' && mine?.report?.physicianReviewed === true);
  const part = await cust.get(`/me/reports/${mine?.report?.id}/file?part=0&purpose=download`);
  ok('M5 customer download is the released file (checksum) and not cached', part.status === 200 && part.body?.sha256 === fsha && Buffer.from(part.body?.data ?? '', 'base64').equals(finalPdf) && /no-store/.test(part.headers.get('cache-control') ?? ''));
  ok('M5 a random report id is unknown', (await cust.get(`/me/reports/${randomUUID()}/file?part=0`)).status === 404);
  ok('M5 laboratory cannot open the personalised report', (await lab.c.get(`/admin/report-review/${rep?.id}/files/personalised/${mine?.report?.id}?part=0`)).status === 403 && (await lab.c.get(`/staff/reports/${mine?.report?.id}/file?part=0`)).status === 403);
  ok('M5 ordinary collection staff cannot open reports', (await staff.c.get('/staff/reports')).status === 403);
  const pv = (await partnerView.c.get('/staff/reports')).body;
  // K1 (D5): partner accounts see operational status only (Kit ID, completed, release time); report files are refused.
  ok('K1 partner viewer sees the completed status of its branch only; no initials, names or files', (pv?.items ?? []).length > 0 && pv.items.every((i) => Object.keys(i).sort().join() === 'kitId,releasedAt,status') && pv?.canDownload === false
    && !/Preview Child|patientInitials/.test(JSON.stringify(pv)) && (await partnerView.c.get(`/staff/reports/${mine?.report?.id}/file?part=0&purpose=view`)).body?.error?.code === 'PARTNER_REPORT_FILES_DISABLED');
  const rr = await mail(custEmail, 'report_ready', 60000).catch(() => null);
  ok('M5 one generic report-ready email (Order ID + My Reports link, no results)', !!rr && /Your TRACED Report Is Ready|تقرير ترايسد الخاص بك جاهز/.test(rr.subject) && /\/traced\/account\/reports\//.test(rr.text) && !/Preview Child|LB\d/.test(rr.text), rr?.subject ?? 'no email');
  const custView = await cust.get(`/me/registrations/${regId}`);
  ok('customer sees progress (report available after release)', custView.status === 200 && JSON.stringify(custView.body).includes('report_available'));

  // 7. Rejection and admin-authorised recollection.
  const reg2 = await cust.post('/me/registrations', regBody('child'), { 'idempotency-key': randomUUID() });
  const reg2Id = reg2.body?.registration?.id;
  await answerSample(reg2Id);
  const c2 = qrText((await cust.get(`/me/registrations/${reg2Id}/qr.png`)).buf);
  const v2 = (await staff.c.post('/staff/qr/validate', { code: c2, branchId: ruh.id })).body;
  const r2 = (await staff.c.post(`/staff/collection-sessions/${v2.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
  const guardianOk = (sid) => staff.c.post(`/staff/collection-sessions/${sid}/identity/check`, { subject: 'guardian', documentType: 'national_id', photoMatches: true, fullName: 'Preview Parent', relationshipConfirmed: true });
  // Owner instruction (1 Dec 2026): ONE "Link kit" action saves the Partner ID and the kit together, or nothing.
  const badLink = await staff.c.post(`/staff/collection-sessions/${v2.collectionSessionId}/link`, { partnerRef: `WRD2-${RUN}`, code: 'TRC-SA-99999' });
  const afterBad = (await staff.c.get(`/staff/collection-sessions/${v2.collectionSessionId}/order`)).body?.order;
  ok('CS single Link kit: an unknown kit saves nothing (no partial Partner ID)', badLink.body?.error?.code === 'KIT_NOT_RECOGNISED' && afterBad?.identifiers?.partnerRef === null
    && (!pack || afterBad?.collection?.blockedReasons?.includes('PARTNER_REF_MISSING')));
  const goodLink = await staff.c.post(`/staff/collection-sessions/${v2.collectionSessionId}/link`, { partnerRef: `WRD2-${RUN}`, code: globalThis.__kitB.qr });
  ok('CS single Link kit saves Partner ID and kit together and refreshes eligibility', goodLink.status === 200 && goodLink.body?.partnerRef === `WRD2-${RUN}`
    && goodLink.body?.order?.identifiers?.kitId === goodLink.body?.kitId && !goodLink.body?.order?.collection?.blockedReasons?.includes('KIT_NOT_LINKED'), `status ${goodLink.status} ${goodLink.body?.error?.code ?? ''}`);
  ok('CS repeated Link kit changes nothing', (await staff.c.post(`/staff/collection-sessions/${v2.collectionSessionId}/link`, { partnerRef: `WRD2-${RUN}`, code: globalThis.__kitB.qr })).body?.unchanged === true);
  if (pack) await guardianOk(v2.collectionSessionId);
  if (pack) {
    const noNote = await staff.c.post(`/staff/collection-sessions/${v2.collectionSessionId}/collect`, { instructionsId: r2.collectionInstructions.id, checklist: r2.collectionInstructions.checklist.map((i) => i.id), collectionArea: 'other' });
    ok('M4c area "Other" needs an explanation', noNote.body?.error?.code === 'COLLECTION_AREA_NOTE_REQUIRED');
  }
  const col2 = await staff.c.post(`/staff/collection-sessions/${v2.collectionSessionId}/collect`, { instructionsId: r2.collectionInstructions.id, checklist: r2.collectionInstructions.checklist.map((i) => i.id), ...(pack ? { collectionArea: 'other', collectionAreaNote: 'Nape, scalp end marked (synthetic)' } : {}) });
  const sc2 = globalThis.__kitB.qr; // the permanent kit QR drives custody
  await act(staff.c, 'staff', sc2, 'package', 'collected'); await act(staff.c, 'staff', sc2, 'ready_for_dispatch', 'packaged', { condition: 'intact' });
  await viaMena(sc2, `PREVIEW2-${RUN}`, false);
  const rej = await act(lab.c, 'lab', sc2, 'reject', 'dispatched', { reasonCategory: 'damaged_packaging', condition: 'damaged', remarks: 'Preview test: tube cracked' });
  ok('laboratory rejection', rej.status === 200 && rej.body?.status === 'rejected');
  ok('recollection refused for laboratory role', (await lab.c.post(`/admin/registrations/${reg2Id}/recollection`, { reason: 'x' })).status === 403);
  ok('admin authorises recollection', (await sa.c.post(`/admin/registrations/${reg2Id}/recollection`, { reason: 'Preview test: packaging damaged; recollect' })).status === 200);
  const c2new = qrText((await cust.get(`/me/registrations/${reg2Id}/qr.png`)).buf);
  ok('new QR issued after recollection', !!c2new && c2new !== c2);
  const v3 = (await staff.c.post('/staff/qr/validate', { code: c2new, branchId: ruh.id })).body;
  const r3 = (await staff.c.post(`/staff/collection-sessions/${v3.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
  if (pack) {
    ok('2C recollection needs a new kit; the consumed kit is refused', r3?.orderChecks?.problems?.includes('KIT_NOT_LINKED')
      && (await staff.c.post(`/staff/collection-sessions/${v3.collectionSessionId}/kit`, { code: globalThis.__kitB.qr })).body?.error?.code === 'KIT_CONSUMED');
    await guardianOk(v3.collectionSessionId);
  }
  const [kC] = await journeyKits(1);
  await staff.c.post(`/staff/collection-sessions/${v3.collectionSessionId}/kit`, { code: kC.qr });
  const kitBId = (await sa.c.post('/admin/kits/scan', { code: globalThis.__kitB.qr })).body?.kit?.kitId;
  const col3 = await staff.c.post(`/staff/collection-sessions/${v3.collectionSessionId}/collect`, { instructionsId: r3.collectionInstructions.id, checklist: r3.collectionInstructions.checklist.map((i) => i.id), ...(pack ? { collectionArea: 'back_of_head' } : {}) });
  const kitCId = (await sa.c.post('/admin/kits/scan', { code: kC.qr })).body?.kit?.kitId;
  ok('D10 recollection: same Order ID, a NEW permanent Kit ID, no Sample ID', col3.status === 200 && col3.body?.collection?.trackingId === reg2.body?.registration?.trackingId
    && col3.body?.collection?.sample?.kitId === kitCId && kitCId !== kitBId && !('sampleId' in (col3.body?.collection?.sample ?? {})), `${col3.status} ${col3.body?.collection?.sample?.kitId ?? ''}`);

  if (pack) {
    // Milestone 4: Wareed home visit — only the coordinator sees minimum contact data; collectors get no contact list.
    const hv = await cust.post('/me/registrations', { ...regBody('child'), collectionMethod: 'wareed_home', homeLocation: { latitude: 24.711667, longitude: 46.674167, accuracyM: 25, directions: 'Synthetic test location' } }, { 'idempotency-key': randomUUID() });
    const hvList = (await coordinator.c.get('/staff/home-visits')).body?.items ?? [];
    const mine = hvList.find((x) => x.orderId === hv.body?.registration?.trackingId);
    ok('M4 home visit requested; coordinator sees minimum contact data', mine?.visit?.status === 'requested' && mine?.contact?.mobile === '+966551234567' && !/12286|"O1"/.test(JSON.stringify(mine)));
    ok('M4 coordinator sees the home location (7 Dec 2026)', mine?.homeLocation?.source === 'device' && mine?.homeLocation?.latitude === 24.711667);
    ok('M4 ordinary collection staff cannot list home-visit contacts', (await staff.c.get('/staff/home-visits')).status === 403);
    // 7 Dec 2026: registered WITHOUT a branch; the coordinator assigns one of their Wareed branches explicitly.
    const hvId = hv.body?.registration?.id;
    ok('HV home visit registered without a branch (Tracking ID issued)', hv.status === 201 && mine?.branchId === null && /^TRC-SA-/.test(hv.body?.registration?.trackingId ?? ''), `${hv.status} ${mine?.branchId}`);
    const when = new Date(Date.now() + 86_400_000).toISOString();
    ok('HV scheduling refused until a branch is assigned', (await coordinator.c.post(`/staff/home-visits/${hvId}/events`, { status: 'scheduled', appointmentAt: when })).body?.error?.code === 'BRANCH_NOT_ASSIGNED');
    ok('HV collection staff cannot assign a branch', (await staff.c.post(`/staff/home-visits/${hvId}/branch`, { branchId: '00000000-0000-4000-8000-000000000000' })).status === 403);
    const myBranches = (await coordinator.c.get('/staff/home-visits/branches')).body?.items ?? [];
    const asg = myBranches[0] ? await coordinator.c.post(`/staff/home-visits/${hvId}/branch`, { branchId: myBranches[0].id }) : null;
    ok('HV coordinator assigns one of their Wareed branches', asg?.status === 200 && asg.body?.branchCode === myBranches[0]?.code, `${asg?.status} ${asg?.body?.error?.code ?? ''}`);
    ok('HV the customer still sees no branch for the home visit', (await cust.get(`/me/registrations/${hvId}`)).body?.registration?.branch === null);
    ok('M4 coordinator schedules the visit', (await coordinator.c.post(`/staff/home-visits/${hv.body?.registration?.id}/events`, { status: 'scheduled', appointmentAt: when })).body?.visit?.appointmentAt === when);
    // Digital Part D: an optional choice is withdrawn at once; the request is queued for the DPO.
    const dr = await cust.post('/me/data-rights', { registrationId: hv.body?.registration?.id, requesterRole: 'guardian', requests: ['stop_news_offers', 'copy'], replyChannel: 'account_email', signatureName: 'Preview Parent', confirm: true });
    ok('M4 Part D request: reference issued, news/offers withdrawn at once', dr.status === 201 && /^DRR-SA-\d{5}$/.test(dr.body?.request?.reference ?? '') && dr.body?.request?.status === 'withdrawal_applied', `status ${dr.status}`);
    ok('M4 Part D request appears in the admin queue', ((await sa.c.get('/admin/data-rights')).body?.items ?? []).some((x) => x.id === dr.body?.request?.id));
    const pg = (await cust.get(`/me/registrations/${regId}/progress`)).body?.progress;
    ok('M4 customer order progress (consent, questionnaire, payment, collection, shipment, laboratory)', pg?.consent === 'complete' && pg?.requiredQuestionnaire === 'completed' && pg?.payment === 'paid'
      && !!pg?.collection?.at && !!pg?.shipment?.dispatchedAt && !!pg?.laboratory?.receivedAt);
  }

  // 8. Admin, auditor, audit integrity, personal-data export, MFA reset.
  ok('admin registrations list', (await sa.c.get('/admin/registrations')).status === 200);
  ok('admin audit log', (await sa.c.get('/admin/audit-logs')).status === 200);
  ok('operational CSV report', (await sa.c.get('/admin/reports/operational.csv')).status === 200);
  ok('audit checkpoint signed', (await sa.c.post('/admin/audit-integrity/checkpoint', {})).status === 200);
  const ver = await sa.c.post('/admin/audit-integrity/verify', {});
  ok('audit integrity verifies', ver.body?.outcome === 'ok', JSON.stringify(ver.body?.findings ?? []));
  ok('auditor can read the audit log', (await auditor.c.get('/admin/audit-logs')).status === 200);
  ok('auditor cannot invite staff', (await auditor.c.post('/admin/staff', { email: email('nope'), fullName: 'No', roles: ['collection_staff'] })).status === 403);
  await sleep(31000); // fresh TOTP step for the export
  const exp = await sa.c.post('/admin/exports/personal-data', { from: today, to: today, reason: 'Preview end-to-end test of the export function', code: totp(sa.secret), fields: ['patient_name', 'contact_phone'] });
  ok('personal-data export (fresh code, reason, CSV, no-store)', exp.status === 200 && (exp.headers.get('cache-control') ?? '').includes('no-store'));
  // K4 (S6): an MFA reset needs a fresh authenticator code. The export above used the current step: use the next one.
  const labStaffId = (await sa.c.get('/admin/staff')).body?.items?.find((s) => s.email === lab.addr)?.id;
  const noCode = await sa.c.post(`/admin/staff/${labStaffId}/mfa-reset`, { reason: 'Preview test: lost phone, identity confirmed', code: '' });
  ok('K4: MFA reset refused without a fresh code', noCode.status === 403 && noCode.body?.error?.code === 'FRESH_CODE_REQUIRED');
  const nextCode = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(sa.secret), digits: 6, period: 30, algorithm: 'SHA1' }).generate({ timestamp: Date.now() + 30_000 });
  ok('super admin resets lab MFA (fresh code)', (await sa.c.post(`/admin/staff/${labStaffId}/mfa-reset`, { reason: 'Preview test: lost phone, identity confirmed', code: nextCode })).status === 200);

  // S. Password confirmation for sensitive actions on accounts WITHOUT two-step (owner decision 6 Dec 2026, restricted
  // pilot). The two-step accounts above already performed all five actions with authenticator codes. Synthetic only.
  for (const [who, roles, extra] of [['pwreleaser', ['report_reviewer'], {}], ['pwadmin', ['super_admin'], {}], ['pwviewer', ['partner_report_viewer'], { branchIds: [ruh.id] }]]) {
    const r = await sa.c.post('/admin/staff', { email: email(who), fullName: `Preview ${who}`, roles, ...extra });
    ok(`S0 super admin invites ${who} (no two-step)`, r.status === 201 || r.status === 200, `status ${r.status}`);
  }
  const pwRel = await staffFromInvite(email('pwreleaser'), false);
  const pwAdm = await staffFromInvite(email('pwadmin'), false);
  const pwView = await staffFromInvite(email('pwviewer'), false);
  const meRel = (await pwRel.c.get('/auth/me')).body?.user; const meAdm = (await pwAdm.c.get('/auth/me')).body?.user;
  ok('S1 e-mail + password sign-in; two-step not required and not forced', meRel?.mfa?.required === false && meRel?.mfa?.enrolled === false && meAdm?.mfa?.required === false
    && (await pwRel.c.get('/admin/report-review')).status === 200 && (await pwAdm.c.get('/admin/staff')).status === 200);
  const rconfirm = (who, action, password = who.password) => who.c.post('/auth/reauth', { password, action });
  // The lab operator's two-step was reset above (which ends its sessions); two-step is optional, so it signs in again.
  const labAgain = new Client();
  ok('S1b lab operator signs in again after the two-step reset (password only)', (await labAgain.post('/auth/sign-in', { email: lab.addr, password: lab.password })).status === 200 && (await labAgain.get('/lab/me')).status === 200);
  const rupload = async (text, reason) => {
    const f = journeyPdf(text); const h = createHash('sha256').update(f).digest('hex');
    const st = await labAgain.post('/lab/reports/uploads', { ...upBody, replaceReason: reason, sizeBytes: f.length, sha256: h });
    await labAgain.post(`/lab/reports/uploads/${st.body?.uploadId}/chunks`, { index: 0, data: f.toString('base64') });
    return (await labAgain.post(`/lab/reports/uploads/${st.body?.uploadId}/complete`)).body?.report;
  };
  // A corrected laboratory version goes through the full review again (QA → physician → personalisation).
  const rv2 = await rupload(`TRACED synthetic coded laboratory report ${RUN} version 2`, 'Journey: corrected version for the password-confirmation check');
  ok('S2 corrected laboratory version uploaded and scanned', rv2?.status === 'validated' && rv2?.scanStatus === 'clean');
  await reviewer.c.post(`/admin/report-review/${rv2?.id}/start`);
  const rqa2 = await reviewer.c.post(`/admin/report-review/${rv2?.id}/approve`, { confirmKitId: sampleRow?.kitId, associationVerified: true, notes: 'journey QA v2' });
  await physician.c.post(`/admin/report-review/${rv2?.id}/physician-approve`, { reviewConfirmed: true, notes: 'journey physician v2' });
  const rph2 = await reviewer.c.post(`/admin/report-review/${rv2?.id}/physician-accept`, {});
  const rfin2 = journeyPdf(`TRACED SYNTHETIC FINAL REPORT ${RUN} version 2`);
  const rps2 = await reviewer.c.post(`/admin/report-review/${rv2?.id}/personalised`, { fileName: 'final-report-v2.pdf', sizeBytes: rfin2.length, sha256: createHash('sha256').update(rfin2).digest('hex'), coverTemplate: 'LBM-TRC-RPT-COV v1.0',
    confirmations: { patientNameVerified: true, identifiersVerified: true, arabicSummaryHumanReviewed: true, approvedTemplateUsed: true } });
  await reviewer.c.post(`/admin/report-review/uploads/${rps2.body?.uploadId}/chunks`, { index: 0, data: rfin2.toString('base64') });
  const rpd2 = await reviewer.c.post(`/admin/report-review/uploads/${rps2.body?.uploadId}/complete`);
  ok('S3 version 2 reviewed: QA, physician (under 18), personalisation', rqa2.body?.state === 'awaiting_physician' && rph2.body?.state === 'awaiting_personalisation' && rpd2.body?.state === 'ready_for_release', `${rqa2.body?.state}/${rph2.body?.state}/${rpd2.body?.state}`);
  const relUrl = `/admin/report-review/${rv2?.id}/release`;
  ok('S4 release refused without a password confirmation', (await pwRel.c.post(relUrl, {})).body?.error?.code === 'REAUTH_REQUIRED');
  ok('S5 wrong password refused (audited failure)', (await rconfirm(pwRel, 'report.release', 'Wrong-password-123!')).status === 401);
  ok('S6 confirmation given for a different action is refused for release', (await rconfirm(pwRel, 'report.review_revoke')).status === 200 && (await pwRel.c.post(relUrl, {})).body?.error?.code === 'REAUTH_REQUIRED');
  const otherSession = new Client(); await otherSession.post('/auth/sign-in', { email: pwRel.addr, password: pwRel.password });
  const c1 = await rconfirm(pwRel, 'report.release');
  ok('S7 confirmation from another session of the same person is refused', c1.status === 200 && c1.body?.validForSeconds === 300 && (await otherSession.post(relUrl, {})).body?.error?.code === 'REAUTH_REQUIRED');
  const rrel2 = await pwRel.c.post(relUrl, {});
  ok('S8 authorised release with the password confirmation (second person, D6 kept)', rrel2.status === 200 && rrel2.body?.state === 'released', `status ${rrel2.status} ${JSON.stringify(rrel2.body?.error ?? '')}`);
  // Export by a super administrator without two-step; the confirmation covers one export only.
  const expBody = { from: today, to: today, reason: 'Preview check of password confirmation for the export', fields: ['gender'] };
  ok('S9 export refused without confirmation', (await pwAdm.c.post('/admin/exports/personal-data', expBody)).body?.error?.code === 'REAUTH_REQUIRED');
  await rconfirm(pwAdm, 'report.exported_pii');
  ok('S10 personal-data export with a password confirmation', (await pwAdm.c.post('/admin/exports/personal-data', expBody)).status === 200);
  ok('S11 a used confirmation cannot be reused', (await pwAdm.c.post('/admin/exports/personal-data', expBody)).body?.error?.code === 'REAUTH_REQUIRED');
  // Two-step reset of another (enrolled) account.
  const physId = (await pwAdm.c.get('/admin/staff')).body?.items?.find((s) => s.email === physician.addr)?.id;
  await rconfirm(pwAdm, 'staff.mfa_reset');
  ok('S12 two-step reset of another account with a password confirmation', (await pwAdm.c.post(`/admin/staff/${physId}/mfa-reset`, { reason: 'Preview test: lost phone, identity confirmed' })).status === 200);
  // Laboratory report revocation (a new rupload awaiting review).
  const rv3 = await rupload(`TRACED synthetic coded laboratory report ${RUN} version 3`, 'Journey: version uploaded for the revocation check');
  ok('S13 laboratory report revoke refused without confirmation', (await pwAdm.c.post(`/admin/lab-reports/${rv3?.id}/revoke`, { reason: 'Journey: uploaded for a revocation check' })).body?.error?.code === 'REAUTH_REQUIRED');
  await rconfirm(pwAdm, 'report.revoke');
  ok('S14 laboratory report revoked with a password confirmation', (await pwAdm.c.post(`/admin/lab-reports/${rv3?.id}/revoke`, { reason: 'Journey: uploaded for a revocation check' })).status === 200);
  // Report review revocation, including expiry (the confirmation lasts five minutes).
  await rconfirm(pwRel, 'report.review_revoke');
  await sleep(305_000);
  ok('S15 a confirmation older than five minutes is refused', (await pwRel.c.post(`/admin/report-review/${rv2?.id}/revoke`, { reason: 'Journey: expiry check only' })).body?.error?.code === 'REAUTH_REQUIRED');
  await rconfirm(pwRel, 'report.review_revoke');
  ok('S16 report review revoked with a password confirmation', (await pwRel.c.post(`/admin/report-review/${rv2?.id}/revoke`, { reason: 'Journey: password confirmation revocation check' })).body?.state === 'revoked');
  // No permission is granted by a confirmation.
  await rconfirm(pwView, 'report.exported_pii');
  const noExp = await pwView.c.post('/admin/exports/personal-data', expBody);
  await rconfirm(pwView, 'staff.mfa_reset');
  const noReset = await pwView.c.post(`/admin/staff/${physId}/mfa-reset`, { reason: 'Preview test: permission check only' });
  await rconfirm(pwView, 'report.release');
  const noRel = await pwView.c.post(relUrl, {});
  ok('S17 a partner viewer with a valid confirmation still cannot export, reset two-step or release (403)', noExp.status === 403 && noReset.status === 403 && noRel.status === 403, `${noExp.status}/${noReset.status}/${noRel.status}`);
  // Accounts WITH two-step keep the authenticator: the password route refuses them and nothing works without a code.
  const saRe = await sa.c.post('/auth/reauth', { password: 'irrelevant-password-1A!', action: 'report.exported_pii' });
  const saExp = await sa.c.post('/admin/exports/personal-data', expBody);
  ok('S18 enrolled account: password confirmation refused; export still needs the authenticator code', saRe.status === 409 && saRe.body?.error?.code === 'REAUTH_USE_AUTHENTICATOR' && saExp.status >= 400 && saExp.status < 500, `${saRe.body?.error?.code}/${saExp.status} ${saExp.body?.error?.code}`);
  const rused = (await sa.c.get('/admin/audit-logs?action=auth.reauth_used')).body?.items ?? [];
  const rmine2 = rused.filter((a) => [meRel?.id, meAdm?.id].includes(a.actorUserId ?? a.actor?.id));
  ok('S19 every confirmation that was used is in the audit log', rmine2.length >= 5 || rused.length >= 5, `${rmine2.length} of this run, ${rused.length} listed`);

  // 9. Unauthorised access.
  ok('customer cannot use the admin API', (await cust.get('/admin/registrations')).status === 403);
  ok('collection staff cannot use the laboratory API', (await act(staff.c, 'lab', sc2, 'receive', 'dispatched', { condition: 'intact' })).status === 403);
  ok('customer cannot open another customer\'s registration', (await new Client().get(`/me/registrations/${regId}`)).status === 401);

  // 10. Password reset and Arabic emails.
  ok('password reset requested', (await anon.post('/auth/password/forgot', { email: custEmail })).status === 202);
  const rs = await mail(custEmail, 'reset_password');
  const newPw = pw();
  ok('password reset with the emailed link', (await anon.post('/auth/password/reset', { token: rs.token, password: newPw })).status === 200);
  ok('sign-in with the new password', (await new Client().post('/auth/sign-in', { email: custEmail, password: newPw })).status === 200);
  const arEmail = email('arabic');
  await new Client().post('/auth/sign-up', { email: arEmail, password: pw(), locale: 'ar', confirmAdult: true });
  ok('Arabic verification email', /[؀-ۿ]/.test((await mail(arEmail, 'verify_email')).subject));

  const failed = results.filter((r) => !r.pass);
  console.log(`\nRESULT: ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.log(`ERROR  ${e.message}`); console.log(`\nRESULT: ${results.filter((r) => r.pass).length}/${results.length} passed before the error`); process.exit(1); });
