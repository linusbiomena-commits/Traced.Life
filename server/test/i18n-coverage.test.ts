import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KINDS } from '../src/modules/admin/email.routes.ts';
import { ROLES } from '../src/modules/rbac/catalogue.ts';
import { TEMPLATES } from '../src/modules/mail/templates.ts';

// Every code the server can hand to a staff screen (roles, e-mail kinds, audit actions) has an English and an
// Arabic label, so no screen falls back to showing a raw internal code. Internal identifiers are unchanged.

const root = join(import.meta.dirname, '..', '..');
const load = async (l: string) => (await import(join(root, 'dist/portal/js/i18n', `${l}.js`))).default as Record<string, string>;
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const missing = (dict: Record<string, string>, keys: string[]) => keys.filter((k) => !dict[k]?.trim());

describe('bilingual label coverage', () => {
  it('EN and AR have the same keys', async () => {
    const [en, ar] = [await load('en'), await load('ar')];
    expect(Object.keys(en).filter((k) => !k.includes('#') && !(k in ar))).toEqual([]); // plural variants are per language
    expect(Object.keys(ar).filter((k) => !k.includes('#') && !(k in en))).toEqual([]);
  });

  it('every role, e-mail kind and audit action has an EN and AR label', async () => {
    const actions = new Set<string>();
    for (const f of walk(join(root, 'server/src')).filter((f) => f.endsWith('.ts'))) {
      for (const m of readFileSync(f, 'utf8').matchAll(/\baction: '([a-z_]+\.[a-z_.]+)'/g)) actions.add(m[1]!);
    }
    expect(actions.size).toBeGreaterThan(100);
    const keys = [
      ...Object.keys(ROLES).map((r) => `admin.role.${r}`), 'admin.role.scheduler',
      ...Object.keys(TEMPLATES).map((k) => `admin.emailKind.${k}`),
      ...[...actions].map((a) => `admin.audit.action.${a}`),
    ];
    for (const l of ['en', 'ar']) expect(missing(await load(l), keys), l).toEqual([]);
  });

  it('the e-mail monitor and staff role filter offer every kind and role the server accepts', () => {
    expect([...KINDS].sort()).toEqual(Object.keys(TEMPLATES).sort());
    const emails = readFileSync(join(root, 'dist/portal/js/pages/admin-emails.js'), 'utf8');
    for (const k of KINDS) expect(emails).toContain(`'${k}'`);
    const staffEnum = /const staffRole = z\.enum\(\[([^\]]+)\]/.exec(readFileSync(join(root, 'server/src/modules/admin/staff.routes.ts'), 'utf8'))![1]!.match(/'([a-z_]+)'/g)!.map((s) => s.slice(1, -1));
    const common = readFileSync(join(root, 'dist/portal/js/pages/admin-common.js'), 'utf8');
    const filter = /export const STAFF_ROLES = \[([^\]]+)\]/.exec(common)![1]!.match(/'([a-z_]+)'/g)!.map((s) => s.slice(1, -1));
    expect(filter.sort()).toEqual(staffEnum.sort());
  });
});
