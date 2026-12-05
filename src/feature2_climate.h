#pragma once

#include <Arduino.h>

// ============================================================================
// Feature 2: Smart Room Climate & 4-Level Auto-Lighting (Member 2)
// ============================================================================
enum LightLevel : uint8_t {
    LVL_OFF  = 0,
    LVL_DIM  = 1,
    LVL_MED  = 2,
    LVL_FULL = 3
};

struct ClimateStatus {
    float      tempC;
    float      humidity;
    bool       dhtOk;
    uint8_t    fanDuty;
    bool       autoFan;
    float      tempThresholdC;
    int        ldrRaw;
    LightLevel lightLevel;
    uint8_t    lightPwm;
    bool       autoLight;
    bool       changed;
};

void          climateInit();
void          climateUpdate();
void          climateSetFanSpeed(uint8_t speed0to4);
void          climateSetFanOnOff(bool on);
void          climateSetLightManual(LightLevel lvl);
void          climateSetAuto(bool fanAuto, bool lightAuto);
void          climateSetTempThreshold(float tempC);
void          climateShiftLdrThresholds(int delta);
const char*   climateLightLevelName(LightLevel lvl);
ClimateStatus climateGetStatus();
void          climateClearChanged();
