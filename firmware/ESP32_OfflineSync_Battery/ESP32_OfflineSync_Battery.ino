#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <LittleFS.h>
#include <time.h>
#include <Wire.h>
#include <SPI.h>
#include <MFRC522.h>
#include <RTClib.h>

const char* WIFI_SSID = "REPLACE_WITH_WIFI_NAME";
const char* WIFI_PASSWORD = "REPLACE_WITH_WIFI_PASSWORD";
const char* API_SYNC_URL = "https://YOUR_PUBLIC_DOMAIN/api/device/sync";
const char* DEVICE_TOKEN = "REPLACE_WITH_THE_SAME_LONG_ESP32_SYNC_TOKEN_FROM_SERVER_ENV";
const char* DEVICE_ID = "enriquez-feeder-01";
const char* FIRMWARE_VERSION = "offline-sync-rfid-rtc-1.1.0";

// RFID RC522 wiring defaults for a common ESP32 DevKit. Verify your exact board.
static constexpr uint8_t RFID_SS_PIN = 5;
// DS3231 I2C defaults: SDA=21, SCL=22. RC522 RST uses GPIO 27 to avoid conflict.
static constexpr uint8_t I2C_SDA_PIN = 21;
static constexpr uint8_t I2C_SCL_PIN = 22;
static constexpr uint8_t RFID_RST_PIN = 27;
MFRC522 rfid(RFID_SS_PIN, RFID_RST_PIN);
RTC_DS3231 rtc;
bool rtcAvailable = false;
bool rfidAvailable = false;
String lastAuthorizedUid = "";
String lastAuthorizedAnimalId = "";
unsigned long lastCardScanMs = 0;
const unsigned long CARD_DEBOUNCE_MS = 2500;

// Replace these example UIDs with the actual UIDs printed in Serial Monitor.
// UID is an identifier, NOT cryptographic proof; keep the device physically secure.
struct AuthorizedCard { const char* uid; const char* animalId; };
const AuthorizedCard AUTHORIZED_CARDS[] = {
  {"REPLACE_UID_1", "animal-001"},
  {"REPLACE_UID_2", "animal-002"}
};
const size_t AUTHORIZED_CARD_COUNT = sizeof(AUTHORIZED_CARDS) / sizeof(AUTHORIZED_CARDS[0]);

// Paste the correct CA root certificate for the HTTPS host here.
// Obtain it from your hosting provider / certificate chain. Do not ship with
// certificate validation disabled. A placeholder intentionally prevents sync.
static const char* ROOT_CA = R"CERT(
-----BEGIN CERTIFICATE-----
PASTE_THE_VALID_ROOT_CA_CERTIFICATE_FOR_YOUR_HOST_HERE
-----END CERTIFICATE-----
)CERT";

// Optional battery voltage divider: battery positive -> 100k resistor -> ADC pin;
// ADC pin -> 27k resistor -> GND. Battery negative and ESP32 GND must share ground.
// This ratio is only a starting point; calibrate against a multimeter.
static const int BATTERY_ADC_PIN = 34;
static const float DIVIDER_R_TOP_OHMS = 100000.0f;
static const float DIVIDER_R_BOTTOM_OHMS = 27000.0f;
static const float ADC_REFERENCE_VOLTS = 3.3f;
static const float ADC_FULL_SCALE = 4095.0f;
static const float BATTERY_CALIBRATION_FACTOR = 1.00f;
static const bool BATTERY_DIVIDER_INSTALLED = false; // Set true only after wiring and calibration.

const char* QUEUE_FILE = "/offline_queue.json";
const unsigned long WIFI_RETRY_MS = 10000;
const unsigned long SYNC_INTERVAL_MS = 15000;
unsigned long lastWifiAttempt = 0;
unsigned long lastSyncAttempt = 0;

String newEventId() {
  // Unique enough for a single device queue; stable ID is persisted with event.
  uint64_t chip = ESP.getEfuseMac();
  uint32_t rnd = esp_random();
  char id[40];
  snprintf(id, sizeof(id), "%08lx%08lx%08lx", (unsigned long)(chip >> 32), (unsigned long)chip, (unsigned long)rnd);
  return String(id);
}

bool loadQueue(JsonDocument& doc) {
  if (!LittleFS.exists(QUEUE_FILE)) { doc.to<JsonArray>(); return true; }
  File f = LittleFS.open(QUEUE_FILE, "r");
  if (!f) return false;
  DeserializationError err = deserializeJson(doc, f);
  f.close();
  if (err || !doc.is<JsonArray>()) { Serial.println("Offline queue unreadable; not overwriting it automatically."); return false; }
  return true;
}

