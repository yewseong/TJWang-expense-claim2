import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Edit3,
  FileCheck2,
  Lock,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import type { Claim, PortalDatabase, User } from '../types';
import {
  getLineOverLimitInfo,
  getOverLimitLines,
  validateClaimOverLimitDecisions,
  type LineAmountDecisionInput,
} from '../domain/approvedAmounts';
import {
  formatCurrencyAmount,
  formatDateDMY,
  formatDateTimeDMY,
  formatRM,
} from '../domain/formatters';
import {
  canActOnClaim,
  canEditClaim,
  canEditGLCoding,
  canWithdrawClaim,
  isClaimReadOnly,
} from '../domain/permissions';
import * as db from '../services/db';
import {
  StatusBadge,
  FlagBadge,
  OverLimitQueueBadge,
  PartiallyApprovedBadge,
} from './StatusBadge';
import { ReceiptPreview } from './ReceiptPreview';
import { AuditTimeline } from './AuditTimeline';
import { ConfirmModal } from './ConfirmModal';
import {
  buildInitialLineDecisions,
  OverLimitDecisionPanel,
} from './OverLimitDecisionPanel';

interface ClaimDetailViewProps {
  claim: Claim;
  currentUser: User;
  snapshot: PortalDatabase;
  onBack: () => void;
  onEdit: (claimId: string) => void;
  onOpenPV: (pvId: string) => void;
  onDataChanged: () => void | Promise<void>;
}

