import { useState, type FormEvent } from 'react';
import { CheckCircle2, Clock, Loader2, ShieldCheck } from 'lucide-react';
import type { PortalDatabase, User } from '../types';
import * as db from '../services/db';
import { formatDateTimeDMY, maskBankAccount } from '../domain/formatters';

interface ProfileBankViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  onDataChanged: () => void | Promise<void>;
}

export function ProfileBankView({
  currentUser,
  snapshot,
  onDataChanged,
}: ProfileBankViewProps) {
  const [bankName, setBankName] = useState(
    currentUser.pendingBankDetails?.bankName || currentUser.bankName,
  );
  const [bankAccountHolder, setBankAccountHolder] = useState(
    currentUser.pendingBankDetails?.bankAccountHolder || currentUser.bankAccountHolder,
  );
  const [bankAccountNo, setBankAccountNo] = useState(
    currentUser.pendingBankDetails?.bankAccountNo || currentUser.bankAccountNo,
  );
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const company = snapshot.companies.find((c) => c.id === currentUser.companyId);
  const dept = snapshot.departments.find((d) => d.id === currentUser.departmentId);

  const handleBankUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSavedMsg('');
    setErrorMsg('');

    if (!bankName.trim() || !bankAccountHolder.trim() || !bankAccountNo.trim()) {
      setErrorMsg('Please fill in all bank account fields.');
      return;
    }

    const unchanged =
      bankName.trim() === currentUser.bankName &&
      bankAccountHolder.trim() === currentUser.bankAccountHolder &&
      bankAccountNo.trim() === currentUser.bankAccountNo;

    if (unchanged) {
      setErrorMsg('No changes detected from your current verified bank details.');
      return;
    }

    setSaving(true);
    try {
      await db.updateOwnBankDetails({
        bankName: bankName.trim(),
        bankAccountHolder: bankAccountHolder.trim(),
        bankAccountNo: bankAccountNo.trim(),
      });
      await onDataChanged();
      setSavedMsg(
        'Bank detail change submitted. Status is now Pending Verification until CFO Office approves it.',
      );
    } catch (err: unknown) {
      setErrorMsg(
        (err as Error)?.message || 'Could not save — check your connection and try again.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-[680px] mx-auto space-y-6 md:space-y-8 pb-12">
      <div>
        <h1 className="type-large-title text-label">Profile &amp; Bank Details</h1>
        <p className="mt-1.5 type-callout">
          Your employment details and reimbursement bank account. Any bank change requires CFO Office verification.
        </p>
      </div>

      {/* Staff Summary */}
      <div className="apple-card p-5 md:p-6">
        <h2 className="type-headline text-label mb-4">Staff Information</h2>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[14px]">
          <div>
            <dt className="type-caption text-label-secondary">Full Name</dt>
            <dd className="font-semibold text-label mt-0.5">{currentUser.fullName}</dd>
          </div>
          <div>
            <dt className="type-caption text-label-secondary">Work Email</dt>
            <dd className="text-label mt-0.5 break-all">{currentUser.email}</dd>
          </div>
          <div>
            <dt className="type-caption text-label-secondary">IC / Staff No.</dt>
            <dd className="font-mono text-label mt-0.5">{currentUser.icOrStaffNo}</dd>
          </div>
          <div>
            <dt className="type-caption text-label-secondary">Mobile</dt>
            <dd className="text-label tabular-nums mt-0.5">{currentUser.mobile}</dd>
          </div>
          <div>
            <dt className="type-caption text-label-secondary">Company</dt>
            <dd className="font-medium text-label mt-0.5">{company?.name}</dd>
          </div>
          <div>
            <dt className="type-caption text-label-secondary">Department &amp; Roles</dt>
            <dd className="text-label mt-0.5">
              {dept?.name} · {currentUser.roles.map((r) => r.replace(/_/g, ' ')).join(', ')}
            </dd>
          </div>
        </dl>
      </div>

      {/* Bank Details */}
      <div className="apple-card p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-accent" strokeWidth={1.75} />
            <h2 className="type-headline text-label">
              Reimbursement Bank Account
            </h2>
          </div>

          {currentUser.bankDetailsStatus === 'VERIFIED' ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success-tint px-3 py-1 text-[13px] font-medium text-success">
              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              Verified
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-tint px-3 py-1 text-[13px] font-medium text-warning">
              <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
              Pending CFO Office Verification
            </span>
          )}
        </div>

        <div className="rounded-[12px] bg-canvas p-4 text-[14px]">
          <div className="type-caption text-label-secondary mb-1">
            Current Verified Account (Used on Payment Vouchers)
          </div>
          <div className="font-medium text-label">
            {currentUser.bankName} · {currentUser.bankAccountHolder} ·{' '}
            <span className="font-mono">{maskBankAccount(currentUser.bankAccountNo)}</span>
          </div>
          {currentUser.pendingBankDetails && (
            <div className="mt-3 border-t border-separator/60 pt-3 text-[13px] text-warning">
              <span className="font-semibold">Pending update requested on {formatDateTimeDMY(currentUser.pendingBankDetails.requestedAt)}:</span>{' '}
              {currentUser.pendingBankDetails.bankName} · {currentUser.pendingBankDetails.bankAccountHolder} ·{' '}
              <span className="font-mono">{maskBankAccount(currentUser.pendingBankDetails.bankAccountNo)}</span>
            </div>
          )}
        </div>

        <form onSubmit={handleBankUpdate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-[14px] font-medium text-label mb-1.5">
                Bank Name
              </label>
              <input
                type="text"
                required
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                className="apple-input"
              />
            </div>
            <div>
              <label className="block text-[14px] font-medium text-label mb-1.5">
                Account Holder Name
              </label>
              <input
                type="text"
                required
                value={bankAccountHolder}
                onChange={(e) => setBankAccountHolder(e.target.value)}
                className="apple-input"
              />
            </div>
            <div>
              <label className="block text-[14px] font-medium text-label mb-1.5">
                Account Number
              </label>
              <input
                type="text"
                required
                value={bankAccountNo}
                onChange={(e) => setBankAccountNo(e.target.value)}
                className="apple-input font-mono"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-[12px] bg-danger-tint px-4 py-3 text-[14px] text-danger">
              {errorMsg}
            </div>
          )}
          {savedMsg && (
            <div className="rounded-[12px] bg-success-tint px-4 py-3 text-[14px] text-success">
              {savedMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="apple-btn-primary"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Submit Bank Account Update
          </button>
        </form>
      </div>
    </div>
  );
}
