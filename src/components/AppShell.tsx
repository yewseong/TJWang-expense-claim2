import { useState, type ReactNode } from 'react';
import {
  Bell,
  FilePlus2,
  FileText,
  LayoutDashboard,
  CheckSquare,
  Landmark,
  BarChart3,
  Settings,
  UserCircle,
  LogOut,
  Menu,
  MoreHorizontal,
  Plus,
  X,
  ClipboardCheck,
  Mail,
  RefreshCw,
  Users,
} from 'lucide-react';
import type { AppNotification, Company, User } from '../types';
import { formatDateTimeDMY } from '../domain/formatters';
import {
  canAccessAdmin,
  canAccessGroupCfoQueue,
  canManageUsers,
  canViewTeam,
  hasRole,
} from '../domain/permissions';
import type { Claim } from '../types';
import { BrandLogo } from './BrandLogo';

export type NavSection =
  | 'dashboard'
  | 'new_claim'
  | 'my_claims'
  | 'approvals'
  | 'finance_office'
  | 'group_cfo'
  | 'reports'
  | 'users'
  | 'admin'
  | 'profile';

interface NavItem {
  id: NavSection;
  label: string;
  shortLabel?: string;
  icon: typeof LayoutDashboard;
  badge?: number;
}

interface AppShellProps {
  currentUser: User;
  company: Company | undefined;
  claims: Claim[];
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  notifications: AppNotification[];
  onMarkNotificationRead: (id: string) => void;
  onMarkAllRead: () => void;
  onOpenNotificationEntity: (notif: AppNotification) => void;
  onLogout: () => void;
  lastSyncedAt?: string;
  syncing?: boolean;
  onManualRefresh?: () => void;
  counts: {
    approvalsWaiting: number;
    financeWaiting: number;
    cfoWaiting: number;
    pendingSignups: number;
  };
  children: ReactNode;
}

function formatSyncTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-GB', { hour12: false });
}

const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: 'Home',
  new_claim: 'New Claim',
  my_claims: 'Claims & PVs',
  approvals: 'Approvals',
  finance_office: 'CFO Office',
  group_cfo: 'Group CFO',
  reports: 'Reports',
  users: 'Users',
  admin: 'Admin Settings',
  profile: 'Profile & Bank',
};

