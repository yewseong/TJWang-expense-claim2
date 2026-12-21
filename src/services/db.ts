import type {
  AIExtractedData,
  AppSettings,
  Attachment,
  AuditLogEntry,
  Category,
  CategoryGLMapping,
  Claim,
  ClaimLine,
  Company,
  GLAccount,
  OrgOptions,
  PaymentMethod,
  PaymentVoucher,
  PortalDatabase,
  Role,
  User,
} from '../types';
import type { LineAmountDecisionInput } from '../domain/approvedAmounts';
import { getCurrentIdToken } from './firebaseClient';

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  configured?: boolean;

  constructor(message: string, status: number, code?: string, configured?: boolean) {
    super(message);
    this.status = status;
    this.code = code;
    this.configured = configured;
  }
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getDefaultGLForCategory(
  mappings: CategoryGLMapping[],
  glAccounts: GLAccount[],
  companyId: string,
  categoryId: string,
): string {
  const mapped = mappings.find(
    (m) => m.companyId === companyId && m.categoryId === categoryId,
  );
  if (mapped) return mapped.glAccountId;
  const fallback = glAccounts.find((g) => g.companyId === companyId && g.active);
  return fallback ? fallback.id : '';
}

async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean; isMutation?: boolean } = {},
): Promise<T> {
  const { skipAuth = false, isMutation, headers: customHeaders, ...init } = options;
  const method = (init.method || 'GET').toUpperCase();
  const mutation = isMutation ?? method !== 'GET';

  const headers = new Headers(customHeaders);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type') && init.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  if (!skipAuth) {
    const token = await getCurrentIdToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new Error(
      mutation
        ? 'Could not save — check your connection and try again.'
        : 'Could not reach the server — check your connection and try again.',
    );
  }

  const rawText = await response.text().catch(() => '');
  let json: Record<string, unknown> = {};
  if (rawText) {
    try {
      json = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      json = {};
    }
  }

  if (!response.ok) {
    const trimmedText = rawText.trim();
    const plainFallback =
      trimmedText && !trimmedText.startsWith('<') ? trimmedText.slice(0, 500) : '';
    const msg =
      typeof json.error === 'string' && json.error
        ? json.error
        : typeof json.message === 'string' && json.message
          ? json.message
          : plainFallback ||
            (mutation
              ? 'Could not save — please check your input and try again.'
              : 'Request failed. Please try again.');
    throw new ApiRequestError(
      msg,
      response.status,
      typeof json.code === 'string' ? json.code : undefined,
      typeof json.configured === 'boolean' ? json.configured : undefined,
    );
  }

  return json as T;
}

export async function checkHealth(): Promise<{
  status: string;
  firebaseConfigured: boolean;
  databaseReachable: boolean | null;
  error: string | null;
}> {
  return apiFetch('/api/health', { skipAuth: true, isMutation: false });
}

export async function getOrgOptions(): Promise<OrgOptions> {
  return apiFetch('/api/public/org-options', { skipAuth: true, isMutation: false });
}

export async function getMe(): Promise<{
  auth: { uid: string; email: string; emailVerified: boolean };
  user: User | null;
}> {
  return apiFetch('/api/me', { isMutation: false });
}

