import type { Claim, Department, PaymentVoucher, User, Role } from '../types/index.ts';
import { getCurrentActiveStep } from './routing.ts';

export type ReportScope =
  | 'MY_CLAIMS'
  | 'PENDING_APPROVALS'
  | 'CLAIMS_BREAKDOWN'
  | 'SPEND_BY_GL'
  | 'PV_REGISTER'
  | 'JOURNAL_EXPORT';

export function hasRole(user: User | null, role: User['roles'][number]): boolean {
  if (!user) return false;
  return user.roles.includes(role);
}

export function normalizeRoles(input: unknown): Role[] {
  const rawList: unknown[] = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? [input]
      : input !== null && input !== undefined
        ? [input]
        : [];

  const rolesSet = new Set<Role>();

  for (const item of rawList) {
    if (item === null || item === undefined) continue;
    let str = String(item).trim();
    // Remove surrounding quotes (" ' `) and brackets ([] {})
    str = str.replace(/^["'`\[{]+|["'`\]}]+$/g, '').trim();
    if (!str) continue;

    // Split by comma if multiple in string
    const parts = str.split(',').map((p) => p.trim().replace(/^["'`\[{]+|["'`\]}]+$/g, '').trim());
    for (const part of parts) {
      if (!part) continue;
      let clean = part.toUpperCase().replace(/[-_\s]+/g, '_');
      // Map common aliases
      if (clean === 'GROUPCFO' || clean === 'GROUP_CFO') {
        rolesSet.add('GROUP_CFO');
      } else if (clean === 'CFO' || clean === 'CFO_OFFICE') {
        rolesSet.add('CFO_OFFICE');
      } else if (clean === 'COMPANYHEAD' || clean === 'HEAD' || clean === 'COMPANY_HEAD') {
        rolesSet.add('COMPANY_HEAD');
      } else if (clean === 'STAFF' || clean === 'EMPLOYEE') {
        rolesSet.add('EMPLOYEE');
      } else if (clean === 'MANAGER' || clean === 'HOD') {
        rolesSet.add('HOD');
      } else if (clean === 'ADMIN') {
        rolesSet.add('ADMIN');
      } else {
        // Check if it's a direct valid Role
        const validRoles: Role[] = ['EMPLOYEE', 'HOD', 'COMPANY_HEAD', 'CFO_OFFICE', 'GROUP_CFO', 'ADMIN'];
        if (validRoles.includes(clean as Role)) {
          rolesSet.add(clean as Role);
        }
      }
    }
  }

  // Always include EMPLOYEE
  rolesSet.add('EMPLOYEE');
  return Array.from(rolesSet);
}

export function isGroupFinanceOrCfo(user: User | null): boolean {
  return hasRole(user, 'CFO_OFFICE') || hasRole(user, 'GROUP_CFO');
}

/**
 * Core claim visibility rule enforced across lists, details, and reports:
 * - Own claims: always visible
 * - CFO_OFFICE & GROUP_CFO: all companies
 * - COMPANY_HEAD: ALL claims of their company ONLY, nothing from other companies
 * - HOD: claims of their own department (within their company) ONLY
 * - EMPLOYEE / ADMIN (without approver/finance roles): own claims only
 */
export function canViewClaim(user: User | null, claim: Claim): boolean {
  if (!user) return false;
  if (claim.employeeId === user.id) return true;
  if (isGroupFinanceOrCfo(user)) return true;

  // Alternate final approver assigned specifically to this claim
  if (claim.routeSnapshot.some((s) => s.assignedUserId === user.id)) {
    return true;
  }

  if (hasRole(user, 'COMPANY_HEAD') && claim.companyId === user.companyId) {
    return true;
  }

  if (
    hasRole(user, 'HOD') &&
    claim.companyId === user.companyId &&
    claim.departmentId === user.departmentId
  ) {
    return true;
  }

  return false;
}

export function filterVisibleClaims(user: User | null, claims: Claim[]): Claim[] {
  if (!user) return [];
  return claims.filter((c) => canViewClaim(user, c));
}

export function canViewPV(user: User | null, pv: PaymentVoucher): boolean {
  if (!user) return false;
  if (pv.employeeId === user.id) return true;
  if (isGroupFinanceOrCfo(user)) return true;
  if (hasRole(user, 'COMPANY_HEAD') && pv.companyId === user.companyId) return true;
  if (
    hasRole(user, 'HOD') &&
    pv.companyId === user.companyId &&
    pv.departmentId === user.departmentId
  ) {
    return true;
  }
  return false;
}

export function filterVisiblePVs(user: User | null, pvs: PaymentVoucher[]): PaymentVoucher[] {
  if (!user) return [];
  return pvs.filter((pv) => canViewPV(user, pv));
}

/**
 * Returns the company IDs a user is allowed to filter/report on.
 */
export function getPermittedCompanyIds(user: User | null, allCompanyIds: string[]): string[] {
  if (!user) return [];
  if (isGroupFinanceOrCfo(user)) return allCompanyIds;
  return [user.companyId];
}

/**
 * Determines whether the user can act (Approve / Return / Reject) on the claim right now.
 * Strictly enforces:
 * - Nobody may EVER approve their own claim.
 * - ADMIN role grants NO claim approval rights.
 */
export function canActOnClaim(user: User | null, claim: Claim): boolean {
  if (!user || user.status !== 'ACTIVE') return false;
  if (claim.employeeId === user.id) return false; // Hard self-approval prohibition

  const step = getCurrentActiveStep(claim);
  if (!step) return false;

  switch (step.role) {
    case 'HOD':
      if (!hasRole(user, 'HOD')) return false;
      if (step.assignedUserId) return step.assignedUserId === user.id;
      return user.companyId === claim.companyId && user.departmentId === claim.departmentId;

    case 'COMPANY_HEAD':
      if (!hasRole(user, 'COMPANY_HEAD')) return false;
      if (step.assignedUserId) return step.assignedUserId === user.id;
      return user.companyId === claim.companyId;

    case 'CFO_OFFICE': {
      if (!hasRole(user, 'CFO_OFFICE')) return false;
      const finalStep = claim.routeSnapshot.find((s) => s.role === 'GROUP_CFO');
      if (finalStep?.assignedUserId === user.id) return false;
      return true;
    }

    case 'GROUP_CFO': {
      const actedInFinanceCheck = claim.routeSnapshot.some(
        (s) => s.role === 'CFO_OFFICE' && s.actedByUserId === user.id,
      );
      if (actedInFinanceCheck) return false;
      if (hasRole(user, 'GROUP_CFO')) return true;
      if (step.assignedUserId) return step.assignedUserId === user.id;
      return false;
    }

    default:
      return false;
  }
}

export function canEditClaim(user: User | null, claim: Claim): boolean {
  if (!user) return false;
  if (claim.employeeId !== user.id) return false;
  return claim.status === 'DRAFT' || claim.status === 'RETURNED';
}

export function canWithdrawClaim(user: User | null, claim: Claim): boolean {
  if (!user) return false;
  if (claim.employeeId !== user.id) return false;
  // Employee may withdraw only before first approval
  const hasAnyApproval = claim.routeSnapshot.some((s) => s.state === 'APPROVED');
  if (hasAnyApproval) return false;
  return (
    claim.status === 'PENDING_HOD' ||
    claim.status === 'PENDING_COMPANY_HEAD' ||
    claim.status === 'FINANCE_CHECK' ||
    claim.status === 'PENDING_CFO' ||
    claim.status === 'RETURNED'
  );
}

export function isClaimReadOnly(claim: Claim): boolean {
  return (
    claim.status === 'APPROVED' ||
    claim.status === 'PAID' ||
    claim.status === 'REJECTED' ||
    claim.status === 'WITHDRAWN'
  );
}

export function canEditGLCoding(user: User | null, claim?: Claim): boolean {
  if (!user || !hasRole(user, 'CFO_OFFICE')) return false;
  if (!claim) return true;
  if (claim.employeeId === user.id) return false;
  return claim.status === 'FINANCE_CHECK';
}

export function canRecordPayment(user: User | null): boolean {
  return hasRole(user, 'CFO_OFFICE');
}

export function canManageGL(user: User | null): boolean {
  return hasRole(user, 'CFO_OFFICE');
}

export function canVerifyBankDetails(user: User | null): boolean {
  return hasRole(user, 'CFO_OFFICE');
}

export function canAccessAdmin(user: User | null): boolean {
  return hasRole(user, 'ADMIN');
}

export function canManageUsers(actor: User | null): boolean {
  if (!actor) return false;
  return hasRole(actor, 'ADMIN') || hasRole(actor, 'GROUP_CFO');
}

export function canViewTeam(actor: User | null): boolean {
  if (!actor || canManageUsers(actor)) return false;
  return hasRole(actor, 'HOD') || hasRole(actor, 'COMPANY_HEAD');
}

export function isInUserTeam(
  actor: User | null,
  target: User,
  departments: Department[],
): boolean {
  if (!actor || !target) return false;
  if (target.id === actor.id) return false;
  if (target.status !== 'ACTIVE' && target.status !== 'DEACTIVATED') return false;

  const inHodTeam =
    hasRole(actor, 'HOD') &&
    departments.some((d) => d.id === target.departmentId && d.hodUserId === actor.id);

  const inCompanyHeadTeam =
    hasRole(actor, 'COMPANY_HEAD') && target.companyId === actor.companyId;

  return inHodTeam || inCompanyHeadTeam;
}

export function canAccessGroupCfoQueue(user: User | null, claims: Claim[] = []): boolean {
  if (!user) return false;
  if (hasRole(user, 'GROUP_CFO')) return true;
  // Also allow alternate final approver if assigned to any pending CFO claim
  return claims.some(
    (c) =>
      c.status === 'PENDING_CFO' &&
      c.employeeId !== user.id &&
      c.routeSnapshot.some((s) => s.role === 'GROUP_CFO' && s.assignedUserId === user.id),
  );
}

export function canAccessReport(user: User | null, report: ReportScope): boolean {
  if (!user) return false;
  switch (report) {
    case 'MY_CLAIMS':
      return true;
    case 'PENDING_APPROVALS':
      return (
        hasRole(user, 'HOD') ||
        hasRole(user, 'COMPANY_HEAD') ||
        hasRole(user, 'CFO_OFFICE') ||
        hasRole(user, 'GROUP_CFO')
      );
    case 'CLAIMS_BREAKDOWN':
      return (
        hasRole(user, 'HOD') ||
        hasRole(user, 'COMPANY_HEAD') ||
        hasRole(user, 'CFO_OFFICE') ||
        hasRole(user, 'GROUP_CFO')
      );
    case 'SPEND_BY_GL':
      return (
        hasRole(user, 'COMPANY_HEAD') ||
        hasRole(user, 'CFO_OFFICE') ||
        hasRole(user, 'GROUP_CFO')
      );
    case 'PV_REGISTER':
      return (
        hasRole(user, 'COMPANY_HEAD') ||
        hasRole(user, 'CFO_OFFICE') ||
        hasRole(user, 'GROUP_CFO')
      );
    case 'JOURNAL_EXPORT':
      return hasRole(user, 'CFO_OFFICE') || hasRole(user, 'GROUP_CFO');
    default:
      return false;
  }
}
