import React, { useEffect, useState } from 'react';

const SEVERITY = {
  CRITICAL: { dot: 'bg-error', text: 'text-error', label: 'CRITICAL' },
  WARNING: { dot: 'bg-secondary', text: 'text-secondary', label: 'WARNING' },
  MINOR: { dot: 'bg-amber-500', text: 'text-amber-500', label: 'MINOR' },
  NORMAL: { dot: 'bg-emerald-500', text: 'text-emerald-500', label: 'NORMAL' },
  UNKNOWN: { dot: 'bg-slate-400', text: 'text-on-surface-variant dark:text-slate-400', label: '—' },
};

const STAGE_TEXT = {
  monitoring: 'Screening every frame',
  suspect: 'Defect seen — confirming it persists',
  verifying: 'Escalated — YOLOv8 verifying',
  confirmed: 'Confirmed defect',
  starting: 'Waiting for the first frame',
  waiting_for_printer: 'Waiting for the printer',
};

const NAMES = { 1: 'ShuffleNet + YOLOv8', 2: 'MobileNetV3 + Grad-CAM', 3: 'MobileNetV3 + SSDLite' };

/** An MJPEG stream from the edge node, with a retry when the connection drops. */
function Feed({ src, alt, className = '' }) {
  const [broken, setBroken] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setBroken(false);
  }, [src]);

  if (!src) return <div className={`bg-slate-950 ${className}`} />;
  if (broken) {
    return (
      <div className={`bg-slate-950 flex flex-col items-center justify-center gap-2 ${className}`}>
        <span className="material-symbols-outlined text-slate-600 text-3xl">videocam_off</span>
        <button
          type="button"
          onClick={() => { setBroken(false); setAttempt((n) => n + 1); }}
          className="text-[10px] text-primary hover:underline font-technical-data"
        >
          retry stream
        </button>
      </div>
    );
  }
  const separator = src.includes('?') ? '&' : '?';
  return (
    <img
      key={attempt}
      src={`${src}${separator}r=${attempt}`}
      alt={alt}
      onError={() => setBroken(true)}
      className={`bg-slate-950 object-contain ${className}`}
    />
  );
}

function Stat({ label, value, className = '' }) {
  return (
    <div>
      <div className="font-label-caps text-[10px] uppercase tracking-wider text-on-surface-variant/70 dark:text-slate-500 mb-1">{label}</div>
      <div className={`font-technical-data font-bold text-lg text-on-surface dark:text-white ${className}`}>{value}</div>
    </div>
  );
}

const defectText = (d) => (d ? d.defect || 'Normal' : '—');
const accuracyText = (d) => (d ? `${Number(d.accuracy_pct || 0).toFixed(1)}%` : '—');

/**
 * The processed live feed of every detection solution.
 *
 * All three solutions analyse each camera frame on the edge node. The active
 * one — the operator's choice — is shown large and is the only one allowed to
 * pause the printer; the others run alongside so they can be compared live.
 */
