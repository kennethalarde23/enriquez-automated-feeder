'use strict';
// Isolated request inbox. No writes to roles, schedules, commands or feeding data.
const grantable = new Set(['anomaly','records']);
exports.grants = async (db,uid) => {
  const value=(await db.ref('accessRequests').child(uid).child('_grants').get()).val()||{};
  return [...grantable].filter(f=>value[f]?.mode==='read-only');
};
exports.install = function(app,{db,protectedApi,requireKnownRole,adminOnly,permissions,writeActivity}) {
  const features = new Set(['anomaly','records','account','issue','other']);
  const historicalFeatures = new Set([...features,'device-settings']);
  const base = () => db().ref('accessRequests');
  const wrap = fn => async (req,res) => {res.set('Cache-Control','no-store');try{await fn(req,res);}catch(e){console.error('[ACCESS REQUEST]',e.code||e.name);res.status(500).json({error:'Access request service is temporarily unavailable.'});}};
  const rows = obj => Object.values(obj||{}).filter(x=>x && typeof x==='object');
  const validUid = s => typeof s==='string' && /^[^.#$\[\]/\x00-\x1f\x7f]{1,128}$/.test(s);
  app.get('/api/access-requests',...protectedApi,requireKnownRole,wrap(async(req,res)=>{
    const snap=await base().child(req.user.uid).get();const data=snap.val()||{};res.json({requests:[...rows(data),...rows(data._history)].filter(x=>x.uid===req.user.uid&&historicalFeatures.has(x.feature))});
  }));
  app.post('/api/access-requests',...protectedApi,requireKnownRole,wrap(async(req,res)=>{
    const {feature,reason}=req.body||{};
    if(!features.has(feature)||req.userRole==='Admin'||typeof reason!=='string'||reason.trim().length<5||reason.trim().length>500) return res.status(400).json({error:'Select a category and provide a message (5–500 characters).'});
    const entry={uid:req.user.uid,email:req.user.email||'',role:req.userRole,feature,reason:reason.trim(),status:'Pending',createdAt:new Date().toISOString(),id:base().push().key};
    const result=await base().child(req.user.uid).transaction(old=>{const data=old||{},previous=data[feature];if(previous?.status==='Pending'||(previous?.createdAt&&Date.now()-Date.parse(previous.createdAt)<60000))return;const next={...data,[feature]:entry};if(previous?.id&&previous.uid===req.user.uid)next._history={...data._history,[previous.id]:previous};return next;});
    if(!result.committed||result.snapshot.val()?.[feature]?.id!==entry.id)return res.status(409).json({error:'A request is already pending or was submitted recently.'});
    res.status(201).json({message:'Assistance request submitted.'});
  }));
  app.post('/api/access-requests/cancel',...protectedApi,requireKnownRole,wrap(async(req,res)=>{
    const {feature,id}=req.body||{};if(!historicalFeatures.has(feature)||typeof id!=='string')return res.status(400).json({error:'Invalid request.'});
    const result=await base().child(req.user.uid).child(feature).transaction(old=>old?.status==='Pending'&&old.id===id?{...old,status:'Cancelled',resolvedAt:new Date().toISOString()}:undefined);
    if(!result.committed)return res.status(409).json({error:'Request is no longer pending.'});res.json({message:'Request cancelled.'});
  }));
  app.get('/api/admin/access-requests',...protectedApi,adminOnly,wrap(async(req,res)=>{
    const snap=await base().get();res.json({requests:rows(snap.val()).flatMap(rows).filter(x=>x.status==='Pending')});
  }));
  app.post('/api/admin/access-requests/review',...protectedApi,adminOnly,wrap(async(req,res)=>{
    const {uid,feature,id,decision,response}=req.body||{};
    if(!validUid(uid)||!historicalFeatures.has(feature)||typeof id!=='string'||!['Resolved','Declined','GrantReadOnly'].includes(decision)||typeof response!=='string'||response.trim().length<5||response.trim().length>500)return res.status(400).json({error:'Invalid review.'});
    if(decision==='GrantReadOnly') {
      if(!grantable.has(feature)||(await db().ref('userRoles').child(uid).get()).val()!=='Farm Worker') return res.status(403).json({error:'Only Farm Workers may receive these read-only grants.'});
    }
    const ref=base().child(uid);
    const at=new Date().toISOString();
    let changed=false;
    const result=await ref.transaction(old=>{
      const request=old?.[feature];
      changed=request?.status==='Pending'&&request.id===id&&request.uid===uid&&request.feature===feature&&(decision!=='GrantReadOnly'||request.role==='Farm Worker');
      if(!changed)return old;
      const next={...old,[feature]:{...request,status:decision==='Declined'?'Declined':'Resolved',action:decision,response:response.trim(),resolvedAt:at,reviewedBy:req.user.uid}};
      if(decision==='GrantReadOnly')next._grants={...old._grants,[feature]:{mode:'read-only',grantedBy:req.user.uid,grantedAt:at,requestId:id}};
      return next;
    });
    const current=result.snapshot.val()?.[feature];
    if(!result.committed||!current||current.id!==id||(!changed&&current.action!==decision))return res.status(409).json({error:'Request already reviewed or replaced. Refresh the list.'});
    if(changed)try{await writeActivity(req,decision+' assistance request','Administrative requests',{uid,feature});}catch(e){console.error('[ACCESS AUDIT]',e.code);}
    res.json({message:decision==='GrantReadOnly'?'Read-only access granted.':'Request reviewed.'});

  }));
  app.post('/api/admin/access-requests/revoke',...protectedApi,adminOnly,wrap(async(req,res)=>{
    const {uid,feature}=req.body||{};
    if(!validUid(uid)||!grantable.has(feature))return res.status(400).json({error:'Invalid permission.'});
    await base().child(uid).child('_grants').child(feature).remove();
    try{await writeActivity(req,'Revoked read-only access','Administrative requests',{uid,feature});}catch(e){console.error('[ACCESS AUDIT]',e.code);}
    res.json({message:'Read-only access revoked.'});
  }));

};
