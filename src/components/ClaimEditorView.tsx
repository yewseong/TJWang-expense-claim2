import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  Plus,
  Trash2,
  Upload,
  ArrowLeft,
  Info,
} from 'lucide-react';
import type {
  AIConfidence,
  CategoryGLMapping,
  Claim,
  ClaimLine,
  GLAccount,
  PortalDatabase,
  User,
} from '../types';
import * as db from '../services/db';
import { compressReceiptImage } from '../services/imageCompression';
import { evaluateLineFlags, recomputeClaimTotals } from '../domain/checks';
import { getLineOverLimitInfo, getOverLimitLines } from '../domain/approvedAmounts';
import { currentMonthISO, formatRM, todayISO } from '../domain/formatters';
import { computeApprovalRoute } from '../domain/routing';
import { FlagBadge } from './StatusBadge';
import { ReceiptPreview } from './ReceiptPreview';
import { ConfirmModal } from './ConfirmModal';

interface ClaimEditorViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  existingClaim?: Claim;
  onSaved: (claim: Claim) => void | Promise<void>;
  onCancel: () => void;
}

function createEmptyLine(
  mappings: CategoryGLMapping[],
  glAccounts: GLAccount[],
  companyId: string,
  defaultCategoryId: string,
): ClaimLine {
  const defaultGlId = db.getDefaultGLForCategory(
    mappings,
    glAccounts,
    companyId,
    defaultCategoryId,
  );
  return {
    id: db.uid('ln'),
    receiptDate: todayISO(),
    merchant: '',
    receiptNo: '',
    description: '',
    categoryId: defaultCategoryId,
    glAccountId: defaultGlId,
    currency: 'MYR',
    amount: 0,
    approvedAmount: null,
    amountDecisions: [],
    sstAmount: 0,
    sstRegNo: '',
    eInvoiceUuid: '',
    attachments: [],
    noReceipt: false,
    noReceiptReason: '',
    aiExtracted: null,
    aiConfidence: null,
    aiConfirmed: true,
    flags: [],
  };
}

