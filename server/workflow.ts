import { ringgitToWords } from '../src/domain/amountInWords.ts';
import {
  computeApprovedTotal,
  validateClaimOverLimitDecisions,
  type LineAmountDecisionInput,
} from '../src/domain/approvedAmounts.ts';
import { evaluateLineFlags, recomputeClaimTotals } from '../src/domain/checks.ts';
import { formatRM, maskBankAccount, todayISO } from '../src/domain/formatters.ts';
import { formatIcNumber, isValidIcNumber, isValidIcOrStaffNo, normalizeAndValidateIcNumber } from '../src/domain/icNumber.ts';
import {
  canAccessAdmin,
  canActOnClaim,
  canEditClaim,
  canEditGLCoding,
  canManageGL,
  canManageUsers,
  canRecordPayment,
  canVerifyBankDetails,
  canViewTeam,
  canWithdrawClaim,
  filterVisibleClaims,
  filterVisiblePVs,
  hasRole,
  isInUserTeam,
} from '../src/domain/permissions.ts';
import {
  advanceRouteOnApprove,
  computeApprovalRoute,
  getCurrentActiveStep,
  getInitialStatusFromRoute,
  resetRouteForResubmission,
} from '../src/domain/routing.ts';
import type {
  AmountDecision,
  AppSettings,
  AuditLogEntry,
  Category,
  Claim,
  ClaimLine,
  Company,
  GLAccount,
  PaymentMethod,
  PaymentVoucher,
  PortalDatabase,
  Role,
  User,
} from '../src/types/index.ts';
import {
  makeServerUid,
  type AuthAdminService,
  type ClaimsRepository,
  type DecodedAuthUser,
  type DemoDeletionBatch,
  type RepoTransaction,
  type StorageService,
} from './repository.ts';

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function safeSetUserDisabled(
  authAdmin: AuthAdminService,
  uid: string,
  disabled: boolean,
): Promise<string | undefined> {
  try {
    await authAdmin.setUserDisabled(uid, disabled);
    return undefined;
  } catch (err: any) {
    const code = err?.code || err?.status || 'unknown';
    const message = err?.message || String(err);
    if (
      disabled &&
      (code === 'auth/user-not-found' ||
        message.includes('user-not-found') ||
        message.includes('No user record found'))
    ) {
      return undefined;
    }
    console.error('[auth-admin] could not update Firebase login', { uid, disabled, code, message });
    return `Saved. However the Firebase login could not be ${disabled ? 'disabled' : 'enabled'}: ${message}. Check that the server's service account has the roles Firebase Authentication Admin and Service Usage Consumer, and that the Identity Toolkit API is enabled. The app still blocks or allows access by the user's status.`;
  }
}

function maskTail(value: string): string {
  if (!value) return '';
  if (value.length <= 4) return '****';
  return `****${value.slice(-4)}`;
}

export function maskUserPiiForViewer(target: User, viewer: User): User {
  const privileged =
    target.id === viewer.id ||
    hasRole(viewer, 'CFO_OFFICE') ||
    hasRole(viewer, 'GROUP_CFO') ||
    canAccessAdmin(viewer);

  if (privileged) {
    return target;
  }

  return {
    ...target,
    icOrStaffNo: maskTail(target.icOrStaffNo),
    bankAccountNo: maskBankAccount(target.bankAccountNo),
    pendingBankDetails: null,
  };
}

export function maskPvPiiForViewer(pv: PaymentVoucher, viewer: User): PaymentVoucher {
  const privileged =
    pv.employeeId === viewer.id ||
    hasRole(viewer, 'CFO_OFFICE') ||
    hasRole(viewer, 'GROUP_CFO') ||
    canAccessAdmin(viewer);

  if (privileged) {
    return pv;
  }

  return {
    ...pv,
    payeeBankSnapshot: {
      ...pv.payeeBankSnapshot,
      accountNo: maskBankAccount(pv.payeeBankSnapshot.accountNo),
    },
  };
}

export function makeLimitedUser(target: User, keepPendingBankDetails = false): User {
  return {
    id: target.id,
    email: '',
    fullName: target.fullName,
    icOrStaffNo: '',
    mobile: '',
    companyId: target.companyId,
    departmentId: target.departmentId,
    roles: [...target.roles],
    status: target.status,
    emailVerified: target.emailVerified,
    bankName: '',
    bankAccountHolder: '',
    bankAccountNo: '',
    bankDetailsStatus: target.bankDetailsStatus,
    pendingBankDetails: keepPendingBankDetails ? (target.pendingBankDetails ?? null) : null,
    createdAt: target.createdAt,
    limited: true,
  };
}

export async function getBootstrapForUser(
  repo: ClaimsRepository,
  actor: User,
): Promise<PortalDatabase> {
  const [
    companies,
    departments,
    allUsers,
    categories,
    glAccounts,
    categoryGlMappings,
    settings,
    allClaims,
    allPVs,
    notifications,
    allAuditLogs,
  ] = await Promise.all([
    repo.getAllCompanies(),
    repo.getAllDepartments(),
    repo.getAllUsers(),
    repo.getCategories(),
    repo.getGLAccounts(),
    repo.getCategoryGLMappings(),
    repo.getSettings(),
    repo.getAllClaims(),
    repo.getAllPaymentVouchers(),
    repo.getNotificationsForUser(actor.id),
    canAccessAdmin(actor) ? repo.getAllAuditLogs() : Promise.resolve([]),
  ]);

  const visibleClaims = filterVisibleClaims(actor, allClaims);
  const visiblePVs = filterVisiblePVs(actor, allPVs).map((pv) => maskPvPiiForViewer(pv, actor));

  let scopedUsers: User[];
  if (canManageUsers(actor)) {
    scopedUsers = allUsers.map((u) => maskUserPiiForViewer(u, actor));
  } else {
    const fullIds = new Set<string>([actor.id]);
    if (canViewTeam(actor)) {
      for (const u of allUsers) {
        if (isInUserTeam(actor, u, departments)) {
          fullIds.add(u.id);
        }
      }
    }

    const limitedIds = new Set<string>();
    const addId = (id?: string | null) => {
      if (id && !fullIds.has(id)) {
        limitedIds.add(id);
      }
    };

    // 1. People referenced in visible claims
    for (const c of visibleClaims) {
      addId(c.employeeId);
      for (const s of c.routeSnapshot) {
        addId(s.assignedUserId);
        addId(s.actedByUserId);
      }
      for (const h of c.approvalHistory) {
        addId(h.userId);
      }
      for (const line of c.lines) {
        for (const d of line.amountDecisions ?? []) {
          addId(d.userId);
        }
      }
    }

    // 2. People referenced in visible PVs
    for (const pv of visiblePVs) {
      addId(pv.employeeId);
      addId(pv.preparedBy?.userId);
      addId(pv.checkedBy?.userId);
      addId(pv.approvedBy?.userId);
      addId(pv.receivedBy?.userId);
      addId(pv.cancelledByUserId);
    }

    // 3. People referenced in visible audit logs
    for (const log of allAuditLogs) {
      addId(log.userId);
      if (log.entityType === 'USER') {
        addId(log.entityId);
      }
    }

    // 4. People needed for the viewer's own approval-route preview
    const actorDept = departments.find((d) => d.id === actor.departmentId);
    addId(actorDept?.hodUserId);
    addId(settings.alternateFinalApproverId);
    for (const u of allUsers) {
      if (u.status !== 'ACTIVE') continue;
      if (
        u.companyId === actor.companyId &&
        u.departmentId === actor.departmentId &&
        u.roles.includes('HOD')
      ) {
        addId(u.id);
      }
      if (u.companyId === actor.companyId && u.roles.includes('COMPANY_HEAD')) {
        addId(u.id);
      }
      if (u.roles.includes('GROUP_CFO') || u.roles.includes('CFO_OFFICE')) {
        addId(u.id);
      }
    }

    // 5. CFO_OFFICE bank-verification queue
    const isCfoOffice = hasRole(actor, 'CFO_OFFICE');
    if (isCfoOffice) {
      for (const u of allUsers) {
        if (u.bankDetailsStatus === 'PENDING_VERIFICATION') {
          addId(u.id);
        }
      }
    }

    scopedUsers = [];
    for (const u of allUsers) {
      if (fullIds.has(u.id)) {
        scopedUsers.push(maskUserPiiForViewer(u, actor));
      } else if (limitedIds.has(u.id)) {
        scopedUsers.push(
          makeLimitedUser(u, isCfoOffice && u.bankDetailsStatus === 'PENDING_VERIFICATION'),
        );
      }
    }
  }

  return {
    version: 2,
    companies,
    departments,
    users: scopedUsers,
    categories,
    glAccounts,
    categoryGlMappings,
    settings,
    claims: visibleClaims,
    paymentVouchers: visiblePVs,
    auditLogs: allAuditLogs,
    notifications,
    currentUserId: actor.id,
    lastSyncedAt: new Date().toISOString(),
  };
}

export interface SignupPayload {
  fullName: string;
  icOrStaffNo: string;
  mobile: string;
  companyId: string;
  departmentId: string;
  bankName: string;
  bankAccountHolder: string;
  bankAccountNo: string;
}

function getBootstrapEmail(override?: string): string {
  return (override !== undefined ? override : process.env.BOOTSTRAP_ADMIN_EMAIL || '')
    .trim()
    .toLowerCase();
}

async function tryPromoteBootstrapAdminInTx(
  tx: RepoTransaction,
  user: User,
  bootstrapEmail: string,
): Promise<User> {
  if (!bootstrapEmail || !user.emailVerified) {
    return user;
  }
  if (user.email.trim().toLowerCase() !== bootstrapEmail) {
    return user;
  }

  const allUsers = await tx.getAllUsers();
  const hasActiveAdmin = allUsers.some(
    (u) => u.status === 'ACTIVE' && u.roles.includes('ADMIN'),
  );
  if (hasActiveAdmin) {
    return user;
  }

  const nextRoles: Role[] = Array.from(new Set<Role>(['ADMIN', 'EMPLOYEE', ...(user.roles || [])]));
  const promoted: User = {
    ...user,
    status: 'ACTIVE',
    roles: nextRoles,
  };
  tx.setUser(promoted);
  tx.appendAuditLog({
    userId: promoted.id,
    userName: promoted.fullName,
    action: 'BOOTSTRAP_ADMIN_CREATED',
    entityType: 'USER',
    entityId: promoted.id,
    before: { status: user.status, roles: user.roles },
    after: { status: promoted.status, roles: promoted.roles, email: promoted.email },
    comment: `First administrator (${promoted.email}) automatically activated via BOOTSTRAP_ADMIN_EMAIL.`,
  });
  return promoted;
}

export async function syncVerifiedUserAndBootstrap(
  repo: ClaimsRepository,
  decodedAuth: DecodedAuthUser,
  bootstrapEmailOverride?: string,
): Promise<User | null> {
  const existing = await repo.getUserById(decodedAuth.uid);
  if (!existing) return null;
  if (!decodedAuth.emailVerified) return existing;

  const bootstrapEmail = getBootstrapEmail(bootstrapEmailOverride);
  const needsEmailSync = !existing.emailVerified;
  const mightBootstrap =
    Boolean(bootstrapEmail) &&
    existing.email.trim().toLowerCase() === bootstrapEmail &&
    existing.status === 'PENDING_APPROVAL';

  if (!needsEmailSync && !mightBootstrap) {
    return existing;
  }

  return repo.runTransaction(async (tx) => {
    const current = await tx.getUser(decodedAuth.uid);
    if (!current) return null;
    const synced: User = current.emailVerified ? current : { ...current, emailVerified: true };
    if (!current.emailVerified) {
      tx.setUser(synced);
    }
    return tryPromoteBootstrapAdminInTx(tx, synced, bootstrapEmail);
  });
}

