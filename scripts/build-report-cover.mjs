// Builds the blank customer-report cover (LBM-TRC-RPT-COV v1.0) from page 1 of the owner's approved sample:
//   node scripts/build-report-cover.mjs "<Traced_Result_Report_Sample.pdf>"
// The sample's customer values are removed from the page content; everything else stays exactly as approved.
import fs from 'node:fs';
import { PDFArray, PDFDocument, PDFName, decodePDFRawStream } from 'pdf-lib';
import { textOperators, withoutText } from '../server/src/modules/reports/final/content-stream.mjs';

const src = await PDFDocument.load(fs.readFileSync(process.argv[2]));
const doc = await PDFDocument.create();
const [page] = await doc.copyPages(src, [0]);
doc.addPage(page);
const c = page.node.Contents();
const streams = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c];
const bytes = Buffer.concat(streams.flatMap((s) => [Buffer.from(decodePDFRawStream(s).decode()), Buffer.from('\n')]));
const BANDS = [[583, 596], [548, 561], [513, 526], [478, 491], [443, 456]]; // the white value boxes
const ops = textOperators(bytes).filter((o) => BANDS.some(([a, b]) => o.y > a && o.y < b));
page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(withoutText(bytes, ops))));
doc.setTitle('Your Traced Report');
doc.setProducer('TRACED MENA');
fs.writeFileSync('server/src/modules/reports/final/assets/cover-LBM-TRC-RPT-COV-v1.0.pdf', await doc.save());
console.log(`removed ${ops.length} sample value operators`);
