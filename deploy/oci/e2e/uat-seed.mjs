// TRACED UAT seed (owner approval 30 Nov 2026, "Option 1"): dedicated SYNTHETIC UAT accounts and scenario orders on the
// RESTRICTED PILOT (traced_preview). Runs inside a container on the server (deploy/oci/vm/vm_38_uat_seed.sh), through the
// normal API only (every action is permission-checked and audited exactly as in real use). Addresses are at the captured
// domain @preview.tracedmena.test (mail is written to files, never sent). Prints identifiers and statuses only: no
// passwords, tokens, QR contents or secrets. At the end, password-reset links are requested for the accounts the owner
// will use, so the owner chooses every password in the browser; the random seed passwords are discarded.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash, randomUUID, randomBytes } from 'node:crypto';

const BASE = process.env.BASE; const ORIGIN = process.env.ORIGIN; const MAILDIR = process.env.MAILDIR;
const DOMAIN = 'preview.tracedmena.test';
const req = createRequire(process.env.QDIR ?? '/tmp/q/'); const jsQR = req('jsqr'); const { PNG } = req('pngjs');
const OTPAuth = createRequire(process.env.APPDIR ?? '/app/')('otpauth');
const pw = () => `${randomBytes(18).toString('base64url')}Aa1!`;
const addr = (who) => `uat-${who}@${DOMAIN}`;
const totpAt = (secret, offset = 0) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' }).generate({ timestamp: Date.now() + offset * 30_000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const monthsAgo = (n) => { const [y, m] = today.split('-').map(Number); const t = y * 12 + (m - 1) - n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const qrText = (buf) => { const png = PNG.sync.read(buf); return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null; };
const log = (s) => console.log(s);
let failures = 0;
const step = (name, cond, detail = '') => { if (!cond) failures++; log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); return cond; };

