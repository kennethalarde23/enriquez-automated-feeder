// Feeding safety behavior:
// Relay (GPIO17) powers DC motor ONLY. Servo 1 (GPIO18) is inlet gate,
// Servo 2 (GPIO19) is outlet gate. Relay stops as soon as target is reached,
// OR on sensor/timeout failure. Servo 2 opens only after Servo 1 closure delay.
// FAILED is reported to /api/device/feeding-result and shown in feeding-live.
// WARNING: unacknowledged result lives in RAM; reboot/network loss can leave
// a CLAIMED command. Never automatically replay a claimed command.
#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <ESP32Servo.h>
#include "HX711.h"
#include <math.h>

const char* WIFI_SSID = "vj";
const char* WIFI_PASSWORD = "lontoc08";
const char* SERVER = "http://10.59.36.162:3000"; // LAN IP of PC running Node.js; NOT localhost
const char* DEVICE_TOKEN = "e5d402b5962a6f2e8695725d19db01afc4cb0be9c6e061b279ba28be4c3e94ba";
const char* DEVICE_ID = "hog-controller-01";

// Match the diagram except PIR3 moved off boot strap GPIO15 to GPIO4.
const int HX_DT[3] = {32,34,39};
const int HX_SCK[3] = {33,25,26};
const int PIR_PIN[3] = {13,14,4};
const int DISPENSE_PIN[3] = {18,21,23}; // S1,S3,S5
const int RELEASE_PIN[3] = {19,22,27};  // S2,S4,S6
const int RELAY_PIN = 17;               // change if UART GPIO17 is needed
const int RELAY_ON = LOW;               // VERIFY actual module polarity
const int RELAY_OFF = HIGH;

// CALIBRATE these for each complete 2-load-cell weighing assembly.
float SCALE[3] = {229412,0,0}; // 0 deliberately prevents operation until calibrated
const int DISPENSE_CLOSED_US=1500; // MUST calibrate actual closed angles
const int DISPENSE_OPEN_US=1900;
const int RELEASE_CLOSED_US=1500;
const int RELEASE_OPEN_US=1900;
const unsigned long DISPENSE_TIMEOUT_MS=120000;
const unsigned long RELEASE_MS=4000;      // verify tray is emptied mechanically
const unsigned long OBSERVE_MS=60000;
const unsigned long SERVO1_CLOSE_SETTLE_MS=1200; // Adjust after measuring actual closure
const unsigned long HX_SAMPLE_TIMEOUT_MS=1500;
const float EMPTY_TRAY_THRESHOLD_G=50.0f; // Verify with empty tray and load-cell noise
const unsigned long WEIGHT_LOG_MS=1000;
const unsigned long LIVE_PROGRESS_MS=1000;
unsigned long lastLiveProgress=0;
const unsigned long POLL_MS=3000;
const unsigned long REPORT_MS=5000;
const float MAX_GRAMS=4000.0f; // per hog; validate mechanics and load cell assembly

HX711 scale[3];
Servo dispense[3], releaseGate[3];
struct Hog {
  bool enabled=false, active=false, motion=false, released=false;
  int target=0;
  float grams=0;
  unsigned long started=0, duration=0;
  String reason="";
} hog[3];
String commandId="";
// A claimed command is never re-executed automatically. Only its terminal result is retried.
String pendingResultPayload="";
unsigned long lastResultRetry=0;
const unsigned long RESULT_RETRY_MS=10000;
void retryPendingResult();
bool running=false;
unsigned long lastPoll=0,lastReport=0,lastDebug=0;
unsigned long lastWifiAttempt=0;
const unsigned long DEBUG_MS=5000;
enum Phase {IDLE, DISPENSING, WAIT_SERVO1_CLOSED, RELEASING, OBSERVING};
Phase phase=IDLE;
unsigned long phaseStart=0;
unsigned long lastWeightLog=0;

