import type {
  AmountDecision,
  Claim,
  ClaimLine,
  PaymentMethod,
  PaymentVoucher,
  User,
} from '../types';
import * as db from './db';
import { ringgitToWords } from '../domain/amountInWords';
import {
  computeApprovedTotal,
  validateClaimOverLimitDecisions,
  type LineAmountDecisionInput,
} from '../domain/approvedAmounts';
import { evaluateLineFlags, recomputeClaimTotals } from '../domain/checks';
import { formatRM, todayISO } from '../domain/formatters';
import {
  canActOnClaim,
  canEditClaim,
  canEditGLCoding,
  canRecordPayment,
  canWithdrawClaim,
} from '../domain/permissions';
import { generateNextClaimNumber, generateNextPVNumber } from '../domain/pvNumbering';
import {
  advanceRouteOnApprove,
  computeApprovalRoute,
  getCurrentActiveStep,
  getInitialStatusFromRoute,
  resetRouteForResubmission,
} from '../domain/routing';

function notifyApproversForCurrentStep(
  claim: Claim,
  actorName: string,
  decisionSummary?: string,
): void {
  const step = getCurrentActiveStep(claim);
  if (!step) return;
  const users = db.getUsers().filter((u) => u.status === 'ACTIVE');

  let recipients: User[] = [];
  if (step.assignedUserId) {
    const target = users.find((u) => u.id === step.assignedUserId);
    if (target && target.id !== claim.employeeId) recipients = [target];
  } else if (step.role === 'CFO_OFFICE') {
    const finalStep = claim.routeSnapshot.find((s) => s.role === 'GROUP_CFO');
    recipients = users.filter(
      (u) =>
        u.roles.includes('CFO_OFFICE') &&
        u.id !== claim.employeeId &&
        u.id !== finalStep?.assignedUserId,
    );
  } else if (step.role === 'GROUP_CFO') {
    recipients = users.filter(
      (u) => u.roles.includes('GROUP_CFO') && u.id !== claim.employeeId,
    );
  }

  const claimant = users.find((u) => u.id === claim.employeeId);
  const amountText =
    claim.approvedTotal < claim.totalAmount
      ? `Claimed ${formatRM(claim.totalAmount)}, Approved ${formatRM(claim.approvedTotal)}`
      : formatRM(claim.totalAmount);
  for (const r of recipients) {
    db.addNotification({
      userId: r.id,
      title: `Claim ${claim.claimNo} waiting for ${step.role.replace('_', ' ')}`,
      message: `${claimant?.fullName || actorName} — ${claim.title} (${amountText}) requires your action.${decisionSummary ? ` ${decisionSummary}` : ''}`,
      emailPreviewNote: `Email would be sent to ${r.email}`,
      entityType: 'CLAIM',
      entityId: claim.id,
    });
  }
}

export function refreshLineFlagsForClaim(
  claimId: string,
  employeeId: string,
  lines: ClaimLine[],
): ClaimLine[] {
  const allClaims = db.getClaims();
  const categories = db.getCategories();
  const settings = db.getSettings();
  return lines.map((line) => ({
    ...line,
    flags: evaluateLineFlags({
      line,
      currentClaimId: claimId,
      currentClaimLines: lines,
      employeeId,
      allClaims,
      categories,
      settings,
    }),
  }));
}

