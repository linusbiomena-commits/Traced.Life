import type { Locale } from '../mail/templates.ts';

// Tokens travel in the URL fragment (#token=...), which browsers never send to servers or in
// Referer headers, so they stay out of access logs. The pages that read them come in Phase 2/5.

type LinkKind = 'verify_email' | 'reset_password' | 'staff_setup' | 'admin_setup' | 'sign_in' | 'registration' | 'dashboard' | 'reports' | 'reportReview';

/** Site root per language: country, then language (owner decision 8 Dec 2026; old /traced/ and /ar/traced/ links 301 here). */
export const sitePrefix = (locale: Locale) => (locale === 'ar' ? '/sa/ar/' : '/sa/en/');

const PATHS: Record<LinkKind, string> = {
  registration: 'account/registration/',
  dashboard: 'account/',
  reports: 'account/reports/',
  reportReview: 'admin/report-review/',
  verify_email: 'account/verify-email/',
  reset_password: 'account/reset-password/',
  staff_setup: 'staff/accept-invite/',
  admin_setup: 'admin/accept-invite/',
  sign_in: 'account/sign-in/',
};

export function buildLink(appOrigin: string, kind: LinkKind, locale: Locale, token?: string): string {
  return `${appOrigin}${sitePrefix(locale)}${PATHS[kind]}${token ? `#token=${token}` : ''}`;
}
