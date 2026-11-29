import { Worker } from 'node:worker_threads';

export type Identifiers = { names: [string, string][]; fullNames: string[]; emails: string[]; phones: string[]; dates: string[] };
export type Inspection = {
  ok: boolean;
  /** Hard failures: the file is refused and nothing is stored. */
  rejects: string[];
  /** Privacy findings (codes only). */
  findings: string[];
  pages: number;
  textChars: number;
  imagePages: number;
  scannedPages: number;
  ms: number;
};

/** Findings that mean patient identity is in the file: quarantine, never release. */
export const IDENTITY_FINDINGS = new Set(['patient_name', 'contact_name', 'email', 'phone', 'birth_date']);
/** Findings that make the automated check inconclusive: a person must review before release. */
export const REVIEW_FINDINGS = new Set(['possible_patient_name', 'national_id_like', 'phone_like', 'email_like', 'images_present', 'scanned_pages',
  'no_text_layer', 'annotations', 'form_fields', 'stream_decode_error']);

const WORKER_URL = new URL('./pdf-inspect.worker.mjs', import.meta.url);

/**
 * Inspects a PDF in a separate thread: 30 s and 384 MB heap at most. A timeout or crash is a refusal
 * ("inspection_failed"), never a pass.
 */
export function inspectPdf(bytes: Buffer, identifiers: Identifiers, opts: { timeoutMs?: number; maxPages?: number; extraTexts?: string[] } = {}): Promise<Inspection> {
  const started = Date.now();
  return new Promise((resolve) => {
    const data = new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const worker = new Worker(WORKER_URL, {
      workerData: { bytes: data, identifiers, maxPages: opts.maxPages ?? 100, extraTexts: opts.extraTexts ?? [] },
      resourceLimits: { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 64 },
      stdout: true, stderr: true, // pdf.js warnings stay out of the API log (they can quote file content)
    });
    let done = false;
    const finish = (r: Omit<Inspection, 'ms'>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve({ ...r, ms: Date.now() - started });
    };
    const fail = (code: string) => finish({ ok: false, rejects: [code], findings: [], pages: 0, textChars: 0, imagePages: 0, scannedPages: 0 });
    const timer = setTimeout(() => fail('inspection_timeout'), opts.timeoutMs ?? 30_000);
    worker.on('message', (m: Partial<Omit<Inspection, 'ms'>>) => finish({ ok: false, rejects: [], pages: 0, textChars: 0, imagePages: 0, scannedPages: 0, findings: [], ...m }));
    worker.on('error', () => fail('inspection_failed'));
    worker.on('exit', () => fail('inspection_failed'));
  });
}
