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
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Reports &amp; Exports</h1>
          <p className="mt-1 text-sm text-slate-600">
            Visibility is strictly enforced by your role ({permittedCompanies.map((c) => c.pvPrefix).join(', ')}).
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCurrentCsv}
          className="inline-flex items-center gap-2 rounded-md bg-teal-900 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-950"
        >
          <Download className="h-4 w-4" />
          Export CSV
        </button>
      </div>

      {/* Report Selector Tabs */}
      <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 max-w-full overflow-x-auto no-scrollbar">
        {availableReports.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setReport(r.id)}
            className={`shrink-0 rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium whitespace-nowrap ${
              report === r.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* Shared Filter Bar */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div>
          <label className="block font-medium text-slate-600 mb-1">Company</label>
          <select
            value={companyId}
            disabled={permittedCompanies.length === 1}
            onChange={(e) => {
              setCompanyId(e.target.value);
              setDepartmentId('ALL');
              setEmployeeId('ALL');
            }}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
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
          <label className="block font-medium text-slate-600 mb-1">Department</label>
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
          <label className="block font-medium text-slate-600 mb-1">Employee</label>
          <select
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
          <label className="block font-medium text-slate-600 mb-1">Category</label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
          <label className="block font-medium text-slate-600 mb-1">GL Account Code</label>
          <select
            value={glCode}
            onChange={(e) => setGlCode(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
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
          <label className="block font-medium text-slate-600 mb-1">Status</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ClaimStatus | 'ALL')}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
          <label className="block font-medium text-slate-600 mb-1">Date From</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
          />
        </div>

        <div>
          <label className="block font-medium text-slate-600 mb-1">Date To</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
          />
        </div>
      </div>

      {/* REPORT 1: MY CLAIMS */}
      {report === 'MY_CLAIMS' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="md:hidden border-b border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[11px] font-medium text-slate-500">
            Swipe to see more →
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Claim No.</th>
                  <th className="px-4 py-3">Title</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3 text-right">SST (RM)</th>
                  <th className="px-4 py-3 text-right">Claimed (RM)</th>
                  <th className="px-4 py-3 text-right">Approved (RM)</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredClaims.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-8 text-center text-slate-500">
                      No matching claims found.
                    </td>
                  </tr>
                ) : (
                  filteredClaims.map((c) => {
                    const approvedAmt = c.approvedTotal ?? c.totalAmount;
                    const isPartial = approvedAmt < c.totalAmount && c.status !== 'REJECTED';
                    return (
                      <tr
                        key={c.id}
                        onClick={() => onOpenClaim(c.id)}
                        className="cursor-pointer hover:bg-slate-50"
                      >
                        <td className="px-5 py-3 font-mono text-xs font-semibold">{c.claimNo}</td>
                        <td className="px-4 py-3 text-slate-800">{c.title}</td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          {formatDateDMY(c.submittedAt || c.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          {formatRM(c.totalSst, false)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums">
                          {formatRM(c.totalAmount)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {c.status === 'REJECTED' ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            formatRM(approvedAmt)
                          )}
                        </td>
                        <td className="px-4 py-3">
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
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="md:hidden border-b border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[11px] font-medium text-slate-500">
            Swipe to see more →
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Claim No.</th>
                  <th className="px-4 py-3">Company / Dept</th>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Current Stage</th>
                  <th className="px-4 py-3 text-right">Days Waiting</th>
                  <th className="px-4 py-3 text-right">Claimed (RM)</th>
                  <th className="px-5 py-3 text-right">Approved (RM)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pendingApprovalClaims.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-8 text-center text-slate-500">
                      No pending approval claims match your filters.
                    </td>
                  </tr>
                ) : (
                  pendingApprovalClaims.map((c) => {
                    const days = daysWaitingSince(c.lastActionAt);
                    const approvedAmt = c.approvedTotal ?? c.totalAmount;
                    const isPartial = approvedAmt < c.totalAmount;
                    const overLimitCount = getOverLimitLines(c, snapshot.categories).length;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => onOpenClaim(c.id)}
                        className="cursor-pointer hover:bg-slate-50"
                      >
                        <td className="px-5 py-3 font-mono text-xs font-semibold">{c.claimNo}</td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {getCompanyPrefix(c.companyId)} · {getDeptName(c.departmentId)}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {getUserName(c.employeeId)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={c.status} />
                            {overLimitCount > 0 && <OverLimitQueueBadge count={overLimitCount} />}
                            {isPartial && <PartiallyApprovedBadge />}
                          </div>
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${
                            days >= snapshot.settings.escalationDays
                              ? 'text-red-700'
                              : days >= snapshot.settings.reminderDays
                                ? 'text-amber-700'
                                : 'text-slate-700'
                          }`}
                        >
                          {days}d
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums">
                          {formatRM(c.totalAmount)}
                        </td>
                        <td className="px-5 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatRM(approvedAmt)}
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
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 text-sm font-semibold text-slate-900">
              Claims by Company &amp; Department
            </div>
            {/* Mobile summary cards (<768px) */}
            <div className="md:hidden divide-y divide-slate-100">
              {breakdownByDept.length === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-slate-500">
                  No claims data matches your filters yet.
                </div>
              ) : (
                breakdownByDept.map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0 flex-1 font-medium text-slate-900 break-words">
                      {row.label}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatRM(row.total)}
                      </div>
                      <div className="font-mono text-xs text-slate-500 tabular-nums">
                        {row.count} claim{row.count === 1 ? '' : 's'}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            {/* Desktop summary table (>=768px) */}
            <div className="hidden md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5">Department</th>
                    <th className="px-4 py-2.5 text-right">Claims</th>
                    <th className="px-5 py-2.5 text-right">Total (RM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {breakdownByDept.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-5 py-8 text-center text-slate-500">
                        No claims data matches your filters yet.
                      </td>
                    </tr>
                  ) : (
                    breakdownByDept.map((row) => (
                      <tr key={row.label}>
                        <td className="px-5 py-2.5 font-medium text-slate-900">{row.label}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.count}</td>
                        <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums">
                          {formatRM(row.total)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 text-sm font-semibold text-slate-900">
              Spend by Expense Category
            </div>
            {/* Mobile summary cards (<768px) */}
            <div className="md:hidden divide-y divide-slate-100">
              {breakdownByCategory.length === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-slate-500">
                  No expense category spend matches your filters yet.
                </div>
              ) : (
                breakdownByCategory.map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0 flex-1 font-medium text-slate-900 break-words">
                      {row.label}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatRM(row.total)}
                      </div>
                      <div className="font-mono text-xs text-slate-500 tabular-nums">
                        {row.count} line{row.count === 1 ? '' : 's'}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            {/* Desktop summary table (>=768px) */}
            <div className="hidden md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5">Category</th>
                    <th className="px-4 py-2.5 text-right">Lines</th>
                    <th className="px-5 py-2.5 text-right">Total (RM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {breakdownByCategory.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-5 py-8 text-center text-slate-500">
                        No expense category spend matches your filters yet.
                      </td>
                    </tr>
                  ) : (
                    breakdownByCategory.map((row) => (
                      <tr key={row.label}>
                        <td className="px-5 py-2.5 font-medium text-slate-900">{row.label}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.count}</td>
                        <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums">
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
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="md:hidden border-b border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[11px] font-medium text-slate-500">
            Swipe to see more →
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Company</th>
                  <th className="px-4 py-3">GL Code</th>
                  <th className="px-4 py-3">GL Account Name</th>
                  <th className="px-4 py-3 text-right">Lines</th>
                  <th className="px-4 py-3 text-right">SST (RM)</th>
                  <th className="px-5 py-3 text-right">Total (RM)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {glSpendRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                      No GL spend records match your filters yet.
                    </td>
                  </tr>
                ) : (
                  glSpendRows.map((r, i) => (
                    <tr key={`${r.companyName}-${r.glCode}-${i}`}>
                      <td className="px-5 py-3 text-xs text-slate-700">{r.companyName}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                        {r.glCode}
                      </td>
                      <td className="px-4 py-3 text-slate-800">{r.glName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{r.lines}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatRM(r.sst, false)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums">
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
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 text-sm font-semibold text-slate-900">
              Payment Voucher Register ({filteredPVs.length})
            </div>
            <div className="md:hidden border-b border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[11px] font-medium text-slate-500">
              Swipe to see more →
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5">PV No.</th>
                    <th className="px-4 py-2.5">Company</th>
                    <th className="px-4 py-2.5">Payee</th>
                    <th className="px-4 py-2.5">Paid Date</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-5 py-2.5 text-right">Amount (RM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPVs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                        No Payment Vouchers have been issued yet.
                      </td>
                    </tr>
                  ) : (
                    filteredPVs.map((pv) => (
                      <tr
                        key={pv.id}
                        onClick={() => onOpenPV(pv.id)}
                        className="cursor-pointer hover:bg-slate-50"
                      >
                        <td className="px-5 py-2.5 font-mono text-xs font-bold text-teal-900">
                          {pv.pvNo}
                        </td>
                        <td className="px-4 py-2.5 text-xs">{getCompanyName(pv.companyId)}</td>
                        <td className="px-4 py-2.5 font-medium">{getUserName(pv.employeeId)}</td>
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums">
                          {formatDateDMY(pv.paidDate)}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium">
                          {pv.status === 'ISSUED' ? 'Issued' : 'Cancelled'}
                        </td>
                        <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums">
                          {formatRM(pv.totalAmount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 text-sm font-semibold text-slate-900">
              Approved but Unpaid Claims ({approvedUnpaidClaims.length})
            </div>
            <div className="md:hidden border-b border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[11px] font-medium text-slate-500">
              Swipe to see more →
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5">Claim No.</th>
                    <th className="px-4 py-2.5">Company</th>
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-4 py-2.5">Approved Date</th>
                    <th className="px-5 py-2.5 text-right">Amount (RM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {approvedUnpaidClaims.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-6 text-center text-slate-500">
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
                          className="cursor-pointer hover:bg-slate-50"
                        >
                          <td className="px-5 py-2.5 font-mono text-xs font-semibold">
                            <div>{c.claimNo}</div>
                            {isPartial && (
                              <div className="mt-0.5">
                                <PartiallyApprovedBadge />
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-xs">{getCompanyName(c.companyId)}</td>
                          <td className="px-4 py-2.5 font-medium">{getUserName(c.employeeId)}</td>
                          <td className="px-4 py-2.5 font-mono text-xs tabular-nums">
                            {formatDateDMY(c.lastActionAt)}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums">
                            <div>{formatRM(approvedAmt)}</div>
                            {isPartial && (
                              <div className="text-[11px] font-normal text-slate-500">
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
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-900">
              Accounting Journal Lines ({journalRows.length} rows from Issued PVs)
            </span>
            <button
              type="button"
              onClick={handleExportCurrentCsv}
              className="text-xs font-semibold text-teal-800 hover:underline shrink-0"
            >
              Download Journal CSV
            </button>
          </div>
          <div className="md:hidden border-b border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[11px] font-medium text-slate-500">
            Swipe to see more →
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">PV No.</th>
                  <th className="px-4 py-2.5">GL Code</th>
                  <th className="px-4 py-2.5">Description</th>
                  <th className="px-4 py-2.5 text-right">Amount (RM)</th>
                  <th className="px-4 py-2.5 text-right">SST (RM)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {journalRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No issued Payment Voucher journal lines match your filters yet.
                    </td>
                  </tr>
                ) : (
                  journalRows.map((r, i) => (
                    <tr key={`${r.pvNo}-${i}`}>
                      <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap">
                        {r.date}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap">
                        {r.pvNo}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold">{r.glCode}</td>
                      <td className="px-4 py-2.5 text-slate-800">{r.description}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatRM(r.amount, false)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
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
