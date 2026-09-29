import React, { useEffect, useState } from 'react';
import BambuCredentialsFields from './BambuCredentialsFields';
import ConnectionSteps from './ConnectionSteps';
import LiveDetection from './LiveDetection';
import PrinterTelemetry from './PrinterTelemetry';
import useBambuConnection from '../lib/useBambuConnection';

function Notice({ tone = 'info', icon, children }) {
  const tones = {
    error: 'bg-error/5 border-error/25 text-error',
    warning: 'bg-secondary/5 border-secondary/25 text-secondary',
    info: 'bg-primary/5 border-primary/20 text-primary',
  };
  return (
    <div className={`flex items-start gap-2.5 border rounded-xl px-4 py-3 text-xs ${tones[tone]}`}>
      <span className="material-symbols-outlined text-[16px] mt-px">{icon}</span>
      <div className="leading-relaxed">{children}</div>
    </div>
  );
}

const primaryButton = 'bg-primary hover:bg-blue-700 text-white font-label-caps font-bold px-6 py-2.5 rounded-full text-xs transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed';
const secondaryButton = 'px-5 py-2.5 rounded-full border border-outline-variant dark:border-slate-700 text-on-surface dark:text-white font-label-caps text-xs font-bold hover:border-primary hover:text-primary transition-all disabled:opacity-50';

/**
 * Bambu Lab printer detail: the connection gate, then the live view.
 *
 * Nothing live is rendered until the detection edge reports THIS printer as
 * connected. Until then the operator sees which connection check is running
 * or failed, and can connect with the saved details or enter new ones.
 */
