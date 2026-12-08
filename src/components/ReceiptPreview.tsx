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
        className={`flex flex-col items-center justify-center rounded-[12px] border border-separator bg-canvas text-[12px] text-label-secondary ${
          compact ? 'h-40' : 'h-64'
        }`}
      >
        <Loader2 className="h-5 w-5 animate-spin text-accent mb-1.5" />
        <span className="truncate max-w-[200px] px-2">Loading {att.fileName}...</span>
      </div>
    );
  }

  if (error || !objectUrl) {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-[12px] border border-separator bg-canvas text-[12px] text-label-secondary px-3 text-center ${
          compact ? 'h-40' : 'h-64'
        }`}
      >
        <FileText className="h-5 w-5 text-label-tertiary mb-1.5" strokeWidth={1.75} />
        <span>Unable to load {att.fileName}</span>
      </div>
    );
  }

  return (
    <div className="group relative overflow-hidden rounded-[12px] border border-separator/70 bg-surface">
      {isPdf ? (
        <div className="flex flex-col">
          <iframe
            src={objectUrl}
            title={att.fileName}
            className={`w-full border-0 ${compact ? 'h-48' : 'h-72'}`}
          />
          <div className="flex items-center justify-between border-t border-separator/60 bg-canvas px-3 py-2 text-[12px] text-label-secondary">
            <span className="truncate max-w-[200px]">{att.fileName}</span>
            <button
              type="button"
              onClick={() => onZoom(att)}
              className="inline-flex items-center gap-1 font-medium text-accent hover:underline whitespace-nowrap"
            >
              <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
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
            className={`w-full cursor-zoom-in object-contain bg-canvas ${
              compact ? 'max-h-56' : 'max-h-80'
            }`}
          />
          <div className="flex items-center justify-between border-t border-separator/60 bg-canvas px-3 py-2 text-[12px] text-label-secondary">
            <span className="truncate max-w-[180px]">{att.fileName}</span>
            <button
              type="button"
              onClick={() => onZoom(att)}
              className="inline-flex items-center gap-1 font-medium text-accent hover:underline whitespace-nowrap"
            >
              <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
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
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40 backdrop-blur-sm md:p-4"
      onClick={onClose}
    >
      <div
        className="relative max-h-[90vh] w-full max-w-3xl overflow-auto rounded-t-[24px] md:rounded-[24px] bg-surface p-5 md:p-6 shadow-2xl pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="md:hidden flex justify-center pb-3">
          <span className="h-1 w-10 rounded-full bg-separator" aria-hidden="true" />
        </div>
        <div className="mb-4 flex items-center justify-between border-b border-separator/60 pb-3">
          <span className="text-[15px] font-semibold text-label truncate pr-4">
            {att.fileName}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-label-secondary hover:bg-fill hover:text-label transition-colors"
            aria-label="Close receipt preview"
          >
            <X className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </div>
        {loading || !objectUrl ? (
          <div className="flex h-64 items-center justify-center text-[14px] text-label-secondary">
            <Loader2 className="h-5 w-5 animate-spin mr-2 text-accent" />
            Loading full receipt...
          </div>
        ) : isPdf ? (
          <iframe
            src={objectUrl}
            title={att.fileName}
            className="h-[75vh] w-full rounded-[12px] border border-separator/60"
          />
        ) : (
          <img
            src={objectUrl}
            alt={att.fileName}
            referrerPolicy="no-referrer"
            className="mx-auto max-h-[75vh] w-auto object-contain rounded-[12px]"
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
      <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-separator bg-canvas px-4 py-6 text-center text-[12px] text-label-secondary">
        <FileText className="h-5 w-5 text-label-tertiary mb-1.5" strokeWidth={1.75} />
        <span>No receipt attached</span>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-2.5">
        {attachments.map((att) => (
          <AttachmentCard key={att.id} att={att} compact={compact} onZoom={setZoomed} />
        ))}
      </div>

      {zoomed && <ZoomedAttachmentModal att={zoomed} onClose={() => setZoomed(null)} />}
    </>
  );
}