bool saveQueue(JsonDocument& doc) {
  String temp = "/offline_queue.tmp";
  File f = LittleFS.open(temp, "w");
  if (!f) return false;
  if (serializeJson(doc, f) == 0) { f.close(); LittleFS.remove(temp); return false; }
  f.flush(); f.close();
  LittleFS.remove(QUEUE_FILE);
  return LittleFS.rename(temp, QUEUE_FILE);
}

size_t pendingEventCount() {
  JsonDocument doc;
  if (!loadQueue(doc)) return 0;
  return doc.is<JsonArray>() ? doc.as<JsonArray>().size() : 0;
}

String isoTimestamp() {
  // Prefer the battery-backed DS3231 so timestamps remain available without Wi-Fi.
  if (rtcAvailable) {
    DateTime now = rtc.now();
    char buf[25];
    snprintf(buf, sizeof(buf), "%04d-%02d-%02dT%02d:%02d:%02d+08:00", now.year(), now.month(), now.day(), now.hour(), now.minute(), now.second());
    return String(buf); // Philippines local time (UTC+08:00); change offset if deployed elsewhere.
  }
  // Fallback to network time only if the RTC is not detected.
  struct tm timeinfo;
  if (!getLocalTime(&timeinfo, 50)) return String("");
  char buf[30];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
  return String(buf);
}

String readCardUid() {
  String uid;
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) uid += "0";
    uid += String(rfid.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();
  return uid;
}

bool lookupAuthorizedCard(const String& uid, String& animalId) {
  for (size_t i = 0; i < AUTHORIZED_CARD_COUNT; i++) {
    String configuredUid = String(AUTHORIZED_CARDS[i].uid);
    configuredUid.toUpperCase();
    if (configuredUid != "REPLACE_UID_1" && configuredUid != "REPLACE_UID_2" && uid == configuredUid) {
      animalId = AUTHORIZED_CARDS[i].animalId;
      return true;
    }
  }
  return false;
}

