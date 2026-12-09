import { useEffect, useMemo, useState } from 'react';
import { FilePlus2, Search, FileCheck2, FileText } from 'lucide-react';
import type { Claim, ClaimStatus, PortalDatabase, User } from '../types';
import { formatDateDMY, formatRM, daysWaitingSince } from '../domain/formatters';
import { canActOnClaim, canEditClaim, filterVisiblePVs } from '../domain/permissions';
import { getOverLimitLines } from '../domain/approvedAmounts';
import {
  OverLimitQueueBadge,
  PartiallyApprovedBadge,
  StatusBadge,
} from './StatusBadge';

interface ClaimListViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  visibleClaims: Claim[];
  mode: 'all_visible' | 'approvals_queue';
  initialFilterKey?: number;
  initialScopeTab?: 'mine' | 'scope' | 'pvs';
  initialSearch?: string;
  onOpenClaim: (claimId: string) => void;
  onEditClaim: (claimId: string) => void;
  onNewClaim: () => void;
  onOpenPV: (pvId: string) => void;
}

export function ClaimListView({
  currentUser,
  snapshot,
  visibleClaims,
  mode,
  initialFilterKey,
  initialScopeTab,
  initialSearch,
  onOpenClaim,
  onEditClaim,
  onNewClaim,
  onOpenPV,
}: ClaimListViewProps) {
  const [scopeTab, setScopeTab] = useState<'mine' | 'scope' | 'pvs'>(
    mode === 'approvals_queue' ? 'scope' : initialScopeTab ?? 'mine',
  );
  const [search, setSearch] = useState(initialSearch ?? '');
  const [statusFilter, setStatusFilter] = useState<ClaimStatus | 'ALL'>('ALL');

  useEffect(() => {
    if (initialFilterKey === undefined) return;
    if (mode !== 'approvals_queue' && initialScopeTab) {
      setScopeTab(initialScopeTab);
    }
    if (initialSearch !== undefined) {
      setSearch(initialSearch);
    }
    setStatusFilter('ALL');
  }, [initialFilterKey, initialScopeTab, initialSearch, mode]);

  const visiblePVs = useMemo(
    () => filterVisiblePVs(currentUser, snapshot.paymentVouchers),
    [currentUser, snapshot.paymentVouchers],
  );

  const getUserName = (id: string) =>
    snapshot.users.find((u) => u.id === id)?.fullName || 'Unknown';
  const getCompany = (id: string) => snapshot.companies.find((c) => c.id === id);
  const getDept = (id: string) => snapshot.departments.find((d) => d.id === id)?.name || '';

  const filteredClaims = useMemo(() => {
    let list = visibleClaims;
    if (mode === 'approvals_queue') {
      list = visibleClaims.filter(
        (c) =>
          canActOnClaim(currentUser, c) &&
          (c.status === 'PENDING_HOD' || c.status === 'PENDING_COMPANY_HEAD'),
      );
    } else if (scopeTab === 'mine') {
      list = visibleClaims.filter((c) => c.employeeId === currentUser.id);
    }

    if (statusFilter !== 'ALL') {
      list = list.filter((c) => c.status === statusFilter);
    }

    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((c) => {
        const emp = getUserName(c.employeeId).toLowerCase();
        const comp = (getCompany(c.companyId)?.name || '').toLowerCase();
        return (
          c.claimNo.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          emp.includes(q) ||
          comp.includes(q)
        );
      });
    }
    return list;
  }, [visibleClaims, mode, scopeTab, statusFilter, search, currentUser, snapshot]);

  return (
    <div className="space-y-6 md:space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="type-large-title text-label">
            {mode === 'approvals_queue' ? 'Approvals Queue' : 'Claims & Payment Vouchers'}
          </h1>
          <p className="mt-1.5 type-callout">
            {mode === 'approvals_queue'
              ? 'Claims awaiting your Department HOD or Company Head review.'
              : 'View your claims, download issued Payment Vouchers, and track approval progress.'}
          </p>
        </div>

        {mode !== 'approvals_queue' && (
          <button
            type="button"
            onClick={onNewClaim}
            className="apple-btn-primary whitespace-nowrap shrink-0"
          >
            <FilePlus2 className="h-4 w-4" strokeWidth={1.75} />
            New Claim
          </button>
        )}
      </div>

      {/* Tabs (when not approvals_queue) */}
      {mode !== 'approvals_queue' && (
        <div className="flex items-center gap-1 rounded-[12px] bg-fill p-1 max-w-full overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setScopeTab('mine')}
            className={`shrink-0 rounded-[8px] px-4 py-2 text-[14px] transition-colors whitespace-nowrap ${
              scopeTab === 'mine'
                ? 'bg-surface text-label font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-label-secondary hover:text-label'
            }`}
          >
            My Claims ({visibleClaims.filter((c) => c.employeeId === currentUser.id).length})
          </button>
          {visibleClaims.length >
            visibleClaims.filter((c) => c.employeeId === currentUser.id).length && (
            <button
              type="button"
              onClick={() => setScopeTab('scope')}
              className={`shrink-0 rounded-[8px] px-4 py-2 text-[14px] transition-colors whitespace-nowrap ${
                scopeTab === 'scope'
                  ? 'bg-surface text-label font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-label-secondary hover:text-label'
              }`}
            >
              <span className="sm:hidden">All Visible ({visibleClaims.length})</span>
              <span className="hidden sm:inline">All Visible Claims ({visibleClaims.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setScopeTab('pvs')}
            className={`shrink-0 rounded-[8px] px-4 py-2 text-[14px] transition-colors whitespace-nowrap ${
              scopeTab === 'pvs'
                ? 'bg-surface text-label font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-label-secondary hover:text-label'
            }`}
          >
            Payment Vouchers ({visiblePVs.length})
          </button>
        </div>
      )}

      {scopeTab === 'pvs' && mode !== 'approvals_queue' ? (
        <>
          {visiblePVs.length === 0 ? (
            <div className="apple-card p-10 text-center flex flex-col items-center justify-center space-y-2">
              <FileCheck2 className="h-12 w-12 text-label-tertiary" strokeWidth={1.5} />
              <div className="type-headline text-label">No Payment Vouchers yet</div>
              <p className="type-callout">
                No Payment Vouchers have been issued in your scope yet.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile PV Cards (<768px) */}
              <div className="md:hidden space-y-3">
                {visiblePVs.map((pv) => (
                  <div
                    key={pv.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenPV(pv.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenPV(pv.id);
                      }
                    }}
                    className="apple-card p-4 space-y-2.5 cursor-pointer active:scale-[0.99] transition-transform duration-150"
                  >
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
                      {getUserName(pv.employeeId)}{' '}
                      <span className="font-normal text-[13px] text-label-secondary">
                        · {getCompany(pv.companyId)?.name}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 text-[12px] text-label-secondary">
                        <div className="font-mono truncate">{pv.claimNos.join(', ')}</div>
                        <div className="tabular-nums mt-0.5">
                          Paid {formatDateDMY(pv.paidDate)}
                        </div>
                      </div>
                      <div className="text-[19px] leading-[24px] font-semibold text-label tabular-nums shrink-0">
                        {formatRM(pv.totalAmount)}
                      </div>
                    </div>
                    <div className="pt-1 flex justify-end">
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-accent">
                        <FileCheck2 className="h-4 w-4" strokeWidth={1.75} />
                        View / PDF
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop PV Table (>=768px) */}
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
                        <th className="px-3 py-3.5 text-right font-medium whitespace-nowrap">
                          Amount (RM)
                        </th>
                        <th className="px-3 py-3.5 font-medium whitespace-nowrap">Status</th>
                        <th className="sticky right-0 z-10 bg-surface pl-2 pr-5 py-3.5 text-right font-medium whitespace-nowrap w-[88px]">
                          Voucher
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-separator/60">
                      {visiblePVs.map((pv) => (
                        <tr key={pv.id} className="group h-14 hover:bg-fill/50 transition-colors">
                          <td className="sticky left-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-5 pr-3 py-3 font-mono text-[13px] font-medium text-label whitespace-nowrap">
                            {pv.pvNo}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-label">
                              {getUserName(pv.employeeId)}
                            </div>
                            <div className="text-[13px] text-label-secondary">
                              {getCompany(pv.companyId)?.name}
                            </div>
                          </td>
                          <td className="px-3 py-3 min-w-0">
                            <div className="font-mono text-[13px] text-label break-words">
                              {pv.claimNos.join(', ')}
                            </div>
                            <div className="text-[13px] text-label-secondary tabular-nums">
                              Paid {formatDateDMY(pv.paidDate)}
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
                            <button
                              type="button"
                              onClick={() => onOpenPV(pv.id)}
                              className="inline-flex items-center justify-center rounded-full bg-info-tint px-3 py-1.5 text-[12px] font-medium text-accent hover:bg-info-tint/80 transition-colors"
                            >
                              View PV
                            </button>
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
      ) : (
        <div className="space-y-4">
          {/* Search & Status Filters */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-label-tertiary" strokeWidth={1.75} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by claim no., title, employee, or company..."
                className="apple-input !pl-10"
              />
            </div>
            {mode !== 'approvals_queue' && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as ClaimStatus | 'ALL')}
                className="apple-input sm:!w-56"
              >
                <option value="ALL">All Statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="PENDING_HOD">Pending HOD</option>
                <option value="PENDING_COMPANY_HEAD">Pending Company Head</option>
                <option value="FINANCE_CHECK">Finance Check</option>
                <option value="PENDING_CFO">Pending Group CFO</option>
                <option value="APPROVED">Approved</option>
                <option value="PAID">Paid</option>
                <option value="RETURNED">Returned</option>
                <option value="REJECTED">Rejected</option>
                <option value="WITHDRAWN">Withdrawn</option>
              </select>
            )}
          </div>

          {filteredClaims.length === 0 ? (
            <div className="apple-card p-10 text-center flex flex-col items-center justify-center space-y-3">
              <FileText className="h-12 w-12 text-label-tertiary" strokeWidth={1.5} />
              <div className="space-y-1">
                <div className="type-headline text-label">
                  {mode === 'approvals_queue'
                    ? 'All caught up'
                    : visibleClaims.length === 0
                      ? 'No claims yet'
                      : 'No matching claims'}
                </div>
                <p className="type-callout">
                  {mode === 'approvals_queue'
                    ? 'Nothing waiting for your approval.'
                    : visibleClaims.length === 0
                      ? 'No claims yet — tap New Claim to start.'
                      : 'No claims match your current filter.'}
                </p>
              </div>
              {mode !== 'approvals_queue' && (
                <button
                  type="button"
                  onClick={onNewClaim}
                  className="apple-btn-primary mt-1"
                >
                  <FilePlus2 className="h-4 w-4" strokeWidth={1.75} />
                  New Claim
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Mobile Claims Card List (<768px) */}
              <div className="md:hidden space-y-3">
                {filteredClaims.map((claim) => {
                  const comp = getCompany(claim.companyId);
                  const flagCount = claim.lines.reduce((s, l) => s + l.flags.length, 0);
                  const overLimitCount = getOverLimitLines(claim, snapshot.categories).length;
                  const isInApprovalStage = [
                    'PENDING_HOD',
                    'PENDING_COMPANY_HEAD',
                    'FINANCE_CHECK',
                    'PENDING_CFO',
                  ].includes(claim.status);
                  const approvedAmt = claim.approvedTotal ?? claim.totalAmount;
                  const isPartiallyApproved =
                    approvedAmt < claim.totalAmount && claim.status !== 'REJECTED';
                  const days = daysWaitingSince(claim.lastActionAt);
                  const editable = canEditClaim(currentUser, claim);
                  const hasWarningStrip =
                    (isInApprovalStage && overLimitCount > 0) || flagCount > 0;

                  return (
                    <div
                      key={claim.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onOpenClaim(claim.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenClaim(claim.id);
                        }
                      }}
                      className="apple-card p-4 space-y-2.5 cursor-pointer active:scale-[0.99] transition-transform duration-150"
                    >
                      {/* Row 1: claim no + status badge */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[13px] font-medium text-label-secondary">
                          {claim.claimNo}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={claim.status} />
                          {isPartiallyApproved && <PartiallyApprovedBadge />}
                        </div>
                      </div>

                      {/* Row 2: claimant + company/dept */}
                      <div className="text-[15px] font-semibold text-label truncate">
                        {getUserName(claim.employeeId)}{' '}
                        <span className="font-normal text-[13px] text-label-secondary">
                          · {comp?.pvPrefix} · {getDept(claim.departmentId)}
                        </span>
                      </div>

                      {/* Row 3: title + line count + right-aligned amount */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-[14px] text-label truncate">{claim.title}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-label-secondary tabular-nums">
                            <span>
                              {claim.lines.length} line{claim.lines.length > 1 ? 's' : ''}
                            </span>
                            <span>·</span>
                            <span>
                              {formatDateDMY(claim.submittedAt || claim.createdAt)}
                            </span>
                            {isInApprovalStage && (
                              <span
                                className={`tabular-nums ${
                                  days >= snapshot.settings.escalationDays
                                    ? 'font-semibold text-danger'
                                    : days >= snapshot.settings.reminderDays
                                      ? 'font-medium text-warning'
                                      : 'text-label-secondary'
                                }`}
                              >
                                · {days}d waiting
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-[19px] leading-[24px] font-semibold text-label tabular-nums">
                            {claim.status === 'REJECTED'
                              ? formatRM(claim.totalAmount)
                              : formatRM(approvedAmt)}
                          </div>
                          {isPartiallyApproved && (
                            <div className="text-[12px] text-label-secondary tabular-nums">
                              Claimed {formatRM(claim.totalAmount)}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Full-width warning strip */}
                      {hasWarningStrip && (
                        <div className="w-full rounded-[12px] bg-warning-tint px-3 py-2 flex flex-wrap items-center gap-2 text-[12px] text-warning">
                          {isInApprovalStage && overLimitCount > 0 && (
                            <OverLimitQueueBadge count={overLimitCount} />
                          )}
                          {flagCount > 0 && (
                            <span className="font-medium text-warning">
                              {flagCount} flag{flagCount > 1 ? 's' : ''}
                            </span>
                          )}
                        </div>
                      )}

                      {(editable || claim.pvId) && (
                        <div
                          className="flex flex-wrap items-center justify-end gap-2 pt-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {editable && (
                            <button
                              type="button"
                              onClick={() => onEditClaim(claim.id)}
                              className="rounded-full bg-fill px-4 py-2 text-[13px] font-medium text-label hover:bg-separator/60"
                            >
                              Edit
                            </button>
                          )}
                          {claim.pvId && (
                            <button
                              type="button"
                              onClick={() => onOpenPV(claim.pvId!)}
                              className="rounded-full bg-info-tint px-4 py-2 text-[13px] font-medium text-accent hover:bg-info-tint/80"
                            >
                              View PV
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Claims Table (>=768px) */}
              <div className="hidden md:block apple-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full table-auto text-left text-[14px]">
                    <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                      <tr>
                        <th className="sticky left-0 z-10 bg-surface pl-5 pr-3 py-3.5 font-medium whitespace-nowrap">
                          Claim No.
                        </th>
                        <th className="px-3 py-3.5 font-medium">Employee / Dept</th>
                        <th className="px-3 py-3.5 font-medium">Title</th>
                        <th className="px-3 py-3.5 text-right font-medium whitespace-nowrap">
                          Amount (RM)
                        </th>
                        <th className="px-3 py-3.5 font-medium whitespace-nowrap">Status</th>
                        <th className="sticky right-0 z-10 bg-surface pl-2 pr-5 py-3.5 text-right font-medium whitespace-nowrap w-[88px]">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-separator/60">
                      {filteredClaims.map((claim) => {
                        const comp = getCompany(claim.companyId);
                        const flagCount = claim.lines.reduce((s, l) => s + l.flags.length, 0);
                        const overLimitCount = getOverLimitLines(claim, snapshot.categories).length;
                        const isInApprovalStage = [
                          'PENDING_HOD',
                          'PENDING_COMPANY_HEAD',
                          'FINANCE_CHECK',
                          'PENDING_CFO',
                        ].includes(claim.status);
                        const approvedAmt = claim.approvedTotal ?? claim.totalAmount;
                        const hasApprovedDifference =
                          approvedAmt !== claim.totalAmount && claim.status !== 'REJECTED';
                        const isPartiallyApproved =
                          approvedAmt < claim.totalAmount && claim.status !== 'REJECTED';
                        const days = daysWaitingSince(claim.lastActionAt);
                        const editable = canEditClaim(currentUser, claim);
                        const canAct = canActOnClaim(currentUser, claim);
                        return (
                          <tr
                            key={claim.id}
                            onClick={() => onOpenClaim(claim.id)}
                            className="group h-14 cursor-pointer hover:bg-fill/50 transition-colors"
                          >
                            <td className="sticky left-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-5 pr-3 py-3 font-mono text-[13px] font-medium text-label whitespace-nowrap">
                              {claim.claimNo}
                            </td>
                            <td className="px-3 py-3">
                              <div className="font-medium text-label">
                                {getUserName(claim.employeeId)}
                              </div>
                              <div className="text-[13px] text-label-secondary">
                                {comp?.pvPrefix} · {getDept(claim.departmentId)}
                              </div>
                            </td>
                            <td className="px-3 py-3 min-w-0">
                              <div className="font-medium text-label break-words">
                                {claim.title}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-label-secondary tabular-nums">
                                <span>
                                  {claim.lines.length} line{claim.lines.length > 1 ? 's' : ''}
                                </span>
                                <span>·</span>
                                <span>{formatDateDMY(claim.submittedAt || claim.createdAt)}</span>
                                {isInApprovalStage && (
                                  <>
                                    <span>·</span>
                                    <span
                                      className={
                                        days >= snapshot.settings.escalationDays
                                          ? 'font-semibold text-danger'
                                          : days >= snapshot.settings.reminderDays
                                            ? 'font-medium text-warning'
                                            : 'text-label-secondary'
                                      }
                                    >
                                      {days}d waiting
                                    </span>
                                  </>
                                )}
                                {isInApprovalStage && overLimitCount > 0 && (
                                  <OverLimitQueueBadge count={overLimitCount} />
                                )}
                                {flagCount > 0 && (
                                  <span className="font-medium text-warning">
                                    · {flagCount} flag{flagCount > 1 ? 's' : ''}
                                  </span>
                                )}
                              </div>
                              {(editable || claim.pvId) && (
                                <div
                                  className="mt-1.5 flex flex-wrap items-center gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {editable && (
                                    <button
                                      type="button"
                                      onClick={() => onEditClaim(claim.id)}
                                      className="rounded-full bg-fill px-3 py-1 text-[12px] font-medium text-label hover:bg-separator/60"
                                    >
                                      Edit
                                    </button>
                                  )}
                                  {claim.pvId && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenPV(claim.pvId!)}
                                      className="rounded-full bg-info-tint px-3 py-1 text-[12px] font-medium text-accent hover:bg-info-tint/80"
                                    >
                                      View PV
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-label">
                                {formatRM(claim.totalAmount)}
                              </div>
                              {hasApprovedDifference && (
                                <div className="text-[13px] font-normal text-label-secondary">
                                  Approved {formatRM(approvedAmt)}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <StatusBadge status={claim.status} />
                                {isPartiallyApproved && <PartiallyApprovedBadge />}
                              </div>
                            </td>
                            <td
                              className="sticky right-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-2 pr-5 py-3 text-right whitespace-nowrap w-[88px]"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => onOpenClaim(claim.id)}
                                className={`inline-flex items-center justify-center rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                                  canAct
                                    ? 'bg-accent text-white hover:bg-accent-hover'
                                    : 'bg-fill text-accent hover:bg-separator/60'
                                }`}
                              >
                                {canAct ? 'Review' : 'Details'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
