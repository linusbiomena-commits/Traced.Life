import { Worker } from 'node:worker_threads';

export type CoverDetails = { fullName: string; phone: string; birth: string; email: string; kitId: string; labTestId: string; collectionDate: string; reportDate: string;
  /** Fixed document timestamp (ISO), so the same input always gives the same file. */
  stamp: string };
export type WordingLang = 'en' | 'ar';
/** A reviewer's saved correction: the laboratory's sentence and the text that replaces it. */
export type SavedWording = { lang: WordingLang; scope: 'all_reports' | 'this_report'; source: string; text: string };
export type ReportText = { source: string; kind: 'text' | 'label' | 'result'; pages: number[]; arabic: string | null; arabicSaved: boolean; draftArabic: string | null; english: string | null };
export type Composed = {
  pdf: Buffer; pages: number;
  /** False when the laboratory layout is not recognised: the report then has the cover and the English pages only. */
  arabic: boolean; translated: number;
  /** Laboratory sentences without approved Arabic wording: they stay in English on the Arabic pages. */
  untranslated: { page: number; text: string }[]; pagesInEnglish: number[];
  /** What the laboratory printed in the PDF next to its own labels (for the reviewer's association check). */
  /** Every text of the report the reviewer may read and correct (see wording.mjs). */
  texts: ReportText[];
  /** Where these texts (`units`: positions in `texts`) stand in the finished report, for editing on the page. PDF points, from the bottom left. */
  regions: { page: number; lang: WordingLang; units: number[]; x0: number; x1: number; y0: number; y1: number; size: number; block: boolean }[];
  /** Corrections that do not fit in their place on the page. */
  notFitting: { lang: WordingLang; source: string }[];
  printed: Partial<Record<'name' | 'testId' | 'collectionDate' | 'birthDate' | 'sex', string[]>>;
};

const WORKER_URL = new URL('./compose.worker.mjs', import.meta.url);

/** Builds the customer's report in a separate thread (60 s, 384 MB). Any failure rejects; nothing partial is returned. */
export function composeReport(laboratory: Buffer, cover: CoverDetails, opts: { timeoutMs?: number; includePending?: boolean; wording?: SavedWording[] } = {}): Promise<Composed> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URL, {
      workerData: { laboratory: new Uint8Array(laboratory), cover, wording: opts.wording ?? [], ...(opts.includePending === undefined ? {} : { includePending: opts.includePending }) },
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
      const { pdf, ...rest } = m;
      resolve({ pdf: Buffer.from(pdf), pages: rest.pages, arabic: rest.arabic, translated: rest.translated, untranslated: rest.untranslated, pagesInEnglish: rest.pagesInEnglish,
        printed: rest.printed, texts: rest.texts, regions: rest.regions, notFitting: rest.notFitting });
    }));
    worker.on('error', (err) => finish(() => reject(err)));
    worker.on('exit', () => finish(() => reject(new Error('compose_failed'))));
  });
}
