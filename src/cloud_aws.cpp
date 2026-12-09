#include "cloud_aws.h"
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include "secrets.h"
#include "feature1_door.h"
#include "feature2_climate.h"
#include "feature3_flood.h"

// ============================================================================
// AWS IoT Core Transport (Port 443 + ALPN x-amzn-mqtt-ca)
// ============================================================================
// Uses the authorized Thing topics from secrets.h:
//   Publish   : devices/<AWS_IOT_CLIENT_ID>/data
//   Subscribe : devices/<AWS_IOT_CLIENT_ID>/commands
// ============================================================================

#define AWS_IOT_PUBLISH_TOPIC   "devices/" AWS_IOT_CLIENT_ID "/data"
#define AWS_IOT_SUBSCRIBE_TOPIC "devices/" AWS_IOT_CLIENT_ID "/commands"

namespace {

WiFiClientSecure net;
PubSubClient     client(net);

static const char* AWS_ALPN_PROTOCOLS[] = {"x-amzn-mqtt-ca", nullptr};
static const char* LWT_OFFLINE_PAYLOAD  = "{\"online\":false}";

constexpr unsigned long AWS_RETRY_INTERVAL_MS = 10000;
constexpr unsigned long TELEMETRY_INTERVAL_MS = 15000;

bool          wifiWasConnected = false;
unsigned long lastWifiLogMs    = 0;
unsigned long lastAwsAttemptMs = 0;
unsigned long lastTelemetryMs  = 0;

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
    Serial.printf("[AWS] Incoming on [%s]: ", topic);
    for (unsigned int i = 0; i < length; i++) Serial.print((char)payload[i]);
    Serial.println();

    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, payload, length);
    if (err) {
        Serial.printf("[AWS] JSON parse failed: %s\n", err.c_str());
        return;
    }

    if (!doc["command"].is<const char*>()) return;

    String cmd = doc["command"].as<const char*>();
    cmd.trim();
    cmd.toLowerCase();

    // --- Feature 1: Door Lock Commands ---
    if (cmd == "unlock") {
        doorSetUnlocked(true, "aws", true);
    } else if (cmd == "lock") {
        doorSetUnlocked(false, "aws", true);
    } else if (cmd == "set_pin" && doc["pin"].is<const char*>()) {
        doorSetPin(doc["pin"].as<const char*>());

    // --- Feature 2: Climate & Lighting Commands ---
    } else if (cmd == "fan") {
        if (doc["speed"].is<int>()) {
            climateSetFanSpeed(doc["speed"].as<int>());
        } else if (doc["value"].is<bool>()) {
            climateSetFanOnOff(doc["value"].as<bool>());
        }
    } else if (cmd == "light") {
        if (doc["level"].is<int>()) {
            int lvl = constrain(doc["level"].as<int>(), 0, 3);
            climateSetLightManual(static_cast<LightLevel>(lvl));
        } else if (doc["value"].is<bool>()) {
            climateSetLightManual(doc["value"].as<bool>() ? LVL_FULL : LVL_OFF);
        }
    } else if (cmd == "climate_auto") {
        climateSetAuto(true, true);
    } else if (cmd == "set_temp" && doc["value"].is<float>()) {
        climateSetTempThreshold(doc["value"].as<float>());

    // --- Feature 3: Flood Alarm Commands ---
    } else if (cmd == "mute") {
        floodSetMuted(true);
    } else if (cmd == "unmute") {
        floodSetMuted(false);
    } else if (cmd == "flood_alarm" && doc["value"].is<bool>()) {
        floodSetManualAlarm(doc["value"].as<bool>());
    } else if (cmd == "set_flood_threshold" && doc["value"].is<int>()) {
        floodSetThresholdPercent(doc["value"].as<int>());
    }
}

void startWiFi() {
    WiFi.mode(WIFI_STA);
    WiFi.disconnect(true, true);
    delay(100);
    WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
        Serial.printf("[WiFi] Disconnected (reason=%d)\n", info.wifi_sta_disconnected.reason);
    }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);

    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    WiFi.setTxPower(WIFI_POWER_11dBm);  // Prevents USB power handshake drops on ESP32-S3
    Serial.printf("[WiFi] Connecting in background to \"%s\"...\n", WIFI_SSID);
}

}  // namespace

void cloudInit() {
    net.setCACert(AWS_CERT_CA);
    net.setCertificate(AWS_CERT_CRT);
    net.setPrivateKey(AWS_CERT_PRIVATE);
    net.setAlpnProtocols(AWS_ALPN_PROTOCOLS);
    net.setHandshakeTimeout(15);

    client.setServer(AWS_IOT_ENDPOINT, 443);
    client.setBufferSize(768);
    client.setKeepAlive(15);
    client.setCallback(onMqttMessage);

    startWiFi();
}

