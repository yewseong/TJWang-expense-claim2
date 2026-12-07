/**
 * Pure formatting helpers for Malaysian Ringgit (RM) and DD/MM/YYYY dates.
 */

export function formatRM(amount: number, showPrefix = true): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return showPrefix ? `RM ${formatted}` : formatted;
}

export function formatCurrencyAmount(amount: number, currency = 'MYR'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (!currency || currency.toUpperCase() === 'MYR') {
    return `RM ${formatted}`;
  }
  return `${currency.toUpperCase()} ${formatted}`;
}

/**
 * Formats ISO date string (YYYY-MM-DD or ISO timestamp) to DD/MM/YYYY.
 */
export function formatDateDMY(iso: string | null | undefined): string {
  if (!iso) return '—';
  const datePart = iso.slice(0, 10);
  const parts = datePart.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Formats ISO timestamp to DD/MM/YYYY HH:mm.
 */
export function formatDateTimeDMY(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return formatDateDMY(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function maskBankAccount(accountNo: string | null | undefined): string {
  if (!accountNo) return '—';
  const cleaned = accountNo.replace(/\s+/g, '');
  if (cleaned.length <= 4) return cleaned;
  return `${'*'.repeat(Math.max(4, cleaned.length - 4))}${cleaned.slice(-4)}`;
}

export function daysWaitingSince(isoTimestamp: string | null | undefined, now = new Date()): number {
  if (!isoTimestamp) return 0;
  const then = new Date(isoTimestamp);
  if (Number.isNaN(then.getTime())) return 0;
  const diffMs = now.getTime() - then.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

export function todayISO(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function currentMonthISO(): string {
  return todayISO().slice(0, 7);
}

export function paymentMethodLabel(method: string): string {
  switch (method) {
    case 'IBG_DUITNOW':
      return 'Online Transfer (IBG / DuitNow)';
    case 'CHEQUE':
      return 'Cheque';
    case 'CASH':
      return 'Cash';
    default:
      return method;
  }
}
