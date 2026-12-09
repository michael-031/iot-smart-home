const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const express = require('express');
const mqtt = require('mqtt');
const { WebSocketServer } = require('ws');

// ============================================================================
// Load AWS IoT Core Config:
// 1. Cloud Deployment (Render / Railway): reads AWS_* environment variables
// 2. Local Dev: automatically reads ../include/secrets.h (gitignored)
// ============================================================================
function normalizePem(value) {
  if (!value) return '';
  let text = String(value).trim();
  // Support Base64-encoded PEMs in cloud env vars (easiest to paste without newline issues)
  if (!text.includes('BEGIN ')) {
    const decoded = Buffer.from(text, 'base64').toString('utf8');
    if (decoded.includes('BEGIN ')) text = decoded.trim();
  }
  return `${text.replace(/\\n/g, '\n')}\n`;
}

function loadAwsConfig() {
  if (process.env.AWS_IOT_ENDPOINT && process.env.AWS_CERT_CA && process.env.AWS_CERT_CRT && process.env.AWS_CERT_PRIVATE) {
    const thingClientId = process.env.AWS_THING_ID || 'BEC039-Capstone-Thing-Inoc';
    return {
      endpoint: process.env.AWS_IOT_ENDPOINT.trim(),
      thingClientId,
      appClientId: process.env.AWS_APP_CLIENT_ID || `${thingClientId}-WebApp-${Math.random().toString(36).slice(2, 6)}`,
      ca: normalizePem(process.env.AWS_CERT_CA),
      cert: normalizePem(process.env.AWS_CERT_CRT),
      key: normalizePem(process.env.AWS_CERT_PRIVATE),
    };
  }

  const secretsPath = path.resolve(__dirname, '..', 'include', 'secrets.h');
  if (!fs.existsSync(secretsPath)) {
    throw new Error(`Missing ${secretsPath} and no AWS_* environment variables set.`);
  }

  const raw = fs.readFileSync(secretsPath, 'utf8');

  const extractString = (regex, label) => {
    const m = raw.match(regex);
    if (!m) throw new Error(`Could not find ${label} in include/secrets.h`);
    return m[1].trim();
  };

  const endpoint = process.env.AWS_IOT_ENDPOINT ||
    extractString(/AWS_IOT_ENDPOINT\[\]\s*=\s*"([^"]+)"/, 'AWS_IOT_ENDPOINT');
  const thingClientId = process.env.AWS_THING_ID ||
    extractString(/#define\s+AWS_IOT_CLIENT_ID\s+"([^"]+)"/, 'AWS_IOT_CLIENT_ID');

  const extractRawBlock = (varName) => {
    const regex = new RegExp(`${varName}\\[\\][^"]*R"([A-Za-z0-9_]*)\\(\\s*([\\s\\S]*?)\\s*\\)\\1"`);
    const m = raw.match(regex);
    if (!m) throw new Error(`Could not find ${varName} in include/secrets.h`);
    return m[2].trim();
  };

  const ca = extractRawBlock('AWS_CERT_CA');
  const cert = extractRawBlock('AWS_CERT_CRT');
  const key = extractRawBlock('AWS_CERT_PRIVATE');

  return {
    endpoint,
    thingClientId,
    // Unique Client ID so the web app never disconnects the physical ESP32-S3
    appClientId: process.env.AWS_APP_CLIENT_ID || `${thingClientId}-WebApp`,
    ca: `${ca}\n`,
    cert: `${cert}\n`,
    key: `${key}\n`,
  };
}

const awsConfig = loadAwsConfig();

const GROUP_TOPICS_ENABLED = process.env.ENABLE_GROUP_TOPICS === '1';

const TOPICS = {
  doorData: `devices/${awsConfig.thingClientId}/data`,
  doorCommands: `devices/${awsConfig.thingClientId}/commands`,
  climateData: 'smarthome/climate/data',
  climateCommands: 'smarthome/climate/commands',
  floodData: 'smarthome/flood/data',
  floodCommands: 'smarthome/flood/commands',
};

