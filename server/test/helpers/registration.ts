import { randomUUID } from 'node:crypto';
import jsQRModule from 'jsqr';
import { PNG } from 'pngjs';
import { riyadhToday } from '../../src/modules/registrations/rules.ts';
import type { TestClient, TestEnv } from './test-app.ts';

export function yearsAgo(years: number, extraDays = 0): string {
  const [y, m, d] = riyadhToday().split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y - years, m - 1, d - extraDays)).toISOString().slice(0, 10);
}

/** A valid registration body for the given relationship (defaults: a 7-year-old child). */
/** Synthetic home location (a public landmark in Riyadh, not a home) sent with every Wareed home-visit order. */
export const TEST_HOME_LOCATION = { latitude: 24.711667, longitude: 46.674167, accuracyM: 25, mapUrl: null, directions: 'Synthetic test location' };

export async function registrationBody(c: TestClient, overrides: Record<string, unknown> = {}) {
  const f = (await c.get('/me/registration-form?locale=en')).body as { branches: { id: string }[]; consents: { id: string; type: string }[] };
  const relationship = (overrides.relationship as string) ?? 'child';
  const types = relationship === 'self'
    ? ['privacy_policy', 'sample_collection_consent', 'accuracy_declaration']
    : ['privacy_policy', 'sample_collection_consent', 'accuracy_declaration', 'guardian_authorization'];
  const contact = (overrides.contact as { fullName: string } | undefined) ?? { fullName: 'Fatimah Al-Harbi', phone: '0551234567' };
  // Phase 9 Milestone 2: with PILOT_CONSENT_PACK the signed consent pack replaces the legacy documents.
  const pack = (f as { consentPack?: { id: string; contentSha256: string; questionnaire?: { residence?: unknown } } }).consentPack;
  const consents = pack
    ? {
      consentDocumentIds: [],
      consentPack: {
        packVersionId: pack.id, contentSha256: pack.contentSha256,
        required: { C1: true, C2: true, C3: true, C4: true }, optional: { O1: false, O2: true, O3: false }, declaration: true,
        signatureName: contact.fullName,
        guardian: relationship === 'self' ? null : { relationship: 'mother', childAgreement: 'yes' },
      },
    }
    : { consentDocumentIds: f.consents.filter((d) => types.includes(d.type)).map((d) => d.id) };
  // Milestone 4 correction: with the consent pack, the required questionnaire + residence are part of the order.
  const questionnaire = pack ? {
    questionnaire: {
      sample: { postalCode: '12286', hairTreatments4w: { answer: 'no' }, hairProducts48h: 'no' },
      // The r2 draft asks for the current residence; the approved v1.0 has no residence section.
      ...(pack.questionnaire?.residence ? { residence: { country: 'SA', regionId: 'SA-01', cityId: 'SA-01-riyadh', district: null } } : {}),
      lifestyle: null,
    },
  } : {};
  return {
    relationship,
    patient: { firstName: 'Layla', lastName: 'Al-Harbi', dateOfBirth: yearsAgo(7, 40), gender: 'female' },
    contact,
    branchId: (f.branches[0] ?? (f as { directory?: { id: string }[] }).directory?.[0])!.id,
    ...consents,
    ...questionnaire,
    ...(overrides.collectionMethod === 'wareed_home' && !('homeLocation' in overrides) ? { homeLocation: TEST_HOME_LOCATION } : {}),
    ...overrides,
  };
}

export async function register(c: TestClient, overrides: Record<string, unknown> = {}, key: string = randomUUID()) {
  return c.post('/me/registrations', await registrationBody(c, overrides), { headers: { 'idempotency-key': key } });
}

/** Creates a verified customer with one registration; returns everything a test needs. */
export async function customerWithRegistration(t: TestEnv, overrides: Record<string, unknown> = {}) {
  const cust = await t.customer();
  const res = await register(cust.c, overrides);
  if (res.status !== 201) throw new Error(`registration failed: ${JSON.stringify(res.body)}`);
  return { ...cust, registration: res.body.registration };
}

/** Decodes a QR code from a PNG buffer. */
// jsqr is CommonJS; under NodeNext its default export arrives as the module object.
type JsQr = (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null;
const jsQR: JsQr = ((jsQRModule as unknown as { default?: JsQr }).default ?? (jsQRModule as unknown as JsQr));

export function decodeQrPng(buf: Buffer): string | null {
  const png = PNG.sync.read(buf);
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
}

/** Raw binary response (for image downloads) using the client's cookie. */
export async function getBinary(t: TestEnv, c: TestClient, path: string) {
  const res = await t.app.request(`/api/v1${path}`, { headers: c.cookie ? { cookie: c.cookie, origin: 'http://localhost:8787' } : {} });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
}

export async function assignBranch(t: TestEnv, userId: string, branchId: string) {
  await t.db.query('INSERT INTO staff_branch_assignments (user_id, branch_id) VALUES ($1, $2)', [userId, branchId]);
}
