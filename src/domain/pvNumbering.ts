import type { Claim, PaymentVoucher } from '../types/index.ts';

/**
 * Pure PV and Claim numbering generators.
 *
 * PV format: ${pvPrefix}-PV-${YYYY}-${0001}
 * Separate running sequence per company per year. Never reused (includes cancelled PVs).
 */
export function generateNextPVNumber(
  pvPrefix: string,
  year: number,
  companyId: string,
  existingPVs: PaymentVoucher[],
): string {
  const prefix = `${pvPrefix.toUpperCase()}-PV-${year}-`;
  let maxSeq = 0;

  for (const pv of existingPVs) {
    if (pv.companyId === companyId || pv.pvNo.startsWith(prefix)) {
      if (pv.pvNo.startsWith(prefix)) {
        const tail = pv.pvNo.slice(prefix.length);
        const parsed = parseInt(tail, 10);
        if (!Number.isNaN(parsed) && parsed > maxSeq) {
          maxSeq = parsed;
        }
      }
    }
  }

  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

/**
 * Claim number format: CLM-YYYY-####
 */
export function generateNextClaimNumber(year: number, existingClaims: Claim[]): string {
  const prefix = `CLM-${year}-`;
  let maxSeq = 0;

  for (const claim of existingClaims) {
    if (claim.claimNo.startsWith(prefix)) {
      const tail = claim.claimNo.slice(prefix.length);
      const parsed = parseInt(tail, 10);
      if (!Number.isNaN(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }

  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}
