export function formatIcNumber(input: string): string {
  const digits = String(input || '').replace(/\D/g, '').slice(0, 12);
  if (digits.length <= 6) {
    return digits;
  }
  if (digits.length <= 8) {
    return `${digits.slice(0, 6)}-${digits.slice(6)}`;
  }
  return `${digits.slice(0, 6)}-${digits.slice(6, 8)}-${digits.slice(8)}`;
}

export function isMalaysianIcNumber(value: string): boolean {
  const clean = String(value || '').trim();
  const match = clean.match(/^(\d{6})-(\d{2})-(\d{4})$/);
  if (!match) return false;

  const yy = parseInt(match[1].slice(0, 2), 10);
  const mm = parseInt(match[1].slice(2, 4), 10);
  const dd = parseInt(match[1].slice(4, 6), 10);

  if (mm < 1 || mm > 12) return false;

  const daysInMonth = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (dd < 1 || dd > daysInMonth[mm - 1]) return false;

  if (mm === 2 && dd === 29) {
    const fullYear = yy <= 30 ? 2000 + yy : 1900 + yy;
    const isLeap = (fullYear % 4 === 0 && fullYear % 100 !== 0) || (fullYear % 400 === 0);
    if (!isLeap) return false;
  }

  return true;
}

export function isValidIcNumber(value: string): boolean {
  return isMalaysianIcNumber(value);
}

export function isValidIcOrStaffNo(value: string): boolean {
  const clean = String(value || '').trim();
  if (!clean) return false;
  if (isMalaysianIcNumber(clean)) return true;
  if (/^[A-Z0-9-]+$/i.test(clean)) return true;
  return false;
}

