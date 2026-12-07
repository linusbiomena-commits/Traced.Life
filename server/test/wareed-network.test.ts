import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { assignBranch, customerWithRegistration, decodeQrPng, getBinary, register } from './helpers/registration.ts';
import { linkTestKit } from './helpers/kits.ts';
import { setupTestApp, type TestClient, type TestEnv } from './helpers/test-app.ts';
import { importBranchDirectory, type DirectoryFile } from '../src/modules/identifiers/branch-directory.ts';

// Migration 0038 (8 Dec 2026): Wareed branch network, organisation-wide staff access, cross-branch collection,
// organisation-level kits and transfers, the branch directory import and customer branch filtering. Synthetic data only.
let t: TestEnv;
let branch: Record<string, string>;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let otherBranchId: string;

beforeAll(async () => {
  t = await setupTestApp();
  const { rows } = await t.db.query<{ code: string; id: string }>('SELECT code, id FROM collection_branches');
  branch = Object.fromEntries(rows.map((r) => [r.code, r.id]));
  admin = await t.mfaStaff(['admin']);
  // A second, synthetic organisation with one authorised branch: must never mix with Wareed.
  await t.db.query(`INSERT INTO partners (code, name_en, name_ar) VALUES ('TESTPART', 'Synthetic partner', 'شريك تجريبي') ON CONFLICT (code) DO NOTHING`);
  otherBranchId = (await t.db.query<{ id: string }>(
    `INSERT INTO collection_branches (code, partner_id, name_en, name_ar, city_en, city_ar, active, traced_collection, traced_dropoff, traced_home)
     VALUES ('TST-OTH-01', (SELECT id FROM partners WHERE code = 'TESTPART'), '[TEST] Other organisation branch', '[تجريبي] فرع جهة أخرى', 'Riyadh', 'الرياض', true, true, true, true)
     RETURNING id`)).rows[0]!.id;
}, 120_000);
afterAll(async () => t.close());

const setOrg = (staffId: string, organizationCode: string | null, primaryBranchId: string | null = null) =>
  admin.c.put(`/admin/staff/${staffId}/organization`, { organizationCode, primaryBranchId, reason: 'synthetic organisation test' });
const myBranches = async (c: TestClient) => ((await c.get('/staff/me')).body.branches as { id: string; viaOrganization: boolean; primary: boolean }[]);
const lastAudit = async (action: string) => (await t.db.query<{ metadata: Record<string, unknown>; outcome: string; target_id: string }>(
  'SELECT metadata, outcome, target_id FROM audit_logs WHERE action = $1 ORDER BY occurred_at DESC, id DESC LIMIT 1', [action])).rows[0];

async function orgStaff(primary: string | null = null) {
  const s = await t.staff(['collection_staff']);
  const res = await setOrg(s.userId, 'WAREED', primary);
  expect(res.status).toBe(200);
  return s;
}

async function qrText(c: TestClient, registrationId: string) {
  return decodeQrPng((await getBinary(t, c, `/me/registrations/${registrationId}/qr.png`)).body)!;
}