export function saveOrSubmitClaim(params: {
  existingClaimId?: string;
  employee: User;
  title: string;
  claimMonth: string;
  lines: ClaimLine[];
  submit: boolean;
}): Claim {
  const { existingClaimId, employee, title, claimMonth, submit } = params;
  const now = new Date().toISOString();
  const allClaims = db.getClaims();
  const existing = existingClaimId ? allClaims.find((c) => c.id === existingClaimId) : undefined;
  if (existingClaimId && !existing) {
    throw new Error('Claim not found.');
  }
  if (existing && !canEditClaim(employee, existing)) {
    throw new Error('Only the claim owner can edit a Draft or Returned claim.');
  }
  const claimId = existing ? existing.id : db.uid('clm');
  const year = Number(claimMonth.slice(0, 4)) || new Date().getFullYear();
  const claimNo = existing ? existing.claimNo : generateNextClaimNumber(year, allClaims);

  const linesWithFlags = refreshLineFlagsForClaim(claimId, employee.id, params.lines).map(
    (line) => ({
      ...line,
      approvedAmount: submit ? null : (line.approvedAmount ?? null),
      amountDecisions: submit
        ? existing?.status === 'RETURNED'
          ? []
          : line.amountDecisions || []
        : line.amountDecisions || [],
    }),
  );
  const { totalAmount, totalSst } = recomputeClaimTotals(linesWithFlags);
  const approvedTotal = computeApprovedTotal(linesWithFlags);

  // Log AI extracted vs employee confirmed values if AI data is present on any line
  const aiDiffs = linesWithFlags
    .filter((l) => l.aiExtracted)
    .map((l) => ({
      lineId: l.id,
      aiExtracted: {
        merchant: l.aiExtracted?.merchant,
        receiptNo: l.aiExtracted?.receiptNo,
        receiptDate: l.aiExtracted?.receiptDate,
        totalAmount: l.aiExtracted?.totalAmount,
        sstAmount: l.aiExtracted?.sstAmount,
        currency: l.aiExtracted?.currency,
      },
      confirmed: {
        merchant: l.merchant,
        receiptNo: l.receiptNo,
        receiptDate: l.receiptDate,
        amount: l.amount,
        sstAmount: l.sstAmount,
        currency: l.currency,
      },
    }));

  if (!submit) {
    const draftClaim: Claim = {
      id: claimId,
      claimNo,
      employeeId: employee.id,
      companyId: employee.companyId,
      departmentId: employee.departmentId,
      title: title.trim() || `Expense Claim ${claimMonth}`,
      claimMonth,
      status: existing?.status === 'RETURNED' ? 'RETURNED' : 'DRAFT',
      lines: linesWithFlags,
      totalAmount,
      approvedTotal,
      totalSst,
      routeSnapshot: existing?.routeSnapshot || [],
      thresholdSnapshot: existing?.thresholdSnapshot ?? null,
      approvalHistory: existing?.approvalHistory || [],
      submittedAt: existing?.submittedAt || null,
      lastActionAt: now,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    db.saveClaim(draftClaim);
    db.appendAuditLog({
      userId: employee.id,
      userName: employee.fullName,
      action: existing ? 'CLAIM_EDITED' : 'CLAIM_CREATED',
      entityType: 'CLAIM',
      entityId: draftClaim.id,
      before: existing ? { totalAmount: existing.totalAmount, lineCount: existing.lines.length } : undefined,
      after: {
        claimNo: draftClaim.claimNo,
        totalAmount: draftClaim.totalAmount,
        lineCount: draftClaim.lines.length,
        aiExtractedVsConfirmed: aiDiffs.length > 0 ? aiDiffs : undefined,
      },
      comment: existing ? 'Updated draft/returned claim.' : 'Created new draft claim.',
    });
    return draftClaim;
  }

  // Submitting (new submission or resubmission of RETURNED claim)
  const isResubmit = existing?.status === 'RETURNED' && existing.routeSnapshot.length > 0;
  const settings = db.getSettings();
  const routeSnapshot = isResubmit
    ? resetRouteForResubmission(existing.routeSnapshot)
    : computeApprovalRoute({
        claimTotal: totalAmount,
        claimant: employee,
        departments: db.getDepartments(),
        users: db.getUsers(),
        settings,
      });

  const thresholdSnapshot = isResubmit
    ? existing.thresholdSnapshot
    : settings.approvalThreshold;

  const nextStatus = getInitialStatusFromRoute(routeSnapshot);

  const submittedClaim: Claim = {
    id: claimId,
    claimNo,
    employeeId: employee.id,
    companyId: employee.companyId,
    departmentId: employee.departmentId,
    title: title.trim() || `Expense Claim ${claimMonth}`,
    claimMonth,
    status: nextStatus,
    lines: linesWithFlags,
    totalAmount,
    approvedTotal,
    totalSst,
    routeSnapshot,
    thresholdSnapshot,
    approvalHistory: [
      ...(existing?.approvalHistory || []),
      {
        id: db.uid('ah'),
        stepRole: 'EMPLOYEE',
        action: isResubmit ? 'RESUBMITTED' : 'SUBMITTED',
        userId: employee.id,
        userName: employee.fullName,
        timestamp: now,
        comment: isResubmit
          ? 'Corrected and resubmitted into original approval route.'
          : undefined,
      },
    ],
    submittedAt: existing?.submittedAt || now,
    lastActionAt: now,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  db.saveClaim(submittedClaim);

  if (aiDiffs.length > 0) {
    db.appendAuditLog({
      userId: employee.id,
      userName: employee.fullName,
      action: 'AI_RECEIPT_CONFIRMED',
      entityType: 'CLAIM',
      entityId: submittedClaim.id,
      before: aiDiffs.map((d) => d.aiExtracted),
      after: aiDiffs.map((d) => d.confirmed),
      comment: `Employee confirmed AI-extracted data on ${aiDiffs.length} line(s).`,
    });
  }

  db.appendAuditLog({
    userId: employee.id,
    userName: employee.fullName,
    action: isResubmit ? 'CLAIM_RESUBMITTED' : 'CLAIM_SUBMITTED',
    entityType: 'CLAIM',
    entityId: submittedClaim.id,
    after: {
      claimNo: submittedClaim.claimNo,
      totalAmount,
      status: nextStatus,
      thresholdSnapshot,
      route: routeSnapshot.map((s) => `${s.role}:${s.state}`),
    },
    comment: isResubmit
      ? 'Resubmitted after correction into snapshotted route.'
      : `Submitted (${formatRM(totalAmount)} vs RM ${thresholdSnapshot?.toFixed(2)} threshold).`,
  });

  notifyApproversForCurrentStep(submittedClaim, employee.fullName);
  return submittedClaim;
}

export function approveClaimStep(
  claimId: string,
  actor: User,
  comment?: string,
  lineDecisions?: Record<string, LineAmountDecisionInput | undefined>,
): Claim {
  const claim = db.getClaimById(claimId);
  if (!claim) throw new Error('Claim not found.');
  if (!canActOnClaim(actor, claim)) {
    throw new Error('You are not authorized to approve this claim at its current stage.');
  }
  const activeStep = getCurrentActiveStep(claim);
  if (!activeStep) throw new Error('No pending approval step found.');

  const categories = db.getCategories();
  const validation = validateClaimOverLimitDecisions(claim, categories, lineDecisions);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const now = new Date().toISOString();
  const decidedLogs: Array<{
    line: ClaimLine;
    beforeApproved: number;
    decision: AmountDecision;
  }> = [];

  const updatedLines = claim.lines.map((line) => {
    const res = validation.resolvedByLineId[line.id];
    if (!res) return line;
    const beforeApproved = line.approvedAmount ?? line.amount;
    const decision: AmountDecision = {
      id: db.uid('dec'),
      stepRole: activeStep.role,
      userId: actor.id,
      userName: actor.fullName,
      timestamp: now,
      claimedAmount: line.amount,
      limitAmount: res.limitAmount,
      approvedAmount: res.approvedAmount,
      option: res.option,
      reason: res.reason,
    };
    decidedLogs.push({ line, beforeApproved, decision });
    return {
      ...line,
      approvedAmount: res.approvedAmount,
      amountDecisions: [...(line.amountDecisions || []), decision],
    };
  });

  const approvedTotal = computeApprovedTotal(updatedLines);
  const decisionSummary =
    decidedLogs.length > 0
      ? `Over-limit decisions: ${decidedLogs
          .map(
            ({ line, decision }) =>
              `${line.merchant} approved at ${formatRM(decision.approvedAmount)} of ${formatRM(line.amount)} (${decision.option.toLowerCase()}${decision.reason ? ` — "${decision.reason}"` : ''})`,
          )
          .join('; ')}`
      : '';

  const combinedComment = [comment?.trim(), decisionSummary]
    .filter(Boolean)
    .join(' | ');

  const { updatedRoute, nextStatus } = advanceRouteOnApprove(
    claim.routeSnapshot,
    activeStep.stepIndex,
    actor,
    now,
    combinedComment || undefined,
  );

  const updated: Claim = {
    ...claim,
    status: nextStatus,
    lines: updatedLines,
    approvedTotal,
    routeSnapshot: updatedRoute,
    approvalHistory: [
      ...claim.approvalHistory,
      {
        id: db.uid('ah'),
        stepRole: activeStep.role,
        action: 'APPROVED',
        userId: actor.id,
        userName: actor.fullName,
        timestamp: now,
        comment: combinedComment || undefined,
      },
    ],
    lastActionAt: now,
    updatedAt: now,
  };

  db.saveClaim(updated);

  if (decidedLogs.length > 0) {
    db.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'LINE_AMOUNT_DECIDED',
      entityType: 'CLAIM',
      entityId: claim.id,
      before: {
        approvedTotal: claim.approvedTotal ?? computeApprovedTotal(claim.lines),
        lines: decidedLogs.map(({ line, beforeApproved }) => ({
          lineId: line.id,
          merchant: line.merchant,
          claimedAmount: line.amount,
          approvedAmount: beforeApproved,
        })),
      },
      after: {
        approvedTotal,
        lines: decidedLogs.map(({ line, decision }) => ({
          lineId: line.id,
          merchant: line.merchant,
          option: decision.option,
          approvedAmount: decision.approvedAmount,
          reason: decision.reason,
        })),
      },
      comment: decisionSummary,
    });

    const employee = db.getUserById(claim.employeeId);
    if (employee) {
      for (const { line, decision } of decidedLogs) {
        if (decision.approvedAmount < line.amount) {
          db.addNotification({
            userId: employee.id,
            title: `Over-limit line adjusted on ${claim.claimNo}`,
            message: `Your claim ${claim.claimNo} line '${line.merchant}' was approved at ${formatRM(decision.approvedAmount)} of ${formatRM(line.amount)} by ${actor.fullName}${decision.reason ? `: ${decision.reason}` : ''}`,
            emailPreviewNote: `Email would be sent to ${employee.email}`,
            entityType: 'CLAIM',
            entityId: claim.id,
          });
        }
      }
    }
  }

  db.appendAuditLog({
    userId: actor.id,
    userName: actor.fullName,
    action:
      activeStep.role === 'CFO_OFFICE'
        ? 'FINANCE_CHECK_APPROVED'
        : `${activeStep.role}_APPROVED`,
    entityType: 'CLAIM',
    entityId: claim.id,
    before: { status: claim.status },
    after: { status: nextStatus, approvedTotal },
    comment: combinedComment || `Approved by ${actor.fullName} (${activeStep.role}).`,
  });

  if (nextStatus === 'APPROVED') {
    const employee = db.getUserById(claim.employeeId);
    if (employee) {
      db.addNotification({
        userId: employee.id,
        title: `Claim ${claim.claimNo} approved`,
        message: `Your claim (claimed ${formatRM(updated.totalAmount)}, approved ${formatRM(updated.approvedTotal)}) received final approval from ${actor.fullName} and is queued for payment.`,
        emailPreviewNote: `Email would be sent to ${employee.email}`,
        entityType: 'CLAIM',
        entityId: claim.id,
      });
    }
  } else {
    notifyApproversForCurrentStep(updated, actor.fullName, decisionSummary || undefined);
  }

  return updated;
}

