#include <RTClib.h>
#include <Preferences.h>
#include <WiFi.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include "CloudRoots.h"
#include <ArduinoJson.h>
#include <ESP32Servo.h>
#include "HX711.h"
#include <math.h>

const char* WIFI_SSID = "Enriquez 2.4G";
const char* WIFI_PASSWORD = "pamfilomejico";
const char* SERVER = "https://enriquez-automated-feeder.vercel.app"; 
const char* DEVICE_TOKEN = "e5d402b5962a6f2e8695725d19db01afc4cb0be9c6e061b279ba28be4c3e94ba";
const char* DEVICE_ID = "hog-controller-01";
const int HX_DT[3] = {32, 34, 27};
const int HX_SCK[3] = {16, 17, 26};

const int DISPENSE_PIN[3] = {18, 22, 23};
const int RELEASE_PIN[3] = {5, 21, 33};

const int PIR_PIN[3] = {4, 39, 36};

const int RELAY_PIN = 25;
const int RELAY_ON = HIGH;
const int RELAY_OFF = LOW;

#define STOCK_DT 19
#define STOCK_SCK 15


HX711 stockScale;
float stockCalibrationFactor = 33670.0f;
long stockTareOffset = 89750;
const float STOCK_CAPACITY_KG = 60.0f;
float feedStockKg = 0.0;
float feedStockPercent = 0.0;
bool feedStockValid = false;
unsigned long lastFeedStockRead = 0;
unsigned long lastFeedStockUpload = 0;
// 16x2 I2C LCD: GPIO13 SDA, GPIO14 SCL. Check address 0x27/0x3F.
const int LCD_SDA = 13;
const int LCD_SCL = 14;
LiquidCrystal_I2C lcd(0x27, 16, 2);
unsigned long lastLcdRefresh = 0;
unsigned long scheduleReceivedAt = 0;
const unsigned long SCHEDULE_MESSAGE_MS = 5000;
extern bool running;
extern String rtcJob;
extern bool rtcPresent, rtcStorage;
extern String pendingResultPayload;
void updateWifiLCD() {
  if (millis() - lastLcdRefresh < 500) return;
  lastLcdRefresh = millis();
  lcd.setCursor(0, 0);
  if (!running && rtcJob.length() && scheduleReceivedAt && millis()-scheduleReceivedAt<SCHEDULE_MESSAGE_MS) {
    lcd.print("SCHED RECEIVED  ");
    lcd.setCursor(0,1); lcd.print("OFFLINE READY   ");
    return;
  }
  lcd.print(WiFi.status()==WL_CONNECTED ? "WiFi: CONNECTED " : "WiFi: OFFLINE   ");
  lcd.setCursor(0,1);
  if(running) lcd.print("FEEDING ACTIVE  ");
  else if(pendingResultPayload.length()) lcd.print("RESULT PENDING  ");
  else if(!rtcPresent) lcd.print("RTC NOT FOUND   ");
  else if(!rtcStorage) lcd.print("FLASH ERROR     ");
  else if(rtcJob.length()) lcd.print("SCHEDULE SAVED  ");
  else lcd.print("WAIT FOR SCHED  ");
}

// CALIBRATE these for each complete 2-load-cell weighing assembly.
float SCALE[3] = {181994,201555,204839}; // Hog3: replace 0 with measured calibration factor AFTER calibration
// Individual servo positions (microseconds). These are EXISTING assumed values,
// NOT verified mechanical CLOSED positions. Calibrate each gate before feeding.
// Index 0 = Hog1, 1 = Hog2, 2 = Hog3.
const int DISPENSE_CLOSED_DEG[3] = {90, 90, 90};
const int DISPENSE_OPEN_DEG[3]   = {180, 180, 180};

const int RELEASE_CLOSED_DEG[3]  = {90, 90, 90};
const int RELEASE_OPEN_DEG[3]    = {180, 180, 180};
const unsigned long DISPENSE_TIMEOUT_MS[3] = {
  15000,  // Hog 1 - 15 seconds
  25000,  // Hog 2 - 25 seconds
  35000   // Hog 3 - 35 seconds
};

