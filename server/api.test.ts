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
import { createServerApp } from './app';
import {
  FakeAuthAdminService,
  InMemoryRepository,
  InMemoryStorageService,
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

  it('masks bankAccountNo, icOrStaffNo, and hides auditLogs for regular employees/HODs while exposing them to CFO_OFFICE and ADMIN', async () => {
    const harness = await createTestHarness();
    seedUser(harness, {
      id: 'emp-a',
      token: 'tok-emp-a',
      roles: ['EMPLOYEE'],
      bankAccountNo: '501234567890',
      icOrStaffNo: '910101-01-1234',
    });
    seedUser(harness, {
      id: 'emp-b',
      token: 'tok-emp-b',
      roles: ['EMPLOYEE'],
      bankAccountNo: '888877776666',
      icOrStaffNo: '920202-02-9876',
    });
    seedUser(harness, {
      id: 'fin-a',
      token: 'tok-fin-a',
      roles: ['EMPLOYEE', 'CFO_OFFICE'],
    });
    seedUser(harness, {
      id: 'admin-a',
      token: 'tok-admin-a',
      roles: ['EMPLOYEE', 'ADMIN'],
    });

    const empBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-emp-a',
    });
    expect(empBoot.status).toBe(200);
    expect(empBoot.data.auditLogs).toEqual([]);
    const selfSeenByEmp = empBoot.data.users.find((u) => u.id === 'emp-a')!;
    const peerSeenByEmp = empBoot.data.users.find((u) => u.id === 'emp-b')!;
    expect(selfSeenByEmp.bankAccountNo).toBe('501234567890');
    expect(peerSeenByEmp.bankAccountNo).toBe('********6666');
    expect(peerSeenByEmp.icOrStaffNo).toBe('****9876');

    const finBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-fin-a',
    });
    expect(finBoot.status).toBe(200);
    expect(finBoot.data.auditLogs).toEqual([]);
    expect(finBoot.data.users.find((u) => u.id === 'emp-b')!.bankAccountNo).toBe('888877776666');
    expect(finBoot.data.users.find((u) => u.id === 'emp-b')!.icOrStaffNo).toBe('920202-02-9876');

    const adminBoot = await apiJson<PortalDatabase>(harness.baseUrl, '/api/bootstrap', {
      token: 'tok-admin-a',
    });
    expect(adminBoot.status).toBe(200);
    expect(adminBoot.data.auditLogs.length).toBeGreaterThanOrEqual(1);
    expect(adminBoot.data.users.find((u) => u.id === 'emp-b')!.bankAccountNo).toBe('888877776666');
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
});