// ============================================================================
// Shared In-Memory Smart Home State
// ============================================================================
const state = {
  aws: {
    connected: false,
    endpoint: awsConfig.endpoint,
    thingId: awsConfig.thingClientId,
    appClientId: awsConfig.appClientId,
    lastError: null,
  },
  homeMode: 'HOME',
  door: {
    status: 'LOCKED',
    source: 'boot',
    alert: false,
    failedAttempts: 0,
    online: false,
    updatedAt: null,
  },
  climate: {
    temp: 28.4,
    humidity: 66,
    fan: false,
    lightRaw: 720,
    lights: false,
    mode: 'AUTO',
    tempThreshold: 30,
    online: false, // Flips to true automatically once Member 2 ESP32 publishes
    updatedAt: null,
  },
  flood: {
    waterRaw: 120,
    percent: 5,
    thresholdPct: 58,
    level: 'DRY', // DRY | WARNING | FLOOD
    barrier: 'OPEN', // OPEN | CLOSED
    alarm: false,
    manualAlarm: false,
    muted: false,
    online: false, // Flips to true automatically once Member 3 ESP32 publishes
    updatedAt: null,
  },
  events: [],
};

function addEvent(module, message, severity = 'info') {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: new Date().toISOString(),
    module,
    message,
    severity, // info | success | warning | danger
  };
  state.events.unshift(entry);
  if (state.events.length > 40) state.events.pop();
  return entry;
}

// ============================================================================
// Express + WebSocket Server
// ============================================================================
const app = express();
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

function broadcastState() {
  const payload = JSON.stringify({ type: 'state', data: state });
  for (const ws of wss.clients) {
    if (ws.readyState === 1) {
      ws.send(payload);
    }
  }
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'state', data: state }));
});

// ============================================================================
// AWS IoT Core MQTT Client (TLS Port 443 + ALPN x-amzn-mqtt-ca)
// ============================================================================
const mqttClient = mqtt.connect(`mqtts://${awsConfig.endpoint}:443`, {
  clientId: awsConfig.appClientId,
  protocol: 'mqtts',
  port: 443,
  ca: awsConfig.ca,
  cert: awsConfig.cert,
  key: awsConfig.key,
  ALPNProtocols: ['x-amzn-mqtt-ca'],
  rejectUnauthorized: true,
  reconnectPeriod: 5000,
  connectTimeout: 15000,
  keepalive: 60,
});

mqttClient.on('connect', () => {
  state.aws.connected = true;
  state.aws.lastError = null;
  console.log(`[AWS] Connected to ${awsConfig.endpoint}:443 as ${awsConfig.appClientId}`);
  addEvent('HOME', 'Connected to Haven Home', 'success');

  // Subscribe only to topics authorized by B039-Capstone-Policy-Inoc by default.
  // Set ENABLE_GROUP_TOPICS=1 after adding smarthome/* to your AWS IoT Policy for Member 2 & 3.
  const subs = [TOPICS.doorData, TOPICS.doorCommands];
  if (GROUP_TOPICS_ENABLED) {
    subs.push(TOPICS.climateData, TOPICS.floodData);
  }
  mqttClient.subscribe(subs, (err) => {
    if (err) {
      console.error('[AWS] Subscribe error:', err.message);
      addEvent('SYSTEM', `Subscribe error: ${err.message}`, 'danger');
    } else {
      console.log('[AWS] Subscribed to:', subs.join(', '));
    }
  });
  broadcastState();
});

mqttClient.on('reconnect', () => {
  state.aws.connected = false;
  console.log('[AWS] Reconnecting...');
  broadcastState();
});

mqttClient.on('close', () => {
  if (state.aws.connected) {
    state.aws.connected = false;
    addEvent('HOME', 'Connection interrupted — reconnecting…', 'warning');
    broadcastState();
  }
});

mqttClient.on('error', (err) => {
  state.aws.connected = false;
  state.aws.lastError = err.message;
  console.error('[AWS] MQTT error:', err.message);
  addEvent('SYSTEM', `AWS error: ${err.message}`, 'danger');
  broadcastState();
});

