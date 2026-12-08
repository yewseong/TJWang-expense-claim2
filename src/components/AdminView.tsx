import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  Category,
  Company,
  PortalDatabase,
  Role,
  User,
} from '../types';
import * as db from '../services/db';
import { formatDateTimeDMY } from '../domain/formatters';
import { CompanyLogo } from './StatusBadge';
import { AuditTimeline } from './AuditTimeline';

interface AdminViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  onDataChanged: () => void | Promise<void>;
}

type AdminTab = 'signups' | 'users' | 'companies' | 'settings' | 'audit';

const ALL_ROLES: Role[] = [
  'EMPLOYEE',
  'HOD',
  'COMPANY_HEAD',
  'CFO_OFFICE',
  'GROUP_CFO',
  'ADMIN',
];

export function AdminView({
  snapshot,
  onDataChanged,
}: AdminViewProps) {
  const [tab, setTab] = useState<AdminTab>('signups');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);

  // Settings form state
  const [settingsDraft, setSettingsDraft] = useState<AppSettings>(() => ({
    ...snapshot.settings,
  }));
  const [domainsInput, setDomainsInput] = useState(
    snapshot.settings.allowedEmailDomains.join(', '),
  );
  const [categoriesDraft, setCategoriesDraft] = useState<Category[]>(() =>
    snapshot.categories.map((c) => ({ ...c })),
  );

  // Editing user state
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [setAsHodChecked, setSetAsHodChecked] = useState(false);

  // Editing company state
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);

  // One-off demo purge state
  const [purgePreview, setPurgePreview] = useState<{
    counts: db.DemoPurgeCounts;
    alreadyPurged: boolean;
  } | null>(null);
  const [purgeLoading, setPurgeLoading] = useState(false);
  const [purgeConfirmText, setPurgeConfirmText] = useState('');
  const [purgeError, setPurgeError] = useState('');

  // System status diagnostics (admin-only)
  const [diagnostics, setDiagnostics] = useState<db.AdminDiagnostics | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [diagnosticsError, setDiagnosticsError] = useState('');

  const alreadyPurged =
    snapshot.auditLogs.some((l) => l.action === 'DEMO_DATA_PURGED') ||
    Boolean(purgePreview?.alreadyPurged);

  useEffect(() => {
    if (tab !== 'settings') return;
    let active = true;
    setDiagnosticsLoading(true);
    setDiagnosticsError('');
    db.getAdminDiagnostics()
      .then((res) => {
        if (active) setDiagnostics(res);
      })
      .catch((err: unknown) => {
        if (active) {
          setDiagnosticsError((err as Error)?.message || 'Unable to load system status.');
        }
      })
      .finally(() => {
        if (active) setDiagnosticsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab]);

  useEffect(() => {
    if (tab !== 'settings' || alreadyPurged) return;
    let active = true;
    setPurgeLoading(true);
    db.getDemoPurgePreview()
      .then((res) => {
        if (active) setPurgePreview(res);
      })
      .catch(() => {
        // ignore transient preview load errors
      })
      .finally(() => {
        if (active) setPurgeLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, alreadyPurged]);

  const pendingUsers = snapshot.users.filter((u) => u.status === 'PENDING_APPROVAL');
  const activeOrInactiveUsers = snapshot.users.filter(
    (u) => u.status !== 'PENDING_APPROVAL',
  );
  const activeUsers = snapshot.users.filter((u) => u.status === 'ACTIVE');

  const hasGroupCfo = activeUsers.some((u) => u.roles.includes('GROUP_CFO'));
  const deptsWithoutHod = snapshot.departments.filter((dept) => {
    if (!dept.hodUserId) return true;
    return !activeUsers.some((u) => u.id === dept.hodUserId);
  });
  const companiesWithoutHead = snapshot.companies.filter(
    (comp) => !activeUsers.some((u) => u.companyId === comp.id && u.roles.includes('COMPANY_HEAD')),
  );

  const openUserEditor = (u: User) => {
    setEditingUser({ ...u, roles: [...u.roles] });
    const dept = snapshot.departments.find((d) => d.id === u.departmentId);
    setSetAsHodChecked(dept?.hodUserId === u.id);
  };

  const handleApproveSignup = async (u: User, approve: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await db.adminApproveOrRejectSignup(u.id, approve);
      await onDataChanged();
      setNotice(
        approve
          ? `Approved ${u.fullName} (${u.email}). They can now log in.`
          : `Rejected registration for ${u.fullName}.`,
      );
    } catch (err: unknown) {
      setNotice((err as Error)?.message || 'Unable to process sign-up.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditedUser = async () => {
    if (!editingUser || busy) return;
    setBusy(true);
    try {
      const roles = editingUser.roles.length > 0 ? editingUser.roles : (['EMPLOYEE'] as Role[]);
      await db.adminUpdateUser(editingUser.id, {
        companyId: editingUser.companyId,
        departmentId: editingUser.departmentId,
        roles,
        status: editingUser.status,
        assignAsDeptHod: setAsHodChecked,
      });
      const savedName = editingUser.fullName;
      setEditingUser(null);
      await onDataChanged();
      setNotice(`Saved changes for ${savedName}.`);
    } catch (err: unknown) {
      setNotice((err as Error)?.message || 'Unable to save user changes.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCompany = async () => {
    if (!editingCompany || busy) return;
    setBusy(true);
    try {
      const cleaned: Company = {
        ...editingCompany,
        pvPrefix:
          editingCompany.pvPrefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'CO',
      };
      await db.adminSaveCompany(cleaned.id, cleaned);
      setEditingCompany(null);
      await onDataChanged();
      setNotice(`Updated company details for ${cleaned.name}.`);
    } catch (err: unknown) {
      setNotice((err as Error)?.message || 'Unable to save company details.');
    } finally {
      setBusy(false);
    }
  };

  const handleCompanyLogoUpload = async (file: File | null) => {
    if (!file || !editingCompany || logoUploading) return;
    setLogoUploading(true);
    try {
      const updated = await db.adminUploadCompanyLogo(editingCompany.id, file);
      setEditingCompany((prev) =>
        prev ? { ...prev, logo: updated.logo, logoStoragePath: updated.logoStoragePath } : prev,
      );
      await onDataChanged();
      setNotice(`Uploaded new logo for ${updated.name}.`);
    } catch (err: unknown) {
      setNotice((err as Error)?.message || 'Unable to upload company logo.');
    } finally {
      setLogoUploading(false);
    }
  };

  const handleSaveSettings = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const nextSettings: AppSettings = {
        ...settingsDraft,
        approvalThreshold: Number(settingsDraft.approvalThreshold) || 2000,
        reminderDays: Math.max(1, Number(settingsDraft.reminderDays) || 3),
        escalationDays: Math.max(1, Number(settingsDraft.escalationDays) || 7),
        maxReceiptAgeDays: Math.max(1, Number(settingsDraft.maxReceiptAgeDays) || 90),
        mileageRatePerKm: Math.max(0.05, Number(settingsDraft.mileageRatePerKm) || 0.6),
        allowedEmailDomains: domainsInput
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      };

      await db.adminSaveSettings(nextSettings, categoriesDraft);
      await onDataChanged();
      setNotice(
        'Settings saved and written to the audit log. Threshold changes apply to newly submitted claims only.',
      );
    } catch (err: unknown) {
      setNotice((err as Error)?.message || 'Unable to save settings.');
    } finally {
      setBusy(false);
    }
  };

  const handlePurgeDemoData = async () => {
    if (busy || purgeConfirmText.trim() !== 'DELETE DEMO DATA') return;
    setPurgeError('');
    setBusy(true);
    try {
      const res = await db.purgeDemoData(purgeConfirmText.trim());
      setPurgePreview({ counts: res.deleted, alreadyPurged: true });
      setPurgeConfirmText('');
      await onDataChanged();
      setNotice(
        `Demo data purged (${res.deleted.users} users, ${res.deleted.claims} claims, ${res.deleted.paymentVouchers} PVs, ${res.deleted.receiptFiles} receipt files).`,
      );
    } catch (err: unknown) {
      setPurgeError((err as Error)?.message || 'Unable to purge demo data.');
    } finally {
      setBusy(false);
    }
  };

  const getCompanyName = (id: string) =>
    snapshot.companies.find((c) => c.id === id)?.name || '';
  const getDeptName = (id: string) =>
    snapshot.departments.find((d) => d.id === id)?.name || '';

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Admin Console &amp; Settings</h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage staff sign-ups, roles, companies, approval thresholds, and categories. Admin has no claim approval rights.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 max-w-full overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'signups', label: `Pending Sign-ups (${pendingUsers.length})` },
            { id: 'users', label: `Users (${activeOrInactiveUsers.length})` },
            { id: 'companies', label: `Companies (${snapshot.companies.length})` },
            { id: 'settings', label: 'Portal Settings' },
            { id: 'audit', label: `Audit Trail (${snapshot.auditLogs.length})` },
          ] as Array<{ id: AdminTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              setNotice('');
            }}
            className={`shrink-0 rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium whitespace-nowrap ${
              tab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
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

      {!hasGroupCfo && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">No Group CFO assigned:</span> No active user currently
            holds the <span className="font-mono font-semibold">GROUP_CFO</span> role. Claims
            cannot complete without a final approver.
          </div>
        </div>
      )}

      {/* TAB 1: PENDING SIGN-UPS */}
      {tab === 'signups' && (
        <div className="space-y-4">
          {pendingUsers.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No pending staff registrations awaiting approval.
            </div>
          ) : (
            pendingUsers.map((u) => (
              <div
                key={u.id}
                className="rounded-lg border border-slate-200 bg-white p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="text-base font-bold text-slate-900">
                    {u.fullName}{' '}
                    <span className="font-mono text-xs font-normal text-slate-500">
                      ({u.icOrStaffNo})
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 break-all">
                    {u.email} · {u.mobile} · Registered {formatDateTimeDMY(u.createdAt)}
                  </div>
                  <div className="text-xs text-slate-700 break-words">
                    Company: <span className="font-semibold">{getCompanyName(u.companyId)}</span> ·
                    Department: <span className="font-semibold">{getDeptName(u.departmentId)}</span> ·
                    Bank: {u.bankName} ({u.bankAccountNo})
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openUserEditor(u)}
                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Assign Roles / Dept
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleApproveSignup(u, false)}
                    className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleApproveSignup(u, true)}
                    className="inline-flex items-center gap-1 rounded-md bg-teal-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-950 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve Account
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 2: USERS */}
      {tab === 'users' && (
        <div className="space-y-4">
          {(deptsWithoutHod.length > 0 || companiesWithoutHead.length > 0 || !hasGroupCfo) && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-2 text-xs text-amber-950">
              <div className="flex items-center gap-2 font-semibold text-sm text-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                Approval Role Assignments Incomplete
              </div>
              <ul className="list-disc pl-5 space-y-1">
                {!hasGroupCfo && (
                  <li>
                    No user has the Group CFO role — claims cannot complete without a final approver.
                  </li>
                )}
                {companiesWithoutHead.map((comp) => (
                  <li key={comp.id}>
                    {comp.name} has no Company Head — claims above threshold from this company will
                    skip the Company Head step.
                  </li>
                ))}
                {deptsWithoutHod.map((dept) => (
                  <li key={dept.id}>
                    {dept.name} ({getCompanyName(dept.companyId)}) has no HOD — claims from this
                    department will skip the HOD step.
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            {/* Mobile Users Cards (<768px) */}
            <div className="md:hidden divide-y divide-slate-200">
              {activeOrInactiveUsers.map((u) => (
                <div key={u.id} className="p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm text-slate-900 truncate">
                        {u.fullName}
                      </div>
                      <div className="font-mono text-xs text-slate-500 truncate">
                        {u.email} · {u.icOrStaffNo}
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${
                        u.status === 'ACTIVE'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-slate-100 text-slate-600'
                      }`}
                    >
                      {u.status}
                    </span>
                  </div>

                  <div className="text-xs text-slate-700">
                    <div>{getCompanyName(u.companyId)}</div>
                    <div className="text-slate-500">{getDeptName(u.departmentId)}</div>
                  </div>

                  <div className="text-xs text-slate-600">
                    Roles: {u.roles.map((r) => r.replace(/_/g, ' ')).join(', ')}
                  </div>

                  <div className="pt-1 flex justify-end border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => openUserEditor(u)}
                      className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-slate-50"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Users Table (>=768px) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Staff</th>
                    <th className="px-4 py-3">Company / Dept</th>
                    <th className="px-4 py-3">Roles</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeOrInactiveUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3">
                        <div className="font-semibold text-slate-900">{u.fullName}</div>
                        <div className="font-mono text-xs text-slate-500">
                          {u.email} · {u.icOrStaffNo}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <div>{getCompanyName(u.companyId)}</div>
                        <div className="text-slate-500">{getDeptName(u.departmentId)}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {u.roles.map((r) => r.replace(/_/g, ' ')).join(', ')}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 text-xs font-medium ${
                            u.status === 'ACTIVE'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-slate-100 text-slate-600'
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openUserEditor(u)}
                          className="text-xs font-semibold text-teal-800 hover:underline"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: COMPANIES */}
      {tab === 'companies' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {snapshot.companies.map((c) => (
            <div
              key={c.id}
              className="rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4"
            >
              <div className="flex items-start gap-4">
                <CompanyLogo company={c} size={48} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-slate-900 truncate min-w-0">{c.name}</h3>
                    <span className="font-mono text-xs font-semibold text-teal-900 shrink-0">
                      Prefix: {c.pvPrefix}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">Reg. No.: {c.registrationNo}</div>
                  <div className="text-xs text-slate-600 leading-relaxed">{c.address}</div>
                  <div className="text-xs text-slate-500">
                    Tel: {c.phone} · Email: {c.email}
                  </div>
                </div>
              </div>
              <div className="flex justify-end border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingCompany({ ...c, bankAccounts: [...c.bankAccounts] })}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Edit Company &amp; Logo
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 4: PORTAL SETTINGS */}
      {tab === 'settings' && (
        <div className="space-y-6 max-w-4xl">
          <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
            <h2 className="text-base font-semibold text-slate-900">
              Approval Routing &amp; Policy Parameters
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Company Head Approval Threshold (RM)
                </label>
                <input
                  type="number"
                  step="50"
                  min="0"
                  value={settingsDraft.approvalThreshold}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      approvalThreshold: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Applies to claims submitted after saving.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Alternate Final Approver (for Group CFO claims)
                </label>
                <select
                  value={settingsDraft.alternateFinalApproverId}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      alternateFinalApproverId: e.target.value,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Not set — choose an approver</option>
                  {snapshot.users
                    .filter((u) => u.status === 'ACTIVE' && !u.roles.includes('GROUP_CFO'))
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({u.roles.join(', ')})
                      </option>
                    ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  This person cannot also do the finance check on the Group CFO&apos;s claims.
                </p>
                {(() => {
                  const activeCfoOfficeUsers = snapshot.users.filter(
                    (u) => u.status === 'ACTIVE' && u.roles.includes('CFO_OFFICE'),
                  );
                  const chosenAlt = snapshot.users.find(
                    (u) => u.id === settingsDraft.alternateFinalApproverId,
                  );
                  const isSoleCfoOffice = Boolean(
                    chosenAlt &&
                      chosenAlt.roles.includes('CFO_OFFICE') &&
                      activeCfoOfficeUsers.filter((u) => u.id !== chosenAlt.id).length === 0,
                  );
                  if (!isSoleCfoOffice) return null;
                  return (
                    <div className="mt-1.5 flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-700" />
                      <span>
                        {chosenAlt?.fullName} holds the CFO Office role and is currently the only active CFO Office user. Group CFO claims cannot complete unless another CFO Office user is added or a different alternate final approver is selected.
                      </span>
                    </div>
                  );
                })()}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Mileage Rate per km (RM) — to be confirmed
                </label>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={settingsDraft.mileageRatePerKm}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      mileageRatePerKm: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
                <p className="mt-1 text-[11px] text-amber-800">
                  Placeholder rate (to be confirmed by management)
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Max Receipt Age (Days)
                </label>
                <input
                  type="number"
                  min="1"
                  value={settingsDraft.maxReceiptAgeDays}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      maxReceiptAgeDays: parseInt(e.target.value, 10) || 90,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reminder Threshold (Days Waiting)
                </label>
                <input
                  type="number"
                  min="1"
                  value={settingsDraft.reminderDays}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      reminderDays: parseInt(e.target.value, 10) || 3,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Escalation Threshold (Days Waiting)
                </label>
                <input
                  type="number"
                  min="1"
                  value={settingsDraft.escalationDays}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      escalationDays: parseInt(e.target.value, 10) || 7,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Allowed Sign-up Email Domains (comma-separated; leave empty to allow any)
                </label>
                <input
                  type="text"
                  value={domainsInput}
                  onChange={(e) => setDomainsInput(e.target.value)}
                  placeholder="e.g. wanggroup.my, ingwang.com.my"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>
          </div>

          {/* Categories & Optional Per-Category Limits */}
          <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              Expense Categories &amp; Optional Per-Line Limits (RM)
            </h2>
            <div className="divide-y divide-slate-100">
              {categoriesDraft.map((cat, idx) => (
                <div
                  key={cat.id}
                  className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={cat.active}
                      onChange={(e) =>
                        setCategoriesDraft((prev) =>
                          prev.map((c, i) =>
                            i === idx ? { ...c, active: e.target.checked } : c,
                          ),
                        )
                      }
                      className="h-4 w-4 rounded border-slate-300 text-teal-800 shrink-0"
                    />
                    <span className={`truncate ${cat.active ? 'font-medium text-slate-900' : 'text-slate-400'}`}>
                      {cat.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs text-slate-500">Limit (RM):</span>
                    <input
                      type="number"
                      min="0"
                      step="10"
                      placeholder="No limit"
                      value={cat.limitRM ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        setCategoriesDraft((prev) =>
                          prev.map((c, i) =>
                            i === idx
                              ? { ...c, limitRM: raw === '' ? null : parseFloat(raw) || 0 }
                              : c,
                          ),
                        );
                      }}
                      className="w-28 rounded border border-slate-300 px-2.5 py-1 text-xs font-mono"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveSettings}
              className="inline-flex items-center gap-2 rounded-md bg-teal-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-950 disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Save Settings (Logged to Audit Trail)
            </button>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">System status</h2>
              <button
                type="button"
                disabled={diagnosticsLoading}
                onClick={() => {
                  setDiagnosticsLoading(true);
                  setDiagnosticsError('');
                  db.getAdminDiagnostics()
                    .then((res) => setDiagnostics(res))
                    .catch((err: unknown) =>
                      setDiagnosticsError((err as Error)?.message || 'Unable to refresh status.'),
                    )
                    .finally(() => setDiagnosticsLoading(false));
                }}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {diagnosticsLoading ? 'Checking...' : 'Re-check'}
              </button>
            </div>

            {diagnosticsLoading && !diagnostics ? (
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Checking Google Cloud &amp; Firebase connectivity...
              </div>
            ) : diagnosticsError ? (
              <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                {diagnosticsError}
              </div>
            ) : diagnostics ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {[
                    { label: 'Firebase server config', ok: diagnostics.firebaseConfigured },
                    { label: 'Firestore reachable (settings/app)', ok: diagnostics.firestoreReachable },
                    { label: 'Cloud Storage bucket reachable', ok: diagnostics.storageReachable },
                    { label: 'Bootstrap admin email configured', ok: diagnostics.bootstrapEmailConfigured },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2"
                    >
                      <span className="font-medium text-slate-700">{item.label}</span>
                      {item.ok ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircle className="h-4 w-4 shrink-0 text-red-600" />
                      )}
                    </div>
                  ))}
                </div>
                <div className="text-xs text-slate-600">
                  <span className="font-medium text-slate-700">Runtime service account:</span>{' '}
                  <span className="font-mono text-slate-800 break-all">
                    {diagnostics.serviceAccountEmail || 'Not detected (local / non-GCP environment)'}
                  </span>
                </div>
              </div>
            ) : null}
          </div>

          {!alreadyPurged && (
            <div className="rounded-lg border border-red-200 bg-red-50/60 p-6 space-y-4">
              <div className="flex items-start gap-3">
                <Trash2 className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-base font-semibold text-red-950">
                    Clean Legacy Demo Data (One-Off Live Cutover)
                  </h2>
                  <p className="mt-1 text-xs text-red-900">
                    Removes any leftover demo records (old <span className="font-mono">usr-</span>,{' '}
                    <span className="font-mono">clm-</span>, <span className="font-mono">pv-</span>,{' '}
                    <span className="font-mono">ntf-</span>, <span className="font-mono">aud-</span>{' '}
                    seed IDs and their receipt files) without touching reference data or real signed-up users.
                  </p>
                </div>
              </div>

              {purgeLoading ? (
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Checking database for legacy demo records...
                </div>
              ) : purgePreview ? (
                <div className="rounded-md border border-red-200 bg-white px-4 py-3 text-xs text-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div>
                    Demo users: <span className="font-mono font-bold">{purgePreview.counts.users}</span>
                  </div>
                  <div>
                    Demo claims: <span className="font-mono font-bold">{purgePreview.counts.claims}</span>
                  </div>
                  <div>
                    Demo PVs: <span className="font-mono font-bold">{purgePreview.counts.paymentVouchers}</span>
                  </div>
                  <div>
                    Notifications: <span className="font-mono font-bold">{purgePreview.counts.notifications}</span>
                  </div>
                  <div>
                    Demo audit logs: <span className="font-mono font-bold">{purgePreview.counts.auditLogs}</span>
                  </div>
                  <div>
                    Receipt files: <span className="font-mono font-bold">{purgePreview.counts.receiptFiles}</span>
                  </div>
                </div>
              ) : null}

              {purgeError && (
                <div className="rounded border border-red-300 bg-red-100 px-3 py-2 text-xs text-red-900">
                  {purgeError}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <input
                  type="text"
                  value={purgeConfirmText}
                  onChange={(e) => setPurgeConfirmText(e.target.value)}
                  placeholder="Type DELETE DEMO DATA to confirm"
                  className="flex-1 rounded-md border border-red-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                />
                <button
                  type="button"
                  disabled={busy || purgeConfirmText.trim() !== 'DELETE DEMO DATA'}
                  onClick={handlePurgeDemoData}
                  className="inline-flex items-center justify-center gap-2 rounded-md bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Purge Demo Data
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: GLOBAL AUDIT TRAIL */}
      {tab === 'audit' && <AuditTimeline logs={snapshot.auditLogs} />}

      {/* User Edit Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-bold text-slate-900">
                Edit User — {editingUser.fullName}
              </h3>
              <p className="text-xs text-slate-500">{editingUser.email}</p>
            </div>

            <div className="p-5 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
                  <select
                    value={editingUser.companyId}
                    onChange={(e) => {
                      const newComp = e.target.value;
                      const firstDept = snapshot.departments.find((d) => d.companyId === newComp);
                      setEditingUser({
                        ...editingUser,
                        companyId: newComp,
                        departmentId: firstDept?.id || '',
                      });
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    {snapshot.companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Department
                  </label>
                  <select
                    value={editingUser.departmentId}
                    onChange={(e) =>
                      setEditingUser({ ...editingUser, departmentId: e.target.value })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    {snapshot.departments
                      .filter((d) => d.companyId === editingUser.companyId)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Roles</label>
                <div className="grid grid-cols-2 gap-2">
                  {ALL_ROLES.map((role) => {
                    const checked = editingUser.roles.includes(role);
                    return (
                      <label
                        key={role}
                        className="flex items-center gap-2 rounded border border-slate-200 px-2.5 py-1.5 text-xs cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const nextRoles = e.target.checked
                              ? [...editingUser.roles, role]
                              : editingUser.roles.filter((r) => r !== role);
                            setEditingUser({ ...editingUser, roles: nextRoles });
                          }}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-teal-800"
                        />
                        <span>{role.replace(/_/g, ' ')}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {editingUser.roles.includes('HOD') && (
                <label className="flex items-center gap-2 text-xs font-medium text-teal-900">
                  <input
                    type="checkbox"
                    checked={setAsHodChecked}
                    onChange={(e) => setSetAsHodChecked(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-teal-800"
                  />
                  <span>Assign as primary Head of Department for this department</span>
                </label>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Account Status
                </label>
                <select
                  value={editingUser.status}
                  onChange={(e) =>
                    setEditingUser({
                      ...editingUser,
                      status: e.target.value as User['status'],
                    })
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                  <option value="DEACTIVATED">DEACTIVATED</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 rounded-b-lg">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveEditedUser}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-900 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-950 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save User
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Company Edit Modal */}
      {editingCompany && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-bold text-slate-900">Edit Company Details</h3>
            </div>
            <div className="p-5 space-y-3.5 text-sm">
              <div className="flex items-center gap-4">
                <CompanyLogo company={editingCompany} size={52} />
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                  {logoUploading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {logoUploading ? 'Uploading...' : 'Upload Letterhead Logo'}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={logoUploading}
                    className="hidden"
                    onChange={(e) => {
                      void handleCompanyLogoUpload(e.target.files?.[0] || null);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Company Name
                  </label>
                  <input
                    type="text"
                    value={editingCompany.name}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, name: e.target.value })
                    }
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    PV Prefix
                  </label>
                  <input
                    type="text"
                    value={editingCompany.pvPrefix}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, pvPrefix: e.target.value })
                    }
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm font-mono uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Registration No.
                </label>
                <input
                  type="text"
                  value={editingCompany.registrationNo}
                  onChange={(e) =>
                    setEditingCompany({ ...editingCompany, registrationNo: e.target.value })
                  }
                  className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <textarea
                  rows={2}
                  value={editingCompany.address}
                  onChange={(e) =>
                    setEditingCompany({ ...editingCompany, address: e.target.value })
                  }
                  className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={editingCompany.phone}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, phone: e.target.value })
                    }
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="text"
                    value={editingCompany.email}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, email: e.target.value })
                    }
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 rounded-b-lg">
              <button
                type="button"
                onClick={() => setEditingCompany(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || logoUploading}
                onClick={handleSaveCompany}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-900 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-950 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Company
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
