import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { Config } from '../../src/config.ts';
import type { Deps } from '../../src/context.ts';
import { generateKits, kitQrUrl, kitToken } from '../../src/modules/identifiers/kits.ts';
import { MemoryMailer } from '../../src/modules/mail/mailer.ts';

/**
 * D10 (final, 1 Dec 2026): every sample is collected with a permanent kit. Browser tests that are not about the kit
 * inventory get a synthetic kit already received at a branch (generated through the real generator; the inventory
 * hand-over steps are recorded directly as one 'received' event). Returns the Kit ID and its QR text.
 */
export async function receivedKitFixture(branchCode = 'DEV-RUH-01'): Promise<{ kitId: string; qr: string }> {
  const env = JSON.parse(readFileSync('test-results/e2e-env.json', 'utf8'));
  const db = new pg.Pool({ connectionString: env.databaseUrl, max: 2 });
  try {
    const config = { env: 'development', appOrigin: env.appOrigin, tokenHmacKey: Buffer.from(env.tokenHmacKey, 'base64'), dataEncryptionKey: Buffer.from(env.dataEncryptionKey, 'base64') } as Config;
    const deps = { config, db, mailer: new MemoryMailer() } as unknown as Deps;
    const actor = (await db.query<{ id: string }>('SELECT id FROM users ORDER BY created_at LIMIT 1')).rows[0]!.id;
    const meta = { actorUserId: actor, actorRole: 'system_cli', ip: null, userAgent: 'e2e', requestId: 'e2e-kit-fixture' };
    const batch = await generateKits(deps, actor, 1, 'e2e synthetic kit', meta);
    const kit = (await db.query<{ id: string; kit_code: string }>('SELECT id, kit_code FROM kits WHERE batch_id = $1', [batch.batchId])).rows[0]!;
    await db.query(`UPDATE kits k SET status = 'received', status_changed_at = now(), partner_id = b.partner_id, branch_id = b.id FROM collection_branches b WHERE b.code = $2 AND k.id = $1`, [kit.id, branchCode]);
    await db.query(`INSERT INTO kit_events (kit_id, event_type, from_status, to_status, actor_user_id, actor_role, reason) VALUES ($1, 'received', 'generated', 'received', $2, 'system_cli', 'e2e fixture')`, [kit.id, actor]);
    return { kitId: kit.kit_code, qr: kitQrUrl(config.appOrigin, (await kitToken(db, deps, kit.id))!) };
  } finally {
    await db.end();
  }
}
