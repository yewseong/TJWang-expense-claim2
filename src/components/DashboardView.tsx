import { ArrowRight, AlertTriangle, FilePlus2 } from 'lucide-react';
import type { Claim, PortalDatabase, User } from '../types';
import { formatDateDMY, formatRM } from '../domain/formatters';
import {
  canAccessAdmin,
  canAccessGroupCfoQueue,
  canActOnClaim,
  hasRole,
} from '../domain/permissions';
import {
  OverLimitQueueBadge,
  PartiallyApprovedBadge,
  StatusBadge,
} from './StatusBadge';
import { getOverLimitLines } from '../domain/approvedAmounts';
import type { NavSection } from './AppShell';

interface DashboardViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  visibleClaims: Claim[];
  onNavigate: (section: NavSection) => void;
  onOpenClaim: (claimId: string) => void;
  onEditClaim: (claimId: string) => void;
}

export function DashboardView({
  currentUser,
  snapshot,
  visibleClaims,
  onNavigate,
  onOpenClaim,
  onEditClaim,
}: DashboardViewProps) {
  const myClaims = snapshot.claims.filter((c) => c.employeeId === currentUser.id);
  const myReturned = myClaims.filter((c) => c.status === 'RETURNED');
  const myDrafts = myClaims.filter((c) => c.status === 'DRAFT');
  const myInProgress = myClaims.filter((c) =>
    ['PENDING_HOD', 'PENDING_COMPANY_HEAD', 'FINANCE_CHECK', 'PENDING_CFO', 'APPROVED'].includes(
      c.status,
    ),
  );
  const myPaidTotal = myClaims
    .filter((c) => c.status === 'PAID')
    .reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0);

  const hodOrHeadWaiting = visibleClaims.filter(
    (c) =>
      canActOnClaim(currentUser, c) &&
      (c.status === 'PENDING_HOD' || c.status === 'PENDING_COMPANY_HEAD'),
  );
  const financeCheckWaiting = hasRole(currentUser, 'CFO_OFFICE')
    ? snapshot.claims.filter((c) => c.status === 'FINANCE_CHECK' && canActOnClaim(currentUser, c))
    : [];
  const approvedUnpaid = hasRole(currentUser, 'CFO_OFFICE')
    ? snapshot.claims.filter((c) => c.status === 'APPROVED')
    : [];
  const bankChangesPending = hasRole(currentUser, 'CFO_OFFICE')
    ? snapshot.users.filter((u) => u.bankDetailsStatus === 'PENDING_VERIFICATION')
    : [];
  const cfoWaiting = canAccessGroupCfoQueue(currentUser, snapshot.claims)
    ? snapshot.claims.filter((c) => c.status === 'PENDING_CFO' && canActOnClaim(currentUser, c))
    : [];
  const pendingSignups = canAccessAdmin(currentUser)
    ? snapshot.users.filter((u) => u.status === 'PENDING_APPROVAL')
    : [];

  const getUserName = (id: string) =>
    snapshot.users.find((u) => u.id === id)?.fullName || 'Unknown';
  const getCompanyPrefix = (id: string) =>
    snapshot.companies.find((c) => c.id === id)?.pvPrefix || '';

  const dept = snapshot.departments.find((d) => d.id === currentUser.departmentId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900">
            Welcome, {currentUser.fullName}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {dept?.name || 'Staff'} · Staff No. {currentUser.icOrStaffNo} · Approval threshold:{' '}
            <span className="font-mono font-medium text-slate-800">
              {formatRM(snapshot.settings.approvalThreshold)}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('new_claim')}
          className="inline-flex items-center gap-2 rounded-md bg-teal-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-950 shrink-0"
        >
          <FilePlus2 className="h-4 w-4" />
          Submit New Expense Claim
        </button>
      </div>

      {/* Returned claims callout if any */}
      {myReturned.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-amber-950">
                You have {myReturned.length} returned claim{myReturned.length > 1 ? 's' : ''} needing correction
              </div>
              <div className="text-xs text-amber-900 mt-0.5 break-words">
                {myReturned.map((c) => `${c.claimNo} (${c.title})`).join(', ')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onEditClaim(myReturned[0].id)}
            className="rounded-md bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-800 whitespace-nowrap"
          >
            Fix &amp; Resubmit
          </button>
        </div>
      )}

      {/* Pending bank details banner */}
      {currentUser.bankDetailsStatus === 'PENDING_VERIFICATION' && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-5 py-3.5 text-sm text-sky-900">
          Your updated bank details are awaiting CFO Office verification. Reimbursements will use your verified account until approved.
        </div>
      )}

      {/* Role-Based Action Queues */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {canAccessGroupCfoQueue(currentUser, snapshot.claims) && (
          <button
            type="button"
            onClick={() => onNavigate('group_cfo')}
            className="rounded-lg border border-indigo-200 bg-white p-5 text-left hover:border-indigo-400 transition-colors"
          >
            <div className="text-xs font-medium text-indigo-700">Waiting for Group CFO</div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                {cfoWaiting.length}
              </span>
              <span className="font-mono text-sm font-semibold text-indigo-900 tabular-nums">
                {formatRM(cfoWaiting.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0))}
              </span>
            </div>
            <div className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-indigo-800">
              Open CFO Approval Queue <ArrowRight className="h-3.5 w-3.5" />
            </div>
          </button>
        )}

        {(hasRole(currentUser, 'HOD') || hasRole(currentUser, 'COMPANY_HEAD')) && (
          <button
            type="button"
            onClick={() => onNavigate('approvals')}
            className="rounded-lg border border-amber-200 bg-white p-5 text-left hover:border-amber-400 transition-colors"
          >
            <div className="text-xs font-medium text-amber-800">
              {hasRole(currentUser, 'COMPANY_HEAD')
                ? 'Company Head Approvals'
                : 'Department HOD Approvals'}
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                {hodOrHeadWaiting.length}
              </span>
              <span className="font-mono text-sm font-semibold text-slate-700 tabular-nums">
                {formatRM(hodOrHeadWaiting.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0))}
              </span>
            </div>
            <div className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-teal-800">
              Review pending claims <ArrowRight className="h-3.5 w-3.5" />
            </div>
          </button>
        )}

        {hasRole(currentUser, 'CFO_OFFICE') && (
          <>
            <button
              type="button"
              onClick={() => onNavigate('finance_office')}
              className="rounded-lg border border-teal-200 bg-white p-5 text-left hover:border-teal-500 transition-colors"
            >
              <div className="text-xs font-medium text-teal-800">Finance Check Queue</div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                  {financeCheckWaiting.length}
                </span>
                <span className="font-mono text-sm font-semibold text-slate-700 tabular-nums">
                  {formatRM(financeCheckWaiting.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0))}
                </span>
              </div>
              <div className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-teal-800">
                Verify receipts &amp; GL <ArrowRight className="h-3.5 w-3.5" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('finance_office')}
              className="rounded-lg border border-emerald-200 bg-white p-5 text-left hover:border-emerald-400 transition-colors"
            >
              <div className="text-xs font-medium text-emerald-800">
                Approved — Ready to Pay
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                  {approvedUnpaid.length}
                </span>
                <span className="font-mono text-sm font-semibold text-emerald-900 tabular-nums">
                  {formatRM(approvedUnpaid.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0))}
                </span>
              </div>
              <div className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                Record payment &amp; issue PV ({bankChangesPending.length} bank req)
                <ArrowRight className="h-3.5 w-3.5" />
              </div>
            </button>
          </>
        )}

        {canAccessAdmin(currentUser) && (
          <button
            type="button"
            onClick={() => onNavigate('admin')}
            className="rounded-lg border border-slate-200 bg-white p-5 text-left hover:border-teal-700 transition-colors"
          >
            <div className="text-xs font-medium text-slate-600">Pending Staff Sign-Ups</div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                {pendingSignups.length}
              </span>
              <span className="text-xs text-slate-500">Admin Console</span>
            </div>
            <div className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-teal-800">
              Approve accounts &amp; settings <ArrowRight className="h-3.5 w-3.5" />
            </div>
          </button>
        )}

        {/* Personal Claims Metrics */}
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">My Active Claims</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
              {myInProgress.length}
            </span>
            <span className="text-xs text-slate-500">
              {myDrafts.length} draft · {myReturned.length} returned
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('my_claims')}
            className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
          >
            View my claims <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">My Reimbursed (YTD)</div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {formatRM(myPaidTotal)}
          </div>
          <div className="mt-3 text-xs text-slate-500">
            {myClaims.filter((c) => c.status === 'PAID').length} paid claim(s)
          </div>
        </div>
      </div>

      {/* Recent Visible Claims Table */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900 min-w-0">
            Recent Claims in Your Scope ({visibleClaims.length})
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('my_claims')}
            className="text-xs font-semibold text-teal-800 hover:underline shrink-0"
          >
            View all
          </button>
        </div>

        {visibleClaims.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="text-sm text-slate-500">
              No claims yet — tap New Claim to start.
            </div>
            <button
              type="button"
              onClick={() => onNavigate('new_claim')}
              className="inline-flex items-center gap-2 rounded-md bg-teal-900 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-950"
            >
              <FilePlus2 className="h-4 w-4" />
              New Claim
            </button>
          </div>
        ) : (
          <>
            {/* Mobile Card List (<768px) */}
            <div className="md:hidden divide-y divide-slate-200">
              {visibleClaims.slice(0, 8).map((c) => {
                const flagCount = c.lines.reduce((s, l) => s + l.flags.length, 0);
                const overLimitCount = getOverLimitLines(c, snapshot.categories).length;
                const isInApprovalStage = [
                  'PENDING_HOD',
                  'PENDING_COMPANY_HEAD',
                  'FINANCE_CHECK',
                  'PENDING_CFO',
                ].includes(c.status);
                const isPartiallyApproved =
                  (c.approvedTotal ?? c.totalAmount) < c.totalAmount && c.status !== 'REJECTED';
                const deptName = snapshot.departments.find((d) => d.id === c.departmentId)?.name || '';
                const hasWarningStrip =
                  (isInApprovalStage && overLimitCount > 0) || flagCount > 0;

                return (
                  <div
                    key={c.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenClaim(c.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenClaim(c.id);
                      }
                    }}
                    className="p-4 space-y-2 cursor-pointer active:bg-slate-50"
                  >
                    {/* Row 1: claim no + status */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-700">
                        {c.claimNo}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={c.status} />
                        {isPartiallyApproved && <PartiallyApprovedBadge />}
                      </div>
                    </div>

                    {/* Row 2: claimant + company/dept */}
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {getUserName(c.employeeId)}{' '}
                      <span className="font-normal text-xs text-slate-500">
                        · {getCompanyPrefix(c.companyId)}
                        {deptName ? ` · ${deptName}` : ''}
                      </span>
                    </div>

                    {/* Row 3: title + line count + right-aligned amount */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm text-slate-800 truncate">{c.title}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {c.lines.length} line{c.lines.length > 1 ? 's' : ''} ·{' '}
                          {formatDateDMY(c.submittedAt || c.createdAt)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatRM(c.totalAmount)}
                        </div>
                        {isPartiallyApproved && (
                          <div className="font-mono text-[11px] font-medium text-amber-800 tabular-nums">
                            Appr. {formatRM(c.approvedTotal)}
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
                            {flagCount} policy flag{flagCount > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (>=768px) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Claim No.</th>
                    <th className="px-4 py-3">Staff / Entity</th>
                    <th className="px-4 py-3">Title</th>
                    <th className="px-4 py-3">Submitted</th>
                    <th className="px-4 py-3 text-right">Total (RM)</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleClaims.slice(0, 8).map((c) => {
                    const flagCount = c.lines.reduce((s, l) => s + l.flags.length, 0);
                    const overLimitCount = getOverLimitLines(c, snapshot.categories).length;
                    const isInApprovalStage = [
                      'PENDING_HOD',
                      'PENDING_COMPANY_HEAD',
                      'FINANCE_CHECK',
                      'PENDING_CFO',
                    ].includes(c.status);
                    const isPartiallyApproved =
                      (c.approvedTotal ?? c.totalAmount) < c.totalAmount && c.status !== 'REJECTED';
                    return (
                      <tr
                        key={c.id}
                        onClick={() => onOpenClaim(c.id)}
                        className="cursor-pointer hover:bg-slate-50 transition-colors"
                      >
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {c.claimNo}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-medium text-slate-900">
                            {getUserName(c.employeeId)}
                          </div>
                          <div className="text-xs text-slate-500">
                            {getCompanyPrefix(c.companyId)}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-slate-800 max-w-xs truncate">{c.title}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {isInApprovalStage && overLimitCount > 0 && (
                              <OverLimitQueueBadge count={overLimitCount} />
                            )}
                            {flagCount > 0 && (
                              <span className="text-xs text-amber-700 font-medium">
                                {flagCount} check flag{flagCount > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                          {formatDateDMY(c.submittedAt || c.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                          <div>{formatRM(c.totalAmount)}</div>
                          {isPartiallyApproved && (
                            <div className="text-[11px] font-medium text-amber-800">
                              Appr. {formatRM(c.approvedTotal)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={c.status} />
                            {isPartiallyApproved && <PartiallyApprovedBadge />}
                          </div>
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <span className="text-xs font-semibold text-teal-800">
                            {canActOnClaim(currentUser, c) ? 'Review' : 'Open'}
                          </span>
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
    </div>
  );
}
