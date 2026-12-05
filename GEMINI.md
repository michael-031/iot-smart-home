# Smart Weather & Flood-Ready Home — Zuitt Capstone Project Memory

> This file is automatically loaded by Antigravity on every new chat in this workspace.
> **Security rule:** Never paste Wi-Fi passwords or AWS private keys into this file — all secrets stay in `include/secrets.h` (which is gitignored).

---

## 1. Project & Group Overview
- **Student:** John Michael M. Inoc (Batch `BEC039`, CIT-U)
- **Base Approved Capstone:** Remote-Controlled Door Lock with Status Monitoring (see `BEC039-Inoc-JohnMichael.md`)
- **Group Requirement (3 Members):** Build a complete, unified hardware + companion app system with **3 distinct features (1 per member)** using only existing Zuitt capstone components (ESP32-S3, push buttons, SG90 servos, LEDs) + components from the **LAFVIN Super Starter Kit for UNO R3**.
- **Chosen Theme:** **Option 1 — Smart Weather & Flood-Ready Home**

### Member Feature Allocation
1. **Member 1 (John Michael — Active):** **Smart Door Lock & PIN Entry** *(Core Capstone)*
   - Hardware: ESP32-S3, SG90 Servo, Push Button (indoor override), Green & Red LEDs (+ 220Ω), 4×4 Membrane Keypad, Passive Buzzer.
   - Features: Unlock via 4-digit keypad PIN (`#` submit, `*` clear/lock), hardware-interrupt indoor button, or remote AWS IoT command (`lock`, `unlock`, `set_pin`). 3 wrong PINs trigger buzzer alarm + AWS security alert.
2. **Member 2 (Planned):** **Smart Room Climate & Auto-Lighting**
   - Hardware: ESP32-S3, DHT11 Temp/Humidity Sensor, 3V DC Motor + Fan Blade (via PN2222 transistor + 1N4007 flyback diode + 1kΩ resistor), Photoresistor (LDR + 10kΩ), White LEDs + Yellow LED (+ 220Ω), Push Button.
   - Features: Auto fan above temperature threshold, auto lighting when dark, Auto/Manual override from companion app.
3. **Member 3 (Planned):** **Flood Detector & Auto Window/Barrier**
   - Hardware: ESP32-S3, Water Level Detection Sensor, SG90 Servo *(or 28BYJ-48 Stepper + ULN2003)*, Active Buzzer, Blue & Red LEDs (+ 220Ω), Push Button.
   - Features: `DRY` / `WARNING` / `FLOOD` water monitoring; auto-closes barrier and triggers buzzer + AWS alert on `FLOOD`; remote open/close/mute in companion app.
4. **Companion App (Planned):** Unified responsive web dashboard (Node.js MQTT bridge to AWS IoT Core + live UI) controlling all 3 modules + shared Alert Feed + cross-module modes (Away Mode / Flood Emergency).

---

## 2. Available Hardware Inventory (Do Not Suggest Buying Extra Parts)
- **Existing Capstone Parts:** ESP32-S3 DevKitC-1 board(s), SG90 Servo Motor(s), Push Buttons, LEDs, 220Ω Resistors, Jumper Wires.
- **LAFVIN Super Starter Kit for UNO R3:**
  - Arduino UNO R3 + USB cable, Prototype Expansion Shield, 830-Point Breadboard, Breadboard Power Supply Module (`3.3V`/`5V`), 9V Battery Connector w/ DC barrel, 65 Jumper Wires, 10 F-M Dupont Wires, 100 Resistors
  - Actuators/Displays: SG90 Servo (1), 28BYJ-48 Stepper + ULN2003 Driver (1), 3V DC Motor + Fan Blade (1), 5V Relay (1), LCD1602 parallel (1), 4-Digit & 1-Digit 7-Segment Displays (1 each), Active Buzzer (1), Passive Buzzer (1), RGB LED (1), Red/Yellow/Blue/Green/White LEDs (5 each)
  - Sensors/Inputs: 4×4 Membrane Keypad (1), DHT11 Temp/Humidity (1), Water Level Detection Sensor (1), Ultrasonic HC-SR04 (1), Photoresistors/LDR (2), Sound Sensor (1), Joystick (1), IR Remote + IR Receiver (1), 10K Potentiometer (1), Small Buttons (5), Tilt Switch (1), Thermistor (1)
  - ICs/Discretes: L293D Motor Driver (1), 74HC595 Shift Register (1), PN2222 Transistors (2), 1N4007 Diodes (2)

