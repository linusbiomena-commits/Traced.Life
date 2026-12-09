import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { type ObjectBackend, ReportStorageError } from './object-store.ts';

/**
 * Pilot report storage (B8): encrypted files on the server's own disk in Riyadh, for SYNTHETIC pilot
 * reports only (the config refuses it in production). Every file is AES-256-GCM encrypted with a key
 * derived from DATA_ENCRYPTION_KEY, bound to the report id, version and plaintext SHA-256, written
 * atomically with owner-only permissions. Nothing here produces a public URL.
 *
 * Layout: <dir>/files/<reportId>.v<version>.trc   encrypted reports
 *         <dir>/tmp/<sessionId>/<index>.part     encrypted upload chunks (deleted after use)
 */
const MAGIC = Buffer.from('TRCR1');

export function reportKey(dataKey: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', dataKey, Buffer.from('traced-report-files'), Buffer.from('v1'), 32));
}

function seal(key: Buffer, plain: Buffer, aad: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), ct]);
}

function open(key: Buffer, sealed: Buffer, aad: string): Buffer {
  if (sealed.length < 33 || !sealed.subarray(0, 5).equals(MAGIC)) throw new Error('not a TRACED report file');
  const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(5, 17));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(sealed.subarray(17, 33));
  return Buffer.concat([d.update(sealed.subarray(33)), d.final()]);
}

export const sha256Hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function writeAtomic(file: string, data: Buffer): Promise<void> {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  const fh = await fs.open(tmp, 'wx', 0o600);
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }
  await fs.rename(tmp, file);
}

export class ReportStore {
  private readonly key: Buffer;
  /**
   * Production (owner approval 9 Dec 2026): with `objects`, finished report files go to the private Object Storage bucket;
   * `dir` then only holds the transient encrypted upload chunks. Without it (pilot/tests), files stay on the server disk.
   */
  constructor(readonly dir: string, dataKey: Buffer, readonly objects?: ObjectBackend) {
    this.key = reportKey(dataKey);
  }

  /** Recorded on every stored file (report_files / report_personalised_files.storage_driver). */
  get driver(): 'pilot_local' | 'oci_object_storage' { return this.objects ? 'oci_object_storage' : 'pilot_local'; }

  private filesDir() { return path.join(this.dir, 'files'); }
  private tmpDir(sessionId?: string) { return sessionId ? path.join(this.dir, 'tmp', sessionId) : path.join(this.dir, 'tmp'); }

  async ensure(): Promise<void> {
    for (const d of [this.dir, this.filesDir(), this.tmpDir()]) {
      await fs.mkdir(d, { recursive: true, mode: 0o700 });
      await fs.chmod(d, 0o700).catch(() => undefined); // no-op on Windows
    }
  }

  // ---- upload chunks (encrypted at rest too) -------------------------------------------------
  async putChunk(sessionId: string, index: number, data: Buffer): Promise<void> {
    await fs.mkdir(this.tmpDir(sessionId), { recursive: true, mode: 0o700 });
    await writeAtomic(path.join(this.tmpDir(sessionId), `${index}.part`), seal(this.key, data, `chunk:${sessionId}:${index}`));
  }

  async readChunks(sessionId: string, count: number): Promise<Buffer> {
    const parts: Buffer[] = [];
    for (let i = 0; i < count; i++) {
      parts.push(open(this.key, await fs.readFile(path.join(this.tmpDir(sessionId), `${i}.part`)), `chunk:${sessionId}:${i}`));
    }
    return Buffer.concat(parts);
  }

  async dropSession(sessionId: string): Promise<void> {
    await fs.rm(this.tmpDir(sessionId), { recursive: true, force: true });
  }

  /** Removes temp directories older than `maxAgeMs` (abandoned uploads). */
  async sweepTmp(maxAgeMs: number): Promise<number> {
    let removed = 0;
    const entries = await fs.readdir(this.tmpDir(), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = path.join(this.tmpDir(), e.name);
      const st = await fs.stat(p).catch(() => null);
      if (st && Date.now() - st.mtimeMs > maxAgeMs) { await fs.rm(p, { recursive: true, force: true }); removed += 1; }
    }
    return removed;
  }

  // ---- report files --------------------------------------------------------------------------
  static aad(reportId: string, version: number, sha256: string) { return `report:${reportId}:${version}:${sha256}`; }
  static keyFor(reportId: string, version: number) { return `files/${reportId}.v${version}.trc`; }
  /** Object names carry only the random report id and the version: no names, Kit IDs, Order IDs or other personal data. */
  static objectKeyFor(reportId: string, version: number) { return `reports/${reportId}/v${version}.trc`; }
  static readonly LOCAL_KEY = /^files\/[0-9a-f-]{36}\.v\d+\.trc$/;
  static readonly OBJECT_KEY = /^reports\/[0-9a-f-]{36}\/v\d+\.trc$/;

