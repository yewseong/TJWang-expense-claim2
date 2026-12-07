import { AlertTriangle } from 'lucide-react';
import type { ClaimStatus, Company, LineFlag } from '../types';
import { useAuthenticatedObjectUrl } from './AuthenticatedMedia';

export const STATUS_CONFIG: Record<
  ClaimStatus,
  { label: string; className: string }
> = {
  DRAFT: {
    label: 'Draft',
    className: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  PENDING_HOD: {
    label: 'Pending HOD',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  PENDING_COMPANY_HEAD: {
    label: 'Pending Company Head',
    className: 'bg-orange-50 text-orange-800 border-orange-200',
  },
  FINANCE_CHECK: {
    label: 'Finance Check',
    className: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  PENDING_CFO: {
    label: 'Pending Group CFO',
    className: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  APPROVED: {
    label: 'Approved',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  PAID: {
    label: 'Paid',
    className: 'bg-green-100 text-green-900 border-green-300',
  },
  RETURNED: {
    label: 'Returned',
    className: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  REJECTED: {
    label: 'Rejected',
    className: 'bg-red-50 text-red-800 border-red-200',
  },
  WITHDRAWN: {
    label: 'Withdrawn',
    className: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  },
};

export function StatusBadge({
  status,
  large = false,
}: {
  status: ClaimStatus;
  large?: boolean;
}) {
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.DRAFT;
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap shrink-0 rounded border font-medium ${
        large ? 'px-2.5 py-1 text-sm' : 'px-2 py-0.5 text-xs'
      } ${cfg.className}`}
    >
      {cfg.label}
    </span>
  );
}

export function PartiallyApprovedBadge({ large = false }: { large?: boolean }) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap shrink-0 rounded border border-amber-300 bg-amber-50 font-medium text-amber-900 ${
        large ? 'px-2.5 py-1 text-sm' : 'px-2 py-0.5 text-xs'
      }`}
    >
      Partially approved
    </span>
  );
}

export function OverLimitQueueBadge({
  count,
  large = false,
}: {
  count: number;
  large?: boolean;
}) {
  if (count <= 0) return null;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded border border-amber-400 bg-amber-50 font-semibold text-amber-950 ${
        large ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-xs'
      }`}
    >
      <AlertTriangle className={large ? 'h-4 w-4 text-amber-700 shrink-0' : 'h-3.5 w-3.5 text-amber-700 shrink-0'} />
      <span>Over limit — decision needed ({count})</span>
    </span>
  );
}

export function FlagBadge({ flag }: { flag: LineFlag }) {
  const styles =
    flag.severity === 'error'
      ? 'bg-red-50 text-red-800 border-red-200'
      : flag.severity === 'warning'
        ? 'bg-amber-50 text-amber-900 border-amber-200'
        : 'bg-sky-50 text-sky-800 border-sky-200';
  return (
    <span
      title={flag.plainText}
      className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium ${styles}`}
    >
      {flag.label}
    </span>
  );
}

export function CompanyLogo({
  company,
  size = 44,
}: {
  company: Company | undefined;
  size?: number;
}) {
  const logoPath = company?.logo || '';
  const needsAuthFetch = logoPath.startsWith('/api/');
  const { objectUrl } = useAuthenticatedObjectUrl(needsAuthFetch ? logoPath : null);
  const resolvedSrc = needsAuthFetch ? objectUrl : logoPath;

  if (resolvedSrc) {
    return (
      <img
        src={resolvedSrc}
        alt={`${company?.name || 'Wang Group'} logo`}
        referrerPolicy="no-referrer"
        style={{ width: size, height: size }}
        className="object-contain rounded border border-slate-200 bg-white p-1 shrink-0"
      />
    );
  }

  const prefix = (company?.pvPrefix || 'WG').slice(0, 3).toUpperCase();
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded border border-teal-900 bg-teal-900 text-white flex items-center justify-center font-mono font-semibold tracking-tight shrink-0 select-none"
      aria-label={`${company?.name || 'Wang Group'} monogram`}
    >
      <span style={{ fontSize: Math.max(11, Math.round(size * 0.3)) }}>{prefix}</span>
    </div>
  );
}
