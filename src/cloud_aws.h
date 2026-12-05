#pragma once

#include <Arduino.h>

// ============================================================================
// Unified Non-Blocking Wi-Fi & AWS IoT Core MQTT Bridge (Port 443 + ALPN)
// ============================================================================
void cloudInit();
void cloudUpdate();
void cloudPublishState(const char* source, bool isHeartbeat = false);
bool cloudIsWifiConnected();
bool cloudIsAwsConnected();
