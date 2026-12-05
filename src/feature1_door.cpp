#include "feature1_door.h"
#include <ESP32Servo.h>
#include <Keypad.h>
#include <Preferences.h>
#include "pins.h"

// ============================================================================
// Feature 1 Implementation: Smart Door Lock + 4x4 Keypad + Servo + Button
// ============================================================================
// Controls:
// - Keypad : Type PIN (default "123") — auto-submits on the last digit (no '#' needed!).
//            Press 'D' to delete/clear all typed digits.
//            Press 'C' or '*' while unlocked to lock the door.
// - Button : Indoor manual toggle (45 ms noise-proof filter).
// - AWS    : Remote lock / unlock / set_pin (saved permanently to flash!).
// ============================================================================

namespace {

// Set to true if your keypad ribbon is plugged in flipped (Pin 1 on GPIO 18)
constexpr bool KEYPAD_REVERSED = false;

constexpr uint8_t MAX_FAILED_ATTEMPTS = 3;
constexpr unsigned long BUTTON_HOLD_MS     = 45;   // Must stay solidly LOW >= 45 ms (rejects EMI noise!)
constexpr unsigned long BUTTON_COOLDOWN_MS = 350;  // Wait 350 ms after release before next press

char keymap[KEYPAD_ROWS][KEYPAD_COLS] = {
    {'1', '2', '3', 'A'},
    {'4', '5', '6', 'B'},
    {'7', '8', '9', 'C'},
    {'*', '0', '#', 'D'}
};

byte rowPins[KEYPAD_ROWS] = {
    KEYPAD_REVERSED ? KEYPAD_COL_PINS[3] : KEYPAD_ROW_PINS[0],
    KEYPAD_REVERSED ? KEYPAD_COL_PINS[2] : KEYPAD_ROW_PINS[1],
    KEYPAD_REVERSED ? KEYPAD_COL_PINS[1] : KEYPAD_ROW_PINS[2],
    KEYPAD_REVERSED ? KEYPAD_COL_PINS[0] : KEYPAD_ROW_PINS[3]
};

byte colPins[KEYPAD_COLS] = {
    KEYPAD_REVERSED ? KEYPAD_ROW_PINS[3] : KEYPAD_COL_PINS[0],
    KEYPAD_REVERSED ? KEYPAD_ROW_PINS[2] : KEYPAD_COL_PINS[1],
    KEYPAD_REVERSED ? KEYPAD_ROW_PINS[1] : KEYPAD_COL_PINS[2],
    KEYPAD_REVERSED ? KEYPAD_ROW_PINS[0] : KEYPAD_COL_PINS[3]
};

Keypad      keypad(makeKeymap(keymap), rowPins, colPins, KEYPAD_ROWS, KEYPAD_COLS);
Servo       doorServo;
Preferences doorPrefs;

String     doorPin    = "123";
String     enteredPin = "";
DoorStatus state      = {false, "boot", false, 0, false};

// Glitch-proof button state (ISR latches potential press, main loop verifies 45 ms solid LOW)
portMUX_TYPE  buttonMux       = portMUX_INITIALIZER_UNLOCKED;
volatile bool buttonEdgeSeen  = false;
bool          buttonPressed   = false;
unsigned long buttonLowStart  = 0;
unsigned long lastButtonActMs = 0;

// Green LED state is the single source of truth for the Servo (ON -> 90 deg, OFF -> 0 deg)
bool   greenLedOn         = false;
int8_t lastServoSyncedLed = -1;

void IRAM_ATTR onButtonISR() {
    portENTER_CRITICAL_ISR(&buttonMux);
    buttonEdgeSeen = true;
    portEXIT_CRITICAL_ISR(&buttonMux);
}

void beep(unsigned int freqHz, unsigned long durationMs) {
    tone(PIN_BUZZER, freqHz, durationMs);
    delay(durationMs + 15);
    noTone(PIN_BUZZER);
}

void playUnlockChime() {
    beep(1046, 70);  // C6
    beep(1318, 70);  // E6
    beep(1568, 100); // G6
}

void playLockChime() {
    beep(1046, 70);  // C6
    beep(784, 100);  // G5
}

void playWrongPinSound(bool triggerAlarm) {
    if (triggerAlarm) {
        // 3rd failed attempt: urgent 6-beep security alarm pattern
        for (int i = 0; i < 6; i++) {
            beep((i % 2 == 0) ? 620 : 380, 110);
            delay(45);
        }
    } else {
        // Wrong password: distinct 3-beep descending error pattern (buzz-buzz-buzz)
        beep(520, 120);
        delay(45);
        beep(420, 120);
        delay(45);
        beep(320, 180);
    }
}

void syncServoToGreenLed(bool force = false) {
    int8_t ledState = greenLedOn ? 1 : 0;
    if (!force && ledState == lastServoSyncedLed) return;

    if (!doorServo.attached()) {
        doorServo.setPeriodHertz(50);
        doorServo.attach(PIN_SERVO, 500, 2400);
    }

    int angle = (ledState == 1) ? SERVO_UNLOCKED_ANGLE : SERVO_LOCKED_ANGLE;
    doorServo.write(angle);
    lastServoSyncedLed = ledState;

    Serial.printf("[F1:SERVO] Synced to Green LED (%s) -> %d deg\n",
                  ledState == 1 ? "ON" : "OFF", angle);
}

void handleButton() {
    unsigned long now = millis();
    bool isLow = (digitalRead(PIN_BUTTON) == LOW);

    // Clear ISR latch (ISR wakes/flags edge; sustained LOW check rejects EMI spikes)
    portENTER_CRITICAL(&buttonMux);
    buttonEdgeSeen = false;
    portEXIT_CRITICAL(&buttonMux);

    if (isLow) {
        if (buttonLowStart == 0) {
            buttonLowStart = now;
        }
        // Only trigger once button has been held solidly LOW >= 45 ms and cooldown passed
        if (!buttonPressed &&
            (now - buttonLowStart >= BUTTON_HOLD_MS) &&
            (now - lastButtonActMs >= BUTTON_COOLDOWN_MS)) {
            buttonPressed   = true;
            lastButtonActMs = now;
            enteredPin      = "";
            doorSetUnlocked(!state.unlocked, "button", true);
        }
    } else {
        // Released cleanly
        buttonLowStart = 0;
        buttonPressed  = false;
    }
}

void handleKeypad() {
    char key = keypad.getKey();
    if (!key) return;

    // 1 crisp click-beep per keypress
    tone(PIN_BUZZER, 2200, 35);
    Serial.printf("[F1:DOOR] Key pressed: '%c'\n", key);

    // 'D' deletes/clears all already typed numbers
    if (key == 'D') {
        enteredPin = "";
        Serial.println("[F1:DOOR] Deleted all typed numbers ('D').");
        return;
    }

    // 'C' or '*' locks the door when unlocked (or clears typed digits)
    if (key == 'C' || key == '*') {
        if (enteredPin.length() > 0) {
            enteredPin = "";
            Serial.printf("[F1:DOOR] Cleared typed numbers ('%c').\n", key);
        } else if (state.unlocked) {
            doorSetUnlocked(false, "keypad", true);
        }
        return;
    }

    // Auto-submit as soon as the user enters doorPin.length() digits (no '#' needed!)
    if (key >= '0' && key <= '9') {
        enteredPin += key;
        Serial.printf("[F1:DOOR] PIN buffer (%u/%u): %s\n",
                      (unsigned)enteredPin.length(), (unsigned)doorPin.length(), enteredPin.c_str());

        if (enteredPin.length() >= doorPin.length()) {
            if (enteredPin == doorPin) {
                state.failedAttempts = 0;
                state.alert          = false;
                enteredPin           = "";
                doorSetUnlocked(true, "keypad", true);
            } else {
                state.failedAttempts++;
                enteredPin = "";
                bool alarm = (state.failedAttempts >= MAX_FAILED_ATTEMPTS);
                state.lastSource = "keypad";
                state.alert      = alarm;
                state.changed    = true;

                Serial.printf("[F1:DOOR] WRONG PIN (attempt %u/%u)%s\n",
                              state.failedAttempts, MAX_FAILED_ATTEMPTS,
                              alarm ? " — SECURITY ALARM!" : "");
                playWrongPinSound(alarm);
                if (alarm) {
                    state.failedAttempts = 0;
                }
            }
        }
    }
}

}  // namespace