void cloudPublishState(const char* source, bool isHeartbeat) {
    if (!client.connected()) return;

    DoorStatus    d = doorGetStatus();
    ClimateStatus c = climateGetStatus();
    FloodStatus   f = floodGetStatus();

    JsonDocument doc;
    // Top-level Door fields (100% compatible with existing companion-app/server.js)
    doc["online"] = true;
    doc["status"] = d.unlocked ? "UNLOCKED" : "LOCKED";
    doc["source"] = source;
    doc["alert"]  = d.alert;
    if (isHeartbeat) doc["heartbeat"] = true;
    if (d.failedAttempts > 0) doc["failedAttempts"] = d.failedAttempts;

    // Feature 2: Climate & 4-Level Lighting telemetry
    JsonObject climate = doc["climate"].to<JsonObject>();
    if (c.dhtOk) {
        climate["temp"]     = round(c.tempC * 10.0f) / 10.0f;
        climate["humidity"] = round(c.humidity);
    }
    climate["dhtOk"]         = c.dhtOk;
    climate["fan"]           = (c.fanDuty > 0);
    climate["fanPct"]        = map(c.fanDuty, 0, 255, 0, 100);
    climate["lightRaw"]      = c.ldrRaw;
    climate["lightLevel"]    = climateLightLevelName(c.lightLevel);
    climate["lights"]        = (c.lightLevel != LVL_OFF);
    climate["mode"]          = (c.autoFan && c.autoLight) ? "AUTO" : "MANUAL";
    climate["tempThreshold"] = c.tempThresholdC;

    // Feature 3: Flood / Water Level telemetry
    JsonObject flood = doc["flood"].to<JsonObject>();
    flood["waterRaw"]     = f.raw;
    flood["percent"]      = f.percent;
    flood["thresholdPct"] = f.thresholdPct;
    flood["level"]        = floodStateName(f.state);
    flood["alarm"]        = f.alarmActive;
    flood["manualAlarm"]  = f.manualAlarm;
    flood["muted"]        = f.muted;

    char jsonBuffer[640];
    serializeJson(doc, jsonBuffer, sizeof(jsonBuffer));

    if (!isHeartbeat) {
        Serial.printf("[AWS] Publish [%s]: %s\n", AWS_IOT_PUBLISH_TOPIC, jsonBuffer);
    }
    if (!client.publish(AWS_IOT_PUBLISH_TOPIC, jsonBuffer)) {
        Serial.printf("[AWS] Publish FAILED (rc=%d)\n", client.state());
    }
}

void cloudUpdate() {
    bool wifiNow = (WiFi.status() == WL_CONNECTED);

    if (!wifiNow) {
        if (wifiWasConnected) {
            Serial.println("[WiFi] Lost connection — auto-reconnecting in background...");
            wifiWasConnected = false;
        }
        if (millis() - lastWifiLogMs >= 10000) {
            lastWifiLogMs = millis();
            Serial.printf("[WiFi] Still connecting... (status=%d)\n", WiFi.status());
        }
        return;
    }

    if (!wifiWasConnected) {
        wifiWasConnected = true;
        Serial.printf("[WiFi] Connected! IP: %s | RSSI: %d dBm\n",
                      WiFi.localIP().toString().c_str(), WiFi.RSSI());
        lastAwsAttemptMs = 0;
    }

    if (client.connected()) {
        client.loop();

        // Publish immediately whenever any feature's state changes
        DoorStatus    d = doorGetStatus();
        ClimateStatus c = climateGetStatus();
        FloodStatus   f = floodGetStatus();

        if (d.changed) {
            doorClearChanged();
            cloudPublishState(d.lastSource.c_str(), false);
            lastTelemetryMs = millis();
        } else if (c.changed) {
            climateClearChanged();
            cloudPublishState("climate", false);
            lastTelemetryMs = millis();
        } else if (f.changed) {
            floodClearChanged();
            cloudPublishState("flood", false);
            lastTelemetryMs = millis();
        } else if (millis() - lastTelemetryMs >= TELEMETRY_INTERVAL_MS) {
            lastTelemetryMs = millis();
            cloudPublishState("heartbeat", true);
        }
        return;
    }

    // Non-blocking reconnect attempt every 10s
    unsigned long now = millis();
    if (lastAwsAttemptMs == 0 || (now - lastAwsAttemptMs >= AWS_RETRY_INTERVAL_MS)) {
        IPAddress awsIp;
        if (!WiFi.hostByName(AWS_IOT_ENDPOINT, awsIp)) {
            Serial.println("[AWS] DNS lookup failed — check Wi-Fi internet.");
            lastAwsAttemptMs = now;
            return;
        }

        WiFiClient tcpCheck;
        bool tcpOk = tcpCheck.connect(awsIp, 443, 3000);
        tcpCheck.stop();
        if (!tcpOk) {
            Serial.printf("[AWS] TCP %s:443 unreachable. Retrying in 10s.\n",
                          awsIp.toString().c_str());
            lastAwsAttemptMs = now;
            return;
        }

        Serial.printf("[AWS] Connecting to %s:443 as %s...\n",
                      AWS_IOT_ENDPOINT, AWS_IOT_CLIENT_ID);

        if (client.connect(AWS_IOT_CLIENT_ID, nullptr, nullptr,
                           AWS_IOT_PUBLISH_TOPIC, 0, false, LWT_OFFLINE_PAYLOAD)) {
            Serial.println("[AWS] Connected to AWS IoT Core!");
            if (client.subscribe(AWS_IOT_SUBSCRIBE_TOPIC)) {
                Serial.printf("[AWS] Subscribed to [%s]\n", AWS_IOT_SUBSCRIBE_TOPIC);
            }
            lastTelemetryMs = millis();
            cloudPublishState("boot", true);
        } else {
            char errBuf[128] = {0};
            int tlsErr = net.lastError(errBuf, sizeof(errBuf));
            Serial.printf("[AWS] TLS/MQTT failed (rc=%d, tls=%d: %s). Retrying in 10s.\n",
                          client.state(), tlsErr, errBuf);
        }
        lastAwsAttemptMs = now;
    }
}

bool cloudIsWifiConnected() {
    return WiFi.status() == WL_CONNECTED;
}

bool cloudIsAwsConnected() {
    return client.connected();
}
