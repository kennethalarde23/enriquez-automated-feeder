#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h> // ArduinoJson v7
#include <ESP32Servo.h>
#include "HX711.h"
#include <math.h>

// ENRIQUEZ PIGGERY FARM - HOG 1 ONLY
// Website -> Node.js -> ESP32 -> relay / servos / HX711 / PIR
// Verify backend payload fields before unattended use.

// Fill these from your own local configuration. Do not publish credentials.
const char* WIFI_SSID = "kenneth";
const char* WIFI_PASSWORD = "kenneth01";
const char* SERVER = "http://10.103.172.162:3000";
const char* DEVICE_TOKEN = "e5d402b5962a6f2e8695725d19db01afc4cb0be9c6e061b279ba28be4c3e94ba";
const char* DEVICE_ID = "hog-controller-01";

// SAFETY INTERLOCK: keep false until relay/servos and HX711 pass isolated tests.
// Set true only after confirming wiring, relay OFF polarity, and scale calibration.
constexpr bool HARDWARE_VERIFIED = true;


constexpr int SERVO1_PIN = 18;
constexpr int SERVO2_PIN = 19;
constexpr int RELAY_PIN = 16;
constexpr int HX_DT_PIN = 32;
constexpr int HX_SCK_PIN = 33;
constexpr int PIR_PIN = 13;

// Verify relay module polarity and safe OFF behavior at boot.
constexpr int RELAY_ON = LOW;
constexpr int RELAY_OFF = HIGH;

// TEST these pulse widths without the gate mechanism attached.
constexpr int SERVO1_CLOSED_US = 1500;
constexpr int SERVO1_OPEN_US = 1900;
constexpr int SERVO2_CLOSED_US = 1500;
constexpr int SERVO2_OPEN_US = 1900;

// Paste your REAL factor from the 1 kg calibration procedure.
// This factor is in HX711 counts per kilogram and may be NEGATIVE.
// Zero prevents any automatic feeding.
float SCALE_FACTOR = -169500.0f;// REQUIRED: enter YOUR measured counts/kg (may be negative)

constexpr unsigned long RELAY_LEAD_MS = 1000;
constexpr unsigned long RELEASE_MS = 60000;
constexpr unsigned long DISPENSE_TIMEOUT_MS = 120000;
constexpr unsigned long POLL_MS = 3000;
constexpr unsigned long HEARTBEAT_MS = 10000;
constexpr unsigned long PROGRESS_MS = 5000;
constexpr unsigned long PIR_WARMUP_MS = 120000;
constexpr unsigned long RESULT_RETRY_MS = 5000;
constexpr unsigned long WIFI_RETRY_MS = 15000;
constexpr float MIN_TARGET_KG = 0.100f;
constexpr float MAX_TARGET_KG = 4.000f;
constexpr float MAX_VALID_KG = 5.500f;
constexpr float MAX_SAMPLE_JUMP_KG = 0.350f; // reject implausible jumps between validated samples
constexpr unsigned long HX_READY_TIMEOUT_MS = 900;
constexpr int HX_TARE_SAMPLES = 8;
constexpr int HX_WEIGHT_SAMPLES = 5;
constexpr float HX_MAX_SPREAD_KG = 0.100f; // max spread among five samples
constexpr unsigned long HX_SAMPLE_TIMEOUT_MS = 900;

Servo servo1, servo2;
HX711 scale;
enum Phase { IDLE, RELAY_LEAD, DISPENSING, RELEASING, REPORTING };
Phase phase = IDLE;

String commandId;
String lastFinishedId; // suppress replay of last finished command in this boot
String completionNote;
bool completionSuccess = false;
bool motionSeen = false;
bool pirValid = false;
bool eventAcknowledged = false;
bool measuredValid = false;
bool dispensingEverStarted = false;
float targetKg = 0.0f;
float measuredKg = 0.0f;
unsigned long bootMs = 0, feedStartedMs = 0, phaseStartedMs = 0;
unsigned long lastPollMs = 0, lastHeartbeatMs = 0, lastProgressMs = 0;
unsigned long lastResultAttemptMs = 0, lastWifiRetryMs = 0;