describe('organisation-wide staff access (Wareed – all authorised branches)', () => {
  it('gives every active authorised Wareed branch automatically, follows authorisation and activation, and never elevates roles', async () => {
    const s = await orgStaff(branch['DEV-JED-01']!);
    const me = (await s.c.get('/staff/me')).body;
    expect(me.organization).toEqual({ code: 'WAREED', nameEn: 'Wareed Medical Laboratories', nameAr: 'مختبرات وريد الطبية' });
    const ids = me.branches.map((b: { id: string }) => b.id);
    for (const code of ['DEV-RUH-01', 'DEV-JED-01', 'DEV-DMM-01']) expect(ids).toContain(branch[code]);
    expect(ids).not.toContain(otherBranchId); // never another organisation's branch
    expect(me.branches.every((b: { viaOrganization: boolean }) => b.viaOrganization)).toBe(true);
    expect(me.branches.find((b: { id: string }) => b.id === branch['DEV-JED-01']).primary).toBe(true);
    expect((await lastAudit('staff.organization_changed'))!.target_id).toBe(s.userId);

    // A new Wareed branch is not visible until it is authorised for TRACED; then it is included with no staff change.
    const created = await admin.c.post('/admin/branches', { code: 'WAR-T01', nameEn: 'Synthetic Wareed branch', nameAr: 'فرع وريد تجريبي', cityEn: 'Riyadh', cityAr: 'الرياض' });
    expect(created.status).toBe(201);
    const newId = created.body.branch.id as string;
    expect((await myBranches(s.c)).map((b) => b.id)).not.toContain(newId);
    const auth = await admin.c.post(`/admin/branches/${newId}/authorization`, { collection: true, dropoff: false, home: false, reason: 'approved for TRACED (test)' });
    expect(auth.status).toBe(200);
    expect((await lastAudit('branch.authorization_changed'))!.target_id).toBe(newId);
    expect((await myBranches(s.c)).map((b) => b.id)).toContain(newId);

    // Deactivating removes it; withdrawing the authorisation does too. Nothing is deleted.
    expect((await admin.c.post(`/admin/branches/${newId}/status`, { active: false, reason: 'synthetic deactivation' })).status).toBe(200);
    expect((await myBranches(s.c)).map((b) => b.id)).not.toContain(newId);
    expect((await admin.c.post(`/admin/branches/${newId}/status`, { active: true, reason: 'synthetic reactivation' })).status).toBe(200);
    expect((await myBranches(s.c)).map((b) => b.id)).toContain(newId);
    expect((await admin.c.post(`/admin/branches/${newId}/authorization`, { collection: false, dropoff: false, home: false, reason: 'withdrawn (test)' })).status).toBe(200);
    expect((await lastAudit('branch.authorization_withdrawn'))!.target_id).toBe(newId);
    expect((await myBranches(s.c)).map((b) => b.id)).not.toContain(newId);
    expect((await t.db.query('SELECT 1 FROM collection_branches WHERE id = $1', [newId])).rowCount).toBe(1);

    // No privilege elevation: still a collection-only account.
    expect((await s.c.get('/admin/staff')).status).toBe(403);
    expect((await s.c.get('/admin/kits')).status).toBe(403);
    const roles = (await t.db.query<{ role_key: string }>('SELECT role_key FROM user_roles WHERE user_id = $1', [s.userId])).rows.map((r) => r.role_key);
    expect(roles).toEqual(['collection_staff']);

    // Removing the organisation removes the access (the assignment row is kept, revoked: history).
    expect((await setOrg(s.userId, null)).status).toBe(200);
    const after = (await s.c.get('/staff/me')).body;
    expect(after.organization).toBeNull();
    expect(after.branches).toEqual([]);
    expect((await t.db.query('SELECT revoked_at FROM staff_partner_assignments WHERE user_id = $1', [s.userId])).rows[0]!.revoked_at).not.toBeNull();
  });

  it('refuses other organisations, a primary branch of another organisation and edits to the assignment history', async () => {
    const s = await t.staff(['collection_staff']);
    expect((await setOrg(s.userId, 'TESTPART')).status).toBe(422);
    expect((await setOrg(s.userId, 'WAREED', otherBranchId)).body.error.code).toBe('PRIMARY_BRANCH_INVALID');
    expect((await setOrg(s.userId, null, branch['DEV-RUH-01']!)).body.error.code).toBe('PRIMARY_BRANCH_INVALID');
    const lister = await admin.c.get('/admin/staff-organizations');
    expect(lister.body.items.map((o: { code: string }) => o.code)).toEqual(['WAREED']);
    await setOrg(s.userId, 'WAREED');
    await expect(t.db.query('DELETE FROM staff_partner_assignments WHERE user_id = $1', [s.userId])).rejects.toThrow();
    await expect(t.db.query(`UPDATE staff_partner_assignments SET partner_id = (SELECT id FROM partners WHERE code = 'TESTPART') WHERE user_id = $1`, [s.userId])).rejects.toThrow();
  });
});

