import type { AuditLogEntry } from '../types';
import { formatDateTimeDMY } from '../domain/formatters';

function formatActionLabel(action: string): string {
  return action
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function AuditTimeline({ logs }: { logs: AuditLogEntry[] }) {
  if (!logs || logs.length === 0) {
    return (
      <div className="rounded-md border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
        No audit events recorded yet.
      </div>
    );
  }

  return (
    <div className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
      {logs.map((entry) => (
        <div key={entry.id} className="px-4 py-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-sm font-semibold text-slate-900">
                {formatActionLabel(entry.action)}
              </span>
              <span className="text-xs text-slate-500">by {entry.userName}</span>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {formatDateTimeDMY(entry.timestamp)}
            </span>
          </div>

          {entry.comment && (
            <p className="mt-1 text-sm text-slate-700">{entry.comment}</p>
          )}

          {(entry.before !== undefined || entry.after !== undefined) && (
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
              {entry.before !== undefined && (
                <div className="rounded bg-slate-50 border border-slate-200 p-2 font-mono text-slate-600 overflow-x-auto">
                  <div className="font-sans text-[11px] font-medium text-slate-500 mb-0.5">
                    Before
                  </div>
                  <pre className="whitespace-pre-wrap break-words text-[11px]">
                    {JSON.stringify(entry.before, null, 2)}
                  </pre>
                </div>
              )}
              {entry.after !== undefined && (
                <div className="rounded bg-slate-50 border border-slate-200 p-2 font-mono text-slate-700 overflow-x-auto">
                  <div className="font-sans text-[11px] font-medium text-slate-500 mb-0.5">
                    After
                  </div>
                  <pre className="whitespace-pre-wrap break-words text-[11px]">
                    {JSON.stringify(entry.after, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
