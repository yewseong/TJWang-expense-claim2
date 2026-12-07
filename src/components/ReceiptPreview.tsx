import { useState } from 'react';
import { FileText, Loader2, Maximize2, X } from 'lucide-react';
import type { Attachment } from '../types';
import { useAuthenticatedObjectUrl } from './AuthenticatedMedia';

function AttachmentCard({
  att,
  compact,
  onZoom,
}: {
  att: Attachment;
  compact: boolean;
  onZoom: (att: Attachment) => void;
}) {
  const isPdf =
    att.mimeType === 'application/pdf' || att.fileName.toLowerCase().endsWith('.pdf');
  const { objectUrl, loading, error } = useAuthenticatedObjectUrl(`/api/files/${att.id}`);

  if (loading) {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-xs text-slate-500 ${
          compact ? 'h-40' : 'h-64'
        }`}
      >
        <Loader2 className="h-5 w-5 animate-spin text-teal-800 mb-1.5" />
        <span className="truncate max-w-[200px] px-2">Loading {att.fileName}...</span>
      </div>
    );
  }

  if (error || !objectUrl) {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-xs text-slate-500 px-3 text-center ${
          compact ? 'h-40' : 'h-64'
        }`}
      >
        <FileText className="h-5 w-5 text-slate-400 mb-1.5" />
        <span>Unable to load {att.fileName}</span>
      </div>
    );
  }

  return (
    <div className="group relative overflow-hidden rounded-md border border-slate-200 bg-white">
      {isPdf ? (
        <div className="flex flex-col">
          <iframe
            src={objectUrl}
            title={att.fileName}
            className={`w-full border-0 ${compact ? 'h-48' : 'h-72'}`}
          />
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
            <span className="truncate max-w-[200px]">{att.fileName}</span>
            <button
              type="button"
              onClick={() => onZoom(att)}
              className="inline-flex items-center gap-1 font-medium text-teal-800 hover:underline whitespace-nowrap"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Expand PDF
            </button>
          </div>
        </div>
      ) : (
        <div className="relative">
          <img
            src={objectUrl}
            alt={att.fileName}
            referrerPolicy="no-referrer"
            onClick={() => onZoom(att)}
            className={`w-full cursor-zoom-in object-contain bg-slate-50 ${
              compact ? 'max-h-56' : 'max-h-80'
            }`}
          />
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
            <span className="truncate max-w-[180px]">{att.fileName}</span>
            <button
              type="button"
              onClick={() => onZoom(att)}
              className="inline-flex items-center gap-1 font-medium text-teal-800 hover:underline whitespace-nowrap"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Enlarge
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ZoomedAttachmentModal({
  att,
  onClose,
}: {
  att: Attachment;
  onClose: () => void;
}) {
  const isPdf =
    att.mimeType === 'application/pdf' || att.fileName.toLowerCase().endsWith('.pdf');
  const { objectUrl, loading } = useAuthenticatedObjectUrl(`/api/files/${att.id}`);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
      onClick={onClose}
    >
      <div
        className="relative max-h-[90vh] w-full max-w-3xl overflow-auto rounded-lg bg-white p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between border-b border-slate-200 pb-2">
          <span className="text-sm font-medium text-slate-900 truncate pr-4">
            {att.fileName}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close receipt preview"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {loading || !objectUrl ? (
          <div className="flex h-64 items-center justify-center text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin mr-2 text-teal-800" />
            Loading full receipt...
          </div>
        ) : isPdf ? (
          <iframe
            src={objectUrl}
            title={att.fileName}
            className="h-[75vh] w-full rounded border border-slate-200"
          />
        ) : (
          <img
            src={objectUrl}
            alt={att.fileName}
            referrerPolicy="no-referrer"
            className="mx-auto max-h-[75vh] w-auto object-contain"
          />
        )}
      </div>
    </div>
  );
}

export function ReceiptPreview({
  attachments,
  compact = false,
}: {
  attachments: Attachment[];
  compact?: boolean;
}) {
  const [zoomed, setZoomed] = useState<Attachment | null>(null);

  if (!attachments || attachments.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
        <FileText className="h-5 w-5 text-slate-400 mb-1.5" />
        <span>No receipt attached</span>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-2">
        {attachments.map((att) => (
          <AttachmentCard key={att.id} att={att} compact={compact} onZoom={setZoomed} />
        ))}
      </div>

      {zoomed && <ZoomedAttachmentModal att={zoomed} onClose={() => setZoomed(null)} />}
    </>
  );
}
