import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createPool } from '../db/pool.ts';
import { importPartnerBranches } from '../modules/identifiers/branch-import.ts';

// Phase 9 (I6): imports a partner's published branch directory. Every branch is added INACTIVE with all
// TRACED authorisation flags OFF; existing branches are never changed. Prints counts only.
//   node --import tsx server/src/cli/import-partner-branches.ts --partner WAREED --file docs/phase-9/wareed-branch-directory.csv (--dry-run | --import)
const { values } = parseArgs({ options: { partner: { type: 'string' }, file: { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, import: { type: 'boolean', default: false } } });
if (!values.partner || !values.file || values['dry-run'] === values.import || !process.env.DATABASE_URL) {
  console.error('Usage: import-partner-branches --partner <CODE> --file <csv> (--dry-run | --import)   (needs DATABASE_URL)');
  process.exit(2);
}
const db = createPool(process.env.DATABASE_URL, 2);
try {
  const r = await importPartnerBranches(db, values.partner, readFileSync(values.file, 'utf8'), { dryRun: values['dry-run'] });
  console.log(JSON.stringify({ mode: values['dry-run'] ? 'dry-run' : 'import', ...r }));
  process.exitCode = r.problems.length ? 1 : 0;
} finally {
  await db.end();
}
