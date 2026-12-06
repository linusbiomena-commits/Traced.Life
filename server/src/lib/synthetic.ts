// Security hardening (6 Dec 2026): what counts as SYNTHETIC test data for development-only controls.
// Only addresses on domains reserved for testing by the IETF (RFC 2606 / RFC 6761) qualify: they can never belong to a
// real person, so a control limited to them can never act on a real customer's record, even in the pilot.
const RESERVED_TLDS = ['.test', '.example', '.invalid', '.localhost'];
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];

export function isReservedTestEmail(email: string | null | undefined): boolean {
  const at = (email ?? '').lastIndexOf('@');
  if (at < 1) return false;
  const domain = email!.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
  if (!domain || domain.includes('@')) return false;
  if (RESERVED_TLDS.some((tld) => domain.endsWith(tld))) return true;
  return RESERVED_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}
