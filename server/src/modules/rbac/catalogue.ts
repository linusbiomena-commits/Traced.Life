// Role/permission catalogue. The database (migration 0003) is the source of truth at runtime;
// this file gives the code type-safe keys, and a test asserts both stay identical.

export const ROLES = {
  customer: { requiresMfa: false },
  // Two-step verification is optional for every role (owner policy 6 Dec 2026, migration 0028 supersedes 0027).
  collection_staff: { requiresMfa: false },
  // Phase 9 Milestone 4: partner staff who arrange Wareed home visits (only role that sees customer contact data).
  home_visit_coordinator: { requiresMfa: false },
  lab_operator: { requiresMfa: false },
  // Phase 9 Milestone 5: LinusBio MENA report review/release, physician review, partner report viewing.
  report_reviewer: { requiresMfa: false },
  physician_reviewer: { requiresMfa: false },
  partner_report_viewer: { requiresMfa: false },
  partner_report_downloader: { requiresMfa: false },
  admin: { requiresMfa: false },
  super_admin: { requiresMfa: false },
  auditor: { requiresMfa: false },
  // Owner instruction (1 Dec 2026, migration 0025): LinusBio MENA central inventory (receipt, inspection, international shipment).
  mena_inventory: { requiresMfa: false },
} as const;

export type RoleKey = keyof typeof ROLES;

export const PERMISSIONS = [
  'registration.create_own',
  'registration.read_own',
  'collection.scan',
  'collection.collect',
  'custody.record_branch',
  'custody.record_lab',
  'custody.correct',
  'registration.read_full',
  'registration.manage',
  'qr.revoke',
  'email.manage',
  'staff.manage',
  'branch.manage',
  'audit.read',
  'stats.read',
  'report.export',
  'report.export_pii',
  'admin.manage',
  'form.approve',
  'consent.manage',
  'instructions.draft',
  // Phase 9 Package 1 (migration 0014): laboratory PDF reports.
  'report.upload',
  'report.view_status',
  'report.manage',
  'report.correct',
  // Phase 9 Package 2A (migration 0015): identifiers, kits, organisations.
  'partner_ref.record',
  'lab.accession',
  'kit.manage',
  'org.manage',
  // Phase 9 Package 2B (migration 0016).
  'kit.receive',
  // Phase 9 Milestone 2 (migration 0018): consent pack and questionnaire.
  'questionnaire.read_sample',
  'questionnaire.read_lifestyle',
  'consent.withdraw_record',
  // Phase 9 Package 2C (migration 0019): partner kit linking.
  'kit.link',
  // Phase 9 Milestone 4 (migration 0020).
  'payment.record',
  'home_visit.manage',
  'home_kit.manage',
  'data_rights.manage',
  // Phase 9 Milestone 5 (migration 0022): report review, physician review, personalisation, release, partner viewing.
  'report.review',
  'report.physician_review',
  'report.personalise',
  'report.release',
  'report.read_content',
  'report.partner_view',
  'report.partner_download',
  // Migration 0025: LinusBio MENA central inventory.
  'mena.view',
  'mena.receive',
  'mena.ship',
  'mena.pickup', // D16 (migration 0026): physical pickup at partner branches
  // Migration 0037: Customer Registration setting (open / close new customer registrations).
  'registration.control',
  // Migration 0038: approve or withdraw a partner branch for TRACED services.
  'branch.authorize',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ADMIN_COMMON: Permission[] = [
  'custody.record_branch', 'custody.record_lab', 'custody.correct',
  'registration.read_full', 'registration.manage', 'qr.revoke', 'email.manage',
  'staff.manage', 'branch.manage', 'branch.authorize', 'audit.read', 'stats.read', 'report.export', 'instructions.draft',
];

export const ROLE_PERMISSIONS: Record<RoleKey, Permission[]> = {
  customer: ['registration.create_own', 'registration.read_own'],
  collection_staff: ['collection.scan', 'collection.collect', 'custody.record_branch', 'partner_ref.record', 'kit.receive', 'kit.link', 'payment.record'],
  home_visit_coordinator: ['collection.scan', 'home_visit.manage', 'payment.record'],
  lab_operator: ['custody.record_lab', 'report.upload', 'lab.accession', 'questionnaire.read_sample', 'questionnaire.read_lifestyle'],
  report_reviewer: ['report.review', 'report.personalise', 'report.release', 'report.read_content', 'report.view_status'],
  physician_reviewer: ['report.physician_review', 'report.read_content', 'report.view_status'],
  partner_report_viewer: ['report.partner_view'],
  partner_report_downloader: ['report.partner_view', 'report.partner_download'],
  admin: [...ADMIN_COMMON, 'report.view_status', 'report.manage', 'kit.manage', 'org.manage', 'questionnaire.read_sample', 'questionnaire.read_lifestyle', 'consent.withdraw_record', 'payment.record', 'home_visit.manage', 'home_kit.manage', 'data_rights.manage', 'mena.view'],
  super_admin: [...ADMIN_COMMON, 'report.export_pii', 'admin.manage', 'form.approve', 'consent.manage', 'report.view_status', 'report.manage', 'report.correct', 'kit.manage', 'org.manage', 'questionnaire.read_sample', 'questionnaire.read_lifestyle', 'consent.withdraw_record', 'payment.record', 'home_visit.manage', 'home_kit.manage', 'data_rights.manage', 'mena.view', 'registration.control'],
  auditor: ['audit.read', 'stats.read', 'report.export'],
  mena_inventory: ['mena.view', 'mena.pickup', 'mena.receive', 'mena.ship'],
};

/** Roles that may only be granted to staff-side accounts (never mixed with `customer`). */
export const STAFF_SIDE_ROLES: RoleKey[] = ['collection_staff', 'home_visit_coordinator', 'lab_operator', 'report_reviewer', 'physician_reviewer',
  'partner_report_viewer', 'partner_report_downloader', 'admin', 'super_admin', 'auditor', 'mena_inventory'];
/** Partner roles that work at assigned branches (branch assignments allowed). */
export const BRANCH_ROLES: RoleKey[] = ['collection_staff', 'home_visit_coordinator', 'partner_report_viewer', 'partner_report_downloader'];

export function isRoleKey(value: string): value is RoleKey {
  return Object.hasOwn(ROLES, value);
}
