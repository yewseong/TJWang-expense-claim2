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

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            className="mt-0.5 shrink-0 rounded-md border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-50"
            aria-label="Back to list"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 font-mono">
                {claim.claimNo}
              </h1>
              <StatusBadge status={claim.status} large />
              {isPartiallyApproved && <PartiallyApprovedBadge large />}
              {canAct && overLimitLines.length > 0 && (
                <OverLimitQueueBadge count={overLimitLines.length} large />
              )}
              {readOnly && (
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <Lock className="h-3.5 w-3.5" /> Read-only
                </span>
              )}
            </div>
            <div className="mt-1 text-sm font-medium text-slate-800 break-words">{claim.title}</div>
            <div className="mt-0.5 text-xs text-slate-500 break-words">
              {employee?.fullName} ({employee?.icOrStaffNo}) · {company?.name} · {dept?.name} · Submitted{' '}
              {formatDateDMY(claim.submittedAt || claim.createdAt)}
            </div>
          </div>
        </div>

        <div className="w-full sm:w-auto sm:text-right">
          <div className="text-xs text-slate-500">Claimed &amp; Approved Totals</div>
          <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {formatRM(savedApprovedTotal)}
          </div>
          <div className="text-xs font-medium text-slate-700">
            Claimed total {formatRM(claim.totalAmount)} · Approved total{' '}
            {formatRM(savedApprovedTotal)}
          </div>
          {claim.totalSst > 0 && (
            <div className="font-mono text-xs text-slate-500 tabular-nums">
              Incl. SST {formatRM(claim.totalSst)}
            </div>
          )}
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-md border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          {actionMsg}
        </div>
      )}

      {/* Action Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <button
              type="button"
              onClick={() => onEdit(claim.id)}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-900 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-950"
            >
              <Edit3 className="h-4 w-4" />
              {claim.status === 'RETURNED' ? 'Edit & Resubmit' : 'Edit Draft'}
            </button>
          )}
          {canWithdraw && (
            <button
              type="button"
              onClick={() => setModalAction('withdraw')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Withdraw Claim
            </button>
          )}
          {claim.pvId && (
            <button
              type="button"
              onClick={() => onOpenPV(claim.pvId!)}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              <FileCheck2 className="h-4 w-4" />
              View / Print Payment Voucher
            </button>
          )}
          {!canAct && !canEdit && !claim.pvId && (
            <span className="text-xs text-slate-500">
              {claim.employeeId === currentUser.id
                ? 'Self-approval is disabled. Your claim follows the company approval route.'
                : 'No immediate approval action required from your role at this stage.'}
            </span>
          )}
        </div>

        {canAct && (
          <div className="w-full sm:w-auto flex flex-col items-start sm:items-end gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalAction('reject')}
                className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3.5 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                <XCircle className="h-4 w-4" />
                Reject
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setModalAction('return')}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-400 bg-amber-50 px-3.5 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                <RotateCcw className="h-4 w-4" />
                Return
              </button>
              <button
                type="button"
                disabled={busy || (overLimitLines.length > 0 && !decisionValidation.valid)}
                onClick={() => setModalAction('approve')}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-900 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-950 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <CheckCircle2 className="h-4 w-4" />
                {claim.status === 'FINANCE_CHECK' ? 'Approve to Group CFO' : 'Approve'}
              </button>
            </div>
            {overLimitLines.length > 0 && !decisionValidation.valid && (
              <p className="text-xs font-medium text-amber-900">
                {decisionValidation.error}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Snapshotted Approval Route */}
      {claim.routeSnapshot.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Approval Route (Snapshotted at Submission)
            </h2>
            {claim.thresholdSnapshot !== null && (
              <span className="text-xs text-slate-500 font-mono">
                Threshold applied: {formatRM(claim.thresholdSnapshot)}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {claim.routeSnapshot.map((step) => {
              const boxClass =
                step.state === 'APPROVED'
                  ? 'border-emerald-200 bg-emerald-50/60'
                  : step.state === 'SKIPPED'
                    ? 'border-slate-200 bg-slate-50 text-slate-500'
                    : step.state === 'RETURNED'
                      ? 'border-amber-300 bg-amber-50'
                      : step.state === 'REJECTED'
                        ? 'border-red-300 bg-red-50'
                        : step.statusWhenActive === claim.status
                          ? 'border-teal-600 bg-teal-50/50'
                          : 'border-slate-200 bg-white';

              return (
                <div key={step.stepIndex} className={`rounded-md border p-3 ${boxClass}`}>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900">
                      Step {step.stepIndex + 1} · {step.role.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono text-[11px] uppercase">{step.state}</span>
                  </div>
                  <div className="mt-1 text-xs text-slate-700">{step.assignedLabel}</div>
                  {step.skipReason && (
                    <div className="mt-1 text-[11px] text-slate-500">{step.skipReason}</div>
                  )}
                  {step.actedByName && (
                    <div className="mt-1.5 text-[11px] text-slate-600">
                      {step.actedByName} · {formatDateTimeDMY(step.actedAt)}
                    </div>
                  )}
                  {step.comment && (
                    <div className="mt-1 text-xs italic text-slate-700">“{step.comment}”</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tabs: Expense Lines vs Audit Trail */}
      <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 max-w-full overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setActiveTab('lines')}
          className={`shrink-0 whitespace-nowrap rounded-md px-4 py-1.5 text-sm font-medium ${
            activeTab === 'lines' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Expense Lines &amp; Receipts ({claim.lines.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`shrink-0 whitespace-nowrap rounded-md px-4 py-1.5 text-sm font-medium ${
            activeTab === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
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
                className={`rounded-lg border border-slate-200 bg-white overflow-hidden ${
                  isOverLimit ? 'border-l-4 border-l-amber-500' : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">
                      Line {idx + 1} · {line.merchant}
                    </span>
                    {line.flags.map((f, fIdx) => (
                      <FlagBadge key={`${f.code}-${fIdx}`} flag={f} />
                    ))}
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                      {formatCurrencyAmount(line.amount, line.currency)}
                    </span>
                    {line.approvedAmount !== null && effApproved !== line.amount && (
                      <div className="text-xs font-semibold text-amber-900">
                        Approved: {formatRM(effApproved)}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 p-5">
                  {/* Side-by-side Receipt Preview */}
                  <div className="lg:col-span-5">
                    <ReceiptPreview attachments={line.attachments} />
                  </div>

                  {/* Structured Line Details */}
                  <div className="lg:col-span-7 space-y-4">
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                      <div>
                        <dt className="text-xs text-slate-500">Receipt Date</dt>
                        <dd className="font-mono font-medium text-slate-900 tabular-nums">
                          {formatDateDMY(line.receiptDate)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">Receipt / Invoice No.</dt>
                        <dd className="font-mono text-slate-800">{line.receiptNo || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">Category</dt>
                        <dd className="font-medium text-slate-900">
                          {getCategoryName(line.categoryId)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">SST Amount</dt>
                        <dd className="font-mono text-slate-800 tabular-nums">
                          {formatRM(line.sstAmount)}
                          {line.sstRegNo && (
                            <span className="ml-1.5 text-xs text-slate-500">({line.sstRegNo})</span>
                          )}
                        </dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-xs text-slate-500">Description</dt>
                        <dd className="text-slate-900">{line.description}</dd>
                      </div>
                      {line.mileageKm !== undefined && (
                        <div className="sm:col-span-2">
                          <dt className="text-xs text-slate-500">Mileage Breakdown</dt>
                          <dd className="font-mono text-xs text-slate-700">
                            {line.mileageKm} km × RM {(line.mileageRateApplied || 0.6).toFixed(2)}/km
                          </dd>
                        </div>
                      )}
                      {line.eInvoiceUuid && (
                        <div className="sm:col-span-2">
                          <dt className="text-xs text-slate-500">LHDN e-Invoice UUID</dt>
                          <dd className="font-mono text-xs text-slate-700 break-all">{line.eInvoiceUuid}</dd>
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
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        GL Account ({company?.pvPrefix})
                        {canEditGL && (
                          <span className="ml-2 font-normal text-teal-800">
                            Editable — changes are logged to audit trail
                          </span>
                        )}
                      </label>
                      {canEditGL ? (
                        <select
                          disabled={busy}
                          value={line.glAccountId}
                          onChange={(e) => handleGLChange(line.id, e.target.value)}
                          className="w-full rounded-md border border-teal-700 bg-white px-3 py-2 text-sm font-mono text-slate-900 disabled:opacity-50"
                        >
                          {companyGLs.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.code} — {g.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="font-mono text-sm font-medium text-slate-900">
                          {getGLLabel(line.glAccountId)}
                        </div>
                      )}
                    </div>

                    {/* Flags in plain words */}
                    {line.flags.length > 0 && (
                      <div className="rounded-md border border-amber-200 bg-amber-50 p-3.5 space-y-1.5">
                        <div className="text-xs font-semibold text-amber-950">
                          Automatic Policy Checks
                        </div>
                        {line.flags.map((f, fIdx) => (
                          <div
                            key={`${f.code}-${fIdx}`}
                            className="flex items-start gap-2 text-xs text-amber-950"
                          >
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" />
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
