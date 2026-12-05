#include "feature2_climate.h"
#include <DHT.h>
#include "pins.h"

// ============================================================================
// Feature 2 Implementation: DHT11 + DC Cooling Fan + LDR + 4-Level White LED
// ============================================================================
// - DHT11 (GPIO 42)     -> Auto Fan ON >= 33.0 C, OFF <= 32.5 C (0.5 C hyst)
// - DC Fan (GPIO 21)    -> LEDC ch 2 (5 kHz), 65% rated speed + non-blocking kick
// - LDR (GPIO 1, ADC1)  -> 4-level dimming White LED (GPIO 41, LEDC ch 6)
// ============================================================================

namespace {

constexpr uint32_t PWM_FREQ = 5000;  // 5 kHz quiet motor & flicker-free LED
constexpr uint8_t  PWM_RES  = 8;     // 0..255

constexpr uint8_t FAN_DUTY_TABLE[5] = {0, 115, 165, 215, 255};  // 0%, 45%, 65%, 85%, 100%
constexpr uint8_t FAN_KICK_DUTY     = 230;
constexpr unsigned long FAN_KICK_MS = 120;

constexpr bool    INVERT_LDR    = false;
constexpr uint8_t LEVEL_PWM[4]  = {0, 20, 85, 255};
const char* const LEVEL_NAME[4] = {"OFF", "DIM", "MED", "FULL"};

constexpr float         TEMP_HYSTERESIS_C = 0.5f;
constexpr int           LDR_HYST          = 250;
constexpr unsigned long DHT_INTERVAL_MS   = 2000;
constexpr unsigned long LDR_INTERVAL_MS   = 250;
constexpr unsigned long FADE_STEP_MS      = 6;

DHT dht(PIN_DHT, DHT11);

int threshDim  = 2600;
int threshMed  = 1800;
int threshFull = 1000;

ClimateStatus state = {
    NAN, NAN, false,
    0, true, 33.0f,  // Fan ON >= 33.0 C, OFF <= 32.5 C
    0, LVL_OFF, 0, true,
    false
};

// Non-blocking fan startup kick & LED smooth fade trackers
bool          fanKickActive = false;
unsigned long fanKickEndMs  = 0;
uint8_t       fanTargetDuty = 0;

uint8_t       lightTargetPwm = 0;
unsigned long lastFadeMs     = 0;
unsigned long lastDhtMs      = 0;
unsigned long lastLdrMs      = 0;

void applyFanDuty(uint8_t targetDuty, const char* reason) {
    if (targetDuty == state.fanDuty && !fanKickActive) return;

    bool startingFromRest = (state.fanDuty == 0 && targetDuty > 0 && targetDuty < FAN_KICK_DUTY);
    state.fanDuty = targetDuty;
    fanTargetDuty = targetDuty;
    state.changed = true;

    if (startingFromRest) {
        ledcWrite(PWM_CH_FAN, FAN_KICK_DUTY);
        fanKickActive = true;
        fanKickEndMs  = millis() + FAN_KICK_MS;
    } else {
        fanKickActive = false;
        ledcWrite(PWM_CH_FAN, targetDuty);
    }

    int pct = map(targetDuty, 0, 255, 0, 100);
    Serial.printf("[F2:FAN] %s (%d%%, PWM %u/255) — %s\n",
                  targetDuty > 0 ? "ON" : "OFF", pct, targetDuty, reason);
}

void applyLightLevel(LightLevel lvl, const char* reason) {
    if (lvl == state.lightLevel) return;
    state.lightLevel = lvl;
    lightTargetPwm   = LEVEL_PWM[lvl];
    state.changed    = true;

    Serial.printf("[F2:LIGHT] %s (PWM %u/255) — %s\n",
                  LEVEL_NAME[lvl], lightTargetPwm, reason);
}

LightLevel computeLightLevel(int brightness) {
    LightLevel cur = state.lightLevel;
    if (cur == LVL_OFF) {
        if (brightness < threshFull) return LVL_FULL;
        if (brightness < threshMed)  return LVL_MED;
        if (brightness < threshDim)  return LVL_DIM;
        return LVL_OFF;
    }
    if (cur == LVL_DIM) {
        if (brightness < threshFull)           return LVL_FULL;
        if (brightness < threshMed)            return LVL_MED;
        if (brightness > threshDim + LDR_HYST) return LVL_OFF;
        return LVL_DIM;
    }
    if (cur == LVL_MED) {
        if (brightness < threshFull)           return LVL_FULL;
        if (brightness > threshDim + LDR_HYST) return LVL_OFF;
        if (brightness > threshMed + LDR_HYST) return LVL_DIM;
        return LVL_MED;
    }
    // LVL_FULL
    if (brightness > threshDim + LDR_HYST)  return LVL_OFF;
    if (brightness > threshMed + LDR_HYST)  return LVL_DIM;
    if (brightness > threshFull + LDR_HYST) return LVL_MED;
    return LVL_FULL;
}

}  // namespace

