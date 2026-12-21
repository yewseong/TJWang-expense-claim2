import type { Firestore, Transaction } from 'firebase-admin/firestore';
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
  StoredAttachmentRecord,
  User,
} from '../src/types/index.ts';
import { getAdminAuth, getAdminBucket, getAdminFirestore } from './firebaseAdmin.ts';
import { normalizeRoles } from '../src/domain/permissions.ts';
import { HttpError } from './workflow.ts';
import { createReferenceData } from '../src/services/referenceData.ts';

export function makeServerUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Recursively removes keys with `undefined` values so Firestore never rejects writes.
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

export function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export interface RepoTransaction {
  getCompany(id: string): Promise<Company | null>;
  getAllCompanies(): Promise<Company[]>;
  setCompany(company: Company): void;

  getDepartment(id: string): Promise<Department | null>;
  getAllDepartments(): Promise<Department[]>;
  setDepartment(dept: Department): void;

  getUser(id: string): Promise<User | null>;
  getAllUsers(): Promise<User[]>;
  setUser(user: User): void;

  getCategories(): Promise<Category[]>;
  setCategories(categories: Category[]): void;

  getGLAccounts(): Promise<GLAccount[]>;
  setGLAccount(account: GLAccount): void;

  getCategoryGLMappings(): Promise<CategoryGLMapping[]>;
  setCategoryGLMapping(mapping: CategoryGLMapping): void;

  getSettings(): Promise<AppSettings>;
  setSettings(settings: AppSettings): void;

  getClaim(id: string): Promise<Claim | null>;
  getAllClaims(): Promise<Claim[]>;
  setClaim(claim: Claim): void;

  getPaymentVoucher(id: string): Promise<PaymentVoucher | null>;
  getAllPaymentVouchers(): Promise<PaymentVoucher[]>;
  setPaymentVoucher(pv: PaymentVoucher): void;

  getAttachmentRecord(id: string): Promise<StoredAttachmentRecord | null>;
  setAttachmentRecord(record: StoredAttachmentRecord): void;

  allocateSequence(counterId: string): Promise<number>;

  appendAuditLog(
    entry: Omit<AuditLogEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string },
  ): AuditLogEntry;

  addNotification(
    notif: Omit<AppNotification, 'id' | 'createdAt' | 'read'> & { id?: string; createdAt?: string },
  ): AppNotification;

  getNotification(id: string): Promise<AppNotification | null>;
  setNotification(notif: AppNotification): void;
  getNotificationsForUser(userId: string): Promise<AppNotification[]>;
}

export interface DemoDeletionBatch {
  userIds: string[];
  claimIds: string[];
  pvIds: string[];
  notificationIds: string[];
  auditLogIds: string[];
  attachmentIds: string[];
}

export interface ClaimsRepository {
  ensureReferenceDataSeeded(): Promise<boolean>;
  getAllCompanies(): Promise<Company[]>;
  getAllDepartments(): Promise<Department[]>;
  getAllUsers(): Promise<User[]>;
  getUserById(id: string): Promise<User | null>;
  getCategories(): Promise<Category[]>;
  getGLAccounts(): Promise<GLAccount[]>;
  getCategoryGLMappings(): Promise<CategoryGLMapping[]>;
  getSettings(): Promise<AppSettings>;
  getAllClaims(): Promise<Claim[]>;
  getClaimById(id: string): Promise<Claim | null>;
  getAllPaymentVouchers(): Promise<PaymentVoucher[]>;
  getPaymentVoucherById(id: string): Promise<PaymentVoucher | null>;
  getAllAuditLogs(): Promise<AuditLogEntry[]>;
  getAllNotifications(): Promise<AppNotification[]>;
  getNotificationsForUser(userId: string): Promise<AppNotification[]>;
  getAllAttachmentRecords(): Promise<StoredAttachmentRecord[]>;
  getAttachmentRecord(id: string): Promise<StoredAttachmentRecord | null>;
  deleteDocuments(
    deletions: DemoDeletionBatch,
    auditEntry: Omit<AuditLogEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string },
  ): Promise<AuditLogEntry>;
  runTransaction<T>(fn: (tx: RepoTransaction) => Promise<T>): Promise<T>;
}

export class StorageServiceError extends Error {
  bucket: string;
  status?: number;
  cause?: unknown;

  constructor(
    message: string,
    options: { bucket: string; status?: number; cause?: unknown },
  ) {
    super(message);
    this.name = 'StorageServiceError';
    this.bucket = options.bucket;
    this.status = options.status;
    this.cause = options.cause;
  }
}

export interface StorageService {
  uploadFile(storagePath: string, buffer: Buffer, contentType: string): Promise<void>;
  downloadFile(storagePath: string): Promise<{ buffer: Buffer; contentType: string } | null>;
  deleteFile(storagePath: string): Promise<void>;
  listFiles(prefix: string, maxResults?: number): Promise<string[]>;
  bucketExists?(): Promise<boolean>;
}

export interface DecodedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface AuthAdminService {
  verifyIdToken(idToken: string): Promise<DecodedAuthUser>;
  setUserDisabled(uid: string, disabled: boolean): Promise<void>;
  createUser(payload: { email: string; displayName: string }): Promise<{ uid: string }>;
  deleteUser(uid: string): Promise<void>;
  getUser(uid: string): Promise<any>;
  getUserByEmail?(email: string): Promise<{ uid: string }>;
}

const COLLECTIONS = {
  companies: 'companies',
  departments: 'departments',
  users: 'users',
  categories: 'categories',
  glAccounts: 'glAccounts',
  categoryGlMappings: 'categoryGlMappings',
  settings: 'settings',
  claims: 'claims',
  paymentVouchers: 'paymentVouchers',
  auditLogs: 'auditLogs',
  notifications: 'notifications',
  counters: 'counters',
  attachments: 'attachments',
} as const;

