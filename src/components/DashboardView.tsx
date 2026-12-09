import { ArrowRight, AlertTriangle, FilePlus2, FileText } from 'lucide-react';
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
    <div className="space-y-8 md:space-y-12">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="type-large-title text-label">
            Welcome, {currentUser.fullName}
          </h1>
          <p className="mt-1.5 type-callout">
            {dept?.name || 'Staff'} · Staff No.{' '}
            <span className="font-mono text-label">{currentUser.icOrStaffNo}</span> · Approval threshold:{' '}
            <span className="font-medium tabular-nums text-label">
              {formatRM(snapshot.settings.approvalThreshold)}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('new_claim')}
          className="apple-btn-primary shrink-0"
        >
          <FilePlus2 className="h-4 w-4" strokeWidth={1.75} />
          Submit New Expense Claim
        </button>
      </div>

      {/* Returned claims callout if any */}
      {myReturned.length > 0 && (
        <div className="rounded-[18px] bg-warning-tint px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="h-5 w-5 text-warning shrink-0 mt-0.5" strokeWidth={1.75} />
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-warning">
                You have {myReturned.length} returned claim{myReturned.length > 1 ? 's' : ''} needing correction
              </div>
              <div className="text-[13px] text-label mt-0.5 break-words">
                {myReturned.map((c) => `${c.claimNo} (${c.title})`).join(', ')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onEditClaim(myReturned[0].id)}
            className="apple-btn-warning shrink-0"
          >
            Fix &amp; Resubmit
          </button>
        </div>
      )}

      {/* Pending bank details banner */}
      {currentUser.bankDetailsStatus === 'PENDING_VERIFICATION' && (
        <div className="rounded-[18px] bg-info-tint px-5 py-4 text-[14px] text-accent">
          Your updated bank details are awaiting CFO Office verification. Reimbursements will use your verified account until approved.
        </div>
      )}

      {/* Role-Based Action Queues & Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {canAccessGroupCfoQueue(currentUser, snapshot.claims) && (
          <button
            type="button"
            onClick={() => onNavigate('group_cfo')}
            className="apple-card p-5 md:p-6 text-left transition-transform duration-200 hover:-translate-y-0.5 active:scale-[0.99]"
          >
            <div className="type-caption text-label-secondary">Waiting for Group CFO</div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="text-[34px] leading-[40px] font-semibold text-label tabular-nums">
                {cfoWaiting.length}
              </span>
              <span className="text-[15px] font-medium text-label-secondary tabular-nums">
                {formatRM(cfoWaiting.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0))}
              </span>
            </div>
            <div className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-accent">
              Open CFO Approval Queue <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </div>
          </button>
        )}

        {(hasRole(currentUser, 'HOD') || hasRole(currentUser, 'COMPANY_HEAD')) && (
          <button
            type="button"
            onClick={() => onNavigate('approvals')}
            className="apple-card p-5 md:p-6 text-left transition-transform duration-200 hover:-translate-y-0.5 active:scale-[0.99]"
          >
            <div className="type-caption text-label-secondary">
              {hasRole(currentUser, 'COMPANY_HEAD')
                ? 'Company Head Approvals'
                : 'Department HOD Approvals'}
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="text-[34px] leading-[40px] font-semibold text-label tabular-nums">
                {hodOrHeadWaiting.length}
              </span>
              <span className="text-[15px] font-medium text-label-secondary tabular-nums">
                {formatRM(hodOrHeadWaiting.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0))}
              </span>
            </div>
            <div className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-accent">
              Review pending claims <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </div>
          </button>
        )}

        {hasRole(currentUser, 'CFO_OFFICE') && (
          <>
            <button
              type="button"
              onClick={() => onNavigate('finance_office')}
              className="apple-card p-5 md:p-6 text-left transition-transform duration-200 hover:-translate-y-0.5 active:scale-[0.99]"
            >
              <div className="type-caption text-label-secondary">Finance Check Queue</div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="text-[34px] leading-[40px] font-semibold text-label tabular-nums">
                  {financeCheckWaiting.length}
                </span>
                <span className="text-[15px] font-medium text-label-secondary tabular-nums">
                  {formatRM(financeCheckWaiting.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0))}
                </span>
              </div>
              <div className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-accent">
                Verify receipts &amp; GL <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('finance_office')}
              className="apple-card p-5 md:p-6 text-left transition-transform duration-200 hover:-translate-y-0.5 active:scale-[0.99]"
            >
              <div className="type-caption text-label-secondary">
                Approved — Ready to Pay
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="text-[34px] leading-[40px] font-semibold text-label tabular-nums">
                  {approvedUnpaid.length}
                </span>
                <span className="text-[15px] font-medium text-success tabular-nums">
                  {formatRM(approvedUnpaid.reduce((s, c) => s + (c.approvedTotal ?? c.totalAmount), 0))}
                </span>
              </div>
              <div className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-accent">
                Record payment &amp; issue PV ({bankChangesPending.length} bank req)
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
              </div>
            </button>
          </>
        )}

        {canAccessAdmin(currentUser) && (
          <button
            type="button"
            onClick={() => onNavigate('admin')}
            className="apple-card p-5 md:p-6 text-left transition-transform duration-200 hover:-translate-y-0.5 active:scale-[0.99]"
          >
            <div className="type-caption text-label-secondary">Pending Staff Sign-Ups</div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="text-[34px] leading-[40px] font-semibold text-label tabular-nums">
                {pendingSignups.length}
              </span>
              <span className="type-caption text-label-secondary">Admin Console</span>
            </div>
            <div className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-accent">
              Approve accounts &amp; settings <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </div>
          </button>
        )}

        {/* Personal Claims Metrics */}
        <div className="apple-card p-5 md:p-6">
          <div className="type-caption text-label-secondary">My Active Claims</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-[34px] leading-[40px] font-semibold text-label tabular-nums">
              {myInProgress.length}
            </span>
            <span className="type-caption text-label-secondary tabular-nums">
              {myDrafts.length} draft · {myReturned.length} returned
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('my_claims')}
            className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline"
          >
            View my claims <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>

        <div className="apple-card p-5 md:p-6">
          <div className="type-caption text-label-secondary">My Reimbursed (YTD)</div>
          <div className="mt-2 text-[28px] leading-[34px] md:text-[34px] md:leading-[40px] font-semibold text-label tabular-nums">
            {formatRM(myPaidTotal)}
          </div>
          <div className="mt-3 type-caption text-label-secondary tabular-nums">
            {myClaims.filter((c) => c.status === 'PAID').length} paid claim(s)
          </div>
        </div>
      </div>

      {/* Recent Visible Claims */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="type-title text-label min-w-0">
            Recent Claims in Your Scope ({visibleClaims.length})
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('my_claims')}
            className="text-[14px] font-medium text-accent hover:underline shrink-0"
          >
            View all
          </button>
        </div>

        {visibleClaims.length === 0 ? (
          <div className="apple-card p-10 text-center flex flex-col items-center justify-center space-y-3">
            <FileText className="h-12 w-12 text-label-tertiary" strokeWidth={1.5} />
            <div className="space-y-1">
              <div className="type-headline text-label">No claims yet</div>
              <p className="type-callout">Tap New Claim to start submitting expenses.</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('new_claim')}
              className="apple-btn-primary mt-1"
            >
              <FilePlus2 className="h-4 w-4" strokeWidth={1.75} />
              New Claim
            </button>
          </div>
        ) : (
          <>
            {/* Mobile Card List (<768px) — standalone white cards with 12px gap */}
            <div className="md:hidden space-y-3">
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
                    className="apple-card p-4 space-y-2.5 cursor-pointer active:scale-[0.99] transition-transform duration-150"
                  >
                    {/* Row 1: claim no + status */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[13px] font-medium text-label-secondary">
                        {c.claimNo}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={c.status} />
                        {isPartiallyApproved && <PartiallyApprovedBadge />}
                      </div>
                    </div>

                    {/* Row 2: claimant + company/dept */}
                    <div className="text-[15px] font-semibold text-label truncate">
                      {getUserName(c.employeeId)}{' '}
                      <span className="font-normal text-[13px] text-label-secondary">
                        · {getCompanyPrefix(c.companyId)}
                        {deptName ? ` · ${deptName}` : ''}
                      </span>
                    </div>

                    {/* Row 3: title + line count + right-aligned amount */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] text-label truncate">{c.title}</div>
                        <div className="text-[12px] text-label-secondary mt-0.5 tabular-nums">
                          {c.lines.length} line{c.lines.length > 1 ? 's' : ''} ·{' '}
                          {formatDateDMY(c.submittedAt || c.createdAt)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[19px] leading-[24px] font-semibold text-label tabular-nums">
                          {formatRM(c.totalAmount)}
                        </div>
                        {isPartiallyApproved && (
                          <div className="text-[12px] font-medium text-warning tabular-nums">
                            Appr. {formatRM(c.approvedTotal)}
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
            <div className="hidden md:block apple-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full table-auto text-left text-[14px]">
                  <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                    <tr>
                      <th className="sticky left-0 z-10 bg-surface pl-5 pr-3 py-3.5 font-medium whitespace-nowrap">
                        Claim No.
                      </th>
                      <th className="px-3 py-3.5 font-medium">Staff / Entity</th>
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
                    {visibleClaims.slice(0, 8).map((c) => {
                      const flagCount = c.lines.reduce((s, l) => s + l.flags.length, 0);
                      const overLimitCount = getOverLimitLines(c, snapshot.categories).length;
                      const isInApprovalStage = [
                        'PENDING_HOD',
                        'PENDING_COMPANY_HEAD',
                        'FINANCE_CHECK',
                        'PENDING_CFO',
                      ].includes(c.status);
                      const approvedAmt = c.approvedTotal ?? c.totalAmount;
                      const hasApprovedDifference =
                        approvedAmt !== c.totalAmount && c.status !== 'REJECTED';
                      const isPartiallyApproved =
                        approvedAmt < c.totalAmount && c.status !== 'REJECTED';
                      const canAct = canActOnClaim(currentUser, c);
                      return (
                        <tr
                          key={c.id}
                          onClick={() => onOpenClaim(c.id)}
                          className="group h-14 cursor-pointer hover:bg-fill/50 transition-colors"
                        >
                          <td className="sticky left-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-5 pr-3 py-3 font-mono text-[13px] font-medium text-label whitespace-nowrap">
                            {c.claimNo}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-label">
                              {getUserName(c.employeeId)}
                            </div>
                            <div className="text-[13px] text-label-secondary">
                              {getCompanyPrefix(c.companyId)}
                            </div>
                          </td>
                          <td className="px-3 py-3 min-w-0">
                            <div className="font-medium text-label break-words">{c.title}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-label-secondary tabular-nums">
                              <span>
                                {c.lines.length} line{c.lines.length > 1 ? 's' : ''}
                              </span>
                              <span>·</span>
                              <span>{formatDateDMY(c.submittedAt || c.createdAt)}</span>
                              {isInApprovalStage && overLimitCount > 0 && (
                                <OverLimitQueueBadge count={overLimitCount} />
                              )}
                              {flagCount > 0 && (
                                <span className="font-medium text-warning">
                                  · {flagCount} flag{flagCount > 1 ? 's' : ''}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                            <div className="font-semibold text-label">
                              {formatRM(c.totalAmount)}
                            </div>
                            {hasApprovedDifference && (
                              <div className="text-[13px] font-normal text-label-secondary">
                                Approved {formatRM(approvedAmt)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StatusBadge status={c.status} />
                              {isPartiallyApproved && <PartiallyApprovedBadge />}
                            </div>
                          </td>
                          <td
                            className="sticky right-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-2 pr-5 py-3 text-right whitespace-nowrap w-[88px]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => onOpenClaim(c.id)}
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
      </section>
    </div>
  );
}
