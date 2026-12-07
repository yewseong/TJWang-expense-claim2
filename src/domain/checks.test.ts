import { describe, expect, it } from 'vitest';
import type { AppSettings, Category, Claim, ClaimLine } from '../types';
import { evaluateLineFlags } from './checks';

const settings: AppSettings = {
  approvalThreshold: 2000,
  alternateFinalApproverId: 'user-alt',
  reminderDays: 3,
  escalationDays: 7,
  maxReceiptAgeDays: 90,
  mileageRatePerKm: 0.6,
  allowedEmailDomains: [],
};

const categories: Category[] = [
  { id: 'cat-meal', name: 'Meals & Entertainment', isMileage: false, limitRM: 150, active: true },
  { id: 'cat-mileage', name: 'Mileage', isMileage: true, limitRM: null, active: true },
];

function makeLine(overrides: Partial<ClaimLine> = {}): ClaimLine {
  return {
    id: overrides.id ?? 'line-1',
    receiptDate: overrides.receiptDate ?? '2026-11-10',
    merchant: overrides.merchant ?? 'Grab Malaysia',
    receiptNo: overrides.receiptNo ?? 'RCPT-100',
    description: 'Client visit transport',
    categoryId: overrides.categoryId ?? 'cat-meal',
    glAccountId: 'gl-1',
    currency: overrides.currency ?? 'MYR',
    amount: overrides.amount ?? 45,
    approvedAmount: overrides.approvedAmount ?? null,
    amountDecisions: overrides.amountDecisions ?? [],
    sstAmount: 0,
    sstRegNo: '',
    eInvoiceUuid: '',
    attachments:
      overrides.attachments ??
      [
        {
          id: 'att-1',
          fileName: 'receipt.jpg',
          mimeType: 'image/jpeg',
          storagePath: 'receipts/comp-iwc/claim-current/line-1/att-1-receipt.jpg',
          sizeBytes: 1024,
          uploadedAt: '2026-11-10T10:00:00.000Z',
        },
      ],
    noReceipt: overrides.noReceipt ?? false,
    noReceiptReason: overrides.noReceiptReason ?? '',
    flags: [],
    ...overrides,
  };
}

function makeClaim(overrides: Partial<Claim> & { id: string; lines: ClaimLine[] }): Claim {
  return {
    claimNo: overrides.claimNo ?? `CLM-2026-${overrides.id}`,
    employeeId: overrides.employeeId ?? 'emp-1',
    companyId: 'comp-iwc',
    departmentId: 'dept-audit',
    title: 'Prior Claim',
    claimMonth: '2026-11',
    status: overrides.status ?? 'APPROVED',
    totalAmount: 45,
    approvedTotal: overrides.approvedTotal ?? (overrides.totalAmount ?? 45),
    totalSst: 0,
    routeSnapshot: [],
    thresholdSnapshot: 2000,
    approvalHistory: [],
    lastActionAt: '2026-11-10T00:00:00.000Z',
    createdAt: '2026-11-10T00:00:00.000Z',
    updatedAt: '2026-11-10T00:00:00.000Z',
    ...overrides,
  };
}

