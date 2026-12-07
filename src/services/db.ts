import type {
  AppNotification,
  AppSettings,
  AuditLogEntry,
  Category,
  CategoryGLMapping,
  Claim,
  Company,
  Department,
  GLAccount,
  PaymentVoucher,
  PortalDatabase,
  User,
} from '../types';
import { createSeedDatabase } from './seedData';

import { computeApprovedTotal } from '../domain/approvedAmounts';

/**
 * Single data-access module wrapping localStorage.
 * No UI component may access localStorage directly; a later milestone will swap
 * this module for Firebase Firestore & Auth.
 */

const STORAGE_KEY = 'wang_group_claims_portal_db_v1';

let cache: PortalDatabase | null = null;

function normalizeDatabase(rawDb: PortalDatabase): PortalDatabase {
  const claims = Array.isArray(rawDb.claims)
    ? rawDb.claims.map((claim) => {
        const lines = Array.isArray(claim.lines)
          ? claim.lines.map((line) => ({
              ...line,
              approvedAmount:
                line.approvedAmount === undefined ? null : line.approvedAmount,
              amountDecisions: Array.isArray(line.amountDecisions)
                ? line.amountDecisions
                : [],
            }))
          : [];
        const approvedTotal =
          typeof claim.approvedTotal === 'number' && Number.isFinite(claim.approvedTotal)
            ? claim.approvedTotal
            : computeApprovedTotal(lines);
        return {
          ...claim,
          lines,
          approvedTotal,
        };
      })
    : [];

  return {
    ...rawDb,
    claims,
  };
}

function readDb(): PortalDatabase {
  if (cache) return cache;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PortalDatabase;
      if (parsed && Array.isArray(parsed.companies) && Array.isArray(parsed.users)) {
        cache = normalizeDatabase(parsed);
        return cache;
      }
    }
  } catch (err) {
    console.warn('[db] failed to load localStorage state, reseeding:', err);
  }
  const seeded = createSeedDatabase();
  writeDb(seeded);
  return seeded;
}

