// Production report storage (owner approval, 9 Dec 2026: docs/reports/production-report-storage-proposal-2026-12-09.md).
// Finished report files (already AES-256-GCM encrypted by ReportStore) are written to the private Oracle Object Storage
// bucket traced-production-reports in Riyadh. The server authenticates as itself (instance principal): no API keys,
// passwords or tokens in code or configuration. Its IAM permission allows CREATE and READ only, so a stored version can
// never be overwritten or deleted by the application; every new version is a new object.
import { Readable } from 'node:stream';

/** A failure to write or read the remote store. Uploads turn this into a clean "try again" for the laboratory. */
export class ReportStorageError extends Error {
  constructor(message: string, override readonly cause?: unknown) { super(message); this.name = 'ReportStorageError'; }
}

export interface ObjectBackend {
  readonly label: string;
  /** Creates the object; refuses if an object of that name already exists (never overwrites). */
  put(name: string, data: Buffer): Promise<void>;
  get(name: string): Promise<Buffer>;
  /** Size of a stored object, or null when it does not exist. */
  head(name: string): Promise<{ size: number } | null>;
}

export type ObjectStorageConfig = { namespace: string; bucket: string; region: string };

async function toBuffer(v: unknown): Promise<Buffer> {
  if (Buffer.isBuffer(v)) return v;
  const stream = v instanceof Readable ? v : Readable.fromWeb(v as import('node:stream/web').ReadableStream);
  const parts: Buffer[] = [];
  for await (const c of stream) parts.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
  return Buffer.concat(parts);
}

/** Oracle Object Storage through the official SDK, authenticated by the server's instance principal. */
export function ociObjectBackend(cfg: ObjectStorageConfig): ObjectBackend {
  let client: Promise<import('oci-objectstorage').ObjectStorageClient> | null = null;
  const getClient = () => (client ??= (async () => {
    const common = await import('oci-common');
    const os = await import('oci-objectstorage');
    const provider = await new common.InstancePrincipalsAuthenticationDetailsProviderBuilder().build();
    const c = new os.ObjectStorageClient({ authenticationDetailsProvider: provider });
    c.regionId = cfg.region;
    return c;
  })().catch((err) => { client = null; throw err; }));
  const status = (err: unknown) => (err as { statusCode?: number }).statusCode;
  return {
    label: `oci:${cfg.region}/${cfg.bucket}`,
    async put(name, data) {
      try {
        await (await getClient()).putObject({
          namespaceName: cfg.namespace, bucketName: cfg.bucket, objectName: name, putObjectBody: data, contentLength: data.length,
          contentType: 'application/octet-stream', ifNoneMatch: '*',
        });
      } catch (err) { throw new ReportStorageError(`report storage write failed (${status(err) ?? 'network'})`, err); }
    },
    async get(name) {
      try {
        const r = await (await getClient()).getObject({ namespaceName: cfg.namespace, bucketName: cfg.bucket, objectName: name });
        return await toBuffer(r.value);
      } catch (err) { throw new ReportStorageError(`report storage read failed (${status(err) ?? 'network'})`, err); }
    },
    async head(name) {
      try {
        const r = await (await getClient()).headObject({ namespaceName: cfg.namespace, bucketName: cfg.bucket, objectName: name });
        return { size: Number(r.contentLength) };
      } catch (err) {
        if (status(err) === 404) return null;
        throw new ReportStorageError(`report storage check failed (${status(err) ?? 'network'})`, err);
      }
    },
  };
}

/** In-memory stand-in with the same no-overwrite rule, for tests (including outage simulation). */
export class MemoryObjectBackend implements ObjectBackend {
  readonly label = 'memory';
  readonly objects = new Map<string, Buffer>();
  /** When set, every call fails as if the storage service were unreachable. */
  down = false;
  private check() { if (this.down) throw new ReportStorageError('report storage unavailable (simulated)'); }
  async put(name: string, data: Buffer) {
    this.check();
    if (this.objects.has(name)) throw new ReportStorageError('report storage write failed (412)');
    this.objects.set(name, Buffer.from(data));
  }
  async get(name: string) {
    this.check();
    const v = this.objects.get(name);
    if (!v) throw new ReportStorageError('report storage read failed (404)');
    return Buffer.from(v);
  }
  async head(name: string) { this.check(); const v = this.objects.get(name); return v ? { size: v.length } : null; }
}