const DEFAULT_SETTINGS: AppSettings = {
  approvalThreshold: 2000,
  alternateFinalApproverId: '',
  reminderDays: 3,
  escalationDays: 7,
  maxReceiptAgeDays: 90,
  mileageRatePerKm: 0.6,
  allowedEmailDomains: [],
};

function mappingDocId(companyId: string, categoryId: string): string {
  return `${companyId}__${categoryId}`;
}

export class FirestoreRepository implements ClaimsRepository {
  private get db(): Firestore {
    return getAdminFirestore();
  }

  async ensureReferenceDataSeeded(): Promise<boolean> {
    try {
      const usersSnap = await this.db.collection(COLLECTIONS.users).get();
      const claimsSnap = await this.db.collection(COLLECTIONS.claims).get();
      const allClaims = claimsSnap.docs.map((d) => d.data() as Claim);
      let removedCount = 0;
      for (const doc of usersSnap.docs) {
        const u = doc.data() as User;
        if (u.id && u.id.startsWith('u-local-')) {
          const hasClaims = allClaims.some(
            (c) =>
              c.employeeId === u.id ||
              c.routeSnapshot?.some((s) => s.assignedUserId === u.id || s.actedByUserId === u.id) ||
              c.approvalHistory?.some((h) => h.userId === u.id),
          );
          if (!hasClaims) {
            await doc.ref.delete();
            removedCount++;
          }
        }
      }
      if (removedCount > 0) {
        console.log(`[startup] removed ${removedCount} legacy u-local user(s) with no claims`);
      }
    } catch (err) {
      console.warn('[startup] warning cleaning up u-local users:', err);
    }

    const companiesSnap = await this.db.collection(COLLECTIONS.companies).limit(1).get();
    if (!companiesSnap.empty) {
      return false;
    }

    return this.db.runTransaction(async (t) => {
      const checkSnap = await t.get(this.db.collection(COLLECTIONS.companies).limit(1));
      if (!checkSnap.empty) {
        return false;
      }

      const refData = createReferenceData();
      const initAuditLog: AuditLogEntry = {
        id: 'aud-init',
        timestamp: new Date().toISOString(),
        userId: 'system',
        userName: 'System',
        action: 'REFERENCE_DATA_INITIALISED',
        entityType: 'SETTINGS',
        entityId: 'app',
        after: {
          companies: refData.companies.length,
          departments: refData.departments.length,
          categories: refData.categories.length,
          glAccounts: refData.glAccounts.length,
        },
        comment:
          'Initialised reference data: 4 companies, 8 departments, 13 expense categories, GL chart of accounts, and default portal settings.',
      };

      for (const comp of refData.companies) {
        t.set(this.db.collection(COLLECTIONS.companies).doc(comp.id), stripUndefined(comp));
      }
      for (const dept of refData.departments) {
        t.set(this.db.collection(COLLECTIONS.departments).doc(dept.id), stripUndefined(dept));
      }
      for (const cat of refData.categories) {
        t.set(this.db.collection(COLLECTIONS.categories).doc(cat.id), stripUndefined(cat));
      }
      for (const gl of refData.glAccounts) {
        t.set(this.db.collection(COLLECTIONS.glAccounts).doc(gl.id), stripUndefined(gl));
      }
      for (const mapping of refData.categoryGlMappings) {
        t.set(
          this.db
            .collection(COLLECTIONS.categoryGlMappings)
            .doc(mappingDocId(mapping.companyId, mapping.categoryId)),
          stripUndefined(mapping),
        );
      }
      t.set(this.db.collection(COLLECTIONS.settings).doc('app'), stripUndefined(refData.settings));
      t.set(
        this.db.collection(COLLECTIONS.auditLogs).doc(initAuditLog.id),
        stripUndefined(initAuditLog),
      );
      return true;
    });
  }

  private async readCollection<T>(name: string): Promise<T[]> {
    const snap = await this.db.collection(name).get();
    return snap.docs.map((d) => d.data() as T);
  }

  async getAllCompanies(): Promise<Company[]> {
    const list = await this.readCollection<Company>(COLLECTIONS.companies);
    return list.sort((a, b) => a.id.localeCompare(b.id));
  }

  async getAllDepartments(): Promise<Department[]> {
    const list = await this.readCollection<Department>(COLLECTIONS.departments);
    return list.sort((a, b) => a.id.localeCompare(b.id));
  }

  async getAllUsers(): Promise<User[]> {
    const list = await this.readCollection<User>(COLLECTIONS.users);
    return list.map((u) => ({ ...u, roles: normalizeRoles(u.roles) }));
  }

  async getUserById(id: string): Promise<User | null> {
    const doc = await this.db.collection(COLLECTIONS.users).doc(id).get();
    if (!doc.exists) return null;
    const u = doc.data() as User;
    return { ...u, roles: normalizeRoles(u.roles) };
  }