void allOff() {
  digitalWrite(RELAY_PIN, RELAY_OFF);
  servo1.writeMicroseconds(SERVO1_CLOSED_US);
  servo2.writeMicroseconds(SERVO2_CLOSED_US);
}

bool requestJson(const String& path, const String* payload, String& response) {
  if (WiFi.status() != WL_CONNECTED) return false;
  HTTPClient http;
  http.begin(String(SERVER) + path);
  http.setConnectTimeout(2500);
  http.setTimeout(3500);
  http.addHeader("x-device-token", DEVICE_TOKEN);
  int status;
  if (payload) {
    http.addHeader("Content-Type", "application/json");
    status = http.POST(*payload);
  } else {
    status = http.GET();
  }
  response = status > 0 ? http.getString() : "";
  Serial.printf("[HTTP] %s %s -> %d\n", payload ? "POST" : "GET", path.c_str(), status);
  http.end();
  return status >= 200 && status < 300;
}

bool postDoc(const char* path, JsonDocument& doc) {
  String body, response;
  serializeJson(doc, body);
  return requestJson(path, &body, response);
}

void heartbeat() {
  if (WiFi.status() != WL_CONNECTED) return;
  JsonDocument doc;
  doc["deviceId"] = DEVICE_ID;
  doc["events"].to<JsonArray>();
  JsonObject s = doc["status"].to<JsonObject>();
  s["firmwareVersion"] = "hog1-integrated-2.0";
  s["rssi"] = WiFi.RSSI();
  s["pendingEvents"] = phase == REPORTING ? 1 : 0;
  postDoc("/api/device/sync", doc);
}

void sendProgress() {
  if (phase == IDLE || phase == REPORTING || !measuredValid || WiFi.status() != WL_CONNECTED) return;
  JsonDocument doc;
  doc["id"] = commandId;
  doc["deviceId"] = DEVICE_ID;
  doc["phase"] = phase == RELEASING ? "releasing" : "dispensing";
  JsonObject h = doc["hogs"].to<JsonArray>().add<JsonObject>();
  h["hog"] = 1;
  h["grams"] = (int)roundf(measuredKg * 1000.0f);
  h["active"] = true;
  postDoc("/api/device/feeding-progress", doc);
}

bool sendEvent() {
  JsonDocument doc;
  doc["deviceId"] = DEVICE_ID;
  JsonObject e = doc["events"].to<JsonArray>().add<JsonObject>();
  e["eventId"] = commandId + (completionSuccess ? "_h1_complete" : "_h1_failed");
  e["sessionId"] = commandId;
  e["kind"] = "feeding_complete"; // final event, including failed runs
  e["hog"] = 1;
  e["animalId"] = "hog1";
  e["tray"] = "hog1";
  e["targetGrams"] = (int)roundf(targetKg * 1000.0f);
  e["amountGrams"] = (int)roundf(measuredKg * 1000.0f);
  e["gateCommand"] = "closed";
  // Backend accepts canonical endReason values, not arbitrary human-readable notes.
  String reason = completionSuccess ? "target_reached" :
    (completionNote.indexOf("timeout") >= 0 || completionNote.indexOf("Timeout") >= 0) ? "timeout" :
    (completionNote.indexOf("WiFi") >= 0) ? "cancelled" : "sensor_fault";
  e["endReason"] = reason;
  e["dispenseDurationMs"] = millis() - feedStartedMs;
  JsonObject pir = e["pir"].to<JsonObject>();
  pir["valid"] = pirValid;
  pir["motionSeen"] = motionSeen;
  pir["observationMs"] = RELEASE_MS;
  JsonObject s = doc["status"].to<JsonObject>();
  s["firmwareVersion"] = "hog1-integrated-2.0";
  s["rssi"] = WiFi.RSSI();
  return postDoc("/api/device/sync", doc);
}

bool sendResult() {
  JsonDocument doc;
  doc["id"] = commandId;
  doc["result"] = completionSuccess ? "completed" : "failed";
  doc["note"] = completionNote;
  return postDoc("/api/device/feeding-result", doc);
}

