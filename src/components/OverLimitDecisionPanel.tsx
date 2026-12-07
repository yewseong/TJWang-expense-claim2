import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type {
  AmountDecision,
  AmountDecisionOption,
  ApprovalStepRole,
  Category,
  Claim,
  ClaimLine,
} from '../types';
import {
  getLineOverLimitInfo,
  getOverLimitLines,
  validateAmountDecision,
  type LineAmountDecisionInput,
} from '../domain/approvedAmounts';
import { formatDateTimeDMY, formatRM } from '../domain/formatters';

function stepRoleLabel(role: ApprovalStepRole): string {
  switch (role) {
    case 'HOD':
      return 'HOD';
    case 'COMPANY_HEAD':
      return 'Company Head';
    case 'CFO_OFFICE':
      return 'CFO Office';
    case 'GROUP_CFO':
      return 'Group CFO';
    default:
      return role;
  }
}

export function decisionOptionLabel(option: AmountDecisionOption): string {
  switch (option) {
    case 'LIMIT':
      return 'limit';
    case 'FULL':
      return 'full receipt';
    case 'CUSTOM':
      return 'custom';
    case 'DISALLOW':
      return 'disallow';
    default:
      return option;
  }
}

export function buildInitialLineDecisions(
  claim: Claim,
  categories: Category[],
): Record<string, LineAmountDecisionInput | undefined> {
  const result: Record<string, LineAmountDecisionInput | undefined> = {};
  for (const line of getOverLimitLines(claim, categories)) {
    const last = line.amountDecisions?.[line.amountDecisions.length - 1];
    if (last) {
      result[line.id] = {
        option: last.option,
        customAmount: last.option === 'CUSTOM' ? last.approvedAmount : undefined,
        reason: last.reason || '',
      };
    } else {
      result[line.id] = undefined;
    }
  }
  return result;
}

export function formatDecisionHistoryLine(d: AmountDecision): string {
  const reasonPart = d.reason ? ` — '${d.reason}'` : '';
  return `${stepRoleLabel(d.stepRole)} ${d.userName} approved ${formatRM(d.approvedAmount)} (${decisionOptionLabel(d.option)})${reasonPart} — ${formatDateTimeDMY(d.timestamp)}`;
}

interface OverLimitDecisionPanelProps {
  line: ClaimLine;
  categories: Category[];
  canAct: boolean;
  value?: LineAmountDecisionInput;
  onChange?: (next: LineAmountDecisionInput) => void;
  largeText?: boolean;
}

