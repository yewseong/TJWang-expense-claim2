import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { ClaimStatus, PortalDatabase, User } from '../types';
import {
  canAccessReport,
  filterVisibleClaims,
  filterVisiblePVs,
  getPermittedCompanyIds,
  type ReportScope,
} from '../domain/permissions';
import { daysWaitingSince, formatDateDMY, formatRM } from '../domain/formatters';
import { getOverLimitLines } from '../domain/approvedAmounts';
import {
  OverLimitQueueBadge,
  PartiallyApprovedBadge,
  StatusBadge,
} from './StatusBadge';

interface ReportsViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  onOpenClaim: (claimId: string) => void;
  onOpenPV: (pvId: string) => void;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (v: string | number) => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join(
    '\n',
  );
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ReportsView({
  currentUser,
  snapshot,
  onOpenClaim,
  onOpenPV,
}: ReportsViewProps) {
  const availableReports: Array<{ id: ReportScope; label: string }> = [
    { id: 'MY_CLAIMS', label: 'My Claims' },
    { id: 'PENDING_APPROVALS', label: 'Pending Approvals' },
    { id: 'CLAIMS_BREAKDOWN', label: 'By Dept / Staff / Category' },
    { id: 'SPEND_BY_GL', label: 'Spend by GL Account' },
    { id: 'PV_REGISTER', label: 'PV Register & Unpaid' },
    { id: 'JOURNAL_EXPORT', label: 'Journal CSV Export' },
  ].filter((r) => canAccessReport(currentUser, r.id as ReportScope)) as Array<{
    id: ReportScope;
    label: string;
  }>;

  const [report, setReport] = useState<ReportScope>(availableReports[0]?.id || 'MY_CLAIMS');

  // Enforce permitted company IDs via domain permissions
  const permittedCompanyIds = useMemo(
    () =>
      getPermittedCompanyIds(
        currentUser,
        snapshot.companies.map((c) => c.id),
      ),
    [currentUser, snapshot.companies],
  );
  const permittedCompanies = snapshot.companies.filter((c) =>
    permittedCompanyIds.includes(c.id),
  );

  // Filters
  const [companyId, setCompanyId] = useState<string>(
    permittedCompanies.length === 1 ? permittedCompanies[0].id : 'ALL',
  );
  const [departmentId, setDepartmentId] = useState<string>('ALL');
  const [employeeId, setEmployeeId] = useState<string>('ALL');
  const [categoryId, setCategoryId] = useState<string>('ALL');
  const [glCode, setGlCode] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<ClaimStatus | 'ALL'>('ALL');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  // Enforce strict domain visibility FIRST before applying user-selected filters
  const scopedClaims = useMemo(
    () => filterVisibleClaims(currentUser, snapshot.claims),
    [currentUser, snapshot.claims],
  );
  const scopedPVs = useMemo(
    () => filterVisiblePVs(currentUser, snapshot.paymentVouchers),
    [currentUser, snapshot.paymentVouchers],
  );

  const filteredClaims = useMemo(() => {
    return scopedClaims.filter((c) => {
      if (report === 'MY_CLAIMS' && c.employeeId !== currentUser.id) return false;
      if (companyId !== 'ALL' && c.companyId !== companyId) return false;
      if (departmentId !== 'ALL' && c.departmentId !== departmentId) return false;
      if (employeeId !== 'ALL' && c.employeeId !== employeeId) return false;
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      const claimDate = (c.submittedAt || c.createdAt).slice(0, 10);
      if (dateFrom && claimDate < dateFrom) return false;
      if (dateTo && claimDate > dateTo) return false;
      if (categoryId !== 'ALL' && !c.lines.some((l) => l.categoryId === categoryId)) {
        return false;
      }
      if (glCode !== 'ALL') {
        const hasGl = c.lines.some((l) => {
          const g = snapshot.glAccounts.find((x) => x.id === l.glAccountId);
          return g?.code === glCode;
        });
        if (!hasGl) return false;
      }
      return true;
    });
  }, [
    scopedClaims,
    report,
    currentUser.id,
    companyId,
    departmentId,
    employeeId,
    statusFilter,
    dateFrom,
    dateTo,
    categoryId,
    glCode,
    snapshot.glAccounts,
  ]);

  const filteredPVs = useMemo(() => {
    return scopedPVs.filter((pv) => {
      if (companyId !== 'ALL' && pv.companyId !== companyId) return false;
      if (departmentId !== 'ALL' && pv.departmentId !== departmentId) return false;
      if (employeeId !== 'ALL' && pv.employeeId !== employeeId) return false;
      if (dateFrom && pv.paidDate < dateFrom) return false;
      if (dateTo && pv.paidDate > dateTo) return false;
      return true;
    });
  }, [scopedPVs, companyId, departmentId, employeeId, dateFrom, dateTo]);

  const getCompanyName = (id: string) =>
    snapshot.companies.find((c) => c.id === id)?.name || '';
  const getCompanyPrefix = (id: string) =>
    snapshot.companies.find((c) => c.id === id)?.pvPrefix || '';
  const getDeptName = (id: string) =>
    snapshot.departments.find((d) => d.id === id)?.name || '';
  const getUserName = (id: string) =>
    snapshot.users.find((u) => u.id === id)?.fullName || '';
  const getCatName = (id: string) =>
    snapshot.categories.find((c) => c.id === id)?.name || '';
  const getGL = (id: string) => snapshot.glAccounts.find((g) => g.id === id);

  const uniqueGlCodes = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of snapshot.glAccounts) {
      if (!map.has(g.code)) map.set(g.code, g.name);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [snapshot.glAccounts]);

  // Derived tables
  const pendingApprovalClaims = useMemo(
    () =>
      filteredClaims
        .filter((c) =>
          ['PENDING_HOD', 'PENDING_COMPANY_HEAD', 'FINANCE_CHECK', 'PENDING_CFO'].includes(
            c.status,
          ),
        )
        .sort(
          (a, b) => daysWaitingSince(b.lastActionAt) - daysWaitingSince(a.lastActionAt),
        ),
    [filteredClaims],
  );

  const glSpendRows = useMemo(() => {
    const map = new Map<
      string,
      { companyName: string; glCode: string; glName: string; lines: number; sst: number; total: number }
    >();
    for (const c of filteredClaims) {
      if (c.status === 'REJECTED' || c.status === 'WITHDRAWN' || c.status === 'DRAFT') continue;
      for (const l of c.lines) {
        if (categoryId !== 'ALL' && l.categoryId !== categoryId) continue;
        const g = getGL(l.glAccountId);
        if (glCode !== 'ALL' && g?.code !== glCode) continue;
        const key = `${c.companyId}::${g?.code || 'UNMAPPED'}`;
        const lineAmt = l.approvedAmount ?? l.amount;
        const existing = map.get(key);
        if (existing) {
          existing.lines += 1;
          existing.sst += l.sstAmount;
          existing.total += lineAmt;
        } else {
          map.set(key, {
            companyName: getCompanyName(c.companyId),
            glCode: g?.code || 'UNMAPPED',
            glName: g?.name || 'Unmapped',
            lines: 1,
            sst: l.sstAmount,
            total: lineAmt,
          });
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => a.companyName.localeCompare(b.companyName) || a.glCode.localeCompare(b.glCode),
    );
  }, [filteredClaims, categoryId, glCode, snapshot]);

  const breakdownByDept = useMemo(() => {
    const map = new Map<string, { label: string; count: number; total: number }>();
    for (const c of filteredClaims) {
      if (c.status === 'REJECTED' || c.status === 'WITHDRAWN') continue;
      const key = `${getCompanyPrefix(c.companyId)} — ${getDeptName(c.departmentId)}`;
      const claimAmt = c.approvedTotal ?? c.totalAmount;
      const ex = map.get(key);
      if (ex) {
        ex.count += 1;
        ex.total += claimAmt;
      } else {
        map.set(key, { label: key, count: 1, total: claimAmt });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredClaims]);

  const breakdownByCategory = useMemo(() => {
    const map = new Map<string, { label: string; count: number; total: number }>();
    for (const c of filteredClaims) {
      if (c.status === 'REJECTED' || c.status === 'WITHDRAWN') continue;
      for (const l of c.lines) {
        const key = getCatName(l.categoryId);
        const lineAmt = l.approvedAmount ?? l.amount;
        const ex = map.get(key);
        if (ex) {
          ex.count += 1;
          ex.total += lineAmt;
        } else {
          map.set(key, { label: key, count: 1, total: lineAmt });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredClaims]);

  const approvedUnpaidClaims = useMemo(
    () => filteredClaims.filter((c) => c.status === 'APPROVED'),
    [filteredClaims],
  );

  // Journal rows (from ISSUED PVs)
  const journalRows = useMemo(() => {
    const rows: Array<{
      date: string;
      pvNo: string;
      company: string;
      glCode: string;
      description: string;
      amount: number;
      sst: number;
    }> = [];
    for (const pv of filteredPVs) {
      if (pv.status !== 'ISSUED') continue;
      const claimsForPv = snapshot.claims.filter((c) => pv.claimIds.includes(c.id));
      for (const c of claimsForPv) {
        for (const l of c.lines) {
          const g = getGL(l.glAccountId);
          if (glCode !== 'ALL' && g?.code !== glCode) continue;
          rows.push({
            date: formatDateDMY(pv.paidDate),
            pvNo: pv.pvNo,
            company: getCompanyPrefix(pv.companyId),
            glCode: g?.code || '',
            description: `${l.merchant} — ${l.description} (${c.claimNo})`,
            amount: l.approvedAmount ?? l.amount,
            sst: l.sstAmount,
          });
        }
      }
    }
    return rows;
  }, [filteredPVs, snapshot.claims, glCode]);

  const handleExportCurrentCsv = () => {
    if (report === 'MY_CLAIMS') {
      downloadCsv(
        'my-claims.csv',
        [
          'Claim No',
          'Company',
          'Title',
          'Submitted Date',
          'Status',
          'SST (RM)',
          'Claimed (RM)',
          'Approved (RM)',
        ],
        filteredClaims.map((c) => [
          c.claimNo,
          getCompanyName(c.companyId),
          c.title,
          formatDateDMY(c.submittedAt || c.createdAt),
          c.status,
          c.totalSst.toFixed(2),
          c.totalAmount.toFixed(2),
          (c.status === 'REJECTED' ? 0 : (c.approvedTotal ?? c.totalAmount)).toFixed(2),
        ]),
      );
    } else if (report === 'PENDING_APPROVALS') {
      downloadCsv(
        'pending-approvals.csv',
        [
          'Claim No',
          'Company',
          'Department',
          'Employee',
          'Status',
          'Days Waiting',
          'Claimed (RM)',
          'Approved (RM)',
        ],
        pendingApprovalClaims.map((c) => [
          c.claimNo,
          getCompanyName(c.companyId),
          getDeptName(c.departmentId),
          getUserName(c.employeeId),
          c.status,
          daysWaitingSince(c.lastActionAt),
          c.totalAmount.toFixed(2),
          (c.approvedTotal ?? c.totalAmount).toFixed(2),
        ]),
      );
    } else if (report === 'CLAIMS_BREAKDOWN') {
      downloadCsv(
        'claims-breakdown.csv',
        ['Dimension', 'Label', 'Count', 'Total (RM)'],
        [
          ...breakdownByDept.map((r) => ['Department', r.label, r.count, r.total.toFixed(2)]),
          ...breakdownByCategory.map((r) => ['Category', r.label, r.count, r.total.toFixed(2)]),
        ],
      );
    } else if (report === 'SPEND_BY_GL') {
      downloadCsv(
        'spend-by-gl.csv',
        ['Company', 'GL Code', 'GL Account', 'Line Count', 'SST (RM)', 'Total (RM)'],
        glSpendRows.map((r) => [
          r.companyName,
          r.glCode,
          r.glName,
          r.lines,
          r.sst.toFixed(2),
          r.total.toFixed(2),
        ]),
      );
    } else if (report === 'PV_REGISTER') {
      downloadCsv(
        'pv-register.csv',
        ['PV No', 'Company', 'Payee', 'Claim Ref(s)', 'Paid Date', 'Method', 'Reference', 'Status', 'Total (RM)'],
        filteredPVs.map((pv) => [
          pv.pvNo,
          getCompanyName(pv.companyId),
          getUserName(pv.employeeId),
          pv.claimNos.join('; '),
          formatDateDMY(pv.paidDate),
          pv.paymentMethod,
          pv.paymentReference,
          pv.status,
          pv.totalAmount.toFixed(2),
        ]),
      );
    } else if (report === 'JOURNAL_EXPORT') {
      downloadCsv(
        `journal-export-${companyId === 'ALL' ? 'all-companies' : getCompanyPrefix(companyId)}.csv`,
        ['Date', 'PV No', 'GL Code', 'Description', 'Amount (RM)', 'SST (RM)'],
        journalRows.map((r) => [
          r.date,
          r.pvNo,
          r.glCode,
          r.description,
          r.amount.toFixed(2),
          r.sst.toFixed(2),
        ]),
      );
    }
  };

  const visibleDepartments = snapshot.departments.filter(
    (d) =>
      permittedCompanyIds.includes(d.companyId) &&
      (companyId === 'ALL' || d.companyId === companyId),
  );
  const visibleEmployees = snapshot.users.filter(
    (u) =>
      permittedCompanyIds.includes(u.companyId) &&
      (companyId === 'ALL' || u.companyId === companyId),
  );

  return (
    <div className="space-y-6 md:space-y-8 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="type-large-title text-label">Reports &amp; Exports</h1>
          <p className="mt-1.5 type-callout">
            Visibility is strictly enforced by your role ({permittedCompanies.map((c) => c.pvPrefix).join(', ')}).
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCurrentCsv}
          className="apple-btn-primary shrink-0"
        >
          <Download className="h-4 w-4" strokeWidth={1.75} />
          Export CSV
        </button>
      </div>

      {/* Report Selector Tabs */}
      <div className="flex items-center gap-1 rounded-[12px] bg-fill p-1 max-w-full overflow-x-auto no-scrollbar">
        {availableReports.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setReport(r.id)}
            className={`shrink-0 rounded-[8px] px-4 py-2 text-[14px] transition-colors whitespace-nowrap ${
              report === r.id
                ? 'bg-surface text-label font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                : 'text-label-secondary hover:text-label'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* Shared Filter Bar */}
      <div className="apple-card p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className="block text-[13px] font-medium text-label mb-1.5">Company</label>
          <select
            value={companyId}
            disabled={permittedCompanies.length === 1}
            onChange={(e) => {
              setCompanyId(e.target.value);
              setDepartmentId('ALL');
              setEmployeeId('ALL');
            }}
            className="apple-input"
          >
            {permittedCompanies.length > 1 && <option value="ALL">All Companies</option>}
            {permittedCompanies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[13px] font-medium text-label mb-1.5">Department</label>
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="apple-input"
          >
            <option value="ALL">All Departments</option>
            {visibleDepartments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({getCompanyPrefix(d.companyId)})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[13px] font-medium text-label mb-1.5">Employee</label>
          <select
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            className="apple-input"
          >
            <option value="ALL">All Employees</option>
            {visibleEmployees.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[13px] font-medium text-label mb-1.5">Category</label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="apple-input"
          >
            <option value="ALL">All Categories</option>
            {snapshot.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[13px] font-medium text-label mb-1.5">GL Account Code</label>
          <select
            value={glCode}
            onChange={(e) => setGlCode(e.target.value)}
            className="apple-input font-mono"
          >
            <option value="ALL">All GL Codes</option>
            {uniqueGlCodes.map(([code, name]) => (
              <option key={code} value={code}>
                {code} — {name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[13px] font-medium text-label mb-1.5">Status</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ClaimStatus | 'ALL')}
            className="apple-input"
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
          </select>
        </div>

        <div>
          <label className="block text-[13px] font-medium text-label mb-1.5">Date From</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="apple-input tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[13px] font-medium text-label mb-1.5">Date To</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="apple-input tabular-nums"
          />
        </div>
      </div>

      {/* REPORT 1: MY CLAIMS */}
      {report === 'MY_CLAIMS' && (
        <div className="apple-card overflow-hidden">
          <div className="md:hidden border-b border-separator/60 bg-canvas/50 px-4 py-2 text-[12px] font-medium text-label-secondary">
            Swipe to see more →
          </div>
          <div className="overflow-x-auto">
            <table className="w-full table-auto text-left text-[14px]">
              <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                <tr>
                  <th className="sticky left-0 z-10 bg-surface pl-5 pr-3 py-3.5 font-medium whitespace-nowrap">
                    Claim No.
                  </th>
                  <th className="px-3 py-3.5 font-medium">Title</th>
                  <th className="px-3 py-3.5 text-right font-medium whitespace-nowrap">SST (RM)</th>
                  <th className="px-3 py-3.5 text-right font-medium whitespace-nowrap">
                    Amount (RM)
                  </th>
                  <th className="pl-3 pr-5 py-3.5 font-medium whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator/60">
                {filteredClaims.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-10 text-center text-label-secondary">
                      No matching claims found.
                    </td>
                  </tr>
                ) : (
                  filteredClaims.map((c) => {
                    const approvedAmt = c.approvedTotal ?? c.totalAmount;
                    const hasApprovedDifference =
                      approvedAmt !== c.totalAmount && c.status !== 'REJECTED';
                    const isPartial = approvedAmt < c.totalAmount && c.status !== 'REJECTED';
                    return (
                      <tr
                        key={c.id}
                        onClick={() => onOpenClaim(c.id)}
                        className="group h-14 cursor-pointer hover:bg-fill/50 transition-colors"
                      >
                        <td className="sticky left-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-5 pr-3 py-3 font-mono text-[13px] font-medium text-label whitespace-nowrap">
                          {c.claimNo}
                        </td>
                        <td className="px-3 py-3 min-w-0">
                          <div className="font-medium text-label break-words">{c.title}</div>
                          <div className="mt-0.5 text-[13px] text-label-secondary tabular-nums">
                            {c.lines.length} line{c.lines.length > 1 ? 's' : ''} ·{' '}
                            {formatDateDMY(c.submittedAt || c.createdAt)}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right text-[13px] text-label-secondary tabular-nums whitespace-nowrap">
                          {formatRM(c.totalSst, false)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-label">{formatRM(c.totalAmount)}</div>
                          {hasApprovedDifference && (
                            <div className="text-[13px] font-normal text-label-secondary">
                              Approved {formatRM(approvedAmt)}
                            </div>
                          )}
                        </td>
                        <td className="pl-3 pr-5 py-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={c.status} />
                            {isPartial && <PartiallyApprovedBadge />}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REPORT 2: PENDING APPROVALS WITH DAYS WAITING */}
      {report === 'PENDING_APPROVALS' && (
        <div className="apple-card overflow-hidden">
          <div className="md:hidden border-b border-separator/60 bg-canvas/50 px-4 py-2 text-[12px] font-medium text-label-secondary">
            Swipe to see more →
          </div>
          <div className="overflow-x-auto">
            <table className="w-full table-auto text-left text-[14px]">
              <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                <tr>
                  <th className="sticky left-0 z-10 bg-surface pl-5 pr-3 py-3.5 font-medium whitespace-nowrap">
                    Claim No.
                  </th>
                  <th className="px-3 py-3.5 font-medium">Employee / Dept</th>
                  <th className="px-3 py-3.5 font-medium whitespace-nowrap">Current Stage</th>
                  <th className="px-3 py-3.5 text-right font-medium whitespace-nowrap">Waiting</th>
                  <th className="pl-3 pr-5 py-3.5 text-right font-medium whitespace-nowrap">
                    Amount (RM)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator/60">
                {pendingApprovalClaims.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-10 text-center text-label-secondary">
                      No pending approval claims match your filters.
                    </td>
                  </tr>
                ) : (
                  pendingApprovalClaims.map((c) => {
                    const days = daysWaitingSince(c.lastActionAt);
                    const approvedAmt = c.approvedTotal ?? c.totalAmount;
                    const hasApprovedDifference =
                      approvedAmt !== c.totalAmount && c.status !== 'REJECTED';
                    const isPartial = approvedAmt < c.totalAmount;
                    const overLimitCount = getOverLimitLines(c, snapshot.categories).length;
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
                            {getCompanyPrefix(c.companyId)} · {getDeptName(c.departmentId)}
                          </div>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={c.status} />
                            {overLimitCount > 0 && <OverLimitQueueBadge count={overLimitCount} />}
                            {isPartial && <PartiallyApprovedBadge />}
                          </div>
                        </td>
                        <td
                          className={`px-3 py-3 text-right font-semibold tabular-nums whitespace-nowrap ${
                            days >= snapshot.settings.escalationDays
                              ? 'text-danger'
                              : days >= snapshot.settings.reminderDays
                                ? 'text-warning'
                                : 'text-label-secondary'
                          }`}
                        >
                          {days}d
                        </td>
                        <td className="pl-3 pr-5 py-3 text-right tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-label">{formatRM(c.totalAmount)}</div>
                          {hasApprovedDifference && (
                            <div className="text-[13px] font-normal text-label-secondary">
                              Approved {formatRM(approvedAmt)}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REPORT 3: CLAIMS BY DEPARTMENT / CATEGORY */}
      {report === 'CLAIMS_BREAKDOWN' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="apple-card overflow-hidden">
            <div className="border-b border-separator/60 bg-canvas/50 px-6 py-4 text-[15px] font-semibold text-label">
              Claims by Company &amp; Department
            </div>
            {/* Mobile summary cards (<768px) */}
            <div className="md:hidden divide-y divide-separator/60">
              {breakdownByDept.length === 0 ? (
                <div className="px-5 py-8 text-center text-[14px] text-label-secondary">
                  No claims data matches your filters yet.
                </div>
              ) : (
                breakdownByDept.map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-3 px-4 py-3.5 text-[14px]"
                  >
                    <div className="min-w-0 flex-1 font-medium text-label break-words">
                      {row.label}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-semibold text-label tabular-nums">
                        {formatRM(row.total)}
                      </div>
                      <div className="text-[12px] text-label-secondary tabular-nums">
                        {row.count} claim{row.count === 1 ? '' : 's'}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            {/* Desktop summary table (>=768px) */}
            <div className="hidden md:block">
              <table className="w-full text-left text-[14px]">
                <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                  <tr>
                    <th className="px-6 py-3 font-medium">Department</th>
                    <th className="px-4 py-3 text-right font-medium">Claims</th>
                    <th className="px-6 py-3 text-right font-medium">Total (RM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator/60">
                  {breakdownByDept.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-6 py-8 text-center text-label-secondary">
                        No claims data matches your filters yet.
                      </td>
                    </tr>
                  ) : (
                    breakdownByDept.map((row) => (
                      <tr key={row.label} className="h-14">
                        <td className="px-6 py-3 font-medium text-label">{row.label}</td>
                        <td className="px-4 py-3 text-right text-label-secondary tabular-nums">{row.count}</td>
                        <td className="px-6 py-3 text-right font-semibold text-label tabular-nums">
                          {formatRM(row.total)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="apple-card overflow-hidden">
            <div className="border-b border-separator/60 bg-canvas/50 px-6 py-4 text-[15px] font-semibold text-label">
              Spend by Expense Category
            </div>
            {/* Mobile summary cards (<768px) */}
            <div className="md:hidden divide-y divide-separator/60">
              {breakdownByCategory.length === 0 ? (
                <div className="px-5 py-8 text-center text-[14px] text-label-secondary">
                  No expense category spend matches your filters yet.
                </div>
              ) : (
                breakdownByCategory.map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-3 px-4 py-3.5 text-[14px]"
                  >
                    <div className="min-w-0 flex-1 font-medium text-label break-words">
                      {row.label}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-semibold text-label tabular-nums">
                        {formatRM(row.total)}
                      </div>
                      <div className="text-[12px] text-label-secondary tabular-nums">
                        {row.count} line{row.count === 1 ? '' : 's'}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            {/* Desktop summary table (>=768px) */}
            <div className="hidden md:block">
              <table className="w-full text-left text-[14px]">
                <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                  <tr>
                    <th className="px-6 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 text-right font-medium">Lines</th>
                    <th className="px-6 py-3 text-right font-medium">Total (RM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator/60">
                  {breakdownByCategory.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-6 py-8 text-center text-label-secondary">
                        No expense category spend matches your filters yet.
                      </td>
                    </tr>
                  ) : (
                    breakdownByCategory.map((row) => (
                      <tr key={row.label} className="h-14">
                        <td className="px-6 py-3 font-medium text-label">{row.label}</td>
                        <td className="px-4 py-3 text-right text-label-secondary tabular-nums">{row.count}</td>
                        <td className="px-6 py-3 text-right font-semibold text-label tabular-nums">
                          {formatRM(row.total)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* REPORT 4: SPEND BY GL ACCOUNT */}
      {report === 'SPEND_BY_GL' && (
        <div className="apple-card overflow-hidden">
          <div className="md:hidden border-b border-separator/60 bg-canvas/50 px-4 py-2 text-[12px] font-medium text-label-secondary">
            Swipe to see more →
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                <tr>
                  <th className="px-6 py-3.5 font-medium">Company</th>
                  <th className="px-4 py-3.5 font-medium">GL Code</th>
                  <th className="px-4 py-3.5 font-medium">GL Account Name</th>
                  <th className="px-4 py-3.5 text-right font-medium">Lines</th>
                  <th className="px-4 py-3.5 text-right font-medium">SST (RM)</th>
                  <th className="px-6 py-3.5 text-right font-medium">Total (RM)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator/60">
                {glSpendRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-label-secondary">
                      No GL spend records match your filters yet.
                    </td>
                  </tr>
                ) : (
                  glSpendRows.map((r, i) => (
                    <tr key={`${r.companyName}-${r.glCode}-${i}`} className="h-14">
                      <td className="px-6 py-3 text-[13px] text-label-secondary">{r.companyName}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-label">
                        {r.glCode}
                      </td>
                      <td className="px-4 py-3 text-label">{r.glName}</td>
                      <td className="px-4 py-3 text-right text-label-secondary tabular-nums">{r.lines}</td>
                      <td className="px-4 py-3 text-right text-label-secondary tabular-nums">
                        {formatRM(r.sst, false)}
                      </td>
                      <td className="px-6 py-3 text-right font-semibold text-label tabular-nums">
                        {formatRM(r.total)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REPORT 5: PV REGISTER & APPROVED-BUT-UNPAID */}
      {report === 'PV_REGISTER' && (
        <div className="space-y-6">
          <div className="apple-card overflow-hidden">
            <div className="border-b border-separator/60 bg-canvas/50 px-6 py-4 text-[15px] font-semibold text-label">
              Payment Voucher Register ({filteredPVs.length})
            </div>
            <div className="md:hidden border-b border-separator/60 bg-canvas/50 px-4 py-2 text-[12px] font-medium text-label-secondary">
              Swipe to see more →
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[14px]">
                <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                  <tr>
                    <th className="px-6 py-3 font-medium">PV No.</th>
                    <th className="px-4 py-3 font-medium">Company</th>
                    <th className="px-4 py-3 font-medium">Payee</th>
                    <th className="px-4 py-3 font-medium">Paid Date</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-6 py-3 text-right font-medium">Amount (RM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator/60">
                  {filteredPVs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-label-secondary">
                        No Payment Vouchers have been issued yet.
                      </td>
                    </tr>
                  ) : (
                    filteredPVs.map((pv) => (
                      <tr
                        key={pv.id}
                        onClick={() => onOpenPV(pv.id)}
                        className="h-14 cursor-pointer hover:bg-fill/50 transition-colors"
                      >
                        <td className="px-6 py-3 font-mono text-[13px] font-semibold text-accent whitespace-nowrap">
                          {pv.pvNo}
                        </td>
                        <td className="px-4 py-3 text-[13px] text-label-secondary">{getCompanyName(pv.companyId)}</td>
                        <td className="px-4 py-3 font-medium text-label">{getUserName(pv.employeeId)}</td>
                        <td className="px-4 py-3 text-[13px] text-label-secondary tabular-nums whitespace-nowrap">
                          {formatDateDMY(pv.paidDate)}
                        </td>
                        <td className="px-4 py-3 text-[13px] font-medium whitespace-nowrap">
                          <span
                            className={`inline-flex rounded-full px-3 py-1 text-[12px] font-medium ${
                              pv.status === 'ISSUED'
                                ? 'bg-success-tint text-success'
                                : 'bg-danger-tint text-danger'
                            }`}
                          >
                            {pv.status === 'ISSUED' ? 'Issued' : 'Cancelled'}
                          </span>
                        </td>
                        <td className="px-6 py-3 text-right font-semibold text-label tabular-nums whitespace-nowrap">
                          {formatRM(pv.totalAmount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="apple-card overflow-hidden">
            <div className="border-b border-separator/60 bg-canvas/50 px-6 py-4 text-[15px] font-semibold text-label">
              Approved but Unpaid Claims ({approvedUnpaidClaims.length})
            </div>
            <div className="md:hidden border-b border-separator/60 bg-canvas/50 px-4 py-2 text-[12px] font-medium text-label-secondary">
              Swipe to see more →
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[14px]">
                <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                  <tr>
                    <th className="px-6 py-3 font-medium">Claim No.</th>
                    <th className="px-4 py-3 font-medium">Company</th>
                    <th className="px-4 py-3 font-medium">Employee</th>
                    <th className="px-4 py-3 font-medium">Approved Date</th>
                    <th className="px-6 py-3 text-right font-medium">Amount (RM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator/60">
                  {approvedUnpaidClaims.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-8 text-center text-label-secondary">
                        No approved-but-unpaid claims match your filter.
                      </td>
                    </tr>
                  ) : (
                    approvedUnpaidClaims.map((c) => {
                      const approvedAmt = c.approvedTotal ?? c.totalAmount;
                      const isPartial = approvedAmt < c.totalAmount;
                      return (
                        <tr
                          key={c.id}
                          onClick={() => onOpenClaim(c.id)}
                          className="h-14 cursor-pointer hover:bg-fill/50 transition-colors"
                        >
                          <td className="px-6 py-3 font-mono text-[13px] font-semibold text-label whitespace-nowrap">
                            <div>{c.claimNo}</div>
                            {isPartial && (
                              <div className="mt-0.5 font-sans">
                                <PartiallyApprovedBadge />
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-[13px] text-label-secondary">{getCompanyName(c.companyId)}</td>
                          <td className="px-4 py-3 font-medium text-label">{getUserName(c.employeeId)}</td>
                          <td className="px-4 py-3 text-[13px] text-label-secondary tabular-nums whitespace-nowrap">
                            {formatDateDMY(c.lastActionAt)}
                          </td>
                          <td className="px-6 py-3 text-right font-semibold text-label tabular-nums whitespace-nowrap">
                            <div>{formatRM(approvedAmt)}</div>
                            {isPartial && (
                              <div className="text-[12px] font-normal text-label-secondary">
                                Claimed {formatRM(c.totalAmount)}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* REPORT 6: JOURNAL CSV EXPORT PREVIEW */}
      {report === 'JOURNAL_EXPORT' && (
        <div className="apple-card overflow-hidden">
          <div className="border-b border-separator/60 bg-canvas/50 px-6 py-4 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[15px] font-semibold text-label">
              Accounting Journal Lines ({journalRows.length} rows from Issued PVs)
            </span>
            <button
              type="button"
              onClick={handleExportCurrentCsv}
              className="text-[13px] font-medium text-accent hover:underline shrink-0"
            >
              Download Journal CSV
            </button>
          </div>
          <div className="md:hidden border-b border-separator/60 bg-canvas/50 px-4 py-2 text-[12px] font-medium text-label-secondary">
            Swipe to see more →
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                <tr>
                  <th className="px-5 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">PV No.</th>
                  <th className="px-4 py-3 font-medium">GL Code</th>
                  <th className="px-4 py-3 font-medium">Description</th>
                  <th className="px-4 py-3 text-right font-medium">Amount (RM)</th>
                  <th className="px-5 py-3 text-right font-medium">SST (RM)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator/60">
                {journalRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-label-secondary">
                      No issued Payment Voucher journal lines match your filters yet.
                    </td>
                  </tr>
                ) : (
                  journalRows.map((r, i) => (
                    <tr key={`${r.pvNo}-${i}`} className="h-14">
                      <td className="px-5 py-3 text-label-secondary tabular-nums whitespace-nowrap">
                        {r.date}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-label whitespace-nowrap">
                        {r.pvNo}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-label">{r.glCode}</td>
                      <td className="px-4 py-3 text-label">{r.description}</td>
                      <td className="px-4 py-3 text-right font-medium text-label tabular-nums">
                        {formatRM(r.amount, false)}
                      </td>
                      <td className="px-5 py-3 text-right text-label-secondary tabular-nums">
                        {formatRM(r.sst, false)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
