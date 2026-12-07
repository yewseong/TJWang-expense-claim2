import type { AIExtractedData } from '../types';

export interface ParseReceiptResult {
  data?: AIExtractedData;
  error?: string;
}

/**
 * Calls the server-side Gemini Flash endpoint (/api/parse-receipt) to extract
 * structured receipt data and per-field confidence scores.
 */
export async function parseReceiptWithAI(params: {
  base64Data: string;
  mimeType: string;
  categories: string[];
}): Promise<ParseReceiptResult> {
  try {
    const response = await fetch('/api/parse-receipt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    const json = (await response.json()) as { data?: AIExtractedData; error?: string };

    if (!response.ok) {
      return {
        error:
          json.error ||
          'Unable to read receipt automatically. Please fill in the line manually.',
      };
    }

    if (!json.data) {
      return {
        error: 'No structured data returned from receipt reader. Please fill in manually.',
      };
    }

    return { data: json.data };
  } catch {
    return {
      error: 'Network error contacting receipt reader. You can still fill in the line manually.',
    };
  }
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file'));
    reader.readAsDataURL(file);
  });
}