mqttClient.on('message', (topic, messageBuffer) => {
  const text = messageBuffer.toString('utf8').trim();
  if (!text) return;

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    console.warn(`[AWS] Non-JSON message on ${topic}: ${text}`);
    return;
  }

  const now = new Date().toISOString();

  // Unified ESP32-S3 telemetry topic (Door + Climate + Flood + LWT & heartbeat)
  if (topic === TOPICS.doorData) {
    if (data.online === false) {
      if (state.door.online || state.climate.online || state.flood.online) {
        state.door.online = false;
        state.climate.online = false;
        state.flood.online = false;
        state.door.updatedAt = now;
        addEvent('HOME', 'Home hub went offline', 'warning');
        broadcastState();
      }
      return;
    }

    const wasOffline = !state.door.online;
    state.door.online = true;
    state.door.lastSeenMs = Date.now();

    if (data.status) {
      const normalized = String(data.status).toUpperCase();
      state.door.status = normalized === 'HIGH' ? 'UNLOCKED' : normalized === 'LOW' ? 'LOCKED' : normalized;
    }

    // Sync nested Feature 2 (Climate & 4-Level Auto-Light) telemetry from unified ESP32-S3
    if (data.climate && typeof data.climate === 'object') {
      const c = data.climate;
      if (typeof c.temp === 'number') state.climate.temp = c.temp;
      if (typeof c.humidity === 'number') state.climate.humidity = c.humidity;
      if (typeof c.fan === 'boolean') state.climate.fan = c.fan;
      if (typeof c.lightRaw === 'number') state.climate.lightRaw = c.lightRaw;
      if (typeof c.lights === 'boolean') state.climate.lights = c.lights;
      if (c.lightLevel) state.climate.lightLevel = String(c.lightLevel).toUpperCase();
      if (c.mode) state.climate.mode = String(c.mode).toUpperCase();
      if (typeof c.tempThreshold === 'number') state.climate.tempThreshold = c.tempThreshold;
      state.climate.online = true;
      state.climate.updatedAt = now;
    }

    // Sync nested Feature 3 (Flood / Water Level) telemetry from unified ESP32-S3
    if (data.flood && typeof data.flood === 'object') {
      const f = data.flood;
      const prevLevel = state.flood.level;
      if (typeof f.waterRaw === 'number') state.flood.waterRaw = f.waterRaw;
      if (typeof f.percent === 'number') state.flood.percent = f.percent;
      if (typeof f.thresholdPct === 'number') state.flood.thresholdPct = f.thresholdPct;
      if (f.level) state.flood.level = String(f.level).toUpperCase();
      if (typeof f.alarm === 'boolean') state.flood.alarm = f.alarm;
      if (typeof f.manualAlarm === 'boolean') state.flood.manualAlarm = f.manualAlarm;
      if (typeof f.muted === 'boolean') state.flood.muted = f.muted;
      state.flood.online = true;
      state.flood.updatedAt = now;

      if (state.flood.level !== prevLevel) {
        if (state.flood.level === 'FLOOD') {
          addEvent('Flood Guard', 'Flood alert — rising water detected!', 'danger');
        } else if (state.flood.level === 'WARNING') {
          addEvent('Flood Guard', 'Early water warning detected', 'warning');
        } else {
          addEvent('Flood Guard', 'Water level returned to safe & dry', 'success');
        }
      }
    }

    // Silent heartbeat updates live sensor values without spamming the activity feed
    if (data.heartbeat) {
      if (wasOffline) {
        state.door.source = data.source || 'boot';
        state.door.updatedAt = now;
        addEvent('Home', `Home hub is online (Door ${state.door.status.toLowerCase()})`, 'success');
      }
      broadcastState();
      return;
    }

    const src = data.source || 'hardware';
    if (src !== 'climate' && src !== 'flood') {
      state.door.source = src;
      state.door.alert = Boolean(data.alert);
      state.door.failedAttempts = Number(data.failedAttempts || 0);
      state.door.updatedAt = now;

      const viaLabel = src === 'aws' || src === 'app'
        ? 'Haven App'
        : src === 'keypad'
          ? 'Front Keypad'
          : src === 'button'
            ? 'Indoor Switch'
            : 'Home Control';

      if (state.door.alert) {
        addEvent('Front Door', `Security alert: ${state.door.failedAttempts || 3} wrong passcode attempts`, 'danger');
      } else {
        addEvent(
          'Front Door',
          `Door ${state.door.status === 'UNLOCKED' ? 'unlocked' : 'locked'} via ${viaLabel}`,
          state.door.status === 'UNLOCKED' ? 'success' : 'info'
        );
      }
    }
    broadcastState();
    return;
  }

  // Member 1: Door commands topic (keeps UI synced even if triggered from AWS MQTT Test Client)
  if (topic === TOPICS.doorCommands && data.command) {
    const cmd = String(data.command).toLowerCase();
    if (cmd === 'unlock' || cmd === 'lock') {
      state.door.status = cmd === 'unlock' ? 'UNLOCKED' : 'LOCKED';
      state.door.source = 'aws';
      state.door.alert = false;
      state.door.updatedAt = now;
      broadcastState();
    }
    return;
  }

  // Member 2: Climate & Auto-Lighting data topic
  if (topic === TOPICS.climateData) {
    if (typeof data.temp === 'number') state.climate.temp = data.temp;
    if (typeof data.humidity === 'number') state.climate.humidity = data.humidity;
    if (typeof data.fan === 'boolean') state.climate.fan = data.fan;
    if (typeof data.lightRaw === 'number') state.climate.lightRaw = data.lightRaw;
    if (typeof data.lights === 'boolean') state.climate.lights = data.lights;
    if (data.mode) state.climate.mode = String(data.mode).toUpperCase();
    if (typeof data.tempThreshold === 'number') state.climate.tempThreshold = data.tempThreshold;
    state.climate.online = true;
    state.climate.updatedAt = now;
    broadcastState();
    return;
  }

  // Member 3: Flood Detector & Auto-Barrier data topic
  if (topic === TOPICS.floodData) {
    if (typeof data.waterRaw === 'number') state.flood.waterRaw = data.waterRaw;
    if (data.level) state.flood.level = String(data.level).toUpperCase();
    if (data.barrier) state.flood.barrier = String(data.barrier).toUpperCase();
    if (typeof data.alarm === 'boolean') state.flood.alarm = data.alarm;
    state.flood.online = true;
    state.flood.updatedAt = now;

    if (state.flood.level === 'FLOOD') {
      addEvent('FLOOD', 'FLOOD DETECTED! Barrier closed & alarm triggered.', 'danger');
    } else if (state.flood.level === 'WARNING') {
      addEvent('FLOOD', 'Water level WARNING detected.', 'warning');
    }
    broadcastState();
  }
});

