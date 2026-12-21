import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  Attachment,
  Claim,
  ClaimLine,
  PaymentVoucher,
  PortalDatabase,
  Role,
  User,
} from '../src/types';
import { createReferenceData } from '../src/services/referenceData';
import {
  CREDENTIALS_ERROR_MESSAGE,
  createRuntimeHealthState,
  createServerApp,
  runStartupSeedCheck,
  type ApiDependencies,
} from './app';
import { normalizeStorageBucketName } from './firebaseAdmin';
import { isRecoverableGoogleAuthError } from './processHandlers';
import {
  buildTestReceiptPngBuffer,
  parseReceiptBufferWithMeta,
  type GeminiModelsClient,
} from './receiptParser';
import {
  FakeAuthAdminService,
  InMemoryRepository,
  InMemoryStorageService,
  makeServerUid,
} from './repository';

interface TestHarness {
  baseUrl: string;
  repo: InMemoryRepository;
  storage: InMemoryStorageService;
  authAdmin: FakeAuthAdminService;
  close: () => Promise<void>;
}

const openHarnesses: TestHarness[] = [];

async function createTestHarness(options?: {
  seedReference?: boolean;
  configError?: string | null;
  bootstrapAdminEmail?: string;
  runtimeServiceAccount?: string | null;
  geminiClient?: GeminiModelsClient;
}): Promise<TestHarness> {
  const repo = new InMemoryRepository();
  const storage = new InMemoryStorageService();
  const authAdmin = new FakeAuthAdminService();

  if (options?.seedReference !== false) {
    await repo.ensureReferenceDataSeeded();
  }

  const app = createServerApp({
    deps: {
      repo,
      storage,
      authAdmin,
      getConfigError: () => options?.configError ?? null,
      getBootstrapAdminEmail: () => (options?.bootstrapAdminEmail ?? '').trim(),
      getRuntimeServiceAccount: async () => options?.runtimeServiceAccount ?? null,
      geminiClient: options?.geminiClient,
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const harness: TestHarness = {
    baseUrl,
    repo,
    storage,
    authAdmin,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };

  openHarnesses.push(harness);
  return harness;
}

afterEach(async () => {
  while (openHarnesses.length > 0) {
    const h = openHarnesses.pop()!;
    await h.close();
  }
});

function seedUser(
  harness: TestHarness,
  params: {
    id: string;
    token: string;
    email?: string;
    fullName?: string;
    companyId?: string;
    departmentId?: string;
    roles: Role[];
    status?: User['status'];
    emailVerified?: boolean;
    bankAccountNo?: string;
    icOrStaffNo?: string;
    assignAsDeptHod?: boolean;
  },
): User {
  const email = params.email ?? `${params.id}@wanggroup.my`;
  const emailVerified = params.emailVerified ?? true;
  const user: User = {
    id: params.id,
    email,
    fullName: params.fullName ?? params.id.toUpperCase(),
    icOrStaffNo: params.icOrStaffNo ?? `900101-01-${params.id.slice(-4).padStart(4, '0')}`,
    mobile: '012-3456789',
    companyId: params.companyId ?? 'comp-iwc',
    departmentId: params.departmentId ?? 'dept-iwc-audit',
    roles: params.roles,
    status: params.status ?? 'ACTIVE',
    emailVerified,
    bankName: 'Maybank',
    bankAccountHolder: params.fullName ?? params.id.toUpperCase(),
    bankAccountNo: params.bankAccountNo ?? '501234567890',
    bankDetailsStatus: 'VERIFIED',
    pendingBankDetails: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  harness.repo.users.set(user.id, user);
  harness.authAdmin.registerToken(params.token, {
    uid: user.id,
    email,
    emailVerified,
  });

  if (params.assignAsDeptHod) {
    const dept = harness.repo.departments.get(user.departmentId);
    if (dept) {
      harness.repo.departments.set(dept.id, { ...dept, hodUserId: user.id });
    }
  }

  return user;
}

function makeLine(overrides: Partial<ClaimLine> = {}): ClaimLine {
  return {
    id: overrides.id ?? 'ln-1',
    receiptDate: overrides.receiptDate ?? '2026-11-10',
    merchant: overrides.merchant ?? 'Restoran Nasi Kandar',
    receiptNo: overrides.receiptNo ?? 'RCP-1001',
    description: overrides.description ?? 'Client lunch meeting',
    categoryId: overrides.categoryId ?? 'cat-meals',
    glAccountId: overrides.glAccountId ?? 'gl-comp-iwc-6200',
    currency: overrides.currency ?? 'MYR',
    amount: overrides.amount ?? 120,
    approvedAmount: overrides.approvedAmount ?? null,
    amountDecisions: overrides.amountDecisions ?? [],
    sstAmount: overrides.sstAmount ?? 0,
    sstRegNo: overrides.sstRegNo ?? '',
    eInvoiceUuid: overrides.eInvoiceUuid ?? '',
    attachments: overrides.attachments ?? [],
    noReceipt: overrides.noReceipt ?? true,
    noReceiptReason: overrides.noReceiptReason ?? 'Receipt misplaced during travel',
    flags: [],
    ...overrides,
  };
}

async function apiJson<T = unknown>(
  baseUrl: string,
  path: string,
  options?: {
    method?: string;
    token?: string;
    body?: unknown;
  },
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options?.token) headers.Authorization = `Bearer ${options.token}`;
  if (options?.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

describe('server API integration', () => {
  it('seeds only reference data on startup (4 companies, 8 depts with null HOD, 13 categories, GLs, settings, 1 audit log, 0 users/claims/PVs)', async () => {
    const repo = new InMemoryRepository();
    const firstSeed = await repo.ensureReferenceDataSeeded();
    const secondSeed = await repo.ensureReferenceDataSeeded();

    expect(firstSeed).toBe(true);
    expect(secondSeed).toBe(false);

    const [companies, departments, categories, glAccounts, mappings, users, claims, pvs, logs] =
      await Promise.all([
        repo.getAllCompanies(),
        repo.getAllDepartments(),
        repo.getCategories(),
        repo.getGLAccounts(),
        repo.getCategoryGLMappings(),
        repo.getAllUsers(),
        repo.getAllClaims(),
        repo.getAllPaymentVouchers(),
        repo.getAllAuditLogs(),
      ]);

    expect(companies).toHaveLength(4);
    expect(departments).toHaveLength(8);
    expect(departments.every((d) => d.hodUserId === null)).toBe(true);
    expect(categories).toHaveLength(13);
    expect(glAccounts).toHaveLength(4 * 13);
    expect(mappings).toHaveLength(4 * 13);
    expect(users).toHaveLength(0);
    expect(claims).toHaveLength(0);
    expect(pvs).toHaveLength(0);
    expect(logs).toHaveLength(1);
    expect(logs[0].action).toBe('REFERENCE_DATA_INITIALISED');
  });

  it('returns 200 on /api/health and 503 on other API routes when Firebase is unconfigured', async () => {
    const harness = await createTestHarness({
      seedReference: false,
      configError: 'Database not configured: Missing FIREBASE_PROJECT_ID',
    });

    const health = await apiJson<{ status: string; firebaseConfigured: boolean; error: string }>(
      harness.baseUrl,
      '/api/health',
    );
    expect(health.status).toBe(200);
    expect(health.data.status).toBe('ok');
    expect(health.data.firebaseConfigured).toBe(false);
    expect(health.data.error).toContain('FIREBASE_PROJECT_ID');

    const orgOptions = await apiJson<{ configured: boolean; error: string }>(
      harness.baseUrl,
      '/api/public/org-options',
    );
    expect(orgOptions.status).toBe(503);
    expect(orgOptions.data.configured).toBe(false);
    expect(orgOptions.data.error).toContain('FIREBASE_PROJECT_ID');

    const bootstrap = await apiJson<{ configured: boolean; error: string }>(
      harness.baseUrl,
      '/api/bootstrap',
    );
    expect(bootstrap.status).toBe(503);
    expect(bootstrap.data.configured).toBe(false);
  });

  it('blocks unverified email users and PENDING_APPROVAL users from /api/bootstrap and /api/claims with 403', async () => {
    const harness = await createTestHarness();

    // Register unverified Firebase Auth user via /api/signup
    harness.authAdmin.registerToken('tok-unverified', {
      uid: 'uid-unverified',
      email: 'newstaff@wanggroup.my',
      emailVerified: false,
    });

    const signupRes = await apiJson<{ user: User }>(harness.baseUrl, '/api/signup', {
      method: 'POST',
      token: 'tok-unverified',
      body: {
        fullName: 'New Staff',
        icOrStaffNo: '950505-01-5555',
        mobile: '012-9998888',
        companyId: 'comp-iwc',
        departmentId: 'dept-iwc-audit',
        bankName: 'Maybank',
        bankAccountHolder: 'New Staff',
        bankAccountNo: '1122334455',
      },
    });
    expect(signupRes.status).toBe(201);
    expect(signupRes.data.user.status).toBe('PENDING_APPROVAL');
    expect(signupRes.data.user.emailVerified).toBe(false);

    const bootstrapUnverified = await apiJson<{ code: string }>(
      harness.baseUrl,
      '/api/bootstrap',
      { token: 'tok-unverified' },
    );
    expect(bootstrapUnverified.status).toBe(403);
    expect(bootstrapUnverified.data.code).toBe('EMAIL_NOT_VERIFIED');

    const claimUnverified = await apiJson<{ code: string }>(harness.baseUrl, '/api/claims', {
      method: 'POST',
      token: 'tok-unverified',
      body: { title: 'Test', claimMonth: '2026-11', lines: [makeLine()], submit: true },
    });
    expect(claimUnverified.status).toBe(403);
    expect(claimUnverified.data.code).toBe('EMAIL_NOT_VERIFIED');

    // Verified email, but still PENDING_APPROVAL
    seedUser(harness, {
      id: 'uid-pending',
      token: 'tok-pending',
      roles: ['EMPLOYEE'],
      status: 'PENDING_APPROVAL',
      emailVerified: true,
    });

    const bootstrapPending = await apiJson<{ code: string }>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-pending',
    });
    expect(bootstrapPending.status).toBe(403);
    expect(bootstrapPending.data.code).toBe('PENDING_APPROVAL');

    const claimPending = await apiJson<{ code: string }>(harness.baseUrl, '/api/claims', {
      method: 'POST',
      token: 'tok-pending',
      body: { title: 'Test', claimMonth: '2026-11', lines: [makeLine()], submit: true },
    });
    expect(claimPending.status).toBe(403);
    expect(claimPending.data.code).toBe('PENDING_APPROVAL');
  });

  it('rejects claim approval by a plain EMPLOYEE with 403', async () => {
    const harness = await createTestHarness();
    seedUser(harness, {
      id: 'emp-1',
      token: 'tok-emp-1',
      roles: ['EMPLOYEE'],
    });
    seedUser(harness, {
      id: 'emp-2',
      token: 'tok-emp-2',
      roles: ['EMPLOYEE'],
    });
    seedUser(harness, {
      id: 'hod-1',
      token: 'tok-hod-1',
      roles: ['EMPLOYEE', 'HOD'],
      assignAsDeptHod: true,
    });

    const created = await apiJson<{ claim: Claim }>(harness.baseUrl, '/api/claims', {
      method: 'POST',
      token: 'tok-emp-1',
      body: {
        title: 'November Travel',
        claimMonth: '2026-11',
        lines: [makeLine()],
        submit: true,
      },
    });
    expect(created.status).toBe(200);
    expect(created.data.claim.status).toBe('PENDING_HOD');

    const approveAsEmployee = await apiJson<{ error: string }>(
      harness.baseUrl,
      `/api/claims/${created.data.claim.id}/approve`,
      {
        method: 'POST',
        token: 'tok-emp-2',
        body: { comment: 'Trying to approve' },
      },
    );
    expect(approveAsEmployee.status).toBe(403);
  });

  it('enforces cross-company isolation for claims and receipt file downloads', async () => {
    const harness = await createTestHarness();
    seedUser(harness, {
      id: 'head-iwc',
      token: 'tok-head-iwc',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'COMPANY_HEAD'],
    });
    seedUser(harness, {
      id: 'emp-was',
      token: 'tok-emp-was',
      companyId: 'comp-was',
      departmentId: 'dept-was-acc',
      roles: ['EMPLOYEE'],
    });
    seedUser(harness, {
      id: 'fin-1',
      token: 'tok-fin-1',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'CFO_OFFICE'],
    });

    const draftClaimId = 'clm-was-draft-1';
    const lineId = 'ln-was-1';

    // Upload receipt as WAS employee
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('fake-jpeg-bytes')], { type: 'image/jpeg' }), 'lunch.jpg');
    form.append('parseAi', 'false');

    const uploadRes = await fetch(
      `${harness.baseUrl}/api/claims/${draftClaimId}/lines/${lineId}/attachments`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-emp-was' },
        body: form,
      },
    );
    expect(uploadRes.status).toBe(201);
    const uploadJson = (await uploadRes.json()) as {
      attachment: Attachment;
    };
    const attachmentId = uploadJson.attachment.id;

    // Submit claim for WAS employee with the uploaded attachment
    const claimRes = await apiJson<{ claim: Claim }>(harness.baseUrl, '/api/claims', {
      method: 'POST',
      token: 'tok-emp-was',
      body: {
        draftClaimId,
        title: 'WAS Expense',
        claimMonth: '2026-11',
        lines: [
          makeLine({
            id: lineId,
            glAccountId: 'gl-comp-was-6200',
            attachments: [uploadJson.attachment],
            noReceipt: false,
            noReceiptReason: '',
          }),
        ],
        submit: true,
      },
    });
    expect(claimRes.status).toBe(200);

    // Company Head of IWC must NOT see WAS claim in bootstrap
    const iwcHeadBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-head-iwc',
    });
    expect(iwcHeadBoot.status).toBe(200);
    expect(iwcHeadBoot.data.claims.some((c) => c.id === draftClaimId)).toBe(false);

    // Company Head of IWC must get 403 when trying to download WAS receipt
    const forbiddenFileRes = await fetch(`${harness.baseUrl}/api/files/${attachmentId}`, {
      headers: { Authorization: 'Bearer tok-head-iwc' },
    });
    expect(forbiddenFileRes.status).toBe(403);

    // WAS owner and CFO Office CAN download the receipt
    const ownerFileRes = await fetch(`${harness.baseUrl}/api/files/${attachmentId}`, {
      headers: { Authorization: 'Bearer tok-emp-was' },
    });
    expect(ownerFileRes.status).toBe(200);
    expect(Buffer.from(await ownerFileRes.arrayBuffer()).toString()).toBe('fake-jpeg-bytes');

    const finFileRes = await fetch(`${harness.baseUrl}/api/files/${attachmentId}`, {
      headers: { Authorization: 'Bearer tok-fin-1' },
    });
    expect(finFileRes.status).toBe(200);
  });

  it('scopes user records per role, masks PII for HOD/Company Head, and exposes full records + auditLogs to ADMIN', async () => {
    const harness = await createTestHarness();
    seedUser(harness, {
      id: 'emp-a',
      token: 'tok-emp-a',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      roles: ['EMPLOYEE'],
      bankAccountNo: '501234567890',
      icOrStaffNo: '910101-01-1234',
    });
    seedUser(harness, {
      id: 'emp-b',
      token: 'tok-emp-b',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      roles: ['EMPLOYEE'],
      bankAccountNo: '888877776666',
      icOrStaffNo: '920202-02-9876',
    });
    seedUser(harness, {
      id: 'hod-a',
      token: 'tok-hod-a',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      roles: ['EMPLOYEE', 'HOD'],
      assignAsDeptHod: true,
    });
    seedUser(harness, {
      id: 'fin-a',
      token: 'tok-fin-a',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'CFO_OFFICE'],
    });
    seedUser(harness, {
      id: 'admin-a',
      token: 'tok-admin-a',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'ADMIN'],
    });

    const empBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-emp-a',
    });
    expect(empBoot.status).toBe(200);
    expect(empBoot.data.auditLogs).toEqual([]);
    const selfSeenByEmp = empBoot.data.users.find((u) => u.id === 'emp-a')!;
    expect(selfSeenByEmp.bankAccountNo).toBe('501234567890');
    // Peer employee without shared claim/route is not sent at all
    expect(empBoot.data.users.find((u) => u.id === 'emp-b')).toBeUndefined();

    const hodBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-hod-a',
    });
    expect(hodBoot.status).toBe(200);
    expect(hodBoot.data.auditLogs).toEqual([]);
    const teamPeerSeenByHod = hodBoot.data.users.find((u) => u.id === 'emp-b')!;
    expect(teamPeerSeenByHod.bankAccountNo).toBe('********6666');
    expect(teamPeerSeenByHod.icOrStaffNo).toBe('****9876');

    const finBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-fin-a',
    });
    expect(finBoot.status).toBe(200);
    expect(finBoot.data.auditLogs).toEqual([]);

    const adminBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-admin-a',
    });
    expect(adminBoot.status).toBe(200);
    expect(adminBoot.data.auditLogs.length).toBeGreaterThanOrEqual(1);
    expect(adminBoot.data.users.find((u) => u.id === 'emp-b')!.bankAccountNo).toBe('888877776666');
    expect(adminBoot.data.users.find((u) => u.id === 'emp-b')!.icOrStaffNo).toBe('920202-02-9876');
  });

  it('allocates unique sequential CLM-YYYY-#### numbers under concurrent submissions', async () => {
    const harness = await createTestHarness();
    seedUser(harness, {
      id: 'emp-concurrent',
      token: 'tok-concurrent',
      roles: ['EMPLOYEE'],
    });
    seedUser(harness, {
      id: 'hod-concurrent',
      token: 'tok-hod-concurrent',
      roles: ['EMPLOYEE', 'HOD'],
      assignAsDeptHod: true,
    });

    const requests = Array.from({ length: 6 }, (_, idx) =>
      apiJson<{ claim: Claim }>(harness.baseUrl, '/api/claims', {
        method: 'POST',
        token: 'tok-concurrent',
        body: {
          title: `Concurrent Claim ${idx + 1}`,
          claimMonth: '2026-11',
          lines: [makeLine({ id: `ln-c-${idx + 1}`, receiptNo: `CONC-${idx + 1}` })],
          submit: true,
        },
      }),
    );

    const results = await Promise.all(requests);
    expect(results.every((r) => r.status === 200)).toBe(true);
    const claimNos = results.map((r) => r.data.claim.claimNo).sort();
    expect(new Set(claimNos).size).toBe(6);
    expect(claimNos).toEqual([
      'CLM-2026-0001',
      'CLM-2026-0002',
      'CLM-2026-0003',
      'CLM-2026-0004',
      'CLM-2026-0005',
      'CLM-2026-0006',
    ]);
  });

  it('runs end-to-end over-limit partial approval, PV issuance, and atomic PV cancel/replace', async () => {
    const harness = await createTestHarness();
    seedUser(harness, {
      id: 'emp-e2e',
      token: 'tok-emp-e2e',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      roles: ['EMPLOYEE'],
    });
    seedUser(harness, {
      id: 'hod-e2e',
      token: 'tok-hod-e2e',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      roles: ['EMPLOYEE', 'HOD'],
      assignAsDeptHod: true,
    });
    seedUser(harness, {
      id: 'fin-e2e',
      token: 'tok-fin-e2e',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'CFO_OFFICE'],
    });
    seedUser(harness, {
      id: 'cfo-e2e',
      token: 'tok-cfo-e2e',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'GROUP_CFO'],
    });

    // cat-meals has limitRM = 150; claim RM 220 -> OVER_CATEGORY_LIMIT
    const submitRes = await apiJson<{ claim: Claim }>(harness.baseUrl, '/api/claims', {
      method: 'POST',
      token: 'tok-emp-e2e',
      body: {
        title: 'Team Lunch Over Limit',
        claimMonth: '2026-11',
        lines: [
          makeLine({
            id: 'ln-over',
            categoryId: 'cat-meals',
            amount: 220,
            sstAmount: 12,
          }),
        ],
        submit: true,
      },
    });
    expect(submitRes.status).toBe(200);
    const claimId = submitRes.data.claim.id;
    expect(submitRes.data.claim.status).toBe('PENDING_HOD');
    expect(submitRes.data.claim.totalAmount).toBe(220);
    expect(submitRes.data.claim.lines[0].flags.some((f) => f.code === 'OVER_CATEGORY_LIMIT')).toBe(
      true,
    );

    // HOD must supply an over-limit decision; missing decision -> 400
    const missingDecision = await apiJson<{ error: string }>(
      harness.baseUrl,
      `/api/claims/${claimId}/approve`,
      {
        method: 'POST',
        token: 'tok-hod-e2e',
        body: {},
      },
    );
    expect(missingDecision.status).toBe(400);

    // HOD approves capped at category limit (RM 150)
    const hodApprove = await apiJson<{ claim: Claim }>(
      harness.baseUrl,
      `/api/claims/${claimId}/approve`,
      {
        method: 'POST',
        token: 'tok-hod-e2e',
        body: {
          comment: 'Cap at policy limit',
          lineDecisions: {
            'ln-over': { option: 'LIMIT', reason: 'Exceeds RM 150 meals policy limit' },
          },
        },
      },
    );
    expect(hodApprove.status).toBe(200);
    expect(hodApprove.data.claim.status).toBe('FINANCE_CHECK');
    expect(hodApprove.data.claim.approvedTotal).toBe(150);

    // CFO Office adjusts to custom RM 180
    const finApprove = await apiJson<{ claim: Claim }>(
      harness.baseUrl,
      `/api/claims/${claimId}/approve`,
      {
        method: 'POST',
        token: 'tok-fin-e2e',
        body: {
          lineDecisions: {
            'ln-over': { option: 'CUSTOM', customAmount: 180, reason: 'Director pre-approved' },
          },
        },
      },
    );
    expect(finApprove.status).toBe(200);
    expect(finApprove.data.claim.status).toBe('PENDING_CFO');
    expect(finApprove.data.claim.approvedTotal).toBe(180);

    // Group CFO approves final at RM 180
    const cfoApprove = await apiJson<{ claim: Claim }>(
      harness.baseUrl,
      `/api/claims/${claimId}/approve`,
      {
        method: 'POST',
        token: 'tok-cfo-e2e',
        body: {
          lineDecisions: {
            'ln-over': { option: 'CUSTOM', customAmount: 180, reason: 'Confirmed RM 180' },
          },
        },
      },
    );
    expect(cfoApprove.status).toBe(200);
    expect(cfoApprove.data.claim.status).toBe('APPROVED');
    expect(cfoApprove.data.claim.totalAmount).toBe(220);
    expect(cfoApprove.data.claim.approvedTotal).toBe(180);

    // CFO Office records payment & issues PV for RM 180
    const payRes = await apiJson<{ pv: PaymentVoucher }>(harness.baseUrl, '/api/payments', {
      method: 'POST',
      token: 'tok-fin-e2e',
      body: {
        claimIds: [claimId],
        paidDate: '2026-11-15',
        paymentMethod: 'IBG_DUITNOW',
        paymentReference: 'MBB-IBG-9988',
        payingBankAccount: 'Maybank Operating — 5012-3400-8811',
      },
    });
    expect(payRes.status).toBe(201);
    expect(payRes.data.pv.pvNo).toBe('IWC-PV-2026-0001');
    expect(payRes.data.pv.totalAmount).toBe(180);
    expect(payRes.data.pv.status).toBe('ISSUED');

    // Cancel & replace PV atomically
    const replaceRes = await apiJson<{
      cancelledPv: PaymentVoucher;
      replacementPv: PaymentVoucher;
    }>(harness.baseUrl, `/api/pvs/${payRes.data.pv.id}/cancel`, {
      method: 'POST',
      token: 'tok-fin-e2e',
      body: {
        reason: 'Wrong bank reference typed',
        issueReplacement: true,
        paidDate: '2026-11-16',
        paymentMethod: 'IBG_DUITNOW',
        paymentReference: 'MBB-IBG-9999',
        payingBankAccount: 'Maybank Operating — 5012-3400-8811',
      },
    });
    expect(replaceRes.status).toBe(200);
    expect(replaceRes.data.cancelledPv.status).toBe('CANCELLED');
    expect(replaceRes.data.cancelledPv.replacedByPvId).toBe(replaceRes.data.replacementPv.id);
    expect(replaceRes.data.replacementPv.pvNo).toBe('IWC-PV-2026-0002');
    expect(replaceRes.data.replacementPv.replacesPvId).toBe(payRes.data.pv.id);

    const claimAfterReplace = await harness.repo.getClaimById(claimId);
    expect(claimAfterReplace?.status).toBe('PAID');
    expect(claimAfterReplace?.pvId).toBe(replaceRes.data.replacementPv.id);

    // Cancel replacement PV without issuing replacement -> claim reverts to APPROVED
    const cancelFinalRes = await apiJson<{
      cancelledPv: PaymentVoucher;
      replacementPv?: PaymentVoucher;
    }>(harness.baseUrl, `/api/pvs/${replaceRes.data.replacementPv.id}/cancel`, {
      method: 'POST',
      token: 'tok-fin-e2e',
      body: {
        reason: 'Bank transfer bounced',
        issueReplacement: false,
      },
    });
    expect(cancelFinalRes.status).toBe(200);
    expect(cancelFinalRes.data.cancelledPv.status).toBe('CANCELLED');
    expect(cancelFinalRes.data.replacementPv).toBeUndefined();

    const claimAfterBounce = await harness.repo.getClaimById(claimId);
    expect(claimAfterBounce?.status).toBe('APPROVED');
    expect(claimAfterBounce?.pvId).toBeNull();
  });

  it('createReferenceData returns only reference entities with empty alternateFinalApproverId', () => {
    const ref = createReferenceData();
    expect(ref.companies).toHaveLength(4);
    expect(ref.departments).toHaveLength(8);
    expect(ref.departments.every((d) => d.hodUserId === null)).toBe(true);
    expect(ref.categories).toHaveLength(13);
    expect(ref.glAccounts).toHaveLength(52);
    expect(ref.categoryGlMappings).toHaveLength(52);
    expect(ref.settings.alternateFinalApproverId).toBe('');
  });

  it('auto-promotes first verified BOOTSTRAP_ADMIN_EMAIL user to ACTIVE ADMIN and keeps subsequent sign-ups pending', async () => {
    // 1. Without BOOTSTRAP_ADMIN_EMAIL configured and no admin
    const noBootstrapHarness = await createTestHarness({ bootstrapAdminEmail: '' });
    const orgBefore = await apiJson<{
      hasAdmin: boolean;
      bootstrapEmailConfigured: boolean;
    }>(noBootstrapHarness.baseUrl, '/api/public/org-options');
    expect(orgBefore.status).toBe(200);
    expect(orgBefore.data.hasAdmin).toBe(false);
    expect(orgBefore.data.bootstrapEmailConfigured).toBe(false);

    // 2. With BOOTSTRAP_ADMIN_EMAIL configured
    const harness = await createTestHarness({
      bootstrapAdminEmail: 'First.Admin@wanggroup.my',
    });

    const orgConfigured = await apiJson<{
      hasAdmin: boolean;
      bootstrapEmailConfigured: boolean;
    }>(harness.baseUrl, '/api/public/org-options');
    expect(orgConfigured.status).toBe(200);
    expect(orgConfigured.data.hasAdmin).toBe(false);
    expect(orgConfigured.data.bootstrapEmailConfigured).toBe(true);

    const profileBody = {
      fullName: 'Portal Owner',
      icOrStaffNo: '900101-01-0001',
      mobile: '012-1111111',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      bankName: 'Maybank',
      bankAccountHolder: 'Portal Owner',
      bankAccountNo: '111122223333',
    };

    // Non-matching email stays PENDING_APPROVAL even after verifying email
    harness.authAdmin.registerToken('tok-staff-other', {
      uid: 'uid-staff-other',
      email: 'someone@wanggroup.my',
      emailVerified: true,
    });
    const otherSignup = await apiJson<{ user: User }>(harness.baseUrl, '/api/signup', {
      method: 'POST',
      token: 'tok-staff-other',
      body: { ...profileBody, fullName: 'Other Staff', icOrStaffNo: '900101-01-0002' },
    });
    expect(otherSignup.status).toBe(201);
    expect(otherSignup.data.user.status).toBe('PENDING_APPROVAL');
    expect(otherSignup.data.user.roles).toEqual(['EMPLOYEE']);

    // Bootstrap admin signs up before email verification -> starts PENDING_APPROVAL
    harness.authAdmin.registerToken('tok-boot-admin', {
      uid: 'uid-boot-admin',
      email: 'first.admin@wanggroup.my',
      emailVerified: false,
    });
    const bootSignup = await apiJson<{ user: User }>(harness.baseUrl, '/api/signup', {
      method: 'POST',
      token: 'tok-boot-admin',
      body: profileBody,
    });
    expect(bootSignup.status).toBe(201);
    expect(bootSignup.data.user.status).toBe('PENDING_APPROVAL');

    // User verifies email -> /api/me auto-promotes to ACTIVE + [ADMIN, EMPLOYEE]
    harness.authAdmin.registerToken('tok-boot-admin', {
      uid: 'uid-boot-admin',
      email: 'first.admin@wanggroup.my',
      emailVerified: true,
    });
    const meRes = await apiJson<{ user: User }>(harness.baseUrl, '/api/me', {
      token: 'tok-boot-admin',
    });
    expect(meRes.status).toBe(200);
    expect(meRes.data.user.status).toBe('ACTIVE');
    expect(meRes.data.user.roles).toEqual(expect.arrayContaining(['ADMIN', 'EMPLOYEE']));

    // Can now access /api/bootstrap and audit log contains BOOTSTRAP_ADMIN_CREATED
    const bootRes = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-boot-admin',
    });
    expect(bootRes.status).toBe(200);
    expect(bootRes.data.auditLogs.some((l) => l.action === 'BOOTSTRAP_ADMIN_CREATED')).toBe(
      true,
    );

    // Public org-options now reports hasAdmin: true
    const orgAfter = await apiJson<{
      hasAdmin: boolean;
      bootstrapEmailConfigured: boolean;
    }>(harness.baseUrl, '/api/public/org-options');
    expect(orgAfter.data.hasAdmin).toBe(true);

    // A second sign-up stays PENDING_APPROVAL until Admin approves
    harness.authAdmin.registerToken('tok-second', {
      uid: 'uid-second',
      email: 'second.staff@wanggroup.my',
      emailVerified: true,
    });
    const secondSignup = await apiJson<{ user: User }>(harness.baseUrl, '/api/signup', {
      method: 'POST',
      token: 'tok-second',
      body: { ...profileBody, fullName: 'Second Staff', icOrStaffNo: '900101-01-0003' },
    });
    expect(secondSignup.status).toBe(201);
    expect(secondSignup.data.user.status).toBe('PENDING_APPROVAL');
    expect(secondSignup.data.user.roles).toEqual(['EMPLOYEE']);

    const secondBootstrapBefore = await apiJson<{ code: string }>(
      harness.baseUrl,
      '/api/bootstrap',
      { token: 'tok-second' },
    );
    expect(secondBootstrapBefore.status).toBe(403);
    expect(secondBootstrapBefore.data.code).toBe('PENDING_APPROVAL');

    const approveSecond = await apiJson<{ user: User }>(
      harness.baseUrl,
      '/api/admin/signups/uid-second',
      {
        method: 'POST',
        token: 'tok-boot-admin',
        body: { approve: true, departmentId: 'dept-iwc-admin' },
      },
    );
    expect(approveSecond.status).toBe(200);
    expect(approveSecond.data.user.status).toBe('ACTIVE');
  });

  it('previews and safely purges only legacy demo data and storage receipts while preserving real users, claims, and reference data', async () => {
    const harness = await createTestHarness();
    const admin = seedUser(harness, {
      id: 'uid-real-admin',
      token: 'tok-real-admin',
      roles: ['ADMIN', 'EMPLOYEE'],
    });
    const realStaff = seedUser(harness, {
      id: 'uid-real-staff',
      token: 'tok-real-staff',
      roles: ['EMPLOYEE'],
    });

    // Legacy demo records
    harness.repo.users.set('usr-demo-1', {
      ...realStaff,
      id: 'usr-demo-1',
      email: 'demo1@example.com',
      fullName: 'Legacy Demo Staff',
    });

    const demoAtt: Attachment = {
      id: 'att-demo-1',
      fileName: 'demo.jpg',
      mimeType: 'image/jpeg',
      storagePath: 'receipts/comp-iwc/clm-1/ln-1/att-demo-1-demo.jpg',
      sizeBytes: 1200,
      uploadedAt: '2026-01-01T00:00:00.000Z',
    };
    await harness.storage.uploadFile(
      demoAtt.storagePath,
      Buffer.from('demo-bytes'),
      'image/jpeg',
    );
    harness.repo.claims.set('clm-1', {
      id: 'clm-1',
      claimNo: 'CLM-2026-0001',
      employeeId: 'usr-demo-1',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      title: 'Legacy Demo Claim',
      claimMonth: '2026-01',
      status: 'PAID',
      lines: [makeLine({ id: 'ln-1', attachments: [demoAtt], noReceipt: false })],
      totalAmount: 120,
      approvedTotal: 120,
      totalSst: 0,
      routeSnapshot: [],
      thresholdSnapshot: 2000,
      approvalHistory: [],
      pvId: 'pv-1',
      submittedAt: '2026-01-01T00:00:00.000Z',
      lastActionAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    harness.repo.paymentVouchers.set('pv-1', {
      id: 'pv-1',
      pvNo: 'IWC-PV-2026-0001',
      companyId: 'comp-iwc',
      employeeId: 'usr-demo-1',
      departmentId: 'dept-iwc-audit',
      claimIds: ['clm-1'],
      claimNos: ['CLM-2026-0001'],
      pvDate: '2026-01-02',
      paidDate: '2026-01-02',
      paymentMethod: 'IBG_DUITNOW',
      paymentReference: 'DEMO-REF',
      payingBankAccount: 'Maybank Operating',
      totalAmount: 120,
      totalSst: 0,
      amountInWords: 'Ringgit Malaysia One Hundred Twenty Only',
      status: 'ISSUED',
      preparedBy: { userId: 'usr-demo-1', name: 'Demo', timestamp: '2026-01-02T00:00:00.000Z' },
      checkedBy: {
        userId: 'usr-demo-1',
        name: 'Demo',
        timestamp: '2026-01-02T00:00:00.000Z',
        roleLabel: 'HOD',
      },
      approvedBy: { userId: 'usr-demo-1', name: 'Demo', timestamp: '2026-01-02T00:00:00.000Z' },
      receivedBy: {
        userId: 'usr-demo-1',
        name: 'Demo',
        staffNo: 'D-001',
        timestamp: '2026-01-02T00:00:00.000Z',
      },
      payeeBankSnapshot: {
        bankName: 'Maybank',
        accountHolder: 'Demo',
        accountNo: '1234',
      },
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    harness.repo.notifications.set('ntf-1', {
      id: 'ntf-1',
      userId: 'usr-demo-1',
      title: 'Demo Notif',
      message: 'Demo',
      emailPreviewNote: 'Demo',
      read: false,
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    harness.repo.auditLogs.push({
      id: 'aud-1',
      timestamp: '2026-01-02T00:00:00.000Z',
      userId: 'usr-demo-1',
      userName: 'Legacy Demo Staff',
      action: 'CLAIM_SUBMITTED',
      entityType: 'CLAIM',
      entityId: 'clm-1',
    });

    // Real production claim + receipt file created by real user
    const realAtt: Attachment = {
      id: 'att-real-1',
      fileName: 'real.jpg',
      mimeType: 'image/jpeg',
      storagePath: 'receipts/comp-iwc/clm-mk4real-abcdef/ln-1/att-real-1-real.jpg',
      sizeBytes: 1500,
      uploadedAt: '2026-11-01T00:00:00.000Z',
    };
    await harness.storage.uploadFile(
      realAtt.storagePath,
      Buffer.from('real-bytes'),
      'image/jpeg',
    );
    harness.repo.claims.set('clm-mk4real-abcdef', {
      id: 'clm-mk4real-abcdef',
      claimNo: 'CLM-2026-0002',
      employeeId: realStaff.id,
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      title: 'Real Staff Travel',
      claimMonth: '2026-11',
      status: 'APPROVED',
      lines: [makeLine({ id: 'ln-1', attachments: [realAtt], noReceipt: false })],
      totalAmount: 120,
      approvedTotal: 120,
      totalSst: 0,
      routeSnapshot: [],
      thresholdSnapshot: 2000,
      approvalHistory: [],
      submittedAt: '2026-11-01T00:00:00.000Z',
      lastActionAt: '2026-11-01T00:00:00.000Z',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });

    // Non-admin blocked
    const forbiddenPreview = await apiJson(
      harness.baseUrl,
      '/api/admin/purge-demo-data',
      { token: 'tok-real-staff' },
    );
    expect(forbiddenPreview.status).toBe(403);

    // Admin preview counts
    const previewRes = await apiJson<{
      counts: {
        users: number;
        claims: number;
        paymentVouchers: number;
        notifications: number;
        auditLogs: number;
        receiptFiles: number;
      };
      alreadyPurged: boolean;
    }>(harness.baseUrl, '/api/admin/purge-demo-data', { token: 'tok-real-admin' });
    expect(previewRes.status).toBe(200);
    expect(previewRes.data.alreadyPurged).toBe(false);
    expect(previewRes.data.counts).toEqual({
      users: 1,
      claims: 1,
      paymentVouchers: 1,
      notifications: 1,
      auditLogs: 1,
      receiptFiles: 1,
    });

    // Wrong confirmation rejected
    const badConfirm = await apiJson(harness.baseUrl, '/api/admin/purge-demo-data', {
      method: 'POST',
      token: 'tok-real-admin',
      body: { confirmation: 'delete demo' },
    });
    expect(badConfirm.status).toBe(400);
    expect(harness.repo.users.has('usr-demo-1')).toBe(true);

    // Valid confirmation purges ONLY demo records & receipt files
    const purgeRes = await apiJson<{
      deleted: {
        users: number;
        claims: number;
        paymentVouchers: number;
        notifications: number;
        auditLogs: number;
        receiptFiles: number;
      };
      alreadyPurged: boolean;
    }>(harness.baseUrl, '/api/admin/purge-demo-data', {
      method: 'POST',
      token: 'tok-real-admin',
      body: { confirmation: 'DELETE DEMO DATA' },
    });
    expect(purgeRes.status).toBe(200);
    expect(purgeRes.data.alreadyPurged).toBe(true);
    expect(purgeRes.data.deleted).toEqual({
      users: 1,
      claims: 1,
      paymentVouchers: 1,
      notifications: 1,
      auditLogs: 1,
      receiptFiles: 1,
    });

    // Demo data removed
    expect(harness.repo.users.has('usr-demo-1')).toBe(false);
    expect(harness.repo.claims.has('clm-1')).toBe(false);
    expect(harness.repo.paymentVouchers.has('pv-1')).toBe(false);
    expect(harness.repo.notifications.has('ntf-1')).toBe(false);
    expect(await harness.storage.downloadFile(demoAtt.storagePath)).toBeNull();

    // Real users, claims, receipt files, reference data, aud-init, and new audit log preserved
    expect(harness.repo.users.has(admin.id)).toBe(true);
    expect(harness.repo.users.has(realStaff.id)).toBe(true);
    expect(harness.repo.claims.has('clm-mk4real-abcdef')).toBe(true);
    expect(await harness.storage.downloadFile(realAtt.storagePath)).not.toBeNull();
    expect(harness.repo.companies.size).toBe(4);
    expect(harness.repo.departments.size).toBe(8);
    const logsAfter = await harness.repo.getAllAuditLogs();
    expect(logsAfter.some((l) => l.action === 'REFERENCE_DATA_INITIALISED')).toBe(true);
    expect(logsAfter.some((l) => l.action === 'DEMO_DATA_PURGED')).toBe(true);
    expect(logsAfter.some((l) => l.id === 'aud-1')).toBe(false);

    // Subsequent preview shows alreadyPurged: true and 0 remaining demo items
    const previewAfter = await apiJson<{
      counts: { users: number; claims: number };
      alreadyPurged: boolean;
    }>(harness.baseUrl, '/api/admin/purge-demo-data', { token: 'tok-real-admin' });
    expect(previewAfter.data.alreadyPurged).toBe(true);
    expect(previewAfter.data.counts.users).toBe(0);
    expect(previewAfter.data.counts.claims).toBe(0);
  });

  it('keeps /api/health free of service account email and differentiates GCP permission errors', async () => {
    const harness = await createTestHarness({
      runtimeServiceAccount: 'cloudrun-runtime@example.iam.gserviceaccount.com',
    });

    const health = await apiJson<Record<string, unknown>>(harness.baseUrl, '/api/health');
    expect(health.status).toBe(200);
    expect(Object.keys(health.data).sort()).toEqual([
      'databaseReachable',
      'error',
      'firebaseConfigured',
      'status',
    ]);
    expect(health.data.databaseReachable).toBeNull();
    expect(health.data.serviceAccountEmail).toBeUndefined();

    // Simulate Firestore PERMISSION_DENIED
    harness.repo.getAllCompanies = async () => {
      const err = new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.') as Error & {
        code?: number;
      };
      err.code = 7;
      throw err;
    };
    const fsErr = await apiJson<{ error: string }>(harness.baseUrl, '/api/public/org-options');
    expect(fsErr.status).toBe(503);
    expect(fsErr.data.error).toContain('cloudrun-runtime@example.iam.gserviceaccount.com');
    expect(fsErr.data.error).toContain('roles/datastore.user');

    // Simulate Cloud Storage 403
    harness.repo.getAllCompanies = async () => {
      throw new Error('storage.googleapis.com: Caller does not have storage.objects.get access.');
    };
    const stErr = await apiJson<{ error: string }>(harness.baseUrl, '/api/public/org-options');
    expect(stErr.status).toBe(503);
    expect(stErr.data.error).toContain('Cloud Storage permission denied');
    expect(stErr.data.error).toContain('roles/storage.objectAdmin');
    expect(stErr.data.error).toContain('cloudrun-runtime@example.iam.gserviceaccount.com');
  });

  it('serves runtime Firebase web config from env on /api/public/firebase-config without exposing other env vars', async () => {
    const harness = await createTestHarness({
      configError: 'Database not configured: test bypass check',
    });

    const envKeys = [
      'FIREBASE_WEB_API_KEY',
      'VITE_FIREBASE_API_KEY',
      'FIREBASE_AUTH_DOMAIN',
      'VITE_FIREBASE_AUTH_DOMAIN',
      'FIREBASE_PROJECT_ID',
      'VITE_FIREBASE_PROJECT_ID',
      'FIREBASE_WEB_APP_ID',
      'VITE_FIREBASE_APP_ID',
      'GEMINI_API_KEY',
      'INTERNAL_SECRET_TEST',
    ] as const;
    const savedEnv: Record<string, string | undefined> = {};
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }

    try {
      process.env.FIREBASE_WEB_API_KEY = 'runtime-api-key';
      process.env.FIREBASE_PROJECT_ID = 'runtime-proj-id';
      process.env.FIREBASE_WEB_APP_ID = '1:123:web:abc';
      process.env.GEMINI_API_KEY = 'do-not-leak-gemini';
      process.env.INTERNAL_SECRET_TEST = 'do-not-leak-secret';

      const res = await fetch(`${harness.baseUrl}/api/public/firebase-config`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-cache');
      const data = (await res.json()) as Record<string, unknown>;

      expect(Object.keys(data).sort()).toEqual(['apiKey', 'appId', 'authDomain', 'projectId']);
      expect(data).toEqual({
        apiKey: 'runtime-api-key',
        authDomain: 'runtime-proj-id.firebaseapp.com',
        projectId: 'runtime-proj-id',
        appId: '1:123:web:abc',
      });
      const serialized = JSON.stringify(data);
      expect(serialized).not.toContain('do-not-leak-gemini');
      expect(serialized).not.toContain('do-not-leak-secret');

      // Also verifies VITE_* fallback + explicit authDomain override at request time
      delete process.env.FIREBASE_WEB_API_KEY;
      delete process.env.FIREBASE_PROJECT_ID;
      delete process.env.FIREBASE_WEB_APP_ID;
      process.env.VITE_FIREBASE_API_KEY = 'vite-api-key';
      process.env.FIREBASE_AUTH_DOMAIN = 'custom.auth.domain';
      process.env.VITE_FIREBASE_PROJECT_ID = 'vite-proj-id';
      process.env.VITE_FIREBASE_APP_ID = '1:999:web:xyz';

      const res2 = await fetch(`${harness.baseUrl}/api/public/firebase-config`);
      expect(res2.status).toBe(200);
      const data2 = (await res2.json()) as Record<string, unknown>;
      expect(data2).toEqual({
        apiKey: 'vite-api-key',
        authDomain: 'custom.auth.domain',
        projectId: 'vite-proj-id',
        appId: '1:999:web:xyz',
      });
    } finally {
      for (const key of envKeys) {
        if (savedEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = savedEnv[key];
        }
      }
    }
  });

  it('exposes serviceAccountEmail and system health only to admins via /api/admin/diagnostics', async () => {
    const harness = await createTestHarness({
      bootstrapAdminEmail: 'admin@wanggroup.my',
      runtimeServiceAccount: 'diag-sa@project.iam.gserviceaccount.com',
    });

    seedUser(harness, {
      id: 'staff-diag',
      token: 'tok-staff-diag',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      roles: ['EMPLOYEE'],
    });
    seedUser(harness, {
      id: 'admin-diag',
      token: 'tok-admin-diag',
      email: 'admin@wanggroup.my',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'ADMIN'],
    });

    // Unauthenticated -> 401
    const unauth = await apiJson(harness.baseUrl, '/api/admin/diagnostics');
    expect(unauth.status).toBe(401);

    // Non-admin -> 403
    const nonAdmin = await apiJson(harness.baseUrl, '/api/admin/diagnostics', {
      token: 'tok-staff-diag',
    });
    expect(nonAdmin.status).toBe(403);

    // Admin -> 200 with full diagnostics
    const adminRes = await apiJson<{
      serviceAccountEmail: string | null;
      firebaseConfigured: boolean;
      firestoreReachable: boolean;
      storageReachable: boolean;
      bootstrapEmailConfigured: boolean;
      receiptAi: {
        apiKeyConfigured: boolean;
        primaryModel: string;
        fallbackModel: string;
      };
    }>(harness.baseUrl, '/api/admin/diagnostics', {
      token: 'tok-admin-diag',
    });
    expect(adminRes.status).toBe(200);
    expect(adminRes.data).toEqual({
      serviceAccountEmail: 'diag-sa@project.iam.gserviceaccount.com',
      firebaseConfigured: true,
      firestoreReachable: true,
      storageReachable: true,
      bootstrapEmailConfigured: true,
      firebaseLoginManagementReachable: expect.any(Boolean),
      receiptAi: {
        apiKeyConfigured: expect.any(Boolean),
        primaryModel: expect.any(String),
        fallbackModel: expect.any(String),
      },
    });

    // Firestore/Storage failure sets reachable flags to false cleanly
    harness.repo.getSettings = async () => {
      throw new Error('PERMISSION_DENIED');
    };
    harness.storage.listFiles = async () => {
      throw new Error('storage error');
    };
    const degradedRes = await apiJson<{
      firestoreReachable: boolean;
      storageReachable: boolean;
    }>(harness.baseUrl, '/api/admin/diagnostics', {
      token: 'tok-admin-diag',
    });
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.data.firestoreReachable).toBe(false);
    expect(degradedRes.data.storageReachable).toBe(false);
  });

  it('returns 503 with Cloud Run hint on missing credentials and keeps /api/health at 200', async () => {
    const harness = await createTestHarness({
      runtimeServiceAccount: 'secret-sa@project.iam.gserviceaccount.com',
    });

    // Before first Firestore call, databaseReachable is null
    const initialHealth = await apiJson<{
      status: string;
      firebaseConfigured: boolean;
      databaseReachable: boolean | null;
      error: string | null;
    }>(harness.baseUrl, '/api/health');
    expect(initialHealth.status).toBe(200);
    expect(initialHealth.data.databaseReachable).toBeNull();
    expect(initialHealth.data.error).toBeNull();

    // Simulate repository throwing Google Cloud ADC error
    harness.repo.getAllCompanies = async () => {
      throw new Error('Could not load the default credentials. Browse to https://cloud.google.com/docs/authentication/getting-started');
    };

    const failedApi = await apiJson<{ error: string }>(harness.baseUrl, '/api/public/org-options');
    expect(failedApi.status).toBe(503);
    expect(failedApi.data.error).toBe(CREDENTIALS_ERROR_MESSAGE);
    expect(failedApi.data.error).toContain(
      'Google Cloud Application Default Credentials are missing or unauthorized for this project.',
    );
    expect(failedApi.data.error).toContain(
      'If you are in the AI Studio preview, test on the deployed Cloud Run URL.',
    );
    expect(failedApi.data.error).toContain(
      'Cloud Datastore User, Storage Object Admin and Firebase Authentication Admin',
    );

    // /api/health still returns 200 with databaseReachable: false and the recorded message (never exposing SA email)
    const afterFailHealth = await apiJson<Record<string, unknown>>(harness.baseUrl, '/api/health');
    expect(afterFailHealth.status).toBe(200);
    expect(afterFailHealth.data).toEqual({
      status: 'ok',
      firebaseConfigured: true,
      databaseReachable: false,
      error: CREDENTIALS_ERROR_MESSAGE,
    });
    expect(JSON.stringify(afterFailHealth.data)).not.toContain('secret-sa@');
  });

  it('survives startup seed failure, tracks recoverable auth errors, and retries once on next Firestore success', async () => {
    const repo = new InMemoryRepository();
    const storage = new InMemoryStorageService();
    const authAdmin = new FakeAuthAdminService();
    const healthState = createRuntimeHealthState();

    let seedAttempts = 0;
    const realSeed = repo.ensureReferenceDataSeeded.bind(repo);
    repo.ensureReferenceDataSeeded = async () => {
      seedAttempts += 1;
      if (seedAttempts === 1) {
        throw new Error('Could not load the default credentials');
      }
      return realSeed();
    };

    const deps: ApiDependencies = {
      repo,
      storage,
      authAdmin,
      getConfigError: () => null,
      healthState,
    };

    await runStartupSeedCheck(deps, 1000);
    expect(seedAttempts).toBe(1);
    expect(healthState.databaseReachable).toBe(false);
    expect(healthState.needsStartupSeedRetry).toBe(true);
    expect(healthState.lastCredentialError?.message).toBe(CREDENTIALS_ERROR_MESSAGE);

    // Boot router with the shared healthState
    const app = createServerApp({ deps });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    try {
      // First successful Firestore call triggers the one-off startup seed retry
      const optsRes = await apiJson<{ companies: unknown[] }>(baseUrl, '/api/public/org-options');
      expect(optsRes.status).toBe(200);
      expect(optsRes.data.companies.length).toBe(4);
      expect(seedAttempts).toBe(2);
      expect(healthState.needsStartupSeedRetry).toBe(false);
      expect(healthState.databaseReachable).toBe(true);
      expect(healthState.lastCredentialError).toBeNull();

      // Subsequent call does not re-run startup retry
      await apiJson(baseUrl, '/api/public/org-options');
      expect(seedAttempts).toBe(2);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }

    // Verify process handler classification helper
    expect(isRecoverableGoogleAuthError(new Error('Could not load the default credentials'))).toBe(true);
    expect(isRecoverableGoogleAuthError(new Error('Unable to read the credential file specified by the GOOGLE_APPLICATION_CREDENTIALS'))).toBe(true);
    expect(isRecoverableGoogleAuthError(new Error('7 PERMISSION_DENIED'))).toBe(true);
    expect(isRecoverableGoogleAuthError(new Error('16 UNAUTHENTICATED'))).toBe(true);
    expect(isRecoverableGoogleAuthError(new Error('request to http://metadata.google.internal failed'))).toBe(true);
    expect(isRecoverableGoogleAuthError(new Error('MetadataLookupWarning: timeout'))).toBe(true);
    expect(isRecoverableGoogleAuthError(new Error('metadata field is invalid'))).toBe(false);
    expect(isRecoverableGoogleAuthError(new Error('TypeError: cannot read x of undefined'))).toBe(false);
  });

  it('classifies credential file errors before not-found and keeps code 5 / NOT_FOUND distinct', async () => {
    const harness = await createTestHarness({
      runtimeServiceAccount: 'sa-check@project.iam.gserviceaccount.com',
    });

    // 1. "The file at /x.json does not exist" credential error -> 503 with CREDENTIALS_ERROR_MESSAGE (not Firestore not-found)
    harness.repo.getAllCompanies = async () => {
      throw new Error('The file at /x.json does not exist');
    };
    const credFileErr = await apiJson<{ error: string }>(harness.baseUrl, '/api/public/org-options');
    expect(credFileErr.status).toBe(503);
    expect(credFileErr.data.error).toBe(CREDENTIALS_ERROR_MESSAGE);
    expect(credFileErr.data.error).not.toContain('Firestore database not found');

    const healthAfterCredErr = await apiJson<{
      databaseReachable: boolean | null;
      error: string | null;
    }>(harness.baseUrl, '/api/health');
    expect(healthAfterCredErr.status).toBe(200);
    expect(healthAfterCredErr.data.databaseReachable).toBe(false);
    expect(healthAfterCredErr.data.error).toBe(CREDENTIALS_ERROR_MESSAGE);

    // 2. Code 5 / NOT_FOUND error -> Firestore-not-found message
    harness.repo.getAllCompanies = async () => {
      const err = new Error('5 NOT_FOUND: The database (default) does not exist for project demo') as Error & {
        code?: number;
      };
      err.code = 5;
      throw err;
    };
    const notFoundErr = await apiJson<{ error: string }>(harness.baseUrl, '/api/public/org-options');
    expect(notFoundErr.status).toBe(503);
    expect(notFoundErr.data.error).toContain('Firestore database not found');
    expect(notFoundErr.data.error).toContain('Native mode Firestore database');

    // 3. PERMISSION_DENIED error -> service-account roles message
    harness.repo.getAllCompanies = async () => {
      const err = new Error('PERMISSION_DENIED: Caller lacks datastore permission') as Error & {
        code?: number;
      };
      err.code = 7;
      throw err;
    };
    const permErr = await apiJson<{ error: string }>(harness.baseUrl, '/api/public/org-options');
    expect(permErr.status).toBe(503);
    expect(permErr.data.error).toContain('sa-check@project.iam.gserviceaccount.com');
    expect(permErr.data.error).toContain('roles/datastore.user');
  });

  it('returns clear 503 messages for missing bucket or storage permission errors, keeps >10 MB at 413, and reports storageError in diagnostics', async () => {
    const harness = await createTestHarness({
      runtimeServiceAccount: 'storage-sa@project.iam.gserviceaccount.com',
    });
    seedUser(harness, {
      id: 'emp-up',
      token: 'tok-emp-up',
      roles: ['EMPLOYEE'],
    });
    seedUser(harness, {
      id: 'adm-up',
      token: 'tok-adm-up',
      roles: ['EMPLOYEE', 'ADMIN'],
    });

    const prevProjectId = process.env.FIREBASE_PROJECT_ID;
    const prevBucket = process.env.FIREBASE_STORAGE_BUCKET;
    process.env.FIREBASE_PROJECT_ID = 'tjw-test-proj';
    process.env.FIREBASE_STORAGE_BUCKET = 'tjw-test-proj.firebasestorage.app';

    try {
      // 1. Missing bucket (404 / "The specified bucket does not exist.") -> 503 with bucket-not-found guidance
      harness.storage.uploadFile = async () => {
        throw { code: 404, message: 'The specified bucket does not exist.' };
      };
      const missingBucketForm = new FormData();
      missingBucketForm.append(
        'file',
        new Blob([Buffer.from('fake-jpeg-bytes')], { type: 'image/jpeg' }),
        'receipt.jpg',
      );
      const missingRes = await fetch(
        `${harness.baseUrl}/api/claims/clm-up-1/lines/ln-up-1/attachments`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer tok-emp-up' },
          body: missingBucketForm,
        },
      );
      expect(missingRes.status).toBe(503);
      const missingJson = (await missingRes.json()) as { error: string };
      expect(missingJson.error).toContain(
        'Receipt storage bucket "tjw-test-proj.firebasestorage.app" was not found on project "tjw-test-proj"',
      );
      expect(missingJson.error).toContain('FIREBASE_STORAGE_BUCKET');

      // 2. Storage permission denied (403 "does not have storage.objects.create access") -> 503 Cloud Storage permission message
      harness.storage.uploadFile = async () => {
        throw Object.assign(
          new Error(
            'Caller does not have storage.objects.create access to the Google Cloud Storage object.',
          ),
          { code: 403 },
        );
      };
      const permForm = new FormData();
      permForm.append(
        'file',
        new Blob([Buffer.from('fake-jpeg-bytes')], { type: 'image/jpeg' }),
        'receipt.jpg',
      );
      const permRes = await fetch(
        `${harness.baseUrl}/api/claims/clm-up-2/lines/ln-up-2/attachments`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer tok-emp-up' },
          body: permForm,
        },
      );
      expect(permRes.status).toBe(503);
      const permJson = (await permRes.json()) as { error: string };
      expect(permJson.error).toContain('Cloud Storage permission denied');
      expect(permJson.error).toContain('tjw-test-proj.firebasestorage.app');
      expect(permJson.error).toContain('storage-sa@project.iam.gserviceaccount.com');
      expect(permJson.error).toContain('roles/storage.objectAdmin');

      // 3. File over 10 MB still returns 413
      const oversizedForm = new FormData();
      oversizedForm.append(
        'file',
        new Blob([Buffer.alloc(10 * 1024 * 1024 + 1024, 0x61)], { type: 'image/jpeg' }),
        'huge.jpg',
      );
      const oversizedRes = await fetch(
        `${harness.baseUrl}/api/claims/clm-up-3/lines/ln-up-3/attachments`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer tok-emp-up' },
          body: oversizedForm,
        },
      );
      expect(oversizedRes.status).toBe(413);

      // 4. Diagnostics checks bucketExists() and returns storageError when false
      harness.storage.bucketExists = async () => false;
      const diagRes = await apiJson<{
        storageReachable: boolean;
        storageError?: string;
      }>(harness.baseUrl, '/api/admin/diagnostics', { token: 'tok-adm-up' });
      expect(diagRes.status).toBe(200);
      expect(diagRes.data.storageReachable).toBe(false);
      expect(diagRes.data.storageError).toContain(
        'Receipt storage bucket "tjw-test-proj.firebasestorage.app" was not found on project "tjw-test-proj"',
      );
    } finally {
      if (prevProjectId === undefined) delete process.env.FIREBASE_PROJECT_ID;
      else process.env.FIREBASE_PROJECT_ID = prevProjectId;
      if (prevBucket === undefined) delete process.env.FIREBASE_STORAGE_BUCKET;
      else process.env.FIREBASE_STORAGE_BUCKET = prevBucket;
    }
  });

  it('handles receipt AI fallback, thinkingConfig retry, error details, bucket normalization, and admin test-receipt-ai', async () => {
    const sampleJson = JSON.stringify({
      merchant: 'Test Kopitiam',
      receiptNo: 'RCP-01',
      receiptDate: '2026-12-08',
      currency: 'MYR',
      totalAmount: 1.0,
      sstAmount: 0,
      sstRegistrationNo: '',
      eInvoiceUuid: '',
      suggestedCategory: 'Meals & Refreshments',
      description: 'Test receipt',
      isReadable: true,
      confidence: {
        merchant: 0.95,
        receiptNo: 0.9,
        receiptDate: 0.95,
        currency: 0.99,
        totalAmount: 0.95,
        sstAmount: 0.95,
        sstRegistrationNo: 0.9,
        eInvoiceUuid: 0.9,
        suggestedCategory: 0.9,
        description: 0.9,
      },
    });
    const pngBuffer = buildTestReceiptPngBuffer();
    expect(pngBuffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);

    // 1. Primary returns 404 -> fallback model is called and its result is returned
    const calls404: Array<{ model: string; hasThinking: boolean }> = [];
    const client404: GeminiModelsClient = {
      models: {
        async generateContent(req) {
          calls404.push({
            model: req.model,
            hasThinking: Boolean(req.config && 'thinkingConfig' in req.config),
          });
          if (req.model === 'gemini-4-hydrogen') {
            throw Object.assign(
              new Error('models/gemini-4-hydrogen is not found for API version v1beta'),
              { status: 404 },
            );
          }
          return { text: sampleJson };
        },
      },
    };
    const res404 = await parseReceiptBufferWithMeta({
      buffer: pngBuffer,
      mimeType: 'image/png',
      client: client404,
      retryDelayMs: 0,
    });
    expect(res404.modelUsed).toBe('gemini-flash-latest');
    expect(res404.data.merchant).toBe('Test Kopitiam');
    expect(calls404).toEqual([
      { model: 'gemini-4-hydrogen', hasThinking: true },
      { model: 'gemini-flash-latest', hasThinking: false },
    ]);

    // 2. Primary returns 400 with thinkingConfig -> same model retried without thinkingConfig
    const calls400: Array<{ model: string; hasThinking: boolean }> = [];
    const client400: GeminiModelsClient = {
      models: {
        async generateContent(req) {
          const hasThinking = Boolean(req.config && 'thinkingConfig' in req.config);
          calls400.push({ model: req.model, hasThinking });
          if (hasThinking) {
            throw Object.assign(new Error('thinkingConfig is not supported'), { status: 400 });
          }
          return { text: sampleJson };
        },
      },
    };
    const res400 = await parseReceiptBufferWithMeta({
      buffer: pngBuffer,
      mimeType: 'image/png',
      client: client400,
      retryDelayMs: 0,
    });
    expect(res400.modelUsed).toBe('gemini-4-hydrogen');
    expect(calls400).toEqual([
      { model: 'gemini-4-hydrogen', hasThinking: true },
      { model: 'gemini-4-hydrogen', hasThinking: false },
    ]);

    // 3. Both fail with 500 -> error message contains "Gemini 500" and the friendly sentence
    const client500: GeminiModelsClient = {
      models: {
        async generateContent() {
          throw Object.assign(new Error('Upstream model backend unavailable'), { status: 500 });
        },
      },
    };
    const err500 = await parseReceiptBufferWithMeta({
      buffer: pngBuffer,
      mimeType: 'image/png',
      client: client500,
      retryDelayMs: 0,
    }).catch(e => e);
    expect(err500.status).toBe(503);
    expect(err500.message).toBe('The receipt reader is busy right now. Tap Try again in a moment, or fill in the line manually.');

    // 4. 401 -> existing "API key authentication failed" message, no fallback call
    const calls401: string[] = [];
    const client401: GeminiModelsClient = {
      models: {
        async generateContent(req) {
          calls401.push(req.model);
          throw Object.assign(new Error('API key not valid'), { status: 401 });
        },
      },
    };
    await expect(
      parseReceiptBufferWithMeta({
        buffer: pngBuffer,
        mimeType: 'image/png',
        client: client401,
        retryDelayMs: 0,
      }),
    ).rejects.toThrow(/API key authentication failed/);
    expect(calls401).toEqual(['gemini-4-hydrogen']);

    // 5. Bucket name normalization
    expect(normalizeStorageBucketName('gs://tjw-expense-claim.firebasestorage.app./ ')).toBe(
      'tjw-expense-claim.firebasestorage.app',
    );

    // 6. Admin /api/admin/test-receipt-ai endpoint (admin-only, returns modelUsed)
    const harness = await createTestHarness({ geminiClient: client404 });
    seedUser(harness, { id: 'emp-ai', token: 'tok-emp-ai', roles: ['EMPLOYEE'] });
    seedUser(harness, { id: 'adm-ai', token: 'tok-adm-ai', roles: ['EMPLOYEE', 'ADMIN'] });

    const nonAdminTest = await apiJson(harness.baseUrl, '/api/admin/test-receipt-ai', {
      method: 'POST',
      token: 'tok-emp-ai',
    });
    expect(nonAdminTest.status).toBe(403);

    const adminTest = await apiJson<{ ok: boolean; modelUsed?: string }>(
      harness.baseUrl,
      '/api/admin/test-receipt-ai',
      { method: 'POST', token: 'tok-adm-ai' },
    );
    expect(adminTest.status).toBe(200);
    expect(adminTest.data).toEqual({
      ok: true,
      modelUsed: 'gemini-flash-latest',
    });
  }, 30000);

  it('enforces role-based user bootstrap scoping, user management safety rules, GET /api/users/:id, history, and signup notifications', async () => {
    const harness = await createTestHarness();

    // Seed multi-company & multi-department users
    seedUser(harness, {
      id: 'u-admin',
      token: 'tok-u-admin',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'ADMIN'],
    });
    seedUser(harness, {
      id: 'u-cfo',
      token: 'tok-u-cfo',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'GROUP_CFO'],
    });
    seedUser(harness, {
      id: 'u-fin',
      token: 'tok-u-fin',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'CFO_OFFICE'],
    });
    seedUser(harness, {
      id: 'u-head-iwc',
      token: 'tok-u-head-iwc',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-admin',
      roles: ['EMPLOYEE', 'COMPANY_HEAD'],
    });
    seedUser(harness, {
      id: 'u-hod-audit',
      token: 'tok-u-hod-audit',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      roles: ['EMPLOYEE', 'HOD'],
      assignAsDeptHod: true,
    });
    seedUser(harness, {
      id: 'u-emp-audit-active',
      token: 'tok-u-emp-audit',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      roles: ['EMPLOYEE'],
      bankAccountNo: '555511112222',
      icOrStaffNo: '900101-10-4321',
    });
    seedUser(harness, {
      id: 'u-emp-audit-deactivated',
      token: 'tok-u-emp-audit-deact',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      roles: ['EMPLOYEE'],
      status: 'DEACTIVATED',
    });
    seedUser(harness, {
      id: 'u-emp-tax',
      token: 'tok-u-emp-tax',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-tax',
      roles: ['EMPLOYEE'],
    });
    seedUser(harness, {
      id: 'u-emp-was',
      token: 'tok-u-emp-was',
      companyId: 'comp-was',
      departmentId: 'dept-was-acc',
      roles: ['EMPLOYEE'],
    });

    // 1. Staff (EMPLOYEE) bootstrap does NOT include peer users or other companies' users;
    // approvers included for own route preview are limited records with stripped PII.
    const empBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-u-emp-audit',
    });
    expect(empBoot.status).toBe(200);
    const empIds = empBoot.data.users.map((u) => u.id);
    expect(empIds).toContain('u-emp-audit-active');
    expect(empIds).not.toContain('u-emp-audit-deactivated');
    expect(empIds).not.toContain('u-emp-tax');
    expect(empIds).not.toContain('u-emp-was');
    expect(empIds).not.toContain('u-admin');
    const hodPreview = empBoot.data.users.find((u) => u.id === 'u-hod-audit')!;
    expect(hodPreview.limited).toBe(true);
    expect(hodPreview.email).toBe('');
    expect(hodPreview.bankAccountNo).toBe('');

    // 2. HOD bootstrap includes active & deactivated users in their department (masked),
    // excludes other departments and other companies.
    const hodBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-u-hod-audit',
    });
    expect(hodBoot.status).toBe(200);
    const hodIds = hodBoot.data.users.map((u) => u.id);
    expect(hodIds).toContain('u-emp-audit-active');
    expect(hodIds).toContain('u-emp-audit-deactivated');
    expect(hodIds).not.toContain('u-emp-tax');
    expect(hodIds).not.toContain('u-emp-was');
    const activeMember = hodBoot.data.users.find((u) => u.id === 'u-emp-audit-active')!;
    expect(activeMember.limited).toBeUndefined();
    expect(activeMember.icOrStaffNo).toBe('****4321');
    expect(activeMember.bankAccountNo).toBe('********2222');

    // 3. COMPANY_HEAD bootstrap includes their whole company's active + deactivated users (masked),
    // not other companies.
    const headBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-u-head-iwc',
    });
    expect(headBoot.status).toBe(200);
    const headIds = headBoot.data.users.map((u) => u.id);
    expect(headIds).toContain('u-emp-audit-active');
    expect(headIds).toContain('u-emp-audit-deactivated');
    expect(headIds).toContain('u-emp-tax');
    expect(headIds).not.toContain('u-emp-was');
    expect(headBoot.data.users.find((u) => u.id === 'u-emp-audit-active')!.bankAccountNo).toBe(
      '********2222',
    );

    // 4. Pending sign-up notifies BOTH ADMIN and GROUP_CFO.
    harness.authAdmin.registerToken('tok-new-signup', {
      uid: 'u-new-signup',
      email: 'new.staff@wanggroup.my',
      emailVerified: true,
    });
    const signupRes = await apiJson<{ user: User }>(harness.baseUrl, '/api/signup', {
      method: 'POST',
      token: 'tok-new-signup',
      body: {
        fullName: 'New Recruit',
        icOrStaffNo: '900101-01-9001',
        mobile: '012-7778899',
        companyId: 'comp-iwc',
        departmentId: 'dept-iwc-tax',
        bankName: 'CIMB',
        bankAccountHolder: 'New Recruit',
        bankAccountNo: '7012345678',
      },
    });
    expect(signupRes.status).toBe(201);

    const adminNotifs = await harness.repo.getNotificationsForUser('u-admin');
    const cfoNotifs = await harness.repo.getNotificationsForUser('u-cfo');
    expect(adminNotifs.some((n) => n.entityType === 'USER' && n.entityId === 'u-new-signup')).toBe(
      true,
    );
    expect(cfoNotifs.some((n) => n.entityType === 'USER' && n.entityId === 'u-new-signup')).toBe(
      true,
    );

    // 5. GROUP_CFO bootstrap includes all users across all companies & statuses (including pending + comp-was),
    // and GROUP_CFO can approve sign-ups (with company/dept/role overrides) and update users.
    const cfoBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-u-cfo',
    });
    expect(cfoBoot.status).toBe(200);
    expect(cfoBoot.data.users.some((u) => u.id === 'u-emp-was')).toBe(true);
    expect(cfoBoot.data.users.some((u) => u.id === 'u-new-signup')).toBe(true);

    const cfoApproveSignup = await apiJson<{ user: User }>(
      harness.baseUrl,
      '/api/admin/signups/u-new-signup',
      {
        method: 'POST',
        token: 'tok-u-cfo',
        body: {
          approve: true,
          companyId: 'comp-was',
          departmentId: 'dept-was-acc',
          roles: ['EMPLOYEE', 'HOD'],
          assignAsDeptHod: true,
        },
      },
    );
    expect(cfoApproveSignup.status).toBe(200);
    expect(cfoApproveSignup.data.user.status).toBe('ACTIVE');
    expect(cfoApproveSignup.data.user.companyId).toBe('comp-was');
    expect(cfoApproveSignup.data.user.departmentId).toBe('dept-was-acc');
    expect(cfoApproveSignup.data.user.roles).toContain('HOD');

    // 6. GROUP_CFO CANNOT add or remove ADMIN role -> 403; CANNOT change own status/role -> 403
    const cfoGrantAdmin = await apiJson<{ error: string }>(
      harness.baseUrl,
      '/api/admin/users/u-emp-was',
      {
        method: 'PATCH',
        token: 'tok-u-cfo',
        body: {
          companyId: 'comp-was',
          departmentId: 'dept-was-acc',
          roles: ['EMPLOYEE', 'ADMIN'],
          status: 'ACTIVE',
        },
      },
    );
    expect(cfoGrantAdmin.status).toBe(403);

    const cfoSelfEdit = await apiJson<{ error: string }>(
      harness.baseUrl,
      '/api/admin/users/u-cfo',
      {
        method: 'PATCH',
        token: 'tok-u-cfo',
        body: {
          companyId: 'comp-iwc',
          departmentId: 'dept-iwc-admin',
          roles: ['EMPLOYEE'],
          status: 'ACTIVE',
        },
      },
    );
    expect(cfoSelfEdit.status).toBe(403);
    expect(cfoSelfEdit.data.error).toBe('You cannot change your own access.');

    const adminSelfDeactivate = await apiJson<{ error: string }>(
      harness.baseUrl,
      '/api/admin/users/u-admin',
      {
        method: 'PATCH',
        token: 'tok-u-admin',
        body: {
          companyId: 'comp-iwc',
          departmentId: 'dept-iwc-admin',
          roles: ['EMPLOYEE', 'ADMIN'],
          status: 'DEACTIVATED',
        },
      },
    );
    expect(adminSelfDeactivate.status).toBe(403);
    expect(adminSelfDeactivate.data.error).toBe('You cannot change your own access.');

    // 7. Neither ADMIN nor GROUP_CFO can deactivate or remove role from last active ADMIN or GROUP_CFO -> 409
    const cfoDeactivateLastAdmin = await apiJson<{ error: string }>(
      harness.baseUrl,
      '/api/admin/users/u-admin',
      {
        method: 'PATCH',
        token: 'tok-u-cfo',
        body: {
          companyId: 'comp-iwc',
          departmentId: 'dept-iwc-admin',
          roles: ['EMPLOYEE', 'ADMIN'],
          status: 'DEACTIVATED',
        },
      },
    );
    expect(cfoDeactivateLastAdmin.status).toBe(409);

    const adminRemoveLastCfo = await apiJson<{ error: string }>(
      harness.baseUrl,
      '/api/admin/users/u-cfo',
      {
        method: 'PATCH',
        token: 'tok-u-admin',
        body: {
          companyId: 'comp-iwc',
          departmentId: 'dept-iwc-admin',
          roles: ['EMPLOYEE'],
          status: 'ACTIVE',
        },
      },
    );
    expect(adminRemoveLastCfo.status).toBe(409);

    // 8. GET /api/users/:id returns 404 outside caller's scope and 200 inside scope;
    // GET /api/users/:id/history returns 200 for ADMIN/GROUP_CFO and 403 otherwise.
    const empPeekOther = await apiJson(harness.baseUrl, '/api/users/u-emp-was', {
      token: 'tok-u-emp-audit',
    });
    expect(empPeekOther.status).toBe(404);

    const hodPeekSelf = await apiJson(harness.baseUrl, '/api/users/u-hod-audit', {
      token: 'tok-u-hod-audit',
    });
    expect(hodPeekSelf.status).toBe(200);

    const hodPeekTax = await apiJson(harness.baseUrl, '/api/users/u-emp-tax', {
      token: 'tok-u-hod-audit',
    });
    expect(hodPeekTax.status).toBe(404);

    const hodPeekAuditMember = await apiJson<{ user: User }>(
      harness.baseUrl,
      '/api/users/u-emp-audit-active',
      { token: 'tok-u-hod-audit' },
    );
    expect(hodPeekAuditMember.status).toBe(200);
    expect(hodPeekAuditMember.data.user.bankAccountNo).toBe('********2222');

    const headPeekTax = await apiJson<{ user: User }>(
      harness.baseUrl,
      '/api/users/u-emp-tax',
      { token: 'tok-u-head-iwc' },
    );
    expect(headPeekTax.status).toBe(200);

    const cfoPeekWas = await apiJson<{ user: User }>(
      harness.baseUrl,
      '/api/users/u-emp-was',
      { token: 'tok-u-cfo' },
    );
    expect(cfoPeekWas.status).toBe(200);

    const cfoHistory = await apiJson<{ logs: Array<{ action: string }> }>(
      harness.baseUrl,
      '/api/users/u-new-signup/history',
      { token: 'tok-u-cfo' },
    );
    expect(cfoHistory.status).toBe(200);
    expect(cfoHistory.data.logs.some((l) => l.action === 'SIGNUP_APPROVED')).toBe(true);

    const hodHistoryDenied = await apiJson(
      harness.baseUrl,
      '/api/users/u-emp-audit-active/history',
      { token: 'tok-u-hod-audit' },
    );
    expect(hodHistoryDenied.status).toBe(403);
  });

  it('handles auth admin service errors gracefully on user management actions', async () => {
    const harness = await createTestHarness();
    const admin = seedUser(harness, { id: 'u-admin-err', token: 'tok-adm-err', roles: ['ADMIN'] });
    const signupUser = seedUser(harness, {
      id: 'u-signup-test',
      token: 'tok-signup-test',
      roles: ['EMPLOYEE'],
      status: 'PENDING_APPROVAL',
      email: 'signup@wanggroup.my',
    });

    harness.repo.claims.set('clm-test', {
      id: 'clm-test',
      claimNo: 'CLM-2026-0001',
      employeeId: 'u-signup-test',
      companyId: 'comp-iwc',
      departmentId: 'dept-iwc-audit',
      title: 'Test Claim',
      claimMonth: '2026-11',
      status: 'DRAFT',
      lines: [],
      totalAmount: 100,
      approvedTotal: 100,
      totalSst: 0,
      routeSnapshot: [],
      approvalHistory: [],
      thresholdSnapshot: null,
      submittedAt: null,
      lastActionAt: '2026-11-01T00:00:00.000Z',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });

    // Make setUserDisabled throw
    harness.authAdmin.setUserDisabled = async () => {
      throw new Error('Fake disabled error');
    };

    // 1. approve sign-up with setUserDisabled throwing -> 200, ACTIVE, roles saved, warning present
    const approveRes = await apiJson<{ user: User; warning?: string }>(
      harness.baseUrl,
      '/api/admin/signups/u-signup-test',
      {
        method: 'POST',
        token: 'tok-adm-err',
        body: {
          approve: true,
          companyId: 'comp-iwc',
          departmentId: 'dept-iwc-audit',
          roles: ['EMPLOYEE'],
        },
      },
    );
    expect(approveRes.status).toBe(200);
    expect(approveRes.data.user.status).toBe('ACTIVE');
    expect(approveRes.data.warning).toBeDefined();

    // 2. update, remove, restore with setUserDisabled throwing -> 200 + warning
    const updateRes = await apiJson<{ user: User; warning?: string }>(
      harness.baseUrl,
      '/api/admin/users/u-signup-test',
      {
        method: 'PATCH',
        token: 'tok-adm-err',
        body: {
          companyId: 'comp-iwc',
          departmentId: 'dept-iwc-audit',
          roles: ['EMPLOYEE'],
          status: 'DEACTIVATED',
        },
      },
    );
    expect(updateRes.status).toBe(200);
    expect(updateRes.data.warning).toBeDefined();

    const restoreRes = await apiJson<{ user: User; warning?: string }>(
      harness.baseUrl,
      '/api/users/u-signup-test/restore',
      {
        method: 'POST',
        token: 'tok-adm-err',
      },
    );
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.data.warning).toBeDefined();

    const removeRes = await apiJson<{ success: boolean; mode: string; warning?: string }>(
      harness.baseUrl,
      '/api/users/u-signup-test',
      {
        method: 'DELETE',
        token: 'tok-adm-err',
      },
    );
    expect(removeRes.status).toBe(200);
    expect(removeRes.data.warning).toBeDefined();

    // 3. create user with createUser throwing -> 503 and no user saved
    harness.authAdmin.createUser = async () => {
      throw new Error('Fake create user error');
    };
    const createErrRes = await apiJson<{ error: string }>(
      harness.baseUrl,
      '/api/users',
      {
        method: 'POST',
        token: 'tok-adm-err',
        body: {
          email: 'newfail@wanggroup.my',
          fullName: 'New Fail',
          companyId: 'comp-iwc',
          departmentId: 'dept-iwc-audit',
          roles: ['EMPLOYEE'],
        },
      },
    );
    expect(createErrRes.status).toBe(503);
    expect(harness.repo.users.has('u-newfail@wanggroup.my')).toBe(false);

    // 4. create user with IC "abc" -> 400; "900101145678" -> saved as "900101-14-5678"
    harness.authAdmin.createUser = async (payload) => {
      const uid = makeServerUid('usr');
      harness.authAdmin.createdUsers.set(uid, { email: payload.email, displayName: payload.displayName });
      return { uid };
    };

    const createBadIcRes = await apiJson<{ error: string }>(
      harness.baseUrl,
      '/api/users',
      {
        method: 'POST',
        token: 'tok-adm-err',
        body: {
          email: 'badic@wanggroup.my',
          fullName: 'Bad IC',
          icOrStaffNo: 'abc',
          companyId: 'comp-iwc',
          departmentId: 'dept-iwc-audit',
          roles: ['EMPLOYEE'],
        },
      },
    );
    expect(createBadIcRes.status).toBe(400);

    const createGoodIcRes = await apiJson<{ user: User }>(
      harness.baseUrl,
      '/api/users',
      {
        method: 'POST',
        token: 'tok-adm-err',
        body: {
          email: 'goodic@wanggroup.my',
          fullName: 'Good IC',
          icOrStaffNo: '900101145678',
          companyId: 'comp-iwc',
          departmentId: 'dept-iwc-audit',
          roles: ['EMPLOYEE'],
        },
      },
    );
    expect(createGoodIcRes.status).toBe(201);
    expect(createGoodIcRes.data.user.icOrStaffNo).toBe('900101-14-5678');
  });
});



