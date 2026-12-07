#!/usr/bin/env bash
# Production initialisation (owner instruction of 7 Dec 2026: "Configure the production backend and required services").
# Generates the PRODUCTION-ONLY keys locally and stores them in the existing OCI Vault (traced-vault, traced-master-key),
# so nothing the pilot signed or encrypted (sessions, links, QR lookups, encrypted fields, audit checkpoints) is valid in
# production, and the pilot archive and its backups never share a key with real customer data.
#   traced-prod-token-hmac-key       TOKEN_HMAC_KEY for production
#   traced-prod-data-encryption-key  DATA_ENCRYPTION_KEY for production
#   traced-prod-audit-checkpoint-key AUDIT_CHECKPOINT_KEY for production
# Safe to re-run: an existing secret is reported and never replaced (replacing a key would make production data
# unreadable). Values are never printed or written to disk. No new vault, key, policy or paid resource.
# Usage (admin PC, Git Bash, after `oci session authenticate ... --profile-name TRACED`): deploy/oci/create-prod-secrets.sh
source "$(dirname "$0")/lib.sh"
VAULT=$(vault_id)
EP=$(oci_ kms management vault get --vault-id "$VAULT" --query 'data."management-endpoint"' --raw-output)
KEY=$(oci_ kms management key list --compartment-id "$CMP" --endpoint "$EP" --all --query "data[?\"display-name\"=='traced-master-key'].id | [0]" --raw-output)
[ -n "$KEY" ] && [ "$KEY" != null ] || { echo "traced-master-key not found"; exit 1; }

gen() { # $1 = kind: b64key | password
  if [ "$1" = b64key ]; then node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))"
  else node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))"; fi
}
existing=$(oci_ vault secret list --compartment-id "$CMP" --all --query 'data[?"lifecycle-state"!=`DELETED` && "lifecycle-state"!=`PENDING_DELETION`]."secret-name"' --raw-output)
mk() { # name kind description
  if echo "$existing" | grep -q "\"$1\""; then echo "exists (unchanged): $1"; return; fi
  local v; v=$(gen "$2")
  local b; b=$(printf '%s' "$v" | base64 -w0)
  oci_ vault secret create-base64 --compartment-id "$CMP" --vault-id "$VAULT" --key-id "$KEY" \
    --secret-name "$1" --description "$3" --secret-content-content "$b" --secret-content-name v1 \
    --wait-for-state ACTIVE --query 'data."secret-name"' --raw-output | tail -1
  unset v b
}
mk traced-prod-token-hmac-key       b64key   "PRODUCTION TOKEN_HMAC_KEY (32 bytes, base64). Never shared with the pilot. Rotating invalidates sessions, links and QR lookups"
mk traced-prod-data-encryption-key  b64key   "PRODUCTION DATA_ENCRYPTION_KEY (AES-256-GCM, 32 bytes, base64). Never shared with the pilot. Never delete old versions while data or backups use them"
mk traced-prod-audit-checkpoint-key password "PRODUCTION AUDIT_CHECKPOINT_KEY (HMAC for signed audit checkpoints). Never shared with the pilot. Keep all versions"