function publishJson(topic, payloadObj) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(payloadObj);
    if (!mqttClient.connected) {
      return reject(new Error('AWS IoT Core is not connected yet'));
    }
    mqttClient.publish(topic, payload, { qos: 0 }, (err) => {
      if (err) reject(err);
      else resolve(payload);
    });
  });
}

// Watchdog: if ESP32 stops sending heartbeats for 50s, mark it OFFLINE automatically
setInterval(() => {
  if (state.door.online && state.door.lastSeenMs && (Date.now() - state.door.lastSeenMs) > 50000) {
    state.door.online = false;
    state.climate.online = false;
    state.flood.online = false;
    state.door.updatedAt = new Date().toISOString();
    addEvent('Home', 'Home hub went offline', 'warning');
    broadcastState();
  }
}, 10000);

// ============================================================================
// REST API Routes
// ============================================================================
app.get('/health', (_req, res) => {
  res.json({ ok: true, awsConnected: state.aws.connected, esp32Online: state.door.online });
});

app.get('/api/state', (_req, res) => {
  res.json(state);
});

// Member 1: Door Lock Control
app.post('/api/door/command', async (req, res) => {
  const { command, pin } = req.body || {};
  const cmd = String(command || '').toLowerCase();

  if (!['lock', 'unlock', 'set_pin'].includes(cmd)) {
    return res.status(400).json({ error: 'command must be "lock", "unlock", or "set_pin"' });
  }

  const payload = { command: cmd };
  if (cmd === 'set_pin') {
    const cleanPin = String(pin || '').trim();
    if (!/^\d{3,8}$/.test(cleanPin)) {
      return res.status(400).json({ error: 'PIN must be 3 to 8 digits' });
    }
    payload.pin = cleanPin;
  }

  try {
    await publishJson(TOPICS.doorCommands, payload);

    if (cmd === 'unlock' || cmd === 'lock') {
      state.door.status = cmd === 'unlock' ? 'UNLOCKED' : 'LOCKED';
      state.door.source = 'app';
      state.door.alert = false;
      state.door.updatedAt = new Date().toISOString();
      addEvent('Front Door', `Front door ${cmd === 'unlock' ? 'unlocked' : 'locked'} from Haven App`, cmd === 'unlock' ? 'success' : 'info');
    } else {
      addEvent('Front Door', 'Door passcode updated from Haven App', 'info');
    }

    broadcastState();
    res.json({ ok: true, topic: TOPICS.doorCommands, state: state.door });
  } catch (err) {
    res.status(503).json({ error: err.message });
  }
});