export async function registerStaffSignup(
  repo: ClaimsRepository,
  decodedAuth: DecodedAuthUser,
  payload: SignupPayload,
  bootstrapEmailOverride?: string,
): Promise<User> {
  const cleanEmail = decodedAuth.email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new HttpError(400, 'A valid work email address is required.');
  }

  const fullName = payload.fullName?.trim() || '';
  const mobile = payload.mobile?.trim() || '';
  const companyId = payload.companyId?.trim() || '';
  const departmentId = payload.departmentId?.trim() || '';
  const bankName = payload.bankName?.trim() || '';
  const bankAccountHolder = payload.bankAccountHolder?.trim() || '';
  const bankAccountNo = payload.bankAccountNo?.trim() || '';

  if (!fullName || !payload.icOrStaffNo || !mobile) {
    throw new HttpError(
      400,
      'Please complete your full name, IC number, and mobile number.',
    );
  }

  let icOrStaffNo = '';
  try {
    icOrStaffNo = normalizeAndValidateIcNumber(payload.icOrStaffNo);
  } catch {
    throw new HttpError(400, 'IC number must be 12 digits (XXXXXX-XX-XXXX).');
  }

  if (!companyId) {
    throw new HttpError(400, 'Please select your company.');
  }
  if (!bankName || !bankAccountHolder || !bankAccountNo) {
    throw new HttpError(400, 'Please complete your bank details for claim reimbursements.');
  }

  const bootstrapEmail = getBootstrapEmail(bootstrapEmailOverride);

  return repo.runTransaction(async (tx) => {
    const existingByUid = await tx.getUser(decodedAuth.uid);
    if (existingByUid) {
      const synced =
        decodedAuth.emailVerified && !existingByUid.emailVerified
          ? { ...existingByUid, emailVerified: true }
          : existingByUid;
      if (synced !== existingByUid) {
        tx.setUser(synced);
      }
      return tryPromoteBootstrapAdminInTx(tx, synced, bootstrapEmail);
    }

    const [settings, company, dept, allUsers] = await Promise.all([
      tx.getSettings(),
      tx.getCompany(companyId),
      departmentId ? tx.getDepartment(departmentId) : Promise.resolve(null),
      tx.getAllUsers(),
    ]);

    const allowedDomains = settings.allowedEmailDomains
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    if (allowedDomains.length > 0) {
      const domain = cleanEmail.split('@')[1] || '';
      if (!allowedDomains.includes(domain)) {
        throw new HttpError(
          400,
          `Only email addresses ending in ${allowedDomains.join(', ')} are allowed.`,
        );
      }
    }

    if (allUsers.some((u) => u.email.toLowerCase() === cleanEmail)) {
      throw new HttpError(409, 'An account with this email already exists.');
    }
    if (
      allUsers.some(
        (u) =>
          u.status !== 'REJECTED' &&
          u.id !== decodedAuth.uid &&
          u.icOrStaffNo === icOrStaffNo,
      )
    ) {
      throw new HttpError(409, 'An account with this IC No. already exists.');
    }
    if (!company) {
      throw new HttpError(400, 'Selected company does not exist.');
    }
    if (departmentId && (!dept || dept.companyId !== company.id)) {
      throw new HttpError(400, 'Selected department does not belong to the selected company.');
    }

    const now = new Date().toISOString();
    const newUser: User = {
      id: decodedAuth.uid,
      email: cleanEmail,
      fullName,
      icOrStaffNo,
      mobile,
      companyId: company.id,
      departmentId: dept ? dept.id : '',
      roles: ['EMPLOYEE'],
      status: 'PENDING_APPROVAL',
      emailVerified: decodedAuth.emailVerified,
      bankName,
      bankAccountHolder,
      bankAccountNo,
      bankDetailsStatus: 'VERIFIED',
      pendingBankDetails: null,
      createdAt: now,
    };

    tx.setUser(newUser);
    tx.appendAuditLog({
      userId: newUser.id,
      userName: newUser.fullName,
      action: 'SIGNUP_SUBMITTED',
      entityType: 'USER',
      entityId: newUser.id,
      after: {
        email: newUser.email,
        companyId: newUser.companyId,
        departmentId: newUser.departmentId,
        status: 'PENDING_APPROVAL',
        emailVerified: newUser.emailVerified,
      },
      comment: 'New staff sign-up submitted for email verification and Admin approval.',
    });

    const finalUser = await tryPromoteBootstrapAdminInTx(tx, newUser, bootstrapEmail);

    if (finalUser.status === 'PENDING_APPROVAL') {
      const userManagers = allUsers.filter(
        (u) => u.status === 'ACTIVE' && (u.roles.includes('ADMIN') || u.roles.includes('GROUP_CFO')),
      );
      for (const mgr of userManagers) {
        tx.addNotification({
          userId: mgr.id,
          title: `New sign-up awaiting approval: ${newUser.fullName}`,
          message: `${newUser.fullName} (${newUser.email}) registered. Approve in Users once their email is verified.`,
          emailPreviewNote: `Email would be sent to ${mgr.email}`,
          entityType: 'USER',
          entityId: newUser.id,
        });
      }
    }

    return finalUser;
  });
}

async function notifyApproversForCurrentStepTx(
  tx: RepoTransaction,
  claim: Claim,
  actorName: string,
  decisionSummary?: string,
): Promise<void> {
  const step = getCurrentActiveStep(claim);
  if (!step) return;
  const users = (await tx.getAllUsers()).filter((u) => u.status === 'ACTIVE');

  let recipients: User[] = [];
  if (step.assignedUserId) {
    const target = users.find((u) => u.id === step.assignedUserId);
    if (target && target.id !== claim.employeeId) recipients = [target];
  } else if (step.role === 'CFO_OFFICE') {
    const finalStep = claim.routeSnapshot.find((s) => s.role === 'GROUP_CFO');
    recipients = users.filter(
      (u) =>
        u.roles.includes('CFO_OFFICE') &&
        u.id !== claim.employeeId &&
        u.id !== finalStep?.assignedUserId,
    );
  } else if (step.role === 'GROUP_CFO') {
    recipients = users.filter(
      (u) => u.roles.includes('GROUP_CFO') && u.id !== claim.employeeId,
    );
  }

  const claimant = users.find((u) => u.id === claim.employeeId);
  const amountText =
    claim.approvedTotal < claim.totalAmount
      ? `Claimed ${formatRM(claim.totalAmount)}, Approved ${formatRM(claim.approvedTotal)}`
      : formatRM(claim.totalAmount);

  for (const r of recipients) {
    tx.addNotification({
      userId: r.id,
      title: `Claim ${claim.claimNo} waiting for ${step.role.replace('_', ' ')}`,
      message: `${claimant?.fullName || actorName} — ${claim.title} (${amountText}) requires your action.${decisionSummary ? ` ${decisionSummary}` : ''}`,
      emailPreviewNote: `Email would be sent to ${r.email}`,
      entityType: 'CLAIM',
      entityId: claim.id,
    });
  }
}

