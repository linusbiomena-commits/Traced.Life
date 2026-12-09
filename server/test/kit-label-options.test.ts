// 7 Dec 2026: the admin portal's QR layouts (22.6 mm original, 18 / 15 / 12 mm, flag A / B) and printer resolutions
// (exact, 203, 300 DPI) for physical testing on the 45 x 25 mm label. Omitted = the unchanged default layout.
// Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestEnv } from './helpers/test-app.ts';

let t: TestEnv;
let admin: Awaited<ReturnType<TestEnv['mfaStaff']>>;
let ids: string[] = [];
let firstKitId = '';

beforeAll(async () => {
  t = await setupTestApp();
  admin = await t.mfaStaff(['admin']);
  const batch = await admin.c.post('/admin/kits/batches', { quantity: 3, note: 'label layout test' });
  firstKitId = batch.body.firstKitId;
  const items = ((await admin.c.get(`/admin/kits?batchId=${batch.body.batchId}`)).body.items as { id: string; kitId: string }[])
    .sort((a, b) => a.kitId.localeCompare(b.kitId));
  ids = items.map((k) => k.id);
  expect(items[0]!.kitId).toBe(firstKitId);
}, 120_000);
afterAll(async () => t.close());

const post = (path: string, body: Record<string, unknown>) => t.app.request(`/api/v1${path}`, {
  method: 'POST', headers: { cookie: admin.c.cookie!, origin: 'http://localhost:8787', 'content-type': 'application/json', 'x-csrf-token': admin.c.csrf ?? '' }, body: JSON.stringify(body) });
const getRaw = (path: string) => t.app.request(`/api/v1${path}`, { headers: { cookie: admin.c.cookie! } });
const prints = async (id: string) => (await t.db.query<{ n: number }>('SELECT count(*)::int AS n FROM kit_label_prints WHERE kit_id = $1', [id])).rows[0]!.n;
const lastAudit = async () => (await t.db.query(`SELECT action, metadata FROM audit_logs WHERE action IN ('kit.label_printed', 'kit.label_reprinted') ORDER BY chain_seq DESC LIMIT 1`)).rows[0];