---

## 3. Locked-In Pin Configuration (Member 1 — ESP32-S3)
Defined in `include/pins.h`:

| Component | ESP32-S3 GPIO | Stage | Notes |
|---|---|---|---|
| **SG90 Servo Signal** (Orange/Yellow) | `GPIO 12` | Stage 1 (Verified) | 0° = Locked, 90° = Unlocked |
| **Push Button** (4-pin, diagonal legs) | `GPIO 14` ↔ `GND` | Stage 1 (Verified) | `INPUT_PULLUP` + `FALLING` hardware interrupt + 200 ms debounce |
| **Green LED** (`+` via 220Ω) | `GPIO 9` | Stage 1 (Verified) | ON when Unlocked |
| **Red LED** (`+` via 220Ω) | `GPIO 11` | Stage 2 | ON when Locked; blinks on wrong PIN / alarm |
| **Passive Buzzer** (`+`) | `GPIO 10` | Stage 2 | Uses `setToneChannel(4)` so it doesn't clash with Servo LEDC ch 0 |
| **4×4 Keypad Rows R1–R4** (Pins 1–4) | `GPIO 4, 5, 6, 7` | Stage 2 | Hold keypad face-up, ribbon at bottom, count Pins 1 → 8 left-to-right |
| **4×4 Keypad Cols C1–C4** (Pins 5–8) | `GPIO 15, 16, 17, 18` | Stage 2 | Consecutive pins on left side of ESP32-S3 DevKitC-1 |

*(For Member 2 & Member 3 on ESP32-S3: put analog sensors like LDR and Water Level Sensor on **ADC1** pins `GPIO 1, 2, 4, 5, 6, 7, 8, 9, 10`, and avoid S3 strapping/USB/PSRAM pins `0, 3, 19, 20, 35, 36, 37, 43, 44, 45, 46, 48`.)*

---

