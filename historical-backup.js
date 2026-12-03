'use strict';
const crypto = require('crypto');
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_ROWS = 1500;
const ROOTS = {records:'feedingRecords', anomalies:'anomalies', notifications:'notifications', pir:'pirActivity', audit:'activityLog'};
const validKey = k => typeof k === 'string' && k.length > 0 && Buffer.byteLength(k) <= 768 && !/[.#$\[\]/\x00-\x1f\x7f]/.test(k) && !['__proto__','constructor','prototype'].includes(k);
function install(app,{db: getDb, paths, protectedApi, ownerOrAdmin, adminOnly, writeActivity}) {
  function context(req) {
    const db=getDb();
    // Fail closed on nonstandard mappings rather than risk writing to an operational root.
    for(const [k,v] of Object.entries(ROOTS)) if(k!=='pir' && paths[k]!==v) throw Error('Backup requires review of the configured database paths.');
    for(const [k,v] of Object.entries(paths)) if(!Object.hasOwn(ROOTS,k) && Object.values(ROOTS).some(r=>String(v).replace(/^\/+|\/+$/g,'').split('/')[0]===r)) throw Error('Database paths overlap protected history.');
    const account=JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    const scope=String(process.env.FIREBASE_DATABASE_URL);
    const secret=crypto.createHmac('sha256',account.private_key).update('enriquez-history-backup-v1:'+scope).digest();
    return {db,scope,secret};
  }
  const sign=(payload,secret)=>crypto.createHmac('sha256',secret).update(JSON.stringify(payload)).digest('hex');
  const noCache=(_req,res,next)=>{res.set('Cache-Control','no-store');next();};
  const fail=(res,e)=>{console.error('[HISTORY BACKUP]',e.message);res.status(400).json({error:e.publicMessage||'Backup request could not be completed. Verify the file and database configuration, then retry.'});};
  const reject=msg=>{const e=Error(msg);e.publicMessage=msg;throw e;};
  function verify(file,ctx){
    if(!file || typeof file.signature!=='string' || !/^[a-f0-9]{64}$/.test(file.signature) || !file.payload) reject('Select an original signed Enriquez backup file.');
    const p=file.payload;
    if(!crypto.timingSafeEqual(Buffer.from(file.signature,'hex'),Buffer.from(sign(p,ctx.secret),'hex')) || p.version!==1 || p.scope!==ctx.scope) reject('Backup signature or database does not match.');
    if(!Array.isArray(p.rows)||p.rows.length>MAX_ROWS) reject('Invalid backup size.');
    const seen=new Set();
    for(const r of p.rows){if(!r || !Object.hasOwn(ROOTS,r.group)||!validKey(r.id)||!r.data||typeof r.data!=='object'||Array.isArray(r.data)||seen.has(r.group+'/'+r.id)) reject('Invalid historical record.');seen.add(r.group+'/'+r.id);}
    return p;
  }
  async function audit(req,action,details){try{await writeActivity(req,action,'historical_backup',details);return true;}catch(e){console.error('[HISTORY BACKUP] audit failed',e.message);return false;}}
  app.get('/api/history-backup',...protectedApi,ownerOrAdmin,noCache,async(req,res)=>{
    try{
      const ctx=context(req), rows=[];
      const groups=Object.keys(ROOTS).filter(k=>k!=='audit'||req.userRole==='Admin');
      for(const group of groups){const snap=await ctx.db.ref(ROOTS[group]).limitToFirst(MAX_ROWS+1).get();snap.forEach(child=>{if(!validKey(child.key)||!child.val()||typeof child.val()!=='object'||Array.isArray(child.val()))reject('Unsupported historical record format.');rows.push({group,id:child.key,data:child.val()});});if(rows.length>MAX_ROWS)reject('Backup exceeds 1,500 records. No partial backup was created.');}
      const payload={version:1,scope:ctx.scope,createdAt:new Date().toISOString(),rows};
      const file={payload,signature:sign(payload,ctx.secret)};
      if(Buffer.byteLength(JSON.stringify(file))>MAX_BYTES)reject('Backup exceeds 3 MiB. No partial backup was created.');
      const logged=await audit(req,'backup_created',{count:rows.length});
      res.json({file,logged});
    }catch(e){fail(res,e);}
  });
  app.post('/api/history-backup/preview',...protectedApi,adminOnly,noCache,async(req,res)=>{
    try{const p=verify(req.body,context(req));const counts={};for(const r of p.rows)counts[r.group]=(counts[r.group]||0)+1;res.json({createdAt:p.createdAt,counts,total:p.rows.length});}catch(e){fail(res,e);}
  });
  app.post('/api/history-backup/restore',...protectedApi,adminOnly,noCache,async(req,res)=>{
    let restored=0,skipped=0,failed=0;
    try{
      const ctx=context(req),p=verify(req.body,ctx);
      // Per-record transactions never replace existing records, even during concurrent writes.
      for(let i=0;i<p.rows.length;i+=12){await Promise.all(p.rows.slice(i,i+12).map(async r=>{try{const result=await ctx.db.ref(ROOTS[r.group]+'/'+r.id).transaction(old=>old===null?{...r.data,restoredFromBackup:true}:undefined,undefined,false);if(result.committed)restored++;else skipped++;}catch(e){failed++;}}));}
      const logged=await audit(req,'backup_restored',{restored,skipped,failed});
      res.json({restored,skipped,failed,logged});
    }catch(e){fail(res,e);}
  });
}
module.exports={install};