describe('kit label QR layouts and printer resolutions (45 x 25 mm)', () => {
  it('lists every layout with its actual QR size at every resolution', async () => {
    const r = await admin.c.get(`/admin/kits/labels?ids=${ids[0]}`);
    expect(r.status).toBe(200);
    expect(r.body.layoutSizes).toEqual(['45x25']);
    expect(r.body.resolutions).toEqual(['exact', '203', '300']);
    const by = Object.fromEntries((r.body.layouts as { id: string }[]).map((l) => [l.id, l])) as Record<string, any>;
    expect(Object.keys(by)).toEqual(['original', 'qr18', 'qr15', 'qr12', 'qr8', 'qr6', 'flagA', 'flagB']);
    expect(by.original.nominalMm).toBe(22.6);
    expect(by.qr18.resolutions.exact.drawnMm).toBe(18);
    expect(by.qr18.resolutions['203']).toMatchObject({ drawnMm: 16.89, dotsPerModule: 3 });
    expect(by.qr15.resolutions['300']).toMatchObject({ drawnMm: 11.43, dotsPerModule: 3 });
    expect(by.flagB).toMatchObject({ flag: true, nominalMm: 17, tubePanelMm: 9, flagPanelMm: 18 });
    // 9 Dec 2026: 8 mm and 6 mm wrap-around layouts (three copies round the 15 mm tube); printer alignment never enlarges.
    expect(by.qr8).toMatchObject({ nominalMm: 8, flag: false, wrap: true, copies: 3 });
    expect(by.qr8.resolutions).toMatchObject({ exact: { drawnMm: 8 }, 203: { drawnMm: 5.63, dotsPerModule: 1 }, 300: { drawnMm: 7.62, dotsPerModule: 2 } });
    expect(by.qr6).toMatchObject({ nominalMm: 6, flag: false, wrap: true, copies: 3 });
    expect(by.qr6.resolutions).toMatchObject({ exact: { drawnMm: 6 }, 203: { drawnMm: 5.63, dotsPerModule: 1 }, 300: { drawnMm: 3.81, dotsPerModule: 1 } });
    expect(by.qr12).not.toHaveProperty('wrap');
    expect(JSON.stringify(r.body)).not.toMatch(/k1_[A-Za-z0-9_-]{43}/); // geometry never carries a real token
  });

  it('downloads the chosen layout, records the print with the layout and resolution, keeps the Kit ID', async () => {
    const res = await post('/admin/kits/labels.pdf', { kitIds: [ids[0]], size: '45x25', layout: 'qr12', resolution: '203' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain(`TRACED-kit-labels-45x25-qr12-203dpi-${firstKitId}.pdf`);
    const pdf = Buffer.from(await res.arrayBuffer()).toString('latin1');
    expect(pdf).toContain('/MediaBox [0 0 127.559 70.866]');
    expect(pdf).toContain(`(${firstKitId}) Tj`);
    expect(pdf).not.toMatch(/k1_/);
    expect(await prints(ids[0]!)).toBe(1);
    expect((await lastAudit()).metadata).toMatchObject({ kits: 1, size: '45x25', layout: 'qr12', resolution: '203' });
    // a reprint in another layout still needs a reason
    expect((await post('/admin/kits/labels.pdf', { kitIds: [ids[0]], size: '45x25', layout: 'flagA' })).status).toBe(422);
    const flag = await post('/admin/kits/labels.pdf', { kitIds: [ids[0]], size: '45x25', layout: 'flagA', reason: 'flag label physical test' });
    expect(flag.status).toBe(200);
    expect(Buffer.from(await flag.arrayBuffer()).toString('latin1').match(new RegExp(`\\(${firstKitId}\\) Tj`, 'g'))).toHaveLength(3);
  });

  it('original + exact is the unchanged default: same PDF as no options, nothing extra in the audit', async () => {
    const a = await post('/admin/kits/labels.pdf', { kitIds: [ids[1]], size: '45x25' });
    const auditA = (await lastAudit()).metadata;
    const b = await post('/admin/kits/labels.pdf', { kitIds: [ids[1]], size: '45x25', layout: 'original', resolution: 'exact', reason: 'compare default layout' });
    expect(Buffer.from(await a.arrayBuffer()).equals(Buffer.from(await b.arrayBuffer()))).toBe(true);
    expect(auditA).not.toHaveProperty('layout');
    expect(auditA).not.toHaveProperty('resolution');
  });

  it('records a browser print with the layout, for one kit or several', async () => {
    const r = await post('/admin/kits/label-print', { kitIds: [ids[2]], size: '45x25', layout: 'flagB', resolution: '300' });
    expect(r.status).toBe(200);
    expect((await lastAudit()).metadata).toMatchObject({ kits: 1, layout: 'flagB', resolution: '300' });
    const bulk = await post('/admin/kits/label-print', { kitIds: ids, size: '45x25', layout: 'qr15', resolution: 'exact', reason: 'bulk physical test' });
    expect(bulk.status).toBe(200);
    expect(await bulk.json()).toMatchObject({ printed: 3 });
  });

  it('8 mm and 6 mm: PDF download and browser print record the layout and resolution in the audit history', async () => {
    for (const [layout, resolution] of [['qr8', 'exact'], ['qr8', '203'], ['qr8', '300'], ['qr6', 'exact'], ['qr6', '203'], ['qr6', '300']] as const) {
      const res = await post('/admin/kits/labels.pdf', { kitIds: [ids[1]], size: '45x25', layout, resolution, reason: `wrap test ${layout} ${resolution}` });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toContain(`TRACED-kit-labels-45x25-${layout}${resolution === 'exact' ? '' : `-${resolution}dpi`}-`);
      const pdf = Buffer.from(await res.arrayBuffer()).toString('latin1');
      expect(pdf.match(/\(TRC-SA-\d+\) Tj/g)).toHaveLength(3); // the Kit ID once per copy
      expect(pdf).not.toMatch(/k[12]_[A-Za-z0-9_-]{43}/);
      expect((await lastAudit())).toMatchObject({ action: 'kit.label_reprinted', metadata: { kits: 1, size: '45x25', layout, resolution } });
      const pr = await post('/admin/kits/label-print', { kitIds: [ids[1]], size: '45x25', layout, resolution, reason: `browser print ${layout} ${resolution}` });
      expect(pr.status).toBe(200);
      expect((await lastAudit()).metadata).toMatchObject({ layout, resolution });
    }
    const svg = await (await getRaw(`/admin/kits/${ids[1]}/label.svg?size=45x25&layout=qr6&resolution=300`)).text();
    expect(svg.match(/<text /g)).toHaveLength(6);
    expect((await post('/admin/kits/labels.pdf', { kitIds: [ids[1]], size: '50x30', layout: 'qr8', reason: 'wrong size test' })).status).toBe(422);
  });

  it('rejects layouts on other sizes and unknown options', async () => {
    const bad = await post('/admin/kits/labels.pdf', { kitIds: [ids[0]], size: '50x30', layout: 'qr12', reason: 'wrong size test' });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(await bad.json())).toContain('LABEL_LAYOUT_INVALID');
    expect((await post('/admin/kits/labels.pdf', { kitIds: [ids[0]], size: '50x30', resolution: '203', reason: 'wrong size test' })).status).toBe(422);
    expect((await post('/admin/kits/labels.pdf', { kitIds: [ids[0]], size: '45x25', layout: 'qr10', reason: 'unknown layout' })).status).toBe(422);
    expect((await post('/admin/kits/label-print', { kitIds: [ids[0]], size: '45x25', resolution: '600', reason: 'unknown dpi' })).status).toBe(422);
  });

  it('previews one label as an SVG at its physical size, without recording a print', async () => {
    const before = await prints(ids[0]!);
    const res = await getRaw(`/admin/kits/${ids[0]}/label.svg?size=45x25&layout=flagB&resolution=203`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const svg = await res.text();
    expect(svg).toContain('width="45mm" height="25mm"');
    expect(svg).toContain(`>${firstKitId}</text>`);
    expect(svg).not.toMatch(/k1_/);
    expect(await prints(ids[0]!)).toBe(before);
    expect((await getRaw(`/admin/kits/${ids[0]}/label.svg?size=50x30`)).status).toBe(200);
    expect((await getRaw(`/admin/kits/${ids[0]}/label.svg?size=50x30&layout=qr12`)).status).toBe(422);
    expect((await getRaw(`/admin/kits/${ids[0]}/label.svg?size=45x25&layout=nope`)).status).toBe(422);
    expect((await getRaw('/admin/kits/00000000-0000-4000-8000-000000000000/label.svg?size=45x25')).status).toBe(404);
  });

  it('is for kit administrators only', async () => {
    const staff = await t.staff(['collection_staff']);
    expect((await t.app.request(`/api/v1/admin/kits/${ids[0]}/label.svg?size=45x25&layout=qr12`, { headers: { cookie: staff.c.cookie! } })).status).toBe(403);
    expect((await t.app.request(`/api/v1/admin/kits/${ids[0]}/label.svg?size=45x25`)).status).toBe(401);
  });
});