export function returnClaimStep(claimId: string, actor: User, comment: string): Claim {
  const claim = db.getClaimById(claimId);
  if (!claim) throw new Error('Claim not found.');
  if (!canActOnClaim(actor, claim)) throw new Error('Not authorized to return this claim.');
  if (!comment.trim()) throw new Error('A comment is required when returning a claim.');

  const activeStep = getCurrentActiveStep(claim);
  if (!activeStep) throw new Error('No pending step.');

  const now = new Date().toISOString();
  const updatedRoute = claim.routeSnapshot.map((s) =>
    s.stepIndex === activeStep.stepIndex
      ? {
          ...s,
          state: 'RETURNED' as const,
          actedByUserId: actor.id,
          actedByName: actor.fullName,
          actedAt: now,
          comment: comment.trim(),
        }
      : s,
  );

  const updated: Claim = {
    ...claim,
    status: 'RETURNED',
    routeSnapshot: updatedRoute,
    approvalHistory: [
      ...claim.approvalHistory,
      {
        id: db.uid('ah'),
        stepRole: activeStep.role,
        action: 'RETURNED',
        userId: actor.id,
        userName: actor.fullName,
        timestamp: now,
        comment: comment.trim(),
      },
    ],
    lastActionAt: now,
    updatedAt: now,
  };

  db.saveClaim(updated);
  db.appendAuditLog({
    userId: actor.id,
    userName: actor.fullName,
    action: 'CLAIM_RETURNED',
    entityType: 'CLAIM',
    entityId: claim.id,
    before: { status: claim.status },
    after: { status: 'RETURNED' },
    comment: comment.trim(),
  });

  const employee = db.getUserById(claim.employeeId);
  if (employee) {
    db.addNotification({
      userId: employee.id,
      title: `Claim ${claim.claimNo} returned for correction`,
      message: `${actor.fullName} returned your claim: "${comment.trim()}"`,
      emailPreviewNote: `Email would be sent to ${employee.email}`,
      entityType: 'CLAIM',
      entityId: claim.id,
    });
  }

  return updated;
}

