require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const cookieParser = require('cookie-parser');
// Import Schemas
const User = require('./models/User');
const Printer = require('./models/Printer');
const Log = require('./models/Log');
const Settings = require('./models/Settings');

// Import real auth middleware (verifies signed JWTs, attaches req.user)
const authMiddleware = require('./middleware/auth');

const app = express();
const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI;
const connectDB = require('./config/db');

// PrintGuard edge node bridge (camera + the three detection solutions)
const { router: printguardRouter, callEdge } = require('./routes/printguard');
const createBambuRouter = require('./routes/bambu');
const { isBambuType } = require('./routes/bambu');
const { startMqttSubscriber } = require('./mqtt/subscriber');

// The Vite dev server runs on 3000 (see frontend/package.json), not 5173.
// Allow both so the dashboard works however it is started, and keep the list
// explicit because credentials:true forbids a wildcard origin.
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS ||
  'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173'
).split(',').map(s => s.trim()).filter(Boolean);

app.use(cors({
  origin(origin, cb) {
    // no Origin header = same-origin, curl, or the Vite proxy — always allow
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    return cb(new Error(`Origin not allowed by CORS: ${origin}`));
  },
  credentials: true // required for cookies to be sent/accepted
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
app.use(cookieParser());
// ---------- MongoDB Connection ----------
connectDB();
// Persist defect logs and fleet telemetry published by the edge node (MQTT_URL=off disables)
if (process.env.MQTT_URL !== 'off') startMqttSubscriber();
//------------------------------------------

// Everything that reaches the edge node requires a signed-in operator.
app.use('/api/printguard', authMiddleware, printguardRouter);
app.use('/api/printers', createBambuRouter({ authMiddleware, callEdge }));

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
app.post("/api/auth/register",async (req,res)=>{
  console.log("Register endpoint hit with body:", req.body);
  const { email, name, password} = req.body;
  

  if (!email || !name || !password) {
    return res.status(400).json({ message: "Email, name, and password are required" });
  }

  try{
    const HashedPassword = await bcrypt.hash(password,10);
    const user = new User({ email, name, password: HashedPassword });
    await user.save();
    res.status(201).json({ success: true, message: "User created successfully" });
    console.log("User created successfully:", user);
  } catch (error) {
    res.status(400).json({success: false, message: "Error creating user", error: error.message });
  }
});
app.post("/api/auth/login", async (req, res) => {
  console.log("Login endpoint hit with body:", req.body);
  const { email, password } = req.body;
  if (!email || !password)
    return res.status(400).json({ success: false, message: "Email and password are required" });

  try {
    const user = await User.findOne({ email });
    if (!user) {
      console.log("User not found for email:", email);
      return res.status(401).json({ success: false, message: "Invalid password or email" });
    }

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      console.log("Password mismatch for user:", email);
      return res.status(401).json({ success: false, message: "Invalid password or email" });
    }

    // create JWT
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });

    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      maxAge: 3600000
    });

    res.status(200).json({
      success: true,
      user: { id: user._id, name: user.name, email: user.email }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "login error", error: error.message });
  }
});
app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('token');
  res.status(200).json({ success: true });
});
app.get('/api/printers', authMiddleware, async (req, res) => {
  const userId = req.user._id;
  try{
    const printers = await Printer.find({ userId });
    res.status(200).json(printers);
  } catch (error) {
    res.status(500).json({ success: false, message: "Error fetching printers", error: error.message });
  }
})
app.post('/api/addPrinter', authMiddleware, async (req, res) => {
  const userId = req.user._id;
  const { name, type, ip, materialType, spoolRemaining, filamentDiameter, thumbnail } = req.body;

  if (!name || !type) {
    return res.status(400).json({ success: false, message: "Printer name and type are required" });
  }
  if (isBambuType(type)) {
    return res.status(400).json({
      success: false,
      message: 'Bambu Lab printers are added by connecting to them: POST /api/printers/bambu/connect verifies the IP address, serial number and access code before the printer is saved.',
    });
  }

  try {
    const newPrinter = new Printer({
      userId,
      name,
      type,
      ip: ip || '',
      materialType,
      spoolRemaining,
      filamentDiameter,
      thumbnail
    });
    await newPrinter.save();
    res.status(201).json({ success: true, message: "Printer added successfully", printer: newPrinter });
  } catch (error) {
    res.status(500).json({ success: false, message: "Error adding printer", error: error.message });
  }
});

