import { h } from '../core/dom.js';
import { formatDateTime, lang, t } from '../core/i18n.js';

// Phase 9 Package 2B: shared pieces for permanent kits. The kit QR holds only an opaque token
// ("k1_…"); the typed fallback is the Kit ID TRC-SA-00001 (never an Order ID, which contains "/").
export const KIT_TOKEN_RE = /(?:^|#)(k[12]_[A-Za-z0-9_-]{43})$/;
export const KIT_ID_RE = /^TRC-SA-\d{5,}$/i;

export function kitCodeFrom(text) {
  const value = (text || '').trim();
  if (!value || value.length > 300) return null;
  const token = KIT_TOKEN_RE.exec(value);
  if (token) return token[1];
  return KIT_ID_RE.test(value) ? value.toUpperCase() : null;
}

export const KIT_SCANNER_LABELS = { notALabel: 'kit.notALabel', manualLabel: 'kit.manualLabel', manualHint: 'kit.manualHint', find: 'kit.find', scanTitle: 'kit.scanTitle', scanLead: 'kit.scanLead' };
export const kitStatus = (s) => t(`kit.status.${s}`);
export function kitBadge(status) {
  const muted = ['damaged', 'missing', 'revoked', 'consumed'].includes(status);
  return h('span', { class: `p-badge${muted ? ' p-badge--muted' : ''}` }, kitStatus(status));
}
export const branchName = (b) => (b ? `${lang === 'ar' ? b.nameAr : b.nameEn}${b.code ? ` (${b.code})` : ''}` : '–');
/** Migration 0041: a kit sent to the whole organisation has no branch until it is linked to an order. */
export const kitPlace = (k) => (k.branch ? branchName(k.branch) : k.organization ? t('kit.orgAll', { org: lang === 'ar' ? k.organization.nameAr : k.organization.nameEn }) : '–');
export const when = (iso) => (iso ? formatDateTime(iso) : '–');
export const ltr = (text) => (text ? h('span', { class: 'p-ltr', dir: 'ltr' }, text) : '–');