  async getCategories(): Promise<Category[]> {
    const list = await this.readCollection<Category>(COLLECTIONS.categories);
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getGLAccounts(): Promise<GLAccount[]> {
    const list = await this.readCollection<GLAccount>(COLLECTIONS.glAccounts);
    return list.sort((a, b) => a.code.localeCompare(b.code));
  }

  async getCategoryGLMappings(): Promise<CategoryGLMapping[]> {
    return this.readCollection<CategoryGLMapping>(COLLECTIONS.categoryGlMappings);
  }

  async getSettings(): Promise<AppSettings> {
    const doc = await this.db.collection(COLLECTIONS.settings).doc('app').get();
    return doc.exists ? (doc.data() as AppSettings) : { ...DEFAULT_SETTINGS };
  }

  async getAllClaims(): Promise<Claim[]> {
    const list = await this.readCollection<Claim>(COLLECTIONS.claims);
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getClaimById(id: string): Promise<Claim | null> {
    const doc = await this.db.collection(COLLECTIONS.claims).doc(id).get();
    return doc.exists ? (doc.data() as Claim) : null;
  }

  async getAllPaymentVouchers(): Promise<PaymentVoucher[]> {
    const list = await this.readCollection<PaymentVoucher>(COLLECTIONS.paymentVouchers);
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getPaymentVoucherById(id: string): Promise<PaymentVoucher | null> {
    const doc = await this.db.collection(COLLECTIONS.paymentVouchers).doc(id).get();
    return doc.exists ? (doc.data() as PaymentVoucher) : null;
  }

  async getAllAuditLogs(): Promise<AuditLogEntry[]> {
    const list = await this.readCollection<AuditLogEntry>(COLLECTIONS.auditLogs);
    return list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  async getAllNotifications(): Promise<AppNotification[]> {
    const list = await this.readCollection<AppNotification>(COLLECTIONS.notifications);
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getNotificationsForUser(userId: string): Promise<AppNotification[]> {
    const snap = await this.db
      .collection(COLLECTIONS.notifications)
      .where('userId', '==', userId)
      .get();
    const list = snap.docs.map((d) => d.data() as AppNotification);
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getAllAttachmentRecords(): Promise<StoredAttachmentRecord[]> {
    return this.readCollection<StoredAttachmentRecord>(COLLECTIONS.attachments);
  }

  async getAttachmentRecord(id: string): Promise<StoredAttachmentRecord | null> {
    const doc = await this.db.collection(COLLECTIONS.attachments).doc(id).get();
    return doc.exists ? (doc.data() as StoredAttachmentRecord) : null;
  }

  async deleteDocuments(
    deletions: DemoDeletionBatch,
    auditEntry: Omit<AuditLogEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string },
  ): Promise<AuditLogEntry> {
    const refs = [
      ...deletions.userIds.map((id) => this.db.collection(COLLECTIONS.users).doc(id)),
      ...deletions.claimIds.map((id) => this.db.collection(COLLECTIONS.claims).doc(id)),
      ...deletions.pvIds.map((id) => this.db.collection(COLLECTIONS.paymentVouchers).doc(id)),
      ...deletions.notificationIds.map((id) =>
        this.db.collection(COLLECTIONS.notifications).doc(id),
      ),
      ...deletions.auditLogIds.map((id) => this.db.collection(COLLECTIONS.auditLogs).doc(id)),
      ...deletions.attachmentIds.map((id) => this.db.collection(COLLECTIONS.attachments).doc(id)),
    ];

    const fullAudit: AuditLogEntry = {
      ...cloneData(auditEntry),
      id: auditEntry.id || makeServerUid('aud'),
      timestamp: auditEntry.timestamp || new Date().toISOString(),
    };

    const CHUNK = 450;
    for (let i = 0; i < refs.length; i += CHUNK) {
      const slice = refs.slice(i, i + CHUNK);
      const batch = this.db.batch();
      for (const ref of slice) {
        batch.delete(ref);
      }
      if (i + CHUNK >= refs.length) {
        batch.create(
          this.db.collection(COLLECTIONS.auditLogs).doc(fullAudit.id),
          stripUndefined(fullAudit),
        );
      }
      await batch.commit();
    }

    if (refs.length === 0) {
      await this.db
        .collection(COLLECTIONS.auditLogs)
        .doc(fullAudit.id)
        .create(stripUndefined(fullAudit));
    }

    return fullAudit;
  }

  async runTransaction<T>(fn: (tx: RepoTransaction) => Promise<T>): Promise<T> {
    return this.db.runTransaction(async (t: Transaction) => {
      // Buffer all writes so every Firestore read completes before any write is issued,
      // while preserving read-your-own-writes inside the transaction callback.
      const writes: Array<() => void> = [];

      const companyOverlay = new Map<string, Company>();
      const deptOverlay = new Map<string, Department>();
      const userOverlay = new Map<string, User>();
      const claimOverlay = new Map<string, Claim>();
      const pvOverlay = new Map<string, PaymentVoucher>();
      const glOverlay = new Map<string, GLAccount>();
      const mappingOverlay = new Map<string, CategoryGLMapping>();
      const notifOverlay = new Map<string, AppNotification>();
      const attOverlay = new Map<string, StoredAttachmentRecord>();
      const counterOverlay = new Map<string, number>();
      let categoriesOverlay: Category[] | null = null;
      let settingsOverlay: AppSettings | null = null;

      const queueWrite = (op: () => void) => {
        writes.push(op);
      };

      const txApi: RepoTransaction = {
        getCompany: async (id) => {
          if (companyOverlay.has(id)) return cloneData(companyOverlay.get(id)!);
          const doc = await t.get(this.db.collection(COLLECTIONS.companies).doc(id));
          return doc.exists ? (doc.data() as Company) : null;
        },
        getAllCompanies: async () => {
          const snap = await t.get(this.db.collection(COLLECTIONS.companies));
          const map = new Map<string, Company>();
          for (const d of snap.docs) map.set(d.id, d.data() as Company);
          for (const [k, v] of companyOverlay.entries()) map.set(k, v);
          return Array.from(map.values()).sort((a, b) => a.id.localeCompare(b.id));
        },
        setCompany: (company) => {
          const c = cloneData(company);
          companyOverlay.set(c.id, c);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.companies).doc(c.id), stripUndefined(c)),
          );
        },

        getDepartment: async (id) => {
          if (deptOverlay.has(id)) return cloneData(deptOverlay.get(id)!);
          const doc = await t.get(this.db.collection(COLLECTIONS.departments).doc(id));
          return doc.exists ? (doc.data() as Department) : null;
        },
        getAllDepartments: async () => {
          const snap = await t.get(this.db.collection(COLLECTIONS.departments));
          const map = new Map<string, Department>();
          for (const d of snap.docs) map.set(d.id, d.data() as Department);
          for (const [k, v] of deptOverlay.entries()) map.set(k, v);
          return Array.from(map.values()).sort((a, b) => a.id.localeCompare(b.id));
        },
        setDepartment: (dept) => {
          const d = cloneData(dept);
          deptOverlay.set(d.id, d);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.departments).doc(d.id), stripUndefined(d)),
          );
        },

        getUser: async (id) => {
          if (userOverlay.has(id)) {
            const u = userOverlay.get(id)!;
            return cloneData({ ...u, roles: normalizeRoles(u.roles) });
          }
          const doc = await t.get(this.db.collection(COLLECTIONS.users).doc(id));
          if (!doc.exists) return null;
          const u = doc.data() as User;
          return { ...u, roles: normalizeRoles(u.roles) };
        },
        getAllUsers: async () => {
          const snap = await t.get(this.db.collection(COLLECTIONS.users));
          const map = new Map<string, User>();
          for (const d of snap.docs) {
            const u = d.data() as User;
            map.set(d.id, { ...u, roles: normalizeRoles(u.roles) });
          }
          for (const [k, v] of userOverlay.entries()) {
            map.set(k, { ...v, roles: normalizeRoles(v.roles) });
          }
          return Array.from(map.values());
        },
        setUser: (user) => {
          const u = cloneData(user);
          userOverlay.set(u.id, u);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.users).doc(u.id), stripUndefined(u)),
          );
        },