export async function saveOrSubmitClaimServer(
  repo: ClaimsRepository,
  params: {
    existingClaimId?: string;
    draftClaimId?: string;
    employee: User;
    title: string;
    claimMonth: string;
    lines: ClaimLine[];
    submit: boolean;
  },
): Promise<Claim> {
  const { existingClaimId, draftClaimId, employee, title, claimMonth, submit } = params;

  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    throw new HttpError(400, 'Add at least one expense line.');
  }
  if (!employee.departmentId || !employee.departmentId.trim()) {
    throw new HttpError(400, 'You must be assigned to a department before submitting claims.');
  }

  return repo.runTransaction(async (tx) => {
    const [allClaims, categories, settings, departments, allUsers, glAccounts, mappings] =
      await Promise.all([
        tx.getAllClaims(),
        tx.getCategories(),
        tx.getSettings(),
        tx.getAllDepartments(),
        tx.getAllUsers(),
        tx.getGLAccounts(),
        tx.getCategoryGLMappings(),
      ]);

    const existing = existingClaimId
      ? allClaims.find((c) => c.id === existingClaimId)
      : undefined;

    if (existingClaimId && !existing) {
      throw new HttpError(404, 'Claim not found.');
    }
    if (existing && !canEditClaim(employee, existing)) {
      throw new HttpError(403, 'Only the claim owner can edit a Draft or Returned claim.');
    }

    const claimId = existing
      ? existing.id
      : draftClaimId && /^[a-zA-Z0-9_-]{4,64}$/.test(draftClaimId)
        ? draftClaimId
        : makeServerUid('clm');

    if (!existing && allClaims.some((c) => c.id === claimId)) {
      throw new HttpError(409, 'Claim ID conflict. Please retry.');
    }

    // Validate & sanitize lines, including attachments ownership
    const existingAttachmentIds = new Set(
      (existing?.lines || []).flatMap((l) => l.attachments.map((a) => a.id)),
    );

    const sanitizedLines: ClaimLine[] = [];
    for (const rawLine of params.lines) {
      const lineId =
        rawLine.id && /^[a-zA-Z0-9_-]{3,64}$/.test(rawLine.id)
          ? rawLine.id
          : makeServerUid('ln');

      const verifiedAttachments = [];
      for (const att of rawLine.attachments || []) {
        const storedRec = await tx.getAttachmentRecord(att.id);
        if (storedRec) {
          if (
            storedRec.companyId !== employee.companyId ||
            (storedRec.uploadedByUserId !== employee.id && !existingAttachmentIds.has(att.id))
          ) {
            throw new HttpError(403, 'Unauthorized attachment reference.');
          }
          verifiedAttachments.push({
            id: storedRec.id,
            fileName: storedRec.fileName,
            mimeType: storedRec.mimeType,
            storagePath: storedRec.storagePath,
            sizeBytes: storedRec.sizeBytes,
            uploadedAt: storedRec.uploadedAt,
          });
        } else if (existingAttachmentIds.has(att.id)) {
          verifiedAttachments.push(att);
        } else {
          throw new HttpError(400, `Attachment ${att.fileName || att.id} was not uploaded.`);
        }
      }

      // Ensure GL account belongs to employee's company or fallback to mapped default GL
      let glAccountId = rawLine.glAccountId;
      const matchedGl = glAccounts.find(
        (g) => g.id === glAccountId && g.companyId === employee.companyId,
      );
      if (!matchedGl) {
        const mapped = mappings.find(
          (m) => m.companyId === employee.companyId && m.categoryId === rawLine.categoryId,
        );
        const fallback = glAccounts.find((g) => g.companyId === employee.companyId && g.active);
        glAccountId = mapped?.glAccountId || fallback?.id || '';
      }

      sanitizedLines.push({
        ...rawLine,
        id: lineId,
        glAccountId,
        amount: Number.isFinite(Number(rawLine.amount)) ? Number(rawLine.amount) : 0,
        sstAmount: Number.isFinite(Number(rawLine.sstAmount)) ? Number(rawLine.sstAmount) : 0,
        attachments: verifiedAttachments,
        approvedAmount: submit ? null : (rawLine.approvedAmount ?? null),
        amountDecisions: submit
          ? existing?.status === 'RETURNED'
            ? []
            : rawLine.amountDecisions || []
          : rawLine.amountDecisions || [],
        flags: [],
      });
    }

    if (submit) {
      if (!title.trim()) throw new HttpError(400, 'Please provide a claim title.');
      for (let i = 0; i < sanitizedLines.length; i++) {
        const l = sanitizedLines[i];
        const num = i + 1;
        const cat = categories.find((c) => c.id === l.categoryId);
        if (!l.receiptDate) throw new HttpError(400, `Line ${num}: Receipt date is required.`);
        if (!l.merchant.trim()) {
          throw new HttpError(400, `Line ${num}: Merchant / payee is required.`);
        }
        if (!l.description.trim()) {
          throw new HttpError(400, `Line ${num}: Description is required.`);
        }
        if (!Number.isFinite(l.amount) || l.amount <= 0) {
          throw new HttpError(400, `Line ${num}: Amount must be greater than RM 0.00.`);
        }
        if (
          !cat?.isMileage &&
          l.attachments.length === 0 &&
          (!l.noReceipt || !l.noReceiptReason.trim())
        ) {
          throw new HttpError(
            400,
            `Line ${num}: Attach a receipt, or tick "No receipt" and enter a declaration reason.`,
          );
        }
        if (l.aiExtracted && !l.aiConfirmed) {
          throw new HttpError(
            400,
            `Line ${num}: Please confirm the scanned receipt details before submitting.`,
          );
        }
      }
    }

    const linesWithFlags: ClaimLine[] = sanitizedLines.map((line) => ({
      ...line,
      flags: evaluateLineFlags({
        line,
        currentClaimId: claimId,
        currentClaimLines: sanitizedLines,
        employeeId: employee.id,
        allClaims,
        categories,
        settings,
      }),
    }));

    const { totalAmount, totalSst } = recomputeClaimTotals(linesWithFlags);
    const approvedTotal = computeApprovedTotal(linesWithFlags);

    const year = Number(claimMonth.slice(0, 4)) || new Date().getFullYear();
    const claimNo = existing
      ? existing.claimNo
      : `CLM-${year}-${String(await tx.allocateSequence(`CLM-${year}`)).padStart(4, '0')}`;

    const now = new Date().toISOString();
    const aiDiffs = linesWithFlags
      .filter((l) => l.aiExtracted)
      .map((l) => ({
        lineId: l.id,
        aiExtracted: {
          merchant: l.aiExtracted?.merchant,
          receiptNo: l.aiExtracted?.receiptNo,
          receiptDate: l.aiExtracted?.receiptDate,
          totalAmount: l.aiExtracted?.totalAmount,
          sstAmount: l.aiExtracted?.sstAmount,
          currency: l.aiExtracted?.currency,
        },
        confirmed: {
          merchant: l.merchant,
          receiptNo: l.receiptNo,
          receiptDate: l.receiptDate,
          amount: l.amount,
          sstAmount: l.sstAmount,
          currency: l.currency,
        },
      }));

    if (!submit) {
      const draftClaim: Claim = {
        id: claimId,
        claimNo,
        employeeId: employee.id,
        companyId: employee.companyId,
        departmentId: employee.departmentId,
        title: title.trim() || `Expense Claim ${claimMonth}`,
        claimMonth,
        status: existing?.status === 'RETURNED' ? 'RETURNED' : 'DRAFT',
        lines: linesWithFlags,
        totalAmount,
        approvedTotal,
        totalSst,
        routeSnapshot: existing?.routeSnapshot || [],
        thresholdSnapshot: existing?.thresholdSnapshot ?? null,
        approvalHistory: existing?.approvalHistory || [],
        submittedAt: existing?.submittedAt || null,
        lastActionAt: now,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };

      tx.setClaim(draftClaim);
      tx.appendAuditLog({
        userId: employee.id,
        userName: employee.fullName,
        action: existing ? 'CLAIM_EDITED' : 'CLAIM_CREATED',
        entityType: 'CLAIM',
        entityId: draftClaim.id,
        before: existing
          ? { totalAmount: existing.totalAmount, lineCount: existing.lines.length }
          : undefined,
        after: {
          claimNo: draftClaim.claimNo,
          totalAmount: draftClaim.totalAmount,
          lineCount: draftClaim.lines.length,
          aiExtractedVsConfirmed: aiDiffs.length > 0 ? aiDiffs : undefined,
        },
        comment: existing ? 'Updated draft/returned claim.' : 'Created new draft claim.',
      });
      return draftClaim;
    }

    const isResubmit = existing?.status === 'RETURNED' && existing.routeSnapshot.length > 0;
    const routeSnapshot = isResubmit
      ? resetRouteForResubmission(existing.routeSnapshot)
      : computeApprovalRoute({
          claimTotal: totalAmount,
          claimant: employee,
          departments,
          users: allUsers,
          settings,
        });

    const thresholdSnapshot = isResubmit
      ? existing.thresholdSnapshot
      : settings.approvalThreshold;

    const nextStatus = getInitialStatusFromRoute(routeSnapshot);

    const submittedClaim: Claim = {
      id: claimId,
      claimNo,
      employeeId: employee.id,
      companyId: employee.companyId,
      departmentId: employee.departmentId,
      title: title.trim() || `Expense Claim ${claimMonth}`,
      claimMonth,
      status: nextStatus,
      lines: linesWithFlags,
      totalAmount,
      approvedTotal,
      totalSst,
      routeSnapshot,
      thresholdSnapshot,
      approvalHistory: [
        ...(existing?.approvalHistory || []),
        {
          id: makeServerUid('ah'),
          stepRole: 'EMPLOYEE',
          action: isResubmit ? 'RESUBMITTED' : 'SUBMITTED',
          userId: employee.id,
          userName: employee.fullName,
          timestamp: now,
          comment: isResubmit
            ? 'Corrected and resubmitted into original approval route.'
            : undefined,
        },
      ],
      submittedAt: existing?.submittedAt || now,
      lastActionAt: now,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    tx.setClaim(submittedClaim);

    if (aiDiffs.length > 0) {
      tx.appendAuditLog({
        userId: employee.id,
        userName: employee.fullName,
        action: 'AI_RECEIPT_CONFIRMED',
        entityType: 'CLAIM',
        entityId: submittedClaim.id,
        before: aiDiffs.map((d) => d.aiExtracted),
        after: aiDiffs.map((d) => d.confirmed),
        comment: `Employee confirmed AI-extracted data on ${aiDiffs.length} line(s).`,
      });
    }

    tx.appendAuditLog({
      userId: employee.id,
      userName: employee.fullName,
      action: isResubmit ? 'CLAIM_RESUBMITTED' : 'CLAIM_SUBMITTED',
      entityType: 'CLAIM',
      entityId: submittedClaim.id,
      after: {
        claimNo: submittedClaim.claimNo,
        totalAmount,
        status: nextStatus,
        thresholdSnapshot,
        route: routeSnapshot.map((s) => `${s.role}:${s.state}`),
      },
      comment: isResubmit
        ? 'Resubmitted after correction into snapshotted route.'
        : `Submitted (${formatRM(totalAmount)} vs RM ${thresholdSnapshot?.toFixed(2)} threshold).`,
    });

    await notifyApproversForCurrentStepTx(tx, submittedClaim, employee.fullName);
    return submittedClaim;
  });
}

export async function approveClaimStepServer(
  repo: ClaimsRepository,
  claimId: string,
  actor: User,
  comment?: string,
  lineDecisions?: Record<string, LineAmountDecisionInput | undefined>,
): Promise<Claim> {
  return repo.runTransaction(async (tx) => {
    const claim = await tx.getClaim(claimId);
    if (!claim) throw new HttpError(404, 'Claim not found.');
    if (!canActOnClaim(actor, claim)) {
      throw new HttpError(
        403,
        'You are not authorized to approve this claim at its current stage.',
      );
    }
    const activeStep = getCurrentActiveStep(claim);
    if (!activeStep) throw new HttpError(400, 'No pending approval step found.');

    const categories = await tx.getCategories();
    const validation = validateClaimOverLimitDecisions(claim, categories, lineDecisions);
    if (!validation.valid) {
      throw new HttpError(400, validation.error);
    }

    const employee = await tx.getUser(claim.employeeId);
    const now = new Date().toISOString();
    const decidedLogs: Array<{
      line: ClaimLine;
      beforeApproved: number;
      decision: AmountDecision;
    }> = [];

    const updatedLines = claim.lines.map((line) => {
      const res = validation.resolvedByLineId[line.id];
      if (!res) return line;
      const beforeApproved = line.approvedAmount ?? line.amount;
      const decision: AmountDecision = {
        id: makeServerUid('dec'),
        stepRole: activeStep.role,
        userId: actor.id,
        userName: actor.fullName,
        timestamp: now,
        claimedAmount: line.amount,
        limitAmount: res.limitAmount,
        approvedAmount: res.approvedAmount,
        option: res.option,
        reason: res.reason,
      };
      decidedLogs.push({ line, beforeApproved, decision });
      return {
        ...line,
        approvedAmount: res.approvedAmount,
        amountDecisions: [...(line.amountDecisions || []), decision],
      };
    });

    const approvedTotal = computeApprovedTotal(updatedLines);
    const decisionSummary =
      decidedLogs.length > 0
        ? `Over-limit decisions: ${decidedLogs
            .map(
              ({ line, decision }) =>
                `${line.merchant} approved at ${formatRM(decision.approvedAmount)} of ${formatRM(line.amount)} (${decision.option.toLowerCase()}${decision.reason ? ` — "${decision.reason}"` : ''})`,
            )
            .join('; ')}`
        : '';

    const combinedComment = [comment?.trim(), decisionSummary].filter(Boolean).join(' | ');

    const { updatedRoute, nextStatus } = advanceRouteOnApprove(
      claim.routeSnapshot,
      activeStep.stepIndex,
      actor,
      now,
      combinedComment || undefined,
    );

    const updated: Claim = {
      ...claim,
      status: nextStatus,
      lines: updatedLines,
      approvedTotal,
      routeSnapshot: updatedRoute,
      approvalHistory: [
        ...claim.approvalHistory,
        {
          id: makeServerUid('ah'),
          stepRole: activeStep.role,
          action: 'APPROVED',
          userId: actor.id,
          userName: actor.fullName,
          timestamp: now,
          comment: combinedComment || undefined,
        },
      ],
      lastActionAt: now,
      updatedAt: now,
    };

    tx.setClaim(updated);

    if (decidedLogs.length > 0) {
      tx.appendAuditLog({
        userId: actor.id,
        userName: actor.fullName,
        action: 'LINE_AMOUNT_DECIDED',
        entityType: 'CLAIM',
        entityId: claim.id,
        before: {
          approvedTotal: claim.approvedTotal ?? computeApprovedTotal(claim.lines),
          lines: decidedLogs.map(({ line, beforeApproved }) => ({
            lineId: line.id,
            merchant: line.merchant,
            claimedAmount: line.amount,
            approvedAmount: beforeApproved,
          })),
        },
        after: {
          approvedTotal,
          lines: decidedLogs.map(({ line, decision }) => ({
            lineId: line.id,
            merchant: line.merchant,
            option: decision.option,
            approvedAmount: decision.approvedAmount,
            reason: decision.reason,
          })),
        },
        comment: decisionSummary,
      });

      if (employee) {
        for (const { line, decision } of decidedLogs) {
          if (decision.approvedAmount < line.amount) {
            tx.addNotification({
              userId: employee.id,
              title: `Over-limit line adjusted on ${claim.claimNo}`,
              message: `Your claim ${claim.claimNo} line '${line.merchant}' was approved at ${formatRM(decision.approvedAmount)} of ${formatRM(line.amount)} by ${actor.fullName}${decision.reason ? `: ${decision.reason}` : ''}`,
              emailPreviewNote: `Email would be sent to ${employee.email}`,
              entityType: 'CLAIM',
              entityId: claim.id,
            });
          }
        }
      }
    }

    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action:
        activeStep.role === 'CFO_OFFICE'
          ? 'FINANCE_CHECK_APPROVED'
          : `${activeStep.role}_APPROVED`,
      entityType: 'CLAIM',
      entityId: claim.id,
      before: { status: claim.status },
      after: { status: nextStatus, approvedTotal },
      comment: combinedComment || `Approved by ${actor.fullName} (${activeStep.role}).`,
    });

    if (nextStatus === 'APPROVED') {
      if (employee) {
        tx.addNotification({
          userId: employee.id,
          title: `Claim ${claim.claimNo} approved`,
          message: `Your claim (claimed ${formatRM(updated.totalAmount)}, approved ${formatRM(updated.approvedTotal)}) received final approval from ${actor.fullName} and is queued for payment.`,
          emailPreviewNote: `Email would be sent to ${employee.email}`,
          entityType: 'CLAIM',
          entityId: claim.id,
        });
      }
    } else {
      await notifyApproversForCurrentStepTx(tx, updated, actor.fullName, decisionSummary || undefined);
    }

    return updated;
  });
}