export function rejectClaimStep(claimId: string, actor: User, reason: string): Claim {
  const claim = db.getClaimById(claimId);
  if (!claim) throw new Error('Claim not found.');
  if (!canActOnClaim(actor, claim)) throw new Error('Not authorized to reject this claim.');
  if (!reason.trim()) throw new Error('A rejection reason is required.');

  const activeStep = getCurrentActiveStep(claim);
  if (!activeStep) throw new Error('No pending step.');

  const now = new Date().toISOString();
  const updatedRoute = claim.routeSnapshot.map((s) =>
    s.stepIndex === activeStep.stepIndex
      ? {
          ...s,
          state: 'REJECTED' as const,
          actedByUserId: actor.id,
          actedByName: actor.fullName,
          actedAt: now,
          comment: reason.trim(),
        }
      : s,
  );

  const updated: Claim = {
    ...claim,
    status: 'REJECTED',
    routeSnapshot: updatedRoute,
    approvalHistory: [
      ...claim.approvalHistory,
      {
        id: db.uid('ah'),
        stepRole: activeStep.role,
        action: 'REJECTED',
        userId: actor.id,
        userName: actor.fullName,
        timestamp: now,
        comment: reason.trim(),
      },
    ],
    lastActionAt: now,
    updatedAt: now,
  };

  db.saveClaim(updated);
  db.appendAuditLog({
    userId: actor.id,
    userName: actor.fullName,
    action: 'CLAIM_REJECTED',
    entityType: 'CLAIM',
    entityId: claim.id,
    before: { status: claim.status },
    after: { status: 'REJECTED' },
    comment: reason.trim(),
  });

  const employee = db.getUserById(claim.employeeId);
  if (employee) {
    db.addNotification({
      userId: employee.id,
      title: `Claim ${claim.claimNo} rejected`,
      message: `${actor.fullName} rejected your claim. Reason: "${reason.trim()}"`,
      emailPreviewNote: `Email would be sent to ${employee.email}`,
      entityType: 'CLAIM',
      entityId: claim.id,
    });
  }

  return updated;
}

