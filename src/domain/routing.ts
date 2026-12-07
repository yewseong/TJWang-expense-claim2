import type {
  AppSettings,
  ApprovalStepSnapshot,
  Claim,
  ClaimStatus,
  Department,
  User,
} from '../types';

/**
 * Pure approval routing engine.
 *
 * Rules:
 * - total < threshold:  HOD -> CFO_OFFICE (Finance Check) -> GROUP_CFO
 * - total >= threshold: HOD -> COMPANY_HEAD -> CFO_OFFICE (Finance Check) -> GROUP_CFO
 * - Self-approval skip rule: nobody may ever approve their own claim.
 *   - If HOD is the claimant -> skip HOD step.
 *   - If Company Head is the claimant -> skip Company Head step.
 *   - If Group CFO is the claimant -> route final step to settings.alternateFinalApproverId.
 * - Route is snapshotted at submission so future settings changes apply ONLY to newly submitted claims.
 */

export function computeApprovalRoute(params: {
  claimTotal: number;
  claimant: User;
  departments: Department[];
  users: User[];
  settings: AppSettings;
}): ApprovalStepSnapshot[] {
  const { claimTotal, claimant, departments, users, settings } = params;
  const requiresCompanyHead = claimTotal >= settings.approvalThreshold;

  const dept = departments.find((d) => d.id === claimant.departmentId);
  const hodUser =
    (dept?.hodUserId ? users.find((u) => u.id === dept.hodUserId && u.status === 'ACTIVE') : null) ||
    users.find(
      (u) =>
        u.status === 'ACTIVE' &&
        u.companyId === claimant.companyId &&
        u.departmentId === claimant.departmentId &&
        u.roles.includes('HOD'),
    ) ||
    null;

  const companyHeadUser =
    users.find(
      (u) =>
        u.status === 'ACTIVE' &&
        u.companyId === claimant.companyId &&
        u.roles.includes('COMPANY_HEAD'),
    ) || null;

  const groupCfoUser =
    users.find((u) => u.status === 'ACTIVE' && u.roles.includes('GROUP_CFO')) || null;

  const altFinalUser =
    users.find((u) => u.id === settings.alternateFinalApproverId && u.status === 'ACTIVE') ||
    users.find(
      (u) => u.status === 'ACTIVE' && u.id !== claimant.id && u.roles.includes('CFO_OFFICE'),
    ) ||
    null;

  const steps: ApprovalStepSnapshot[] = [];
  let idx = 0;

  // Step 1: HOD
  if (!hodUser) {
    steps.push({
      stepIndex: idx++,
      role: 'HOD',
      statusWhenActive: 'PENDING_HOD',
      assignedUserId: null,
      assignedLabel: 'Department HOD (Not assigned)',
      state: 'SKIPPED',
      skipReason: 'No active HOD assigned to department',
    });
  } else if (hodUser.id === claimant.id || claimant.roles.includes('GROUP_CFO')) {
    steps.push({
      stepIndex: idx++,
      role: 'HOD',
      statusWhenActive: 'PENDING_HOD',
      assignedUserId: hodUser.id,
      assignedLabel: `${hodUser.fullName} (HOD)`,
      state: 'SKIPPED',
      skipReason:
        hodUser.id === claimant.id
          ? 'Self-approval skipped (claimant is HOD)'
          : 'Skipped for Group CFO claim',
    });
  } else {
    steps.push({
      stepIndex: idx++,
      role: 'HOD',
      statusWhenActive: 'PENDING_HOD',
      assignedUserId: hodUser.id,
      assignedLabel: `${hodUser.fullName} (HOD)`,
      state: 'PENDING',
    });
  }

  // Step 2: Company Head (only if claimTotal >= approvalThreshold)
  if (requiresCompanyHead) {
    if (!companyHeadUser) {
      steps.push({
        stepIndex: idx++,
        role: 'COMPANY_HEAD',
        statusWhenActive: 'PENDING_COMPANY_HEAD',
        assignedUserId: null,
        assignedLabel: 'Company Head (Not assigned)',
        state: 'SKIPPED',
        skipReason: 'No active Company Head assigned',
      });
    } else if (companyHeadUser.id === claimant.id || claimant.roles.includes('GROUP_CFO')) {
      steps.push({
        stepIndex: idx++,
        role: 'COMPANY_HEAD',
        statusWhenActive: 'PENDING_COMPANY_HEAD',
        assignedUserId: companyHeadUser.id,
        assignedLabel: `${companyHeadUser.fullName} (Company Head)`,
        state: 'SKIPPED',
        skipReason:
          companyHeadUser.id === claimant.id
            ? 'Self-approval skipped (claimant is Company Head)'
            : 'Skipped for Group CFO claim',
      });
    } else {
      steps.push({
        stepIndex: idx++,
        role: 'COMPANY_HEAD',
        statusWhenActive: 'PENDING_COMPANY_HEAD',
        assignedUserId: companyHeadUser.id,
        assignedLabel: `${companyHeadUser.fullName} (Company Head)`,
        state: 'PENDING',
      });
    }
  }

  // Step 3: CFO Office Finance Check
  steps.push({
    stepIndex: idx++,
    role: 'CFO_OFFICE',
    statusWhenActive: 'FINANCE_CHECK',
    assignedUserId: null, // any CFO_OFFICE user except claimant
    assignedLabel: 'CFO Office (Finance Check & GL Coding)',
    state: 'PENDING',
  });

  // Step 4: Group CFO (or Alternate Final Approver if claimant is Group CFO)
  const isClaimantGroupCfo =
    claimant.roles.includes('GROUP_CFO') || (groupCfoUser && groupCfoUser.id === claimant.id);

  if (isClaimantGroupCfo) {
    steps.push({
      stepIndex: idx++,
      role: 'GROUP_CFO',
      statusWhenActive: 'PENDING_CFO',
      assignedUserId: altFinalUser ? altFinalUser.id : null,
      assignedLabel: altFinalUser
        ? `${altFinalUser.fullName} (Alternate Final Approver)`
        : 'Alternate Final Approver (Set in Admin Settings)',
      state: 'PENDING',
    });
  } else {
    steps.push({
      stepIndex: idx++,
      role: 'GROUP_CFO',
      statusWhenActive: 'PENDING_CFO',
      assignedUserId: groupCfoUser ? groupCfoUser.id : null,
      assignedLabel: groupCfoUser ? `${groupCfoUser.fullName} (Group CFO)` : 'Group CFO',
      state: 'PENDING',
    });
  }

  return steps;
}

