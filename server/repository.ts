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
import { buildReferenceData } from './referenceData.ts';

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
  getNotificationsForUser(userId: string): Promise<AppNotification[]>;
  getAttachmentRecord(id: string): Promise<StoredAttachmentRecord | null>;
  runTransaction<T>(fn: (tx: RepoTransaction) => Promise<T>): Promise<T>;
}

export interface StorageService {
  uploadFile(storagePath: string, buffer: Buffer, contentType: string): Promise<void>;
  downloadFile(storagePath: string): Promise<{ buffer: Buffer; contentType: string } | null>;
}

export interface DecodedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface AuthAdminService {
  verifyIdToken(idToken: string): Promise<DecodedAuthUser>;
  setUserDisabled(uid: string, disabled: boolean): Promise<void>;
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
    const companiesSnap = await this.db.collection(COLLECTIONS.companies).limit(1).get();
    if (!companiesSnap.empty) {
      return false;
    }

    return this.db.runTransaction(async (t) => {
      const checkSnap = await t.get(this.db.collection(COLLECTIONS.companies).limit(1));
      if (!checkSnap.empty) {
        return false;
      }

      const refData = buildReferenceData();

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
        this.db.collection(COLLECTIONS.auditLogs).doc(refData.initAuditLog.id),
        stripUndefined(refData.initAuditLog),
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
    return this.readCollection<User>(COLLECTIONS.users);
  }

  async getUserById(id: string): Promise<User | null> {
    const doc = await this.db.collection(COLLECTIONS.users).doc(id).get();
    return doc.exists ? (doc.data() as User) : null;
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

  async getNotificationsForUser(userId: string): Promise<AppNotification[]> {
    const snap = await this.db
      .collection(COLLECTIONS.notifications)
      .where('userId', '==', userId)
      .get();
    const list = snap.docs.map((d) => d.data() as AppNotification);
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getAttachmentRecord(id: string): Promise<StoredAttachmentRecord | null> {
    const doc = await this.db.collection(COLLECTIONS.attachments).doc(id).get();
    return doc.exists ? (doc.data() as StoredAttachmentRecord) : null;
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
          if (userOverlay.has(id)) return cloneData(userOverlay.get(id)!);
          const doc = await t.get(this.db.collection(COLLECTIONS.users).doc(id));
          return doc.exists ? (doc.data() as User) : null;
        },
        getAllUsers: async () => {
          const snap = await t.get(this.db.collection(COLLECTIONS.users));
          const map = new Map<string, User>();
          for (const d of snap.docs) map.set(d.id, d.data() as User);
          for (const [k, v] of userOverlay.entries()) map.set(k, v);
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

export class FirestoreStorageService implements StorageService {
  async uploadFile(storagePath: string, buffer: Buffer, contentType: string): Promise<void> {
    const bucket = getAdminBucket();
    const file = bucket.file(storagePath);
    await file.save(buffer, {
      resumable: false,
      metadata: {
        contentType,
      },
    });
  }

  async downloadFile(
    storagePath: string,
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    const bucket = getAdminBucket();
    const file = bucket.file(storagePath);
    const [exists] = await file.exists();
    if (!exists) return null;
    const [[buffer], [metadata]] = await Promise.all([file.download(), file.getMetadata()]);
    return {
      buffer,
      contentType: String(metadata.contentType || 'application/octet-stream'),
    };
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
    if (this.companies.size > 0) return false;
    const refData = buildReferenceData();
    for (const c of refData.companies) this.companies.set(c.id, cloneData(c));
    for (const d of refData.departments) this.departments.set(d.id, cloneData(d));
    for (const cat of refData.categories) this.categories.set(cat.id, cloneData(cat));
    for (const gl of refData.glAccounts) this.glAccounts.set(gl.id, cloneData(gl));
    for (const m of refData.categoryGlMappings) {
      this.categoryGlMappings.set(mappingDocId(m.companyId, m.categoryId), cloneData(m));
    }
    this.settings = cloneData(refData.settings);
    this.auditLogs.unshift(cloneData(refData.initAuditLog));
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
    return cloneData(Array.from(this.users.values()));
  }

  async getUserById(id: string): Promise<User | null> {
    const u = this.users.get(id);
    return u ? cloneData(u) : null;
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

  async getNotificationsForUser(userId: string): Promise<AppNotification[]> {
    return cloneData(
      Array.from(this.notifications.values()).filter((n) => n.userId === userId),
    ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getAttachmentRecord(id: string): Promise<StoredAttachmentRecord | null> {
    const r = this.attachments.get(id);
    return r ? cloneData(r) : null;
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
          return u ? cloneData(u) : null;
        },
        getAllUsers: async () => cloneData(Array.from(stagedUsers.values())),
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
}

export class FakeAuthAdminService implements AuthAdminService {
  tokens = new Map<string, DecodedAuthUser>();
  disabledUids = new Set<string>();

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
}
