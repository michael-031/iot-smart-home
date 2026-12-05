#pragma once

#include <Arduino.h>

// ============================================================================
// Unified Smart Home Pin & PWM Map — Single ESP32-S3-N16R8 (HS-02 Perfboard)
// ============================================================================
// Avoids strapping/USB/PSRAM pins: 0, 3, 19, 20, 35, 36, 37, 43, 44, 45, 46, 48
//
// Reserved LEDC PWM Channels (zero timer/channel conflicts):
//   ch 0 : SG90 Door Servo       (GPIO 12, ESP32Servo@3.0.5)
//   ch 2 : 3V DC Cooling Fan     (GPIO 21, 5 kHz 8-bit)
//   ch 4 : Shared Passive Buzzer (GPIO 10, setToneChannel(4))
//   ch 6 : White Room LED Dimmer (GPIO 41, 5 kHz 8-bit)
// ============================================================================

// --- Feature 1: Smart Door Lock & 4x4 Keypad (Member 1) ---
constexpr uint8_t PIN_SERVO     = 12;  // SG90 Servo signal (Red -> EXT 5V, Brown -> GND)
constexpr uint8_t PIN_BUTTON    = 14;  // Indoor push button (to GND, INPUT_PULLUP + ISR)
constexpr uint8_t PIN_LED_GREEN = 9;   // Green LED (+ via 220 ohm) — ON when Unlocked
constexpr uint8_t PIN_BUZZER    = 10;  // Shared Passive Buzzer (+) — LEDC ch 4

constexpr byte KEYPAD_ROWS = 4;
constexpr byte KEYPAD_COLS = 4;
constexpr byte KEYPAD_ROW_PINS[KEYPAD_ROWS] = {4, 5, 6, 7};       // Keypad Pins 1..4 (R1..R4)
constexpr byte KEYPAD_COL_PINS[KEYPAD_COLS] = {15, 16, 17, 18};   // Keypad Pins 5..8 (C1..C4)

constexpr int SERVO_LOCKED_ANGLE   = 0;
constexpr int SERVO_UNLOCKED_ANGLE = 90;

// --- Feature 2: Smart Room Climate & 4-Level Auto-Lighting (Member 2) ---
constexpr uint8_t PIN_DHT       = 42;  // 3-Pin DHT11 DATA (VCC -> 3V3, GND -> GND)
constexpr uint8_t PIN_FAN       = 21;  // 220 ohm -> PN2222A Base -> 3V DC Fan (EXT 5V)
constexpr uint8_t PIN_LDR       = 1;   // LDR + 10k ohm voltage divider midpoint (ADC1)
constexpr uint8_t PIN_LED_WHITE = 41;  // White Room LED (+ via 220 ohm) — LEDC ch 6

// --- Feature 3: Flood Detector & Water Level Alert (Member 3) ---
constexpr uint8_t PIN_WATER     = 2;   // Water Level Sensor 'S' (VCC -> 3V3, ADC1)
constexpr uint8_t PIN_LED_BLUE  = 39;  // Blue Warning LED (+ via 220 ohm)
constexpr uint8_t PIN_LED_RED   = 38;  // Red Flood Alert LED (+ via 220 ohm)

// --- Shared LEDC PWM Channel Assignments ---
constexpr uint8_t PWM_CH_FAN    = 2;
constexpr uint8_t PWM_CH_BUZZER = 4;
constexpr uint8_t PWM_CH_LIGHT  = 6;
