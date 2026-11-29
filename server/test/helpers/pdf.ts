import { deflateSync } from 'node:zlib';

// Synthetic PDFs for the report-upload tests. Everything here is fake test content.
export type PdfPage = { text?: string; hiddenText?: string; arabic?: string; image?: boolean };
export type PdfOptions = {
  pages?: PdfPage[];
  info?: Record<string, string>;
  /** Raw catalog entries, e.g. "/OpenAction 20 0 R". */
  catalogExtra?: string;
  /** Extra numbered objects: [objectNumber, body]. */
  extraObjects?: [number, string][];
  trailerExtra?: string;
  /** Put this text inside a compressed object stream (raw scanner must still see it). */
  objStm?: string;
  truncate?: boolean;
};

const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

export function makePdf(o: PdfOptions = {}): Buffer {
  const pages = o.pages ?? [{ text: 'TRACED synthetic laboratory report LB000149EXP. Result table follows.' }];
  const objs: [number, Buffer | string][] = [];
  const pageIds: number[] = [];
  let next = 10;
  // Shared resources: Helvetica (F1), an Arabic-capable Type0 font with a ToUnicode map (F2), a 1x1 image.
  const arabicChars = [...new Set(pages.flatMap((p) => [...(p.arabic ?? '')]))];
  const cmapLines = arabicChars.map((ch, i) => `<${(i + 1).toString(16).padStart(4, '0')}> <${ch.codePointAt(0)!.toString(16).padStart(4, '0')}>`);
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /T def 1 begincodespacerange <0000> <FFFF> endcodespacerange ${cmapLines.length} beginbfchar ${cmapLines.join(' ')} endbfchar endcmap CMapName currentdict /CMap defineresource pop end end`;
  objs.push([5, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']);
  objs.push([6, '<</Type/Font/Subtype/Type0/BaseFont/TestArabic/Encoding/Identity-H/DescendantFonts[8 0 R]/ToUnicode 7 0 R>>']);
  objs.push([7, `<</Length ${cmap.length}>>\nstream\n${cmap}\nendstream`]);
  objs.push([8, '<</Type/Font/Subtype/CIDFontType2/BaseFont/TestArabic/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor 9 0 R/DW 500>>']);
  objs.push([9, '<</Type/FontDescriptor/FontName/TestArabic/Flags 4/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>']);
  objs.push([4, '<</Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceGray/BitsPerComponent 8/Length 1>>\nstream\n\xff\nendstream']);
  for (const p of pages) {
    const parts: string[] = [];
    if (p.text) parts.push(`BT /F1 11 Tf 40 700 Td (${esc(p.text)}) Tj ET`);
    if (p.hiddenText) parts.push(`BT 3 Tr /F1 11 Tf 40 600 Td (${esc(p.hiddenText)}) Tj ET`); // render mode 3 = invisible
    if (p.arabic) parts.push(`BT /F2 14 Tf 40 500 Td <${[...p.arabic].map((ch) => (arabicChars.indexOf(ch) + 1).toString(16).padStart(4, '0')).join('')}> Tj ET`);
    if (p.image) parts.push('q 200 0 0 200 40 100 cm /Im1 Do Q');
    const content = parts.join('\n');
    const cid = next++; const pid = next++;
    objs.push([cid, `<</Length ${content.length}>>\nstream\n${content}\nendstream`]);
    objs.push([pid, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents ${cid} 0 R/Resources<</Font<</F1 5 0 R/F2 6 0 R>>/XObject<</Im1 4 0 R>>>>>>`]);
    pageIds.push(pid);
  }
  objs.push([1, `<</Type/Catalog/Pages 2 0 R${o.catalogExtra ? ` ${o.catalogExtra}` : ''}>>`]);
  objs.push([2, `<</Type/Pages/Kids[${pageIds.map((i) => `${i} 0 R`).join(' ')}]/Count ${pageIds.length}>>`]);
  if (o.info) objs.push([3, `<<${Object.entries(o.info).map(([k, v]) => `/${k}(${esc(v)})`).join('')}>>`]);
  for (const e of o.extraObjects ?? []) objs.push(e);
  if (o.objStm) {
    const z = deflateSync(Buffer.from(`1 0 ${o.objStm}`, 'latin1'));
    objs.push([90, Buffer.concat([Buffer.from(`<</Type/ObjStm/N 1/First 4/Filter/FlateDecode/Length ${z.length}>>\nstream\n`, 'latin1'), z, Buffer.from('\nendstream', 'latin1')])]);
  }
  objs.sort((a, b) => a[0] - b[0]);
  const chunks: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let offset = chunks[0]!.length;
  const offsets = new Map<number, number>();
  for (const [n, body] of objs) {
    const b = Buffer.concat([Buffer.from(`${n} 0 obj\n`, 'latin1'), Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'), Buffer.from('\nendobj\n', 'latin1')]);
    offsets.set(n, offset);
    chunks.push(b);
    offset += b.length;
  }
  const max = Math.max(...objs.map(([n]) => n));
  let xref = `xref\n0 ${max + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= max; i++) xref += offsets.has(i) ? `${String(offsets.get(i)).padStart(10, '0')} 00000 n \n` : '0000000000 65535 f \n';
  const trailer = `trailer\n<</Size ${max + 1}/Root 1 0 R${o.info ? '/Info 3 0 R' : ''}${o.trailerExtra ? ` ${o.trailerExtra}` : ''}>>\nstartxref\n${offset}\n%%EOF\n`;
  const out = Buffer.concat([...chunks, Buffer.from(xref + trailer, 'latin1')]);
  return o.truncate ? out.subarray(0, Math.floor(out.length * 0.6)) : out;
}