void finishFeeding(bool success, const String& reason) {
  allOff(); // ALWAYS stop motor and close gates before any HTTP call
  completionSuccess = success;
  completionNote = reason;
  eventAcknowledged = false;
  phase = REPORTING;
  lastResultAttemptMs = 0;
  Serial.printf("[FEED] %s: %s\n", success ? "COMPLETE" : "FAILED", reason.c_str());
}

void reportIfNeeded() {
  if (phase != REPORTING || WiFi.status() != WL_CONNECTED) return;
  unsigned long now = millis();
  if (lastResultAttemptMs && now - lastResultAttemptMs < RESULT_RETRY_MS) return;
  lastResultAttemptMs = now;
  if (!eventAcknowledged) eventAcknowledged = sendEvent();
  if (!sendResult()) {
    Serial.println("[REPORT] Retry pending; relay remains OFF");
    return;
  }
  lastFinishedId = commandId;
  Serial.println("[REPORT] Backend acknowledged feeding result");
  commandId = "";
  phase = IDLE;
}

void startFeeding(const String& id, float kg) {
  commandId = id;
  targetKg = kg;
  measuredKg = 0.0f;
  measuredValid = false;
  dispensingEverStarted = false;
  motionSeen = false;
  pirValid = false;
  allOff();
  Serial.printf("[COMMAND] Starting Hog 1: id=%s target=%.3f kg\n", id.c_str(), kg);
  if (!HARDWARE_VERIFIED) {
    finishFeeding(false, "Safety lock: hardware not verified");
    return;
  }
  if (!isfinite(SCALE_FACTOR) || SCALE_FACTOR == 0.0f) {
    finishFeeding(false, "Calibration factor is 0: enter the real factor in firmware");
    return;
  }
  if (!scale.wait_ready_timeout(HX_READY_TIMEOUT_MS)) {
    finishFeeding(false, "HX711 disconnected before tare");
    return;
  }
  Serial.println("[HX711] Bounded tare of EMPTY hopper...");
  long long sum = 0;
  for (int i = 0; i < HX_TARE_SAMPLES; i++) {
    if (!scale.wait_ready_timeout(HX_READY_TIMEOUT_MS)) {
      finishFeeding(false, "HX711 disconnected during tare");
      return;
    }
    sum += scale.read(); // safe after readiness check
  }
  scale.set_offset((long)(sum / HX_TARE_SAMPLES));
  Serial.println("[HX711] Tare complete");
  feedStartedMs = millis();
  digitalWrite(RELAY_PIN, RELAY_ON);
  phaseStartedMs = millis();
  phase = RELAY_LEAD;
  Serial.printf("[FEED] Hog 1 target %.3f kg; RELAY ON, servo opens in 1s\n", targetKg);
}

