import type { AppSettings, Category, Claim, ClaimLine, LineFlag } from '../types/index.ts';
import { formatDateDMY, formatRM } from './formatters.ts';

function normalizeStr(s: string | null | undefined): string {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Pure automatic checks on a single ClaimLine.
 * Evaluates:
 * 1. Possible duplicate (same receiptNo + merchant, OR same merchant + date + amount)
 *    across any non-rejected, non-withdrawn claim of the same employee (including sibling lines in current claim).
 * 2. Receipt older than maxReceiptAgeDays, or dated in the future.
 * 3. No receipt attached (unless Mileage category).
 * 4. Over optional per-category limit.
 * 5. Non-MYR currency.
 */
export function evaluateLineFlags(params: {
  line: ClaimLine;
  currentClaimId: string;
  currentClaimLines: ClaimLine[];
  employeeId: string;
  allClaims: Claim[];
  categories: Category[];
  settings: AppSettings;
  today?: Date;
}): LineFlag[] {
  const {
    line,
    currentClaimId,
    currentClaimLines,
    employeeId,
    allClaims,
    categories,
    settings,
    today = new Date(),
  } = params;

  const flags: LineFlag[] = [];
  const category = categories.find((c) => c.id === line.categoryId);
  const isMileage = Boolean(category?.isMileage);

  // 1. Possible duplicate check
  const normMerchant = normalizeStr(line.merchant);
  const normReceiptNo = normalizeStr(line.receiptNo);

  const checkAgainstLine = (other: ClaimLine, otherClaimNo: string): boolean => {
    if (other.id === line.id) return false;
    const otherMerchant = normalizeStr(other.merchant);
    if (!normMerchant || !otherMerchant || normMerchant !== otherMerchant) return false;

    const otherReceiptNo = normalizeStr(other.receiptNo);
    const sameReceiptAndMerchant = Boolean(normReceiptNo && otherReceiptNo && normReceiptNo === otherReceiptNo);
    const sameMerchantDateAmount =
      Boolean(line.receiptDate && other.receiptDate && line.receiptDate === other.receiptDate) &&
      Math.abs(line.amount - other.amount) < 0.01 &&
      line.amount > 0;

    if (sameReceiptAndMerchant || sameMerchantDateAmount) {
      flags.push({
        code: 'POSSIBLE_DUPLICATE',
        severity: 'error',
        label: 'Possible duplicate',
        plainText: sameReceiptAndMerchant
          ? `Possible duplicate receipt: same merchant ("${line.merchant}") and receipt no. "${line.receiptNo}" already claimed in ${otherClaimNo}.`
          : `Possible duplicate expense: same merchant ("${line.merchant}"), date (${formatDateDMY(line.receiptDate)}), and amount (${formatRM(line.amount)}) already claimed in ${otherClaimNo}.`,
        relatedClaimNo: otherClaimNo,
      });
      return true;
    }
    return false;
  };

  let dupFound = false;
  // Check other lines in the same claim
  for (const sibling of currentClaimLines) {
    if (checkAgainstLine(sibling, 'this claim')) {
      dupFound = true;
      break;
    }
  }

  // Check other non-rejected, non-withdrawn claims of the same employee
  if (!dupFound) {
    const relevantClaims = allClaims.filter(
      (c) =>
        c.id !== currentClaimId &&
        c.employeeId === employeeId &&
        c.status !== 'REJECTED' &&
        c.status !== 'WITHDRAWN',
    );
    for (const otherClaim of relevantClaims) {
      for (const otherLine of otherClaim.lines) {
        if (checkAgainstLine(otherLine, otherClaim.claimNo)) {
          dupFound = true;
          break;
        }
      }
      if (dupFound) break;
    }
  }

  // 2. Receipt date checks (too old or future dated)
  if (line.receiptDate) {
    const recDate = new Date(`${line.receiptDate}T00:00:00`);
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (!Number.isNaN(recDate.getTime())) {
      const diffDays = Math.floor(
        (todayMidnight.getTime() - recDate.getTime()) / (1000 * 60 * 60 * 24),
      );
      if (diffDays < 0) {
        flags.push({
          code: 'FUTURE_DATE',
          severity: 'error',
          label: 'Future date',
          plainText: `Receipt date (${formatDateDMY(line.receiptDate)}) is in the future.`,
        });
      } else if (diffDays > settings.maxReceiptAgeDays) {
        flags.push({
          code: 'RECEIPT_TOO_OLD',
          severity: 'warning',
          label: `Older than ${settings.maxReceiptAgeDays} days`,
          plainText: `Receipt is ${diffDays} days old, exceeding the ${settings.maxReceiptAgeDays}-day company limit.`,
        });
      }
    }
  }

  // 3. No receipt attached (exempt for mileage)
  if (!isMileage && (line.noReceipt || line.attachments.length === 0)) {
    flags.push({
      code: 'NO_RECEIPT',
      severity: 'warning',
      label: 'No receipt',
      plainText: line.noReceiptReason
        ? `No receipt attached. Staff declaration: "${line.noReceiptReason}"`
        : 'No receipt attached — employee declaration reason is required.',
    });
  }

  // 4. Over optional per-category limit
  if (category && category.limitRM !== null && line.amount > category.limitRM) {
    flags.push({
      code: 'OVER_CATEGORY_LIMIT',
      severity: 'warning',
      label: `Over RM ${category.limitRM.toFixed(0)} limit`,
      plainText: `Amount (${formatRM(line.amount)}) exceeds the ${category.name} limit of ${formatRM(category.limitRM)}.`,
    });
  }

  // 5. Non-MYR currency
  if (line.currency && line.currency.toUpperCase() !== 'MYR') {
    flags.push({
      code: 'NON_MYR_CURRENCY',
      severity: 'info',
      label: `Foreign currency (${line.currency.toUpperCase()})`,
      plainText: `Receipt is in ${line.currency.toUpperCase()} rather than MYR — requires CFO Office exchange-rate check.`,
    });
  }

  return flags;
}

export function recomputeClaimTotals(lines: ClaimLine[]): {
  totalAmount: number;
  totalSst: number;
} {
  const totalAmount = Number(
    lines.reduce((sum, l) => sum + (Number.isFinite(l.amount) ? l.amount : 0), 0).toFixed(2),
  );
  const totalSst = Number(
    lines.reduce((sum, l) => sum + (Number.isFinite(l.sstAmount) ? l.sstAmount : 0), 0).toFixed(2),
  );
  return { totalAmount, totalSst };
}
