import { useMemo, useState } from 'react';
import { FilePlus2, Search, FileCheck2 } from 'lucide-react';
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
  onOpenClaim,
  onEditClaim,
  onNewClaim,
  onOpenPV,
}: ClaimListViewProps) {
  const [scopeTab, setScopeTab] = useState<'mine' | 'scope' | 'pvs'>(
    mode === 'approvals_queue' ? 'scope' : 'mine',
  );
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ClaimStatus | 'ALL'>('ALL');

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
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900">
            {mode === 'approvals_queue' ? 'Approvals Queue' : 'Claims & Payment Vouchers'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {mode === 'approvals_queue'
              ? 'Claims awaiting your Department HOD or Company Head review.'
              : 'View your claims, download issued Payment Vouchers, and track approval progress.'}
          </p>
        </div>

        {mode !== 'approvals_queue' && (
          <button
            type="button"
            onClick={onNewClaim}
            className="inline-flex items-center gap-2 rounded-md bg-teal-900 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-950 whitespace-nowrap shrink-0"
          >
            <FilePlus2 className="h-4 w-4" />
            New Claim
          </button>
        )}
      </div>

      {/* Tabs (when not approvals_queue) */}
      {mode !== 'approvals_queue' && (
        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 max-w-full overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setScopeTab('mine')}
            className={`shrink-0 rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
              scopeTab === 'mine'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            My Claims ({visibleClaims.filter((c) => c.employeeId === currentUser.id).length})
          </button>
          {visibleClaims.length >
            visibleClaims.filter((c) => c.employeeId === currentUser.id).length && (
            <button
              type="button"
              onClick={() => setScopeTab('scope')}
              className={`shrink-0 rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                scopeTab === 'scope'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="sm:hidden">All Visible ({visibleClaims.length})</span>
              <span className="hidden sm:inline">All Visible Claims ({visibleClaims.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setScopeTab('pvs')}
            className={`shrink-0 rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
              scopeTab === 'pvs'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Payment Vouchers ({visiblePVs.length})
          </button>
        </div>
      )}

      {scopeTab === 'pvs' && mode !== 'approvals_queue' ? (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          {visiblePVs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No Payment Vouchers have been issued in your scope yet.
            </div>
          ) : (
            <>
              {/* Mobile PV Cards (<768px) */}
              <div className="md:hidden divide-y divide-slate-200">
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
                    className="p-4 space-y-2 cursor-pointer active:bg-slate-50"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900">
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
                      {getUserName(pv.employeeId)}{' '}
                      <span className="font-normal text-xs text-slate-500">
                        · {getCompany(pv.companyId)?.name}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 text-xs text-slate-600">
                        <div className="font-mono truncate">{pv.claimNos.join(', ')}</div>
                        <div className="font-mono text-slate-500 tabular-nums mt-0.5">
                          Paid {formatDateDMY(pv.paidDate)}
                        </div>
                      </div>
                      <div className="font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                        {formatRM(pv.totalAmount)}
                      </div>
                    </div>
                    <div className="pt-1 flex justify-end">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800">
                        <FileCheck2 className="h-3.5 w-3.5" />
                        View / PDF
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop PV Table (>=768px) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <tr>
                      <th className="px-5 py-3">PV No.</th>
                      <th className="px-4 py-3">Company</th>
                      <th className="px-4 py-3">Payee</th>
                      <th className="px-4 py-3">Claim Ref(s)</th>
                      <th className="px-4 py-3">Paid Date</th>
                      <th className="px-4 py-3 text-right">Amount (RM)</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Voucher</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visiblePVs.map((pv) => (
                      <tr key={pv.id} className="hover:bg-slate-50">
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {pv.pvNo}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                          {getCompany(pv.companyId)?.name}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                          {getUserName(pv.employeeId)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {pv.claimNos.join(', ')}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {formatDateDMY(pv.paidDate)}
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
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenPV(pv.id)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
                          >
                            <FileCheck2 className="h-3.5 w-3.5" />
                            View / PDF
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          {/* Search & Status Filters */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by claim no., title, employee, or company..."
                className="w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm"
              />
            </div>
            {mode !== 'approvals_queue' && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as ClaimStatus | 'ALL')}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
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

          {/* Claims Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            {filteredClaims.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm text-slate-500">
                  {mode === 'approvals_queue'
                    ? 'Nothing waiting for your approval.'
                    : visibleClaims.length === 0
                      ? 'No claims yet — tap New Claim to start.'
                      : 'No claims match your current filter.'}
                </p>
                {mode !== 'approvals_queue' && (
                  <button
                    type="button"
                    onClick={onNewClaim}
                    className="inline-flex items-center gap-2 rounded-md bg-teal-900 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-950"
                  >
                    <FilePlus2 className="h-4 w-4" />
                    New Claim
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Mobile Claims Card List (<768px) */}
                <div className="md:hidden divide-y divide-slate-200">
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
                        className="p-4 space-y-2 cursor-pointer active:bg-slate-50"
                      >
                        {/* Row 1: claim no + status badge */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-700">
                            {claim.claimNo}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={claim.status} />
                            {isPartiallyApproved && <PartiallyApprovedBadge />}
                          </div>
                        </div>

                        {/* Row 2: claimant + company/dept */}
                        <div className="text-sm font-semibold text-slate-900 truncate">
                          {getUserName(claim.employeeId)}{' '}
                          <span className="font-normal text-xs text-slate-500">
                            · {comp?.pvPrefix} · {getDept(claim.departmentId)}
                          </span>
                        </div>

                        {/* Row 3: title + line count + right-aligned amount */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-sm text-slate-800 truncate">{claim.title}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                              <span>
                                {claim.lines.length} line{claim.lines.length > 1 ? 's' : ''}
                              </span>
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                {formatDateDMY(claim.submittedAt || claim.createdAt)}
                              </span>
                              {isInApprovalStage && (
                                <span
                                  className={`tabular-nums ${
                                    days >= snapshot.settings.escalationDays
                                      ? 'font-semibold text-red-700'
                                      : days >= snapshot.settings.reminderDays
                                        ? 'font-medium text-amber-700'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  · {days}d waiting
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                              {claim.status === 'REJECTED'
                                ? formatRM(claim.totalAmount)
                                : formatRM(approvedAmt)}
                            </div>
                            {isPartiallyApproved && (
                              <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                Claimed {formatRM(claim.totalAmount)}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Full-width warning strip */}
                        {hasWarningStrip && (
                          <div className="w-full rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 flex flex-wrap items-center gap-2 text-xs text-amber-950">
                            {isInApprovalStage && overLimitCount > 0 && (
                              <OverLimitQueueBadge count={overLimitCount} />
                            )}
                            {flagCount > 0 && (
                              <span className="font-medium text-amber-900">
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
                                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                Edit
                              </button>
                            )}
                            {claim.pvId && (
                              <button
                                type="button"
                                onClick={() => onOpenPV(claim.pvId!)}
                                className="rounded border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100"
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
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <tr>
                        <th className="px-5 py-3">Claim No.</th>
                        <th className="px-4 py-3">Employee / Dept</th>
                        <th className="px-4 py-3">Title</th>
                        <th className="px-4 py-3">Date / Waiting</th>
                        <th className="px-4 py-3 text-right">Claimed (RM)</th>
                        <th className="px-4 py-3 text-right">Approved (RM)</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-5 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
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
                        return (
                          <tr
                            key={claim.id}
                            onClick={() => onOpenClaim(claim.id)}
                            className="cursor-pointer hover:bg-slate-50 transition-colors"
                          >
                            <td className="px-5 py-3.5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                              {claim.claimNo}
                            </td>
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              <div className="font-medium text-slate-900">
                                {getUserName(claim.employeeId)}
                              </div>
                              <div className="text-xs text-slate-500">
                                {comp?.pvPrefix} · {getDept(claim.departmentId)}
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="font-medium text-slate-800 max-w-xs truncate">
                                {claim.title}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                                <span>
                                  {claim.lines.length} line{claim.lines.length > 1 ? 's' : ''}
                                </span>
                                {isInApprovalStage && overLimitCount > 0 && (
                                  <OverLimitQueueBadge count={overLimitCount} />
                                )}
                                {flagCount > 0 && (
                                  <span className="font-semibold text-amber-700">
                                    · {flagCount} flag{flagCount > 1 ? 's' : ''}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              <div className="font-mono text-xs text-slate-700 tabular-nums">
                                {formatDateDMY(claim.submittedAt || claim.createdAt)}
                              </div>
                              {isInApprovalStage && (
                                <div
                                  className={`text-xs tabular-nums ${
                                    days >= snapshot.settings.escalationDays
                                      ? 'font-semibold text-red-700'
                                      : days >= snapshot.settings.reminderDays
                                        ? 'font-medium text-amber-700'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {days}d waiting
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                              {formatRM(claim.totalAmount)}
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                              {claim.status === 'REJECTED' ? '—' : formatRM(approvedAmt)}
                            </td>
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <StatusBadge status={claim.status} />
                                {isPartiallyApproved && <PartiallyApprovedBadge />}
                              </div>
                            </td>
                            <td
                              className="px-5 py-3.5 text-right whitespace-nowrap space-x-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {editable && (
                                <button
                                  type="button"
                                  onClick={() => onEditClaim(claim.id)}
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  Edit
                                </button>
                              )}
                              {claim.pvId && (
                                <button
                                  type="button"
                                  onClick={() => onOpenPV(claim.pvId!)}
                                  className="rounded border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-900 hover:bg-teal-100"
                                >
                                  View PV
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenClaim(claim.id)}
                                className="text-xs font-semibold text-teal-800 hover:underline"
                              >
                                {canActOnClaim(currentUser, claim) ? 'Review' : 'Details'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
