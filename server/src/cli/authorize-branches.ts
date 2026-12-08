import { parseArgs } from 'node:util';
import { createPool } from '../db/pool.ts';
import { authorizePartnerBranches } from '../modules/identifiers/branch-authorize.ts';

// Owner-approved bulk activation + TRACED authorisation of a partner's branches (audited per branch, one transaction).
// Always run --dry-run first. Services are only added, never removed; excluded branches are left untouched.
//   node --import tsx server/src/cli/authorize-branches.ts --partner WAREED --services collection,dropoff \
//     --exclude <external_ref>[,<external_ref>...] --reason "<approval reference>" (--dry-run | --apply)
const { values } = parseArgs({ options: {
  partner: { type: 'string' }, services: { type: 'string' }, exclude: { type: 'string', default: '' }, reason: { type: 'string' },
  'dry-run': { type: 'boolean', default: false }, apply: { type: 'boolean', default: false },
} });
const services = new Set((values.services ?? '').split(',').map((s) => s.trim()).filter(Boolean));
const unknown = [...services].filter((s) => !['collection', 'dropoff', 'home'].includes(s));
if (!values.partner || !values.reason || !services.size || unknown.length || values['dry-run'] === values.apply || !process.env.DATABASE_URL) {
  console.error('Usage: authorize-branches --partner <CODE> --services collection,dropoff[,home] [--exclude ref,...] --reason "..." (--dry-run | --apply)   (needs DATABASE_URL)');
  process.exit(2);
}
const db = createPool(process.env.DATABASE_URL, 2);
try {
  const r = await authorizePartnerBranches(db, {
    partnerCode: values.partner,
    services: { collection: services.has('collection'), dropoff: services.has('dropoff'), home: services.has('home') },
    excludeExternalRefs: values.exclude!.split(',').map((s) => s.trim()).filter(Boolean),
    reason: values.reason,
    dryRun: values['dry-run'],
  });
  console.log(JSON.stringify(r));
} finally {
  await db.end();
}