void pollCommand() {
  if (phase != IDLE) return;
  String response;
  if (!requestJson(String("/api/device/next-feeding?deviceId=") + DEVICE_ID, nullptr, response)) {
    Serial.println("[COMMAND] Poll failed. Check backend and WiFi.");
    return;
  }
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, response);
  if (err) {
    Serial.printf("[COMMAND] Invalid JSON: %s\n", err.c_str());
    Serial.println(response.substring(0, 600));
    return;
  }
  if (doc["command"].isNull()) {
    static unsigned long lastEmptyLog = 0;
    if (millis() - lastEmptyLog > 15000) {
      lastEmptyLog = millis();
      Serial.println("[COMMAND] No command returned by backend (command=null/missing)");
      Serial.println(response.substring(0, 600));
    }
    return;
  }
  if (!doc["command"].is<JsonObject>()) {
    Serial.println("[COMMAND] 'command' is not an object:");
    Serial.println(response.substring(0, 600));
    return;
  }
  JsonObject cmd = doc["command"].as<JsonObject>();
  String id = cmd["id"] | String("");
  JsonArray assignments = cmd["assignments"].as<JsonArray>();
  Serial.printf("[COMMAND] id=%s assignments=%u\n", id.c_str(), (unsigned)assignments.size());
  if (id.length() == 0) {
    Serial.println("[COMMAND] Rejected: missing command.id");
    return;
  }
  if (id == lastFinishedId) {
    Serial.println("[COMMAND] Already completed this boot; waiting for backend to clear queue");
    return;
  }
  // Backend may return one Hog 1 assignment or a three-hog assignment array.
  // Do NOT guess the pen for an unrecognized payload.
  if (assignments.size() != 1 && assignments.size() != 3) {
    Serial.println("[COMMAND] Unsupported assignments count. Expected 1 or 3.");
    Serial.println(response.substring(0, 900));
    return;
  }
  JsonObject hog1 = assignments[0];
  if (hog1.isNull()) {
    Serial.println("[COMMAND] Invalid Hog 1 assignment");
    return;
  }
  // When an explicit hog/pen identifier is provided, verify it.
  if ((!hog1["hog"].isNull() && (hog1["hog"] | 0) != 1) ||
      (!hog1["hogPen"].isNull() && (hog1["hogPen"] | 0) != 1)) {
    Serial.println("[COMMAND] First assignment is not Hog 1; refusing to dispense");
    return;
  }
  bool enabled = hog1["enabled"] | false;
  float grams = hog1["targetGrams"] | 0.0f;
  bool othersEnabled = false;
  if (assignments.size() == 3) {
    othersEnabled = (bool)(assignments[1]["enabled"] | false) ||
                    (bool)(assignments[2]["enabled"] | false);
  }
  Serial.printf("[COMMAND] Hog1 enabled=%d targetGrams=%.2f otherHogs=%d\n",
                enabled, grams, othersEnabled);
  float kg = grams / 1000.0f;
  if (!enabled || othersEnabled || !isfinite(kg) || kg < MIN_TARGET_KG || kg > MAX_TARGET_KG) {
    Serial.println("[COMMAND] Rejected: invalid target/enabled flag or other hogs active");
    commandId = id;
    targetKg = 0;
    measuredKg = 0;
    finishFeeding(false, "Invalid assignment or other hogs enabled; Hog 1-only firmware");
    return;
  }
  startFeeding(id, kg);
}

// Reads five HX711 samples, checks their spread and uses median to reduce noise.
// Does not fabricate progress. A stable sensor still needs physical calibration.
bool readStableKg(float& outKg) {
  float samples[HX_WEIGHT_SAMPLES];
  for (int i = 0; i < HX_WEIGHT_SAMPLES; i++) {
    if (!scale.wait_ready_timeout(HX_SAMPLE_TIMEOUT_MS)) return false;
    samples[i] = scale.get_units(1);
    if (!isfinite(samples[i]) || samples[i] < -0.100f || samples[i] > MAX_VALID_KG) return false;
  }
  for (int i = 1; i < HX_WEIGHT_SAMPLES; i++) {
    float v = samples[i];
    int j = i - 1;
    while (j >= 0 && samples[j] > v) { samples[j + 1] = samples[j]; j--; }
    samples[j + 1] = v;
  }
  if (samples[HX_WEIGHT_SAMPLES - 1] - samples[0] > HX_MAX_SPREAD_KG) return false;
  outKg = fmaxf(0.0f, samples[HX_WEIGHT_SAMPLES / 2]);
  return true;
}

