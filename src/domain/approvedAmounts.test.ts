import { describe, expect, it } from 'vitest';
import type { Category, Claim, ClaimLine } from '../types';
import {
  canApproveAfterDecisions,
  computeApprovedTotal,
  getOverLimitLines,
  validateAmountDecision,
  validateClaimOverLimitDecisions,
} from './approvedAmounts';

const categories: Category[] = [
  { id: 'cat-meals', name: 'Meals & Refreshments', limitRM: 150, active: true },
  { id: 'cat-stationery', name: 'Printing & Stationery', limitRM: 250, active: true },
  { id: 'cat-postage', name: 'Postage & Courier', limitRM: null, active: true },
];

function makeLine(overrides: Partial<ClaimLine> = {}): ClaimLine {
  return {
    id: overrides.id ?? 'ln-1',
    receiptDate: '2026-12-01',
    merchant: overrides.merchant ?? 'Kopitiam Sentosa',
    receiptNo: 'RCP-1',
    description: 'Team lunch',
    categoryId: overrides.categoryId ?? 'cat-meals',
    glAccountId: 'gl-1',
    currency: 'MYR',
    amount: overrides.amount ?? 200,
    approvedAmount: overrides.approvedAmount ?? null,
    amountDecisions: overrides.amountDecisions ?? [],
    sstAmount: 0,
    sstRegNo: '',
    eInvoiceUuid: '',
    attachments: [],
    noReceipt: false,
    noReceiptReason: '',
    flags: [],
    ...overrides,
  };
}

describe('approvedAmounts', () => {
  const mealsCat = categories[0];

  it('identifies only lines strictly above their category limitRM', () => {
    const exactAtLimit = makeLine({ id: 'exact', categoryId: 'cat-meals', amount: 150 });
    const overLimit = makeLine({ id: 'over', categoryId: 'cat-meals', amount: 185.5 });
    const unlimited = makeLine({ id: 'unlim', categoryId: 'cat-postage', amount: 900 });

    const claim: Pick<Claim, 'lines'> = {
      lines: [exactAtLimit, overLimit, unlimited],
    };

    expect(getOverLimitLines(claim, categories).map((l) => l.id)).toEqual(['over']);
  });

  it('validates LIMIT option and requires a reason', () => {
    const line = makeLine({ amount: 220 });

    const missingReason = validateAmountDecision(line, mealsCat, 'LIMIT', null, '   ');
    expect(missingReason.valid).toBe(false);

    const validLimit = validateAmountDecision(line, mealsCat, 'LIMIT', null, 'Policy cap');
    expect(validLimit).toEqual({
      valid: true,
      approvedAmount: 150,
      reason: 'Policy cap',
    });
  });

  it('validates FULL option with optional reason', () => {
    const line = makeLine({ amount: 220 });

    expect(validateAmountDecision(line, mealsCat, 'FULL', null, '')).toEqual({
      valid: true,
      approvedAmount: 220,
      reason: undefined,
    });
    expect(validateAmountDecision(line, mealsCat, 'FULL', null, 'Client present')).toEqual({
      valid: true,
      approvedAmount: 220,
      reason: 'Client present',
    });
  });

  it('validates CUSTOM option range, rounding, and reason requirement below claimed amount', () => {
    const line = makeLine({ amount: 220 });

    // Within range with reason -> valid (rounded to 2dp)
    expect(validateAmountDecision(line, mealsCat, 'CUSTOM', 175.456, 'Partial meal allowance')).toEqual({
      valid: true,
      approvedAmount: 175.46,
      reason: 'Partial meal allowance',
    });

    // Below claimed without reason -> error
    expect(validateAmountDecision(line, mealsCat, 'CUSTOM', 175, '')).toMatchObject({
      valid: false,
    });

    // Above claimed -> error
    expect(validateAmountDecision(line, mealsCat, 'CUSTOM', 220.01, 'Too high')).toMatchObject({
      valid: false,
    });

    // Zero or negative -> error
    expect(validateAmountDecision(line, mealsCat, 'CUSTOM', 0, 'Zero')).toMatchObject({
      valid: false,
    });
    expect(validateAmountDecision(line, mealsCat, 'CUSTOM', -10, 'Negative')).toMatchObject({
      valid: false,
    });
  });

  it('validates DISALLOW option and requires a reason', () => {
    const line = makeLine({ amount: 220 });

    expect(validateAmountDecision(line, mealsCat, 'DISALLOW', null, '')).toMatchObject({
      valid: false,
    });
    expect(validateAmountDecision(line, mealsCat, 'DISALLOW', null, 'Personal item')).toEqual({
      valid: true,
      approvedAmount: 0,
      reason: 'Personal item',
    });
  });

  it('computes approvedTotal after mixed line decisions', () => {
    const lines = [
      makeLine({ id: 'l1', amount: 220, approvedAmount: 150 }), // capped at limit
      makeLine({ id: 'l2', amount: 180, approvedAmount: 120.5 }), // custom
      makeLine({ id: 'l3', amount: 90, approvedAmount: 0 }), // disallowed
      makeLine({ id: 'l4', amount: 45.25, approvedAmount: null }), // unadjusted -> full 45.25
    ];

    expect(computeApprovedTotal(lines)).toBe(315.75);
  });

  it('forbids approving a claim when every line is disallowed', () => {
    const singleOverLimitLine = makeLine({ id: 'ln-only', categoryId: 'cat-meals', amount: 220 });

    expect(
      canApproveAfterDecisions([{ amount: 220, approvedAmount: 0 }]).valid,
    ).toBe(false);

    const claimCheck = validateClaimOverLimitDecisions(
      { lines: [singleOverLimitLine] },
      categories,
      {
        'ln-only': {
          option: 'DISALLOW',
          reason: 'Not reimbursable',
        },
      },
    );
    expect(claimCheck.valid).toBe(false);
    if (!claimCheck.valid) {
      expect(claimCheck.error.toLowerCase()).toContain('reject');
    }
  });
});
