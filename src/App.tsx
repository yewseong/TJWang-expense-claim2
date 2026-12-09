import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, ServerCrash } from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import type { AppNotification, PortalDatabase, User } from './types';
import * as db from './services/db';
import {
  getMissingClientFirebaseVars,
  initFirebaseClient,
  isFirebaseClientConfigured,
  signOutClient,
  subscribeAuthState,
} from './services/firebaseClient';
import {
  canAccessAdmin,
  canAccessGroupCfoQueue,
  canActOnClaim,
  canManageUsers,
  canViewClaim,
  canViewPV,
  canViewTeam,
  filterVisibleClaims,
  hasRole,
} from './domain/permissions';
import { AuthScreen } from './components/AuthScreen';
import { AppShell, type NavSection } from './components/AppShell';
import { DashboardView } from './components/DashboardView';
import { ClaimEditorView } from './components/ClaimEditorView';
import { ClaimListView } from './components/ClaimListView';
import { ClaimDetailView } from './components/ClaimDetailView';
import { FinanceCheckView } from './components/FinanceCheckView';
import { GroupCFOView } from './components/GroupCFOView';
import { PaymentVoucherView } from './components/PaymentVoucherView';
import { ReportsView } from './components/ReportsView';
import { UserManagementView } from './components/UserManagementView';
import { AdminView } from './components/AdminView';
import { ProfileBankView } from './components/ProfileBankView';

type OverlayView =
  | null
  | { type: 'claim_detail'; claimId: string }
  | { type: 'claim_edit'; claimId: string }
  | { type: 'pv_view'; pvId: string };

interface GateAuthState {
  signedIn: boolean;
  email: string;
  emailVerified: boolean;
  user: User | null;
}

const SYNC_INTERVAL_MS = 15000;