const pdf = (text) => {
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

class Client {
  cookie = null; csrf = null;
  async req(method, path, body, headers = {}) {
    const h = { origin: ORIGIN, 'x-forwarded-for': '203.0.113.77', ...headers };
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
  put(p, b) { return this.req('PUT', p, b ?? {}); }
}
async function mail(to, template, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    let files = []; try { files = readdirSync(MAILDIR); } catch { /* folder appears with the first mail */ }
    for (const f of files.filter((x) => x.endsWith('.txt') && x.includes(`-${template}-`)).sort().reverse()) {
      const t = readFileSync(`${MAILDIR}/${f}`, 'utf8');
      if (t.startsWith(`To: ${to}\n`)) return { token: t.match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? null };
    }
    await sleep(1000);
  }
  throw new Error(`no ${template} email for ${to}`);
}
async function fromInvite(email, mfa = false) {
  const c = new Client(); const password = pw();
  const m = await mail(email, 'account_setup');
  await c.post('/auth/account-setup', { token: m.token, password });
  const s = await c.post('/auth/sign-in', { email, password });
  let secret = null;
  if (mfa) { secret = (await c.post('/auth/mfa/setup')).body?.secret; await c.post('/auth/mfa/enable', { code: totpAt(secret) }); }
  step(`account ready: ${email}`, s.status === 200);
  return { c, secret, email };
}

async function main() {
  // ---- Accounts --------------------------------------------------------------------------------------------------------
  const seedAdmin = await fromInvite(addr('seed-admin'), true); // created by the wrapper with the CLI (super admin)
  const sa = seedAdmin.c;
  const ruh = ((await sa.get('/admin/branches')).body?.items ?? []).find((b) => b.code === 'DEV-RUH-01');
  const jed = ((await sa.get('/admin/branches')).body?.items ?? []).find((b) => b.code !== 'DEV-RUH-01' && b.code?.startsWith('DEV-'));
  const ROLES = [
    ['collector', ['collection_staff'], { branchIds: [ruh.id] }], ['coordinator', ['home_visit_coordinator'], { branchIds: [ruh.id] }],
    ['lab', ['lab_operator'], {}], ['reviewer', ['report_reviewer'], {}], ['physician', ['physician_reviewer'], {}],
    ['partner-viewer', ['partner_report_viewer'], { branchIds: [ruh.id] }], ['partner-downloader', ['partner_report_downloader'], { branchIds: [ruh.id] }],
    ['partner-other-branch', ['partner_report_viewer'], { branchIds: [jed.id] }],
    ['admin', ['admin'], {}], ['auditor', ['auditor'], {}], ['seed-releaser', ['report_reviewer'], {}],
    // Migration 0025: LinusBio MENA central inventory (receipt, inspection, international shipment).
    ['mena', ['mena_inventory'], {}],
  ];
  for (const [who, roles, extra] of ROLES) {
    const r = await sa.post('/admin/staff', { email: addr(who), fullName: `UAT ${who}`, roles, ...extra });
    step(`invited ${who} (${roles.join(',')})`, r.status === 201 || r.status === 200, `status ${r.status} ${r.body?.error?.code ?? ''}`);
  }
  const A = {};
  for (const [who] of ROLES) A[who] = await fromInvite(addr(who), who === 'seed-releaser');
  const devLab = ((await sa.get('/admin/laboratories')).body?.items ?? []).find((l) => l.code === 'DEV-LAB-01');
  const staffList = (await sa.get('/admin/staff')).body?.items ?? [];
  const userId = (who) => staffList.find((x) => x.email === addr(who))?.id;
  step('lab operator assigned to DEV-LAB-01', (await sa.post(`/admin/laboratories/${devLab?.id}/operators`, { userId: userId('lab') })).status === 200);

  // Customer.
  const cust = new Client(); const custEmail = addr('customer');
  const custPw = pw(); // discarded at the end: the owner chooses the password through a reset link
  step('customer sign-up', (await cust.post('/auth/sign-up', { email: custEmail, password: custPw, locale: 'en', confirmAdult: true })).status === 202);
  await cust.post('/auth/verify-email', { token: (await mail(custEmail, 'verify_email')).token });
  step('customer sign-in', (await cust.post('/auth/sign-in', { email: custEmail, password: custPw })).status === 200);
  const customerId = (await cust.get('/me/profile')).body?.profile?.customerId;
  step('Customer ID issued', /^CUS-SA-\d{5,}$/.test(customerId ?? ''), customerId);

  // ---- Kits (pilot inventory, batch note "UAT") ------------------------------------------------------------------------
  const batch = await sa.post('/admin/kits/batches', { quantity: 8, note: 'UAT synthetic test kits (pilot only)' });
  const kitIds = ((await sa.get(`/admin/kits?batchId=${batch.body?.batchId}`)).body?.items ?? []).map((k) => ({ id: k.id, kitId: k.kitId ?? k.kit_code })).sort((a, b) => a.kitId.localeCompare(b.kitId));
  step('UAT kit batch generated', kitIds.length === 8, `${batch.body?.firstKitId} .. ${batch.body?.lastKitId}`);
  await sa.post('/admin/kits/allocate', { kitIds: kitIds.slice(0, 5).map((k) => k.id), branchId: ruh.id });
  await sa.post('/admin/kits/dispatch', { kitIds: kitIds.slice(0, 5).map((k) => k.id), shipmentRef: 'UAT-DISPATCH-001' });
  step('partner received 4 kits at DEV-RUH-01 (one stays dispatched for the receipt demo)', (await A.collector.c.post('/staff/kits/receive', { kitIds: kitIds.slice(0, 4).map((k) => k.id) })).status === 200);
  // Kits 7 and 8 serve Scenario E (rejected kit + replacement kit).
  await sa.post('/admin/kits/allocate', { kitIds: kitIds.slice(6, 8).map((k) => k.id), branchId: ruh.id });
  await sa.post('/admin/kits/dispatch', { kitIds: kitIds.slice(6, 8).map((k) => k.id), shipmentRef: 'UAT-DISPATCH-002' });
  step('partner received 2 more kits for the rejection/replacement scenario', (await A.collector.c.post('/staff/kits/receive', { kitIds: kitIds.slice(6, 8).map((k) => k.id) })).status === 200);
  const kitQr = async (k) => qrText((await sa.get(`/admin/kits/${k.id}/qr.png`)).buf);

  // ---- Order helper ----------------------------------------------------------------------------------------------------
  const form = (await cust.get('/me/registration-form?locale=en')).body;
  const pack = form.consentPack;
  const lifestyleAll = {};
  for (const q of pack.questionnaire?.section2?.items ?? []) {
    if (/^Q\d+$/.test(q.key) && q.options?.length) lifestyleAll[q.key] = q.options[Math.min(1, q.options.length - 1)].value;
  }
  step('all ten optional lifestyle questions answered for scenarios A and C2', Object.keys(lifestyleAll).length === 10, Object.keys(lifestyleAll).join(','));
  const order = async ({ relationship, first, last, dobMonths, guardian, lifestyle, method = 'wareed_branch', handover, phone = '0551234567' }) => {
    const body = {
      relationship, patient: { firstName: first, lastName: last, dateOfBirth: monthsAgo(dobMonths), gender: 'female' },
      contact: { fullName: 'UAT Customer Synthetic', phone }, branchId: (form.directory ?? [])[0]?.id ?? ruh.id, consentDocumentIds: [],
      consentPack: { packVersionId: pack.id, contentSha256: pack.contentSha256, required: { C1: true, C2: true, C3: true, C4: true }, optional: { O1: true, O2: false, O3: false },
        declaration: true, signatureName: 'UAT Customer Synthetic', guardian: guardian ? { relationship: 'mother', ...(dobMonths < 18 * 12 ? { childAgreement: dobMonths >= 7 * 12 ? 'yes' : 'not_applicable' } : {}) } : null },
      questionnaire: { sample: { postalCode: '12286', hairTreatments4w: { answer: 'no' }, hairProducts48h: 'no' },
        residence: { country: 'SA', regionId: 'SA-01', cityId: 'SA-01-riyadh', district: 'UAT Synthetic District' }, lifestyle: lifestyle ? lifestyleAll : null },
      ...(method !== 'wareed_branch' ? { collectionMethod: method } : {}), ...(method === 'wareed_home' ? { homeLocation: { latitude: 24.711667, longitude: 46.674167, accuracyM: 25, directions: 'Synthetic test location' } } : {}), ...(handover ? { homeKitHandover: handover } : {}),
    };
    const r = await cust.post('/me/registrations', body, { 'idempotency-key': randomUUID() });
    step(`order ${first} ${last} (${relationship}, ${method})`, r.status === 201, `status ${r.status} ${r.body?.error?.code ?? ''} ${JSON.stringify(r.body?.error?.details ?? '')}`);
    return r.body?.registration;
  };
  const act0 = (c, side, code, action, expectedStatus, extra = {}) => c.post(`/${side}/samples/action`, { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
  // Migration 0025 + D16: a 'dispatch' goes partner "ready for MENA pickup" → LinusBio MENA pickup at the branch → arrival,
  // acceptance → international shipment to the laboratory. The partner never dispatches.
  const viaMena = async (code, x) => {
    const pu = await A.mena.c.post('/admin/mena/pickups/confirm', { branchId: ruh.id, items: [{ code, idempotencyKey: randomUUID(), condition: 'intact' }] });
    if (pu.status !== 200 || !pu.body?.results?.[0]?.ok) return { status: pu.status === 200 ? 409 : pu.status, body: pu.body };
    await A.collector.c.post('/staff/samples/acknowledge-handover', { code, note: 'UAT synthetic handover' });
    const m = (action, expectedStatus, extra = {}) => A.mena.c.post('/admin/mena/samples/action', { code, action, expectedStatus, idempotencyKey: randomUUID(), ...extra });
    const rec = await m('receive_at_mena', 'picked_up_from_partner', { condition: 'intact' });
    await m('accept_for_shipment', 'received_at_mena');
    const sh = await A.mena.c.post('/admin/mena/shipments', { laboratoryId: x.laboratoryId, courier: 'DHL Express', trackingNumber: x.shipmentTrackingNumber, shipmentDate: new Date().toISOString().slice(0, 10), sampleIds: [rec.body?.sample?.id] });
    return A.mena.c.post(`/admin/mena/shipments/${sh.body?.shipment?.id}/dispatch`, {});
  };
  const act = (c, side, code, action, expectedStatus, extra = {}) => (side === 'staff' && action === 'dispatch' ? viaMena(code, extra) : act0(c, side, code, action, expectedStatus, extra));

  /** Branch collection + custody + lab, all with the PERMANENT KIT QR. Returns sample info. */
  const collectAndAnalyse = async (reg, kit, { first, last, dobMonths, guardian, partnerRef, lisId }) => {
    const qr = qrText((await cust.get(`/me/registrations/${reg.id}/qr.png`)).buf);
    const v = (await A.collector.c.post('/staff/qr/validate', { code: qr, branchId: ruh.id })).body;
    const sid = v.collectionSessionId;
    const kq = await kitQr(kit);
    // Owner instruction (1 Dec 2026): Partner ID + kit in ONE "Link kit" action.
    step(`  Partner ID ${partnerRef} + kit ${kit.kitId} linked`, (await A.collector.c.post(`/staff/collection-sessions/${sid}/link`, { partnerRef, code: kq })).status === 200);
    const [y, m] = monthsAgo(dobMonths).split('-').map(Number);
    const pid = await A.collector.c.post(`/staff/collection-sessions/${sid}/identity/check`, { subject: 'patient', documentType: guardian ? 'family_card' : 'national_id', photoMatches: true, firstName: first, lastName: last, birthYear: y, birthMonth: m });
    step('  patient identity verified (blind match)', pid.body?.status === 'verified', JSON.stringify(pid.body?.status ?? pid.body?.error?.code));
    if (guardian) step('  guardian verified (blind match)', (await A.collector.c.post(`/staff/collection-sessions/${sid}/identity/check`, { subject: 'guardian', documentType: 'national_id', photoMatches: true, fullName: 'UAT Customer Synthetic', relationshipConfirmed: true })).body?.status === 'verified');
    step('  payment recorded (paid)', (await A.collector.c.post(`/staff/collection-sessions/${sid}/payment`, { status: 'paid', reference: `UAT-POS-${partnerRef}` })).status === 200);
    const ready = v.collectionInstructions;
    const col = await A.collector.c.post(`/staff/collection-sessions/${sid}/collect`, { instructionsId: ready?.id, checklist: (ready?.checklist ?? []).map((i) => i.id), collectionArea: 'back_of_head' });
    step('  sample collected (staff-verified) under the permanent Kit ID; no Sample ID', col.status === 200 && col.body?.collection?.sample?.kitId === kit.kitId && !('sampleId' in (col.body?.collection?.sample ?? {})),
      `status ${col.status} ${col.body?.error?.code ?? ''}`);
    for (const [a, s, x] of [['package', 'collected', {}], ['ready_for_dispatch', 'packaged', { condition: 'intact' }], ['dispatch', 'ready_for_dispatch', { courier: 'SMSA Express', shipmentTrackingNumber: `UAT-SMSA-${partnerRef}`, laboratoryId: devLab?.id }]]) {
      step(`  ${a} (kit QR)`, (await act(A.collector.c, 'staff', kq, a, s, x)).status === 200);
    }
    step('  laboratory receipt (kit QR)', (await act(A.lab.c, 'lab', kq, 'receive', 'dispatched', { condition: 'intact' })).status === 200);
    const scan = (await A.lab.c.post('/lab/samples/scan', { code: kq })).body?.sample;
    step(`  LIS ID ${lisId}`, (await A.lab.c.post(`/lab/samples/${scan?.id}/lis-id`, { lisId })).status === 200);
    step('  analysis started/completed', (await act(A.lab.c, 'lab', kq, 'start_analysis', 'received_by_laboratory')).status === 200 && (await act(A.lab.c, 'lab', kq, 'complete_analysis', 'analysis_in_progress')).status === 200);
    // The Kit ID the laboratory confirms at upload is the sample's effective kit id as shown on the lab sample view.
    const confirmKit = scan?.kitId; // D10: the permanent Kit ID (the only physical identifier)
    step('  laboratory sees the Order ID and Kit ID, and no Sample ID', scan?.kitId === kit.kitId && scan?.trackingId === reg.trackingId && !('sampleId' in (scan ?? {})));
    log(`  lab view identifiers: ${JSON.stringify(scan?.identifiers ?? {})}`);
    return { sampleRowId: scan?.id, kq, confirmKit };
  };
  const upload = async (sampleRowId, confirmKitId, lisId, flags, text) => {
    const file = pdf(text);
    const s = await A.lab.c.post('/lab/reports/uploads', { sampleRecordId: sampleRowId, confirmKitId, labTestId: lisId, reportDate: today, ...flags, fileName: 'uat-coded-report.pdf', sizeBytes: file.length, sha256: createHash('sha256').update(file).digest('hex') });
    await A.lab.c.post(`/lab/reports/uploads/${s.body?.uploadId}/chunks`, { index: 0, data: file.toString('base64') });
    const d = await A.lab.c.post(`/lab/reports/uploads/${s.body?.uploadId}/complete`);
    step('  coded PDF uploaded (validated, scanned)', d.status === 201, `${d.body?.report?.status ?? d.body?.error?.code}`);
    return d.body?.report;
  };
  // K2 (D6): the QA approver can never release the same report. `by` picks who approves (default: uat-reviewer).
  const qa = async (rep, confirmKitId, by = A.reviewer) => {
    await by.c.post(`/admin/report-review/${rep.id}/start`);
    const a = await by.c.post(`/admin/report-review/${rep.id}/approve`, { confirmKitId, associationVerified: true, privacyReviewCleared: true, notes: 'UAT synthetic QA' });
    step(`  QA approved → ${a.body?.state}`, a.status === 200, a.body?.error?.code ?? '');
    return a.body;
  };
  const personalise = async (rep, name) => {
    const f = pdf(`TRACED SYNTHETIC FINAL REPORT (UAT, not a real result) - ${name} - cover LBM-TRC-RPT-COV v1.0`);
    const s = await A.reviewer.c.post(`/admin/report-review/${rep.id}/personalised`, { fileName: 'uat-final-report.pdf', sizeBytes: f.length, sha256: createHash('sha256').update(f).digest('hex'), coverTemplate: 'LBM-TRC-RPT-COV v1.0',
      confirmations: { patientNameVerified: true, identifiersVerified: true, arabicSummaryHumanReviewed: true, approvedTemplateUsed: true } });
    await A.reviewer.c.post(`/admin/report-review/uploads/${s.body?.uploadId}/chunks`, { index: 0, data: f.toString('base64') });
    const d = await A.reviewer.c.post(`/admin/report-review/uploads/${s.body?.uploadId}/complete`);
    step('  personalised final report uploaded', d.status === 201, d.body?.error?.code ?? '');
  };
  const summary = [];
  const ids = async (regId) => (await sa.get(`/admin/registrations/${regId}/identifiers`)).body?.identifiers;

  // ---- Scenario A: adult, Wareed in-store, complete journey, released ----------------------------------------------------
  log('== Scenario A (adult, in-store, released)');
  const regA = await order({ relationship: 'self', first: 'Noura', last: 'UAT-Adult', dobMonths: 34 * 12 + 3, lifestyle: true });
  const sA = await collectAndAnalyse(regA, kitIds[0], { first: 'Noura', last: 'UAT-Adult', dobMonths: 34 * 12 + 3, partnerRef: 'WRD-UAT-A001', lisId: 'LBUATA001' });
  const repA = await upload(sA.sampleRowId, sA.confirmKit, 'LBUATA001', { physicianReviewRequired: false, toxicHigh: true }, 'TRACED SYNTHETIC coded laboratory report UAT A');
  const qaA = await qa(repA, sA.confirmKit);
  step('  adult routing: no physician, consultation offered (lab toxic flag)', qaA?.state === 'awaiting_personalisation' && qaA?.consultationOffer === true);
  await personalise(repA, 'Noura UAT-Adult');
  const relA = await A['seed-releaser'].c.post(`/admin/report-review/${repA.id}/release`, { code: totpAt(A['seed-releaser'].secret, 1) });
  step('  released with a fresh authenticator code (seed releaser)', relA.status === 200 && relA.body?.state === 'released', relA.body?.error?.code ?? '');
  summary.push({ scenario: 'A adult in-store (released)', ...(await ids(regA.id)), kit: kitIds[0].kitId, lis: 'LBUATA001', partner: 'WRD-UAT-A001' });
  // P0 (1 Dec 2026): the same customer registers "Myself" again after the sample was collected and the report released,
  // with the same details: accepted, a new Order ID, the protected patient record unchanged.
  const regA2 = await order({ relationship: 'self', first: 'Noura', last: 'UAT-Adult', dobMonths: 34 * 12 + 3, lifestyle: false });
  step('  returning customer: a new "Myself" order after a collected sample and released report is accepted (P0 fix)', !!regA2?.id && regA2.trackingId !== regA.trackingId && regA2.customerId === regA.customerId);
  summary.push({ scenario: 'A2 returning customer, new order (awaiting collection)', ...(await ids(regA2.id)) });

  // ---- Scenario B: child, guardian, physician review pending --------------------------------------------------------------
  log('== Scenario B (child, guardian, awaiting physician review)');
  const regB = await order({ relationship: 'child', first: 'Layla', last: 'UAT-Child', dobMonths: 9 * 12 + 2, guardian: true, lifestyle: false });
  const sB = await collectAndAnalyse(regB, kitIds[1], { first: 'Layla', last: 'UAT-Child', dobMonths: 9 * 12 + 2, guardian: true, partnerRef: 'WRD-UAT-B001', lisId: 'LBUATB001' });
  const repB = await upload(sB.sampleRowId, sB.confirmKit, 'LBUATB001', { physicianReviewRequired: false, toxicHigh: false }, 'TRACED SYNTHETIC coded laboratory report UAT B');
  const qaB = await qa(repB, sB.confirmKit);
  step('  child routed to mandatory physician review', qaB?.state === 'awaiting_physician' && (qaB?.reasons ?? []).includes('under_18'));
  const earlyB = await A['seed-releaser'].c.post(`/admin/report-review/${repB.id}/release`, { code: '000000' });
  step('  release refused before physician review (conditions checked first)', earlyB.status === 409 && (earlyB.body?.error?.details?.problems ?? []).includes('NOT_READY_FOR_RELEASE'));
  summary.push({ scenario: 'B child (awaiting physician)', ...(await ids(regB.id)), kit: kitIds[1].kitId, lis: 'LBUATB001', partner: 'WRD-UAT-B001' });

  // ---- Scenario D: adult dependent, ready for the OWNER's authorised release -------------------------------------------
  log('== Scenario D (adult dependent, ready for authorised release by the UAT reviewer)');
  const regD = await order({ relationship: 'authorized_dependent', first: 'Huda', last: 'UAT-Dependent', dobMonths: 52 * 12 + 1, guardian: true, lifestyle: false });
  const sD = await collectAndAnalyse(regD, kitIds[2], { first: 'Huda', last: 'UAT-Dependent', dobMonths: 52 * 12 + 1, guardian: true, partnerRef: 'WRD-UAT-D001', lisId: 'LBUATD001' });
  const repD = await upload(sD.sampleRowId, sD.confirmKit, 'LBUATD001', { physicianReviewRequired: false, toxicHigh: false }, 'TRACED SYNTHETIC coded laboratory report UAT D');
  // QA by the seed-only reviewer, so the owner's uat-reviewer account is a DIFFERENT user and may release D (D6).
  await qa(repD, sD.confirmKit, A['seed-releaser']);
  await personalise(repD, 'Huda UAT-Dependent');
  const probeD = await A.reviewer.c.post(`/admin/report-review/${repD.id}/release`, { code: '000000' });
  step('  uat-reviewer is not blocked by the two-user rule for D (deliberately wrong code: not released)',
    probeD.status !== 200 && !(probeD.body?.error?.details?.problems ?? []).includes('SAME_USER_APPROVED'), `${probeD.status} ${probeD.body?.error?.code ?? ''}`);
  summary.push({ scenario: 'D adult dependent (ready for release)', ...(await ids(regD.id)), kit: kitIds[2].kitId, lis: 'LBUATD001', partner: 'WRD-UAT-D001' });

  // ---- Scenario C1: Wareed home visit ---------------------------------------------------------------------------------
  log('== Scenario C1 (Wareed home visit)');
  const regC1 = await order({ relationship: 'child', first: 'Reem', last: 'UAT-HomeVisit', dobMonths: 12 * 12, guardian: true, lifestyle: false, method: 'wareed_home' });
  const when = new Date(Date.now() + 2 * 86_400_000).toISOString();
  // 7 Dec 2026: a home visit is registered without a branch; the coordinator assigns the Wareed branch first.
  step('  coordinator assigned the Wareed branch', (await A.coordinator.c.post(`/staff/home-visits/${regC1.id}/branch`, { branchId: ruh.id })).status === 200);
  step('  coordinator scheduled the visit', (await A.coordinator.c.post(`/staff/home-visits/${regC1.id}/events`, { status: 'scheduled', appointmentAt: when })).status === 200);
  step('  coordinator assigned collection staff', (await A.coordinator.c.post(`/staff/home-visits/${regC1.id}/events`, { status: 'staff_assigned', assignedUserId: userId('collector') })).status === 200);
  summary.push({ scenario: 'C1 Wareed home visit (staff assigned)', ...(await ids(regC1.id)) });

  // ---- Scenario C2: adult home-kit self-collection ----------------------------------------------------------------------
  log('== Scenario C2 (adult home kit, customer-declared, Aramex return)');
  const regC2 = await order({ relationship: 'authorized_dependent', first: 'Sara', last: 'UAT-HomeKit', dobMonths: 41 * 12, guardian: true, lifestyle: true, method: 'home_kit', handover: 'aramex' });
  const kq5 = await kitQr(kitIds[3]);
  // 7 Dec 2026: a courier-returned home kit is registered without a branch; the receiving branch is assigned first.
  step('  admin assigned the receiving branch', (await sa.post(`/admin/registrations/${regC2.id}/transfer`, { branchId: ruh.id, reason: 'UAT: receiving branch for the courier return', notifyCustomer: false })).status === 200);
  step('  admin assigned a permanent kit', (await sa.post(`/admin/home-kits/${regC2.id}/assign`, { code: kq5 })).status === 200);
  step('  admin prepared the kit', (await sa.post(`/admin/home-kits/${regC2.id}/events`, { status: 'kit_prepared' })).status === 200);
  step('  admin dispatched it (manual DHL tracking)', (await sa.post(`/admin/home-kits/${regC2.id}/events`, { status: 'kit_dispatched', courier: 'dhl', trackingNumber: 'UAT-DHL-0001' })).status === 200);
  step('  customer confirmed receipt', (await cust.post(`/me/registrations/${regC2.id}/home-kit`, { action: 'received' })).status === 200);
  step('  customer declared the collection', (await cust.post(`/me/registrations/${regC2.id}/home-kit`, { action: 'declare_collection', declaredAt: new Date(Date.now() - 3_600_000).toISOString(), confirm: true })).status === 200);
  step('  customer recorded the Aramex return', (await cust.post(`/me/registrations/${regC2.id}/home-kit`, { action: 'return', courier: 'aramex', trackingNumber: 'UAT-ARAMEX-0001' })).status === 200);
  const ret = await A.collector.c.post('/staff/home-kits/return', { code: kq5 });
  step('  branch received the returned kit (customer-declared sample, not staff-verified)', ret.status === 200, ret.body?.error?.code ?? '');
  summary.push({ scenario: 'C2 adult home kit (returned, customer-declared)', ...(await ids(regC2.id)), kit: kitIds[3].kitId });

  // ---- Scenario E: rejected kit and replacement kit (same Customer ID and Order ID, new permanent Kit ID) -----------------
  log('== Scenario E (adult, in-store: kit rejected by the laboratory, recollection with a NEW kit)');
  const regE = await order({ relationship: 'authorized_dependent', first: 'Amal', last: 'UAT-Recollect', dobMonths: 29 * 12 + 5, guardian: true, lifestyle: false });
  const collectE = async (kit) => {
    const qr = qrText((await cust.get(`/me/registrations/${regE.id}/qr.png`)).buf);
    const v = (await A.collector.c.post('/staff/qr/validate', { code: qr, branchId: ruh.id })).body;
    const sid = v.collectionSessionId;
    const kq = await kitQr(kit);
    const link = await A.collector.c.post(`/staff/collection-sessions/${sid}/link`, { partnerRef: 'WRD-UAT-E001', code: kq }); // same Partner ID at recollection
    step(`  kit ${kit.kitId} linked`, link.status === 200, link.body?.error?.code ?? '');
    const [y, m] = monthsAgo(29 * 12 + 5).split('-').map(Number);
    await A.collector.c.post(`/staff/collection-sessions/${sid}/identity/check`, { subject: 'patient', documentType: 'national_id', photoMatches: true, firstName: 'Amal', lastName: 'UAT-Recollect', birthYear: y, birthMonth: m });
    await A.collector.c.post(`/staff/collection-sessions/${sid}/identity/check`, { subject: 'guardian', documentType: 'national_id', photoMatches: true, fullName: 'UAT Customer Synthetic', relationshipConfirmed: true });
    await A.collector.c.post(`/staff/collection-sessions/${sid}/payment`, { status: 'paid', reference: 'UAT-POS-E' });
    const col = await A.collector.c.post(`/staff/collection-sessions/${sid}/collect`, { instructionsId: v.collectionInstructions?.id, checklist: (v.collectionInstructions?.checklist ?? []).map((i) => i.id), collectionArea: 'back_of_head' });
    return { col, kq, sid };
  };
  const e1 = await collectE(kitIds[6]);
  step('  first sample collected with kit 7', e1.col.status === 200 && e1.col.body?.collection?.sample?.kitId === kitIds[6].kitId, `${e1.col.status} ${e1.col.body?.error?.code ?? ''}`);
  for (const [a, s, x] of [['package', 'collected', {}], ['ready_for_dispatch', 'packaged', { condition: 'intact' }], ['dispatch', 'ready_for_dispatch', { courier: 'SMSA Express', shipmentTrackingNumber: 'UAT-SMSA-E1', laboratoryId: devLab?.id }]]) {
    step(`  ${a} (kit QR)`, (await act(A.collector.c, 'staff', e1.kq, a, s, x)).status === 200);
  }
  const rejE = await act(A.lab.c, 'lab', e1.kq, 'reject', 'dispatched', { reasonCategory: 'damaged_packaging', condition: 'damaged', remarks: 'UAT synthetic: tube cracked in transit' });
  step('  laboratory rejected the sample on receipt (damaged packaging)', rejE.status === 200 && rejE.body?.status === 'rejected', rejE.body?.error?.code ?? '');
  const recE = await sa.post(`/admin/registrations/${regE.id}/recollection`, { reason: 'UAT synthetic: replacement sample needed after damaged packaging' });
  step('  recollection authorised (rejected Kit ID kept, same Order ID)', recE.status === 200 && recE.body?.rejectedKitId === kitIds[6].kitId && recE.body?.trackingId === regE.trackingId, recE.body?.error?.code ?? '');
  const e2 = await collectE(kitIds[7]);
  step('  replacement sample collected with a NEW permanent kit (kit 8); same Order ID; no Sample ID', e2.col.status === 200 && e2.col.body?.collection?.sample?.kitId === kitIds[7].kitId
    && e2.col.body?.collection?.trackingId === regE.trackingId && !('sampleId' in (e2.col.body?.collection?.sample ?? {})), `${e2.col.status} ${e2.col.body?.error?.code ?? ''}`);
  const reuse = await A.collector.c.post('/staff/kits/lookup', { code: e1.kq });
  step('  the rejected kit stays consumed (never reusable) and keeps its history', reuse.body?.kit?.status === 'consumed');
  const kdE = (await sa.post('/admin/kits/scan', { code: e1.kq })).body?.details;
  step('  Kit Details of the rejected kit show the rejected sample and the five identifiers only', kdE?.samples?.[0]?.status === 'rejected'
    && Object.keys(kdE?.orders?.[0]?.identifiers ?? {}).sort().join() === 'customerId,kitId,lisId,orderId,partnerId');
  summary.push({ scenario: 'E rejected kit + replacement kit (awaiting dispatch)', ...(await ids(regE.id)), kit: kitIds[7].kitId, rejectedKit: kitIds[6].kitId });

  // ---- Part D request (data-rights queue) ------------------------------------------------------------------------------
  const dr = await cust.post('/me/data-rights', { registrationId: regC1.id, requesterRole: 'guardian', requests: ['copy'], replyChannel: 'account_email', signatureName: 'UAT Customer Synthetic', confirm: true });
  step('Part D data-rights request queued', dr.status === 201, dr.body?.request?.reference);

  // ---- Owner password links ---------------------------------------------------------------------------------------------
  // Password resets are limited to 10 per hour per source, so links go to the 9 accounts the owner signs in with.
  // uat-partner-other-branch and uat-auditor remain seed-verified (isolation checks below).
  const OWNER = ['customer', 'collector', 'coordinator', 'lab', 'reviewer', 'physician', 'partner-viewer', 'partner-downloader', 'admin', 'mena'];
  const other = (await A['partner-other-branch'].c.get('/staff/reports')).body?.items ?? [];
  step('partner viewer at ANOTHER branch sees none of the UAT reports', !other.some((x) => /UAT/.test(JSON.stringify(x))) && other.length === 0, `${other.length} item(s)`);
  step('auditor cannot open the report review queue', (await A.auditor.c.get('/admin/report-review')).status === 403);
  step('collection staff cannot open released reports', (await A.collector.c.get('/staff/reports')).status === 403);
  // One source address for every reset (the normal per-source limit of 10 per hour applies; 9 requests). No header tricks.
  for (const who of OWNER) step(`password-reset link requested for ${addr(who)}`, (await new Client().post('/auth/password/forgot', { email: addr(who) })).status < 300);
  // The seed-only releaser is not needed after seeding: deactivated (audited, sessions revoked, assignments ended).
  const rel = await sa.post(`/admin/staff/${userId('seed-releaser')}/status`, { status: 'deactivated', reason: 'UAT seed finished: seed-only release account' });
  step('seed-only releaser account deactivated', rel.status === 200, rel.body?.error?.code ?? '');

  log('== IDENTIFIERS');
  for (const s of summary) log(JSON.stringify({ scenario: s.scenario, kitId: s.kit ?? s.kits?.[0]?.kitId ?? null, customerId: s.customerId, orderId: s.orderId, partnerId: s.partner ?? s.partnerRefs?.[0]?.partnerRef ?? null, lisId: s.lis ?? null, ...(s.rejectedKit ? { rejectedKitId: s.rejectedKit } : {}) }));
  log(`== UAT kit batch: ${batch.body?.firstKitId} .. ${batch.body?.lastKitId} (kit 5 dispatched to the branch, not yet received; kit 6 generated only; kits 7-8 scenario E)`);
  log(`RESULT: ${failures === 0 ? 'all steps OK' : `${failures} step(s) FAILED`}`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.log(`FAIL seed aborted: ${e.message}`); process.exit(1); });