void safeClose() {
  digitalWrite(RELAY_PIN,RELAY_OFF);
  for(int i=0;i<3;i++) {
    dispense[i].writeMicroseconds(DISPENSE_CLOSED_US);
    releaseGate[i].writeMicroseconds(RELEASE_CLOSED_US);
  }
}
bool postJson(const String &path, const String &payload, String &response) {
  if(WiFi.status()!=WL_CONNECTED) { Serial.println("[SYNC] POST skipped: WiFi disconnected"); return false; }
  HTTPClient http;
  http.begin(String(SERVER)+path);
  http.addHeader("Content-Type","application/json");
  http.addHeader("x-device-token",DEVICE_TOKEN);
  http.setTimeout(3000);
  int code=http.POST(payload);
  Serial.printf("[SYNC] POST %s -> HTTP %d\n",path.c_str(),code);
  if(code<200 || code>=300) Serial.printf("[SYNC] POST error: %s\n",http.errorToString(code).c_str());
  response=http.getString();
  http.end();
  return code>=200 && code<300;
}
bool getJson(const String &path, String &response) {
  if(WiFi.status()!=WL_CONNECTED) { Serial.println("[SYNC] GET skipped: WiFi disconnected"); return false; }
  HTTPClient http;
  http.begin(String(SERVER)+path);
  http.addHeader("x-device-token",DEVICE_TOKEN);
  http.setTimeout(3000);
  int code=http.GET();
  Serial.printf("[SYNC] GET %s -> HTTP %d\n",path.c_str(),code);
  if(code<0) Serial.printf("[SYNC] GET error: %s\n",http.errorToString(code).c_str());
  response=http.getString();
  http.end();
  return code==200;
}
void retryPendingResult() {
  if (pendingResultPayload.length() == 0) return;
  if (WiFi.status() != WL_CONNECTED) return;
  String response;
  if (postJson("/api/device/feeding-result", pendingResultPayload, response)) {
    Serial.printf("[RESULT] Server acknowledged: %s\n", response.c_str());
    Serial.println("[WEBSITE] Check feeding history: status should be COMPLETED or FAILED");
    pendingResultPayload = "";
  } else {
    Serial.printf("[RESULT] Not acknowledged; response=%s. Will retry RESULT ONLY.\n", response.c_str());
  }
}
void finishCommand(const char* result, const String &note) {
  safeClose();
  if (commandId.length() < 8) {
    Serial.println("[RESULT] No valid command ID; cannot report result");
    return;
  }
  JsonDocument d;
  d["id"] = commandId;
  d["result"] = result;
  d["note"] = note;
  serializeJson(d, pendingResultPayload);
  Serial.printf("[RESULT] command=%s status=%s note=%s\n", commandId.c_str(), result, note.c_str());
  if (String(result)=="failed") Serial.println("[FAILURE] Feeding FAILED; checking server acknowledgement");
  lastResultRetry=millis();
  retryPendingResult();
}
// Send real HX711 weight to the existing server progress endpoint.
// A short network timeout limits interruptions to the safety control loop.
// No commands are replayed when progress delivery fails.
void sendLiveProgress(const char* currentPhase, bool active) {
  if (commandId.length() < 8 || !hog[0].enabled) return;
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[PROGRESS] WiFi offline; live weight not delivered");
    return;
  }
  JsonDocument d;
  d["id"] = commandId;
  d["deviceId"] = DEVICE_ID;
  d["phase"] = currentPhase;
  JsonArray items = d["hogs"].to<JsonArray>();
  JsonObject h = items.add<JsonObject>();
  h["hog"] = 1;
  h["grams"] = (int)roundf(fmaxf(0, hog[0].grams));
  h["active"] = active;
  String payload;
  serializeJson(d, payload);
  HTTPClient http;
  http.begin(String(SERVER) + "/api/device/feeding-progress");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-token", DEVICE_TOKEN);
  http.setConnectTimeout(350);
  http.setTimeout(350);
  int code = http.POST(payload);
  String response = code == 200 ? "" : http.getString();
  http.end();
  if (code == 200) Serial.printf("[PROGRESS] %.3f kg / %.3f kg sent HTTP 200\n", hog[0].grams / 1000.0f, hog[0].target / 1000.0f);
  else Serial.printf("[PROGRESS] FAILED HTTP %d %s\n", code, response.c_str());
}

