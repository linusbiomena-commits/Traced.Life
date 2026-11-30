import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle } from '../core/ui.js';
import { adminPage } from './admin-common.js';
import { kitRecordView } from './admin-kit.js';
import { KIT_SCANNER_LABELS, kitCodeFrom } from './kit-common.js';
import { sampleScanner } from './sample-common.js';

// Phase 9 Package 2B: administrators scan the permanent Kit QR (camera, USB scanner or typed Kit ID).
// Scanning only looks the kit up (audited); it never changes anything.
export default async function render({ app }) {
  const result = h('div');
  let last = null;
  const show = async (code, message) => {
    const rec = await api('POST', '/admin/kits/scan', { code });
    last = code;
    mount(result, h('div', { class: 'p-stack' }, message ? alertBox('success', message) : null, kitRecordView(rec, (m) => show(last, m))));
  };
  const scanner = sampleScanner(async (code) => {
    try {
      await show(code);
    } catch (err) {
      mount(scanner.status, alertBox('error', errorMessage(err)));
    }
  }, kitCodeFrom, KIT_SCANNER_LABELS);
  mount(app, adminPage(t('kit.scanPageTitle'), t('kit.scanPageLead'),
    h('p', {}, h('a', { href: pageUrl('admin-kits') }, t('kit.back'))), scanner.el, result));
  focusTitle();
}