        getCategories: async () => {
          if (categoriesOverlay) return cloneData(categoriesOverlay);
          const snap = await t.get(this.db.collection(COLLECTIONS.categories));
          return snap.docs.map((d) => d.data() as Category);
        },
        setCategories: (categories) => {
          const list = cloneData(categories);
          categoriesOverlay = list;
          for (const cat of list) {
            queueWrite(() =>
              t.set(this.db.collection(COLLECTIONS.categories).doc(cat.id), stripUndefined(cat)),
            );
          }
        },

        getGLAccounts: async () => {
          const snap = await t.get(this.db.collection(COLLECTIONS.glAccounts));
          const map = new Map<string, GLAccount>();
          for (const d of snap.docs) map.set(d.id, d.data() as GLAccount);
          for (const [k, v] of glOverlay.entries()) map.set(k, v);
          return Array.from(map.values());
        },
        setGLAccount: (account) => {
          const g = cloneData(account);
          glOverlay.set(g.id, g);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.glAccounts).doc(g.id), stripUndefined(g)),
          );
        },

        getCategoryGLMappings: async () => {
          const snap = await t.get(this.db.collection(COLLECTIONS.categoryGlMappings));
          const map = new Map<string, CategoryGLMapping>();
          for (const d of snap.docs) map.set(d.id, d.data() as CategoryGLMapping);
          for (const [k, v] of mappingOverlay.entries()) map.set(k, v);
          return Array.from(map.values());
        },
        setCategoryGLMapping: (mapping) => {
          const m = cloneData(mapping);
          const id = mappingDocId(m.companyId, m.categoryId);
          mappingOverlay.set(id, m);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.categoryGlMappings).doc(id), stripUndefined(m)),
          );
        },

        getSettings: async () => {
          if (settingsOverlay) return cloneData(settingsOverlay);
          const doc = await t.get(this.db.collection(COLLECTIONS.settings).doc('app'));
          return doc.exists ? (doc.data() as AppSettings) : { ...DEFAULT_SETTINGS };
        },
        setSettings: (settings) => {
          const s = cloneData(settings);
          settingsOverlay = s;
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.settings).doc('app'), stripUndefined(s)),
          );
        },

        getClaim: async (id) => {
          if (claimOverlay.has(id)) return cloneData(claimOverlay.get(id)!);
          const doc = await t.get(this.db.collection(COLLECTIONS.claims).doc(id));
          return doc.exists ? (doc.data() as Claim) : null;
        },
        getAllClaims: async () => {
          const snap = await t.get(this.db.collection(COLLECTIONS.claims));
          const map = new Map<string, Claim>();
          for (const d of snap.docs) map.set(d.id, d.data() as Claim);
          for (const [k, v] of claimOverlay.entries()) map.set(k, v);
          return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        },
        setClaim: (claim) => {
          const c = cloneData(claim);
          claimOverlay.set(c.id, c);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.claims).doc(c.id), stripUndefined(c)),
          );
        },

        getPaymentVoucher: async (id) => {
          if (pvOverlay.has(id)) return cloneData(pvOverlay.get(id)!);
          const doc = await t.get(this.db.collection(COLLECTIONS.paymentVouchers).doc(id));
          return doc.exists ? (doc.data() as PaymentVoucher) : null;
        },
        getAllPaymentVouchers: async () => {
          const snap = await t.get(this.db.collection(COLLECTIONS.paymentVouchers));
          const map = new Map<string, PaymentVoucher>();
          for (const d of snap.docs) map.set(d.id, d.data() as PaymentVoucher);
          for (const [k, v] of pvOverlay.entries()) map.set(k, v);
          return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        },
        setPaymentVoucher: (pv) => {
          const p = cloneData(pv);
          pvOverlay.set(p.id, p);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.paymentVouchers).doc(p.id), stripUndefined(p)),
          );
        },

        getAttachmentRecord: async (id) => {
          if (attOverlay.has(id)) return cloneData(attOverlay.get(id)!);
          const doc = await t.get(this.db.collection(COLLECTIONS.attachments).doc(id));
          return doc.exists ? (doc.data() as StoredAttachmentRecord) : null;
        },
        setAttachmentRecord: (record) => {
          const r = cloneData(record);
          attOverlay.set(r.id, r);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.attachments).doc(r.id), stripUndefined(r)),
          );
        },

        allocateSequence: async (counterId) => {
          let current: number;
          if (counterOverlay.has(counterId)) {
            current = counterOverlay.get(counterId)!;
          } else {
            const doc = await t.get(this.db.collection(COLLECTIONS.counters).doc(counterId));
            current = doc.exists ? Number((doc.data() as { value?: number }).value || 0) : 0;
          }
          const next = current + 1;
          counterOverlay.set(counterId, next);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.counters).doc(counterId), { value: next }),
          );
          return next;
        },

        appendAuditLog: (entry) => {
          const full: AuditLogEntry = {
            ...cloneData(entry),
            id: entry.id || makeServerUid('aud'),
            timestamp: entry.timestamp || new Date().toISOString(),
          };
          queueWrite(() =>
            t.create(this.db.collection(COLLECTIONS.auditLogs).doc(full.id), stripUndefined(full)),
          );
          return full;
        },

        addNotification: (notif) => {
          const full: AppNotification = {
            ...cloneData(notif),
            id: notif.id || makeServerUid('ntf'),
            read: false,
            createdAt: notif.createdAt || new Date().toISOString(),
          };
          notifOverlay.set(full.id, full);
          queueWrite(() =>
            t.set(
              this.db.collection(COLLECTIONS.notifications).doc(full.id),
              stripUndefined(full),
            ),
          );
          return full;
        },

        getNotification: async (id) => {
          if (notifOverlay.has(id)) return cloneData(notifOverlay.get(id)!);
          const doc = await t.get(this.db.collection(COLLECTIONS.notifications).doc(id));
          return doc.exists ? (doc.data() as AppNotification) : null;
        },
        setNotification: (notif) => {
          const n = cloneData(notif);
          notifOverlay.set(n.id, n);
          queueWrite(() =>
            t.set(this.db.collection(COLLECTIONS.notifications).doc(n.id), stripUndefined(n)),
          );
        },
        getNotificationsForUser: async (userId) => {
          const snap = await t.get(
            this.db.collection(COLLECTIONS.notifications).where('userId', '==', userId),
          );
          const map = new Map<string, AppNotification>();
          for (const d of snap.docs) map.set(d.id, d.data() as AppNotification);
          for (const [k, v] of notifOverlay.entries()) {
            if (v.userId === userId) map.set(k, v);
          }
          return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        },
      };

      const result = await fn(txApi);
      for (const op of writes) {
        op();
      }
      return result;
    });
  }
}

function extractNumericStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    response?: { status?: unknown };
  };
  for (const candidate of [e.status, e.statusCode, e.code, e.response?.status]) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
    if (typeof candidate === 'string' && /^\d{3}$/.test(candidate.trim())) {
      return Number(candidate.trim());
    }
  }
  return undefined;
}

function getRawErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message || '');
  }
  return String(err || 'Unknown storage error');
}

function toStorageServiceError(
  bucketName: string,
  err: unknown,
  statusOverride?: number,
): StorageServiceError {
  if (err instanceof StorageServiceError) return err;
  const status = statusOverride ?? extractNumericStatus(err);
  const message = getRawErrorMessage(err);
  return new StorageServiceError(message, {
    bucket: bucketName,
    status,
    cause: err,
  });
}

export class FirestoreStorageService implements StorageService {
  async uploadFile(storagePath: string, buffer: Buffer, contentType: string): Promise<void> {
    const bucket = getAdminBucket();
    try {
      const file = bucket.file(storagePath);
      await file.save(buffer, {
        resumable: false,
        metadata: {
          contentType,
        },
      });
    } catch (err: unknown) {
      throw toStorageServiceError(bucket.name, err);
    }
  }

  async downloadFile(
    storagePath: string,
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    const bucket = getAdminBucket();
    try {
      const file = bucket.file(storagePath);
      const [[buffer], [metadata]] = await Promise.all([file.download(), file.getMetadata()]);
      return {
        buffer,
        contentType: String(metadata.contentType || 'application/octet-stream'),
      };
    } catch (err: unknown) {
      const status = extractNumericStatus(err);
      const message = getRawErrorMessage(err);
      const lower = message.toLowerCase();
      if (status === 404) {
        if (lower.includes('bucket does not exist')) {
          throw toStorageServiceError(bucket.name, err, 404);
        }
        try {
          const [bucketExists] = await bucket.exists();
          if (!bucketExists) {
            throw new StorageServiceError('The specified bucket does not exist.', {
              bucket: bucket.name,
              status: 404,
              cause: err,
            });
          }
          return null;
        } catch (bucketErr: unknown) {
          throw toStorageServiceError(bucket.name, bucketErr);
        }
      }
      throw toStorageServiceError(bucket.name, err);
    }
  }

  async deleteFile(storagePath: string): Promise<void> {
    const bucket = getAdminBucket();
    try {
      await bucket.file(storagePath).delete({ ignoreNotFound: true });
    } catch (err: unknown) {
      throw toStorageServiceError(bucket.name, err);
    }
  }

