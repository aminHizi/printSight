/**
 * Bambu Lab printers: verify first, save second.
 *
 *   POST /api/printers/bambu/connect                 { name, ip, serial, accessCode, ... }
 *   GET  /api/printers/bambu/connect/:connectionId   step-by-step progress; saves on success
 *   POST /api/printers/:id/connect                   reconnect a saved printer (optionally new details)
 *   POST /api/printers/:id/disconnect
 *
 * The PrintGuard edge node runs the checks — network, access code, serial
 * number, camera — against the printer itself. A printer document is written
 * only when the edge reports that every check passed, so a mistyped access
 * code can never produce a "connected" printer that shows nothing.
 *
 * The access code is stored because the edge needs it to reconnect after a
 * restart, but the Printer schema excludes it from queries by default, so it
 * never travels back to the browser.
 */

const crypto = require('crypto');
const express = require('express');
const Printer = require('../models/Printer');
const Log = require('../models/Log');

const SERIAL_RE = /^[A-Za-z0-9]{6,32}$/;
const PENDING_TTL_MS = 10 * 60 * 1000;
const ATTEMPT_TIMEOUT_MS = 150 * 1000;

const isBambuType = (type) => /bambu/i.test(String(type || ''));

function validate({ ip, serial, accessCode }) {
  const errors = {};
  const cleanIp = String(ip || '').trim();
  const cleanSerial = String(serial || '').trim();
  if (!cleanIp) errors.ip = 'IP address is required.';
  else if (cleanIp.includes('://') || cleanIp.includes('/')) {
    errors.ip = 'Enter only the address (e.g. 192.168.1.42), without http:// or a path.';
  }
  if (!cleanSerial) errors.serial = 'Serial number is required.';
  else if (!SERIAL_RE.test(cleanSerial)) {
    errors.serial = 'A serial number is 6-32 letters and digits, with no spaces or symbols.';
  }
  if (!accessCode) errors.accessCode = 'Access code is required.';
  else if (String(accessCode).length > 32) errors.accessCode = 'Access code is too long (32 characters maximum).';
  return errors;
}

// The edge node names the field access_code; the dashboard form uses accessCode.
const toFormErrors = (errors = {}) => Object.fromEntries(
  Object.entries(errors || {}).map(([key, value]) => [key === 'access_code' ? 'accessCode' : key, value])
);

