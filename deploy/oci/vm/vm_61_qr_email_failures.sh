#!/bin/bash
# TRACED VM: READ-ONLY investigation of failed "QR code (resent or replaced)" e-mails on the PILOT (traced_preview).
# For each failed registration_qr_resend job: why it was queued (dedupe key prefix), the error, and what happened to
# the registration's QR between queueing and the failure (used by a collection / revoked / still active). No e-mail
# addresses or tokens are printed.
# Usage (root): vm_61_qr_email_failures.sh
set -euo pipefail
. /etc/traced/api.conf
[ "$MODE" = preview ] && [ "$DB" = traced_preview ] || { echo "refusing: not preview"; exit 1; }
q() { docker exec traced-postgres psql -U postgres -d traced_preview -At -F ' | ' -c "SET default_transaction_read_only = on;" -c "$1" | grep -v '^SET$'; }
echo "== e-mail outbox by kind | status | count"
q "SELECT kind, status, count(*) FROM email_outbox GROUP BY 1,2 ORDER BY 1,2"
echo "== failed QR resend jobs: origin (dedupe prefix) | last_error | attempts | count"
q "SELECT coalesce(split_part(dedupe_key, ':', 1), '(manual, no dedupe key)'), last_error, attempts, count(*)
     FROM email_outbox WHERE kind = 'registration_qr_resend' AND status = 'failed' GROUP BY 1,2,3 ORDER BY 4 DESC"
echo "== per failed job: queued -> failed seconds | QR issued at/after queueing used before failure | seconds queued->used | any active QR at failure"
q "WITH f AS (SELECT id, registration_id, created_at, updated_at FROM email_outbox WHERE kind = 'registration_qr_resend' AND status = 'failed')
   SELECT round(extract(epoch FROM f.updated_at - f.created_at))::int AS queued_to_failed_s,
          EXISTS (SELECT 1 FROM customer_qr_tokens t WHERE t.registration_id = f.registration_id AND t.status = 'used' AND t.used_at BETWEEN f.created_at - interval '5 seconds' AND f.updated_at) AS qr_used_before_failure,
          (SELECT round(extract(epoch FROM min(t.used_at) - f.created_at))::int FROM customer_qr_tokens t WHERE t.registration_id = f.registration_id AND t.used_at >= f.created_at - interval '5 seconds') AS queued_to_used_s,
          EXISTS (SELECT 1 FROM customer_qr_tokens t WHERE t.registration_id = f.registration_id AND t.created_at <= f.updated_at AND (t.status = 'active' OR (t.used_at > f.updated_at) OR (t.revoked_at > f.updated_at))) AS active_qr_at_failure
     FROM f ORDER BY f.created_at"
echo "== summary: failed | QR used between queueing and failure | no active QR at failure"
q "WITH f AS (SELECT registration_id, created_at, updated_at FROM email_outbox WHERE kind = 'registration_qr_resend' AND status = 'failed')
   SELECT count(*),
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM customer_qr_tokens t WHERE t.registration_id = f.registration_id AND t.status = 'used' AND t.used_at BETWEEN f.created_at - interval '5 seconds' AND f.updated_at)),
          count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM customer_qr_tokens t WHERE t.registration_id = f.registration_id AND t.created_at <= f.updated_at AND (t.status = 'active' OR t.used_at > f.updated_at OR t.revoked_at > f.updated_at)))
     FROM f"
echo "== successful QR resend jobs (for contrast): sent count, median queued->sent seconds"
q "SELECT count(*), percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM sent_at - created_at)) FROM email_outbox WHERE kind = 'registration_qr_resend' AND status = 'sent'"
