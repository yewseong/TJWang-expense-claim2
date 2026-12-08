import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import type { Claim, PortalDatabase, User } from '../types';
import {
  daysWaitingSince,
  formatCurrencyAmount,
  formatDateDMY,
  formatRM,
} from '../domain/formatters';
import {
  getLineOverLimitInfo,
  getOverLimitLines,
  validateClaimOverLimitDecisions,
  type LineAmountDecisionInput,
} from '../domain/approvedAmounts';
import { canActOnClaim } from '../domain/permissions';
import * as db from '../services/db';
import { ReceiptPreview } from './ReceiptPreview';
import { ConfirmModal } from './ConfirmModal';
import {
  OverLimitQueueBadge,
  PartiallyApprovedBadge,
} from './StatusBadge';
import {
  buildInitialLineDecisions,
  OverLimitDecisionPanel,
} from './OverLimitDecisionPanel';

interface GroupCFOViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  onDataChanged: () => void | Promise<void>;
  onOpenClaim: (claimId: string) => void;
}

export function GroupCFOView({
  currentUser,
  snapshot,
  onDataChanged,
  onOpenClaim,
}: GroupCFOViewProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [decisionsByClaim, setDecisionsByClaim] = useState<
    Record<string, Record<string, LineAmountDecisionInput | undefined>>
  >({});
  const [modalState, setModalState] = useState<{
    type: 'batch_approve' | 'single_approve' | 'return' | 'reject';
    claim?: Claim;
  } | null>(null);

  const queueClaims = useMemo(
    () =>
      snapshot.claims.filter(
        (c) => c.status === 'PENDING_CFO' && canActOnClaim(currentUser, c),
      ),
    [snapshot.claims, currentUser],
  );

  const batchEligibleClaims = useMemo(
    () =>
      queueClaims.filter(
        (c) => getOverLimitLines(c, snapshot.categories).length === 0,
      ),
    [queueClaims, snapshot.categories],
  );

  const totalQueueAmount = useMemo(
    () => queueClaims.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0),
    [queueClaims],
  );

  const selectedClaims = useMemo(
    () =>
      batchEligibleClaims.filter((c) => selectedIds.includes(c.id)),
    [batchEligibleClaims, selectedIds],
  );

  const selectedTotal = useMemo(
    () => selectedClaims.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0),
    [selectedClaims],
  );

  const toggleSelect = (id: string) => {
    const target = queueClaims.find((c) => c.id === id);
    if (!target || getOverLimitLines(target, snapshot.categories).length > 0) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleSelectAll = () => {
    if (batchEligibleClaims.length === 0) return;
    if (selectedClaims.length === batchEligibleClaims.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(batchEligibleClaims.map((c) => c.id));
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const getDecisionsForClaim = (claim: Claim) =>
    decisionsByClaim[claim.id] ?? buildInitialLineDecisions(claim, snapshot.categories);

  const setDecisionForLine = (
    claim: Claim,
    lineId: string,
    val: LineAmountDecisionInput,
  ) => {
    setDecisionsByClaim((prev) => ({
      ...prev,
      [claim.id]: {
        ...(prev[claim.id] ?? buildInitialLineDecisions(claim, snapshot.categories)),
        [lineId]: val,
      },
    }));
  };

  const getEmployee = (id: string) => snapshot.users.find((u) => u.id === id);
  const getCompany = (id: string) => snapshot.companies.find((c) => c.id === id);
  const getDept = (id: string) => snapshot.departments.find((d) => d.id === id);
  const getCategory = (id: string) =>
    snapshot.categories.find((c) => c.id === id)?.name || '';
  const getGL = (id: string) => {
    const g = snapshot.glAccounts.find((x) => x.id === id);
    return g ? `${g.code} ${g.name}` : '—';
  };

  const handleConfirmModal = async (comment: string) => {
    if (!modalState || busy) return;
    setBusy(true);
    try {
      if (modalState.type === 'batch_approve') {
        const count = selectedClaims.length;
        for (const c of selectedClaims) {
          await db.approveClaimStep(c.id, comment || 'Batch approved by Group CFO.');
        }
        setSelectedIds([]);
        setFeedback(`Approved ${count} claim${count > 1 ? 's' : ''} for payment.`);
      } else if (modalState.type === 'single_approve' && modalState.claim) {
        await db.approveClaimStep(
          modalState.claim.id,
          comment,
          getDecisionsForClaim(modalState.claim),
        );
        setSelectedIds((prev) => prev.filter((x) => x !== modalState.claim?.id));
        setFeedback(`Approved ${modalState.claim.claimNo} for payment.`);
      } else if (modalState.type === 'return' && modalState.claim) {
        await db.returnClaimStep(modalState.claim.id, comment);
        setSelectedIds((prev) => prev.filter((x) => x !== modalState.claim?.id));
        setFeedback(`Returned ${modalState.claim.claimNo} to staff for correction.`);
      } else if (modalState.type === 'reject' && modalState.claim) {
        await db.rejectClaimStep(modalState.claim.id, comment);
        setSelectedIds((prev) => prev.filter((x) => x !== modalState.claim?.id));
        setFeedback(`Rejected ${modalState.claim.claimNo}.`);
      }
      setModalState(null);
      await onDataChanged();
    } catch (err: unknown) {
      setFeedback((err as Error)?.message || 'Unable to process action.');
      setModalState(null);
      await onDataChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cfo-mode space-y-6 text-slate-950 pb-16">
      {/* Clear High-Contrast Header Banner */}
      <div className="rounded-lg border-2 border-slate-900 bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-950">
              Waiting for your approval
            </h1>
            <p className="mt-1 text-base text-slate-700">
              All claims below have been checked by HOD{', '}Company Head (where required), and CFO Office.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-200">
            <div>
              <div className="text-sm font-medium text-slate-600">Claims Waiting</div>
              <div className="font-mono text-2xl sm:text-3xl font-bold text-slate-950 tabular-nums">
                {queueClaims.length}
              </div>
            </div>
            <div className="border-l border-slate-300 pl-6">
              <div className="text-sm font-medium text-slate-600">Total Amount</div>
              <div className="font-mono text-2xl sm:text-3xl font-bold text-teal-900 tabular-nums">
                {formatRM(totalQueueAmount)}
              </div>
            </div>
          </div>
        </div>

        {/* Batch Approval Controls */}
        {queueClaims.length > 0 && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-5">
            <label className="inline-flex min-h-[44px] items-center gap-3 cursor-pointer select-none">
              <input
                type="checkbox"
                disabled={batchEligibleClaims.length === 0}
                checked={
                  batchEligibleClaims.length > 0 &&
                  selectedClaims.length === batchEligibleClaims.length
                }
                onChange={toggleSelectAll}
                className="h-6 w-6 rounded border-2 border-slate-700 text-teal-900 disabled:opacity-40 shrink-0"
              />
              <span className="text-base sm:text-lg font-semibold text-slate-950">
                Select all eligible ({batchEligibleClaims.length})
              </span>
            </label>

            <button
              type="button"
              disabled={busy || selectedClaims.length === 0}
              onClick={() => setModalState({ type: 'batch_approve' })}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 rounded-lg bg-teal-900 px-5 sm:px-6 py-3.5 text-base sm:text-lg font-bold text-white hover:bg-teal-950 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <CheckCircle2 className="h-6 w-6 shrink-0" />
              <span>
                Approve selected ({selectedClaims.length}) — {formatRM(selectedTotal)}
              </span>
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div className="rounded-lg border-2 border-emerald-700 bg-emerald-50 px-5 py-4 text-lg font-semibold text-emerald-950">
          {feedback}
        </div>
      )}

      {/* Queue List */}
      {queueClaims.length === 0 ? (
        <div className="rounded-lg border-2 border-slate-300 bg-white p-12 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-700 mb-3" />
          <div className="text-2xl font-bold text-slate-950">
            All caught up
          </div>
          <p className="mt-2 text-lg text-slate-700">
            Nothing waiting for your approval.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {queueClaims.map((claim) => {
            const emp = getEmployee(claim.employeeId);
            const comp = getCompany(claim.companyId);
            const dept = getDept(claim.departmentId);
            const isExpanded = Boolean(expandedIds[claim.id]);
            const overLimitLines = getOverLimitLines(claim, snapshot.categories);
            const hasOverLimit = overLimitLines.length > 0;
            const isChecked = !hasOverLimit && selectedIds.includes(claim.id);
            const allFlags = claim.lines.flatMap((l) => l.flags);
            const waitingDays = daysWaitingSince(claim.lastActionAt);
            const claimDecisions = getDecisionsForClaim(claim);
            const claimDecisionValidation = validateClaimOverLimitDecisions(
              claim,
              snapshot.categories,
              claimDecisions,
            );
            const savedApproved = claim.approvedTotal ?? claim.totalAmount;
            const effectiveApproved =
              hasOverLimit && claimDecisionValidation.valid
                ? claimDecisionValidation.approvedTotal
                : savedApproved;
            const isPartiallyApproved = savedApproved < claim.totalAmount;

            return (
              <div
                key={claim.id}
                className={`rounded-lg border-2 bg-white overflow-hidden transition-colors ${
                  isChecked ? 'border-teal-800' : 'border-slate-300'
                }`}
              >
                {/* Row Summary */}
                <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-start gap-2 sm:gap-4 min-w-0">
                    <label
                      className={`min-h-[44px] min-w-[44px] -ml-2 -mt-1.5 flex items-center justify-center shrink-0 ${
                        hasOverLimit ? 'cursor-not-allowed' : 'cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={hasOverLimit}
                        checked={isChecked}
                        onChange={() => toggleSelect(claim.id)}
                        aria-label={`Select claim ${claim.claimNo}`}
                        className="h-6 w-6 rounded border-2 border-slate-700 text-teal-900 shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      />
                    </label>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className="text-lg sm:text-xl font-bold text-slate-950">
                          {emp?.fullName}
                        </span>
                        <span className="text-sm sm:text-base font-medium text-slate-700">
                          {comp?.name} · {dept?.name}
                        </span>
                        {isPartiallyApproved && <PartiallyApprovedBadge large />}
                      </div>
                      <div className="mt-1 text-base sm:text-lg text-slate-900 break-words">
                        {claim.title}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:text-base text-slate-600">
                        <span className="font-mono font-semibold">{claim.claimNo}</span>
                        <span>{claim.lines.length} receipt line{claim.lines.length > 1 ? 's' : ''}</span>
                        <span>Submitted {formatDateDMY(claim.submittedAt || claim.createdAt)}</span>
                        <span>Waiting {waitingDays} day{waitingDays !== 1 ? 's' : ''}</span>
                      </div>
                      {hasOverLimit && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <OverLimitQueueBadge count={overLimitLines.length} large />
                          <span className="text-sm sm:text-base font-semibold text-amber-900">
                            Review individually — over limit
                          </span>
                        </div>
                      )}
                      {allFlags.length > 0 && (
                        <div className="mt-2 w-full sm:w-auto inline-flex items-start sm:items-center gap-2 rounded border border-amber-500 bg-amber-100 px-3 py-1.5 text-sm sm:text-base font-semibold text-amber-950">
                          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 sm:mt-0" />
                          <span>
                            {allFlags.length} item{allFlags.length > 1 ? 's' : ''} flagged — tap View Receipts to inspect
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between lg:justify-end gap-4 border-t lg:border-t-0 border-slate-200 pt-4 lg:pt-0 shrink-0">
                    <div className="text-left lg:text-right">
                      <div className="text-sm text-slate-600">
                        {isPartiallyApproved ? 'Approved Total' : 'Claim Total'}
                      </div>
                      <div className="font-mono text-2xl font-bold text-slate-950 tabular-nums">
                        {formatRM(savedApproved)}
                      </div>
                      {isPartiallyApproved && (
                        <div className="text-sm font-medium text-slate-600">
                          Claimed {formatRM(claim.totalAmount)}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleExpand(claim.id)}
                      className="inline-flex items-center gap-2 rounded-lg border-2 border-slate-900 bg-white px-4 py-2.5 text-base font-bold text-slate-950 hover:bg-slate-100"
                    >
                      {isExpanded ? (
                        <>
                          Hide Receipts <ChevronUp className="h-5 w-5" />
                        </>
                      ) : (
                        <>
                          View Receipts <ChevronDown className="h-5 w-5" />
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Expanded Receipt + Line Details + Individual Actions */}
                {isExpanded && (
                  <div className="border-t-2 border-slate-200 bg-slate-50 p-5 space-y-6">
                    {/* Approval Chain Summary */}
                    <div className="rounded-md border border-slate-300 bg-white p-4">
                      <div className="text-base font-bold text-slate-900 mb-2">
                        Prior Approvals
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-base">
                        {claim.routeSnapshot
                          .filter((s) => s.role !== 'GROUP_CFO')
                          .map((s) => (
                            <div
                              key={s.stepIndex}
                              className="rounded border border-slate-200 bg-slate-50 px-3 py-2"
                            >
                              <div className="font-semibold text-slate-900">
                                {s.role.replace(/_/g, ' ')}
                              </div>
                              <div className="text-sm text-slate-700">
                                {s.state === 'SKIPPED'
                                  ? `Skipped: ${s.skipReason}`
                                  : `${s.actedByName || s.assignedLabel} · ${formatDateDMY(s.actedAt)}`}
                              </div>
                              {s.comment && (
                                <div className="mt-1 text-sm italic text-slate-800">
                                  “{s.comment}”
                                </div>
                              )}
                            </div>
                          ))}
                      </div>
                    </div>

                    {/* Line by Line beside Receipts */}
                    <div className="space-y-4">
                      {claim.lines.map((line, lIdx) => {
                        const { isOverLimit } = getLineOverLimitInfo(line, snapshot.categories);
                        return (
                          <div
                            key={line.id}
                            className={`rounded-lg border border-slate-300 bg-white p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 ${
                              isOverLimit ? 'border-l-4 border-l-amber-500' : ''
                            }`}
                          >
                            <div className="lg:col-span-5">
                              <ReceiptPreview attachments={line.attachments} />
                            </div>
                            <div className="lg:col-span-7 space-y-3">
                              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-2">
                                <div className="text-xl font-bold text-slate-950">
                                  {lIdx + 1}. {line.merchant}
                                </div>
                                <div className="font-mono text-2xl font-bold text-slate-950 tabular-nums">
                                  {formatCurrencyAmount(line.amount, line.currency)}
                                </div>
                              </div>

                              <div className="text-lg text-slate-900">{line.description}</div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-base text-slate-800">
                                <div>
                                  <span className="font-semibold">Date:</span>{' '}
                                  <span className="font-mono">{formatDateDMY(line.receiptDate)}</span>
                                </div>
                                <div>
                                  <span className="font-semibold">Receipt No.:</span>{' '}
                                  <span className="font-mono">{line.receiptNo || 'None'}</span>
                                </div>
                                <div>
                                  <span className="font-semibold">Category:</span>{' '}
                                  {getCategory(line.categoryId)}
                                </div>
                                <div>
                                  <span className="font-semibold">GL Account:</span>{' '}
                                  <span className="font-mono">{getGL(line.glAccountId)}</span>
                                </div>
                                {line.sstAmount > 0 && (
                                  <div>
                                    <span className="font-semibold">SST:</span>{' '}
                                    <span className="font-mono">{formatRM(line.sstAmount)}</span>
                                  </div>
                                )}
                              </div>

                              {/* Over-limit decision panel (large text for cfo-mode) */}
                              <OverLimitDecisionPanel
                                line={line}
                                categories={snapshot.categories}
                                canAct={true}
                                value={claimDecisions[line.id]}
                                onChange={(val) => setDecisionForLine(claim, line.id, val)}
                                largeText
                              />

                              {/* Plain-word flags */}
                              {line.flags.length > 0 && (
                                <div className="rounded-md border-2 border-amber-500 bg-amber-50 p-4 space-y-2">
                                  <div className="text-base font-bold text-amber-950">
                                    Points to Note
                                  </div>
                                  {line.flags.map((f, fIdx) => (
                                    <div
                                      key={`${f.code}-${fIdx}`}
                                      className="flex items-start gap-2.5 text-base text-amber-950"
                                    >
                                      <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                                      <span>{f.plainText}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Large Individual Action Buttons */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-300 pt-4">
                      <button
                        type="button"
                        onClick={() => onOpenClaim(claim.id)}
                        className="text-base font-semibold text-teal-900 underline"
                      >
                        Open full claim &amp; audit trail
                      </button>

                      <div className="flex flex-col items-start sm:items-end gap-2 w-full sm:w-auto">
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setModalState({ type: 'reject', claim })}
                            className="inline-flex items-center gap-2 rounded-lg border-2 border-red-700 bg-white px-5 py-3 text-base font-bold text-red-800 hover:bg-red-50 disabled:opacity-50"
                          >
                            <XCircle className="h-5 w-5" />
                            Reject
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setModalState({ type: 'return', claim })}
                            className="inline-flex items-center gap-2 rounded-lg border-2 border-amber-700 bg-amber-50 px-5 py-3 text-base font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
                          >
                            <RotateCcw className="h-5 w-5" />
                            Return
                          </button>
                          <button
                            type="button"
                            disabled={busy || (hasOverLimit && !claimDecisionValidation.valid)}
                            onClick={() => setModalState({ type: 'single_approve', claim })}
                            className="inline-flex items-center gap-2 rounded-lg bg-teal-900 px-6 py-3 text-base font-bold text-white hover:bg-teal-950 disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <CheckCircle2 className="h-5 w-5" />
                            Approve {formatRM(effectiveApproved)}
                          </button>
                        </div>
                        {hasOverLimit && !claimDecisionValidation.valid && (
                          <div className="text-base font-semibold text-amber-950">
                            {claimDecisionValidation.error}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Confirmation Modals */}
      <ConfirmModal
        open={modalState?.type === 'batch_approve'}
        title={`Approve ${selectedClaims.length} Selected Claims`}
        description={`You are giving final Group CFO approval for ${selectedClaims.length} claim(s) totalling ${formatRM(selectedTotal)}. These claims will move immediately to the CFO Office Payment Queue.`}
        confirmLabel={`Approve ${selectedClaims.length} Claims`}
        optionalComment
        reasonLabel="Optional batch approval note"
        onConfirm={handleConfirmModal}
        onClose={() => setModalState(null)}
      />

      <ConfirmModal
        open={modalState?.type === 'single_approve'}
        title={`Approve ${modalState?.claim?.claimNo || ''}`}
        description={(() => {
          const target = modalState?.claim;
          if (!target) return '';
          const v = validateClaimOverLimitDecisions(
            target,
            snapshot.categories,
            getDecisionsForClaim(target),
          );
          const approvedAmt = v.valid
            ? v.approvedTotal
            : (target.approvedTotal ?? target.totalAmount);
          return `Confirm final approval (Claimed ${formatRM(target.totalAmount)}, Approved ${formatRM(approvedAmt)}).`;
        })()}
        confirmLabel="Confirm Approval"
        optionalComment
        reasonLabel="Optional comment"
        onConfirm={handleConfirmModal}
        onClose={() => setModalState(null)}
      />

      <ConfirmModal
        open={modalState?.type === 'return'}
        title={`Return ${modalState?.claim?.claimNo || ''}`}
        description="Send this claim back to the employee for correction. A note explaining what to fix is required."
        confirmLabel="Return Claim"
        variant="amber"
        requireReason
        reasonLabel="What needs to be corrected?"
        onConfirm={handleConfirmModal}
        onClose={() => setModalState(null)}
      />

      <ConfirmModal
        open={modalState?.type === 'reject'}
        title={`Reject ${modalState?.claim?.claimNo || ''}`}
        description="Rejection is final. Please enter the reason for rejecting this claim."
        confirmLabel="Reject Claim"
        variant="danger"
        requireReason
        reasonLabel="Rejection reason"
        onConfirm={handleConfirmModal}
        onClose={() => setModalState(null)}
      />
    </div>
  );
}