unsigned long hogStartTime[3] = {0, 0, 0};
const unsigned long RELEASE_MS=60000;      // verify tray is emptied mechanically
const unsigned long OBSERVE_MS=0; // No unnecessary PIR waiting for verified completion
const unsigned long SERVO1_CLOSE_SETTLE_MS=5000; // Adjust after measuring actual closure
const unsigned long HX_SAMPLE_TIMEOUT_MS=3000;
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
  bool dischargeWarning=false;
  bool backup=false, eligible=false, success=false;
  float backupGramsPerSecond=0;
} hog[3];
String commandId="";
// A claimed command is never re-executed automatically. Only its terminal result is retried.
String pendingResultPayload="";
RTC_DS3231 rtc;
Preferences rtcStore;
bool rtcPresent=false, rtcStorage=false;
String rtcJob="";
unsigned long lastRtcPoll=0;

unsigned long lastResultRetry=0;
const unsigned long RESULT_RETRY_MS=10000;
void retryPendingResult();
const bool MOTOR_PATH_VERIFIED[3] = {true, true,true}; // Verify each motor route physically before use
// Set each rate ONLY after physical flow-rate testing. Backup stays disabled until verified.
const bool BACKUP_CALIBRATED[3] = {false, false, false};
const float BACKUP_GRAMS_PER_SECOND[3] = {200,200,200};
const unsigned long MAX_BACKUP_MS=15000;
const unsigned long MAX_BACKUP_TARGET_G=4000;
const unsigned long SENSOR_READ_INTERVAL_MS=120;
unsigned long lastSensorRead[3]={0,0,0};
unsigned long lastValidWeight[3]={0,0,0};
bool cycleFailed=false;
int activeHog=-1; // legacy unused: all three hogs are controlled independently
bool running=false;
unsigned long lastPoll=0,lastReport=0,lastDebug=0;
unsigned long lastWifiAttempt=0;
const unsigned long DEBUG_MS=5000;
enum Phase {IDLE, DISPENSING, WAIT_SERVO1_CLOSED, RELEASING, OBSERVING};
Phase phase=IDLE;
const unsigned long FEEDING_COOLDOWN_MS = 30000UL;
unsigned long lastFeedingFinishedAt = 0;
bool cooldownStarted = false;
unsigned long phaseStart=0;
unsigned long lastWeightLog=0;

