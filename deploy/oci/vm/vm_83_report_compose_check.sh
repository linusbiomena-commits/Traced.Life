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
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });"