  async listFiles(prefix: string, maxResults?: number): Promise<string[]> {
    const bucket = getAdminBucket();
    try {
      const [files] = await bucket.getFiles(
        maxResults !== undefined ? { prefix, maxResults } : { prefix },
      );
      return files.map((f) => f.name);
    } catch (err: unknown) {
      throw toStorageServiceError(bucket.name, err);
    }
  }

  async bucketExists(): Promise<boolean> {
    const bucket = getAdminBucket();
    try {
      const [exists] = await bucket.exists();
      return exists;
    } catch (err: unknown) {
      throw toStorageServiceError(bucket.name, err);
    }
  }
}

export class FirestoreAuthAdminService implements AuthAdminService {
  async verifyIdToken(idToken: string): Promise<DecodedAuthUser> {
    const decoded = await getAdminAuth().verifyIdToken(idToken);
    return {
      uid: decoded.uid,
      email: (decoded.email || '').toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
    };
  }

  async setUserDisabled(uid: string, disabled: boolean): Promise<void> {
    await getAdminAuth().updateUser(uid, { disabled });
  }

  async createUser(payload: { email: string; displayName: string }): Promise<{ uid: string }> {
    try {
      const userRecord = await getAdminAuth().createUser({
        email: payload.email,
        displayName: payload.displayName,
        emailVerified: true,
      });
      return { uid: userRecord.uid };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('already exists') || msg.includes('EMAIL_EXISTS')) {
        throw new HttpError(409, 'An account with this email already exists.');
      }
      throw err;
    }
  }

  async deleteUser(uid: string): Promise<void> {
    try {
      await getAdminAuth().deleteUser(uid);
    } catch {
      // ignore if not found
    }
  }

  async getUser(uid: string): Promise<any> {
    return getAdminAuth().getUser(uid);
  }

  async getUserByEmail(email: string): Promise<{ uid: string }> {
    const userRecord = await getAdminAuth().getUserByEmail(email);
    return { uid: userRecord.uid };
  }
}

/**
 * In-memory fake repository & storage/auth services for fast unit/integration tests
 * that execute against the exact same server workflow and Express API routes.
 */
export class InMemoryRepository implements ClaimsRepository {
  companies = new Map<string, Company>();
  departments = new Map<string, Department>();
  users = new Map<string, User>();
  categories = new Map<string, Category>();
  glAccounts = new Map<string, GLAccount>();
  categoryGlMappings = new Map<string, CategoryGLMapping>();
  settings: AppSettings = { ...DEFAULT_SETTINGS };
  claims = new Map<string, Claim>();
  paymentVouchers = new Map<string, PaymentVoucher>();
  auditLogs: AuditLogEntry[] = [];
  notifications = new Map<string, AppNotification>();
  counters = new Map<string, number>();
  attachments = new Map<string, StoredAttachmentRecord>();

  private txChain: Promise<unknown> = Promise.resolve();

  async ensureReferenceDataSeeded(): Promise<boolean> {
    let removedCount = 0;
    for (const [id, u] of this.users.entries()) {
      if (id.startsWith('u-local-')) {
        const hasClaims = Array.from(this.claims.values()).some(
          (c) =>
            c.employeeId === id ||
            c.routeSnapshot?.some((s) => s.assignedUserId === id || s.actedByUserId === id) ||
            c.approvalHistory?.some((h) => h.userId === id),
        );
        if (!hasClaims) {
          this.users.delete(id);
          removedCount++;
        }
      }
    }
    if (removedCount > 0) {
      console.log(`[startup] removed ${removedCount} legacy u-local user(s) with no claims`);
    }

    if (this.companies.size > 0) return false;
    const refData = createReferenceData();
    const initAuditLog: AuditLogEntry = {
      id: 'aud-init',
      timestamp: new Date().toISOString(),
      userId: 'system',
      userName: 'System',
      action: 'REFERENCE_DATA_INITIALISED',
      entityType: 'SETTINGS',
      entityId: 'app',
      after: {
        companies: refData.companies.length,
        departments: refData.departments.length,
        categories: refData.categories.length,
        glAccounts: refData.glAccounts.length,
      },
      comment:
        'Initialised reference data: 4 companies, 8 departments, 13 expense categories, GL chart of accounts, and default portal settings.',
    };
    for (const c of refData.companies) this.companies.set(c.id, cloneData(c));
    for (const d of refData.departments) this.departments.set(d.id, cloneData(d));
    for (const cat of refData.categories) this.categories.set(cat.id, cloneData(cat));
    for (const gl of refData.glAccounts) this.glAccounts.set(gl.id, cloneData(gl));
    for (const m of refData.categoryGlMappings) {
      this.categoryGlMappings.set(mappingDocId(m.companyId, m.categoryId), cloneData(m));
    }
    this.settings = cloneData(refData.settings);
    this.auditLogs.unshift(initAuditLog);
    return true;
  }

  async getAllCompanies(): Promise<Company[]> {
    return cloneData(Array.from(this.companies.values())).sort((a, b) => a.id.localeCompare(b.id));
  }

  async getAllDepartments(): Promise<Department[]> {
    return cloneData(Array.from(this.departments.values())).sort((a, b) =>
      a.id.localeCompare(b.id),
    );
  }

  async getAllUsers(): Promise<User[]> {
    return cloneData(Array.from(this.users.values())).map((u) => ({
      ...u,
      roles: normalizeRoles(u.roles),
    }));
  }

  async getUserById(id: string): Promise<User | null> {
    const u = this.users.get(id);
    return u ? cloneData({ ...u, roles: normalizeRoles(u.roles) }) : null;
  }