void doorInit() {
    pinMode(PIN_BUTTON, INPUT_PULLUP);
    pinMode(PIN_LED_GREEN, OUTPUT);
    digitalWrite(PIN_LED_GREEN, LOW);

    // Load saved PIN from ESP32-S3 flash (defaults to 3-digit "123")
    doorPrefs.begin("smarthome", false);
    String savedPin = doorPrefs.getString("pin_v2", "123");
    if (savedPin.length() >= 3 && savedPin.length() <= 8) {
        doorPin = savedPin;
    }

    // Attach SG90 Servo on dedicated timer 0 / channel 0 (ESP32Servo@3.0.5)
    ESP32PWM::allocateTimer(0);
    doorServo.setPeriodHertz(50);
    int ch = doorServo.attach(PIN_SERVO, 500, 2400);
    Serial.printf("[F1:DOOR] Servo attached: %s (GPIO %u, ch %d)\n",
                  doorServo.attached() ? "YES" : "NO", PIN_SERVO, ch);

    doorSetUnlocked(false, "boot", false);
    state.changed = false;

    attachInterrupt(digitalPinToInterrupt(PIN_BUTTON), onButtonISR, FALLING);
    Serial.printf("[F1:DOOR] Ready — Active PIN: %s (auto-submits, 'D' delete, 'C'/'*' lock)\n",
                  doorPin.c_str());
}

