import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { pageHeading } from '../core/ui.js';

// Opened when a permanent kit label is scanned with an ordinary phone camera. Static: main.js removes the
// token from the address bar and it is never sent anywhere. Only authorised TRACED tools identify kits.
export default function render({ app }) {
  mount(app, h('div', { class: 'p-narrow' }, pageHeading(t('kitInfo.title')), h('div', { class: 'p-card' }, h('p', {}, t('kitInfo.body')))));
}