function writeDb(next: PortalDatabase): void {
  cache = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (err) {
    console.error('[db] localStorage write error (possibly quota exceeded):', err);
  }
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getDatabaseSnapshot(): PortalDatabase {
  return readDb();
}

export function resetDemoData(): PortalDatabase {
  const seeded = createSeedDatabase();
  writeDb(seeded);
  return seeded;
}

// Session
export function getCurrentUserId(): string | null {
  return readDb().currentUserId;
}

export function setCurrentUserId(userId: string | null): void {
  const db = readDb();
  writeDb({ ...db, currentUserId: userId });
}

// Companies & Departments
export function getCompanies(): Company[] {
  return readDb().companies;
}

export function saveCompany(company: Company): Company {
  const db = readDb();
  const exists = db.companies.some((c) => c.id === company.id);
  const companies = exists
    ? db.companies.map((c) => (c.id === company.id ? company : c))
    : [...db.companies, company];
  writeDb({ ...db, companies });
  return company;
}

export function getDepartments(): Department[] {
  return readDb().departments;
}

export function saveDepartment(dept: Department): Department {
  const db = readDb();
  const exists = db.departments.some((d) => d.id === dept.id);
  const departments = exists
    ? db.departments.map((d) => (d.id === dept.id ? dept : d))
    : [...db.departments, dept];
  writeDb({ ...db, departments });
  return dept;
}

// Users
export function getUsers(): User[] {
  return readDb().users;
}

export function getUserById(id: string): User | undefined {
  return readDb().users.find((u) => u.id === id);
}

export function saveUser(user: User): User {
  const db = readDb();
  const exists = db.users.some((u) => u.id === user.id);
  const users = exists
    ? db.users.map((u) => (u.id === user.id ? user : u))
    : [...db.users, user];
  writeDb({ ...db, users });
  return user;
}

// Categories, GL Accounts, Mappings
export function getCategories(): Category[] {
  return readDb().categories;
}

export function saveCategories(categories: Category[]): void {
  const db = readDb();
  writeDb({ ...db, categories });
}

export function getGLAccounts(): GLAccount[] {
  return readDb().glAccounts;
}

export function saveGLAccount(account: GLAccount): GLAccount {
  const db = readDb();
  const exists = db.glAccounts.some((g) => g.id === account.id);
  const glAccounts = exists
    ? db.glAccounts.map((g) => (g.id === account.id ? account : g))
    : [...db.glAccounts, account];
  writeDb({ ...db, glAccounts });
  return account;
}

export function deleteGLAccount(id: string): void {
  const db = readDb();
  writeDb({
    ...db,
    glAccounts: db.glAccounts.filter((g) => g.id !== id),
  });
}

export function getCategoryGLMappings(): CategoryGLMapping[] {
  return readDb().categoryGlMappings;
}

export function saveCategoryGLMapping(mapping: CategoryGLMapping): void {
  const db = readDb();
  const idx = db.categoryGlMappings.findIndex(
    (m) => m.companyId === mapping.companyId && m.categoryId === mapping.categoryId,
  );
  const next =
    idx >= 0
      ? db.categoryGlMappings.map((m, i) => (i === idx ? mapping : m))
      : [...db.categoryGlMappings, mapping];
  writeDb({ ...db, categoryGlMappings: next });
}

export function getDefaultGLForCategory(companyId: string, categoryId: string): string {
  const db = readDb();
  const mapped = db.categoryGlMappings.find(
    (m) => m.companyId === companyId && m.categoryId === categoryId,
  );
  if (mapped) return mapped.glAccountId;
  const fallback = db.glAccounts.find((g) => g.companyId === companyId && g.active);
  return fallback ? fallback.id : '';
}

// Settings
export function getSettings(): AppSettings {
  return readDb().settings;
}

export function saveSettings(settings: AppSettings): AppSettings {
  const db = readDb();
  writeDb({ ...db, settings });
  return settings;
}

// Claims
export function getClaims(): Claim[] {
  return readDb().claims;
}

export function getClaimById(id: string): Claim | undefined {
  return readDb().claims.find((c) => c.id === id);
}

export function saveClaim(claim: Claim): Claim {
  const db = readDb();
  const exists = db.claims.some((c) => c.id === claim.id);
  const claims = exists
    ? db.claims.map((c) => (c.id === claim.id ? claim : c))
    : [claim, ...db.claims];
  writeDb({ ...db, claims });
  return claim;
}

// Payment Vouchers
export function getPaymentVouchers(): PaymentVoucher[] {
  return readDb().paymentVouchers;
}

export function savePaymentVoucher(pv: PaymentVoucher): PaymentVoucher {
  const db = readDb();
  const exists = db.paymentVouchers.some((p) => p.id === pv.id);
  const paymentVouchers = exists
    ? db.paymentVouchers.map((p) => (p.id === pv.id ? pv : p))
    : [pv, ...db.paymentVouchers];
  writeDb({ ...db, paymentVouchers });
  return pv;
}

// Audit Trail (append-only)
export function getAuditLogs(): AuditLogEntry[] {
  return readDb().auditLogs;
}

export function appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestamp'> & { timestamp?: string }): AuditLogEntry {
  const db = readDb();
  const full: AuditLogEntry = {
    ...entry,
    id: uid('aud'),
    timestamp: entry.timestamp || new Date().toISOString(),
  };
  writeDb({
    ...db,
    auditLogs: [full, ...db.auditLogs],
  });
  return full;
}

// Notifications
export function getNotificationsForUser(userId: string): AppNotification[] {
  return readDb().notifications.filter((n) => n.userId === userId);
}

export function addNotification(
  notif: Omit<AppNotification, 'id' | 'createdAt' | 'read'>,
): AppNotification {
  const db = readDb();
  const full: AppNotification = {
    ...notif,
    id: uid('ntf'),
    read: false,
    createdAt: new Date().toISOString(),
  };
  writeDb({
    ...db,
    notifications: [full, ...db.notifications],
  });
  return full;
}

export function markNotificationRead(id: string): void {
  const db = readDb();
  writeDb({
    ...db,
    notifications: db.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
  });
}

export function markAllNotificationsRead(userId: string): void {
  const db = readDb();
  writeDb({
    ...db,
    notifications: db.notifications.map((n) =>
      n.userId === userId ? { ...n, read: true } : n,
    ),
  });
}
