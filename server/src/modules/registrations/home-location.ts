import type { Deps } from '../../context.ts';
import type { Queryable } from '../../db/pool.ts';
import { decrypt, encrypt } from '../../lib/crypto.ts';
import { AppError } from '../../lib/errors.ts';

// Owner decision 7 Dec 2026: a Wareed home visit needs the customer's home location — a device pin (browser location,
// with the customer's permission) or a map link — plus optional address / directions. Stored encrypted with the order;
// shown only to LinusBio MENA staff with full registration access and to the order's branch staff who arrange or carry
// out home visits. Never sent to the laboratory, never in e-mails or exports.

export type HomeLocationInput = { latitude?: number | null; longitude?: number | null; accuracyM?: number | null; mapUrl?: string | null; directions?: string | null };
export type HomeLocation = { source: 'device' | 'map_link'; latitude: number | null; longitude: number | null; accuracyM: number | null; mapUrl: string | null; directions: string | null };

/** Map links accepted (https only): Google Maps and Apple Maps share links. */
const MAP_HOSTS = [/^(www\.)?google\.[a-z.]{2,6}$/, /^maps\.google\.[a-z.]{2,6}$/, /^maps\.app\.goo\.gl$/, /^goo\.gl$/, /^maps\.apple\.com$/];

const invalid = (field: string) => new AppError(422, 'HOME_LOCATION_REQUIRED', 'Share your home location (current location or a map link) for a Wareed home visit.', { fields: [{ path: `homeLocation.${field}`, code: 'required' }] });

export function normaliseHomeLocation(input: HomeLocationInput | null | undefined): HomeLocation {
  if (!input) throw invalid('mapUrl');
  const lat = typeof input.latitude === 'number' ? input.latitude : null;
  const lng = typeof input.longitude === 'number' ? input.longitude : null;
  const hasPin = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
  let mapUrl: string | null = null;
  const raw = (input.mapUrl ?? '').trim();
  if (raw) {
    let u: URL;
    try { u = new URL(raw); } catch { throw new AppError(422, 'HOME_LOCATION_LINK_INVALID', 'Paste a Google Maps or Apple Maps link.', { fields: [{ path: 'homeLocation.mapUrl', code: 'invalid' }] }); }
    const mapsPath = u.hostname.startsWith('google.') || u.hostname.startsWith('www.google.') ? u.pathname.startsWith('/maps') : u.hostname !== 'goo.gl' || u.pathname.startsWith('/maps');
    if (u.protocol !== 'https:' || !MAP_HOSTS.some((re) => re.test(u.hostname)) || !mapsPath || raw.length > 500) {
      throw new AppError(422, 'HOME_LOCATION_LINK_INVALID', 'Paste a Google Maps or Apple Maps link.', { fields: [{ path: 'homeLocation.mapUrl', code: 'invalid' }] });
    }
    mapUrl = u.toString();
  }
  if (!hasPin && !mapUrl) throw invalid('mapUrl');
  const directions = (input.directions ?? '').replace(/\s+/g, ' ').trim().slice(0, 500) || null;
  const acc = typeof input.accuracyM === 'number' && Number.isFinite(input.accuracyM) && input.accuracyM >= 0 ? Math.round(Math.min(input.accuracyM, 100000)) : null;
  return {
    source: hasPin ? 'device' : 'map_link',
    latitude: hasPin ? Math.round(lat! * 1e6) / 1e6 : null, longitude: hasPin ? Math.round(lng! * 1e6) / 1e6 : null,
    accuracyM: hasPin ? acc : null, mapUrl, directions,
  };
}

const ctx = (registrationId: string) => `home_visit_locations:${registrationId}`;

export async function saveHomeLocation(tx: Queryable, deps: Deps, registrationId: string, loc: HomeLocation): Promise<void> {
  await tx.query('INSERT INTO home_visit_locations (registration_id, source, location_enc) VALUES ($1, $2, $3)',
    [registrationId, loc.source, encrypt(deps.config.dataEncryptionKey, JSON.stringify(loc), ctx(registrationId))]);
}

/** The stored home location with a map link to open (null when the order has none). */
export async function readHomeLocation(db: Queryable, deps: Deps, registrationId: string): Promise<(HomeLocation & { openUrl: string }) | null> {
  const row = (await db.query<{ location_enc: string }>('SELECT location_enc FROM home_visit_locations WHERE registration_id = $1', [registrationId])).rows[0];
  if (!row) return null;
  const loc = JSON.parse(decrypt(deps.config.dataEncryptionKey, row.location_enc, ctx(registrationId))) as HomeLocation;
  const openUrl = loc.latitude !== null && loc.longitude !== null ? `https://www.google.com/maps/search/?api=1&query=${loc.latitude},${loc.longitude}` : loc.mapUrl!;
  return { ...loc, openUrl };
}
