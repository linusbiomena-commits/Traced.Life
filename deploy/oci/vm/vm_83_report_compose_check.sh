#!/bin/bash
# TRACED VM (24 Dec 2026): read-only check that an API image can build the automatic customer report on this server.
# Synthetic PDF only, no network, no database, no stored report. Usage (root): vm_83_report_compose_check.sh <git-commit>
set -uo pipefail
REF="$1"; [[ "$REF" =~ ^[0-9a-f]{7,40}$ ]] || { echo "refusing: bad commit"; exit 2; }
MEM=$(docker inspect -f '{{.HostConfig.Memory}}' traced-api); RO=$(docker inspect -f '{{.HostConfig.ReadonlyRootfs}}' traced-api)
echo "live API container: memory limit $MEM bytes (0 = none), read-only root $RO"; free -m | sed -n 1,2p
echo "live release policy setting: $(grep -h '^PILOT_RELEASE_POLICY=' /run/traced/api.env || echo 'not set')"
ARGS=(--rm --network none); [ "$MEM" != 0 ] && ARGS+=(--memory "$MEM"); [ "$RO" = true ] && ARGS+=(--read-only --tmpfs /tmp)
timeout 120 docker run "${ARGS[@]}" "traced-api:$REF" node --import tsx -e "
(async () => {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const { composeReport } = await import('./server/src/modules/reports/final/compose.ts');
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 14; i++) { const p = d.addPage([612, 792]); p.drawText('Hair Analysis', { x: 25, y: 640, size: 24, font: f }); p.drawText('Magnesium', { x: 25, y: 600, size: 16, font: f }); }
  const t = Date.now();
  const r = await composeReport(Buffer.from(await d.save()), { fullName: 'Synthetic Check', phone: '', birth: '01 Jan 1990', email: 'check@example.test', kitId: 'TEST', labTestId: 'TEST', collectionDate: '', reportDate: '', stamp: '2026-12-24T00:00:00.000Z' });
  console.log(r.pages === 29 && r.arabic ? 'PASS' : 'FAIL', 'report built:', r.pages, 'pages, Arabic', r.arabic, r.pdf.length, 'bytes,', Date.now() - t, 'ms');
  const S = 'This synthetic sentence has no approved Arabic wording yet.';
  const e = await PDFDocument.create(); const g = await e.embedFont(StandardFonts.Helvetica); const q = e.addPage([612, 792]);
  q.drawText('Hair Analysis', { x: 25, y: 640, size: 24, font: g }); q.drawText(S, { x: 25, y: 500, size: 9, font: g });
  const cover = { fullName: 'Synthetic Check', phone: '', birth: '', email: 'check@example.test', kitId: 'TEST', labTestId: 'TEST', collectionDate: '', reportDate: '', stamp: '2026-12-24T00:00:00.000Z' };
  const w = await composeReport(Buffer.from(await e.save()), cover, { wording: [{ lang: 'ar', scope: 'all_reports', source: S, text: '\u0646\u0635 \u0645\u0635\u062d\u062d' }, { lang: 'en', scope: 'all_reports', source: S, text: 'Corrected text.' }] });
  console.log(w.untranslated.length === 0 && w.notFitting.length === 0 && w.texts.some((x) => x.english && x.arabicSaved) ? 'PASS' : 'FAIL', 'text corrections applied in English and Arabic');
  const n = await PDFDocument.create(); const k = await n.embedFont(StandardFonts.Helvetica); const v = n.addPage([612, 792]);
  v.drawText('Hair Analysis', { x: 25, y: 640, size: 24, font: k }); v.drawText('Do not start, stop, or change any medication or supplement based only on this report.', { x: 25, y: 500, size: 9, font: k });
  const x = await composeReport(Buffer.from(await n.save()), cover);
  console.log(x.untranslated.length === 0 && x.texts.every((y) => y.arabic) ? 'PASS' : 'FAIL', 'newer laboratory wording is in Arabic by default');
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });"