describe('collection at any authorised Wareed branch (preferred vs actual branch)', () => {
  it('collects at branch B for a customer who chose branch A, records both, audits it and keeps the duplicate rule', async () => {
    const s = await orgStaff();
    const cust = await customerWithRegistration(t, { branchId: branch['DEV-JED-01'] });
    const text = await qrText(cust.c, cust.registration.id);
    const v = await s.c.post('/staff/qr/validate', { code: text, branchId: branch['DEV-RUH-01'] });
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ qrValid: true, crossBranch: true, branch: { id: branch['DEV-RUH-01'] }, preferredBranch: { id: branch['DEV-JED-01'] } });
    // Privacy: age and gender only; no name, e-mail, phone, ID, date of birth or address.
    const json = JSON.stringify(v.body);
    for (const secret of [cust.email, cust.registration.patient?.lastName, '@']) if (secret) expect(json).not.toContain(secret);
    expect(Object.keys(v.body.preferredBranch).sort()).toEqual(expect.arrayContaining(['id']));

    const ready = (await s.c.post(`/staff/collection-sessions/${v.body.collectionSessionId}/identity/dev`, { outcome: 'verified' })).body;
    await linkTestKit(t, s.c, v.body.collectionSessionId);
    const done = await s.c.post(`/staff/collection-sessions/${v.body.collectionSessionId}/collect`, {
      instructionsId: ready.collectionInstructions.id, checklist: ready.collectionInstructions.checklist.map((i: { id: string }) => i.id) });
    expect(done.status).toBe(200);

    const reg = (await t.db.query<{ branch_id: string }>('SELECT branch_id FROM registrations WHERE id = $1', [cust.registration.id])).rows[0]!;
    const sample = (await t.db.query<{ branch_id: string }>('SELECT branch_id FROM samples WHERE registration_id = $1', [cust.registration.id])).rows[0]!;
    expect(reg.branch_id).toBe(branch['DEV-JED-01']); // the customer's preferred branch is kept
    expect(sample.branch_id).toBe(branch['DEV-RUH-01']); // the actual collection branch is recorded separately
    const a = await lastAudit('sample.collected');
    expect(a!.metadata).toMatchObject({ actualBranchId: branch['DEV-RUH-01'], preferredBranchId: branch['DEV-JED-01'], crossBranch: true, previousStatus: expect.any(String), newStatus: expect.any(String) });

    // Same QR again: no second collection.
    const again = await s.c.post('/staff/qr/validate', { code: text, branchId: branch['DEV-JED-01'] });
    expect(again.body).toMatchObject({ qrValid: false, reason: 'ALREADY_COLLECTED' });
  });

  it('refuses a working branch outside the staff member\'s access and any cross-organisation collection', async () => {
    const wareed = await orgStaff();
    const cust = await customerWithRegistration(t, { branchId: branch['DEV-RUH-01'] });
    const text = await qrText(cust.c, cust.registration.id);
    const outside = await wareed.c.post('/staff/qr/validate', { code: text, branchId: otherBranchId });
    expect(outside.status).toBe(403);

    const other = await t.staff(['collection_staff']);
    await assignBranch(t, other.userId, otherBranchId);
    const cross = await other.c.post('/staff/qr/validate', { code: text, branchId: otherBranchId });
    expect(cross.status).toBe(403);
    expect(cross.body.error.code).toBe('BRANCH_NOT_AUTHORIZED');
    expect(JSON.stringify(cross.body)).not.toContain(cust.email);

    // A directly assigned Wareed branch still works as before (one branch only).
    const direct = await t.staff(['collection_staff']);
    await assignBranch(t, direct.userId, branch['DEV-JED-01']!);
    expect((await direct.c.post('/staff/qr/validate', { code: text, branchId: branch['DEV-DMM-01'] })).status).toBe(403);
  });
});

