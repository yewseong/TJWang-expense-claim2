import { describe, expect, it } from 'vitest';
import { formatIcNumber, isValidIcNumber } from './icNumber';

describe('IC Number domain logic', () => {
  it('formats raw digits correctly', () => {
    expect(formatIcNumber('900101011234')).toBe('900101-01-1234');
    expect(formatIcNumber('9001010112345')).toBe('900101-01-1234');
    expect(formatIcNumber('900101')).toBe('900101');
    expect(formatIcNumber('90010101')).toBe('900101-01');
  });

  it('validates correct IC numbers', () => {
    expect(isValidIcNumber('900101-01-1234')).toBe(true);
    expect(isValidIcNumber('000229-01-1234')).toBe(true); // 2000 leap year Feb 29
    expect(isValidIcNumber('010229-01-1234')).toBe(false); // 2001 non-leap year Feb 29
  });

  it('rejects invalid months and days', () => {
    expect(isValidIcNumber('901301-01-1234')).toBe(false); // month 13
    expect(isValidIcNumber('900001-01-1234')).toBe(false); // month 00
    expect(isValidIcNumber('900230-01-1234')).toBe(false); // Feb 30
    expect(isValidIcNumber('900431-01-1234')).toBe(false); // Apr 31
    expect(isValidIcNumber('A00101-01-1234')).toBe(false); // non-digits
  });
});
