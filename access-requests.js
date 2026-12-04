'use strict';
// Isolated request inbox. No writes to roles, schedules, commands or feeding data.
exports.install = function(app,{db,protectedApi,requireKnownRole,adminOnly,permissions,writeActivity}) {
  const features = new Set(['anomaly','records']);
  const historicalFeatures = new Set([...features,'device-settings']);
  const base = () => db().ref('accessRequests');
  const wrap = fn => async (req,res) => {res.set('Cache-Control','no-store');try{await fn(req,res);}catch(e){console.error('[ACCESS REQUEST]',e.code||e.name);res.status(500).json({error:'Access request service is temporarily unavailable.'});}};
  const rows = obj => Object.values(obj||{}).filter(x=>x && typeof x==='object');
  const validUid = s => typeof s==='string' && /^[^.#$\[\]/\x00-\x1f\x7f]{1,128}$/.test(s);
  app.get('/api/access-requests',...protectedApi,requireKnownRole,wrap(async(req,res)=>{
    const snap=await base().child(req.user.uid).get();res.json({requests:rows(snap.val())});
  }));
  app.post('/api/access-requests',...protectedApi,requireKnownRole,wrap(async(req,res)=>{
    const {feature,reason}=req.body||{};
    if(!features.has(feature)||req.userRole==='Admin'||permissions[req.userRole]?.has(feature)||typeof reason!=='string'||reason.trim().length<5||reason.trim().length>500||!permissions['Farm Owner'].has(feature)) return res.status(400).json({error:'Select a restricted feature and provide a reason (5–500 characters).'});
    const entry={uid:req.user.uid,email:req.user.email||'',role:req.userRole,feature,reason:reason.trim(),requestedRole:'Administrator review',status:'Pending',createdAt:new Date().toISOString(),id:base().push().key};
    const result=await base().child(req.user.uid).child(feature).transaction(old=>old?.status==='Pending'||(old?.createdAt && Date.now()-Date.parse(old.createdAt)<60000)?undefined:entry);
    if(!result.committed)return res.status(409).json({error:'A request is already pending or was submitted recently.'});
    res.status(201).json({message:'Access request submitted.'});
  }));
  app.post('/api/access-requests/cancel',...protectedApi,requireKnownRole,wrap(async(req,res)=>{
    const {feature,id}=req.body||{};if(!historicalFeatures.has(feature)||typeof id!=='string')return res.status(400).json({error:'Invalid request.'});
    const result=await base().child(req.user.uid).child(feature).transaction(old=>old?.status==='Pending'&&old.id===id?{...old,status:'Cancelled',resolvedAt:new Date().toISOString()}:undefined);
    if(!result.committed)return res.status(409).json({error:'Request is no longer pending.'});res.json({message:'Request cancelled.'});
  }));
  app.get('/api/admin/access-requests',...protectedApi,adminOnly,wrap(async(req,res)=>{
    const snap=await base().get();res.json({requests:rows(snap.val()).flatMap(rows)});
  }));
  app.post('/api/admin/access-requests/review',...protectedApi,adminOnly,wrap(async(req,res)=>{
    const {uid,feature,id,decision}=req.body||{};
    if(!validUid(uid)||!historicalFeatures.has(feature)||typeof id!=='string'||!['Approved','Declined'].includes(decision))return res.status(400).json({error:'Invalid review.'});
    if(decision==='Approved'){
      if(!features.has(feature))return res.status(403).json({error:'This feature is reserved for administrators. Decline this request instead.'});
      const stored=(await db().ref('userRoles').child(uid).get()).val();const role=stored==='Farm Owner/Admin'?'Admin':stored;
      if(!permissions[role]?.has(feature))return res.status(409).json({error:'Use User Management to assign the appropriate role before marking this request approved.'});
    }
    const ref=base().child(uid).child(feature);
    // Returning the current value (including null) lets RTDB reconcile a cold cache
    // with the server instead of aborting before the server sees the transaction.
    let changed=false;
    const result=await ref.transaction(old=>{
      changed=old?.status==='Pending'&&old.id===id;
      return changed?{...old,status:decision,resolvedAt:new Date().toISOString(),reviewedBy:req.user.uid}:old;
    });
    const current=result.snapshot.val();
    if(!result.committed)return res.status(409).json({error:'Review could not be saved. Refresh the request list and try again.'});
    if(!current)return res.status(404).json({error:'This request no longer exists.'});
    if(current.id!==id)return res.status(409).json({error:'A newer request has replaced this request. Review the latest entry.'});
    if(!changed){
      if(current.status===decision)return res.json({message:'Request already '+decision.toLowerCase()+'.',status:current.status});
      return res.status(409).json({error:'This request is currently '+String(current.status||'unknown').toLowerCase()+'. Review the updated request list.'});
    }
    try{await writeActivity(req,decision+' access request','Access requests',{uid,feature});}catch(e){console.error('[ACCESS AUDIT]',e.code);}
    res.json({message:'Request '+decision.toLowerCase()+'.'});
  }));
};
