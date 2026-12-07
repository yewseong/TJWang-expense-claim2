import type {
  AmountDecisionOption,
  Category,
  Claim,
  ClaimLine,
} from '../types/index.ts';

export interface LineAmountDecisionInput {
  option: AmountDecisionOption;
  customAmount?: number | null;
  reason?: string;
}

export interface LineOverLimitInfo {
  category: Category | undefined;
  limitRM: number | null;
  isOverLimit: boolean;
  overBy: number;
}

export type ValidateDecisionResult =
  | { valid: true; approvedAmount: number; reason?: string }
  | { valid: false; error: string };

export function roundCurrency(value: number): number {
  return Number((Math.round((value + Number.EPSILON) * 100) / 100).toFixed(2));
}

export function getLineOverLimitInfo(
  line: Pick<ClaimLine, 'categoryId' | 'amount'>,
  categories: Category[],
): LineOverLimitInfo {
  const category = categories.find((c) => c.id === line.categoryId);
  const limitRM = category?.limitRM ?? null;
  const isOverLimit = Boolean(
    category && limitRM !== null && Number.isFinite(line.amount) && line.amount > limitRM,
  );
  const overBy =
    isOverLimit && limitRM !== null ? roundCurrency(line.amount - limitRM) : 0;

  return {
    category,
    limitRM,
    isOverLimit,
    overBy,
  };
}

export function getOverLimitLines(
  claim: Pick<Claim, 'lines'>,
  categories: Category[],
): ClaimLine[] {
  return claim.lines.filter((line) => getLineOverLimitInfo(line, categories).isOverLimit);
}

export function computeApprovedTotal(
  lines: Array<Pick<ClaimLine, 'amount' | 'approvedAmount'>>,
): number {
  const total = lines.reduce((sum, line) => {
    const eff = line.approvedAmount !== null && line.approvedAmount !== undefined
      ? line.approvedAmount
      : line.amount;
    return sum + (Number.isFinite(eff) ? eff : 0);
  }, 0);
  return roundCurrency(total);
}

export function validateAmountDecision(
  line: Pick<ClaimLine, 'amount'>,
  category: Category | undefined,
  option: AmountDecisionOption,
  customAmount?: number | null,
  reason?: string,
): ValidateDecisionResult {
  const claimed = roundCurrency(line.amount);
  const trimmedReason = (reason ?? '').trim();

  if (option === 'LIMIT') {
    if (!category || category.limitRM === null) {
      return { valid: false, error: 'This category does not have a limit configured.' };
    }
    if (!trimmedReason) {
      return {
        valid: false,
        error: 'A reason is required when approving at the category limit.',
      };
    }
    return {
      valid: true,
      approvedAmount: roundCurrency(category.limitRM),
      reason: trimmedReason,
    };
  }

  if (option === 'FULL') {
    return {
      valid: true,
      approvedAmount: claimed,
      reason: trimmedReason || undefined,
    };
  }

  if (option === 'CUSTOM') {
    if (typeof customAmount !== 'number' || !Number.isFinite(customAmount)) {
      return { valid: false, error: 'Please enter a valid custom amount in RM.' };
    }
    const roundedCustom = roundCurrency(customAmount);
    if (roundedCustom <= 0) {
      return {
        valid: false,
        error: 'Custom approved amount must be greater than RM 0.00. Use Disallow for RM 0.00.',
      };
    }
    if (roundedCustom > claimed) {
      return {
        valid: false,
        error: `Custom approved amount cannot exceed the claimed receipt amount (RM ${claimed.toFixed(2)}).`,
      };
    }
    if (roundedCustom < claimed && !trimmedReason) {
      return {
        valid: false,
        error: 'A reason is required when approving a custom amount below the claimed receipt amount.',
      };
    }
    return {
      valid: true,
      approvedAmount: roundedCustom,
      reason: trimmedReason || undefined,
    };
  }

  if (option === 'DISALLOW') {
    if (!trimmedReason) {
      return {
        valid: false,
        error: 'A reason is required when disallowing an expense line.',
      };
    }
    return {
      valid: true,
      approvedAmount: 0,
      reason: trimmedReason,
    };
  }

  return { valid: false, error: 'Unsupported decision option.' };
}

export function canApproveAfterDecisions(
  lines: Array<Pick<ClaimLine, 'amount' | 'approvedAmount'>>,
): { valid: true; approvedTotal: number } | { valid: false; error: string } {
  const approvedTotal = computeApprovedTotal(lines);
  if (lines.length === 0 || approvedTotal <= 0) {
    return {
      valid: false,
      error:
        'Cannot approve a claim when every line is disallowed (RM 0.00). Please reject the claim instead.',
    };
  }
  return { valid: true, approvedTotal };
}

export function validateClaimOverLimitDecisions(
  claim: Pick<Claim, 'lines'>,
  categories: Category[],
  lineDecisions?: Record<string, LineAmountDecisionInput | undefined>,
):
  | {
      valid: true;
      resolvedByLineId: Record<
        string,
        {
          approvedAmount: number;
          option: AmountDecisionOption;
          limitAmount: number | null;
          reason?: string;
        }
      >;
      approvedTotal: number;
    }
  | { valid: false; error: string } {
  const overLimitLines = getOverLimitLines(claim, categories);
  const resolvedByLineId: Record<
    string,
    {
      approvedAmount: number;
      option: AmountDecisionOption;
      limitAmount: number | null;
      reason?: string;
    }
  > = {};

  for (const line of overLimitLines) {
    const input = lineDecisions?.[line.id];
    if (!input) {
      return {
        valid: false,
        error: `Please record an over-limit amount decision for "${line.merchant}".`,
      };
    }
    const { category, limitRM } = getLineOverLimitInfo(line, categories);
    const check = validateAmountDecision(
      line,
      category,
      input.option,
      input.customAmount,
      input.reason,
    );
    if (!check.valid) {
      return {
        valid: false,
        error: `${line.merchant}: ${check.error}`,
      };
    }
    resolvedByLineId[line.id] = {
      approvedAmount: check.approvedAmount,
      option: input.option,
      limitAmount: limitRM,
      reason: check.reason,
    };
  }

  const simulatedLines = claim.lines.map((line) => {
    const resolved = resolvedByLineId[line.id];
    return resolved ? { ...line, approvedAmount: resolved.approvedAmount } : line;
  });

  const claimCheck = canApproveAfterDecisions(simulatedLines);
  if (!claimCheck.valid) {
    return claimCheck;
  }

  return {
    valid: true,
    resolvedByLineId,
    approvedTotal: claimCheck.approvedTotal,
  };
}
