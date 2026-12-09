#include "feature3_flood.h"
#include "pins.h"

// ============================================================================
// Feature 3 Implementation: Water Sensor (IO2) + Blue (39) + Red (38) + Buzzer
// ============================================================================
// - DRY     (Raw < 500)        : Blue OFF | Red OFF      | Buzzer silent
// - WARNING (500 <= Raw < 1400): Blue ON  | Red OFF      | Single chirp
// - FLOOD   (Raw >= 1400)      : Blue OFF | Red BLINKING | Buzzer siren
// ============================================================================

namespace {

const char* const STATE_NAME[3] = {"DRY", "WARNING", "FLOOD"};

int warnThresh  = 500;
int floodThresh = 1400;
constexpr int WATER_MAX_RAW = 2400;
constexpr int WATER_HYST    = 100;

constexpr unsigned long SAMPLE_INTERVAL_MS = 300;
constexpr unsigned long ALARM_TOGGLE_MS    = 250;

FloodStatus   state        = {0, 0, 58, WATER_DRY, false, false, false, false};
bool          alarmPhase   = false;
unsigned long lastSampleMs = 0;
unsigned long lastAlarmMs  = 0;

WaterState computeState(int raw) {
    if (state.state == WATER_DRY) {
        if (raw >= floodThresh) return WATER_FLOOD;
        if (raw >= warnThresh)  return WATER_WARNING;
        return WATER_DRY;
    }
    if (state.state == WATER_WARNING) {
        if (raw >= floodThresh)              return WATER_FLOOD;
        if (raw < (warnThresh - WATER_HYST)) return WATER_DRY;
        return WATER_WARNING;
    }
    // WATER_FLOOD
    if (raw < (warnThresh - WATER_HYST))  return WATER_DRY;
    if (raw < (floodThresh - WATER_HYST)) return WATER_WARNING;
    return WATER_FLOOD;
}

void applyState(WaterState next) {
    if (next == state.state) return;
    state.state   = next;
    state.changed = true;

    if (next == WATER_DRY) {
        if (!state.manualAlarm) {
            state.alarmActive = false;
            digitalWrite(PIN_LED_RED, LOW);
            noTone(PIN_BUZZER);
        }
        digitalWrite(PIN_LED_BLUE, LOW);
        Serial.println("[F3:FLOOD] DRY — All clear.");
    } else if (next == WATER_WARNING) {
        if (!state.manualAlarm) {
            state.alarmActive = false;
            digitalWrite(PIN_LED_RED, LOW);
            noTone(PIN_BUZZER);
            if (!state.muted) {
                tone(PIN_BUZZER, 1200, 120);  // Non-blocking warning chirp
            }
        }
        digitalWrite(PIN_LED_BLUE, HIGH);
        Serial.println("[F3:FLOOD] WARNING — Water detected (Blue LED ON).");
    } else {
        state.alarmActive = !state.muted;
        digitalWrite(PIN_LED_BLUE, LOW);
        alarmPhase  = true;
        lastAlarmMs = millis();
        digitalWrite(PIN_LED_RED, HIGH);
        if (!state.muted) {
            tone(PIN_BUZZER, 1800);
        }
        Serial.println("[F3:FLOOD] FLOOD ALERT! (Red LED blinking + Buzzer alarm)");
    }
}

}  // namespace

void floodInit() {
    pinMode(PIN_LED_BLUE, OUTPUT);
    pinMode(PIN_LED_RED, OUTPUT);
    digitalWrite(PIN_LED_BLUE, LOW);
    digitalWrite(PIN_LED_RED, LOW);

    Serial.printf("[F3:FLOOD] Ready — DRY < %d | WARNING %d..%d | FLOOD >= %d\n",
                  warnThresh, warnThresh, floodThresh - 1, floodThresh);
}

void floodUpdate() {
    unsigned long now = millis();

    // 1. Non-blocking flood LED blink & alternating siren (auto flood OR manual emergency)
    const bool emergencyActive = (state.state == WATER_FLOOD || state.manualAlarm);
    if (emergencyActive && (now - lastAlarmMs >= ALARM_TOGGLE_MS)) {
        lastAlarmMs = now;
        alarmPhase  = !alarmPhase;

        digitalWrite(PIN_LED_RED, alarmPhase ? HIGH : LOW);
        if (state.muted) {
            noTone(PIN_BUZZER);
            state.alarmActive = false;
        } else {
            state.alarmActive = true;
            tone(PIN_BUZZER, alarmPhase ? 1800 : 1100);
        }
    }

    // 2. Sample water level sensor (8-sample average)
    if (now - lastSampleMs < SAMPLE_INTERVAL_MS) return;
    lastSampleMs = now;

    long sum = 0;
    for (int i = 0; i < 8; i++) sum += analogRead(PIN_WATER);
    state.raw     = sum / 8;
    state.percent = constrain(map(state.raw, 0, WATER_MAX_RAW, 0, 100), 0, 100);

    WaterState next = computeState(state.raw);
    applyState(next);
}

void floodSetMuted(bool muted) {
    state.muted   = muted;
    state.changed = true;
    if (muted) {
        noTone(PIN_BUZZER);
        state.alarmActive = false;
    } else if (state.state == WATER_FLOOD || state.manualAlarm) {
        state.alarmActive = true;
    }
    Serial.printf("[F3:FLOOD] Alarm %s\n", muted ? "MUTED" : "UNMUTED");
}

void floodSetManualAlarm(bool active) {
    state.manualAlarm = active;
    state.changed     = true;
    if (active) {
        state.muted       = false;
        state.alarmActive = true;
        alarmPhase        = true;
        lastAlarmMs       = millis();
        digitalWrite(PIN_LED_RED, HIGH);
        tone(PIN_BUZZER, 1800);
        Serial.println("[F3:FLOOD] MANUAL EMERGENCY ALARM TRIGGERED!");
    } else {
        if (state.state != WATER_FLOOD) {
            state.alarmActive = false;
            digitalWrite(PIN_LED_RED, LOW);
            noTone(PIN_BUZZER);
        }
        Serial.println("[F3:FLOOD] Manual emergency alarm stopped.");
    }
}

void floodSetThresholdPercent(int pct) {
    pct                = constrain(pct, 20, 95);
    state.thresholdPct = pct;
    floodThresh        = constrain(map(pct, 0, 100, 0, WATER_MAX_RAW), 400, 3800);
    warnThresh         = constrain((floodThresh * 35) / 100, 150, floodThresh - 200);
    state.changed      = true;
    applyState(computeState(state.raw));
    Serial.printf("[F3:FLOOD] Emergency threshold -> %d%% (WARNING >= %d | FLOOD >= %d)\n",
                  pct, warnThresh, floodThresh);
}

void floodShiftThresholds(int delta) {
    warnThresh         = constrain(warnThresh + delta, 150, 2500);
    floodThresh        = constrain(floodThresh + delta, warnThresh + 300, 3800);
    state.thresholdPct = constrain(map(floodThresh, 0, WATER_MAX_RAW, 0, 100), 20, 95);
    state.changed      = true;
    Serial.printf("[F3:FLOOD] Thresholds -> WARNING >= %d | FLOOD >= %d (%d%%)\n",
                  warnThresh, floodThresh, state.thresholdPct);
}

const char* floodStateName(WaterState st) {
    uint8_t idx = static_cast<uint8_t>(st);
    return STATE_NAME[(idx > 2) ? 2 : idx];
}

FloodStatus floodGetStatus() {
    return state;
}

void floodClearChanged() {
    state.changed = false;
}