export function getFirstPendingStep(route: ApprovalStepSnapshot[]): ApprovalStepSnapshot | null {
  return route.find((s) => s.state === 'PENDING') ?? null;
}

export function getInitialStatusFromRoute(route: ApprovalStepSnapshot[]): ClaimStatus {
  const first = getFirstPendingStep(route);
  return first ? first.statusWhenActive : 'APPROVED';
}

export function getCurrentActiveStep(claim: Claim): ApprovalStepSnapshot | null {
  const activeStatuses: ClaimStatus[] = [
    'PENDING_HOD',
    'PENDING_COMPANY_HEAD',
    'FINANCE_CHECK',
    'PENDING_CFO',
  ];
  if (!activeStatuses.includes(claim.status)) return null;
  return (
    claim.routeSnapshot.find(
      (s) => s.state === 'PENDING' && s.statusWhenActive === claim.status,
    ) ||
    claim.routeSnapshot.find((s) => s.state === 'PENDING') ||
    null
  );
}

/**
 * Resets a snapshotted route when a RETURNED claim is resubmitted,
 * preserving the original route structure & threshold snapshot.
 */
export function resetRouteForResubmission(
  existingRoute: ApprovalStepSnapshot[],
): ApprovalStepSnapshot[] {
  return existingRoute.map((step) => {
    if (step.state === 'SKIPPED') {
      return { ...step };
    }
    return {
      ...step,
      state: 'PENDING',
      actedByUserId: undefined,
      actedByName: undefined,
      actedAt: undefined,
      comment: undefined,
    };
  });
}

export function advanceRouteOnApprove(
  route: ApprovalStepSnapshot[],
  currentStepIndex: number,
  actor: User,
  timestamp: string,
  comment?: string,
): { updatedRoute: ApprovalStepSnapshot[]; nextStatus: ClaimStatus } {
  const updatedRoute = route.map((step) =>
    step.stepIndex === currentStepIndex
      ? {
          ...step,
          state: 'APPROVED' as const,
          actedByUserId: actor.id,
          actedByName: actor.fullName,
          actedAt: timestamp,
          comment: comment?.trim() || undefined,
        }
      : step,
  );

  const nextPending = updatedRoute.find((s) => s.state === 'PENDING');
  return {
    updatedRoute,
    nextStatus: nextPending ? nextPending.statusWhenActive : 'APPROVED',
  };
}
