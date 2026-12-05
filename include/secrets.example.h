#pragma once

// ============================================================================
// Template for include/secrets.h (DO NOT commit your real include/secrets.h!)
// Copy this file to include/secrets.h and fill in your Wi-Fi & AWS IoT details.
// ============================================================================

const char WIFI_SSID[]        = "YOUR_2.4GHZ_WIFI_SSID";
const char WIFI_PASSWORD[]    = "YOUR_WIFI_PASSWORD";

const char AWS_IOT_ENDPOINT[] = "YOUR-ENDPOINT-ats.iot.us-west-2.amazonaws.com";
#define    AWS_IOT_CLIENT_ID    "YOUR-AWS-THING-NAME"

// Amazon Root CA 1
static const char AWS_CERT_CA[] PROGMEM = R"EOF(
-----BEGIN CERTIFICATE-----
PASTE_AMAZON_ROOT_CA_1_HERE
-----END CERTIFICATE-----
)EOF";

// Device Certificate (.pem.crt)
static const char AWS_CERT_CRT[] PROGMEM = R"KEY(
-----BEGIN CERTIFICATE-----
PASTE_DEVICE_CERTIFICATE_HERE
-----END CERTIFICATE-----
)KEY";

// Device Private Key (.pem.key)
static const char AWS_CERT_PRIVATE[] PROGMEM = R"KEY(
-----BEGIN RSA PRIVATE KEY-----
PASTE_DEVICE_PRIVATE_KEY_HERE
-----END RSA PRIVATE KEY-----
)KEY";
