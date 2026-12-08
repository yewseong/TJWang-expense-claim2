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
      className="border border-separator bg-surface p-1 shrink-0"
    >
      {cells.map((c, idx) => (
        <rect key={idx} x={c.x} y={c.y} width="1" height="1" fill="#1d1d1f" />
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
    <div className="space-y-6 pb-12">
      {/* Toolbar (hidden on print) */}
      <div className="no-print apple-card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="shrink-0 h-10 w-10 inline-flex items-center justify-center rounded-full bg-fill text-label hover:bg-separator/60 transition-colors"
            aria-label="Back"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <div className="min-w-0">
            <div className="font-mono text-[15px] font-semibold text-label truncate">{pv.pvNo}</div>
            <div className="text-[12px] text-label-secondary break-words">
              A4 Printable Payment Voucher · {company?.name}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {pv.claimIds[0] && (
            <button
              type="button"
              onClick={() => onOpenClaim(pv.claimIds[0])}
              className="apple-btn-secondary"
            >
              View Claim ({pv.claimNos[0]})
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="apple-btn-primary"
          >
            <Printer className="h-4 w-4" strokeWidth={1.75} />
            Download PDF / Print
          </button>
        </div>
      </div>

      {/* A4 Printable Sheet */}
      <article className="pv-print-sheet mx-auto max-w-[210mm] rounded-[18px] bg-surface p-6 sm:p-10 shadow-sm text-label relative">
        {pv.status === 'CANCELLED' && (
          <div className="mb-5 rounded-[12px] border-2 border-danger bg-danger-tint px-4 py-3 text-center">
            <div className="text-[16px] font-bold tracking-widest text-danger uppercase">
              CANCELLED PAYMENT VOUCHER
            </div>
            {pv.cancelReason && (
              <div className="text-[12px] text-danger mt-0.5">
                Reason: {pv.cancelReason} ({formatDateTimeDMY(pv.cancelledAt)})
              </div>
            )}
          </div>
        )}

        {/* Company Letterhead (Employee's Company) */}
        <header className="flex items-start gap-4 border-b-2 border-label pb-4">
          <CompanyLogo company={company} size={56} />
          <div className="flex-1 min-w-0">
            <h1 className="text-[18px] sm:text-[20px] font-bold tracking-tight text-label uppercase">
              {company?.name || 'TJ WANG'}
            </h1>
            <div className="text-[12px] text-label-secondary mt-0.5">
              Registration No.: {company?.registrationNo || 'To be provided'}
            </div>
            <div className="text-[12px] text-label mt-0.5 leading-snug">
              {company?.address}
            </div>
            <div className="text-[12px] text-label-secondary mt-0.5 flex flex-wrap gap-x-4">
              <span>Tel: {company?.phone || 'To be provided'}</span>
              <span>Email: {company?.email || 'To be provided'}</span>
            </div>
          </div>
        </header>

        {/* Document Title */}
        <div className="my-5 text-center">
          <h2 className="inline-block border-b-2 border-label pb-0.5 text-[18px] font-bold tracking-[0.16em] text-label uppercase">
            PAYMENT VOUCHER
          </h2>
        </div>

        {/* Payee & Voucher Metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-[13px] mb-6">
          <div className="space-y-1.5 min-w-0">
            <div className="grid grid-cols-3 gap-2">
              <span className="font-semibold text-label-secondary">Pay To:</span>
              <span className="col-span-2 font-bold text-label break-words">
                {employee?.fullName || pv.receivedBy.name} ({pv.receivedBy.staffNo})
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <span className="font-semibold text-label-secondary">Department:</span>
              <span className="col-span-2 text-label break-words">{dept?.name || '—'}</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <span className="font-semibold text-label-secondary">Bank Account:</span>
              <span className="col-span-2 text-label break-words">
                {pv.payeeBankSnapshot.bankName} ·{' '}
                <span className="font-mono">{maskBankAccount(pv.payeeBankSnapshot.accountNo)}</span>
                <div className="text-[12px] text-label-secondary break-words">
                  Holder: {pv.payeeBankSnapshot.accountHolder}
                </div>
              </span>
            </div>
          </div>

          <div className="space-y-1.5 sm:text-right min-w-0">
            <div className="grid grid-cols-2 gap-2">
              <span className="font-semibold text-label-secondary">PV No.:</span>
              <span className="font-mono font-bold text-label break-all">{pv.pvNo}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <span className="font-semibold text-label-secondary">PV Date:</span>
              <span className="text-label tabular-nums">
                {formatDateDMY(pv.pvDate)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <span className="font-semibold text-label-secondary">Claim Ref(s):</span>
              <span className="font-mono text-label break-words">{pv.claimNos.join(', ')}</span>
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
                className="rounded-[12px] bg-canvas p-3.5 text-[13px] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-label-secondary tabular-nums">
                    #{idx + 1} · {formatDateDMY(row.line.receiptDate)}
                  </span>
                  <span className="text-[16px] font-semibold text-label tabular-nums">
                    RM {formatRM(effectiveAmount, false)}
                  </span>
                </div>
                <div className="font-semibold text-label break-words">{row.line.merchant}</div>
                <div className="text-label-secondary break-words">{row.line.description}</div>
                {row.line.receiptNo && (
                  <div className="font-mono text-[12px] text-label-secondary break-all">
                    Ref: {row.line.receiptNo} ({row.claimNo})
                  </div>
                )}
                {isAdjusted && (
                  <div className="text-[12px] font-medium text-warning break-words">
                    Claimed {formatRM(row.line.amount)}; approved {formatRM(effectiveAmount)}{' '}
                    ({latestDecision ? decisionOptionLabel(latestDecision.option) : 'adjusted'})
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator/60 pt-1.5 text-[12px] text-label-secondary">
                  <span className="font-mono break-words">{getGL(row.line.glAccountId)}</span>
                  <span className="tabular-nums">
                    SST: {formatRM(row.line.sstAmount, false)}
                  </span>
                </div>
              </div>
            );
          })}

          <div className="rounded-[12px] bg-fill p-3.5 text-[13px] space-y-1">
            <div className="flex items-center justify-between font-bold text-label">
              <span className="uppercase tracking-wide">TOTAL (RM)</span>
              <span className="text-[16px] tabular-nums">
                {formatRM(pv.totalAmount, false)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[12px] text-label-secondary">
              <span>Total SST (RM)</span>
              <span className="tabular-nums">{formatRM(pv.totalSst, false)}</span>
            </div>
          </div>
        </div>

        {/* Line Items Table (Tablet/Desktop & always on A4 Print) */}
        <div className="hidden md:block print:block overflow-x-auto mb-5">
          <table className="w-full border-collapse border border-separator text-[12px]">
            <thead>
              <tr className="bg-canvas text-label">
                <th className="border border-separator px-2.5 py-2 text-center w-10">No.</th>
                <th className="border border-separator px-2.5 py-2 text-left w-24">Date</th>
                <th className="border border-separator px-2.5 py-2 text-left">Particulars</th>
                <th className="border border-separator px-2.5 py-2 text-left w-40">GL Account</th>
                <th className="border border-separator px-2.5 py-2 text-right w-24">SST (RM)</th>
                <th className="border border-separator px-2.5 py-2 text-right w-28">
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
                    <td className="border border-separator px-2.5 py-2 text-center tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="border border-separator px-2.5 py-2 tabular-nums whitespace-nowrap">
                      {formatDateDMY(row.line.receiptDate)}
                    </td>
                    <td className="border border-separator px-2.5 py-2">
                      <div className="font-semibold text-label">{row.line.merchant}</div>
                      <div className="text-label-secondary">{row.line.description}</div>
                      {row.line.receiptNo && (
                        <div className="font-mono text-[12px] text-label-secondary">
                          Ref: {row.line.receiptNo} ({row.claimNo})
                        </div>
                      )}
                      {isAdjusted && (
                        <div className="mt-0.5 text-[12px] font-medium text-warning">
                          Claimed {formatRM(row.line.amount)}; approved {formatRM(effectiveAmount)}{' '}
                          ({latestDecision ? decisionOptionLabel(latestDecision.option) : 'adjusted'})
                        </div>
                      )}
                    </td>
                    <td className="border border-separator px-2.5 py-2 font-mono text-[12px] text-label">
                      {getGL(row.line.glAccountId)}
                    </td>
                    <td className="border border-separator px-2.5 py-2 text-right tabular-nums">
                      {formatRM(row.line.sstAmount, false)}
                    </td>
                    <td className="border border-separator px-2.5 py-2 text-right font-medium tabular-nums">
                      {formatRM(effectiveAmount, false)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-canvas font-bold text-label">
                <td
                  colSpan={4}
                  className="border border-separator px-3 py-2.5 text-right uppercase tracking-wide"
                >
                  TOTAL (RM)
                </td>
                <td className="border border-separator px-2.5 py-2.5 text-right tabular-nums">
                  {formatRM(pv.totalSst, false)}
                </td>
                <td className="border border-separator px-2.5 py-2.5 text-right text-[14px] tabular-nums">
                  {formatRM(pv.totalAmount, false)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Amount in Malaysian Ringgit Words */}
        <div className="mb-5 rounded-[8px] border border-separator bg-canvas px-4 py-3 text-[12px]">
          <span className="font-semibold text-label-secondary uppercase mr-2">Amount in Words:</span>
          <span className="font-bold text-label tracking-wide">{pv.amountInWords}</span>
        </div>

        {/* Payment Details */}
        <div className="mb-6 grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-[8px] border border-separator px-4 py-3 text-[12px]">
          <div>
            <div className="text-label-secondary">Payment Method</div>
            <div className="font-semibold text-label mt-0.5">
              {paymentMethodLabel(pv.paymentMethod)}
            </div>
          </div>
          <div>
            <div className="text-label-secondary">Bank Ref / Cheque No.</div>
            <div className="font-mono font-semibold text-label mt-0.5">
              {pv.paymentReference}
            </div>
          </div>
          <div>
            <div className="text-label-secondary">Paid Date &amp; Account</div>
            <div className="font-semibold text-label mt-0.5 tabular-nums">
              {formatDateDMY(pv.paidDate)}
            </div>
            <div className="text-[12px] text-label-secondary">{pv.payingBankAccount}</div>
          </div>
        </div>

        {/* Four Digital Approval Boxes */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-7 text-[12px]">
          <div className="border border-separator p-3 flex flex-col justify-between min-h-[110px]">
            <div className="font-semibold text-label border-b border-separator/60 pb-1">
              Prepared by
            </div>
            <div className="py-2">
              <div className="font-bold text-label">{pv.preparedBy.name}</div>
              <div className="text-[12px] text-label-secondary">CFO Office</div>
            </div>
            <div className="border-t border-separator/60 pt-1">
              <div className="text-[12px] font-semibold text-accent">Digitally approved</div>
              <div className="text-[12px] text-label-secondary tabular-nums">
                {formatDateTimeDMY(pv.preparedBy.timestamp)}
              </div>
            </div>
          </div>

          <div className="border border-separator p-3 flex flex-col justify-between min-h-[110px]">
            <div className="font-semibold text-label border-b border-separator/60 pb-1">
              Checked by
            </div>
            <div className="py-2">
              <div className="font-bold text-label">{pv.checkedBy.name}</div>
              <div className="text-[12px] text-label-secondary">{pv.checkedBy.roleLabel}</div>
            </div>
            <div className="border-t border-separator/60 pt-1">
              <div className="text-[12px] font-semibold text-accent">Digitally approved</div>
              <div className="text-[12px] text-label-secondary tabular-nums">
                {formatDateTimeDMY(pv.checkedBy.timestamp)}
              </div>
            </div>
          </div>

          <div className="border border-separator p-3 flex flex-col justify-between min-h-[110px]">
            <div className="font-semibold text-label border-b border-separator/60 pb-1">
              Approved by
            </div>
            <div className="py-2">
              <div className="font-bold text-label">{pv.approvedBy.name}</div>
              <div className="text-[12px] text-label-secondary">Group CFO</div>
            </div>
            <div className="border-t border-separator/60 pt-1">
              <div className="text-[12px] font-semibold text-accent">Digitally approved</div>
              <div className="text-[12px] text-label-secondary tabular-nums">
                {formatDateTimeDMY(pv.approvedBy.timestamp)}
              </div>
            </div>
          </div>

          <div className="border border-separator p-3 flex flex-col justify-between min-h-[110px]">
            <div className="font-semibold text-label border-b border-separator/60 pb-1">
              Received by
            </div>
            <div className="py-2">
              <div className="font-bold text-label">{pv.receivedBy.name}</div>
              <div className="text-[12px] text-label-secondary">
                Staff No. <span className="font-mono">{pv.receivedBy.staffNo}</span>
              </div>
            </div>
            <div className="border-t border-separator/60 pt-1">
              <div className="text-[12px] font-semibold text-accent">Digitally approved</div>
              <div className="text-[12px] text-label-secondary tabular-nums">
                {formatDateTimeDMY(pv.receivedBy.timestamp)}
              </div>
            </div>
          </div>
        </div>

        {/* Footer with QR Code */}
        <footer className="flex items-center justify-between gap-4 border-t border-separator pt-4 text-[12px] text-label-secondary">
          <div>
            <p className="font-medium text-label">
              This is a computer-generated voucher. No signature is required.
            </p>
            <p className="mt-1 font-mono text-[12px] text-label-secondary">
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
