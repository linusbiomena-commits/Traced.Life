// Role/permission catalogue. The database (migration 0003) is the source of truth at runtime;
// this file gives the code type-safe keys, and a test asserts both stay identical.

export const ROLES = {
  customer: { requiresMfa: false },
  collection_staff: { requiresMfa: false },
  lab_operator: { requiresMfa: true },
  admin: { requiresMfa: true },
  super_admin: { requiresMfa: true },
  auditor: { requiresMfa: true },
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
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ADMIN_COMMON: Permission[] = [
  'custody.record_branch', 'custody.record_lab', 'custody.correct',
  'registration.read_full', 'registration.manage', 'qr.revoke', 'email.manage',
  'staff.manage', 'branch.manage', 'audit.read', 'stats.read', 'report.export', 'instructions.draft',
];

export const ROLE_PERMISSIONS: Record<RoleKey, Permission[]> = {
  customer: ['registration.create_own', 'registration.read_own'],
  collection_staff: ['collection.scan', 'collection.collect', 'custody.record_branch', 'partner_ref.record', 'kit.receive', 'questionnaire.read_sample', 'kit.link'],
  lab_operator: ['custody.record_lab', 'report.upload', 'lab.accession'],
  admin: [...ADMIN_COMMON, 'report.view_status', 'report.manage', 'kit.manage', 'org.manage', 'questionnaire.read_sample', 'questionnaire.read_lifestyle', 'consent.withdraw_record'],
  super_admin: [...ADMIN_COMMON, 'report.export_pii', 'admin.manage', 'form.approve', 'consent.manage', 'report.view_status', 'report.manage', 'report.correct', 'kit.manage', 'org.manage', 'questionnaire.read_sample', 'questionnaire.read_lifestyle', 'consent.withdraw_record'],
  auditor: ['audit.read', 'stats.read', 'report.export'],
};

/** Roles that may only be granted to staff-side accounts (never mixed with `customer`). */
export const STAFF_SIDE_ROLES: RoleKey[] = ['collection_staff', 'lab_operator', 'admin', 'super_admin', 'auditor'];

export function isRoleKey(value: string): value is RoleKey {
  return Object.hasOwn(ROLES, value);
}