// Member 2: Climate & Auto-Lighting Control
app.post('/api/climate/command', async (req, res) => {
  const body = req.body || {};
  const payload = {};

  if (body.mode) payload.mode = String(body.mode).toUpperCase();
  if (typeof body.fan === 'boolean') payload.fan = body.fan;
  if (typeof body.lights === 'boolean') payload.lights = body.lights;
  if (typeof body.tempThreshold === 'number') payload.tempThreshold = body.tempThreshold;

  // Update UI state immediately & forward over unified authorized ESP32-S3 command topic
  Object.assign(state.climate, payload, { updatedAt: new Date().toISOString() });
  const climateChanges = [];
  if (typeof payload.fan === 'boolean') climateChanges.push(`Cooling fan turned ${payload.fan ? 'on' : 'off'}`);
  if (typeof payload.lights === 'boolean') climateChanges.push(`Room lights turned ${payload.lights ? 'on' : 'off'}`);
  if (typeof payload.tempThreshold === 'number') climateChanges.push(`Auto-cool threshold set to ${payload.tempThreshold}°C`);
  if (!climateChanges.length && payload.mode) {
    climateChanges.push(payload.mode === 'AUTO' ? 'Switched to Automatic comfort mode' : 'Switched to Manual comfort control');
  }
  addEvent('Climate', climateChanges.join(' · ') || 'Room comfort updated', 'info');

  let published = false;
  if (mqttClient.connected) {
    try {
      if (payload.mode === 'AUTO') {
        await publishJson(TOPICS.doorCommands, { command: 'climate_auto' });
        published = true;
      }
      if (typeof payload.fan === 'boolean') {
        await publishJson(TOPICS.doorCommands, { command: 'fan', value: payload.fan });
        published = true;
      }
      if (typeof payload.lights === 'boolean') {
        await publishJson(TOPICS.doorCommands, { command: 'light', value: payload.lights });
        published = true;
      }
      if (typeof payload.tempThreshold === 'number') {
        await publishJson(TOPICS.doorCommands, { command: 'set_temp', value: payload.tempThreshold });
        published = true;
      }
      if (GROUP_TOPICS_ENABLED) {
        await publishJson(TOPICS.climateCommands, payload);
      }
    } catch (err) {
      console.warn('[CLIMATE] Publish warning:', err.message);
    }
  }

  broadcastState();
  res.json({ ok: true, published, topic: TOPICS.doorCommands, state: state.climate });
});