void handleRFID() {
  if (!rfidAvailable || !rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  String uid = readCardUid();
  if (millis() - lastCardScanMs < CARD_DEBOUNCE_MS && uid == lastAuthorizedUid) {
    rfid.PICC_HaltA(); rfid.PCD_StopCrypto1(); return;
  }
  lastCardScanMs = millis();
  String animalId;
  if (lookupAuthorizedCard(uid, animalId)) {
    lastAuthorizedUid = uid;
    lastAuthorizedAnimalId = animalId;
    Serial.printf("RFID AUTHORIZED: UID=%s animalId=%s timestamp=%s\n", uid.c_str(), animalId.c_str(), isoTimestamp().c_str());
    // Your motor/load-cell integration must check lastAuthorizedUid is not empty
    // before dispensing, then call queueDispenseRecord(...) after measurement.
  } else {
    lastAuthorizedUid = "";
    lastAuthorizedAnimalId = "";
    Serial.printf("RFID DENIED: UID=%s. Add this UID to AUTHORIZED_CARDS only if approved.\n", uid.c_str());
  }
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}

float readBatteryVoltage() {
  if (!BATTERY_DIVIDER_INSTALLED) return NAN;
  uint32_t mv = analogReadMilliVolts(BATTERY_ADC_PIN);
  float adcVolts = ((float)mv / 1000.0f);
  float batteryVolts = adcVolts * (DIVIDER_R_TOP_OHMS + DIVIDER_R_BOTTOM_OHMS) / DIVIDER_R_BOTTOM_OHMS;
  return batteryVolts * BATTERY_CALIBRATION_FACTOR;
}

// Call this from the actual, calibrated dispensing code once a dispensing
// measurement is complete. amountGrams must be the measured amount dispensed,
// not an assumed amount and not an individual pig's consumption.
bool queueDispenseRecord(const char* tray, float amountGrams, float targetGrams = NAN) {
  if (!isfinite(amountGrams) || amountGrams < 0 || amountGrams > 100000) return false;
  JsonDocument doc;
  if (!loadQueue(doc)) return false;
  JsonObject event = doc.to<JsonArray>().add<JsonObject>();
  event["eventId"] = newEventId();
  event["timestamp"] = isoTimestamp();
  event["tray"] = tray ? tray : "unspecified";
  event["amountGrams"] = amountGrams;
  if (isfinite(targetGrams) && targetGrams >= 0) event["targetGrams"] = targetGrams;
  event["deviceId"] = DEVICE_ID;
  if (lastAuthorizedUid.length()) event["rfidUid"] = lastAuthorizedUid;
  if (lastAuthorizedAnimalId.length()) event["animalId"] = lastAuthorizedAnimalId;
  if (rtcAvailable) event["timestampSource"] = "DS3231_RTC";
  else event["timestampSource"] = "network-time-or-estimated";
  if (!saveQueue(doc)) { Serial.println("Failed to persist event to LittleFS."); return false; }
  Serial.printf("Event safely queued locally. Pending=%u\n", (unsigned)pendingEventCount());
  return true;
}

bool validTlsConfigured() {
  return String(ROOT_CA).indexOf("PASTE_THE_VALID_ROOT_CA") < 0;
}

bool syncQueue() {
  if (WiFi.status() != WL_CONNECTED) return false;
  if (!validTlsConfigured()) { Serial.println("Sync paused: install the HTTPS host root CA certificate first."); return false; }
  JsonDocument queueDoc;
  if (!loadQueue(queueDoc)) return false;
  JsonArray queue = queueDoc.as<JsonArray>();
  if (queue.isNull()) return false;

  JsonDocument payload;
  payload["deviceId"] = DEVICE_ID;
  JsonArray events = payload["events"].to<JsonArray>();
  size_t sent = 0;
  for (JsonVariant v : queue) {
    if (sent >= 50) break;
    events.add(v);
    sent++;
  }
  payload["status"]["firmwareVersion"] = FIRMWARE_VERSION;
  payload["status"]["pendingEvents"] = queue.size();
  payload["status"]["rssi"] = WiFi.RSSI();
  payload["status"]["rtcAvailable"] = rtcAvailable;
  payload["status"]["rfidAvailable"] = rfidAvailable;
  if (rtcAvailable) payload["status"]["rtcTime"] = isoTimestamp();
  float battery = readBatteryVoltage();
  if (isfinite(battery)) payload["status"]["batteryVoltage"] = battery;
  // Do not report backupPowerActive unless a real mains-presence sensor is installed.

  String body;
  serializeJson(payload, body);
  WiFiClientSecure tls;
  tls.setCACert(ROOT_CA);
  HTTPClient http;
  http.setTimeout(10000);
  if (!http.begin(tls, API_SYNC_URL)) return false;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Token", DEVICE_TOKEN);
  int code = http.POST(body);
  String response = http.getString();
  http.end();
  if (code < 200 || code >= 300) {
    Serial.printf("Sync failed (HTTP %d). Keeping local queue.\n", code);
    return false;
  }

  JsonDocument ack;
  if (deserializeJson(ack, response) || ack["ok"] != true) {
    Serial.println("Invalid sync acknowledgement; keeping local queue.");
    return false;
  }
  JsonArray accepted = ack["acceptedEventIds"].as<JsonArray>();
  if (accepted.isNull()) return false;

  // Remove only event IDs explicitly acknowledged by the server.
  JsonDocument current;
  if (!loadQueue(current)) return false;
  JsonArray oldQueue = current.as<JsonArray>();
  JsonDocument remainingDoc;
  JsonArray remaining = remainingDoc.to<JsonArray>();
  for (JsonVariant ev : oldQueue) {
    String id = ev["eventId"] | "";
    bool wasAccepted = false;
    for (JsonVariant acceptedId : accepted) {
      if (id == String(acceptedId.as<const char*>())) { wasAccepted = true; break; }
    }
    if (!wasAccepted) remaining.add(ev);
  }
  if (!saveQueue(remainingDoc)) { Serial.println("Could not save post-sync queue; retained data should be reviewed."); return false; }
  Serial.printf("Sync acknowledged %u event(s); remaining=%u\n", (unsigned)accepted.size(), (unsigned)remaining.size());
  return true;
}

void connectWiFiIfNeeded() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiAttempt < WIFI_RETRY_MS) return;
  lastWifiAttempt = millis();
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.println("Attempting Wi-Fi reconnect; local events remain queued while offline.");
}

void setup() {
  Serial.begin(115200);
  delay(300);
  analogReadResolution(12);
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  if (rtc.begin()) {
    rtcAvailable = true;
    if (rtc.lostPower()) {
      Serial.println("RTC lost power; setting DS3231 from compile time. Set the correct local time before deployment.");
      rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
    }
    Serial.println("DS3231 RTC detected.");
  } else {
    Serial.println("WARNING: DS3231 RTC not detected. Timestamp fallback requires network time.");
  }
  SPI.begin();
  rfid.PCD_Init();
  byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  rfidAvailable = (version != 0x00 && version != 0xFF);
  Serial.println(rfidAvailable ? "MFRC522 RFID reader detected. Scan an approved card." : "WARNING: MFRC522 RFID reader not detected.");
  if (!LittleFS.begin(true)) {
    Serial.println("LittleFS mount failed; offline persistence is unavailable. Do not operate as if buffering works.");
  }
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.println("ESP32 RFID + DS3231 RTC + offline queue/sync template started.");
}

void loop() {
  handleRFID();
  connectWiFiIfNeeded();
  if (WiFi.status() == WL_CONNECTED && millis() - lastSyncAttempt >= SYNC_INTERVAL_MS) {
    lastSyncAttempt = millis();
    syncQueue();
  }
  delay(100);
}