describe('evaluateLineFlags', () => {
  const fixedToday = new Date(2026, 10, 15); // 15 Nov 2026 local midnight

  it('flags POSSIBLE_DUPLICATE by same receiptNo + merchant in another non-rejected claim of the same employee', () => {
    const priorLine = makeLine({ id: 'old-line', receiptDate: '2026-11-01', amount: 80 });
    const priorClaim = makeClaim({
      id: '0001',
      claimNo: 'CLM-2026-0001',
      status: 'PAID',
      lines: [priorLine],
    });
    const newLine = makeLine({ id: 'new-line', receiptDate: '2026-11-10', amount: 45 });

    const flags = evaluateLineFlags({
      line: newLine,
      currentClaimId: 'claim-current',
      currentClaimLines: [newLine],
      employeeId: 'emp-1',
      allClaims: [priorClaim],
      categories,
      settings,
      today: fixedToday,
    });

    expect(flags.map((f) => f.code)).toContain('POSSIBLE_DUPLICATE');
  });

  it('flags POSSIBLE_DUPLICATE by same merchant + date + amount even with different receiptNo', () => {
    const priorLine = makeLine({
      id: 'old-line',
      merchant: 'OldTown White Coffee',
      receiptNo: 'INV-1',
      receiptDate: '2026-11-12',
      amount: 32.5,
    });
    const priorClaim = makeClaim({
      id: '0002',
      claimNo: 'CLM-2026-0002',
      status: 'PENDING_HOD',
      lines: [priorLine],
    });
    const newLine = makeLine({
      id: 'new-line',
      merchant: '  oldtown  white coffee ',
      receiptNo: 'INV-999',
      receiptDate: '2026-11-12',
      amount: 32.5,
    });

    const flags = evaluateLineFlags({
      line: newLine,
      currentClaimId: 'claim-current',
      currentClaimLines: [newLine],
      employeeId: 'emp-1',
      allClaims: [priorClaim],
      categories,
      settings,
      today: fixedToday,
    });

    expect(flags.map((f) => f.code)).toContain('POSSIBLE_DUPLICATE');
  });

  it('does NOT flag duplicate against REJECTED, WITHDRAWN, or another employee claims', () => {
    const matchingLine = makeLine({ id: 'other-line' });
    const rejectedClaim = makeClaim({ id: 'rej', status: 'REJECTED', lines: [matchingLine] });
    const withdrawnClaim = makeClaim({ id: 'wdr', status: 'WITHDRAWN', lines: [matchingLine] });
    const otherEmpClaim = makeClaim({
      id: 'other-emp',
      employeeId: 'emp-2',
      status: 'APPROVED',
      lines: [matchingLine],
    });

    const newLine = makeLine({ id: 'new-line' });

    const flags = evaluateLineFlags({
      line: newLine,
      currentClaimId: 'claim-current',
      currentClaimLines: [newLine],
      employeeId: 'emp-1',
      allClaims: [rejectedClaim, withdrawnClaim, otherEmpClaim],
      categories,
      settings,
      today: fixedToday,
    });

    expect(flags.map((f) => f.code)).not.toContain('POSSIBLE_DUPLICATE');
  });

  it('flags RECEIPT_TOO_OLD past maxReceiptAgeDays and FUTURE_DATE for tomorrow', () => {
    // 91 days before 2026-11-15 is 2026-08-16
    const oldLine = makeLine({ receiptDate: '2026-08-16' });
    const oldFlags = evaluateLineFlags({
      line: oldLine,
      currentClaimId: 'claim-current',
      currentClaimLines: [oldLine],
      employeeId: 'emp-1',
      allClaims: [],
      categories,
      settings,
      today: fixedToday,
    });
    expect(oldFlags.map((f) => f.code)).toContain('RECEIPT_TOO_OLD');

    // Tomorrow relative to 2026-11-15 is 2026-11-16
    const futureLine = makeLine({ receiptDate: '2026-11-16' });
    const futureFlags = evaluateLineFlags({
      line: futureLine,
      currentClaimId: 'claim-current',
      currentClaimLines: [futureLine],
      employeeId: 'emp-1',
      allClaims: [],
      categories,
      settings,
      today: fixedToday,
    });
    expect(futureFlags.map((f) => f.code)).toContain('FUTURE_DATE');
  });

  it('flags NO_RECEIPT when no attachment, except for mileage categories', () => {
    const noReceiptMeal = makeLine({
      categoryId: 'cat-meal',
      attachments: [],
      noReceipt: true,
      noReceiptReason: 'Lost thermal receipt',
    });
    const mealFlags = evaluateLineFlags({
      line: noReceiptMeal,
      currentClaimId: 'claim-current',
      currentClaimLines: [noReceiptMeal],
      employeeId: 'emp-1',
      allClaims: [],
      categories,
      settings,
      today: fixedToday,
    });
    expect(mealFlags.map((f) => f.code)).toContain('NO_RECEIPT');

    const mileageLine = makeLine({
      categoryId: 'cat-mileage',
      attachments: [],
      noReceipt: false,
      mileageKm: 50,
    });
    const mileageFlags = evaluateLineFlags({
      line: mileageLine,
      currentClaimId: 'claim-current',
      currentClaimLines: [mileageLine],
      employeeId: 'emp-1',
      allClaims: [],
      categories,
      settings,
      today: fixedToday,
    });
    expect(mileageFlags.map((f) => f.code)).not.toContain('NO_RECEIPT');
  });

  it('flags OVER_CATEGORY_LIMIT and NON_MYR_CURRENCY', () => {
    const line = makeLine({
      categoryId: 'cat-meal',
      amount: 200, // limitRM is 150
      currency: 'SGD',
    });

    const flags = evaluateLineFlags({
      line,
      currentClaimId: 'claim-current',
      currentClaimLines: [line],
      employeeId: 'emp-1',
      allClaims: [],
      categories,
      settings,
      today: fixedToday,
    });

    const codes = flags.map((f) => f.code);
    expect(codes).toContain('OVER_CATEGORY_LIMIT');
    expect(codes).toContain('NON_MYR_CURRENCY');
  });
});