export default function LiveDetection({ config, detections, status }) {
  const [active, setActive] = useState(status?.method ?? null);
  const [snapshot, setSnapshot] = useState({});
  const [switching, setSwitching] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (status?.method) setActive(status.method);
  }, [status?.method]);

  // First paint: the latest results over HTTP, until MQTT delivers fresh ones.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/printguard/detections', { credentials: 'include' });
        if (!r.ok) return;
        const data = await r.json();
        if (cancelled) return;
        setSnapshot(data.solutions || {});
        setActive((current) => current ?? data.active ?? 1);
      } catch {
        /* MQTT fills this in */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const activeId = active ?? 1;
  const feeds = config?.video?.solutions || {};
  const solutions = [1, 2, 3].map((id) => ({
    id,
    data: detections?.[String(id)] || snapshot[String(id)] || null,
  }));
  const current = solutions.find((s) => s.id === activeId)?.data;
  const sev = SEVERITY[current?.severity] || SEVERITY.UNKNOWN;

  const activate = async (id) => {
    if (id === activeId || switching) return;
    setSwitching(id);
    setError('');
    try {
      const r = await fetch('/api/printguard/method', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: id }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.ok === false) setError(data.error || `Could not activate solution ${id}.`);
      else setActive(id);
    } catch {
      setError('Could not reach the detection edge.');
    } finally {
      setSwitching(null);
    }
  };

  return (
    <section className="space-y-4">
      <div className="relative bg-white dark:bg-slate-900 border border-outline-variant dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="absolute top-4 left-4 z-10 flex items-center gap-2 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md px-3 py-1.5 rounded-lg border border-outline-variant/30 dark:border-slate-800/60 text-xs">
          <span className="w-2 h-2 rounded-full bg-error animate-pulse" />
          <span className="font-technical-data text-on-surface dark:text-white font-semibold">
            LIVE · SOLUTION {activeId} · {NAMES[activeId]}
          </span>
        </div>
        {current && (
          <div className="absolute top-4 right-4 z-10 flex items-center gap-2 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md px-3 py-1.5 rounded-lg border border-outline-variant/30 dark:border-slate-800/60 text-xs">
            <span className={`w-2 h-2 rounded-full ${sev.dot} ${current.is_defect ? 'animate-pulse' : ''}`} />
            <span className={`font-technical-data font-bold ${sev.text}`}>{defectText(current)}</span>
            <span className="font-technical-data text-on-surface-variant dark:text-slate-400">{accuracyText(current)}</span>
          </div>
        )}
        <Feed src={feeds[activeId]} alt={`Live processed feed — ${NAMES[activeId]}`} className="w-full aspect-video" />
      </div>

      <div className="bg-white dark:bg-slate-900 border border-outline-variant dark:border-slate-800 rounded-2xl p-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Stat label="Defect" value={defectText(current)} className={sev.text} />
        <Stat label="Model accuracy" value={accuracyText(current)} />
        <Stat label="Severity" value={sev.label} className={sev.text} />
        <Stat label="Regions" value={current ? current.box_count ?? 0 : '—'} />
        <p className="col-span-2 sm:col-span-4 text-[11px] text-on-surface-variant dark:text-slate-400 font-technical-data">
          {STAGE_TEXT[current?.stage] || current?.stage || 'Waiting for results'}
          {current?.stage === 'suspect' && current?.extra?.persist_target
            ? ` — ${Number(current.extra.held_seconds || 0).toFixed(1)}s of ${current.extra.persist_target}s`
            : ''}
          {current?.inference_ms ? ` · ${Math.round(current.inference_ms)} ms per frame` : ''}
        </p>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="font-label-caps text-xs font-bold uppercase tracking-wider text-on-surface dark:text-white">
            All detection solutions — live
          </span>
          <span className="text-[10px] text-on-surface-variant dark:text-slate-400 font-technical-data">
            Only the active solution can pause the printer
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {solutions.map(({ id, data }) => {
            const s = SEVERITY[data?.severity] || SEVERITY.UNKNOWN;
            const isActive = id === activeId;
            return (
              <div
                key={id}
                className={`bg-white dark:bg-slate-900 rounded-2xl overflow-hidden border transition-all ${
                  isActive ? 'border-primary ring-2 ring-primary/30' : 'border-outline-variant dark:border-slate-800'
                }`}
              >
                <Feed src={feeds[id] ? `${feeds[id]}?size=thumb` : null} alt={`Live feed — ${NAMES[id]}`} className="w-full aspect-video" />
                <div className="p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-technical-data text-[10px] font-bold text-on-surface-variant dark:text-slate-400">SOLUTION {id}</span>
                    {isActive && <span className="font-label-caps text-[10px] font-bold text-primary">ACTIVE</span>}
                  </div>
                  <div className="text-xs font-semibold text-on-surface dark:text-white">{NAMES[id]}</div>
                  <div className="flex items-center justify-between text-[11px] font-technical-data">
                    <span className={`flex items-center gap-1.5 ${s.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
                      {defectText(data)}
                    </span>
                    <span className="text-on-surface-variant dark:text-slate-400">{data ? accuracyText(data) : ''}</span>
                  </div>
                  <div className="text-[10px] text-on-surface-variant/80 dark:text-slate-500 truncate">
                    {STAGE_TEXT[data?.stage] || data?.stage || '—'}
                  </div>
                  <button
                    type="button"
                    onClick={() => activate(id)}
                    disabled={isActive || switching !== null}
                    className={`w-full py-2 rounded-lg text-[11px] font-bold transition-all ${
                      isActive
                        ? 'bg-primary/10 text-primary cursor-default'
                        : 'border border-outline-variant dark:border-slate-700 text-on-surface dark:text-white hover:border-primary hover:text-primary disabled:opacity-50'
                    }`}
                  >
                    {switching === id ? 'Activating…' : isActive ? 'Active solution' : 'Make active'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {error && <p className="mt-3 text-[11px] text-error">{error}</p>}
      </div>
    </section>
  );
}