module.exports = function createBambuRouter({ authMiddleware, callEdge }) {
  const router = express.Router();
  const pending = new Map();   // connectionId -> attempt (holds the access code until saved)

  const sweep = () => {
    const now = Date.now();
    for (const [id, attempt] of pending) {
      if (now - attempt.startedAt > PENDING_TTL_MS) pending.delete(id);
    }
  };

  async function begin(res, attempt) {
    const r = await callEdge('/api/printer/connect', {
      method: 'POST',
      body: { ip: attempt.ip, serial: attempt.serial, access_code: attempt.accessCode },
    });

    if (r.status === 400) {
      return res.status(400).json({
        success: false, message: 'Some printer parameters are invalid.', errors: toFormErrors(r.data.errors),
      });
    }
    if (r.status === 409) {
      return res.status(409).json({
        success: false,
        message: 'The detection edge is still checking another printer. Try again when it finishes.',
        link: r.data.printer,
      });
    }
    if (r.status === 401) {
      return res.status(502).json({
        success: false,
        message: 'The detection edge refused the dashboard. Set PRINTGUARD_TOKEN to the edge node API token.',
      });
    }
    if (!r.ok) {
      return res.status(503).json({
        success: false, message: r.data.error || 'The PrintGuard edge node is not reachable.', hint: r.data.hint,
      });
    }

    const id = crypto.randomUUID();
    pending.set(id, { ...attempt, id, startedAt: Date.now() });

    if (r.data.already_connected) {
      const printer = await finish(id);
      return res.status(200).json({ success: true, connectionId: id, state: 'connected', link: r.data.printer, printer });
    }
    return res.status(202).json({ success: true, connectionId: id, state: 'connecting', link: r.data.printer });
  }

  async function finish(id) {
    const attempt = pending.get(id);
    if (!attempt) return null;
    // Remove before any await, so two overlapping polls cannot both save.
    pending.delete(id);

    let printer = null;
    if (attempt.printerId) printer = await Printer.findOne({ _id: attempt.printerId, userId: attempt.userId });
    if (!printer) printer = await Printer.findOne({ userId: attempt.userId, serial: attempt.serial });
    if (!printer) printer = new Printer({ userId: attempt.userId, name: attempt.name, type: 'bambu' });

    printer.set({
      ip: attempt.ip,
      serial: attempt.serial,
      accessCode: attempt.accessCode,
      lastConnectedAt: new Date(),
    });
    if (attempt.name && !attempt.printerId) printer.name = attempt.name;
    if (!printer.name) printer.name = `Bambu Lab ${attempt.serial}`;
    if (!isBambuType(printer.type)) printer.type = 'bambu';
    if (attempt.materialType) printer.materialType = attempt.materialType;
    if (attempt.thumbnail) printer.thumbnail = attempt.thumbnail;
    if (printer.status === 'OFFLINE') printer.status = 'IDLE';
    await printer.save();

    await new Log({
      owner: attempt.email,
      printerName: printer.name,
      errorCode: 'I-0200-C',
      message: `Connected to Bambu Lab printer ${attempt.serial} at ${attempt.ip} — every connection check passed`,
      severity: 'INFO',
    }).save();

    const out = printer.toObject();
    delete out.accessCode;
    return out;
  }

  router.post('/bambu/connect', authMiddleware, async (req, res) => {
    sweep();
    const { name, ip, serial, accessCode, materialType, thumbnail } = req.body || {};
    const errors = validate({ ip, serial, accessCode });
    if (!String(name || '').trim()) errors.name = 'Printer name is required.';
    if (Object.keys(errors).length) {
      return res.status(400).json({ success: false, message: 'Some printer parameters are invalid.', errors });
    }
    return begin(res, {
      userId: String(req.user._id),
      email: req.user.email,
      name: String(name).trim(),
      ip: String(ip).trim(),
      serial: String(serial).trim(),
      accessCode: String(accessCode),
      materialType,
      thumbnail,
    });
  });

  router.get('/bambu/connect/:connectionId', authMiddleware, async (req, res) => {
    const attempt = pending.get(req.params.connectionId);
    if (!attempt || attempt.userId !== String(req.user._id)) {
      return res.status(404).json({
        success: false, state: 'failed', message: 'This connection attempt has expired. Start it again.',
      });
    }

    const r = await callEdge('/api/printer');
    if (!r.ok) {
      return res.status(503).json({
        success: false, state: 'edge_offline', message: r.data.error || 'The PrintGuard edge node is not reachable.',
      });
    }
    const link = r.data;
    const ours = link.serial === attempt.serial && link.ip === attempt.ip;

    if (!ours) {
      if (Date.now() - attempt.startedAt > 5000) {
        pending.delete(attempt.id);
        return res.json({
          success: false, state: 'superseded', link,
          message: 'Another connection request replaced this one on the detection edge.',
        });
      }
      return res.json({ success: true, state: 'connecting', link: null });
    }

    if (link.state === 'connected') {
      const printer = (await finish(attempt.id))
        || (await Printer.findOne({ userId: attempt.userId, serial: attempt.serial }))?.toObject();
      return res.json({ success: true, state: 'connected', link, printer });
    }
    if (link.state === 'failed') {
      pending.delete(attempt.id);
      return res.json({
        success: false, state: 'failed', link, reason: link.reason,
        message: link.message, hint: link.hint, errors: toFormErrors(link.errors),
      });
    }
    if (Date.now() - attempt.startedAt > ATTEMPT_TIMEOUT_MS) {
      pending.delete(attempt.id);
      return res.json({ success: false, state: 'failed', link, message: 'The connection attempt timed out.' });
    }
    return res.json({ success: true, state: link.state, link });
  });

  router.post('/:id/connect', authMiddleware, async (req, res) => {
    sweep();
    let printer = null;
    try {
      printer = await Printer.findOne({ _id: req.params.id, userId: req.user._id }).select('+accessCode');
    } catch {
      printer = null;   // malformed id
    }
    if (!printer) return res.status(404).json({ success: false, message: 'Printer not found' });
    if (!isBambuType(printer.type)) {
      return res.status(400).json({ success: false, message: 'Live connection is only available for Bambu Lab printers.' });
    }

    const body = req.body || {};
    const details = {
      ip: String(body.ip || printer.ip || '').trim(),
      serial: String(body.serial || printer.serial || '').trim(),
      accessCode: body.accessCode || printer.accessCode,   // blank keeps the saved code
    };
    const errors = validate(details);
    if (Object.keys(errors).length) {
      return res.status(400).json({ success: false, message: 'Enter the printer connection details.', errors });
    }

    return begin(res, {
      userId: String(req.user._id),
      email: req.user.email,
      printerId: String(printer._id),
      name: printer.name,
      ...details,
    });
  });

  router.post('/:id/disconnect', authMiddleware, async (req, res) => {
    let printer = null;
    try {
      printer = await Printer.findOne({ _id: req.params.id, userId: req.user._id });
    } catch {
      printer = null;
    }
    if (!printer) return res.status(404).json({ success: false, message: 'Printer not found' });

    const link = await callEdge('/api/printer');
    let detached = false;
    if (link.ok && printer.serial && link.data.serial === printer.serial) {
      detached = (await callEdge('/api/printer/disconnect', { method: 'POST' })).ok;
    }
    printer.status = 'OFFLINE';
    await printer.save();
    res.json({ success: true, detached });
  });

  return router;
};

module.exports.isBambuType = isBambuType;
