import { deflateSync } from 'node:zlib';
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentParameters,
} from '@google/genai';
import type { AIExtractedData } from '../src/types/index.ts';
import { HttpError } from './workflow.ts';

export const DEFAULT_PRIMARY_RECEIPT_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_FALLBACK_RECEIPT_MODEL = 'gemini-flash-latest';

export function getReceiptModelConfig(): {
  primaryModel: string;
  fallbackModel: string;
} {
  return {
    primaryModel: process.env.GEMINI_RECEIPT_MODEL?.trim() || DEFAULT_PRIMARY_RECEIPT_MODEL,
    fallbackModel:
      process.env.GEMINI_RECEIPT_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_RECEIPT_MODEL,
  };
}

export const RECEIPT_MODEL =
  process.env.GEMINI_RECEIPT_MODEL?.trim() || DEFAULT_PRIMARY_RECEIPT_MODEL;

export interface GeminiModelsClient {
  models: {
    generateContent(params: GenerateContentParameters): Promise<{ text?: string }>;
  };
}

export function isGeminiApiKeyConfigured(): boolean {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

const ALLOWED_RECEIPT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const DEFAULT_CATEGORIES =
  'Travel – Mileage, Travel – Tolls & Parking, Travel – Transport, Travel – Airfare & Accommodation, Meals & Refreshments, Entertainment, Postage & Courier, Printing & Stationery, Telephone & Internet, Professional & Filing Fees, Training & Subscriptions, Medical, Miscellaneous';

function getGeminiClient(): GeminiModelsClient | null {
  if (!isGeminiApiKeyConfigured()) {
    return null;
  }
  const apiKey = process.env.GEMINI_API_KEY!.trim();
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sanitizeSecretText(text: string): string {
  let out = text;
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (apiKey) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  out = out.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]');
  out = out.replace(/((?:api_?key|key)=)[^\s&"']+/gi, '$1[REDACTED]');
  return out;
}

function extractGeminiErrorInfo(err: unknown): { status: number; message: string } {
  const errObj = (err && typeof err === 'object' ? err : {}) as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    message?: unknown;
    response?: { status?: unknown };
  };

  let rawMessage =
    err instanceof Error
      ? err.message
      : errObj.message !== undefined
        ? String(errObj.message)
        : String(err || 'Unknown error');

  let parsedStatus: number | undefined;
  const trimmed = rawMessage.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { code?: unknown; message?: unknown };
      };
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') {
          parsedStatus = parsed.error.code;
        }
        if (typeof parsed.error.message === 'string' && parsed.error.message.trim()) {
          rawMessage = parsed.error.message;
        }
      }
    } catch {
      // keep rawMessage as-is
    }
  }

  let status: number | undefined;
  for (const candidate of [
    errObj.status,
    errObj.statusCode,
    errObj.code,
    errObj.response?.status,
    parsedStatus,
  ]) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      status = candidate;
      break;
    }
    if (typeof candidate === 'string' && /^\d{3}$/.test(candidate.trim())) {
      status = Number(candidate.trim());
      break;
    }
  }

  return {
    status: status ?? 500,
    message: sanitizeSecretText(rawMessage),
  };
}

function supportsThinkingConfig(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  return lower.startsWith('gemini-3') || lower.startsWith('gemini-4');
}

function shouldTryFallbackModel(status: number, message: string): boolean {
  if (status === 401 || status === 403) {
    return false;
  }
  const lower = message.toLowerCase();
  if (status === 429) {
    return lower.includes('high demand') || lower.includes('overloaded');
  }
  if (
    status === 400 ||
    status === 404 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return true;
  }
  return (
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable') ||
    lower.includes('not found') ||
    lower.includes('is not supported') ||
    lower.includes('unsupported') ||
    lower.includes('thinking')
  );
}

function isTemporaryError(err: unknown): boolean {
  const { status, message } = extractGeminiErrorInfo(err);
  const lowerMsg = message.toLowerCase();

  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  if (status === 429) {
    return (
      lowerMsg.includes('resource_exhausted') ||
      lowerMsg.includes('high demand') ||
      lowerMsg.includes('overloaded')
    );
  }
  if (
    lowerMsg.includes('econnreset') ||
    lowerMsg.includes('etimedout') ||
    lowerMsg.includes('fetch failed') ||
    lowerMsg.includes('network') ||
    lowerMsg.includes('timeout')
  ) {
    return true;
  }
  return false;
}

