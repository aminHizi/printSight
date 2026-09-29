/**
 * Persist what the PrintGuard edge node publishes over MQTT.
 *
 * The browser subscribes to the broker directly for everything live. This
 * subscriber exists for what has to survive a page refresh:
 *
 *   printguard/telemetry   -> the Printer document behind the fleet cards (throttled)
 *   printguard/detection   -> one Log per CONFIRMED defect incident, not one per frame
 *   printguard/event       -> Logs for pauses, method changes and connection events
 *
 * Every payload carries the printer serial, which maps it to a saved printer
 * and from there to its owner.
 */

const mqtt = require('mqtt');
const Printer = require('../models/Printer');
const Log = require('../models/Log');
const User = require('../models/User');

const MQTT_URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const BASE = process.env.MQTT_BASE_TOPIC || 'printguard';
const TELEMETRY_WRITE_MS = Number(process.env.TELEMETRY_WRITE_MS || 5000);

// Printer gcode_state -> the status vocabulary the dashboard already renders
const STATUS_BY_STATE = {
  RUNNING: 'PRINTING', PREPARE: 'HEATING', PAUSE: 'PAUSED', IDLE: 'IDLE', FINISH: 'IDLE', FAILED: 'ERROR',
};
const LOG_SEVERITY = { CRITICAL: 'CRITICAL', WARNING: 'WARNING', MINOR: 'WARNING', NORMAL: 'INFO' };
const ERROR_CODES = {
  spaghetti: 'E-1001-S', stringing: 'W-1002-T', zits: 'W-1003-Z', warping: 'W-1004-W', 'under-extrusion': 'W-1005-U',
};

function startMqttSubscriber() {
  const client = mqtt.connect(MQTT_URL, {
    clientId: `printsight-backend-${process.pid}`,
    reconnectPeriod: 5000,
    connectTimeout: 10000,
  });
  const lastTelemetryWrite = new Map();   // serial -> ms
  const openIncident = new Map();         // serial -> defect currently logged
  let warned = false;

  const printersFor = (serial) => (serial ? Printer.find({ serial }) : Promise.resolve([]));

  async function writeLog(serial, { message, severity = 'INFO', errorCode = 'I-0000-G' }) {
    for (const printer of await printersFor(serial)) {
      const owner = await User.findById(printer.userId).select('email');
      if (!owner) continue;
      await new Log({ owner: owner.email, printerName: printer.name, message, severity, errorCode }).save();
      if (severity === 'CRITICAL') {
        await Printer.updateOne({ _id: printer._id }, { $set: { status: 'ERROR', errorAlert: message } });
      }
    }
  }

  async function onTelemetry(t) {
    if (!t?.serial) return;
    const now = Date.now();
    if (now - (lastTelemetryWrite.get(t.serial) || 0) < TELEMETRY_WRITE_MS) return;
    lastTelemetryWrite.set(t.serial, now);

    for (const printer of await printersFor(t.serial)) {
      const update = {};
      const round = (v) => Math.round(Number(v) * 10) / 10;
      if (t.nozzle_temp != null) update.nozzleTemp = round(t.nozzle_temp);
      if (t.nozzle_target != null) update.targetNozzleTemp = round(t.nozzle_target);
      if (t.bed_temp != null) update.bedTemp = round(t.bed_temp);
      if (t.bed_target != null) update.targetBedTemp = round(t.bed_target);
      if (t.progress != null) update.progress = t.progress;
      if (t.task_name != null) update.currentJob = t.task_name || '';
      if (t.remaining_min != null) update.timeRemaining = `${t.remaining_min} min`;
      // An unacknowledged alert keeps the card in ERROR until the operator dismisses it.
      if (t.state && !printer.errorAlert) update.status = STATUS_BY_STATE[t.state] || printer.status;
      await Printer.updateOne({ _id: printer._id }, { $set: update });
    }
  }

  async function onDetection(d) {
    if (!d?.serial) return;
    const confirmed = d.stage === 'confirmed' && d.is_defect;
    const current = openIncident.get(d.serial);
    if (confirmed && !current) {
      openIncident.set(d.serial, d.defect);
      const regions = d.box_count ? ` (${d.box_count} region${d.box_count > 1 ? 's' : ''})` : '';
      await writeLog(d.serial, {
        message: `${d.defect} detected by ${d.method_name} at ${Number(d.accuracy_pct || 0).toFixed(1)}% confidence${regions}`,
        severity: LOG_SEVERITY[d.severity] || 'WARNING',
        errorCode: ERROR_CODES[String(d.defect).toLowerCase()] || 'E-1000-D',
      });
    } else if (!confirmed && current) {
      openIncident.delete(d.serial);
      await writeLog(d.serial, { message: `${current} cleared — monitoring resumed`, errorCode: 'I-0101-R' });
    }
  }

  async function onEvent(e) {
    const serial = e.serial;
    switch (e.event) {
      case 'printer_connected':
        // the dashboard's own connect flow already logs operator-initiated connections
        if (e.reconnect) {
          await writeLog(serial, { message: 'Connection to the printer restored automatically', errorCode: 'I-0100-C' });
        }
        break;
      case 'printer_connection_lost':
        await writeLog(serial, {
          message: `Connection to the printer lost: ${e.reason}`, severity: 'WARNING', errorCode: 'W-0110-L',
        });
        break;
      case 'printer_disconnected':
        await writeLog(serial, { message: 'Printer disconnected from the detection edge', errorCode: 'I-0111-D' });
        break;
      case 'printer_paused': {
        const kind = e.automatic ? 'Automatic pause' : 'Pause';
        const outcome = e.sent
          ? 'sent to the printer'
          : `not sent (${e.reason === 'dry_run' ? 'edge node in dry-run mode' : e.reason})`;
        await writeLog(serial, {
          message: `${kind} ${outcome}: ${e.detail || ''}`.trim(),
          severity: e.automatic ? 'CRITICAL' : 'WARNING',
          errorCode: 'E-1010-P',
        });
        break;
      }
      case 'printer_resumed':
        await writeLog(serial, { message: 'Print resumed from the dashboard', errorCode: 'I-0102-R' });
        break;
      case 'printer_stopped':
        await writeLog(serial, { message: 'Print stopped from the dashboard', severity: 'WARNING', errorCode: 'W-0112-S' });
        break;
      case 'method_changed':
        await writeLog(serial, { message: `Active detection solution switched to ${e.method_name}`, errorCode: 'I-0103-M' });
        break;
      default:
        break;
    }
  }

  client.on('connect', () => {
    warned = false;
    console.log(`MQTT subscriber connected to ${MQTT_URL}`);
    client.subscribe([`${BASE}/telemetry`, `${BASE}/detection`, `${BASE}/event`]);
  });
  client.on('error', (err) => {
    if (!warned) {
      console.warn(`MQTT subscriber: ${err.message} — retrying every 5 s (logs and fleet telemetry pause meanwhile)`);
      warned = true;
    }
  });
  client.on('message', async (topic, payload) => {
    let data;
    try {
      data = JSON.parse(payload.toString());
    } catch {
      return;
    }
    const leaf = topic.slice(BASE.length + 1);
    try {
      if (leaf === 'telemetry') await onTelemetry(data);
      else if (leaf === 'detection') await onDetection(data);
      else if (leaf === 'event') await onEvent(data);
    } catch (err) {
      console.error(`MQTT subscriber failed on ${topic}:`, err.message);
    }
  });

  return client;
}

module.exports = { startMqttSubscriber };
