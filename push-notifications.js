const crypto = require('crypto');
function start(admin, db, paths, liveDeviceStatus, directOnly = false) {
  const hash = s => crypto.createHash('sha256').update(s).digest('hex');
  async function send(key, title, body, type) {
    const claim = db.ref('pushDispatch/'+hash(key));
    const result = await claim.transaction(old => old === null ? {at:Date.now()} : undefined);
    if (!result.committed) { console.log('[PUSH] Already processed:', key); return {duplicate:true}; }
    const devices = await db.ref('notificationDevices').get();
    const targets = new Map();
    const users = [];
    devices.forEach(user=>{ users.push(user); });
    for (const user of users) {
      try {
        const account = await admin.auth().getUser(user.key);
        if (account.disabled) continue;
      } catch (e) {
        if (e.code !== 'auth/user-not-found') console.error('Push account check:', e.code);
        continue;
      }
      user.forEach(device=>{const d=device.val(); if(d && d.enabled === true && d.platform==='android' && typeof d.token==='string' && d.token.length) {
        if (!targets.has(d.token)) targets.set(d.token,[]);
        targets.get(d.token).push(device.ref);
      }});
    }
    const tokens=[...targets.keys()];
    console.log('[PUSH] Registered enabled target count:', tokens.length);
    if (!tokens.length) console.warn('[PUSH] No eligible Android devices found.');
    let accepted=0, failed=0;
    for(let i=0;i<tokens.length;i+=500){
      const batch=tokens.slice(i,i+500);
      const response=await admin.messaging().sendEachForMulticast({tokens:batch,notification:{title:String(title).slice(0,120),body:String(body).slice(0,350)},...(type === 'unknown' ? {data:{type:'unknown',title:String(title).slice(0,120),message:String(body).slice(0,350)}} : {}),android:{priority:'high',notification:{channelId:'farm_alerts',sound:'default',tag:hash(key)}}});
      accepted += response.successCount; failed += response.failureCount;
      console.log('[PUSH] FCM results:', response.successCount, 'accepted,', response.failureCount, 'failed');
      await Promise.all(response.responses.map((r,j)=>{
        if(r.success)return;
        const code=r.error?.code;
        if(['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(code)) return Promise.all(targets.get(batch[j]).map(ref=>ref.remove()));
        console.error('FCM delivery error:',code);
      }));
    }
    console.log('Push event processed:',key,'devices:',tokens.length);
    return {accepted, failed, targets:tokens.length};
  }
  if (directOnly) return send;
  const safe=(...args)=>send(...args).catch(e=>console.error('Push dispatch:',e.message));
  const started=Date.now();
  console.log('[PUSH] Service started:', new Date(started).toISOString());
  function watch(path, handler){
    console.log('[PUSH] Watching:', path);
    db.ref(path).on('child_added',snap=>{
      const d=snap.val()||{}; if(d.restoredFromBackup===true)return; const raw=d.timestamp||d.createdAt||d.updatedAt; const at=typeof raw==='number'?raw:Date.parse(raw||'');
      if(!Number.isFinite(at)||at<started-60000) {
        if (String(snap.key).startsWith('automatic_test_')) console.log('[PUSH] Test skipped (invalid or older timestamp):', snap.key, raw);
        return;
      }
      console.log('[PUSH] New event:', path, snap.key);
      handler(snap.key,d);
    },e=>console.error('Push listener:',e.message));
  }
  watch(paths.anomalies,(id,d)=>safe('anomaly:'+id,d.title||'Feeding anomaly',d.message||d.description||d.rule||'Check System Alerts.'));
  watch(paths.notifications,(id,d)=>safe('notification:'+id,d.title||'Farm alert',d.message||'Check System Alerts.',String(d.type||'').toLowerCase()));
  watch(paths.records,(id,d)=>{if(d.kind==='feeding_complete')safe('feeding:'+id,d.endReason==='target_reached'?'Feeding completed':'Feeding stopped',`Hog ${d.hog || '?'}: ${d.endReason || 'Check feeding status'}`);});
  let low=null, online=null;
  db.ref(paths.stock).on('value',snap=>{const d=snap.val();if(!d)return;const next=d.status==='LOW';if(next && low===false)safe('stock:'+d.updatedAt,'Low feed stock',`Feed remaining: ${d.percentage}%`);low=next;});
  let checking=false;
  async function check(){if(checking)return;checking=true;try{const d=(await db.ref(paths.device).get()).val();if(!d)return;const state=liveDeviceStatus(d);const next=state.online===true;if(online!==null&&online!==next)safe('device:'+String(d.lastSeen)+':'+next,next?'Feeder reconnected':'Feeder offline',next?'Device is online again.':'Check the feeder connection.');online=next;}catch(e){console.error('Device push check:',e.message);}finally{checking=false;}}
  check();setInterval(check,15000);
};

module.exports = start;
module.exports.createSender = (admin, db) => start(admin, db, null, null, true);