export function withdrawClaim(claimId: string, employee: User, reason?: string): Claim {
  const claim = db.getClaimById(claimId);
  if (!claim) throw new Error('Claim not found.');
  if (!canWithdrawClaim(employee, claim)) {
    throw new Error('This claim cannot be withdrawn because it has already received an approval.');
  }

  const now = new Date().toISOString();
  const updated: Claim = {
    ...claim,
    status: 'WITHDRAWN',
    approvalHistory: [
      ...claim.approvalHistory,
      {
        id: db.uid('ah'),
        stepRole: 'EMPLOYEE',
        action: 'WITHDRAWN',
        userId: employee.id,
        userName: employee.fullName,
        timestamp: now,
        comment: reason?.trim() || 'Withdrawn by employee prior to first approval.',
      },
    ],
    lastActionAt: now,
    updatedAt: now,
  };

  db.saveClaim(updated);
  db.appendAuditLog({
    userId: employee.id,
    userName: employee.fullName,
    action: 'CLAIM_WITHDRAWN',
    entityType: 'CLAIM',
    entityId: claim.id,
    before: { status: claim.status },
    after: { status: 'WITHDRAWN' },
    comment: reason?.trim() || 'Withdrawn by employee.',
  });

  return updated;
}

export function updateClaimLineGL(
  claimId: string,
  lineId: string,
  newGlAccountId: string,
  actor: User,
): Claim {
  const claim = db.getClaimById(claimId);
  if (!claim) throw new Error('Claim not found.');
  if (!canEditGLCoding(actor, claim)) {
    throw new Error(
      'You are not authorized to edit GL coding on this claim at its current stage.',
    );
  }
  const gls = db.getGLAccounts();
  const targetLine = claim.lines.find((l) => l.id === lineId);
  if (!targetLine) throw new Error('Line not found.');

  const oldGl = gls.find((g) => g.id === targetLine.glAccountId);
  const newGl = gls.find((g) => g.id === newGlAccountId);
  if (!newGl) {
    throw new Error('Selected GL account does not exist.');
  }
  if (!newGl.active) {
    throw new Error(`GL account ${newGl.code} (${newGl.name}) is inactive.`);
  }
  if (newGl.companyId !== claim.companyId) {
    throw new Error(
      `GL account ${newGl.code} belongs to a different company than ${claim.claimNo}.`,
    );
  }

  const now = new Date().toISOString();
  const updated: Claim = {
    ...claim,
    lines: claim.lines.map((l) =>
      l.id === lineId ? { ...l, glAccountId: newGlAccountId } : l,
    ),
    updatedAt: now,
  };

  db.saveClaim(updated);
  db.appendAuditLog({
    userId: actor.id,
    userName: actor.fullName,
    action: 'GL_ACCOUNT_CHANGED',
    entityType: 'CLAIM',
    entityId: claim.id,
    before: {
      lineId,
      merchant: targetLine.merchant,
      glAccount: oldGl ? `${oldGl.code} ${oldGl.name}` : targetLine.glAccountId,
    },
    after: {
      lineId,
      merchant: targetLine.merchant,
      glAccount: newGl ? `${newGl.code} ${newGl.name}` : newGlAccountId,
    },
    comment: `Recoded GL from ${oldGl?.code || 'N/A'} to ${newGl?.code || newGlAccountId}`,
  });

  return updated;
}

