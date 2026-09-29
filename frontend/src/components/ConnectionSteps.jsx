import React from 'react';

const ICON = {
  pending: 'radio_button_unchecked',
  running: 'progress_activity',
  ok: 'check_circle',
  failed: 'cancel',
  skipped: 'remove_circle_outline',
};

const ICON_COLOR = {
  pending: 'text-on-surface-variant/40 dark:text-slate-600',
  running: 'text-primary animate-spin',
  ok: 'text-emerald-500',
  failed: 'text-error',
  skipped: 'text-on-surface-variant/30 dark:text-slate-700',
};

function duration(ms) {
  if (ms == null) return null;
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** The edge node's connection checks: which ran, which failed, and why. */
export default function ConnectionSteps({ steps = [] }) {
  if (!steps.length) return null;

  return (
    <ol className="space-y-3">
      {steps.map((step) => {
        const muted = step.status === 'pending' || step.status === 'skipped';
        return (
          <li key={step.key} className="flex items-start gap-3">
            <span className={`material-symbols-outlined text-[18px] mt-px ${ICON_COLOR[step.status] || ICON_COLOR.pending}`}>
              {ICON[step.status] || ICON.pending}
            </span>
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className={`text-xs font-semibold ${
                  step.status === 'failed'
                    ? 'text-error'
                    : muted ? 'text-on-surface-variant/60 dark:text-slate-500' : 'text-on-surface dark:text-white'
                }`}>
                  {step.label}
                </span>
                {duration(step.ms) && (
                  <span className="font-technical-data text-[10px] text-on-surface-variant/60 dark:text-slate-500 shrink-0">
                    {duration(step.ms)}
                  </span>
                )}
              </div>
              {step.detail && (
                <p className={`text-[11px] leading-snug mt-0.5 break-words ${
                  step.status === 'failed' ? 'text-error/90' : 'text-on-surface-variant dark:text-slate-400'
                }`}>
                  {step.detail}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
