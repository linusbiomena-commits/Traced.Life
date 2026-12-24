import { Worker } from 'node:worker_threads';

export type CoverDetails = { fullName: string; phone: string; birth: string; email: string; kitId: string; labTestId: string; collectionDate: string; reportDate: string;
  /** Fixed document timestamp (ISO), so the same input always gives the same file. */
  stamp: string };
export type Composed = {
  pdf: Buffer; pages: number;
  /** False when the laboratory layout is not recognised: the report then has the cover and the English pages only. */
  arabic: boolean; translated: number;
  /** Laboratory sentences without approved Arabic wording: they stay in English on the Arabic pages. */
  untranslated: { page: number; text: string }[]; pagesInEnglish: number[];
  /** What the laboratory printed in the PDF next to its own labels (for the reviewer's association check). */
  printed: Partial<Record<'name' | 'testId' | 'collectionDate' | 'birthDate' | 'sex', string[]>>;
};

const WORKER_URL = new URL('./compose.worker.mjs', import.meta.url);

/** Builds the customer's report in a separate thread (60 s, 384 MB). Any failure rejects; nothing partial is returned. */
export function composeReport(laboratory: Buffer, cover: CoverDetails, opts: { timeoutMs?: number; includePending?: boolean } = {}): Promise<Composed> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URL, {
      workerData: { laboratory: new Uint8Array(laboratory), cover, ...(opts.includePending === undefined ? {} : { includePending: opts.includePending }) },
      resourceLimits: { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 64 },
      stdout: true, stderr: true, // library warnings stay out of the API log (they can quote file content)
    });
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('compose_timeout'))), opts.timeoutMs ?? 60_000);
    worker.on('message', (m: { ok: boolean; error?: string; pdf: Uint8Array } & Omit<Composed, 'pdf'>) => finish(() => {
      if (!m.ok) return reject(new Error(m.error ?? 'compose_failed'));
      const { pdf, pages, arabic, translated, untranslated, pagesInEnglish, printed } = m;
      resolve({ pdf: Buffer.from(pdf), pages, arabic, translated, untranslated, pagesInEnglish, printed });
    }));
    worker.on('error', (err) => finish(() => reject(err)));
    worker.on('exit', () => finish(() => reject(new Error('compose_failed'))));
  });
}