// Member 3: Flood Detector & Barrier Control
app.post('/api/flood/command', async (req, res) => {
  const { command, simulateLevel, thresholdPct } = req.body || {};

  // Adjust Flood Emergency Threshold (20%–95%)
  if (typeof thresholdPct === 'number' && !Number.isNaN(thresholdPct)) {
    const pct = Math.min(95, Math.max(20, Math.round(thresholdPct)));
    state.flood.thresholdPct = pct;
    const currentPct = typeof state.flood.percent === 'number'
      ? state.flood.percent
      : Math.min(100, Math.max(0, Math.round((state.flood.waterRaw / 2400) * 100)));
    const warnPct = Math.max(10, Math.round(pct * 0.35));
    if (currentPct >= pct) {
      state.flood.level = 'FLOOD';
      if (!state.flood.muted) state.flood.alarm = true;
    } else if (currentPct >= warnPct) {
      state.flood.level = 'WARNING';
      if (!state.flood.manualAlarm) state.flood.alarm = false;
    } else {
      state.flood.level = 'DRY';
      if (!state.flood.manualAlarm) state.flood.alarm = false;
    }
    state.flood.updatedAt = new Date().toISOString();
    addEvent('Flood Guard', `Flood emergency threshold set to ${pct}%`, 'info');

    let published = false;
    if (mqttClient.connected) {
      try {
        await publishJson(TOPICS.doorCommands, { command: 'set_flood_threshold', value: pct });
        published = true;
      } catch (err) {
        console.warn('[FLOOD] Threshold publish warning:', err.message);
      }
    }
    broadcastState();
    return res.json({ ok: true, published, state: state.flood });
  }

  // Optional demo simulator for Member 3 before ESP32 #3 is wired
  if (simulateLevel && ['DRY', 'WARNING', 'FLOOD'].includes(String(simulateLevel).toUpperCase())) {
    const lvl = String(simulateLevel).toUpperCase();
    const thresh = state.flood.thresholdPct || 58;
    const simPct = lvl === 'FLOOD' ? Math.min(100, Math.max(thresh + 10, 90)) : lvl === 'WARNING' ? Math.max(15, Math.round(thresh * 0.6)) : 5;
    state.flood.level = lvl;
    state.flood.percent = simPct;
    state.flood.waterRaw = Math.round((simPct / 100) * 2400);
    if (lvl === 'FLOOD') {
      state.flood.barrier = 'CLOSED';
      state.flood.alarm = !state.flood.muted;
      addEvent('Flood Guard', '[Preview] Simulated FLOOD — alarm triggered', 'danger');
    } else if (lvl === 'WARNING') {
      state.flood.alarm = state.flood.manualAlarm && !state.flood.muted;
      addEvent('Flood Guard', '[Preview] Simulated water WARNING', 'warning');
    } else {
      state.flood.alarm = state.flood.manualAlarm && !state.flood.muted;
      addEvent('Flood Guard', '[Preview] Water level returned to DRY', 'success');
    }
    state.flood.updatedAt = new Date().toISOString();
    broadcastState();
    return res.json({ ok: true, simulated: true, state: state.flood });
  }

  const cmd = String(command || '').toLowerCase();
  if (!['open', 'close', 'mute', 'unmute', 'trigger_alarm', 'stop_alarm'].includes(cmd)) {
    return res.status(400).json({ error: 'command must be "open", "close", "mute", "unmute", "trigger_alarm", or "stop_alarm"' });
  }

  if (cmd === 'open') state.flood.barrier = 'OPEN';
  if (cmd === 'close') state.flood.barrier = 'CLOSED';
  if (cmd === 'mute') {
    state.flood.alarm = false;
    state.flood.muted = true;
  }
  if (cmd === 'unmute') {
    state.flood.muted = false;
    if (state.flood.level === 'FLOOD' || state.flood.manualAlarm) {
      state.flood.alarm = true;
    }
  }
  if (cmd === 'trigger_alarm') {
    state.flood.manualAlarm = true;
    state.flood.muted = false;
    state.flood.alarm = true;
  }
  if (cmd === 'stop_alarm') {
    state.flood.manualAlarm = false;
    if (state.flood.level !== 'FLOOD') {
      state.flood.alarm = false;
    }
  }
  state.flood.updatedAt = new Date().toISOString();

  if (cmd === 'trigger_alarm') {
    addEvent('Flood Guard', 'Manual flood emergency alarm triggered from Haven App', 'danger');
  } else if (cmd === 'stop_alarm') {
    addEvent('Flood Guard', 'Manual flood emergency alarm stopped', 'info');
  } else {
    addEvent('Flood Guard', cmd === 'mute' ? 'Flood alarm silenced' : cmd === 'unmute' ? 'Flood alarm re-enabled' : 'Flood status updated', 'info');
  }

  let published = false;
  if (mqttClient.connected) {
    try {
      if (cmd === 'mute' || cmd === 'unmute') {
        await publishJson(TOPICS.doorCommands, { command: cmd });
        published = true;
      } else if (cmd === 'trigger_alarm' || cmd === 'stop_alarm') {
        await publishJson(TOPICS.doorCommands, { command: 'flood_alarm', value: cmd === 'trigger_alarm' });
        published = true;
      }
      if (GROUP_TOPICS_ENABLED) {
        await publishJson(TOPICS.floodCommands, { command: cmd });
        published = true;
      }
    } catch (err) {
      console.warn('[FLOOD] Publish warning:', err.message);
    }
  }

  broadcastState();
  res.json({ ok: true, published, topic: TOPICS.doorCommands, state: state.flood });
});