export async function submitSignup(payload: {
  fullName: string;
  icOrStaffNo: string;
  mobile: string;
  companyId: string;
  departmentId: string;
  bankName: string;
  bankAccountHolder: string;
  bankAccountNo: string;
}): Promise<User> {
  const res = await apiFetch<{ user: User }>('/api/signup', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.user;
}

export async function getBootstrap(): Promise<PortalDatabase> {
  return apiFetch<PortalDatabase>('/api/bootstrap', { isMutation: false });
}

export async function saveOrSubmitClaim(params: {
  existingClaimId?: string;
  draftClaimId?: string;
  title: string;
  claimMonth: string;
  lines: ClaimLine[];
  submit: boolean;
}): Promise<Claim> {
  const res = await apiFetch<{ claim: Claim }>('/api/claims', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return res.claim;
}

export async function uploadClaimAttachment(params: {
  claimId: string;
  lineId: string;
  file: File;
  parseAi?: boolean;
  categories?: string[];
}): Promise<{ attachment: Attachment; aiData: AIExtractedData | null; aiError?: string }> {
  const formData = new FormData();
  formData.append('file', params.file);
  if (params.parseAi) {
    formData.append('parseAi', 'true');
  }
  if (params.categories) {
    formData.append('categories', JSON.stringify(params.categories));
  }
  return apiFetch(
    `/api/claims/${encodeURIComponent(params.claimId)}/lines/${encodeURIComponent(params.lineId)}/attachments`,
    {
      method: 'POST',
      body: formData,
    },
  );
}

export async function readClaimAttachment(params: {
  claimId: string;
  lineId: string;
  attachmentId: string;
  categories?: string[];
}): Promise<{ aiData: AIExtractedData | null; aiError?: string }> {
  return apiFetch(
    `/api/claims/${encodeURIComponent(params.claimId)}/lines/${encodeURIComponent(params.lineId)}/attachments/${encodeURIComponent(params.attachmentId)}/read`,
    {
      method: 'POST',
      body: JSON.stringify({ categories: params.categories }),
    },
  );
}

export async function fetchAuthenticatedBlobUrl(
  apiPath: string,
): Promise<{ url: string; contentType: string }> {
  const token = await getCurrentIdToken();
  const headers = new Headers();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(apiPath, { headers });
  if (!response.ok) {
    throw new Error('Unable to load protected file.');
  }
  const blob = await response.blob();
  return {
    url: URL.createObjectURL(blob),
    contentType: response.headers.get('Content-Type') || blob.type || 'application/octet-stream',
  };
}

export async function approveClaimStep(
  claimId: string,
  comment?: string,
  lineDecisions?: Record<string, LineAmountDecisionInput | undefined>,
): Promise<Claim> {
  const res = await apiFetch<{ claim: Claim }>(
    `/api/claims/${encodeURIComponent(claimId)}/approve`,
    {
      method: 'POST',
      body: JSON.stringify({ comment, lineDecisions }),
    },
  );
  return res.claim;
}

export async function returnClaimStep(claimId: string, comment: string): Promise<Claim> {
  const res = await apiFetch<{ claim: Claim }>(
    `/api/claims/${encodeURIComponent(claimId)}/return`,
    {
      method: 'POST',
      body: JSON.stringify({ comment }),
    },
  );
  return res.claim;
}

export async function rejectClaimStep(claimId: string, reason: string): Promise<Claim> {
  const res = await apiFetch<{ claim: Claim }>(
    `/api/claims/${encodeURIComponent(claimId)}/reject`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
  );
  return res.claim;
}

export async function withdrawClaim(claimId: string, reason?: string): Promise<Claim> {
  const res = await apiFetch<{ claim: Claim }>(
    `/api/claims/${encodeURIComponent(claimId)}/withdraw`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
  );
  return res.claim;
}

export async function updateClaimLineGL(
  claimId: string,
  lineId: string,
  glAccountId: string,
): Promise<Claim> {
  const res = await apiFetch<{ claim: Claim }>(
    `/api/claims/${encodeURIComponent(claimId)}/lines/${encodeURIComponent(lineId)}/gl`,
    {
      method: 'PATCH',
      body: JSON.stringify({ glAccountId }),
    },
  );
  return res.claim;
}

export async function recordPaymentAndIssuePV(params: {
  claimIds: string[];
  paidDate: string;
  paymentMethod: PaymentMethod;
  paymentReference: string;
  payingBankAccount: string;
  replacesPvId?: string;
}): Promise<PaymentVoucher> {
  const res = await apiFetch<{ pv: PaymentVoucher }>('/api/payments', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return res.pv;
}

export async function cancelPVAndOptionallyReplace(params: {
  pvId: string;
  reason: string;
  issueReplacement: boolean;
  paidDate?: string;
  paymentMethod?: PaymentMethod;
  paymentReference?: string;
  payingBankAccount?: string;
}): Promise<{ cancelledPv: PaymentVoucher; replacementPv?: PaymentVoucher }> {
  const { pvId, ...rest } = params;
  return apiFetch(`/api/pvs/${encodeURIComponent(pvId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify(rest),
  });
}

export async function updateOwnBankDetails(payload: {
  bankName: string;
  bankAccountHolder: string;
  bankAccountNo: string;
}): Promise<User> {
  const res = await apiFetch<{ user: User }>('/api/profile/bank-details', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.user;
}

export async function verifyBankDetails(userId: string, approve: boolean): Promise<User> {
  const res = await apiFetch<{ user: User }>(
    `/api/bank-details/${encodeURIComponent(userId)}/verify`,
    {
      method: 'POST',
      body: JSON.stringify({ approve }),
    },
  );
  return res.user;
}

export async function getUserById(userId: string): Promise<User> {
  const res = await apiFetch<{ user: User }>(`/api/users/${encodeURIComponent(userId)}`, {
    isMutation: false,
  });
  return res.user;
}

export async function getUserHistory(userId: string): Promise<AuditLogEntry[]> {
  const res = await apiFetch<{ logs: AuditLogEntry[] }>(
    `/api/users/${encodeURIComponent(userId)}/history`,
    { isMutation: false },
  );
  return res.logs;
}

export async function adminApproveOrRejectSignup(
  userId: string,
  approve: boolean,
  overrides?: {
    companyId?: string;
    departmentId?: string;
    roles?: Role[];
    assignAsDeptHod?: boolean;
  },
): Promise<{ user: User; warning?: string }> {
  return apiFetch<{ user: User; warning?: string }>(
    `/api/admin/signups/${encodeURIComponent(userId)}`,
    {
      method: 'POST',
      body: JSON.stringify({ approve, ...(overrides || {}) }),
    },
  );
}

export async function adminUpdateUser(
  userId: string,
  payload: {
    companyId: string;
    departmentId: string;
    roles: Role[];
    status: User['status'];
    assignAsDeptHod?: boolean;
  },
): Promise<{ user: User; warning?: string }> {
  return apiFetch<{ user: User; warning?: string }>(
    `/api/admin/users/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function adminSaveCompany(
  companyId: string,
  payload: Partial<Company>,
): Promise<Company> {
  const res = await apiFetch<{ company: Company }>(
    `/api/admin/companies/${encodeURIComponent(companyId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  );
  return res.company;
}

export async function adminUploadCompanyLogo(
  companyId: string,
  file: File,
): Promise<Company> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await apiFetch<{ company: Company }>(
    `/api/admin/companies/${encodeURIComponent(companyId)}/logo`,
    {
      method: 'POST',
      body: formData,
    },
  );
  return res.company;
}

export async function adminSaveSettings(
  settings: AppSettings,
  categories: Category[],
): Promise<{ settings: AppSettings; categories: Category[] }> {
  return apiFetch('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({ settings, categories }),
  });
}

export async function adminCreateGLAccount(payload: {
  companyId: string;
  code: string;
  name: string;
}): Promise<GLAccount> {
  const res = await apiFetch<{ account: GLAccount }>('/api/admin/gl-accounts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.account;
}

export async function adminToggleGLAccount(glId: string): Promise<GLAccount> {
  const res = await apiFetch<{ account: GLAccount }>(
    `/api/admin/gl-accounts/${encodeURIComponent(glId)}/toggle`,
    {
      method: 'PATCH',
    },
  );
  return res.account;
}

export async function adminSaveCategoryGLMapping(
  mapping: CategoryGLMapping,
): Promise<CategoryGLMapping> {
  const res = await apiFetch<{ mapping: CategoryGLMapping }>(
    '/api/admin/category-gl-mappings',
    {
      method: 'PUT',
      body: JSON.stringify(mapping),
    },
  );
  return res.mapping;
}

export interface DemoPurgeCounts {
  users: number;
  claims: number;
  paymentVouchers: number;
  notifications: number;
  auditLogs: number;
  receiptFiles: number;
}

export interface AdminDiagnostics {
  serviceAccountEmail: string | null;
  firebaseConfigured: boolean;
  firestoreReachable: boolean;
  storageReachable: boolean;
  storageError?: string;
  bootstrapEmailConfigured: boolean;
  firebaseLoginManagementReachable: boolean;
  receiptAi?: {
    apiKeyConfigured: boolean;
    primaryModel: string;
    fallbackModel: string;
  };
}

export async function getAdminDiagnostics(): Promise<AdminDiagnostics> {
  return apiFetch('/api/admin/diagnostics', { isMutation: false });
}

export async function testAdminReceiptAi(): Promise<{
  ok: boolean;
  modelUsed?: string;
  error?: string;
}> {
  return apiFetch('/api/admin/test-receipt-ai', { method: 'POST' });
}

export async function getDemoPurgePreview(): Promise<{
  counts: DemoPurgeCounts;
  alreadyPurged: boolean;
}> {
  return apiFetch('/api/admin/purge-demo-data', { isMutation: false });
}

export async function purgeDemoData(confirmation: string): Promise<{
  deleted: DemoPurgeCounts;
  alreadyPurged: boolean;
}> {
  return apiFetch('/api/admin/purge-demo-data', {
    method: 'POST',
    body: JSON.stringify({ confirmation }),
  });
}

export async function markNotificationRead(id: string): Promise<void> {
  await apiFetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
    method: 'POST',
  });
}

export async function markAllNotificationsRead(): Promise<void> {
  await apiFetch('/api/notifications/read-all', {
    method: 'POST',
  });
}

export async function adminCreateUser(payload: {
  email: string;
  fullName: string;
  icOrStaffNo?: string;
  mobile?: string;
  companyId: string;
  departmentId: string;
  roles: Role[];
  bankName?: string;
  bankAccountHolder?: string;
  bankAccountNo?: string;
}): Promise<{ user: User; passwordSetupRequired: boolean; warning?: string }> {
  return apiFetch('/api/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function adminDeleteUser(userId: string): Promise<{ success: boolean; mode: 'hard' | 'soft'; warning?: string }> {
  return apiFetch(`/api/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

export async function adminGetRemovalPreview(userId: string): Promise<{ hasHistory: boolean; claimCount: number; pvCount: number }> {
  return apiFetch(`/api/users/${encodeURIComponent(userId)}/removal-preview`, { isMutation: false });
}

export async function adminRestoreUser(userId: string): Promise<{ user: User; warning?: string }> {
  return apiFetch<{ user: User; warning?: string }>(`/api/users/${encodeURIComponent(userId)}/restore`, {
    method: 'POST',
  });
}

export async function adminResendSetupEmail(userId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/users/${encodeURIComponent(userId)}/resend-setup-email`, {
    method: 'POST',
  });
}
