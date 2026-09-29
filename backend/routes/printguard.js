/**
 * PrintGuard edge node bridge.
 *
 * The edge node is a separate Python service: it owns the printer connection,
 * runs the three detection solutions and publishes everything over MQTT. The
 * browser reaches its HTTP API through this router, so the frontend makes
 * same-origin calls only and the edge address lives in one place.
 *
 * Two things deliberately bypass Express:
 *   - the MJPEG feeds, which the browser loads straight from the edge node
 *   - live telemetry and detections, which the browser receives over MQTT
 *     (WebSockets) the moment the edge publishes them
 *
 *   GET  /api/printguard/config       where the browser loads video and live MQTT data
 *   GET  /api/printguard/status       edge health: active solution, camera fps
 *   GET  /api/printguard/printer      printer link: connection steps, failure reason, health
 *   GET  /api/printguard/methods      the three solutions
 *   GET  /api/printguard/detections   every solution's latest result
 *   GET  /api/printguard/detection    the active solution's latest result
 *   GET  /api/printguard/telemetry    printer parameters (snapshot; MQTT carries the stream)
 *   POST /api/printguard/method       { method: 1|2|3 }
 *   POST /api/printguard/control      { action: 'pause' | 'resume' | 'stop' | 'reset' }
 *
 * Connecting a printer is not proxied here: routes/bambu.js owns that flow so
 * a printer is only saved after the edge node has verified it.
 */

const express = require('express');

const router = express.Router();

const PRINTGUARD_URL = (process.env.PRINTGUARD_URL || 'http://localhost:8080').replace(/\/$/, '');
// Where BROWSERS reach the edge node for video — differs from PRINTGUARD_URL
// when the dashboard is opened from another machine.
const PUBLIC_URL = (process.env.PRINTGUARD_PUBLIC_URL || PRINTGUARD_URL).replace(/\/$/, '');
const TOKEN = process.env.PRINTGUARD_TOKEN || '';
const TIMEOUT_MS = Number(process.env.PRINTGUARD_TIMEOUT_MS || 8000);
const CONTROL_ACTIONS = new Set(['pause', 'resume', 'stop', 'reset', 'start_monitoring', 'stop_monitoring']);

/** Call the edge node; every failure becomes a shaped JSON response, never a throw. */
async function callEdge(path, { method = 'GET', body = null, timeoutMs = TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (TOKEN) headers['X-PrintGuard-Token'] = TOKEN;

  try {
    const res = await fetch(`${PRINTGUARD_URL}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    // The edge node being down is an expected state: the dashboard shows
    // "detection edge offline", not an error page.
    const offline = err.name === 'AbortError'
      || ['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET'].includes(err.cause?.code);
    return {
      ok: false,
      status: 503,
      data: {
        online: false,
        error: offline ? 'The PrintGuard edge node is not reachable' : String(err.message || err),
        edge_url: PRINTGUARD_URL,
        hint: 'Start it with:  cd PrintGuard && python run.py',
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

const forward = (path) => async (req, res) => {
  const r = await callEdge(path);
  res.status(r.ok ? 200 : r.status).json(r.data);
};

router.get('/config', (req, res) => {
  res.json({
    edge_url: PUBLIC_URL,
    video: {
      active: `${PUBLIC_URL}/video_feed`,
      solutions: {
        1: `${PUBLIC_URL}/video_feed/1`,
        2: `${PUBLIC_URL}/video_feed/2`,
        3: `${PUBLIC_URL}/video_feed/3`,
      },
    },
    // null lets the browser derive ws://<page host>:9001
    mqtt_ws_url: process.env.MQTT_WS_URL || null,
    base_topic: process.env.MQTT_BASE_TOPIC || 'printguard',
  });
});

router.get('/status', forward('/api/status'));
router.get('/printer', forward('/api/printer'));
router.get('/methods', forward('/api/methods'));
router.get('/detections', forward('/api/detections'));
router.get('/detection', forward('/api/detection'));
router.get('/telemetry', forward('/api/telemetry'));

router.post('/method', async (req, res) => {
  const method = Number(req.body?.method);
  if (![1, 2, 3].includes(method)) {
    return res.status(400).json({ ok: false, error: "'method' must be 1, 2 or 3" });
  }
  const r = await callEdge('/api/method', { method: 'POST', body: { method } });
  res.status(r.ok ? 200 : r.status).json(r.data);
});

router.post('/control', async (req, res) => {
  const action = String(req.body?.action || '');
  if (!CONTROL_ACTIONS.has(action)) {
    return res.status(400).json({ ok: false, error: `unknown action '${action}'`, valid: [...CONTROL_ACTIONS] });
  }
  const r = await callEdge('/api/control', {
    method: 'POST',
    body: { action, reason: req.body?.reason || `dashboard ${action}` },
  });
  res.status(r.ok ? 200 : r.status).json(r.data);
});

module.exports = { router, callEdge, PRINTGUARD_URL };