void updateFeeding() {
  if (phase == IDLE || phase == REPORTING) return;
  unsigned long now = millis();
  if (WiFi.status() != WL_CONNECTED) {
    finishFeeding(false, "WiFi disconnected during feeding");
    return;
  }
  if ((phase == RELAY_LEAD || phase == DISPENSING) &&
      now - feedStartedMs >= DISPENSE_TIMEOUT_MS) {
    finishFeeding(false, "Dispensing timeout");
    return;
  }
  if (phase == RELAY_LEAD) {
    if (!scale.wait_ready_timeout(150)) {
      finishFeeding(false, "HX711 not ready before opening Servo 1");
      return;
    }
    if (now - phaseStartedMs >= RELAY_LEAD_MS) {
      servo1.writeMicroseconds(SERVO1_OPEN_US);
      phase = DISPENSING;
      dispensingEverStarted = true;
      Serial.println("[SERVO1] OPEN command sent (physical movement NOT verified)");
    }
  } else if (phase == DISPENSING) {
    float kg = 0.0f;
    if (!readStableKg(kg)) {
      finishFeeding(false, "HX711 disconnected or unstable measurement");
      return;
    }
    if (measuredValid && kg > measuredKg + MAX_SAMPLE_JUMP_KG) {
      finishFeeding(false, "HX711 implausible weight jump");
      return;
    }
    measuredKg = kg;
    measuredValid = true;
    Serial.printf("[WEIGHT] Stable measured=%.3f kg / %.3f kg\n", measuredKg, targetKg);
    if (measuredKg >= targetKg) {
      digitalWrite(RELAY_PIN, RELAY_OFF); // motor OFF FIRST
      servo1.writeMicroseconds(SERVO1_CLOSED_US);
      Serial.printf("[WEIGHT] %.3f kg target reached; RELAY OFF; Servo1 CLOSED\n", measuredKg);
      servo2.writeMicroseconds(SERVO2_OPEN_US);
      phaseStartedMs = millis();
      phase = RELEASING;
      Serial.println("[SERVO2] OPEN for 60 seconds; PIR monitoring");
    }
  } else if (phase == RELEASING) {
    digitalWrite(RELAY_PIN, RELAY_OFF);
    if (now - bootMs >= PIR_WARMUP_MS) {
      pirValid = true;
      if (digitalRead(PIR_PIN) == HIGH) motionSeen = true;
    }
    if (now - phaseStartedMs >= RELEASE_MS) {
      servo2.writeMicroseconds(SERVO2_CLOSED_US);
      Serial.printf("[PIR] Motion detected: %s (valid=%s)\n", motionSeen ? "YES" : "NO", pirValid ? "YES" : "NO");
      finishFeeding(true, "Hog 1 target reached; Servo 2 closed after 60 seconds");
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);
  digitalWrite(RELAY_PIN, RELAY_OFF);
  pinMode(RELAY_PIN, OUTPUT);
  pinMode(PIR_PIN, INPUT);
  servo1.setPeriodHertz(50);
  servo2.setPeriodHertz(50);
  servo1.attach(SERVO1_PIN, 500, 2500);
  servo2.attach(SERVO2_PIN, 500, 2500);
  allOff();
  scale.begin(HX_DT_PIN, HX_SCK_PIN);
  if (isfinite(SCALE_FACTOR) && SCALE_FACTOR != 0.0f) scale.set_scale(SCALE_FACTOR);
  bootMs = millis();
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  if (String(WIFI_SSID).startsWith("REPLACE_") || String(SERVER).indexOf("REPLACE_") >= 0 || String(DEVICE_TOKEN).startsWith("REPLACE_")) {
    Serial.println("[CONFIG] Replace WiFi, server IP and device token before network testing");
  } else {
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }
  Serial.println("=== ENRIQUEZ HOG 1 SAFETY DIAGNOSTIC v2.1 ===");
  if (!HARDWARE_VERIFIED) Serial.println("[SAFETY] HARDWARE_VERIFIED=false: no automatic actuation permitted");
  Serial.println("Pins: relay17 servo1=18 servo2=19 HX711 DT32 SCK33 PIR13");
  if (SCALE_FACTOR == 0.0f) Serial.println("[SAFETY] SCALE_FACTOR=0. Enter actual calibrated factor. Feeding will FAIL safely.");
  else Serial.printf("[HX711] Scale factor (counts/kg): %.3f\n", SCALE_FACTOR);
  Serial.printf("[NETWORK] Backend: %s | Device: %s\n", SERVER, DEVICE_ID);
  Serial.println("[INFO] Commands are from website schedule; no fixed time in ESP32.");
}

void loop() {
  unsigned long now = millis();
  // Prioritize local safety logic over network activity.
  updateFeeding();
  if (WiFi.status() != WL_CONNECTED && now - lastWifiRetryMs >= WIFI_RETRY_MS) {
    lastWifiRetryMs = now;
    WiFi.reconnect();
  }
  if (phase == REPORTING) {
    reportIfNeeded();
  } else {
    if (now - lastHeartbeatMs >= HEARTBEAT_MS) {
      lastHeartbeatMs = now;
      heartbeat();
    }
    if (phase == IDLE && now - lastPollMs >= POLL_MS) {
      lastPollMs = now;
      pollCommand();
    }
    if (phase != IDLE && now - lastProgressMs >= PROGRESS_MS) {
      lastProgressMs = now;
      sendProgress();
    }
  }
  delay(10);
}
