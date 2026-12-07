import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';
const RECEIPT_MODEL = process.env.GEMINI_RECEIPT_MODEL?.trim() || 'gemini-4-hydrogen';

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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.post('/api/parse-receipt', async (req, res) => {
    try {
      const { base64Data, mimeType, categories } = req.body as {
        base64Data?: string;
        mimeType?: string;
        categories?: string[];
      };

      if (!base64Data || typeof base64Data !== 'string') {
        res.status(400).json({ error: 'Receipt file data is required.' });
        return;
      }

      const allowedMimeTypes = [
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/webp',
        'application/pdf',
      ];
      const normalizedMime = (mimeType || 'image/jpeg').toLowerCase();
      if (!allowedMimeTypes.includes(normalizedMime)) {
        res.status(400).json({
          error: 'Unsupported file format. Please upload a JPG, PNG, WebP, or PDF receipt.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Receipt AI service is not configured. Please check GEMINI_API_KEY in Settings > Secrets, or fill in the line manually.',
        });
        return;
      }

      const categoryList =
        Array.isArray(categories) && categories.length > 0
          ? categories.join(', ')
          : 'Travel – Mileage, Travel – Tolls & Parking, Travel – Transport, Travel – Airfare & Accommodation, Meals & Refreshments, Entertainment, Postage & Courier, Printing & Stationery, Telephone & Internet, Professional & Filing Fees, Training & Subscriptions, Medical, Miscellaneous';

      const promptText = `You are an expert Malaysian accounting clerk extracting structured data from a staff out-of-pocket expense receipt or tax invoice.
Configured expense categories: [${categoryList}].

Instructions:
1. Extract merchant, receiptNo, receiptDate (strictly YYYY-MM-DD), currency (3-letter code, default MYR for RM/Malaysian receipts), totalAmount, sstAmount (0 if none), sstRegistrationNo (empty string if none), eInvoiceUuid (Malaysian LHDN MyInvois UUID if shown, else empty string), suggestedCategory (must match one of the configured categories exactly), and a concise description.
2. Set isReadable to false if the image is too blurry, dark, cropped, or not a receipt/invoice.
3. Provide honest confidence scores between 0.0 and 1.0 for every field. If a field is partially obscured, guessed, or missing on the receipt, give it a lower confidence (< 0.8) so the staff member knows to double-check it.`;

      const cleanBase64 = base64Data.includes(',')
        ? base64Data.split(',')[1]
        : base64Data;

      const supportsThinkingLevel = /^gemini-(3|4)/i.test(RECEIPT_MODEL);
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
        res.status(502).json({
          error: 'Gemini returned an empty response. Please enter the receipt details manually.',
        });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({ data: parsed });
    } catch (err: unknown) {
      const errorObj = err as { status?: number; message?: string };
      console.error('[parse-receipt] error:', errorObj?.message || err);
      const status = errorObj?.status || 500;
      if (status === 403 || status === 401) {
        res.status(status).json({
          error:
            'API key authentication failed. Check your API key in Settings > Secrets, or enter the receipt manually.',
        });
        return;
      }
      if (status === 429) {
        res.status(429).json({
          error: 'Receipt reader quota temporarily reached. Please retry or fill in the line manually.',
        });
        return;
      }
      res.status(500).json({
        error:
          'Unable to read receipt automatically right now. You can fill in the expense line manually.',
      });
    }
  });

  if (isProduction) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Wang Group Staff Claims Portal listening on http://localhost:${PORT}`);
  });
}

startServer();