app.delete('/api/printers/:id', authMiddleware, async (req, res) => {
  const userId = req.user._id;
  const printerId = req.params.id;

  try {
    const deletedPrinter = await Printer.findOneAndDelete({ _id: printerId, userId });
    if (!deletedPrinter) {
      return res.status(404).json({ success: false, message: 'Printer not found or not owned by user' });
    }
    if (deletedPrinter.serial) {
      const link = await callEdge('/api/printer');
      if (link.ok && link.data.serial === deletedPrinter.serial) {
        await callEdge('/api/printer/disconnect', { method: 'POST' });
      }
    }

    res.status(200).json({ success: true, message: 'Printer disconnected and removed successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error disconnecting printer', error: error.message });
  }
});

// GET /api/logs - Fetch logs with optional filters (authenticated)
app.get('/api/logs', authMiddleware, async (req, res) => {
  const owner = req.user.email;
  const { printer, severity, search } = req.query;

  // Case-insensitive query match for owner email to avoid casing differences
  const query = { owner: { $regex: new RegExp("^" + owner + "$", "i") } };

  if (printer && printer !== 'All Printers') {
    query.printerName = printer;
  }

  if (severity && severity !== 'All Severities') {
    query.severity = severity;
  }

  if (search) {
    query.$or = [
      { message: { $regex: search, $options: 'i' } },
      { errorCode: { $regex: search, $options: 'i' } }
    ];
  }

  try {
    const logs = await Log.find(query).sort({ timestamp: -1, createdAt: -1 });
    res.status(200).json(logs);
  } catch (error) {
    res.status(500).json({ success: false, message: "Error fetching logs", error: error.message });
  }
});

// POST /api/logs - Receive log from external nodes (public/Postman)
app.post('/api/logs', async (req, res) => {
  console.log("Receive log endpoint hit with body:", req.body);
  const { owner, printerName, errorCode, message, severity, timestamp } = req.body;

  if (!owner || !printerName || !message) {
    return res.status(400).json({ success: false, message: "owner (email), printerName, and message are required" });
  }

  try {
    const newLog = new Log({
      owner,
      printerName,
      errorCode: errorCode || 'I-0000-G',
      message,
      severity: severity || 'INFO',
      timestamp: timestamp || new Date().toISOString().replace('T', ' ').substring(0, 19)
    });

    await newLog.save();

    // If critical alert, update the printer status to ERROR automatically
    if (severity === 'CRITICAL') {
      const user = await User.findOne({ email: owner });
      if (user) {
        await Printer.findOneAndUpdate(
          { name: printerName, userId: user._id },
          { status: 'ERROR', errorAlert: message }
        );
      }
    }

    res.status(201).json({ success: true, message: "Log received and saved successfully", log: newLog });
  } catch (error) {
    res.status(500).json({ success: false, message: "Error saving log", error: error.message });
  }
});
// ============================================================================
//  Endpoints the frontend already calls but that were never implemented
// ============================================================================

/**
 * POST /api/printers/:id/command
 * PrinterDetail's PAUSE / RESUME / CANCEL / DISMISS_ALERT / START buttons.
 * Motion commands are forwarded to the PrintGuard edge node, which owns the
 * real printer connection; the Mongo document is updated to match so the UI
 * reflects the new state immediately.
 * Returns the updated printer object (App.jsx swaps it into state).
 */
