export type Role =
  | 'EMPLOYEE'
  | 'HOD'
  | 'COMPANY_HEAD'
  | 'CFO_OFFICE'
  | 'GROUP_CFO'
  | 'ADMIN';

export type AccountStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'DEACTIVATED' | 'REJECTED' | 'REMOVED';

export type BankDetailsStatus = 'VERIFIED' | 'PENDING_VERIFICATION';

export type ClaimStatus =
  | 'DRAFT'
  | 'PENDING_HOD'
  | 'PENDING_COMPANY_HEAD'
  | 'FINANCE_CHECK'
  | 'PENDING_CFO'
  | 'APPROVED'
  | 'PAID'
  | 'RETURNED'
  | 'REJECTED'
  | 'WITHDRAWN';

export type ApprovalStepRole = 'HOD' | 'COMPANY_HEAD' | 'CFO_OFFICE' | 'GROUP_CFO';

export type PaymentMethod = 'IBG_DUITNOW' | 'CHEQUE' | 'CASH';

export interface Company {
  id: string;
  name: string;
  registrationNo: string;
  address: string;
  phone: string;
  email: string;
  logo: string; // API path or empty string for SVG monogram fallback
  logoStoragePath?: string;
  pvPrefix: string;
  bankAccounts: string[]; // paying company bank accounts
}

export interface Department {
  id: string;
  companyId: string;
  name: string;
  hodUserId: string | null;
}

export interface PendingBankDetails {
  bankName: string;
  bankAccountHolder: string;
  bankAccountNo: string;
  requestedAt: string;
}

export interface User {
  id: string;
  email: string;
  fullName: string;
  icOrStaffNo: string;
  mobile: string;
  companyId: string;
  departmentId: string;
  roles: Role[];
  status: AccountStatus;
  emailVerified: boolean;
  bankName: string;
  bankAccountHolder: string;
  bankAccountNo: string;
  bankDetailsStatus: BankDetailsStatus;
  pendingBankDetails?: PendingBankDetails | null;
  createdAt: string;
  removedAt?: string;
  removedByUserId?: string;
  limited?: boolean;
}

export interface Category {
  id: string;
  name: string;
  isMileage?: boolean;
  limitRM: number | null; // optional per-category limit
  active: boolean;
}

export interface GLAccount {
  id: string;
  companyId: string;
  code: string;
  name: string;
  active: boolean;
}

export interface CategoryGLMapping {
  companyId: string;
  categoryId: string;
  glAccountId: string;
}

export interface AppSettings {
  approvalThreshold: number; // default 2000.00
  alternateFinalApproverId: string;
  reminderDays: number; // default 3
  escalationDays: number; // default 7
  maxReceiptAgeDays: number; // default 90
  mileageRatePerKm: number; // default 0.60 ("to be confirmed")
  allowedEmailDomains: string[]; // empty = any
}