export function recordPaymentAndIssuePV(params: {
  claimIds: string[];
  paidDate: string;
  paymentMethod: PaymentMethod;
  paymentReference: string;
  payingBankAccount: string;
  actor: User;
  replacesPvId?: string;
}): PaymentVoucher {
  const { claimIds, paidDate, paymentMethod, paymentReference, payingBankAccount, actor, replacesPvId } = params;
  if (!canRecordPayment(actor)) {
    throw new Error('Only CFO Office staff can record payments and issue Payment Vouchers.');
  }
  const allClaims = db.getClaims();
  const selected = allClaims.filter((c) => claimIds.includes(c.id));
  if (selected.length === 0) throw new Error('Select at least one approved claim.');

  const employeeId = selected[0].employeeId;
  const companyId = selected[0].companyId;
  const departmentId = selected[0].departmentId;

  if (selected.some((c) => c.employeeId !== employeeId || c.companyId !== companyId)) {
    throw new Error('All claims on one Payment Voucher must belong to the same employee and company.');
  }

  if (employeeId === actor.id) {
    throw new Error('You cannot record payment for your own claim.');
  }

  if (!replacesPvId) {
    const nonApproved = selected.find((c) => c.status !== 'APPROVED');
    if (nonApproved) {
      throw new Error(
        `Only APPROVED claims can be paid. ${nonApproved.claimNo} is ${nonApproved.status}.`,
      );
    }
  }

  const company = db.getCompanies().find((c) => c.id === companyId);
  const employee = db.getUserById(employeeId);
  if (!company || !employee) throw new Error('Company or employee not found.');

  const year = Number(paidDate.slice(0, 4)) || new Date().getFullYear();
  const pvNo = generateNextPVNumber(company.pvPrefix, year, company.id, db.getPaymentVouchers());

  const totalAmount = Number(
    selected
      .reduce((sum, c) => sum + (c.approvedTotal ?? computeApprovedTotal(c.lines)), 0)
      .toFixed(2),
  );
  const totalSst = Number(selected.reduce((sum, c) => sum + c.totalSst, 0).toFixed(2));
  const now = new Date().toISOString();

  // Extract Checked by (HOD or Company Head) & Approved by (Group CFO) from first claim's route snapshot
  const firstClaim = selected[0];
  const compHeadStep = firstClaim.routeSnapshot.find(
    (s) => s.role === 'COMPANY_HEAD' && s.state === 'APPROVED',
  );
  const hodStep = firstClaim.routeSnapshot.find(
    (s) => s.role === 'HOD' && s.state === 'APPROVED',
  );
  const cfoStep = firstClaim.routeSnapshot.find(
    (s) => s.role === 'GROUP_CFO' && s.state === 'APPROVED',
  );
  const checker = compHeadStep || hodStep;

  const pv: PaymentVoucher = {
    id: db.uid('pv'),
    pvNo,
    companyId,
    employeeId,
    departmentId,
    claimIds: selected.map((c) => c.id),
    claimNos: selected.map((c) => c.claimNo),
    pvDate: todayISO(),
    paidDate,
    paymentMethod,
    paymentReference: paymentReference.trim(),
    payingBankAccount,
    totalAmount,
    totalSst,
    amountInWords: ringgitToWords(totalAmount),
    status: 'ISSUED',
    replacesPvId,
    preparedBy: {
      userId: actor.id,
      name: actor.fullName,
      timestamp: now,
    },
    checkedBy: checker
      ? {
          userId: checker.actedByUserId || '',
          name: checker.actedByName || checker.assignedLabel,
          timestamp: checker.actedAt || now,
          roleLabel: checker.role === 'COMPANY_HEAD' ? 'Company Head' : 'Head of Department',
        }
      : {
          userId: actor.id,
          name: actor.fullName,
          timestamp: now,
          roleLabel: 'CFO Office (Self-approval skipped)',
        },
    approvedBy: cfoStep
      ? {
          userId: cfoStep.actedByUserId || '',
          name: cfoStep.actedByName || cfoStep.assignedLabel,
          timestamp: cfoStep.actedAt || now,
        }
      : {
          userId: actor.id,
          name: actor.fullName,
          timestamp: now,
        },
    receivedBy: {
      userId: employee.id,
      name: employee.fullName,
      staffNo: employee.icOrStaffNo,
      timestamp: now,
    },
    payeeBankSnapshot: {
      bankName: employee.bankName,
      accountHolder: employee.bankAccountHolder,
      accountNo: employee.bankAccountNo,
    },
    createdAt: now,
  };

  db.savePaymentVoucher(pv);

  for (const c of selected) {
    const paidClaim: Claim = {
      ...c,
      status: 'PAID',
      pvId: pv.id,
      approvalHistory: [
        ...c.approvalHistory,
        {
          id: db.uid('ah'),
          stepRole: 'CFO_OFFICE',
          action: 'PAID',
          userId: actor.id,
          userName: actor.fullName,
          timestamp: now,
          comment: `Paid (${paymentReference.trim()}) — PV ${pv.pvNo} issued.`,
        },
      ],
      lastActionAt: now,
      updatedAt: now,
    };
    db.saveClaim(paidClaim);
    db.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'PAYMENT_RECORDED_AND_PV_ISSUED',
      entityType: 'CLAIM',
      entityId: c.id,
      before: { status: c.status, pvId: c.pvId || null },
      after: { status: 'PAID', pvNo: pv.pvNo, paidDate, paymentMethod, paymentReference },
      comment: replacesPvId
        ? `Issued replacement Payment Voucher ${pv.pvNo}.`
        : `Recorded payment and issued Payment Voucher ${pv.pvNo}.`,
    });
  }

  db.appendAuditLog({
    userId: actor.id,
    userName: actor.fullName,
    action: 'PV_ISSUED',
    entityType: 'PV',
    entityId: pv.id,
    after: {
      pvNo: pv.pvNo,
      claimNos: pv.claimNos,
      totalAmount: pv.totalAmount,
      amountInWords: pv.amountInWords,
    },
    comment: `Payment Voucher ${pv.pvNo} generated for ${employee.fullName}.`,
  });

  db.addNotification({
    userId: employee.id,
    title: `Payment Voucher ${pv.pvNo} issued`,
    message: `Payment of ${formatRM(pv.totalAmount)} for ${pv.claimNos.join(', ')} has been recorded. You can now view and download your Payment Voucher.`,
    emailPreviewNote: `Email would be sent to ${employee.email}`,
    entityType: 'PV',
    entityId: pv.id,
  });

  return pv;
}

