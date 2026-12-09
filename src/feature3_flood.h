#pragma once

#include <Arduino.h>

// ============================================================================
// Feature 3: Flood Detector & Water Level Alert (Member 3)
// ============================================================================
enum WaterState : uint8_t {
    WATER_DRY     = 0,
    WATER_WARNING = 1,
    WATER_FLOOD   = 2
};

struct FloodStatus {
    int        raw;
    int        percent;
    int        thresholdPct;
    WaterState state;
    bool       muted;
    bool       manualAlarm;
    bool       alarmActive;
    bool       changed;
};

void        floodInit();
void        floodUpdate();
void        floodSetMuted(bool muted);
void        floodSetManualAlarm(bool active);
void        floodSetThresholdPercent(int pct);
void        floodShiftThresholds(int delta);
const char* floodStateName(WaterState st);
FloodStatus floodGetStatus();
void        floodClearChanged();
