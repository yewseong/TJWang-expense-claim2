import { useState, type FormEvent } from 'react';
import { CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import type { PortalDatabase, User } from '../types';
import * as db from '../services/db';
import { formatDateTimeDMY, maskBankAccount } from '../domain/formatters';

interface ProfileBankViewProps {
  currentUser: User;
  snapshot: PortalDatabase;
  onDataChanged: () => void;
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

  const company = snapshot.companies.find((c) => c.id === currentUser.companyId);
  const dept = snapshot.departments.find((d) => d.id === currentUser.departmentId);

  const handleBankUpdate = (e: FormEvent) => {
    e.preventDefault();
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

    const now = new Date().toISOString();
    const updatedUser: User = {
      ...currentUser,
      bankDetailsStatus: 'PENDING_VERIFICATION',
      pendingBankDetails: {
        bankName: bankName.trim(),
        bankAccountHolder: bankAccountHolder.trim(),
        bankAccountNo: bankAccountNo.trim(),
        requestedAt: now,
      },
    };

    db.saveUser(updatedUser);
    db.appendAuditLog({
      userId: currentUser.id,
      userName: currentUser.fullName,
      action: 'BANK_DETAILS_UPDATED',
      entityType: 'BANK_DETAILS',
      entityId: currentUser.id,
      before: {
        bankName: currentUser.bankName,
        bankAccountHolder: currentUser.bankAccountHolder,
        bankAccountNo: maskBankAccount(currentUser.bankAccountNo),
      },
      after: {
        bankName: bankName.trim(),
        bankAccountHolder: bankAccountHolder.trim(),
        bankAccountNo: maskBankAccount(bankAccountNo.trim()),
        bankDetailsStatus: 'PENDING_VERIFICATION',
      },
      comment: 'Employee requested bank detail update — pending CFO Office verification.',
    });

    const cfoStaff = snapshot.users.filter(
      (u) => u.status === 'ACTIVE' && u.roles.includes('CFO_OFFICE'),
    );
    for (const s of cfoStaff) {
      db.addNotification({
        userId: s.id,
        title: `Bank detail change request — ${currentUser.fullName}`,
        message: `${currentUser.fullName} updated their bank account to ${bankName.trim()} (${maskBankAccount(bankAccountNo.trim())}). Please verify in CFO Office.`,
        emailPreviewNote: `Email would be sent to ${s.email}`,
        entityType: 'USER',
        entityId: currentUser.id,
      });
    }

    onDataChanged();
    setSavedMsg(
      'Bank detail change submitted. Status is now Pending Verification until CFO Office approves it.',
    );
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Profile &amp; Bank Details</h1>
        <p className="mt-1 text-sm text-slate-600">
          Your employment details and reimbursement bank account. Any bank change requires CFO Office verification.
        </p>
      </div>

      {/* Staff Summary */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Staff Information</h2>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-xs text-slate-500">Full Name</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">{currentUser.fullName}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Work Email</dt>
            <dd className="font-mono text-slate-800 mt-0.5">{currentUser.email}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">IC / Staff No.</dt>
            <dd className="font-mono text-slate-800 mt-0.5">{currentUser.icOrStaffNo}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Mobile</dt>
            <dd className="font-mono text-slate-800 mt-0.5">{currentUser.mobile}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Company</dt>
            <dd className="font-medium text-slate-900 mt-0.5">{company?.name}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Department &amp; Roles</dt>
            <dd className="text-slate-900 mt-0.5">
              {dept?.name} · {currentUser.roles.map((r) => r.replace(/_/g, ' ')).join(', ')}
            </dd>
          </div>
        </dl>
      </div>

      {/* Bank Details */}
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-teal-800" />
            <h2 className="text-base font-semibold text-slate-900">
              Reimbursement Bank Account
            </h2>
          </div>

          {currentUser.bankDetailsStatus === 'VERIFIED' ? (
            <span className="inline-flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Verified
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
              <Clock className="h-3.5 w-3.5" />
              Pending CFO Office Verification
            </span>
          )}
        </div>

        <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm">
          <div className="text-xs font-medium text-slate-500 mb-1">
            Current Verified Account (Used on Payment Vouchers)
          </div>
          <div className="font-medium text-slate-900">
            {currentUser.bankName} · {currentUser.bankAccountHolder} ·{' '}
            <span className="font-mono">{maskBankAccount(currentUser.bankAccountNo)}</span>
          </div>
          {currentUser.pendingBankDetails && (
            <div className="mt-3 border-t border-slate-200 pt-3 text-xs text-amber-900">
              <span className="font-semibold">Pending update requested on {formatDateTimeDMY(currentUser.pendingBankDetails.requestedAt)}:</span>{' '}
              {currentUser.pendingBankDetails.bankName} · {currentUser.pendingBankDetails.bankAccountHolder} ·{' '}
              <span className="font-mono">{maskBankAccount(currentUser.pendingBankDetails.bankAccountNo)}</span>
            </div>
          )}
        </div>

        <form onSubmit={handleBankUpdate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-1">
                Bank Name
              </label>
              <input
                type="text"
                required
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-1">
                Account Holder Name
              </label>
              <input
                type="text"
                required
                value={bankAccountHolder}
                onChange={(e) => setBankAccountHolder(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-1">
                Account Number
              </label>
              <input
                type="text"
                required
                value={bankAccountNo}
                onChange={(e) => setBankAccountNo(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              {errorMsg}
            </div>
          )}
          {savedMsg && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">
              {savedMsg}
            </div>
          )}

          <button
            type="submit"
            className="rounded-md bg-teal-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-950"
          >
            Submit Bank Account Update
          </button>
        </form>
      </div>
    </div>
  );
}
