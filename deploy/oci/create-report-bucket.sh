#!/usr/bin/env bash
# Production laboratory report storage (owner approval 9 Dec 2026, "Approve as proposed":
# docs/reports/production-report-storage-proposal-2026-12-09.md).
#   deploy/oci/create-report-bucket.sh check   read-only: shows what exists and what apply would create (default)
#   deploy/oci/create-report-bucket.sh apply   creates what is missing; never deletes or replaces anything
#
# Creates:
#   traced-production-reports      me-riyadh-1, Standard tier, NoPublicAccess, encrypted with traced-master-key,
#                                  retention rule 10 years NOT locked (Privacy Notice v1.1 §7); versioning off/suspended
#                                  (Oracle does not allow both; the retention rule already blocks overwrite and delete)
#   traced-production-reports-jed  me-jeddah-1 replica (read-only replication target; Oracle-managed key; the files are
#                                  already AES-256-GCM encrypted by TRACED before upload)
#   replication policy             Riyadh -> Jeddah
#   TRACED-Workload-Policy         + 2 statements: the server (dynamic group TRACED-Instances) may CREATE, READ and
#                                  INSPECT objects in traced-production-reports only, and read that bucket. No delete,
#                                  no overwrite, no access to the replica.
# Pre-authenticated requests (public links) are never created.
source "$(dirname "$0")/lib.sh"
ACT="${1:-check}"; case "$ACT" in check|apply) ;; *) echo "usage: $0 check|apply"; exit 2;; esac
B=traced-production-reports; BJ=traced-production-reports-jed; JED=me-jeddah-1
NS=$(os_ns)
VAULT=$(vault_id)
EP=$(oci_ kms management vault get --vault-id "$VAULT" --query 'data."management-endpoint"' --raw-output)
KEY=$(oci_ kms management key list --compartment-id "$CMP" --endpoint "$EP" --all --query "data[?\"display-name\"=='traced-master-key'].id | [0]" --raw-output)
[ -n "$KEY" ] && [ "$KEY" != null ] || { echo "refusing: traced-master-key not found"; exit 1; }
STMTS=(
  "Allow dynamic-group TRACED-Instances to manage objects in compartment TRACED where all {target.bucket.name = '$B', any {request.permission = 'OBJECT_CREATE', request.permission = 'OBJECT_READ', request.permission = 'OBJECT_INSPECT'}}"
  "Allow dynamic-group TRACED-Instances to read buckets in compartment TRACED where target.bucket.name = '$B'"
)
bucket_state() { oci_ os bucket get --namespace "$NS" --bucket-name "$1" ${2:+--region "$2"} --query 'data.{public:"public-access-type",tier:"storage-tier",versioning:versioning,kms:"kms-key-id"}' 2>/dev/null || true; }
echo "namespace: $NS"
jed_sub=$(oci_ iam region-subscription list --tenancy-id "$TEN" --query "data[?\"region-name\"=='$JED'].status | [0]" --raw-output 2>/dev/null || true)
echo "Jeddah region subscription: ${jed_sub:-none}"
echo "-- $B (Riyadh):"; bucket_state "$B"
echo "-- $BJ (Jeddah):"; [ "$jed_sub" = READY ] && bucket_state "$BJ" "$JED" || echo "(region not subscribed)"
echo "-- retention rules on $B:"; oci_ os retention-rule list --namespace "$NS" --bucket-name "$B" --query 'data.items[].{name:"display-name",duration:duration,locked:"time-rule-locked"}' 2>/dev/null || echo "(bucket absent)"
echo "-- replication policies on $B:"; oci_ os replication list-replication-policies --namespace "$NS" --bucket-name "$B" --query 'data[].{name:name,to:"destination-region-name",bucket:"destination-bucket-name",status:status}' 2>/dev/null || echo "(bucket absent)"
POL=$(oci_ iam policy list --compartment-id "$CMP" --all --query "data[?name=='TRACED-Workload-Policy'].id | [0]" --raw-output)
[ -n "$POL" ] && [ "$POL" != null ] || { echo "refusing: TRACED-Workload-Policy not found"; exit 1; }
oci_ iam policy get --policy-id "$POL" --query 'data.statements' > "$WORK/wl-before.json"
python -I - "$(winpath "$WORK/wl-before.json")" "${STMTS[@]}" <<'EOF'
import json, sys
cur = json.load(open(sys.argv[1])); want = sys.argv[2:]
print(f"-- TRACED-Workload-Policy: {len(cur)} statement(s); report statements present: {sum(w in cur for w in want)}/{len(want)}")
EOF
if [ "$ACT" = check ]; then echo "RESULT: check only, nothing changed"; exit 0; fi

