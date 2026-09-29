import React, { useEffect, useState } from 'react';

const isNum = (v) => v !== null && v !== undefined && !Number.isNaN(Number(v));
const fixed = (v, digits = 1) => (isNum(v) ? Number(v).toFixed(digits) : '—');
const percent = (v) => (isNum(v) ? `${v}%` : '—');

function duration(minutes) {
  if (!isNum(minutes)) return '—';
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${minutes} min`;
}

const card = 'bg-white dark:bg-slate-900 border border-outline-variant dark:border-slate-800 rounded-2xl';

function TemperatureCard({ label, value, target, max }) {
  const width = isNum(value) ? Math.min(100, (Number(value) / max) * 100) : 0;
  const heating = isNum(target) && Number(target) > 0 && isNum(value) && Math.abs(Number(target) - Number(value)) > 2;
  return (
    <div className={`${card} p-4 flex flex-col justify-between`}>
      <span className="font-label-caps text-[10px] text-on-surface-variant dark:text-slate-400 font-bold uppercase tracking-wide">{label}</span>
      <div className="mt-3 flex items-baseline gap-1">
        <span className="font-technical-data text-2xl font-bold text-on-surface dark:text-white">{fixed(value)}</span>
        <span className="text-sm text-on-surface-variant dark:text-slate-400">°C</span>
      </div>
      <div className="mt-3 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
        <div className={`h-full transition-all duration-700 ${heating ? 'bg-secondary' : 'bg-primary'}`} style={{ width: `${width}%` }} />
      </div>
      <span className="text-[10px] font-technical-data text-on-surface-variant dark:text-slate-400 mt-2">
        TARGET {isNum(target) && Number(target) > 0 ? `${fixed(target, 0)}°C` : 'OFF'}{heating ? ' · HEATING' : ''}
      </span>
    </div>
  );
}

function StatCard({ label, value, sub, bar }) {
  return (
    <div className={`${card} p-4 flex flex-col justify-between`}>
      <span className="font-label-caps text-[10px] text-on-surface-variant dark:text-slate-400 font-bold uppercase tracking-wide">{label}</span>
      <div className="mt-3 font-technical-data text-2xl font-bold text-primary">{value}</div>
      {isNum(bar) && (
        <div className="mt-3 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
          <div className="h-full bg-primary transition-all duration-700" style={{ width: `${Math.min(100, Number(bar))}%` }} />
        </div>
      )}
      <span className="text-[10px] font-technical-data text-on-surface-variant dark:text-slate-400 mt-2 truncate">{sub}</span>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex justify-between gap-4 py-2 border-b border-outline-variant/30 dark:border-slate-800/60 last:border-0">
      <span className="text-xs text-on-surface-variant dark:text-slate-400">{label}</span>
      <span className="font-technical-data text-xs font-semibold text-on-surface dark:text-white text-right truncate">
        {value === null || value === undefined || value === '' ? '—' : value}
      </span>
    </div>
  );
}

/** Real-time printer parameters, exactly as published by the edge node over MQTT. */
export default function PrinterTelemetry({ telemetry, brokerConnected }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const t = telemetry || {};
  const age = t.timestamp ? Math.max(0, Math.round(now / 1000 - t.timestamp)) : null;
  const stale = age !== null && age > 10;
  const live = brokerConnected && telemetry && !stale;
  const layers = isNum(t.total_layers) && t.total_layers > 0 ? `Layer ${t.current_layer ?? 0} / ${t.total_layers}` : 'No layer data';

  let badge = 'WAITING FOR MQTT TELEMETRY';
  if (!brokerConnected) badge = 'MQTT BROKER DISCONNECTED';
  else if (telemetry && stale) badge = `LAST UPDATE ${age}s AGO`;
  else if (telemetry) badge = 'LIVE VIA MQTT';

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-primary text-[18px]">sensors</span>
          <span className="font-label-caps text-xs font-bold uppercase tracking-wider text-on-surface dark:text-white">Printer parameters</span>
        </div>
        <span className="flex items-center gap-2 font-technical-data text-[10px] text-on-surface-variant dark:text-slate-400">
          <span className={`w-2 h-2 rounded-full ${live ? 'bg-emerald-500 animate-pulse' : 'bg-secondary'}`} />
          {badge}
        </span>
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <TemperatureCard label="Nozzle" value={t.nozzle_temp} target={t.nozzle_target} max={300} />
        <TemperatureCard label="Bed" value={t.bed_temp} target={t.bed_target} max={120} />
        <StatCard label="Progress" value={percent(t.progress)} sub={layers} bar={t.progress} />
        <StatCard
          label="Time remaining"
          value={duration(t.remaining_min)}
          sub={t.state ? `${t.state}${t.stage_name ? ` · ${t.stage_name}` : ''}` : '—'}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className={`${card} px-5 py-2`}>
          <Row label="Job" value={t.task_name} />
          <Row label="Printer state" value={t.state} />
          <Row label="Stage" value={t.stage_name} />
          <Row label="Chamber temperature" value={isNum(t.chamber_temp) ? `${fixed(t.chamber_temp)} °C` : 'not reported'} />
          <Row label="Speed" value={t.speed_level_name ? `${t.speed_level_name} (${t.speed_percent ?? '—'}%)` : null} />
          <Row label="Print error code" value={t.print_error ? String(t.print_error) : t.state ? 'none' : null} />
        </div>
        <div className={`${card} px-5 py-2`}>
          <Row label="Part cooling fan" value={percent(t.fan_part_cooling_pct)} />
          <Row label="Auxiliary fan" value={percent(t.fan_aux_pct)} />
          <Row label="Chamber fan" value={percent(t.fan_chamber_pct)} />
          <Row label="Hotend fan" value={percent(t.fan_heatbreak_pct)} />
          <Row
            label="Nozzle"
            value={isNum(t.nozzle_diameter) ? `${t.nozzle_diameter} mm${t.nozzle_type ? ` · ${String(t.nozzle_type).split('_').join(' ')}` : ''}` : null}
          />
          <Row label="Wi-Fi signal" value={t.wifi_signal} />
          <Row label="Chamber light" value={t.chamber_light} />
          <Row label="Firmware" value={t.firmware} />
        </div>
      </div>
    </section>
  );
}
