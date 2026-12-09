let currentState = null;
let toastTimer = null;
let momentTimer = null;
let holdTimer = null;
let isHolding = false;

const HOLD_DURATION_MS = 780;
const DEFAULT_CLOUD_SERVER = 'https://haven-smarthome.onrender.com';
const SERVER_URL_STORAGE_KEY = 'haven_server_url';
const $ = (id) => document.getElementById(id);

function isCapacitorApp() {
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

function normalizeServerUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function getServerBaseUrl() {
  const saved = normalizeServerUrl(localStorage.getItem(SERVER_URL_STORAGE_KEY));
  if (saved) return saved;
  if (isCapacitorApp()) return DEFAULT_CLOUD_SERVER;
  return ''; // Same-origin when served from Render or local Node server
}

function apiUrl(path) {
  const base = getServerBaseUrl();
  return base ? `${base}${path}` : path;
}

function getWebSocketUrl() {
  const base = getServerBaseUrl();
  if (base) {
    const parsed = new URL(base);
    const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${parsed.host}`;
  }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}`;
}

// Solid monochrome SVG icons (zero colored emojis)
const ICONS = {
  lock: '<svg class="ic" viewBox="0 0 24 24"><path d="M17 10h-1V7.5a4 4 0 1 0-8 0V10H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Zm-7-2.5a2 2 0 1 1 4 0V10h-4V7.5Z"/></svg>',
  unlock: '<svg class="ic" viewBox="0 0 24 24"><path d="M17 10h-7V7.5a3 3 0 0 1 5.6-1.5l1.8-1A5 5 0 0 0 8 7.5V10H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Z"/></svg>',
  home: '<svg class="ic" viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1v-9.5Z"/></svg>',
  shield: '<svg class="ic" viewBox="0 0 24 24"><path d="M12 2 4 5.5v6c0 5.25 3.4 9.95 8 11.5 4.6-1.55 8-6.25 8-11.5v-6L12 2Z"/></svg>',
  drop: '<svg class="ic" viewBox="0 0 24 24"><path d="M12 2.5C12 2.5 5.5 10 5.5 14.5a6.5 6.5 0 0 0 13 0C18.5 10 12 2.5 12 2.5Z"/></svg>',
};

// ============================================================================
// Splash Entrance
// ============================================================================
window.addEventListener('DOMContentLoaded', () => {
  $('pebbleCornerIcon').innerHTML = ICONS.lock;
  $('compactDoorIcon').innerHTML = ICONS.lock;
  $('quickToggleIcon').innerHTML = ICONS.unlock;

  // Register PWA Service Worker (web only; Capacitor bundles assets locally)
  if (!isCapacitorApp() && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Initialize Server Connection form
  const serverInput = $('serverUrlInput');
  if (serverInput) {
    serverInput.value = getServerBaseUrl() || location.origin;
  }

  const splash = $('splashScreen');
  setTimeout(() => {
    splash.classList.add('fade-out');
    setTimeout(() => splash.classList.add('hidden'), 650);
  }, 850);
});

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function showMoment({ eyebrow, title, sub, iconKey, theme }) {
  $('momentEyebrow').textContent = eyebrow;
  $('momentTitle').textContent = title;
  $('momentSub').textContent = sub;
  $('momentIcon').innerHTML = ICONS[iconKey] || ICONS.lock;
  $('momentRing').className = `moment-ring ${theme || ''}`;
  $('momentOverlay').classList.remove('hidden');

  if (navigator.vibrate) navigator.vibrate([25, 35, 30]);

  clearTimeout(momentTimer);
  momentTimer = setTimeout(() => {
    $('momentOverlay').classList.add('hidden');
  }, 2000);
}

$('momentCloseBtn').addEventListener('click', () => {
  clearTimeout(momentTimer);
  $('momentOverlay').classList.add('hidden');
});

function formatTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

async function postJson(url, body) {
  const res = await fetch(apiUrl(url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(data.error || res.statusText);
    throw new Error(data.error || res.statusText);
  }
  return data;
}

// ============================================================================
// Tab Navigation & Compact View Toggle
// ============================================================================
function switchTab(tabName) {
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.remove('active', 'page-bloom-enter');
  });
  document.querySelectorAll('.dock-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  const target = $(`view-${tabName}`);
  if (target) {
    target.classList.add('active');
    // Force reflow so the pebble-bloom + card spring entrance replays every time you open the page
    void target.offsetWidth;
    target.classList.add('page-bloom-enter');
  }
}

document.querySelectorAll('.dock-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('[data-goto]').forEach((el) => {
  el.addEventListener('click', () => switchTab(el.dataset.goto));
});

$('quickPinJump').addEventListener('click', () => {
  switchTab('activity');
  setTimeout(() => $('newPinInput')?.focus(), 180);
});

$('compactToggleInput').addEventListener('change', (e) => {
  const compact = e.target.checked;
  $('pebbleHeroSection').classList.toggle('hidden', compact);
  $('heroMiniGrid').classList.toggle('hidden', compact);
  $('compactStackSection').classList.toggle('hidden', !compact);
});

// ============================================================================
// Home Mode Bottom Sheet
// ============================================================================
function openModeSheet() {
  $('modeSheetBackdrop').classList.remove('hidden');
}

function closeModeSheet() {
  $('modeSheetBackdrop').classList.add('hidden');
}

$('openModeSheetBtn').addEventListener('click', openModeSheet);
$('closeModeSheet').addEventListener('click', closeModeSheet);
$('modeSheetBackdrop').addEventListener('click', (e) => {
  if (e.target === $('modeSheetBackdrop')) closeModeSheet();
});

document.querySelectorAll('.sheet-option').forEach((opt) => {
  opt.addEventListener('click', async () => {
    const mode = opt.dataset.mode;
    closeModeSheet();
    await postJson('/api/mode', { mode });
    const labels = {
      HOME: { iconKey: 'home', title: 'Home Mode', sub: 'Automatic comfort & safety active', theme: 'unlocked' },
      AWAY: { iconKey: 'shield', title: 'Away Mode', sub: 'Front door locked, fan & lights off', theme: 'locked' },
      FLOOD_EMERGENCY: { iconKey: 'drop', title: 'Flood Emergency', sub: 'Room lights on & front door unlocked for safe exit', theme: 'locked' },
    };
    showMoment({ eyebrow: 'Home mode updated', ...labels[mode] });
  });
});

// ============================================================================
// Press-and-Hold Door Pebble
// ============================================================================
function friendlyDoorSource(source) {
  const s = String(source || '').toLowerCase();
  if (s === 'aws' || s === 'app') return 'Haven App';
  if (s === 'keypad') return 'Front Keypad';
  if (s === 'button') return 'Indoor Switch';
  if (s === 'boot') return 'Ready & secured';
  return 'Home Control';
}

function friendlyLightCondition(climate) {
  const lvl = String(climate?.lightLevel || '').toUpperCase();
  if (lvl === 'FULL') return 'Dark';
  if (lvl === 'MED') return 'Low';
  if (lvl === 'DIM') return 'Dim';
  if (lvl === 'OFF') return 'Bright';
  const raw = Number(climate?.lightRaw ?? 2500);
  if (raw < 1000) return 'Dark';
  if (raw < 1800) return 'Low';
  if (raw < 2600) return 'Dim';
  return 'Bright';
}

async function triggerDoorCommand(command) {
  await postJson('/api/door/command', { command });
  if (command === 'unlock') {
    showMoment({
      eyebrow: 'Front Door',
      title: 'Door Unlocked',
      sub: 'Front door is now open',
      iconKey: 'unlock',
      theme: 'unlocked',
    });
  } else {
    showMoment({
      eyebrow: 'Front Door',
      title: 'Door Locked',
      sub: 'Front door is securely locked',
      iconKey: 'lock',
      theme: 'locked',
    });
  }
}

const pebble = $('doorPebble');

function startHold(e) {
  e.preventDefault();
  if (isHolding) return;
  isHolding = true;
  pebble.classList.add('holding');
  if (navigator.vibrate) navigator.vibrate(15);

  holdTimer = setTimeout(async () => {
    isHolding = false;
    pebble.classList.remove('holding');
    const currentlyUnlocked = currentState?.door?.status === 'UNLOCKED';
    const nextCmd = currentlyUnlocked ? 'lock' : 'unlock';
    try {
      await triggerDoorCommand(nextCmd);
    } catch {
      // toast already shown
    }
  }, HOLD_DURATION_MS);
}

function cancelHold() {
  if (!isHolding) return;
  isHolding = false;
  clearTimeout(holdTimer);
  pebble.classList.remove('holding');
}

pebble.addEventListener('pointerdown', startHold);
pebble.addEventListener('pointerup', cancelHold);
pebble.addEventListener('pointerleave', cancelHold);
pebble.addEventListener('pointercancel', cancelHold);

$('btnQuickToggle').addEventListener('click', () => {
  const nextCmd = currentState?.door?.status === 'UNLOCKED' ? 'lock' : 'unlock';
  triggerDoorCommand(nextCmd);
});
$('compactDoorToggle').addEventListener('click', () => {
  const nextCmd = currentState?.door?.status === 'UNLOCKED' ? 'lock' : 'unlock';
  triggerDoorCommand(nextCmd);
});

// ============================================================================
// Climate, Flood & PIN Controls
// ============================================================================
$('btnClimateAuto').addEventListener('click', () => postJson('/api/climate/command', { mode: 'AUTO' }));
$('btnClimateManual').addEventListener('click', () => postJson('/api/climate/command', { mode: 'MANUAL' }));
$('thresholdSlider').addEventListener('change', (e) =>
  postJson('/api/climate/command', { tempThreshold: Number(e.target.value) }).then(() =>
    showToast(`Fan threshold set to ${e.target.value}°C`)
  )
);
$('btnFanToggle').addEventListener('click', () =>
  postJson('/api/climate/command', { mode: 'MANUAL', fan: !(currentState?.climate?.fan) })
);
$('btnLightsToggle').addEventListener('click', () =>
  postJson('/api/climate/command', { mode: 'MANUAL', lights: !(currentState?.climate?.lights) })
);

$('btnManualFloodAlarm').addEventListener('click', () => {
  const isManualOn = Boolean(currentState?.flood?.manualAlarm);
  const nextCmd = isManualOn ? 'stop_alarm' : 'trigger_alarm';
  postJson('/api/flood/command', { command: nextCmd }).then(() => {
    if (nextCmd === 'trigger_alarm') {
      showMoment({
        eyebrow: 'Flood Guard',
        title: 'Emergency Alarm',
        sub: 'Manual flood siren activated',
        iconKey: 'drop',
        theme: 'flood',
      });
    } else {
      showToast('Manual emergency alarm stopped');
    }
  });
});

$('floodThresholdSlider').addEventListener('input', (e) => {
  $('floodThresholdLabel').textContent = `${e.target.value}%`;
});

$('floodThresholdSlider').addEventListener('change', (e) => {
  postJson('/api/flood/command', { thresholdPct: Number(e.target.value) }).then(() =>
    showToast(`Flood emergency threshold set to ${e.target.value}%`)
  );
});

document.querySelectorAll('[data-sim-flood]').forEach((chip) => {
  chip.addEventListener('click', () =>
    postJson('/api/flood/command', { simulateLevel: chip.dataset.simFlood })
  );
});

$('pinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = $('newPinInput').value.trim();
  await postJson('/api/door/command', { command: 'set_pin', pin });
  $('newPinInput').value = '';
  showToast('Door passcode updated!');
});

$('dismissAlertBtn').addEventListener('click', () => {
  $('globalAlert').classList.add('hidden');
});

// ============================================================================
// Render Live State from Server
// ============================================================================
function render(state) {
  currentState = state;

  // Clean user-friendly home connection indicator
  if (!state.aws.connected) {
    $('awsDot').className = 'status-dot offline';
    $('awsLabel').textContent = 'Connecting…';
  } else if (state.door.online) {
    $('awsDot').className = 'status-dot online';
    $('awsLabel').textContent = 'Home Online';
  } else {
    $('awsDot').className = 'status-dot offline';
    $('awsLabel').textContent = 'Home Offline';
  }
  $('thingMeta').textContent = state.door.online ? 'Connected' : 'Offline';

  const modeNames = { HOME: 'Home', AWAY: 'Away', FLOOD_EMERGENCY: 'Flood Alert' };
  $('activeModePill').textContent = modeNames[state.homeMode] || 'Home';
  document.querySelectorAll('.sheet-option').forEach((opt) => {
    opt.classList.toggle('active', opt.dataset.mode === state.homeMode);
  });

  // Front Door
  const unlocked = state.door.status === 'UNLOCKED';
  const doorVia = friendlyDoorSource(state.door.source);
  $('pebbleStateTitle').textContent = unlocked ? 'unlocked' : 'locked';
  $('pebbleSourceText').textContent =
    state.door.source === 'boot' ? 'Ready & secured' : `via ${doorVia}`;
  $('doorPromptText').innerHTML = unlocked
    ? 'Press and hold the door pebble<br />below to lock'
    : 'Press and hold the door pebble<br />below to unlock';
  $('holdHintLabel').textContent = unlocked ? 'PRESS AND HOLD TO LOCK' : 'PRESS AND HOLD TO UNLOCK';

  $('doorPebble').classList.toggle('unlocked-state', unlocked);
  $('pebbleCornerBadge').classList.toggle('unlocked', unlocked);
  $('pebbleCornerIcon').innerHTML = unlocked ? ICONS.unlock : ICONS.lock;

  const quickToggleBtn = $('btnQuickToggle');
  quickToggleBtn.classList.toggle('is-unlocked', unlocked);
  $('quickToggleIcon').innerHTML = unlocked ? ICONS.lock : ICONS.unlock;
  $('quickToggleLabel').textContent = unlocked ? 'Lock now' : 'Unlock now';

  const stripDoor = $('stripDoorVal');
  stripDoor.textContent = unlocked ? 'OPEN' : 'LOCK';
  stripDoor.className = `strip-pill ${unlocked ? 'unlocked' : ''}`;
  $('stripTempVal').textContent = `${Math.round(state.climate.temp)}°`;
  $('stripLightVal').textContent = state.climate.lights ? 'ON' : 'OFF';

  const floodLvl = (state.flood.level || 'DRY').toUpperCase();
  const stripFlood = $('stripFloodVal');
  stripFlood.textContent = floodLvl === 'WARNING' ? 'WARN' : floodLvl;
  stripFlood.className = `strip-pill ${floodLvl === 'FLOOD' ? 'alert' : 'soft'}`;

  // Compact Stack Door Card
  $('doorLip').className = `card-lip ${unlocked ? 'flame-lip' : 'amber-lip'}`;
  $('compactDoorSquircle').className = `squircle-badge ${unlocked ? 'active-sq' : 'amber-sq'}`;
  $('compactDoorIcon').innerHTML = unlocked ? ICONS.unlock : ICONS.lock;
  $('compactDoorAngle').textContent = unlocked ? 'OPEN' : 'LOCK';
  $('compactDoorTitle').textContent = unlocked ? 'Door is unlocked' : 'Door is locked';
  $('compactDoorMeta').textContent =
    state.door.source === 'boot'
      ? 'Ready & secured'
      : `via ${doorVia} · ${formatTime(state.door.updatedAt)}`;

  // Global Banner
  if (state.door.alert) {
    $('globalAlertText').textContent = `Security alert: ${state.door.failedAttempts || 3} wrong keypad passcodes`;
    $('globalAlert').classList.remove('hidden');
  } else if (state.flood.manualAlarm) {
    $('globalAlertText').textContent = 'Manual flood emergency alarm is active!';
    $('globalAlert').classList.remove('hidden');
  } else if (floodLvl === 'FLOOD') {
    $('globalAlertText').textContent = 'Flood alert — rising water detected at home!';
    $('globalAlert').classList.remove('hidden');
  } else {
    $('globalAlert').classList.add('hidden');
  }

  // Living Room Climate & Lighting
  $('tempValue').textContent = `${state.climate.temp.toFixed(1)}°`;
  $('humidityValue').textContent = `${state.climate.humidity}%`;
  $('lightValue').textContent = friendlyLightCondition(state.climate);
  $('thresholdLabel').textContent = `${state.climate.tempThreshold}°C`;
  $('thresholdSlider').value = state.climate.tempThreshold;

  const isAuto = state.climate.mode === 'AUTO';
  $('btnClimateAuto').classList.toggle('active', isAuto);
  $('btnClimateManual').classList.toggle('active', !isAuto);

  $('fanToggleLabel').textContent = `Fan: ${state.climate.fan ? 'On' : 'Off'}`;
  $('btnFanToggle').classList.toggle('active-on', state.climate.fan);
  const lightLevelTag = state.climate.lights && state.climate.lightLevel && state.climate.lightLevel !== 'OFF'
    ? state.climate.lightLevel.charAt(0) + state.climate.lightLevel.slice(1).toLowerCase()
    : (state.climate.lights ? 'On' : 'Off');
  $('lightsToggleLabel').textContent = `Lights: ${lightLevelTag}`;
  $('btnLightsToggle').classList.toggle('active-on', state.climate.lights);

  $('climateLivePill').textContent = state.climate.online ? 'Connected' : 'Standby';
  $('climateLivePill').className = `pill-tag ${state.climate.online ? 'live' : 'preview'}`;
  $('miniClimateBadge').textContent = state.climate.online ? 'Live' : 'Standby';
  $('miniTempVal').textContent = `${state.climate.temp.toFixed(1)}°C`;
  $('miniClimateSub').textContent = `Fan ${state.climate.fan ? 'On' : 'Off'} · Lights ${lightLevelTag}`;

  $('compactTempBadge').textContent = `${Math.round(state.climate.temp)}°`;
  $('compactClimateStatus').textContent = state.climate.online ? 'Connected' : 'Standby';
  $('compactClimateTitle').textContent = state.climate.fan ? 'Cooling fan active' : 'Room climate calm';
  $('compactClimateMeta').textContent = `${state.climate.humidity}% Humidity · Fan ${state.climate.fan ? 'On' : 'Off'} · Lights ${lightLevelTag}`;

  // Flood Guard
  const manualAlarm = Boolean(state.flood.manualAlarm);
  const floodThreshPct = typeof state.flood.thresholdPct === 'number' ? state.flood.thresholdPct : 58;
  $('floodLivePill').textContent = state.flood.online ? 'Connected' : 'Standby';
  $('floodLivePill').className = `pill-tag ${state.flood.online ? 'live' : 'preview'}`;
  $('floodRing').className = `flood-circle ${manualAlarm ? 'flood' : floodLvl.toLowerCase()}`;
  $('floodLevelBadge').textContent = manualAlarm ? 'EMERGENCY' : floodLvl;
  const pct = typeof state.flood.percent === 'number'
    ? state.flood.percent
    : Math.min(100, Math.max(0, Math.round((state.flood.waterRaw / 2400) * 100)));
  const indicatorLabel = (manualAlarm || floodLvl === 'FLOOD')
    ? 'Red LED'
    : floodLvl === 'WARNING'
      ? 'Blue LED'
      : 'LEDs Off';
  $('waterRawValue').textContent = `Water Level: ${pct}%`;
  $('barrierStatusText').textContent =
    (manualAlarm || floodLvl === 'FLOOD') ? 'Red LED Blinking' : floodLvl === 'WARNING' ? 'Blue LED On' : 'LEDs Off';
  $('alarmStatusText').textContent = state.flood.alarm ? 'Active' : 'Armed';
  $('floodThresholdLabel').textContent = `${floodThreshPct}%`;
  $('floodThresholdSlider').value = floodThreshPct;
  $('btnManualFloodAlarm').classList.toggle('active', manualAlarm);
  $('manualFloodAlarmLabel').textContent = manualAlarm ? 'Stop Emergency Alarm' : 'Trigger Emergency Alarm';
  $('waterMeterFill').style.width = `${Math.max(8, pct)}%`;

  $('miniFloodBadge').textContent = state.flood.online ? 'Live' : 'Standby';
  $('miniFloodVal').textContent = manualAlarm ? 'ALERT' : floodLvl;
  $('miniFloodSub').textContent = `Water ${pct}% · ${indicatorLabel}`;

  $('floodLip').className = `card-lip ${(manualAlarm || floodLvl === 'FLOOD') ? 'flame-lip' : floodLvl === 'WARNING' ? 'amber-lip' : 'emerald-lip'}`;
  $('compactFloodSquircle').className = `squircle-badge ${(manualAlarm || floodLvl === 'FLOOD') ? 'flame-sq' : 'emerald-sq'}`;
  $('compactFloodBadge').textContent = manualAlarm ? 'ALERT' : floodLvl === 'WARNING' ? 'WARN' : floodLvl;
  $('compactFloodStatus').textContent = state.flood.online ? 'Connected' : 'Standby';
  $('compactFloodTitle').textContent =
    manualAlarm ? 'Manual emergency active' : floodLvl === 'FLOOD' ? 'Flood alert active' : floodLvl === 'WARNING' ? 'Water rising' : 'Home is flood-safe';
  $('compactFloodMeta').textContent = `Water ${pct}% · ${indicatorLabel}`;

  // Event Feed
  const feed = $('eventFeed');
  if (!state.events.length) {
    feed.innerHTML = '<li class="event-row"><span>Your recent home activity will appear here.</span></li>';
  } else {
    feed.innerHTML = state.events
      .map(
        (ev) => `
        <li class="event-row ${ev.severity}">
          <span><strong>${ev.module}</strong> · ${ev.message}</span>
          <span class="event-time">${formatTime(ev.time)}</span>
        </li>`
      )
      .join('');
  }
}

// ============================================================================
// WebSocket Live Sync & Server Connection
// ============================================================================
let activeWs = null;
let wsReconnectTimer = null;

function fetchInitialState() {
  fetch(apiUrl('/api/state'))
    .then((r) => r.json())
    .then(render)
    .catch(() => {});
}

function connectWebSocket() {
  clearTimeout(wsReconnectTimer);
  if (activeWs) {
    activeWs.onclose = null;
    activeWs.close();
  }

  let ws;
  try {
    ws = new WebSocket(getWebSocketUrl());
  } catch {
    $('stripSyncVal').textContent = '…';
    $('wsBadgeText').textContent = 'Check URL';
    return;
  }
  activeWs = ws;

  ws.onopen = () => {
    $('stripSyncVal').textContent = 'LIVE';
    $('wsBadgeText').textContent = 'Live';
  };

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'state') render(msg.data);
  };

  ws.onclose = () => {
    $('stripSyncVal').textContent = '…';
    $('wsBadgeText').textContent = 'Retry…';
    wsReconnectTimer = setTimeout(connectWebSocket, 2500);
  };
}

$('serverUrlForm')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = normalizeServerUrl($('serverUrlInput').value);
  if (!raw) {
    localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    showToast('Reset to default server');
  } else {
    try {
      const parsed = new URL(raw);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid protocol');
      localStorage.setItem(SERVER_URL_STORAGE_KEY, parsed.origin);
      $('serverUrlInput').value = parsed.origin;
      showToast(`Connecting to ${parsed.host}…`);
    } catch {
      showToast('Enter a valid http:// or https:// URL');
      return;
    }
  }
  fetchInitialState();
  connectWebSocket();
});

fetchInitialState();
connectWebSocket();