## 4. AWS IoT Core & Credentials Reference
- **Where secrets live:** `include/secrets.h` *(gitignored — contains `WIFI_SSID`, `WIFI_PASSWORD`, `AWS_IOT_ENDPOINT`, `AWS_IOT_CLIENT_ID`, `AWS_CERT_CA`, `AWS_CERT_CRT`, `AWS_CERT_PRIVATE`)*.
- **Original certificate backup folder:** `C:\Users\inocm\Documents\Zuitt\individual-inoc-john\capstone\codebase\certificates\`
- **AWS Region:** `us-west-2` (Oregon)
- **Endpoint:** `a1vzvyrus3qan7-ats.iot.us-west-2.amazonaws.com`
- **Member 1 Thing / Client ID:** `BEC039-Capstone-Thing-Inoc` *(reused from approved Wokwi capstone; do not run Wokwi simultaneously)*
- **Active MQTT Topics (Member 1):**
  - Publish (ESP32 → AWS): `devices/BEC039-Capstone-Thing-Inoc/data`
  - Subscribe (AWS → ESP32): `devices/BEC039-Capstone-Thing-Inoc/commands`
  - Payloads:
    - Data: `{"status":"LOCKED"|"UNLOCKED","source":"button"|"keypad"|"aws"|"serial","alert":false|true}`
    - Commands: `{"command":"lock"}`, `{"command":"unlock"}`, `{"command":"set_pin","pin":"5678"}`
- **Planned Group Topics:** `smarthome/door/...`, `smarthome/climate/...`, `smarthome/flood/...` *(or per-Thing `devices/<ThingName>/data` & `/commands`)*.

---

## 5. PlatformIO Setup & Critical ESP32-S3 Gotchas (Do NOT Break These!)
1. **Environments in `platformio.ini`:**
   - `stage1_basic` (`src/stage1_basic.cpp`) — Stage 1 Door Lock + AWS IoT Core
   - `stage2_keypad` (`src/stage2_keypad.cpp`) — Stage 2 Door Lock + 4×4 Keypad + Red LED + Buzzer + AWS IoT Core
   - `uno_servo_test` (`src/uno_servo_test.cpp`) — Arduino UNO R3 standalone servo hardware tester (Pin 7)
2. **USB-C Serial Monitor (`COM3`):** Board is plugged into the ESP32-S3's **native `USB` (OTG) port**, so `platformio.ini` MUST keep:
   - `-DARDUINO_USB_MODE=1`
   - `-DARDUINO_USB_CDC_ON_BOOT=1`
3. **Pin `ESP32Servo` at exact version `3.0.5`:** `madhephaestus/ESP32Servo@3.0.5`. Do **NOT** upgrade to `3.2.x` (`3.2.1` has a broken ESP32-S3 MCPWM path that silences the servo).
4. **Servo + Passive Buzzer LEDC Conflict:** Always call `setToneChannel(4)` in `setup()` before using `tone()` on ESP32-S3 so `tone()` doesn't hijack LEDC channel 0 from `ESP32Servo`.
5. **Servo Power (CRITICAL):** This ESP32-S3 board's `5V` header pin has no usable output (open `IN-OUT` pad / diode). Once Wi-Fi is active, `3V3` droops and causes servo stutter or ESP32-S3 brownouts — **always power the SG90 from external `5V`** (LAFVIN Breadboard Power Supply Module at `5V` + 9V battery, or Arduino UNO `5V`) with **common `GND`** connected to ESP32-S3 `GND`.
6. **Wi-Fi & MQTT Transport:**
   - ESP32-S3 only supports **2.4 GHz Wi-Fi** (WPA2). Keep `WiFi.setTxPower(WIFI_POWER_11dBm)` to prevent USB power handshake drops.
   - Connect to AWS IoT Core on **port `443`** with **ALPN `x-amzn-mqtt-ca`** (bypasses mobile carrier/campus firewalls blocking port `8883`, works with the exact same X.509 certs).
   - Never use `net.setTimeout(5)` (it's 5 ms on ESP32!); use `net.setHandshakeTimeout(15)`.
   - Keep `startWiFi()` / `maintainNetwork()` non-blocking so button & keypad stay instant even when offline.

---

## 6. Current Progress Checklist
- [x] Stage 1 hardware verified (Servo on `GPIO 12`, interrupt Button on `GPIO 14`, Green LED on `GPIO 9`)
- [x] Stage 1 live AWS IoT Core MQTT verified (`devices/BEC039-Capstone-Thing-Inoc/data` & `/commands` over port `443` + ALPN)
- [x] **Unified Companion Web App** scaffolded in `companion-app/` (`node server.js` on port `3000`, reads AWS certs from `include/secrets.h`, connects over TLS port `443` + ALPN as `BEC039-Capstone-Thing-Inoc-WebApp`)
- [ ] Move SG90 servo Red wire permanently to external `5V` (Breadboard Power Supply Module + common `GND`) to eliminate `3V3` Wi-Fi brownouts
- [ ] Wire & test **Stage 2** (`env:stage2_keypad`: 4×4 Keypad + Red LED + Passive Buzzer + AWS IoT)
- [ ] Build **Member 2** (Climate & Auto-Lighting) and **Member 3** (Flood Detector & Auto-Barrier)
