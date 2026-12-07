/**
 * Pure Malaysian Ringgit amount-in-words converter.
 * Example: 1250.40 -> "RINGGIT MALAYSIA ONE THOUSAND TWO HUNDRED AND FIFTY AND SEN FORTY ONLY"
 */

const ONES = [
  '',
  'ONE',
  'TWO',
  'THREE',
  'FOUR',
  'FIVE',
  'SIX',
  'SEVEN',
  'EIGHT',
  'NINE',
  'TEN',
  'ELEVEN',
  'TWELVE',
  'THIRTEEN',
  'FOURTEEN',
  'FIFTEEN',
  'SIXTEEN',
  'SEVENTEEN',
  'EIGHTEEN',
  'NINETEEN',
];

const TENS = [
  '',
  '',
  'TWENTY',
  'THIRTY',
  'FORTY',
  'FIFTY',
  'SIXTY',
  'SEVENTY',
  'EIGHTY',
  'NINETY',
];

function convertBelowThousand(n: number, includeAndAfterHundreds = true): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const remainder = n % 100;

  if (hundreds > 0) {
    parts.push(`${ONES[hundreds]} HUNDRED`);
    if (remainder > 0 && includeAndAfterHundreds) {
      parts.push('AND');
    }
  }

  if (remainder > 0) {
    if (remainder < 20) {
      parts.push(ONES[remainder]);
    } else {
      const ten = Math.floor(remainder / 10);
      const one = remainder % 10;
      parts.push(one > 0 ? `${TENS[ten]} ${ONES[one]}` : TENS[ten]);
    }
  }

  return parts.join(' ');
}

function integerToWords(n: number): string {
  if (n === 0) return 'ZERO';

  const billions = Math.floor(n / 1_000_000_000);
  const millions = Math.floor((n % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1_000);
  const remainder = n % 1_000;

  const chunks: string[] = [];

  if (billions > 0) {
    chunks.push(`${convertBelowThousand(billions)} BILLION`);
  }
  if (millions > 0) {
    chunks.push(`${convertBelowThousand(millions)} MILLION`);
  }
  if (thousands > 0) {
    chunks.push(`${convertBelowThousand(thousands)} THOUSAND`);
  }
  if (remainder > 0) {
    // Malaysian English convention: add "AND" if there is a higher group and remainder < 100
    if (chunks.length > 0 && remainder < 100) {
      chunks.push(`AND ${convertBelowThousand(remainder)}`);
    } else {
      chunks.push(convertBelowThousand(remainder));
    }
  }

  return chunks.join(' ');
}

export function ringgitToWords(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.abs(amount) : 0;
  const totalSen = Math.round(safe * 100);
  const ringgit = Math.floor(totalSen / 100);
  const sen = totalSen % 100;

  const ringgitWords = integerToWords(ringgit);

  if (sen === 0) {
    return `RINGGIT MALAYSIA ${ringgitWords} ONLY`;
  }

  const senWords = convertBelowThousand(sen, false);
  return `RINGGIT MALAYSIA ${ringgitWords} AND SEN ${senWords} ONLY`;
}
