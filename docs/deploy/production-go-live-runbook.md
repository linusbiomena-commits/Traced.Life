# TRACED: production go-live runbook (7 Dec 2026)

This replaces §10 and §12.1 of `production-release-readiness.md` for the go-live procedure. The owner confirmed (7 Dec)
that the prepared database `traced` is the production database and asked for the production backend to be prepared and
verified **without exposing it**. The website is connected to production and the pilot password removed **only after
the owner's final go-live approval**.

> **7 Dec 2026 ~20:50 Riyadh — steps 0–4 and the website redeploy (gate kept on) are DONE** with `vm_74_production_cutover.sh`
> (owner instruction: permanent transition, access password kept). Remaining: §3 conditions, then §4 step 5 (gate off) and 6–7.
> Production updates from now on: `vm_02 <vault> <commit> traced` → `vm_74 <commit> ref`. Accounts: `vm_74 <commit> invite …`.

## 1. Separation (what makes pilot and production impossible to confuse)

| Layer | Pilot | Production |
|---|---|---|
| Database | `traced_preview`, marked `pilot` (0036, permanent); kept as the historical pilot record | `traced`, marked `production` (0036, permanent) |
| Server | `traced-api` (preview mode). Refuses the database marked `production` | refuses to start on any database not marked `production` |
| Keys | `traced-token-hmac-key`, `traced-data-encryption-key`, `traced-audit-checkpoint-key` | `traced-prod-*` (created by `deploy/oci/create-prod-secrets.sh`); nothing signed or encrypted by the pilot is valid in production |
| QR codes | kit `k1_`, order `c1_` | kit `k2_`, order `c2_`; every `k1_`/`c1_` code is refused (`PILOT_QR_NOT_VALID`, EN/AR; order-QR refusals audited) |
| Test tools | seeding, UAT accounts, shared UAT password, journeys | all refuse the database marked `production` |
| Audit checkpoints | `/var/lib/traced/checkpoints`, bucket root | `/var/lib/traced/checkpoints/production`, bucket prefix `production/` |

**Printed pilot labels:** the Kit ID printed under a pilot QR is plain text and equals a production Kit ID once production
issues `TRC-SA-00001`. Typing it finds the production kit (only usable if that production kit was received at the same
branch; custody records show `kit_id_entered_*` instead of `kit_label_scanned_*`). Before go-live, retrieve and destroy
every pilot label and kit listed by `vm_72_pilot_label_inventory.sh` and keep a signed destruction record.

## 2. Preparation (allowed now; nothing reaches customers)

Run one `vmrun.sh` at a time (it now refuses a second concurrent run).

```
V=$(source deploy/oci/lib.sh; vault_id)
deploy/oci/create-prod-secrets.sh                                     # admin PC: production-only keys into Vault (never printed)
deploy/oci/vmrun.sh vm/vm_05_backup_test.sh                           # backup of traced + full restore check
deploy/oci/vmrun.sh vm/vm_02_migrate.sh $V <commit> traced            # migrations (expect 0 to apply) + roles
deploy/oci/vmrun.sh vm/vm_69_prod_db_inspect_full.sh                  # read-only: empty, counters 0
deploy/oci/vmrun.sh vm/vm_71_prod_backend_stage.sh $V <commit> start  # production backend, internal network only, + checks
deploy/oci/vmrun.sh vm/vm_72_pilot_label_inventory.sh                 # read-only: pilot kits/labels to retrieve
```

`vm_71` runs `traced-api-prod` with `NODE_ENV=production` on `traced`: no host port, not on Caddy's network, no timers.
Its checks never create a kit, order, customer or account, so the first identifiers stay `TRC-SA-00001`,
`CUS-SA-00001` and `TRC-SA-MM/YY-00001` (the month and year of the first order, Riyadh time).

**Production accounts** (only people the owner names; no test, shared or synthetic address; a Super Administrator only
with the owner's separate authorisation): `vm_71 … invite <email> <role> [en|ar] [branch-code]`. Each person gets a
one-time setup link and sets their own password; MFA stays optional, sensitive actions still need password
confirmation.

## 3. Conditions before go-live (all required)

1. Approved consent pack published (`consent-publishing.md`); production refuses drafts.
2. Approved collection instructions published; production refuses provisional ones.
3. Report storage: approved private store (reports are switched off in production until then) or the owner's written
   acceptance that reports stay off at launch.
4. Release policy approved (production always uses two-person release).
5. Privacy: Resend processing, privacy notice, laboratory data visibility, overseas sharing (as recorded open).
6. Real branches authorised by the partner; the laboratory and courier details; named staff invited (§2).
7. Pilot labels retrieved and destroyed (§1); physical label, scanner and e-mail delivery tests passed.
8. The owner's final go-live approval, in writing in the session.

## 4. Go-live (only after §3)

| Step | Command / action |
|---|---|
| 0 | Freeze. Record the Vercel deployment id and `REF`. `vm_22_preview_backup.sh` (final pilot backup) and `vm_05_backup_test.sh` (traced) |
| 1 | `vm_71 … stop` (removes the staging container) |
| 2 | `vm_07_api_install.sh $V <ns> <commit> api.tracedmena.life https://www.tracedmena.life TRACED <from> <reply-to> production`: the single public API switches to `traced` with the production keys. The pilot stops being served (its database is kept) |
| 3 | `vm_03_verify.sh $V`, `vm_12_jobs_check.sh`, `vm_69`; health 200 through www |
| 4 | Pilot database isolation (as `postgres`): `REVOKE CONNECT ON DATABASE traced_preview FROM PUBLIC, traced_app, traced_readonly;` (backups run as `postgres` and keep working; reversible with `GRANT CONNECT`) |
| 5 | Vercel Production (owner sets): `TRACED_PILOT_GATE=off` **and** `TRACED_LAUNCH_APPROVED=yes`; then `vercel deploy --prod --scope linus-bio-mena --yes` from a clean `feature/traced-portal` |
| 6 | Verify: portal pages 200 without the pilot cookie (EN/AR), `/api/v1/health` 200 through www, the API host direct 403, sign-in for the named staff, one sign-up with the owner's own address |
| 7 | Monitor 24 h: alarms, `traced-health`, the 01:30 backup and 02:30 checkpoint |

## 5. Rollback

| What | How | Limits |
|---|---|---|
| Website | promote the previous Vercel deployment; or remove the two launch variables and redeploy (gate back on) | none |
| API | `vm_07 … preview` (back to the pilot database and keys) | production data stays in `traced`, not visible in the pilot |
| Pilot isolation | `GRANT CONNECT ON DATABASE traced_preview TO traced_app, traced_readonly;` | none |
| Data | restore the pre-change backup into a NEW database (`vm_41` pattern), verify, switch with approval | data after the backup must be reconciled |
