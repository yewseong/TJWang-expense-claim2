import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Search,
  UserCheck,
  Users as UsersIcon,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AccountStatus,
  AuditLogEntry,
  PortalDatabase,
  Role,
  User,
} from '../types';
import * as db from '../services/db';
import { formatDateTimeDMY } from '../domain/formatters';
import { IcNumberInput } from './IcNumberInput';
import {
  canManageUsers,
  canViewTeam,
  hasRole,
  isInUserTeam,
} from '../domain/permissions';

interface UserManagementViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  onDataChanged: () => void | Promise<void>;
  onViewMemberClaims: (member: User) => void;
}

type ManageTab = 'PENDING_APPROVAL' | 'ACTIVE' | 'DEACTIVATED' | 'REJECTED' | 'REMOVED';

const ALL_ROLES: Role[] = [
  'EMPLOYEE',
  'HOD',
  'COMPANY_HEAD',
  'CFO_OFFICE',
  'GROUP_CFO',
  'ADMIN',
];

const ROLE_LABELS: Record<Role, string> = {
  EMPLOYEE: 'Employee',
  HOD: 'HOD',
  COMPANY_HEAD: 'Company Head',
  CFO_OFFICE: 'CFO Office',
  GROUP_CFO: 'Group CFO',
  ADMIN: 'Admin',
};

function statusLabel(status: AccountStatus | 'REMOVED'): string {
  switch (status) {
    case 'ACTIVE':
      return 'Active';
    case 'PENDING_APPROVAL':
      return 'Pending';
    case 'DEACTIVATED':
      return 'Deactivated';
    case 'REJECTED':
      return 'Rejected';
    case 'REMOVED':
      return 'Removed';
  }
}

function statusBadgeClass(status: AccountStatus | 'REMOVED'): string {
  switch (status) {
    case 'ACTIVE':
      return 'bg-success-tint text-success';
    case 'PENDING_APPROVAL':
      return 'bg-warning-tint text-warning';
    case 'REJECTED':
    case 'REMOVED':
      return 'bg-danger-tint text-danger';
    case 'DEACTIVATED':
    default:
      return 'bg-fill text-label-secondary';
  }
}

function bankStatusLabel(status: User['bankDetailsStatus']): string {
  switch (status) {
    case 'VERIFIED':
      return 'Verified';
    case 'PENDING_VERIFICATION':
      return 'Pending verification';
    default:
      return 'Unverified';
  }
}