export async function returnClaimStepServer(
  repo: ClaimsRepository,
  claimId: string,
  actor: User,
  comment: string,
): Promise<Claim> {
  if (!comment?.trim()) {
    throw new HttpError(400, 'A comment is required when returning a claim.');
  }
  return repo.runTransaction(async (tx) => {
    const claim = await tx.getClaim(claimId);
    if (!claim) throw new HttpError(404, 'Claim not found.');
    if (!canActOnClaim(actor, claim)) {
      throw new HttpError(403, 'Not authorized to return this claim.');
    }
    const activeStep = getCurrentActiveStep(claim);
    if (!activeStep) throw new HttpError(400, 'No pending step.');

    const employee = await tx.getUser(claim.employeeId);
    const now = new Date().toISOString();
    const updatedRoute = claim.routeSnapshot.map((s) =>
      s.stepIndex === activeStep.stepIndex
        ? {
            ...s,
            state: 'RETURNED' as const,
            actedByUserId: actor.id,
            actedByName: actor.fullName,
            actedAt: now,
            comment: comment.trim(),
          }
        : s,
    );

    const updated: Claim = {
      ...claim,
      status: 'RETURNED',
      routeSnapshot: updatedRoute,
      approvalHistory: [
        ...claim.approvalHistory,
        {
          id: makeServerUid('ah'),
          stepRole: activeStep.role,
          action: 'RETURNED',
          userId: actor.id,
          userName: actor.fullName,
          timestamp: now,
          comment: comment.trim(),
        },
      ],
      lastActionAt: now,
      updatedAt: now,
    };

    tx.setClaim(updated);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'CLAIM_RETURNED',
      entityType: 'CLAIM',
      entityId: claim.id,
      before: { status: claim.status },
      after: { status: 'RETURNED' },
      comment: comment.trim(),
    });

    if (employee) {
      tx.addNotification({
        userId: employee.id,
        title: `Claim ${claim.claimNo} returned for correction`,
        message: `${actor.fullName} returned your claim: "${comment.trim()}"`,
        emailPreviewNote: `Email would be sent to ${employee.email}`,
        entityType: 'CLAIM',
        entityId: claim.id,
      });
    }

    return updated;
  });
}

export async function rejectClaimStepServer(
  repo: ClaimsRepository,
  claimId: string,
  actor: User,
  reason: string,
): Promise<Claim> {
  if (!reason?.trim()) {
    throw new HttpError(400, 'A rejection reason is required.');
  }
  return repo.runTransaction(async (tx) => {
    const claim = await tx.getClaim(claimId);
    if (!claim) throw new HttpError(404, 'Claim not found.');
    if (!canActOnClaim(actor, claim)) {
      throw new HttpError(403, 'Not authorized to reject this claim.');
    }
    const activeStep = getCurrentActiveStep(claim);
    if (!activeStep) throw new HttpError(400, 'No pending step.');

    const employee = await tx.getUser(claim.employeeId);
    const now = new Date().toISOString();
    const updatedRoute = claim.routeSnapshot.map((s) =>
      s.stepIndex === activeStep.stepIndex
        ? {
            ...s,
            state: 'REJECTED' as const,
            actedByUserId: actor.id,
            actedByName: actor.fullName,
            actedAt: now,
            comment: reason.trim(),
          }
        : s,
    );

    const updated: Claim = {
      ...claim,
      status: 'REJECTED',
      routeSnapshot: updatedRoute,
      approvalHistory: [
        ...claim.approvalHistory,
        {
          id: makeServerUid('ah'),
          stepRole: activeStep.role,
          action: 'REJECTED',
          userId: actor.id,
          userName: actor.fullName,
          timestamp: now,
          comment: reason.trim(),
        },
      ],
      lastActionAt: now,
      updatedAt: now,
    };

    tx.setClaim(updated);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'CLAIM_REJECTED',
      entityType: 'CLAIM',
      entityId: claim.id,
      before: { status: claim.status },
      after: { status: 'REJECTED' },
      comment: reason.trim(),
    });

    if (employee) {
      tx.addNotification({
        userId: employee.id,
        title: `Claim ${claim.claimNo} rejected`,
        message: `${actor.fullName} rejected your claim. Reason: "${reason.trim()}"`,
        emailPreviewNote: `Email would be sent to ${employee.email}`,
        entityType: 'CLAIM',
        entityId: claim.id,
      });
    }

    return updated;
  });
}

export async function withdrawClaimServer(
  repo: ClaimsRepository,
  claimId: string,
  employee: User,
  reason?: string,
): Promise<Claim> {
  return repo.runTransaction(async (tx) => {
    const claim = await tx.getClaim(claimId);
    if (!claim) throw new HttpError(404, 'Claim not found.');
    if (!canWithdrawClaim(employee, claim)) {
      throw new HttpError(
        403,
        'This claim cannot be withdrawn because it has already received an approval.',
      );
    }

    const now = new Date().toISOString();
    const updated: Claim = {
      ...claim,
      status: 'WITHDRAWN',
      approvalHistory: [
        ...claim.approvalHistory,
        {
          id: makeServerUid('ah'),
          stepRole: 'EMPLOYEE',
          action: 'WITHDRAWN',
          userId: employee.id,
          userName: employee.fullName,
          timestamp: now,
          comment: reason?.trim() || 'Withdrawn by employee prior to first approval.',
        },
      ],
      lastActionAt: now,
      updatedAt: now,
    };

    tx.setClaim(updated);
    tx.appendAuditLog({
      userId: employee.id,
      userName: employee.fullName,
      action: 'CLAIM_WITHDRAWN',
      entityType: 'CLAIM',
      entityId: claim.id,
      before: { status: claim.status },
      after: { status: 'WITHDRAWN' },
      comment: reason?.trim() || 'Withdrawn by employee.',
    });

    return updated;
  });
}

export async function updateClaimLineGLServer(
  repo: ClaimsRepository,
  claimId: string,
  lineId: string,
  newGlAccountId: string,
  actor: User,
): Promise<Claim> {
  return repo.runTransaction(async (tx) => {
    const claim = await tx.getClaim(claimId);
    if (!claim) throw new HttpError(404, 'Claim not found.');
    if (!canEditGLCoding(actor, claim)) {
      throw new HttpError(
        403,
        'You are not authorized to edit GL coding on this claim at its current stage.',
      );
    }

    const gls = await tx.getGLAccounts();
    const targetLine = claim.lines.find((l) => l.id === lineId);
    if (!targetLine) throw new HttpError(404, 'Line not found.');

    const oldGl = gls.find((g) => g.id === targetLine.glAccountId);
    const newGl = gls.find((g) => g.id === newGlAccountId);
    if (!newGl) {
      throw new HttpError(400, 'Selected GL account does not exist.');
    }
    if (!newGl.active) {
      throw new HttpError(400, `GL account ${newGl.code} (${newGl.name}) is inactive.`);
    }
    if (newGl.companyId !== claim.companyId) {
      throw new HttpError(
        400,
        `GL account ${newGl.code} belongs to a different company than ${claim.claimNo}.`,
      );
    }

    const now = new Date().toISOString();
    const updated: Claim = {
      ...claim,
      lines: claim.lines.map((l) =>
        l.id === lineId ? { ...l, glAccountId: newGlAccountId } : l,
      ),
      updatedAt: now,
    };

    tx.setClaim(updated);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'GL_ACCOUNT_CHANGED',
      entityType: 'CLAIM',
      entityId: claim.id,
      before: {
        lineId,
        merchant: targetLine.merchant,
        glAccount: oldGl ? `${oldGl.code} ${oldGl.name}` : targetLine.glAccountId,
      },
      after: {
        lineId,
        merchant: targetLine.merchant,
        glAccount: `${newGl.code} ${newGl.name}`,
      },
      comment: `Recoded GL from ${oldGl?.code || 'N/A'} to ${newGl.code}`,
    });

    return updated;
  });
}

