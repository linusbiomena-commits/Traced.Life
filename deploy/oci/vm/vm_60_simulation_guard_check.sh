#!/bin/bash
# TRACED VM: READ-ONLY live check of the identity-simulation guard on the PILOT (traced_preview).
# Uses the deployed image's own rule (server/src/lib/synthetic.ts) to count which orders the simulated identity check
# would be offered for, and lists simulated verifications recorded since the given time. Changes nothing.
# Usage (root): vm_60_simulation_guard_check.sh <image-ref> <since ISO-8601, e.g. 2026-12-06T10:30:00Z>
set -euo pipefail
IMG="$1"; SINCE="$2"
[[ "$IMG" =~ ^[0-9a-f]{7,40}$ ]] || { echo "invalid image ref"; exit 2; }
[[ "$SINCE" =~ ^[0-9T:.Z-]+$ ]] || { echo "invalid time"; exit 2; }
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
docker run --rm --network traced-db --env-file /run/traced/api.env -e SINCE="$SINCE" "traced-api:$IMG" node --import tsx -e "
import pg from 'pg';
import { isReservedTestEmail } from './server/src/lib/synthetic.ts';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
await c.query('SET default_transaction_read_only = on');
const r = await c.query(\"SELECT u.email, r.status FROM registrations r JOIN users u ON u.id = r.account_user_id\");
const open = r.rows.filter((x) => x.status === 'awaiting_sample_collection');
console.log('orders total', r.rows.length, '| synthetic', r.rows.filter((x) => isReservedTestEmail(x.email)).length, '| non-synthetic', r.rows.filter((x) => !isReservedTestEmail(x.email)).length);
console.log('awaiting collection: simulation offered', open.filter((x) => isReservedTestEmail(x.email)).length, '| simulation NOT offered (non-synthetic)', open.filter((x) => !isReservedTestEmail(x.email)).length);
const v = await c.query(\"SELECT u.email FROM identity_verifications v JOIN registrations r ON r.id = v.registration_id JOIN users u ON u.id = r.account_user_id WHERE v.method = 'dev_simulated' AND v.created_at >= \$1\", [process.env.SINCE]);
console.log('simulated verifications since', process.env.SINCE, ':', v.rows.length, '| on non-synthetic accounts:', v.rows.filter((x) => !isReservedTestEmail(x.email)).length);
const a = await c.query(\"SELECT count(*)::int AS n FROM audit_logs WHERE action = 'identity.dev_simulation_refused'\");
console.log('refused simulation attempts (audited):', a.rows[0].n);
await c.end();
"
