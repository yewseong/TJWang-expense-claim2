import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AIExtractedData } from '../src/types/index.ts';
import { HttpError } from './workflow.ts';

export const RECEIPT_MODEL =
  process.env.GEMINI_RECEIPT_MODEL?.trim() || 'gemini-4-hydrogen';

const ALLOWED_RECEIPT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const DEFAULT_CATEGORIES =
  'Travel – Mileage, Travel – Tolls & Parking, Travel – Transport, Travel – Airfare & Accommodation, Meals & Refreshments, Entertainment, Postage & Courier, Printing & Stationery, Telephone & Internet, Professional & Filing Fees, Training & Subscriptions, Medical, Miscellaneous';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function callWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      if (status && status >= 400 && status < 500 && status !== 429) {
        throw err;
      }
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

const receiptResponseSchema = {
  type: Type.OBJECT,
  properties: {
    merchant: {
      type: Type.STRING,
      description: 'Merchant or vendor name printed on the receipt.',
    },
    receiptNo: {
      type: Type.STRING,
      description: 'Receipt, invoice, or tax invoice reference number.',
    },
    receiptDate: {
      type: Type.STRING,
      description: 'Date of transaction in YYYY-MM-DD format.',
    },
    currency: {
      type: Type.STRING,
      description: '3-letter ISO currency code, e.g. MYR, SGD, USD. Default MYR if RM or Malaysian receipt.',
    },
    totalAmount: {
      type: Type.NUMBER,
      description: 'Total payable/paid amount as a number (e.g. 48.50).',
    },
    sstAmount: {
      type: Type.NUMBER,
      description: 'Malaysian SST / Service Tax / Sales Tax amount as a number, 0 if not shown.',
    },
    sstRegistrationNo: {
      type: Type.STRING,
      description: 'SST registration number if shown on receipt, else empty string.',
    },
    eInvoiceUuid: {
      type: Type.STRING,
      description: 'Malaysian LHDN MyInvois e-Invoice UUID if present, else empty string.',
    },
    suggestedCategory: {
      type: Type.STRING,
      description: 'Best matching category name from the provided list.',
    },
    description: {
      type: Type.STRING,
      description: 'Short clear description of the expense (e.g. Client lunch at Kopitiam, Grab ride to LHDN JB).',
    },
    isReadable: {
      type: Type.BOOLEAN,
      description: 'True if the receipt/document is sufficiently clear to read key details; false if blurry, blank, or unreadable.',
    },
    confidence: {
      type: Type.OBJECT,
      description: 'Confidence score between 0.0 and 1.0 for each extracted field.',
      properties: {
        merchant: { type: Type.NUMBER },
        receiptNo: { type: Type.NUMBER },
        receiptDate: { type: Type.NUMBER },
        currency: { type: Type.NUMBER },
        totalAmount: { type: Type.NUMBER },
        sstAmount: { type: Type.NUMBER },
        sstRegistrationNo: { type: Type.NUMBER },
        eInvoiceUuid: { type: Type.NUMBER },
        suggestedCategory: { type: Type.NUMBER },
        description: { type: Type.NUMBER },
      },
      required: [
        'merchant',
        'receiptNo',
        'receiptDate',
        'currency',
        'totalAmount',
        'sstAmount',
        'sstRegistrationNo',
        'eInvoiceUuid',
        'suggestedCategory',
        'description',
      ],
    },
  },
  required: [
    'merchant',
    'receiptNo',
    'receiptDate',
    'currency',
    'totalAmount',
    'sstAmount',
    'sstRegistrationNo',
    'eInvoiceUuid',
    'suggestedCategory',
    'description',
    'isReadable',
    'confidence',
  ],
};

export async function parseReceiptBuffer(params: {
  buffer: Buffer;
  mimeType: string;
  categories?: string[];
}): Promise<AIExtractedData> {
  const normalizedMime = (params.mimeType || 'image/jpeg').toLowerCase();
  if (!ALLOWED_RECEIPT_MIMES.has(normalizedMime)) {
    throw new HttpError(
      400,
      'Unsupported file format. Please upload a JPG, PNG, WebP, or PDF receipt.',
    );
  }

  const ai = getGeminiClient();
  if (!ai) {
    throw new HttpError(
      503,
      'Receipt AI service is not configured. Please check GEMINI_API_KEY in Settings > Secrets, or fill in the line manually.',
    );
  }

  const categoryList =
    Array.isArray(params.categories) && params.categories.length > 0
      ? params.categories.join(', ')
      : DEFAULT_CATEGORIES;

  const promptText = `You are an expert Malaysian accounting clerk extracting structured data from a staff out-of-pocket expense receipt or tax invoice.
Configured expense categories: [${categoryList}].

Instructions:
1. Extract merchant, receiptNo, receiptDate (strictly YYYY-MM-DD), currency (3-letter code, default MYR for RM/Malaysian receipts), totalAmount, sstAmount (0 if none), sstRegistrationNo (empty string if none), eInvoiceUuid (Malaysian LHDN MyInvois UUID if shown, else empty string), suggestedCategory (must match one of the configured categories exactly), and a concise description.
2. Set isReadable to false if the image is too blurry, dark, cropped, or not a receipt/invoice.
3. Provide honest confidence scores between 0.0 and 1.0 for every field. If a field is partially obscured, guessed, or missing on the receipt, give it a lower confidence (< 0.8) so the staff member knows to double-check it.`;

  const cleanBase64 = params.buffer.toString('base64');
  const supportsThinkingLevel = /^gemini-(3|4)/i.test(RECEIPT_MODEL);

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: RECEIPT_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime,
                data: cleanBase64,
              },
            },
            { text: promptText },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: receiptResponseSchema,
          ...(supportsThinkingLevel
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      }),
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new HttpError(
        502,
        'Gemini returned an empty response. Please enter the receipt details manually.',
      );
    }

    return JSON.parse(rawText) as AIExtractedData;
  } catch (err: unknown) {
    if (err instanceof HttpError) throw err;
    const errorObj = err as { status?: number; message?: string };
    console.error('[parse-receipt] error:', errorObj?.message || err);
    const status = errorObj?.status || 500;
    if (status === 403 || status === 401) {
      throw new HttpError(
        status,
        'API key authentication failed. Check your API key in Settings > Secrets, or enter the receipt manually.',
      );
    }
    if (status === 429) {
      throw new HttpError(
        429,
        'Receipt reader quota temporarily reached. Please retry or fill in the line manually.',
      );
    }
    throw new HttpError(
      500,
      'Unable to read receipt automatically right now. You can fill in the expense line manually.',
    );
  }
}