export function ClaimEditorView({
  currentUser,
  snapshot,
  existingClaim,
  onSaved,
  onCancel,
}: ClaimEditorViewProps) {
  const activeCategories = snapshot.categories.filter((c) => c.active);
  const nonMileageCategories = activeCategories.filter((c) => !c.isMileage);
  const mealsCategory = nonMileageCategories.find(
    (c) => c.id === 'cat-meals' || c.name.trim().toLowerCase() === 'meals & refreshments',
  );
  const defaultCatId =
    mealsCategory?.id || nonMileageCategories[0]?.id || activeCategories[0]?.id || 'cat-meals';

  const [draftClaimId] = useState(() => existingClaim?.id || db.uid('clm'));
  const [title, setTitle] = useState(
    existingClaim?.title || `${currentMonthISO()} Staff Expense Claim`,
  );
  const [claimMonth, setClaimMonth] = useState(
    existingClaim?.claimMonth || currentMonthISO(),
  );
  const [lines, setLines] = useState<ClaimLine[]>(() =>
    existingClaim && existingClaim.lines.length > 0
      ? existingClaim.lines.map((l) => ({ ...l, attachments: [...l.attachments] }))
      : [
          createEmptyLine(
            snapshot.categoryGlMappings,
            snapshot.glAccounts,
            currentUser.companyId,
            defaultCatId,
          ),
        ],
  );

  // Track AI scanning state & errors per lineId
  const [scanningLineIds, setScanningLineIds] = useState<Record<string, boolean>>({});
  const [aiMessages, setAiMessages] = useState<
    Record<string, { type: 'error' | 'unreadable' | 'success'; text: string }>
  >({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmOverLimitOpen, setConfirmOverLimitOpen] = useState(false);

  const claimIdForCheck = existingClaim?.id || draftClaimId;

  const evaluatedLines = useMemo(() => {
    return lines.map((line) => ({
      ...line,
      flags: evaluateLineFlags({
        line,
        currentClaimId: claimIdForCheck,
        currentClaimLines: lines,
        employeeId: currentUser.id,
        allClaims: snapshot.claims,
        categories: snapshot.categories,
        settings: snapshot.settings,
      }),
    }));
  }, [lines, claimIdForCheck, currentUser.id, snapshot]);

  const { totalAmount, totalSst } = useMemo(
    () => recomputeClaimTotals(evaluatedLines),
    [evaluatedLines],
  );

  const previewRoute = useMemo(() => {
    if (existingClaim?.status === 'RETURNED' && existingClaim.routeSnapshot.length > 0) {
      return existingClaim.routeSnapshot;
    }
    return computeApprovalRoute({
      claimTotal: totalAmount,
      claimant: currentUser,
      departments: snapshot.departments,
      users: snapshot.users,
      settings: snapshot.settings,
    });
  }, [existingClaim, totalAmount, currentUser, snapshot]);

  const updateLine = (lineId: string, patch: Partial<ClaimLine>) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const next = { ...l, ...patch };
        return next;
      }),
    );
  };

  const handleCategoryChange = (lineId: string, newCatId: string) => {
    const cat = snapshot.categories.find((c) => c.id === newCatId);
    const defaultGl = db.getDefaultGLForCategory(
      snapshot.categoryGlMappings,
      snapshot.glAccounts,
      currentUser.companyId,
      newCatId,
    );
    const rate = snapshot.settings.mileageRatePerKm;

    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        if (cat?.isMileage) {
          const km = l.mileageKm || 0;
          return {
            ...l,
            categoryId: newCatId,
            glAccountId: defaultGl || l.glAccountId,
            currency: 'MYR',
            noReceipt: false,
            noReceiptReason: '',
            mileageKm: km,
            mileageRateApplied: rate,
            amount: Number((km * rate).toFixed(2)),
            sstAmount: 0,
            merchant: l.merchant || 'Mileage Reimbursement',
          };
        }
        return {
          ...l,
          categoryId: newCatId,
          glAccountId: defaultGl || l.glAccountId,
          mileageKm: undefined,
          mileageRateApplied: undefined,
        };
      }),
    );
  };

  const handleMileageKmChange = (lineId: string, kmValue: number) => {
    const safeKm = Number.isFinite(kmValue) && kmValue >= 0 ? kmValue : 0;
    const rate = snapshot.settings.mileageRatePerKm;
    updateLine(lineId, {
      mileageKm: safeKm,
      mileageRateApplied: rate,
      amount: Number((safeKm * rate).toFixed(2)),
      sstAmount: 0,
    });
  };

  const handleFileUpload = async (lineId: string, file: File | null) => {
    if (!file) return;
    setFormError('');
    setScanningLineIds((prev) => ({ ...prev, [lineId]: true }));
    setAiMessages((prev) => {
      const copy = { ...prev };
      delete copy[lineId];
      return copy;
    });

    try {
      const compressedFile = await compressReceiptImage(file);
      const uploadRes = await db.uploadClaimAttachment({
        claimId: draftClaimId,
        lineId,
        file: compressedFile,
        parseAi: true,
        categories: activeCategories.map((c) => c.name),
      });

      setLines((prev) =>
        prev.map((l) =>
          l.id === lineId
            ? {
                ...l,
                attachments: [...l.attachments, uploadRes.attachment],
                noReceipt: false,
              }
            : l,
        ),
      );

      setScanningLineIds((prev) => ({ ...prev, [lineId]: false }));

      if (uploadRes.aiError || !uploadRes.aiData) {
        setAiMessages((prev) => ({
          ...prev,
          [lineId]: {
            type: 'error',
            text:
              uploadRes.aiError ||
              'Receipt uploaded. Could not extract receipt automatically — please fill in the fields manually.',
          },
        }));
        return;
      }

      const ai = uploadRes.aiData;
      if (!ai.isReadable) {
        setAiMessages((prev) => ({
          ...prev,
          [lineId]: {
            type: 'unreadable',
            text: 'Receipt image appears unreadable or blurry. Please retake a clearer photo or fill in manually.',
          },
        }));
        updateLine(lineId, {
          aiExtracted: ai,
          aiConfidence: ai.confidence,
          aiConfirmed: false,
        });
        return;
      }

      // Match suggested category
      const matchedCat = activeCategories.find(
        (c) => c.name.toLowerCase() === (ai.suggestedCategory || '').trim().toLowerCase(),
      );
      const catId = matchedCat?.id;
      const mappedGl = catId
        ? db.getDefaultGLForCategory(
            snapshot.categoryGlMappings,
            snapshot.glAccounts,
            currentUser.companyId,
            catId,
          )
        : undefined;

      setLines((prev) =>
        prev.map((l) => {
          if (l.id !== lineId) return l;
          return {
            ...l,
            merchant: ai.merchant || l.merchant,
            receiptNo: ai.receiptNo || l.receiptNo,
            receiptDate:
              ai.receiptDate && /^\d{4}-\d{2}-\d{2}$/.test(ai.receiptDate)
                ? ai.receiptDate
                : l.receiptDate,
            currency: (ai.currency || 'MYR').toUpperCase(),
            amount: Number.isFinite(ai.totalAmount) ? Number(ai.totalAmount) : l.amount,
            sstAmount: Number.isFinite(ai.sstAmount) ? Number(ai.sstAmount) : 0,
            sstRegNo: ai.sstRegistrationNo || '',
            eInvoiceUuid: ai.eInvoiceUuid || '',
            description: ai.description || l.description,
            categoryId: catId && !matchedCat?.isMileage ? catId : l.categoryId,
            glAccountId: mappedGl && !matchedCat?.isMileage ? mappedGl : l.glAccountId,
            aiExtracted: ai,
            aiConfidence: ai.confidence,
            aiConfirmed: false,
          };
        }),
      );

      setAiMessages((prev) => ({
        ...prev,
        [lineId]: {
          type: 'success',
          text: 'Receipt uploaded and scanned by Gemini Flash. Fields below 80% confidence are highlighted in amber — please review and confirm.',
        },
      }));
    } catch (err: unknown) {
      setScanningLineIds((prev) => ({ ...prev, [lineId]: false }));
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : typeof err === 'string' && err.trim()
            ? err
            : 'Failed to upload receipt. Please check your connection and try again.';
      setAiMessages((prev) => ({
        ...prev,
        [lineId]: {
          type: 'error',
          text: message,
        },
      }));
    }
  };

  const handleReRead = async (lineId: string, attachmentId: string) => {
    if (!attachmentId) return;
    setFormError('');
    setScanningLineIds((prev) => ({ ...prev, [lineId]: true }));
    try {
      const res = await db.readClaimAttachment({
        claimId: draftClaimId,
        lineId,
        attachmentId,
        categories: activeCategories.map((c) => c.name),
      });

      setScanningLineIds((prev) => ({ ...prev, [lineId]: false }));

      if (res.aiError || !res.aiData) {
        setAiMessages((prev) => ({
          ...prev,
          [lineId]: {
            type: 'error',
            text:
              res.aiError ||
              'Receipt uploaded. Could not extract receipt automatically — please fill in the fields manually.',
          },
        }));
        return;
      }

      const ai = res.aiData;
      if (!ai.isReadable) {
        setAiMessages((prev) => ({
          ...prev,
          [lineId]: {
            type: 'unreadable',
            text: 'Receipt image appears unreadable or blurry. Please retake a clearer photo or fill in manually.',
          },
        }));
        updateLine(lineId, {
          aiExtracted: ai,
          aiConfidence: ai.confidence,
          aiConfirmed: false,
        });
        return;
      }

      const matchedCat = activeCategories.find(
        (c) => c.name.toLowerCase() === (ai.suggestedCategory || '').trim().toLowerCase(),
      );
      const catId = matchedCat?.id;
      const mappedGl = catId
        ? db.getDefaultGLForCategory(
            snapshot.categoryGlMappings,
            snapshot.glAccounts,
            currentUser.companyId,
            catId,
          )
        : undefined;

      setLines((prev) =>
        prev.map((l) => {
          if (l.id !== lineId) return l;
          return {
            ...l,
            merchant: ai.merchant || l.merchant,
            receiptNo: ai.receiptNo || l.receiptNo,
            receiptDate:
              ai.receiptDate && /^\d{4}-\d{2}-\d{2}$/.test(ai.receiptDate)
                ? ai.receiptDate
                : l.receiptDate,
            currency: (ai.currency || 'MYR').toUpperCase(),
            amount: Number.isFinite(ai.totalAmount) ? Number(ai.totalAmount) : l.amount,
            sstAmount: Number.isFinite(ai.sstAmount) ? Number(ai.sstAmount) : 0,
            sstRegNo: ai.sstRegistrationNo || '',
            eInvoiceUuid: ai.eInvoiceUuid || '',
            description: ai.description || l.description,
            categoryId: catId && !matchedCat?.isMileage ? catId : l.categoryId,
            glAccountId: mappedGl && !matchedCat?.isMileage ? mappedGl : l.glAccountId,
            aiExtracted: ai,
            aiConfidence: ai.confidence,
            aiConfirmed: false,
          };
        }),
      );

      setAiMessages((prev) => {
        const copy = { ...prev };
        delete copy[lineId];
        return copy;
      });
    } catch (err: unknown) {
      setScanningLineIds((prev) => ({ ...prev, [lineId]: false }));
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Failed to read receipt. Please try again.';
      setAiMessages((prev) => ({
        ...prev,
        [lineId]: {
          type: 'error',
          text: message,
        },
      }));
    }
  };

  const removeAttachment = (lineId: string, attId: string) => {
    setLines((prev) =>
      prev.map((l) =>
        l.id === lineId
          ? { ...l, attachments: l.attachments.filter((a) => a.id !== attId) }
          : l,
      ),
    );
  };

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      createEmptyLine(
        snapshot.categoryGlMappings,
        snapshot.glAccounts,
        currentUser.companyId,
        defaultCatId,
      ),
    ]);
  };

  const removeLine = (lineId: string) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((l) => l.id !== lineId));
  };

  const validateForSubmit = (): string | null => {
    if (!title.trim()) return 'Please provide a claim title.';
    if (evaluatedLines.length === 0) return 'Add at least one expense line.';

    for (let i = 0; i < evaluatedLines.length; i++) {
      const l = evaluatedLines[i];
      const num = i + 1;
      const cat = snapshot.categories.find((c) => c.id === l.categoryId);
      if (!l.receiptDate) return `Line ${num}: Receipt date is required.`;
      if (!l.merchant.trim()) return `Line ${num}: Merchant / payee is required.`;
      if (!l.description.trim()) return `Line ${num}: Description is required.`;
      if (!Number.isFinite(l.amount) || l.amount <= 0) {
        return `Line ${num}: Amount must be greater than RM 0.00.`;
      }
      if (!cat?.isMileage && l.attachments.length === 0 && (!l.noReceipt || !l.noReceiptReason.trim())) {
        return `Line ${num}: Attach a receipt, or tick "No receipt" and enter a declaration reason.`;
      }
      if (l.aiExtracted && !l.aiConfirmed) {
        return `Line ${num}: Please tick "Confirm scanned receipt details" after reviewing AI-prefilled values.`;
      }
    }
    return null;
  };

  const overLimitLines = useMemo(
    () => getOverLimitLines({ lines: evaluatedLines }, snapshot.categories),
    [evaluatedLines, snapshot.categories],
  );

  const performSave = async (submit: boolean) => {
    if (saving) return;
    setSaving(true);
    setFormError('');
    try {
      const saved = await db.saveOrSubmitClaim({
        existingClaimId: existingClaim?.id,
        draftClaimId,
        title,
        claimMonth,
        lines: evaluatedLines,
        submit,
      });
      await onSaved(saved);
    } catch (err: unknown) {
      setFormError((err as Error)?.message || 'Could not save — check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = (submit: boolean) => {
    setFormError('');
    if (submit) {
      const err = validateForSubmit();
      if (err) {
        setFormError(err);
        return;
      }
      if (overLimitLines.length > 0) {
        setConfirmOverLimitOpen(true);
        return;
      }
    }

    void performSave(submit);
  };

  const anyUploading = Object.values(scanningLineIds).some(Boolean);

  const lowConfidence = (conf: AIConfidence | null | undefined, key: keyof AIConfidence) => {
    if (!conf) return false;
    const val = conf[key];
    return typeof val === 'number' && val < 0.8;
  };

  const fieldTone = (isLow: boolean) =>
    isLow ? '!border-warning !bg-warning-tint/40' : '';

  const isReturnedEdit = existingClaim?.status === 'RETURNED';

  return (
    <div className="max-w-[760px] mx-auto space-y-8 md:space-y-10 pb-20">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onCancel}
            className="mt-0.5 shrink-0 h-10 w-10 inline-flex items-center justify-center rounded-full bg-fill text-label hover:bg-separator/60 transition-colors"
            aria-label="Back"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="type-large-title text-label break-words">
              {existingClaim
                ? `${isReturnedEdit ? 'Correct & Resubmit' : 'Edit Draft'} · ${existingClaim.claimNo}`
                : 'New Staff Expense Claim'}
            </h1>
            <p className="mt-1.5 type-callout">
              Upload or photograph receipts for automatic Gemini Flash extraction, then review and submit.
            </p>
          </div>
        </div>

        <div className="w-full sm:w-auto sm:text-right">
          <div className="type-caption text-label-secondary">Claim Total</div>
          <div className="text-[28px] leading-[34px] md:text-[34px] md:leading-[40px] font-semibold text-label tabular-nums">
            {formatRM(totalAmount)}
          </div>
          {totalSst > 0 && (
            <div className="text-[12px] text-label-secondary tabular-nums">
              Incl. SST {formatRM(totalSst)}
            </div>
          )}
        </div>
      </div>

      {/* Returned Comment Banner */}
      {isReturnedEdit && existingClaim && (
        <div className="rounded-[18px] bg-warning-tint p-5 text-[14px] text-label">
          <div className="font-semibold text-warning">Returned for Correction</div>
          <p className="mt-1">
            {existingClaim.approvalHistory
              .slice()
              .reverse()
              .find((h) => h.action === 'RETURNED')?.comment ||
              'Please review and update your claim details before resubmitting.'}
          </p>
          <p className="mt-1.5 text-[12px] text-warning">
            Resubmitting keeps the original approval route snapshotted on initial submission.
          </p>
        </div>
      )}

      {/* Claim Header Details */}
      <div className="apple-card p-5 md:p-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="sm:col-span-2">
          <label className="block text-[14px] font-medium text-label mb-1.5">
            Claim Title / Purpose *
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. December 2026 Client Fieldwork Expenses"
            className="apple-input"
          />
        </div>
        <div>
          <label className="block text-[14px] font-medium text-label mb-1.5">
            Claim Month *
          </label>
          <input
            type="month"
            value={claimMonth}
            onChange={(e) => setClaimMonth(e.target.value)}
            className="apple-input tabular-nums"
          />
        </div>
      </div>

      {/* Live Approval Route Preview */}
      <div className="apple-card p-5">
        <div className="flex flex-col gap-1 mb-3">
          <div className="flex items-center gap-1.5 text-[14px] font-semibold text-label whitespace-nowrap">
            <Info className="h-4 w-4 text-accent shrink-0" strokeWidth={1.75} />
            <span>Approval route</span>
          </div>
          <div className="text-[13px] text-label-secondary tabular-nums">
            Threshold{' '}
            {formatRM(
              isReturnedEdit && existingClaim?.thresholdSnapshot !== null
                ? existingClaim.thresholdSnapshot
                : snapshot.settings.approvalThreshold,
            )}
          </div>
          <div className="text-[13px] text-label-secondary">
            {totalAmount >=
            (isReturnedEdit && existingClaim?.thresholdSnapshot !== null
              ? existingClaim.thresholdSnapshot
              : snapshot.settings.approvalThreshold)
              ? 'At/above threshold — includes Company Head'
              : 'Below threshold — skips Company Head'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          {previewRoute.map((step, idx) => (
            <div key={step.stepIndex} className="flex items-center gap-2 min-w-0 max-w-full">
              {idx > 0 && <span className="text-label-tertiary shrink-0">→</span>}
              <span
                className={`min-w-0 break-words rounded-full px-3 py-1 ${
                  step.state === 'SKIPPED'
                    ? 'bg-fill text-label-secondary line-through'
                    : 'bg-info-tint text-accent font-medium'
                }`}
                title={step.skipReason || step.assignedLabel}
              >
                {step.assignedLabel}
                {step.state === 'SKIPPED' && step.skipReason ? ` (${step.skipReason})` : ''}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Expense Lines */}
      <div className="space-y-6">
        {evaluatedLines.map((line, index) => {
          const cat = snapshot.categories.find((c) => c.id === line.categoryId);
          const isMileage = Boolean(cat?.isMileage);
          const isScanning = Boolean(scanningLineIds[line.id]);
          const aiMsg = aiMessages[line.id];
          const overLimitInfo = getLineOverLimitInfo(line, snapshot.categories);

          return (
            <div
              key={line.id}
              className="apple-card overflow-hidden"
            >
              {/* Line Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator/60 bg-canvas/50 px-5 py-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-semibold text-label">
                    Expense Line {index + 1}
                  </span>
                  {line.flags.map((f, idx) => (
                    <FlagBadge key={`${f.code}-${idx}`} flag={f} />
                  ))}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-[17px] font-semibold text-label tabular-nums">
                    {formatRM(line.amount)}
                  </span>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeLine(line.id)}
                      className="rounded-full p-2 text-label-secondary hover:bg-danger-tint hover:text-danger transition-colors"
                      title="Remove line"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  )}
                </div>
              </div>

              <div className="p-5 md:p-6 space-y-5">
                {/* Receipt Upload / Take Photo Controls (or Mileage note) */}
                {!isMileage ? (
                  <div className="space-y-3">
                    <div className="rounded-[18px] border-2 border-dashed border-separator bg-canvas/60 hover:border-accent transition-colors p-5 md:p-6 text-center space-y-3">
                      <Camera className="h-8 w-8 text-label-tertiary mx-auto" strokeWidth={1.5} />
                      <div className="space-y-1">
                        <div className="text-[15px] font-semibold text-label">
                          Take photo or upload receipt
                        </div>
                        <p className="text-[13px] text-label-secondary">
                          Snap or upload your receipt — we&apos;ll fill in the details for you.
                        </p>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:flex-wrap items-center justify-center gap-3 pt-1">
                        <label className="apple-btn-primary w-full sm:w-auto cursor-pointer">
                          <Camera className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                          <span>Take photo</span>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="hidden"
                            onChange={(e) => {
                              handleFileUpload(line.id, e.target.files?.[0] || null);
                              e.target.value = '';
                            }}
                          />
                        </label>

                        <label className="apple-btn-secondary w-full sm:w-auto cursor-pointer">
                          <Upload className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                          <span>Upload file (JPG / PNG / PDF)</span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,application/pdf"
                            className="hidden"
                            onChange={(e) => {
                              handleFileUpload(line.id, e.target.files?.[0] || null);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    <label className="inline-flex items-center gap-2.5 text-[14px] text-label cursor-pointer min-h-[44px]">
                      <input
                        type="checkbox"
                        checked={line.noReceipt}
                        onChange={(e) =>
                          updateLine(line.id, { noReceipt: e.target.checked })
                        }
                        className="h-4 w-4 rounded accent-accent"
                      />
                      <span>No receipt available</span>
                    </label>

                    {isScanning && (
                      <div className="flex items-center gap-2.5 rounded-[12px] bg-info-tint px-4 py-3 text-[14px] text-accent">
                        <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                        <span>Reading receipt with Gemini Flash... extracting merchant, date, SST, and total.</span>
                      </div>
                    )}

                    {aiMsg && (
                      <div
                        className={`rounded-[12px] px-4 py-3 text-[14px] flex items-center justify-between gap-3 ${
                          aiMsg.type === 'success'
                            ? 'bg-success-tint text-success'
                            : aiMsg.type === 'unreadable'
                              ? 'bg-warning-tint text-warning'
                              : 'bg-danger-tint text-danger'
                        }`}
                      >
                        <span>{aiMsg.text}</span>
                        {aiMsg.type === 'error' && line.attachments.length > 0 && (
                          <button
                            type="button"
                            disabled={isScanning}
                            onClick={() => handleReRead(line.id, line.attachments[line.attachments.length - 1].id)}
                            className="apple-btn-secondary text-[13px] px-3 py-1.5 shrink-0 disabled:opacity-50"
                          >
                            {isScanning ? 'Reading receipt…' : 'Try again'}
                          </button>
                        )}
                      </div>
                    )}

                    {line.attachments.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                        <div className="md:col-span-5">
                          <ReceiptPreview attachments={line.attachments} compact />
                          <div className="mt-2 flex flex-wrap gap-2">
                            {line.attachments.map((att) => (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() => removeAttachment(line.id, att.id)}
                                className="text-[12px] font-medium text-danger hover:underline"
                              >
                                Remove {att.fileName}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="md:col-span-7 text-[13px] text-label-secondary">
                          {line.aiExtracted && (
                            <div className="rounded-[12px] bg-canvas p-4 space-y-2">
                              <div className="font-semibold text-label">
                                AI Extraction Verification
                              </div>
                              <p className="text-label-secondary">
                                Both the original Gemini-extracted values and your confirmed values are saved in the claim audit log.
                              </p>
                              <label className="flex items-center gap-2.5 pt-1 text-[14px] font-medium text-label cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(line.aiConfirmed)}
                                  onChange={(e) =>
                                    updateLine(line.id, { aiConfirmed: e.target.checked })
                                  }
                                  className="h-4 w-4 rounded accent-accent"
                                />
                                <span>
                                  I confirm I have checked and verified the scanned receipt details
                                </span>
                              </label>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {line.noReceipt && (
                      <div>
                        <label className="block text-[14px] font-medium text-warning mb-1.5">
                          No-Receipt Declaration Reason *
                        </label>
                        <input
                          type="text"
                          value={line.noReceiptReason}
                          onChange={(e) =>
                            updateLine(line.id, { noReceiptReason: e.target.value })
                          }
                          placeholder="Explain why no receipt is attached (e.g. hawker stall cash payment, lost toll ticket)"
                          className="apple-input !border-warning !bg-warning-tint/40"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-[13px] text-label-secondary">
                    Mileage claims don&apos;t need a receipt — enter the distance below.
                  </p>
                )}

                {/* Core Expense Fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Category */}
                  <div className="sm:col-span-2">
                    <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                      <span>Category *</span>
                      {lowConfidence(line.aiConfidence, 'suggestedCategory') && (
                        <span className="text-[12px] font-semibold text-warning">Please check</span>
                      )}
                    </label>
                    <select
                      value={line.categoryId}
                      onChange={(e) => handleCategoryChange(line.id, e.target.value)}
                      className={`apple-input ${fieldTone(
                        lowConfidence(line.aiConfidence, 'suggestedCategory'),
                      )}`}
                    >
                      {activeCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.limitRM !== null ? ` (Limit RM ${c.limitRM})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Receipt Date */}
                  <div>
                    <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                      <span>Receipt Date *</span>
                      {lowConfidence(line.aiConfidence, 'receiptDate') && (
                        <span className="text-[12px] font-semibold text-warning">Please check</span>
                      )}
                    </label>
                    <input
                      type="date"
                      value={line.receiptDate}
                      onChange={(e) =>
                        updateLine(line.id, { receiptDate: e.target.value })
                      }
                      className={`apple-input tabular-nums ${fieldTone(
                        lowConfidence(line.aiConfidence, 'receiptDate'),
                      )}`}
                    />
                  </div>

                  {/* Currency */}
                  <div>
                    <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                      <span>Currency</span>
                      {lowConfidence(line.aiConfidence, 'currency') && (
                        <span className="text-[12px] font-semibold text-warning">Please check</span>
                      )}
                    </label>
                    <select
                      value={line.currency}
                      disabled={isMileage}
                      onChange={(e) =>
                        updateLine(line.id, { currency: e.target.value })
                      }
                      className={`apple-input ${fieldTone(
                        lowConfidence(line.aiConfidence, 'currency'),
                      )}`}
                    >
                      <option value="MYR">MYR (RM)</option>
                      <option value="SGD">SGD</option>
                      <option value="USD">USD</option>
                      <option value="GBP">GBP</option>
                      <option value="AUD">AUD</option>
                      <option value="THB">THB</option>
                    </select>
                  </div>

                  {/* Merchant */}
                  <div className="sm:col-span-2">
                    <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                      <span>{isMileage ? 'Trip Route / Destination *' : 'Merchant / Vendor *'}</span>
                      {lowConfidence(line.aiConfidence, 'merchant') && (
                        <span className="text-[12px] font-semibold text-warning">Please check</span>
                      )}
                    </label>
                    <input
                      type="text"
                      value={line.merchant}
                      onChange={(e) =>
                        updateLine(line.id, { merchant: e.target.value })
                      }
                      placeholder={
                        isMileage
                          ? 'e.g. JB Office to Senai Client Factory (return)'
                          : 'e.g. GrabCar Sdn Bhd'
                      }
                      className={`apple-input ${fieldTone(
                        lowConfidence(line.aiConfidence, 'merchant'),
                      )}`}
                    />
                  </div>

                  {/* Mileage Calculator OR Amount + Receipt No */}
                  {isMileage ? (
                    <>
                      <div>
                        <label className="block text-[14px] font-medium text-label mb-1.5">
                          Distance (km) *
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.1"
                          value={line.mileageKm ?? ''}
                          onChange={(e) =>
                            handleMileageKmChange(line.id, parseFloat(e.target.value))
                          }
                          placeholder="e.g. 85"
                          className="apple-input tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[14px] font-medium text-label mb-1.5">
                          Calculated Amount (RM)
                        </label>
                        <div className="apple-input flex items-center bg-canvas font-semibold text-label tabular-nums">
                          {formatRM(line.amount)}
                        </div>
                        <div className="mt-1.5 text-[12px] text-label-secondary tabular-nums">
                          Rate: RM {snapshot.settings.mileageRatePerKm.toFixed(2)}/km (to be confirmed) · No receipt needed
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                          <span>Receipt / Invoice No.</span>
                          {lowConfidence(line.aiConfidence, 'receiptNo') && (
                            <span className="text-[12px] font-semibold text-warning">Please check</span>
                          )}
                        </label>
                        <input
                          type="text"
                          value={line.receiptNo}
                          onChange={(e) =>
                            updateLine(line.id, { receiptNo: e.target.value })
                          }
                          placeholder="e.g. INV-2026-0012"
                          className={`apple-input font-mono ${fieldTone(
                            lowConfidence(line.aiConfidence, 'receiptNo'),
                          )}`}
                        />
                      </div>
                      <div>
                        <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                          <span>Total Amount ({line.currency === 'MYR' ? 'RM' : line.currency}) *</span>
                          {lowConfidence(line.aiConfidence, 'totalAmount') && (
                            <span className="text-[12px] font-semibold text-warning">Please check</span>
                          )}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.amount || ''}
                          onChange={(e) =>
                            updateLine(line.id, {
                              amount: parseFloat(e.target.value) || 0,
                            })
                          }
                          placeholder="0.00"
                          className={`apple-input tabular-nums ${fieldTone(
                            lowConfidence(line.aiConfidence, 'totalAmount'),
                          )}`}
                        />
                      </div>
                    </>
                  )}

                  {/* Description */}
                  <div className="sm:col-span-2">
                    <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                      <span>Business Purpose / Description *</span>
                      {lowConfidence(line.aiConfidence, 'description') && (
                        <span className="text-[12px] font-semibold text-warning">Please check</span>
                      )}
                    </label>
                    <input
                      type="text"
                      value={line.description}
                      onChange={(e) =>
                        updateLine(line.id, { description: e.target.value })
                      }
                      placeholder="Brief explanation of the business expense"
                      className={`apple-input ${fieldTone(
                        lowConfidence(line.aiConfidence, 'description'),
                      )}`}
                    />
                  </div>

                  {/* SST & e-Invoice fields (for non-mileage) */}
                  {!isMileage && (
                    <>
                      <div>
                        <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                          <span>SST Amount (RM)</span>
                          {lowConfidence(line.aiConfidence, 'sstAmount') && (
                            <span className="text-[12px] font-semibold text-warning">Please check</span>
                          )}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.sstAmount || ''}
                          onChange={(e) =>
                            updateLine(line.id, {
                              sstAmount: parseFloat(e.target.value) || 0,
                            })
                          }
                          placeholder="0.00"
                          className={`apple-input tabular-nums ${fieldTone(
                            lowConfidence(line.aiConfidence, 'sstAmount'),
                          )}`}
                        />
                      </div>
                      <div>
                        <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                          <span>SST Reg. No.</span>
                          {lowConfidence(line.aiConfidence, 'sstRegistrationNo') && (
                            <span className="text-[12px] font-semibold text-warning">Please check</span>
                          )}
                        </label>
                        <input
                          type="text"
                          value={line.sstRegNo}
                          onChange={(e) =>
                            updateLine(line.id, { sstRegNo: e.target.value })
                          }
                          placeholder="Optional"
                          className={`apple-input font-mono ${fieldTone(
                            lowConfidence(line.aiConfidence, 'sstRegistrationNo'),
                          )}`}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="flex items-center justify-between text-[14px] font-medium text-label mb-1.5">
                          <span>LHDN e-Invoice UUID</span>
                          {lowConfidence(line.aiConfidence, 'eInvoiceUuid') && (
                            <span className="text-[12px] font-semibold text-warning">Please check</span>
                          )}
                        </label>
                        <input
                          type="text"
                          value={line.eInvoiceUuid}
                          onChange={(e) =>
                            updateLine(line.id, { eInvoiceUuid: e.target.value })
                          }
                          placeholder="Optional MyInvois UUID"
                          className={`apple-input font-mono ${fieldTone(
                            lowConfidence(line.aiConfidence, 'eInvoiceUuid'),
                          )}`}
                        />
                      </div>
                    </>
                  )}
                </div>

                {/* Over-category-limit informational amber box */}
                {overLimitInfo.isOverLimit && overLimitInfo.limitRM !== null && (
                  <div className="rounded-[12px] bg-warning-tint p-3.5 flex items-start gap-2.5 text-[13px] text-label">
                    <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" strokeWidth={1.75} />
                    <span>
                      This receipt is <strong className="tabular-nums">{formatRM(overLimitInfo.overBy)}</strong> above the{' '}
                      <strong>{overLimitInfo.category?.name}</strong> limit of{' '}
                      <strong className="tabular-nums">{formatRM(overLimitInfo.limitRM)}</strong>. You can still submit —
                      your approvers will decide how much to reimburse.
                    </span>
                  </div>
                )}

                {/* Plain-language warning messages for active flags (excluding OVER_CATEGORY_LIMIT already shown above) */}
                {line.flags.filter((f) => f.code !== 'OVER_CATEGORY_LIMIT').length > 0 && (
                  <div className="rounded-[12px] bg-warning-tint p-3.5 space-y-1.5">
                    {line.flags
                      .filter((f) => f.code !== 'OVER_CATEGORY_LIMIT')
                      .map((f, idx) => (
                        <div
                          key={`${f.code}-${idx}`}
                          className="flex items-start gap-2 text-[13px] text-label"
                        >
                          <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" strokeWidth={1.75} />
                          <span>{f.plainText}</span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Line Button */}
      <button
        type="button"
        onClick={addLine}
        className="w-full rounded-[18px] border-2 border-dashed border-separator bg-surface py-4 text-[15px] font-medium text-label hover:border-accent hover:text-accent inline-flex items-center justify-center gap-2 transition-colors"
      >
        <Plus className="h-4 w-4" strokeWidth={1.75} />
        Add Another Expense Line
      </button>

      {formError && (
        <div className="rounded-[18px] bg-danger-tint px-5 py-4 text-[14px] text-danger">
          {formError}
        </div>
      )}

      {/* Submit Action Bar */}
      <div className="apple-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <div className="type-caption text-label-secondary tabular-nums">
            {evaluatedLines.length} line{evaluatedLines.length > 1 ? 's' : ''}
          </div>
          <div className="text-[19px] font-semibold text-label tabular-nums">
            Total: {formatRM(totalAmount)}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="apple-btn-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || anyUploading}
            onClick={() => handleSave(false)}
            className="apple-btn-secondary"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save Draft
          </button>
          <button
            type="button"
            disabled={saving || anyUploading}
            onClick={() => handleSave(true)}
            className="apple-btn-primary"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
            )}
            {isReturnedEdit ? 'Resubmit Claim' : 'Submit Claim'}
          </button>
        </div>
      </div>

      <ConfirmModal
        open={confirmOverLimitOpen}
        title="Submit Claim with Over-Limit Receipt(s)?"
        description={`The following receipt(s) exceed their category limit: ${overLimitLines
          .map((l) => {
            const info = getLineOverLimitInfo(l, snapshot.categories);
            return `${l.merchant || 'Unnamed'} (${formatRM(l.amount)} vs ${formatRM(info.limitRM ?? 0)} limit, over by ${formatRM(info.overBy)})`;
          })
          .join('; ')}. You can still submit — your approvers will decide how much to reimburse.`}
        confirmLabel={isReturnedEdit ? 'Resubmit Anyway' : 'Submit Anyway'}
        variant="amber"
        onConfirm={() => {
          setConfirmOverLimitOpen(false);
          void performSave(true);
        }}
        onClose={() => setConfirmOverLimitOpen(false)}
      />
    </div>
  );
}
