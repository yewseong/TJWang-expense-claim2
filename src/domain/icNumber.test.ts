import { describe, expect, it } from 'vitest';
import { formatIcNumber, isValidIcNumber, normalizeAndValidateIcNumber } from './icNumber';

describe('IC Number domain logic', () => {
  it('formats raw digits correctly', () => {
    expect(formatIcNumber('900101145678')).toBe('900101-14-5678');
    expect(formatIcNumber('900101-14-5678')).toBe('900101-14-5678');
    expect(formatIcNumber('12345')).toBe('12345');
  });

  it('validates and normalizes 12-digit IC numbers', () => {
    expect(isValidIcNumber('900101145678')).toBe(true);
    expect(isValidIcNumber('900101-14-5678')).toBe(true);
    expect(isValidIcNumber('12345')).toBe(false);

    expect(normalizeAndValidateIcNumber('900101145678')).toBe('900101-14-5678');
    expect(normalizeAndValidateIcNumber('900101-14-5678')).toBe('900101-14-5678');
    expect(() => normalizeAndValidateIcNumber('12345')).toThrow();
  });
});