async function issuePVInsideTx(
  tx: RepoTransaction,
  params: {
    claimIds: string[];
    paidDate: string;
    paymentMethod: PaymentMethod;
    paymentReference: string;
    payingBankAccount: string;
    actor: User;
    replacesPvId?: string;
  },
): Promise<PaymentVoucher> {
  const { claimIds, paidDate, paymentMethod, paymentReference, payingBankAccount, actor, replacesPvId } =
    params;

  if (!canRecordPayment(actor)) {
    throw new HttpError(
      403,
      'Only CFO Office staff can record payments and issue Payment Vouchers.',
    );
  }
  if (!paymentReference?.trim()) {
    throw new HttpError(400, 'Payment reference is required.');
  }

  const allClaims = await tx.getAllClaims();
  const selected = allClaims.filter((c) => claimIds.includes(c.id));
  if (selected.length === 0) throw new HttpError(400, 'Select at least one approved claim.');

  const employeeId = selected[0].employeeId;
  const companyId = selected[0].companyId;
  const departmentId = selected[0].departmentId;

  if (selected.some((c) => c.employeeId !== employeeId || c.companyId !== companyId)) {
    throw new HttpError(
      400,
      'All claims on one Payment Voucher must belong to the same employee and company.',
    );
  }

  if (employeeId === actor.id) {
    throw new HttpError(403, 'You cannot record payment for your own claim.');
  }

  if (!replacesPvId) {
    const nonApproved = selected.find((c) => c.status !== 'APPROVED');
    if (nonApproved) {
      throw new HttpError(
        400,
        `Only APPROVED claims can be paid. ${nonApproved.claimNo} is ${nonApproved.status}.`,
      );
    }
  }

  const [company, employee] = await Promise.all([
    tx.getCompany(companyId),
    tx.getUser(employeeId),
  ]);
  if (!company || !employee) throw new HttpError(404, 'Company or employee not found.');

  const year = Number(paidDate.slice(0, 4)) || new Date().getFullYear();
  const seq = await tx.allocateSequence(`${company.pvPrefix.toUpperCase()}-PV-${year}`);
  const pvNo = `${company.pvPrefix.toUpperCase()}-PV-${year}-${String(seq).padStart(4, '0')}`;

  const totalAmount = Number(
    selected
      .reduce((sum, c) => sum + (c.approvedTotal ?? computeApprovedTotal(c.lines)), 0)
      .toFixed(2),
  );
  const totalSst = Number(selected.reduce((sum, c) => sum + c.totalSst, 0).toFixed(2));
  const now = new Date().toISOString();

  const firstClaim = selected[0];
  const compHeadStep = firstClaim.routeSnapshot.find(
    (s) => s.role === 'COMPANY_HEAD' && s.state === 'APPROVED',
  );
  const hodStep = firstClaim.routeSnapshot.find(
    (s) => s.role === 'HOD' && s.state === 'APPROVED',
  );
  const cfoStep = firstClaim.routeSnapshot.find(
    (s) => s.role === 'GROUP_CFO' && s.state === 'APPROVED',
  );
  const checker = compHeadStep || hodStep;

  const pv: PaymentVoucher = {
    id: makeServerUid('pv'),
    pvNo,
    companyId,
    employeeId,
    departmentId,
    claimIds: selected.map((c) => c.id),
    claimNos: selected.map((c) => c.claimNo),
    pvDate: todayISO(),
    paidDate,
    paymentMethod,
    paymentReference: paymentReference.trim(),
    payingBankAccount,
    totalAmount,
    totalSst,
    amountInWords: ringgitToWords(totalAmount),
    status: 'ISSUED',
    replacesPvId,
    preparedBy: {
      userId: actor.id,
      name: actor.fullName,
      timestamp: now,
    },
    checkedBy: checker
      ? {
          userId: checker.actedByUserId || '',
          name: checker.actedByName || checker.assignedLabel,
          timestamp: checker.actedAt || now,
          roleLabel: checker.role === 'COMPANY_HEAD' ? 'Company Head' : 'Head of Department',
        }
      : {
          userId: actor.id,
          name: actor.fullName,
          timestamp: now,
          roleLabel: 'CFO Office (Self-approval skipped)',
        },
    approvedBy: cfoStep
      ? {
          userId: cfoStep.actedByUserId || '',
          name: cfoStep.actedByName || cfoStep.assignedLabel,
          timestamp: cfoStep.actedAt || now,
        }
      : {
          userId: actor.id,
          name: actor.fullName,
          timestamp: now,
        },
    receivedBy: {
      userId: employee.id,
      name: employee.fullName,
      staffNo: employee.icOrStaffNo,
      timestamp: now,
    },
    payeeBankSnapshot: {
      bankName: employee.bankName,
      accountHolder: employee.bankAccountHolder,
      accountNo: employee.bankAccountNo,
    },
    createdAt: now,
  };

  tx.setPaymentVoucher(pv);

  for (const c of selected) {
    const paidClaim: Claim = {
      ...c,
      status: 'PAID',
      pvId: pv.id,
      approvalHistory: [
        ...c.approvalHistory,
        {
          id: makeServerUid('ah'),
          stepRole: 'CFO_OFFICE',
          action: 'PAID',
          userId: actor.id,
          userName: actor.fullName,
          timestamp: now,
          comment: `Paid (${paymentReference.trim()}) — PV ${pv.pvNo} issued.`,
        },
      ],
      lastActionAt: now,
      updatedAt: now,
    };
    tx.setClaim(paidClaim);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'PAYMENT_RECORDED_AND_PV_ISSUED',
      entityType: 'CLAIM',
      entityId: c.id,
      before: { status: c.status, pvId: c.pvId || null },
      after: { status: 'PAID', pvNo: pv.pvNo, paidDate, paymentMethod, paymentReference },
      comment: replacesPvId
        ? `Issued replacement Payment Voucher ${pv.pvNo}.`
        : `Recorded payment and issued Payment Voucher ${pv.pvNo}.`,
    });
  }

  tx.appendAuditLog({
    userId: actor.id,
    userName: actor.fullName,
    action: 'PV_ISSUED',
    entityType: 'PV',
    entityId: pv.id,
    after: {
      pvNo: pv.pvNo,
      claimNos: pv.claimNos,
      totalAmount: pv.totalAmount,
      amountInWords: pv.amountInWords,
    },
    comment: `Payment Voucher ${pv.pvNo} generated for ${employee.fullName}.`,
  });

  tx.addNotification({
    userId: employee.id,
    title: `Payment Voucher ${pv.pvNo} issued`,
    message: `Payment of ${formatRM(pv.totalAmount)} for ${pv.claimNos.join(', ')} has been recorded. You can now view and download your Payment Voucher.`,
    emailPreviewNote: `Email would be sent to ${employee.email}`,
    entityType: 'PV',
    entityId: pv.id,
  });

  return pv;
}

export async function recordPaymentAndIssuePVServer(
  repo: ClaimsRepository,
  params: {
    claimIds: string[];
    paidDate: string;
    paymentMethod: PaymentMethod;
    paymentReference: string;
    payingBankAccount: string;
    actor: User;
    replacesPvId?: string;
  },
): Promise<PaymentVoucher> {
  return repo.runTransaction((tx) => issuePVInsideTx(tx, params));
}

export async function cancelPVAndOptionallyReplaceServer(
  repo: ClaimsRepository,
  params: {
    pvId: string;
    reason: string;
    issueReplacement: boolean;
    paidDate?: string;
    paymentMethod?: PaymentMethod;
    paymentReference?: string;
    payingBankAccount?: string;
    actor: User;
  },
): Promise<{ cancelledPv: PaymentVoucher; replacementPv?: PaymentVoucher }> {
  const { pvId, reason, issueReplacement, actor } = params;
  if (!canRecordPayment(actor)) {
    throw new HttpError(
      403,
      'Only CFO Office staff can cancel or replace Payment Vouchers.',
    );
  }
  if (!reason?.trim()) {
    throw new HttpError(400, 'Cancellation reason is required.');
  }

  return repo.runTransaction(async (tx) => {
    const existing = await tx.getPaymentVoucher(pvId);
    if (!existing) throw new HttpError(404, 'Payment Voucher not found.');
    if (existing.status === 'CANCELLED') throw new HttpError(400, 'PV is already cancelled.');

    const now = new Date().toISOString();
    let cancelledPv: PaymentVoucher = {
      ...existing,
      status: 'CANCELLED',
      cancelReason: reason.trim(),
      cancelledAt: now,
      cancelledByUserId: actor.id,
    };

    tx.setPaymentVoucher(cancelledPv);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'PV_CANCELLED',
      entityType: 'PV',
      entityId: existing.id,
      before: { status: 'ISSUED', pvNo: existing.pvNo },
      after: { status: 'CANCELLED', reason: reason.trim() },
      comment: `Cancelled ${existing.pvNo}: ${reason.trim()}`,
    });

    for (const claimId of existing.claimIds) {
      tx.appendAuditLog({
        userId: actor.id,
        userName: actor.fullName,
        action: 'PV_CANCELLED',
        entityType: 'CLAIM',
        entityId: claimId,
        before: { pvNo: existing.pvNo },
        after: { pvNo: existing.pvNo, status: 'CANCELLED' },
        comment: `PV ${existing.pvNo} cancelled: ${reason.trim()}`,
      });
    }

    let replacementPv: PaymentVoucher | undefined;
    if (issueReplacement) {
      replacementPv = await issuePVInsideTx(tx, {
        claimIds: existing.claimIds,
        paidDate: params.paidDate || existing.paidDate,
        paymentMethod: params.paymentMethod || existing.paymentMethod,
        paymentReference: params.paymentReference || existing.paymentReference,
        payingBankAccount: params.payingBankAccount || existing.payingBankAccount,
        actor,
        replacesPvId: existing.id,
      });
      cancelledPv = { ...cancelledPv, replacedByPvId: replacementPv.id };
      tx.setPaymentVoucher(cancelledPv);
    } else {
      for (const claimId of existing.claimIds) {
        const c = await tx.getClaim(claimId);
        if (c) {
          tx.setClaim({ ...c, status: 'APPROVED', pvId: null, updatedAt: now });
        }
      }
    }

    return { cancelledPv, replacementPv };
  });
}

export async function updateOwnBankDetailsServer(
  repo: ClaimsRepository,
  actor: User,
  payload: { bankName: string; bankAccountHolder: string; bankAccountNo: string },
): Promise<User> {
  const bankName = payload.bankName?.trim() || '';
  const bankAccountHolder = payload.bankAccountHolder?.trim() || '';
  const bankAccountNo = payload.bankAccountNo?.trim() || '';

  if (!bankName || !bankAccountHolder || !bankAccountNo) {
    throw new HttpError(400, 'Please fill in all bank account fields.');
  }

  return repo.runTransaction(async (tx) => {
    const current = await tx.getUser(actor.id);
    if (!current) throw new HttpError(404, 'User not found.');

    const unchanged =
      bankName === current.bankName &&
      bankAccountHolder === current.bankAccountHolder &&
      bankAccountNo === current.bankAccountNo;
    if (unchanged) {
      throw new HttpError(400, 'No changes detected from your current verified bank details.');
    }

    const now = new Date().toISOString();
    const updatedUser: User = {
      ...current,
      bankDetailsStatus: 'PENDING_VERIFICATION',
      pendingBankDetails: {
        bankName,
        bankAccountHolder,
        bankAccountNo,
        requestedAt: now,
      },
    };
    tx.setUser(updatedUser);

    tx.appendAuditLog({
      userId: current.id,
      userName: current.fullName,
      action: 'BANK_DETAILS_UPDATED',
      entityType: 'BANK_DETAILS',
      entityId: current.id,
      before: {
        bankName: current.bankName,
        bankAccountHolder: current.bankAccountHolder,
        bankAccountNo: maskBankAccount(current.bankAccountNo),
      },
      after: {
        bankName,
        bankAccountHolder,
        bankAccountNo: maskBankAccount(bankAccountNo),
        bankDetailsStatus: 'PENDING_VERIFICATION',
      },
      comment: 'Employee requested bank detail update — pending CFO Office verification.',
    });

    const allUsers = await tx.getAllUsers();
    const cfoStaff = allUsers.filter(
      (u) => u.status === 'ACTIVE' && u.roles.includes('CFO_OFFICE'),
    );
    for (const s of cfoStaff) {
      tx.addNotification({
        userId: s.id,
        title: `Bank detail change request — ${current.fullName}`,
        message: `${current.fullName} updated their bank account to ${bankName} (${maskBankAccount(bankAccountNo)}). Please verify in CFO Office.`,
        emailPreviewNote: `Email would be sent to ${s.email}`,
        entityType: 'USER',
        entityId: current.id,
      });
    }

    return updatedUser;
  });
}

export async function verifyBankDetailsServer(
  repo: ClaimsRepository,
  actor: User,
  targetUserId: string,
  approve: boolean,
): Promise<User> {
  if (!canVerifyBankDetails(actor)) {
    throw new HttpError(403, 'Only CFO Office staff can verify bank detail updates.');
  }

  return repo.runTransaction(async (tx) => {
    const targetUser = await tx.getUser(targetUserId);
    if (!targetUser) throw new HttpError(404, 'Target user not found.');
    if (!targetUser.pendingBankDetails) {
      throw new HttpError(400, 'No pending bank detail change found for this user.');
    }

    const oldBank = {
      bankName: targetUser.bankName,
      bankAccountHolder: targetUser.bankAccountHolder,
      bankAccountNo: maskBankAccount(targetUser.bankAccountNo),
    };

    const nextUser: User = approve
      ? {
          ...targetUser,
          bankName: targetUser.pendingBankDetails.bankName,
          bankAccountHolder: targetUser.pendingBankDetails.bankAccountHolder,
          bankAccountNo: targetUser.pendingBankDetails.bankAccountNo,
          bankDetailsStatus: 'VERIFIED',
          pendingBankDetails: null,
        }
      : {
          ...targetUser,
          bankDetailsStatus: 'VERIFIED',
          pendingBankDetails: null,
        };

    tx.setUser(nextUser);

    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: approve ? 'BANK_DETAILS_VERIFIED' : 'BANK_DETAILS_REJECTED',
      entityType: 'BANK_DETAILS',
      entityId: targetUser.id,
      before: oldBank,
      after: approve
        ? {
            bankName: nextUser.bankName,
            bankAccountHolder: nextUser.bankAccountHolder,
            bankAccountNo: maskBankAccount(nextUser.bankAccountNo),
          }
        : { keptOriginal: true },
      comment: approve
        ? 'CFO Office verified new bank details.'
        : 'CFO Office rejected requested bank detail change.',
    });

    tx.addNotification({
      userId: targetUser.id,
      title: approve ? 'Bank details verified' : 'Bank detail change declined',
      message: approve
        ? `CFO Office verified your updated bank account (${nextUser.bankName} ${maskBankAccount(nextUser.bankAccountNo)}).`
        : 'CFO Office declined your bank detail change request. Please contact finance.',
      emailPreviewNote: `Email would be sent to ${targetUser.email}`,
      entityType: 'USER',
      entityId: targetUser.id,
    });

    return nextUser;
  });
}

