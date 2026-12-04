import type { ReactNode } from 'react';

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y divide-slate-200/80 dark:divide-slate-800" aria-busy="true">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="flex items-center justify-between gap-4 px-5 py-3.5">
          <div className="h-4 w-48 animate-pulse rounded bg-slate-200/70 dark:bg-slate-800" />
          <div className="h-4 w-28 animate-pulse rounded bg-slate-200/70 dark:bg-slate-800" />
          <div className="h-4 w-20 animate-pulse rounded bg-slate-200/70 dark:bg-slate-800" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</p>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function InlineBanner({
  kind,
  message,
  onDismiss,
}: {
  kind: 'error' | 'success' | 'info';
  message: string;
  onDismiss?: () => void;
}) {
  const styles =
    kind === 'error'
      ? 'border-red-200 bg-red-50/70 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
      : kind === 'success'
        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
        : 'border-blue-200 bg-blue-50/70 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300';

  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs ${styles}`}
    >
      <span className="leading-relaxed">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-medium underline underline-offset-2 opacity-80 hover:opacity-100 whitespace-nowrap shrink-0"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}