async function callWithRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 3,
  retryDelayMs = 1000,
): Promise<T> {
  const deadline = Date.now() + 24000;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      if (attempt >= maxRetries || !isTemporaryError(err) || Date.now() >= deadline) {
        throw err;
      }
      if (retryDelayMs > 0) {
        const baseWait = attempt === 0 ? 1000 : attempt === 1 ? 2000 : 4000;
        const jitter = Math.random() * 300;
        const delay = Math.min(Math.max(0, deadline - Date.now() - 500), baseWait + jitter);
        if (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      } else {
        await new Promise((resolve) => setTimeout(resolve, 0));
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
      description:
        '3-letter ISO currency code, e.g. MYR, SGD, USD. Default MYR if RM or Malaysian receipt.',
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
      description:
        'Short clear description of the expense (e.g. Client lunch at Kopitiam, Grab ride to LHDN JB).',
    },
    isReadable: {
      type: Type.BOOLEAN,
      description:
        'True if the receipt/document is sufficiently clear to read key details; false if blurry, blank, or unreadable.',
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

export async function parseReceiptBufferWithMeta(params: {
  buffer: Buffer;
  mimeType: string;
  categories?: string[];
  client?: GeminiModelsClient;
  retryDelayMs?: number;
}): Promise<{ data: AIExtractedData; modelUsed: string }> {
  const normalizedMime = (params.mimeType || 'image/jpeg').toLowerCase();
  if (!ALLOWED_RECEIPT_MIMES.has(normalizedMime)) {
    throw new HttpError(
      400,
      'Unsupported file format. Please upload a JPG, PNG, WebP, or PDF receipt.',
    );
  }

  const ai = params.client ?? getGeminiClient();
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
  const { primaryModel, fallbackModel } = getReceiptModelConfig();
  const retryDelayMs = params.retryDelayMs ?? 600;

  const invokeModel = async (modelId: string, withThinking: boolean): Promise<AIExtractedData> => {
    const response = await callWithRetry(
      () =>
        ai.models.generateContent({
          model: modelId,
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
            ...(withThinking
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        }),
      2,
      retryDelayMs,
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new HttpError(
        502,
        'Gemini returned an empty response. Please enter the receipt details manually.',
      );
    }
    return JSON.parse(rawText) as AIExtractedData;
  };

  const runModelWithThinkingRetry = async (modelId: string): Promise<AIExtractedData> => {
    const useThinking = supportsThinkingConfig(modelId);
    try {
      return await invokeModel(modelId, useThinking);
    } catch (err: unknown) {
      if (err instanceof HttpError) throw err;
      const info = extractGeminiErrorInfo(err);
      console.error('[parse-receipt] error', {
        model: modelId,
        status: info.status,
        message: info.message,
      });

      if (info.status === 401 || info.status === 403) {
        throw err;
      }
      if (info.status === 429) {
        const lower = info.message.toLowerCase();
        if (
          !lower.includes('high demand') &&
          !lower.includes('overloaded') &&
          !lower.includes('resource_exhausted')
        ) {
          throw err;
        }
      }

      if (useThinking && info.status === 400) {
        try {
          return await invokeModel(modelId, false);
        } catch (retryErr: unknown) {
          if (retryErr instanceof HttpError) throw retryErr;
          const retryInfo = extractGeminiErrorInfo(retryErr);
          console.error('[parse-receipt] error', {
            model: modelId,
            status: retryInfo.status,
            message: retryInfo.message,
          });
          throw retryErr;
        }
      }

      throw err;
    }
  };

  try {
    const data = await runModelWithThinkingRetry(primaryModel);
    console.log(`[parse-receipt] ok model=${primaryModel} after-fallback=false`);
    return { data, modelUsed: primaryModel };
  } catch (primaryErr: unknown) {
    if (primaryErr instanceof HttpError) throw primaryErr;
    const primaryInfo = extractGeminiErrorInfo(primaryErr);

    if (primaryInfo.status === 401 || primaryInfo.status === 403) {
      throw new HttpError(
        primaryInfo.status,
        'API key authentication failed. Check your API key in Settings > Secrets, or enter the receipt manually.',
      );
    }
    const isQuota429 =
      primaryInfo.status === 429 &&
      !primaryInfo.message.toLowerCase().includes('high demand') &&
      !primaryInfo.message.toLowerCase().includes('overloaded') &&
      !primaryInfo.message.toLowerCase().includes('resource_exhausted');

    if (isQuota429) {
      throw new HttpError(
        429,
        'Receipt reader quota temporarily reached. Please retry or fill in the line manually.',
      );
    }

    let finalInfo = primaryInfo;

    if (
      fallbackModel &&
      fallbackModel !== primaryModel &&
      shouldTryFallbackModel(primaryInfo.status, primaryInfo.message)
    ) {
      try {
        const fallbackData = await runModelWithThinkingRetry(fallbackModel);
        console.log(`[parse-receipt] ok model=${fallbackModel} after-fallback=true`);
        return { data: fallbackData, modelUsed: fallbackModel };
      } catch (fallbackErr: unknown) {
        if (fallbackErr instanceof HttpError) throw fallbackErr;
        finalInfo = extractGeminiErrorInfo(fallbackErr);
        if (finalInfo.status === 401 || finalInfo.status === 403) {
          throw new HttpError(
            finalInfo.status,
            'API key authentication failed. Check your API key in Settings > Secrets, or enter the receipt manually.',
          );
        }
        const isQuota429Fallback =
          finalInfo.status === 429 &&
          !finalInfo.message.toLowerCase().includes('high demand') &&
          !finalInfo.message.toLowerCase().includes('overloaded') &&
          !finalInfo.message.toLowerCase().includes('resource_exhausted');

        if (isQuota429Fallback) {
          throw new HttpError(
            429,
            'Receipt reader quota temporarily reached. Please retry or fill in the line manually.',
          );
        }
      }
    }

    const snippet = finalInfo.message.replace(/\s+/g, ' ').trim().slice(0, 160);
    const causePart = snippet ? `Gemini ${finalInfo.status}: ${snippet}` : `Gemini ${finalInfo.status}`;
    console.error('[parse-receipt] error', {
      status: finalInfo.status,
      message: finalInfo.message,
    });

    if (
      isTemporaryError(primaryErr) ||
      isTemporaryError(finalInfo) ||
      finalInfo.status === 500 ||
      finalInfo.status === 502 ||
      finalInfo.status === 503 ||
      finalInfo.status === 504 ||
      finalInfo.status === 429
    ) {
      throw new HttpError(
        503,
        'The receipt reader is busy right now. Tap Try again in a moment, or fill in the line manually.',
      );
    }

    throw new HttpError(
      500,
      `Unable to read receipt automatically (${causePart}). You can fill in the expense line manually.`,
    );
  }
}

export async function parseReceiptBuffer(params: {
  buffer: Buffer;
  mimeType: string;
  categories?: string[];
  client?: GeminiModelsClient;
  retryDelayMs?: number;
}): Promise<AIExtractedData> {
  const result = await parseReceiptBufferWithMeta(params);
  return result.data;
}

// 5x7 bitmap glyphs for "TEST RECEIPT RM 1.00"
const TINY_FONT: Record<string, string[]> = {
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function buildTestReceiptPngBuffer(): Buffer {
  const text = 'TEST RECEIPT RM 1.00';
  const scale = 2;
  const padX = 10;
  const padY = 10;
  const charStride = 6;
  const width = padX * 2 + text.length * charStride * scale;
  const height = padY * 2 + 7 * scale;

  const rowBytes = 1 + width;
  const raw = Buffer.alloc(rowBytes * height, 255);
  for (let y = 0; y < height; y++) {
    raw[y * rowBytes] = 0; // PNG filter type 0
  }

  for (let i = 0; i < text.length; i++) {
    const glyph = TINY_FONT[text[i]] || TINY_FONT[' '];
    const baseX = padX + i * charStride * scale;
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] === '1') {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = baseX + gx * scale + sx;
              const py = padY + gy * scale + sy;
              raw[py * rowBytes + 1 + px] = 20;
            }
          }
        }
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const idat = deflateSync(raw);
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}
