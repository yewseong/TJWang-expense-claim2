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
  X,
  ClipboardCheck,
  Mail,
  RefreshCw,
} from 'lucide-react';
import type { AppNotification, Company, User } from '../types';
import { formatDateTimeDMY } from '../domain/formatters';
import {
  canAccessAdmin,
  canAccessGroupCfoQueue,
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
  | 'admin'
  | 'profile';

interface NavItem {
  id: NavSection;
  label: string;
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

  const unreadCount = notifications.filter((n) => !n.read).length;

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'new_claim', label: 'New Claim', icon: FilePlus2 },
    { id: 'my_claims', label: 'Claims & PVs', icon: FileText },
  ];

  if (
    hasRole(currentUser, 'HOD') ||
    hasRole(currentUser, 'COMPANY_HEAD')
  ) {
    navItems.push({
      id: 'approvals',
      label: 'Approvals Queue',
      icon: CheckSquare,
      badge: counts.approvalsWaiting,
    });
  }

  if (hasRole(currentUser, 'CFO_OFFICE')) {
    navItems.push({
      id: 'finance_office',
      label: 'CFO Office',
      icon: Landmark,
      badge: counts.financeWaiting,
    });
  }

  if (canAccessGroupCfoQueue(currentUser, claims)) {
    navItems.push({
      id: 'group_cfo',
      label: 'Group CFO Queue',
      icon: ClipboardCheck,
      badge: counts.cfoWaiting,
    });
  }

  navItems.push({ id: 'reports', label: 'Reports', icon: BarChart3 });

  if (canAccessAdmin(currentUser)) {
    navItems.push({
      id: 'admin',
      label: 'Admin Settings',
      icon: Settings,
      badge: counts.pendingSignups,
    });
  }

  navItems.push({ id: 'profile', label: 'Profile & Bank', icon: UserCircle });

  const handleNavClick = (id: NavSection) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  const roleSummary = currentUser.roles
    .map((r) => r.replace(/_/g, ' '))
    .join(' · ');

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex flex-col justify-center gap-1 border-b border-slate-200 px-5 py-3.5">
          <BrandLogo height={32} className="self-start" />
          <div className="flex items-center gap-1.5 text-xs">
            <span className="font-bold text-slate-900">TJ Wang</span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-500">Staff Claims</span>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`w-full flex items-center justify-between gap-2 rounded-md px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-teal-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums px-1.5 py-0.5 rounded ${
                      active
                        ? 'bg-teal-700 text-white'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4">
          <div className="text-sm font-semibold text-slate-900 truncate">
            {currentUser.fullName}
          </div>
          <div className="text-xs text-slate-500 truncate mt-0.5">{roleSummary}</div>
          <button
            type="button"
            onClick={onLogout}
            className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="fixed inset-y-0 left-0 w-72 bg-white shadow-xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandLogo height={28} />
                <span className="text-sm font-bold text-slate-900 truncate">
                  TJ Wang
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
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
                    className={`w-full flex items-center justify-between gap-2 rounded-md px-3 py-3 text-sm font-medium ${
                      active
                        ? 'bg-teal-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums px-1.5 py-0.5 rounded ${
                          active ? 'bg-teal-700 text-white' : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-slate-200 p-4">
              <div className="text-sm font-semibold text-slate-900">
                {currentUser.fullName}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">{roleSummary}</div>
              <button
                type="button"
                onClick={onLogout}
                className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-700"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col lg:pl-64 min-w-0">
        {/* Top Bar displaying user's company name */}
        <header className="no-print sticky top-0 z-30 flex h-14 sm:h-16 items-center justify-between gap-2 sm:gap-4 border-b border-slate-200 bg-white px-3 sm:px-6">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 shrink-0"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <BrandLogo height={28} className="lg:hidden" />
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-bold text-slate-900 truncate">
                <span className="sm:hidden truncate">{company?.pvPrefix || 'TJ Wang'}</span>
                <span className="hidden sm:inline truncate">{company?.name || 'TJ Wang'}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {onManualRefresh && (
              <div className="flex items-center gap-1.5">
                <span className="hidden md:inline text-[11px] font-mono text-slate-500 tabular-nums">
                  Last updated {formatSyncTime(lastSyncedAt)}
                </span>
                <button
                  type="button"
                  onClick={onManualRefresh}
                  disabled={syncing}
                  title={`Last updated ${formatSyncTime(lastSyncedAt)} — click to refresh`}
                  aria-label="Refresh data"
                  className="inline-flex h-10 w-10 sm:h-auto sm:w-auto sm:p-2 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin text-teal-800' : ''}`} />
                </button>
              </div>
            )}

            {/* Notifications Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                className="relative inline-flex h-10 w-10 sm:h-auto sm:w-auto sm:p-2 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 font-mono text-[11px] font-semibold text-white tabular-nums">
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
                  <div className="absolute right-0 mt-2 z-40 w-[calc(100vw-1.5rem)] max-w-sm sm:w-96 rounded-lg border border-slate-200 bg-white shadow-xl">
                    <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                      <span className="text-sm font-semibold text-slate-900">
                        Notifications ({unreadCount} unread)
                      </span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={onMarkAllRead}
                          className="text-xs font-medium text-teal-800 hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
                      {notifications.length === 0 ? (
                        <div className="p-6 text-center text-sm text-slate-500">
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
                            className={`cursor-pointer px-4 py-3 hover:bg-slate-50 transition-colors ${
                              n.read ? 'bg-white' : 'bg-teal-50/40'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="text-sm font-semibold text-slate-900">
                                {n.title}
                              </div>
                              <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                {formatDateTimeDMY(n.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                              {n.message}
                            </p>
                            <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                              <Mail className="h-3 w-3 shrink-0" />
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

            <button
              type="button"
              onClick={() => onNavigate('new_claim')}
              aria-label="New Claim"
              className={`${
                activeSection === 'my_claims' ? 'hidden sm:inline-flex' : 'inline-flex'
              } h-11 w-11 sm:h-auto sm:w-auto items-center justify-center gap-1.5 rounded-md bg-teal-900 sm:px-4 sm:py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-950 whitespace-nowrap shrink-0`}
            >
              <FilePlus2 className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">New Claim</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
