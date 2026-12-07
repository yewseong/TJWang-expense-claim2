import { describe, expect, it } from 'vitest';
import { ringgitToWords } from './amountInWords';

describe('ringgitToWords', () => {
  it('converts standard ringgit and sen amounts', () => {
    expect(ringgitToWords(1250.4)).toBe(
      'RINGGIT MALAYSIA ONE THOUSAND TWO HUNDRED AND FIFTY AND SEN FORTY ONLY',
    );
    expect(ringgitToWords(115.75)).toBe(
      'RINGGIT MALAYSIA ONE HUNDRED AND FIFTEEN AND SEN SEVENTY FIVE ONLY',
    );
  });

  it('handles whole ringgit amounts without sen', () => {
    expect(ringgitToWords(1000)).toBe('RINGGIT MALAYSIA ONE THOUSAND ONLY');
    expect(ringgitToWords(1005)).toBe('RINGGIT MALAYSIA ONE THOUSAND AND FIVE ONLY');
    expect(ringgitToWords(101)).toBe('RINGGIT MALAYSIA ONE HUNDRED AND ONE ONLY');
    expect(ringgitToWords(21)).toBe('RINGGIT MALAYSIA TWENTY ONE ONLY');
  });

  it('handles zero ringgit with sen and large million amounts', () => {
    expect(ringgitToWords(0.5)).toBe('RINGGIT MALAYSIA ZERO AND SEN FIFTY ONLY');
    expect(ringgitToWords(2000000.01)).toBe(
      'RINGGIT MALAYSIA TWO MILLION AND SEN ONE ONLY',
    );
  });

  it('avoids floating-point precision drift', () => {
    expect(ringgitToWords(0.1 + 0.2)).toBe('RINGGIT MALAYSIA ZERO AND SEN THIRTY ONLY');
  });
});
