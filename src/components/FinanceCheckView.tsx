import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  FileCheck2,
  Plus,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  Claim,
  GLAccount,
  PaymentMethod,
  PaymentVoucher,
  PortalDatabase,
  User,
} from '../types';
import * as db from '../services/db';
import {
  getLineOverLimitInfo,
  getOverLimitLines,
  validateClaimOverLimitDecisions,
  type LineAmountDecisionInput,
} from '../domain/approvedAmounts';
import { canActOnClaim } from '../domain/permissions';
import {
  formatDateDMY,
  formatDateTimeDMY,
  formatRM,
  maskBankAccount,
  paymentMethodLabel,
  todayISO,
} from '../domain/formatters';
import {
  FlagBadge,
  OverLimitQueueBadge,
  PartiallyApprovedBadge,
} from './StatusBadge';
import { ReceiptPreview } from './ReceiptPreview';
import { ConfirmModal } from './ConfirmModal';
import {
  buildInitialLineDecisions,
  OverLimitDecisionPanel,
} from './OverLimitDecisionPanel';

interface FinanceCheckViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  onDataChanged: () => void | Promise<void>;
  onOpenClaim: (claimId: string) => void;
  onOpenPV: (pvId: string) => void;
}

type FinanceTab = 'check' | 'payment' | 'pvs' | 'gl' | 'bank';

