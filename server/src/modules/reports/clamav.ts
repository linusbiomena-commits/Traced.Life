import { connect } from 'node:net';

export type ScanResult =
  | { status: 'clean'; engine: string | null; ms: number }
  | { status: 'infected'; signature: string; engine: string | null; ms: number }
  | { status: 'unavailable'; reason: string; ms: number };

function clamdCommand(host: string, port: number, command: string, payload: Buffer | null, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = connect({ host, port });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('timeout')); }, timeoutMs);
    sock.on('error', (e) => { clearTimeout(timer); reject(e); });
    sock.on('data', (d) => chunks.push(d));
    sock.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString('utf8').replace(/\0+$/, '').trim()); });
    sock.on('connect', () => {
      sock.write(`z${command}\0`);
      if (payload) {
        // INSTREAM: <uint32 BE length><bytes> ... terminated by a zero-length chunk.
        for (let off = 0; off < payload.length; off += 1024 * 1024) {
          const part = payload.subarray(off, Math.min(payload.length, off + 1024 * 1024));
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.length);
          sock.write(len);
          sock.write(part);
        }
        sock.write(Buffer.alloc(4));
      }
    });
  });
}

/**
 * Scans a buffer with clamd (ClamAV daemon) over TCP. Anything other than a clear "OK" or "FOUND" is
 * "unavailable", and the caller keeps the file quarantined: an unscanned file is never released.
 */
export async function scanWithClamd(target: { host: string; port: number } | undefined, data: Buffer, timeoutMs = 60_000): Promise<ScanResult> {
  const started = Date.now();
  if (!target) return { status: 'unavailable', reason: 'not_configured', ms: 0 };
  try {
    const engine = await clamdCommand(target.host, target.port, 'VERSION', null, 5000).catch(() => null);
    const reply = await clamdCommand(target.host, target.port, 'INSTREAM', data, timeoutMs);
    const ms = Date.now() - started;
    if (/^stream: OK$/.test(reply)) return { status: 'clean', engine, ms };
    const found = /^stream: (.+) FOUND$/.exec(reply);
    if (found) return { status: 'infected', signature: found[1]!.slice(0, 120), engine, ms };
    return { status: 'unavailable', reason: /size limit/i.test(reply) ? 'size_limit' : 'scanner_error', ms };
  } catch (err) {
    return { status: 'unavailable', reason: (err as Error).message === 'timeout' ? 'timeout' : 'unreachable', ms: Date.now() - started };
  }
}
