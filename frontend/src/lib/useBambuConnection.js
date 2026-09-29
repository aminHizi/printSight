import { useCallback, useEffect, useRef, useState } from 'react';

const POLL_MS = 700;

/**
 * Connect a Bambu Lab printer through the detection edge and follow its checks.
 *
 *   phase: idle -> starting -> connecting -> connected | failed
 *
 * The dashboard backend saves the printer only when the edge node reports that
 * every check passed; this hook follows the steps and reports the outcome.
 */
export default function useBambuConnection() {
  const [phase, setPhase] = useState('idle');
  const [steps, setSteps] = useState([]);
  const [message, setMessage] = useState('');
  const [hint, setHint] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [printer, setPrinter] = useState(null);
  const timer = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const fail = useCallback((text, hintText = '', errors = {}, stepList = null) => {
    setPhase('failed');
    setMessage(text || 'The connection failed.');
    setHint(hintText || '');
    setFieldErrors(errors || {});
    if (stepList && stepList.length) setSteps(stepList);
  }, []);

  const succeed = useCallback((data) => {
    setPhase('connected');
    setPrinter(data.printer || null);
    setMessage(data.link?.message || 'Connected');
    if (data.link?.steps?.length) setSteps(data.link.steps);
  }, []);

  const poll = useCallback(async (connectionId) => {
    let data = {};
    let status = 0;
    try {
      const r = await fetch(`/api/printers/bambu/connect/${connectionId}`, { credentials: 'include' });
      status = r.status;
      data = await r.json().catch(() => ({}));
    } catch {
      if (mounted.current) timer.current = setTimeout(() => poll(connectionId), POLL_MS * 2);
      return;
    }
    if (!mounted.current) return;

    if (data.link?.steps?.length) setSteps(data.link.steps);
    if (data.state === 'connected') {
      succeed(data);
      return;
    }
    if (data.state === 'failed' || data.state === 'superseded' || status === 404) {
      fail(data.message || data.link?.message, data.hint || data.link?.hint, data.errors, data.link?.steps);
      return;
    }
    if (status === 503) {
      fail(data.message || 'The detection edge node is not reachable.', 'Start it with: cd PrintGuard && python run.py');
      return;
    }
    setPhase('connecting');
    if (data.link?.message) setMessage(data.link.message);
    timer.current = setTimeout(() => poll(connectionId), POLL_MS);
  }, [fail, succeed]);

  const start = useCallback(async (endpoint, body) => {
    clearTimeout(timer.current);
    setPhase('starting');
    setSteps([]);
    setMessage('Contacting the detection edge ...');
    setHint('');
    setFieldErrors({});
    setPrinter(null);

    let r;
    let data = {};
    try {
      r = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      data = await r.json().catch(() => ({}));
    } catch {
      if (mounted.current) fail('Cannot reach the dashboard backend.');
      return;
    }
    if (!mounted.current) return;

    if (r.status === 400) {
      fail(data.message || 'Some printer parameters are invalid.', '', data.errors);
      return;
    }
    if (!r.ok) {
      fail(data.message, data.hint);
      return;
    }
    if (data.link?.steps?.length) setSteps(data.link.steps);
    if (data.state === 'connected') {
      succeed(data);
      return;
    }
    setPhase('connecting');
    timer.current = setTimeout(() => poll(data.connectionId), POLL_MS);
  }, [fail, poll, succeed]);

  const reset = useCallback(() => {
    clearTimeout(timer.current);
    setPhase('idle');
    setSteps([]);
    setMessage('');
    setHint('');
    setFieldErrors({});
    setPrinter(null);
  }, []);

  return {
    phase,
    steps,
    message,
    hint,
    fieldErrors,
    printer,
    start,
    reset,
    busy: phase === 'starting' || phase === 'connecting',
  };
}