export function FinanceCheckView({
  currentUser,
  snapshot,
  onDataChanged,
  onOpenClaim,
  onOpenPV,
}: FinanceCheckViewProps) {
  const [tab, setTab] = useState<FinanceTab>('check');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // Finance Check state
  const [returnTarget, setReturnTarget] = useState<Claim | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Claim | null>(null);
  const [approveTarget, setApproveTarget] = useState<Claim | null>(null);
  const [decisionsByClaim, setDecisionsByClaim] = useState<
    Record<string, Record<string, LineAmountDecisionInput | undefined>>
  >({});

  // Payment Queue state (selected claims within one employee+company group)
  const [selectedPayClaimIds, setSelectedPayClaimIds] = useState<string[]>([]);
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payDate, setPayDate] = useState(todayISO());
  const [payMethod, setPayMethod] = useState<PaymentMethod>('IBG_DUITNOW');
  const [payRef, setPayRef] = useState('');
  const [payingBank, setPayingBank] = useState('');
  const [payError, setPayError] = useState('');

  // Cancel PV modal state
  const [cancelPvTarget, setCancelPvTarget] = useState<PaymentVoucher | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [issueReplacement, setIssueReplacement] = useState(true);
  const [repRef, setRepRef] = useState('');
  const [repMethod, setRepMethod] = useState<PaymentMethod>('IBG_DUITNOW');

  // GL setup state
  const [glCompanyId, setGlCompanyId] = useState(snapshot.companies[0]?.id || 'comp-iwc');
  const [newGlCode, setNewGlCode] = useState('');
  const [newGlName, setNewGlName] = useState('');

  const financeCheckQueue = useMemo(
    () =>
      snapshot.claims.filter(
        (c) => c.status === 'FINANCE_CHECK' && canActOnClaim(currentUser, c),
      ),
    [snapshot.claims, currentUser],
  );

  // Approved claims grouped by employee + company
  const approvedClaims = useMemo(
    () => snapshot.claims.filter((c) => c.status === 'APPROVED'),
    [snapshot.claims],
  );

  const paymentGroups = useMemo(() => {
    const map = new Map<string, { key: string; employeeId: string; companyId: string; claims: Claim[] }>();
    for (const c of approvedClaims) {
      const key = `${c.companyId}::${c.employeeId}`;
      const existing = map.get(key);
      if (existing) {
        existing.claims.push(c);
      } else {
        map.set(key, { key, employeeId: c.employeeId, companyId: c.companyId, claims: [c] });
      }
    }
    return Array.from(map.values());
  }, [approvedClaims]);

  const pendingBankUsers = useMemo(
    () => snapshot.users.filter((u) => u.bankDetailsStatus === 'PENDING_VERIFICATION'),
    [snapshot.users],
  );

  const getUser = (id: string) => snapshot.users.find((u) => u.id === id);
  const getCompany = (id: string) => snapshot.companies.find((c) => c.id === id);
  const getDept = (id: string) => snapshot.departments.find((d) => d.id === id);
  const getCategory = (id: string) =>
    snapshot.categories.find((c) => c.id === id)?.name || '';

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

  // Toggle selection for payment (enforce single employee + company at a time)
  const togglePayClaim = (claim: Claim) => {
    setSelectedPayClaimIds((prev) => {
      if (prev.includes(claim.id)) {
        return prev.filter((id) => id !== claim.id);
      }
      const prevClaims = approvedClaims.filter((c) => prev.includes(c.id));
      if (
        prevClaims.length > 0 &&
        (prevClaims[0].employeeId !== claim.employeeId ||
          prevClaims[0].companyId !== claim.companyId)
      ) {
        // Switch selection cleanly to this new employee+company group
        return [claim.id];
      }
      return [...prev, claim.id];
    });
  };

  const selectedPayClaims = approvedClaims.filter((c) =>
    selectedPayClaimIds.includes(c.id),
  );

  const openRecordPaymentModal = (claimsToPay: Claim[]) => {
    if (claimsToPay.length === 0) return;
    setSelectedPayClaimIds(claimsToPay.map((c) => c.id));
    const comp = getCompany(claimsToPay[0].companyId);
    setPayingBank(comp?.bankAccounts[0] || 'Operating Account');
    setPayDate(todayISO());
    setPayMethod('IBG_DUITNOW');
    setPayRef('');
    setPayError('');
    setPayModalOpen(true);
  };

  const handleConfirmPayment = async () => {
    if (busy) return;
    if (!payRef.trim()) {
      setPayError('Please enter a bank reference, DuitNow ID, or cheque number.');
      return;
    }
    setBusy(true);
    setPayError('');
    try {
      const pv = await db.recordPaymentAndIssuePV({
        claimIds: selectedPayClaimIds,
        paidDate: payDate,
        paymentMethod: payMethod,
        paymentReference: payRef.trim(),
        payingBankAccount: payingBank,
      });
      setPayModalOpen(false);
      setSelectedPayClaimIds([]);
      await onDataChanged();
      setNotice(`Payment recorded and Payment Voucher ${pv.pvNo} issued.`);
      onOpenPV(pv.id);
    } catch (err: unknown) {
      setPayError((err as Error)?.message || 'Failed to record payment.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCancelPV = async () => {
    if (busy || !cancelPvTarget || !cancelReason.trim()) return;
    setCancelError('');
    setBusy(true);
    try {
      const res = await db.cancelPVAndOptionallyReplace({
        pvId: cancelPvTarget.id,
        reason: cancelReason.trim(),
        issueReplacement,
        paymentMethod: repMethod,
        paymentReference: repRef.trim() || `${cancelPvTarget.paymentReference}-REV`,
      });
      setCancelPvTarget(null);
      setCancelReason('');
      setRepRef('');
      await onDataChanged();
      if (res.replacementPv) {
        setNotice(
          `Cancelled ${res.cancelledPv.pvNo} and issued replacement ${res.replacementPv.pvNo}.`,
        );
      } else {
        setNotice(`Cancelled ${res.cancelledPv.pvNo}. Linked claims returned to Approved queue.`);
      }
    } catch (err: unknown) {
      setCancelError((err as Error)?.message || 'Unable to cancel Payment Voucher.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddGL = async () => {
    if (busy || !newGlCode.trim() || !newGlName.trim()) return;
    setBusy(true);
    try {
      const acc = await db.adminCreateGLAccount({
        companyId: glCompanyId,
        code: newGlCode.trim(),
        name: newGlName.trim(),
      });
      setNewGlCode('');
      setNewGlName('');
      await onDataChanged();
      setNotice(`Added GL account ${acc.code} — ${acc.name}.`);
    } catch (err: unknown) {
      setNotice((err as Error)?.message || 'Unable to add GL account.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleGLActive = async (acc: GLAccount) => {
    if (busy) return;
    setBusy(true);
    try {
      await db.adminToggleGLAccount(acc.id);
      await onDataChanged();
    } catch (err: unknown) {
      setNotice((err as Error)?.message || 'Unable to update GL account.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyBankChange = async (targetUser: User, approve: boolean) => {
    if (busy || !targetUser.pendingBankDetails) return;
    setBusy(true);
    try {
      await db.verifyBankDetails(targetUser.id, approve);
      await onDataChanged();
      setNotice(
        approve
          ? `Verified bank account update for ${targetUser.fullName}.`
          : `Declined bank account update for ${targetUser.fullName}.`,
      );
    } catch (err: unknown) {
      setNotice((err as Error)?.message || 'Unable to verify bank detail change.');
    } finally {
      setBusy(false);
    }
  };

  const companyGLs = snapshot.glAccounts.filter((g) => g.companyId === glCompanyId);

  return (
    <div className="space-y-6 md:space-y-8 pb-12">
      <div>
        <h1 className="type-large-title text-label">CFO Office Workspace</h1>
        <p className="mt-1.5 type-callout">
          Finance verification, GL coding, payment processing, Payment Vouchers, and bank detail verification across all TJ Wang companies.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 rounded-[12px] bg-fill p-1 max-w-full overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'check', label: `Finance Check (${financeCheckQueue.length})` },
            { id: 'payment', label: `Record Payment (${approvedClaims.length})` },
            { id: 'pvs', label: `PV Register (${snapshot.paymentVouchers.length})` },
            { id: 'gl', label: 'GL Accounts & Mapping' },
            { id: 'bank', label: `Bank Verification (${pendingBankUsers.length})` },
          ] as Array<{ id: FinanceTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              setNotice('');
            }}
            className={`shrink-0 rounded-[8px] px-4 py-2 text-[14px] transition-colors whitespace-nowrap ${
              tab === t.id
                ? 'bg-surface text-label font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-label-secondary hover:text-label'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="rounded-[18px] bg-info-tint px-5 py-4 text-[14px] text-accent">
          {notice}
        </div>
      )}

      {/* TAB 1: FINANCE CHECK QUEUE */}
      {tab === 'check' && (
        <div className="space-y-6">
          {financeCheckQueue.length === 0 ? (
            <div className="apple-card p-10 text-center flex flex-col items-center justify-center space-y-2">
              <CheckCircle2 className="h-12 w-12 text-label-tertiary" strokeWidth={1.5} />
              <div className="type-headline text-label">All caught up</div>
              <p className="type-callout">
                Nothing waiting for your approval — no claims are currently waiting for Finance Check.
              </p>
            </div>
          ) : (
            financeCheckQueue.map((claim) => {
              const emp = getUser(claim.employeeId);
              const comp = getCompany(claim.companyId);
              const dept = getDept(claim.departmentId);
              const compGLs = snapshot.glAccounts.filter(
                (g) => g.companyId === claim.companyId && g.active,
              );
              const overLimitLines = getOverLimitLines(claim, snapshot.categories);
              const claimDecisions = getDecisionsForClaim(claim);
              const claimDecisionValidation = validateClaimOverLimitDecisions(
                claim,
                snapshot.categories,
                claimDecisions,
              );
              const savedApproved = claim.approvedTotal ?? claim.totalAmount;
              const isPartiallyApproved = savedApproved < claim.totalAmount;

              return (
                <div
                  key={claim.id}
                  className="apple-card overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator/60 bg-canvas/50 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenClaim(claim.id)}
                          className="font-mono text-[14px] font-semibold text-accent hover:underline"
                        >
                          {claim.claimNo}
                        </button>
                        <span className="text-[15px] font-semibold text-label break-words">
                          {claim.title}
                        </span>
                        <OverLimitQueueBadge count={overLimitLines.length} />
                        {isPartiallyApproved && <PartiallyApprovedBadge />}
                      </div>
                      <div className="text-[13px] text-label-secondary mt-0.5 break-words">
                        {emp?.fullName} · {comp?.name} ({comp?.pvPrefix}) · {dept?.name}
                      </div>
                    </div>

                    <div className="flex flex-col items-start sm:items-end gap-1.5 w-full sm:w-auto">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="text-right mr-1">
                          <span className="text-[20px] font-semibold text-label tabular-nums">
                            {formatRM(
                              overLimitLines.length > 0 && claimDecisionValidation.valid
                                ? claimDecisionValidation.approvedTotal
                                : savedApproved,
                            )}
                          </span>
                          {(isPartiallyApproved ||
                            (overLimitLines.length > 0 &&
                              claimDecisionValidation.valid &&
                              claimDecisionValidation.approvedTotal < claim.totalAmount)) && (
                            <div className="text-[12px] text-label-secondary tabular-nums">
                              Claimed {formatRM(claim.totalAmount)}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setRejectTarget(claim)}
                          className="apple-btn-danger"
                        >
                          <XCircle className="h-4 w-4" strokeWidth={1.75} />
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => setReturnTarget(claim)}
                          className="apple-btn-warning"
                        >
                          <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
                          Return
                        </button>
                        <button
                          type="button"
                          disabled={overLimitLines.length > 0 && !claimDecisionValidation.valid}
                          onClick={() => setApproveTarget(claim)}
                          className="apple-btn-primary"
                        >
                          <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
                          Approve to Group CFO
                        </button>
                      </div>
                      {overLimitLines.length > 0 && !claimDecisionValidation.valid && (
                        <div className="text-[13px] font-medium text-warning">
                          {claimDecisionValidation.error}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Lines with side-by-side receipt & GL account editor */}
                  <div className="divide-y divide-separator/60">
                    {claim.lines.map((line, idx) => {
                      const { isOverLimit } = getLineOverLimitInfo(line, snapshot.categories);
                      return (
                        <div
                          key={line.id}
                          className="grid grid-cols-1 lg:grid-cols-12 gap-6 p-5 md:p-6"
                        >
                          <div className="lg:col-span-4">
                            <ReceiptPreview attachments={line.attachments} compact />
                          </div>
                          <div className="lg:col-span-8 space-y-3.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[15px] font-semibold text-label break-words">
                                    Line {idx + 1}: {line.merchant}
                                  </span>
                                  {isOverLimit && (
                                    <span className="inline-flex items-center rounded-full bg-warning-tint px-2.5 py-0.5 text-[12px] font-medium text-warning">
                                      Over limit
                                    </span>
                                  )}
                                </div>
                                <div className="text-[13px] text-label-secondary mt-0.5 break-words">
                                  {line.description}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-[17px] font-semibold text-label tabular-nums">
                                  {formatRM(line.amount)}
                                </div>
                                <div className="text-[12px] text-label-secondary tabular-nums">
                                  SST: {formatRM(line.sstAmount)} · {formatDateDMY(line.receiptDate)}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[13px] text-label-secondary">
                              <span>
                                Receipt: <span className="font-mono text-label">{line.receiptNo || '—'}</span>
                              </span>
                              <span>·</span>
                              <span>Category: {getCategory(line.categoryId)}</span>
                              {line.flags.map((f, fIdx) => (
                                <FlagBadge key={`${f.code}-${fIdx}`} flag={f} />
                              ))}
                            </div>

                            <OverLimitDecisionPanel
                              line={line}
                              categories={snapshot.categories}
                              canAct={true}
                              value={claimDecisions[line.id]}
                              onChange={(val) => setDecisionForLine(claim, line.id, val)}
                            />

                            {line.flags.length > 0 && (
                              <div className="rounded-[12px] bg-warning-tint p-3.5 space-y-1.5">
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

                            {/* Editable GL Account dropdown (logged to audit trail) */}
                            <div className="pt-1">
                              <label className="block text-[13px] font-medium text-label mb-1.5">
                                GL Account ({comp?.pvPrefix}) — changes are logged automatically
                              </label>
                              <select
                                disabled={busy}
                                value={line.glAccountId}
                                onChange={async (e) => {
                                  const nextGl = e.target.value;
                                  setBusy(true);
                                  try {
                                    await db.updateClaimLineGL(claim.id, line.id, nextGl);
                                    await onDataChanged();
                                    setNotice(
                                      `Updated GL account on ${claim.claimNo} (logged to audit trail).`,
                                    );
                                  } catch (err: unknown) {
                                    setNotice(
                                      (err as Error)?.message || 'Unable to update GL account.',
                                    );
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="apple-input max-w-md font-mono disabled:opacity-50"
                              >
                                {compGLs.map((g) => (
                                  <option key={g.id} value={g.id}>
                                    {g.code} — {g.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: PAYMENT QUEUE (GROUPED BY EMPLOYEE + COMPANY) */}
      {tab === 'payment' && (
        <div className="space-y-6">
          {paymentGroups.length === 0 ? (
            <div className="apple-card p-10 text-center flex flex-col items-center justify-center space-y-2">
              <Banknote className="h-12 w-12 text-label-tertiary" strokeWidth={1.5} />
              <div className="type-headline text-label">No approved claims</div>
              <p className="type-callout">
                No approved claims awaiting payment right now.
              </p>
            </div>
          ) : (
            paymentGroups.map((group) => {
              const emp = getUser(group.employeeId);
              const comp = getCompany(group.companyId);
              const groupSelected = group.claims.filter((c) =>
                selectedPayClaimIds.includes(c.id),
              );
              const groupSelectedTotal = groupSelected.reduce(
                (s, c) => s + (c.approvedTotal ?? c.totalAmount),
                0,
              );
              const groupAllTotal = group.claims.reduce(
                (s, c) => s + (c.approvedTotal ?? c.totalAmount),
                0,
              );

              return (
                <div
                  key={group.key}
                  className="apple-card overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator/60 bg-canvas/50 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="text-[17px] font-semibold text-label">
                        {emp?.fullName}
                        {!emp?.limited && emp?.icOrStaffNo ? (
                          <>
                            {' '}
                            <span className="font-mono text-[13px] font-normal text-label-secondary">
                              ({emp.icOrStaffNo})
                            </span>
                          </>
                        ) : null}
                      </div>
                      <div className="text-[13px] text-label-secondary mt-0.5 break-words">
                        {comp?.name}
                        {!emp?.limited && emp?.bankName ? (
                          <>
                            {' '}
                            · Verified Bank: {emp.bankName} (
                            <span className="font-mono">{maskBankAccount(emp.bankAccountNo)}</span>)
                          </>
                        ) : (
                          <> · Bank: —</>
                        )}
                        {emp?.bankDetailsStatus === 'PENDING_VERIFICATION' && (
                          <span className="ml-2 font-medium text-warning">
                            · Bank update pending verification
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() =>
                          openRecordPaymentModal(
                            groupSelected.length > 0 ? groupSelected : group.claims,
                          )
                        }
                        className="apple-btn-primary w-full sm:w-auto"
                      >
                        <Banknote className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                        <span>
                          {groupSelected.length > 0
                            ? `Record Payment (${groupSelected.length} selected · ${formatRM(groupSelectedTotal)})`
                            : `Record Payment for All (${group.claims.length} · ${formatRM(groupAllTotal)})`}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-separator/60">
                    {group.claims.map((c) => {
                      const checked = selectedPayClaimIds.includes(c.id);
                      const approvedAmt = c.approvedTotal ?? c.totalAmount;
                      const isPartial = approvedAmt < c.totalAmount;
                      return (
                        <div
                          key={c.id}
                          className="flex flex-wrap items-start sm:items-center justify-between gap-2 sm:gap-3 px-4 sm:px-5 py-3.5 hover:bg-fill/40 transition-colors"
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <label className="min-h-[44px] min-w-[44px] -ml-1.5 -mt-1.5 flex items-center justify-center shrink-0 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePayClaim(c)}
                                aria-label={`Select claim ${c.claimNo} for payment`}
                                className="h-5 w-5 rounded accent-accent"
                              />
                            </label>
                            <div
                              className="min-w-0 flex-1 pt-0.5 cursor-pointer"
                              onClick={() => togglePayClaim(c)}
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[13px] font-semibold text-label">
                                  {c.claimNo}
                                </span>
                                <span className="text-[14px] font-medium text-label break-words">
                                  {c.title}
                                </span>
                                {isPartial && <PartiallyApprovedBadge />}
                              </div>
                              <div className="text-[12px] text-label-secondary mt-0.5 tabular-nums">
                                Approved {formatDateDMY(c.lastActionAt)} · {c.lines.length} lines
                                {isPartial && ` · Claimed ${formatRM(c.totalAmount)}`}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-4 w-full sm:w-auto pl-11 sm:pl-0">
                            <span className="text-[15px] font-semibold text-label tabular-nums">
                              {formatRM(approvedAmt)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenClaim(c.id)}
                              className="text-[13px] font-medium text-accent hover:underline shrink-0"
                            >
                              View
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: PV REGISTER */}
      {tab === 'pvs' && (
        <>
          {snapshot.paymentVouchers.length === 0 ? (
            <div className="apple-card p-10 text-center flex flex-col items-center justify-center space-y-2">
              <FileCheck2 className="h-12 w-12 text-label-tertiary" strokeWidth={1.5} />
              <div className="type-headline text-label">No Payment Vouchers yet</div>
              <p className="type-callout">
                No Payment Vouchers have been issued yet. Record a payment for an approved claim to issue a voucher.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile PV Register Cards (<768px) */}
              <div className="md:hidden space-y-3">
                {snapshot.paymentVouchers.map((pv) => (
                  <div key={pv.id} className="apple-card p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[13px] font-medium text-label-secondary">
                        {pv.pvNo}
                      </span>
                      <span
                        className={`inline-flex rounded-full px-3 py-1 text-[13px] font-medium ${
                          pv.status === 'ISSUED'
                            ? 'bg-success-tint text-success'
                            : 'bg-danger-tint text-danger'
                        }`}
                      >
                        {pv.status === 'ISSUED' ? 'Issued' : 'Cancelled'}
                      </span>
                    </div>

                    <div className="text-[15px] font-semibold text-label truncate">
                      {getUser(pv.employeeId)?.fullName}{' '}
                      <span className="font-normal text-[13px] text-label-secondary">
                        · {getCompany(pv.companyId)?.name}
                      </span>
                    </div>

                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 text-[12px] text-label-secondary">
                        <div className="font-mono truncate">{pv.claimNos.join(', ')}</div>
                        <div className="tabular-nums mt-0.5">
                          {formatDateDMY(pv.paidDate)} ·{' '}
                          <span className="font-mono">{pv.paymentReference}</span>
                        </div>
                      </div>
                      <div className="text-[19px] leading-[24px] font-semibold text-label tabular-nums shrink-0">
                        {formatRM(pv.totalAmount)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onOpenPV(pv.id)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-info-tint px-4 py-2 text-[13px] font-medium text-accent hover:bg-info-tint/80"
                      >
                        <FileCheck2 className="h-4 w-4" strokeWidth={1.75} />
                        View / PDF
                      </button>
                      {pv.status === 'ISSUED' && (
                        <button
                          type="button"
                          onClick={() => {
                            setCancelPvTarget(pv);
                            setCancelReason('');
                            setCancelError('');
                            setIssueReplacement(true);
                            setRepMethod(pv.paymentMethod);
                            setRepRef(`${pv.paymentReference}-R`);
                          }}
                          className="rounded-full bg-danger-tint px-4 py-2 text-[13px] font-medium text-danger hover:bg-danger-tint/80"
                        >
                          Cancel PV
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop PV Register Table (>=768px) */}
              <div className="hidden md:block apple-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full table-auto text-left text-[14px]">
                    <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                      <tr>
                        <th className="sticky left-0 z-10 bg-surface pl-5 pr-3 py-3.5 font-medium whitespace-nowrap">
                          PV No.
                        </th>
                        <th className="px-3 py-3.5 font-medium">Payee / Company</th>
                        <th className="px-3 py-3.5 font-medium">Claim Ref(s)</th>
                        <th className="px-3 py-3.5 font-medium whitespace-nowrap">Paid Date / Ref</th>
                        <th className="px-3 py-3.5 text-right font-medium whitespace-nowrap">
                          Amount (RM)
                        </th>
                        <th className="px-3 py-3.5 font-medium whitespace-nowrap">Status</th>
                        <th className="sticky right-0 z-10 bg-surface pl-2 pr-5 py-3.5 text-right font-medium whitespace-nowrap w-[88px]">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-separator/60">
                      {snapshot.paymentVouchers.map((pv) => (
                        <tr key={pv.id} className="group h-14 hover:bg-fill/50 transition-colors">
                          <td className="sticky left-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-5 pr-3 py-3 font-mono text-[13px] font-semibold text-label whitespace-nowrap">
                            {pv.pvNo}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-label">
                              {getUser(pv.employeeId)?.fullName}
                            </div>
                            <div className="text-[13px] text-label-secondary">
                              {getCompany(pv.companyId)?.name}
                            </div>
                          </td>
                          <td className="px-3 py-3 min-w-0 font-mono text-[13px] text-label-secondary break-words">
                            {pv.claimNos.join(', ')}
                          </td>
                          <td className="px-3 py-3 text-[13px] text-label-secondary whitespace-nowrap">
                            <div className="tabular-nums">{formatDateDMY(pv.paidDate)}</div>
                            <div className="font-mono text-[12px] text-label-secondary">
                              {pv.paymentReference}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right font-semibold text-label tabular-nums whitespace-nowrap">
                            {formatRM(pv.totalAmount)}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex rounded-full px-3 py-1 text-[13px] font-medium ${
                                pv.status === 'ISSUED'
                                  ? 'bg-success-tint text-success'
                                  : 'bg-danger-tint text-danger'
                              }`}
                            >
                              {pv.status === 'ISSUED' ? 'Issued' : 'Cancelled'}
                            </span>
                          </td>
                          <td className="sticky right-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-2 pr-5 py-3 text-right whitespace-nowrap w-[88px]">
                            <div className="flex flex-col items-end gap-1">
                              <button
                                type="button"
                                onClick={() => onOpenPV(pv.id)}
                                className="inline-flex items-center justify-center rounded-full bg-info-tint px-3 py-1 text-[12px] font-medium text-accent hover:bg-info-tint/80"
                              >
                                View PV
                              </button>
                              {pv.status === 'ISSUED' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancelPvTarget(pv);
                                    setCancelReason('');
                                    setCancelError('');
                                    setIssueReplacement(true);
                                    setRepMethod(pv.paymentMethod);
                                    setRepRef(`${pv.paymentReference}-R`);
                                  }}
                                  className="rounded-full bg-danger-tint px-3 py-1 text-[12px] font-medium text-danger hover:bg-danger-tint/80"
                                >
                                  Cancel
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      )}

      {/* TAB 4: GL ACCOUNTS & CATEGORY MAPPING */}
      {tab === 'gl' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-[14px] font-medium text-label">Company:</label>
            <select
              value={glCompanyId}
              onChange={(e) => setGlCompanyId(e.target.value)}
              className="apple-input sm:!w-80"
            >
              {snapshot.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.pvPrefix})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* GL Accounts CRUD */}
            <div className="lg:col-span-7 apple-card p-5 md:p-6 space-y-4">
              <h2 className="type-headline text-label">
                Chart of GL Accounts — {getCompany(glCompanyId)?.name}
              </h2>

              <div className="flex flex-wrap gap-2.5">
                <input
                  type="text"
                  value={newGlCode}
                  onChange={(e) => setNewGlCode(e.target.value)}
                  placeholder="Code (e.g. 6450)"
                  className="apple-input sm:!w-36 font-mono"
                />
                <input
                  type="text"
                  value={newGlName}
                  onChange={(e) => setNewGlName(e.target.value)}
                  placeholder="Account Name (e.g. Audit Software Fees)"
                  className="apple-input sm:flex-1 sm:min-w-[200px]"
                />
                <button
                  type="button"
                  onClick={handleAddGL}
                  className="apple-btn-primary shrink-0"
                >
                  <Plus className="h-4 w-4" strokeWidth={1.75} />
                  Add GL
                </button>
              </div>

              <div className="divide-y divide-separator/60 border-t border-separator/60 pt-1">
                {companyGLs.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center justify-between gap-3 py-3 text-[14px]"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className="font-mono font-semibold text-label shrink-0">{g.code}</span>
                      <span className={`truncate ${g.active ? 'text-label' : 'text-label-tertiary line-through'}`}>
                        {g.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleGLActive(g)}
                      className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium ${
                        g.active
                          ? 'bg-fill text-label hover:bg-separator/60'
                          : 'bg-success-tint text-success'
                      }`}
                    >
                      {g.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Category -> Default GL Mapping */}
            <div className="lg:col-span-5 apple-card p-5 md:p-6 space-y-4">
              <h2 className="type-headline text-label">
                Category → Default GL Mapping
              </h2>
              <div className="space-y-3.5">
                {snapshot.categories.map((cat) => {
                  const mapped = snapshot.categoryGlMappings.find(
                    (m) => m.companyId === glCompanyId && m.categoryId === cat.id,
                  );
                  return (
                    <div key={cat.id} className="space-y-1.5">
                      <label className="block text-[13px] font-medium text-label">
                        {cat.name}
                      </label>
                      <select
                        disabled={busy}
                        value={mapped?.glAccountId || ''}
                        onChange={async (e) => {
                          const glAccountId = e.target.value;
                          setBusy(true);
                          try {
                            await db.adminSaveCategoryGLMapping({
                              companyId: glCompanyId,
                              categoryId: cat.id,
                              glAccountId,
                            });
                            await onDataChanged();
                            setNotice(`Updated default GL mapping for ${cat.name}.`);
                          } catch (err: unknown) {
                            setNotice(
                              (err as Error)?.message || 'Unable to update default GL mapping.',
                            );
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="apple-input font-mono disabled:opacity-50"
                      >
                        {companyGLs
                          .filter((g) => g.active)
                          .map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.code} — {g.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: BANK DETAIL VERIFICATION */}
      {tab === 'bank' && (
        <div className="space-y-4">
          {pendingBankUsers.length === 0 ? (
            <div className="apple-card p-10 text-center flex flex-col items-center justify-center space-y-2">
              <ShieldCheck className="h-12 w-12 text-label-tertiary" strokeWidth={1.5} />
              <div className="type-headline text-label">No pending bank changes</div>
              <p className="type-callout">
                No pending employee bank detail changes to verify.
              </p>
            </div>
          ) : (
            pendingBankUsers.map((u) => (
              <div
                key={u.id}
                className="apple-card p-5 md:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-3 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ShieldCheck className="h-5 w-5 text-warning shrink-0" strokeWidth={1.75} />
                    <span className="text-[17px] font-semibold text-label">
                      {u.fullName}
                      {!u.limited && u.icOrStaffNo ? (
                        <>
                          {' '}
                          (<span className="font-mono text-[14px]">{u.icOrStaffNo}</span>)
                        </>
                      ) : null}
                    </span>
                    <span className="text-[13px] text-label-secondary">
                      {getCompany(u.companyId)?.name}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                    <div className="rounded-[12px] bg-canvas p-3.5">
                      <div className="type-caption text-label-secondary mb-1">Current Verified</div>
                      {u.limited || !u.bankName ? (
                        <div className="text-label-secondary">—</div>
                      ) : (
                        <>
                          <div className="text-label font-medium">{u.bankName}</div>
                          <div className="text-label-secondary">{u.bankAccountHolder}</div>
                          <div className="font-mono text-label mt-0.5">{u.bankAccountNo}</div>
                        </>
                      )}
                    </div>
                    {u.pendingBankDetails && (
                      <div className="rounded-[12px] bg-warning-tint p-3.5">
                        <div className="type-caption font-semibold text-warning mb-1">
                          Requested ({formatDateTimeDMY(u.pendingBankDetails.requestedAt)})
                        </div>
                        <div className="text-label font-medium">
                          {u.pendingBankDetails.bankName}
                        </div>
                        <div className="text-label-secondary">
                          {u.pendingBankDetails.bankAccountHolder}
                        </div>
                        <div className="font-mono text-label font-semibold mt-0.5">
                          {u.pendingBankDetails.bankAccountNo}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleVerifyBankChange(u, false)}
                    className="apple-btn-danger"
                  >
                    <XCircle className="h-4 w-4" strokeWidth={1.75} />
                    Decline
                  </button>
                  <button
                    type="button"
                    onClick={() => handleVerifyBankChange(u, true)}
                    className="apple-btn-primary"
                  >
                    <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
                    Approve Bank Change
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Finance Check Approve / Return / Reject Modals */}
      <ConfirmModal
        open={Boolean(approveTarget)}
        title={`Approve Finance Check — ${approveTarget?.claimNo || ''}`}
        description={(() => {
          if (!approveTarget) return '';
          const v = validateClaimOverLimitDecisions(
            approveTarget,
            snapshot.categories,
            getDecisionsForClaim(approveTarget),
          );
          const approvedAmt = v.valid
            ? v.approvedTotal
            : (approveTarget.approvedTotal ?? approveTarget.totalAmount);
          return `Confirm all receipts and GL codes for ${approveTarget.claimNo} (Claimed ${formatRM(approveTarget.totalAmount)}, Approved ${formatRM(approvedAmt)}) are verified and ready for Group CFO final approval.`;
        })()}
        confirmLabel="Approve to Group CFO"
        optionalComment
        reasonLabel="Finance check note (optional)"
        onConfirm={async (comment) => {
          if (approveTarget && !busy) {
            setBusy(true);
            try {
              await db.approveClaimStep(
                approveTarget.id,
                comment,
                getDecisionsForClaim(approveTarget),
              );
              setNotice(`Moved ${approveTarget.claimNo} to Group CFO approval queue.`);
              await onDataChanged();
            } catch (err: unknown) {
              setNotice((err as Error)?.message || 'Unable to approve Finance Check.');
            } finally {
              setApproveTarget(null);
              setBusy(false);
            }
          }
        }}
        onClose={() => setApproveTarget(null)}
      />

      <ConfirmModal
        open={Boolean(returnTarget)}
        title={`Return ${returnTarget?.claimNo || ''} to Employee`}
        description="Specify what the employee must correct or attach before resubmitting."
        confirmLabel="Return Claim"
        variant="amber"
        requireReason
        reasonLabel="Correction required"
        onConfirm={async (comment) => {
          if (returnTarget && !busy) {
            setBusy(true);
            try {
              await db.returnClaimStep(returnTarget.id, comment);
              setNotice(`Returned ${returnTarget.claimNo} to employee.`);
              await onDataChanged();
            } catch (err: unknown) {
              setNotice((err as Error)?.message || 'Unable to return claim.');
            } finally {
              setReturnTarget(null);
              setBusy(false);
            }
          }
        }}
        onClose={() => setReturnTarget(null)}
      />

      <ConfirmModal
        open={Boolean(rejectTarget)}
        title={`Reject ${rejectTarget?.claimNo || ''}`}
        description="Rejection is final and closes this claim permanently. Please state a clear reason."
        confirmLabel="Reject Claim"
        variant="danger"
        requireReason
        reasonLabel="Rejection reason"
        onConfirm={async (comment) => {
          if (rejectTarget && !busy) {
            setBusy(true);
            try {
              await db.rejectClaimStep(rejectTarget.id, comment);
              setNotice(`Rejected ${rejectTarget.claimNo}.`);
              await onDataChanged();
            } catch (err: unknown) {
              setNotice((err as Error)?.message || 'Unable to reject claim.');
            } finally {
              setRejectTarget(null);
              setBusy(false);
            }
          }
        }}
        onClose={() => setRejectTarget(null)}
      />

      {/* Record Payment Modal (Bottom Sheet on Phone, Centered Sheet on Desktop) */}
      {payModalOpen && selectedPayClaims.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40 backdrop-blur-sm md:p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-[24px] md:rounded-[24px] bg-surface shadow-2xl pb-safe">
            <div className="md:hidden flex justify-center pt-3">
              <span className="h-1 w-10 rounded-full bg-separator" aria-hidden="true" />
            </div>

            <div className="border-b border-separator/60 px-6 py-4">
              <h3 className="type-headline text-label">
                Record Payment &amp; Issue Payment Voucher
              </h3>
              <p className="text-[13px] text-label-secondary mt-0.5 break-words">
                {getUser(selectedPayClaims[0].employeeId)?.fullName} ·{' '}
                {getCompany(selectedPayClaims[0].companyId)?.name} ·{' '}
                <span className="font-mono">{selectedPayClaims.map((c) => c.claimNo).join(', ')}</span>
              </p>
            </div>

            <div className="p-6 space-y-4">
              <div className="rounded-[12px] bg-canvas px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[14px] font-medium text-label">
                  Total Payment ({selectedPayClaims.length} claim{selectedPayClaims.length > 1 ? 's' : ''})
                </span>
                <span className="text-[20px] font-semibold text-accent tabular-nums">
                  {formatRM(
                    selectedPayClaims.reduce(
                      (s, c) => s + (c.approvedTotal ?? c.totalAmount),
                      0,
                    ),
                  )}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[14px] font-medium text-label mb-1.5">
                    Payment Date *
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="apple-input tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[14px] font-medium text-label mb-1.5">
                    Payment Method *
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="apple-input"
                  >
                    <option value="IBG_DUITNOW">{paymentMethodLabel('IBG_DUITNOW')}</option>
                    <option value="CHEQUE">{paymentMethodLabel('CHEQUE')}</option>
                    <option value="CASH">{paymentMethodLabel('CASH')}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[14px] font-medium text-label mb-1.5">
                  Bank Reference / DuitNow ID / Cheque No. *
                </label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => {
                    setPayRef(e.target.value);
                    setPayError('');
                  }}
                  placeholder="e.g. DUITNOW-20261206-8821 or CHQ-441209"
                  className="apple-input font-mono"
                />
              </div>

              <div>
                <label className="block text-[14px] font-medium text-label mb-1.5">
                  Paying Company Bank Account *
                </label>
                <select
                  value={payingBank}
                  onChange={(e) => setPayingBank(e.target.value)}
                  className="apple-input"
                >
                  {(getCompany(selectedPayClaims[0].companyId)?.bankAccounts || []).map((ba) => (
                    <option key={ba} value={ba}>
                      {ba}
                    </option>
                  ))}
                </select>
              </div>

              {payError && (
                <div className="rounded-[12px] bg-danger-tint px-4 py-3 text-[13px] text-danger">
                  {payError}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-separator/60 bg-canvas/50 px-6 py-4 rounded-b-[24px]">
              <button
                type="button"
                onClick={() => setPayModalOpen(false)}
                className="apple-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmPayment}
                className="apple-btn-primary"
              >
                {busy ? 'Saving...' : 'Confirm Payment & Generate PV'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel PV Modal (Bottom Sheet on Phone, Centered Sheet on Desktop) */}
      {cancelPvTarget && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40 backdrop-blur-sm md:p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-[24px] md:rounded-[24px] bg-surface shadow-2xl pb-safe">
            <div className="md:hidden flex justify-center pt-3">
              <span className="h-1 w-10 rounded-full bg-separator" aria-hidden="true" />
            </div>

            <div className="border-b border-separator/60 px-6 py-4">
              <h3 className="type-headline text-label">
                Cancel Payment Voucher <span className="font-mono">{cancelPvTarget.pvNo}</span>
              </h3>
              <p className="text-[13px] text-label-secondary mt-0.5">
                Cancelled PV numbers are never reused and remain permanently in the register.
              </p>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-[14px] font-medium text-label mb-1.5">
                  Cancellation Reason *
                </label>
                <textarea
                  rows={2}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="e.g. Wrong cheque number recorded / IBG bounced"
                  className="apple-textarea"
                />
              </div>

              <label className="flex items-center gap-2.5 text-[14px] font-medium text-label cursor-pointer">
                <input
                  type="checkbox"
                  checked={issueReplacement}
                  onChange={(e) => setIssueReplacement(e.target.checked)}
                  className="h-4 w-4 rounded accent-accent"
                />
                <span>Issue a new replacement Payment Voucher immediately</span>
              </label>

              {issueReplacement && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-[12px] bg-canvas p-4">
                  <div>
                    <label className="block text-[13px] font-medium text-label mb-1.5">
                      Replacement Method
                    </label>
                    <select
                      value={repMethod}
                      onChange={(e) => setRepMethod(e.target.value as PaymentMethod)}
                      className="apple-input"
                    >
                      <option value="IBG_DUITNOW">IBG / DuitNow</option>
                      <option value="CHEQUE">Cheque</option>
                      <option value="CASH">Cash</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[13px] font-medium text-label mb-1.5">
                      New Payment Reference
                    </label>
                    <input
                      type="text"
                      value={repRef}
                      onChange={(e) => setRepRef(e.target.value)}
                      className="apple-input font-mono"
                    />
                  </div>
                </div>
              )}

              {cancelError && (
                <div className="rounded-[12px] bg-danger-tint px-4 py-3 text-[13px] text-danger">
                  {cancelError}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-separator/60 bg-canvas/50 px-6 py-4 rounded-b-[24px]">
              <button
                type="button"
                onClick={() => setCancelPvTarget(null)}
                className="apple-btn-secondary"
              >
                Close
              </button>
              <button
                type="button"
                disabled={busy || !cancelReason.trim()}
                onClick={handleConfirmCancelPV}
                className="apple-btn-danger"
              >
                {busy ? 'Cancelling...' : 'Confirm Cancel PV'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
