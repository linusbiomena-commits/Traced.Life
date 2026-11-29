import { describe, expect, it } from 'vitest';
import { inspectPdf, type Identifiers } from '../src/modules/reports/inspect.ts';
import { makePdf } from './helpers/pdf.ts';

const ids: Identifiers = { names: [['Zaynab', 'Qaramzi']], fullNames: ['Huda Qaramzi'], emails: ['huda.q@example.com'], phones: ['+966551112233'], dates: ['2016-03-09'] };
const arIds: Identifiers = { names: [['زينب', 'القرمزي']], fullNames: [], emails: [], phones: [], dates: [] };

describe('PDF inspection (worker thread, synthetic files)', () => {
  it('a plain coded report passes', async () => {
    const r = await inspectPdf(makePdf(), ids);
    expect(r).toMatchObject({ ok: true, rejects: [], findings: [], pages: 1 });
    expect(r.textChars).toBeGreaterThan(20);
  });
  it('identity in visible text, hidden text, metadata or the file name is found', async () => {
    expect((await inspectPdf(makePdf({ pages: [{ text: 'Patient: Zaynab Qaramzi' }] }), ids)).findings).toContain('patient_name');
    expect((await inspectPdf(makePdf({ pages: [{ text: 'Coded report', hiddenText: 'zaynab QARAMZI' }] }), ids)).findings).toContain('patient_name');
    expect((await inspectPdf(makePdf({ info: { Author: 'Huda Qaramzi', Title: 'x' } }), ids)).findings).toContain('contact_name');
    expect((await inspectPdf(makePdf(), ids, { extraTexts: ['report-zaynab-qaramzi.pdf'] })).findings).toContain('patient_name');
    expect((await inspectPdf(makePdf({ pages: [{ text: 'Contact huda.q@example.com or 0551112233, born 09/03/2016' }] }), ids)).findings).toEqual(expect.arrayContaining(['email', 'phone', 'birth_date']));
  });
  it('an Arabic name is found, with or without diacritics and alef variants', async () => {
    expect((await inspectPdf(makePdf({ pages: [{ text: 'Coded', arabic: 'زَيْنَب القُرمزي' }] }), arIds)).findings).toContain('patient_name');
    expect((await inspectPdf(makePdf({ pages: [{ text: 'Coded', arabic: 'زينب ألقرمزي' }] }), arIds)).findings).toContain('patient_name');
  });
  it('images, scanned pages and generic identifiers make the check inconclusive', async () => {
    expect((await inspectPdf(makePdf({ pages: [{ image: true }] }), ids)).findings).toEqual(expect.arrayContaining(['images_present', 'scanned_pages']));
    expect((await inspectPdf(makePdf({ pages: [{ text: 'ID 1012345678 lab@example.org' }] }), ids)).findings).toEqual(expect.arrayContaining(['national_id_like', 'email_like']));
  });
  it('active content, attachments, encryption, obfuscation, object streams and broken files are refused', async () => {
    const js = makePdf({ catalogExtra: '/OpenAction 20 0 R', extraObjects: [[20, '<</S/JavaScript/JS(app.alert(1))>>']] });
    expect((await inspectPdf(js, ids)).rejects).toContain('javascript');
    const obf = makePdf({ catalogExtra: '/OpenAction 20 0 R', extraObjects: [[20, '<</S/J#61vaScript/J#53(app.alert(1))>>']] });
    expect((await inspectPdf(obf, ids)).rejects).toContain('javascript');
    const launch = makePdf({ catalogExtra: '/OpenAction 20 0 R', extraObjects: [[20, '<</S/Launch/F(cmd.exe)>>']] });
    expect((await inspectPdf(launch, ids)).rejects).toContain('launch_action');
    const att = makePdf({ catalogExtra: '/Names<</EmbeddedFiles 21 0 R>>', extraObjects: [[21, '<</Names[(a.txt) 22 0 R]>>'], [22, '<</Type/Filespec/F(a.txt)>>']] });
    expect((await inspectPdf(att, ids)).rejects).toContain('embedded_file');
    const enc = makePdf({ trailerExtra: '/Encrypt 23 0 R', extraObjects: [[23, '<</Filter/Standard/V 1/R 2/O(xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx)/U(xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx)/P -4>>']] });
    expect((await inspectPdf(enc, ids)).rejects).toContain('encrypted');
    expect((await inspectPdf(makePdf({ objStm: '<</S/JavaScript/JS(x)>>' }), ids)).rejects).toContain('javascript');
    expect((await inspectPdf(makePdf({ truncate: true }), ids)).ok).toBe(false);
    expect((await inspectPdf(Buffer.from('MZ not a pdf at all, just bytes'), ids)).rejects).toContain('not_pdf');
  });
});