export default function App() {
  const [healthChecked, setHealthChecked] = useState(false);
  const [firebaseInitDone, setFirebaseInitDone] = useState(false);
  const [serverConfigError, setServerConfigError] = useState<string | null>(null);
  const [databaseError, setDatabaseError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [gateAuth, setGateAuth] = useState<GateAuthState>({
    signedIn: false,
    email: '',
    emailVerified: false,
    user: null,
  });

  const [snapshot, setSnapshot] = useState<PortalDatabase | null>(null);
  const [initialMeChecked, setInitialMeChecked] = useState(false);
  const [loadingPortal, setLoadingPortal] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [overlay, setOverlay] = useState<OverlayView>(null);
  const [claimListSeed, setClaimListSeed] = useState<
    { key: number; tab: 'mine' | 'scope' | 'pvs'; search: string } | undefined
  >(undefined);
  const landedUidRef = useRef<string | null>(null);

  const clientMissingVars = firebaseInitDone ? getMissingClientFirebaseVars() : [];
  const clientConfigured = firebaseInitDone ? isFirebaseClientConfigured() : false;

  // Check server Firebase status and load runtime Firebase web config on startup
  useEffect(() => {
    let active = true;
    db.checkHealth()
      .then((h) => {
        if (!active) return;
        setServerConfigError(h.firebaseConfigured ? null : h.error || 'Server Firebase config missing.');
        if (h.firebaseConfigured && h.databaseReachable === false) {
          setDatabaseError(h.error || 'Database is currently unreachable.');
        } else {
          setDatabaseError(null);
        }
      })
      .catch(() => {
        if (!active) return;
        setServerConfigError(null);
        setDatabaseError(null);
      })
      .finally(() => {
        if (active) setHealthChecked(true);
      });

    initFirebaseClient().finally(() => {
      if (active) setFirebaseInitDone(true);
    });

    return () => {
      active = false;
    };
  }, []);

  // Subscribe to Firebase Web Auth state once runtime config is loaded
  useEffect(() => {
    if (!firebaseInitDone) return;
    if (!clientConfigured) {
      setAuthReady(true);
      return;
    }
    const unsub = subscribeAuthState((fbUser) => {
      setFirebaseUser(fbUser);
      setAuthReady(true);
      if (!fbUser) {
        landedUidRef.current = null;
        setSnapshot(null);
        setGateAuth({
          signedIn: false,
          email: '',
          emailVerified: false,
          user: null,
        });
      }
    });
    return unsub;
  }, [firebaseInitDone, clientConfigured]);

  const loadAccountAndBootstrap = useCallback(
    async (fbUser: FirebaseUser | null, silent = false) => {
      if (!fbUser) {
        setSnapshot(null);
        setGateAuth({
          signedIn: false,
          email: '',
          emailVerified: false,
          user: null,
        });
        return;
      }

      if (!silent) {
        setLoadingPortal(true);
      } else {
        setSyncing(true);
      }
      setSyncError(null);

      try {
        const me = await db.getMe();
        setGateAuth({
          signedIn: true,
          email: me.auth.email || fbUser.email || '',
          emailVerified: me.auth.emailVerified,
          user: me.user,
        });

        if (me.auth.emailVerified && me.user?.status === 'ACTIVE') {
          const data = await db.getBootstrap();
          setSnapshot(data);

          if (landedUidRef.current !== me.user.id) {
            landedUidRef.current = me.user.id;
            setOverlay(null);
            if (me.user.roles.includes('GROUP_CFO')) {
              setActiveSection('group_cfo');
            } else {
              setActiveSection('dashboard');
            }
          }
        } else {
          setSnapshot(null);
        }
      } catch (err: unknown) {
        setSyncError((err as Error)?.message || 'Unable to sync portal data.');
      } finally {
        setInitialMeChecked(true);
        setLoadingPortal(false);
        setSyncing(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!authReady) return;
    void loadAccountAndBootstrap(firebaseUser, false);
  }, [authReady, firebaseUser, loadAccountAndBootstrap]);

  const refreshData = useCallback(async () => {
    if (!firebaseUser) return;
    setSyncing(true);
    setSyncError(null);
    try {
      const data = await db.getBootstrap();
      setSnapshot(data);
    } catch (err: unknown) {
      setSyncError((err as Error)?.message || 'Unable to refresh data.');
    } finally {
      setSyncing(false);
    }
  }, [firebaseUser]);

  // Live sync: refresh on focus, tab visibility restore, and every 15s while visible
  useEffect(() => {
    if (!snapshot || !firebaseUser) return;

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void refreshData();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshData();
      }
    }, SYNC_INTERVAL_MS);

    return () => {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.clearInterval(intervalId);
    };
  }, [snapshot, firebaseUser, refreshData]);

  const currentUser: User | null = useMemo(() => {
    if (!snapshot || !snapshot.currentUserId) return null;
    return snapshot.users.find((u) => u.id === snapshot.currentUserId) || null;
  }, [snapshot]);

  const handleLogout = async () => {
    landedUidRef.current = null;
    setOverlay(null);
    setActiveSection('dashboard');
    setSnapshot(null);
    await signOutClient();
  };

  const handleNavigate = (section: NavSection) => {
    setOverlay(null);
    setClaimListSeed(undefined);
    setActiveSection(section);
  };

  const visibleClaims = useMemo(
    () => (snapshot ? filterVisibleClaims(currentUser, snapshot.claims) : []),
    [currentUser, snapshot],
  );

  const userNotifications = useMemo(() => {
    if (!currentUser || !snapshot) return [];
    return snapshot.notifications.filter((n) => n.userId === currentUser.id);
  }, [currentUser, snapshot]);

  const counts = useMemo(() => {
    if (!currentUser || !snapshot) {
      return { approvalsWaiting: 0, financeWaiting: 0, cfoWaiting: 0, pendingSignups: 0 };
    }
    const approvalsWaiting = visibleClaims.filter(
      (c) =>
        canActOnClaim(currentUser, c) &&
        (c.status === 'PENDING_HOD' || c.status === 'PENDING_COMPANY_HEAD'),
    ).length;
    const financeWaiting = hasRole(currentUser, 'CFO_OFFICE')
      ? snapshot.claims.filter(
          (c) =>
            (c.status === 'FINANCE_CHECK' && c.employeeId !== currentUser.id) ||
            c.status === 'APPROVED',
        ).length +
        snapshot.users.filter((u) => u.bankDetailsStatus === 'PENDING_VERIFICATION').length
      : 0;
    const cfoWaiting = canAccessGroupCfoQueue(currentUser, snapshot.claims)
      ? snapshot.claims.filter(
          (c) => c.status === 'PENDING_CFO' && canActOnClaim(currentUser, c),
        ).length
      : 0;
    const pendingSignups = canManageUsers(currentUser)
      ? snapshot.users.filter((u) => u.status === 'PENDING_APPROVAL').length
      : 0;

    return { approvalsWaiting, financeWaiting, cfoWaiting, pendingSignups };
  }, [currentUser, visibleClaims, snapshot]);

  if (!healthChecked || !firebaseInitDone || !authReady) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-[15px] font-medium text-label-secondary">
          <Loader2 className="h-5 w-5 animate-spin text-accent" />
          <span>Connecting to TJ Wang...</span>
        </div>
      </div>
    );
  }

  if (serverConfigError || !clientConfigured) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="apple-card max-w-lg w-full p-6 sm:p-8 space-y-4">
          <div className="flex items-center gap-3 text-warning">
            <ServerCrash className="h-6 w-6 shrink-0" />
            <h1 className="type-headline text-label">
              Backend Configuration Required
            </h1>
          </div>
          <p className="text-[15px] text-label-secondary leading-relaxed">
            The portal is running, but Firebase environment variables are not configured yet.
          </p>
          {serverConfigError && (
            <div className="rounded-[12px] bg-warning-tint px-4 py-3 text-[14px] text-warning">
              <strong className="font-semibold">Server:</strong> {serverConfigError}
            </div>
          )}
          {!clientConfigured && (
            <div className="rounded-[12px] bg-warning-tint px-4 py-3 text-[14px] text-warning">
              <strong className="font-semibold">Browser Auth:</strong> Set{' '}
              <span className="font-mono">{clientMissingVars.join(', ')}</span> in your environment.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (
    !snapshot &&
    ((!initialMeChecked && firebaseUser) ||
      (loadingPortal &&
        gateAuth.signedIn &&
        gateAuth.emailVerified &&
        gateAuth.user?.status === 'ACTIVE'))
  ) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-[15px] font-medium text-label-secondary">
          <Loader2 className="h-5 w-5 animate-spin text-accent" />
          <span>Loading your workspace...</span>
        </div>
      </div>
    );
  }

  if (!snapshot || !currentUser) {
    return (
      <AuthScreen
        authState={gateAuth}
        databaseError={databaseError}
        onAuthRefresh={() => loadAccountAndBootstrap(firebaseUser, false)}
      />
    );
  }

  const currentCompany = snapshot.companies.find((c) => c.id === currentUser.companyId);

  const openClaim = (claimId: string) => {
    const claim = snapshot.claims.find((c) => c.id === claimId);
    if (claim && canViewClaim(currentUser, claim)) {
      setOverlay({ type: 'claim_detail', claimId });
    }
  };

  const openEditClaim = (claimId: string) => {
    setOverlay({ type: 'claim_edit', claimId });
  };

  const openPV = (pvId: string) => {
    const pv = snapshot.paymentVouchers.find((p) => p.id === pvId);
    if (pv && canViewPV(currentUser, pv)) {
      setOverlay({ type: 'pv_view', pvId });
    }
  };

  const handleOpenNotificationEntity = (notif: AppNotification) => {
    if (notif.entityType === 'CLAIM' && notif.entityId) {
      openClaim(notif.entityId);
    } else if (notif.entityType === 'PV' && notif.entityId) {
      openPV(notif.entityId);
    } else if (notif.entityType === 'USER') {
      if (canManageUsers(currentUser)) {
        handleNavigate('users');
      } else if (hasRole(currentUser, 'CFO_OFFICE')) {
        handleNavigate('finance_office');
      }
    }
  };

  const renderMainContent = () => {
    if (overlay?.type === 'pv_view') {
      const pv = snapshot.paymentVouchers.find((p) => p.id === overlay.pvId);
      if (pv && canViewPV(currentUser, pv)) {
        return (
          <PaymentVoucherView
            pv={pv}
            snapshot={snapshot}
            onBack={() => setOverlay(null)}
            onOpenClaim={openClaim}
          />
        );
      }
    }

    if (overlay?.type === 'claim_edit') {
      const existing = snapshot.claims.find((c) => c.id === overlay.claimId);
      if (existing && existing.employeeId === currentUser.id) {
        return (
          <ClaimEditorView
            currentUser={currentUser}
            snapshot={snapshot}
            existingClaim={existing}
            onSaved={async (saved) => {
              await refreshData();
              setOverlay({ type: 'claim_detail', claimId: saved.id });
            }}
            onCancel={() => setOverlay(null)}
          />
        );
      }
    }

    if (overlay?.type === 'claim_detail') {
      const claim = snapshot.claims.find((c) => c.id === overlay.claimId);
      if (claim && canViewClaim(currentUser, claim)) {
        return (
          <ClaimDetailView
            claim={claim}
            currentUser={currentUser}
            snapshot={snapshot}
            onBack={() => setOverlay(null)}
            onEdit={openEditClaim}
            onOpenPV={openPV}
            onDataChanged={refreshData}
          />
        );
      }
    }

    switch (activeSection) {
      case 'dashboard':
        return (
          <DashboardView
            currentUser={currentUser}
            snapshot={snapshot}
            visibleClaims={visibleClaims}
            onNavigate={handleNavigate}
            onOpenClaim={openClaim}
            onEditClaim={openEditClaim}
          />
        );

      case 'new_claim':
        return (
          <ClaimEditorView
            currentUser={currentUser}
            snapshot={snapshot}
            onSaved={async (saved) => {
              await refreshData();
              setActiveSection('my_claims');
              setOverlay({ type: 'claim_detail', claimId: saved.id });
            }}
            onCancel={() => handleNavigate('dashboard')}
          />
        );

      case 'my_claims':
        return (
          <ClaimListView
            currentUser={currentUser}
            snapshot={snapshot}
            visibleClaims={visibleClaims}
            mode="all_visible"
            initialFilterKey={claimListSeed?.key}
            initialScopeTab={claimListSeed?.tab}
            initialSearch={claimListSeed?.search}
            onOpenClaim={openClaim}
            onEditClaim={openEditClaim}
            onNewClaim={() => handleNavigate('new_claim')}
            onOpenPV={openPV}
          />
        );

      case 'approvals':
        return (
          <ClaimListView
            currentUser={currentUser}
            snapshot={snapshot}
            visibleClaims={visibleClaims}
            mode="approvals_queue"
            onOpenClaim={openClaim}
            onEditClaim={openEditClaim}
            onNewClaim={() => handleNavigate('new_claim')}
            onOpenPV={openPV}
          />
        );

      case 'finance_office':
        if (!hasRole(currentUser, 'CFO_OFFICE')) {
          return (
            <div className="apple-card p-8 text-[15px] text-label-secondary">
              CFO Office access is required for this section.
            </div>
          );
        }
        return (
          <FinanceCheckView
            currentUser={currentUser}
            snapshot={snapshot}
            onDataChanged={refreshData}
            onOpenClaim={openClaim}
            onOpenPV={openPV}
          />
        );

      case 'group_cfo':
        if (!canAccessGroupCfoQueue(currentUser, snapshot.claims)) {
          return (
            <div className="apple-card p-8 text-[15px] text-label-secondary">
              Group CFO final approval access is required for this section.
            </div>
          );
        }
        return (
          <GroupCFOView
            currentUser={currentUser}
            snapshot={snapshot}
            onDataChanged={refreshData}
            onOpenClaim={openClaim}
          />
        );

      case 'reports':
        return (
          <ReportsView
            currentUser={currentUser}
            snapshot={snapshot}
            onOpenClaim={openClaim}
            onOpenPV={openPV}
          />
        );

      case 'users':
        if (!canManageUsers(currentUser) && !canViewTeam(currentUser)) {
          return (
            <div className="apple-card p-8 text-[15px] text-label-secondary">
              User directory access is restricted to your role scope.
            </div>
          );
        }
        return (
          <UserManagementView
            currentUser={currentUser}
            snapshot={snapshot}
            onDataChanged={refreshData}
            onViewMemberClaims={(member) => {
              setOverlay(null);
              setClaimListSeed({
                key: Date.now(),
                tab: 'scope',
                search: member.fullName,
              });
              setActiveSection('my_claims');
            }}
          />
        );

      case 'admin':
        if (!canAccessAdmin(currentUser)) {
          return (
            <div className="apple-card p-8 text-[15px] text-label-secondary">
              Administrator role is required for this section.
            </div>
          );
        }
        return (
          <AdminView
            currentUser={currentUser}
            snapshot={snapshot}
            onDataChanged={refreshData}
          />
        );

      case 'profile':
        return (
          <ProfileBankView
            currentUser={currentUser}
            snapshot={snapshot}
            onDataChanged={refreshData}
          />
        );

      default:
        return null;
    }
  };

  return (
    <AppShell
      currentUser={currentUser}
      company={currentCompany}
      claims={snapshot.claims}
      activeSection={activeSection}
      onNavigate={handleNavigate}
      notifications={userNotifications}
      onMarkNotificationRead={async (id) => {
        try {
          await db.markNotificationRead(id);
          await refreshData();
        } catch {
          // ignore non-critical notification read failure
        }
      }}
      onMarkAllRead={async () => {
        try {
          await db.markAllNotificationsRead();
          await refreshData();
        } catch {
          // ignore
        }
      }}
      onOpenNotificationEntity={handleOpenNotificationEntity}
      onLogout={handleLogout}
      lastSyncedAt={snapshot.lastSyncedAt}
      syncing={syncing}
      onManualRefresh={refreshData}
      counts={counts}
    >
      {syncError && (
        <div className="mb-6 rounded-[12px] bg-warning-tint px-4 py-3 text-[14px] text-warning flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0">{syncError}</span>
          <button
            type="button"
            onClick={refreshData}
            className="font-medium text-accent hover:underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}
      {renderMainContent()}
    </AppShell>
  );
}