export function ClaimDetailView({
  claim,
  currentUser,
  snapshot,
  onBack,
  onEdit,
  onOpenPV,
  onDataChanged,
}: ClaimDetailViewProps) {
  const [activeTab, setActiveTab] = useState<'lines' | 'audit'>('lines');
  const [modalAction, setModalAction] = useState<
    null | 'approve' | 'return' | 'reject' | 'withdraw'
  >(null);
  const [actionMsg, setActionMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const employee = snapshot.users.find((u) => u.id === claim.employeeId);
  const company = snapshot.companies.find((c) => c.id === claim.companyId);
  const dept = snapshot.departments.find((d) => d.id === claim.departmentId);
  const companyGLs = snapshot.glAccounts.filter(
    (g) => g.companyId === claim.companyId && g.active,
  );
  const claimAuditLogs = snapshot.auditLogs.filter(
    (a) => a.entityType === 'CLAIM' && a.entityId === claim.id,
  );

  const canAct = canActOnClaim(currentUser, claim);
  const canEdit = canEditClaim(currentUser, claim);
  const canWithdraw = canWithdrawClaim(currentUser, claim);
  const canEditGL = canEditGLCoding(currentUser, claim);
  const readOnly = isClaimReadOnly(claim);

  const overLimitLines = useMemo(
    () => getOverLimitLines(claim, snapshot.categories),
    [claim, snapshot.categories],
  );

  const [lineDecisions, setLineDecisions] = useState<
    Record<string, LineAmountDecisionInput | undefined>
  >(() => buildInitialLineDecisions(claim, snapshot.categories));

  useEffect(() => {
    setLineDecisions(buildInitialLineDecisions(claim, snapshot.categories));
  }, [claim.id, claim.updatedAt, snapshot.categories]);

  const decisionValidation = useMemo(
    () => validateClaimOverLimitDecisions(claim, snapshot.categories, lineDecisions),
    [claim, snapshot.categories, lineDecisions],
  );

  const savedApprovedTotal = claim.approvedTotal ?? claim.totalAmount;
  const isPartiallyApproved =
    savedApprovedTotal < claim.totalAmount && claim.status !== 'REJECTED';

  const handleConfirmAction = async (comment: string) => {
    if (busy) return;
    setBusy(true);
    try {
      if (modalAction === 'approve') {
        await db.approveClaimStep(claim.id, comment, lineDecisions);
        setActionMsg('Claim approved and advanced to the next stage.');
      } else if (modalAction === 'return') {
        await db.returnClaimStep(claim.id, comment);
        setActionMsg('Claim returned to employee for correction.');
      } else if (modalAction === 'reject') {
        await db.rejectClaimStep(claim.id, comment);
        setActionMsg('Claim rejected.');
      } else if (modalAction === 'withdraw') {
        await db.withdrawClaim(claim.id, comment);
        setActionMsg('Claim withdrawn.');
      }
      setModalAction(null);
      await onDataChanged();
    } catch (err: unknown) {
      setActionMsg((err as Error)?.message || 'Action could not be completed.');
      setModalAction(null);
    } finally {
      setBusy(false);
    }
  };

  const handleGLChange = async (lineId: string, newGlId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await db.updateClaimLineGL(claim.id, lineId, newGlId);
      setActionMsg('');
      await onDataChanged();
    } catch (err: unknown) {
      setActionMsg((err as Error)?.message || 'Unable to update GL account.');
    } finally {
      setBusy(false);
    }
  };

  const getCategoryName = (id: string) =>
    snapshot.categories.find((c) => c.id === id)?.name || id;
  const getGLLabel = (id: string) => {
    const g = snapshot.glAccounts.find((x) => x.id === id);
    return g ? `${g.code} — ${g.name}` : 'Unassigned';
  };

  const formatStepState = (state: string) =>
    state.charAt(0).toUpperCase() + state.slice(1).toLowerCase();

  return (
    <div className="space-y-6 md:space-y-8 pb-12">
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            className="mt-0.5 shrink-0 h-10 w-10 inline-flex items-center justify-center rounded-full bg-fill text-label hover:bg-separator/60 transition-colors"
            aria-label="Back to list"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="type-large-title font-mono text-label">
                {claim.claimNo}
              </h1>
              <StatusBadge status={claim.status} large />
              {isPartiallyApproved && <PartiallyApprovedBadge large />}
              {canAct && overLimitLines.length > 0 && (
                <OverLimitQueueBadge count={overLimitLines.length} large />
              )}
              {readOnly && (
                <span className="inline-flex items-center gap-1 text-[13px] text-label-secondary">
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.75} /> Read-only
                </span>
              )}
            </div>
            <div className="mt-1.5 text-[17px] font-medium text-label break-words">{claim.title}</div>
            <div className="mt-0.5 text-[13px] text-label-secondary break-words">
              {employee?.fullName}
              {!employee?.limited && employee?.icOrStaffNo ? (
                <>
                  {' '}
                  (<span className="font-mono">{employee.icOrStaffNo}</span>)
                </>
              ) : null}{' '}
              · {company?.name} · {dept?.name} · Submitted{' '}
              <span className="tabular-nums">{formatDateDMY(claim.submittedAt || claim.createdAt)}</span>
            </div>
          </div>
        </div>

        <div className="w-full sm:w-auto sm:text-right">
          <div className="type-caption text-label-secondary">Claimed &amp; Approved Totals</div>
          <div className="text-[28px] leading-[34px] md:text-[34px] md:leading-[40px] font-semibold text-label tabular-nums">
            {formatRM(savedApprovedTotal)}
          </div>
          <div className="text-[13px] font-medium text-label-secondary tabular-nums">
            Claimed total {formatRM(claim.totalAmount)} · Approved total{' '}
            {formatRM(savedApprovedTotal)}
          </div>
          {claim.totalSst > 0 && (
            <div className="text-[12px] text-label-secondary tabular-nums">
              Incl. SST {formatRM(claim.totalSst)}
            </div>
          )}
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-[18px] bg-info-tint px-5 py-4 text-[14px] text-accent">
          {actionMsg}
        </div>
      )}

      {/* Action Controls Bar */}
      <div className="apple-card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="flex flex-wrap items-center gap-2.5">
          {canEdit && (
            <button
              type="button"
              onClick={() => onEdit(claim.id)}
              className="apple-btn-primary"
            >
              <Edit3 className="h-4 w-4" strokeWidth={1.75} />
              {claim.status === 'RETURNED' ? 'Edit & Resubmit' : 'Edit Draft'}
            </button>
          )}
          {canWithdraw && (
            <button
              type="button"
              onClick={() => setModalAction('withdraw')}
              className="apple-btn-secondary"
            >
              Withdraw Claim
            </button>
          )}
          {claim.pvId && (
            <button
              type="button"
              onClick={() => onOpenPV(claim.pvId!)}
              className="apple-btn-primary"
            >
              <FileCheck2 className="h-4 w-4" strokeWidth={1.75} />
              View / Print Payment Voucher
            </button>
          )}
          {!canAct && !canEdit && !claim.pvId && (
            <span className="text-[13px] text-label-secondary">
              {claim.employeeId === currentUser.id
                ? 'Self-approval is disabled. Your claim follows the company approval route.'
                : 'No immediate approval action required from your role at this stage.'}
            </span>
          )}
        </div>

        {canAct && (
          <div className="w-full sm:w-auto flex flex-col items-start sm:items-end gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalAction('reject')}
                className="apple-btn-danger"
              >
                <XCircle className="h-4 w-4" strokeWidth={1.75} />
                Reject
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalAction('return')}
                className="apple-btn-warning"
              >
                <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                Return
              </button>
              <button
                type="button"
                disabled={busy || (overLimitLines.length > 0 && !decisionValidation.valid)}
                onClick={() => setModalAction('approve')}
                className="apple-btn-primary"
              >
                <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
                {claim.status === 'FINANCE_CHECK' ? 'Approve to Group CFO' : 'Approve'}
              </button>
            </div>
            {overLimitLines.length > 0 && !decisionValidation.valid && (
              <p className="text-[13px] font-medium text-warning">
                {decisionValidation.error}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Snapshotted Approval Route */}
      {claim.routeSnapshot.length > 0 && (
        <div className="apple-card p-5 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="type-headline text-label">
              Approval Route (Snapshotted at Submission)
            </h2>
            {claim.thresholdSnapshot !== null && (
              <span className="text-[13px] text-label-secondary tabular-nums">
                Threshold applied: {formatRM(claim.thresholdSnapshot)}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {claim.routeSnapshot.map((step) => {
              const boxClass =
                step.state === 'APPROVED'
                  ? 'bg-success-tint/70'
                  : step.state === 'SKIPPED'
                    ? 'bg-canvas text-label-secondary'
                    : step.state === 'RETURNED'
                      ? 'bg-warning-tint'
                      : step.state === 'REJECTED'
                        ? 'bg-danger-tint'
                        : step.statusWhenActive === claim.status
                          ? 'bg-info-tint ring-1 ring-accent/30'
                          : 'bg-canvas';

              return (
                <div key={step.stepIndex} className={`rounded-[12px] p-3.5 ${boxClass}`}>
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="font-semibold text-label">
                      Step {step.stepIndex + 1} · {step.role.replace(/_/g, ' ')}
                    </span>
                    <span className="font-medium text-label-secondary">
                      {formatStepState(step.state)}
                    </span>
                  </div>
                  <div className="mt-1 text-[13px] text-label">{step.assignedLabel}</div>
                  {step.skipReason && (
                    <div className="mt-1 text-[12px] text-label-secondary">{step.skipReason}</div>
                  )}
                  {step.actedByName && (
                    <div className="mt-1.5 text-[12px] text-label-secondary tabular-nums">
                      {step.actedByName} · {formatDateTimeDMY(step.actedAt)}
                    </div>
                  )}
                  {step.comment && (
                    <div className="mt-1 text-[13px] italic text-label">“{step.comment}”</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tabs: Expense Lines vs Audit Trail */}
      <div className="flex items-center gap-1 rounded-[12px] bg-fill p-1 max-w-full overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setActiveTab('lines')}
          className={`shrink-0 whitespace-nowrap rounded-[8px] px-4 py-2 text-[14px] transition-colors ${
            activeTab === 'lines'
              ? 'bg-surface text-label font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
              : 'text-label-secondary hover:text-label'
          }`}
        >
          Expense Lines &amp; Receipts ({claim.lines.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`shrink-0 whitespace-nowrap rounded-[8px] px-4 py-2 text-[14px] transition-colors ${
            activeTab === 'audit'
              ? 'bg-surface text-label font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
              : 'text-label-secondary hover:text-label'
          }`}
        >
          Audit Timeline ({claimAuditLogs.length})
        </button>
      </div>

      {activeTab === 'lines' ? (
        <div className="space-y-4">
          {claim.lines.map((line, idx) => {
            const { isOverLimit } = getLineOverLimitInfo(line, snapshot.categories);
            const effApproved = line.approvedAmount ?? line.amount;
            return (
              <div
                key={line.id}
                className="apple-card overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator/60 bg-canvas/50 px-5 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold text-label">
                      Line {idx + 1} · {line.merchant}
                    </span>
                    {isOverLimit && (
                      <span className="inline-flex items-center rounded-full bg-warning-tint px-2.5 py-0.5 text-[12px] font-medium text-warning">
                        Over limit
                      </span>
                    )}
                    {line.flags.map((f, fIdx) => (
                      <FlagBadge key={`${f.code}-${fIdx}`} flag={f} />
                    ))}
                  </div>
                  <div className="text-right">
                    <span className="text-[17px] font-semibold text-label tabular-nums">
                      {formatCurrencyAmount(line.amount, line.currency)}
                    </span>
                    {line.approvedAmount !== null && effApproved !== line.amount && (
                      <div className="text-[12px] font-medium text-warning tabular-nums">
                        Approved: {formatRM(effApproved)}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 p-5 md:p-6">
                  {/* Side-by-side Receipt Preview */}
                  <div className="lg:col-span-5">
                    <ReceiptPreview attachments={line.attachments} />
                  </div>

                  {/* Structured Line Details */}
                  <div className="lg:col-span-7 space-y-4">
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[14px]">
                      <div>
                        <dt className="type-caption text-label-secondary">Receipt Date</dt>
                        <dd className="mt-0.5 font-medium text-label tabular-nums">
                          {formatDateDMY(line.receiptDate)}
                        </dd>
                      </div>
                      <div>
                        <dt className="type-caption text-label-secondary">Receipt / Invoice No.</dt>
                        <dd className="mt-0.5 font-mono text-label">{line.receiptNo || '—'}</dd>
                      </div>
                      <div>
                        <dt className="type-caption text-label-secondary">Category</dt>
                        <dd className="mt-0.5 font-medium text-label">
                          {getCategoryName(line.categoryId)}
                        </dd>
                      </div>
                      <div>
                        <dt className="type-caption text-label-secondary">SST Amount</dt>
                        <dd className="mt-0.5 text-label tabular-nums">
                          {formatRM(line.sstAmount)}
                          {line.sstRegNo && (
                            <span className="ml-1.5 font-mono text-[12px] text-label-secondary">
                              ({line.sstRegNo})
                            </span>
                          )}
                        </dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="type-caption text-label-secondary">Description</dt>
                        <dd className="mt-0.5 text-label">{line.description}</dd>
                      </div>
                      {line.mileageKm !== undefined && (
                        <div className="sm:col-span-2">
                          <dt className="type-caption text-label-secondary">Mileage Breakdown</dt>
                          <dd className="mt-0.5 text-[13px] text-label tabular-nums">
                            {line.mileageKm} km × RM {(line.mileageRateApplied || 0.6).toFixed(2)}/km
                          </dd>
                        </div>
                      )}
                      {line.eInvoiceUuid && (
                        <div className="sm:col-span-2">
                          <dt className="type-caption text-label-secondary">LHDN e-Invoice UUID</dt>
                          <dd className="mt-0.5 font-mono text-[12px] text-label-secondary break-all">
                            {line.eInvoiceUuid}
                          </dd>
                        </div>
                      )}
                    </dl>

                    {/* Over-limit decision panel & outcome/history */}
                    <OverLimitDecisionPanel
                      line={line}
                      categories={snapshot.categories}
                      canAct={canAct}
                      value={lineDecisions[line.id]}
                      onChange={(next) =>
                        setLineDecisions((prev) => ({
                          ...prev,
                          [line.id]: next,
                        }))
                      }
                    />

                    {/* GL Coding Box (editable by CFO Office during Finance Check) */}
                    <div className="rounded-[12px] bg-canvas p-4">
                      <label className="block text-[13px] font-medium text-label mb-1.5">
                        GL Account ({company?.pvPrefix})
                        {canEditGL && (
                          <span className="ml-2 font-normal text-accent">
                            Editable — changes are logged to audit trail
                          </span>
                        )}
                      </label>
                      {canEditGL ? (
                        <select
                          disabled={busy}
                          value={line.glAccountId}
                          onChange={(e) => handleGLChange(line.id, e.target.value)}
                          className="apple-input font-mono disabled:opacity-50"
                        >
                          {companyGLs.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.code} — {g.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="font-mono text-[14px] font-medium text-label">
                          {getGLLabel(line.glAccountId)}
                        </div>
                      )}
                    </div>

                    {/* Flags in plain words */}
                    {line.flags.length > 0 && (
                      <div className="rounded-[12px] bg-warning-tint p-4 space-y-1.5">
                        <div className="text-[13px] font-semibold text-warning">
                          Automatic Policy Checks
                        </div>
                        {line.flags.map((f, fIdx) => (
                          <div
                            key={`${f.code}-${fIdx}`}
                            className="flex items-start gap-2 text-[13px] text-label"
                          >
                            <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" strokeWidth={1.75} />
                            <span>{f.plainText}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <AuditTimeline logs={claimAuditLogs} />
      )}

      {/* Confirmation Modals */}
      <ConfirmModal
        open={modalAction === 'approve'}
        title={
          claim.status === 'FINANCE_CHECK'
            ? `Approve Finance Check — ${claim.claimNo}`
            : `Approve Claim ${claim.claimNo}`
        }
        description={`Confirm approval of ${claim.claimNo} submitted by ${employee?.fullName} (Claimed ${formatRM(claim.totalAmount)}, Approved ${formatRM(decisionValidation.valid ? decisionValidation.approvedTotal : savedApprovedTotal)}).`}
        confirmLabel={
          claim.status === 'FINANCE_CHECK' ? 'Approve to Group CFO' : 'Confirm Approval'
        }
        optionalComment
        reasonLabel="Optional comment"
        reasonPlaceholder="Add any note for the audit trail (optional)..."
        onConfirm={handleConfirmAction}
        onClose={() => setModalAction(null)}
      />

      <ConfirmModal
        open={modalAction === 'return'}
        title={`Return Claim ${claim.claimNo} to Employee`}
        description="Returning sends this claim back to the employee for correction. When resubmitted, it will re-enter the same approval route."
        confirmLabel="Return for Correction"
        variant="amber"
        requireReason
        reasonLabel="Correction required"
        reasonPlaceholder="Explain what the employee needs to fix or attach..."
        onConfirm={handleConfirmAction}
        onClose={() => setModalAction(null)}
      />

      <ConfirmModal
        open={modalAction === 'reject'}
        title={`Reject Claim ${claim.claimNo}`}
        description="Rejection is final and closes this claim permanently. Please state a clear reason for the employee and audit record."
        confirmLabel="Reject Claim"
        variant="danger"
        requireReason
        reasonLabel="Rejection reason"
        reasonPlaceholder="State why this claim is rejected..."
        onConfirm={handleConfirmAction}
        onClose={() => setModalAction(null)}
      />

      <ConfirmModal
        open={modalAction === 'withdraw'}
        title={`Withdraw Claim ${claim.claimNo}`}
        description="You can withdraw this claim because it has not yet received its first approval. Withdrawn claims cannot be edited."
        confirmLabel="Withdraw Claim"
        variant="danger"
        optionalComment
        reasonLabel="Reason (optional)"
        reasonPlaceholder="Why are you withdrawing this claim?"
        onConfirm={handleConfirmAction}
        onClose={() => setModalAction(null)}
      />
    </div>
  );
}
