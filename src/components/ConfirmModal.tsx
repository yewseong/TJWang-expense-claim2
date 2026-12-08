import { useState, useEffect } from 'react';
import { X } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger' | 'amber';
  requireReason?: boolean;
  optionalComment?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  onConfirm: (comment: string) => void;
  onClose: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  variant = 'primary',
  requireReason = false,
  optionalComment = false,
  reasonLabel = 'Reason / Comment',
  reasonPlaceholder = 'Enter your note here...',
  onConfirm,
  onClose,
}: ConfirmModalProps) {
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setComment('');
      setError('');
    }
  }, [open]);

  if (!open) return null;

  const btnStyle =
    variant === 'danger'
      ? 'apple-btn-danger'
      : variant === 'amber'
        ? 'apple-btn-warning'
        : 'apple-btn-primary';

  const handleSubmit = () => {
    if (requireReason && !comment.trim()) {
      setError('Please enter a reason before continuing.');
      return;
    }
    onConfirm(comment.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40 backdrop-blur-sm p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full md:max-w-md max-h-[90vh] overflow-y-auto rounded-t-[24px] md:rounded-[24px] bg-surface shadow-2xl pb-safe md:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="md:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-separator" />
        </div>

        <div className="flex items-start justify-between border-b border-separator/60 px-6 py-4">
          <h3 className="type-headline text-label min-w-0 pr-2">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-fill text-label-secondary hover:text-label transition-colors shrink-0"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <p className="text-[15px] text-label-secondary leading-relaxed">{description}</p>

          {(requireReason || optionalComment) && (
            <div>
              <label className="block text-[14px] font-medium text-label mb-1.5">
                {reasonLabel}
                {requireReason && <span className="text-danger ml-1">*</span>}
              </label>
              <textarea
                rows={3}
                value={comment}
                onChange={(e) => {
                  setComment(e.target.value);
                  setError('');
                }}
                placeholder={reasonPlaceholder}
                className="apple-textarea"
              />
              {error && <p className="mt-1.5 text-[12px] font-medium text-danger">{error}</p>}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-separator/60 bg-canvas/60 px-6 py-4 md:rounded-b-[24px]">
          <button
            type="button"
            onClick={onClose}
            className="apple-btn-secondary"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className={btnStyle}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