export default function BambuLivePanel({ printer, live, config }) {
  const connection = useBambuConnection();
  const saved = connection.printer ? { ...printer, ...connection.printer } : printer;
  const printerId = saved._id || saved.id;

  const [editing, setEditing] = useState(!saved.serial);
  const [details, setDetails] = useState({ ip: saved.ip || '', serial: saved.serial || '', accessCode: '' });
  const [httpLink, setHttpLink] = useState(null);
  const [edgeError, setEdgeError] = useState('');

  // The retained MQTT message delivers the link state as soon as the broker
  // connects; poll over HTTP only until then, or if MQTT never comes up.
  useEffect(() => {
    if (live.brokerConnected && live.printer) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const r = await fetch('/api/printguard/printer', { credentials: 'include' });
        const data = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (r.ok) {
          setHttpLink(data);
          setEdgeError('');
        } else {
          setHttpLink(null);
          setEdgeError(data.error || 'The detection edge node is not reachable.');
        }
      } catch {
        if (!cancelled) setEdgeError('Cannot reach the dashboard backend.');
      }
    };
    load();
    const timer = setInterval(load, 3000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [live.brokerConnected, live.printer]);

  useEffect(() => {
    if (connection.phase === 'connected') setEditing(false);
  }, [connection.phase]);

  const link = live.printer || httpLink;
  const edgeOffline = live.status?.online === false || (!link && Boolean(edgeError));
  const forThisPrinter = Boolean(link && saved.serial && link.serial === saved.serial);
  const connectedHere = forThisPrinter && link.state === 'connected';

  const connect = (withDetails) => {
    const body = withDetails
      ? { ip: details.ip.trim(), serial: details.serial.trim(), accessCode: details.accessCode }
      : {};
    connection.start(`/api/printers/${printerId}/connect`, body);
  };

  const disconnect = async () => {
    try {
      await fetch(`/api/printers/${printerId}/disconnect`, { method: 'POST', credentials: 'include' });
    } catch {
      /* the link state shows the outcome */
    }
    connection.reset();
  };

  if (connectedHere) {
    return (
      <div className="space-y-6">
        <LiveDetection config={config} detections={live.detections} status={live.status} />
        <PrinterTelemetry telemetry={live.telemetry} brokerConnected={live.brokerConnected} />
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-outline-variant dark:border-slate-800 rounded-2xl px-5 py-3">
          <span className="flex items-center gap-2 text-[11px] font-technical-data text-on-surface-variant dark:text-slate-400">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            Connected to {link.serial} at {link.ip}
            {link.firmware ? ` · firmware ${link.firmware}` : ''}
            {link.health?.camera_fps ? ` · camera ${link.health.camera_fps} fps` : ''}
          </span>
          <button type="button" onClick={disconnect} className={secondaryButton}>
            Disconnect
          </button>
        </div>
      </div>
    );
  }

  const edgeBusy = forThisPrinter && ['connecting', 'reconnecting'].includes(link.state);
  const inFlight = connection.busy || edgeBusy;
  const steps = connection.steps.length ? connection.steps : forThisPrinter ? link.steps || [] : [];
  const failedHere = connection.phase === 'failed'
    || (forThisPrinter && !connection.busy && ['failed', 'lost'].includes(link.state));
  const failure = connection.phase === 'failed'
    ? { message: connection.message, hint: connection.hint }
    : { message: link?.message, hint: link?.hint };
  const otherPrinter = Boolean(link?.serial) && link.serial !== saved.serial
    && ['connected', 'connecting', 'reconnecting'].includes(link.state);

  let title = 'Printer not connected';
  if (inFlight) title = 'Connecting to the printer';
  else if (forThisPrinter && link.state === 'lost') title = 'Connection to the printer lost';
  else if (failedHere) title = 'Connection failed';

  return (
    <div className="bg-white dark:bg-slate-900 border border-outline-variant dark:border-slate-800 rounded-2xl p-6 space-y-5">
      <div className="flex items-start gap-3">
        <span className={`material-symbols-outlined text-2xl ${
          inFlight ? 'text-primary animate-spin' : failedHere ? 'text-error' : 'text-on-surface-variant dark:text-slate-400'
        }`}>
          {inFlight ? 'progress_activity' : failedHere ? 'link_off' : 'link'}
        </span>
        <div>
          <h3 className="text-base font-bold text-on-surface dark:text-white">{title}</h3>
          <p className="text-xs text-on-surface-variant dark:text-slate-400 mt-1">
            The live feed of every detection solution and the printer parameters appear once every connection check has passed.
          </p>
        </div>
      </div>

      {edgeOffline && (
        <Notice tone="error" icon="cloud_off">
          {edgeError || 'The detection edge node is offline.'} Start it with <code className="font-mono">cd PrintGuard &amp;&amp; python run.py</code>.
        </Notice>
      )}
      {otherPrinter && !inFlight && (
        <Notice tone="warning" icon="swap_horiz">
          The detection edge is currently attached to printer {link.serial}. Connecting this printer switches it over.
        </Notice>
      )}
      {steps.length > 0 && (
        <div className="bg-slate-50 dark:bg-slate-950/60 border border-outline-variant/40 dark:border-slate-800 rounded-xl p-4">
          <ConnectionSteps steps={steps} />
        </div>
      )}
      {failedHere && !inFlight && failure.message && (
        <Notice tone="error" icon="error">
          {failure.message}
          {failure.hint && <span className="block mt-1 opacity-80">{failure.hint}</span>}
        </Notice>
      )}

      {editing ? (
        <form onSubmit={(e) => { e.preventDefault(); connect(true); }} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <BambuCredentialsFields
              values={details}
              onChange={setDetails}
              errors={connection.fieldErrors}
              disabled={inFlight}
              accessCodeHelp={saved.serial ? 'Leave blank to use the saved code' : undefined}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={inFlight || edgeOffline} className={primaryButton}>
              {inFlight ? 'Verifying…' : 'Verify and connect'}
            </button>
            {saved.serial && (
              <button type="button" onClick={() => setEditing(false)} disabled={inFlight} className={secondaryButton}>
                Cancel
              </button>
            )}
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => connect(false)} disabled={inFlight || edgeOffline} className={primaryButton}>
            {inFlight ? 'Verifying…' : failedHere ? 'Retry connection' : 'Connect'}
          </button>
          <button type="button" onClick={() => setEditing(true)} disabled={inFlight} className={secondaryButton}>
            Change connection details
          </button>
          <span className="font-technical-data text-[11px] text-on-surface-variant dark:text-slate-500">
            {saved.ip} · {saved.serial}
          </span>
        </div>
      )}
    </div>
  );
}
