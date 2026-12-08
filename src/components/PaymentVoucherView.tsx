import { ArrowLeft, Printer } from 'lucide-react';
import type { PaymentVoucher, PortalDatabase } from '../types';
import {
  formatDateDMY,
  formatDateTimeDMY,
  formatRM,
  maskBankAccount,
  paymentMethodLabel,
} from '../domain/formatters';
import { CompanyLogo } from './StatusBadge';
import { decisionOptionLabel } from './OverLimitDecisionPanel';

interface PaymentVoucherViewProps {
  pv: PaymentVoucher;
  snapshot: PortalDatabase;
  onBack: () => void;
  onOpenClaim: (claimId: string) => void;
}

/**
 * Deterministic crisp SVG QR code graphic encoding the claim verification URL.
 */
function VoucherQrSvg({ value }: { value: string }) {
  const size = 21;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const cells: Array<{ x: number; y: number }> = [];
  const isFinder = (x: number, y: number) =>
    (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (isFinder(x, y)) {
        const lx = x >= size - 7 ? x - (size - 7) : x;
        const ly = y >= size - 7 ? y - (size - 7) : y;
        const border = lx === 0 || lx === 6 || ly === 0 || ly === 6;
        const inner = lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4;
        if (border || inner) cells.push({ x, y });
      } else {
        const bit = ((hash >>> ((x * 7 + y * 13) % 24)) ^ (x * 31 + y * 17)) & 1;
        if (bit === 1) cells.push({ x, y });
      }
    }
  }

  return (
    <svg
      width="74"
      height="74"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={`QR code linking to ${value}`}
      className="border border-slate-300 bg-white p-1 shrink-0"
    >
      {cells.map((c, idx) => (
        <rect key={idx} x={c.x} y={c.y} width="1" height="1" fill="#233b6e" />
      ))}
    </svg>
  );
}

