import { useMemo, useState } from 'react';
import type { AppNotification, PortalDatabase, User } from './types';
import * as db from './services/db';
import {
  canAccessAdmin,
  canAccessGroupCfoQueue,
  canActOnClaim,
  canViewClaim,
  canViewPV,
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
import { AdminView } from './components/AdminView';
import { ProfileBankView } from './components/ProfileBankView';

type OverlayView =
  | null
  | { type: 'claim_detail'; claimId: string }
  | { type: 'claim_edit'; claimId: string }
  | { type: 'pv_view'; pvId: string };

export default function App() {
  const [snapshot, setSnapshot] = useState<PortalDatabase>(() => db.getDatabaseSnapshot());
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [overlay, setOverlay] = useState<OverlayView>(null);

  const refreshData = () => {
    setSnapshot({ ...db.getDatabaseSnapshot() });
  };

  const currentUser: User | null = useMemo(() => {
    if (!snapshot.currentUserId) return null;
    return snapshot.users.find((u) => u.id === snapshot.currentUserId) || null;
  }, [snapshot]);

  const handleLogin = (user: User) => {
    db.setCurrentUserId(user.id);
    setOverlay(null);
    // Land Group CFO directly on their dedicated senior-friendly approval queue if claims await
    if (user.roles.includes('GROUP_CFO')) {
      setActiveSection('group_cfo');
    } else {
      setActiveSection('dashboard');
    }
    refreshData();
  };

  const handleLogout = () => {
    db.setCurrentUserId(null);
    setOverlay(null);
    setActiveSection('dashboard');
    refreshData();
  };

  const handleNavigate = (section: NavSection) => {
    setOverlay(null);
    setActiveSection(section);
  };

  const visibleClaims = useMemo(
    () => filterVisibleClaims(currentUser, snapshot.claims),
    [currentUser, snapshot.claims],
  );

  const userNotifications = useMemo(() => {
    if (!currentUser) return [];
    return snapshot.notifications.filter((n) => n.userId === currentUser.id);
  }, [currentUser, snapshot.notifications]);

  const counts = useMemo(() => {
    if (!currentUser) {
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
    const pendingSignups = canAccessAdmin(currentUser)
      ? snapshot.users.filter((u) => u.status === 'PENDING_APPROVAL').length
      : 0;

    return { approvalsWaiting, financeWaiting, cfoWaiting, pendingSignups };
  }, [currentUser, visibleClaims, snapshot]);

  if (!currentUser) {
    return (
      <AuthScreen
        snapshot={snapshot}
        onLogin={handleLogin}
        onDataChanged={refreshData}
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
      if (canAccessAdmin(currentUser)) {
        handleNavigate('admin');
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
            onSaved={(saved) => {
              refreshData();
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
            onSaved={(saved) => {
              refreshData();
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
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-sm text-slate-600">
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
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-sm text-slate-600">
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

      case 'admin':
        if (!canAccessAdmin(currentUser)) {
          return (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-sm text-slate-600">
              Administrator role is required for this section.
            </div>
          );
        }
        return (
          <AdminView
            currentUser={currentUser}
            snapshot={snapshot}
            onDataChanged={refreshData}
            onResetComplete={() => {
              setOverlay(null);
              setActiveSection('dashboard');
              refreshData();
            }}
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
      onMarkNotificationRead={(id) => {
        db.markNotificationRead(id);
        refreshData();
      }}
      onMarkAllRead={() => {
        db.markAllNotificationsRead(currentUser.id);
        refreshData();
      }}
      onOpenNotificationEntity={handleOpenNotificationEntity}
      onLogout={handleLogout}
      counts={counts}
    >
      {renderMainContent()}
    </AppShell>
  );
}
