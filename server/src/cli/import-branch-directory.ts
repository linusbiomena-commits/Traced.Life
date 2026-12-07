import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createPool } from '../db/pool.ts';
import { importBranchDirectory } from '../modules/identifiers/branch-directory.ts';

// Migration 0038: imports a partner branch directory (docs/wareed/wareed-branches.json). Always run --dry-run first and
// review the change report; --import applies it in one transaction. New branches arrive inactive and unauthorised;
// nothing is ever deleted or deactivated.
//   node --import tsx server/src/cli/import-branch-directory.ts --file docs/wareed/wareed-branches.json (--dry-run | --import)
const { values } = parseArgs({ options: { file: { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, import: { type: 'boolean', default: false } } });
if (!values.file || values['dry-run'] === values.import || !process.env.DATABASE_URL) {
  console.error('Usage: import-branch-directory --file <json> (--dry-run | --import)   (needs DATABASE_URL)');
  process.exit(2);
}
const db = createPool(process.env.DATABASE_URL, 2);
try {
  const r = await importBranchDirectory(db, JSON.parse(readFileSync(values.file, 'utf8')), { dryRun: values['dry-run'] });
  console.log(JSON.stringify(r, null, 2));
  process.exitCode = r.problems.length ? 1 : 0;
} finally {
  await db.end();
}