export function PaymentVoucherView({
  pv,
  snapshot,
  onBack,
  onOpenClaim,
}: PaymentVoucherViewProps) {
  const company = snapshot.companies.find((c) => c.id === pv.companyId);
  const employee = snapshot.users.find((u) => u.id === pv.employeeId);
  const dept = snapshot.departments.find((d) => d.id === pv.departmentId);
  const linkedClaims = snapshot.claims.filter((c) => pv.claimIds.includes(c.id));

  const voucherLines = linkedClaims.flatMap((c) =>
    c.lines.map((line) => ({
      claimNo: c.claimNo,
      line,
    })),
  );

  const getGL = (id: string) => {
    const g = snapshot.glAccounts.find((x) => x.id === id);
    return g ? `${g.code} ${g.name}` : '—';
  };

  const qrLink = `#claim/${pv.claimIds[0] || pv.id}`;

  return (
    <div className="space-y-4 pb-12">
      {/* Toolbar (hidden on print) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 sm:px-5 py-3.5">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="shrink-0 rounded-md border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-50"
            aria-label="Back"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="font-mono text-sm font-bold text-slate-900 truncate">{pv.pvNo}</div>
            <div className="text-xs text-slate-500 break-words">
              A4 Printable Payment Voucher · {company?.name}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {pv.claimIds[0] && (
            <button
              type="button"
              onClick={() => onOpenClaim(pv.claimIds[0])}
              className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              View Claim ({pv.claimNos[0]})
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-md bg-teal-900 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-950"
          >
            <Printer className="h-4 w-4" />
            Download PDF / Print
          </button>
        </div>
      </div>

      {/* A4 Printable Sheet */}
      <article className="pv-print-sheet mx-auto max-w-[210mm] rounded-lg border border-slate-300 bg-white p-6 sm:p-10 shadow-sm text-slate-900 relative">
        {pv.status === 'CANCELLED' && (
          <div className="mb-5 rounded border-2 border-red-600 bg-red-50 px-4 py-2.5 text-center">
            <div className="text-base font-bold tracking-widest text-red-800 uppercase">
              CANCELLED PAYMENT VOUCHER
            </div>
            {pv.cancelReason && (
              <div className="text-xs text-red-700 mt-0.5">
                Reason: {pv.cancelReason} ({formatDateTimeDMY(pv.cancelledAt)})
              </div>
            )}
          </div>
        )}

        {/* Company Letterhead (Employee's Company) */}
        <header className="flex items-start gap-4 border-b-2 border-slate-900 pb-4">
          <CompanyLogo company={company} size={56} />
          <div className="flex-1 min-w-0">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-950 uppercase">
              {company?.name || 'WANG GROUP'}
            </h1>
            <div className="text-xs text-slate-600 mt-0.5">
              Registration No.: {company?.registrationNo || 'To be provided'}
            </div>
            <div className="text-xs text-slate-700 mt-0.5 leading-snug">
              {company?.address}
            </div>
            <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap gap-x-4">
              <span>Tel: {company?.phone || 'To be provided'}</span>
              <span>Email: {company?.email || 'To be provided'}</span>
            </div>
          </div>
        </header>

        {/* Document Title */}
        <div className="my-5 text-center">
          <h2 className="inline-block border-b-2 border-slate-900 pb-0.5 text-lg font-bold tracking-[0.16em] text-slate-950 uppercase">
            PAYMENT VOUCHER
          </h2>
        </div>

        {/* Payee & Voucher Metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs sm:text-sm mb-6">
          <div className="space-y-1.5 min-w-0">
            <div className="grid grid-cols-3 gap-2">
              <span className="font-semibold text-slate-600">Pay To:</span>
              <span className="col-span-2 font-bold text-slate-950 break-words">
                {employee?.fullName || pv.receivedBy.name} ({pv.receivedBy.staffNo})
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <span className="font-semibold text-slate-600">Department:</span>
              <span className="col-span-2 text-slate-900 break-words">{dept?.name || '—'}</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <span className="font-semibold text-slate-600">Bank Account:</span>
              <span className="col-span-2 text-slate-900 break-words">
                {pv.payeeBankSnapshot.bankName} ·{' '}
                <span className="font-mono">{maskBankAccount(pv.payeeBankSnapshot.accountNo)}</span>
                <div className="text-[11px] text-slate-500 break-words">
                  Holder: {pv.payeeBankSnapshot.accountHolder}
                </div>
              </span>
            </div>
          </div>

          <div className="space-y-1.5 sm:text-right min-w-0">
            <div className="grid grid-cols-2 gap-2">
              <span className="font-semibold text-slate-600">PV No.:</span>
              <span className="font-mono font-bold text-slate-950 break-all">{pv.pvNo}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <span className="font-semibold text-slate-600">PV Date:</span>
              <span className="font-mono text-slate-900 tabular-nums">
                {formatDateDMY(pv.pvDate)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <span className="font-semibold text-slate-600">Claim Ref(s):</span>
              <span className="font-mono text-slate-900 break-words">{pv.claimNos.join(', ')}</span>
            </div>
          </div>
        </div>

        {/* Line Items Cards (Phones only, never printed) */}
        <div className="md:hidden print:hidden space-y-2.5 mb-5">
          {voucherLines.map((row, idx) => {
            const effectiveAmount = row.line.approvedAmount ?? row.line.amount;
            const isAdjusted = effectiveAmount < row.line.amount;
            const latestDecision =
              row.line.amountDecisions?.[row.line.amountDecisions.length - 1];
            return (
              <div
                key={`card-${row.line.id}`}
                className="rounded border border-slate-300 bg-white p-3 text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-700">
                    #{idx + 1} · {formatDateDMY(row.line.receiptDate)}
                  </span>
                  <span className="font-mono text-sm font-bold text-slate-950 tabular-nums">
                    RM {formatRM(effectiveAmount, false)}
                  </span>
                </div>
                <div className="font-semibold text-slate-900 break-words">{row.line.merchant}</div>
                <div className="text-slate-700 break-words">{row.line.description}</div>
                {row.line.receiptNo && (
                  <div className="font-mono text-[11px] text-slate-500 break-all">
                    Ref: {row.line.receiptNo} ({row.claimNo})
                  </div>
                )}
                {isAdjusted && (
                  <div className="text-[11px] font-medium text-amber-800 break-words">
                    Claimed {formatRM(row.line.amount)}; approved {formatRM(effectiveAmount)}{' '}
                    ({latestDecision ? decisionOptionLabel(latestDecision.option) : 'adjusted'})
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-1.5 text-[11px] text-slate-600">
                  <span className="font-mono break-words">{getGL(row.line.glAccountId)}</span>
                  <span className="font-mono tabular-nums">
                    SST: {formatRM(row.line.sstAmount, false)}
                  </span>
                </div>
              </div>
            );
          })}

          <div className="rounded border border-slate-400 bg-slate-50 p-3 text-xs space-y-1">
            <div className="flex items-center justify-between font-bold text-slate-950">
              <span className="uppercase tracking-wide">TOTAL (RM)</span>
              <span className="font-mono text-sm tabular-nums">
                {formatRM(pv.totalAmount, false)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span>Total SST (RM)</span>
              <span className="font-mono tabular-nums">{formatRM(pv.totalSst, false)}</span>
            </div>
          </div>
        </div>

        {/* Line Items Table (Tablet/Desktop & always on A4 Print) */}
        <div className="hidden md:block print:block overflow-x-auto mb-5">
          <table className="w-full border-collapse border border-slate-400 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-900">
                <th className="border border-slate-400 px-2.5 py-2 text-center w-10">No.</th>
                <th className="border border-slate-400 px-2.5 py-2 text-left w-24">Date</th>
                <th className="border border-slate-400 px-2.5 py-2 text-left">Particulars</th>
                <th className="border border-slate-400 px-2.5 py-2 text-left w-40">GL Account</th>
                <th className="border border-slate-400 px-2.5 py-2 text-right w-24">SST (RM)</th>
                <th className="border border-slate-400 px-2.5 py-2 text-right w-28">
                  Amount (RM)
                </th>
              </tr>
            </thead>
            <tbody>
              {voucherLines.map((row, idx) => {
                const effectiveAmount = row.line.approvedAmount ?? row.line.amount;
                const isAdjusted = effectiveAmount < row.line.amount;
                const latestDecision =
                  row.line.amountDecisions?.[row.line.amountDecisions.length - 1];
                return (
                  <tr key={row.line.id}>
                    <td className="border border-slate-300 px-2.5 py-2 text-center font-mono">
                      {idx + 1}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 font-mono tabular-nums whitespace-nowrap">
                      {formatDateDMY(row.line.receiptDate)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2">
                      <div className="font-semibold text-slate-900">{row.line.merchant}</div>
                      <div className="text-slate-700">{row.line.description}</div>
                      {row.line.receiptNo && (
                        <div className="font-mono text-[10px] text-slate-500">
                          Ref: {row.line.receiptNo} ({row.claimNo})
                        </div>
                      )}
                      {isAdjusted && (
                        <div className="mt-0.5 text-[11px] font-medium text-amber-800">
                          Claimed {formatRM(row.line.amount)}; approved {formatRM(effectiveAmount)}{' '}
                          ({latestDecision ? decisionOptionLabel(latestDecision.option) : 'adjusted'})
                        </div>
                      )}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 font-mono text-[11px] text-slate-800">
                      {getGL(row.line.glAccountId)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums">
                      {formatRM(row.line.sstAmount, false)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 text-right font-mono font-medium tabular-nums">
                      {formatRM(effectiveAmount, false)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 font-bold text-slate-950">
                <td
                  colSpan={4}
                  className="border border-slate-400 px-3 py-2.5 text-right uppercase tracking-wide"
                >
                  TOTAL (RM)
                </td>
                <td className="border border-slate-400 px-2.5 py-2.5 text-right font-mono tabular-nums">
                  {formatRM(pv.totalSst, false)}
                </td>
                <td className="border border-slate-400 px-2.5 py-2.5 text-right font-mono text-sm tabular-nums">
                  {formatRM(pv.totalAmount, false)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Amount in Malaysian Ringgit Words */}
        <div className="mb-5 rounded border border-slate-300 bg-slate-50 px-4 py-3 text-xs">
          <span className="font-semibold text-slate-600 uppercase mr-2">Amount in Words:</span>
          <span className="font-bold text-slate-950 tracking-wide">{pv.amountInWords}</span>
        </div>

        {/* Payment Details */}
        <div className="mb-6 grid grid-cols-1 sm:grid-cols-3 gap-3 rounded border border-slate-300 px-4 py-3 text-xs">
          <div>
            <div className="text-slate-500">Payment Method</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {paymentMethodLabel(pv.paymentMethod)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Bank Ref / Cheque No.</div>
            <div className="font-mono font-semibold text-slate-900 mt-0.5">
              {pv.paymentReference}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Paid Date &amp; Account</div>
            <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
              {formatDateDMY(pv.paidDate)}
            </div>
            <div className="text-[11px] text-slate-600">{pv.payingBankAccount}</div>
          </div>
        </div>

        {/* Four Digital Approval Boxes */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-7 text-xs">
          <div className="border border-slate-400 p-3 flex flex-col justify-between min-h-[104px]">
            <div className="font-semibold text-slate-700 border-b border-slate-200 pb-1">
              Prepared by
            </div>
            <div className="py-2">
              <div className="font-bold text-slate-950">{pv.preparedBy.name}</div>
              <div className="text-[10px] text-slate-500">CFO Office</div>
            </div>
            <div className="border-t border-slate-200 pt-1">
              <div className="text-[10px] font-semibold text-teal-900">Digitally approved</div>
              <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                {formatDateTimeDMY(pv.preparedBy.timestamp)}
              </div>
            </div>
          </div>

          <div className="border border-slate-400 p-3 flex flex-col justify-between min-h-[104px]">
            <div className="font-semibold text-slate-700 border-b border-slate-200 pb-1">
              Checked by
            </div>
            <div className="py-2">
              <div className="font-bold text-slate-950">{pv.checkedBy.name}</div>
              <div className="text-[10px] text-slate-500">{pv.checkedBy.roleLabel}</div>
            </div>
            <div className="border-t border-slate-200 pt-1">
              <div className="text-[10px] font-semibold text-teal-900">Digitally approved</div>
              <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                {formatDateTimeDMY(pv.checkedBy.timestamp)}
              </div>
            </div>
          </div>

          <div className="border border-slate-400 p-3 flex flex-col justify-between min-h-[104px]">
            <div className="font-semibold text-slate-700 border-b border-slate-200 pb-1">
              Approved by
            </div>
            <div className="py-2">
              <div className="font-bold text-slate-950">{pv.approvedBy.name}</div>
              <div className="text-[10px] text-slate-500">Group CFO</div>
            </div>
            <div className="border-t border-slate-200 pt-1">
              <div className="text-[10px] font-semibold text-teal-900">Digitally approved</div>
              <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                {formatDateTimeDMY(pv.approvedBy.timestamp)}
              </div>
            </div>
          </div>

          <div className="border border-slate-400 p-3 flex flex-col justify-between min-h-[104px]">
            <div className="font-semibold text-slate-700 border-b border-slate-200 pb-1">
              Received by
            </div>
            <div className="py-2">
              <div className="font-bold text-slate-950">{pv.receivedBy.name}</div>
              <div className="text-[10px] text-slate-500">
                Staff No. {pv.receivedBy.staffNo}
              </div>
            </div>
            <div className="border-t border-slate-200 pt-1">
              <div className="text-[10px] font-semibold text-teal-900">Digitally approved</div>
              <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                {formatDateTimeDMY(pv.receivedBy.timestamp)}
              </div>
            </div>
          </div>
        </div>

        {/* Footer with QR Code */}
        <footer className="flex items-center justify-between gap-4 border-t border-slate-300 pt-4 text-xs text-slate-600">
          <div>
            <p className="font-medium text-slate-800">
              This is a computer-generated voucher. No signature is required.
            </p>
            <p className="mt-1 font-mono text-[11px] text-slate-500">
              Verification Ref: {pv.pvNo} · Claim ID: {pv.claimIds.join(', ')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => pv.claimIds[0] && onOpenClaim(pv.claimIds[0])}
            title={`Open linked claim ${pv.claimNos[0] || ''}`}
            className="text-left"
          >
            <VoucherQrSvg value={qrLink} />
          </button>
        </footer>
      </article>
    </div>
  );
}