void reportHog(int i,bool complete) {
  if(!hog[i].enabled) return;
  JsonDocument d;
  d["deviceId"]=DEVICE_ID;
  JsonArray ev=d["events"].to<JsonArray>();
  JsonObject e=ev.add<JsonObject>();
  e["eventId"]=commandId+"_h"+String(i+1)+(complete?"_complete":"_progress");
  e["sessionId"]=commandId;
  e["kind"]=complete?"feeding_complete":"feeding_progress";
  e["hog"]=i+1;
  e["animalId"]="hog"+String(i+1);
  e["tray"]="hog"+String(i+1);
  e["targetGrams"]=hog[i].target;
  e["amountGrams"]=(int)roundf(fmaxf(0,hog[i].grams));
  e["gateCommand"]=hog[i].active?"open":"closed";
  if(complete) {
    e["endReason"]=hog[i].reason;
    e["dispenseDurationMs"]=hog[i].duration;
    JsonObject pir=e["pir"].to<JsonObject>();
    pir["valid"]=millis()>120000; // warm-up only; DOES NOT prove PIR health
    pir["motionSeen"]=hog[i].motion;
    pir["observationMs"]=OBSERVE_MS;
  }
  JsonObject status=d["status"].to<JsonObject>();
  status["firmwareVersion"]="three-hog-0.1";
  status["rssi"]=WiFi.RSSI();
  String payload,response;serializeJson(d,payload);
  if(!postJson("/api/device/sync",payload,response)) Serial.println("[SYNC] Hog status NOT acknowledged");
}
// Heartbeat is independent of feeding commands and load-cell calibration.
// A successful HTTP 200 means the server saved lastSeen to Firebase RTDB.
void sendHeartbeat() {
  if (WiFi.status() != WL_CONNECTED) return;
  JsonDocument d;
  d["deviceId"] = DEVICE_ID;
  d["events"].to<JsonArray>();
  JsonObject status = d["status"].to<JsonObject>();
  status["firmwareVersion"] = "three-hog-schedule-diagnostics-1.2";
  status["rssi"] = WiFi.RSSI();
  status["pendingEvents"] = 0;
  String payload, response;
  serializeJson(d, payload);
  if (postJson("/api/device/sync", payload, response)) {
    Serial.println("[HEARTBEAT] ACK - Firebase lastSeen updated");
  } else {
    Serial.println("[HEARTBEAT] FAILED - check VS Code terminal and device token");
    // Authentication/server errors must be investigated; never fake Online.
  }
}
void startCommand(JsonObject cmd) {
  if (running || phase != IDLE || pendingResultPayload.length()) {
    Serial.println("[CMD] Busy or prior result not acknowledged; refusing new command");
    return;
  }
  String id = cmd["id"] | String("");
  JsonArray assignments = cmd["assignments"].as<JsonArray>();
  Serial.printf("[CMD] Received id=%s assignments=%u\n", id.c_str(), (unsigned)assignments.size());
  if (id.length() < 8) {
    Serial.println("[CMD] Invalid ID; cannot safely acknowledge");
    safeClose();
    return;
  }
  commandId=id;
  if (assignments.isNull() || assignments.size()!=3) {
    finishCommand("failed", "Invalid assignments array");
    return;
  }
  for(int i=0;i<3;i++) {
    bool enabled=assignments[i]["enabled"] | false;
    int grams=assignments[i]["targetGrams"] | 0;
    Serial.printf("[CMD] Hog %d enabled=%d target=%dg\n",i+1,enabled,grams);
  }
  bool hog1Enabled=assignments[0]["enabled"] | false;
  bool hog2Enabled=assignments[1]["enabled"] | false;
  bool hog3Enabled=assignments[2]["enabled"] | false;
  int target=assignments[0]["targetGrams"] | 0;
  int target2=assignments[1]["targetGrams"] | 0;
  int target3=assignments[2]["targetGrams"] | 0;
  if (!hog1Enabled || hog2Enabled || hog3Enabled || target2!=0 || target3!=0 || target<100 || target>MAX_GRAMS) {
    Serial.println("[CMD] REJECTED: firmware currently supports Hog 1 only, 100-4000g");
    finishCommand("failed", "Unsupported hog assignment or invalid target");
    return;
  }
  if (SCALE[0]==0) {
    Serial.println("[HX711] REJECTED: Hog 1 calibration missing");
    finishCommand("failed", "Hog 1 calibration missing");
    return;
  }
  if (!scale[0].wait_ready_timeout(HX_SAMPLE_TIMEOUT_MS)) {
    Serial.println("[HX711] REJECTED: Hog 1 sensor not ready BEFORE tare");
    finishCommand("failed", "Hog 1 HX711 not ready");
    return;
  }
  safeClose();
  for(int i=0;i<3;i++) hog[i]=Hog();
  hog[0].enabled=true;
  hog[0].target=target;
  Serial.println("[HX711] Taring empty Hog 1 weighing tray...");
  // Never tare while feed remains on the scale: this would corrupt measured quantity.
  scale[0].tare(8);
  if (!scale[0].wait_ready_timeout(HX_SAMPLE_TIMEOUT_MS)) {
    Serial.println("[HX711] Sensor not ready AFTER tare");
    finishCommand("failed", "Hog 1 HX711 not ready after tare");
    return;
  }
  float initialGrams=scale[0].get_units(1)*1000.0f;
  Serial.printf("[HX711] Initial weight after tare: %.1fg\n",initialGrams);
  if (!isfinite(initialGrams) || fabsf(initialGrams)>100.0f) {
    finishCommand("failed", "Unstable or invalid scale reading");
    return;
  }
  hog[0].active=true;
  hog[0].started=millis();
  running=true;
  phase=DISPENSING;
  phaseStart=millis();
  lastLiveProgress=millis();
  Serial.printf("[HOG 1] Feeding started target=%dg\n",target);
  releaseGate[0].writeMicroseconds(RELEASE_CLOSED_US);
  dispense[0].writeMicroseconds(DISPENSE_OPEN_US);
  digitalWrite(RELAY_PIN,RELAY_ON);
  Serial.println("[RELAY] ON - DC motor running; Servo 1 OPEN; Servo 2 CLOSED");
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n=== ENRIQUEZ ESP32 BOOT / DIAGNOSTICS ===");
  Serial.printf("[DEVICE] %s\n", DEVICE_ID);
  Serial.printf("[SERVER] %s\n", SERVER);
  Serial.println("[SAFETY] Gates closed; relay off at boot");
  Serial.println("[SAFETY] Hog 1 only until Hog 2/3 calibrated; no replay of claimed commands");
  pinMode(RELAY_PIN,OUTPUT);
  digitalWrite(RELAY_PIN,RELAY_OFF);
  for(int i=0;i<3;i++) {
    pinMode(PIR_PIN[i],INPUT);
    dispense[i].setPeriodHertz(50);releaseGate[i].setPeriodHertz(50);
    dispense[i].attach(DISPENSE_PIN[i],500,2500);
    releaseGate[i].attach(RELEASE_PIN[i],500,2500);
  }
  safeClose();
  for(int i=0;i<3;i++) {
    scale[i].begin(HX_DT[i],HX_SCK[i]);
    if(SCALE[i]!=0) scale[i].set_scale(SCALE[i]);
    Serial.printf("[HX711] Hog %d: calibration %s\n",i+1,SCALE[i]==0?"MISSING - dispensing disabled":"configured");
  }
  WiFi.mode(WIFI_STA);
  Serial.printf("[WIFI] Connecting to SSID: %s\n",WIFI_SSID);
  WiFi.begin(WIFI_SSID,WIFI_PASSWORD);
}
void loop() {
  unsigned long now=millis();
  if(now-lastDebug>=DEBUG_MS) {
    lastDebug=now;
    if(WiFi.status()==WL_CONNECTED) {
      Serial.printf("[WIFI] CONNECTED IP=%s RSSI=%d dBm\n",WiFi.localIP().toString().c_str(),WiFi.RSSI());
    } else {
      Serial.printf("[WIFI] DISCONNECTED status=%d\n",(int)WiFi.status());
    }
    Serial.printf("[STATE] running=%d phase=%d uptime=%lu sec\n",running,(int)phase,now/1000);
  }
  if(WiFi.status()!=WL_CONNECTED && !running && now-lastWifiAttempt>=15000) {
    lastWifiAttempt=now;
    Serial.println("[WIFI] Reconnecting...");
    WiFi.reconnect();
  }
  if (pendingResultPayload.length() && now-lastResultRetry>=RESULT_RETRY_MS) {
    lastResultRetry=now;
    retryPendingResult();
  }
  if(!running && pendingResultPayload.length()==0 && now-lastPoll>=POLL_MS) {
    lastPoll=now;
    String response;
    if(getJson(String("/api/device/next-feeding?deviceId=")+DEVICE_ID,response)) {
      JsonDocument d;
      DeserializationError jsonError=deserializeJson(d,response);
      if(jsonError) Serial.printf("[SYNC] Invalid JSON: %s\n",jsonError.c_str());
      else if(d["command"].is<JsonObject>()) {
        Serial.printf("[CMD] Received JSON: %s\n",response.c_str());
        startCommand(d["command"].as<JsonObject>());
      }
      else Serial.println("[SYNC] Server reachable; no pending feeding command");
    }
  }
  // Send heartbeat even while idle, and independently of command polling.
  static unsigned long lastHeartbeat = 0;
  if (now - lastHeartbeat >= 10000UL) {
    lastHeartbeat = now;
    sendHeartbeat();
  }
  if(!running) return;
  if (phase==DISPENSING) {
    // One HX711 currently installed: only Hog 1 is permitted.
    // A fresh conversion takes time. Never treat a single !is_ready() as a fault.
    if (!scale[0].wait_ready_timeout(HX_SAMPLE_TIMEOUT_MS)) {
      hog[0].reason="sensor_fault";
    } else {
      float measured=scale[0].get_units(1)*1000.0f; // calibration must yield kilograms
      if (!isfinite(measured) || measured < -100 || measured > 5500) {
        hog[0].reason="sensor_fault";
      } else {
        hog[0].grams=fmaxf(0,measured);
        if (millis()-lastWeightLog>=WEIGHT_LOG_MS) {
          lastWeightLog=millis();
          Serial.printf("[HX711] Hog 1 %.1fg / %dg\n",hog[0].grams,hog[0].target);
        }
        if (hog[0].grams>=hog[0].target) hog[0].reason="target_reached";
        // Report at most once a second, or immediately when target is reached.
        // Never let the network decide when to stop the motor.
        if (hog[0].reason.length()==0 && millis()-lastLiveProgress>=LIVE_PROGRESS_MS) {
          lastLiveProgress=millis();
          sendLiveProgress("DISPENSING", true);
        }
      }
    }
    if (hog[0].reason.length()==0 && millis()-hog[0].started>DISPENSE_TIMEOUT_MS)
      hog[0].reason="timeout";
    if (hog[0].reason.length()) {
      hog[0].active=false;
      hog[0].duration=millis()-hog[0].started;
      // Stop DC motor at target or any fault, independently of the servo gates.
      digitalWrite(RELAY_PIN,RELAY_OFF);
      Serial.printf("[RELAY] OFF - reason=%s\n",hog[0].reason.c_str());
      dispense[0].writeMicroseconds(DISPENSE_CLOSED_US);
      sendLiveProgress(hog[0].reason=="target_reached" ? "TARGET_REACHED" : "STOPPED", false);
      Serial.printf("[SERVO 1] CLOSE reason=%s weight=%.1fg target=%dg\n",
        hog[0].reason.c_str(),hog[0].grams,hog[0].target);
      if (hog[0].reason!="target_reached") {
        safeClose(); // both gates closed, relay off
        Serial.println("[SAFETY] Sensor/timeout fault: Servo 2 remains CLOSED");
        reportHog(0,true);
        finishCommand("failed",String("Dispensing stopped: ")+hog[0].reason);
        running=false; phase=IDLE;
      } else {
        // Servo 2 remains closed while Servo 1 physically finishes closing.
        phase=WAIT_SERVO1_CLOSED;
        phaseStart=millis();
        Serial.println("[SERVO 2] CLOSED; waiting for Servo 1 to fully close");
      }
    }
  } else if (phase==WAIT_SERVO1_CLOSED) {
    if (millis()-phaseStart>=SERVO1_CLOSE_SETTLE_MS) {
      // Only after the closure interval, open the lower gate.
      releaseGate[0].writeMicroseconds(RELEASE_OPEN_US);
      sendLiveProgress("RELEASING", false);
      Serial.println("[SERVO 2] OPEN - target reached and Servo 1 close interval finished");
      phase=RELEASING;
      phaseStart=millis();
    }
  } else if (phase==RELEASING) {
    if (millis()-phaseStart>=RELEASE_MS) {
      releaseGate[0].writeMicroseconds(RELEASE_CLOSED_US);
      sendLiveProgress("DISCHARGE_CHECK", false);
      Serial.println("[SERVO 2] CLOSE - discharge interval ended");
      // Verify that the weighing container is empty before claiming success.
      if (!scale[0].wait_ready_timeout(HX_SAMPLE_TIMEOUT_MS)) {
        safeClose();
        finishCommand("failed","HX711 unavailable during discharge verification");
        running=false; phase=IDLE;
      } else {
        float remaining=scale[0].get_units(1)*1000.0f;
        Serial.printf("[DISCHARGE] Remaining measured weight=%.1fg\n",remaining);
        if (!isfinite(remaining) || remaining < -100 || remaining>EMPTY_TRAY_THRESHOLD_G) {
          safeClose();
          finishCommand("failed","Discharge not verified; inspect weighing tray");
          running=false; phase=IDLE;
        } else {
          Serial.println("[DISCHARGE] Verified empty; DC motor already OFF since target reached");
          phase=OBSERVING;
          phaseStart=millis();
          Serial.println("[PIR] Observation window started");
        }
      }
    }
  } else if (phase==OBSERVING) {
    if (digitalRead(PIR_PIN[0])==HIGH) hog[0].motion=true;
    if (millis()-phaseStart>=OBSERVE_MS) {
      safeClose();
      reportHog(0,true);
      finishCommand("completed","Target reached; Servo 1 closed before Servo 2 opened; tray empty verified");
      Serial.println("[CMD] Feeding completed");
      running=false; phase=IDLE;
    }
  }
}