  async putReport(reportId: string, version: number, plain: Buffer): Promise<{ storageKey: string; storedBytes: number; sha256: string }> {
    const sha256 = sha256Hex(plain);
    const sealed = seal(this.key, plain, ReportStore.aad(reportId, version, sha256));
    if (this.objects) {
      const storageKey = ReportStore.objectKeyFor(reportId, version);
      await this.objects.put(storageKey, sealed);
      // Confirmed only after the stored object is read back with the expected size (G7).
      const head = await this.objects.head(storageKey);
      if (!head || head.size !== sealed.length) throw new ReportStorageError('report storage check failed (size)');
      return { storageKey, storedBytes: sealed.length, sha256 };
    }
    const storageKey = ReportStore.keyFor(reportId, version);
    await writeAtomic(path.join(this.dir, storageKey), sealed);
    return { storageKey, storedBytes: sealed.length, sha256 };
  }

  /** Decrypts and verifies (GCM tag + SHA-256). Throws on any mismatch. */
  async getReport(storageKey: string, reportId: string, version: number, sha256: string): Promise<Buffer> {
    let sealed: Buffer;
    if (ReportStore.OBJECT_KEY.test(storageKey)) {
      if (!this.objects) throw new Error('report is in object storage, which is not configured here');
      sealed = await this.objects.get(storageKey);
    } else if (ReportStore.LOCAL_KEY.test(storageKey)) {
      sealed = await fs.readFile(path.join(this.dir, storageKey));
    } else throw new Error('invalid storage key');
    const plain = open(this.key, sealed, ReportStore.aad(reportId, version, sha256));
    if (sha256Hex(plain) !== sha256) throw new Error('checksum mismatch');
    return plain;
  }

  /**
   * Local files only. The production server has no delete permission on the report bucket (create + read only): an
   * object left by a failed transaction or a virus finding stays encrypted, unreferenced or revoked, and is never served.
   */
  async removeReport(storageKey: string): Promise<void> {
    if (!ReportStore.LOCAL_KEY.test(storageKey)) return;
    await fs.rm(path.join(this.dir, storageKey), { force: true });
  }

  /** Bytes used under the store and bytes free on its filesystem. */
  async usage(): Promise<{ usedBytes: number; freeBytes: number; totalBytes: number }> {
    let used = 0;
    const walk = async (d: string): Promise<void> => {
      for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) await walk(p);
        else used += (await fs.stat(p).catch(() => ({ size: 0 }))).size;
      }
    };
    await walk(this.dir);
    const st = await fs.statfs(this.dir);
    return { usedBytes: used, freeBytes: Number(st.bavail) * Number(st.bsize), totalBytes: Number(st.blocks) * Number(st.bsize) };
  }
}

/**
 * Recovery check (B8): every stored report row (laboratory and, since Milestone 5, personalised) must have its file,
 * decrypt (GCM tag) and match its SHA-256. Revoked rows whose file was removed after a virus finding are skipped. Reads nothing else.
 */
export async function verifyReportStore(db: { query: (sql: string) => Promise<{ rows: unknown[] }> }, dir: string, dataKey: Buffer, objects?: ObjectBackend) {
  const store = new ReportStore(dir, dataKey, objects);
  const { rows } = await db.query(`SELECT id, version, sha256, storage_key, status, revoke_reason FROM report_files ORDER BY uploaded_at`);
  const failures: { id: string; version: number; problem: string }[] = [];
  let ok = 0; let skipped = 0;
  for (const r of rows as { id: string; version: number; sha256: string; storage_key: string; status: string; revoke_reason: string | null }[]) {
    if (r.status === 'revoked' && r.revoke_reason === 'virus_found') { skipped += 1; continue; }
    try {
      await store.getReport(r.storage_key, r.id, r.version, r.sha256);
      ok += 1;
    } catch (err) {
      failures.push({ id: r.id, version: r.version, problem: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable_or_changed' });
    }
  }
  // Milestone 5: locally personalised final reports live in the same store and must restore too. Older databases
  // (before migration 0022) have no such table; that is not a failure.
  const personalised = await db.query(`SELECT id, version, sha256, storage_key FROM report_personalised_files ORDER BY uploaded_at`)
    .then((r) => r.rows as { id: string; version: number; sha256: string; storage_key: string }[])
    .catch(() => [] as { id: string; version: number; sha256: string; storage_key: string }[]);
  for (const r of personalised) {
    try {
      await store.getReport(r.storage_key, r.id, r.version, r.sha256);
      ok += 1;
    } catch (err) {
      failures.push({ id: r.id, version: r.version, problem: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable_or_changed' });
    }
  }
  return { checked: rows.length + personalised.length, ok, skipped, failures, laboratoryFiles: rows.length, personalisedFiles: personalised.length };
}
