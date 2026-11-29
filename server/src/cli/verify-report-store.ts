import { parseArgs } from 'node:util';
import { createPool } from '../db/pool.ts';
import { verifyReportStore } from '../modules/reports/storage.ts';

// Phase 9 Package 1 (B8 recovery test): checks that every report row has a file in --dir that decrypts and
// matches its checksum. Used on a RESTORED copy of the pilot report store. Prints counts and report ids only.
//   node --import tsx server/src/cli/verify-report-store.ts --dir <restored store>
const { values } = parseArgs({ options: { dir: { type: 'string' } } });
if (!values.dir || !process.env.DATABASE_URL || !process.env.DATA_ENCRYPTION_KEY) {
  console.error('Usage: verify-report-store --dir <store> (needs DATABASE_URL and DATA_ENCRYPTION_KEY)');
  process.exit(2);
}
const key = Buffer.from(process.env.DATA_ENCRYPTION_KEY, 'base64');
if (key.length !== 32) { console.error('DATA_ENCRYPTION_KEY must be 32 bytes, base64'); process.exit(2); }
const db = createPool(process.env.DATABASE_URL, 2);
try {
  const r = await verifyReportStore(db, values.dir, key);
  console.log(JSON.stringify(r));
  process.exitCode = r.failures.length ? 1 : 0;
} finally {
  await db.end();
}