app.post('/api/printers/:id/command', authMiddleware, async (req, res) => {
  const userId = req.user._id;
  const { command, value } = req.body || {};

  if (!command) {
    return res.status(400).json({ success: false, message: "'command' is required" });
  }

  try {
    const printer = await Printer.findOne({ _id: req.params.id, userId });
    if (!printer) {
      return res.status(404).json({ success: false, message: 'Printer not found' });
    }

    const EDGE_ACTION = { PAUSE: 'pause', RESUME: 'resume', CANCEL: 'stop' };
    let edgeResult = null;

    if (EDGE_ACTION[command]) {
      // Only command the printer the edge node is actually attached to.
      const link = await callEdge('/api/printer');
      const attached = link.ok && link.data.state === 'connected'
        && Boolean(printer.serial) && link.data.serial === printer.serial;
      edgeResult = attached
        ? await callEdge('/api/control', {
          method: 'POST',
          body: { action: EDGE_ACTION[command], reason: `dashboard ${command}` },
        })
        : { ok: false, data: { sent: false, reason: 'this printer is not connected to the detection edge' } };
    }

    switch (command) {
      case 'PAUSE':
        printer.status = 'PAUSED';
        break;
      case 'RESUME':
        printer.status = 'PRINTING';
        printer.errorAlert = null;   // resuming acknowledges the alert
        break;
      case 'CANCEL':
        printer.status = 'IDLE';
        printer.progress = 0;
        printer.currentJob = '';
        printer.timeRemaining = '';
        break;
      case 'DISMISS_ALERT':
        printer.errorAlert = null;
        if (printer.status === 'ERROR') printer.status = 'IDLE';
        break;
      case 'START':
        printer.status = 'HEATING';
        printer.currentJob = value?.jobName || 'Untitled.gcode';
        printer.progress = 0;
        printer.targetNozzleTemp = value?.nozzle ?? printer.targetNozzleTemp;
        printer.targetBedTemp = value?.bed ?? printer.targetBedTemp;
        break;
      default:
        return res.status(400).json({ success: false, message: `Unknown command: ${command}` });
    }

    await printer.save();

    await new Log({
      owner: req.user.email,
      printerName: printer.name,
      errorCode: 'I-0001-C',
      message: `Operator sent ${command}${value?.jobName ? ` (${value.jobName})` : ''}`
        + (edgeResult && !edgeResult.ok ? ' — edge node unreachable, UI state only' : ''),
      severity: 'INFO',
    }).save();

    const out = printer.toObject();
    out.edge = edgeResult ? edgeResult.data : null;
    res.status(200).json(out);
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error sending command', error: error.message });
  }
});

/** GET /api/settings/account — Settings.jsx reads this on mount. */
app.get('/api/settings/account', authMiddleware, async (req, res) => {
  try {
    let settings = await Settings.findOne({ owner: req.user.email });
    if (!settings) {
      settings = await new Settings({
        owner: req.user.email,
        fullName: req.user.name,
        email: req.user.email,
      }).save();
    }
    res.status(200).json(settings);
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error loading settings', error: error.message });
  }
});

/** PUT/POST /api/settings/preferences — notification toggles. */
async function savePreferences(req, res) {
  try {
    const incoming = req.body?.preferences || req.body || {};
    const settings = await Settings.findOneAndUpdate(
      { owner: req.user.email },
      {
        $set: {
          owner: req.user.email,
          fullName: req.body?.fullName || req.user.name,
          email: req.user.email,
          preferences: {
            criticalNotifications: incoming.criticalNotifications ?? true,
            weeklyDigest: incoming.weeklyDigest ?? false,
            autoRefresh: incoming.autoRefresh ?? true,
          },
        },
      },
      { new: true, upsert: true }
    );
    res.status(200).json({ success: true, settings });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error saving preferences', error: error.message });
  }
}
app.put('/api/settings/preferences', authMiddleware, savePreferences);
app.post('/api/settings/preferences', authMiddleware, savePreferences);

/**
 * POST /api/telemetry — public ingest, same trust model as POST /api/logs.
 * The PrintGuard edge node pushes live printer parameters here so the fleet
 * cards and the detail page show real temperatures instead of schema defaults.
 */
app.post('/api/telemetry', async (req, res) => {
  const { owner, printerName } = req.body || {};
  if (!owner || !printerName) {
    return res.status(400).json({ success: false, message: 'owner (email) and printerName are required' });
  }

  try {
    const user = await User.findOne({ email: { $regex: new RegExp('^' + owner + '$', 'i') } });
    if (!user) {
      return res.status(404).json({ success: false, message: `No user with email ${owner}` });
    }

    // Only overwrite fields the edge node actually reported.
    const update = {};
    const map = {
      nozzleTemp: 'nozzleTemp', targetNozzleTemp: 'targetNozzleTemp',
      bedTemp: 'bedTemp', targetBedTemp: 'targetBedTemp',
      status: 'status', progress: 'progress',
      currentJob: 'currentJob', timeRemaining: 'timeRemaining',
    };
    for (const [from, to] of Object.entries(map)) {
      if (req.body[from] !== undefined && req.body[from] !== null) update[to] = req.body[from];
    }

    const printer = await Printer.findOneAndUpdate(
      { name: printerName, userId: user._id },
      { $set: update },
      { new: true }
    );
    if (!printer) {
      return res.status(404).json({
        success: false,
        message: `No printer named "${printerName}" for ${owner}`,
      });
    }

    res.status(200).json({ success: true, printer });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error updating telemetry', error: error.message });
  }
});

/** Liveness probe. */
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    mongo: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    port: PORT,
  });
});
