# Backup, retention, recovery-point, monitoring and e-mail proposals (for approval; nothing changed)

**Status:** proposals only. No backup policy, retention lock, IAM, DNS or infrastructure setting was changed. Costs use Oracle Object Storage Standard list pricing as previously documented (about USD 0.0255 per GB-month above the 20 GB Always Free allowance) and are estimates.

## 1. Pilot database backups (`traced_preview`): IMPLEMENTED 30 Nov 2026 (owner approval, UAT brief §13)

**Done with `deploy/oci/vm/vm_37_pilot_nightly_backup.sh`:**
- Timer `traced-backup-preview.timer` runs nightly at 02:15 Riyadh, after the production backup at 01:30.
- Each run makes a GPG AES-256 dump to the private, KMS-encrypted bucket `traced-db-backups/db/preview/`. The existing 35-day lifecycle applies.
- It uses the same instance principal: no IAM or key change, no new paid resource.
- **Monitoring:** success timestamp, journal tag `traced-backup-preview`, metric `preview_backup_age_hours` from the existing health job, and the new WARNING alarm `traced-preview-backup-stale` (> 26 h) on the existing topic.
- **First run:** `db/preview/traced_preview-20261130T203641Z.dump.gpg` (713 KB). The prefix holds 14 objects, 4.9 MB, so EUR 0.
- **Production unchanged:** the production backup script's sha256 is identical before and after.
- **Finding fixed:** the production restore check selected the newest object under `db/`, so it could have verified a pilot dump in place of production. It now selects `db/traced-*` only (also in `vm_04_backup_install.sh`).

The original proposal follows.


**Today:** manual `vm_22` before each deploy. The nightly timer (`traced-backup`) dumps only the production database `traced`. The latest pilot dump is 0.67 MB (30 Nov, after Milestones 1–6 synthetic journeys).

**Proposal:**
- **Mechanism:** extend the existing nightly backup script to also dump `traced_preview`. Same GPG encryption and bucket, prefix `db/preview/`. No new resource, no IAM change (same instance principal and bucket).
- **Frequency:** nightly at the same window (~22:30 UTC), plus the existing manual backup before each deploy.
- **Retention:** 35 days, the existing bucket lifecycle.
- **Storage:** ~1 MB × 35 ≈ 35 MB. **Estimated cost: EUR 0** (inside the free allowance).
- **Recovery:** unchanged. Download, decrypt, restore into a new database, verify (`traced-restore-check`).
- **Change needed:** edit `/usr/local/sbin/traced-backup` on the VM (server configuration). Needs your approval.

## 2. Audit-record retention

**Today:**
- Audit rows live in PostgreSQL with a hash chain and are never deleted (INSERT/SELECT only for the runtime role).
- Signed daily checkpoints are uploaded to `traced-audit-checkpoints`, which has a **400-day retention rule, unlocked**.
- Database backups follow the 35-day lifecycle.

**Option A: keep the rule unlocked.** Administrators can still shorten or remove retention.

**Option B: lock the retention rule** (Oracle "locked" time-based retention):
- After the lock takes effect (Oracle applies a 14-day delay before a lock becomes permanent), nobody can delete or overwrite checkpoints before they expire, or shorten the rule. That includes tenancy administrators and Oracle support on your request.
- The bucket cannot be deleted while it holds retained objects.
- A wrong period (too long) **cannot be undone** and keeps costing storage. Checkpoints are kilobytes, so the cost is negligible.

**Option C: a separate audit compartment** with its own policies (proposed in Phase 8D) before locking.

**Approvals needed:** the DPO and Legal set the period (e.g. aligned with the 10-year record retention in Part A §7). The owner approves the lock and the compartment. **Recommendation:** C, then B, once the period is approved.

## 3. Recovery point (RPO)

**Today:**
- **Production:** up to ~24 h of data loss (nightly dump). Restore verified on 30 Nov in 212 s end to end.
- **Pilot:** since the last manual backup.
- **Report files (pilot):** since the last `vm_30` run.
- **No point-in-time recovery (PITR).**

| Option | RPO | How | Storage | Cost estimate | Approval needed |
|---|---|---|---|---|---|
| R1. More frequent dumps (every 4–6 h) | 4–6 h | Change the existing timer | ~5× dump size (production DB currently ~26 KB compressed) | EUR 0 | Server configuration |
| R2. WAL archiving + weekly base backup (PITR) | ~5–15 min (`archive_timeout`) | `pgBackRest` or `wal-g` in the PostgreSQL container, archiving to Object Storage | Base backups + WAL; at current volume a few hundred MB/week compressed; grows with traffic | EUR 0 at current volume (inside 20 GB); ~EUR 0.02/GB-month beyond | **Yes:** tooling on the server; S3-compatible access needs Customer Secret Keys (IAM credential) or an OCI-native uploader; restore drills |
| R3. Report-store nightly archive (`vm_30` as a timer) | 24 h for files | Timer around the existing script | Encrypted files (KB–MB each) | EUR 0 now | Server configuration |

**Recommendation:**
- Before production: R1 + R3 now (no IAM change).
- R2 (PITR) before real-patient volume, if the clinical/legal RPO target is below a few hours.

## 4. Monitoring

**Verified on 30 Nov (read-only):**
- 7 alarms enabled: `traced-api-unhealthy`, `traced-containers-down`, `traced-health-metrics-missing`, `traced-backup-stale` (critical); `traced-cpu-high`, `traced-memory-high`, `traced-disk-high` (warning).
- The topic `traced-ops-alerts` e-mail subscription is **ACTIVE (confirmed)**.

**Gaps:**
1. No alarm on e-mail outbox failures. Visible only in the admin e-mail monitor.
2. No alarm on ClamAV signature age or scanner unavailability (uploads then stay quarantined or are refused).
3. No external uptime check of `www` (Vercel) separate from the API health timer.
4. `traced-backup-stale` covers the production dump only (and the pilot only if §1 is approved).
5. No alert on audit-chain verification failure (a manual page exists).

**Proposal:** custom metrics from the existing health timer for items 1, 2 and 5 (no new paid resource). Needs your approval of the server change.

## 5. DMARC (no DNS change made)

**Today:**
- `_dmarc.tracedmena.life` = `v=DMARC1; p=none;` with no reporting address.
- DKIM `resend._domainkey.tracedmena.life` published.
- Return-path `send.tracedmena.life` has SPF and MX (Resend).
- Inbound mail: Google Workspace MX.
- The root domain has no SPF record.

**Recommendation, in order:**
1. Confirm alignment. Send one synthetic message to a Gmail test inbox; in "Show original" check `DKIM=PASS` with `d=tracedmena.life` and `DMARC=PASS`.
2. Add a reporting address, e.g. `v=DMARC1; p=none; rua=mailto:<reports address>; fo=1`, and collect reports for 2–4 weeks. If staff also send from Google Workspace, add root SPF `v=spf1 include:_spf.google.com ~all` and enable Workspace DKIM, so their mail aligns too.
3. When all legitimate sources pass, `p=quarantine; pct=25`, then 100, then consider `p=reject`.

Every DNS step needs your authorisation.