export interface Attachment {
  id: string;
  fileName: string;
  mimeType: string;
  storagePath: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface AIConfidence {
  merchant: number;
  receiptNo: number;
  receiptDate: number;
  currency: number;
  totalAmount: number;
  sstAmount: number;
  sstRegistrationNo: number;
  eInvoiceUuid: number;
  suggestedCategory: number;
  description: number;
}

export interface AIExtractedData {
  merchant: string;
  receiptNo: string;
  receiptDate: string; // YYYY-MM-DD
  currency: string;
  totalAmount: number;
  sstAmount: number;
  sstRegistrationNo: string;
  eInvoiceUuid: string;
  suggestedCategory: string;
  description: string;
  isReadable: boolean;
  confidence: AIConfidence;
}

export type FlagCode =
  | 'POSSIBLE_DUPLICATE'
  | 'RECEIPT_TOO_OLD'
  | 'FUTURE_DATE'
  | 'NO_RECEIPT'
  | 'OVER_CATEGORY_LIMIT'
  | 'NON_MYR_CURRENCY'
  | 'LOW_AI_CONFIDENCE';

export interface LineFlag {
  code: FlagCode;
  severity: 'warning' | 'error' | 'info';
  label: string;
  plainText: string;
  relatedClaimNo?: string;
}

export type AmountDecisionOption = 'LIMIT' | 'FULL' | 'CUSTOM' | 'DISALLOW';

export interface AmountDecision {
  id: string;
  stepRole: ApprovalStepRole;
  userId: string;
  userName: string;
  timestamp: string;
  claimedAmount: number;
  limitAmount: number | null;
  approvedAmount: number;
  option: AmountDecisionOption;
  reason?: string;
}

export interface ClaimLine {
  id: string;
  receiptDate: string; // YYYY-MM-DD
  merchant: string;
  receiptNo: string;
  description: string;
  categoryId: string;
  glAccountId: string;
  currency: string; // default MYR
  amount: number;
  approvedAmount: number | null; // null = not adjusted (i.e. full amount)
  amountDecisions: AmountDecision[];
  sstAmount: number;
  sstRegNo: string;
  eInvoiceUuid: string;
  attachments: Attachment[];
  noReceipt: boolean;
  noReceiptReason: string;
  mileageKm?: number;
  mileageRateApplied?: number;
  aiExtracted?: AIExtractedData | null;
  aiConfidence?: AIConfidence | null;
  aiConfirmed?: boolean;
  flags: LineFlag[];
}

export interface ApprovalStepSnapshot {
  stepIndex: number;
  role: ApprovalStepRole;
  statusWhenActive: ClaimStatus;
  assignedUserId: string | null; // specific user for HOD/COMPANY_HEAD/alternate CFO; null for role pool like CFO_OFFICE
  assignedLabel: string;
  state: 'PENDING' | 'APPROVED' | 'SKIPPED' | 'RETURNED' | 'REJECTED';
  skipReason?: string;
  actedByUserId?: string;
  actedByName?: string;
  actedAt?: string;
  comment?: string;
}

export interface ApprovalHistoryEntry {
  id: string;
  stepRole: ApprovalStepRole | 'EMPLOYEE';
  action: 'SUBMITTED' | 'RESUBMITTED' | 'APPROVED' | 'RETURNED' | 'REJECTED' | 'WITHDRAWN' | 'PAID';
  userId: string;
  userName: string;
  timestamp: string;
  comment?: string;
}

export interface Claim {
  id: string;
  claimNo: string; // CLM-YYYY-####
  employeeId: string;
  companyId: string;
  departmentId: string;
  title: string; // e.g. "November 2026 Staff Expenses"
  claimMonth: string; // e.g. "2026-11"
  status: ClaimStatus;
  lines: ClaimLine[];
  totalAmount: number;
  approvedTotal: number;
  totalSst: number;
  routeSnapshot: ApprovalStepSnapshot[];
  thresholdSnapshot: number | null;
  approvalHistory: ApprovalHistoryEntry[];
  pvId?: string | null;
  submittedAt?: string | null;
  lastActionAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentVoucher {
  id: string;
  pvNo: string; // ${pvPrefix}-PV-${YYYY}-${0001}
  companyId: string;
  employeeId: string;
  departmentId: string;
  claimIds: string[];
  claimNos: string[];
  pvDate: string; // YYYY-MM-DD
  paidDate: string; // YYYY-MM-DD
  paymentMethod: PaymentMethod;
  paymentReference: string;
  payingBankAccount: string;
  totalAmount: number;
  totalSst: number;
  amountInWords: string;
  status: 'ISSUED' | 'CANCELLED';
  cancelReason?: string;
  cancelledAt?: string;
  cancelledByUserId?: string;
  replacesPvId?: string;
  replacedByPvId?: string;
  // Snapshot of signatories for the A4 voucher
  preparedBy: { userId: string; name: string; timestamp: string };
  checkedBy: { userId: string; name: string; timestamp: string; roleLabel: string };
  approvedBy: { userId: string; name: string; timestamp: string };
  receivedBy: { userId: string; name: string; staffNo: string; timestamp: string };
  payeeBankSnapshot: { bankName: string; accountHolder: string; accountNo: string };
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  action: string;
  entityType: 'CLAIM' | 'PV' | 'USER' | 'COMPANY' | 'SETTINGS' | 'GL_ACCOUNT' | 'BANK_DETAILS';
  entityId: string;
  before?: unknown;
  after?: unknown;
  comment?: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  emailPreviewNote: string; // e.g. "Email would be sent to staff@wanggroup.my"
  entityType?: 'CLAIM' | 'PV' | 'USER';
  entityId?: string;
  read: boolean;
  createdAt: string;
}

export interface StoredAttachmentRecord extends Attachment {
  claimId: string;
  lineId: string;
  companyId: string;
  uploadedByUserId: string;
}

export interface OrgOptions {
  companies: Array<Pick<Company, 'id' | 'name' | 'pvPrefix'>>;
  departments: Array<Pick<Department, 'id' | 'companyId' | 'name'>>;
  allowedEmailDomains: string[];
  hasAdmin?: boolean;
  bootstrapEmailConfigured?: boolean;
}

export interface PortalDatabase {
  version: number;
  companies: Company[];
  departments: Department[];
  users: User[];
  categories: Category[];
  glAccounts: GLAccount[];
  categoryGlMappings: CategoryGLMapping[];
  settings: AppSettings;
  claims: Claim[];
  paymentVouchers: PaymentVoucher[];
  auditLogs: AuditLogEntry[];
  notifications: AppNotification[];
  currentUserId: string | null;
  lastSyncedAt?: string;
}
