import { describe, expect, it } from 'vitest';
import type { ApprovalStepSnapshot, Claim, ClaimStatus, Department, Role, User } from '../types';
import {
  canActOnClaim,
  canManageUsers,
  canViewTeam,
  canWithdrawClaim,
  filterVisibleClaims,
  isInUserTeam,
  normalizeRoles,
} from './permissions';

function makeUser(overrides: Partial<User> & { id: string; roles: Role[] }): User {
  return {
    email: `${overrides.id}@wanggroup.my`,
    fullName: overrides.fullName ?? overrides.id.toUpperCase(),
    icOrStaffNo: `WG-${overrides.id}`,
    mobile: '012-0000000',
    companyId: overrides.companyId ?? 'comp-iwc',
    departmentId: overrides.departmentId ?? 'dept-audit',
    status: overrides.status ?? 'ACTIVE',
    emailVerified: true,
    bankName: 'Maybank',
    bankAccountHolder: overrides.fullName ?? overrides.id.toUpperCase(),
    bankAccountNo: '1234567890',
    bankDetailsStatus: 'VERIFIED',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeStandardRoute(activeStatus: ClaimStatus, overrides?: Partial<ApprovalStepSnapshot>[]): ApprovalStepSnapshot[] {
  const base: ApprovalStepSnapshot[] = [
    {
      stepIndex: 0,
      role: 'HOD',
      statusWhenActive: 'PENDING_HOD',
      assignedUserId: 'user-hod-iwc-audit',
      assignedLabel: 'HOD Audit',
      state: 'PENDING',
    },
    {
      stepIndex: 1,
      role: 'COMPANY_HEAD',
      statusWhenActive: 'PENDING_COMPANY_HEAD',
      assignedUserId: 'user-head-iwc',
      assignedLabel: 'Head IWC',
      state: 'PENDING',
    },
    {
      stepIndex: 2,
      role: 'CFO_OFFICE',
      statusWhenActive: 'FINANCE_CHECK',
      assignedUserId: null,
      assignedLabel: 'CFO Office',
      state: 'PENDING',
    },
    {
      stepIndex: 3,
      role: 'GROUP_CFO',
      statusWhenActive: 'PENDING_CFO',
      assignedUserId: 'user-cfo',
      assignedLabel: 'Group CFO',
      state: 'PENDING',
    },
  ];

  const order: ClaimStatus[] = ['PENDING_HOD', 'PENDING_COMPANY_HEAD', 'FINANCE_CHECK', 'PENDING_CFO'];
  const activeIdx = order.indexOf(activeStatus);

  return base.map((step, i) => ({
    ...step,
    state: activeIdx > i ? 'APPROVED' : 'PENDING',
    ...(overrides?.[i] ?? {}),
  }));
}

function makeClaim(overrides: Partial<Claim> & { id: string }): Claim {
  const status = overrides.status ?? 'PENDING_HOD';
  return {
    claimNo: `CLM-2026-${overrides.id}`,
    employeeId: overrides.employeeId ?? 'user-emp-iwc-audit',
    companyId: overrides.companyId ?? 'comp-iwc',
    departmentId: overrides.departmentId ?? 'dept-audit',
    title: 'Test Claim',
    claimMonth: '2026-11',
    status,
    lines: [],
    totalAmount: 2500,
    approvedTotal: overrides.approvedTotal ?? (overrides.totalAmount ?? 2500),
    totalSst: 0,
    routeSnapshot: overrides.routeSnapshot ?? makeStandardRoute(status),
    thresholdSnapshot: 2000,
    approvalHistory: [],
    lastActionAt: '2026-11-01T00:00:00.000Z',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('permissions', () => {
  const empIwcAudit = makeUser({
    id: 'user-emp-iwc-audit',
    companyId: 'comp-iwc',
    departmentId: 'dept-audit',
    roles: ['EMPLOYEE'],
  });
  const empIwcTax = makeUser({
    id: 'user-emp-iwc-tax',
    companyId: 'comp-iwc',
    departmentId: 'dept-tax',
    roles: ['EMPLOYEE'],
  });
  const hodIwcAudit = makeUser({
    id: 'user-hod-iwc-audit',
    companyId: 'comp-iwc',
    departmentId: 'dept-audit',
    roles: ['EMPLOYEE', 'HOD'],
  });
  const headIwc = makeUser({
    id: 'user-head-iwc',
    companyId: 'comp-iwc',
    departmentId: 'dept-exec',
    roles: ['EMPLOYEE', 'COMPANY_HEAD'],
  });
  const cfoOffice = makeUser({
    id: 'user-fin',
    companyId: 'comp-iwc',
    departmentId: 'dept-exec',
    roles: ['EMPLOYEE', 'CFO_OFFICE'],
  });
  const groupCfo = makeUser({
    id: 'user-cfo',
    companyId: 'comp-iwc',
    departmentId: 'dept-exec',
    roles: ['EMPLOYEE', 'GROUP_CFO'],
  });
  const adminOnly = makeUser({
    id: 'user-admin',
    companyId: 'comp-iwc',
    departmentId: 'dept-exec',
    roles: ['ADMIN'],
  });

  it('forbids any user from acting on their own claim at every step', () => {
    const selfHodClaim = makeClaim({
      id: 'self-hod',
      employeeId: hodIwcAudit.id,
      status: 'PENDING_HOD',
    });
    const selfHeadClaim = makeClaim({
      id: 'self-head',
      employeeId: headIwc.id,
      status: 'PENDING_COMPANY_HEAD',
    });
    const selfFinClaim = makeClaim({
      id: 'self-fin',
      employeeId: cfoOffice.id,
      status: 'FINANCE_CHECK',
    });
    const selfCfoClaim = makeClaim({
      id: 'self-cfo',
      employeeId: groupCfo.id,
      status: 'PENDING_CFO',
    });

    expect(canActOnClaim(hodIwcAudit, selfHodClaim)).toBe(false);
    expect(canActOnClaim(headIwc, selfHeadClaim)).toBe(false);
    expect(canActOnClaim(cfoOffice, selfFinClaim)).toBe(false);
    expect(canActOnClaim(groupCfo, selfCfoClaim)).toBe(false);
  });

  it('ensures an ADMIN-only user can never act on any claim at any step', () => {
    const statuses: ClaimStatus[] = [
      'PENDING_HOD',
      'PENDING_COMPANY_HEAD',
      'FINANCE_CHECK',
      'PENDING_CFO',
    ];
    for (const status of statuses) {
      const claim = makeClaim({ id: `c-${status}`, status });
      expect(canActOnClaim(adminOnly, claim)).toBe(false);
    }
  });

  it('filters visible claims strictly by role and company/department scope', () => {
    const claimIwcAudit = makeClaim({
      id: '1',
      employeeId: empIwcAudit.id,
      companyId: 'comp-iwc',
      departmentId: 'dept-audit',
    });
    const claimIwcTax = makeClaim({
      id: '2',
      employeeId: empIwcTax.id,
      companyId: 'comp-iwc',
      departmentId: 'dept-tax',
      routeSnapshot: makeStandardRoute('PENDING_HOD', [
        {
          assignedUserId: 'user-hod-iwc-tax',
          assignedLabel: 'HOD Tax',
        },
      ]),
    });
    const claimWasAudit = makeClaim({
      id: '3',
      employeeId: 'user-emp-was',
      companyId: 'comp-was',
      departmentId: 'dept-was-audit',
      routeSnapshot: [
        {
          stepIndex: 0,
          role: 'HOD',
          statusWhenActive: 'PENDING_HOD',
          assignedUserId: 'user-hod-was-audit',
          assignedLabel: 'HOD WAS Audit',
          state: 'PENDING',
        },
        {
          stepIndex: 1,
          role: 'COMPANY_HEAD',
          statusWhenActive: 'PENDING_COMPANY_HEAD',
          assignedUserId: 'user-head-was',
          assignedLabel: 'Head WAS',
          state: 'PENDING',
        },
        {
          stepIndex: 2,
          role: 'CFO_OFFICE',
          statusWhenActive: 'FINANCE_CHECK',
          assignedUserId: null,
          assignedLabel: 'CFO Office',
          state: 'PENDING',
        },
        {
          stepIndex: 3,
          role: 'GROUP_CFO',
          statusWhenActive: 'PENDING_CFO',
          assignedUserId: 'user-cfo',
          assignedLabel: 'Group CFO',
          state: 'PENDING',
        },
      ],
    });

    const allClaims = [claimIwcAudit, claimIwcTax, claimWasAudit];

    // COMPANY_HEAD sees every claim of their company and none from other companies
    expect(filterVisibleClaims(headIwc, allClaims).map((c) => c.id)).toEqual(['1', '2']);

    // HOD sees only their own department's claims within their company
    expect(filterVisibleClaims(hodIwcAudit, allClaims).map((c) => c.id)).toEqual(['1']);

    // EMPLOYEE sees only their own claims
    expect(filterVisibleClaims(empIwcAudit, allClaims).map((c) => c.id)).toEqual(['1']);

    // CFO_OFFICE and GROUP_CFO see all companies
    expect(filterVisibleClaims(cfoOffice, allClaims).map((c) => c.id)).toEqual(['1', '2', '3']);
    expect(filterVisibleClaims(groupCfo, allClaims).map((c) => c.id)).toEqual(['1', '2', '3']);
  });

  it('prevents withdrawing a claim once any step is APPROVED', () => {
    const beforeAnyApproval = makeClaim({
      id: 'withdraw-ok',
      employeeId: empIwcAudit.id,
      status: 'PENDING_HOD',
      routeSnapshot: makeStandardRoute('PENDING_HOD'),
    });
    expect(canWithdrawClaim(empIwcAudit, beforeAnyApproval)).toBe(true);

    const afterFirstApproval = makeClaim({
      id: 'withdraw-blocked',
      employeeId: empIwcAudit.id,
      status: 'PENDING_COMPANY_HEAD',
      routeSnapshot: makeStandardRoute('PENDING_COMPANY_HEAD'),
    });
    expect(canWithdrawClaim(empIwcAudit, afterFirstApproval)).toBe(false);
  });

  it('enforces separation of duties between CFO_OFFICE finance check and GROUP_CFO final approval', () => {
    const cfoOffice2 = makeUser({
      id: 'user-fin-2',
      companyId: 'comp-iwc',
      departmentId: 'dept-exec',
      roles: ['EMPLOYEE', 'CFO_OFFICE'],
    });
    const dualCfo = makeUser({
      id: 'user-dual-cfo',
      companyId: 'comp-iwc',
      departmentId: 'dept-exec',
      roles: ['EMPLOYEE', 'CFO_OFFICE', 'GROUP_CFO'],
    });

    // Case 1: Group CFO claim at FINANCE_CHECK where cfoOffice (user-fin) is assigned as alternate final approver.
    // user-fin must NOT be allowed to perform CFO_OFFICE finance check, while cfoOffice2 CAN.
    const cfoClaimAtFinance = makeClaim({
      id: 'sod-fin',
      employeeId: groupCfo.id,
      status: 'FINANCE_CHECK',
      routeSnapshot: makeStandardRoute('FINANCE_CHECK', [
        { state: 'APPROVED', actedByUserId: hodIwcAudit.id },
        { state: 'APPROVED', actedByUserId: headIwc.id },
        { state: 'PENDING' },
        { state: 'PENDING', assignedUserId: cfoOffice.id, assignedLabel: 'Alternate Final Approver' },
      ]),
    });

    expect(canActOnClaim(cfoOffice, cfoClaimAtFinance)).toBe(false);
    expect(canActOnClaim(cfoOffice2, cfoClaimAtFinance)).toBe(true);

    // Case 2: Claim at PENDING_CFO where a user already approved the CFO_OFFICE step.
    // That user must NOT be allowed to act on the GROUP_CFO step, even if assigned or holding GROUP_CFO.
    const claimAtFinalWhereDualApprovedFinance = makeClaim({
      id: 'sod-cfo-1',
      employeeId: empIwcAudit.id,
      status: 'PENDING_CFO',
      routeSnapshot: makeStandardRoute('PENDING_CFO', [
        { state: 'APPROVED', actedByUserId: hodIwcAudit.id },
        { state: 'APPROVED', actedByUserId: headIwc.id },
        { state: 'APPROVED', actedByUserId: dualCfo.id },
        { state: 'PENDING', assignedUserId: dualCfo.id },
      ]),
    });

    expect(canActOnClaim(dualCfo, claimAtFinalWhereDualApprovedFinance)).toBe(false);

    // Case 3: Group CFO claim where cfoOffice2 approved CFO_OFFICE and cfoOffice is assigned final approver.
    // cfoOffice CAN approve the final step; cfoOffice2 CANNOT.
    const cfoClaimAtFinal = makeClaim({
      id: 'sod-cfo-2',
      employeeId: groupCfo.id,
      status: 'PENDING_CFO',
      routeSnapshot: makeStandardRoute('PENDING_CFO', [
        { state: 'APPROVED', actedByUserId: hodIwcAudit.id },
        { state: 'APPROVED', actedByUserId: headIwc.id },
        { state: 'APPROVED', actedByUserId: cfoOffice2.id },
        { state: 'PENDING', assignedUserId: cfoOffice.id, assignedLabel: 'Alternate Final Approver' },
      ]),
    });

    expect(canActOnClaim(cfoOffice, cfoClaimAtFinal)).toBe(true);
    expect(canActOnClaim(cfoOffice2, cfoClaimAtFinal)).toBe(false);
  });

  it('evaluates canManageUsers, canViewTeam, and isInUserTeam cleanly across roles', () => {
    const departments: Department[] = [
      { id: 'dept-audit', companyId: 'comp-iwc', name: 'Audit', hodUserId: 'user-hod-iwc-audit' },
      { id: 'dept-tax', companyId: 'comp-iwc', name: 'Tax', hodUserId: 'user-hod-iwc-tax' },
      { id: 'dept-was-audit', companyId: 'comp-was', name: 'Audit', hodUserId: 'user-hod-was' },
    ];
    const empDeactivated = makeUser({
      id: 'user-emp-iwc-audit-deactivated',
      companyId: 'comp-iwc',
      departmentId: 'dept-audit',
      roles: ['EMPLOYEE'],
      status: 'DEACTIVATED',
    });
    const empPending = makeUser({
      id: 'user-emp-pending',
      companyId: 'comp-iwc',
      departmentId: 'dept-audit',
      roles: ['EMPLOYEE'],
      status: 'PENDING_APPROVAL',
    });
    const empWas = makeUser({
      id: 'user-emp-was',
      companyId: 'comp-was',
      departmentId: 'dept-was-audit',
      roles: ['EMPLOYEE'],
    });
    const dualHodAndHead = makeUser({
      id: 'user-dual-head',
      companyId: 'comp-was',
      departmentId: 'dept-was-audit',
      roles: ['EMPLOYEE', 'HOD', 'COMPANY_HEAD'],
    });
    const deptsWithDual: Department[] = [
      ...departments,
      { id: 'dept-audit', companyId: 'comp-iwc', name: 'Audit', hodUserId: 'user-hod-iwc-audit' },
    ];
    // Make dualHodAndHead HOD of dept-audit as well to verify union of HOD + COMPANY_HEAD
    deptsWithDual[0] = { id: 'dept-audit', companyId: 'comp-iwc', name: 'Audit', hodUserId: dualHodAndHead.id };

    expect(canManageUsers(adminOnly)).toBe(true);
    expect(canManageUsers(groupCfo)).toBe(true);
    expect(canManageUsers(cfoOffice)).toBe(false);
    expect(canManageUsers(headIwc)).toBe(false);
    expect(canManageUsers(hodIwcAudit)).toBe(false);
    expect(canManageUsers(empIwcAudit)).toBe(false);

    expect(canViewTeam(adminOnly)).toBe(false);
    expect(canViewTeam(groupCfo)).toBe(false);
    expect(canViewTeam(cfoOffice)).toBe(false);
    expect(canViewTeam(empIwcAudit)).toBe(false);
    expect(canViewTeam(hodIwcAudit)).toBe(true);
    expect(canViewTeam(headIwc)).toBe(true);

    // Self is never listed as a team member
    expect(isInUserTeam(hodIwcAudit, hodIwcAudit, departments)).toBe(false);
    expect(isInUserTeam(headIwc, headIwc, departments)).toBe(false);

    // HOD sees active and deactivated members of departments where hodUserId === actor.id
    expect(isInUserTeam(hodIwcAudit, empIwcAudit, departments)).toBe(true);
    expect(isInUserTeam(hodIwcAudit, empDeactivated, departments)).toBe(true);
    expect(isInUserTeam(hodIwcAudit, empPending, departments)).toBe(false);
    expect(isInUserTeam(hodIwcAudit, empIwcTax, departments)).toBe(false);
    expect(isInUserTeam(hodIwcAudit, empWas, departments)).toBe(false);

    // COMPANY_HEAD sees active/deactivated members of their company, not other companies
    expect(isInUserTeam(headIwc, empIwcAudit, departments)).toBe(true);
    expect(isInUserTeam(headIwc, empIwcTax, departments)).toBe(true);
    expect(isInUserTeam(headIwc, empDeactivated, departments)).toBe(true);
    expect(isInUserTeam(headIwc, empPending, departments)).toBe(false);
    expect(isInUserTeam(headIwc, empWas, departments)).toBe(false);

    // Dual HOD + COMPANY_HEAD sees union of both
    expect(isInUserTeam(dualHodAndHead, empIwcAudit, deptsWithDual)).toBe(true);
    expect(isInUserTeam(dualHodAndHead, empWas, deptsWithDual)).toBe(true);
    expect(isInUserTeam(dualHodAndHead, empIwcTax, deptsWithDual)).toBe(false);
  });

  it('normalizes roles correctly across various inputs and aliases', () => {
    expect(normalizeRoles(['"ADMIN"'])).toEqual(['ADMIN', 'EMPLOYEE']);
    expect(normalizeRoles('"ADMIN"')).toEqual(['ADMIN', 'EMPLOYEE']);
    expect(normalizeRoles([' group cfo '])).toEqual(['GROUP_CFO', 'EMPLOYEE']);
    expect(normalizeRoles(['nonsense'])).toEqual(['EMPLOYEE']);
    expect(normalizeRoles(['cfo', 'head', 'manager', 'staff'])).toEqual([
      'CFO_OFFICE',
      'COMPANY_HEAD',
      'HOD',
      'EMPLOYEE',
    ]);
  });
});