void safeClose() {
  digitalWrite(RELAY_PIN,RELAY_OFF);
  for(int i=0;i<3;i++) {
    dispense[i].write(DISPENSE_CLOSED_DEG[i]);
    releaseGate[i].write(RELEASE_CLOSED_DEG[i]);
  }
}
bool postJson(const String &path, const String &payload, String &response) {
  if(WiFi.status()!=WL_CONNECTED) { Serial.println("[SYNC] POST skipped: WiFi disconnected"); return false; }
  if(time(nullptr)<1700000000) { Serial.println("[TLS] Waiting for NTP clock"); return false; }
  WiFiClientSecure client;
  client.setCACert(CLOUD_ROOTS);
  client.setHandshakeTimeout(5);
  HTTPClient http;
  if(!http.begin(client,String(SERVER)+path)) return false;
  http.setConnectTimeout(4000);
  http.addHeader("Content-Type","application/json");
  http.addHeader("x-device-token",DEVICE_TOKEN);
  http.setTimeout(3000);
  int code=http.POST(payload);
  Serial.printf("[SYNC] POST %s -> HTTP %d\n",path.c_str(),code);
  if(code<200 || code>=300) Serial.printf("[SYNC] POST error: %s\n",http.errorToString(code).c_str());
  response=http.getString();
  if(code<200 || code>=300) Serial.printf("[SYNC] Response: %s\n",response.c_str());
  http.end();
  return code>=200 && code<300;
}
bool getJson(const String &path, String &response) {
  if(WiFi.status()!=WL_CONNECTED) { Serial.println("[SYNC] GET skipped: WiFi disconnected"); return false; }
  if(time(nullptr)<1700000000) { Serial.println("[TLS] Waiting for NTP clock"); return false; }
  WiFiClientSecure client;
  client.setCACert(CLOUD_ROOTS);
  client.setHandshakeTimeout(5);
  HTTPClient http;
  if(!http.begin(client,String(SERVER)+path)) return false;
  http.setConnectTimeout(4000);
  http.addHeader("x-device-token",DEVICE_TOKEN);
  http.setTimeout(3000);
  int code=http.GET();
  Serial.printf("[SYNC] GET %s -> HTTP %d\n",path.c_str(),code);
  if(code<0) Serial.printf("[SYNC] GET error: %s\n",http.errorToString(code).c_str());
  response=http.getString();
  if(code<200 || code>=300) Serial.printf("[SYNC] Response: %s\n",response.c_str());
  http.end();
  return code==200;
}
void retryPendingResult() {
  if (pendingResultPayload.length() == 0) return;
  if (WiFi.status() != WL_CONNECTED) return;
  String response;
  if(rtcStorage) for(int i=0;i<3;i++) {
    String key="hog"+String(i+1), payload=rtcStore.getString(key.c_str(),"");
    if(payload.length()) {if(!postJson("/api/device/sync",payload,response)) return; rtcStore.remove(key.c_str());}
  }
  if (postJson("/api/device/feeding-result", pendingResultPayload, response)) {
    Serial.printf("[RESULT] Server acknowledged: %s\n", response.c_str());
    Serial.println("[WEBSITE] Check feeding history: status should be COMPLETED or FAILED");
    if(rtcStorage) {
      rtcStore.remove("job"); rtcJob="";
      rtcStore.remove("started"); rtcStore.remove("result");
    }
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
  if(rtcStorage && rtcStore.putString("result",pendingResultPayload)==0) Serial.println("[RTC] Result flash write failed; do not power off");
  Serial.printf("[RESULT] command=%s status=%s note=%s\n", commandId.c_str(), result, note.c_str());
  if (String(result)=="failed") Serial.println("[FAILURE] Feeding FAILED; checking server acknowledgement");
  lastResultRetry=millis();
  retryPendingResult();
}
// Send real HX711 weight to the existing server progress endpoint.
// A short network timeout limits interruptions to the safety control loop.
// No commands are replayed when progress delivery fails.
void sendLiveProgress(const char* currentPhase, bool active) {
  if(commandId.length()<8 || WiFi.status()!=WL_CONNECTED) return;
  JsonDocument d;
  d["id"]=commandId; d["deviceId"]=DEVICE_ID; d["phase"]=currentPhase;
  JsonArray a=d["hogs"].to<JsonArray>();
  for(int i=0;i<3;i++) {
    JsonObject h=a.add<JsonObject>();
    h["hog"]=i+1; h["grams"]=(int)roundf(fmaxf(0,hog[i].grams));
    h["active"]=hog[i].active; h["mode"]=hog[i].backup?"estimated_time_backup":"measured_hx711";
    h["estimated"]=hog[i].backup; h["reason"]=hog[i].reason;
    h["durationMs"]=hog[i].duration;
  }
  String payload,response; serializeJson(d,payload);
  postJson("/api/device/feeding-progress",payload,response);
}
void notifyHog(int i, const char* kind, const String &message) {
  JsonDocument d; d["deviceId"]=DEVICE_ID; d["id"]=commandId;
  d["hog"]=i+1; d["kind"]=kind; d["message"]=message;
  d["backup"]=hog[i].backup; d["durationMs"]=hog[i].duration;
  d["estimatedGrams"]=(int)roundf(hog[i].grams);
  String payload,response;serializeJson(d,payload);
  if(!postJson("/api/device/feeding-alert",payload,response))
    Serial.printf("[ALERT] Hog %d notification not delivered; %s\n",i+1,message.c_str());
}

// PIR monitoring starts only AFTER successful release, per hog.
// PIR motion is evidence of presence/activity, NOT proof that feed was eaten.
const unsigned long PIR_WARMUP_MS = 120000UL;
const unsigned long PIR_NO_MOTION_MS = 90000UL; // 1.5 min after release
const unsigned long PIR_QUIET_MS = 10000UL;     // activity ends after 10 s without motion
const unsigned long PIR_MONITOR_MS = 900000UL;  // monitor for up to 15 min
const unsigned long PIR_RETRY_MS = 5000UL;
const int PIR_QUEUE_CAPACITY = 24;
struct PirMonitor {
  bool enabled=false, everMotion=false, noMotionSent=false, motionActive=false;
  unsigned long releasedAt=0, motionStart=0, lastMotionAt=0;
  unsigned int eventSeq=0;
  String sessionId="";
} pirMonitor[3];
struct PirQueuedEvent { String payload; String eventId; };
PirQueuedEvent pirQueue[PIR_QUEUE_CAPACITY];
int pirQueueHead=0, pirQueueCount=0;
unsigned long lastPirRetry=0;

void enqueuePirEvent(int i, const char* kind, unsigned long durationMs=0) {
  PirMonitor &m=pirMonitor[i];
  if(pirQueueCount>=PIR_QUEUE_CAPACITY) {
    Serial.println("[PIR] Queue full: event not queued; check server connection");
    return;
  }
  JsonDocument d;
  d["deviceId"]=DEVICE_ID; d["hog"]=i+1;
  d["sessionId"]=m.sessionId;
  d["kind"]=kind;
  d["eventId"]=m.sessionId+"_pir_h"+String(i+1)+"_"+String(m.eventSeq++);
  if(String(kind)=="motion_ended") d["durationMs"]=durationMs;
  int slot=(pirQueueHead+pirQueueCount)%PIR_QUEUE_CAPACITY;
  serializeJson(d,pirQueue[slot].payload);
  pirQueue[slot].eventId=d["eventId"].as<String>();
  pirQueueCount++;
  Serial.printf("[PIR] Hog %d %s queued\n",i+1,kind);
}

void flushPirQueue() {
  if(!pirQueueCount || WiFi.status()!=WL_CONNECTED || millis()-lastPirRetry<PIR_RETRY_MS) return;
  lastPirRetry=millis();
  String response;
  if(postJson("/api/device/pir-event",pirQueue[pirQueueHead].payload,response)) {
    Serial.printf("[PIR] ACK %s\n",pirQueue[pirQueueHead].eventId.c_str());
    pirQueue[pirQueueHead].payload="";
    pirQueueHead=(pirQueueHead+1)%PIR_QUEUE_CAPACITY;
    pirQueueCount--;
  } else Serial.printf("[PIR] Delivery failed; will retry: %s\n",response.c_str());
}

void beginPirMonitoring(int i) {
  PirMonitor &m=pirMonitor[i];
  m=PirMonitor();
  m.enabled=true;
  m.releasedAt=millis();
  m.sessionId=commandId;
  Serial.printf("[PIR] Hog %d monitoring AFTER release\n",i+1);
}

void updatePirMonitoring() {
  unsigned long now=millis();
  for(int i=0;i<3;i++) {
    PirMonitor &m=pirMonitor[i];
    if(!m.enabled) continue;
    // Ignore PIR transitions while sensor is warming up.
    if(now<PIR_WARMUP_MS) continue;
    bool high=digitalRead(PIR_PIN[i])==HIGH;
    if(high) {
      m.lastMotionAt=now;
      if(!m.motionActive) {
        m.motionActive=true; m.motionStart=now;
        if(m.noMotionSent) enqueuePirEvent(i,"delayed_motion");
        enqueuePirEvent(i,"motion_started");
      }
      m.everMotion=true;
    } else if(m.motionActive && now-m.lastMotionAt>=PIR_QUIET_MS) {
      m.motionActive=false;
      enqueuePirEvent(i,"motion_ended",now-m.motionStart);
    }
    if(!m.everMotion && !m.noMotionSent && now-m.releasedAt>=PIR_NO_MOTION_MS) {
      m.noMotionSent=true;
      enqueuePirEvent(i,"no_motion");
    }
    if(now-m.releasedAt>=PIR_MONITOR_MS) {
      if(m.motionActive) {
        m.motionActive=false;
        enqueuePirEvent(i,"motion_ended",now-m.motionStart);
      }
      m.enabled=false;
      Serial.printf("[PIR] Hog %d observation ended\n",i+1);
    }
  }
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
  e["dispensingMode"]=hog[i].backup?"estimated_time_backup":"measured_hx711";
  e["estimated"]=hog[i].backup;
  if(complete) {
    e["endReason"]=hog[i].reason;
    e["dischargeWarning"]=hog[i].dischargeWarning;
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
  if(complete && rtcStorage) {
    String key="hog"+String(i+1);
    if(rtcPresent && !rtc.lostPower()) {
      DateTime t=rtc.now(); char ts[25]; snprintf(ts,sizeof(ts),"%04u-%02u-%02uT%02u:%02u:%02uZ",t.year(),t.month(),t.day(),t.hour(),t.minute(),t.second());
      e["timestamp"]=ts; e["timestampSource"]="DS3231"; payload=""; serializeJson(d,payload);
    }
    if(!rtcStore.putString(key.c_str(),payload)) Serial.println("[RTC] Hog record flash write failed");
  } else if(!postJson("/api/device/sync",payload,response)) Serial.println("[SYNC] Hog status NOT acknowledged");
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
  status["pendingEvents"] = pendingResultPayload.length()?1:0;
  status["rtcAvailable"] = rtcPresent && !rtc.lostPower();
  String payload, response;
  serializeJson(d, payload);
  if (postJson("/api/device/sync", payload, response)) {
    Serial.println("[HEARTBEAT] ACK - Firebase lastSeen updated");
  } else {
    Serial.println("[HEARTBEAT] FAILED - check VS Code terminal and device token");
    // Authentication/server errors must be investigated; never fake Online.
  }
}
void finishCycle() {
  safeClose();
  for(int i=0;i<3;i++) if(hog[i].enabled) reportHog(i,true);
  String note="";
  for(int i=0;i<3;i++) if(hog[i].enabled) {
    if(note.length()) note+="; ";
    note+="Hog "+String(i+1)+": "+hog[i].reason;
    if(hog[i].dischargeWarning) note+=" (release unverified; inspect tray)";
    if(hog[i].backup) note+=" (estimated "+String((int)hog[i].grams)+"g, "+String(hog[i].duration)+"ms)";
  }
  finishCommand(cycleFailed?"failed":"completed",note);
  running=false;phase=IDLE;activeHog=-1;
  lastFeedingFinishedAt=millis();cooldownStarted=true;
}
void startCommand(JsonObject cmd) {
  if(running || phase!=IDLE || pendingResultPayload.length()) return;
  safeClose();
  String id=cmd["id"] | String("");
  JsonArray a=cmd["assignments"].as<JsonArray>();
  if(id.length()<8) return;
  commandId=id; scheduleReceivedAt=millis();
  if(!rtcStorage || rtcStore.putString("started",id)==0) {
    Serial.println("[RTC] Cannot persist execution marker; feeding blocked");
    finishCommand("failed","Persistent storage unavailable"); return;
  }
  if(a.isNull() || a.size()!=3) {finishCommand("failed","Invalid grouped assignments");return;}
  for(int i=0;i<3;i++) hog[i]=Hog();
  int selected=0; cycleFailed=false;
  for(int i=0;i<3;i++) {
    bool enabled=a[i]["enabled"] | false;
    int grams=a[i]["targetGrams"] | 0;
    if((enabled && (grams<100 || grams>4000)) || (!enabled && grams!=0)) {
      finishCommand("failed","Invalid Hog "+String(i+1)+" assignment");return;
    }
    hog[i].enabled=enabled;hog[i].target=grams;
    if(enabled) selected++;
  }
  if(!selected) {finishCommand("failed","No hog selected");return;}
  // Preflight every hog BEFORE opening any gate. No feed is dispensed if any hog is unsafe.
  for(int i=0;i<3;i++) if(hog[i].enabled) {
    if(!MOTOR_PATH_VERIFIED[i]) {finishCommand("failed","Hog "+String(i+1)+" motor path not verified");return;}
bool ready=SCALE[i]!=0 && scale[i].wait_ready_timeout(HX_SAMPLE_TIMEOUT_MS);
if(ready) {
  scale[i].tare(5);
  ready=scale[i].wait_ready_timeout(HX_SAMPLE_TIMEOUT_MS);
  if(ready) {
    float initial=scale[i].get_units(1)*1000.0f;
    ready=isfinite(initial) && fabsf(initial)<=100.0f;
  }
}
    if(!ready) {
      hog[i].backup=true;
      if(!BACKUP_CALIBRATED[i] || !isfinite(BACKUP_GRAMS_PER_SECOND[i]) || BACKUP_GRAMS_PER_SECOND[i]<=0) {
        notifyHog(i,"hx711_fault","HX711 unavailable; backup uncalibrated, feeding blocked");
        finishCommand("failed","Hog "+String(i+1)+" HX711 fault; backup not calibrated");return;
      }
      // target is grams; duration(ms) = grams / (grams/sec) * 1000.
      float needed=1000.0f*hog[i].target/BACKUP_GRAMS_PER_SECOND[i];
      if(needed>MAX_BACKUP_MS || hog[i].target>MAX_BACKUP_TARGET_G) {
        notifyHog(i,"hx711_fault","Backup would exceed safety time/weight limit");
        finishCommand("failed","Hog "+String(i+1)+" backup exceeds safety limit");return;
      }
      hog[i].backupGramsPerSecond=BACKUP_GRAMS_PER_SECOND[i];
      notifyHog(i,"hx711_fault","HX711 unavailable BEFORE dispensing; calibrated timed backup selected");
    }
  }
  unsigned long now=millis();
  for(int i=0;i<3;i++) if(hog[i].enabled) {
    hog[i].active=true;hog[i].started=now;lastValidWeight[i]=now;
    dispense[i].write(DISPENSE_OPEN_DEG[i]);
    Serial.printf("[HOG %d] START %dg mode=%s\n",i+1,hog[i].target,hog[i].backup?"TIMED_BACKUP":"HX711");
  }
  digitalWrite(RELAY_PIN,RELAY_ON);
  running=true;phase=DISPENSING;phaseStart=now;lastLiveProgress=now;
}

void setup() {
  Serial.begin(115200);
  Wire.begin(LCD_SDA, LCD_SCL);
  rtcPresent=rtc.begin();
  rtcStorage=rtcStore.begin("feedrtc",false);
  Serial.printf("[RTC] detected=%d storage=%d\n",rtcPresent,rtcStorage);
  if(rtcStorage) {
    rtcJob=rtcStore.getString("job", "");
    pendingResultPayload=rtcStore.getString("result", "");
    String started=rtcStore.getString("started", "");
    if(started.length() && !pendingResultPayload.length()) {
      JsonDocument interrupted; interrupted["id"]=started; interrupted["result"]="failed";
      interrupted["note"]="Power interrupted; inspect feed; no automatic replay";
      serializeJson(interrupted,pendingResultPayload);
      rtcStore.putString("result",pendingResultPayload);
    }
  }

  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("ENRIQUEZ PIGGERY");
  lcd.setCursor(0, 1);
  lcd.print("WiFi: STARTING  ");
  delay(1000);
  // Initialize main container HX711
stockScale.begin(STOCK_DT, STOCK_SCK);
if (stockCalibrationFactor != 0.0f) {
    stockScale.set_scale(stockCalibrationFactor);
    stockScale.set_offset(stockTareOffset);
  } else {
    Serial.println("[STOCK] Calibration pending; stock upload disabled");
  }

// Tare only when the container is empty.
// Do not call tare() automatically with feed inside.
  Serial.println("\n=== ENRIQUEZ ESP32 BOOT / DIAGNOSTICS ===");
  Serial.printf("[DEVICE] %s\n", DEVICE_ID);
  Serial.printf("[SERVER] %s\n", SERVER);
  Serial.println("[SAFETY] Gates closed; relay off at boot");
  Serial.println("[SAFETY] Grouped Hog 1/2/3 commands; unverified routes blocked");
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
  configTime(0,0,"pool.ntp.org","time.google.com");
}
void updateFeedStockLevel() {
  if (stockCalibrationFactor == 0.0f) {
    feedStockValid = false;
    return;
  }

  if (millis() - lastFeedStockRead < 5000) {
    return;
  }

  lastFeedStockRead = millis();

  if (!stockScale.wait_ready_timeout(1000)) {
    feedStockValid = false;
    Serial.println("[STOCK] HX711 not responding");
    return;
  }

  // Assumes calibration factor produces kilograms.
  float weightKg = stockScale.get_units(5);

  if (!isfinite(weightKg) ||
      weightKg < -1.0 ||
      weightKg > STOCK_CAPACITY_KG + 10.0) {

    feedStockValid = false;
    Serial.println("[STOCK] Invalid weight");
    return;
  }

  feedStockKg = max(0.0f, weightKg);

  feedStockPercent = constrain(
    (feedStockKg / STOCK_CAPACITY_KG) * 100.0f,
    0.0f,
    100.0f
  );

  feedStockValid = true;

  Serial.printf(
    "[FEED STOCK] %.2f kg | %.1f%%\n",
    feedStockKg,
    feedStockPercent
  );
}

// Feed stock reporting reuses the SAME authenticated API client as the hogs.
// Only transmit while idle, so network delays do not interrupt dispensing.
void sendFeedStockToWebsite() {
  if (running || phase != IDLE || WiFi.status() != WL_CONNECTED) return;
  if (!feedStockValid || stockCalibrationFactor == 0.0f) return;
  if (millis() - lastFeedStockUpload < 30000UL) return;
  lastFeedStockUpload = millis();

  JsonDocument doc;
  doc["deviceId"] = DEVICE_ID;
  doc["weightKg"] = roundf(feedStockKg * 100.0f) / 100.0f;
  doc["capacityKg"] = STOCK_CAPACITY_KG;
  String payload, response;
  serializeJson(doc, payload);
  if (!postJson("/api/device/feed-stock", payload, response)) {
    Serial.printf("[STOCK] Upload failed: %s\n", response.c_str());
  } else {
    Serial.printf("[STOCK] Uploaded %.2f kg (%.1f%%)\n", feedStockKg, feedStockPercent);
  }
}

void serviceRtcSchedule() {
  if(!rtcPresent || !rtcStorage || running || pendingResultPayload.length()) return;
  if(WiFi.status()==WL_CONNECTED && millis()-lastRtcPoll>=3000UL) {
    lastRtcPoll=millis();
    String response;
    if(getJson(String("/api/device/rtc-next?deviceId=")+DEVICE_ID,response)) {
      JsonDocument d;
      if(!deserializeJson(d,response)) {
        uint32_t epoch=d["serverEpoch"] | 0UL;
        if(epoch>1700000000UL && (rtc.lostPower() || labs((long)rtc.now().unixtime()-(long)epoch)>5)) rtc.adjust(DateTime(epoch));
        if(!rtcJob.length() && d["command"].is<JsonObject>()) {
          String candidate; serializeJson(d["command"],candidate);
          if(rtcStore.putString("job",candidate)>0) {rtcJob=candidate; scheduleReceivedAt=millis(); Serial.println("[RTC] Schedule saved in flash");}
        }
        if(rtcJob.length()) {
          JsonDocument job; if(!deserializeJson(job,rtcJob)) {
            JsonDocument ack; ack["id"]=job["id"]; ack["deviceId"]=DEVICE_ID;
            String payload,reply; serializeJson(ack,payload); postJson("/api/device/rtc-ack",payload,reply);
          }
        }
      }
    }
  }
  if(!rtcJob.length() || rtc.lostPower()) return;
  JsonDocument job;
  if(deserializeJson(job,rtcJob)) return;
  uint32_t due=job["dueEpoch"] | 0UL, now=rtc.now().unixtime();
  if(!due || now<due) return;
  if(now>=due+60UL) {commandId=job["id"] | String(""); finishCommand("failed","RTC schedule missed; no late replay"); return;}
  if(cooldownStarted && millis()-lastFeedingFinishedAt<FEEDING_COOLDOWN_MS) return;
  Serial.println("[RTC] Scheduled feeding due");
  startCommand(job.as<JsonObject>());
}

void loop() {
  serviceRtcSchedule();
  // Stock reading/upload only when the feeder is idle.
  if (!running) {
    updateFeedStockLevel();
    sendFeedStockToWebsite();
  }
  updateWifiLCD();
  updatePirMonitoring();
  flushPirQueue();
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
  if(!running && !rtcJob.length() && pendingResultPayload.length()==0 &&
     (!cooldownStarted || now-lastFeedingFinishedAt>=FEEDING_COOLDOWN_MS) &&
     now-lastPoll>=POLL_MS) {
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
  if(!running) {
    // Enforce the CLOSED commands while no feeding is in progress.
    // Does not guarantee physical closure if servo horns/angles are miscalibrated.
    static unsigned long lastIdleClose = 0;
    if (now - lastIdleClose >= 3000UL) {
      lastIdleClose = now;
      safeClose();
    }
    return;
  }
  if(phase==DISPENSING) {
    bool anyActive=false;
    // First evaluate every selected Hog; no network I/O while gates are open.
    for(int i=0;i<3;i++) if(hog[i].enabled && hog[i].active) {
      unsigned long elapsed=millis()-hog[i].started;
      if(hog[i].backup) {
        hog[i].grams=fminf(hog[i].target,elapsed*hog[i].backupGramsPerSecond/1000.0f);
        if(hog[i].grams>=hog[i].target) hog[i].reason="target_reached";
      } else if(millis()-lastSensorRead[i]>=SENSOR_READ_INTERVAL_MS) {
        lastSensorRead[i]=millis();
        if(!scale[i].is_ready()) {
          if(millis()-lastValidWeight[i]>HX_SAMPLE_TIMEOUT_MS) hog[i].reason="sensor_fault";
        } else {
          float measured=scale[i].get_units(1)*1000.0f;
          if(!isfinite(measured) || measured < -100 || measured > 5500) hog[i].reason="sensor_fault";
          else {
            lastValidWeight[i]=millis();
            hog[i].grams=fmaxf(0,measured);
            if(hog[i].grams>=hog[i].target) hog[i].reason="target_reached";
          }
        }
      }
      if(hog[i].reason.length()==0 && elapsed>=DISPENSE_TIMEOUT_MS[i]) hog[i].reason="timeout";
      if(hog[i].reason.length()) {
        hog[i].active=false;hog[i].duration=elapsed;
        dispense[i].write(DISPENSE_CLOSED_DEG[i]);
        if(hog[i].reason=="sensor_fault") cycleFailed=true;
      } else anyActive=true;
    }
   

// Stop all hogs only when a shared or critical fault occurs.
// Individual timeout or target_reached must not cancel other hogs.

bool criticalFault = false;

for (int i = 0; i < 3; i++) {
  if (hog[i].enabled && hog[i].reason == "sensor_fault") {
    criticalFault = true;
  }
}

if (criticalFault) {
  digitalWrite(RELAY_PIN, RELAY_OFF);

  for (int i = 0; i < 3; i++) {
    if (hog[i].active) {
      hog[i].active = false;
      hog[i].duration = millis() - hog[i].started;
      hog[i].reason = "cancelled";
      dispense[i].write(DISPENSE_CLOSED_DEG[i]);
    }
  }

  for (int i = 0; i < 3; i++) {
    if (hog[i].enabled && hog[i].reason == "sensor_fault") {
      notifyHog(
        i,
        "hx711_fault",
        "HX711 failed DURING dispensing; stopped without timed restart"
      );
    }
  }

  finishCycle();
  return;
}

    if(!anyActive) {
      digitalWrite(RELAY_PIN,RELAY_OFF);
      phase=WAIT_SERVO1_CLOSED;phaseStart=millis();
      Serial.println("[ALL HOGS] Dispense complete; relay OFF; wait 5 seconds before release");
      sendLiveProgress("WAIT_RELEASE",false);
    }
} else if (phase == WAIT_SERVO1_CLOSED) {

  // Main relay must be OFF before releasing
  digitalWrite(RELAY_PIN, RELAY_OFF);

  // Wait 5 seconds after main relay turns OFF
  if (millis() - phaseStart >= 5000UL) {

    for (int i = 0; i < 3; i++) {

      hog[i].released = hog[i].enabled &&
        (hog[i].reason == "target_reached" ||
         hog[i].reason == "timeout");

      if (hog[i].released) {

        if (hog[i].reason == "timeout") {
          cycleFailed = true;

          Serial.printf(
            "[WARNING] Hog %d timeout. Target weight not confirmed.\n",
            i + 1
          );
        }

        releaseGate[i].write(RELEASE_OPEN_DEG[i]);

        Serial.printf(
          "[RELEASE] Hog %d OPEN - %s\n",
          i + 1,
          hog[i].reason.c_str()
        );
      }
    }

    phase = RELEASING;
    phaseStart = millis();

    Serial.println("[RELEASE] Main relay OFF, 4-second timer started");
  }

} else if (phase == RELEASING) {

  // Close release gates after 4 seconds
  if (millis() - phaseStart >= RELEASE_MS) {

    for (int i = 0; i < 3; i++) {
      if (hog[i].enabled) {
        releaseGate[i].write(RELEASE_CLOSED_DEG[i]);
      }
    }

    for (int i = 0; i < 3; i++) {
      if (!hog[i].enabled) continue;

      if (hog[i].released) {
        beginPirMonitoring(i);
      }

      if (hog[i].backup) {

        notifyHog(
          i,
          "backup_completed",
          "Timed backup completed: " +
          String(hog[i].duration) +
          " ms, estimated " +
          String((int)hog[i].grams) +
          " g; actual weight NOT verified"
        );

      } else if (!scale[i].wait_ready_timeout(HX_SAMPLE_TIMEOUT_MS)) {

        hog[i].reason = "sensor_fault";
        cycleFailed = true;

        notifyHog(
          i,
          "hx711_fault",
          "HX711 unavailable during discharge verification"
        );

      } else {

        float remaining = scale[i].get_units(1) * 1000.0f;

        if (!isfinite(remaining) || remaining < -100 || remaining > 5500) {
          hog[i].reason = "sensor_fault";
          cycleFailed = true;
          notifyHog(i, "hx711_fault", "Invalid weight during discharge verification");
        } else if (remaining > EMPTY_TRAY_THRESHOLD_G) {

          // Preserve the dispensing result; release is a separate warning.
          hog[i].dischargeWarning = true;
          Serial.printf("[WARNING] Hog %d release unverified; remaining %.1f g\n", i+1, remaining);
          notifyHog(i, "discharge_unverified",
            "Release unverified; inspect weighing tray. Dispensing result: " + hog[i].reason);
        }
      }
    }

    finishCycle();
  }
}
}