export function UserManagementView({
  currentUser,
  snapshot,
  onDataChanged,
  onViewMemberClaims,
}: UserManagementViewProps) {
  const isManager = canManageUsers(currentUser);
  const isTeamViewer = canViewTeam(currentUser);
  const isAdmin = hasRole(currentUser, 'ADMIN');

  // Filters shared across views
  const [manageTab, setManageTab] = useState<ManageTab>('PENDING_APPROVAL');
  const [search, setSearch] = useState('');
  const [companyFilter, setCompanyFilter] = useState<string>('ALL');
  const [departmentFilter, setDepartmentFilter] = useState<string>('ALL');
  const [roleFilter, setRoleFilter] = useState<Role | 'ALL'>('ALL');
  const [teamStatusFilter, setTeamStatusFilter] = useState<'ALL' | 'ACTIVE' | 'DEACTIVATED'>('ACTIVE');

  const [notice, setNotice] = useState('');
  const [warningMsg, setWarningMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Selected user drawer state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [freshUser, setFreshUser] = useState<User | null>(null);
  const [draftCompanyId, setDraftCompanyId] = useState('');
  const [draftDepartmentId, setDraftDepartmentId] = useState('');
  const [draftRoles, setDraftRoles] = useState<Role[]>(['EMPLOYEE']);
  const [draftStatus, setDraftStatus] = useState<AccountStatus>('ACTIVE');
  const [draftSetAsHod, setDraftSetAsHod] = useState(false);
  const [drawerError, setDrawerError] = useState('');

  // Audit history inside Manage drawer
  const [historyLogs, setHistoryLogs] = useState<AuditLogEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  // Add User modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [addEmail, setAddEmail] = useState('');
  const [addFullName, setAddFullName] = useState('');
  const [addIcOrStaffNo, setAddIcOrStaffNo] = useState('');
  const [addMobile, setAddMobile] = useState('');
  const [addCompanyId, setAddCompanyId] = useState(snapshot.companies[0]?.id || '');
  const [addDepartmentId, setAddDepartmentId] = useState(snapshot.departments[0]?.id || '');
  const [addRoles, setAddRoles] = useState<Role[]>(['EMPLOYEE']);
  const [addBankName, setAddBankName] = useState('');
  const [addBankHolder, setAddBankHolder] = useState('');
  const [addBankAccountNo, setAddBankAccountNo] = useState('');
  const [addModalError, setAddModalError] = useState('');

  // Warning expansion state
  const [warningExpanded, setWarningExpanded] = useState(false);

  // Remove confirmation modal state
  const [showRemoveModal, setShowRemoveModal] = useState(false);
  const [removePreview, setRemovePreview] = useState<{ hasHistory: boolean; claimCount: number; pvCount: number } | null>(null);
  const [removeError, setRemoveError] = useState('');
  const [removeLoading, setRemoveLoading] = useState(false);

  const handleCreateUser = async () => {
    if (busy) return;
    setBusy(true);
    setAddModalError('');
    setNotice('');
    setWarningMsg('');
    try {
      const res = await db.adminCreateUser({
        email: addEmail,
        fullName: addFullName,
        icOrStaffNo: addIcOrStaffNo,
        mobile: addMobile,
        companyId: addCompanyId,
        departmentId: addDepartmentId,
        roles: addRoles,
        bankName: addBankName,
        bankAccountHolder: addBankHolder,
        bankAccountNo: addBankAccountNo,
      });
      setShowAddModal(false);
      await onDataChanged();
      setNotice(`Successfully created user account for ${addFullName}.`);
      if (res.warning) setWarningMsg(res.warning);
    } catch (err: unknown) {
      setAddModalError((err as Error)?.message || 'Unable to create user.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreUser = async (user: User) => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setWarningMsg('');
    try {
      const res = await db.adminRestoreUser(user.id);
      await onDataChanged();
      setNotice(`Restored user account for ${user.fullName}.`);
      if (res.warning) setWarningMsg(res.warning);
    } catch (err: unknown) {
      setNotice((err as Error)?.message || 'Unable to restore user.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendSetupEmail = async (user: User) => {
    if (busy) return;
    setBusy(true);
    try {
      await db.adminResendSetupEmail(user.id);
      setNotice(`Sent password set-up email to ${user.email}.`);
    } catch (err: unknown) {
      setDrawerError((err as Error)?.message || 'Unable to send set-up email.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenRemoveModal = async () => {
    if (!drawerUser) return;
    setRemoveError('');
    setRemovePreview(null);
    setShowRemoveModal(true);
    setRemoveLoading(true);
    try {
      const prev = await db.adminGetRemovalPreview(drawerUser.id);
      setRemovePreview(prev);
    } catch (err: unknown) {
      setRemoveError((err as Error)?.message || 'Unable to load removal preview.');
    } finally {
      setRemoveLoading(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!drawerUser || busy) return;
    setBusy(true);
    setRemoveError('');
    setNotice('');
    setWarningMsg('');
    try {
      const res = await db.adminDeleteUser(drawerUser.id);
      setShowRemoveModal(false);
      closeDrawer();
      await onDataChanged();
      setNotice(`Successfully removed user ${drawerUser.fullName}.`);
      if (res.warning) setWarningMsg(res.warning);
    } catch (err: unknown) {
      setRemoveError((err as Error)?.message || 'Unable to remove user.');
    } finally {
      setBusy(false);
    }
  };

  const getCompanyName = (id: string) =>
    snapshot.companies.find((c) => c.id === id)?.name || id;
  const getDeptName = (id: string) => {
    if (!id) return '-';
    return snapshot.departments.find((d) => d.id === id)?.name || id;
  };

  // Source users according to role
  const baseUsers = useMemo(() => {
    if (isManager) {
      return snapshot.users;
    }
    if (isTeamViewer) {
      return snapshot.users.filter((u) => isInUserTeam(currentUser, u, snapshot.departments));
    }
    return [];
  }, [isManager, isTeamViewer, snapshot.users, snapshot.departments, currentUser]);

  // If manager has no pending sign-ups on first render and hasn't explicitly chosen yet,
  // still keep Pending sign-ups as default tab unless user switches, OR keep PENDING_APPROVAL explicit.
  // Keeping PENDING_APPROVAL as default tab ensures the empty state "No pending sign-ups" is reachable immediately.

  // Department dropdown options based on selected company filter (or team scope)
  const filterDepartmentOptions = useMemo(() => {
    if (isManager) {
      return snapshot.departments.filter(
        (d) => companyFilter === 'ALL' || d.companyId === companyFilter,
      );
    }
    // For My Team, list departments present among team members (sorted cleanly)
    const deptIds = new Set(baseUsers.map((u) => u.departmentId));
    return snapshot.departments.filter((d) => deptIds.has(d.id));
  }, [isManager, snapshot.departments, companyFilter, baseUsers]);

  // Reset departmentFilter if it no longer belongs to selected companyFilter
  useEffect(() => {
    if (
      departmentFilter !== 'ALL' &&
      !filterDepartmentOptions.some((d) => d.id === departmentFilter)
    ) {
      setDepartmentFilter('ALL');
    }
  }, [departmentFilter, filterDepartmentOptions]);

  // Manager: filter across all criteria except status tab so tab counts stay accurate with active filters
  const managerPreStatusUsers = useMemo(() => {
    if (!isManager) return [];
    const q = search.trim().toLowerCase();
    return baseUsers.filter((u) => {
      if (companyFilter !== 'ALL' && u.companyId !== companyFilter) return false;
      if (departmentFilter !== 'ALL' && u.departmentId !== departmentFilter) return false;
      if (roleFilter !== 'ALL' && !u.roles.includes(roleFilter)) return false;
      if (q) {
        const hay = [
          u.fullName,
          u.limited ? '' : u.email,
          u.limited ? '' : u.icOrStaffNo,
          getCompanyName(u.companyId),
          getDeptName(u.departmentId),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [isManager, baseUsers, companyFilter, departmentFilter, roleFilter, search, snapshot.companies, snapshot.departments]);

  const tabCounts = useMemo(
    () => ({
      PENDING_APPROVAL: managerPreStatusUsers.filter((u) => u.status === 'PENDING_APPROVAL').length,
      ACTIVE: managerPreStatusUsers.filter((u) => u.status === 'ACTIVE').length,
      DEACTIVATED: managerPreStatusUsers.filter((u) => u.status === 'DEACTIVATED').length,
      REJECTED: managerPreStatusUsers.filter((u) => u.status === 'REJECTED').length,
      REMOVED: managerPreStatusUsers.filter((u) => u.status === 'REMOVED').length,
    }),
    [managerPreStatusUsers],
  );

  const displayedManagerUsers = useMemo(
    () => managerPreStatusUsers.filter((u) => u.status === manageTab),
    [managerPreStatusUsers, manageTab],
  );

  const displayedTeamUsers = useMemo(() => {
    if (!isTeamViewer) return [];
    const q = search.trim().toLowerCase();
    return baseUsers.filter((u) => {
      if (teamStatusFilter !== 'ALL' && u.status !== teamStatusFilter) return false;
      if (departmentFilter !== 'ALL' && u.departmentId !== departmentFilter) return false;
      if (q) {
        const hay = [
          u.fullName,
          u.limited ? '' : u.email,
          u.limited ? '' : u.icOrStaffNo,
          getDeptName(u.departmentId),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [isTeamViewer, baseUsers, teamStatusFilter, departmentFilter, search, snapshot.departments]);

  // Active role coverage checks (manager mode only)
  const activeUsers = snapshot.users.filter((u) => u.status === 'ACTIVE');
  const hasGroupCfo = activeUsers.some((u) => u.roles.includes('GROUP_CFO'));
  const deptsWithoutHod = snapshot.departments.filter((dept) => {
    if (!dept.hodUserId) return true;
    return !activeUsers.some((u) => u.id === dept.hodUserId);
  });
  const companiesWithoutHead = snapshot.companies.filter(
    (comp) => !activeUsers.some((u) => u.companyId === comp.id && u.roles.includes('COMPANY_HEAD')),
  );
  const unassignedCount = (!hasGroupCfo ? 1 : 0) + companiesWithoutHead.length + deptsWithoutHod.length;

  const selectedSnapshotUser = useMemo(
    () => (selectedUserId ? baseUsers.find((u) => u.id === selectedUserId) ?? null : null),
    [selectedUserId, baseUsers],
  );
  const drawerUser = freshUser && freshUser.id === selectedUserId ? freshUser : selectedSnapshotUser;

  const openDrawer = (user: User) => {
    setSelectedUserId(user.id);
    setFreshUser(null);
    setDraftCompanyId(user.companyId);
    setDraftDepartmentId(user.departmentId);
    setDraftRoles([...user.roles]);
    setDraftStatus(user.status);
    const dept = snapshot.departments.find((d) => d.id === user.departmentId);
    setDraftSetAsHod(dept?.hodUserId === user.id);
    setDrawerError('');
  };

  const closeDrawer = () => {
    setSelectedUserId(null);
    setFreshUser(null);
    setDrawerError('');
    setHistoryLogs([]);
    setHistoryError('');
  };

  // Load fresh user record & (if manager) audit history when drawer opens
  useEffect(() => {
    if (!selectedUserId) return;
    let active = true;

    db.getUserById(selectedUserId)
      .then((u) => {
        if (!active) return;
        setFreshUser(u);
      })
      .catch(() => {
        // Fallback to snapshot record already shown
      });

    if (isManager) {
      setHistoryLoading(true);
      setHistoryError('');
      db.getUserHistory(selectedUserId)
        .then((logs) => {
          if (active) setHistoryLogs(logs);
        })
        .catch((err: unknown) => {
          if (active) {
            setHistoryError((err as Error)?.message || 'Unable to load user history.');
          }
        })
        .finally(() => {
          if (active) setHistoryLoading(false);
        });
    }

    return () => {
      active = false;
    };
  }, [selectedUserId, isManager]);

  const refreshSelectedHistory = async (userId: string) => {
    if (!isManager) return;
    try {
      const logs = await db.getUserHistory(userId);
      setHistoryLogs(logs);
    } catch {
      // ignore non-critical refresh error
    }
  };

  const handleSaveChanges = async () => {
    if (!drawerUser || busy) return;
    setBusy(true);
    setDrawerError('');
    setNotice('');
    setWarningMsg('');
    try {
      const roles = draftRoles.length > 0 ? draftRoles : (['EMPLOYEE'] as Role[]);
      const res = await db.adminUpdateUser(drawerUser.id, {
        companyId: draftCompanyId,
        departmentId: draftDepartmentId,
        roles,
        status: draftStatus,
        assignAsDeptHod: draftRoles.includes('HOD') ? draftSetAsHod : false,
      });
      setFreshUser(res.user);
      await onDataChanged();
      await refreshSelectedHistory(drawerUser.id);
      setNotice(`Saved changes for ${res.user.fullName}.`);
      if (res.warning) setWarningMsg(res.warning);
      closeDrawer();
    } catch (err: unknown) {
      setDrawerError((err as Error)?.message || 'Unable to save user changes.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignupDecision = async (approve: boolean) => {
    if (!drawerUser || busy) return;
    setBusy(true);
    setDrawerError('');
    setNotice('');
    setWarningMsg('');
    try {
      const roles = draftRoles.length > 0 ? draftRoles : (['EMPLOYEE'] as Role[]);
      const res = await db.adminApproveOrRejectSignup(drawerUser.id, approve, {
        companyId: draftCompanyId,
        departmentId: draftDepartmentId,
        roles,
        assignAsDeptHod: draftRoles.includes('HOD') ? draftSetAsHod : false,
      });
      setFreshUser(res.user);
      await onDataChanged();
      setNotice(
        approve
          ? `Approved ${res.user.fullName}. They can now log in.`
          : `Rejected registration for ${res.user.fullName}.`,
      );
      if (res.warning) setWarningMsg(res.warning);
      closeDrawer();
    } catch (err: unknown) {
      setDrawerError((err as Error)?.message || 'Unable to process sign-up.');
    } finally {
      setBusy(false);
    }
  };

  const teamSubtitle = useMemo(() => {
    const hodDeptNames = snapshot.departments
      .filter((d) => d.hodUserId === currentUser.id)
      .map((d) => d.name);
    const companyName = getCompanyName(currentUser.companyId);
    const isCompanyHead = hasRole(currentUser, 'COMPANY_HEAD');
    const isHod = hasRole(currentUser, 'HOD');

    if (isCompanyHead && isHod) {
      const otherCompanyHodDepts = snapshot.departments
        .filter((d) => d.hodUserId === currentUser.id && d.companyId !== currentUser.companyId)
        .map((d) => d.name);
      if (otherCompanyHodDepts.length > 0) {
        return `Staff in ${companyName} & ${otherCompanyHodDepts.join(', ')}`;
      }
      return `Staff in ${companyName}`;
    }
    if (isCompanyHead) {
      return `Staff in ${companyName}`;
    }
    if (hodDeptNames.length > 0) {
      return `Staff in ${hodDeptNames.join(', ')}`;
    }
    return `Staff in ${getDeptName(currentUser.departmentId)}`;
  }, [snapshot.departments, snapshot.companies, currentUser]);

  if (!isManager && !isTeamViewer) {
    return (
      <div className="apple-card p-8 text-[15px] text-label-secondary">
        User directory access is restricted to your role scope.
      </div>
    );
  }

  return (
    <div className="space-y-6 md:space-y-8 pb-12">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="type-large-title text-label">
            {isManager ? 'Users' : 'My Team'}
          </h1>
          <p className="mt-1.5 type-callout">
            {isManager
              ? 'Manage staff sign-ups, company and department assignments, roles, and account status.'
              : teamSubtitle}
          </p>
        </div>
        {isManager && (
          <button
            type="button"
            onClick={() => {
              setAddEmail('');
              setAddFullName('');
              setAddIcOrStaffNo('');
              setAddMobile('');
              setAddCompanyId(snapshot.companies[0]?.id || '');
              setAddDepartmentId(snapshot.departments[0]?.id || '');
              setAddRoles(['EMPLOYEE']);
              setAddBankName('');
              setAddBankHolder('');
              setAddBankAccountNo('');
              setAddModalError('');
              setShowAddModal(true);
            }}
            className="apple-btn-primary"
          >
            Add user
          </button>
        )}
      </div>

      {notice && (
        <div className="rounded-[18px] bg-success-tint px-5 py-4 text-[14px] text-success">
          {notice}
        </div>
      )}

      {warningMsg && (
        <div className="rounded-[18px] bg-warning-tint px-5 py-4 text-[13px] text-label space-y-2">
          <div className="flex items-center justify-between">
            <span>Saved, but the user's login could not be updated. Ask the administrator to check Google Cloud permissions.</span>
            <button
              type="button"
              onClick={() => setWarningExpanded(!warningExpanded)}
              className="text-[13px] font-medium text-accent hover:underline shrink-0 ml-3"
            >
              {warningExpanded ? 'Hide details' : 'Details'}
            </button>
          </div>
          {warningExpanded && (
            <div className="pt-2 border-t border-warning/20 font-mono text-[12px] text-label-secondary whitespace-pre-wrap">
              {warningMsg}
            </div>
          )}
        </div>
      )}

      {/* Manager Mode: Approval role coverage callout if incomplete */}
      {isManager && unassignedCount > 0 && (
        <div className="rounded-[18px] bg-warning-tint p-5 space-y-3 text-[13px] text-label">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-[15px] text-warning">
              <AlertTriangle className="h-5 w-5 text-warning shrink-0" strokeWidth={1.75} />
              {unassignedCount} approval role{unassignedCount === 1 ? '' : 's'} {unassignedCount === 1 ? 'is' : 'are'} not assigned
            </div>
            <button
              type="button"
              onClick={() => setWarningExpanded(!warningExpanded)}
              className="text-[13px] font-medium text-accent hover:underline"
            >
              {warningExpanded ? 'Hide details' : 'Show details'}
            </button>
          </div>
          {warningExpanded && (
            <ul className="list-disc pl-5 space-y-1 pt-1 border-t border-warning/20">
              {!hasGroupCfo && (
                <li>
                  No active user has the Group CFO role — claims cannot complete without a final approver.
                </li>
              )}
              {companiesWithoutHead.map((comp) => (
                <li key={comp.id}>
                  {comp.name} has no active Company Head — claims above threshold from this company will skip the Company Head step.
                </li>
              ))}
              {deptsWithoutHod.map((dept) => (
                <li key={dept.id}>
                  {dept.name} ({getCompanyName(dept.companyId)}) has no active HOD — claims from this department will skip the HOD step.
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Manager Status Tabs */}
      {isManager && (
        <div className="flex items-center gap-1 rounded-[12px] bg-fill p-1 max-w-full overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'PENDING_APPROVAL', label: `Pending sign-ups (${tabCounts.PENDING_APPROVAL})` },
              { id: 'ACTIVE', label: `Active (${tabCounts.ACTIVE})` },
              { id: 'DEACTIVATED', label: `Deactivated (${tabCounts.DEACTIVATED})` },
              { id: 'REJECTED', label: `Rejected (${tabCounts.REJECTED})` },
              { id: 'REMOVED', label: `Removed (${tabCounts.REMOVED})` },
            ] as Array<{ id: ManageTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setManageTab(t.id);
                setNotice('');
              }}
              className={`shrink-0 rounded-[8px] px-4 py-2 text-[14px] transition-colors whitespace-nowrap ${
                manageTab === t.id
                  ? 'bg-surface text-label font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-label-secondary hover:text-label'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* Search & Filters */}
      <div className="apple-card p-4 md:p-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className={`relative ${isManager ? '' : 'sm:col-span-2'}`}>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-label-tertiary"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, IC / staff no..."
              aria-label="Search users"
              className="apple-input !pl-10"
            />
          </div>

          {isManager ? (
            <>
              <select
                value={companyFilter}
                onChange={(e) => setCompanyFilter(e.target.value)}
                aria-label="Filter by company"
                className="apple-input"
              >
                <option value="ALL">All companies</option>
                {snapshot.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                aria-label="Filter by department"
                className="apple-input"
              >
                <option value="ALL">All departments</option>
                {filterDepartmentOptions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {companyFilter === 'ALL'
                      ? `${d.name} (${snapshot.companies.find((c) => c.id === d.companyId)?.pvPrefix || ''})`
                      : d.name}
                  </option>
                ))}
              </select>

              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as Role | 'ALL')}
                aria-label="Filter by role"
                className="apple-input"
              >
                <option value="ALL">All roles</option>
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              {(filterDepartmentOptions.length > 1 || hasRole(currentUser, 'COMPANY_HEAD')) && (
                <select
                  value={departmentFilter}
                  onChange={(e) => setDepartmentFilter(e.target.value)}
                  aria-label="Filter by department"
                  className="apple-input"
                >
                  <option value="ALL">All departments</option>
                  {filterDepartmentOptions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={teamStatusFilter}
                onChange={(e) =>
                  setTeamStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'DEACTIVATED')
                }
                aria-label="Filter by status"
                className="apple-input"
              >
                <option value="ACTIVE">Active staff</option>
                <option value="DEACTIVATED">Deactivated staff</option>
                <option value="ALL">All statuses</option>
              </select>
            </>
          )}
        </div>
      </div>

      {/* Directory List */}
      {isManager ? (
        displayedManagerUsers.length === 0 ? (
          <div className="apple-card p-10 text-center flex flex-col items-center justify-center space-y-2">
            <UsersIcon className="h-12 w-12 text-label-tertiary" strokeWidth={1.5} />
            <div className="type-headline text-label">
              {manageTab === 'PENDING_APPROVAL'
                ? 'No pending sign-ups'
                : 'No matching users'}
            </div>
            <p className="type-callout">
              {manageTab === 'PENDING_APPROVAL'
                ? 'No staff registrations are waiting for approval under the current filters.'
                : 'Try adjusting your search or filter selections.'}
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Cards (<768px) */}
            <div className="md:hidden space-y-3">
              {displayedManagerUsers.map((u) => (
                <div key={u.id} className="apple-card p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[16px] font-semibold text-label truncate">
                        {u.fullName}
                      </div>
                      <div className="text-[13px] text-label-secondary truncate">
                        {u.limited || !u.email ? '—' : u.email}
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 rounded-full px-3 py-1 text-[12px] font-medium ${statusBadgeClass(u.status)}`}
                    >
                      {statusLabel(u.status)}
                    </span>
                  </div>

                  <div className="text-[13px] text-label">
                    <div>{getCompanyName(u.companyId)}</div>
                    <div className="text-label-secondary">{getDeptName(u.departmentId)}</div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {u.roles.map((r) => (
                      <span
                        key={r}
                        className="inline-flex items-center rounded-full bg-fill px-2.5 py-0.5 text-[12px] font-medium text-label"
                      >
                        {ROLE_LABELS[r] || r.replace(/_/g, ' ')}
                      </span>
                    ))}
                  </div>

                  <div className="pt-2 flex justify-end border-t border-separator/60">
                    <button
                      type="button"
                      onClick={() => openDrawer(u)}
                      className="rounded-full bg-fill px-4 py-2 text-[13px] font-medium text-accent hover:bg-separator/60 transition-colors"
                    >
                      Manage
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table (>=768px) */}
            <div className="hidden md:block apple-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full table-auto text-left text-[14px]">
                  <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                    <tr>
                      <th className="sticky left-0 z-10 bg-surface pl-5 pr-3 py-3.5 font-medium">
                        Name
                      </th>
                      <th className="px-3 py-3.5 font-medium">Company</th>
                      <th className="px-3 py-3.5 font-medium">Department</th>
                      <th className="px-3 py-3.5 font-medium">Roles</th>
                      <th className="px-3 py-3.5 font-medium whitespace-nowrap">Status</th>
                      <th className="sticky right-0 z-10 bg-surface pl-2 pr-5 py-3.5 text-right font-medium whitespace-nowrap w-[96px]">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-separator/60">
                    {displayedManagerUsers.map((u) => (
                      <tr key={u.id} className="group h-14 hover:bg-fill/50 transition-colors">
                        <td className="sticky left-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-5 pr-3 py-3">
                          <div className="font-semibold text-label">{u.fullName}</div>
                          <div className="text-[12px] text-label-secondary">
                            {u.limited || !u.email ? '—' : u.email}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-[13px] text-label">
                          {getCompanyName(u.companyId)}
                        </td>
                        <td className="px-3 py-3 text-[13px] text-label-secondary">
                          {getDeptName(u.departmentId)}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {u.roles.map((r) => (
                              <span
                                key={r}
                                className="inline-flex items-center rounded-full bg-fill px-2.5 py-0.5 text-[12px] font-medium text-label whitespace-nowrap"
                              >
                                {ROLE_LABELS[r] || r.replace(/_/g, ' ')}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex rounded-full px-3 py-1 text-[12px] font-medium ${statusBadgeClass(u.status)}`}
                          >
                            {statusLabel(u.status)}
                          </span>
                        </td>
                        <td className="sticky right-0 z-10 bg-surface group-hover:bg-[#f4f4f6] transition-colors pl-2 pr-5 py-3 text-right whitespace-nowrap w-[96px]">
                          <button
                            type="button"
                            onClick={() => openDrawer(u)}
                            className="inline-flex items-center justify-center rounded-full bg-fill px-3.5 py-1.5 text-[13px] font-medium text-accent hover:bg-separator/60 transition-colors"
                          >
                            Manage
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )
      ) : displayedTeamUsers.length === 0 ? (
        <div className="apple-card p-10 text-center flex flex-col items-center justify-center space-y-2">
          <UsersIcon className="h-12 w-12 text-label-tertiary" strokeWidth={1.5} />
          <div className="type-headline text-label">
            {baseUsers.length === 0 ? 'No team members yet' : 'No matching team members'}
          </div>
          <p className="type-callout">
            {baseUsers.length === 0
              ? 'Staff members assigned to your team will appear here.'
              : 'Try adjusting your search or filter selections.'}
          </p>
        </div>
      ) : (
        <>
          {/* Team Mobile Cards (<768px) */}
          <div className="md:hidden space-y-3">
            {displayedTeamUsers.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => openDrawer(u)}
                className="w-full text-left apple-card p-4 space-y-2.5 hover:bg-fill/40 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[16px] font-semibold text-label truncate">
                      {u.fullName}
                    </div>
                    <div className="text-[13px] text-label-secondary truncate">
                      {u.limited || !u.email ? '—' : u.email}
                    </div>
                  </div>
                  <span
                    className={`inline-flex shrink-0 rounded-full px-3 py-1 text-[12px] font-medium ${statusBadgeClass(u.status)}`}
                  >
                    {statusLabel(u.status)}
                  </span>
                </div>
                <div className="text-[13px] text-label-secondary">
                  {getDeptName(u.departmentId)} · {u.roles.map((r) => ROLE_LABELS[r] || r).join(', ')}
                </div>
              </button>
            ))}
          </div>

          {/* Team Desktop Table (>=768px) */}
          <div className="hidden md:block apple-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full table-auto text-left text-[14px]">
                <thead className="border-b border-separator/60 text-[12px] font-medium text-label-secondary">
                  <tr>
                    <th className="pl-5 pr-3 py-3.5 font-medium">Name</th>
                    <th className="px-3 py-3.5 font-medium">Department</th>
                    <th className="px-3 py-3.5 font-medium">Roles</th>
                    <th className="pl-3 pr-5 py-3.5 font-medium whitespace-nowrap text-right">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator/60">
                  {displayedTeamUsers.map((u) => (
                    <tr
                      key={u.id}
                      onClick={() => openDrawer(u)}
                      className="h-14 cursor-pointer hover:bg-fill/50 transition-colors"
                    >
                      <td className="pl-5 pr-3 py-3">
                        <div className="font-semibold text-label">{u.fullName}</div>
                        <div className="text-[12px] text-label-secondary">
                          {u.limited || !u.email ? '—' : u.email}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-[13px] text-label">
                        {getDeptName(u.departmentId)}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {u.roles.map((r) => (
                            <span
                              key={r}
                              className="inline-flex items-center rounded-full bg-fill px-2.5 py-0.5 text-[12px] font-medium text-label whitespace-nowrap"
                            >
                              {ROLE_LABELS[r] || r.replace(/_/g, ' ')}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="pl-3 pr-5 py-3 whitespace-nowrap text-right">
                        <span
                          className={`inline-flex rounded-full px-3 py-1 text-[12px] font-medium ${statusBadgeClass(u.status)}`}
                        >
                          {statusLabel(u.status)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Side Drawer on Desktop / Bottom Sheet on Phone */}
      {drawerUser && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-stretch md:justify-end bg-black/40 backdrop-blur-sm"
          onClick={closeDrawer}
        >
          <div
            className="w-full md:max-w-lg max-h-[90vh] md:max-h-none md:h-full flex flex-col rounded-t-[24px] md:rounded-l-[24px] md:rounded-tr-none bg-surface shadow-2xl pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="md:hidden flex justify-center pt-3 shrink-0">
              <span className="h-1 w-10 rounded-full bg-separator" aria-hidden="true" />
            </div>

            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-3 border-b border-separator/60 px-6 py-4 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="type-headline text-label truncate">{drawerUser.fullName}</h2>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-medium ${statusBadgeClass(drawerUser.status)}`}
                  >
                    {statusLabel(drawerUser.status)}
                  </span>
                </div>
                <p className="text-[13px] text-label-secondary mt-0.5 truncate">
                  {drawerUser.limited || !drawerUser.email ? '—' : drawerUser.email}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDrawer}
                aria-label="Close panel"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fill text-label-secondary hover:text-label transition-colors"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6 text-[14px]">
              {drawerError && (
                <div className="rounded-[14px] bg-danger-tint px-4 py-3 text-[13px] font-medium text-danger">
                  {drawerError}
                </div>
              )}

              {/* Contact Details */}
              <div className="space-y-2.5">
                <div className="type-caption text-label-secondary">Contact Details</div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-[16px] bg-canvas p-4">
                  <div className="min-w-0">
                    <dt className="type-caption text-label-secondary">Email</dt>
                    <dd className="mt-0.5 text-label break-all">
                      {drawerUser.limited || !drawerUser.email ? '—' : drawerUser.email}
                    </dd>
                  </div>
                  <div>
                    <dt className="type-caption text-label-secondary">Mobile</dt>
                    <dd className="mt-0.5 text-label tabular-nums">
                      {drawerUser.limited || !drawerUser.mobile ? '—' : drawerUser.mobile}
                    </dd>
                  </div>
                  <div>
                    <dt className="type-caption text-label-secondary">IC number</dt>
                    <dd className="mt-0.5 font-mono text-label">
                      {drawerUser.limited || !drawerUser.icOrStaffNo
                        ? '—'
                        : drawerUser.icOrStaffNo}
                    </dd>
                  </div>
                  <div>
                    <dt className="type-caption text-label-secondary">Registered</dt>
                    <dd className="mt-0.5 text-label tabular-nums">
                      {formatDateTimeDMY(drawerUser.createdAt)}
                    </dd>
                  </div>
                </dl>
              </div>

              {isManager ? (
                <>
                  {/* Bank Details (Admin & Group CFO) */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="type-caption text-label-secondary">Bank Details</span>
                      <span className="text-[12px] font-medium text-label-secondary">
                        {bankStatusLabel(drawerUser.bankDetailsStatus)}
                      </span>
                    </div>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-[16px] bg-canvas p-4">
                      <div>
                        <dt className="type-caption text-label-secondary">Bank</dt>
                        <dd className="mt-0.5 text-label">
                          {drawerUser.limited || !drawerUser.bankName ? '—' : drawerUser.bankName}
                        </dd>
                      </div>
                      <div>
                        <dt className="type-caption text-label-secondary">Account No.</dt>
                        <dd className="mt-0.5 font-mono text-label">
                          {drawerUser.limited || !drawerUser.bankAccountNo
                            ? '—'
                            : drawerUser.bankAccountNo}
                        </dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="type-caption text-label-secondary">Account Holder</dt>
                        <dd className="mt-0.5 text-label">
                          {drawerUser.limited || !drawerUser.bankAccountHolder
                            ? '—'
                            : drawerUser.bankAccountHolder}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* Assignment, Roles & Status */}
                  <div className="space-y-4">
                    <div className="type-caption text-label-secondary">
                      Assignment &amp; Access
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[13px] font-medium text-label mb-1.5">
                          Company
                        </label>
                        <select
                          value={draftCompanyId}
                          onChange={(e) => {
                            const newComp = e.target.value;
                            const firstDept = snapshot.departments.find(
                              (d) => d.companyId === newComp,
                            );
                            setDraftCompanyId(newComp);
                            setDraftDepartmentId(firstDept?.id || '');
                          }}
                          className="apple-input"
                        >
                          {snapshot.companies.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[13px] font-medium text-label mb-1.5">
                          Department
                        </label>
                        <select
                          value={draftDepartmentId}
                          onChange={(e) => setDraftDepartmentId(e.target.value)}
                          className="apple-input"
                        >
                          <option value="">-- Choose department --</option>
                          {snapshot.departments
                            .filter((d) => d.companyId === draftCompanyId)
                            .map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[13px] font-medium text-label mb-2">
                        Roles
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        {ALL_ROLES.map((role) => {
                          const checked = draftRoles.includes(role);
                          const adminLocked = role === 'ADMIN' && !isAdmin;
                          return (
                            <label
                              key={role}
                              className={`flex flex-col justify-center rounded-[12px] bg-canvas px-3 py-2.5 text-[13px] ${
                                adminLocked
                                  ? 'opacity-65 cursor-not-allowed text-label-secondary'
                                  : 'cursor-pointer text-label'
                              }`}
                            >
                              <span className="flex items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={adminLocked}
                                  onChange={(e) => {
                                    if (adminLocked) return;
                                    const nextRoles = e.target.checked
                                      ? [...draftRoles, role]
                                      : draftRoles.filter((r) => r !== role);
                                    setDraftRoles(nextRoles);
                                  }}
                                  className="h-4 w-4 rounded accent-accent disabled:cursor-not-allowed"
                                />
                                <span className="font-medium">{ROLE_LABELS[role]}</span>
                              </span>
                              {adminLocked && (
                                <span className="mt-1 pl-6 text-[12px] text-label-secondary">
                                  Only an Admin can change this
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {draftRoles.includes('HOD') && (
                      <div className="flex items-center justify-between gap-3 rounded-[14px] bg-canvas px-4 py-3">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-label">
                            Set as HOD of this department
                          </div>
                          <div className="text-[12px] text-label-secondary">
                            Routes {getDeptName(draftDepartmentId)} claims to this person
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={draftSetAsHod}
                          onClick={() => setDraftSetAsHod((prev) => !prev)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                            draftSetAsHod ? 'bg-accent' : 'bg-separator'
                          }`}
                        >
                          <span
                            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                              draftSetAsHod ? 'translate-x-5' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      </div>
                    )}

                    {drawerUser.status !== 'PENDING_APPROVAL' && (
                      <div>
                        <label className="block text-[13px] font-medium text-label mb-1.5">
                          Account Status
                        </label>
                        <select
                          value={draftStatus}
                          onChange={(e) => setDraftStatus(e.target.value as AccountStatus)}
                          className="apple-input"
                        >
                          <option value="ACTIVE">Active</option>
                          <option value="DEACTIVATED">Deactivated</option>
                          {drawerUser.status === 'REJECTED' && (
                            <option value="REJECTED">Rejected</option>
                          )}
                        </select>
                      </div>
                    )}
                  </div>

                  {/* History (Audit Logs for this user) */}
                  <div className="space-y-2.5 pt-2 border-t border-separator/60">
                    <div className="type-caption text-label-secondary">History</div>
                    {historyLoading ? (
                      <div className="flex items-center gap-2 text-[13px] text-label-secondary py-2">
                        <Loader2 className="h-4 w-4 animate-spin text-accent" />
                        <span>Loading history...</span>
                      </div>
                    ) : historyError ? (
                      <div className="text-[13px] text-danger">{historyError}</div>
                    ) : historyLogs.length === 0 ? (
                      <div className="text-[13px] text-label-secondary">
                        No history recorded for this account yet.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {historyLogs.map((log) => (
                          <div key={log.id} className="rounded-[12px] bg-canvas px-3.5 py-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                              <span className="font-semibold text-label">
                                {log.action.replace(/_/g, ' ')}
                              </span>
                              <span className="text-label-secondary tabular-nums">
                                {formatDateTimeDMY(log.timestamp)}
                              </span>
                            </div>
                            {log.comment && (
                              <p className="mt-1 text-[13px] text-label">{log.comment}</p>
                            )}
                            <div className="mt-1 text-[12px] text-label-secondary">
                              By {log.userName}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {isManager && drawerUser.status !== 'PENDING_APPROVAL' && (
                      <div className="pt-4 border-t border-separator/60 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => handleResendSetupEmail(drawerUser)}
                          className="text-[13px] font-medium text-accent hover:underline"
                        >
                          Resend set-up email
                        </button>
                        <button
                          type="button"
                          onClick={handleOpenRemoveModal}
                          className="text-[13px] font-medium text-danger hover:underline"
                        >
                          Remove user...
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                /* Read-only Team Member Details */
                <div className="space-y-4">
                  <div className="type-caption text-label-secondary">Team Assignment</div>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-[16px] bg-canvas p-4">
                    <div>
                      <dt className="type-caption text-label-secondary">Company</dt>
                      <dd className="mt-0.5 text-label">{getCompanyName(drawerUser.companyId)}</dd>
                    </div>
                    <div>
                      <dt className="type-caption text-label-secondary">Department</dt>
                      <dd className="mt-0.5 text-label">{getDeptName(drawerUser.departmentId)}</dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="type-caption text-label-secondary">Roles</dt>
                      <dd className="mt-1.5 flex flex-wrap gap-1.5">
                        {drawerUser.roles.map((r) => (
                          <span
                            key={r}
                            className="inline-flex items-center rounded-full bg-surface px-2.5 py-0.5 text-[12px] font-medium text-label"
                          >
                            {ROLE_LABELS[r] || r.replace(/_/g, ' ')}
                          </span>
                        ))}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>

            {/* Drawer Footer */}
            <div className="border-t border-separator/60 bg-canvas/50 px-6 py-4 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
              {isManager ? (
                drawerUser.status === 'PENDING_APPROVAL' ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSignupDecision(false)}
                      className="apple-btn-danger"
                    >
                      <XCircle className="h-4 w-4" strokeWidth={1.75} />
                      Reject
                    </button>
                    <button
                      type="button"
                      disabled={busy || (drawerUser?.status === 'PENDING_APPROVAL' && !draftDepartmentId)}
                      onClick={() => handleSignupDecision(true)}
                      className="apple-btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
                      )}
                      Approve
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={closeDrawer}
                      className="apple-btn-secondary"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSaveChanges}
                      className="apple-btn-primary"
                    >
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <UserCheck className="h-4 w-4" strokeWidth={1.75} />
                      )}
                      Save
                    </button>
                  </>
                )
              ) : (
                <>
                  <button
                    type="button"
                    onClick={closeDrawer}
                    className="apple-btn-secondary"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = drawerUser;
                      closeDrawer();
                      onViewMemberClaims(target);
                    }}
                    className="apple-btn-primary"
                  >
                    View claims
                    <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add User Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="apple-card w-full max-w-lg p-6 space-y-5 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="type-title text-label">Add New User</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-full p-2 text-label-secondary hover:bg-fill"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {addModalError && (
              <div className="rounded-[14px] bg-danger-tint p-4 text-[13px] text-danger">
                {addModalError}
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label className="block text-[13px] font-medium text-label mb-1">Full Name *</label>
                <input
                  type="text"
                  value={addFullName}
                  onChange={(e) => setAddFullName(e.target.value)}
                  placeholder="e.g. John Tan"
                  className="apple-input w-full"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-label mb-1">Email Address *</label>
                <input
                  type="email"
                  value={addEmail}
                  onChange={(e) => setAddEmail(e.target.value)}
                  placeholder="e.g. john@wanggroup.my"
                  className="apple-input w-full"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[13px] font-medium text-label mb-1">IC number</label>
                  <IcNumberInput
                    value={addIcOrStaffNo}
                    onChange={setAddIcOrStaffNo}
                    placeholder="e.g. 900101-14-5678"
                  />
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-label mb-1">Mobile No</label>
                  <input
                    type="text"
                    value={addMobile}
                    onChange={(e) => setAddMobile(e.target.value)}
                    className="apple-input w-full"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[13px] font-medium text-label mb-1">Company *</label>
                  <select
                    value={addCompanyId}
                    onChange={(e) => {
                      setAddCompanyId(e.target.value);
                      const firstDept = snapshot.departments.find((d) => d.companyId === e.target.value);
                      if (firstDept) setAddDepartmentId(firstDept.id);
                    }}
                    className="apple-input w-full"
                  >
                    {snapshot.companies.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-label mb-1">Department *</label>
                  <select
                    value={addDepartmentId}
                    onChange={(e) => setAddDepartmentId(e.target.value)}
                    className="apple-input w-full"
                  >
                    {snapshot.departments
                      .filter((d) => d.companyId === addCompanyId)
                      .map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-label mb-2">Roles *</label>
                <div className="grid grid-cols-2 gap-2.5">
                  {ALL_ROLES.map((role) => {
                    const checked = addRoles.includes(role);
                    const adminLocked = role === 'ADMIN' && !isAdmin;
                    return (
                      <label
                        key={role}
                        className={`flex flex-col justify-center rounded-[12px] bg-canvas px-3 py-2.5 text-[13px] ${
                          adminLocked ? 'opacity-65 cursor-not-allowed text-label-secondary' : 'cursor-pointer text-label'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={adminLocked}
                            onChange={(e) => {
                              if (adminLocked) return;
                              const next = e.target.checked
                                ? [...addRoles, role]
                                : addRoles.filter((r) => r !== role);
                              setAddRoles(next);
                            }}
                            className="h-4 w-4 rounded accent-accent"
                          />
                          <span className="font-medium">{ROLE_LABELS[role]}</span>
                        </span>
                        {adminLocked && (
                          <span className="mt-1 pl-6 text-[12px] text-label-secondary">
                            Only an Admin can change this
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-separator/60 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="apple-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleCreateUser}
                className="apple-btn-primary"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Create user
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove Confirmation Modal */}
      {showRemoveModal && drawerUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="apple-card w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="type-title text-label text-danger">Remove User Account</h3>
            <p className="text-[14px] text-label-secondary">
              You are about to remove <span className="font-semibold text-label">{drawerUser.fullName}</span> ({drawerUser.email}).
            </p>

            {removeLoading ? (
              <div className="py-6 flex items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-accent" />
              </div>
            ) : removePreview ? (
              <div className="rounded-[14px] bg-canvas p-4 space-y-2 text-[13px] text-label">
                <div>History check results:</div>
                <div className="font-medium">
                  {removePreview.hasHistory
                    ? `User has active history (${removePreview.claimCount} claims, ${removePreview.pvCount} payment vouchers). Account will be soft-removed (disabled) to preserve audit records.`
                    : 'No claim history found. Account will be permanently deleted.'}
                </div>
              </div>
            ) : null}

            {removeError && (
              <div className="rounded-[14px] bg-danger-tint p-3 text-[13px] text-danger">
                {removeError}
              </div>
            )}

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowRemoveModal(false)}
                className="apple-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || removeLoading}
                onClick={handleConfirmRemove}
                className="apple-btn-danger"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Confirm removal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