export function AppShell({
  currentUser,
  company,
  claims,
  activeSection,
  onNavigate,
  notifications,
  onMarkNotificationRead,
  onMarkAllRead,
  onOpenNotificationEntity,
  onLogout,
  lastSyncedAt,
  syncing = false,
  onManualRefresh,
  counts,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
    { id: 'new_claim', label: 'New Claim', shortLabel: 'New Claim', icon: FilePlus2 },
    { id: 'my_claims', label: 'Claims & PVs', shortLabel: 'Claims', icon: FileText },
  ];

  if (
    hasRole(currentUser, 'HOD') ||
    hasRole(currentUser, 'COMPANY_HEAD')
  ) {
    navItems.push({
      id: 'approvals',
      label: 'Approvals Queue',
      shortLabel: 'Approvals',
      icon: CheckSquare,
      badge: counts.approvalsWaiting,
    });
  }

  if (hasRole(currentUser, 'CFO_OFFICE')) {
    navItems.push({
      id: 'finance_office',
      label: 'CFO Office',
      shortLabel: 'CFO Office',
      icon: Landmark,
      badge: counts.financeWaiting,
    });
  }

  if (canAccessGroupCfoQueue(currentUser, claims)) {
    navItems.push({
      id: 'group_cfo',
      label: 'Group CFO Queue',
      shortLabel: 'Group CFO',
      icon: ClipboardCheck,
      badge: counts.cfoWaiting,
    });
  }

  navItems.push({ id: 'reports', label: 'Reports', shortLabel: 'Reports', icon: BarChart3 });

  if (canManageUsers(currentUser)) {
    navItems.push({
      id: 'users',
      label: 'Users',
      shortLabel: 'Users',
      icon: Users,
      badge: counts.pendingSignups,
    });
  } else if (canViewTeam(currentUser)) {
    navItems.push({
      id: 'users',
      label: 'My Team',
      shortLabel: 'My Team',
      icon: Users,
    });
  }

  if (canAccessAdmin(currentUser)) {
    navItems.push({
      id: 'admin',
      label: 'Admin Settings',
      shortLabel: 'Admin',
      icon: Settings,
    });
  }

  navItems.push({ id: 'profile', label: 'Profile & Bank', shortLabel: 'Profile', icon: UserCircle });

  // Build up to 5 phone bottom tabs: Home (1), Claims (2), New Claim centre (3), Role primary queue or Reports (4), More (5)
  const homeItem = navItems.find((i) => i.id === 'dashboard')!;
  const claimsItem = navItems.find((i) => i.id === 'my_claims')!;
  const newClaimItem = navItems.find((i) => i.id === 'new_claim')!;
  const fourthItem =
    navItems.find((i) => i.id === 'group_cfo') ||
    navItems.find((i) => i.id === 'finance_office') ||
    navItems.find((i) => i.id === 'approvals') ||
    navItems.find((i) => i.id === 'reports')!;

  const primaryTabIds = new Set<NavSection>([
    homeItem.id,
    claimsItem.id,
    newClaimItem.id,
    fourthItem.id,
  ]);
  const moreBadgeTotal = navItems
    .filter((i) => !primaryTabIds.has(i.id))
    .reduce((sum, i) => sum + (i.badge || 0), 0);
  const moreIsActive = !primaryTabIds.has(activeSection);

  const handleNavClick = (id: NavSection) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  const ROLE_LABELS: Record<string, string> = {
    EMPLOYEE: 'Employee',
    HOD: 'HOD',
    COMPANY_HEAD: 'Company Head',
    CFO_OFFICE: 'CFO Office',
    GROUP_CFO: 'Group CFO',
    ADMIN: 'Admin',
  };

  const roleSummary = currentUser.roles
    .map((r) => ROLE_LABELS[r] || r.replace(/_/g, ' '))
    .join(' · ');

  return (
    <div className="min-h-screen bg-canvas flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-canvas">
        <div className="flex flex-col justify-center gap-1.5 px-5 pt-5 pb-4">
          <BrandLogo height={32} className="self-start" />
          <div className="flex items-center gap-1.5 text-[12px] text-label-secondary">
            <span className="font-semibold text-label">TJ Wang</span>
            <span aria-hidden="true">·</span>
            <span>Staff Claims</span>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`w-full h-10 flex items-center justify-between gap-2 rounded-[10px] px-3 text-[14px] transition-all duration-200 ${
                  active
                    ? 'bg-surface text-label font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-label-secondary font-medium hover:bg-fill/70 hover:text-label'
                }`}
              >
                <span className="flex items-center gap-3 truncate">
                  <Icon
                    className={`h-5 w-5 shrink-0 ${active ? 'text-accent' : 'text-label-secondary'}`}
                    strokeWidth={1.75}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="rounded-full bg-warning-tint px-2 py-0.5 text-[12px] font-medium text-warning tabular-nums shrink-0">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-separator/60">
          <div className="text-[14px] font-semibold text-label truncate">
            {currentUser.fullName}
          </div>
          <div className="text-[13px] text-label-secondary leading-snug mt-0.5">{roleSummary}</div>
          <button
            type="button"
            onClick={onLogout}
            className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-full bg-surface px-4 py-2 text-[13px] font-medium text-label shadow-[0_1px_2px_rgba(0,0,0,0.05)] hover:bg-fill transition-colors"
          >
            <LogOut className="h-4 w-4 text-label-secondary" strokeWidth={1.75} />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Navigation Drawer (Phones via More tab, Tablets via Menu button) */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-50 bg-black/40 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="fixed inset-y-0 left-0 w-72 bg-canvas shadow-2xl flex flex-col pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-[52px] items-center justify-between border-b border-separator px-4 bg-surface/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandLogo height={28} />
                <span className="text-[15px] font-semibold text-label truncate">
                  TJ Wang
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-fill text-label-secondary hover:text-label"
                aria-label="Close navigation menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`w-full min-h-[44px] flex items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-[15px] transition-all duration-200 ${
                      active
                        ? 'bg-surface text-label font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                        : 'text-label-secondary font-medium hover:bg-fill/70 hover:text-label'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon
                        className={`h-5 w-5 shrink-0 ${active ? 'text-accent' : 'text-label-secondary'}`}
                        strokeWidth={1.75}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="rounded-full bg-warning-tint px-2 py-0.5 text-[12px] font-medium text-warning tabular-nums shrink-0">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-separator/70 p-4 bg-surface/60">
              <div className="text-[15px] font-semibold text-label truncate">
                {currentUser.fullName}
              </div>
              <div className="text-[13px] text-label-secondary leading-snug mt-0.5">{roleSummary}</div>
              <button
                type="button"
                onClick={onLogout}
                className="mt-3 apple-btn-secondary w-full"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.75} />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col lg:pl-64 min-w-0">
        {/* Sticky Frosted Top Bar (52px) */}
        <header className="no-print sticky top-0 z-30 flex h-[52px] items-center justify-between gap-2 sm:gap-4 border-b border-separator frosted-bar px-3 sm:px-6">
          {/* Left slot: BrandLogo on mobile; Tablet menu button + logo / Desktop company name */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 md:flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="hidden md:inline-flex lg:hidden h-9 w-9 items-center justify-center rounded-full text-label-secondary hover:bg-fill shrink-0"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" strokeWidth={1.75} />
            </button>
            <BrandLogo height={28} className="lg:hidden" />
            <div className="hidden md:block min-w-0">
              <div className="text-[15px] font-semibold text-label truncate">
                {company?.name || 'TJ Wang'}
              </div>
            </div>
          </div>

          {/* Center slot on phones: current page title */}
          <div className="md:hidden min-w-0 flex-1 text-center px-1">
            <span className="text-[15px] font-semibold text-label truncate block">
              {activeSection === 'users'
                ? canManageUsers(currentUser)
                  ? 'Users'
                  : 'My Team'
                : SECTION_TITLES[activeSection] || 'TJ Wang'}
            </span>
          </div>

          {/* Right slot: Refresh, Notifications, User menu (tablet/desktop) */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {onManualRefresh && (
              <div className="flex items-center gap-2">
                <span className="hidden md:inline text-[12px] text-label-secondary tabular-nums">
                  Updated {formatSyncTime(lastSyncedAt)}
                </span>
                <button
                  type="button"
                  onClick={onManualRefresh}
                  disabled={syncing}
                  title={`Last updated ${formatSyncTime(lastSyncedAt)} — click to refresh`}
                  aria-label="Refresh data"
                  className="inline-flex h-10 w-10 md:h-9 md:w-9 items-center justify-center rounded-full text-label-secondary hover:bg-fill hover:text-label transition-colors disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-[18px] w-[18px] ${syncing ? 'animate-spin text-accent' : ''}`}
                    strokeWidth={1.75}
                  />
                </button>
              </div>
            )}

            {/* Notifications Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((prev) => !prev);
                  setUserMenuOpen(false);
                }}
                className="relative inline-flex h-10 w-10 md:h-9 md:w-9 items-center justify-center rounded-full text-label-secondary hover:bg-fill hover:text-label transition-colors"
                aria-label="Notifications"
              >
                <Bell className="h-[18px] w-[18px]" strokeWidth={1.75} />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[12px] font-semibold text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setNotifOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 z-40 w-[calc(100vw-1.5rem)] max-w-sm sm:w-96 rounded-[18px] bg-surface shadow-2xl overflow-hidden border border-separator/50">
                    <div className="flex items-center justify-between border-b border-separator/60 px-4 py-3">
                      <span className="text-[14px] font-semibold text-label">
                        Notifications ({unreadCount} unread)
                      </span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={onMarkAllRead}
                          className="text-[13px] font-medium text-accent hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-96 overflow-y-auto divide-y divide-separator/60">
                      {notifications.length === 0 ? (
                        <div className="p-6 text-center text-[14px] text-label-secondary">
                          You have no notifications yet.
                        </div>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            onClick={() => {
                              onMarkNotificationRead(n.id);
                              onOpenNotificationEntity(n);
                              setNotifOpen(false);
                            }}
                            className={`cursor-pointer px-4 py-3 hover:bg-fill/50 transition-colors ${
                              n.read ? 'bg-surface' : 'bg-info-tint/50'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="text-[14px] font-semibold text-label">
                                {n.title}
                              </div>
                              <span className="text-[12px] text-label-secondary tabular-nums shrink-0">
                                {formatDateTimeDMY(n.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1 text-[13px] text-label-secondary leading-relaxed">
                              {n.message}
                            </p>
                            <div className="mt-1.5 flex items-center gap-1.5 text-[12px] text-label-secondary">
                              <Mail className="h-3.5 w-3.5 shrink-0" />
                              <span>{n.emailPreviewNote}</span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* User Menu (Tablet & Desktop) */}
            <div className="relative hidden md:block">
              <button
                type="button"
                onClick={() => {
                  setUserMenuOpen((prev) => !prev);
                  setNotifOpen(false);
                }}
                className="inline-flex h-9 items-center gap-2 rounded-full bg-fill/80 px-3 text-[13px] font-medium text-label hover:bg-fill transition-colors whitespace-nowrap"
                aria-label="User menu"
              >
                <UserCircle className="h-4 w-4 text-label-secondary shrink-0" strokeWidth={1.75} />
                <span className="max-w-[140px] truncate">{currentUser.fullName}</span>
              </button>

              {userMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setUserMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 z-40 w-60 rounded-[18px] bg-surface shadow-2xl border border-separator/50 overflow-hidden p-2 space-y-1">
                    <div className="px-3 py-2 border-b border-separator/60">
                      <div className="text-[14px] font-semibold text-label truncate">
                        {currentUser.fullName}
                      </div>
                      <div className="text-[13px] text-label-secondary leading-snug mt-0.5">
                        {company?.pvPrefix} · {roleSummary}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onNavigate('profile');
                        setUserMenuOpen(false);
                      }}
                      className="w-full text-left rounded-[10px] px-3 py-2 text-[14px] text-label hover:bg-fill transition-colors flex items-center gap-2"
                    >
                      <UserCircle className="h-4 w-4 text-label-secondary" strokeWidth={1.75} />
                      Profile &amp; Bank Details
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onLogout();
                      }}
                      className="w-full text-left rounded-[10px] px-3 py-2 text-[14px] text-danger hover:bg-danger-tint transition-colors flex items-center gap-2"
                    >
                      <LogOut className="h-4 w-4" strokeWidth={1.75} />
                      Sign Out
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Desktop New Claim Pill */}
            <button
              type="button"
              onClick={() => onNavigate('new_claim')}
              aria-label="New Claim"
              className="hidden md:inline-flex items-center justify-center gap-1.5 rounded-full bg-accent hover:bg-accent-hover active:bg-accent-pressed px-4 h-9 text-[13px] font-medium text-white transition-all whitespace-nowrap shrink-0"
            >
              <FilePlus2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>New Claim</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 md:pb-12 max-w-[1200px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* iOS-Style Bottom Tab Bar on Phones (<768px) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden no-print fixed bottom-0 inset-x-0 z-30 frosted-bar border-t border-separator pb-safe"
      >
        <div className="grid grid-cols-5 items-end px-1 pt-1.5">
          {/* 1. Home */}
          <button
            type="button"
            onClick={() => onNavigate(homeItem.id)}
            className={`flex flex-col items-center justify-center min-h-[48px] py-1 gap-0.5 transition-colors ${
              activeSection === homeItem.id ? 'text-accent' : 'text-label-secondary'
            }`}
          >
            <homeItem.icon className="h-6 w-6 shrink-0" strokeWidth={1.75} />
            <span className="type-caption truncate max-w-full">Home</span>
          </button>

          {/* 2. Claims */}
          <button
            type="button"
            onClick={() => onNavigate(claimsItem.id)}
            className={`flex flex-col items-center justify-center min-h-[48px] py-1 gap-0.5 transition-colors ${
              activeSection === claimsItem.id ? 'text-accent' : 'text-label-secondary'
            }`}
          >
            <claimsItem.icon className="h-6 w-6 shrink-0" strokeWidth={1.75} />
            <span className="type-caption truncate max-w-full">Claims</span>
          </button>

          {/* 3. Centre New Claim (filled accent circle icon) */}
          <button
            type="button"
            onClick={() => onNavigate(newClaimItem.id)}
            aria-label="New Claim"
            className={`flex flex-col items-center justify-center min-h-[48px] py-1 gap-0.5 transition-transform active:scale-[0.96] ${
              activeSection === newClaimItem.id ? 'text-accent' : 'text-label-secondary'
            }`}
          >
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-accent text-white shadow-sm">
              <Plus className="h-4 w-4" strokeWidth={2.5} />
            </span>
            <span className={`type-caption truncate max-w-full ${activeSection === newClaimItem.id ? 'text-accent' : 'text-label'}`}>
              New Claim
            </span>
          </button>

          {/* 4. Role Queue or Reports */}
          <button
            type="button"
            onClick={() => onNavigate(fourthItem.id)}
            className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 gap-0.5 transition-colors ${
              activeSection === fourthItem.id ? 'text-accent' : 'text-label-secondary'
            }`}
          >
            <span className="relative inline-flex">
              <fourthItem.icon className="h-6 w-6 shrink-0" strokeWidth={1.75} />
              {fourthItem.badge !== undefined && fourthItem.badge > 0 && (
                <span className="absolute -top-1 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[12px] font-semibold text-white tabular-nums">
                  {fourthItem.badge}
                </span>
              )}
            </span>
            <span className="type-caption truncate max-w-full">
              {fourthItem.shortLabel || fourthItem.label}
            </span>
          </button>

          {/* 5. More (opens drawer) */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 gap-0.5 transition-colors ${
              moreIsActive ? 'text-accent' : 'text-label-secondary'
            }`}
          >
            <span className="relative inline-flex">
              <MoreHorizontal className="h-6 w-6 shrink-0" strokeWidth={1.75} />
              {moreBadgeTotal > 0 && (
                <span className="absolute -top-1 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-warning px-1 text-[12px] font-semibold text-white tabular-nums">
                  {moreBadgeTotal}
                </span>
              )}
            </span>
            <span className="type-caption truncate max-w-full">More</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