  async getCategories(): Promise<Category[]> {
    return cloneData(Array.from(this.categories.values())).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  async getGLAccounts(): Promise<GLAccount[]> {
    return cloneData(Array.from(this.glAccounts.values())).sort((a, b) =>
      a.code.localeCompare(b.code),
    );
  }

  async getCategoryGLMappings(): Promise<CategoryGLMapping[]> {
    return cloneData(Array.from(this.categoryGlMappings.values()));
  }

  async getSettings(): Promise<AppSettings> {
    return cloneData(this.settings);
  }

  async getAllClaims(): Promise<Claim[]> {
    return cloneData(Array.from(this.claims.values())).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  async getClaimById(id: string): Promise<Claim | null> {
    const c = this.claims.get(id);
    return c ? cloneData(c) : null;
  }

  async getAllPaymentVouchers(): Promise<PaymentVoucher[]> {
    return cloneData(Array.from(this.paymentVouchers.values())).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  async getPaymentVoucherById(id: string): Promise<PaymentVoucher | null> {
    const pv = this.paymentVouchers.get(id);
    return pv ? cloneData(pv) : null;
  }

  async getAllAuditLogs(): Promise<AuditLogEntry[]> {
    return cloneData(this.auditLogs).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  async getAllNotifications(): Promise<AppNotification[]> {
    return cloneData(Array.from(this.notifications.values())).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  async getNotificationsForUser(userId: string): Promise<AppNotification[]> {
    return cloneData(
      Array.from(this.notifications.values()).filter((n) => n.userId === userId),
    ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getAllAttachmentRecords(): Promise<StoredAttachmentRecord[]> {
    return cloneData(Array.from(this.attachments.values()));
  }

  async getAttachmentRecord(id: string): Promise<StoredAttachmentRecord | null> {
    const r = this.attachments.get(id);
    return r ? cloneData(r) : null;
  }

  async deleteDocuments(
    deletions: DemoDeletionBatch,
    auditEntry: Omit<AuditLogEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string },
  ): Promise<AuditLogEntry> {
    const run = this.txChain.then(async () => {
      for (const id of deletions.userIds) this.users.delete(id);
      for (const id of deletions.claimIds) this.claims.delete(id);
      for (const id of deletions.pvIds) this.paymentVouchers.delete(id);
      for (const id of deletions.notificationIds) this.notifications.delete(id);
      for (const id of deletions.attachmentIds) this.attachments.delete(id);
      if (deletions.auditLogIds.length > 0) {
        const dropSet = new Set(deletions.auditLogIds);
        this.auditLogs = this.auditLogs.filter((l) => !dropSet.has(l.id));
      }
      const fullAudit: AuditLogEntry = {
        ...cloneData(auditEntry),
        id: auditEntry.id || makeServerUid('aud'),
        timestamp: auditEntry.timestamp || new Date().toISOString(),
      };
      this.auditLogs.unshift(fullAudit);
      return cloneData(fullAudit);
    });
    this.txChain = run.catch(() => {});
    return run;
  }

  async runTransaction<T>(fn: (tx: RepoTransaction) => Promise<T>): Promise<T> {
    const run = this.txChain.then(async () => {
      // Stage writes in a copy-on-commit buffer so failed transactions roll back atomically
      const stagedCompanies = new Map(this.companies);
      const stagedDepartments = new Map(this.departments);
      const stagedUsers = new Map(this.users);
      const stagedCategories = new Map(this.categories);
      const stagedGLAccounts = new Map(this.glAccounts);
      const stagedMappings = new Map(this.categoryGlMappings);
      let stagedSettings = cloneData(this.settings);
      const stagedClaims = new Map(this.claims);
      const stagedPVs = new Map(this.paymentVouchers);
      const stagedAuditLogs = [...this.auditLogs];
      const stagedNotifications = new Map(this.notifications);
      const stagedCounters = new Map(this.counters);
      const stagedAttachments = new Map(this.attachments);

      const txApi: RepoTransaction = {
        getCompany: async (id) => {
          const c = stagedCompanies.get(id);
          return c ? cloneData(c) : null;
        },
        getAllCompanies: async () =>
          cloneData(Array.from(stagedCompanies.values())).sort((a, b) => a.id.localeCompare(b.id)),
        setCompany: (company) => {
          stagedCompanies.set(company.id, cloneData(company));
        },

        getDepartment: async (id) => {
          const d = stagedDepartments.get(id);
          return d ? cloneData(d) : null;
        },
        getAllDepartments: async () =>
          cloneData(Array.from(stagedDepartments.values())).sort((a, b) =>
            a.id.localeCompare(b.id),
          ),
        setDepartment: (dept) => {
          stagedDepartments.set(dept.id, cloneData(dept));
        },

        getUser: async (id) => {
          const u = stagedUsers.get(id);
          return u ? cloneData({ ...u, roles: normalizeRoles(u.roles) }) : null;
        },
        getAllUsers: async () =>
          cloneData(Array.from(stagedUsers.values())).map((u) => ({
            ...u,
            roles: normalizeRoles(u.roles),
          })),
        setUser: (user) => {
          stagedUsers.set(user.id, cloneData(user));
        },

        getCategories: async () => cloneData(Array.from(stagedCategories.values())),
        setCategories: (cats) => {
          for (const cat of cats) {
            stagedCategories.set(cat.id, cloneData(cat));
          }
        },

        getGLAccounts: async () => cloneData(Array.from(stagedGLAccounts.values())),
        setGLAccount: (acc) => {
          stagedGLAccounts.set(acc.id, cloneData(acc));
        },

        getCategoryGLMappings: async () => cloneData(Array.from(stagedMappings.values())),
        setCategoryGLMapping: (m) => {
          stagedMappings.set(mappingDocId(m.companyId, m.categoryId), cloneData(m));
        },

        getSettings: async () => cloneData(stagedSettings),
        setSettings: (s) => {
          stagedSettings = cloneData(s);
        },

        getClaim: async (id) => {
          const c = stagedClaims.get(id);
          return c ? cloneData(c) : null;
        },
        getAllClaims: async () =>
          cloneData(Array.from(stagedClaims.values())).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          ),
        setClaim: (claim) => {
          stagedClaims.set(claim.id, cloneData(claim));
        },

        getPaymentVoucher: async (id) => {
          const pv = stagedPVs.get(id);
          return pv ? cloneData(pv) : null;
        },
        getAllPaymentVouchers: async () =>
          cloneData(Array.from(stagedPVs.values())).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          ),
        setPaymentVoucher: (pv) => {
          stagedPVs.set(pv.id, cloneData(pv));
        },

        getAttachmentRecord: async (id) => {
          const rec = stagedAttachments.get(id);
          return rec ? cloneData(rec) : null;
        },
        setAttachmentRecord: (rec) => {
          stagedAttachments.set(rec.id, cloneData(rec));
        },

        allocateSequence: async (counterId) => {
          const next = (stagedCounters.get(counterId) ?? 0) + 1;
          stagedCounters.set(counterId, next);
          return next;
        },

        appendAuditLog: (entry) => {
          const full: AuditLogEntry = {
            ...cloneData(entry),
            id: entry.id || makeServerUid('aud'),
            timestamp: entry.timestamp || new Date().toISOString(),
          };
          stagedAuditLogs.unshift(full);
          return cloneData(full);
        },

        addNotification: (notif) => {
          const full: AppNotification = {
            ...cloneData(notif),
            id: notif.id || makeServerUid('ntf'),
            read: false,
            createdAt: notif.createdAt || new Date().toISOString(),
          };
          stagedNotifications.set(full.id, full);
          return cloneData(full);
        },

        getNotification: async (id) => {
          const n = stagedNotifications.get(id);
          return n ? cloneData(n) : null;
        },
        setNotification: (notif) => {
          stagedNotifications.set(notif.id, cloneData(notif));
        },
        getNotificationsForUser: async (userId) =>
          cloneData(
            Array.from(stagedNotifications.values()).filter((n) => n.userId === userId),
          ),
      };

      const result = await fn(txApi);

      // Commit staged maps
      this.companies = stagedCompanies;
      this.departments = stagedDepartments;
      this.users = stagedUsers;
      this.categories = stagedCategories;
      this.glAccounts = stagedGLAccounts;
      this.categoryGlMappings = stagedMappings;
      this.settings = stagedSettings;
      this.claims = stagedClaims;
      this.paymentVouchers = stagedPVs;
      this.auditLogs = stagedAuditLogs;
      this.notifications = stagedNotifications;
      this.counters = stagedCounters;
      this.attachments = stagedAttachments;

      return result;
    });

    this.txChain = run.catch(() => {});
    return run;
  }
}

export class InMemoryStorageService implements StorageService {
  files = new Map<string, { buffer: Buffer; contentType: string }>();

  async uploadFile(storagePath: string, buffer: Buffer, contentType: string): Promise<void> {
    this.files.set(storagePath, { buffer: Buffer.from(buffer), contentType });
  }

  async downloadFile(
    storagePath: string,
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    return this.files.get(storagePath) || null;
  }

  async deleteFile(storagePath: string): Promise<void> {
    this.files.delete(storagePath);
  }

  async listFiles(prefix: string, maxResults?: number): Promise<string[]> {
    const matches = Array.from(this.files.keys()).filter((k) => k.startsWith(prefix));
    return maxResults !== undefined ? matches.slice(0, maxResults) : matches;
  }

  async bucketExists(): Promise<boolean> {
    return true;
  }
}

export class FakeAuthAdminService implements AuthAdminService {
  tokens = new Map<string, DecodedAuthUser>();
  disabledUids = new Set<string>();
  createdUsers = new Map<string, { email: string; displayName: string }>();

  registerToken(token: string, user: DecodedAuthUser): void {
    this.tokens.set(token, user);
  }

  async verifyIdToken(idToken: string): Promise<DecodedAuthUser> {
    const user = this.tokens.get(idToken);
    if (!user || this.disabledUids.has(user.uid)) {
      throw new Error('Invalid or disabled token');
    }
    return user;
  }

  async setUserDisabled(uid: string, disabled: boolean): Promise<void> {
    if (disabled) this.disabledUids.add(uid);
    else this.disabledUids.delete(uid);
  }

  async createUser(payload: { email: string; displayName: string }): Promise<{ uid: string }> {
    const emailLower = payload.email.trim().toLowerCase();
    for (const u of this.createdUsers.values()) {
      if (u.email.toLowerCase() === emailLower) {
        throw new HttpError(409, 'An account with this email already exists.');
      }
    }
    const uid = makeServerUid('usr');
    this.createdUsers.set(uid, { email: payload.email, displayName: payload.displayName });
    return { uid };
  }

  async deleteUser(uid: string): Promise<void> {
    this.createdUsers.delete(uid);
    this.disabledUids.delete(uid);
  }

  async getUser(uid: string): Promise<any> {
    return this.createdUsers.get(uid) || { uid };
  }

  async getUserByEmail(email: string): Promise<{ uid: string }> {
    const emailLower = email.trim().toLowerCase();
    for (const [uid, u] of this.createdUsers.entries()) {
      if (u.email.toLowerCase() === emailLower) {
        return { uid };
      }
    }
    throw new Error('User not found');
  }
}
