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
    <div className="space-y-6 pb-12">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">CFO Office Workspace</h1>
        <p className="mt-1 text-sm text-slate-600">
          Finance verification, GL coding, payment processing, Payment Vouchers, and bank detail verification across all TJ Wang companies.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 max-w-full overflow-x-auto no-scrollbar">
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
            className={`shrink-0 rounded-md px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              tab === t.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="rounded-md border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          {notice}
        </div>
      )}

      {/* TAB 1: FINANCE CHECK QUEUE */}
      {tab === 'check' && (
        <div className="space-y-5">
          {financeCheckQueue.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              Nothing waiting for your approval — no claims are currently waiting for Finance Check.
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
                  className="rounded-lg border border-slate-200 bg-white overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 sm:px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenClaim(claim.id)}
                          className="font-mono text-sm font-bold text-teal-900 hover:underline"
                        >
                          {claim.claimNo}
                        </button>
                        <span className="text-sm font-semibold text-slate-900 break-words">
                          {claim.title}
                        </span>
                        <OverLimitQueueBadge count={overLimitLines.length} />
                        {isPartiallyApproved && <PartiallyApprovedBadge />}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 break-words">
                        {emp?.fullName} · {comp?.name} ({comp?.pvPrefix}) · {dept?.name}
                      </div>
                    </div>

                    <div className="flex flex-col items-start sm:items-end gap-1 w-full sm:w-auto">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="text-right mr-1">
                          <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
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
                            <div className="text-[11px] text-slate-600">
                              Claimed {formatRM(claim.totalAmount)}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setRejectTarget(claim)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => setReturnTarget(claim)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Return
                        </button>
                        <button
                          type="button"
                          disabled={overLimitLines.length > 0 && !claimDecisionValidation.valid}
                          onClick={() => setApproveTarget(claim)}
                          className="inline-flex items-center gap-1.5 rounded-md bg-teal-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-950 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve to Group CFO
                        </button>
                      </div>
                      {overLimitLines.length > 0 && !claimDecisionValidation.valid && (
                        <div className="text-xs font-medium text-amber-900">
                          {claimDecisionValidation.error}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Lines with side-by-side receipt & GL account editor */}
                  <div className="divide-y divide-slate-200">
                    {claim.lines.map((line, idx) => {
                      const { isOverLimit } = getLineOverLimitInfo(line, snapshot.categories);
                      return (
                        <div
                          key={line.id}
                          className={`grid grid-cols-1 lg:grid-cols-12 gap-5 p-5 ${
                            isOverLimit ? 'border-l-4 border-l-amber-500' : ''
                          }`}
                        >
                          <div className="lg:col-span-4">
                            <ReceiptPreview attachments={line.attachments} compact />
                          </div>
                          <div className="lg:col-span-8 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-bold text-slate-900 break-words">
                                  Line {idx + 1}: {line.merchant}
                                </div>
                                <div className="text-xs text-slate-600 mt-0.5 break-words">
                                  {line.description}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                                  {formatRM(line.amount)}
                                </div>
                                <div className="font-mono text-xs text-slate-500">
                                  SST: {formatRM(line.sstAmount)} · {formatDateDMY(line.receiptDate)}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                              <span>Receipt: {line.receiptNo || '—'}</span>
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
                              <div className="rounded border border-amber-200 bg-amber-50 p-2.5 space-y-1">
                                {line.flags.map((f, fIdx) => (
                                  <div
                                    key={`${f.code}-${fIdx}`}
                                    className="flex items-start gap-1.5 text-xs text-amber-950"
                                  >
                                    <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" />
                                    <span>{f.plainText}</span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Editable GL Account dropdown (logged to audit trail) */}
                            <div className="pt-1">
                              <label className="block text-xs font-semibold text-slate-700 mb-1">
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
                                className="w-full max-w-md rounded-md border border-teal-700 bg-white px-3 py-2 text-sm font-mono disabled:opacity-50"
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
        <div className="space-y-5">
          {paymentGroups.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No approved claims awaiting payment right now.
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
                  className="rounded-lg border border-slate-200 bg-white overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 sm:px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="text-base font-bold text-slate-900">
                        {emp?.fullName}{' '}
                        <span className="font-mono text-xs font-normal text-slate-500">
                          ({emp?.icOrStaffNo})
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5 break-words">
                        {comp?.name} · Verified Bank: {emp?.bankName} ({maskBankAccount(emp?.bankAccountNo)})
                        {emp?.bankDetailsStatus === 'PENDING_VERIFICATION' && (
                          <span className="ml-2 font-semibold text-amber-800">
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
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-md bg-teal-900 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-950"
                      >
                        <Banknote className="h-4 w-4 shrink-0" />
                        <span>
                          {groupSelected.length > 0
                            ? `Record Payment (${groupSelected.length} selected · ${formatRM(groupSelectedTotal)})`
                            : `Record Payment for All (${group.claims.length} · ${formatRM(groupAllTotal)})`}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {group.claims.map((c) => {
                      const checked = selectedPayClaimIds.includes(c.id);
                      const approvedAmt = c.approvedTotal ?? c.totalAmount;
                      const isPartial = approvedAmt < c.totalAmount;
                      return (
                        <div
                          key={c.id}
                          className="flex flex-wrap items-start sm:items-center justify-between gap-2 sm:gap-3 px-3 sm:px-5 py-3 hover:bg-slate-50"
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <label className="min-h-[44px] min-w-[44px] -ml-1.5 -mt-1.5 flex items-center justify-center shrink-0 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePayClaim(c)}
                                aria-label={`Select claim ${c.claimNo} for payment`}
                                className="h-5 w-5 rounded border-slate-300 text-teal-800"
                              />
                            </label>
                            <div
                              className="min-w-0 flex-1 pt-0.5 cursor-pointer"
                              onClick={() => togglePayClaim(c)}
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-bold text-slate-900">
                                  {c.claimNo}
                                </span>
                                <span className="text-sm font-medium text-slate-800 break-words">
                                  {c.title}
                                </span>
                                {isPartial && <PartiallyApprovedBadge />}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                Approved {formatDateDMY(c.lastActionAt)} · {c.lines.length} lines
                                {isPartial && ` · Claimed ${formatRM(c.totalAmount)}`}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-4 w-full sm:w-auto pl-11 sm:pl-0">
                            <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                              {formatRM(approvedAmt)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenClaim(c.id)}
                              className="text-xs font-semibold text-teal-800 hover:underline shrink-0"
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
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          {snapshot.paymentVouchers.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No Payment Vouchers have been issued yet. Record a payment for an approved claim to issue a voucher.
            </div>
          ) : (
            <>
              {/* Mobile PV Register Cards (<768px) */}
              <div className="md:hidden divide-y divide-slate-200">
                {snapshot.paymentVouchers.map((pv) => (
                  <div key={pv.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {pv.pvNo}
                      </span>
                      <span
                        className={`inline-flex rounded border px-2 py-0.5 text-xs font-medium ${
                          pv.status === 'ISSUED'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-red-200 bg-red-50 text-red-800'
                        }`}
                      >
                        {pv.status === 'ISSUED' ? 'Issued' : 'Cancelled'}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {getUser(pv.employeeId)?.fullName}{' '}
                      <span className="font-normal text-xs text-slate-500">
                        · {getCompany(pv.companyId)?.name}
                      </span>
                    </div>

                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 text-xs text-slate-600">
                        <div className="font-mono truncate">{pv.claimNos.join(', ')}</div>
                        <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                          {formatDateDMY(pv.paidDate)} · {pv.paymentReference}
                        </div>
                      </div>
                      <div className="font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                        {formatRM(pv.totalAmount)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onOpenPV(pv.id)}
                        className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100"
                      >
                        <FileCheck2 className="h-3.5 w-3.5" />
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
                          className="rounded border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          Cancel PV
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop PV Register Table (>=768px) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <tr>
                      <th className="px-5 py-3">PV No.</th>
                      <th className="px-4 py-3">Company</th>
                      <th className="px-4 py-3">Payee</th>
                      <th className="px-4 py-3">Claim Ref(s)</th>
                      <th className="px-4 py-3">Paid Date / Ref</th>
                      <th className="px-4 py-3 text-right">Total (RM)</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {snapshot.paymentVouchers.map((pv) => (
                      <tr key={pv.id} className="hover:bg-slate-50">
                        <td className="px-5 py-3 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                          {pv.pvNo}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                          {getCompany(pv.companyId)?.name}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                          {getUser(pv.employeeId)?.fullName}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {pv.claimNos.join(', ')}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          <div className="font-mono tabular-nums">{formatDateDMY(pv.paidDate)}</div>
                          <div className="text-[11px] text-slate-500">{pv.paymentReference}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatRM(pv.totalAmount)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex rounded border px-2 py-0.5 text-xs font-medium ${
                              pv.status === 'ISSUED'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-red-200 bg-red-50 text-red-800'
                            }`}
                          >
                            {pv.status === 'ISSUED' ? 'Issued' : 'Cancelled'}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => onOpenPV(pv.id)}
                            className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-900 hover:bg-teal-100"
                          >
                            <FileCheck2 className="h-3.5 w-3.5" />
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
                              className="rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
                            >
                              Cancel PV
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: GL ACCOUNTS & CATEGORY MAPPING */}
      {tab === 'gl' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-sm font-semibold text-slate-800">Company:</label>
            <select
              value={glCompanyId}
              onChange={(e) => setGlCompanyId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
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
            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                Chart of GL Accounts — {getCompany(glCompanyId)?.name}
              </h2>

              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newGlCode}
                  onChange={(e) => setNewGlCode(e.target.value)}
                  placeholder="Code (e.g. 6450)"
                  className="w-full sm:w-32 rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
                <input
                  type="text"
                  value={newGlName}
                  onChange={(e) => setNewGlName(e.target.value)}
                  placeholder="Account Name (e.g. Audit Software Fees)"
                  className="w-full sm:flex-1 sm:min-w-[200px] rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={handleAddGL}
                  className="inline-flex items-center gap-1 rounded-md bg-teal-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-950 shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  Add GL
                </button>
              </div>

              <div className="divide-y divide-slate-100 border-t border-slate-200">
                {companyGLs.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className="font-mono font-semibold text-slate-900 shrink-0">{g.code}</span>
                      <span className={`truncate ${g.active ? 'text-slate-800' : 'text-slate-400 line-through'}`}>
                        {g.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleGLActive(g)}
                      className={`shrink-0 rounded border px-2.5 py-1 text-xs font-medium ${
                        g.active
                          ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          : 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      }`}
                    >
                      {g.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Category -> Default GL Mapping */}
            <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                Category → Default GL Mapping
              </h2>
              <div className="space-y-3">
                {snapshot.categories.map((cat) => {
                  const mapped = snapshot.categoryGlMappings.find(
                    (m) => m.companyId === glCompanyId && m.categoryId === cat.id,
                  );
                  return (
                    <div key={cat.id} className="space-y-1">
                      <label className="block text-xs font-medium text-slate-700">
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
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono disabled:opacity-50"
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
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No pending employee bank detail changes to verify.
            </div>
          ) : (
            pendingBankUsers.map((u) => (
              <div
                key={u.id}
                className="rounded-lg border border-slate-200 bg-white p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ShieldCheck className="h-5 w-5 text-amber-700 shrink-0" />
                    <span className="text-base font-bold text-slate-900">
                      {u.fullName} ({u.icOrStaffNo})
                    </span>
                    <span className="text-xs text-slate-500">
                      {getCompany(u.companyId)?.name}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded border border-slate-200 bg-slate-50 p-3">
                      <div className="font-semibold text-slate-500 mb-1">Current Verified</div>
                      <div className="text-slate-900 font-medium">{u.bankName}</div>
                      <div className="text-slate-700">{u.bankAccountHolder}</div>
                      <div className="font-mono text-slate-800">{u.bankAccountNo}</div>
                    </div>
                    {u.pendingBankDetails && (
                      <div className="rounded border border-amber-300 bg-amber-50 p-3">
                        <div className="font-semibold text-amber-900 mb-1">
                          Requested ({formatDateTimeDMY(u.pendingBankDetails.requestedAt)})
                        </div>
                        <div className="text-slate-900 font-medium">
                          {u.pendingBankDetails.bankName}
                        </div>
                        <div className="text-slate-700">
                          {u.pendingBankDetails.bankAccountHolder}
                        </div>
                        <div className="font-mono text-slate-900 font-semibold">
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
                    className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    <XCircle className="h-4 w-4" />
                    Decline
                  </button>
                  <button
                    type="button"
                    onClick={() => handleVerifyBankChange(u, true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-teal-900 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-950"
                  >
                    <CheckCircle2 className="h-4 w-4" />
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

      {/* Record Payment Modal */}
      {payModalOpen && selectedPayClaims.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-bold text-slate-900">
                Record Payment &amp; Issue Payment Voucher
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 break-words">
                {getUser(selectedPayClaims[0].employeeId)?.fullName} ·{' '}
                {getCompany(selectedPayClaims[0].companyId)?.name} ·{' '}
                {selectedPayClaims.map((c) => c.claimNo).join(', ')}
              </p>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-md bg-slate-50 border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-700">
                  Total Payment ({selectedPayClaims.length} claim{selectedPayClaims.length > 1 ? 's' : ''})
                </span>
                <span className="font-mono text-lg font-bold text-teal-900 tabular-nums">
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
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Payment Date *
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Payment Method *
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="IBG_DUITNOW">{paymentMethodLabel('IBG_DUITNOW')}</option>
                    <option value="CHEQUE">{paymentMethodLabel('CHEQUE')}</option>
                    <option value="CASH">{paymentMethodLabel('CASH')}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Paying Company Bank Account *
                </label>
                <select
                  value={payingBank}
                  onChange={(e) => setPayingBank(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {(getCompany(selectedPayClaims[0].companyId)?.bankAccounts || []).map((ba) => (
                    <option key={ba} value={ba}>
                      {ba}
                    </option>
                  ))}
                </select>
              </div>

              {payError && (
                <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {payError}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-3 rounded-b-lg">
              <button
                type="button"
                onClick={() => setPayModalOpen(false)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmPayment}
                className="rounded-md bg-teal-900 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-950 disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Confirm Payment & Generate PV'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel PV Modal */}
      {cancelPvTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-bold text-slate-900">
                Cancel Payment Voucher {cancelPvTarget.pvNo}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Cancelled PV numbers are never reused and remain permanently in the register.
              </p>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Cancellation Reason *
                </label>
                <textarea
                  rows={2}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="e.g. Wrong cheque number recorded / IBG bounced"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <label className="flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={issueReplacement}
                  onChange={(e) => setIssueReplacement(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-800"
                />
                <span>Issue a new replacement Payment Voucher immediately</span>
              </label>

              {issueReplacement && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Replacement Method
                    </label>
                    <select
                      value={repMethod}
                      onChange={(e) => setRepMethod(e.target.value as PaymentMethod)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="IBG_DUITNOW">IBG / DuitNow</option>
                      <option value="CHEQUE">Cheque</option>
                      <option value="CASH">Cash</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      New Payment Reference
                    </label>
                    <input
                      type="text"
                      value={repRef}
                      onChange={(e) => setRepRef(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                </div>
              )}

              {cancelError && (
                <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {cancelError}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-3 rounded-b-lg">
              <button
                type="button"
                onClick={() => setCancelPvTarget(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
              >
                Close
              </button>
              <button
                type="button"
                disabled={busy || !cancelReason.trim()}
                onClick={handleConfirmCancelPV}
                className="rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-40"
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