void doorUpdate() {
    handleButton();
    handleKeypad();
    syncServoToGreenLed(false);
}

void doorSetUnlocked(bool unlocked, const char* source, bool playChime) {
    state.unlocked   = unlocked;
    state.lastSource = source;
    state.alert      = false;
    state.changed    = true;

    // Green LED is the single source of truth — Servo follows Green LED directly
    greenLedOn = state.unlocked;
    digitalWrite(PIN_LED_GREEN, greenLedOn ? HIGH : LOW);
    syncServoToGreenLed(true);

    if (playChime) {
        if (state.unlocked) {
            playUnlockChime();
        } else {
            playLockChime();
        }
    }

    Serial.printf("[F1:DOOR] %s (source=%s | green=%s | servo=%d deg)\n",
                  state.unlocked ? "UNLOCKED" : "LOCKED",
                  source,
                  state.unlocked ? "ON" : "OFF",
                  state.unlocked ? SERVO_UNLOCKED_ANGLE : SERVO_LOCKED_ANGLE);
}

bool doorSetPin(const String& newPin) {
    String cleaned = newPin;
    cleaned.trim();
    if (cleaned.length() < 3 || cleaned.length() > 8) {
        Serial.println("[F1:DOOR] Ignored invalid PIN (must be 3-8 digits).");
        return false;
    }
    for (size_t i = 0; i < cleaned.length(); i++) {
        if (cleaned[i] < '0' || cleaned[i] > '9') {
            Serial.println("[F1:DOOR] Ignored non-numeric PIN.");
            return false;
        }
    }
    doorPin = cleaned;
    enteredPin = "";
    doorPrefs.putString("pin_v2", doorPin);
    beep(1568, 90);
    Serial.printf("[F1:DOOR] Keypad PIN updated & saved to flash (%u digits).\n",
                  (unsigned)doorPin.length());
    return true;
}

DoorStatus doorGetStatus() {
    return state;
}

void doorClearChanged() {
    state.changed = false;
}
