import { describe, expect, it } from 'vitest';
import type { AppSettings, Department, Role, User } from '../types';
import {
  advanceRouteOnApprove,
  computeApprovalRoute,
  getInitialStatusFromRoute,
  resetRouteForResubmission,
} from './routing';

function makeUser(overrides: Partial<User> & { id: string; roles: Role[] }): User {
  return {
    email: `${overrides.id}@wanggroup.my`,
    password: 'demo',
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

describe('routing', () => {
  const settings: AppSettings = {
    approvalThreshold: 2000,
    alternateFinalApproverId: 'user-alt',
    reminderDays: 3,
    escalationDays: 7,
    maxReceiptAgeDays: 90,
    mileageRatePerKm: 0.6,
    allowedEmailDomains: [],
  };

  const departments: Department[] = [
    {
      id: 'dept-audit',
      companyId: 'comp-iwc',
      name: 'Audit',
      hodUserId: 'user-hod',
    },
    {
      id: 'dept-exec',
      companyId: 'comp-iwc',
      name: 'Executive',
      hodUserId: 'user-hod',
    },
  ];

  const employee = makeUser({ id: 'user-emp', fullName: 'Alice Staff', roles: ['EMPLOYEE'] });
  const hod = makeUser({ id: 'user-hod', fullName: 'HOD Tan', roles: ['EMPLOYEE', 'HOD'] });
  const companyHead = makeUser({
    id: 'user-head',
    fullName: 'Head Lim',
    roles: ['EMPLOYEE', 'COMPANY_HEAD'],
    departmentId: 'dept-exec',
  });
  const cfoOffice = makeUser({
    id: 'user-fin',
    fullName: 'Finance Wong',
    roles: ['EMPLOYEE', 'CFO_OFFICE'],
    departmentId: 'dept-exec',
  });
  const groupCfo = makeUser({
    id: 'user-cfo',
    fullName: 'Group CFO Datuk Wang',
    roles: ['EMPLOYEE', 'GROUP_CFO'],
    departmentId: 'dept-audit',
  });
  const altApprover = makeUser({
    id: 'user-alt',
    fullName: 'Alternate Director',
    roles: ['EMPLOYEE', 'COMPANY_HEAD'],
    companyId: 'comp-was',
    departmentId: 'dept-was',
  });

  const users: User[] = [employee, hod, companyHead, cfoOffice, groupCfo, altApprover];

  it('routes RM1,500 claim with threshold 2000 through HOD -> CFO_OFFICE -> GROUP_CFO without COMPANY_HEAD', () => {
    const route = computeApprovalRoute({
      claimTotal: 1500,
      claimant: employee,
      departments,
      users,
      settings,
    });

    expect(route.map((s) => s.role)).toEqual(['HOD', 'CFO_OFFICE', 'GROUP_CFO']);
    expect(route.every((s) => s.state === 'PENDING')).toBe(true);
    expect(getInitialStatusFromRoute(route)).toBe('PENDING_HOD');
  });

  it('routes RM2,500 claim through HOD -> COMPANY_HEAD -> CFO_OFFICE -> GROUP_CFO', () => {
    const route = computeApprovalRoute({
      claimTotal: 2500,
      claimant: employee,
      departments,
      users,
      settings,
    });

    expect(route.map((s) => s.role)).toEqual(['HOD', 'COMPANY_HEAD', 'CFO_OFFICE', 'GROUP_CFO']);
    expect(route.every((s) => s.state === 'PENDING')).toBe(true);
  });

  it('requires COMPANY_HEAD at exactly RM2,000.00 (>= threshold)', () => {
    const route = computeApprovalRoute({
      claimTotal: 2000,
      claimant: employee,
      departments,
      users,
      settings,
    });

    expect(route.map((s) => s.role)).toEqual(['HOD', 'COMPANY_HEAD', 'CFO_OFFICE', 'GROUP_CFO']);
    expect(route[1].state).toBe('PENDING');
  });

  it('requires COMPANY_HEAD for RM1,500 claim when threshold is 1000', () => {
    const route = computeApprovalRoute({
      claimTotal: 1500,
      claimant: employee,
      departments,
      users,
      settings: { ...settings, approvalThreshold: 1000 },
    });

    expect(route.map((s) => s.role)).toEqual(['HOD', 'COMPANY_HEAD', 'CFO_OFFICE', 'GROUP_CFO']);
    expect(route[1].state).toBe('PENDING');
  });

  it('skips HOD step when claimant is the HOD, making FINANCE_CHECK the first pending step below threshold', () => {
    const route = computeApprovalRoute({
      claimTotal: 1500,
      claimant: hod,
      departments,
      users,
      settings,
    });

    expect(route[0].role).toBe('HOD');
    expect(route[0].state).toBe('SKIPPED');
    expect(route[1].role).toBe('CFO_OFFICE');
    expect(route[1].state).toBe('PENDING');
    expect(getInitialStatusFromRoute(route)).toBe('FINANCE_CHECK');
  });

  it('skips COMPANY_HEAD step when claimant is the Company Head for RM2,500 claim', () => {
    const route = computeApprovalRoute({
      claimTotal: 2500,
      claimant: companyHead,
      departments,
      users,
      settings,
    });

    expect(route[0].role).toBe('HOD');
    expect(route[0].state).toBe('PENDING');
    expect(route[1].role).toBe('COMPANY_HEAD');
    expect(route[1].state).toBe('SKIPPED');
  });

  it('routes Group CFO claim final step to alternateFinalApproverId without skipping HOD or Company Head unless claimant', () => {
    const route = computeApprovalRoute({
      claimTotal: 2500,
      claimant: groupCfo,
      departments,
      users,
      settings,
    });

    expect(route.map((s) => s.role)).toEqual(['HOD', 'COMPANY_HEAD', 'CFO_OFFICE', 'GROUP_CFO']);
    expect(route[0].state).toBe('PENDING');
    expect(route[0].assignedUserId).toBe(hod.id);
    expect(route[1].state).toBe('PENDING');
    expect(route[1].assignedUserId).toBe(companyHead.id);
    expect(route[2].state).toBe('PENDING');
    expect(route[3].state).toBe('PENDING');
    expect(route[3].assignedUserId).toBe(settings.alternateFinalApproverId);
    expect(getInitialStatusFromRoute(route)).toBe('PENDING_HOD');
  });

  it('advances through PENDING steps and returns APPROVED after the last step', () => {
    const initialRoute = computeApprovalRoute({
      claimTotal: 2500,
      claimant: companyHead, // HOD (PENDING) -> COMPANY_HEAD (SKIPPED) -> CFO_OFFICE (PENDING) -> GROUP_CFO (PENDING)
      departments,
      users,
      settings,
    });

    const step1 = advanceRouteOnApprove(initialRoute, 0, hod, '2026-11-01T10:00:00.000Z', 'OK');
    expect(step1.nextStatus).toBe('FINANCE_CHECK');
    expect(step1.updatedRoute[0].state).toBe('APPROVED');
    expect(step1.updatedRoute[1].state).toBe('SKIPPED');

    const step2 = advanceRouteOnApprove(
      step1.updatedRoute,
      2,
      cfoOffice,
      '2026-11-01T11:00:00.000Z',
    );
    expect(step2.nextStatus).toBe('PENDING_CFO');
    expect(step2.updatedRoute[2].state).toBe('APPROVED');

    const step3 = advanceRouteOnApprove(
      step2.updatedRoute,
      3,
      groupCfo,
      '2026-11-01T12:00:00.000Z',
    );
    expect(step3.nextStatus).toBe('APPROVED');
    expect(step3.updatedRoute[3].state).toBe('APPROVED');
  });

  it('resetRouteForResubmission preserves SKIPPED steps and resets all others to PENDING', () => {
    const initialRoute = computeApprovalRoute({
      claimTotal: 2500,
      claimant: companyHead,
      departments,
      users,
      settings,
    });

    const approvedFirst = advanceRouteOnApprove(
      initialRoute,
      0,
      hod,
      '2026-11-01T10:00:00.000Z',
      'Checked',
    ).updatedRoute;

    const returnedRoute = approvedFirst.map((step) =>
      step.stepIndex === 2
        ? {
            ...step,
            state: 'RETURNED' as const,
            actedByUserId: cfoOffice.id,
            actedByName: cfoOffice.fullName,
            actedAt: '2026-11-01T11:00:00.000Z',
            comment: 'Missing receipt',
          }
        : step,
    );

    const reset = resetRouteForResubmission(returnedRoute);
    expect(reset[0].state).toBe('PENDING');
    expect(reset[0].actedByUserId).toBeUndefined();
    expect(reset[0].comment).toBeUndefined();
    expect(reset[1].state).toBe('SKIPPED');
    expect(reset[1].skipReason).toBe('Self-approval skipped (claimant is Company Head)');
    expect(reset[2].state).toBe('PENDING');
    expect(reset[2].actedByUserId).toBeUndefined();
    expect(reset[2].comment).toBeUndefined();
    expect(reset[3].state).toBe('PENDING');
  });
});
