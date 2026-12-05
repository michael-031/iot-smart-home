#include <Arduino.h>
#include "pins.h"
#include "feature1_door.h"
#include "feature2_climate.h"
#include "feature3_flood.h"
#include "cloud_aws.h"

// ============================================================================
// Smart Weather & Flood-Ready Home ("Haven.") — Unified ESP32-S3 Firmware
// ============================================================================
// Each feature lives cleanly in its own module and runs concurrently:
//   - feature1_door.{h,cpp}    : Door Lock (Servo, Button, Green LED, Keypad)
//   - feature2_climate.{h,cpp} : Climate & 4-Level Auto-Light (DHT11, Fan, LDR, White LED)
//   - feature3_flood.{h,cpp}   : Flood Alert (Water Sensor, Blue/Red LEDs, Buzzer)
//   - cloud_aws.{h,cpp}        : Non-blocking Wi-Fi & AWS IoT Core MQTT (443 + ALPN)
// ============================================================================

constexpr unsigned long STATUS_LOG_INTERVAL_MS = 5000;
unsigned long lastStatusLogMs = 0;

void printUnifiedStatus() {
    DoorStatus    d = doorGetStatus();
    ClimateStatus c = climateGetStatus();
    FloodStatus   f = floodGetStatus();

    Serial.printf("[HOME] Door:%-8s | Temp:%4.1fC Hum:%2.0f%% Fan:%3d%% | LDR:%4d Light:%-4s | Water:%4d (%s%s) | WiFi:%s AWS:%s\n",
                  d.unlocked ? "UNLOCKED" : "LOCKED",
                  c.dhtOk ? c.tempC : 0.0f,
                  c.dhtOk ? c.humidity : 0.0f,
                  map(c.fanDuty, 0, 255, 0, 100),
                  c.ldrRaw,
                  climateLightLevelName(c.lightLevel),
                  f.raw,
                  floodStateName(f.state),
                  f.muted ? "/MUTED" : "",
                  cloudIsWifiConnected() ? "ON" : "OFF",
                  cloudIsAwsConnected() ? "ON" : "OFF");
}

void printSerialHelp() {
    Serial.println();
    Serial.println("==========================================================================");
    Serial.println("  Smart Weather & Flood-Ready Home — Unified Serial Commands (115200)");
    Serial.println("==========================================================================");
    Serial.println("  status        : Print live snapshot of all 3 features + WiFi/AWS");
    Serial.println("  lock / unlock : Control Feature 1 Door Lock");
    Serial.println("  fan 0..4      : Manual Feature 2 Fan speed (0=OFF, 2=65%, 4=100%)");
    Serial.println("  light 0..3    : Manual Feature 2 White LED (0=OFF,1=DIM,2=MED,3=FULL)");
    Serial.println("  temp <degC>   : Set auto-fan ON threshold (e.g. 'temp 33.0')");
    Serial.println("  auto          : Re-enable AUTO mode for Feature 2 Fan & Light");
    Serial.println("  mute / unmute : Mute or unmute Feature 3 Flood Buzzer alarm");
    Serial.println("  help          : Show this menu");
    Serial.println();
}

void handleSerialCommands() {
    if (!Serial.available()) return;

    String cmd = Serial.readStringUntil('\n');
    cmd.trim();
    if (cmd.length() == 0) return;

    String lower = cmd;
    lower.toLowerCase();

    if (lower == "status") {
        printUnifiedStatus();
    } else if (lower == "unlock") {
        doorSetUnlocked(true, "serial", true);
    } else if (lower == "lock") {
        doorSetUnlocked(false, "serial", true);
    } else if (lower.startsWith("fan ")) {
        climateSetFanSpeed(lower.substring(4).toInt());
    } else if (lower.startsWith("light ")) {
        int lvl = constrain(lower.substring(6).toInt(), 0, 3);
        climateSetLightManual(static_cast<LightLevel>(lvl));
    } else if (lower.startsWith("temp ")) {
        climateSetTempThreshold(lower.substring(5).toFloat());
    } else if (lower == "auto") {
        climateSetAuto(true, true);
    } else if (lower == "mute") {
        floodSetMuted(true);
    } else if (lower == "unmute") {
        floodSetMuted(false);
    } else {
        printSerialHelp();
    }
}

void setup() {
    Serial.begin(115200);
    delay(600);

    Serial.println("\n==========================================================================");
    Serial.println("  Smart Weather & Flood-Ready Home — Unified ESP32-S3-N16R8 Firmware");
    Serial.println("==========================================================================");

    // Shared hardware setup BEFORE feature modules initialize:
    // 1. Put Passive Buzzer on LEDC ch 4 so it never clashes with Servo (0), Fan (2), or LED (6)
    pinMode(PIN_BUZZER, OUTPUT);
    setToneChannel(PWM_CH_BUZZER);

    // 2. 12-bit ADC resolution for LDR (GPIO 1) & Water Sensor (GPIO 2)
    analogReadResolution(12);

    // Initialize all 3 features independently
    doorInit();
    climateInit();
    floodInit();

    // Start non-blocking Wi-Fi + AWS IoT Core in the background
    cloudInit();

    printSerialHelp();
}

void loop() {
    // Run all 3 features concurrently (non-blocking)
    doorUpdate();
    climateUpdate();
    floodUpdate();

    // Maintain Wi-Fi/AWS MQTT & publish state changes
    cloudUpdate();

    // Serial Monitor command & periodic status readout
    handleSerialCommands();
    if (millis() - lastStatusLogMs >= STATUS_LOG_INTERVAL_MS) {
        lastStatusLogMs = millis();
        printUnifiedStatus();
    }
}