export async function getUserByIdForActorServer(
  repo: ClaimsRepository,
  actor: User,
  targetUserId: string,
): Promise<User> {
  const target = await repo.getUserById(targetUserId);
  if (!target) {
    throw new HttpError(404, 'User not found.');
  }
  if (canManageUsers(actor) || target.id === actor.id) {
    return maskUserPiiForViewer(target, actor);
  }
  if (canViewTeam(actor)) {
    const departments = await repo.getAllDepartments();
    if (isInUserTeam(actor, target, departments)) {
      return maskUserPiiForViewer(target, actor);
    }
  }
  throw new HttpError(404, 'User not found.');
}

export async function getUserAuditHistoryServer(
  repo: ClaimsRepository,
  actor: User,
  targetUserId: string,
): Promise<AuditLogEntry[]> {
  if (!canManageUsers(actor)) {
    throw new HttpError(403, 'Admin or Group CFO access is required.');
  }
  const allLogs = await repo.getAllAuditLogs();
  return allLogs
    .filter((l) => l.entityType === 'USER' && l.entityId === targetUserId)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

const VALID_ROLES: readonly Role[] = [
  'EMPLOYEE',
  'HOD',
  'COMPANY_HEAD',
  'CFO_OFFICE',
  'GROUP_CFO',
  'ADMIN',
];

function normalizeValidatedRoles(input: unknown, fallback: Role[]): Role[] {
  if (!Array.isArray(input) || input.length === 0) {
    return fallback;
  }
  const unique = Array.from(new Set(input.map((r) => String(r))));
  for (const r of unique) {
    if (!VALID_ROLES.includes(r as Role)) {
      throw new HttpError(400, `Invalid role: ${r}`);
    }
  }
  return unique as Role[];
}

export async function adminApproveOrRejectSignupServer(
  repo: ClaimsRepository,
  authAdmin: AuthAdminService,
  actor: User,
  targetUserId: string,
  approve: boolean,
  overrides?: {
    companyId?: string;
    departmentId?: string;
    roles?: Role[];
    assignAsDeptHod?: boolean;
  },
): Promise<{ user: User; warning?: string }> {
  if (!canManageUsers(actor)) {
    throw new HttpError(403, 'Admin or Group CFO access is required.');
  }

  const nextUser = await repo.runTransaction(async (tx) => {
    const u = await tx.getUser(targetUserId);
    if (!u) throw new HttpError(404, 'User not found.');

    const nextCompanyId = overrides?.companyId?.trim() || u.companyId;
    const nextDepartmentId = overrides?.departmentId?.trim() || u.departmentId;
    const nextRoles =
      overrides?.roles !== undefined
        ? normalizeValidatedRoles(overrides.roles, u.roles)
        : u.roles;

    const hadAdmin = u.roles.includes('ADMIN');
    const willHaveAdmin = nextRoles.includes('ADMIN');
    if (hadAdmin !== willHaveAdmin && !hasRole(actor, 'ADMIN')) {
      throw new HttpError(403, 'Only an Admin can assign or remove the Admin role.');
    }

    if (approve && !nextDepartmentId) {
      throw new HttpError(400, 'Please choose a department before approving.');
    }
    const dept = nextDepartmentId ? await tx.getDepartment(nextDepartmentId) : null;
    if (approve || overrides?.companyId || overrides?.departmentId) {
      if (nextDepartmentId && (!dept || dept.companyId !== nextCompanyId)) {
        throw new HttpError(400, 'Selected department does not belong to the selected company.');
      }
    }

    const nextStatus = approve ? 'ACTIVE' : 'REJECTED';
    const updated: User = {
      ...u,
      companyId: nextCompanyId,
      departmentId: nextDepartmentId,
      roles: nextRoles,
      status: nextStatus,
    };
    tx.setUser(updated);

    if (approve && nextRoles.includes('HOD') && dept) {
      if (overrides?.assignAsDeptHod === undefined || overrides.assignAsDeptHod) {
        tx.setDepartment({ ...dept, hodUserId: updated.id });
      }
    }

    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: approve ? 'SIGNUP_APPROVED' : 'SIGNUP_REJECTED',
      entityType: 'USER',
      entityId: u.id,
      before: {
        status: u.status,
        companyId: u.companyId,
        departmentId: u.departmentId,
        roles: u.roles,
      },
      after: {
        status: nextStatus,
        companyId: updated.companyId,
        departmentId: updated.departmentId,
        roles: updated.roles,
      },
      comment: approve
        ? `Approved staff sign-up for ${u.fullName}.`
        : `Rejected sign-up for ${u.fullName}.`,
    });

    if (approve) {
      tx.addNotification({
        userId: u.id,
        title: 'Your TJ Wang Claims account has been approved',
        message: 'You can now sign in and submit out-of-pocket expense claims.',
        emailPreviewNote: `Email would be sent to ${u.email}`,
        entityType: 'USER',
        entityId: u.id,
      });
    }

    return updated;
  });

  const warning = await safeSetUserDisabled(authAdmin, nextUser.id, !approve);
  return warning ? { user: nextUser, warning } : { user: nextUser };
}

export async function adminUpdateUserServer(
  repo: ClaimsRepository,
  authAdmin: AuthAdminService,
  actor: User,
  targetUserId: string,
  payload: {
    companyId: string;
    departmentId: string;
    roles: Role[];
    status: User['status'];
    assignAsDeptHod?: boolean;
  },
): Promise<{ user: User; warning?: string }> {
  if (!canManageUsers(actor)) {
    throw new HttpError(403, 'Admin or Group CFO access is required.');
  }

  const validStatuses: User['status'][] = [
    'PENDING_APPROVAL',
    'ACTIVE',
    'DEACTIVATED',
    'REJECTED',
  ];
  if (!validStatuses.includes(payload.status)) {
    throw new HttpError(400, 'Invalid account status.');
  }

  const result = await repo.runTransaction(async (tx) => {
    const allUsers = await tx.getAllUsers();
    const prevUser = allUsers.find((u) => u.id === targetUserId) || (await tx.getUser(targetUserId));
    if (!prevUser) throw new HttpError(404, 'User not found.');

    const roles = normalizeValidatedRoles(payload.roles, ['EMPLOYEE']);

    // Self-protection: actor cannot change their own status or remove their own ADMIN / GROUP_CFO role
    if (actor.id === prevUser.id) {
      const removedAdmin = prevUser.roles.includes('ADMIN') && !roles.includes('ADMIN');
      const removedGroupCfo = prevUser.roles.includes('GROUP_CFO') && !roles.includes('GROUP_CFO');
      if (payload.status !== prevUser.status || removedAdmin || removedGroupCfo) {
        throw new HttpError(403, 'You cannot change your own access.');
      }
    }

    // Privilege escalation guard: only an ADMIN can add or remove the ADMIN role
    const hadAdmin = prevUser.roles.includes('ADMIN');
    const willHaveAdmin = roles.includes('ADMIN');
    if (hadAdmin !== willHaveAdmin && !hasRole(actor, 'ADMIN')) {
      throw new HttpError(403, 'Only an Admin can assign or remove the Admin role.');
    }

    // Last active role guard: the last active ADMIN and the last active GROUP_CFO
    // cannot be deactivated or lose that role
    if (prevUser.status === 'ACTIVE') {
      if (prevUser.roles.includes('ADMIN') && (payload.status !== 'ACTIVE' || !roles.includes('ADMIN'))) {
        const otherActiveAdmins = allUsers.filter(
          (u) => u.id !== prevUser.id && u.status === 'ACTIVE' && u.roles.includes('ADMIN'),
        );
        if (otherActiveAdmins.length === 0) {
          throw new HttpError(409, 'Cannot remove or deactivate the last active Admin.');
        }
      }
      if (
        prevUser.roles.includes('GROUP_CFO') &&
        (payload.status !== 'ACTIVE' || !roles.includes('GROUP_CFO'))
      ) {
        const otherActiveGroupCfo = allUsers.filter(
          (u) => u.id !== prevUser.id && u.status === 'ACTIVE' && u.roles.includes('GROUP_CFO'),
        );
        if (otherActiveGroupCfo.length === 0) {
          throw new HttpError(409, 'Cannot remove or deactivate the last active Group CFO.');
        }
      }
    }

    const dept = await tx.getDepartment(payload.departmentId);
    if (!dept || dept.companyId !== payload.companyId) {
      throw new HttpError(400, 'Selected department does not belong to the selected company.');
    }

    const updated: User = {
      ...prevUser,
      companyId: payload.companyId,
      departmentId: payload.departmentId,
      roles,
      status: payload.status,
    };

    tx.setUser(updated);

    if (payload.assignAsDeptHod && roles.includes('HOD')) {
      tx.setDepartment({ ...dept, hodUserId: updated.id });
    } else if (!payload.assignAsDeptHod && dept.hodUserId === updated.id) {
      tx.setDepartment({ ...dept, hodUserId: null });
    }

    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'USER_UPDATED',
      entityType: 'USER',
      entityId: updated.id,
      before: {
        companyId: prevUser.companyId,
        departmentId: prevUser.departmentId,
        roles: prevUser.roles,
        status: prevUser.status,
      },
      after: {
        companyId: updated.companyId,
        departmentId: updated.departmentId,
        roles: updated.roles,
        status: updated.status,
        assignedAsDeptHOD: Boolean(payload.assignAsDeptHod),
      },
      comment: `Updated user assignment & roles for ${updated.fullName}.`,
    });

    return updated;
  });

  const warning = await safeSetUserDisabled(
    authAdmin,
    result.id,
    result.status === 'DEACTIVATED' || result.status === 'REJECTED',
  );
  return warning ? { user: result, warning } : { user: result };
}