# Owner decision 9 Dec 2026 ("Riyadh now, Jeddah later"): the tenancy is subscribed to Riyadh only. Without Jeddah the
# replica steps are skipped; re-run apply after the owner subscribes me-jeddah-1 and existing objects are replicated then.
# 1. Riyadh bucket
if [ -z "$(bucket_state "$B")" ]; then
  oci_ os bucket create --compartment-id "$CMP" --namespace "$NS" --name "$B" --kms-key-id "$KEY" \
    --public-access-type NoPublicAccess --storage-tier Standard --versioning Disabled --query 'data.name' --raw-output
else echo "exists: $B"; fi
# Oracle refuses a retention rule while versioning is Enabled (9 Dec 2026, BucketVersioningEnabled). The 10-year retention
# rule is the stronger protection (no overwrite or delete by anyone while it stands), so versioning is Suspended.
if [ "$(oci_ os bucket get --namespace "$NS" --bucket-name "$B" --query 'data.versioning' --raw-output)" = Enabled ]; then
  oci_ os bucket update --namespace "$NS" --bucket-name "$B" --versioning Suspended --query 'data.versioning' --raw-output
fi
# 2. Jeddah replica bucket (replication target: no versioning, no retention rule; becomes read-only once replication starts)
if [ "$jed_sub" != READY ]; then echo "SKIPPED: Jeddah replica ($JED not subscribed; owner: Jeddah later)"
elif [ -z "$(bucket_state "$BJ" "$JED")" ]; then
  oci_ os bucket create --region "$JED" --compartment-id "$CMP" --namespace "$NS" --name "$BJ" \
    --public-access-type NoPublicAccess --storage-tier Standard --query 'data.name' --raw-output
else echo "exists: $BJ"; fi
# 3. Replication Riyadh -> Jeddah (uses the existing TRACED-Services-Policy: objectstorage-me-riyadh-1 manages object-family in TRACED)
if [ "$jed_sub" != READY ]; then echo "SKIPPED: replication policy (no Jeddah)"
elif [ "$(oci_ os replication list-replication-policies --namespace "$NS" --bucket-name "$B" --query 'length(data)' --raw-output)" = 0 ]; then
  oci_ os replication create-replication-policy --namespace "$NS" --bucket-name "$B" --name reports-to-jeddah \
    --destination-region "$JED" --destination-bucket "$BJ" --query 'data.{name:name,status:status}'
else echo "exists: replication policy"; fi
# 4. Retention 10 years, NOT locked (removable until the owner approves locking)
if [ "$(oci_ os retention-rule list --namespace "$NS" --bucket-name "$B" --query 'length(data.items)' --raw-output)" = 0 ]; then
  oci_ os retention-rule create --namespace "$NS" --bucket-name "$B" --display-name keep-10-years-unlocked \
    --time-amount 10 --time-unit YEARS --query 'data.{name:"display-name",locked:"time-rule-locked"}'
else echo "exists: retention rule"; fi
# 5. Least-privilege IAM for the server (appended; existing statements unchanged)
python -I - "$(winpath "$WORK/wl-before.json")" "$(winpath "$WORK/wl-after.json")" "${STMTS[@]}" <<'EOF'
import json, sys
cur = json.load(open(sys.argv[1])); out = sys.argv[2]; want = sys.argv[3:]
json.dump(cur + [w for w in want if w not in cur], open(out, "w"))
EOF
if ! cmp -s <(python -I -c "import json,sys;print(json.load(open(sys.argv[1])))" "$(winpath "$WORK/wl-before.json")") \
           <(python -I -c "import json,sys;print(json.load(open(sys.argv[1])))" "$(winpath "$WORK/wl-after.json")"); then
  oci_ iam policy update --policy-id "$POL" --statements "file://$(winpath "$WORK/wl-after.json")" --version-date "" --force --query 'length(data.statements)'
else echo "exists: IAM statements"; fi
echo "-- after:"; bucket_state "$B"; [ "$jed_sub" = READY ] && bucket_state "$BJ" "$JED"
oci_ os retention-rule list --namespace "$NS" --bucket-name "$B" --query 'data.items[].{name:"display-name",duration:duration,locked:"time-rule-locked"}'
echo "RESULT: applied"