void climateInit() {
    ledcSetup(PWM_CH_FAN, PWM_FREQ, PWM_RES);
    ledcAttachPin(PIN_FAN, PWM_CH_FAN);
    ledcWrite(PWM_CH_FAN, 0);

    ledcSetup(PWM_CH_LIGHT, PWM_FREQ, PWM_RES);
    ledcAttachPin(PIN_LED_WHITE, PWM_CH_LIGHT);
    ledcWrite(PWM_CH_LIGHT, 0);

    dht.begin();

    Serial.printf("[F2:CLIMATE] Ready — Fan ON >= %.1f C (OFF <= %.1f C) | LDR FULL<%d MED<%d DIM<%d\n",
                  state.tempThresholdC, state.tempThresholdC - TEMP_HYSTERESIS_C,
                  threshFull, threshMed, threshDim);
}

void climateUpdate() {
    unsigned long now = millis();

    // 1. Finish non-blocking fan startup kick
    if (fanKickActive && (long)(now - fanKickEndMs) >= 0) {
        fanKickActive = false;
        ledcWrite(PWM_CH_FAN, fanTargetDuty);
    }

    // 2. Non-blocking smooth White LED PWM fade
    if (state.lightPwm != lightTargetPwm && (now - lastFadeMs >= FADE_STEP_MS)) {
        lastFadeMs = now;
        if (state.lightPwm < lightTargetPwm) {
            int nextPwm = static_cast<int>(state.lightPwm) + 5;
            state.lightPwm = (nextPwm > lightTargetPwm) ? lightTargetPwm : static_cast<uint8_t>(nextPwm);
        } else {
            int nextPwm = static_cast<int>(state.lightPwm) - 5;
            state.lightPwm = (nextPwm < lightTargetPwm) ? lightTargetPwm : static_cast<uint8_t>(nextPwm);
        }
        ledcWrite(PWM_CH_LIGHT, state.lightPwm);
    }

    // 3. LDR sampling (auto 4-level dimming)
    if (now - lastLdrMs >= LDR_INTERVAL_MS) {
        lastLdrMs = now;
        long sum = 0;
        for (int i = 0; i < 8; i++) sum += analogRead(PIN_LDR);
        state.ldrRaw = sum / 8;

        if (state.autoLight) {
            int brightness = INVERT_LDR ? (4095 - state.ldrRaw) : state.ldrRaw;
            LightLevel target = computeLightLevel(brightness);
            if (target != state.lightLevel) {
                applyLightLevel(target, "Auto LDR");
            }
        }
    }

    // 4. DHT11 sampling every 2 seconds (auto cooling fan)
    if (now - lastDhtMs >= DHT_INTERVAL_MS) {
        lastDhtMs = now;
        float hum   = dht.readHumidity();
        float tempC = dht.readTemperature();

        if (isnan(hum) || isnan(tempC)) {
            state.dhtOk = false;
            return;
        }

        state.dhtOk    = true;
        state.tempC    = tempC;
        state.humidity = hum;

        if (state.autoFan) {
            if (state.fanDuty == 0 && tempC >= state.tempThresholdC) {
                applyFanDuty(FAN_DUTY_TABLE[2], "Auto: Temp >= Threshold");
            } else if (state.fanDuty > 0 && tempC <= (state.tempThresholdC - TEMP_HYSTERESIS_C)) {
                applyFanDuty(0, "Auto: Cooled Down");
            }
        }
    }
}

void climateSetFanSpeed(uint8_t speed0to4) {
    uint8_t idx = (speed0to4 > 4) ? 4 : speed0to4;
    state.autoFan = false;
    applyFanDuty(FAN_DUTY_TABLE[idx], "Manual speed");
}

void climateSetFanOnOff(bool on) {
    state.autoFan = false;
    applyFanDuty(on ? FAN_DUTY_TABLE[2] : 0, on ? "Manual ON" : "Manual OFF");
}

void climateSetLightManual(LightLevel lvl) {
    state.autoLight = false;
    applyLightLevel(lvl, "Manual");
}

void climateSetAuto(bool fanAuto, bool lightAuto) {
    state.autoFan   = fanAuto;
    state.autoLight = lightAuto;
    state.changed   = true;
    Serial.printf("[F2:CLIMATE] Mode -> Fan:%s | Light:%s\n",
                  fanAuto ? "AUTO" : "MANUAL", lightAuto ? "AUTO" : "MANUAL");
}

void climateSetTempThreshold(float tempC) {
    state.tempThresholdC = constrain(tempC, 18.0f, 45.0f);
    state.changed        = true;
    Serial.printf("[F2:CLIMATE] Fan ON >= %.1f C | OFF <= %.1f C\n",
                  state.tempThresholdC, state.tempThresholdC - TEMP_HYSTERESIS_C);
}

void climateShiftLdrThresholds(int delta) {
    int newFull = constrain(threshFull + delta, 200, 3200);
    int actual  = newFull - threshFull;
    threshFull += actual;
    threshMed   = constrain(threshMed + actual, threshFull + 300, 3600);
    threshDim   = constrain(threshDim + actual, threshMed  + 300, 4000);
    Serial.printf("[F2:CLIMATE] LDR Thresholds -> FULL<%d | MED<%d | DIM<%d\n",
                  threshFull, threshMed, threshDim);
}

const char* climateLightLevelName(LightLevel lvl) {
    uint8_t idx = static_cast<uint8_t>(lvl);
    return LEVEL_NAME[(idx > 3) ? 3 : idx];
}

ClimateStatus climateGetStatus() {
    return state;
}

void climateClearChanged() {
    state.changed = false;
}
