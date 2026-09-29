import React, { useState } from 'react';

const inputClass = (hasError) => [
  'w-full bg-white dark:bg-slate-950 border text-on-surface dark:text-white px-4 py-3 rounded-xl',
  'focus:ring-1 outline-none transition-all placeholder:text-outline-variant/50 text-sm font-mono',
  'disabled:opacity-60',
  hasError
    ? 'border-error focus:border-error focus:ring-error'
    : 'border-outline-variant dark:border-slate-800 focus:border-primary focus:ring-primary',
].join(' ');

function Field({ label, error, help, children }) {
  return (
    <div className="space-y-2">
      <label className="font-label-caps text-[10px] text-on-surface-variant dark:text-slate-400 uppercase font-bold tracking-wider">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-[11px] text-error">{error}</p>
      ) : help ? (
        <p className="text-[11px] text-on-surface-variant/70 dark:text-slate-500">{help}</p>
      ) : null}
    </div>
  );
}

/**
 * The three parameters the detection edge needs to reach a Bambu Lab printer.
 * Renders bare fields so it fits whichever grid the parent uses.
 */
export default function BambuCredentialsFields({
  values,
  onChange,
  errors = {},
  disabled = false,
  accessCodeHelp = 'Printer screen: Settings > General > LAN Only Mode',
}) {
  const [showCode, setShowCode] = useState(false);
  const set = (key) => (e) => onChange({ ...values, [key]: e.target.value });

  return (
    <>
      <Field label="Printer IP address" error={errors.ip} help="Printer screen: Settings > WLAN">
        <input
          value={values.ip}
          onChange={set('ip')}
          disabled={disabled}
          placeholder="192.168.1.42"
          autoComplete="off"
          spellCheck={false}
          className={inputClass(errors.ip)}
        />
      </Field>

      <Field label="Serial number" error={errors.serial} help="Printer: Settings > Device, or Bambu Studio">
        <input
          value={values.serial}
          onChange={set('serial')}
          disabled={disabled}
          placeholder="01S00A000000000"
          autoComplete="off"
          spellCheck={false}
          className={inputClass(errors.serial)}
        />
      </Field>

      <Field label="Access code" error={errors.accessCode} help={accessCodeHelp}>
        <div className="relative">
          <input
            value={values.accessCode}
            onChange={set('accessCode')}
            disabled={disabled}
            type={showCode ? 'text' : 'password'}
            placeholder="8 characters"
            autoComplete="new-password"
            spellCheck={false}
            className={`${inputClass(errors.accessCode)} pr-12`}
          />
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            className="absolute right-4 top-1/2 -translate-y-1/2 text-on-surface-variant dark:text-slate-400 hover:text-primary transition-colors"
            aria-label={showCode ? 'Hide access code' : 'Show access code'}
          >
            <span className="material-symbols-outlined text-lg">{showCode ? 'visibility' : 'visibility_off'}</span>
          </button>
        </div>
      </Field>
    </>
  );
}