describe('kits: Wareed – All Branches, dispatch destination and transfers', () => {
  async function batch(n: number) {
    const res = await admin.c.post('/admin/kits/batches', { quantity: n, note: 'synthetic test batch' });
    expect(res.status).toBe(201);
    return ((await admin.c.get(`/admin/kits?batchId=${res.body.batchId}`)).body.items as { id: string; kitId: string }[]);
  }
  const ids = (rows: { id: string }[]) => rows.map((k) => k.id);
  const identity = async (kitIds: string[]) => (await t.db.query('SELECT id, kit_code, token_hmac, token_enc FROM kits WHERE id = ANY($1::uuid[]) ORDER BY id', [kitIds])).rows;

  it('allocates to the organisation, needs a destination at dispatch and never changes Kit IDs or QR codes', async () => {
    const kits = await batch(3);
    const before = await identity(ids(kits));
    expect((await admin.c.post('/admin/kits/allocate', { kitIds: ids(kits), organizationCode: 'WAREED', branchId: branch['DEV-RUH-01'] })).status).toBe(422);
    expect((await admin.c.post('/admin/kits/allocate', { kitIds: ids(kits), organizationCode: 'TESTPART' })).status).toBe(422);
    const alloc = await admin.c.post('/admin/kits/allocate', { kitIds: ids(kits), organizationCode: 'WAREED' });
    expect(alloc.status).toBe(200);
    const rows = (await t.db.query<{ status: string; branch_id: string | null; partner: string }>(
      'SELECT k.status, k.branch_id, p.code AS partner FROM kits k JOIN partners p ON p.id = k.partner_id WHERE k.id = ANY($1::uuid[])', [ids(kits)])).rows;
    expect(rows.every((r) => r.status === 'allocated' && r.branch_id === null && r.partner === 'WAREED')).toBe(true);

    expect((await admin.c.post('/admin/kits/dispatch', { kitIds: ids(kits) })).body.error.code).toBe('KIT_DESTINATION_REQUIRED');
    expect((await admin.c.post('/admin/kits/dispatch', { kitIds: ids(kits), branchId: otherBranchId })).body.error.code).toBe('PARTNER_NOT_SELECTABLE');
    const sent = await admin.c.post('/admin/kits/dispatch', { kitIds: ids(kits), branchId: branch['DEV-DMM-01'], shipmentRef: 'SMSA 000099' });
    expect(sent.status).toBe(200);
    const after = (await t.db.query<{ status: string; branch_id: string }>('SELECT status, branch_id FROM kits WHERE id = ANY($1::uuid[])', [ids(kits)])).rows;
    expect(after.every((r) => r.status === 'dispatched' && r.branch_id === branch['DEV-DMM-01'])).toBe(true);
    expect(await identity(ids(kits))).toEqual(before);
  });

  it('transfers kits between Wareed branches with an audited event and refuses other organisations', async () => {
    const kits = await batch(2);
    expect((await admin.c.post('/admin/kits/allocate', { kitIds: ids(kits), branchId: otherBranchId })).body.error.code).toBe('PARTNER_NOT_SELECTABLE');
    expect((await admin.c.post('/admin/kits/allocate', { kitIds: ids(kits), branchId: branch['DEV-JED-01'] })).status).toBe(200);
    const before = await identity(ids(kits));
    expect((await admin.c.post('/admin/kits/transfer', { kitIds: ids(kits), toBranchId: otherBranchId, reason: 'synthetic transfer' })).status).toBe(422);
    const moved = await admin.c.post('/admin/kits/transfer', { kitIds: ids(kits), toBranchId: branch['DEV-RUH-01'], reason: 'synthetic transfer' });
    expect(moved.status).toBe(200);
    expect(moved.body.changed).toBe(2);
    const ev = (await t.db.query<{ from_branch_id: string; branch_id: string }>(
      `SELECT from_branch_id, branch_id FROM kit_events WHERE kit_id = ANY($1::uuid[]) AND event_type = 'transferred'`, [ids(kits)])).rows;
    expect(ev).toHaveLength(2);
    expect(ev.every((e) => e.from_branch_id === branch['DEV-JED-01'] && e.branch_id === branch['DEV-RUH-01'])).toBe(true);
    expect((await lastAudit('kit.transferred'))!.outcome).toBe('success');
    expect(await identity(ids(kits))).toEqual(before);
    const list = await admin.c.get('/admin/kits/branches');
    expect(list.body.organizations.map((o: { code: string }) => o.code)).toEqual(['WAREED']);
    expect(list.body.items.map((b: { id: string }) => b.id)).not.toContain(otherBranchId);
  });
});

