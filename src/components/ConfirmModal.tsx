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
      ? 'bg-red-700 hover:bg-red-800 text-white'
      : variant === 'amber'
        ? 'bg-amber-600 hover:bg-amber-700 text-white'
        : 'bg-teal-800 hover:bg-teal-900 text-white';

  const handleSubmit = () => {
    if (requireReason && !comment.trim()) {
      setError('Please enter a reason before continuing.');
      return;
    }
    onConfirm(comment.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <h3 className="text-base font-semibold text-slate-900 min-w-0 pr-2">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <p className="text-sm text-slate-600 leading-relaxed">{description}</p>

          {(requireReason || optionalComment) && (
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-1.5">
                {reasonLabel}
                {requireReason && <span className="text-red-600 ml-1">*</span>}
              </label>
              <textarea
                rows={3}
                value={comment}
                onChange={(e) => {
                  setComment(e.target.value);
                  setError('');
                }}
                placeholder={reasonPlaceholder}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
              />
              {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-3 rounded-b-lg">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className={`rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors ${btnStyle}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