export async function createUserServer(
  repo: ClaimsRepository,
  authAdmin: AuthAdminService,
  actor: User,
  payload: {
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
  },
): Promise<{ user: User; warning?: string }> {
  if (!canManageUsers(actor)) {
    throw new HttpError(403, 'Admin or Group CFO access is required.');
  }

  const email = (payload.email || '').trim().toLowerCase();
  const fullName = (payload.fullName || '').trim();
  if (!email || !fullName) {
    throw new HttpError(400, 'Email and full name are required.');
  }

  const roles = normalizeValidatedRoles(payload.roles, ['EMPLOYEE']);

  if (roles.includes('ADMIN') && !hasRole(actor, 'ADMIN')) {
    throw new HttpError(403, 'Only an Admin can assign the Admin role.');
  }

  let icOrStaffNo = '';
  if (payload.icOrStaffNo?.trim()) {
    try {
      icOrStaffNo = normalizeAndValidateIcNumber(payload.icOrStaffNo);
    } catch {
      throw new HttpError(400, 'IC number must be 12 digits (XXXXXX-XX-XXXX).');
    }
  }

  const allUsers = await repo.getAllUsers();
  if (allUsers.some((u) => u.email.toLowerCase() === email)) {
    throw new HttpError(409, 'An account with this email already exists.');
  }
  if (
    icOrStaffNo &&
    allUsers.some(
      (u) =>
        u.status !== 'REJECTED' &&
        u.icOrStaffNo === icOrStaffNo,
    )
  ) {
    throw new HttpError(409, 'An account with this IC No. already exists.');
  }

  await repo.runTransaction(async (tx) => {
    const dept = await tx.getDepartment(payload.departmentId);
    if (!dept || dept.companyId !== payload.companyId) {
      throw new HttpError(400, 'Selected department does not belong to the selected company.');
    }
  });

  let uid = '';
  let createdNewAuth = false;
  try {
    const authRes = await authAdmin.createUser({ email, displayName: fullName });
    uid = authRes.uid;
    createdNewAuth = true;
  } catch (err: any) {
    const code = err?.code || err?.status || 'unknown';
    const message = err?.message || String(err);
    console.error('[auth-admin] could not create Firebase login', { email, code, message });

    const isEmailAlreadyExists =
      code === 'auth/email-already-exists' ||
      message.includes('auth/email-already-exists') ||
      message.includes('already exists') ||
      message.includes('EMAIL_EXISTS');

    if (isEmailAlreadyExists && authAdmin.getUserByEmail) {
      try {
        const existingAuth = await authAdmin.getUserByEmail(email);
        uid = existingAuth.uid;
        const recordExists = allUsers.some((u) => u.id === uid) || (await repo.getUserById(uid));
        if (recordExists) {
          throw new HttpError(409, 'An account with this email already exists.');
        }
      } catch (lookupErr: any) {
        if (lookupErr instanceof HttpError) throw lookupErr;
        throw new HttpError(
          503,
          "Could not create the login for this user. Check that the server's service account has Firebase Authentication Admin and Service Usage Consumer in the tjw-expense-claim project, and that the Identity Toolkit API is enabled. Nothing was saved.",
        );
      }
    } else {
      throw new HttpError(
        503,
        "Could not create the login for this user. Check that the server's service account has Firebase Authentication Admin and Service Usage Consumer in the tjw-expense-claim project, and that the Identity Toolkit API is enabled. Nothing was saved.",
      );
    }
  }

  const now = new Date().toISOString();
  const newUser: User = {
    id: uid,
    email,
    fullName,
    icOrStaffNo,
    mobile: payload.mobile?.trim() || '',
    companyId: payload.companyId,
    departmentId: payload.departmentId,
    roles,
    status: 'ACTIVE',
    emailVerified: true,
    bankName: payload.bankName?.trim() || '',
    bankAccountHolder: payload.bankAccountHolder?.trim() || fullName,
    bankAccountNo: payload.bankAccountNo?.trim() || '',
    bankDetailsStatus: payload.bankName?.trim() ? 'PENDING_VERIFICATION' : 'VERIFIED',
    pendingBankDetails: null,
    createdAt: now,
  };

  try {
    await repo.runTransaction(async (tx) => {
      tx.setUser(newUser);
      tx.appendAuditLog({
        userId: actor.id,
        userName: actor.fullName,
        action: 'USER_CREATED',
        entityType: 'USER',
        entityId: newUser.id,
        before: null,
        after: {
          email: newUser.email,
          fullName: newUser.fullName,
          companyId: newUser.companyId,
          departmentId: newUser.departmentId,
          roles: newUser.roles,
          status: newUser.status,
        },
        comment: `Created new user account for ${newUser.fullName} (${newUser.email}).`,
      });
      tx.addNotification({
        userId: newUser.id,
        title: 'Account Created',
        message: 'Your portal account has been created by an administrator.',
        emailPreviewNote: `Email would be sent to ${newUser.email}`,
        entityId: newUser.id,
      });
    });
  } catch (err) {
    if (createdNewAuth) {
      await authAdmin.deleteUser(uid).catch(() => {});
    }
    throw err;
  }

  return { user: newUser };
}

export async function getRemovalPreviewServer(
  repo: ClaimsRepository,
  actor: User,
  targetUserId: string,
): Promise<{ hasHistory: boolean; claimCount: number; pvCount: number }> {
  if (!canManageUsers(actor)) {
    throw new HttpError(403, 'Admin or Group CFO access is required.');
  }
  const [allClaims, allPVs, allLogs] = await Promise.all([
    repo.getAllClaims(),
    repo.getAllPaymentVouchers(),
    repo.getAllAuditLogs(),
  ]);

  const claimCount = allClaims.filter(
    (c) =>
      c.employeeId === targetUserId ||
      c.routeSnapshot.some((s) => s.assignedUserId === targetUserId || s.actedByUserId === targetUserId) ||
      c.approvalHistory.some((h) => h.userId === targetUserId),
  ).length;

  const pvCount = allPVs.filter((pv) => pv.employeeId === targetUserId).length;
  const logCount = allLogs.filter((l) => l.userId === targetUserId).length;

  return {
    hasHistory: claimCount > 0 || pvCount > 0 || logCount > 0,
    claimCount,
    pvCount,
  };
}

export async function deleteUserServer(
  repo: ClaimsRepository,
  authAdmin: AuthAdminService,
  actor: User,
  targetUserId: string,
): Promise<{ success: boolean; mode: 'hard' | 'soft'; warning?: string }> {
  if (!canManageUsers(actor)) {
    throw new HttpError(403, 'Admin or Group CFO access is required.');
  }

  if (actor.id === targetUserId) {
    throw new HttpError(403, 'You cannot remove your own account.');
  }

  const targetUser = await repo.getUserById(targetUserId);
  if (!targetUser) {
    throw new HttpError(404, 'User not found.');
  }

  if (targetUser.roles.includes('ADMIN') && !hasRole(actor, 'ADMIN')) {
    throw new HttpError(403, 'Group CFO cannot remove an Admin account.');
  }

  if (targetUser.status === 'ACTIVE') {
    const allUsers = await repo.getAllUsers();
    if (targetUser.roles.includes('ADMIN')) {
      const otherActiveAdmins = allUsers.filter(
        (u) => u.id !== targetUser.id && u.status === 'ACTIVE' && u.roles.includes('ADMIN'),
      );
      if (otherActiveAdmins.length === 0) {
        throw new HttpError(409, 'Cannot remove the last remaining active Admin.');
      }
    }
    if (targetUser.roles.includes('GROUP_CFO')) {
      const otherActiveGroupCfos = allUsers.filter(
        (u) => u.id !== targetUser.id && u.status === 'ACTIVE' && u.roles.includes('GROUP_CFO'),
      );
      if (otherActiveGroupCfos.length === 0) {
        throw new HttpError(409, 'Cannot remove the last remaining active Group CFO.');
      }
    }
  }

  const preview = await getRemovalPreviewServer(repo, actor, targetUserId);

  if (!preview.hasHistory) {
    await authAdmin.deleteUser(targetUserId);
    await repo.runTransaction(async (tx) => {
      tx.appendAuditLog({
        userId: actor.id,
        userName: actor.fullName,
        action: 'USER_DELETED',
        entityType: 'USER',
        entityId: targetUserId,
        before: { fullName: targetUser.fullName, email: targetUser.email },
        after: null,
        comment: `Permanently deleted user account for ${targetUser.fullName}.`,
      });
    });
    return { success: true, mode: 'hard' };
  } else {
    await repo.runTransaction(async (tx) => {
      const u = await tx.getUser(targetUserId);
      if (u) {
        tx.setUser({
          ...u,
          status: 'REMOVED',
          removedAt: new Date().toISOString(),
          removedByUserId: actor.id,
        });
        tx.appendAuditLog({
          userId: actor.id,
          userName: actor.fullName,
          action: 'USER_REMOVED',
          entityType: 'USER',
          entityId: targetUserId,
          before: { status: u.status },
          after: { status: 'REMOVED' },
          comment: `Soft-removed user account for ${u.fullName} (retained due to history).`,
        });
      }
    });
    const warning = await safeSetUserDisabled(authAdmin, targetUserId, true);
    return warning ? { success: true, mode: 'soft', warning } : { success: true, mode: 'soft' };
  }
}

export async function restoreUserServer(
  repo: ClaimsRepository,
  authAdmin: AuthAdminService,
  actor: User,
  targetUserId: string,
): Promise<{ user: User; warning?: string }> {
  if (!canManageUsers(actor)) {
    throw new HttpError(403, 'Admin or Group CFO access is required.');
  }

  const updated = await repo.runTransaction(async (tx) => {
    const user = await tx.getUser(targetUserId);
    if (!user) throw new HttpError(404, 'User not found.');

    const restored: User = {
      ...user,
      status: 'ACTIVE',
      removedAt: undefined,
      removedByUserId: undefined,
    };

    tx.setUser(restored);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'USER_RESTORED',
      entityType: 'USER',
      entityId: restored.id,
      before: { status: user.status },
      after: { status: 'ACTIVE' },
      comment: `Restored user account for ${restored.fullName}.`,
    });

    return restored;
  });

  const warning = await safeSetUserDisabled(authAdmin, targetUserId, false);
  return warning ? { user: updated, warning } : { user: updated };
}

export async function resendSetupEmailServer(
  repo: ClaimsRepository,
  actor: User,
  targetUserId: string,
): Promise<{ ok: boolean }> {
  if (!canManageUsers(actor)) {
    throw new HttpError(403, 'Admin or Group CFO access is required.');
  }
  const user = await repo.getUserById(targetUserId);
  if (!user) throw new HttpError(404, 'User not found.');

  await repo.runTransaction(async (tx) => {
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'PASSWORD_RESET_SENT',
      entityType: 'USER',
      entityId: user.id,
      before: null,
      after: { email: user.email },
      comment: `Resent password set-up / reset email to ${user.email}.`,
    });
  });

  return { ok: true };
}

export async function adminSaveCompanyServer(
  repo: ClaimsRepository,
  actor: User,
  companyId: string,
  payload: Partial<Company>,
): Promise<Company> {
  if (!canAccessAdmin(actor)) {
    throw new HttpError(403, 'Administrator access is required.');
  }

  return repo.runTransaction(async (tx) => {
    const prev = await tx.getCompany(companyId);
    if (!prev) throw new HttpError(404, 'Company not found.');

    const cleaned: Company = {
      ...prev,
      name: payload.name?.trim() || prev.name,
      registrationNo: payload.registrationNo?.trim() || prev.registrationNo,
      address: payload.address?.trim() || prev.address,
      phone: payload.phone?.trim() || prev.phone,
      email: payload.email?.trim() || prev.email,
      pvPrefix:
        (payload.pvPrefix ?? prev.pvPrefix)
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 6) || prev.pvPrefix,
      bankAccounts: Array.isArray(payload.bankAccounts)
        ? payload.bankAccounts
        : prev.bankAccounts,
      logo: typeof payload.logo === 'string' ? payload.logo : prev.logo,
    };

    tx.setCompany(cleaned);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'COMPANY_UPDATED',
      entityType: 'COMPANY',
      entityId: cleaned.id,
      before: {
        name: prev.name,
        registrationNo: prev.registrationNo,
        pvPrefix: prev.pvPrefix,
        phone: prev.phone,
        email: prev.email,
      },
      after: {
        name: cleaned.name,
        registrationNo: cleaned.registrationNo,
        pvPrefix: cleaned.pvPrefix,
        phone: cleaned.phone,
        email: cleaned.email,
      },
      comment: `Updated company details for ${cleaned.name}.`,
    });

    return cleaned;
  });
}

export async function adminSetCompanyLogoServer(
  repo: ClaimsRepository,
  actor: User,
  companyId: string,
  logoUrl: string,
  logoStoragePath: string,
): Promise<Company> {
  if (!canAccessAdmin(actor)) {
    throw new HttpError(403, 'Administrator access is required.');
  }

  return repo.runTransaction(async (tx) => {
    const prev = await tx.getCompany(companyId);
    if (!prev) throw new HttpError(404, 'Company not found.');

    const updated: Company = {
      ...prev,
      logo: logoUrl,
      logoStoragePath,
    };
    tx.setCompany(updated);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'COMPANY_LOGO_UPDATED',
      entityType: 'COMPANY',
      entityId: updated.id,
      after: { logo: logoUrl },
      comment: `Updated company logo for ${updated.name}.`,
    });
    return updated;
  });
}