export function OverLimitDecisionPanel({
  line,
  categories,
  canAct,
  value,
  onChange,
  largeText = false,
}: OverLimitDecisionPanelProps) {
  const { category, limitRM, isOverLimit, overBy } = getLineOverLimitInfo(line, categories);
  const decisions = line.amountDecisions || [];
  const hasApprovedDifference =
    line.approvedAmount !== null && line.approvedAmount !== line.amount;

  if (!isOverLimit && decisions.length === 0 && !hasApprovedDifference) {
    return null;
  }

  const effectiveApproved = line.approvedAmount ?? line.amount;
  const latestDecision = decisions[decisions.length - 1];

  const validation =
    canAct && isOverLimit && value
      ? validateAmountDecision(
          line,
          category,
          value.option,
          value.customAmount,
          value.reason,
        )
      : null;

  const isReasonRequired =
    value?.option === 'LIMIT' ||
    value?.option === 'DISALLOW' ||
    (value?.option === 'CUSTOM' &&
      (typeof value.customAmount !== 'number' || value.customAmount < line.amount));

  const baseText = largeText ? 'text-base' : 'text-xs';
  const headingText = largeText ? 'text-lg' : 'text-xs';

  return (
    <div className="space-y-3">
      {/* Over-limit comparison banner */}
      {isOverLimit && limitRM !== null && (
        <div
          className={`rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center gap-2 text-amber-950 ${baseText}`}
        >
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
          <span className="font-semibold">
            Claimed {formatRM(line.amount)} | Category limit {formatRM(limitRM)} | Over by{' '}
            {formatRM(overBy)}
          </span>
        </div>
      )}

      {/* Outcome / previous decision summary visible to everyone */}
      {(decisions.length > 0 || hasApprovedDifference) && (
        <div
          className={`rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 space-y-1.5 ${baseText}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">
              Claimed {formatRM(line.amount)} → Approved {formatRM(effectiveApproved)}
            </span>
            {latestDecision && (
              <span className="text-slate-600">
                Latest: {stepRoleLabel(latestDecision.stepRole)} {latestDecision.userName} (
                {decisionOptionLabel(latestDecision.option)})
              </span>
            )}
          </div>
          {decisions.length > 0 && (
            <ul className="space-y-1 text-slate-700 border-t border-slate-200 pt-1.5">
              {decisions.map((d) => (
                <li key={d.id} className="leading-snug">
                  {formatDecisionHistoryLine(d)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Interactive 4-option decision control for the acting approver on over-limit lines */}
      {canAct && isOverLimit && limitRM !== null && onChange && (
        <div className="rounded-md border-2 border-amber-400 bg-amber-50/50 p-3.5 space-y-3">
          <div className={`font-bold text-slate-900 flex items-center justify-between gap-2 ${headingText}`}>
            <span>Over-limit amount decision required</span>
            {validation?.valid && (
              <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold">
                <CheckCircle2 className="h-4 w-4" />
                {formatRM(validation.approvedAmount)}
              </span>
            )}
          </div>

          <div className={`space-y-2 ${baseText}`}>
            {/* (a) Approve limit amount */}
            <label className="flex items-center gap-2.5 cursor-pointer text-slate-900">
              <input
                type="radio"
                name={`decision-${line.id}`}
                checked={value?.option === 'LIMIT'}
                onChange={() =>
                  onChange({
                    option: 'LIMIT',
                    reason: value?.reason || '',
                  })
                }
                className="h-4 w-4 border-slate-400 text-teal-900"
              />
              <span>
                Approve limit amount — <strong className="font-mono">{formatRM(limitRM)}</strong>
              </span>
            </label>

            {/* (b) Approve full receipt amount */}
            <label className="flex items-center gap-2.5 cursor-pointer text-slate-900">
              <input
                type="radio"
                name={`decision-${line.id}`}
                checked={value?.option === 'FULL'}
                onChange={() =>
                  onChange({
                    option: 'FULL',
                    reason: value?.reason || '',
                  })
                }
                className="h-4 w-4 border-slate-400 text-teal-900"
              />
              <span>
                Approve full receipt amount —{' '}
                <strong className="font-mono">{formatRM(line.amount)}</strong>
              </span>
            </label>

            {/* (c) Approve another amount */}
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-2.5 cursor-pointer text-slate-900">
                <input
                  type="radio"
                  name={`decision-${line.id}`}
                  checked={value?.option === 'CUSTOM'}
                  onChange={() =>
                    onChange({
                      option: 'CUSTOM',
                      customAmount:
                        typeof value?.customAmount === 'number' && value.customAmount > 0
                          ? value.customAmount
                          : limitRM,
                      reason: value?.reason || '',
                    })
                  }
                  className="h-4 w-4 border-slate-400 text-teal-900"
                />
                <span>Approve another amount (RM, max {formatRM(line.amount)})</span>
              </label>
              {value?.option === 'CUSTOM' && (
                <input
                  type="number"
                  min="0.01"
                  max={line.amount}
                  step="0.01"
                  value={value.customAmount ?? ''}
                  onChange={(e) =>
                    onChange({
                      option: 'CUSTOM',
                      customAmount: e.target.value === '' ? undefined : parseFloat(e.target.value),
                      reason: value.reason || '',
                    })
                  }
                  aria-label={`Custom approved amount for ${line.merchant}`}
                  className="w-32 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                />
              )}
            </div>

            {/* (d) Disallow this line */}
            <label className="flex items-center gap-2.5 cursor-pointer text-red-900">
              <input
                type="radio"
                name={`decision-${line.id}`}
                checked={value?.option === 'DISALLOW'}
                onChange={() =>
                  onChange({
                    option: 'DISALLOW',
                    reason: value?.reason || '',
                  })
                }
                className="h-4 w-4 border-slate-400 text-red-700"
              />
              <span>Disallow this line (RM 0.00)</span>
            </label>
          </div>

          {/* Reason text box */}
          {value?.option && (
            <div className="pt-1">
              <label className={`block font-medium text-slate-800 mb-1 ${baseText}`}>
                Reason {isReasonRequired ? <span className="text-red-700">*</span> : '(optional)'}
              </label>
              <input
                type="text"
                value={value.reason || ''}
                onChange={(e) =>
                  onChange({
                    ...value,
                    reason: e.target.value,
                  })
                }
                placeholder={
                  isReasonRequired
                    ? 'Enter reason for this decision (required)...'
                    : 'Optional note for the employee and next approver...'
                }
                className={`w-full rounded-md border bg-white px-3 py-2 text-slate-900 ${
                  validation && !validation.valid
                    ? 'border-red-400'
                    : 'border-slate-300'
                } ${baseText}`}
              />
              {validation && !validation.valid && (
                <p className="mt-1 text-xs font-medium text-red-700">{validation.error}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
