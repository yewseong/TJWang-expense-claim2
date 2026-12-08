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
      <div className="apple-card p-8 text-center text-[14px] text-label-secondary">
        No audit events recorded yet.
      </div>
    );
  }

  return (
    <div className="apple-card divide-y divide-separator/60 overflow-hidden">
      {logs.map((entry) => (
        <div key={entry.id} className="px-5 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-[15px] font-semibold text-label">
                {formatActionLabel(entry.action)}
              </span>
              <span className="text-[13px] text-label-secondary">by {entry.userName}</span>
            </div>
            <span className="text-[12px] text-label-secondary tabular-nums">
              {formatDateTimeDMY(entry.timestamp)}
            </span>
          </div>

          {entry.comment && (
            <p className="mt-1.5 text-[14px] text-label">{entry.comment}</p>
          )}

          {(entry.before !== undefined || entry.after !== undefined) && (
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 text-[12px]">
              {entry.before !== undefined && (
                <div className="rounded-[12px] bg-canvas p-3 font-mono text-label-secondary overflow-x-auto">
                  <div className="font-sans text-[12px] font-medium text-label-secondary mb-1">
                    Before
                  </div>
                  <pre className="whitespace-pre-wrap break-words text-[12px]">
                    {JSON.stringify(entry.before, null, 2)}
                  </pre>
                </div>
              )}
              {entry.after !== undefined && (
                <div className="rounded-[12px] bg-canvas p-3 font-mono text-label overflow-x-auto">
                  <div className="font-sans text-[12px] font-medium text-label-secondary mb-1">
                    After
                  </div>
                  <pre className="whitespace-pre-wrap break-words text-[12px]">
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
