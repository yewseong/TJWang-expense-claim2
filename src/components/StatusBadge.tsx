import { AlertTriangle } from 'lucide-react';
import type { ClaimStatus, Company, LineFlag } from '../types';
import { useAuthenticatedObjectUrl } from './AuthenticatedMedia';

export const STATUS_CONFIG: Record<
  ClaimStatus,
  { label: string; className: string }
> = {
  DRAFT: {
    label: 'Draft',
    className: 'bg-fill text-label-secondary',
  },
  PENDING_HOD: {
    label: 'Pending HOD',
    className: 'bg-warning-tint text-warning',
  },
  PENDING_COMPANY_HEAD: {
    label: 'Pending Company Head',
    className: 'bg-warning-tint text-warning',
  },
  FINANCE_CHECK: {
    label: 'Finance Check',
    className: 'bg-info-tint text-accent',
  },
  PENDING_CFO: {
    label: 'Pending Group CFO',
    className: 'bg-info-tint text-accent',
  },
  APPROVED: {
    label: 'Approved',
    className: 'bg-success-tint text-success',
  },
  PAID: {
    label: 'Paid',
    className: 'bg-success-tint text-success',
  },
  RETURNED: {
    label: 'Returned',
    className: 'bg-warning-tint text-warning',
  },
  REJECTED: {
    label: 'Rejected',
    className: 'bg-danger-tint text-danger',
  },
  WITHDRAWN: {
    label: 'Withdrawn',
    className: 'bg-fill text-label-secondary',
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
      className={`inline-flex items-center whitespace-nowrap shrink-0 rounded-full font-medium ${
        large ? 'px-3 py-1 text-[14px]' : 'px-2.5 py-0.5 text-[13px]'
      } ${cfg.className}`}
    >
      {cfg.label}
    </span>
  );
}

export function PartiallyApprovedBadge({ large = false }: { large?: boolean }) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap shrink-0 rounded-full bg-warning-tint font-medium text-warning ${
        large ? 'px-3 py-1 text-[14px]' : 'px-2.5 py-0.5 text-[13px]'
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
      className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full bg-warning-tint font-medium text-warning ${
        large ? 'px-3 py-1 text-[14px]' : 'px-2.5 py-0.5 text-[13px]'
      }`}
    >
      <AlertTriangle className={large ? 'h-4 w-4 text-warning shrink-0' : 'h-3.5 w-3.5 text-warning shrink-0'} />
      <span>Over limit — decision needed ({count})</span>
    </span>
  );
}

export function FlagBadge({ flag }: { flag: LineFlag }) {
  const styles =
    flag.severity === 'error'
      ? 'bg-danger-tint text-danger'
      : flag.severity === 'warning'
        ? 'bg-warning-tint text-warning'
        : 'bg-info-tint text-accent';
  return (
    <span
      title={flag.plainText}
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-medium ${styles}`}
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
        alt={`${company?.name || 'TJ Wang'} logo`}
        referrerPolicy="no-referrer"
        style={{ width: size, height: size }}
        className="object-contain rounded-[8px] border border-separator bg-white p-1 shrink-0"
      />
    );
  }

  const prefix = (company?.pvPrefix || 'TJW').slice(0, 3).toUpperCase();
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-[8px] bg-accent text-white flex items-center justify-center font-mono font-semibold tracking-tight shrink-0 select-none"
      aria-label={`${company?.name || 'TJ Wang'} monogram`}
    >
      <span style={{ fontSize: Math.max(12, Math.round(size * 0.3)) }}>{prefix}</span>
    </div>
  );
}
