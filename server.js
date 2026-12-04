require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const morgan = require('morgan');
const admin = require('firebase-admin');
const path = require('path');
const { analyze: analyzeFeeding } = require('./rbad');
const app = express();
const PORT = Number(process.env.PORT || 3000);
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
const standardJson = express.json({ limit: '100kb' });
const backupJson = express.json({ limit: '3mb' });
app.use((req,res,next)=>(req.method==='POST' && ['/api/history-backup/preview','/api/history-backup/restore'].includes(req.path) ? backupJson : standardJson)(req,res,next));
app.use(morgan('dev'));
app.use('/api/device', (_req,res,next)=>{res.set('Cache-Control','no-store');next();});
let firebaseReady = false;
let db = null;
try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON && process.env.FIREBASE_DATABASE_URL) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount), databaseURL: process.env.FIREBASE_DATABASE_URL });
    db = admin.database();
    firebaseReady = true;
  } else {
    console.warn('Firebase is not configured. Copy .env.example to .env and add your Firebase values.');
  }
} catch (err) {
  console.error('Firebase initialization failed:', err.message);
}
const paths = {
  records: process.env.DB_FEEDING_RECORDS_PATH || 'feedingRecords',
  stock: process.env.DB_FEED_STOCK_PATH || 'feedStock',
  device: process.env.DB_DEVICE_STATUS_PATH || 'deviceStatus',
  schedules: process.env.DB_SCHEDULES_PATH || 'feedingSchedules',
  anomalies: process.env.DB_ANOMALIES_PATH || 'anomalies',
  notifications: process.env.DB_NOTIFICATIONS_PATH || 'notifications',
  trays: process.env.DB_TRAY_DISTRIBUTION_PATH || 'trayDistribution',
  commands: process.env.DB_COMMANDS_PATH || 'deviceCommands',
  audit: process.env.DB_ACTIVITY_LOG_PATH || 'activityLog',
  deviceConfig: process.env.DB_DEVICE_CONFIG_PATH || 'deviceConfig'
};
function requireFirebase(req, res, next) {
  if (!firebaseReady || !db) return res.status(503).json({ error: 'Firebase is not configured. Set the server environment variables first.' });
  next();
}
function readCookie(req, name) {
  const header = req.headers.cookie || '';
  const prefix = `${name}=`;
  for (const part of header.split(';')) {
    const item = part.trim();
    if (item.startsWith(prefix)) return decodeURIComponent(item.slice(prefix.length));
  }
  return '';
}
function setAuthCookie(res, sessionCookie, rememberMe) {
  const parts = [`enriquez_session=${encodeURIComponent(sessionCookie)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  if (rememberMe) parts.push(`Max-Age=${60 * 60 * 24 * 14}`);
  res.setHeader('Set-Cookie', parts.join('; '));
}
function clearAuthCookie(res) {
  const parts = ['enriquez_session=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}
async function createLoginSession(res, idToken, rememberMe) {
  const expiresIn = rememberMe ? 14 * 24 * 60 * 60 * 1000 : 5 * 60 * 60 * 1000;
  const sessionCookie = await admin.auth().createSessionCookie(idToken, { expiresIn });
  setAuthCookie(res, sessionCookie, Boolean(rememberMe));
}
async function requireUser(req, res, next) {
  const sessionCookie = readCookie(req, 'enriquez_session');
  if (!sessionCookie) return res.status(401).json({ error: 'Please sign in to continue.' });
  try {
    req.user = await admin.auth().verifySessionCookie(sessionCookie, true);
    next();
  } catch (_) {
    clearAuthCookie(res);
    return res.status(401).json({ error: 'Your session is invalid or expired. Please sign in again.' });
  }
}
const protectedApi = [requireFirebase, requireUser];
async function requireOwnerAdmin(req, res, next) {
  try {
    if (!firebaseReady || !db) return res.status(503).json({ error: 'Firebase is not configured.' });
    const snap = await db.ref(`userRoles/${req.user.uid}`).get();
    const assignedRole = snap.val();
    if (!['Farm Owner', 'Admin', 'Farm Owner/Admin'].includes(assignedRole)) return res.status(403).json({ error: 'Only an assigned Farm Owner or Admin can perform this action.' });
    req.userRole = assignedRole;
    next();
  } catch (err) { return res.status(500).json({ error: 'Could not verify account role.' }); }
}
async function requireKnownRole(req, res, next) {
  try {
    const snap = await db.ref(`userRoles/${req.user.uid}`).get();
    const role = normalizeRole(snap.val()) || (snap.val() === 'Farm Owner/Admin' ? 'Admin' : null);
    if (!role) return res.status(403).json({ error: 'Your account has no valid assigned role. Ask an Admin to review it.' });
    req.userRole = role;
    next();
  } catch (err) { return res.status(500).json({ error: 'Could not verify account role.' }); }
}
async function requireAdmin(req, res, next) {
  try {
    const snap = await db.ref(`userRoles/${req.user.uid}`).get();
    const role = normalizeRole(snap.val()) || (snap.val() === 'Farm Owner/Admin' ? 'Admin' : null);
    if (role !== 'Admin') return res.status(403).json({ error: 'Only an assigned Admin can perform this action.' });
    req.userRole = 'Admin';
    next();
  } catch (err) { return res.status(500).json({ error: 'Could not verify Admin role.' }); }
}
// Server-enforced RBAC: never trust role values supplied by the browser.
const ROLE_PERMISSIONS = Object.freeze({
  Admin: new Set(['dashboard','anomaly','schedules','records','device','alerts','device-settings','settings']),
  'Farm Owner': new Set(['dashboard','anomaly','schedules','records','device','alerts','settings']),
  'Farm Worker': new Set(['dashboard','schedules','alerts','settings'])
});
function allowRoles(...allowed) {
  return async (req,res,next) => {
    try {
      const snap = await db.ref(`userRoles/${req.user.uid}`).get();
      const stored = snap.val();
      const role = stored === 'Farm Owner/Admin' ? 'Admin' : normalizeRole(stored);
      if (!role || !allowed.includes(role)) return res.status(403).json({error:'Access restricted for your assigned role.'});
      req.userRole = role;
      next();
    } catch (_) { return res.status(500).json({error:'Could not verify access permissions.'}); }
  };
}
const accessRequests = require('./access-requests');
async function workerGrants(uid) { return accessRequests.grants(db, uid); }
function featureReaders(feature) {
  return async (req,res,next) => {
    res.set('Cache-Control','no-store');
    try {
      const stored=(await db.ref('userRoles').child(req.user.uid).get()).val();
      const role=stored==='Farm Owner/Admin'?'Admin':normalizeRole(stored);
      if (!ROLE_PERMISSIONS[role]?.has(feature) && !(role==='Farm Worker' && (await workerGrants(req.user.uid)).includes(feature))) return res.status(403).json({error:'Access restricted for your assigned role.'});
      req.userRole=role; next();
    } catch(e) {res.status(503).json({error:'Could not verify access permissions.'});}
  };
}
const anomalyReaders = featureReaders('anomaly');
const ownerOrAdmin = allowRoles('Farm Owner','Admin');
const scheduleManagers = allowRoles('Admin','Farm Owner','Farm Worker');
const adminOnly = allowRoles('Admin');
async function writeActivity(req, action, entity, details = {}) {
  const role = req.userRole || normalizeRole((await db.ref(`userRoles/${req.user.uid}`).get()).val()) || 'Farm Worker';
  const actor = {
    uid: req.user.uid,
    name: req.user.name || req.user.displayName || (req.user.email ? req.user.email.split('@')[0] : 'User'),
    email: req.user.email || '',
    role: role === 'Farm Owner/Admin' ? 'Admin' : role
  };
  const entry = { action, entity, details, actor, actorUid: actor.uid, actorName: actor.name, actorEmail: actor.email, actorRole: actor.role, timestamp: new Date().toISOString() };
  const ref = db.ref(paths.audit).push();
  await ref.set(entry);
  return entry;
}
const read = async (key) => (await db.ref(paths[key]).get()).val();
const objectValues = value => {
  if (!value) return [];
  if (Array.isArray(value)) return Object.entries(value).filter(([,v])=>v!=null).map(([id,item])=>({...item,id,storageKey:id}));
  if (typeof value === 'object') return Object.entries(value).map(([id, item]) => ({ ...(item && typeof item === 'object' ? item : { value: item }), id, storageKey:id }));
  return [];
};
// Device is considered online only while its heartbeat is fresh.
// ESP32 firmware sends a heartbeat every 10 seconds.
const DEVICE_OFFLINE_AFTER_MS = 35000;
function liveDeviceStatus(raw) {
  const device = raw && typeof raw === 'object' ? raw : {};
  const lastSeen = device.lastSeen || device.last_seen || device.updatedAt || device.timestamp || null;
  const timestamp = lastSeen ? Date.parse(String(lastSeen)) : NaN;
  const age = Date.now() - timestamp;
  const online = Number.isFinite(timestamp) && age >= -30000 && age < DEVICE_OFFLINE_AFTER_MS;
  return { ...device, online, status: online ? 'Online' : 'Offline', lastSeen };
}
const outageMonitor = () => require('./outage-monitor').createMonitor(db, paths, dispatchHostedPush);
async function checkOutage() {
  if (!firebaseReady) return;
  await outageMonitor().check((await db.ref(paths.device).get()).val());
}
// External scheduler must call this endpoint independently of the farm connection.
app.get('/api/outage-monitor', requireFirebase, async (req,res)=>{
  res.set('Cache-Control','no-store');
  const secret=process.env.CRON_SECRET;
  if (!secret || secret.length<24 || !safeTokenMatch(req.get('authorization'),`Bearer ${secret}`)) return res.status(401).json({error:'Unauthorized'});
  try { await checkOutage(); res.json({ok:true}); }
  catch(e){console.error('[OUTAGE]',e.message);res.status(500).json({error:'Monitor failed'});}
});
if (!process.env.VERCEL && require.main===module) setInterval(()=>checkOutage().catch(e=>console.error('[OUTAGE]',e.message)),15000).unref();
const numeric = value => Number.isFinite(Number(value)) ? Number(value) : null;
const pick = (obj, keys) => { for (const key of keys) if (obj && obj[key] !== undefined && obj[key] !== null) return obj[key]; return null; };
// ESP32 sync endpoint: protected by a dedicated device token, not a browser session.
// Firmware retries queued events using stable eventId values; writes are idempotent.
const crypto = require('crypto');
function safeTokenMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
app.post('/api/device/sync', requireFirebase, async (req, res) => {
  const expected = process.env.ESP32_SYNC_TOKEN;
  const provided = req.get('x-device-token') || '';
  if (!expected || expected.length < 24) return res.status(503).json({ error: 'Device sync is not configured. Set a long random ESP32_SYNC_TOKEN in .env.' });
  if (!safeTokenMatch(provided, expected)) return res.status(401).json({ error: 'Device authentication failed.' });
  try {
    const body = req.body || {};
    const deviceId = String(body.deviceId || '').trim();
    const events = Array.isArray(body.events) ? body.events : [];
    const status = body.status && typeof body.status === 'object' ? body.status : {};
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(deviceId)) return res.status(400).json({ error: 'A valid deviceId is required.' });
    if (deviceId !== (process.env.ESP32_DEVICE_ID || 'hog-controller-01')) return res.status(403).json({ error: 'Unrecognized device ID.' });
    if (events.length > 50) return res.status(413).json({ error: 'Send at most 50 queued events per batch.' });
    const accepted = [];
    for (const event of events) {
      const eventId = String(event?.eventId || '');
      if (!/^[A-Za-z0-9_-]{8,100}$/.test(eventId)) return res.status(400).json({ error: 'Each event requires a stable eventId (8–100 safe characters).' });
      const suppliedTimestamp = String(event.timestamp || '');
      const timestampIsValid = Boolean(suppliedTimestamp && Number.isFinite(Date.parse(suppliedTimestamp)));
      const receivedAt = new Date().toISOString();
      const amountGrams = Number(event.amountGrams);
      if (!Number.isFinite(amountGrams) || amountGrams < 0 || amountGrams > 100000) return res.status(400).json({ error: `Invalid amountGrams for event ${eventId}.` });
      const record = {
        eventId, deviceId, timestamp: timestampIsValid ? suppliedTimestamp : receivedAt,
        timestampEstimated: !timestampIsValid,
        tray: String(event.tray || 'unspecified').slice(0, 40),
        ...(typeof event.rfidUid === 'string' && /^[A-Fa-f0-9]{4,32}$/.test(event.rfidUid) ? { rfidUid: event.rfidUid.toUpperCase() } : {}),
        ...(typeof event.animalId === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(event.animalId) ? { animalId: event.animalId } : {}),
        ...(typeof event.timestampSource === 'string' ? { timestampSource: event.timestampSource.slice(0, 40) } : {}),
        dispensedWeightKg: Number((amountGrams / 1000).toFixed(3)),
        amountGrams,
        source: 'esp32-offline-sync',
        syncedAt: receivedAt,
        ...(event.targetGrams != null && Number.isFinite(Number(event.targetGrams)) ? { targetWeightKg: Number((Number(event.targetGrams) / 1000).toFixed(3)) } : {})
      };
      // RBAD extension: new firmware sends kind=feeding_progress or feeding_complete.
      // Legacy events without kind continue to behave exactly as before.
      const kind = String(event.kind || '');
      if (kind === 'feeding_progress' || kind === 'feeding_complete') {
        const hog = Number(event.hog);
        if (!Number.isInteger(hog) || hog < 1 || hog > 3) return res.status(400).json({ error: 'RBAD events require hog 1, 2, or 3.' });
        if (typeof event.targetGrams !== 'number' || !Number.isFinite(event.targetGrams) || event.targetGrams <= 0 || event.targetGrams > 100000) return res.status(400).json({ error: 'RBAD requires a valid targetGrams number.' });
        if (typeof event.amountGrams !== 'number' || !Number.isFinite(event.amountGrams) || event.amountGrams < 0 || event.amountGrams > 100000) return res.status(400).json({ error: 'RBAD requires a valid amountGrams number.' });
        if (kind === 'feeding_complete' && !['target_reached','timeout','sensor_fault','cancelled','manual_stop','discharge_unverified'].includes(event.endReason)) {
          // Firmware v2 reports a descriptive success note rather than a canonical reason.
          if (typeof event.endReason === 'string' && /target reached/i.test(event.endReason)) {
            event.endReason = 'target_reached';
          } else return res.status(400).json({ error: 'Completed RBAD events require a valid endReason.' });
        }
        const estimated=event.estimated===true || event.dispensingMode==='estimated_time_backup';
        const alerts = estimated ? [] : analyzeFeeding(event);
        const statusName = kind === 'feeding_progress' ? 'DISPENSING' : alerts.length ? 'ANOMALY' : event.endReason === 'target_reached' ? 'TARGET_REACHED' : 'STOPPED';
        const state = { hog, deviceId, eventId, sessionId: String(event.sessionId || '').slice(0,80), status:statusName,
          targetGrams:event.targetGrams, actualGrams:estimated?null:event.amountGrams, estimatedGrams:estimated?event.amountGrams:null, estimated, dispensingMode:estimated?'estimated_time_backup':'measured_hx711', endReason:kind==='feeding_complete'?event.endReason:null,
          gateCommand: String(event.gateCommand || 'unknown').slice(0,20), updatedAt:receivedAt, timestamp:record.timestamp,
          motionSeen: event.pir?.valid===true ? event.pir.motionSeen===true : null, anomalyCount:alerts.length };
        // One atomic multi-location update for state, record, and deterministic alert keys.
        const updates = {};
        updates[`feedingStatus/hog${hog}`] = state;
        if (kind === 'feeding_complete') {
          updates[`${paths.records}/${eventId}`] = {...record, hog, kind, endReason:event.endReason, anomalyStatus:statusName, estimated, dispensingMode:estimated?'estimated_time_backup':'measured_hx711', dispensedWeightKg:estimated?null:record.dispensedWeightKg, estimatedWeightKg:estimated?record.dispensedWeightKg:null,
            dispenseDurationMs:Number.isFinite(event.dispenseDurationMs)?event.dispenseDurationMs:null};
          for (const alert of alerts) updates[`${paths.anomalies}/${eventId}_${alert.rule}`] = {
            ...alert, eventId, deviceId, hog, timestamp:receivedAt, status:'Open',
            sessionId:state.sessionId
          };
        }
        await db.ref().update(updates);
        const measuredSuccess = kind === 'feeding_complete' && !estimated && event.endReason === 'target_reached';
        if (measuredSuccess) {
          const key = `feeding_success_${eventId}`;
          const title = `Hog ${hog} — Feeding Completed`;
          const message = `Target: ${(event.targetGrams/1000).toFixed(3)} kg. Measured: ${(event.amountGrams/1000).toFixed(3)} kg. Target reached.${event.dischargeWarning===true?' Release unverified; inspect tray.':''}`;
          const notice = {title,message,type:'success',hog,eventId,sessionId:state.sessionId,timestamp:receivedAt,source:'esp32',kind:'feeding_success'};
          const tx = await db.ref(`${paths.notifications}/${key}`).transaction(old=>old===null?notice:undefined,undefined,false);
          if (tx.committed) await dispatchHostedPush('notification:'+key,title,message,'success');
        }
        if (kind === 'feeding_complete' && process.env.VERCEL) {
          for (const alert of alerts) await dispatchHostedPush('anomaly:'+eventId+'_'+alert.rule, alert.title||'Feeding anomaly', alert.message||alert.description||alert.rule||'Check System Alerts.');
          if (!measuredSuccess) await dispatchHostedPush('feeding:'+eventId, event.endReason==='target_reached'?'Feeding completed':'Feeding stopped', `Hog ${hog}: ${event.endReason}`);
        }
      } else {
        // Preserve original offline-sync behavior for older firmware.
        await db.ref(`${paths.records}/${eventId}`).set(record);
      }
      accepted.push(eventId);
    }
    const now = new Date().toISOString();
    const safeStatus = {
      deviceId, online: true, status: 'Online', lastSeen: now,
      lastSyncAt: now, lastSyncCount: accepted.length,
      pendingEvents: Number.isInteger(status.pendingEvents) && status.pendingEvents >= 0 ? status.pendingEvents : 0,
      firmwareVersion: String(status.firmwareVersion || 'unknown').slice(0, 40),
      ...(Number.isFinite(Number(status.rssi)) ? { rssi: Number(status.rssi) } : {}),
      ...(Number.isFinite(Number(status.batteryVoltage)) ? { batteryVoltage: Number(status.batteryVoltage) } : {}),
      ...(typeof status.rtcAvailable === 'boolean' ? { rtcAvailable: status.rtcAvailable } : {}),
      ...(typeof status.rfidAvailable === 'boolean' ? { rfidAvailable: status.rfidAvailable } : {}),
      ...(typeof status.rtcTime === 'string' && Number.isFinite(Date.parse(status.rtcTime)) ? { rtcTime: status.rtcTime } : {}),
      ...(typeof status.backupPowerActive === 'boolean' ? { backupPowerActive: status.backupPowerActive } : {})
    };
    const previousStatus=(await db.ref(paths.device).get()).val();
    await db.ref(paths.device).update(safeStatus);
    try { await outageMonitor().heartbeat(previousStatus,safeStatus); } catch(e){console.error('[OUTAGE]',e.message);}
    res.json({ ok: true, acceptedEventIds: accepted, acceptedCount: accepted.length, pendingEventsReported: safeStatus.pendingEvents, syncedAt: now });
  } catch (err) {
    console.error('ESP32 sync failed:', err.message);
    res.status(500).json({ error: 'Device sync failed. Keep local events and retry later.' });
  }
});
// Per-hog dispensing status, using the same signed-in session as other dashboard APIs.
app.get('/api/feeding-status', ...protectedApi, anomalyReaders, async (_req, res) => {
  try {
    const snapshot = (await db.ref('feedingStatus').get()).val() || {};
    const now=Date.now();
    const hogs=[1,2,3].map(hog=>{
      const state=snapshot[`hog${hog}`] || {};
      const age=Date.parse(state.updatedAt || '');
      return {hog, ...state, status: !Number.isFinite(age) || now-age>90000 ? 'NO_RECENT_DATA' : state.status};
    });
    res.json({hogs, generatedAt:new Date().toISOString()});
  } catch(err) {res.status(500).json({error:'Unable to load feeding status.'});}
});
app.get('/api/health', (_req, res) => res.json({ ok: true, firebaseConfigured: firebaseReady, timestamp: new Date().toISOString() }));
// Current connection status computed from last successful ESP32 heartbeat.
app.get('/api/device-status', ...protectedApi, ownerOrAdmin, async (_req, res) => {
  try {
    const raw = (await db.ref(paths.device).get()).val();
    res.set('Cache-Control', 'no-store');
    res.json(liveDeviceStatus(raw));
  } catch (err) {
    res.status(500).json({ error: 'Could not read device status.' });
  }
});
// Minimal authenticated connectivity endpoint for every portal role.
app.get('/api/device-connectivity', ...protectedApi, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const device = liveDeviceStatus((await db.ref(paths.device).get()).val());
    res.json({ online: device.online, lastSeen: device.lastSeen });
  } catch (_) { res.status(503).json({ error: 'Connectivity unavailable.' }); }
});
// Roles are assigned in Realtime Database at userRoles/{Firebase UID}. The login dropdown is checked against this server-side role.
app.get('/api/me', ...protectedApi, async (req, res) => {
  try {
    const roleRef = db.ref(`userRoles/${req.user.uid}`);
    const snap = await roleRef.get();
    let storedRole = snap.val();
    // Older accounts may exist in Firebase Auth without a role mapping.
    // Persist the safe default once; never overwrite an already assigned role.
    if (!normalizeRole(storedRole) && storedRole !== 'Farm Owner/Admin') {
      const result = await roleRef.transaction(currentRole => currentRole || 'Farm Worker');
      storedRole = result.snapshot.val();
    }
    const role = storedRole === 'Farm Owner/Admin' ? 'Admin' : (normalizeRole(storedRole) || 'Farm Worker');
    res.set('Cache-Control','no-store');
    res.json({ uid: req.user.uid, email: req.user.email || '', displayName: req.user.name || '', role, readOnlyFeatures: role==='Farm Worker'?await workerGrants(req.user.uid):[] });
  } catch (_) { res.status(500).json({ error: 'Could not retrieve your assigned role.' }); }
});
// Firebase Authentication REST endpoints. CAPTCHA is intentionally not used.
app.post('/api/auth/login', async (req, res) => {
  try {
    if (!process.env.FIREBASE_WEB_API_KEY) return res.status(503).json({ error: 'Set FIREBASE_WEB_API_KEY in the server .env file.' });
    const { email, password } = req.body || {};
    const rememberMe = req.body?.rememberMe === true;
    if (!firebaseReady) return res.status(503).json({ error: 'Firebase is not configured on the server.' });
    if (!email || !password) return res.status(400).json({ error: 'Enter your email and password.' });
    const response = await fetch(`https\://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(process.env.FIREBASE_WEB_API_KEY)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const data = await response.json();
    if (!response.ok) return res.status(401).json({ error: authMessage(data.error?.message) });
    await createLoginSession(res, data.idToken, rememberMe);
    return res.json({ user: { uid: data.localId, email: data.email, displayName: data.displayName || '' } });
  } catch (err) { return res.status(500).json({ error: 'Login could not be completed.', detail: err.message }); }
});
// Verify the existing password before changing Firebase credentials.
app.post('/api/account/change-password', ...protectedApi, async (req, res) => {
  try {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (!currentPassword || !newPassword) return res.status(400).json({error:'Enter your current and new passwords.'});
    if (newPassword.length < 10 || !/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword) || !/[^A-Za-z0-9\s]/.test(newPassword)) return res.status(400).json({error:'Use at least 10 characters, one uppercase letter, one number and one symbol.'});
    if (currentPassword === newPassword) return res.status(400).json({error:'Choose a different password.'});
    const verified = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(process.env.FIREBASE_WEB_API_KEY || '')}`, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:req.user.email,password:currentPassword,returnSecureToken:true})
    });
    const authData = await verified.json();
    if (!verified.ok || authData.localId !== req.user.uid) return res.status(401).json({error:'Current password is incorrect. Accounts using Google sign-in may need to set a password through email reset.'});
    await admin.auth().updateUser(req.user.uid, {password:newPassword});
    // Audit only the successful action; never store passwords or tokens.
    try { await writeActivity(req, 'Changed account password', 'Account security'); }
    catch (auditError) { console.error('[AUDIT] Password change succeeded but audit write failed:', auditError.message); }
    await admin.auth().revokeRefreshTokens(req.user.uid);
    clearAuthCookie(res);
    return res.json({message:'Password changed successfully. Sign in again with your new password.',signOut:true});
  } catch (err) { return res.status(500).json({error:'Could not update your password. Please try again.'}); }
});
// Authenticated settings audit. Only predefined, non-sensitive actions are accepted.
// The browser continues to store display preferences locally; the audit records
// the action, not a claim that those preferences were saved server-side.
app.post('/api/account/settings-activity', ...protectedApi, async (req, res) => {
  const kind = String(req.body?.kind || '');
  const actions = {
    report_preferences: ['Saved display and report preferences', 'Browser preferences'],
    theme: ['Changed appearance theme', 'Browser appearance'],
    password_reset_request: ['Requested password reset email', 'Account security']
  };
  if (!Object.prototype.hasOwnProperty.call(actions, kind)) return res.status(400).json({error:'Invalid settings action.'});
  try {
    await writeActivity(req, actions[kind][0], actions[kind][1]);
    res.json({ok:true});
  } catch (err) { res.status(500).json({error:'Could not record settings activity.'}); }
});
app.post('/api/account/sign-out-all', ...protectedApi, async (req,res) => {
  try { await admin.auth().revokeRefreshTokens(req.user.uid); clearAuthCookie(res); return res.json({message:'Sessions revoked. Sign in again.'}); }
  catch (_) { return res.status(500).json({error:'Unable to revoke sessions.'}); }
});
app.post('/api/auth/logout', (_req, res) => { clearAuthCookie(res); res.json({ ok: true }); });
app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    if (!process.env.FIREBASE_WEB_API_KEY) return res.status(503).json({ error: 'Set FIREBASE_WEB_API_KEY in the server .env file.' });
    const email = String(req.body?.email || '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    const response = await fetch(`https\://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(process.env.FIREBASE_WEB_API_KEY)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestType: 'PASSWORD_RESET', email })
    });
    const data = await response.json();
    if (!response.ok) {
      const code = data.error?.message || '';
      if (['EMAIL_NOT_FOUND', 'USER_NOT_FOUND'].includes(code)) {
        return res.json({ message: 'If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.' });
      }
      return res.status(400).json({ error: authMessage(code) });
    }
    return res.json({ message: 'If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.' });
  } catch (err) { return res.status(500).json({ error: 'Password reset could not be requested.', detail: err.message }); }
});
app.post('/api/auth/register', async (req, res) => {
  try {
    if (!firebaseReady || !db) return res.status(503).json({ error: 'Configure Firebase Admin SDK and Realtime Database before creating accounts.' });
    if (!process.env.FIREBASE_WEB_API_KEY) return res.status(503).json({ error: 'Set FIREBASE_WEB_API_KEY in the server .env file.' });
    const { email, password } = req.body || {};
    const role = normalizeRole(req.body?.role ?? 'Farm Worker');
    if (!email || !password || String(password).length < 10 || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9\s]/.test(password)) return res.status(400).json({ error: 'Password must contain at least 10 characters, one uppercase letter, one number, and one special character.' });
    if (!role) return res.status(400).json({ error: 'Choose Farm Owner, Farm Worker, or Admin when creating the account.' });
    if (role !== 'Farm Worker') return res.status(403).json({error:'New accounts are created as Farm Worker. An administrator must assign elevated roles.'});
    const response = await fetch(`https\://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(process.env.FIREBASE_WEB_API_KEY)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const data = await response.json();
    if (!response.ok) return res.status(400).json({ error: authMessage(data.error?.message) });
    // Save the selected role once, at account creation; normal login never changes it.
    // If role persistence fails, roll back the newly created Auth user so the email
    // is not stranded as an account that cannot finish portal registration.
    try {
      await db.ref(`userRoles/${data.localId}`).set(role);
    } catch (roleError) {
      try { await admin.auth().deleteUser(data.localId); } catch (rollbackError) {
        console.error('Could not roll back incomplete account:', rollbackError.message);
      }
      console.error('Could not save role for newly registered account:', roleError.message);
      return res.status(503).json({
        error: 'Firebase created the account but could not save its role. Check the Realtime Database URL, service-account permissions, and database rules, then try again.',
        detail: roleError.message
      });
    }
    await createLoginSession(res, data.idToken, false);
    return res.status(201).json({ user: { uid: data.localId, email: data.email, displayName: '', role } });
  } catch (err) { return res.status(500).json({ error: 'Registration could not be completed.', detail: err.message }); }
});
function normalizeRole(value) {
  return ['Farm Owner', 'Farm Worker', 'Admin'].includes(value) ? value : null;
}
function authMessage(code) {
  const messages = { EMAIL_NOT_FOUND: 'No account was found for that email.', INVALID_PASSWORD: 'The password is incorrect.', INVALID_LOGIN_CREDENTIALS: 'The email or password is incorrect.', EMAIL_EXISTS: 'An account already exists for that email.', WEAK_PASSWORD: 'Choose a stronger password with at least 6 characters.', INVALID_EMAIL: 'Enter a valid email address.', TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many attempts. Please try again later.' };
  return messages[code] || 'Authentication failed. Check your details and Firebase Authentication settings.';
}
// Main container capacity is 60 kg; percentage ranges from 0 to 100.
const FEED_CAPACITY_KG = 60;
function percentFromWeight(weightKg) {
  return Number(Math.min(100, weightKg / FEED_CAPACITY_KG * 100).toFixed(1));
}
function stockBand(p) { return p <= 10 ? 'CRITICAL' : p <= 20 ? 'LOW' : 'NORMAL'; }
function stockPercentOf(stock) {
  const weight = stock?.weightKg;
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0 || weight > FEED_CAPACITY_KG * 1.2) return null;
  return percentFromWeight(weight);
}
async function stockBlockReason() {
  const stock=await read('stock'), p=stockPercentOf(stock);
  if(p===null || !Number.isFinite(Date.parse(stock?.updatedAt||'')) || Date.now()-Date.parse(stock.updatedAt)>60000) return 'Feed stock reading unavailable or stale. Connect the feeder and wait for a fresh reading.';
  return p<=10?'Critical feed stock (10% or below). Refill before scheduling.':null;
}
// ESP32 main-container feed stock readings (calibrated kilograms only).
app.post('/api/device/feed-stock', requireFirebase, async (req, res) => {
  if (!deviceAuthorized(req, res)) return;
  try {
    const body = req.body || {};
    const deviceId = String(body.deviceId || '').trim();
    if (deviceId !== (process.env.ESP32_DEVICE_ID || 'hog-controller-01')) {
      return res.status(403).json({ error: 'Unrecognized device ID.' });
    }
    // Reject missing, null, string and non-finite sensor values.
    const weightKg = body.weightKg;
    const capacityKg = FEED_CAPACITY_KG;
    if (typeof weightKg !== 'number' || !Number.isFinite(weightKg) ||
        weightKg < 0 || weightKg > capacityKg * 1.2) {
      return res.status(400).json({ error: 'Invalid calibrated stock weight or capacity.' });
    }
    const timestamp=new Date().toISOString();
    const tx=await db.ref(paths.stock).transaction(old=>{
      const now=Date.parse(timestamp);
      if(Date.parse(old?.updatedAt||'')>now) return undefined;
      const samples=Object.values(old?.samples||{}).filter(x=>typeof x?.kg==='number' && Number.isFinite(x.kg) && x.kg>=0 && x.kg<=capacityKg*1.2 && now-Date.parse(x.at)>=0 && now-Date.parse(x.at)<=120000).slice(-2);
      samples.push({kg:weightKg,at:timestamp});
      const sorted=samples.map(x=>x.kg).sort((a,b)=>a-b);
      const displayWeightKg=sorted.length===3?sorted[1]:weightKg;
      const percentage=percentFromWeight(displayWeightKg);
      return {deviceId,weightKg:Number(weightKg.toFixed(3)),displayWeightKg,capacityKg,percentage,status:stockBand(percentage),source:'ESP32_HX711',updatedAt:timestamp,samples};
    },undefined,false);
    const stock=tx.snapshot.val();
    if(!tx.committed) return res.json({ok:true,feedStock:stock});
    const percentage=stock.percentage, band=stock.status;
    const day = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]);
    const date = Object.fromEntries(day);
    const key = `stock_${date.year}${date.month}${date.day}_${band}`;
    if(band!=='NORMAL') {
      const item={title:band==='CRITICAL'?'Critical feed stock':'Low feed stock warning',message:`Feed stock is ${percentage}%. ${band==='CRITICAL'?'Refill required before scheduling.':'Please refill the main container.'}`,type:band==='CRITICAL'?'alert':'warning',timestamp,source:'esp32'};
      // Persistent daily deduplication survives server restarts and alert deletion.
      const claim=await db.ref(`stockAlertDaily/${key}`).transaction(old=>old===null?{timestamp}:undefined,undefined,false);
      if(claim.committed) {
        try { await db.ref(`${paths.notifications}/${key}`).set(item); }
        catch(err) { await db.ref(`stockAlertDaily/${key}`).remove(); throw err; }
        await dispatchHostedPush('notification:'+key,item.title,item.message,item.type);
      }
    }
    return res.json({ ok: true, feedStock: stock });
  } catch (err) {
    console.error('[FEED STOCK ERROR]', err);
    return res.status(500).json({ error: 'Could not save feed stock.' });
  }
});

app.get('/api/summary', ...protectedApi, async (req, res) => {
  try {
    const [recordsRaw, stockRaw, deviceRaw, anomaliesRaw, traysRaw, schedulesRaw] = await Promise.all([
      read('records'), read('stock'), read('device'), read('anomalies'), read('trays'), read('schedules')
    ]);
    const records = objectValues(recordsRaw);
    const anomalies = objectValues(anomaliesRaw);
    const stockObj = stockRaw && typeof stockRaw === 'object' ? stockRaw : { level: stockRaw };
    const rawStockPercent = stockPercentOf(stockObj);
    const stockPercent = rawStockPercent===null?null:percentFromWeight(typeof stockObj.displayWeightKg==='number'?stockObj.displayWeightKg:stockObj.weightKg);
    const stockStale=!Number.isFinite(Date.parse(stockObj.updatedAt||'')) || Date.now()-Date.parse(stockObj.updatedAt)>60000;
    const device = liveDeviceStatus(deviceRaw);
    const today = new Date().toISOString().slice(0, 10);
    const todayRecords = records.filter(r => String(pick(r, ['timestamp', 'createdAt', 'date', 'time']) || '').slice(0, 10) === today);
    const feedToday = todayRecords.reduce((sum, r) => sum + (r.estimated===true ? 0 : (numeric(pick(r, ['dispensedWeightKg', 'dispensedKg', 'amountKg', 'weightKg', 'amount', 'weight'])) || 0)), 0);
    res.set('Cache-Control', 'no-store');
    res.json({ feedStock: { raw: stockRaw ?? null, percentage: stockPercent, stale:stockStale, rawPercentage:rawStockPercent, low: stockPercent !== null && stockPercent <= 20, critical:rawStockPercent!==null && rawStockPercent<=10 }, device, recordsCount: records.length, schedulesCount: objectValues(schedulesRaw).filter(x=>!x.archived).length, anomalyCount: req.userRole === 'Farm Worker' ? null : anomalies.length, feedDispensedTodayKg: Number(feedToday.toFixed(3)), trays: objectValues(traysRaw), recentRecords: records.sort((a,b) => String(pick(b,['timestamp','createdAt','date'])||'').localeCompare(String(pick(a,['timestamp','createdAt','date'])||''))).slice(0,8), recentAnomalies: req.userRole === 'Farm Worker' ? [] : anomalies.slice(-6).reverse() });
  } catch (err) { res.status(500).json({ error: 'Could not read dashboard data.', detail: err.message }); }
});
// Admin-only historical cleanup. Never delete command IDs: scheduler uses them for replay prevention.
function canHideExecution(c) { return !!c && c.type==='feeding_assignment' && c.source==='schedule' && ['completed','failed','expired'].includes(c.status) && !c.recoveryReason && !c.historyHidden; }
app.post('/api/admin/history-cleanup', ...protectedApi, adminOnly, async (req,res)=>{
  try {
    const {kind, all, items, confirm}=req.body||{};
    const allowed={executions:[paths.commands],records:[paths.records], alerts:[paths.anomalies,paths.notifications], anomalies:[paths.anomalies], pir:['pirActivity']};
    if(!Object.prototype.hasOwnProperty.call(allowed,kind)||confirm!=='DELETE'||typeof all!=='boolean'||(!all&&(!Array.isArray(items)||!items.length||items.length>10000))) return res.status(400).json({error:'Invalid cleanup request.'});
    if(kind==='executions') {
      // Retain command IDs and results for replay prevention and late device acknowledgements.
      const root=db.ref(paths.commands), values=(await root.get()).val()||{};
      const selected=new Set(all?Object.keys(values):items.filter(x=>x?.source==='executions'&&typeof x.id==='string').map(x=>x.id));
      // One atomic transaction avoids partial cleanup on serverless request timeout.
      let count=0;
      const tx=await root.transaction(current=>{
        count=0;
        // RTDB can initially supply null on a cold serverless instance.
        // Return null to let the server compare and retry with its current data.
        if(current===null)return null;
        if(typeof current!=='object')return undefined;
        for(const id of Object.keys(current)) {
          if(!selected.has(id)||!canHideExecution(current[id]))continue;
          current[id]={...current[id],historyHidden:true};count++;
        }
        return count?current:undefined;
      },undefined,false);
      res.set('Cache-Control','no-store');
      return res.json({deleted:tx.committed?count:0});
    }
    const roots=allowed[kind];
    const snapshots=await Promise.all(roots.map(path=>db.ref(path).get()));
    const updates={}; let count=0;
    for(let i=0;i<roots.length;i++){
      const path=roots[i]; const values=snapshots[i].val()||{};
      const source=path===paths.notifications?'notification':path===paths.anomalies?'anomaly':kind;
      const selected=new Set(all?Object.keys(values):items.filter(x=>x&&x.source===source&&typeof x.id==='string').map(x=>x.id));
      for(const id of Object.keys(values)) if(selected.has(id)) {updates[`${path}/${id}`]=null;count++;}
    }
    if(count) await db.ref().update(updates);
    res.json({deleted:count});
  } catch(err){console.error('History cleanup:',err.message);res.status(500).json({error:'Cleanup failed. Refresh and verify remaining records.'});}
});
app.get('/api/feeding-records', ...protectedApi, featureReaders('records'), async (req, res) => {
  try {
    const rows = objectValues(await read('records')).sort((a,b) => String(pick(b,['timestamp','createdAt','date'])||'').localeCompare(String(pick(a,['timestamp','createdAt','date'])||'')));
    res.json({ records: req.userRole==='Farm Worker'?rows.slice(0,50):rows });
  } catch (err) { res.status(500).json({ error: 'Could not read feeding records.', detail: err.message }); }
});
app.get('/api/schedules', ...protectedApi, async (req, res) => {
  res.set('Cache-Control','no-store');
  try {
    const commands = await read('commands') || {};
    for (const [id,c] of Object.entries(commands)) {
      if (c?.type==='feeding_assignment' && ['completed','failed','expired'].includes(c.status)) await archiveFinishedSchedules(c,id);
    }
    res.json({ schedules: objectValues(await read('schedules')).filter(x=>!x.archived && x.createdBy === req.user.uid && !(x.mode==='once' && x.date && x.date < scheduleClock().isoDate)) });
  }
  catch (err) { res.status(500).json({ error: 'Could not read schedules.', detail: err.message }); }
});
// Historical one-time schedules remain archived after dispatch, not deleted.
// Read-only endpoint: keeps existing /api/schedules behavior unchanged.
// Resolve linked commands, including RTC reservations not yet archived.
function historicalScheduleInfo(x, id, commands, now=Date.now()) {
  const linked=Object.entries(commands||{}).filter(([key,c])=>key===x.commandId || c?.scheduleId===id || (Array.isArray(c?.scheduleIds)&&c.scheduleIds.includes(id)));
  const busy=linked.some(([,c])=>['pending','claimed'].includes(c?.status)||c?.recoveryReason==='rtc_result_timeout');
  const command=commands?.[x.commandId] || linked.sort((a,b)=>String(b[1]?.createdAt||'').localeCompare(String(a[1]?.createdAt||'')))[0]?.[1];
  const result=command?.status;
  const due=x.mode==='once' && /^\d{4}-\d{2}-\d{2}$/.test(x.date||'') && /^\d{2}:\d{2}$/.test(x.time||'') ? Date.parse(`${x.date}T${x.time}:00+08:00`) : NaN;
  const expired=Number.isFinite(due)&&now>due+60000;
  const terminal=x.mode==='once'&&['completed','failed','expired'].includes(result);
  const historical=x.archived===true||terminal||expired;
  return {historical,busy,result,command,expired};
}
app.delete('/api/schedules/history', ...protectedApi, adminOnly, async(req,res)=>{
  try {
    if(req.body?.confirm!=='DELETE')return res.status(400).json({error:'Confirmation required.'});
    const commands=await read('commands')||{};
    const ref=db.ref(paths.schedules), initial=(await ref.get()).val()||{};
    const selected=new Set(Object.entries(initial).filter(([id,x])=>x&&historicalScheduleInfo(x,id,commands).historical).map(([id])=>id));
    let deleted=0, skipped=0;
    const tx=await ref.transaction(current=>{
      deleted=0; skipped=0;
      if(current===null)return null;
      for(const id of selected){
        const x=current[id]; if(!x)continue;
        const info=historicalScheduleInfo(x,id,commands);
        if(!info.historical||info.busy||JSON.stringify(x)!==JSON.stringify(initial[id])){skipped++;continue;}
        // Unarchived enabled plans may still be reserved by the RTC scheduler.
        if(!x.archived&&x.enabled===true&&!['completed','failed','expired'].includes(info.result)){
          const due=Date.parse(`${x.date}T${x.time}:00+08:00`);
          if(!Number.isFinite(due)||Date.now()<=due+6*60000){skipped++;continue;}
        }
        delete current[id];deleted++;
      }
      return current;
    },undefined,false);
    if(!tx.committed)return res.status(409).json({error:'Cleanup not committed. Retry.'});
    try{await writeActivity(req,'Deleted historical schedules',`${deleted} schedules`,{deleted,skipped});}catch(e){console.warn('Cleanup audit failed',e.message);}
    res.json({ok:true,deleted,skipped});
  }catch(e){res.status(500).json({error:'Could not delete historical schedules.',detail:e.message});}
});
app.get('/api/schedules/history', ...protectedApi, scheduleManagers, async (req, res) => {
  try {
    const [raw, commands] = await Promise.all([read('schedules'), read('commands')]);
    const nowMs = Date.now();
    const farmHistory = ['Admin','Farm Owner'].includes(req.userRole);
    const schedules = objectValues(raw).filter(x => farmHistory || x.createdBy === req.user.uid).map(x => {
      const {historical,busy,result,command,expired}=historicalScheduleInfo(x,x.id,commands,nowMs);
      const historyStatus = !historical ? null : result === 'completed' ? 'Completed' : result === 'failed' ? 'Failed' : result === 'expired' ? 'Expired' : x.archived ? 'Archived' : expired ? 'Expired / unverified' : null;
      return {...x, historyStatus, canDelete: !busy && (req.userRole==='Admin'||x.createdBy===req.user.uid), executionStatus: result || null, executionNote: command?.deviceNote || null};
    }).sort((a,b) => String(b.archivedAt || `${b.date || ''}T${b.time || ''}` || b.createdAt).localeCompare(String(a.archivedAt || `${a.date || ''}T${a.time || ''}` || a.createdAt)));
    res.set('Cache-Control','no-store');
    res.json({ schedules: schedules.filter(x=>x.historyStatus) });
  } catch (err) {
    res.status(500).json({ error: 'Could not read schedule history.' });
  }
});

app.get('/api/activity', ...protectedApi, adminOnly, async (_req, res) => {
  try {
    const rows = objectValues(await db.ref(paths.audit).get().then(s => s.val()));
    rows.sort((a,b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
    res.json({ activity: rows.slice(0, 100), totalCount: rows.length });
  } catch (err) { res.status(500).json({ error: 'Could not read user activity.', detail: err.message }); }
});
// Any authenticated user with a valid shared role may clear the shared activity feed for everyone.
app.delete('/api/activity', ...protectedApi, adminOnly, async (_req, res) => {
  try {
    await db.ref(paths.audit).remove();
    res.json({ ok: true, totalCount: 0 });
  } catch (err) { res.status(500).json({ error: 'Could not clear shared activity.', detail: err.message }); }
});
// Delete only explicitly selected shared activity records; never clear the entire audit log.
app.post('/api/activity/delete-selected', ...protectedApi, adminOnly, async (req, res) => {
  try {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
        ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) ||
        new Set(ids).size !== ids.length) {
      return res.status(400).json({ error: 'Provide 1–100 unique valid activity IDs.' });
    }
    const auditRef = db.ref(paths.audit);
    const snapshot = await auditRef.get();
    const existing = snapshot.val();
    if (!existing || typeof existing !== 'object') {
      return res.status(404).json({ error: 'No shared activity records found.' });
    }
    const missing = ids.filter(id => !Object.prototype.hasOwnProperty.call(existing, id) || existing[id] === null);
    if (missing.length) {
      return res.status(409).json({ error: 'Some selected activities are no longer available. Refresh and select them again.' });
    }
    await auditRef.update(Object.fromEntries(ids.map(id => [id, null])));
    res.json({ ok: true, deletedCount: ids.length });
  } catch (err) {
    res.status(500).json({ error: 'Could not delete selected activities.', detail: err.message });
  }
});
// Canonical nonempty subsets of the three feeding positions.
function schedulePens(value) {
  const key = String(value ?? '');
  return /^(1|2|3|1,2|1,3|2,3|1,2,3)$/.test(key) ? key.split(',').map(Number) : [];
}
function groupedAssignments(items) {
  const assignments = [1,2,3].map(hog=>({hog,enabled:false,targetGrams:0}));
  for (const [,x] of items) {
    const pens = schedulePens(x.pen), grams = Math.round(Number(x.amountKg)*1000);
    if (!pens.length || !Number.isInteger(grams) || grams<100 || grams>4000 || pens.some(p=>assignments[p-1].enabled)) return null;
    for (const hog of pens) assignments[hog-1]={hog,enabled:true,targetGrams:grams};
  }
  return assignments;
}
// Capability handshake prevents old servers from silently saving only one of three meals.
app.get('/api/schedule-capabilities', ...protectedApi, (_req, res) => {
  res.json({ groupedWeeklyMeals: true, groupedHogPens: true, version: 3 });
});
// Farm Owner, Farm Worker, and Admin can manage feeding schedules. Device configuration remains Admin-only.
app.post('/api/schedules', ...protectedApi, scheduleManagers, async (req, res) => {
  try {
    const stockBlock=await stockBlockReason(); if(stockBlock) return res.status(409).json({error:stockBlock});
    // Saving a future plan does not dispatch or modify an already reserved command.
    const { time, amountKg, pen, enabled = true, days = [], mode = 'weekly', date = null, meal = 'custom', meals: requestedMeals } = req.body || {};
    if (!['once','weekly'].includes(mode)) return res.status(400).json({error:'Choose one-time or weekly schedule.'});
    if (mode==='once' && (!/^\d{4}-\d{2}-\d{2}$/.test(String(date||'')) || !Number.isFinite(Date.parse(date+'T00:00:00Z')))) return res.status(400).json({error:'Select a valid one-time date.'});
    if (mode==='weekly' && (!Array.isArray(days) || !days.length)) return res.status(400).json({error:'Select at least one weekday.'});
    const validTime = t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
    const meals = mode==='weekly' && Array.isArray(requestedMeals) ? requestedMeals : null;
    if (meals && (meals.length!==3 || meals.some(m=>!m || !['morning','noon','afternoon'].includes(m.meal) || !validTime(m.time)) || new Set(meals.map(m=>m.meal)).size!==3 || new Set(meals.map(m=>m.time)).size!==3)) return res.status(400).json({error:'Enter three distinct meal times for morning, noon, and afternoon.'});
    if (!meals && !validTime(time)) return res.status(400).json({ error: 'Enter a valid feeding time.' });
    if (!schedulePens(pen).length) return res.status(400).json({error:"Select valid hog pens."});
    const amount = numeric(amountKg);
    if (amount === null || (amount < 0.1 || amount > 4)) return res.status(400).json({ error: 'Enter a positive target feed amount in kilograms.' });
    const actorName = req.user.name || req.user.displayName || (req.user.email ? req.user.email.split('@')[0] : 'User');
    const ref = db.ref(paths.schedules).push();
    const schedule = { mode, date:mode==='once'?date:null, meal:meals?'grouped':meal, meals:meals||null, archived:false, time:meals?null:time, pen: String(pen), amountKg: amount, enabled: Boolean(enabled), days: Array.isArray(days) ? days : [], createdAt: new Date().toISOString(), createdBy: req.user.uid, createdByName: actorName, createdByEmail: req.user.email || '', createdByRole: req.userRole };
    // A reserved occurrence is immutable. Do not silently save a plan for that same occurrence.
    const timesOf = x => Array.isArray(x.meals) && x.meals.length ? x.meals.map(m=>m.time) : [x.time];
    const dayOf = date => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(date+'T00:00:00Z').getUTCDay()];
    const overlaps = (a,b) => {
      if (a.mode==='once' && b.mode==='once') return a.date===b.date;
      if (a.mode==='once') return scheduleDaysMatch(b.days,dayOf(a.date));
      if (b.mode==='once') return scheduleDaysMatch(a.days,dayOf(b.date));
      return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].some(d=>scheduleDaysMatch(a.days,d)&&scheduleDaysMatch(b.days,d));
    };
    if (schedule.enabled && process.env.ENABLE_RTC_OFFLINE==='true') {
      const commands = await recoverStaleRtcClaims();
      for (const [id,c] of Object.entries(commands)) {
        if (!c?.rtcAdvance || c.status!=='claimed') continue;
        const match = /^sch_group_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})$/.exec(id);
        if (!match) continue;
        const date = `${match[1]}-${match[2]}-${match[3]}`, time = `${match[4]}:${match[5]}`;
        if (timesOf(schedule).includes(time) && (schedule.mode==='once' ? schedule.date===date : scheduleDaysMatch(schedule.days,dayOf(date))))
          return res.status(409).json({error:'That feeding time is already reserved on the controller. Choose a different time.'});
      }
    }
    const saved = await db.ref(paths.schedules).transaction(old=>{
      const existing=old||{};
      if(schedule.enabled && Object.values(existing).some(x=>x && x.enabled===true && !x.archived && schedulePens(x.pen).some(p=>schedulePens(schedule.pen).includes(p)) && overlaps(x,schedule) && timesOf(x).some(t=>timesOf(schedule).includes(t)))) return undefined;
      return {...existing,[ref.key]:schedule};
    },undefined,false);
    if(!saved.committed) return res.status(409).json({error:'A schedule already exists for this hog at the same feeding time. Choose a different time.'});
    await writeActivity(req, 'Created schedule', `Hog Pen ${schedule.pen}`, { scheduleId: ref.key, time:meals?meals.map(m=>m.time).join(', '):time, amountKg: amount, days: schedule.days });
    res.status(201).json({ id: ref.key, ...schedule });
  } catch (err) { res.status(500).json({ error: 'Could not save the schedule.', detail: err.message }); }
});
app.patch('/api/schedules/:id', ...protectedApi, scheduleManagers, async (req, res) => {
  try {
    const ref = db.ref(`${paths.schedules}/${req.params.id}`);
    const snap = await ref.get();
    if (!snap.exists()) return res.status(404).json({ error: 'Schedule not found.' });
    if (snap.val().createdBy !== req.user.uid) return res.status(403).json({ error: 'You can only manage schedules created by your account.' });
    if(process.env.ENABLE_RTC_OFFLINE==='true') {
      const active=Object.values(await recoverStaleRtcClaims()).some(c=>c?.rtcAdvance && c.status==='claimed' && (!Array.isArray(c.scheduleIds) || c.scheduleIds.includes(req.params.id)));
      if(active) return res.status(409).json({error:'This schedule is already reserved on the controller. Its stored occurrence cannot be edited until resolved.'});
    }
    if(req.body.enabled!==false){const reason=await stockBlockReason();if(reason)return res.status(409).json({error:reason});}
    const allowed = {};
    if (typeof req.body.enabled === 'boolean') allowed.enabled = req.body.enabled;
    if (req.body.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(req.body.time)) allowed.time = req.body.time;
    if (req.body.pen !== undefined && ['1','2','3'].includes(String(req.body.pen))) allowed.pen = String(req.body.pen);
    if (req.body.amountKg !== undefined && numeric(req.body.amountKg) > 0) allowed.amountKg = numeric(req.body.amountKg);
    if (!Object.keys(allowed).length) return res.status(400).json({ error: 'No valid schedule changes were supplied.' });
    await ref.update({ ...allowed, updatedAt: new Date().toISOString(), updatedBy: req.user.uid, updatedByName: req.user.name || req.user.displayName || req.user.email || 'User', updatedByRole: req.userRole });
    await writeActivity(req, 'Updated schedule', `Hog Pen ${allowed.pen || snap.val().pen || '—'}`, { scheduleId: req.params.id, changes: allowed });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Could not update the schedule.', detail: err.message }); }
});
app.delete('/api/schedules/:id', ...protectedApi, scheduleManagers, async (req, res) => {
  try {
    const ref = db.ref(`${paths.schedules}/${req.params.id}`);
    const snap = await ref.get();
    if (!snap.exists()) return res.status(404).json({ error: 'Schedule not found.' });
    const info=historicalScheduleInfo(snap.val(),req.params.id,await read('commands')||{});
    if(info.historical && info.busy)return res.status(409).json({error:'Schedule has an unresolved controller command.'});
    if (snap.val().createdBy !== req.user.uid && !(req.userRole==='Admin' && info.historical)) return res.status(403).json({ error: 'You can only manage schedules created by your account.' });
    const previous = snap.val();
    // Delete the plan only. Never revoke a command that may already be stored offline.
    await ref.remove();
    await writeActivity(req, 'Deleted schedule', `Hog Pen ${previous.pen || '—'}`, { scheduleId: req.params.id, time: previous.time || '', amountKg: previous.amountKg ?? null });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: 'Could not delete the schedule.', detail: err.message }); }
});
app.get('/api/alerts', ...protectedApi, async (_req, res) => {
  try {
    const [anomalies, notifications] = await Promise.all([read('anomalies'), read('notifications')]);
    const all = [...objectValues(anomalies).map(x => ({ ...x, source: 'anomaly' })), ...objectValues(notifications).map(x => ({ ...x, source: 'notification' }))];
    all.sort((a,b) => String(pick(b,['timestamp','createdAt','time'])||'').localeCompare(String(pick(a,['timestamp','createdAt','time'])||'')));
    res.json({ alerts: all });
  } catch (err) { res.status(500).json({ error: 'Could not read alerts.', detail: err.message }); }
});
// Await FCM inside Vercel requests; local servers retain their existing listeners.
async function dispatchHostedPush(key, title, body, type) {
  if (!process.env.VERCEL) return { background: true };
  try {
    return await require('./push-notifications').createSender(admin, db)(key, title, body, type);
  } catch (err) {
    console.error('[PUSH] Direct dispatch failed:', err.code || err.message);
    return { error: 'Push dispatch failed' };
  }
}
app.post('/api/notifications', ...protectedApi, ownerOrAdmin, async (req, res) => {
  try {
    const { title, message, type = 'info' } = req.body || {};
    if (!title?.trim() || !message?.trim()) return res.status(400).json({ error: 'Enter a title and message.' });
    const ref = db.ref(paths.notifications).push();
    const item = { title: title.trim(), message: message.trim(), type, timestamp: new Date().toISOString(), createdBy: req.user.uid };
    await ref.set(item);
    const push = await dispatchHostedPush('notification:'+ref.key, item.title, item.message, String(item.type).toLowerCase());
    res.status(201).json({ id: ref.key, ...item, push });
  } catch (err) { res.status(500).json({ error: 'Could not save notification.', detail: err.message }); }
});
// Admin-only device configuration and maintenance request queue.
app.get('/api/device-config', ...protectedApi, requireAdmin, async (_req, res) => {
  try {
    const [configSnap, statusSnap, commandsSnap] = await Promise.all([
      db.ref(paths.deviceConfig).get(), db.ref(paths.device).get(), db.ref(paths.commands).get()
    ]);
    const config = configSnap.val() || {};
    const status = statusSnap.val() || {};
    const commands = objectValues(commandsSnap.val()).filter(c => ['request_status','reconnect_wifi','restart_device'].includes(c.type)).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))).slice(0,20);
    res.set('Cache-Control', 'no-store');
    res.json({ config, deviceStatus: liveDeviceStatus(status), commands, paths: { deviceStatus: paths.device, deviceConfig: paths.deviceConfig, commands: paths.commands } });
  } catch (err) { res.status(500).json({ error: 'Could not load device configuration.', detail: err.message }); }
});
app.put('/api/device-config', ...protectedApi, requireAdmin, async (req, res) => {
  try {
    const deviceName = String(req.body?.deviceName || '').trim();
    const deviceId = String(req.body?.deviceId || '').trim();
    const lowFeedThresholdPercent = numeric(req.body?.lowFeedThresholdPercent);
    const statusReportIntervalSeconds = numeric(req.body?.statusReportIntervalSeconds);
    if (!deviceName || deviceName.length > 80) return res.status(400).json({ error: 'Device name is required and must be 80 characters or fewer.' });
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(deviceId)) return res.status(400).json({ error: 'Device identifier must be 2–80 letters, numbers, underscores, or hyphens.' });
    if (lowFeedThresholdPercent === null || lowFeedThresholdPercent < 1 || lowFeedThresholdPercent > 100) return res.status(400).json({ error: 'Low feed threshold must be between 1 and 100 percent.' });
    if (statusReportIntervalSeconds === null || statusReportIntervalSeconds < 10 || statusReportIntervalSeconds > 3600) return res.status(400).json({ error: 'Status reporting interval must be between 10 and 3600 seconds.' });
    const previous = (await db.ref(paths.deviceConfig).get()).val() || {};
    const config = { deviceName, deviceId, lowFeedThresholdPercent, statusReportIntervalSeconds, updatedAt: new Date().toISOString(), updatedBy: req.user.uid, updatedByName: req.user.name || req.user.displayName || req.user.email || 'Admin' };
    await db.ref(paths.deviceConfig).set(config);
    await writeActivity(req, 'Updated device configuration', deviceId, { previous, settings: { deviceName, deviceId, lowFeedThresholdPercent, statusReportIntervalSeconds } });
    res.json({ ok: true, config, note: 'Saved desired configuration; ESP32 firmware must read this path to apply it.' });
  } catch (err) { res.status(500).json({ error: 'Could not save device configuration.', detail: err.message }); }
});
app.post('/api/device-commands', ...protectedApi, requireAdmin, async (req, res) => {
  try {
    const allowed = new Set(['request_status','reconnect_wifi','restart_device']);
    const type = String(req.body?.type || '');
    if (!allowed.has(type)) return res.status(400).json({ error: 'Unsupported device maintenance request.' });
    const ref = db.ref(paths.commands).push();
    const command = { type, status: 'pending', createdAt: new Date().toISOString(), createdBy: req.user.uid, createdByName: req.user.name || req.user.displayName || req.user.email || 'Admin', createdByEmail: req.user.email || '', createdByRole: 'Admin', note: 'Requires ESP32 firmware support and acknowledgement.' };
    await ref.set(command);
    await writeActivity(req, `Queued device request: ${type}`, paths.device, { commandId: ref.key, type });
    res.status(201).json({ id: ref.key, ...command, note: 'Request queued. It will not execute unless the ESP32 firmware listens to the command path and handles this command type.' });
  } catch (err) { res.status(500).json({ error: 'Could not queue device request.', detail: err.message }); }
});
app.post('/api/commands/dispense', ...protectedApi, requireOwnerAdmin, async (req, res) => {
  try {
    if (process.env.ENABLE_REMOTE_DISPENSE !== 'true') return res.status(403).json({ error: 'Remote dispensing is disabled. Enable it only after confirming that the ESP32 firmware safely listens for commands.' });
    const amountKg = numeric(req.body?.amountKg);
    if (amountKg === null || amountKg <= 0) return res.status(400).json({ error: 'Enter a valid target feed amount in kilograms.' });
    const ref = db.ref(paths.commands).push();
    const command = { type: 'dispense', amountKg, status: 'pending', createdAt: new Date().toISOString(), createdBy: req.user.uid };
    await ref.set(command);
    res.status(201).json({ id: ref.key, ...command, note: 'The firmware must poll or subscribe to this command path for the feeder to execute it.' });
  } catch (err) { res.status(500).json({ error: 'Could not create the command.', detail: err.message }); }
});
// Website -> Node.js -> Firebase command queue -> ESP32 controller.
// One active/pending command at a time. Commands expire rather than run later unexpectedly.
function deviceAuthorized(req, res) {
  const token = process.env.ESP32_SYNC_TOKEN;
  if (!token || token.length < 24) { res.status(503).json({error:'Device token not configured'}); return false; }
  if (!safeTokenMatch(req.get('x-device-token') || '', token)) { res.status(401).json({error:'Invalid device token'}); return false; }
  return true;
}
app.post('/api/feeding-assignments', ...protectedApi, requireOwnerAdmin, async (req,res) => {
  try {
    const stockBlock=await stockBlockReason(); if(stockBlock) return res.status(409).json({error:stockBlock});
    if (process.env.ENABLE_REMOTE_DISPENSE !== 'true')
      return res.status(403).json({error:'Remote dispensing disabled. Set ENABLE_REMOTE_DISPENSE=true only after hardware safety checks.'});
    const items = req.body?.assignments;
    if (!Array.isArray(items) || items.length !== 3)
      return res.status(400).json({error:'Supply exactly three hog assignments.'});
    const assignments = items.map((item,i) => ({
      hog:i+1, enabled:item?.enabled === true, targetGrams:Number(item?.targetGrams)
    }));
    if (assignments.some(x=> !Number.isInteger(x.targetGrams) || (x.enabled && (x.targetGrams < 100 || x.targetGrams > 4000)) || (!x.enabled && x.targetGrams !== 0)))
      return res.status(400).json({error:'Enabled hogs require 100–4000 grams; disabled hogs require 0 grams.'});
    if (!assignments.some(x=>x.enabled)) return res.status(400).json({error:'Select at least one hog.'});
    const all = (await db.ref(paths.commands).get()).val() || {};
    const waitMs = cooldownRemaining(all);
    if (waitMs) return res.status(429).json({error:'Feeder cooling down after previous result',retryAfterMs:waitMs});
    if (Object.values(all).some(x=>x.type==='feeding_assignment' && (x.status==='claimed' || (x.status==='pending' && Date.parse(x.expiresAt)>Date.now()))))
      return res.status(409).json({error:'Another feeding command is pending or running.'});
    const ref=db.ref(paths.commands).push();
    const command={type:'feeding_assignment',assignments,status:'pending',createdAt:new Date().toISOString(),
      expiresAt:new Date(Date.now()+30000).toISOString(),createdBy:req.user.uid};
    await ref.set(command);
    await writeActivity(req,'Queued feeding assignment',ref.key,{assignments});
    res.status(201).json({ok:true,id:ref.key,command});
  } catch(e){res.status(500).json({error:e.message});}
});
// Schedule dispatcher: the website stores plans, but ESP32 only executes feeding_assignment commands.
// IMPORTANT: matches the current minute only; missed schedules are NOT replayed automatically.
// This dispatcher bridges those two flows. Disabled by default until weighing/gates are calibrated.
const SCHEDULE_TZ = process.env.FEEDING_TIME_ZONE || 'Asia/Manila';
const AUTO_SCHEDULE_ENABLED = process.env.ENABLE_SCHEDULED_FEEDING === 'true';
const weekdayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
function scheduleClock(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone:SCHEDULE_TZ,year:'numeric',month:'2-digit',day:'2-digit',
    weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(now).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
  return { day:parts.weekday, time:`${parts.hour}:${parts.minute}`,
    date:`${parts.year}${parts.month}${parts.day}`, isoDate:`${parts.year}-${parts.month}-${parts.day}` };
}
function scheduleDaysMatch(days, day) {
  if (!Array.isArray(days) || !days.length) return false; // Never guess that empty days means daily.
  return days.some(x=>String(x).trim().slice(0,3).toLowerCase()===day.toLowerCase());
}
// Expired pending commands are terminal: never replay them automatically.
// A claimed command may have already dispensed feed, so it must be resolved
// by a device result or investigated manually rather than automatically retried.
const SCHEDULE_TICK_MS = 5000;
const FEEDING_COOLDOWN_MS = 30000;
function cooldownRemaining(commands, now = Date.now()) {
  const finished = Object.values(commands || {}).filter(c => c?.type === 'feeding_assignment' && ['completed','failed'].includes(c.status)).map(c => Date.parse(c.finishedAt || '')).filter(Number.isFinite);
  return finished.length ? Math.max(0, FEEDING_COOLDOWN_MS - (now - Math.max(...finished))) : 0;
}

// RTC execution may finish offline. Allow five minutes beyond the existing
// execution window (or last progress), then release only the server reservation.
// Never requeue the same occurrence; its stable command ID remains in Firebase.
const RTC_RESULT_GRACE_MS = 5 * 60 * 1000;
function rtcClaimTimedOut(c, now) {
  if (c?.type !== 'feeding_assignment' || c.status !== 'claimed' || c.rtcAdvance !== true) return false;
  const due = Number(c.dueEpoch) * 1000;
  const expiry = Date.parse(c.expiresAt || '');
  if (!Number.isFinite(due) || due <= 0 || !Number.isFinite(expiry)) return false;
  const progress = Date.parse(c.lastProgressAt || '');
  return now >= Math.max(due + 60000, expiry, Number.isFinite(progress) ? progress : 0) + RTC_RESULT_GRACE_MS;
}
async function recoverStaleRtcClaims() {
  const ref = db.ref(paths.commands);
  const all = (await ref.get()).val() || {};
  const now = Date.now();
  for (const [id, c] of Object.entries(all)) {
    if (!rtcClaimTimedOut(c, now)) continue;
    const tx = await ref.child(id).transaction(current => {
      if (current === null) return null;
      if (!rtcClaimTimedOut(current, now)) return undefined;
      return {...current, status:'failed', finishedAt:new Date(now).toISOString(),
        recoveryReason:'rtc_result_timeout', deviceNote:'RTC result not received; actual feed unverified; no automatic replay'};
    }, undefined, false);
    if (tx.committed && tx.snapshot.val()?.recoveryReason === 'rtc_result_timeout') {
      console.warn('[RTC] Released stale reservation:', id);
    }
  }
  return (await ref.get()).val() || {};
}

let scheduleDispatchBusy = false;
let lastScheduleClock = '';
async function expirePendingFeedings() {
  const all = (await db.ref(paths.commands).get()).val() || {};
  let expiredCount = 0;
  for (const [id, cmd] of Object.entries(all)) {
    if (cmd?.type !== 'feeding_assignment' || cmd.status !== 'pending') continue;
    const deadline = Date.parse(cmd.expiresAt || '');
    if (Number.isFinite(deadline) && deadline > Date.now()) continue;
    const ref = db.ref(`${paths.commands}/${id}`);
    // Do not expire a command whose device claim has already begun.
    const latest = (await ref.get()).val();
    if (!latest || latest.status !== 'pending' || latest.claim) continue;
    if (Date.parse(latest.expiresAt || '') > Date.now()) continue;
    await ref.update({ status: 'expired',
      deviceNote: 'Not claimed before expiry; no automatic retry',
      finishedAt: new Date().toISOString() });
    expiredCount++;
  }
  if (expiredCount) console.log(`[SCHEDULE] Marked ${expiredCount} expired pending command(s)`);
  return all;
}
async function dispatchScheduledFeedings() {
  if (!firebaseReady || !db || scheduleDispatchBusy) return;
  scheduleDispatchBusy = true;
  try {
    // Run cleanup even when there are no schedules due.
    await expirePendingFeedings();
    await recoverStaleRtcClaims();
    if (!AUTO_SCHEDULE_ENABLED || process.env.ENABLE_RTC_OFFLINE === 'true') return;
    if(await stockBlockReason()) return;
    const clock = scheduleClock();
    const clockKey = `${clock.isoDate} ${clock.time}`;
    const schedules = (await db.ref(paths.schedules).get()).val() || {};
    const due = [];
    for (const [id, x] of Object.entries(schedules)) {
      if (!x || x.enabled !== true || x.archived) continue;
      const dayMatches = x.mode === 'once'
        ? x.date === clock.isoDate
        : scheduleDaysMatch(x.days, clock.day);
      if (!dayMatches) continue;
      if (x.mode === 'weekly' && Array.isArray(x.meals) && x.meals.length) {
        for (const m of x.meals) if (m.time === clock.time) due.push([id, x, m.meal]);
      } else if (x.time === clock.time) due.push([id, x, x.meal || 'custom']);
    }
    if (!due.length) return;
    const commands = (await db.ref(paths.commands).get()).val() || {};
    const remainingCooldown = cooldownRemaining(commands);
    if (remainingCooldown) {
      if (lastScheduleClock !== clockKey) console.warn(`[SCHEDULE] Cooldown active: ${remainingCooldown}ms; due schedules will not be replayed`);
      lastScheduleClock = clockKey;
      return;
    }
    const active = Object.entries(commands).filter(([, c]) => c?.type === 'feeding_assignment' &&
      (c.status === 'claimed' || (c.status === 'pending' && Date.parse(c.expiresAt) > Date.now())));
    if (active.length) {
      if (lastScheduleClock !== clockKey) {
        console.warn('[SCHEDULE] Due feeding blocked by active command(s):',
          active.map(([id,c]) => ({ id, status:c.status, claimedAt:c.claimedAt || null,
            expiresAt:c.expiresAt || null,
            expired: Number.isFinite(Date.parse(c.expiresAt)) && Date.parse(c.expiresAt) <= Date.now() })));
        console.warn('[SCHEDULE] A claimed command may already have dispensed feed. Verify physically and reconcile manually; never replay automatically.');
      }
      lastScheduleClock = clockKey;
      return;
    }
    lastScheduleClock = clockKey;
    const assignments = groupedAssignments(due);
    if (!assignments) { console.warn('[SCHEDULE] Invalid or conflicting scheduled group'); return; }
    const scheduleIds = due.map(([id])=>id);
    // Stable per-minute ID prevents duplicate commands after server restart.
    const commandId=`sch_group_${clock.date}_${clock.time.replace(':','')}`;
    const ref=db.ref(`${paths.commands}/${commandId}`);
    const command={type:'feeding_assignment',source:'schedule',scheduleIds,
      assignments,status:'pending',createdAt:new Date().toISOString(),
      expiresAt:new Date(Date.now()+120000).toISOString(),createdBy:'system-scheduler'};
    const tx=await ref.transaction(old=>old===null?command:undefined,undefined,false);
    if(tx.committed) {
      console.log('[SCHEDULE] Queued synchronized group',commandId,JSON.stringify(assignments));
      for(const [id,x] of due) if(x.mode==='once') await db.ref(`${paths.schedules}/${id}`).update({
        archived:true,archivedAt:new Date().toISOString(),archiveReason:'attempt_queued',commandId
      });
    }
  } catch (err) {
    console.error('[SCHEDULE] Dispatcher failed:', err.message);
  } finally { scheduleDispatchBusy = false; }
}
if (!process.env.VERCEL) setInterval(dispatchScheduledFeedings, SCHEDULE_TICK_MS);
console.log(`[SCHEDULE] Dispatcher ${AUTO_SCHEDULE_ENABLED ? 'ENABLED' : 'DISABLED'} timezone=${SCHEDULE_TZ}`);
// Explicit admin recovery only. Never replay an uncertain feeding command.
app.post('/api/feeding-recovery/:id', ...protectedApi, adminOnly, async (req,res)=>{
  try {
    const id=req.params.id;
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(id) || req.body?.confirmedPowerOffAndInspected !== true)
      return res.status(400).json({error:'Confirm controller and motor are off and inspect the feed first.'});
    const device=liveDeviceStatus(await read('device'));
    if(device.online) return res.status(409).json({error:'Turn off ESP32 and wait until Offline.'});
    const ref=db.ref(`${paths.commands}/${id}`);
    const initial=(await ref.get()).val();
    if(!initial || initial.type!=='feeding_assignment') return res.status(404).json({error:'Unknown feeding command'});
    const tx=await ref.transaction(c=>{
      if(!c || c.type!=='feeding_assignment' || !(c.status==='claimed' || (c.status==='pending' && c.claim))) return undefined;
      return {...c,status:'failed',finishedAt:new Date().toISOString(),deviceNote:'Manually resolved; actual feed unverified; no automatic retry',resolvedBy:req.user.uid};
    },undefined,false);
    if(!tx.committed) return res.status(409).json({error:'Command no longer unresolved'});
    return res.json({ok:true,id,status:'failed'});
  } catch(e){return res.status(500).json({error:e.message});}
});
// RTC advance delivery: one immutable upcoming group, reserved before transmission.
let rtcDeliveryBusy = false;
app.get('/api/device/rtc-next', requireFirebase, async (req,res)=>{
  if(!deviceAuthorized(req,res)) return;
  const deviceId=String(req.query.deviceId||'');
  if(deviceId!==(process.env.ESP32_DEVICE_ID||'hog-controller-01')) return res.status(403).json({error:'Device mismatch'});
  if(process.env.ENABLE_RTC_OFFLINE!=='true' || !AUTO_SCHEDULE_ENABLED) return res.json({command:null,serverEpoch:Math.floor(Date.now()/1000)});
  if(SCHEDULE_TZ!=='Asia/Manila') return res.status(409).json({error:'RTC mode requires Asia/Manila'});
  if(rtcDeliveryBusy) return res.status(503).json({error:'Retry'});
  rtcDeliveryBusy=true;
  try {
    const now=Date.now(), epoch=Math.floor(now/1000);
    const commands=await recoverStaleRtcClaims();
    const reserved=Object.entries(commands).find(([,c])=>c?.status==='claimed' && c.rtcAdvance===true);
    if(reserved) return res.json({serverEpoch:epoch,command:{id:reserved[0],...reserved[1]}});
    if(await stockBlockReason()) return res.json({serverEpoch:epoch,command:null});
    if(cooldownRemaining(commands,now)) return res.json({serverEpoch:epoch,command:null});
    if(Object.values(commands).some(c=>c?.type==='feeding_assignment' && (c.status==='claimed'||(c.status==='pending'&&Date.parse(c.expiresAt)>now)))) return res.json({serverEpoch:epoch,command:null});
    const schedules=(await db.ref(paths.schedules).get()).val()||{};
    const groups=new Map();
    // Include yesterday for schedules whose five-minute delay crosses midnight.
    for(let day=-1;day<8;day++) {
      const clock=scheduleClock(new Date(now+day*86400000));
      for(const [id,x] of Object.entries(schedules)) {
        if(!x || x.enabled!==true || x.archived) continue;
        if(x.mode==='once'?x.date!==clock.isoDate:!scheduleDaysMatch(x.days,clock.day)) continue;
        for(const m of (Array.isArray(x.meals)&&x.meals.length?x.meals:[{time:x.time}])) {
          if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(m.time||'')) continue;
          // Keep the selected schedule and command ID unchanged; execute five minutes later.
          const due=Date.parse(`${clock.isoDate}T${m.time}:00+08:00`)+5*60*1000;
          if(due+60000<=now || due>now+5*60000) continue;
          const key=`sch_group_${clock.date}_${m.time.replace(':','')}`;
          if(commands[key]) continue;
          if(!groups.has(due)) groups.set(due,{key,items:[]});
          groups.get(due).items.push([id,x]);
        }
      }
    }
    const due=[...groups.keys()].sort((a,b)=>a-b)[0];
    if(due===undefined) return res.json({serverEpoch:epoch,command:null});
    const {key,items}=groups.get(due), assignments=groupedAssignments(items);
    if (!assignments) return res.status(409).json({error:'Invalid or conflicting scheduled group'});
    const command={type:'feeding_assignment',source:'schedule',rtcAdvance:true,status:'claimed',claimedBy:deviceId,claimedAt:new Date().toISOString(),createdAt:new Date().toISOString(),dueEpoch:Math.floor(due/1000),expiresAt:new Date(due+60000).toISOString(),scheduleIds:items.map(([id])=>id),assignments};
    const tx=await db.ref(paths.commands).transaction(old=>{
      const existing=old||{};
      if(existing[key] || cooldownRemaining(existing) || Object.values(existing).some(c=>c?.type==='feeding_assignment' && (c.status==='claimed'||(c.status==='pending'&&(c.claim||Date.parse(c.expiresAt)>Date.now()))))) return undefined;
      return {...existing,[key]:command};
    },undefined,false);
    if(!tx.committed) return res.status(503).json({error:'Retry reservation'});
    return res.json({serverEpoch:epoch,command:{id:key,...command}});
  } catch(e){return res.status(500).json({error:e.message});} finally {rtcDeliveryBusy=false;}
});
app.post('/api/device/rtc-ack',requireFirebase,async(req,res)=>{
  if(!deviceAuthorized(req,res))return;
  const id=String(req.body?.id||'');
  if(!/^sch_group_\d{8}_\d{4}$/.test(id))return res.status(400).json({error:'Invalid id'});
  try {const ref=db.ref(`${paths.commands}/${id}`), c=(await ref.get()).val();
    if(!c?.rtcAdvance||c.status!=='claimed'||c.claimedBy!==req.body.deviceId)return res.status(409).json({error:'Not reserved'});
    await ref.update({rtcStoredAt:new Date().toISOString()}); return res.json({ok:true});
  }catch(e){return res.status(500).json({error:e.message});}
});
app.get('/api/device/next-feeding', requireFirebase, async (req, res) => {
  if (!deviceAuthorized(req, res)) return;
  try {
    const deviceId = String(req.query.deviceId || '');
    const expectedId = process.env.ESP32_DEVICE_ID || 'hog-controller-01';
    if (deviceId !== expectedId) {
      console.warn('[FEED] Device ID mismatch:', deviceId);
      return res.status(403).json({
        error: 'Device ID mismatch'
      });
    }
    if(await stockBlockReason()) return res.json({command:null});
    const all = (await db.ref(paths.commands).get()).val() || {};
    const now = Date.now();
    const remainingCooldown = cooldownRemaining(all, now);
    if (remainingCooldown) return res.json({command:null,cooldownRemainingMs:remainingCooldown});
    const feedingCommands = Object.entries(all)
      .filter(([, cmd]) => cmd?.type === 'feeding_assignment');
    const eligible = feedingCommands
      .filter(([, cmd]) =>
        cmd.status === 'pending' &&
        Number.isFinite(Date.parse(cmd.expiresAt)) &&
        Date.parse(cmd.expiresAt) > now
      )
      .sort((a, b) =>
        String(a[1].createdAt).localeCompare(String(b[1].createdAt))
      );
    if (!eligible.length) {
      const summary = feedingCommands.slice(-10).map(([id, cmd]) => ({
        id,
        status: cmd.status,
        expiresAt: cmd.expiresAt,
        expired: Number.isFinite(Date.parse(cmd.expiresAt))
          ? Date.parse(cmd.expiresAt) <= now
          : null
      }));
      if (summary.length && (Date.now() - (app.locals.lastNoCommandLog || 0) > 30000)) {
        console.log('[FEED] No eligible command:', JSON.stringify(summary));
        app.locals.lastNoCommandLog = Date.now();
      }
      return res.json({ command: null });
    }
    // DAGDAG NA DEBUG CODE
    console.log('[FEED DEBUG] Pending commands:', eligible.length);
    console.log('[FEED DEBUG] Claimed commands:',
      feedingCommands
        .filter(([, cmd]) => cmd.status === 'claimed')
        .map(([id, cmd]) => ({
          id,
          claimedAt: cmd.claimedAt,
          expiresAt: cmd.expiresAt
        }))
    );
    const claimed = feedingCommands.find(([, cmd]) => cmd.status === 'claimed');
    if (claimed) {
      const [blockedId, blockedCmd] = claimed;
      console.warn('[FEED] Claim blocked by unresolved command:', {
        id: blockedId, claimedAt: blockedCmd.claimedAt || null,
        expiresAt: blockedCmd.expiresAt || null,
        expired: Number.isFinite(Date.parse(blockedCmd.expiresAt)) && Date.parse(blockedCmd.expiresAt) <= Date.now()
      });
      return res.json({ command: null });
    }
    const [id] = eligible[0];
    const ref = db.ref(`${paths.commands}/${id}`);
    // Firebase RTDB can invoke a parent-node transaction with a local null
    // snapshot before the server's existing command arrives. Returning undefined
    // at that point aborts the claim even though the command is valid.
    // Claim an initially absent dedicated child instead; only one poller wins.
    const claimRef = ref.child('claim');
    const claimId = require('crypto').randomBytes(16).toString('hex');
    const claimTx = await claimRef.transaction(current => current == null
      ? { token: claimId, deviceId, startedAt: new Date().toISOString() }
      : undefined, undefined, false);
    if (!claimTx.committed || claimTx.snapshot.val()?.token !== claimId) {
      console.warn('[FEED] Already reserved:', id);
      return res.json({ command: null });
    }
    // Re-read after taking the exclusive claim. Never revive an expired,
    // cancelled or already processed command.
    const fresh = (await ref.get()).val();
    if (!fresh || fresh.status !== 'pending' ||
        !Number.isFinite(Date.parse(fresh.expiresAt)) ||
        Date.parse(fresh.expiresAt) <= Date.now() ||
        fresh.claim?.token !== claimId) {
      console.warn('[FEED] Claim not deliverable:', id,
        fresh?.status, fresh?.expiresAt);
      // Keep the reservation for manual review rather than risking a duplicate.
      return res.json({ command: null });
    }
    const claimedAt = new Date().toISOString();
    await ref.update({ status: 'claimed', claimedAt, claimedBy: deviceId });
    const claimedCommand = (await ref.get()).val();
    console.log('[FEED] Command claimed:', id, 'by', deviceId);
    return res.json({ command: { id, ...claimedCommand } });
  } catch (err) {
    console.error('[FEED] Command delivery error:', err);
    return res.status(500).json({
      error: 'Unable to retrieve feeding command'
    });
  }
});
// Live measured progress from the controller; never estimate movement from time alone.
// Device-authenticated, hog-specific sensor and calibrated-backup notifications.
app.post('/api/device/feeding-alert',requireFirebase,async(req,res)=>{
  if(!deviceAuthorized(req,res))return;
  try {
    const id=String(req.body?.id||''), hog=Number(req.body?.hog);
    const kind=String(req.body?.kind||'');
    if(!/^[A-Za-z0-9_-]{8,100}$/.test(id) || ![1,2,3].includes(hog) ||
       !['hx711_fault','backup_completed'].includes(kind))
      return res.status(400).json({error:'Invalid feeding alert'});
    if(String(req.body?.deviceId||'')!==(process.env.ESP32_DEVICE_ID||'hog-controller-01'))
      return res.status(403).json({error:'Device mismatch'});
    const cmd=(await db.ref(`${paths.commands}/${id}`).get()).val();
    if(!cmd || cmd.type!=='feeding_assignment' || cmd.assignments?.[hog-1]?.enabled!==true)
      return res.status(404).json({error:'Unknown Hog assignment'});
    const key=`${id}_h${hog}_${kind}`;
    const record={title:kind==='hx711_fault'?`HX711 ERROR - HOG ${hog}`:`BACKUP DISPENSING - HOG ${hog}`,
      message:String(req.body?.message||'').slice(0,300),type:kind==='hx711_fault'?'warning':'info',
      hog,commandId:id,kind,backup:req.body?.backup===true,
      durationMs:Number(req.body?.durationMs)||0,estimatedGrams:Number(req.body?.estimatedGrams)||0,
      timestamp:new Date().toISOString(),source:'esp32'};
    await db.ref(`${paths.notifications}/${key}`).transaction(old=>old===null?record:undefined,undefined,false);
    await dispatchHostedPush('notification:'+key, record.title, record.message, record.type);
    res.json({ok:true});
  }catch(e){res.status(500).json({error:'Unable to store device alert'});}
});
app.post('/api/device/feeding-progress', requireFirebase, async (req,res)=>{
  if(!deviceAuthorized(req,res)) return;
  try {
    const id=String(req.body?.id||'');
    if(!/^[A-Za-z0-9_-]{8,100}$/.test(id)) return res.status(400).json({error:'Invalid command ID'});
    const ref=db.ref(`${paths.commands}/${id}`);
    const cmd=(await ref.get()).val();
    if(!cmd || cmd.type!=='feeding_assignment' || cmd.status!=='claimed') return res.status(409).json({error:'No active claimed command'});
    if(String(req.body?.deviceId||'')!==(process.env.ESP32_DEVICE_ID||'hog-controller-01')) return res.status(403).json({error:'Device mismatch'});
    const hogs=req.body?.hogs;
    if(!Array.isArray(hogs) || ![1,3].includes(hogs.length)) return res.status(400).json({error:'Expected Hog 1 state or three hog states'});
    const now=new Date().toISOString();
    const updates={};
    for(let i=0;i<3;i++) {
      const assigned=cmd.assignments?.[i];
      const item=hogs.find(h=>Number(h?.hog)===i+1);
      if(!assigned || !item) return res.status(400).json({error:'Expected all three Hog states'});
      const grams=Number(item.grams);
      if(!Number.isFinite(grams)||grams<0||grams>5500) return res.status(400).json({error:'Invalid grams'});
      const enabled=assigned.enabled===true;
      const target=enabled?Number(assigned.targetGrams):0;
      const estimated=item.estimated===true || item.mode==='estimated_time_backup';
      updates[`feedingStatus/hog${i+1}`]={hog:i+1,sessionId:id,deviceId:String(req.body.deviceId),
        status:enabled?(item.active===true?'DISPENSING':'IN_PROGRESS'):'NOT_SCHEDULED',
        actualGrams:estimated?null:Math.round(grams),estimatedGrams:estimated?Math.round(grams):null,
        estimated,dispensingMode:estimated?'estimated_time_backup':'measured_hx711',
        durationMs:Number.isFinite(Number(item.durationMs))?Number(item.durationMs):0,
        targetGrams:target,percent:enabled?Math.min(100,Math.max(0,Math.round(100*grams/target))):0,
        phase:String(req.body.phase||'').slice(0,24),updatedAt:now};
    }
    updates[`${paths.commands}/${id}/lastProgressAt`]=now;
    await db.ref().update(updates);
    res.json({ok:true});
  } catch(e){res.status(500).json({error:e.message});}
});
app.get('/api/feeding-live', ...protectedApi, async (req,res)=>{
  res.set('Cache-Control','no-store');
  try {
    const [commands, states] = await Promise.all([recoverStaleRtcClaims(),db.ref('feedingStatus').get()]);
    const commandRows=Object.entries(commands).filter(([,c])=>c?.type==='feeding_assignment')
      .map(([id,c])=>({id,source:c.source||'manual',scheduleId:c.scheduleId||null,
        createdAt:c.createdAt,claimedAt:c.claimedAt||null,finishedAt:c.finishedAt||null,
        expiresAt:c.expiresAt||null,status:c.status,deviceNote:c.deviceNote||'',
        assignments:c.assignments||[],historyHidden:c.historyHidden===true,canDelete:canHideExecution(c)}))
      .sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    const visibleHistory=commandRows.filter(c=>!c.historyHidden);
    const history=req.query.history==='all'?visibleHistory:visibleHistory.slice(0,25);
    const now=Date.now();
    for(const c of history) if(c.status==='pending' && Date.parse(c.expiresAt)<=now)c.status='expired';
    const active=commandRows.find(c=>c.status==='claimed')||null;
    // Show the most recently created command as latest, not an older stuck claim.
    // Keep active separately so the UI can still warn about unresolved feeding.
    const latest=commandRows[0]||null;
    const raw=states.val()||{};
    const hogs=[1,2,3].map(h=>{
      const assignment=latest?.assignments?.[h-1];
      const state=raw[`hog${h}`]||{};
      const matching=latest && state.sessionId===latest.id;
      const target=assignment?.enabled?Number(assignment.targetGrams):0;
      const measured=matching?Number(state.actualGrams)||0:0;
      const status=!latest?'IDLE':!assignment?.enabled?'NOT_SCHEDULED':
        latest.status==='completed'?'COMPLETED':latest.status==='failed'?'FAILED':
        latest.status==='claimed'?(matching?state.status:'CLAIMED'):
        latest.status==='pending'?'PENDING':latest.status==='expired'?'EXPIRED':'IDLE';
      return {hog:h,status,targetGrams:target,actualGrams:measured,
        percent:target>0&&matching?Math.max(0,Math.min(100,Math.round(measured/target*100))):0,
        updatedAt:matching?state.updatedAt:null};
    });
    res.json({schedulerEnabled:AUTO_SCHEDULE_ENABLED,timeZone:SCHEDULE_TZ,latest,active,history,hogs});
  } catch(e){res.status(500).json({error:e.message});}
});
async function archiveFinishedSchedules(current,id) {
  if(current?.type!=='feeding_assignment' || current.source!=='schedule') return;
  const ids=new Set(Array.isArray(current.scheduleIds)?current.scheduleIds:[]);
  if(current.scheduleId) ids.add(current.scheduleId);
  const schedules=await read('schedules')||{};
  // Legacy grouped commands may lack schedule IDs. Match only the exact due minute,
  // pre-existing one-time schedules and the recorded hog assignments.
  const match=/^sch_group_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})$/.exec(id);
  if(!ids.size && match) {
    const date=`${match[1]}-${match[2]}-${match[3]}`, time=`${match[4]}:${match[5]}`;
    const candidates=Object.entries(schedules).filter(([,x])=>x?.mode==='once' && !x.archived && x.date===date && x.time===time && Date.parse(x.createdAt)<=Date.parse(current.createdAt) && schedulePens(x.pen).length && schedulePens(x.pen).every(h=>current.assignments?.[h-1]?.enabled===true && Number(current.assignments[h-1].targetGrams)===Math.round(Number(x.amountKg)*1000)));
    for(const [sid,x] of candidates) if(!candidates.some(([other,y])=>other!==sid && schedulePens(y.pen).some(h=>schedulePens(x.pen).includes(h)))) ids.add(sid);
  }
  for(const sid of ids) {
    const x=schedules[sid];
    if(x?.mode!=='once' || (x.archived && x.commandId===id && x.enabled===false)) continue;
    const sr=db.ref(`${paths.schedules}/${sid}`);
    await sr.transaction(value=>{
      if(value===null) return null;
      if(value.mode!=='once'||(value.commandId&&value.commandId!==id)||value.createdAt!==x.createdAt||value.date!==x.date||value.time!==x.time) return undefined;
      return {...value,enabled:false,archived:true,archivedAt:new Date().toISOString(),archiveReason:'attempt_finished',commandId:id};
    },undefined,false);
  }
}
app.post('/api/device/feeding-result',requireFirebase,async(req,res)=>{
  if(!deviceAuthorized(req,res))return;
  try{
    const id=String(req.body?.id||'');
    if(!/^[A-Za-z0-9_-]{8,100}$/.test(id))return res.status(400).json({error:'Invalid id'});
    const ref=db.ref(`${paths.commands}/${id}`);
    const current=(await ref.get()).val();
    if(!current || current.type!=='feeding_assignment')return res.status(404).json({error:'Unknown command'});
    if(current.status==='completed'||(current.status==='failed'&&current.recoveryReason!=='rtc_result_timeout')){await archiveFinishedSchedules(current,id);return res.json({ok:true});}
    if(current.status!=='claimed'&&current.recoveryReason!=='rtc_result_timeout')return res.status(409).json({error:'Command not claimed'});
    const result=String(req.body?.result||'failed');
    if(!['completed','failed'].includes(result))return res.status(400).json({error:'Invalid result'});
    const tx=await ref.transaction(c=>{
      if(c===null)return null;
      if(c.type!=='feeding_assignment'||!(c.status==='claimed'||(c.status==='failed'&&c.recoveryReason==='rtc_result_timeout')))return undefined;
      const next={...c,status:result,finishedAt:new Date().toISOString(),deviceNote:String(req.body?.note||'').slice(0,120)};
      if(c.recoveryReason==='rtc_result_timeout'){next.lateResultAt=next.finishedAt;delete next.recoveryReason;}
      return next;
    },undefined,false);
    if(!tx.committed||!tx.snapshot.val())return res.status(409).json({error:'Command already resolved'});
    await archiveFinishedSchedules(tx.snapshot.val(),id);
    res.json({ok:true});
  }catch(e){res.status(500).json({error:e.message});}
});
// PIR monitoring: ESP32 reports events only after the relevant hog's feed release.
// Motion is not proof of eating; timestamps/durations describe possible feeding activity.
const PIR_EVENT_TYPES = new Set(['no_motion','motion_started','motion_ended','delayed_motion']);
app.post('/api/device/pir-event', requireFirebase, async (req, res) => {
  if (!deviceAuthorized(req, res)) return;
  try {
    const e = req.body || {};
    const deviceId = String(e.deviceId || '');
    const hog = Number(e.hog);
    const eventId = String(e.eventId || '');
    const sessionId = String(e.sessionId || '');
    const kind = String(e.kind || '');
    const durationMs = e.durationMs == null ? null : Number(e.durationMs);
    if (deviceId !== (process.env.ESP32_DEVICE_ID || 'hog-controller-01')) return res.status(403).json({error:'Device mismatch'});
    if (![1,2,3].includes(hog) || !PIR_EVENT_TYPES.has(kind) ||
        !/^[A-Za-z0-9_-]{8,100}$/.test(eventId) ||
        !/^[A-Za-z0-9_-]{8,100}$/.test(sessionId) ||
        (durationMs !== null && (!Number.isInteger(durationMs) || durationMs < 0 || durationMs > 86400000))) {
      return res.status(400).json({error:'Invalid PIR event'});
    }
    if (kind === 'motion_ended' && durationMs === null) return res.status(400).json({error:'Activity duration required'});
    const timestamp = new Date().toISOString();
    const supplied = typeof e.timestamp === 'string' && Number.isFinite(Date.parse(e.timestamp)) ? e.timestamp : null;
    const record = {eventId,sessionId,deviceId,hog,kind,timestamp:supplied || timestamp,
      receivedAt:timestamp,timestampEstimated:!supplied,
      ...(durationMs !== null ? {durationMs} : {}),
      description:kind==='no_motion'?'No feeding-area motion after release':
        kind==='delayed_motion'?'Motion detected after no-motion alert':
        kind==='motion_started'?'Possible feeding-area activity started':'Possible feeding-area activity ended'};
    const eventRef = db.ref(`pirActivity/${eventId}`);
    const tx = await eventRef.transaction(old => old === null ? record : undefined, undefined, false);
    if (!tx.committed) return res.json({ok:true,duplicate:true,eventId});
    const updates = {};
    updates[`pirStatus/hog${hog}`] = {hog,kind,sessionId,updatedAt:timestamp,
      ...(durationMs !== null ? {durationMs} : {})};
    if (kind === 'no_motion' || kind === 'delayed_motion') {
      const title = kind === 'no_motion' ? `NO MOTION - HOG ${hog}` : `DELAYED MOTION - HOG ${hog}`;
      const message = kind === 'no_motion'
        ? `No motion detected in Hog ${hog} feeding area after feed release.`
        : `Motion detected in Hog ${hog} feeding area after a no-motion alert.`;
      updates[`${paths.anomalies}/pir_${eventId}`] = {
        eventId,sessionId,deviceId,hog,rule:kind==='no_motion'?'pir_no_motion':'pir_delayed_motion',
        title,message,type:kind==='no_motion'?'warning':'info',status:'Open',timestamp,source:'esp32-pir'
      };
    }
    // A short PIR interval is a monitoring warning, not proof of intake or illness.
    const shortActivity = kind === 'motion_ended' && durationMs > 0 && durationMs < 60000;
    if (shortActivity) {
      const seconds = Number((durationMs / 1000).toFixed(3));
      updates[`${paths.anomalies}/pir_${eventId}`] = {
        eventId,sessionId,deviceId,hog,rule:'pir_short_activity',
        title:`Unusually Short Feeding Activity - Hog ${hog}`,
        message:`Feeding-area movement ended after only ${seconds} seconds. Please inspect the feeding area and check the hog.`,
        type:'warning',status:'Open',timestamp:record.timestamp,source:'esp32-pir',durationMs
      };
    }
    if (!shortActivity && (kind === 'motion_started' || kind === 'motion_ended')) {
      const title = kind === 'motion_started' ? `Hog ${hog} is possibly eating` : `Hog ${hog} feeding-area activity ended`;
      const message = kind === 'motion_started' ? `Motion detected after feed release at Hog ${hog}.` : `Motion ended at Hog ${hog}. Activity duration: ${Math.floor(durationMs/60000)}m ${Math.floor(durationMs%60000/1000)}s.`;
      updates[`${paths.notifications}/pir_${eventId}`] = {eventId,sessionId,deviceId,hog,title,message,type:'info',timestamp:record.timestamp,source:'esp32-pir'};
    }
    await db.ref().update(updates);
    const alert = updates[`${paths.anomalies}/pir_${eventId}`];
    if (alert) await dispatchHostedPush('anomaly:pir_'+eventId, alert.title, alert.message, alert.type);
    const activityNotice=updates[`${paths.notifications}/pir_${eventId}`];
    if(activityNotice) await dispatchHostedPush('notification:pir_'+eventId,activityNotice.title,activityNotice.message,activityNotice.type);
    return res.json({ok:true,eventId});
  } catch (err) {
    console.error('PIR event failed:',err.message);
    return res.status(500).json({error:'Could not save PIR event; retry with the same eventId'});
  }
});
app.get('/api/pir-activity', ...protectedApi, anomalyReaders, async (req, res) => {
  console.log("PIR TEST RUNNING");
  console.log('[PIR TEST] Updated endpoint reached');

  try {
    console.log('[PIR TEST] Reading pirActivity...');
    const eventsSnap = await db.ref('pirActivity').get();

    console.log('[PIR TEST] Reading pirStatus...');
    const statusSnap = await db.ref('pirStatus').get();

    console.log('[PIR TEST] Firebase reads successful');

    const events = objectValues(eventsSnap.val())
      .sort((a, b) =>
        String(b.receivedAt || '').localeCompare(
          String(a.receivedAt || '')
        )
      );

    return res.json({
      events: req.userRole==='Farm Worker'?events.slice(0,12):req.query.history==='all'?events:events.slice(0,200),
      hogs: statusSnap.val() || {},
      generatedAt: new Date().toISOString()
    });

  } catch (err) {
    console.error('[PIR ACTIVITY ERROR]', err);

    return res.status(500).json({
      error: 'Could not load PIR activity'
    });
  }
});

// Account APIs restored to match public/js/app.js.
app.get('/api/admin/users', ...protectedApi, adminOnly, async (req,res) => {
  try {
    const page = await admin.auth().listUsers(50, typeof req.query.pageToken === 'string' ? req.query.pageToken : undefined);
    const users = await Promise.all(page.users.map(async u => {
      const stored = (await db.ref('userRoles').child(u.uid).get()).val();
      return {uid:u.uid,email:u.email || '',disabled:u.disabled,readOnlyFeatures:await workerGrants(u.uid),role:stored === 'Farm Owner/Admin' ? 'Admin' : normalizeRole(stored) || 'Farm Worker'};
    }));
    res.json({users,nextPageToken:page.pageToken || null});
  } catch(e) { console.error('[USERS]',e.code); res.status(500).json({error:'Could not load registered accounts.'}); }
});
app.put('/api/admin/users/:uid/role', ...protectedApi, adminOnly, async (req,res) => {
  try {
    const uid=req.params.uid, role=normalizeRole(req.body?.role);
    if (!role || !/^[^.#$\[\]/\x00-\x1f\x7f]{1,128}$/.test(uid)) return res.status(400).json({error:'Invalid account or role.'});
    if(uid===req.user.uid) return res.status(403).json({error:'Your Admin account is protected.'});
    const user=await admin.auth().getUser(uid);
    if(user.disabled) return res.status(403).json({error:'Disabled accounts cannot be assigned roles.'});
    const result=await db.ref('userRoles').child(uid).transaction(old => ['Admin','Farm Owner/Admin'].includes(old) ? undefined : role);
    if(!result.committed) return res.status(403).json({error:'Existing Admin accounts are protected.'});
    try { await writeActivity(req,'Changed user role','User management',{uid,role}); } catch(e) { console.error('[AUDIT]',e.code); }
    res.json({message:'Account role saved successfully.'});
  } catch(e) { console.error('[ROLE]',e.code); res.status(500).json({error:'Could not save account role.'}); }
});
// Account-specific guard: historical timeout records remain available for late results.
function accountFeedingBlocker(uid, schedules, commands, now=Date.now()) {
  const owned = new Set(Object.entries(schedules).filter(([,x])=>x?.createdBy===uid).map(([id])=>id));
  return Object.values(commands).some(c=>{
    if(c?.type!=='feeding_assignment') return false;
    const live=c.status==='claimed' || (c.status==='pending' && (c.claim || !Number.isFinite(Date.parse(c.expiresAt)) || Date.parse(c.expiresAt)>now));
    if(!live) return false;
    if(c.createdBy===uid) return true;
    if(Array.isArray(c.scheduleIds) && c.scheduleIds.length) {
      return c.scheduleIds.some(id=>owned.has(id) || !schedules[id] || !schedules[id].createdBy);
    }
    return !c.createdBy || c.createdBy==='system-scheduler';
  });
}
// Session-bound, server-side administrator deletion authorization (Vercel-safe).
const adminLockCrypto = require('crypto');
function adminUnlockRef(req) {
  const key=adminLockCrypto.createHash('sha256').update(readCookie(req,'enriquez_session')).digest('hex');
  return db.ref('adminDeletionUnlocks').child(req.user.uid).child(key);
}
app.post('/api/admin/deletion-lock', ...protectedApi, adminOnly, async(req,res)=>{
  try {
    const ref=adminUnlockRef(req);
    if(req.body?.unlock!==true){await ref.remove();return res.json({ok:true});}
    const user=await admin.auth().getUser(req.user.uid);
    const key=process.env.FIREBASE_WEB_API_KEY;
    if(!key)return res.status(503).json({error:'Firebase Web API key is not configured.'});
    if(!user.email || typeof req.body.password!=='string' || !req.body.password)return res.status(400).json({error:'Enter your current password.'});
    const r=await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(key)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:user.email,password:req.body.password,returnSecureToken:true})});
    const data=await r.json();
    if(!r.ok || data.localId!==req.user.uid || !data.idToken)return res.status(403).json({error:'Password verification failed.'});
    const token=adminLockCrypto.randomBytes(32).toString('hex');
    await ref.set({hash:adminLockCrypto.createHash('sha256').update(token).digest('hex'),expires:Date.now()+300000});
    res.set('Cache-Control','no-store');res.json({token});
  }catch(e){res.status(500).json({error:'Could not change administrator protection.'});}
});
async function adminDeletionAllowed(req){
  const token=req.headers['x-admin-deletion-token'];
  if(typeof token!=='string'||! /^[a-f0-9]{64}$/.test(token))return false;
  const grant=(await adminUnlockRef(req).get()).val();
  return !!grant && grant.expires>Date.now() && grant.hash===adminLockCrypto.createHash('sha256').update(token).digest('hex');
}
// Account deletion: never revoke or replay a feeding command stored on the controller.
app.delete('/api/admin/users/:uid', ...protectedApi, adminOnly, async (req,res) => {
  const uid=req.params.uid;
  if (!/^[^.#$\[\]/\x00-\x1f\x7f]{1,128}$/.test(uid)) return res.status(400).json({error:'Invalid account.'});
  if(uid===req.user.uid) return res.status(403).json({error:'Your Admin account is protected.'});
  let deletionMutex=null, mutexId=null;
  try {
    const auth=admin.auth();
    const roleRef=db.ref('userRoles').child(uid);
    const stored=(await roleRef.get()).val();
    const deletingAdmin=['Admin','Farm Owner/Admin'].includes(stored);
    if(deletingAdmin){
      if(!await adminDeletionAllowed(req))return res.status(403).json({error:'Unlock Admin Protection first.'});
      deletionMutex=db.ref('adminDeletionMutex');mutexId=adminLockCrypto.randomBytes(16).toString('hex');
      const lock=await deletionMutex.transaction(old=>old && old.expires>Date.now()?undefined:{id:mutexId,expires:Date.now()+300000});
      if(!lock.committed){mutexId=null;return res.status(409).json({error:'Another administrator deletion is in progress.'});}
      const actor=await auth.getUser(req.user.uid);
      const actorRole=(await db.ref('userRoles').child(req.user.uid).get()).val();
      if(actor.disabled || !['Admin','Farm Owner/Admin'].includes(actorRole))return res.status(403).json({error:'An active administrator must remain.'});
    }
    const user=await auth.getUser(uid);
    const schedules=(await read('schedules'))||{};
    const owned=Object.entries(schedules).filter(([,x])=>x?.createdBy===uid);
    if(owned.some(([,x])=>!x.archived && x.enabled===true)) return res.status(409).json({error:'Pause or delete this account’s active feeding schedules first, then retry account deletion.'});
    const commands=(await read('commands'))||{};
    if(accountFeedingBlocker(uid,schedules,commands)) return res.status(409).json({error:'An active or reserved feeding command belongs to this account or has unknown ownership. Wait for safe completion before deleting this account.'});
    // Disable access before cleanup; if cleanup fails, leave the account disabled for a safe retry.
    await auth.updateUser(uid,{disabled:true});
    await auth.revokeRefreshTokens(uid);
    const latestRole=(await roleRef.get()).val();
    if(['Admin','Farm Owner/Admin'].includes(latestRole) && (!deletingAdmin || !await adminDeletionAllowed(req))) {
      if(!user.disabled) await auth.updateUser(uid,{disabled:false});
      return res.status(403).json({error:'Existing Admin accounts are protected.'});
    }
    const latest=(await read('schedules'))||{};
    if(Object.values(latest).some(x=>x?.createdBy===uid && !x.archived && x.enabled===true)) return res.status(409).json({error:'An active schedule was found during cleanup. Account access is disabled; resolve the schedule before retrying.'});
    const latestCommands=(await read('commands'))||{};
    if(accountFeedingBlocker(uid,latest,latestCommands)) return res.status(409).json({error:'An active or reserved feeding command was found during cleanup. Account access is disabled; wait for safe completion before retrying.'});
    // Preserve historical and unresolved RTC references for late-result reconciliation.
    const unresolvedIds=new Set(Object.values(latestCommands).filter(c=>c?.recoveryReason==='rtc_result_timeout').flatMap(c=>Array.isArray(c.scheduleIds)?c.scheduleIds:[]));
    const updates={};
    for(const [id,x] of Object.entries(latest)) if(x?.createdBy===uid && !x.archived) {
      if(unresolvedIds.has(id)) updates[`${paths.schedules}/${id}`]={...x,enabled:false,archived:true,archivedAt:new Date().toISOString(),archiveReason:'account_deleted_unverified_result'};
      else updates[`${paths.schedules}/${id}`]=null;
    }
    updates[`notificationDevices/${uid}`]=null;
    updates[`adminDeletionUnlocks/${uid}`]=null;
    updates[`userRoles/${uid}`]=null;
    updates[`accessRequests/${uid}/_grants`]=null;
    await db.ref().update(updates);
    await auth.deleteUser(uid);
    try { await writeActivity(req,'Deleted account','User management',{uid,email:user.email||''}); } catch(e) { console.error('[AUDIT]',e.code); }
    return res.json({ok:true,message:'Account deleted successfully.'});
  } catch(e) {
    console.error('[DELETE USER]',e.code||e.message);
    if(e.code==='auth/user-not-found') return res.status(404).json({error:'Account no longer exists. Refresh the account list.'});
    return res.status(500).json({error:'Could not complete account deletion. Refresh the account list and retry; access may already be disabled.'});
  } finally {if(deletionMutex && mutexId)try{await deletionMutex.transaction(old=>old?.id===mutexId?null:undefined);}catch(e){console.error('[ADMIN LOCK]',e.code);}}
});
app.get('/api/account/email-verification', ...protectedApi, async (req,res) => {
  try { const user=await admin.auth().getUser(req.user.uid); res.set('Cache-Control','no-store'); res.json({verified:user.emailVerified}); }
  catch(e) { res.status(500).json({error:'Could not check email verification.'}); }
});
app.post('/api/account/email-verification', ...protectedApi, async (req,res) => {
  try {
    const user=await admin.auth().getUser(req.user.uid);
    if(user.emailVerified) return res.json({verified:true,message:'Your email is already verified.'});
    if(!user.email || typeof req.body?.password !== 'string' || !req.body.password) return res.status(400).json({error:'Enter your current password.'});
    const key=process.env.FIREBASE_WEB_API_KEY;
    if(!key) return res.status(503).json({error:'Firebase Web API key is not configured.'});
    const call=async (method,body)=>{const r=await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${encodeURIComponent(key)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); return {ok:r.ok,data:await r.json()};};
    const auth=await call('signInWithPassword',{email:user.email,password:req.body.password,returnSecureToken:true});
    if(!auth.ok || auth.data.localId!==req.user.uid || !auth.data.idToken) return res.status(400).json({error:'Could not verify your current password. Check your credentials and try again.'});
    const sent=await call('sendOobCode',{requestType:'VERIFY_EMAIL',idToken:auth.data.idToken});
    if(!sent.ok) return res.status(400).json({error:'Could not send verification email. Try again later.'});
    res.json({verified:false,message:'Verification email sent. Check your inbox and spam folder, then click Check status.'});
  } catch(e) { console.error('[EMAIL VERIFY]',e.code); res.status(500).json({error:'Could not send verification email.'}); }
});

// Admin-only HTTP round-trip probe; no feeding operations or database writes.
app.get('/api/admin/network-latency', ...protectedApi, requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store, max-age=0');
  res.json({ok:true, probe:'admin-network-latency', nonce:String(req.query.nonce || '').slice(0,100)});
});

// Read-only diagnostics: never invoke scheduler recovery or send device commands.
app.get('/api/admin/diagnostics', ...protectedApi, requireAdmin, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const checks = [];
  const add = (name, status, tone, detail) => checks.push({name,status,tone,detail});
  add('Backend API','Operational','good','Authenticated diagnostics request received.');
  add('Firebase database','Connected','good','Admin role lookup succeeded.');
  add('Feeding scheduler',AUTO_SCHEDULE_ENABLED?'Enabled':'Disabled',AUTO_SCHEDULE_ENABLED?'good':'warn','Configuration only; execution is not verified.');
  const rtc = process.env.ENABLE_RTC_OFFLINE === 'true';
  add('RTC offline scheduling',rtc?'Enabled':'Disabled',rtc?'good':'neutral','Configuration only; local storage and RTC execution are not verified.');
  add('FCM configuration',firebaseReady?'Initialized':'Unavailable',firebaseReady?'neutral':'warn','Firebase Admin initialized; notification delivery is not tested.');
  const readOnly = async (path) => {
    let timer;
    try { return await Promise.race([db.ref(path).get(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Read timeout')),4000);})]); }
    finally { clearTimeout(timer); }
  };
  const [device,commands] = await Promise.allSettled([readOnly(paths.device),readOnly(paths.commands)]);
  if(device.status==='fulfilled') {
    const raw=device.value.val(); const d=liveDeviceStatus(raw);
    add('ESP32 connectivity',d.online?'Online':d.lastSeen?'Offline':'Not reported',d.online?'good':'warn','Based on the existing 35-second heartbeat threshold.');
    add('Pending offline events',Number.isInteger(raw?.pendingEvents)?String(raw.pendingEvents):'Not reported','neutral','Last reported count; may be stale while offline.');
  } else add('ESP32 connectivity','Unavailable','warn','Device status could not be read.');
  if(commands.status==='fulfilled') {
    const list=Object.values(commands.value.val()||{}).filter(c=>c?.type==='feeding_assignment');
    const now=Date.now();
    const stale=list.filter(c=>rtcClaimTimedOut(c,now)).length;
    const claimed=list.filter(c=>c.status==='claimed').length;
    const pending=list.filter(c=>c.status==='pending'&&(c.claim||!Number.isFinite(Date.parse(c.expiresAt))||Date.parse(c.expiresAt)>now)).length;
    const unverified=list.filter(c=>c.recoveryReason==='rtc_result_timeout').length;
    add('Claimed feeding commands',String(claimed),claimed?'warn':'good','Includes reserved offline schedules; not proof of active dispensing.');
    add('Pending feeding commands',String(pending),pending?'warn':'good','Pending commands that may still block operations.');
    add('Overdue RTC reservations',String(stale),stale?'warn':'good','Uses existing RTC timeout policy; no reservations are changed.');
    add('Unverified RTC results',String(unverified),unverified?'warn':'good','Missing results do not prove feeding failed physically.');
    add('Account deletion feeding guard',claimed||pending?'Account-specific check':'No live feeding blocker',claimed||pending?'warn':'good','Deletion checks command ownership and active schedules. Historical unverified results alone do not block deletion.');
  } else add('Feeding command checks','Unavailable','warn','Command records could not be read.');
  res.json({checks,checkedAt:new Date().toISOString()});
});

require('./access-requests').install(app,{db:()=>db,protectedApi,requireKnownRole,adminOnly,permissions:ROLE_PERMISSIONS,writeActivity});
require('./historical-backup').install(app,{db:()=>db,paths,protectedApi,ownerOrAdmin,adminOnly,writeActivity});
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
module.exports = app;
if (!process.env.VERCEL && require.main === module) {
const server = app.listen(PORT, () => console.log(`Enriquez Farm dashboard running at http\://localhost:${PORT}`));
// Advertise the current LAN address via mDNS; no fixed IP required.
server.on('listening', () => {
  try {
    const { Bonjour } = require('bonjour-service');
    const bonjour = new Bonjour();
    const service = bonjour.publish({name:'Enriquez Feeder', host:'feeder-server.local', type:'http', port:PORT});
    service.on('error', err => console.error('[DISCOVERY]', err.message));
    console.log(`[DISCOVERY] feeder-server.local:${PORT}`);
    server.once('close', () => bonjour.destroy());
  } catch (err) { console.error('[DISCOVERY] Install bonjour-service: npm install bonjour-service', err.message); }
});
server.on('listening', () => { if (firebaseReady) require('./push-notifications')(admin, db, paths, liveDeviceStatus); });
server.on('error', err => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`\nPort ${PORT} is already in use. Do not start a second server. In the other VS Code terminal press Ctrl+C, or find the PID with: netstat -ano | findstr :${PORT}`);
    process.exitCode = 1;
    return;
  }
  console.error('Server failed to start:', err);
  process.exitCode = 1;
});

}
