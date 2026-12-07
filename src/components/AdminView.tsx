import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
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
import { readFileAsDataUrl } from '../services/receiptAi';
import { formatDateTimeDMY } from '../domain/formatters';
import { CompanyLogo } from './StatusBadge';
import { AuditTimeline } from './AuditTimeline';
import { ConfirmModal } from './ConfirmModal';

interface AdminViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  onDataChanged: () => void;
  onResetComplete: () => void;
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
  currentUser,
  snapshot,
  onDataChanged,
  onResetComplete,
}: AdminViewProps) {
  const [tab, setTab] = useState<AdminTab>('signups');
  const [notice, setNotice] = useState('');
  const [resetModalOpen, setResetModalOpen] = useState(false);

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

  const pendingUsers = snapshot.users.filter((u) => u.status === 'PENDING_APPROVAL');
  const activeOrInactiveUsers = snapshot.users.filter(
    (u) => u.status !== 'PENDING_APPROVAL',
  );

  const openUserEditor = (u: User) => {
    setEditingUser({ ...u, roles: [...u.roles] });
    const dept = snapshot.departments.find((d) => d.id === u.departmentId);
    setSetAsHodChecked(dept?.hodUserId === u.id);
  };

  const handleApproveSignup = (u: User, approve: boolean) => {
    const nextStatus = approve ? 'ACTIVE' : 'REJECTED';
    const nextUser: User = { ...u, status: nextStatus };
    db.saveUser(nextUser);

    if (approve && u.roles.includes('HOD')) {
      const dept = snapshot.departments.find((d) => d.id === u.departmentId);
      if (dept) {
        db.saveDepartment({ ...dept, hodUserId: u.id });
      }
    }

    db.appendAuditLog({
      userId: currentUser.id,
      userName: currentUser.fullName,
      action: approve ? 'SIGNUP_APPROVED' : 'SIGNUP_REJECTED',
      entityType: 'USER',
      entityId: u.id,
      before: { status: u.status },
      after: {
        status: nextStatus,
        companyId: u.companyId,
        departmentId: u.departmentId,
        roles: u.roles,
      },
      comment: approve
        ? `Approved staff sign-up for ${u.fullName}.`
        : `Rejected sign-up for ${u.fullName}.`,
    });

    if (approve) {
      db.addNotification({
        userId: u.id,
        title: 'Your Wang Group Claims account has been approved',
        message: 'You can now sign in and submit out-of-pocket expense claims.',
        emailPreviewNote: `Email would be sent to ${u.email}`,
        entityType: 'USER',
        entityId: u.id,
      });
    }

    onDataChanged();
    setNotice(
      approve
        ? `Approved ${u.fullName} (${u.email}). They can now log in.`
        : `Rejected registration for ${u.fullName}.`,
    );
  };

  const handleSaveEditedUser = () => {
    if (!editingUser) return;
    const prevUser = snapshot.users.find((u) => u.id === editingUser.id);
    const roles = editingUser.roles.length > 0 ? editingUser.roles : (['EMPLOYEE'] as Role[]);
    const finalUser: User = { ...editingUser, roles };
    db.saveUser(finalUser);

    const dept = snapshot.departments.find((d) => d.id === finalUser.departmentId);
    if (dept) {
      if (setAsHodChecked && finalUser.roles.includes('HOD')) {
        db.saveDepartment({ ...dept, hodUserId: finalUser.id });
      } else if (!setAsHodChecked && dept.hodUserId === finalUser.id) {
        db.saveDepartment({ ...dept, hodUserId: null });
      }
    }

    db.appendAuditLog({
      userId: currentUser.id,
      userName: currentUser.fullName,
      action: 'USER_UPDATED',
      entityType: 'USER',
      entityId: finalUser.id,
      before: prevUser
        ? {
            companyId: prevUser.companyId,
            departmentId: prevUser.departmentId,
            roles: prevUser.roles,
            status: prevUser.status,
          }
        : undefined,
      after: {
        companyId: finalUser.companyId,
        departmentId: finalUser.departmentId,
        roles: finalUser.roles,
        status: finalUser.status,
        assignedAsDeptHOD: setAsHodChecked,
      },
      comment: `Updated user assignment & roles for ${finalUser.fullName}.`,
    });

    setEditingUser(null);
    onDataChanged();
    setNotice(`Saved changes for ${finalUser.fullName}.`);
  };

  const handleSaveCompany = () => {
    if (!editingCompany) return;
    const prev = snapshot.companies.find((c) => c.id === editingCompany.id);
    const cleaned: Company = {
      ...editingCompany,
      pvPrefix: editingCompany.pvPrefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'CO',
    };
    db.saveCompany(cleaned);
    db.appendAuditLog({
      userId: currentUser.id,
      userName: currentUser.fullName,
      action: 'COMPANY_UPDATED',
      entityType: 'COMPANY',
      entityId: cleaned.id,
      before: prev
        ? {
            name: prev.name,
            registrationNo: prev.registrationNo,
            pvPrefix: prev.pvPrefix,
            phone: prev.phone,
            email: prev.email,
          }
        : undefined,
      after: {
        name: cleaned.name,
        registrationNo: cleaned.registrationNo,
        pvPrefix: cleaned.pvPrefix,
        phone: cleaned.phone,
        email: cleaned.email,
      },
      comment: `Updated company details for ${cleaned.name}.`,
    });
    setEditingCompany(null);
    onDataChanged();
    setNotice(`Updated company details for ${cleaned.name}.`);
  };

  const handleCompanyLogoUpload = async (file: File | null) => {
    if (!file || !editingCompany) return;
    const dataUrl = await readFileAsDataUrl(file);
    setEditingCompany({ ...editingCompany, logo: dataUrl });
  };

  const handleSaveSettings = () => {
    const prevSettings = snapshot.settings;
    const prevCategories = snapshot.categories;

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

    db.saveSettings(nextSettings);
    db.saveCategories(categoriesDraft);

    db.appendAuditLog({
      userId: currentUser.id,
      userName: currentUser.fullName,
      action: 'SETTINGS_UPDATED',
      entityType: 'SETTINGS',
      entityId: 'portal-settings',
      before: {
        settings: prevSettings,
        categoryLimits: prevCategories.map((c) => ({ name: c.name, limitRM: c.limitRM })),
      },
      after: {
        settings: nextSettings,
        categoryLimits: categoriesDraft.map((c) => ({ name: c.name, limitRM: c.limitRM })),
      },
      comment: 'Portal settings updated. Routing threshold applies to newly submitted claims only.',
    });

    onDataChanged();
    setNotice(
      'Settings saved and written to the audit log. Threshold changes apply to newly submitted claims only.',
    );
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
            Manage staff sign-ups, roles, companies, approval thresholds, categories, and demo data. Admin has no claim approval rights.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setResetModalOpen(true)}
          className="inline-flex items-center gap-2 rounded-md border border-red-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-red-700 hover:bg-red-50"
        >
          <RotateCcw className="h-4 w-4" />
          Reset demo data
        </button>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-fit">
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
            className={`rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium whitespace-nowrap ${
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
                <div className="space-y-1">
                  <div className="text-base font-bold text-slate-900">
                    {u.fullName}{' '}
                    <span className="font-mono text-xs font-normal text-slate-500">
                      ({u.icOrStaffNo})
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">
                    {u.email} · {u.mobile} · Registered {formatDateTimeDMY(u.createdAt)}
                  </div>
                  <div className="text-xs text-slate-700">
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
                    onClick={() => handleApproveSignup(u, false)}
                    className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApproveSignup(u, true)}
                    className="inline-flex items-center gap-1 rounded-md bg-teal-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-950"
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
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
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
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-slate-900 truncate">{c.name}</h3>
                    <span className="font-mono text-xs font-semibold text-teal-900">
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
                  <div className="flex items-center gap-3">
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
                      className="h-4 w-4 rounded border-slate-300 text-teal-800"
                    />
                    <span className={cat.active ? 'font-medium text-slate-900' : 'text-slate-400'}>
                      {cat.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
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
              onClick={handleSaveSettings}
              className="rounded-md bg-teal-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-950"
            >
              Save Settings (Logged to Audit Trail)
            </button>
          </div>
        </div>
      )}

      {/* TAB 5: GLOBAL AUDIT TRAIL */}
      {tab === 'audit' && <AuditTimeline logs={snapshot.auditLogs} />}

      {/* User Edit Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-xl">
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
                onClick={handleSaveEditedUser}
                className="rounded-md bg-teal-900 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-950"
              >
                Save User
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Company Edit Modal */}
      {editingCompany && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-bold text-slate-900">Edit Company Details</h3>
            </div>
            <div className="p-5 space-y-3.5 text-sm">
              <div className="flex items-center gap-4">
                <CompanyLogo company={editingCompany} size={52} />
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                  <Upload className="h-3.5 w-3.5" />
                  Upload Letterhead Logo
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleCompanyLogoUpload(e.target.files?.[0] || null)}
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
                onClick={handleSaveCompany}
                className="rounded-md bg-teal-900 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-950"
              >
                Save Company
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Demo Data Confirmation Modal */}
      <ConfirmModal
        open={resetModalOpen}
        title="Reset Demo Data"
        description="This will restore all companies, users, seeded claims, Payment Vouchers, GL accounts, and settings back to the initial demonstration state. Any unsaved changes made during your demo will be cleared."
        confirmLabel="Reset Demo Data"
        variant="danger"
        onConfirm={() => {
          db.resetDemoData();
          setResetModalOpen(false);
          onResetComplete();
        }}
        onClose={() => setResetModalOpen(false)}
      />
    </div>
  );
}
