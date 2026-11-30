import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { importPartnerBranches } from '../src/modules/identifiers/branch-import.ts';
import { assignBranch, decodeQrPng, getBinary, register } from './helpers/registration.ts';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

// Phase 9 Milestone 2: customer-facing Wareed branch directory (restricted pilot preview). Synthetic customers.
let t: TestEnv;
let dev: Record<string, string>;

beforeAll(async () => {
  t = await setupTestApp();
  await importPartnerBranches(t.db, 'WAREED', readFileSync(path.resolve('docs/phase-9/wareed-branch-directory.csv'), 'utf8'));
  dev = Object.fromEntries((await t.db.query<{ code: string; id: string }>(`SELECT code, id FROM collection_branches WHERE code LIKE 'DEV-%'`)).rows.map((r) => [r.code, r.id]));
}, 120_000);
afterAll(async () => t.close());

const directoryBranch = async (region: string) =>
  (await t.db.query<{ id: string; name_ar: string; map_url: string }>(`SELECT id, name_ar, map_url FROM collection_branches WHERE source_ref IS NOT NULL AND city_en = $1 ORDER BY source_ref LIMIT 1`, [region])).rows[0]!;

describe('Wareed directory preview in the customer registration', () => {
  it('off: customers see the operational branches; a directory branch is refused (inactive)', async () => {
    t.config.branchDirectory = false;
    const cu = await t.customer();
    const form = (await cu.c.get('/me/registration-form?locale=en')).body;
    expect(form.branchMode).toBe('operational');
    expect(form.directory).toBeUndefined();
    const res = await register(cu.c, { branchId: (await directoryBranch('Riyadh')).id });
    expect(res.body.error.code).toBe('INVALID_BRANCH');
  });

  it('on: 83 Wareed branches by region and area, Arabic names and map links; no [DEV] names anywhere the customer looks', async () => {
    t.config.branchDirectory = true;
    const cu = await t.customer();
    const form = (await cu.c.get('/me/registration-form?locale=en')).body;
    expect(form.branchMode).toBe('directory_preview');
    expect(form.branches).toEqual([]);
    expect(form.directory).toHaveLength(83);
    expect(new Set(form.directory.map((b: { region: string }) => b.region))).toEqual(new Set(['Riyadh', 'Central Region', 'Western Region', 'Eastern Region', 'Southern Region', 'Northern Region']));
    expect(form.directory.every((b: { mapUrl: string; nameAr: string }) => b.mapUrl.startsWith('https://') && /[؀-ۿ]/.test(b.nameAr))).toBe(true);
    expect(JSON.stringify(form)).not.toMatch(/\[DEV\]|DEV-/);

    const west = await directoryBranch('Western Region');
    const res = await register(cu.c, { branchId: west.id });
    expect(res.status).toBe(201);
    const row = (await t.db.query(`SELECT b.code, r.preferred_branch_id FROM registrations r JOIN collection_branches b ON b.id = r.branch_id WHERE r.id = $1`, [res.body.registration.id])).rows[0];
    expect(row).toEqual({ code: 'DEV-JED-01', preferred_branch_id: west.id }); // routed to the synthetic test branch of the region
    const detail = (await cu.c.get(`/me/registrations/${res.body.registration.id}`)).body.registration;
    expect(detail.branch).toMatchObject({ nameAr: west.name_ar, pilotPreview: true, mapUrl: west.map_url });
    const list = (await cu.c.get('/me/registrations')).body;
    for (const body of [JSON.stringify(detail), JSON.stringify(list)]) expect(body).not.toMatch(/\[DEV\]|DEV-JED|تجريبي\] فرع/);
    await t.settleMail();
    const mail = t.mailer.lastTo(cu.email, 'registration_confirmation');
    expect(mail?.data.branchName).toBe(west.name_ar);
    expect(String(mail?.data.branchAddress)).toMatch(/not yet authorised for TRACED/);
    // The real branch stays inactive and unauthorised.
    const real = (await t.db.query('SELECT active, traced_collection, traced_dropoff, traced_home FROM collection_branches WHERE id = $1', [west.id])).rows[0];
    expect(real).toEqual({ active: false, traced_collection: false, traced_dropoff: false, traced_home: false });

    // Synthetic collection still works through the test branch.
    const staff = await t.staff(['collection_staff']);
    await assignBranch(t, staff.userId, dev['DEV-JED-01']!);
    const qr = decodeQrPng((await getBinary(t, cu.c, `/me/registrations/${res.body.registration.id}/qr.png`)).body)!;
    expect((await staff.c.post('/staff/qr/validate', { code: qr, branchId: dev['DEV-JED-01'] })).status).toBe(200);

    // Riyadh and other regions go to the Riyadh test branch; Eastern to Dammam.
    for (const [region, code] of [['Riyadh', 'DEV-RUH-01'], ['Southern Region', 'DEV-RUH-01'], ['Eastern Region', 'DEV-DMM-01']] as const) {
      const r2 = await register((await t.customer()).c, { branchId: (await directoryBranch(region)).id });
      expect((await t.db.query(`SELECT b.code FROM registrations r JOIN collection_branches b ON b.id = r.branch_id WHERE r.id = $1`, [r2.body.registration.id])).rows[0].code).toBe(code);
    }
    t.config.branchDirectory = false;
  });

  it('production refuses the directory preview switch', () => {
    const base = { DATABASE_URL: 'postgres://x', TOKEN_HMAC_KEY: randomBytes(32).toString('base64'), DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
    const prod = { ...base, NODE_ENV: 'production', APP_ORIGIN: 'https://www.example.com', MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_test', MAIL_FROM: 'x@example.com', TRUSTED_PROXY_HOPS: '2', INTERNAL_CRON_SECRET: 'c'.repeat(40) };
    expect(() => loadConfig({ ...prod, PILOT_BRANCH_DIRECTORY: 'true' })).toThrow(/PILOT_BRANCH_DIRECTORY/);
    expect(loadConfig({ ...base, APP_ORIGIN: 'http://localhost:8787', PILOT_BRANCH_DIRECTORY: 'true' }).branchDirectory).toBe(true);
  });
});
