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

export function isValidIcNumber(value: string): boolean {
  const clean = String(value || '').trim();
  const digits = clean.replace(/\D/g, '');
  if (digits.length !== 12) return false;
  return /^(\d{6})-(\d{2})-(\d{4})$/.test(formatIcNumber(clean));
}

export function normalizeAndValidateIcNumber(value: string): string {
  const clean = String(value || '').trim();
  const digits = clean.replace(/\D/g, '');
  if (digits.length !== 12) {
    throw new Error('IC number must be 12 digits (XXXXXX-XX-XXXX).');
  }
  return formatIcNumber(clean);
}

export function isValidIcOrStaffNo(value: string): boolean {
  return isValidIcNumber(value);
}

