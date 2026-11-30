const crypto = require('crypto');
const keyFor = (kind, id) => `outage_${kind}_${crypto.createHash('sha256').update(String(id)).digest('hex').slice(0,32)}`;
function classify(raw, now = Date.now()) {
  const seen = Date.parse(raw?.lastSeen || '');
  if (!Number.isFinite(seen) || seen > now) return null;
  return {seen, offline: now-seen >= 90000};
}
function createMonitor(db, paths, send) {
  async function notice(kind,id,title,message,type='warning') {
    const key=keyFor(kind,id), timestamp=new Date().toISOString();
    const claim=await db.ref(`outageAlertClaims/${key}`).transaction(old=>old==null?{timestamp}:undefined,undefined,false);
    if(!claim.committed)return false;
    try { await db.ref(`${paths.notifications}/${key}`).set({title,message,type,timestamp,source:'system',kind}); }
    catch(e){await db.ref(`outageAlertClaims/${key}`).remove();throw e;}
    await send('notification:'+key,title,message,type);
    return true;
  }
  async function check(raw) {
    const state=classify(raw); if(!state)return;
    if(state.offline) await notice('connection_lost',state.seen,'Feeder connection lost','No feeder heartbeat for at least 90 seconds. Check the farm internet connection and feeder connectivity. The cause is not yet confirmed.');
  }
  async function heartbeat(previous,next) {
    const state=classify(previous);
    if(state?.offline){await check(previous);await notice('connection_restored',state.seen,'Feeder connection restored','The feeder is communicating with the server again. Review any interrupted feeding schedules.','info');}
  }
  return {check,heartbeat};
}
module.exports={createMonitor,classify};
