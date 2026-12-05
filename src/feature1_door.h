#pragma once

#include <Arduino.h>

// ============================================================================
// Feature 1: Smart Door Lock & 4x4 Keypad (Member 1)
// ============================================================================
struct DoorStatus {
    bool    unlocked;
    String  lastSource;
    bool    alert;
    uint8_t failedAttempts;
    bool    changed;
};

void       doorInit();
void       doorUpdate();
void       doorSetUnlocked(bool unlocked, const char* source, bool playChime = true);
bool       doorSetPin(const String& newPin);
DoorStatus doorGetStatus();
void       doorClearChanged();