describe('branch directory import (docs/wareed/wareed-branches.json)', () => {
  const file = JSON.parse(readFileSync(path.resolve('docs/wareed/wareed-branches.json'), 'utf8')) as DirectoryFile;

  it('dry run writes nothing; the import adds inactive unauthorised branches once; re-runs are idempotent; missing branches are flagged, never deleted', async () => {
    const count = async () => Number((await t.db.query(`SELECT count(*) FROM collection_branches b JOIN partners p ON p.id = b.partner_id WHERE p.code = 'WAREED'`)).rows[0]!.count);
    // Two records from the earlier Phase 9 CSV (no reference): one is the same branch with a status suffix in its name,
    // the other matches nothing and must be kept as it is, for review.
    const sample = file.branches[5]!;
    await t.db.query(
      `INSERT INTO collection_branches (code, partner_id, name_en, name_ar, city_en, city_ar, active, source_ref)
       VALUES ('WAR-T900', (SELECT id FROM partners WHERE code = 'WAREED'), 'Earlier record', $1, $2, $3, false, 'T900'),
              ('WAR-T901', (SELECT id FROM partners WHERE code = 'WAREED'), 'Earlier unmatched record', 'فرع تجريبي غير منشور', 'Riyadh', 'الرياض', false, 'T901')`,
      [`${sample.name_ar} - ٢٤ ساعة`, sample.city_en, sample.city_ar]);
    const start = await count();
    const dry = await importBranchDirectory(t.db, file, { dryRun: true });
    expect(dry.read).toBe(102);
    expect(dry.problems).toEqual([]);
    expect(dry.updated.find((u) => u.code === 'WAR-T900')).toMatchObject({ externalRef: sample.external_ref, how: expect.stringContaining('Arabic name') });
    expect(dry.earlierNotMatched.map((u) => u.code)).toEqual(['WAR-T901']);
    expect(dry.added).toHaveLength(101);
    expect(await count()).toBe(start);

    const first = await importBranchDirectory(t.db, file);
    expect(first.added.length).toBe(dry.added.length);
    expect(await count()).toBe(start + first.added.length);
    const imported = (await t.db.query<{ active: boolean; traced_collection: boolean; traced_dropoff: boolean; traced_home: boolean; code: string }>(
      'SELECT active, traced_collection, traced_dropoff, traced_home, code FROM collection_branches WHERE external_ref IS NOT NULL')).rows;
    expect(imported).toHaveLength(102);
    expect(imported.every((b) => !b.active && !b.traced_collection && !b.traced_dropoff && !b.traced_home && /^WAR-(\d{3}|T900)$/.test(b.code))).toBe(true); // the adopted record keeps its permanent code
    expect((await lastAudit('branch.directory_imported'))!.metadata).toMatchObject({ partner: 'WAREED', read: 102 });

    const again = await importBranchDirectory(t.db, file);
    expect(again).toMatchObject({ added: [], updated: [], noLongerListed: [], unchanged: 102 });

    // An administrator activates one; a later listing renames another and drops a third.
    const [kept, renamed, dropped] = file.branches as DirectoryFile['branches'];
    await t.db.query('UPDATE collection_branches SET active = true, traced_collection = true WHERE external_ref = $1', [kept!.external_ref]);
    const next: DirectoryFile = { ...file, branches: file.branches.filter((b) => b.external_ref !== dropped!.external_ref).map((b) => (b.external_ref === renamed!.external_ref ? { ...b, name_en: `${b.name_en} (renamed)` } : b)) };
    const report = await importBranchDirectory(t.db, next);
    expect(report.updated.map((u) => u.externalRef)).toEqual([renamed!.external_ref]);
    expect(report.updated[0]!.fields).toEqual(['name_en']);
    expect(report.noLongerListed.map((u) => u.externalRef)).toEqual([dropped!.external_ref]);
    const flagged = (await t.db.query('SELECT source_missing_since, active FROM collection_branches WHERE external_ref = $1', [dropped!.external_ref])).rows[0]!;
    expect(flagged.source_missing_since).not.toBeNull();
    const stillOn = (await t.db.query('SELECT active, traced_collection FROM collection_branches WHERE external_ref = $1', [kept!.external_ref])).rows[0]!;
    expect(stillOn).toEqual({ active: true, traced_collection: true }); // the import never touches activation or authorisation

    const back = await importBranchDirectory(t.db, file);
    expect(back.relisted.map((u) => u.externalRef)).toEqual([dropped!.external_ref]);
    // Clean-up for later tests in this file: the activated directory branch goes back to inactive.
    await t.db.query('UPDATE collection_branches SET active = false, traced_collection = false WHERE external_ref = $1', [kept!.external_ref]);
  });
});

describe('customer branch choice', () => {
  it('offers Wareed only, active authorised branches only, and refuses an unauthorised branch', async () => {
    const cust = await t.customer();
    const form = (await cust.c.get('/me/registration-form?locale=en')).body;
    expect(form.partners.map((p: { code: string }) => p.code)).toEqual(['WAREED']);
    const ids = form.branches.map((b: { id: string }) => b.id);
    expect(ids).toContain(branch['DEV-RUH-01']);
    expect(ids).not.toContain(otherBranchId);
    expect(form.branches.every((b: { partner: string; services: { collection: boolean; dropoff: boolean } }) => b.partner === 'WAREED' && (b.services.collection || b.services.dropoff))).toBe(true);
    expect(form.branches.every((b: { hours: unknown }) => b.hours === null)).toBe(true); // nothing verified: no hours shown

    const inactive = (await t.db.query<{ id: string }>('SELECT id FROM collection_branches WHERE external_ref IS NOT NULL LIMIT 1')).rows[0];
    if (inactive) {
      expect(ids).not.toContain(inactive.id);
      expect((await register(cust.c, { branchId: inactive.id })).status).toBe(422);
    }
    expect((await register(cust.c, { branchId: otherBranchId })).status).toBe(422);
  });
});