export async function adminSaveSettingsAndCategoriesServer(
  repo: ClaimsRepository,
  actor: User,
  payload: { settings: AppSettings; categories: Category[] },
): Promise<{ settings: AppSettings; categories: Category[] }> {
  if (!canAccessAdmin(actor)) {
    throw new HttpError(403, 'Administrator access is required.');
  }

  return repo.runTransaction(async (tx) => {
    const [prevSettings, prevCategories] = await Promise.all([
      tx.getSettings(),
      tx.getCategories(),
    ]);

    const nextSettings: AppSettings = {
      approvalThreshold: Number(payload.settings.approvalThreshold) || 2000,
      alternateFinalApproverId: payload.settings.alternateFinalApproverId || '',
      reminderDays: Math.max(1, Number(payload.settings.reminderDays) || 3),
      escalationDays: Math.max(1, Number(payload.settings.escalationDays) || 7),
      maxReceiptAgeDays: Math.max(1, Number(payload.settings.maxReceiptAgeDays) || 90),
      mileageRatePerKm: Math.max(0.05, Number(payload.settings.mileageRatePerKm) || 0.6),
      allowedEmailDomains: Array.isArray(payload.settings.allowedEmailDomains)
        ? payload.settings.allowedEmailDomains.map((s) => s.trim().toLowerCase()).filter(Boolean)
        : [],
    };

    const nextCategories = Array.isArray(payload.categories)
      ? payload.categories
      : prevCategories;

    tx.setSettings(nextSettings);
    tx.setCategories(nextCategories);

    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'SETTINGS_UPDATED',
      entityType: 'SETTINGS',
      entityId: 'app',
      before: {
        settings: prevSettings,
        categoryLimits: prevCategories.map((c) => ({ name: c.name, limitRM: c.limitRM })),
      },
      after: {
        settings: nextSettings,
        categoryLimits: nextCategories.map((c) => ({ name: c.name, limitRM: c.limitRM })),
      },
      comment: 'Portal settings updated. Routing threshold applies to newly submitted claims only.',
    });

    return { settings: nextSettings, categories: nextCategories };
  });
}

export async function adminCreateGLAccountServer(
  repo: ClaimsRepository,
  actor: User,
  payload: { companyId: string; code: string; name: string },
): Promise<GLAccount> {
  if (!canManageGL(actor)) {
    throw new HttpError(403, 'Only CFO Office staff can manage GL accounts.');
  }
  const code = payload.code?.trim() || '';
  const name = payload.name?.trim() || '';
  if (!code || !name || !payload.companyId) {
    throw new HttpError(400, 'Company, GL code, and account name are required.');
  }

  return repo.runTransaction(async (tx) => {
    const company = await tx.getCompany(payload.companyId);
    if (!company) throw new HttpError(404, 'Company not found.');

    const acc: GLAccount = {
      id: makeServerUid(`gl-${company.id}`),
      companyId: company.id,
      code,
      name,
      active: true,
    };

    tx.setGLAccount(acc);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'GL_ACCOUNT_CREATED',
      entityType: 'GL_ACCOUNT',
      entityId: acc.id,
      after: acc,
      comment: `Added GL ${acc.code} ${acc.name} for ${company.name}.`,
    });

    return acc;
  });
}

export async function adminToggleGLAccountServer(
  repo: ClaimsRepository,
  actor: User,
  glId: string,
): Promise<GLAccount> {
  if (!canManageGL(actor)) {
    throw new HttpError(403, 'Only CFO Office staff can manage GL accounts.');
  }

  return repo.runTransaction(async (tx) => {
    const all = await tx.getGLAccounts();
    const existing = all.find((g) => g.id === glId);
    if (!existing) throw new HttpError(404, 'GL account not found.');

    const next = { ...existing, active: !existing.active };
    tx.setGLAccount(next);
    tx.appendAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      action: 'GL_ACCOUNT_UPDATED',
      entityType: 'GL_ACCOUNT',
      entityId: existing.id,
      before: { active: existing.active },
      after: { active: next.active },
    });

    return next;
  });
}

export async function adminSaveCategoryGLMappingServer(
  repo: ClaimsRepository,
  actor: User,
  payload: { companyId: string; categoryId: string; glAccountId: string },
) {
  if (!canManageGL(actor)) {
    throw new HttpError(403, 'Only CFO Office staff can update category GL mappings.');
  }

  return repo.runTransaction(async (tx) => {
    const gls = await tx.getGLAccounts();
    const gl = gls.find((g) => g.id === payload.glAccountId);
    if (!gl || gl.companyId !== payload.companyId) {
      throw new HttpError(400, 'GL account must belong to the selected company.');
    }

    const mapping = {
      companyId: payload.companyId,
      categoryId: payload.categoryId,
      glAccountId: payload.glAccountId,
    };
    tx.setCategoryGLMapping(mapping);
    return mapping;
  });
}

export interface DemoPurgeCounts {
  users: number;
  claims: number;
  paymentVouchers: number;
  notifications: number;
  auditLogs: number;
  receiptFiles: number;
}

const DEMO_SHORT_ID_RE = /^(clm|pv|ntf|aud|ah)-(\d{1,6}|demo|seed|test)($|-)/i;
const PROTECTED_AUDIT_ACTIONS = new Set([
  'REFERENCE_DATA_INITIALISED',
  'BOOTSTRAP_ADMIN_CREATED',
  'DEMO_DATA_PURGED',
]);

async function buildDemoPurgePlan(repo: ClaimsRepository, storage: StorageService) {
  const [users, claims, pvs, notifications, auditLogs, attachmentRecords, storageReceiptFiles] =
    await Promise.all([
      repo.getAllUsers(),
      repo.getAllClaims(),
      repo.getAllPaymentVouchers(),
      repo.getAllNotifications(),
      repo.getAllAuditLogs(),
      repo.getAllAttachmentRecords(),
      storage.listFiles('receipts/'),
    ]);

  const demoUserIds = new Set(users.filter((u) => u.id.startsWith('usr-')).map((u) => u.id));

  const demoClaimIds = new Set(
    claims
      .filter(
        (c) =>
          c.id.startsWith('clm-') &&
          (demoUserIds.has(c.employeeId) ||
            c.employeeId.startsWith('usr-') ||
            DEMO_SHORT_ID_RE.test(c.id)),
      )
      .map((c) => c.id),
  );

  const demoPvIds = new Set(
    pvs
      .filter(
        (pv) =>
          pv.id.startsWith('pv-') &&
          (demoUserIds.has(pv.employeeId) ||
            pv.employeeId.startsWith('usr-') ||
            pv.claimIds.some((cid) => demoClaimIds.has(cid)) ||
            DEMO_SHORT_ID_RE.test(pv.id)),
      )
      .map((pv) => pv.id),
  );

  const demoNotificationIds = notifications
    .filter(
      (n) =>
        n.id.startsWith('ntf-') &&
        (demoUserIds.has(n.userId) ||
          n.userId.startsWith('usr-') ||
          (n.entityId
            ? demoUserIds.has(n.entityId) ||
              demoClaimIds.has(n.entityId) ||
              demoPvIds.has(n.entityId)
            : false) ||
          DEMO_SHORT_ID_RE.test(n.id)),
    )
    .map((n) => n.id);

  const demoAuditLogIds = auditLogs
    .filter((l) => {
      if (l.id === 'aud-init' || PROTECTED_AUDIT_ACTIONS.has(l.action)) return false;
      if (!l.id.startsWith('aud-') && !l.id.startsWith('ah-')) return false;
      return (
        demoUserIds.has(l.userId) ||
        l.userId.startsWith('usr-') ||
        demoUserIds.has(l.entityId) ||
        demoClaimIds.has(l.entityId) ||
        demoPvIds.has(l.entityId) ||
        DEMO_SHORT_ID_RE.test(l.id)
      );
    })
    .map((l) => l.id);

  const demoAttachmentRecords = attachmentRecords.filter(
    (rec) =>
      demoClaimIds.has(rec.claimId) ||
      demoUserIds.has(rec.uploadedByUserId) ||
      rec.uploadedByUserId.startsWith('usr-'),
  );

  const receiptPathsSet = new Set<string>();
  for (const c of claims) {
    if (!demoClaimIds.has(c.id)) continue;
    for (const line of c.lines) {
      for (const att of line.attachments) {
        if (att.storagePath && att.storagePath.startsWith('receipts/')) {
          receiptPathsSet.add(att.storagePath);
        }
      }
    }
  }
  for (const rec of demoAttachmentRecords) {
    if (rec.storagePath && rec.storagePath.startsWith('receipts/')) {
      receiptPathsSet.add(rec.storagePath);
    }
  }
  for (const path of storageReceiptFiles) {
    const parts = path.split('/');
    // receipts/{companyId}/{claimId}/{lineId}/...
    const pathClaimId = parts[2] || '';
    if (demoClaimIds.has(pathClaimId) || DEMO_SHORT_ID_RE.test(pathClaimId)) {
      receiptPathsSet.add(path);
    }
  }

  const deletions: DemoDeletionBatch = {
    userIds: Array.from(demoUserIds),
    claimIds: Array.from(demoClaimIds),
    pvIds: Array.from(demoPvIds),
    notificationIds: demoNotificationIds,
    auditLogIds: demoAuditLogIds,
    attachmentIds: demoAttachmentRecords.map((r) => r.id),
  };

  const receiptPaths = Array.from(receiptPathsSet);
  const counts: DemoPurgeCounts = {
    users: deletions.userIds.length,
    claims: deletions.claimIds.length,
    paymentVouchers: deletions.pvIds.length,
    notifications: deletions.notificationIds.length,
    auditLogs: deletions.auditLogIds.length,
    receiptFiles: receiptPaths.length,
  };
  const alreadyPurged = auditLogs.some((l) => l.action === 'DEMO_DATA_PURGED');

  return { deletions, receiptPaths, counts, alreadyPurged };
}

export async function previewPurgeDemoDataServer(
  repo: ClaimsRepository,
  storage: StorageService,
  actor: User,
): Promise<{ counts: DemoPurgeCounts; alreadyPurged: boolean }> {
  if (!canAccessAdmin(actor)) {
    throw new HttpError(403, 'Administrator access is required.');
  }
  const plan = await buildDemoPurgePlan(repo, storage);
  return { counts: plan.counts, alreadyPurged: plan.alreadyPurged };
}

export async function purgeDemoDataServer(
  repo: ClaimsRepository,
  storage: StorageService,
  actor: User,
  confirmationText: string,
): Promise<{ deleted: DemoPurgeCounts; alreadyPurged: boolean }> {
  if (!canAccessAdmin(actor)) {
    throw new HttpError(403, 'Administrator access is required.');
  }
  if (confirmationText.trim() !== 'DELETE DEMO DATA') {
    throw new HttpError(
      400,
      'Confirmation text mismatch. Please type DELETE DEMO DATA exactly to confirm.',
    );
  }

  const plan = await buildDemoPurgePlan(repo, storage);
  for (const path of plan.receiptPaths) {
    await storage.deleteFile(path);
  }

  await repo.deleteDocuments(plan.deletions, {
    userId: actor.id,
    userName: actor.fullName,
    action: 'DEMO_DATA_PURGED',
    entityType: 'SETTINGS',
    entityId: 'app',
    after: plan.counts,
    comment: `Purged leftover demo records (${plan.counts.users} users, ${plan.counts.claims} claims, ${plan.counts.paymentVouchers} PVs, ${plan.counts.notifications} notifications, ${plan.counts.auditLogs} audit logs, ${plan.counts.receiptFiles} receipt files).`,
  });

  return { deleted: plan.counts, alreadyPurged: true };
}