// Cross-Module Smart Home Modes (coordinates all 3 members' modules together!)
app.post('/api/mode', async (req, res) => {
  const mode = String(req.body?.mode || '').toUpperCase();
  if (!['HOME', 'AWAY', 'FLOOD_EMERGENCY'].includes(mode)) {
    return res.status(400).json({ error: 'mode must be HOME, AWAY, or FLOOD_EMERGENCY' });
  }

  state.homeMode = mode;
  const now = new Date().toISOString();

  try {
    if (mode === 'AWAY') {
      state.door.status = 'LOCKED';
      state.door.source = 'app';
      state.door.updatedAt = now;
      state.climate.mode = 'AUTO';
      state.climate.fan = false;
      state.climate.lights = false;
      state.flood.barrier = 'CLOSED';

      if (mqttClient.connected) {
        await publishJson(TOPICS.doorCommands, { command: 'lock' });
        await publishJson(TOPICS.doorCommands, { command: 'fan', value: false });
        await publishJson(TOPICS.doorCommands, { command: 'light', value: false });
      }
      addEvent('Home Mode', 'Away Mode — front door locked, fan & lights off', 'warning');
    } else if (mode === 'FLOOD_EMERGENCY') {
      state.door.status = 'UNLOCKED';
      state.door.source = 'app';
      state.door.updatedAt = now;
      state.climate.mode = 'MANUAL';
      state.climate.lights = true;
      state.flood.barrier = 'CLOSED';

      if (mqttClient.connected) {
        await publishJson(TOPICS.doorCommands, { command: 'unlock' });
        await publishJson(TOPICS.doorCommands, { command: 'light', value: true });
      }
      addEvent('Home Mode', 'Flood Emergency — room lights on & front door unlocked for safe exit', 'danger');
    } else {
      state.climate.mode = 'AUTO';
      state.flood.barrier = 'OPEN';
      state.flood.alarm = false;

      if (mqttClient.connected) {
        await publishJson(TOPICS.doorCommands, { command: 'climate_auto' });
        await publishJson(TOPICS.doorCommands, { command: 'unmute' });
      }
      addEvent('Home Mode', 'Home Mode — automatic cooling, lighting & safety active', 'success');
    }

    broadcastState();
    res.json({ ok: true, mode: state.homeMode });
  } catch (err) {
    res.status(503).json({ error: err.message });
  }
});

// ============================================================================
// Start Server
// ============================================================================
const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log('\n==============================================================');
  console.log(' Smart Weather & Flood-Ready Home — Companion Web App');
  console.log('==============================================================');
  console.log(` Local   : http://localhost:${PORT}`);

  const nets = os.networkInterfaces();
  for (const iface of Object.values(nets)) {
    for (const addr of iface || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        console.log(` Network : http://${addr.address}:${PORT}  (open on phone!)`);
      }
    }
  }
  console.log(` AWS IoT : ${awsConfig.endpoint} (Thing: ${awsConfig.thingClientId})`);
  console.log('==============================================================\n');
});