export function cancelPVAndOptionallyReplace(params: {
  pvId: string;
  reason: string;
  issueReplacement: boolean;
  paidDate?: string;
  paymentMethod?: PaymentMethod;
  paymentReference?: string;
  payingBankAccount?: string;
  actor: User;
}): { cancelledPv: PaymentVoucher; replacementPv?: PaymentVoucher } {
  const { pvId, reason, issueReplacement, actor } = params;
  if (!canRecordPayment(actor)) {
    throw new Error('Only CFO Office staff can cancel or replace Payment Vouchers.');
  }
  const pvs = db.getPaymentVouchers();
  const existing = pvs.find((p) => p.id === pvId);
  if (!existing) throw new Error('Payment Voucher not found.');
  if (existing.status === 'CANCELLED') throw new Error('PV is already cancelled.');
  if (!reason.trim()) throw new Error('Cancellation reason is required.');

  const now = new Date().toISOString();
  let cancelledPv: PaymentVoucher = {
    ...existing,
    status: 'CANCELLED',
    cancelReason: reason.trim(),
    cancelledAt: now,
    cancelledByUserId: actor.id,
  };

  db.savePaymentVoucher(cancelledPv);
  db.appendAuditLog({
    userId: actor.id,
    userName: actor.fullName,
    action: 'PV_CANCELLED',
    entityType: 'PV',
    entityId: existing.id,
    before: { status: 'ISSUED', pvNo: existing.pvNo },
    after: { status: 'CANCELLED', reason: reason.trim() },
    comment: `Cancelled ${existing.pvNo}: ${reason.trim()}`,
  });

  for (const claimId of existing.claimIds) {
    db.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'PV_CANCELLED',
      entityType: 'CLAIM',
      entityId: claimId,
      before: { pvNo: existing.pvNo },
      after: { pvNo: existing.pvNo, status: 'CANCELLED' },
      comment: `PV ${existing.pvNo} cancelled: ${reason.trim()}`,
    });
  }

  let replacementPv: PaymentVoucher | undefined;
  if (issueReplacement) {
    replacementPv = recordPaymentAndIssuePV({
      claimIds: existing.claimIds,
      paidDate: params.paidDate || existing.paidDate,
      paymentMethod: params.paymentMethod || existing.paymentMethod,
      paymentReference: params.paymentReference || existing.paymentReference,
      payingBankAccount: params.payingBankAccount || existing.payingBankAccount,
      actor,
      replacesPvId: existing.id,
    });
    cancelledPv = { ...cancelledPv, replacedByPvId: replacementPv.id };
    db.savePaymentVoucher(cancelledPv);
  } else {
    // Return claims to APPROVED if no immediate replacement issued
    for (const claimId of existing.claimIds) {
      const c = db.getClaimById(claimId);
      if (c) {
        db.saveClaim({ ...c, status: 'APPROVED', pvId: null, updatedAt: now });
      }
    }
  }

  return { cancelledPv, replacementPv };
}
