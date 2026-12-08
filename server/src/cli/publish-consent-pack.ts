import { parseArgs } from 'node:util';
import { createPool } from '../db/pool.ts';
import { ReleaseError, type Target } from '../modules/consents/publish.ts';
import { describePackPlan, planPackPublish, publishPack, withheldReference, type PublishableRevision } from '../modules/consents/publish-pack.ts';

// Publishes the consent pack LBM-TRC-CON-001 v1.0, or v1.1 with --revision v1.1 (8 Dec 2026). See docs/deploy/consent-publishing.md.
//
//   node --import tsx server/src/cli/publish-consent-pack.ts --publisher <super-admin email> \
//        --target production|preview|development (--approval-reference "<as given by the owner>" | --approval-reference-withheld) \
//        (--dry-run | --publish)
//
// --approval-reference-withheld: the owner confirmed the legal approval but keeps the reference confidential; a fixed
// statement saying exactly that is stored (no reference is ever invented). Connects with DATABASE_URL (on the server:
// the least-privilege traced_app role). --dry-run writes nothing.

const { values } = parseArgs({
  options: {
    publisher: { type: 'string' }, target: { type: 'string' }, revision: { type: 'string', default: 'v1.0' },
    'approval-reference': { type: 'string' }, 'approval-reference-withheld': { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false }, publish: { type: 'boolean', default: false },
  },
});
const usage = 'Usage: publish-consent-pack --publisher <email> --target production|preview|development [--revision v1.0|v1.1] (--approval-reference <text> | --approval-reference-withheld) (--dry-run | --publish)';
const target = values.target as Target;
const hasRef = values['approval-reference'] !== undefined;
const revision = values.revision as PublishableRevision;
if (!['v1.0', 'v1.1'].includes(revision) || !values.publisher || !['production', 'preview', 'development'].includes(target) || values['dry-run'] === values.publish || hasRef === values['approval-reference-withheld']) {
  console.error(usage);
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(2);
}

const db = createPool(process.env.DATABASE_URL, 2);
try {
  const approvalReference = hasRef ? values['approval-reference']! : withheldReference(new Date(), revision);
  const plan = await planPackPublish(db, { publisherEmail: values.publisher, target, approvalReference, revision });
  console.log(values.publish ? 'PUBLISHING (approved, immutable):' : 'DRY RUN (nothing is written):');
  for (const line of describePackPlan(plan)) console.log(line);
  if (values.publish) {
    const { id, approvedAt } = await publishPack(db, plan);
    console.log(`Published ${plan.reference} v${plan.version} as approved (row ${id}, ${approvedAt}); 1 audit entry written (consent_pack.published).`);
  } else {
    console.log('Dry run OK. Re-run with --publish to store it.');
  }
} catch (err) {
  console.error(err instanceof ReleaseError ? err.message : `Failed: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
