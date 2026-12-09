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
  User,
} from '../types';
import * as db from '../services/db';
import { CompanyLogo } from './StatusBadge';
import { AuditTimeline } from './AuditTimeline';

interface AdminViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  onDataChanged: () => void | Promise<void>;
}

type AdminTab = 'companies' | 'settings' | 'audit';

export function AdminView({
  snapshot,
  onDataChanged,
}: AdminViewProps) {
  const [tab, setTab] = useState<AdminTab>('companies');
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
  const [receiptAiTesting, setReceiptAiTesting] = useState(false);
  const [receiptAiTestResult, setReceiptAiTestResult] = useState<{
    ok: boolean;
    modelUsed?: string;
    error?: string;
  } | null>(null);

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
    <div className="space-y-6 md:space-y-8 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="type-large-title text-label">Admin Console &amp; Settings</h1>
          <p className="mt-1.5 type-callout">
            Manage companies, approval thresholds, expense categories, and system settings. Admin has no claim approval rights.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 rounded-[12px] bg-fill p-1 max-w-full overflow-x-auto no-scrollbar">
        {(
          [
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

      {/* TAB 1: COMPANIES */}
      {tab === 'companies' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {snapshot.companies.map((c) => (
            <div
              key={c.id}
              className="apple-card p-5 md:p-6 flex flex-col justify-between gap-4"
            >
              <div className="flex items-start gap-4">
                <CompanyLogo company={c} size={48} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[17px] font-semibold text-label truncate min-w-0">{c.name}</h3>
                    <span className="font-mono text-[12px] font-semibold text-accent shrink-0">
                      Prefix: {c.pvPrefix}
                    </span>
                  </div>
                  <div className="text-[13px] text-label-secondary">Reg. No.: {c.registrationNo}</div>
                  <div className="text-[13px] text-label-secondary leading-relaxed">{c.address}</div>
                  <div className="text-[12px] text-label-secondary">
                    Tel: {c.phone} · Email: {c.email}
                  </div>
                </div>
              </div>
              <div className="flex justify-end border-t border-separator/60 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingCompany({ ...c, bankAccounts: [...c.bankAccounts] })}
                  className="apple-btn-secondary"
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
          <div className="apple-card p-6 space-y-5">
            <h2 className="type-headline text-label">
              Approval Routing &amp; Policy Parameters
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-[13px] font-medium text-label mb-1.5">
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
                  className="apple-input tabular-nums"
                />
                <p className="mt-1.5 text-[12px] text-label-secondary">
                  Applies to claims submitted after saving.
                </p>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-label mb-1.5">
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
                  className="apple-input"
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
                <p className="mt-1.5 text-[12px] text-label-secondary">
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
                    <div className="mt-2 flex items-start gap-2 rounded-[12px] bg-warning-tint px-3 py-2 text-[12px] text-label">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-warning" strokeWidth={1.75} />
                      <span>
                        {chosenAlt?.fullName} holds the CFO Office role and is currently the only active CFO Office user. Group CFO claims cannot complete unless another CFO Office user is added or a different alternate final approver is selected.
                      </span>
                    </div>
                  );
                })()}
              </div>

              <div>
                <label className="block text-[13px] font-medium text-label mb-1.5">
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
                  className="apple-input tabular-nums"
                />
                <p className="mt-1.5 text-[12px] text-warning">
                  Placeholder rate (to be confirmed by management)
                </p>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-label mb-1.5">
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
                  className="apple-input tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-label mb-1.5">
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
                  className="apple-input tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-label mb-1.5">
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
                  className="apple-input tabular-nums"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-[13px] font-medium text-label mb-1.5">
                  Allowed Sign-up Email Domains (comma-separated; leave empty to allow any)
                </label>
                <input
                  type="text"
                  value={domainsInput}
                  onChange={(e) => setDomainsInput(e.target.value)}
                  placeholder="e.g. tjwang.com.my"
                  className="apple-input"
                />
              </div>
            </div>
          </div>

          {/* Categories & Optional Per-Category Limits */}
          <div className="apple-card p-6 space-y-4">
            <h2 className="type-headline text-label">
              Expense Categories &amp; Optional Per-Line Limits (RM)
            </h2>
            <div className="divide-y divide-separator/60">
              {categoriesDraft.map((cat, idx) => (
                <div
                  key={cat.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-3 text-[14px]"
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
                      className="h-4 w-4 rounded accent-accent shrink-0"
                    />
                    <span className={`truncate ${cat.active ? 'font-medium text-label' : 'text-label-tertiary'}`}>
                      {cat.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[12px] text-label-secondary">Limit (RM):</span>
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
                      className="apple-input !w-28 !h-10 tabular-nums"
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
              className="apple-btn-primary"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Save Settings (Logged to Audit Trail)
            </button>
          </div>

          <div className="apple-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="type-headline text-label">System status</h2>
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
                className="apple-btn-secondary !min-h-[36px] !px-4 !text-[13px]"
              >
                {diagnosticsLoading ? 'Checking...' : 'Re-check'}
              </button>
            </div>

            {diagnosticsLoading && !diagnostics ? (
              <div className="flex items-center gap-2 text-[13px] text-label-secondary">
                <Loader2 className="h-4 w-4 animate-spin" />
                Checking Google Cloud &amp; Firebase connectivity...
              </div>
            ) : diagnosticsError ? (
              <div className="rounded-[12px] bg-danger-tint px-4 py-3 text-[13px] text-danger">
                {diagnosticsError}
              </div>
            ) : diagnostics ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                  {[
                    { label: 'Firebase server config', ok: diagnostics.firebaseConfigured },
                    { label: 'Firestore reachable (settings/app)', ok: diagnostics.firestoreReachable },
                    { label: 'Cloud Storage bucket reachable', ok: diagnostics.storageReachable },
                    { label: 'Bootstrap admin email configured', ok: diagnostics.bootstrapEmailConfigured },
                    { label: 'Firebase login management', ok: diagnostics.firebaseLoginManagementReachable },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between rounded-[12px] bg-canvas px-4 py-3"
                    >
                      <span className="font-medium text-label">{item.label}</span>
                      {item.ok ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-success" strokeWidth={1.75} />
                      ) : (
                        <XCircle className="h-4 w-4 shrink-0 text-danger" strokeWidth={1.75} />
                      )}
                    </div>
                  ))}
                </div>
                {diagnostics.storageError && (
                  <div className="rounded-[12px] bg-danger-tint px-4 py-3 text-[13px] text-danger">
                    {diagnostics.storageError}
                  </div>
                )}
                {diagnostics.receiptAi && (
                  <div className="rounded-[12px] bg-canvas px-4 py-3.5 space-y-2.5 text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-medium text-label">Receipt AI</span>
                        {diagnostics.receiptAi.apiKeyConfigured ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-success" strokeWidth={1.75} />
                        ) : (
                          <XCircle className="h-4 w-4 shrink-0 text-danger" strokeWidth={1.75} />
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={receiptAiTesting}
                        onClick={() => {
                          setReceiptAiTesting(true);
                          setReceiptAiTestResult(null);
                          db.testAdminReceiptAi()
                            .then((res) => setReceiptAiTestResult(res))
                            .catch((err: unknown) =>
                              setReceiptAiTestResult({
                                ok: false,
                                error:
                                  (err as Error)?.message || 'Unable to test Receipt AI.',
                              }),
                            )
                            .finally(() => setReceiptAiTesting(false));
                        }}
                        className="apple-btn-secondary !min-h-[34px] !px-3.5 !text-[12px]"
                      >
                        {receiptAiTesting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {receiptAiTesting ? 'Testing...' : 'Test receipt AI'}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-label-secondary">
                      <span>
                        GEMINI_API_KEY set:{' '}
                        <strong className="text-label">
                          {diagnostics.receiptAi.apiKeyConfigured ? 'Yes' : 'No'}
                        </strong>
                      </span>
                      <span>
                        Primary:{' '}
                        <span className="font-mono text-label">
                          {diagnostics.receiptAi.primaryModel}
                        </span>
                      </span>
                      <span>
                        Fallback:{' '}
                        <span className="font-mono text-label">
                          {diagnostics.receiptAi.fallbackModel}
                        </span>
                      </span>
                    </div>
                    {receiptAiTestResult && (
                      <div
                        className={`rounded-[10px] px-3 py-2 text-[12px] ${
                          receiptAiTestResult.ok
                            ? 'bg-success-tint text-success'
                            : 'bg-danger-tint text-danger'
                        }`}
                      >
                        {receiptAiTestResult.ok
                          ? `OK — model used: ${receiptAiTestResult.modelUsed}`
                          : receiptAiTestResult.error}
                      </div>
                    )}
                  </div>
                )}
                <div className="text-[13px] text-label-secondary">
                  <span className="font-medium text-label">Runtime service account:</span>{' '}
                  <span className="font-mono text-label break-all">
                    {diagnostics.serviceAccountEmail || 'Not detected (local / non-GCP environment)'}
                  </span>
                </div>
              </div>
            ) : null}
          </div>

          {!alreadyPurged && (
            <div className="rounded-[18px] bg-danger-tint p-6 space-y-4">
              <div className="flex items-start gap-3">
                <Trash2 className="h-5 w-5 text-danger shrink-0 mt-0.5" strokeWidth={1.75} />
                <div>
                  <h2 className="type-headline text-danger">
                    Clean Legacy Demo Data (One-Off Live Cutover)
                  </h2>
                  <p className="mt-1 text-[13px] text-label">
                    Removes any leftover demo records (old <span className="font-mono">usr-</span>,{' '}
                    <span className="font-mono">clm-</span>, <span className="font-mono">pv-</span>,{' '}
                    <span className="font-mono">ntf-</span>, <span className="font-mono">aud-</span>{' '}
                    seed IDs and their receipt files) without touching reference data or real signed-up users.
                  </p>
                </div>
              </div>

              {purgeLoading ? (
                <div className="flex items-center gap-2 text-[13px] text-label-secondary">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Checking database for legacy demo records...
                </div>
              ) : purgePreview ? (
                <div className="rounded-[12px] bg-surface px-4 py-3 text-[13px] text-label grid grid-cols-2 sm:grid-cols-3 gap-2 tabular-nums">
                  <div>
                    Demo users: <span className="font-semibold">{purgePreview.counts.users}</span>
                  </div>
                  <div>
                    Demo claims: <span className="font-semibold">{purgePreview.counts.claims}</span>
                  </div>
                  <div>
                    Demo PVs: <span className="font-semibold">{purgePreview.counts.paymentVouchers}</span>
                  </div>
                  <div>
                    Notifications: <span className="font-semibold">{purgePreview.counts.notifications}</span>
                  </div>
                  <div>
                    Demo audit logs: <span className="font-semibold">{purgePreview.counts.auditLogs}</span>
                  </div>
                  <div>
                    Receipt files: <span className="font-semibold">{purgePreview.counts.receiptFiles}</span>
                  </div>
                </div>
              ) : null}

              {purgeError && (
                <div className="rounded-[12px] bg-surface px-4 py-3 text-[13px] text-danger">
                  {purgeError}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <input
                  type="text"
                  value={purgeConfirmText}
                  onChange={(e) => setPurgeConfirmText(e.target.value)}
                  placeholder="Type DELETE DEMO DATA to confirm"
                  className="apple-input flex-1 font-mono"
                />
                <button
                  type="button"
                  disabled={busy || purgeConfirmText.trim() !== 'DELETE DEMO DATA'}
                  onClick={handlePurgeDemoData}
                  className="apple-btn-danger whitespace-nowrap shrink-0"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Purge Demo Data
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: GLOBAL AUDIT TRAIL */}
      {tab === 'audit' && <AuditTimeline logs={snapshot.auditLogs} />}

      {/* Company Edit Modal (Bottom Sheet on Phone, Centered Sheet on Desktop) */}
      {editingCompany && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40 backdrop-blur-sm md:p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-[24px] md:rounded-[24px] bg-surface shadow-2xl pb-safe">
            <div className="md:hidden flex justify-center pt-3">
              <span className="h-1 w-10 rounded-full bg-separator" aria-hidden="true" />
            </div>

            <div className="border-b border-separator/60 px-6 py-4">
              <h3 className="type-headline text-label">Edit Company Details</h3>
            </div>
            <div className="p-6 space-y-4 text-[14px]">
              <div className="flex items-center gap-4">
                <CompanyLogo company={editingCompany} size={52} />
                <label className="apple-btn-secondary cursor-pointer">
                  {logoUploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" strokeWidth={1.75} />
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-[13px] font-medium text-label mb-1.5">
                    Company Name
                  </label>
                  <input
                    type="text"
                    value={editingCompany.name}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, name: e.target.value })
                    }
                    className="apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-label mb-1.5">
                    PV Prefix
                  </label>
                  <input
                    type="text"
                    value={editingCompany.pvPrefix}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, pvPrefix: e.target.value })
                    }
                    className="apple-input font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-label mb-1.5">
                  Registration No.
                </label>
                <input
                  type="text"
                  value={editingCompany.registrationNo}
                  onChange={(e) =>
                    setEditingCompany({ ...editingCompany, registrationNo: e.target.value })
                  }
                  className="apple-input"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-label mb-1.5">Address</label>
                <textarea
                  rows={2}
                  value={editingCompany.address}
                  onChange={(e) =>
                    setEditingCompany({ ...editingCompany, address: e.target.value })
                  }
                  className="apple-textarea"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[13px] font-medium text-label mb-1.5">Phone</label>
                  <input
                    type="text"
                    value={editingCompany.phone}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, phone: e.target.value })
                    }
                    className="apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-label mb-1.5">Email</label>
                  <input
                    type="text"
                    value={editingCompany.email}
                    onChange={(e) =>
                      setEditingCompany({ ...editingCompany, email: e.target.value })
                    }
                    className="apple-input"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2.5 border-t border-separator/60 bg-canvas/50 px-6 py-4 rounded-b-[24px]">
              <button
                type="button"
                onClick={() => setEditingCompany(null)}
                className="apple-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || logoUploading}
                onClick={handleSaveCompany}
                className="apple-btn-primary"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Company
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
