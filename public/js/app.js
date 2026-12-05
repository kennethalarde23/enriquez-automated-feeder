(async () => {
  const root = document.getElementById('app');
  let page = root.dataset.page;
  let routeVersion = 0;
  let loadingVersion = -1;
  if(page==='device'){location.replace('/device-settings.html');return;}
  let profileResponse;
  let currentUser;
  try {
    profileResponse = await fetch('/api/me', { credentials: 'same-origin' });
    if (!profileResponse.ok) { location.replace('/'); return; }
    currentUser = await profileResponse.json();
  } catch (_) { location.replace('/'); return; }
  const role = currentUser.role || 'Farm Worker';
  const canAdminister = ['Farm Owner', 'Admin', 'Farm Owner/Admin'].includes(role);
  // Device configuration is intentionally restricted to the Admin role only.
  const isDeviceAdmin = role === 'Admin';
  const accessByRole = {
    Admin: ['dashboard','anomaly','schedules','records','alerts','device-settings','settings'],
    'Farm Owner': ['dashboard','anomaly','schedules','records','alerts','settings'],
    'Farm Worker': ['dashboard','schedules','alerts','settings']
  };
  const allowedPages = accessByRole[role] || [];
  const mayAccess = target => allowedPages.includes(target) || (role==='Farm Worker' && ['anomaly','records'].includes(target) && currentUser.readOnlyFeatures?.includes(target));
  async function refreshPermissions(){if(role!=='Farm Worker')return;const fresh=await api('/api/me',{cache:'no-store'});if(fresh.role!==role){location.reload();throw Error('Account role changed.');}currentUser.readOnlyFeatures=fresh.readOnlyFeatures||[];}
  const pages = {
    anomaly: ['Anomaly Detection', 'Monitor dispensing progress and rule-based alerts for all three hog feeding positions.', 'Monitoring'],
    dashboard: ['Dashboard', 'A live overview of feeding operations and device connectivity.', 'Overview'],
    schedules: ['Feeding Schedule', 'Manage the schedule stored for the connected feeding system.', 'Operations'],
    records: ['Feeding Records', 'Review recorded feed dispensing events from the IoT device.', 'Monitoring'],
    device: ['Device Status', 'View feeder connectivity, feed-stock readings, and measured tray data.', 'Monitoring'],
    reports: ['Reports', 'Export feeding records and review system events.', 'Insights'],
    alerts: ['Alerts & Notifications', 'Review automated rule-based events and farm announcements shared with the mobile app.', 'Monitoring'],
    'device-settings': ['Device & Administration', 'Review controller diagnostics, shared activity and user access.', 'Administration'],
    settings: ['Settings', 'Manage your account, appearance and report preferences.', 'Account']
  };
  // Keep the Chrome tab title synchronized with the visible SPA page.
  function syncBrowserTabTitle() {
    const current = pages[page];
    if (current) document.title = `${current[0]} · Enriquez Farm`;
  }
  syncBrowserTabTitle();
  const nav = [
    ['dashboard.html','Dashboard','◫'],['feeding-anomaly-status.html','Anomaly Detection','⚠'],['feeding-schedule.html','Feeding Schedule','◷'],['feed-consumption.html','Feeding Records','↗'],['mobile-app.html','Alerts & Notifications','♧'],['device-settings.html','Device & Administration','⚙'],['settings.html','Settings','⚙']
  ];
  root.innerHTML = `<div class="app-shell role-${String(role).toLowerCase().replace(/[^a-z]+/g,'-')}"><aside class="sidebar" id="sidebar"><button type="button" class="mobile-drawer-close" id="mobile-drawer-close" aria-label="Close navigation">×</button><a class="brand" href="/dashboard.html"><span class="brand-logo-frame"><img class="brand-logo" src="/images/enriquez-automated-feeder-logo.png" alt="Enriquez Automated Feeder logo"></span><span><strong class="brand-name">ENRIQUEZ<span class="brand-spark">✦</span></strong><small class="brand-tagline">AUTOMATED FEEDER</small></span></a><div class="side-label">WORKSPACE</div><nav>${nav.map(([href,label,icon])=>`<a class="nav-link ${currentFile()===href?'active':''}" href="/${href}" title="${label}" aria-label="${label}"><span class="nav-icon">${icon}</span><span>${label}</span><span class="nav-tooltip" role="tooltip">${label}</span></a>`).join('')}</nav><div class="sidebar-bottom"><button id="logout" class="nav-link logout"><span class="nav-icon">↪</span><span>Sign out</span></button></div></aside><div class="mobile-scrim" id="scrim"></div><main class="main-area"><header class="topbar"><button class="icon-btn mobile-menu" id="menu-button" aria-controls="sidebar" aria-expanded="false" aria-label="Open navigation">☰</button><div class="breadcrumbs">Enriquez <span>/</span> ${escapeHtml(pages[page][0])}</div><div class="topbar-right"><button type="button" class="top-theme-toggle" id="top-theme-toggle" aria-label="Switch to dark mode" title="Switch color theme"><span class="theme-toggle-icon">☾</span><span class="theme-toggle-label">Dark</span></button><span id="esp32-header-status" class="status-badge neutral" role="status" aria-live="polite" style="display:inline-flex;align-items:center;white-space:nowrap;flex-shrink:0;font-size:clamp(9px,1.2vw,11px);letter-spacing:0"><i></i><span>ESP32 Checking</span></span><span class="user-role-pill" title="Signed-in account role">${escapeHtml(role)}</span></div></header><section class="page-content"><div class="page-heading"><div><div class="eyebrow">${pages[page][2]}</div><h1>${pages[page][0]}</h1><p>${pages[page][1]}</p></div><div class="heading-actions"><span id="last-updated" class="muted small-text">Waiting for device data…</span><button class="btn btn-light" id="refresh-btn">↻ Refresh</button></div></div><div id="page-message" class="notice hidden" role="status"></div><div id="page-body"></div></section><footer class="app-footer"><strong>© 2026 Enriquez Piggery Farm</strong><span>IoT-Based Automated Feeding &amp; Monitoring · All rights reserved.</span><span class="release-version">Version 2.0</span></footer></main></div>`;
  const body = document.getElementById('page-body');
  const applyTheme = theme => { document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light'; };
  const themeButton=document.getElementById('top-theme-toggle');
  const syncThemeButton=()=>{
    const dark=document.documentElement.dataset.theme==='dark';
    themeButton.querySelector('.theme-toggle-icon').textContent=dark?'☀':'☾';
    themeButton.querySelector('.theme-toggle-label').textContent=dark?'Light':'Dark';
    themeButton.setAttribute('aria-label',dark?'Switch to light mode':'Switch to dark mode');
    themeButton.setAttribute('aria-pressed',String(dark));
    themeButton.title=dark?'Switch to light mode':'Switch to dark mode';
  };
  applyTheme(localStorage.getItem('enriquez-theme'));
  syncThemeButton();
  themeButton.onclick=()=>{
    const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
    localStorage.setItem('enriquez-theme',next);applyTheme(next);syncThemeButton();
    const choice=document.getElementById('theme-choice');if(choice)choice.value=next;
  };
  localStorage.removeItem('enriquez-compact'); // Retired visual preference; tables use standard spacing.
  const message = (text, type='info') => { const el = document.getElementById('page-message'); el.className = `notice ${type}`; el.textContent = text; el.classList.remove('hidden'); };
  const hideMessage = () => document.getElementById('page-message').classList.add('hidden');
  const requestFeatures = {'anomaly':'Request anomaly information','records':'Request feeding records','account':'Account assistance','issue':'Report a system issue','other':'Other concerns'};
  function openAccessRequest(feature, afterClose) {
    const dialog=document.createElement('dialog');dialog.className='info-dialog';
    const choices=Object.entries(requestFeatures);
    if(!choices.length)return;
    if(!choices.length){afterClose?.();return;}
    dialog.innerHTML=`<div class="info-dialog-head"><h2>Contact Administrator</h2></div><form class="form-stack info-dialog-body"><p>Submit a concern or request read-only access. Only an administrator can grant additional viewing permissions. Your assigned role remains unchanged.</p><label>Request category<select name="feature">${choices.map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label><label>Message<textarea name="reason" required minlength="5" maxlength="500" rows="4" placeholder="Describe your concern or request"></textarea></label><p role="status"></p><div class="info-dialog-actions"><button type="button" class="btn btn-light">Cancel</button><button type="submit" class="btn btn-primary">Submit request</button></div></form>`;
    const form=dialog.querySelector('form'),select=form.elements.feature,status=form.querySelector('[role=status]'),submit=form.querySelector('[type=submit]');
    if(choices.some(([key])=>key===feature))select.value=feature;
    form.querySelector('[type=button]').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{dialog.remove();afterClose?.();},{once:true});
    dialog.addEventListener('cancel',e=>{if(submit.disabled)e.preventDefault();});
    form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;try{const data=await api('/api/access-requests',{method:'POST',body:JSON.stringify({feature:select.value,reason:form.elements.reason.value})});status.textContent=data.message;submit.textContent='Submitted';form.querySelector('[type=button]').textContent='Done';}catch(err){status.textContent=err.message;submit.disabled=false;}};
    document.body.append(dialog);dialog.showModal();
  }
  function mountAccessRequests(adminView=false) {
    const panel=document.createElement('section');panel.className='panel mt-20';panel.id='access-request-panel';
    panel.innerHTML=`<div class="panel-heading"><div><h2>${adminView?'Administrative Requests':'Contact Administrator &amp; My Requests'}</h2><p class="form-note">${adminView?'Review pending requests and grant individual read-only access where appropriate. Account roles remain unchanged.':'Submit concerns and review administrator responses.'}</p></div><button type="button" class="btn btn-light" data-refresh>Refresh</button></div>${adminView?'':'<button type="button" class="btn btn-primary" data-contact>Contact Administrator</button>'}<p role="status"></p>${adminView?'':'<div class="request-tabs"><button type="button" class="btn btn-primary" data-pending aria-pressed="true">Pending Requests</button><button type="button" class="btn btn-light" data-history aria-pressed="false">Request History</button></div>'}<div data-list></div><div style="display:flex;gap:8px;align-items:center;margin-top:12px"><button class="btn btn-light" data-prev>Previous</button><span data-page></span><button class="btn btn-light" data-next>Next</button></div>`;
    const anchor=body.querySelector(adminView?'.user-management-panel':'.settings-resources');if(!anchor)return;anchor.before(panel);
    const list=panel.querySelector('[data-list]'),status=panel.querySelector('[role=status]');let busy=false,items=[],index=0,history=false;
    function paint(){const ordered=items.filter(x=>history?x.status!=='Pending':x.status==='Pending').sort((a,b)=>(Number(b.status==='Pending')-Number(a.status==='Pending'))||String(b.createdAt).localeCompare(String(a.createdAt)));index=Math.min(index,Math.max(0,Math.ceil(ordered.length/10)-1));list.replaceChildren();panel.querySelector('[data-page]').textContent=`Page ${index+1} of ${Math.max(1,Math.ceil(ordered.length/10))}`;panel.querySelector('[data-prev]').disabled=index===0;panel.querySelector('[data-next]').disabled=(index+1)*10>=ordered.length;
      for(const item of ordered.slice(index*10,index*10+10)){const card=document.createElement('article');card.className='panel mt-20';card.innerHTML=`<div class="panel-heading"><strong>${escapeHtml(requestFeatures[item.feature]||pages[item.feature]?.[0]||item.feature)}</strong>${statusBadge(item.action==='GrantReadOnly'?'Read-only granted':item.status)}</div>${adminView?`<p>${escapeHtml(item.email||item.uid)} · ${escapeHtml(item.role)}</p>`:''}<p style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(item.reason)}</p><p class="form-note">Submitted: ${fmtDate(item.createdAt)}</p>${item.response?`<p style="white-space:pre-wrap;overflow-wrap:anywhere"><strong>Administrator response:</strong> ${escapeHtml(item.response)}</p>`:''}`;
        if(item.status==='Pending'){const actions=document.createElement('div');actions.style.cssText='display:flex;gap:8px;flex-wrap:wrap';for(const decision of adminView?['Resolved','Declined']:['Cancelled']){const button=document.createElement('button');button.className=decision==='Resolved'?'btn btn-primary':'btn btn-light';button.textContent=decision==='Resolved'?'Respond & Resolve':decision==='Declined'?'Decline Request':'Cancel request';button.onclick=async()=>{if(busy)return;busy=true;button.disabled=true;try{if(adminView){await new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='info-dialog';dialog.innerHTML=`<div class="info-dialog-head" style="text-align:center"><img src="/images/enriquez-automated-feeder-logo.png" alt="Enriquez Automated Feeder" width="54" height="54"><p>ENRIQUEZ AUTOMATED FEEDER</p><h2>${decision==='Resolved'?'Respond & Resolve':'Decline Request'}</h2></div><form class="form-stack info-dialog-body"><p>Select an action and send a response. The account role remains unchanged.</p>${decision==='Resolved'&&item.role==='Farm Worker'&&['anomaly','records'].includes(item.feature)?'<label>Administrator action<select name="action"><option value="Resolved">Respond without granting access</option><option value="GrantReadOnly">Grant read-only access</option></select></label>':''}<label>Administrator response<textarea required minlength="5" maxlength="500" rows="4" name="response"></textarea></label><p role="status"></p><div class="info-dialog-actions"><button type="button" class="btn btn-light">Cancel</button><button type="submit" class="btn btn-primary">Confirm</button></div></form>`;const form=dialog.querySelector('form'),submit=form.querySelector('[type=submit]'),cancel=form.querySelector('[type=button]');let saving=false;cancel.onclick=()=>dialog.close();dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});dialog.addEventListener('close',()=>{dialog.remove();resolve();},{once:true});form.onsubmit=async e=>{e.preventDefault();if(saving)return;saving=true;submit.disabled=cancel.disabled=true;try{await api('/api/admin/access-requests/review',{method:'POST',body:JSON.stringify({uid:item.uid,feature:item.feature,id:item.id,decision:form.elements.action?.value||decision,response:form.elements.response.value})});dialog.close();}catch(err){form.querySelector('[role=status]').textContent=err.message;}finally{saving=false;submit.disabled=cancel.disabled=false;}};document.body.append(dialog);dialog.showModal();});}else{await adminActionDialog({title:'Cancel Request',detail:'Cancel your pending assistance request?',action:'Cancel request',pending:'Saving…',branded:true,run:async()=>{const result=await api('/api/access-requests/cancel',{method:'POST',body:JSON.stringify({feature:item.feature,id:item.id})});return result.message;}});}}finally{busy=false;button.disabled=false;await refresh(true);}};actions.append(button);}card.append(actions);}list.append(card);}
      if(!ordered.length)list.textContent=adminView?'You’re all caught up. No pending requests.':history?'No request history yet.':'No pending requests.';
    }
    async function refresh(clear=true){if(busy||!panel.isConnected)return;busy=true;try{const data=await api(adminView?'/api/admin/access-requests':'/api/access-requests',{cache:'no-store'});if(!panel.isConnected)return;items=data.requests||[];paint();if(clear)status.textContent=`${items.filter(x=>x.status==='Pending').length} pending request(s).`;}catch(e){status.textContent=e.message;}finally{busy=false;}}
    for(const [selector,mode] of [['[data-pending]',false],['[data-history]',true]]){const tab=panel.querySelector(selector);if(tab)tab.onclick=()=>{history=mode;index=0;for(const [key,active] of [['[data-pending]',!history],['[data-history]',history]]){const b=panel.querySelector(key);b.className='btn '+(active?'btn-primary':'btn-light');b.setAttribute('aria-pressed',String(active));}paint();};}panel.querySelector('[data-refresh]').onclick=()=>refresh();panel.querySelector('[data-prev]').onclick=()=>{index--;paint();};panel.querySelector('[data-next]').onclick=()=>{index++;paint();};panel.querySelector('[data-contact]')?.addEventListener('click',()=>openAccessRequest(null,()=>refresh()));refresh();
    const timer=setInterval(()=>{if(!panel.isConnected){clearInterval(timer);return;}if(!document.hidden&&!document.querySelector('dialog[open],.permission-overlay'))refresh();},15000);
  }
  function showAdminOnlyDialog(redirectAfterClose=false, restrictedPage="device-settings") {
    document.getElementById('admin-only-dialog')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'admin-only-dialog';
    overlay.className = 'permission-overlay';
    overlay.setAttribute('role','presentation');
    overlay.innerHTML = `<section class="permission-dialog" role="alertdialog" aria-modal="true" aria-labelledby="permission-title" aria-describedby="permission-description"><div class="permission-icon">🔒</div><h2 id="permission-title">Access restricted</h2><p id="permission-description">Your <strong>${escapeHtml(role)}</strong> role does not have permission to access <strong>${escapeHtml(pages[restrictedPage]?.[0] || "this page")}</strong>. ${requestFeatures[restrictedPage] && role!=='Admin'?'Request read-only access from an administrator. Your assigned role will remain unchanged.':'This feature is reserved for authorized administrators.'}</p><div class="permission-actions">${requestFeatures[restrictedPage] && role!=='Admin'?'<button type="button" class="btn btn-primary" id="permission-contact">Contact Administrator</button>':''}<button type="button" class="btn btn-light" id="permission-ok">Understood</button></div></section>`;
    document.body.appendChild(overlay);
    const close = () => { overlay.remove(); if (redirectAfterClose) location.replace('/dashboard.html'); };
    overlay.querySelector('#permission-ok').addEventListener('click', close);
    overlay.querySelector('#permission-contact')?.addEventListener('click',()=>{overlay.remove();document.removeEventListener('keydown',onKey);openAccessRequest(restrictedPage,()=>{if(redirectAfterClose)location.replace('/settings.html');else document.querySelector('#access-request-panel [data-refresh]')?.click();});});
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    const onKey = e => { if(e.key === 'Escape' && document.getElementById('admin-only-dialog')) { document.removeEventListener('keydown', onKey); close(); } };
    document.addEventListener('keydown', onKey);
    overlay.querySelector('#permission-ok').focus();
  }
  const fmtDate = value => { if (!value) return '—'; const d = new Date(value); return Number.isNaN(d.getTime()) ? escapeHtml(value) : d.toLocaleString([], {timeZone:'Asia/Manila',year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:localStorage.getItem('enriquez-pref-time')!=='24'}); };
  const val = (obj, keys) => { for (const k of keys) if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k]; return null; };
  const num = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  const kg = value => { const n=num(value); return n===null?'—':`${n.toLocaleString(undefined,{maximumFractionDigits:3})} kg`; };
  const statusBadge = (value) => { const text=String(value ?? 'Unknown'); const low=text.toLowerCase(); const type=/(online|active|complete|normal|ok|sent|enabled)/.test(low)?'good':/(low|warning|pending|offline|delayed)/.test(low)?'warn':/(critical|error|failed|anomaly|alert)/.test(low)?'bad':'neutral'; return `<span class="status-badge ${type}"><i></i>${escapeHtml(text)}</span>`; };
  async function api(url, options={}) {
    const response = await fetch(url, { ...options, credentials: 'same-origin', headers: { 'Content-Type':'application/json', ...(options.headers||{}) } });
    const data = await response.json().catch(()=>({}));
    if (response.status===401) { location.replace('/'); throw new Error('Your session expired. Please sign in again.'); }
    if (!response.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }
  function currentFile(){ return location.pathname.split('/').pop() || 'dashboard.html'; }
  function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function emptyState(title, detail) { return `<div class="empty-state"><div class="empty-icon">⌁</div><h3>${title}</h3></div>`; }
  function metric(label,value,sub,icon='•',kind='') { return `<article class="metric-card"><div class="metric-top"><span>${label}</span><span class="metric-icon ${kind}">${icon}</span></div><div class="metric-value">${value}</div><div class="metric-sub">${sub||'Based on the latest data received'}</div></article>`; }
  function recordRows(records) {
    if (!records.length) return `<tr><td colspan="5">No feeding records have been received from the device yet.</td></tr>`;
    return records.map(r=>`<tr><td>${fmtDate(val(r,['timestamp','createdAt','date','time']))}</td><td>${escapeHtml(val(r,['tray','trayId','feeder','destination'])||'Feeder')}</td><td>${kg(val(r,['dispensedWeightKg','dispensedKg','amountKg','weightKg','amount','weight']))}</td><td>${escapeHtml(val(r,['targetWeightKg','targetKg','targetAmountKg'])===null?'—':kg(val(r,['targetWeightKg','targetKg','targetAmountKg'])))}</td><td>${statusBadge(val(r,['status','result'])||'Recorded')}</td></tr>`).join('');
  }
  function isScheduleActivity(a) {
    const action = String(a.action || '').toLowerCase();
    const entity = String(a.entity || '').toLowerCase();
    return /schedule/.test(action) || (/hog pen/.test(entity) && /created|updated|deleted|paused|resumed|enabled/.test(action));
  }
  function activityList(items, emptyTitle='No activity recorded yet', emptyDetail='Actions made by shared users will appear here after they are recorded.') {
    if (!items.length) return emptyState(emptyTitle, emptyDetail);
    return `<div class="event-list">${items.slice(0,20).map(a=>`<div class="event-row"><span class="event-dot"></span><div><strong>${escapeHtml(a.actorName||a.actor?.name||a.createdByName||a.actorEmail||a.actor?.email||'Unknown user')} <small>· ${escapeHtml(a.actorRole||a.actor?.role||'Role unknown')}</small></strong><p>${escapeHtml(a.action||'Changed item')}${a.entity?' — '+escapeHtml(a.entity):''}</p><small>${escapeHtml(a.actorEmail||a.actor?.email||'')} · ${fmtDate(a.timestamp)}</small></div></div>`).join('')}</div>`;
  }
  // Historical cleanup controls; selection survives pagination and pauses automatic refresh.
  let historyCleanupBusy=false;
  let historyRevision=0;
  function confirmHistoryDeletion(every,count,label){
    return new Promise(resolve=>{
      const dialog=document.createElement('dialog');
      dialog.className='history-delete-dialog';
      dialog.setAttribute('aria-labelledby','history-delete-title');
      dialog.setAttribute('aria-describedby','history-delete-detail');
      dialog.innerHTML=`<style>
        .history-delete-dialog{position:fixed;inset:0;margin:auto;width:min(440px,calc(100vw - 32px));max-height:calc(100dvh - 32px);box-sizing:border-box;padding:26px;border:1px solid #d4e2d9;border-radius:22px;background:#fff;color:#14251e;box-shadow:0 24px 80px #0004;text-align:center;overflow:auto;font:inherit}
        .history-delete-dialog::backdrop{background:rgba(13,32,27,.65);backdrop-filter:blur(5px)}
        .history-delete-dialog .hd-logo{width:56px;height:56px;object-fit:contain;border-radius:50%;background:white;margin:0 auto 8px;display:block}
        .history-delete-dialog .hd-brand{font-size:10px;letter-spacing:1.4px;font-weight:800;color:#176548;margin:0 0 18px}
        .history-delete-dialog .hd-icon{display:grid;place-items:center;width:46px;height:46px;margin:0 auto 12px;border-radius:14px;background:#fee8e7;color:#b42318}
        .history-delete-dialog h2{font-size:22px;line-height:1.3;font-weight:800;color:inherit;margin:0 0 10px}
        .history-delete-dialog p{font-size:14px;line-height:1.6;font-weight:600;color:inherit;margin:0 0 14px}
        .history-delete-dialog .hd-warning{padding:12px;border-radius:12px;background:#fff1ef;color:#9b2019;font-size:12px;font-weight:700}
        .history-delete-dialog .hd-actions{display:flex;gap:10px;margin-top:20px}
        .history-delete-dialog button{flex:1;min-height:44px;border-radius:11px;font:inherit;font-size:13px;font-weight:750;cursor:pointer;padding:10px;border:1px solid #d4e2d9;background:#eff5f1;color:#18392b}
        .history-delete-dialog button.hd-confirm{background:#b42318;color:white;border-color:#b42318}
        .history-delete-dialog button:focus-visible{outline:3px solid #489b79;outline-offset:3px}
        html[data-theme="dark"] .history-delete-dialog{background:#192c25;color:#f3f8f5;border-color:#395448}
        html[data-theme="dark"] .history-delete-dialog .hd-brand{color:#a4e4c3}
        html[data-theme="dark"] .history-delete-dialog .hd-warning,html[data-theme="dark"] .history-delete-dialog .hd-icon{background:#482b2c;color:#ffc1bb}
        html[data-theme="dark"] .history-delete-dialog button:not(.hd-confirm){background:#294238;color:#f3f8f5;border-color:#496459}
        @media(max-width:380px){.history-delete-dialog{padding:18px}.history-delete-dialog .hd-actions{flex-direction:column}}
      </style><img class="hd-logo" src="/images/enriquez-automated-feeder-logo.png" alt="Enriquez logo"><div class="hd-brand">ENRIQUEZ AUTOMATED FEEDER</div><div class="hd-icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/></svg></div><h2 id="history-delete-title"></h2><p id="history-delete-detail"></p><div class="hd-warning">This action cannot be undone.</div><div class="hd-actions"><button type="button" class="hd-cancel" autofocus>Cancel</button><button type="button" class="hd-confirm"></button></div>`;
      dialog.querySelector('h2').textContent=every?'Delete all records?':'Delete selected records?';
      dialog.querySelector('#history-delete-detail').textContent=label==='resolved scheduled executions' ? 'Remove '+(every?'all eligible':count+' selected')+' resolved executions from visible history? Active and unverified commands are protected. Internal command records are retained to prevent duplicate feeding.' : 'Permanently delete '+(every?'all stored':count+' selected')+' '+label+' from Firebase?';
      const cancel=dialog.querySelector('.hd-cancel'),confirm=dialog.querySelector('.hd-confirm');
      confirm.textContent=every?'Delete all':'Delete selected';
      let approved=false;
      cancel.onclick=()=>dialog.close();
      confirm.onclick=()=>{approved=true;dialog.close();};
      dialog.addEventListener('close',()=>{dialog.remove();resolve(approved);},{once:true});
      document.body.append(dialog);
      try{dialog.showModal();cancel.focus();}catch(error){dialog.remove();resolve(false);}
    });
  }
  function mountHistoryCleanup(container, nodes, records, kind, label){
    if(role!=='Admin'||!container)return;
    const bar=document.createElement('div');bar.className='history-cleanup';
    bar.style.cssText='display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0';
    const select=document.createElement('input');select.type='checkbox';select.setAttribute('aria-label','Select all loaded '+label);
    const caption=document.createElement('label');caption.append(select,document.createTextNode(' Select all loaded'));
    const selected=document.createElement('button'), all=document.createElement('button');
    for(const b of [selected,all]){b.type='button';b.className='btn btn-danger-outline';}
    all.textContent='Delete all'; const checks=[];
    [...nodes].forEach((node,i)=>{const r=records[i];if(!r)return;if(r.storageKey==null){if(kind==='executions'){const cell=document.createElement('td');cell.textContent='Protected';node.prepend(cell);}return;}const c=document.createElement('input');c.type='checkbox';c.className='history-cleanup-check';c.setAttribute('aria-label','Select record '+(i+1));const cell=document.createElement(node.tagName==='TR'?'td':'span');cell.append(c);node.prepend(cell);checks.push({c,r});c.onchange=draw;});
    if(nodes[0]?.tagName==='TR'&&(checks.length||(kind==='executions'&&records.length))){const header=nodes[0].closest('table')?.tHead?.rows[0];if(header){const th=document.createElement('th');th.textContent='Select';header.prepend(th);}}
    function draw(){const n=checks.filter(x=>x.c.checked).length;selected.textContent='Delete selected ('+n+')';selected.disabled=!n||historyCleanupBusy;select.checked=!!checks.length&&n===checks.length;select.indeterminate=n>0&&n<checks.length;all.disabled=historyCleanupBusy;}
    select.onchange=()=>{checks.forEach(x=>x.c.checked=select.checked);draw();};
    async function remove(every){if(historyCleanupBusy)return;const items=checks.filter(x=>x.c.checked).map(({r})=>({id:String(r.storageKey),source:kind==='alerts'||kind==='anomalies'?r.source:kind}));if(!every&&!items.length)return;
      historyCleanupBusy=true;historyRevision++;draw();try{if(!await confirmHistoryDeletion(every,items.length,label))return;
      const result=await api('/api/admin/history-cleanup',{method:'POST',body:JSON.stringify({kind,all:every,items,confirm:'DELETE'})});checks.forEach(x=>x.c.checked=false);message(result.deleted===0&&kind==='executions'?'No eligible execution records were removed. Active or unverified commands remain protected.':result.deleted+' records '+(kind==='executions'?'removed from history.':'deleted.'),result.deleted===0&&kind==='executions'?'error':'success');if(kind==='executions'){historyRevision++;}else await loadPage();}catch(err){message(err.message,'error');}finally{historyCleanupBusy=false;draw();if(kind==='executions')refreshFeedingProgress();}}
    selected.onclick=()=>remove(false);all.onclick=()=>remove(true);bar.append(caption,selected,all);container.prepend(bar);draw();
  }
  async function renderAnomaly() {
    const workerView = role === 'Farm Worker';
    const version = routeVersion;
    const [statusResult, alertResult, pirResult] = await Promise.allSettled([api('/api/feeding-status'), api('/api/alerts'), api(workerView?'/api/pir-activity':'/api/pir-activity?history=all')]);
    if (version !== routeVersion) return;
    checkAutoRefresh(version);
    if (statusResult.status !== 'fulfilled') throw statusResult.reason;
    const data=statusResult.value;
    const hogs=Array.isArray(data.hogs)?data.hogs:[];
    const alertsAvailable=alertResult.status==='fulfilled';
    const alerts=alertsAvailable&&Array.isArray(alertResult.value.alerts)?alertResult.value.alerts:[];
    const pirAvailable=pirResult.status==='fulfilled';
    const pirData=pirAvailable?pirResult.value:{};
    const pirEvents=Array.isArray(pirData.events)?pirData.events:[];
    const pirStatuses=pirData.hogs&&typeof pirData.hogs==='object'?pirData.hogs:{};
    const pirLabels={no_motion:'No motion',delayed_motion:'Delayed motion',motion_started:'Motion detected',motion_ended:'Motion ended'};
    const pirBadge=(kind,hog)=>`<span class="status-badge ${kind==='no_motion'?'bad':kind==='delayed_motion'?'warn':kind==='motion_started'?'good':'neutral'}"><i></i>${escapeHtml(hog && ['motion_started','delayed_motion'].includes(kind)?`Hog ${hog} is possibly eating`:pirLabels[kind]||'Awaiting PIR data')}</span>`;
    const pirDuration=ms=>Number.isFinite(Number(ms))&&Number(ms)>=0?`${Math.floor(Number(ms)/60000)}m ${Math.floor((Number(ms)%60000)/1000)}s`:'—';
    const pirDetails=e=>{
      const hog=[1,2,3].includes(Number(e.hog))?`Hog ${Number(e.hog)}`:'The hog';
      const duration=e.durationMs!=null&&e.durationMs!==''?pirDuration(e.durationMs):'—';
      switch(String(e.kind||'')){
        case 'motion_started': return `${hog} is possibly eating following feed release.`;
        case 'delayed_motion': return `Delayed movement detected for ${hog} after feed release; possible feeding activity.`;
        case 'motion_ended': return `Feeding-area activity for ${hog} ended${duration==='—'?'':` after ${duration}`}.`;
        case 'no_motion': return `No feeding-area movement detected for ${hog} after feed release.`;
        default: return e.description||'—';
      }
    };
    const pirCards=[1,2,3].map(i=>{
      const s=pirStatuses['hog'+i]||{};
      const kind=String(s.kind||'');
      const updated=s.updatedAt||'';
      const age=Date.parse(updated);
      const isRecent=Number.isFinite(age)&&Date.now()>=age&&Date.now()-age<=15*60*1000;
      return `<article class="rbad-position-card"><div class="rbad-position-head"><strong>Hog ${i}</strong>${pirBadge(isRecent?kind:'',i)}</div>
        <div class="rbad-position-details"><div><span>Last PIR event</span><strong>${escapeHtml(kind?(['motion_started','delayed_motion'].includes(kind)?`Hog ${i} is possibly eating`:pirLabels[kind]||kind):'Not reported')}</strong></div>
        <div><span>Last detected time</span><strong>${escapeHtml(updated?fmtDate(updated):'No data')}</strong></div>
        <div><span>Last activity duration</span><strong>${escapeHtml(kind==='motion_ended'?pirDuration(s.durationMs):'—')}</strong></div>
        </div>
        <p class="rbad-freshness ${isRecent?'is-fresh':'is-stale'}">${isRecent?'● Recent PIR event (within 15 min)':'● No Recent Activity'}</p></article>`;
    }).join('');
    const pirRows=pirEvents.map(e=>{
      const kind=String(e.kind||'');
      return `<tr><td><strong>Hog ${escapeHtml(e.hog??'—')}</strong></td><td>${pirBadge(kind)}</td>
      <td>${escapeHtml(e.timestamp?fmtDate(e.timestamp):'No timestamp')}</td>
      <td>${escapeHtml(kind==='motion_ended'?pirDuration(e.durationMs):'—')}</td>
      <td>${escapeHtml(pirDetails(e))}</td></tr>`;
    }).join('');
    const pirTable=!pirAvailable?'<div class="rbad-empty">Monitoring Unavailable. Check the server and try Refresh.</div>':
      !pirEvents.length?'<div class="rbad-empty">No PIR events recorded yet. Records appear after a successful feed release and sensor activity.</div>':
      `<div class="pir-table-scroll"><table class="pir-activity-table"><thead><tr><th>Feeding position</th><th>PIR activity</th><th>Detected time</th><th>Duration</th><th>Details</th></tr></thead><tbody>${pirRows}</tbody></table></div>`;
    const now=Date.now();
    // Match the server's 90-second freshness policy; do not count stale stored values as live.
    const fresh=h=>{const t=Date.parse(h?.updatedAt||'');return Number.isFinite(t)&&t<=now&&now-t<=90000&&String(h?.status||'').toUpperCase()!=='NO_RECENT_DATA';};
    const reporting=hogs.filter(fresh).length;
    const storedCounts=hogs.reduce((sum,h)=>sum+(Number(h.anomalyCount)||0),0);
    const safeDate=v=>v?fmtDate(v):'No timestamp received';
    const formatGrams=v=>{const n=num(v);return n===null?'Not reported':(n/1000).toFixed(3)+' kg';};
    const ruleEvents=alerts.filter(a=>{
      const origin=String(a.source||a.origin||a.category||a.eventType||'').toLowerCase();
      const title=String(a.title||a.rule||a.name||'').toLowerCase();
      return /rule|anomal|rbad|feeding|dispens|sensor|timeout/.test(origin)||/under.dispens|over.dispens|sensor.fault|timeout|abnormal|feeding anomaly/.test(title);
    });
    const eventTime=a=>a.timestamp||a.createdAt||a.detectedAt||a.updatedAt;
    const eventMs=a=>Date.parse(eventTime(a)||'');
    const today=new Date();
    const startToday=new Date(today.getFullYear(),today.getMonth(),today.getDate()).getTime();
    const todayEvents=ruleEvents.filter(a=>{const t=eventMs(a);return Number.isFinite(t)&&t>=startToday&&t<=now;});
    const sortedEvents=[...ruleEvents].sort((a,b)=>(eventMs(b)||0)-(eventMs(a)||0));
    const stateLabel=state=>({NO_RECENT_DATA:'No recent data',DISPENSING:'Dispensing',TARGET_REACHED:'Target reached',UNDER_DISPENSED:'Under-dispensed',OVER_DISPENSED:'Over-dispensed',SENSOR_FAULT:'Sensor fault',TIMEOUT:'Timed out',FAILED:'Failed'})[state]||state.replaceAll('_',' ');
    const stateBadge=state=>`<span class="status-badge ${/FAULT|TIMEOUT|UNDER|OVER|FAILED|ERROR|ANOMALY/.test(state)?'bad':state==='TARGET_REACHED'?'good':state==='DISPENSING'?'warn':'neutral'}"><i></i>${escapeHtml(stateLabel(state))}</span>`;
    const deviceCards=[1,2,3].map(i=>{
      const h=hogs.find(x=>Number(x.hog)===i);
      const isFresh=fresh(h);
      const state=isFresh?String(h.status||'NO_RECENT_DATA').toUpperCase():'NO_RECENT_DATA';
      return `<article class="rbad-position-card"><div class="rbad-position-head"><strong>Hog ${i}</strong>${stateBadge(state)}</div>
      <div class="rbad-position-details"><div><span>Stored anomaly count</span><strong>${escapeHtml(h?.anomalyCount??'—')}</strong></div><div><span>Last measured amount</span><strong>${escapeHtml(formatGrams(h?.actualGrams))}</strong></div><div><span>Last scheduled target</span><strong>${escapeHtml(formatGrams(h?.targetGrams))}</strong></div><div><span>Last device reading</span><strong>${escapeHtml(safeDate(h?.updatedAt))}</strong></div></div><p class="rbad-freshness ${isFresh?'is-fresh':'is-stale'}">${isFresh?'● Fresh device reading':'● No Recent Reading'}</p></article>`;
    }).join('');
    const eventList=!alertsAvailable?'<div class="rbad-empty">Alert history unavailable. Check the API and try Refresh.</div>':!sortedEvents.length?'<div class="rbad-empty">No anomaly events recorded.</div>':
      `<div class="rbad-event-list">${sortedEvents.slice(0,12).map(a=>{
        const title=val(a,['title','rule','name','eventType'])||'Rule-based event';
        const description=val(a,['message','description','details','reason'])||'No additional details supplied';
        const hog=val(a,['hog','hogId','pen','hogNumber']);
        return `<article class="rbad-event"><div class="rbad-event-head"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(safeDate(eventTime(a)))}</span></div><p>${escapeHtml(description)}</p>${hog!==null?`<small>Feeding position: ${escapeHtml(hog)}</small>`:''}</article>`;
      }).join('')}</div>`;
    body.innerHTML=`<div class="rbad-dashboard">${workerView?'<section class="panel"><strong>Read-only monitoring</strong><p class="form-note">Review feeding conditions and recent activity. Historical PIR reports and record management are restricted to authorized personnel.</p></section>':''}<div class="rbad-metrics" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr))">
      <article class="rbad-kpi"><span>Fresh feeding positions</span><strong>${reporting} / 3</strong><small>Recently Updated</small></article>
      <article class="rbad-kpi"><span>Today's recorded anomalies</span><strong>${alertsAvailable?todayEvents.length:'—'}</strong><small>${alertsAvailable?'Recorded Today':'Alerts Unavailable'}</small></article>
      <article class="rbad-kpi"><span>Stored device anomaly counts</span><strong>${storedCounts}</strong><small>Last Recorded Count</small></article>
    </div>
    <section class="panel rbad-monitor-panel"><div class="panel-heading"><div><h2>Anomaly Status by Feeding Position</h2></div>${reporting?statusBadge(`${reporting} fresh`):statusBadge('Awaiting fresh device data')}</div>
      <div class="rbad-position-grid">${deviceCards}</div>
    </section>
    <section class="panel rbad-monitor-panel pir-monitor-panel"><div class="panel-heading"><div><h2>PIR Motion Status by Feeding Position</h2></div>${statusBadge(pirAvailable?'Monitoring Available':'Monitoring Unavailable')}</div>
      <div class="rbad-position-grid">${pirCards}</div>
      <div class="pir-table-heading"><h3>${workerView?'Recent PIR Activity':'PIR Activity Records'}</h3></div>
      ${pirTable}
      
    </section>
    <section class="panel mt-20"><div class="panel-heading"><div><h2>${workerView?'Recent Rule-Based Anomalies':'Rule-Based Anomaly Event History'}</h2></div><a href="/mobile-app.html" class="btn btn-light">View all alerts →</a></div>${eventList}</section></div>`;
    if(pirAvailable&&!workerView)evidenceButton(body.querySelector('.pir-table-heading'),'PIR Activity Records',['Hog','Activity','Time','Duration','Details'],pirEvents.map(e=>[e.hog,pirLabels[e.kind]||e.kind,fmtDate(e.timestamp),e.kind==='motion_ended'?pirDuration(e.durationMs):'—',pirDetails(e)]),'PIR activity indicates possible feeding-area movement, not confirmed consumption.');
    if(pirAvailable)mountHistoryCleanup(body.querySelector('.pir-table-heading'),body.querySelectorAll('.pir-activity-table tbody tr'),pirEvents,'pir','PIR activity records');
    paginateTable(body.querySelector('.pir-activity-table'),10,'pir');
    if(alertsAvailable){const list=body.querySelector('.rbad-event-list');if(list)mountHistoryCleanup(list.parentElement,list.querySelectorAll('.rbad-event'),sortedEvents.slice(0,12),'alerts','alerts and notifications (including anomalies)');}
  }

  // Group recent shared activity by account, without merging users who share a display name.
  function activityActorKey(a) {
    const uid = a.actorUid || a.actor?.uid || a.actorId || a.userId;
    const email = a.actorEmail || a.actor?.email || a.createdByEmail;
    if (uid) return 'uid:' + String(uid);
    if (email) return 'email:' + String(email).trim().toLowerCase();
    return 'name:' + String(a.actorName || a.actor?.name || a.createdByName || 'Unknown user') + '|role:' + String(a.actorRole || a.actor?.role || 'Unknown');
  }
  function activityActorGroups(items) {
    const groups = new Map();
    for (const a of items) {
      const key = activityActorKey(a);
      if (!groups.has(key)) groups.set(key, {
        name: a.actorName || a.actor?.name || a.createdByName || a.actorEmail || a.actor?.email || 'Unknown user',
        role: a.actorRole || a.actor?.role || 'Role unknown',
        items: []
      });
      groups.get(key).items.push(a);
    }
    return [...groups.values()].sort((a,b) => String(b.items[0]?.timestamp||'').localeCompare(String(a.items[0]?.timestamp||'')));
  }
  const selectedActivityIds = new Set();
  let currentDashboardActivity = [];
  function activityColorVariant(group, groups) {
    // Alternate by account key within each role, independent of recent activity order.
    const role = g => /admin/i.test(g.role)?'admin':/owner/i.test(g.role)?'owner':/worker/i.test(g.role)?'worker':'unknown';
    const peers = groups.filter(g => role(g) === role(group)).sort((a,b) => activityActorKey(a.items[0] || {}).localeCompare(activityActorKey(b.items[0] || {})));
    return peers.indexOf(group) % 2 ? 'palette-alt' : 'palette-main';
  }
  function sharedActivityCards(groups, totalActivity, shownCount) {
    if (!groups.length) return emptyState('No shared activity yet','Schedule changes, device requests, and other logged actions will appear here.');
    return `<div class="shared-actor-grid">${groups.map((g,i) => `
      <article class="shared-actor-card ${/admin/i.test(g.role)?'role-admin':/owner/i.test(g.role)?'role-owner':/worker/i.test(g.role)?'role-worker':'role-unknown'} ${activityColorVariant(g, groups)}">
        <div class="shared-actor-top"><label class="shared-actor-select" title="Select all loaded activities for this user"><input type="checkbox" class="shared-actor-check" data-actor-index="${i}" aria-label="Select activities for ${escapeHtml(g.name)}"> Select</label><span class="shared-actor-avatar" aria-hidden="true">${escapeHtml(String(g.name).trim().slice(0,1).toUpperCase() || '?')}</span><span class="shared-actor-count">${g.items.length} ${g.items.length===1?'activity':'activities'}</span></div>
        <h3>${escapeHtml(g.name)}</h3>
        <span class="shared-actor-role">${escapeHtml(g.role)}</span>
        <p>Last activity: ${fmtDate(g.items[0]?.timestamp)}</p>
        <button type="button" class="btn btn-light btn-wide shared-actor-show" data-actor-index="${i}" aria-label="Show activity for ${escapeHtml(g.name)}">Show Activity →</button>
      </article>`).join('')}</div>
      ${totalActivity > shownCount ? `<p class="shared-actor-note">Showing users found in the ${shownCount} most recent activities (${totalActivity} total stored). Older activities are not included in these cards.</p>` : ''}`;
  }
  function showActorActivityDialog(group) {
    document.getElementById('actor-activity-dialog')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'actor-activity-dialog';
    overlay.className = 'permission-overlay';
    overlay.innerHTML = `<section class="permission-dialog shared-actor-dialog" role="dialog" aria-modal="true" aria-labelledby="actor-activity-title" tabindex="-1">
      <div class="shared-actor-modal-header"><span class="shared-actor-avatar" aria-hidden="true">${escapeHtml(String(group.name).trim().slice(0,1).toUpperCase()||'?')}</span><div><h2 id="actor-activity-title">${escapeHtml(group.name)}</h2><span class="shared-actor-role">${escapeHtml(group.role)}</span></div></div>
      <p class="shared-actor-modal-summary">${group.items.length} recent ${group.items.length===1?'activity':'activities'} in the loaded history</p>
      <div class="shared-actor-modal-list" tabindex="0" aria-label="User activity history">${group.items.map(a=>`<div class="shared-actor-activity"><label class="shared-actor-select"><input type="checkbox" class="shared-activity-item-check" data-activity-id="${escapeHtml(a.id||'')}" ${selectedActivityIds.has(String(a.id))?'checked':''} aria-label="Select activity"> <span class="event-dot" aria-hidden="true"></span></label><div><strong>${escapeHtml(a.action||'Changed item')}${a.entity?' — '+escapeHtml(a.entity):''}</strong><small>${fmtDate(a.timestamp)}</small></div></div>`).join('')}</div>
      <div class="permission-actions"><button type="button" class="btn btn-light" id="cancel-actor-selection">Cancel Selection</button><button type="button" class="btn btn-danger" id="delete-actor-selected" disabled>Delete Selected (0)</button><button type="button" class="btn btn-primary" id="close-actor-activity">Done</button></div>
    </section>`;
    document.body.appendChild(overlay);
    const previousFocus = document.activeElement;
    const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); if (previousFocus?.isConnected) previousFocus.focus(); };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        const focusables = [...overlay.querySelectorAll('button,[tabindex="0"]')];
        const first = focusables[0], last = focusables[focusables.length-1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    overlay.querySelectorAll('.shared-activity-item-check').forEach(box => {
      box.onchange = () => {
        if (!box.dataset.activityId) return;
        if (box.checked) selectedActivityIds.add(box.dataset.activityId);
        else selectedActivityIds.delete(box.dataset.activityId);
        updateActivitySelectionControls();
        updateModalDeleteButton();
      };
    });
    const updateModalDeleteButton = () => {
      const count = group.items.filter(a => selectedActivityIds.has(String(a.id))).length;
      const button = overlay.querySelector('#delete-actor-selected');
      button.disabled = count === 0;
      button.textContent = `Delete selected (${count})`;
    };
    updateModalDeleteButton();
    overlay.querySelector('#delete-actor-selected').onclick = () => {
      const count = group.items.filter(a => selectedActivityIds.has(String(a.id))).length;
      if (!count) return;
      close();
      showSelectedActivityDeleteDialog(group.items.map(a=>String(a.id)).filter(id=>selectedActivityIds.has(id)));
    };
    overlay.querySelector('#cancel-actor-selection').onclick = () => {
      for (const a of group.items) selectedActivityIds.delete(String(a.id));
      updateActivitySelectionControls();
      updateModalDeleteButton();
      close();
    };
    overlay.querySelector('#close-actor-activity').onclick = close;
    overlay.addEventListener('click', e => { if(e.target === overlay) close(); });
    overlay.querySelector('#close-actor-activity').focus();
  }
  function installSharedActorStyles() {
    if (document.getElementById('shared-actor-styles')) return;
    const style = document.createElement('style');
    style.id = 'shared-actor-styles';
    style.textContent = `
      .shared-actor-select{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:650;color:#2b6247;cursor:pointer}
      .shared-actor-select input{width:17px;height:17px;accent-color:#16834c;cursor:pointer}
      .shared-actor-top{flex-wrap:wrap}
      .shared-actor-activity .shared-actor-select{flex-shrink:0}
      .activity-heading-actions{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
      .activity-selection-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .shared-actor-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:16px;margin-top:20px}
      .shared-actor-card{--card-accent:#16834c;--card-light:#e9f8ef;position:relative;isolation:isolate;overflow:hidden;padding:24px;border:1px solid #cfe9d9;border-radius:20px;background:linear-gradient(145deg,#f0fbf4 0%,#ffffff 68%);box-shadow:0 5px 18px rgba(19,91,57,.055);transition:box-shadow .22s,border-color .22s,transform .22s;min-width:0}
      .shared-actor-card.role-admin{--card-accent:#18734a;--card-light:#e3f5e9;--card-dark:#173b2c;--card-bright:#a6e8c3}
      .shared-actor-card.role-admin.palette-alt{--card-accent:#a83242;--card-light:#fce8eb;--card-dark:#49232c;--card-bright:#ffbdc5}
      .shared-actor-card.role-owner{--card-accent:#a95613;--card-light:#fff0dc;--card-dark:#492e1a;--card-bright:#ffd19b}
      .shared-actor-card.role-owner.palette-alt{--card-accent:#795548;--card-light:#f2e7e0;--card-dark:#40302b;--card-bright:#eacbb9}
      .shared-actor-card.role-worker{--card-accent:#245ca8;--card-light:#e5efff;--card-dark:#203653;--card-bright:#b9d6ff}
      .shared-actor-card.role-worker.palette-alt{--card-accent:#825022;--card-light:#f6eadb;--card-dark:#45301e;--card-bright:#f1cda3}
      .shared-actor-card.role-unknown{--card-accent:#52616b;--card-light:#edf1f4;--card-dark:#303940;--card-bright:#dce5eb}
      .shared-actor-grid .shared-actor-card{border-color:var(--card-light);background:linear-gradient(145deg,var(--card-light),#fff 75%)}
      html[data-theme=dark] .shared-actor-grid .shared-actor-card{background:linear-gradient(145deg,var(--card-dark),#191b1c 80%)!important;border-color:var(--card-accent)!important}
      html[data-theme=dark] .shared-actor-grid .shared-actor-card :is(.shared-actor-avatar,.shared-actor-count,.shared-actor-role){background:var(--card-dark)!important;color:var(--card-bright)!important}
      html[data-theme=dark] .shared-actor-grid .shared-actor-card .shared-actor-show{background:var(--card-accent)!important;color:#fff!important;border-color:var(--card-bright)!important}
      html[data-theme=dark] .shared-actor-grid .shared-actor-card::after{background:var(--card-dark)}
      .shared-actor-card::before{content:'';position:absolute;inset:0 0 auto;height:5px;background:var(--card-accent)}
      .shared-actor-card::after{content:'';position:absolute;width:145px;height:145px;border-radius:50%;right:-60px;top:-60px;background:var(--card-light);opacity:.65;z-index:-1}
      .shared-actor-card:hover,.shared-actor-card:focus-within{border-color:var(--card-accent);box-shadow:0 14px 34px rgba(29,69,48,.14);transform:translateY(-3px)}
      .shared-actor-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .shared-actor-avatar{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:52px;height:52px;border-radius:17px;background:var(--card-light,#e2f5e9);color:var(--card-accent,#176c45);font-size:22px;font-weight:800;box-shadow:inset 0 0 0 1px rgba(80,80,80,.06)}
      .shared-actor-count{font-size:12px;font-weight:700;color:var(--card-accent);background:var(--card-light);padding:7px 11px;border-radius:20px}
      .shared-actor-card h3{font-size:19px;margin:18px 0 7px;letter-spacing:-.35px;color:#173b2b;overflow-wrap:anywhere}
      .shared-actor-role{display:inline-block;background:var(--card-light,#e8f5ec);color:var(--card-accent,#17633e);font-weight:750;font-size:12px;padding:6px 12px;border-radius:20px}
      .shared-actor-card p{font-size:12px;color:#64766b;margin:18px 0;line-height:1.6}
      .shared-actor-card .shared-actor-show{border:1px solid transparent;background:var(--card-accent);color:#fff;font-weight:750;border-radius:12px;min-height:44px;transition:filter .2s,transform .2s}
      .shared-actor-card .shared-actor-show:hover{filter:brightness(.91);transform:translateY(-1px)}
      .shared-actor-card .shared-actor-show:focus-visible{outline:3px solid var(--card-accent);outline-offset:3px}
      .shared-actor-note{margin-top:14px;color:#6c7b73;font-size:12px}
      #actor-activity-dialog .shared-actor-dialog{width:min(94vw,620px);max-height:min(85vh,760px);display:flex;flex-direction:column;text-align:left}
      #actor-activity-dialog .shared-actor-modal-header{display:flex;align-items:center;gap:13px}
      #actor-activity-dialog .shared-actor-modal-header h2{margin:0 0 5px;overflow-wrap:anywhere}
      #actor-activity-dialog .shared-actor-modal-summary{margin:16px 0 8px;color:#64766c}
      #actor-activity-dialog .shared-actor-modal-list{overflow:auto;min-height:0;max-height:48vh;border-top:1px solid #e5ece7;border-bottom:1px solid #e5ece7}
      #actor-activity-dialog .shared-actor-activity{display:flex;align-items:flex-start;gap:12px;padding:15px 2px;border-bottom:1px solid #eaf0eb}
      #actor-activity-dialog .shared-actor-activity:last-child{border-bottom:0}
      #actor-activity-dialog .shared-actor-activity strong{display:block;font-size:14px;line-height:1.5;overflow-wrap:anywhere}
      #actor-activity-dialog .shared-actor-activity small{display:block;margin-top:5px;color:#6b7c72}
      #actor-activity-dialog .permission-actions{margin-top:18px}
      @media(prefers-reduced-motion:reduce){.shared-actor-card{transition:none}}
    `;
    document.head.appendChild(style);
  }
  function dispensingChart(records) {
    // Use the actual saved feeding-event timestamp, not generated chart dates.
    const items=(Array.isArray(records)?records:[]).slice(0,8).reverse();
    if(!items.length)return emptyState('No dispensing data yet','Recorded dispensing events will appear here.');
    const values=items.map(r=>{
      const rawTime=val(r,['timestamp','createdAt','date','time']);
      const stamp=rawTime===null||rawTime===undefined?'':fmtDate(rawTime);
      return {
        hog:String(val(r,['tray','trayId','feeder','destination','hog','hogId'])||'Feeder'),
        measured:Math.max(0,Number(val(r,['dispensedWeightKg','dispensedKg','amountKg','weightKg','amount','weight'])||0)),
        target:Math.max(0,Number(val(r,['targetWeightKg','targetKg','targetAmountKg'])||0)),
        stamp:stamp&&stamp!=='—'?String(stamp):'Time not recorded'
      };
    });
    const max=Math.max(.1,...values.flatMap(v=>[v.measured,v.target])); // Dynamic axis: supports 1.5 kg, 2 kg and larger targets.
    const w=600,h=254,left=48,right=12,top=15,bottom=69;
    const chartH=h-top-bottom,slot=(w-left-right)/values.length;
    const y=v=>top+chartH*(1-v/max);
    const parts=[`<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Latest ${values.length} actual feeding records, labeled with saved date and time. Green indicates dispensed weight and blue indicates target weight." preserveAspectRatio="xMidYMid meet">`];
    for(let i=0;i<=4;i++){
      const v=max*i/4,yy=y(v);
      parts.push(`<line x1="${left}" y1="${yy}" x2="${w-right}" y2="${yy}" class="chart-gridline"/><text x="${left-8}" y="${yy+4}" text-anchor="end" class="chart-axis-label">${v.toFixed(v<1?2:1)}</text>`);
    }
    values.forEach((v,i)=>{
      const x=left+i*slot+slot*.19,bw=slot*.27,base=top+chartH;
      const mh=chartH*v.measured/max,th=chartH*v.target/max;
      const safeTime=escapeHtml(v.stamp),safeHog=escapeHtml(v.hog);
      const fullLabel=`${safeTime} | ${safeHog} | Dispensed: ${v.measured} kg | Target: ${v.target} kg`;
      parts.push(`<rect x="${x}" y="${base-mh}" width="${bw}" height="${Math.max(1,mh)}" rx="3" class="chart-measured"><title>${fullLabel}</title></rect>`);
      parts.push(`<rect x="${x+bw+3}" y="${base-th}" width="${bw}" height="${Math.max(1,th)}" rx="3" class="chart-target"><title>${fullLabel}</title></rect>`);
      const dt=v.stamp.split(', ');
      const day=dt.length>1?dt.slice(0,-1).join(', '):v.stamp;
      const time=dt.length>1?dt[dt.length-1]:'';
      const center=left+i*slot+slot/2;
      parts.push(`<text x="${center}" y="${base+17}" text-anchor="middle" class="chart-date-label">${escapeHtml(day)}</text>`);
      if(time)parts.push(`<text x="${center}" y="${base+32}" text-anchor="middle" class="chart-time-label">${escapeHtml(time)}</text>`);
    });
    parts.push('</svg>');
    const rows=values.map((v,i)=>`<li class="chart-data-entry"><span class="chart-data-index">${i+1}</span><div class="chart-data-meta"><strong>${escapeHtml(v.stamp)}</strong><span>${escapeHtml(v.hog)}</span></div><div class="chart-data-numbers"><span class="chart-data-measured">${v.measured} kg <small>Dispensed</small></span><span class="chart-data-target">${v.target} kg <small>Target</small></span></div></li>`).join('');
    return `<div class="dispense-chart"><div class="chart-legend"><span><i class="legend-measured"></i>Dispensed</span><span><i class="legend-target"></i>Target</span><span class="chart-unit">Weight in kg</span></div>${parts.join('')}<button type="button" class="btn btn-light btn-wide" id="exact-chart-open">View Exact Chart Data</button><dialog class="exact-chart-dialog" id="exact-chart-dialog" aria-labelledby="exact-chart-title"><header><img src="/images/enriquez-automated-feeder-logo.png" alt="Enriquez logo"><div><small>ENRIQUEZ AUTOMATED FEEDER</small><h2 id="exact-chart-title">Exact Chart Data</h2><p>${values.length} feeding events · Weight in kg</p></div><button type="button" class="exact-chart-x" aria-label="Close">×</button></header><div class="exact-chart-body"><p>Records follow the chart from left to right. Dispensed is the recorded output; target is the planned amount.</p><ol class="chart-data-list">${rows}</ol></div><footer><button type="button" class="btn btn-primary btn-wide exact-chart-close">Close</button></footer></dialog></div>`;
  }
  async function renderDashboard() {
    const version = routeVersion;
    const isWorkerDashboard = role === 'Farm Worker';
    const [d, alertData] = await Promise.all([api('/api/summary'), isWorkerDashboard ? Promise.resolve({alerts:[]}) : api('/api/alerts',{cache:'no-store'})]);
    if (!Array.isArray(alertData.alerts)) throw new Error('Could not load alerts.');
    const events = alertData.alerts.filter(a => a.source === 'anomaly' || !a.createdBy || a.createdBy === 'system-scheduler');
    d.anomalyCount = events.length;
    d.recentAnomalies = events.slice(0,6);
    if (version !== routeVersion) return;
    checkAutoRefresh(version);
    const stock=d.feedStock.percentage===null?'—':`${d.feedStock.percentage}%`;
    const pct=d.feedStock.percentage;
    const stockBand=pct===null||pct===undefined||pct===''||!Number.isFinite(Number(pct))?'unknown':Number(pct)<=10?'critical':Number(pct)<=20?'low':'normal';
    const stockSub=d.feedStock.percentage===null?'No valid calibrated feed weight received':d.feedStock.stale?'Last reading only — awaiting fresh measurement':d.feedStock.critical?'Critical feed stock: please refill promptly':d.feedStock.low?'Low feed: please refill':'Filtered sensor reading (60 kg capacity)';
    body.innerHTML=`<style>.dashboard-metrics{grid-template-columns:repeat(3,minmax(0,1fr))!important}@media(max-width:700px){.dashboard-metrics{grid-template-columns:repeat(2,minmax(0,1fr))!important}.dashboard-metrics>.metric-card:last-child{grid-column:1/-1}}</style><div class="metric-grid dashboard-metrics">${metric('Feed Stock Level',stock,stockSub,'◉').replace('metric-card','metric-card stock-'+stockBand)}${metric('Feed Dispensed Today',kg(d.feedDispensedTodayKg),'Sum of records dated today','↗')}${metric('Feeding Records',d.recordsCount,'Records currently stored','▤')}</div><div class="content-grid"><section class="panel panel-wide"><div class="panel-heading"><div><h2>Recent Feed Dispensing</h2></div></div>${dispensingChart(d.recentRecords)}</section><section class="panel"><div class="panel-heading"><div><h2>Device Overview</h2></div></div><div class="device-overview"><div class="device-symbol">⌁</div><div><strong>ESP32 Feeder</strong><p>${d.device.online?'Connection detected — feeder online':'No recent connection detected'}</p></div>${statusBadge(d.device.online?'Online':'Offline')}</div><div class="detail-list"><div><span>Schedules Stored (farm-wide)</span><strong>${d.schedulesCount}</strong></div>${isWorkerDashboard ? '' : `<div><span>Rule-based Events</span><strong>${d.anomalyCount}</strong></div>`}<div><span>Last Seen</span><strong>${d.device.lastSeen?fmtDate(d.device.lastSeen):'Not reported'}</strong></div></div>${isDeviceAdmin ? '<a class="btn btn-light btn-wide" href="/device-settings.html">Manage Device</a>' : ''}</section></div>${isWorkerDashboard ? '' : `<section class="panel mt-20"><div class="panel-heading"><div><h2>Recent Rule-based Events</h2></div><a class="link-button" href="/mobile-app.html">View Alerts →</a></div>${d.recentAnomalies.length?`<div class="event-list">${d.recentAnomalies.map(a=>`<div class="event-row"><span class="event-dot ${escapeHtml(a.type||'info')}"></span><div><strong>${escapeHtml(val(a,['title','type','rule','name'])||'System event')}</strong><p>${escapeHtml(val(a,['message','description','details'])||'No event description was stored.')}</p></div><time>${fmtDate(val(a,['timestamp','createdAt','time']))}</time></div>`).join('')}</div>`:emptyState('No events recorded','Rule-based events will appear here after the device or backend writes them to the database.')}</section>`}`;
    const chartDialog=body.querySelector('#exact-chart-dialog');
    if(chartDialog){body.querySelector('#exact-chart-open').onclick=()=>chartDialog.showModal();chartDialog.querySelectorAll('.exact-chart-x,.exact-chart-close').forEach(b=>b.onclick=()=>chartDialog.close());}
  }

  async function mountSharedActivity(version) {
    if (!isDeviceAdmin || page !== 'device-settings') return;
    const panel = document.getElementById('admin-shared-activity-slot');
    if (!panel) return;
    let activityData;
    try { activityData = await api('/api/activity'); } catch(err) { if(version === routeVersion) panel.innerHTML = emptyState('Activity unavailable', escapeHtml(err.message)); return; }
    if (version !== routeVersion || !panel.isConnected) return;
    const sharedActivity = activityData.activity || [];
    const totalActivity = Number.isFinite(Number(activityData.totalCount)) ? Number(activityData.totalCount) : sharedActivity.length;
    const actorGroups = activityActorGroups(sharedActivity);
    currentDashboardActivity = sharedActivity;
    installSharedActorStyles();
    panel.outerHTML = `<section class="panel panel-wide" id="admin-shared-activity"><div class="panel-heading"><div><h2>Recent Shared Activity</h2><span class="activity-total" aria-live="polite">${totalActivity} total ${totalActivity===1?'activity':'activities'} stored · showing ${sharedActivity.length} recent · ${actorGroups.length} ${actorGroups.length===1?'user':'users'}</span></div><div class="activity-heading-actions"><div class="activity-selection-actions"><button type="button" class="btn btn-light" id="cancel-activity-selection" hidden>Cancel</button></div>${isDeviceAdmin ? `<button type="button" class="btn btn-danger-outline" id="delete-selected-activity" hidden>Delete Selected (0)</button><button type="button" class="btn btn-danger-outline" id="clear-shared-activity" ${totalActivity===0?'disabled':''}>Clear All</button>` : ''}</div></div>${sharedActivityCards(actorGroups,totalActivity,sharedActivity.length)}</section>`;
    const clearButton = document.getElementById('clear-shared-activity');
    // Only selectable records that have a Firebase database key are actionable.
    const validActivityIds = new Set(sharedActivity.map(a => String(a.id || '')).filter(Boolean));
    for (const id of selectedActivityIds) if (!validActivityIds.has(id)) selectedActivityIds.delete(id);
    body.querySelectorAll('.shared-actor-check').forEach(box => {
      const group = actorGroups[Number(box.dataset.actorIndex)];
      const ids = (group?.items || []).map(a => String(a.id || '')).filter(Boolean);
      box.disabled = !isDeviceAdmin || !ids.length;
      box.onchange = () => { ids.forEach(id => box.checked ? selectedActivityIds.add(id) : selectedActivityIds.delete(id)); updateActivitySelectionControls(); };
    });
    body.querySelector('#cancel-activity-selection').onclick = () => { selectedActivityIds.clear(); updateActivitySelectionControls(); };
    
    updateActivitySelectionControls();
    const selectedButton = document.getElementById('delete-selected-activity');
    if (selectedButton) selectedButton.onclick = () => showSelectedActivityDeleteDialog();
    if (clearButton) clearButton.onclick = () => showClearActivityDialog(totalActivity);
    body.querySelectorAll('.shared-actor-show').forEach(button => {
      button.onclick = () => { const group = actorGroups[Number(button.dataset.actorIndex)]; if(group) showActorActivityDialog(group); };
    });
  }

  function updateActivitySelectionControls() {
    const btn = document.getElementById('delete-selected-activity');
    const cancel = document.getElementById('cancel-activity-selection');
    const clear = document.getElementById('clear-shared-activity');
    if (clear) clear.hidden = selectedActivityIds.size > 0;
    if (btn) { btn.hidden = !selectedActivityIds.size; btn.disabled = !selectedActivityIds.size; btn.textContent = `Delete selected (${selectedActivityIds.size})`; }
    if (cancel) cancel.hidden = !selectedActivityIds.size;
    document.querySelectorAll('.shared-actor-check').forEach(box => {
      const group = activityActorGroups(currentDashboardActivity)[Number(box.dataset.actorIndex)];
      const ids = (group?.items || []).map(a => String(a.id || '')).filter(Boolean);
      const n = ids.filter(id => selectedActivityIds.has(id)).length;
      box.checked = !!ids.length && n === ids.length;
      box.indeterminate = n > 0 && n < ids.length;
    });
    document.querySelectorAll('.shared-activity-item-check').forEach(box => { box.checked = selectedActivityIds.has(box.dataset.activityId); });
  }
  function showSelectedActivityDeleteDialog(onlyIds = [...selectedActivityIds]) {
    if (!isDeviceAdmin) return;
    const ids = [...new Set(onlyIds)];
    if (!ids.length) return;
    document.getElementById('selected-activity-dialog')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'selected-activity-dialog';
    overlay.className = 'permission-overlay';
    overlay.innerHTML = `<style>
      #selected-activity-dialog [hidden]{display:none!important}
      #selected-activity-dialog .activity-ring{width:112px;height:112px;margin:18px auto;position:relative}
      #selected-activity-dialog .activity-ring svg{width:112px;height:112px;transform:rotate(-90deg)}
      #selected-activity-dialog .activity-ring circle{fill:none;stroke-width:9}
      #selected-activity-dialog .activity-ring .base{stroke:#e5ece8}
      #selected-activity-dialog .activity-ring .value{stroke:#16834c;stroke-linecap:round;stroke-dasharray:289.03;stroke-dashoffset:289.03;transition:stroke-dashoffset .4s}
      #selected-activity-dialog .activity-ring.working .value{stroke-dasharray:68 221;animation:activity-selected-spin 1.3s linear infinite;transform-origin:56px 56px}
      #selected-activity-dialog .percent{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:25px;font-weight:750}
      @keyframes activity-selected-spin{to{transform:rotate(360deg)}}
      @media(prefers-reduced-motion:reduce){#selected-activity-dialog .activity-ring.working .value{animation:none}}
    </style><section class="permission-dialog" role="alertdialog" aria-modal="true" aria-labelledby="selected-activity-title" tabindex="-1">
      <div class="permission-icon clear-icon" id="selected-activity-icon">!</div>
      <h2 id="selected-activity-title">Delete ${ids.length} selected ${ids.length===1?'activity':'activities'}?</h2>
      <p id="selected-activity-desc">Only the selected activity records will be permanently deleted from the shared Firebase history. This cannot be undone.</p>
      <div id="selected-activity-progress" hidden role="status" aria-live="polite">
        <div class="activity-ring" id="selected-activity-ring" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><svg viewBox="0 0 112 112" aria-hidden="true"><circle class="base" cx="56" cy="56" r="46"/><circle class="value" cx="56" cy="56" r="46"/></svg><span class="percent" id="selected-activity-percent">0%</span></div>
        <p id="selected-activity-status">Waiting for server confirmation…</p>
      </div>
      <div class="permission-actions" id="selected-activity-actions"><button type="button" class="btn btn-light" id="selected-activity-cancel">Cancel</button><button type="button" class="btn btn-danger" id="selected-activity-confirm">Delete</button></div>
      <div class="permission-actions" id="selected-activity-done" hidden><button type="button" class="btn btn-primary" id="selected-activity-close">Done</button></div>
    </section>`;
    document.body.appendChild(overlay);
    let busy = false;
    const close = () => { if (busy) return; document.removeEventListener('keydown', onKey); overlay.remove(); };
    const onKey = e => { if (e.key === 'Escape' && !busy) close(); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    overlay.querySelector('#selected-activity-cancel').onclick = close;
    overlay.querySelector('#selected-activity-close').onclick = close;
    overlay.querySelector('#selected-activity-confirm').onclick = async () => {
      busy = true;
      overlay.querySelector('#selected-activity-actions').hidden = true;
      overlay.querySelector('#selected-activity-progress').hidden = false;
      const ring = overlay.querySelector('#selected-activity-ring');
      ring.classList.add('working');
      try {
        const result = await api('/api/activity/delete-selected', { method:'POST', body: JSON.stringify({ids}) });
        ring.classList.remove('working');
        ring.querySelector('.value').style.strokeDasharray = '289.03';
        ring.querySelector('.value').style.strokeDashoffset = '0';
        ring.setAttribute('aria-valuenow','100');
        overlay.querySelector('#selected-activity-percent').textContent = '100%';
        overlay.querySelector('#selected-activity-title').textContent = 'Selected activity deleted';
        overlay.querySelector('#selected-activity-desc').textContent = `${result.deletedCount} selected records removed from Firebase.`;
        overlay.querySelector('#selected-activity-status').textContent = 'Server confirmed deletion.';
        overlay.querySelector('#selected-activity-icon').textContent = '✓';
        ids.forEach(id => selectedActivityIds.delete(id));
        busy = false;
        overlay.querySelector('#selected-activity-done').hidden = false;
        overlay.querySelector('#selected-activity-close').focus();
        if (page === 'device-settings' && isDeviceAdmin) await renderDeviceSettings().catch(() => {});
      } catch(err) {
        ring.classList.remove('working');
        overlay.querySelector('#selected-activity-title').textContent = 'Deletion failed';
        overlay.querySelector('#selected-activity-desc').textContent = err.message || 'Server did not confirm deletion.';
        overlay.querySelector('#selected-activity-status').textContent = '0–100% completion cannot be confirmed.';
        busy = false;
        overlay.querySelector('#selected-activity-done').hidden = false;
        overlay.querySelector('#selected-activity-close').focus();
      }
    };
    overlay.querySelector('#selected-activity-cancel').focus();
  }
  function showClearActivityDialog(totalActivity) {
    if (!isDeviceAdmin || selectedActivityIds.size) return;
    document.getElementById('clear-activity-dialog')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'clear-activity-dialog';
    overlay.className = 'permission-overlay';
    // Scoped styling keeps all other dashboard components unchanged.
    overlay.innerHTML = `<style>
      #clear-activity-dialog .activity-delete-progress {margin:18px 0 4px;text-align:center}
      #clear-activity-dialog .activity-delete-ring {position:relative;width:112px;height:112px;margin:14px auto 12px}
      #clear-activity-dialog .activity-delete-ring svg {display:block;width:112px;height:112px;transform:rotate(-90deg)}
      #clear-activity-dialog .activity-delete-ring .ring-base {fill:none;stroke:#e5ece8;stroke-width:9}
      #clear-activity-dialog .activity-delete-ring .ring-value {fill:none;stroke:#16834c;stroke-width:9;stroke-linecap:round;stroke-dasharray:289.03;stroke-dashoffset:289.03;transition:stroke-dashoffset .45s ease}
      #clear-activity-dialog .activity-delete-ring.is-working .ring-value {stroke-dasharray:68 221;animation:activity-delete-spin 1.3s linear infinite;transform-origin:56px 56px}
      #clear-activity-dialog .activity-delete-ring.is-error .ring-value {stroke:#c0392b;animation:none}
      #clear-activity-dialog .activity-delete-percent {position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:750;color:#173f30}
      #clear-activity-dialog .activity-delete-status {display:block}
      #clear-activity-dialog .activity-delete-progress[hidden] {display:none}
      #clear-activity-dialog .activity-delete-detail {display:block;font-size:12px;color:#60736b;margin-top:6px}
      #clear-activity-dialog [hidden] {display:none !important}
      @keyframes activity-delete-spin {to {transform:rotate(360deg)}}
      @media (prefers-reduced-motion:reduce) {#clear-activity-dialog .activity-delete-ring.is-working .ring-value {animation:none}}
    </style><section class="permission-dialog clear-activity-dialog" role="alertdialog" aria-modal="true" aria-labelledby="clear-activity-title" aria-describedby="clear-activity-description">
      <div class="permission-icon clear-icon" id="activity-delete-icon">!</div>
      <h2 id="clear-activity-title">Clear all shared activity?</h2>
      <p id="clear-activity-description">This will permanently delete all <strong>${totalActivity}</strong> shared activity ${totalActivity===1?'record':'records'} from Firebase for every user. This cannot be undone.</p>
      <div class="activity-delete-progress" id="activity-delete-progress" role="status" aria-live="polite" hidden>
        <strong class="activity-delete-status" id="activity-delete-status">Deleting activity…</strong>
        <div class="activity-delete-ring" id="activity-delete-ring" role="progressbar" aria-label="Deleting shared activity" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="Waiting for server confirmation">
          <svg viewBox="0 0 112 112" aria-hidden="true"><circle class="ring-base" cx="56" cy="56" r="46"></circle><circle class="ring-value" cx="56" cy="56" r="46"></circle></svg>
          <span class="activity-delete-percent" id="activity-delete-percent">0%</span>
        </div>
        <small class="activity-delete-detail" id="activity-delete-detail">Waiting for Firebase to confirm deletion. Please keep this window open.</small>
      </div>
      <div class="permission-actions clear-actions activity-delete-actions" id="activity-delete-actions"><button type="button" class="btn btn-light" id="cancel-clear-activity">Cancel</button><button type="button" class="btn btn-danger" id="confirm-clear-activity">Delete</button></div>
      <div class="permission-actions clear-actions" id="activity-delete-done" hidden><button type="button" class="btn btn-primary" id="activity-delete-close">Done</button></div>
    </section>`;
    document.body.appendChild(overlay);
    let busy = false;
    const close = () => { if (busy) return; document.removeEventListener('keydown', onKey); overlay.remove(); };
    const onKey = e => { if (e.key === 'Escape' && !busy) close(); };
    document.addEventListener('keydown', onKey);
    overlay.querySelector('#cancel-clear-activity').onclick = close;
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    overlay.querySelector('#confirm-clear-activity').onclick = async () => {
      busy = true;
      overlay.querySelector('#activity-delete-actions').hidden = true;
      overlay.querySelector('#activity-delete-progress').hidden = false;
      overlay.querySelector('#activity-delete-ring').classList.add('is-working');
      overlay.querySelector('#clear-activity-title').textContent = 'Clearing shared activity';
      overlay.querySelector('#clear-activity-description').textContent = 'Your request has been sent. The activity will only be cleared after the server confirms success.';
      try {
        await api('/api/activity', { method: 'DELETE' });
        const ring = overlay.querySelector('#activity-delete-ring');
        ring.classList.remove('is-working');
        ring.querySelector('.ring-value').style.strokeDasharray = '289.03';
        ring.querySelector('.ring-value').style.strokeDashoffset = '0';
        ring.setAttribute('aria-valuenow', '100');
        ring.setAttribute('aria-valuetext', 'Completed');
        overlay.querySelector('#activity-delete-percent').textContent = '100%';
        overlay.querySelector('#activity-delete-status').textContent = 'Activity cleared successfully';
        overlay.querySelector('#activity-delete-detail').textContent = 'Firebase confirmed the deletion.';
        overlay.querySelector('#clear-activity-title').textContent = 'All activity cleared';
        overlay.querySelector('#clear-activity-description').textContent = 'The shared activity records have been deleted.';
        overlay.querySelector('#activity-delete-icon').textContent = '✓';
        busy = false;
        overlay.querySelector('#activity-delete-done').hidden = false;
        overlay.querySelector('#activity-delete-close').onclick = close;
        overlay.querySelector('#activity-delete-close').focus();
        // Refresh the underlying dashboard without removing this confirmation popup.
        selectedActivityIds.clear();
        if (page === 'device-settings' && isDeviceAdmin) await renderDeviceSettings().catch(() => {});
      } catch (err) {
        busy = false;
        const ring = overlay.querySelector('#activity-delete-ring');
        ring.classList.remove('is-working');
        ring.classList.add('is-error');
        ring.setAttribute('aria-valuetext', 'Failed; deletion not confirmed');
        overlay.querySelector('#activity-delete-status').textContent = 'Could not clear activity';
        overlay.querySelector('#activity-delete-detail').textContent = err.message || 'The server did not confirm deletion.';
        overlay.querySelector('#clear-activity-title').textContent = 'Deletion failed';
        overlay.querySelector('#clear-activity-description').textContent = 'Your activity records were not confirmed deleted. You can close this window and try again.';
        overlay.querySelector('#activity-delete-done').hidden = false;
        overlay.querySelector('#activity-delete-close').onclick = close;
        overlay.querySelector('#activity-delete-close').focus();
      }
    };
    overlay.querySelector('#cancel-clear-activity').focus();
  }
  // Client-side pagination: historical entries remain in Firebase; only visible rows change.
  const historyPages = Object.create(null);
  function paginateTable(table, pageSize=10, historyKey=null) {
    const tbody=table?.tBodies?.[0];
    if(!tbody) return;
    const rows=[...tbody.rows];
    if(rows.length<=pageSize) {if(historyKey) historyPages[historyKey]=1;return;}
    const total=Math.ceil(rows.length/pageSize);
    let page=historyKey?Math.min(total,historyPages[historyKey]||1):1;
    const nav=document.createElement('nav');
    nav.className='history-pagination';
    nav.setAttribute('aria-label','History pages');
    (table.closest('.table-scroll, .pir-table-scroll')||table).insertAdjacentElement('afterend',nav);
    function draw() {
      if(historyKey) historyPages[historyKey]=page;
      rows.forEach((r,i)=>{r.hidden=i<(page-1)*pageSize||i>=page*pageSize;r.style.display=r.hidden?'none':'';});
      nav.replaceChildren();
      const label=document.createElement('span');
      label.className='history-page-summary';
      label.textContent=`Showing ${(page-1)*pageSize+1}–${Math.min(page*pageSize,rows.length)} of ${rows.length}`;
      nav.append(label);
      const controls=document.createElement('div');
      controls.className='history-page-buttons';
      function add(text,target,disabled=false,active=false) {
        const b=document.createElement('button');b.type='button';b.textContent=text;
        b.className='history-page-button'+(active?' active':'');
        b.disabled=disabled;b.setAttribute('aria-label',text==='‹'?'Previous page':text==='›'?'Next page':`Page ${text}`);
        if(active)b.setAttribute('aria-current','page');
        b.onclick=()=>{page=target;draw();nav.scrollIntoView({block:'nearest'});};
        controls.append(b);
      }
      add('‹',Math.max(1,page-1),page===1);
      const start=Math.max(1,Math.min(page-2,total-4));
      for(let p=start;p<=Math.min(total,start+4);p++)add(String(p),p,false,p===page);
      add('›',Math.min(total,page+1),page===total);
      nav.append(controls);
    }
    draw();
  }
  async function renderRecords() {
    const version = routeVersion;
    const d=await api('/api/feeding-records');
    if (version !== routeVersion) return;
    checkAutoRefresh(version);
    body.innerHTML=`<section class="panel"><div class="panel-heading"><div><h2>Feeding History</h2></div>${role==='Farm Worker'?'<span class="status-badge neutral">Read-only · latest 50 records</span>':'<button class="btn btn-primary export-records-green" id="export-records">Export PDF ↓</button>'}</div><div class="table-scroll"><table id="records-table"><thead><tr><th>Recorded At</th><th>Tray / Destination</th><th>Feed Dispensed</th><th>Target Amount</th><th>Status</th></tr></thead><tbody>${recordRows(d.records)}</tbody></table></div></section>`;
    if(role!=='Farm Worker')document.getElementById('export-records').onclick=()=>exportPdfReport('Feeding Records',d.records);
    mountHistoryCleanup(body.querySelector('.table-scroll'),body.querySelectorAll('#records-table tbody tr'),d.records,'records','feeding records');
    paginateTable(document.getElementById('records-table'),[10,25,50].includes(Number(localStorage.getItem('enriquez-pref-page')))?Number(localStorage.getItem('enriquez-pref-page')):10);
  }
  async function renderSchedules() {
    const version = routeVersion;
    const d = await api('/api/schedules');
    if (version !== routeVersion) return;
    checkAutoRefresh(version);
    const schedules = d.schedules || [];
    body.innerHTML=`<section class="panel"><div class="panel-heading"><div><h2>My Configured Schedules</h2></div><button type="button" class="btn btn-danger" id="bulk-delete-schedules" disabled>Delete Selected (0)</button></div><div class="table-scroll"><table><thead><tr><th><input type="checkbox" id="select-all-schedules" aria-label="Select all schedules" title="Select all schedules" ${schedules.length?'':'disabled'}></th><th>Time</th><th>Hog Pen</th><th>Target per hog</th><th>Type / days</th><th>Created by</th><th>Status</th><th>Actions</th></tr></thead><tbody>${schedules.length?schedules.map(s=>`<tr><td><input type="checkbox" class="schedule-row-check" value="${escapeHtml(s.id)}" aria-label="Select schedule for Hog ${escapeHtml(val(s,['pen','hogPen','destination'])||'unknown')} at ${escapeHtml(s.time||'unknown')}"></td><td>${escapeHtml(s.mode==='weekly'&&Array.isArray(s.meals)&&s.meals.length?s.meals.map(m=>m.time).join(' / '):(s.time||'—'))}</td><td>${escapeHtml(val(s,['pen','hogPen','destination'])||'Not specified')}</td><td>${kg(val(s,['amountKg','targetKg','amount']))}</td><td>${escapeHtml(s.mode==='once'?`One-time: ${s.date||'—'}`:`Weekly: ${(s.days||[]).join(', ')||'—'}${s.meal&&s.meal!=='custom'?' · '+s.meal:''}`)}</td><td><strong>${escapeHtml(s.createdByName||s.createdByEmail||'Unknown user')}</strong><br><small>${escapeHtml(s.createdByRole||'Role not recorded')}</small></td><td>${statusBadge(s.enabled===false?'Paused':'Enabled')}</td><td><div class="row-actions"><button class="mini-btn" data-toggle="${escapeHtml(s.id)}" data-enabled="${s.enabled===false?'false':'true'}">${s.enabled===false?'Enable':'Pause'}</button><button class="mini-btn danger-text" data-delete="${escapeHtml(s.id)}">Delete</button></div></td></tr>`).join(''):`<tr><td colspan="8">No schedules created by this account yet.</td></tr>`}</tbody></table></div></section>
    <div class="mt-20"><section class="panel"><div class="panel-heading"><div><h2>Add Schedule</h2></div></div><form id="schedule-form" class="form-stack"><label>Hog Pen<select id="schedule-pen" required><option value="1">Hog Pen 1</option><option value="2">Hog Pen 2</option><option value="3">Hog Pen 3</option><option value="1,2">Hog Pens 1 &amp; 2</option><option value="1,3">Hog Pens 1 &amp; 3</option><option value="2,3">Hog Pens 2 &amp; 3</option><option value="1,2,3">All Hog Pens (1, 2 &amp; 3)</option></select></label><label>Schedule Type<select id="schedule-mode"><option value="once">One-time (remove from active list after attempt)</option><option value="weekly">Weekly recurring (7 days, morning/noon/afternoon)</option></select></label><label id="once-date-label">Feeding Date<input type="date" id="schedule-date" required></label><label id="once-time-label">Feeding Time<input type="time" id="schedule-time" required></label><div id="weekly-meals" style="display:none"><p class="form-note">Every day (Monday–Sunday). Choose the three feeding times below. You can change each time freely.</p><div class="content-grid"><label>Morning<input type="time" id="meal-morning" value="07:00"></label><label>Noon<input type="time" id="meal-noon" value="12:00"></label><label>Afternoon<input type="time" id="meal-afternoon" value="17:00"></label></div></div><label>Target Amount per Hog (kg)<input type="number" id="schedule-amount" min="0.1" max="4" step="0.01" placeholder="Enter kg" required></label><button class="btn btn-primary btn-wide" type="submit">Save Schedule →</button></form></section></div>
    <p class="form-note mt-20">Schedule actions are recorded for administrator review.</p>`;
    body.insertAdjacentHTML('beforeend','<div id="live-feeding-panel" aria-live="polite"></div>');
    body.insertAdjacentHTML('beforeend','<section class="panel mt-20" id="archived-schedules"></section>');
    await refreshArchivedSchedules(version);
    if(version!==routeVersion)return;
    refreshFeedingProgress();
    const modeEl=document.getElementById('schedule-mode'), dateEl=document.getElementById('schedule-date');
    dateEl.min=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
    dateEl.value=dateEl.min;
    const toggleMode=()=>{const weekly=modeEl.value==='weekly';document.getElementById('once-date-label').style.display=weekly?'none':'';document.getElementById('once-time-label').style.display=weekly?'none':'';document.getElementById('weekly-meals').style.display=weekly?'':'none';dateEl.required=!weekly;document.getElementById('schedule-time').required=!weekly;for(const id of ['meal-morning','meal-noon','meal-afternoon'])document.getElementById(id).required=weekly;};
    modeEl.onchange=toggleMode;toggleMode();
    document.getElementById('schedule-form').onsubmit=async e=>{e.preventDefault();try{
      const mode=modeEl.value, days=mode==='weekly'?['Mon','Tue','Wed','Thu','Fri','Sat','Sun']:[];
      const base={mode,date:dateEl.value,pen:document.getElementById('schedule-pen').value,amountKg:document.getElementById('schedule-amount').value,days};
      const meals=mode==='weekly'?[{meal:'morning',time:document.getElementById('meal-morning').value},{meal:'noon',time:document.getElementById('meal-noon').value},{meal:'afternoon',time:document.getElementById('meal-afternoon').value}]:[];
      if(mode==='weekly'&&meals.some(x=>!x.time))throw Error('Enter all feeding times.');
      if(mode==='weekly'&&new Set(meals.map(x=>x.time)).size!==meals.length)throw Error('Choose different times for morning, noon, and afternoon.');
      if(mode==='weekly'||base.pen.includes(',')){
        let capabilities;
        try { capabilities=await api('/api/schedule-capabilities'); }
        catch (_error) { throw Error('The server is running an older version. Replace server.js, restart npm start, then refresh this page. Your weekly schedule was NOT saved.'); }
        if(base.pen.includes(',')&&!capabilities?.groupedHogPens) throw Error('The running server does not support combined hog schedules. Deploy the updated server.js first.');
        if(mode==='weekly'&&!capabilities?.groupedWeeklyMeals) throw Error('The running server does not support combined weekly schedules. Restart the updated server.js.');
      }
      await api('/api/schedules',{method:'POST',body:JSON.stringify(mode==='weekly'?{...base,meals}:{...base,time:document.getElementById('schedule-time').value,meal:'custom'})});
      await renderSchedules();message('One schedule saved. Weekly meal times are grouped in a single row.', 'success');
    }catch(err){message(err.message,'error');}};
    body.querySelectorAll('[data-toggle]').forEach(b=>b.onclick=async()=>{try{await api(`/api/schedules/${encodeURIComponent(b.dataset.toggle)}`,{method:'PATCH',body:JSON.stringify({enabled:b.dataset.enabled==='false'})});await renderSchedules();message('Schedule updated and activity recorded.','success');}catch(e){message(e.message,'error');}});
    body.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>showScheduleDeleteDialog(b.dataset.delete, b.closest('tr')));
    const checks=()=>[...body.querySelectorAll('.schedule-row-check')];
    const selectAll=body.querySelector('#select-all-schedules');
    const bulkButton=body.querySelector('#bulk-delete-schedules');
    const updateSelection=()=>{const count=checks().filter(c=>c.checked).length;bulkButton.disabled=!count;bulkButton.textContent=`Delete selected (${count})`;selectAll.checked=!!checks().length&&count===checks().length;selectAll.indeterminate=count>0&&count<checks().length;};
    selectAll.onchange=()=>{checks().forEach(c=>c.checked=selectAll.checked);updateSelection();};
    checks().forEach(c=>c.onchange=updateSelection);
    bulkButton.onclick=()=>showBulkScheduleDeleteDialog(checks().filter(c=>c.checked).map(c=>c.value),checks().length);
    paginateTable(body.querySelector('.panel table'),10);

  }
  async function refreshArchivedSchedules(version=routeVersion) {
    const host=document.getElementById('archived-schedules');
    if(!host || host.querySelector('.history-pagination:focus-within'))return;
    try {
      const data=await api('/api/schedules/history',{cache:'no-store'});
      if(version!==routeVersion || !host.isConnected)return;
      const rows=(data.schedules||[]).filter(x=>x.historyStatus);
      const signature=JSON.stringify(rows);
      if(host.dataset.signature===signature)return;
      const fields=x=>[x.date||'—',x.time||'—',x.pen||'—',kg(x.amountKg),x.historyStatus,x.executionNote||'—'];
      host.innerHTML=`<div class="panel-heading"><div><h2>Completed / Archived / Expired Schedules</h2><p class="muted">${rows.length} historical schedules · ${canAdminister?'farm-wide history':'your schedule history'} · retained for review and evaluation.</p></div><div style="display:flex;gap:8px;flex-wrap:wrap">${isDeviceAdmin?`<button class="btn btn-danger" id="delete-all-archived" ${rows.some(x=>x.canDelete)?'':'disabled'}>Delete All</button>`:''}<button class="btn btn-primary export-records-green" id="export-archived" ${rows.length?'':'disabled'}>Export PDF ↓</button></div></div><div class="table-scroll"><table><thead><tr>${['Feeding date','Time','Hog pen','Target per hog','Status','Execution note','Actions'].map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(x=>`<tr>${fields(x).map((v,i)=>`<td>${i===4?statusBadge(v):escapeHtml(String(v))}</td>`).join('')}<td><button class="mini-btn danger-text" data-archive-delete="${escapeHtml(x.id)}" ${!x.canDelete||['pending','claimed'].includes(x.executionStatus)?'disabled':''} title="${!x.canDelete?'This record is restricted or has an unresolved controller command.':'Delete historical schedule'}">Delete</button></td></tr>`).join(''):'<tr><td colspan="7">No historical schedules yet.</td></tr>'}</tbody></table></div>`;
      host.dataset.signature=signature;
      const clear=host.querySelector('#delete-all-archived');if(clear)clear.onclick=()=>showArchiveCleanupDialog(rows.length);
      host.querySelector('#export-archived').onclick=()=>exportEvidence('Completed / Archived / Expired Schedules',['Feeding date','Time','Hog pen','Target per hog','Status','Execution note'],rows.map(fields),'Historical schedule records for Chapter 4. Archived or expired plans do not establish successful feed delivery.');
      host.querySelectorAll('[data-archive-delete]').forEach(b=>b.onclick=()=>showScheduleDeleteDialog(b.dataset.archiveDelete,null,true));
      paginateTable(host.querySelector('table'),10,'archivedSchedules');
    } catch(e) {if(!host.dataset.signature)host.textContent='Schedule history unavailable. Refresh to retry.';}
  }
  // Refresh progress independently of the schedule form; only device-reported grams advance bars.
  let lastLiveNotification='';
  let liveNotificationInitialized=false;
  let liveRefreshInFlight=false;
  function feedingToast(text) {
    document.getElementById('feeding-toast')?.remove();
    const el=document.createElement('div');
    el.id='feeding-toast';el.className='feeding-toast';el.setAttribute('role','alert');
    el.innerHTML=`<span>${escapeHtml(text)}</span><button type="button" aria-label="Dismiss notification">×</button>`;
    el.querySelector('button').onclick=()=>el.remove();
    document.body.appendChild(el);
  }
  function progressPanel(d) {
    const latest=d.latest;
    const note=latest?`Latest command: ${escapeHtml(latest.status)} · ${escapeHtml(latest.source)} · ${fmtDate(latest.createdAt)}`:'No feeding commands recorded yet.';
    
const rows = (d.hogs || []).map(h => {
  const actual = Number(h.actualGrams) || 0;
  const target = Number(h.targetGrams) || 0;
  const percent = target > 0
    ? Math.min(100, Math.max(0, (actual / target) * 100))
    : 0;

  return `<div class="hog-progress-item">
    <div class="hog-progress-top">
      <strong>Hog ${h.hog}</strong>
      ${statusBadge(h.status)}
      <strong>${percent.toFixed(1)}%</strong>
    </div>

    <div class="hog-progress-track">
      <div class="hog-progress-fill" style="width:${percent}%"></div>
    </div>

    <p><strong>Current Weight: ${(actual / 1000).toFixed(3)} kg</strong></p>
    <p>Target Weight: ${(target / 1000).toFixed(3)} kg</p>

    <small>
      ${h.updatedAt
        ? `Last update: ${fmtDate(h.updatedAt)}`
        : 'Awaiting device measurement'}
    </small>
  </div>`;
}).join('');

    const history=d.history.filter(c=>c.source==='schedule');
    return `<section class="panel mt-20"><div class="panel-heading"><div><h2>Live Feeding Progress</h2></div>${statusBadge(d.schedulerEnabled?'Scheduler enabled':'Scheduler disabled')}</div><p class="form-note">${note} · Time zone: ${escapeHtml(d.timeZone)}</p><div class="hog-progress-grid">${rows}</div><h3 class="mt-20">Scheduled Feeding Execution History</h3><div id="execution-cleanup-controls"></div><div class="table-scroll" id="execution-history-table"><table><thead><tr><th>Queued At</th><th>Hog</th><th>Target</th><th>Result</th><th>Device Note</th></tr></thead><tbody>${history.length?history.map(c=>`<tr><td>${fmtDate(c.createdAt)}</td><td>${escapeHtml((c.assignments||[]).filter(x=>x.enabled).map(x=>x.hog).join(', ')||'—')}</td><td>${escapeHtml((c.assignments||[]).filter(x=>x.enabled).map(x=>x.targetGrams+' g').join(', ')||'—')}</td><td>${statusBadge(c.status)}</td><td>${escapeHtml(c.status==='failed' ? (c.deviceNote || 'Failed').replace(/discharge_unverified/g,'Failed') : (c.deviceNote || '—'))}</td></tr>`).join(''):'<tr><td colspan="5">No scheduled execution yet. Saved schedules are recurring plans, not execution records.</td></tr>'}</tbody></table></div></section>`;
  }
  async function refreshFeedingProgress() {
    if(document.hidden || document.querySelector('dialog[open], .permission-overlay') || page!=='schedules' || liveRefreshInFlight || historyCleanupBusy || document.querySelector('#execution-history-table .history-cleanup-check:checked'))return;
    liveRefreshInFlight=true;
    const revision=historyRevision, version=routeVersion;
    try {
      const d=await api('/api/feeding-live?history=all',{cache:'no-store'});
      if(revision!==historyRevision || version!==routeVersion || page!=='schedules' || historyCleanupBusy)return;
      const panel=document.getElementById('live-feeding-panel');
      if(panel && !panel.querySelector('.history-pagination:focus-within') && !document.querySelector('dialog[open], .permission-overlay') && !historyCleanupBusy && !panel.querySelector('.history-cleanup-check:checked')){
        panel.innerHTML=progressPanel(d);
        const rows=d.history.filter(c=>c.source==='schedule').map(c=>({...c,storageKey:c.canDelete?c.id:null}));
        mountHistoryCleanup(panel.querySelector('#execution-cleanup-controls'),panel.querySelectorAll('#execution-history-table tbody tr'),rows,'executions','resolved scheduled executions');
        evidenceButton(panel.querySelector('#execution-cleanup-controls'),'Scheduled Feeding Execution History',['Queued at','Hog','Target (g)','Result','Device note'],rows.map(c=>[fmtDate(c.createdAt),(c.assignments||[]).filter(x=>x.enabled).map(x=>x.hog).join(', '),(c.assignments||[]).filter(x=>x.enabled).map(x=>x.targetGrams).join(', '),c.status,c.deviceNote]),'Recorded execution outcomes include successful and unsuccessful attempts.');
        paginateTable(panel.querySelector('#execution-history-table table'),10,'executions');
      }
      if(d.latest && ['completed','failed','expired'].includes(d.latest.status)){const list=await api('/api/schedules',{cache:'no-store'});if(page==='schedules'&&version===routeVersion){const ids=new Set((list.schedules||[]).map(x=>String(x.id)));for(const checkbox of body.querySelectorAll('.schedule-row-check'))if(!ids.has(checkbox.value))checkbox.closest('tr')?.remove();const all=body.querySelector('#select-all-schedules');if(all){all.checked=false;all.disabled=!body.querySelector('.schedule-row-check');all.dispatchEvent(new Event('change'));}}}
      await refreshArchivedSchedules(version);
      // Establish a baseline on first load: historical failures must not trigger a new alert.
      // Notify only when a command ID/status changes while this page is being observed.
      const observed=d.active || d.latest;
      const key=observed ? `${observed.id}:${observed.status}` : '';
      if(!liveNotificationInitialized) {
        lastLiveNotification=key;
        liveNotificationInitialized=true;
      } else if(key && key!==lastLiveNotification) {
        lastLiveNotification=key;
        if(observed.status==='claimed') {
          message('Feeding command claimed by ESP32. Waiting for measured dispensing progress.','info');
          feedingToast('Feeding command received. Monitoring Hog 1–3.');
        } else if(observed.status==='completed') {
          message('Feeding completed. Check measured grams and feeding records.','success');
          feedingToast('Feeding completed.');
        } else if(observed.status==='failed') {
          const detail=observed.deviceNote || 'No device failure detail recorded.';
          message('Feeding failed: '+detail,'error');
          feedingToast('Feeding failed: '+detail);
        }
      }
    }catch(e){/* Keep last confirmed progress on transient errors. */}
    finally {liveRefreshInFlight=false;}
  }
  setInterval(refreshFeedingProgress,3000);
  function showArchiveCleanupDialog(count){
    document.getElementById('schedule-delete-dialog')?.remove();
    const overlay=document.createElement('div');overlay.id='schedule-delete-dialog';overlay.className='permission-overlay schedule-delete-overlay';
    overlay.innerHTML=`<section class="permission-dialog schedule-delete-dialog" role="alertdialog" aria-modal="true"><div class="permission-icon schedule-delete-icon">!</div><h2>Delete all historical schedules?</h2><p>Remove eligible historical schedules across all accounts and pages from Firebase (${count} currently displayed in total). Active and unresolved schedules, feeding records and execution history are retained. This cannot be undone.</p><div class="permission-actions schedule-delete-actions"><button class="btn btn-light" id="archive-cancel">Cancel</button><button class="btn btn-danger" id="archive-confirm">Delete All</button></div></section>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#archive-cancel').onclick=()=>overlay.remove();
    overlay.querySelector('#archive-confirm').onclick=async()=>{
      overlay.querySelector('#archive-confirm').disabled=true;overlay.querySelector('#archive-cancel').disabled=true;
      try{const result=await api('/api/schedules/history',{method:'DELETE',body:JSON.stringify({confirm:'DELETE'})});
        const host=document.getElementById('archived-schedules');if(host)delete host.dataset.signature;
        await renderSchedules();
        showScheduleDeleteResult(overlay,!result.skipped,`${result.deleted} historical schedules deleted`,`${result.skipped} protected or changed schedules retained.`);
      }catch(e){showScheduleDeleteResult(overlay,false,'Cleanup failed',e.message);}
    };
  }
  function showScheduleDeleteDialog(scheduleId, row, archived=false) {
    document.getElementById('schedule-delete-dialog')?.remove();
    const pen = row?.children?.[1]?.textContent?.trim() || 'this feeding schedule';
    const time = row?.children?.[0]?.textContent?.trim() || '';
    const overlay = document.createElement('div');
    overlay.id = 'schedule-delete-dialog';
    overlay.className = 'permission-overlay schedule-delete-overlay';
    overlay.innerHTML = `<section class="permission-dialog schedule-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="schedule-delete-title" aria-describedby="schedule-delete-description"><div class="permission-icon schedule-delete-icon">!</div><h2 id="schedule-delete-title">${archived?'Delete historical schedule?':'Delete feeding schedule?'}</h2><p id="schedule-delete-description">${archived?'This permanently removes the historical schedule from Firebase. Feeding records and execution history are retained. This cannot be undone.':`Are you sure you want to delete the schedule for <strong>${escapeHtml(pen)}</strong>${time ? ` at <strong>${escapeHtml(time)}</strong>` : ''}? This action cannot be undone. Any feeding command already reserved or stored on the ESP32 may still execute once; deletion does not cancel it.`}</p><div class="permission-actions schedule-delete-actions"><button type="button" class="btn btn-light" id="cancel-schedule-delete">Cancel</button><button type="button" class="btn btn-danger" id="confirm-schedule-delete">Delete Schedule</button></div></section>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.querySelector('#cancel-schedule-delete').onclick = close;
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    const onKey = e => { if (e.key === 'Escape' && document.getElementById('schedule-delete-dialog')) { document.removeEventListener('keydown', onKey); close(); } };
    document.addEventListener('keydown', onKey);
    overlay.querySelector('#confirm-schedule-delete').onclick = async () => {
      const cancelButton = overlay.querySelector('#cancel-schedule-delete');
      const deleteButton = overlay.querySelector('#confirm-schedule-delete');
      cancelButton.disabled = true;
      deleteButton.disabled = true;
      overlay.querySelector('.schedule-delete-dialog').innerHTML = `<div class="schedule-progress-wrap"><svg class="schedule-progress-ring" viewBox="0 0 100 100" role="img" aria-label="Deleting schedule progress"><circle class="schedule-progress-track" cx="50" cy="50" r="42"></circle><circle class="schedule-progress-value" cx="50" cy="50" r="42" id="schedule-progress-circle"></circle><text x="50" y="54" id="schedule-progress-number" text-anchor="middle">0%</text></svg></div><h2 id="schedule-delete-progress-title">Deleting schedule…</h2><p id="schedule-delete-progress-description">Please wait while the schedule is removed and the shared activity log is updated.</p>`;
      const progressCircle = overlay.querySelector('#schedule-progress-circle');
      const progressNumber = overlay.querySelector('#schedule-progress-number');
      const circumference = 2 * Math.PI * 42;
      progressCircle.style.strokeDasharray = String(circumference);
      progressCircle.style.strokeDashoffset = String(circumference);
      let animationFrame;
      const startedAt = performance.now();
      const animateProgress = now => {
        const pct = Math.min(100, Math.round(((now - startedAt) / 480) * 100));
        progressNumber.textContent = `${pct}%`;
        progressCircle.style.strokeDashoffset = String(circumference * (1 - pct / 100));
        if (pct < 100) animationFrame = requestAnimationFrame(animateProgress);
      };
      animationFrame = requestAnimationFrame(animateProgress);
      try {
        await Promise.all([
          api(`/api/schedules/${encodeURIComponent(scheduleId)}`, { method: 'DELETE' }),
          new Promise(resolve => setTimeout(resolve, 500))
        ]);
        cancelAnimationFrame(animationFrame);
        progressNumber.textContent = '100%';
        progressCircle.style.strokeDashoffset = '0';
        await renderSchedules();
        showScheduleDeleteResult(overlay, true, 'Schedule deleted successfully', 'The schedule was removed from Firebase. Any previously reserved feeding command may still execute once. The action has been recorded in shared activity.');
      } catch (err) {
        cancelAnimationFrame(animationFrame);
        showScheduleDeleteResult(overlay, false, 'Could not delete schedule', err.message || 'Please try again.');
      }
    };
    overlay.querySelector('#cancel-schedule-delete').focus();
  }

  function showBulkScheduleDeleteDialog(ids, totalCount) {
    if (!ids.length) return;
    document.getElementById('schedule-delete-dialog')?.remove();
    const overlay=document.createElement('div');
    overlay.id='schedule-delete-dialog';
    overlay.className='permission-overlay schedule-delete-overlay';
    const all=ids.length===totalCount;
    overlay.innerHTML=`<section class="permission-dialog schedule-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="schedule-delete-title"><div class="permission-icon schedule-delete-icon">!</div><h2 id="schedule-delete-title">${all?'Delete all schedules?':'Delete selected schedules?'}</h2><p>This will permanently delete <strong>${ids.length}</strong> ${ids.length===1?'schedule':'schedules'} from Firebase. This cannot be undone. Existing feeding history is not deleted. Any feeding command already reserved or stored on the ESP32 may still execute once; deletion does not cancel it.</p><div class="permission-actions schedule-delete-actions"><button type="button" class="btn btn-light" id="cancel-schedule-delete">Cancel</button><button type="button" class="btn btn-danger" id="confirm-schedule-delete">Delete ${ids.length}</button></div></section>`;
    document.body.appendChild(overlay);
    let busy=false;
    const close=()=>{if(!busy)overlay.remove();};
    overlay.querySelector('#cancel-schedule-delete').onclick=close;
    overlay.addEventListener('click',e=>{if(e.target===overlay)close();});
    const keyHandler=e=>{if(e.key==='Escape'&&document.getElementById('schedule-delete-dialog'))close();};
    document.addEventListener('keydown',keyHandler);
    const observer=new MutationObserver(()=>{if(!document.body.contains(overlay)){document.removeEventListener('keydown',keyHandler);observer.disconnect();}});
    observer.observe(document.body,{childList:true});
    overlay.querySelector('#confirm-schedule-delete').onclick=async()=>{
      busy=true;
      const dialog=overlay.querySelector('.schedule-delete-dialog');
      dialog.setAttribute('aria-busy','true');
      dialog.innerHTML=`<div class="schedule-progress-wrap"><svg class="schedule-progress-ring" viewBox="0 0 100 100" role="img" aria-label="Schedule deletion progress"><circle class="schedule-progress-track" cx="50" cy="50" r="42"></circle><circle class="schedule-progress-value" cx="50" cy="50" r="42" id="schedule-progress-circle"></circle><text x="50" y="54" id="schedule-progress-number" text-anchor="middle">0%</text></svg></div><h2>Deleting schedules…</h2><p id="bulk-delete-detail" aria-live="polite">0 of ${ids.length} deleted</p>`;
      const ring=dialog.querySelector('#schedule-progress-circle'),num=dialog.querySelector('#schedule-progress-number'),detail=dialog.querySelector('#bulk-delete-detail');
      const circumference=2*Math.PI*42;
      ring.style.strokeDasharray=String(circumference);
      const progress=n=>{const percent=Math.round(n/ids.length*100);num.textContent=`${percent}%`;ring.style.strokeDashoffset=String(circumference*(1-percent/100));detail.textContent=`${n} of ${ids.length} deleted`;};
      progress(0);
      let deleted=0,failed=0;
      for(const id of ids){
        try{await api(`/api/schedules/${encodeURIComponent(id)}`,{method:'DELETE'});deleted++;}
        catch(e){failed++;}
        progress(deleted+failed);
      }
      // Percentage represents processed requests, not fabricated server progress.
      try{await renderSchedules();}catch(e){}
      dialog.removeAttribute('aria-busy');
      showScheduleDeleteResult(overlay,failed===0,failed?'Some schedules could not be deleted':'Schedules deleted successfully',`${deleted} deleted${failed?`, ${failed} failed. Please refresh and retry failed schedules.`:'. Changes are recorded in shared activity.'}`);
    };
    overlay.querySelector('#cancel-schedule-delete').focus();
  }

  function showScheduleDeleteResult(overlay, success, title, detail) {
    const dialog = overlay.querySelector('.schedule-delete-dialog');
    dialog.setAttribute('role', success ? 'dialog' : 'alertdialog');
    dialog.removeAttribute('aria-describedby');
    dialog.innerHTML = `<div class="permission-icon ${success ? 'schedule-delete-success-icon' : 'schedule-delete-icon'}">${success ? '✓' : '!'}</div><h2 id="schedule-delete-result-title">${escapeHtml(title)}</h2><p>${escapeHtml(detail||'')}</p><div class="permission-actions schedule-delete-actions"><button type="button" class="btn ${success ? 'btn-primary' : 'btn-light'}" id="close-schedule-delete-result">${success ? 'Done' : 'Close'}</button></div>`;
    overlay.querySelector('#close-schedule-delete-result').onclick = () => overlay.remove();
    overlay.querySelector('#close-schedule-delete-result').focus();
  }

  async function renderDevice() {
    const version = routeVersion;
    const d=await api('/api/summary');
    if (version !== routeVersion) return;
    checkAutoRefresh(version);
    const raw=d.feedStock.raw; const stockFields=raw&&typeof raw==='object'?Object.entries(raw):raw===null?[]:[['Reading',raw]];
    body.innerHTML=`<div class="metric-grid device-metric-grid">${metric('Feeder status',statusBadge(d.device.online?'Online':'Offline'),d.device.lastSeen?`Last seen ${fmtDate(d.device.lastSeen)}`:'Last-seen time not supplied','⌁')}${metric('Last successful sync',d.device.lastSyncAt?fmtDate(d.device.lastSyncAt):'Not reported','Latest confirmed communication with Firebase','↻')}</div><div class="content-grid"><section class="panel"><div class="panel-heading"><div><h2>Feeder Connection</h2></div>${statusBadge(d.device.online?'Online':'Offline')}</div><div class="detail-list spacious"><div><span>Device identifier</span><strong>${escapeHtml(val(d.device,['deviceId','id','name'])||'Not provided')}</strong></div><div><span>Last Seen</span><strong>${fmtDate(d.device.lastSeen)}</strong></div><div><span>Signal strength (RSSI)</span><strong>${val(d.device,['rssi','RSSI'])===null?'Not provided':`${escapeHtml(val(d.device,['rssi','RSSI']))} dBm`}</strong></div><div><span>Firmware version</span><strong>${escapeHtml(val(d.device,['firmwareVersion','firmware'])||'Not provided')}</strong></div><div><span>Backup battery</span><strong>${val(d.device,['batteryVoltage'])===null?'Not reported':`${escapeHtml(Number(d.device.batteryVoltage).toFixed(2))} V`}</strong></div><div><span>Backup power active</span><strong>${d.device.backupPowerActive===true?'Yes':d.device.backupPowerActive===false?'No':'Not reported'}</strong></div><div><span>Pending offline events</span><strong>${val(d.device,['pendingEvents'])===null?'Not reported':escapeHtml(d.device.pendingEvents)}</strong></div><div><span>Last successful sync</span><strong>${fmtDate(d.device.lastSyncAt)}</strong></div></div></section><section class="panel"><div class="panel-heading"><div><h2>Feed-stock Readings</h2></div></div>${stockFields.length?`<div class="detail-list">${stockFields.map(([k,v])=>`<div><span>${escapeHtml(k)}</span><strong>${escapeHtml(typeof v==='object'?JSON.stringify(v):v)}</strong></div>`).join('')}</div>`:emptyState('Feed-stock measurement unavailable','No feed-stock sensor data has been received. This is not an indication that the hopper is empty.')}</section></div>`;
  }
  function paginateTableLikeEvents(list, pageSize=5) {
    if (!list) return;
    const rows = [...list.children];
    if (rows.length <= pageSize) return;
    let page = 1;
    const total = Math.ceil(rows.length/pageSize);
    const nav = document.createElement('nav');
    nav.className = 'history-pagination';
    nav.setAttribute('aria-label','Alert history pages');
    list.after(nav);
    function draw() {
      rows.forEach((r,i)=>{r.hidden = i < (page-1)*pageSize || i >= page*pageSize;});
      nav.replaceChildren();
      const info=document.createElement('span');info.className='history-page-summary';
      info.textContent=`Showing ${(page-1)*pageSize+1}–${Math.min(page*pageSize,rows.length)} of ${rows.length}`;
      nav.append(info);
      const controls=document.createElement('div');controls.className='history-page-buttons';
      function button(label,next,disabled=false,active=false) {
        const b=document.createElement('button');b.type='button';b.className='history-page-button'+(active?' active':'');
        b.textContent=label;b.disabled=disabled;if(active)b.setAttribute('aria-current','page');
        b.onclick=()=>{page=next;draw();};controls.append(b);
      }
      button('‹',Math.max(1,page-1),page===1);
      const start=Math.max(1,Math.min(page-2,total-4));
      for(let i=start;i<=Math.min(total,start+4);i++)button(String(i),i,false,i===page);
      button('›',Math.min(total,page+1),page===total);
      nav.append(controls);
    }
    draw();
  }
  async function renderAlerts() {
    const version = routeVersion;
    const d=await api('/api/alerts');
    if (version !== routeVersion) return;
    checkAutoRefresh(version);
    const markup=`<div class="content-grid"><section class="panel"><div class="panel-heading"><div><h2>Send a Farm Announcement</h2></div></div><form id="notification-form" class="form-stack"><label>Type<select id="notification-type"><option value="info">Information</option><option value="success">Success</option><option value="warning">Warning</option><option value="danger">Alert</option><option value="unknown">Unknown</option></select></label><label>Title<input id="notification-title" maxlength="120" required placeholder="Enter title"></label><label>Message<textarea id="notification-message" rows="4" maxlength="1000" required placeholder="Enter message"></textarea></label><button class="btn btn-primary btn-wide">Send Announcement →</button></form></section><section class="panel" id="announcement-events"><div class="panel-heading"><div><h2>Rule-Based Events & Notifications</h2></div></div>${d.alerts.length?`<div class="event-list">${d.alerts.map(a=>`<div class="event-row"><span class="event-dot ${escapeHtml(a.type||'info')}"></span><div><strong>${escapeHtml(val(a,['title','rule','type','name'])||a.source||'Event')}</strong><p>${escapeHtml(val(a,['message','description','details'])||'No details stored.')}</p><small>${escapeHtml(a.source||'system')} · ${fmtDate(val(a,['timestamp','createdAt','time']))}</small></div>${statusBadge(val(a,['status'])||'Recorded')}</div>`).join('')}</div>`:emptyState('No alerts recorded','Low-feed, connectivity, or feeding anomaly events will appear after the system records them.')}</section></div>`;
    const existing = body.querySelector('#announcement-events');
    if (existing) { const temp = document.createElement('template'); temp.innerHTML = markup; existing.replaceWith(temp.content.querySelector('#announcement-events')); } else { body.innerHTML = markup; }
    mountHistoryCleanup(body.querySelector('#announcement-events'),body.querySelectorAll('#announcement-events .event-row'),d.alerts,'alerts','alerts and notifications');
    evidenceButton(body.querySelector('#announcement-events .panel-heading'),'Alerts and Notifications',['Time','Title','Message','Type'],d.alerts.map(a=>[fmtDate(val(a,['timestamp','createdAt','time'])),val(a,['title','rule','name']),val(a,['message','description','details']),a.type]),'Stored notifications do not independently confirm Android push delivery.');
    paginateTableLikeEvents(body.querySelector('.event-list'), 5);
    const form = document.getElementById('notification-form');
    if (!form.onsubmit) form.onsubmit=async e=>{e.preventDefault(); const button=form.querySelector('button'); if(button.disabled)return; button.disabled=true; const fields=[...form.querySelectorAll('input,select,textarea')]; fields.forEach(f=>f.disabled=true); try{const result=await api('/api/notifications',{method:'POST',body:JSON.stringify({type:fields[0].value,title:fields[1].value,message:fields[2].value})}); if(!form.isConnected)return; form.reset(); const push=result.push; if(push?.accepted>0) message(`Announcement saved. FCM accepted ${push.accepted} device(s); ${push.failed||0} failed.`,'success'); else if(push?.background) message('Announcement saved. Local notification service handles push delivery.','success'); else message('Announcement saved, but push delivery was not confirmed. Check Vercel logs and registered Android devices.','info'); await renderAlerts();}catch(err){if(form.isConnected)message(err.message,'error');}finally{button.disabled=false;fields.forEach(f=>f.disabled=false);}};
  }
  async function renderReports() {
    const version = routeVersion;
    const d=await api('/api/feeding-records');
    if (version !== routeVersion) return;
    checkAutoRefresh(version);
    body.innerHTML=`<section class="panel"><div class="panel-heading"><div><h2>Feeding Activity Report</h2></div><button class="btn btn-primary" id="export-all">Export PDF ↓</button></div><div class="metric-grid compact">${metric('Total records',d.records.length,'Currently available records','▤')}${metric('Latest record',d.records.length?fmtDate(val(d.records[0],['timestamp','createdAt','date','time'])):'No data','Most recent timestamp available','◷')}</div><div class="table-scroll"><table><thead><tr><th>Recorded At</th><th>Tray / Destination</th><th>Feed Dispensed</th><th>Target</th><th>Status</th></tr></thead><tbody>${recordRows(d.records)}</tbody></table></div></section><section class="panel mt-20"><div class="panel-heading"><div><h2>Report Notes</h2></div></div><p class="muted">Reports use recorded feed-dispensing events. They do not represent individual hog consumption unless individual intake is separately measured. Use Export PDF to generate a formal printable report with the farm logo and recorded dispensing measurements.</p></section>`;
    document.getElementById('export-all').onclick=()=>exportPdfReport('Feeding Activity Report',d.records);
  }

  async function renderDeviceSettings() {
    const version = routeVersion;
    if (!mayAccess('device-settings')) { body.innerHTML = `<section class="panel">${emptyState('Admin access required','Only users with the Admin role can configure the IoT device. Return to the dashboard or contact your system administrator if you need access.')}</section>`; showAdminOnlyDialog(true); return; }
    const [health, data] = await Promise.all([
      fetch('/api/health').then(r=>r.json()),
      api('/api/device-config')
    ]);
    if (version !== routeVersion) return;
    checkAutoRefresh(version);
    const status = data.deviceStatus || {};
    if(!document.getElementById("system-diag-css")){const link=document.createElement("link");link.id="system-diag-css";link.rel="stylesheet";link.href="/css/system-diagnostics.css?v=5";document.head.appendChild(link);}
    body.innerHTML = `
      <section class="panel mt-20 admin-controller-modern"><div class="panel-heading"><div><h2>Controller Details</h2></div></div><div class="detail-list">${[['Device Identifier',val(status,['deviceId','id','name'])],['Signal Strength (RSSI)',val(status,['rssi','RSSI'])],['Firmware Version',val(status,['firmwareVersion','firmware'])],['Last Successful Sync',fmtDate(status.lastSyncAt)]].map(([k,v])=>`<div style="align-items:flex-start;text-align:left;min-width:0"><span style="text-align:left">${k}</span><strong style="text-align:left;align-self:flex-start;max-width:100%;overflow-wrap:anywhere;font-weight:700">${escapeHtml(v??'Not reported')}</strong></div>`).join('')}</div></section>
      <div class="content-grid">
        <section class="panel panel-wide" id="admin-shared-activity-slot">Loading shared activity…</section>
        <section class="panel admin-diagnostics-modern"><div class="panel-heading"><div><h2>System Testing</h2></div></div>
          <div style="margin-bottom:16px"><button type="button" class="btn btn-primary btn-wide" id="run-network-test">Network Performance Test</button><p class="admin-tool-description">Measures website-to-server response latency and displays the ESP32 Wi-Fi signal strength when available.</p></div>
          


          <div class="panel-heading"><div><h2>Data Management</h2></div></div><a class="btn btn-primary btn-wide" href="/settings.html#historical-backup">Backup &amp; Restore</a><p class="admin-tool-description">Downloads historical records and restores missing records without overwriting existing data or changing feeding schedules.</p>
        </section>
      </div>
`;
    mountUserManagement();
    mountAccessRequests(true);
    body.querySelector('#run-network-test').onclick = () => openNetworkTest();
    await mountSharedActivity(version);
  }

  function exportEvidence(title, headers, rows, note='') {
    if(!rows.length){message('No records available to export.','warn');return;}
    const w=window.open('','_blank'); if(!w){message('Allow pop-ups to export the report.','warn');return;}
    const e=v=>escapeHtml(String(v??'—'));
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${e(title)}</title><style>@page{size:A4 portrait;margin:13mm}*{box-sizing:border-box}body{font:12px Arial;color:#172b27;background:#eef4f1;margin:0}main{background:white;max-width:850px;margin:20px auto;padding:28px}header{display:flex;gap:15px;align-items:center;border-bottom:3px solid #13734e;padding-bottom:14px}img{width:58px;height:58px;object-fit:contain}h1{font-size:18px;color:#13734e}h2{font-size:23px}p{line-height:1.6}table{width:100%;border-collapse:collapse;font-size:10px}th,td{padding:8px;border-bottom:1px solid #d4e1dc;text-align:left;overflow-wrap:anywhere}th{background:#14553e;color:white}tr{break-inside:avoid}thead{display:table-header-group}tr:nth-child(even){background:#f1f7f4}button{background:#13734e;color:white;border:0;padding:12px 18px;border-radius:8px;cursor:pointer}footer{margin-top:20px;border-top:1px solid #ddd;padding-top:10px}@media print{button{display:none}main{margin:0;padding:0}body{background:white}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}</style></head><body><main><button onclick="window.print()">Print / Save as PDF</button><header><img src="${location.origin}/images/enriquez-automated-feeder-logo.png"><div><h1>ENRIQUEZ PIGGERY FARM</h1>IoT-Based Automated Feeding &amp; Monitoring</div></header><h2>${e(title)}</h2><p>Generated: ${e(fmtDate(Date.now()))} · Records: ${rows.length}</p><p>${e(note)}</p><table><thead><tr>${headers.map(h=>`<th>${e(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${e(v)}</td>`).join('')}</tr>`).join('')}</tbody></table><footer>Chapter 4 · System evaluation evidence | Enriquez Piggery Farm</footer></main></body></html>`);w.document.close();
  }
  function evidenceButton(host,title,headers,rows,note){if(!host)return;const b=document.createElement('button');b.type='button';b.className='btn btn-primary';b.textContent='Export PDF ↓';b.style.margin='8px 0';b.disabled=!rows.length;b.onclick=()=>exportEvidence(title,headers,rows,note);host.append(b);}
  function openNetworkTest() {
    if (!mayAccess('device-settings') || document.querySelector('.system-diag-dialog')) return;
    if (!document.getElementById('system-diag-css')) {
      const link=document.createElement('link'); link.id='system-diag-css'; link.rel='stylesheet'; link.href='/css/system-diagnostics.css?v=5'; document.head.appendChild(link);
    }
    const dialog=document.createElement('dialog'); dialog.className='system-diag-dialog network-test-dialog';
    dialog.setAttribute('aria-labelledby','network-test-title');
    dialog.innerHTML=`<header class="sd-header"><button type="button" class="sd-x" aria-label="Close">×</button><img src="/images/enriquez-automated-feeder-logo.png" alt="Enriquez logo"><div class="sd-brand">ENRIQUEZ AUTOMATED FEEDER</div><h2 id="network-test-title">Network Performance</h2></header><div class="sd-body"><label>Number of trials <select class="nt-count"><option>10</option><option selected>30</option></select></label><p class="sd-note">Evaluation criterion: at least 90% of trials must complete within 2,000 ms. Each trial has a 10-second timeout.</p><progress class="nt-progress" max="30" value="0"></progress><p class="nt-status" role="status">Ready to test.</p><div class="nt-metrics"></div><div class="nt-table"></div></div><footer class="sd-footer"><button type="button" class="btn btn-light sd-close">Close</button><button type="button" class="btn btn-light nt-export" disabled>Export CSV</button><button type="button" class="btn btn-primary nt-run">Run Network Test</button></footer>`;
    document.body.appendChild(dialog);
    const q=s=>dialog.querySelector(s), run=q('.nt-run'), count=q('.nt-count'), status=q('.nt-status'), progress=q('.nt-progress'), exportBtn=q('.nt-export');
    let controller=null, closed=false, rows=[], started='', planned=0, signal='Not measured';
    const pdf=document.createElement('button');pdf.className='btn btn-primary';pdf.textContent='Export PDF';pdf.disabled=true;q('.sd-footer').append(pdf);pdf.onclick=()=>exportEvidence('Network Performance Test',['Trial','Latency (ms)','Result'],rows.map(r=>[r.trial,r.ms.toFixed(1),r.result]),status.textContent+' | RSSI: '+signal+' | Started: '+started+' | Proposed criteria: 90% within 2,000 ms; RSSI ≥ -70 dBm.');
    const close=()=>dialog.close(); q('.sd-x').onclick=close; q('.sd-close').onclick=close;
    dialog.addEventListener('close',()=>{closed=true;controller?.abort();dialog.remove();body.querySelector('#run-network-test')?.focus();},{once:true});
    function render() {
      const good=rows.filter(r=>r.ok), times=good.map(r=>r.ms), pass=good.filter(r=>r.ms<=2000).length;
      const fmt=n=>Number.isFinite(n)?n.toFixed(1)+' ms':'—';
      const latest=rows.at(-1);
      const metrics=[['Latest',latest?(latest.ok?fmt(latest.ms):'Failed'):'—'],['Average',fmt(times.length?times.reduce((a,b)=>a+b,0)/times.length:NaN)],['Minimum',fmt(times.length?Math.min(...times):NaN)],['Maximum',fmt(times.length?Math.max(...times):NaN)],['Successful',`${good.length}/${rows.length}`],['Within limit',`${pass}/${planned}`]];
      q('.nt-metrics').innerHTML=metrics.map(([k,v])=>`<div><small>${k}</small><strong>${v}</strong></div>`).join('');
      q('.nt-table').innerHTML='<table><thead><tr><th>Trial</th><th>Elapsed (ms)</th><th>Result</th></tr></thead><tbody>'+rows.map(r=>`<tr><td>${r.trial}</td><td>${r.ms.toFixed(1)}</td><td>${escapeHtml(r.result)}</td></tr>`).join('')+'</tbody></table>';
      return pass;
    }
    run.onclick=async()=>{
      if(run.disabled)return; run.disabled=count.disabled=true; exportBtn.disabled=pdf.disabled=true; rows=[]; planned=Number(count.value)===10?10:30; started=new Date().toISOString(); progress.max=planned; progress.value=0; render();
      try {
        signal='Unavailable';try{const d=await api('/api/device-config',{cache:'no-store',signal:AbortSignal.timeout(5000)});const v=d.deviceStatus?.rssi;if(d.deviceStatus?.online===true&&v!=null&&Number.isFinite(Number(v)))signal=v+' dBm — '+(Number(v)>=-70?'Pass':'Fail');}catch(_){}
        for(let i=1;i<=planned&&!closed;i++) {
          status.textContent=`Testing ${i} of ${planned}…`; controller=new AbortController(); const nonce=Date.now()+'-'+i+'-'+Math.random().toString(36).slice(2); const start=performance.now(); const timer=setTimeout(()=>controller.abort(),10000); let ok=false,result='Request failed', stop=false;
          try {
            const response=await fetch('/api/admin/network-latency?nonce='+encodeURIComponent(nonce),{credentials:'same-origin',cache:'no-store',signal:controller.signal,redirect:'error'});
            if(!response.ok){result='HTTP '+response.status; stop=[401,403,404].includes(response.status);}
            else {const data=await response.json(); ok=data.ok===true&&data.probe==='admin-network-latency'&&data.nonce===nonce; result=ok?'Success':'Invalid response';}
          } catch(e){result=e.name==='AbortError'?'Timeout':'Connection failed';} finally{clearTimeout(timer);}
          if(closed)return;
          const ms=performance.now()-start; if(ok)result=ms<=2000?'Pass':'Slow'; rows.push({trial:i,ms,ok,result}); progress.value=i; render();
          if(stop){status.textContent='Test incomplete: '+result+'. Check session, access or deployment.';return;}
          if(i<planned)await new Promise(resolve=>setTimeout(resolve,300));
        }
        if(!closed){const pass=render();status.textContent=`${pass/planned>=0.9?'PASS':'FAIL'} — ${pass}/${planned} trials within 2,000 ms (${(100*pass/planned).toFixed(1)}%). RSSI: ${signal}.`;}
      } finally {if(!closed){run.disabled=count.disabled=false;exportBtn.disabled=pdf.disabled=!rows.length;}}
    };
    exportBtn.onclick=()=>{
      const csv=['Test started (UTC),'+started,'Planned trials,'+planned,'Completed trials,'+rows.length,'Trial,Elapsed ms,HTTP success,Result',...rows.map(r=>[r.trial,r.ms.toFixed(1),r.ok,r.result].join(','))].join('\r\n');
      const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='network-test-'+started.replace(/[:.]/g,'-')+'.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    dialog.showModal();
  }

  function adminActionDialog({title,detail,action,pending,run,branded=false}) {
    return new Promise(resolve=>{
      const dialog=document.createElement('dialog'); dialog.className='admin-action-dialog';
      dialog.setAttribute('aria-labelledby','admin-action-title');
      dialog.innerHTML=`<div class="admin-action-icon" aria-hidden="true">↗</div><h2 id="admin-action-title"></h2><p class="admin-action-detail"></p><progress max="100" value="0" aria-label="Request progress"></progress><p class="admin-action-status" role="status" aria-live="polite"></p><div class="admin-action-buttons"><button type="button" class="btn btn-light">Cancel</button><button type="button" class="btn btn-primary"></button></div>`;
      const heading=dialog.querySelector('h2'), description=dialog.querySelector('.admin-action-detail'), status=dialog.querySelector('.admin-action-status'), progress=dialog.querySelector('progress'), [cancel,confirmButton]=dialog.querySelectorAll('button');
      if(branded){const icon=dialog.querySelector('.admin-action-icon');icon.style.cssText='background:transparent;width:auto;height:auto;margin:0 auto 12px;display:flex;flex-direction:column;align-items:center;gap:8px';const logo=document.createElement('img');logo.src='/images/enriquez-automated-feeder-logo.png';logo.alt='Enriquez Automated Feeder';logo.style.cssText='width:54px;height:54px;object-fit:contain';const brand=document.createElement('span');brand.textContent='ENRIQUEZ AUTOMATED FEEDER';brand.style.cssText='font-size:10px;font-weight:700;letter-spacing:1px;color:inherit';icon.removeAttribute('aria-hidden');icon.replaceChildren(logo,brand);}
      heading.textContent=title; description.textContent=detail; confirmButton.textContent=action; status.textContent='Review before confirming.';
      let busy=false, success=false;
      dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
      dialog.addEventListener('close',()=>{dialog.remove();resolve(success);},{once:true});
      cancel.onclick=()=>dialog.close();
      confirmButton.onclick=async()=>{
        if(busy)return; busy=true; cancel.disabled=confirmButton.disabled=true; progress.removeAttribute('value'); status.textContent=pending;
        try {status.textContent=await run(); success=true; progress.value=100; heading.textContent='Request successful'; dialog.dataset.result='success';}
        catch(err){status.textContent=err.message||'Request failed. Refresh to verify the saved state.';progress.value=0;heading.textContent='Request not confirmed';dialog.dataset.result='error';}
        finally {busy=false;cancel.hidden=true;confirmButton.disabled=false;confirmButton.textContent='Done';confirmButton.onclick=()=>dialog.close();confirmButton.focus();}
      };
      document.body.append(dialog);dialog.showModal();cancel.focus();
    });
  }
  function mountUserManagement() {
    if (role === 'Admin' && page === 'device-settings') {
      const panel = document.createElement('section');
      panel.className = 'panel mt-20';
      panel.innerHTML = `<div class="panel-heading"><div><h2>User Management</h2></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-light" id="admin-protection" type="button" aria-pressed="false">🔒 Admin Protection: Locked</button><button class="btn btn-light" id="users-refresh">Refresh Accounts</button></div></div><div class="account-filters" role="group" aria-label="Filter accounts"><button type="button" class="btn btn-primary" data-account-filter="all" aria-pressed="true">All Accounts</button><button type="button" class="btn btn-light" data-account-filter="website" aria-pressed="false">Website Accounts</button><button type="button" class="btn btn-light" data-account-filter="auth_only" aria-pressed="false">Mobile App Accounts</button></div><p id="users-feedback" role="status" aria-live="polite"></p><div id="users-list" class="form-stack"></div><button class="btn btn-light" id="users-next" hidden>Next Accounts</button>`;
      body.querySelector('.content-grid').after(panel);
      panel.classList.add('user-management-panel');
      const list = panel.querySelector('#users-list'), feedback = panel.querySelector('#users-feedback'), next = panel.querySelector('#users-next'), refresh = panel.querySelector('#users-refresh');
      let token = null, busy = false, unlockToken = '', unlockTimer;
      let accountFilter = 'all';
      const filterButtons = [...panel.querySelectorAll('[data-account-filter]')];
      function applyAccountFilter(){
        const rows = [...list.querySelectorAll('.admin-user-row')];
        for(const item of list.children) item.hidden = accountFilter !== 'all' && item.dataset.accountType !== accountFilter;
        const shown = rows.filter(row=>!row.hidden).length;
        feedback.textContent = 'Showing '+shown+' of '+rows.length+' accounts on this page.' + (!shown && token ? ' More accounts may be available on the next page.' : '');
        for(const button of filterButtons){const active=button.dataset.accountFilter===accountFilter;button.setAttribute('aria-pressed',String(active));button.classList.toggle('btn-primary',active);button.classList.toggle('btn-light',!active);}
      }
      for(const button of filterButtons) button.onclick=()=>{if(busy)return;accountFilter=button.dataset.accountFilter;applyAccountFilter();};
      const lockButton=panel.querySelector('#admin-protection');
      function paintLock(){lockButton.textContent=unlockToken?'🔓 Admin Protection: Unlocked':'🔒 Admin Protection: Locked';lockButton.setAttribute('aria-pressed',String(!!unlockToken));list.querySelectorAll('[data-admin-delete]').forEach(b=>b.disabled=!unlockToken);}
      lockButton.onclick=async()=>{
        if(busy)return;
        if(unlockToken){unlockToken='';clearTimeout(unlockTimer);paintLock();try{await api('/api/admin/deletion-lock',{method:'POST',body:JSON.stringify({unlock:false})});}catch(e){feedback.textContent=e.message;}return;}
        const dialog=document.createElement('dialog');dialog.className='account-password-dialog';
        dialog.innerHTML='<form class="account-password-form"><h3>Unlock Admin Protection</h3><label>Current Password<input type="password" autocomplete="current-password" required></label><p role="status"></p><div class="account-dialog-actions"><button type="button" class="btn btn-light">Cancel</button><button type="submit" class="btn btn-primary">Unlock</button></div></form>';
        document.body.append(dialog);const form=dialog.querySelector('form'), input=form.querySelector('input'), submit=form.querySelector('[type=submit]');
        form.querySelector('[type=button]').onclick=()=>dialog.close();dialog.addEventListener('close',()=>dialog.remove(),{once:true});
        form.onsubmit=async(e)=>{e.preventDefault();submit.disabled=true;try{const result=await api('/api/admin/deletion-lock',{method:'POST',body:JSON.stringify({unlock:true,password:input.value})});if(!dialog.open)return;unlockToken=result.token;paintLock();clearTimeout(unlockTimer);unlockTimer=setTimeout(()=>{unlockToken='';paintLock();},300000);dialog.close();}catch(e){form.querySelector('[role=status]').textContent=e.message;}finally{input.value='';submit.disabled=false;}};dialog.showModal();input.focus();
      };
      async function loadUsers(pageToken) {
        if (busy) return;
        busy = true; refresh.disabled = next.disabled = true; feedback.textContent = 'Loading accounts…';
        try {
          const data = await api('/api/admin/users' + (pageToken ? '?pageToken='+encodeURIComponent(pageToken) : ''));
          list.replaceChildren(); token = data.nextPageToken; next.hidden = !token;
          for (const account of data.users) {
            const row = document.createElement('div'); row.className = 'admin-user-row'; row.dataset.accountType=account.accountType;
            const identity = document.createElement('strong'); identity.textContent = account.email || account.uid;
            const select = document.createElement('select'); select.setAttribute('aria-label','Role for '+identity.textContent);
            for (const value of ['Farm Worker','Farm Owner','Admin']) { const option = new Option(value,value); select.add(option); }
            select.value = account.role;
            const save = document.createElement('button'); save.className='btn btn-primary'; save.textContent='Save role';
            const locked = account.uid === currentUser.uid || account.role === 'Admin' || account.disabled;
            select.disabled = save.disabled = locked; if(locked) save.textContent = account.disabled ? 'Disabled account' : 'Protected Admin';
            save.onclick = async () => {
              if(select.value === account.role) return;
              const chosen = select.value;
              save.disabled = select.disabled = true;
              refresh.disabled = next.disabled = true; busy = true;
              try {
                await adminActionDialog({title:'Change account role', detail:identity.textContent+' · '+account.role+' → '+chosen, action:'Save role', pending:'Saving role to Firebase…', run:async()=>{
                  const result = await api('/api/admin/users/'+encodeURIComponent(account.uid)+'/role',{method:'PUT',body:JSON.stringify({role:chosen})});
                  account.role=chosen; feedback.textContent=result.message; return result.message;
                }});
              } finally {select.value=account.role; save.disabled=select.disabled=account.role==='Admin'; if(account.role==='Admin'){save.textContent='Protected Admin';remove.disabled=true;} busy=false; refresh.disabled=next.disabled=false;}

            };
            let grantsPanel=null; const remove=document.createElement('button'); remove.className='btn btn-danger-outline'; remove.textContent='Delete Account'; if(account.role==='Admin' && account.uid!==currentUser.uid)remove.dataset.adminDelete='true'; remove.disabled=account.uid===currentUser.uid||(account.role==='Admin'&&!unlockToken);
            remove.onclick=async()=>{if(busy)return; busy=true; try {const done=await adminActionDialog({title:'Delete account permanently',detail:identity.textContent+' — remove sign-in access, role, registered notification devices and active schedules. Historical records remain. Check for feeding in progress first.',action:'Delete account',pending:'Removing account…',run:async()=>{const result=await api('/api/admin/users/'+encodeURIComponent(account.uid),{method:'DELETE',headers:unlockToken?{'X-Admin-Deletion-Token':unlockToken}:{}});return result.message;}}); if(done){row.remove();grantsPanel?.remove();applyAccountFilter();}}finally{busy=false;}};
            if(account.accountType==='auth_only'){
              const note=document.createElement('span'); note.className='account-type-note';
              note.textContent='Mobile / Auth-only account';
              note.title='No website role is registered. Website role management is unavailable.';
              row.classList.add('auth-only-account');
              row.append(identity,note,remove);
            }else{row.append(identity,select,save,remove);}
            list.append(row);
            if(account.readOnlyFeatures?.length){const grants=document.createElement('div');grants.className='panel';grants.dataset.accountType=account.accountType;grantsPanel=grants;grants.innerHTML='<strong>Additional read-only permissions</strong>';for(const feature of account.readOnlyFeatures.filter(f=>['anomaly','records'].includes(f))){const line=document.createElement('div');line.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px';const label=document.createElement('span');label.textContent=(account.email||account.uid)+' · '+pages[feature][0];const revoke=document.createElement('button');revoke.className='btn btn-danger-outline';revoke.textContent='Revoke access';revoke.onclick=async()=>{revoke.disabled=true;try{const done=await adminActionDialog({title:'Revoke read-only access',detail:label.textContent,action:'Revoke access',pending:'Saving…',branded:true,run:async()=>{const r=await api('/api/admin/access-requests/revoke',{method:'POST',body:JSON.stringify({uid:account.uid,feature})});return r.message;}});if(done)line.remove();}finally{revoke.disabled=false;}};line.append(label,revoke);grants.append(line);}list.append(grants);}
          }
          applyAccountFilter();
        } catch(err) { feedback.textContent=err.message; }
        finally {busy=false; refresh.disabled=next.disabled=false;}
      }
      refresh.onclick=()=>loadUsers(null); next.onclick=()=>loadUsers(token); loadUsers(null);
    }
  }
  function mountHistoricalBackup(){
    if(!canAdminister)return;
    const panel=document.createElement('section');panel.className='panel mt-20';panel.id='historical-backup';
    panel.innerHTML=`<div class="panel-heading"><div><h2>Backup &amp; Restore</h2><p class="form-note">Historical records only · Feeding operations remain separate</p></div></div><div class="form-stack"><strong>Download historical backup</strong><p>Includes feeding records, alerts, anomaly records and PIR activity.${isDeviceAdmin?' Includes shared activity records.':''} Store the signed JSON file securely; it contains private farm information.</p><button class="btn btn-primary" id="history-backup-download">Download Backup ↓</button>${isDeviceAdmin?`<strong>Restore missing records</strong><p>Choose an original backup from this system. Existing records are never overwritten.</p><label>Backup file<input type="file" id="history-backup-file" accept=".json,application/json"></label><button class="btn btn-light" id="history-backup-preview">Review Backup</button>`:'<p class="form-note">Restoration is restricted to administrators.</p>'}<p class="form-note">Schedules, execution history, live commands, accounts and device settings are excluded. Maximum 1,500 records and 3 MiB per backup.</p><p role="status" aria-live="polite" id="history-backup-status"></p></div>`;
    body.insertBefore(panel,body.querySelector('.settings-resources'));const q=id=>panel.querySelector('#'+id),status=q('history-backup-status');
    const download=q('history-backup-download');download.onclick=async()=>{download.disabled=true;status.textContent='Preparing backup…';try{const result=await api('/api/history-backup',{cache:'no-store'});const url=URL.createObjectURL(new Blob([JSON.stringify(result.file)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='Enriquez_History_'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);status.textContent='Backup prepared. Keep the downloaded file in a secure location.'+(result.logged?'':' Activity logging was unavailable.');}catch(e){status.textContent=e.message;}finally{download.disabled=false;}};
    if(isDeviceAdmin){const review=q('history-backup-preview'),input=q('history-backup-file');review.onclick=async()=>{review.disabled=input.disabled=true;try{const file=input.files[0];if(!file||file.size>3*1024*1024)throw Error('Select a JSON backup no larger than 3 MiB.');const raw=await file.text();const payload=JSON.stringify(JSON.parse(raw));const preview=await api('/api/history-backup/preview',{method:'POST',body:payload});const names={records:'Feeding records',anomalies:'Anomaly records',notifications:'Notifications',pir:'PIR activity',audit:'Shared activity'};const detail=Object.entries(preview.counts).map(([k,v])=>names[k]+': '+v).join(' · ');await adminActionDialog({title:'Restore historical records?',detail:detail+' | '+preview.total+' records. Existing records will be skipped. No schedules or device commands are included.',action:'Restore Missing Records',pending:'Recovering historical records…',run:async()=>{const r=await api('/api/history-backup/restore',{method:'POST',body:payload});const summary=`Restored: ${r.restored}. Existing: ${r.skipped}. Failed: ${r.failed}.`+(r.logged?'':' Activity logging unavailable.');status.textContent=summary;if(r.failed)throw Error(summary+' Retry the same backup to recover remaining records.');return summary;}});}catch(e){status.textContent=e.message;}finally{review.disabled=input.disabled=false;}};}
    if(location.hash==='#historical-backup')panel.scrollIntoView({block:'start'});
  }

  async function renderSettings() {
    const user=currentUser;
    body.innerHTML=`<div class="content-grid"><section class="panel"><div class="panel-heading"><div><h2>Account</h2></div></div><div class="profile-block"><div class="profile-avatar">${escapeHtml((user.displayName||user.email||"EF").slice(0,2).toUpperCase())}</div><div><strong>${escapeHtml(user.displayName||user.email||'Signed-in user')}</strong><p>${escapeHtml(user.email||'')}</p><span class="profile-account-tag">Signed in</span></div></div><div class="account-overview"><div class="account-overview-item"><span class="account-overview-icon">✓</span><span><strong id="email-verification-state">Checking email…</strong><small>Email verification</small></span></div><div class="account-overview-item"><span class="account-overview-icon role">♙</span><span><strong>${escapeHtml(user.role||'User')}</strong><small>Assigned access role</small></span></div></div><section class="email-verification-panel"><p>Verify ownership of your email address to help protect your account.</p><div class="email-verification-actions"><button type="button" class="btn btn-primary" id="verify-email-open">Verify Email</button><button type="button" class="btn btn-light" id="verify-email-check">Check Status</button></div><form id="verify-email-form" hidden><label for="verify-email-password">Current Password</label><input id="verify-email-password" type="password" autocomplete="current-password" required><button class="btn btn-primary" type="submit">Send Verification Email</button></form><p id="verify-email-feedback" role="status" aria-live="polite"></p></section><div class="account-section-label">ACCOUNT ACTIONS</div><div class="account-action-list"><button class="account-action-row" type="button" id="open-password-change"><span class="account-action-symbol">🔒</span><span><strong>Change Password</strong><small>Update your login credentials securely</small></span><span class="account-action-chevron">›</span></button><button class="account-action-row" type="button" id="send-password-reset"><span class="account-action-symbol">✉</span><span><strong>Send Password Reset Email</strong><small>Receive a reset link in your inbox</small></span><span class="account-action-chevron">›</span></button><button class="account-action-row" type="button" id="copy-account-email"><span class="account-action-symbol">▣</span><span><strong>Copy Email Address</strong><small>Copy your signed-in email</small></span><span class="account-action-chevron">›</span></button></div><p class="account-copy-status" id="account-copy-status" role="status" aria-live="polite"></p><dialog class="account-password-dialog" id="account-password-dialog" aria-labelledby="account-password-title"><div class="account-dialog-header"><div class="account-dialog-symbol">🔒</div><div><h3 id="account-password-title">Change Password</h3></div><button type="button" class="account-dialog-close" id="account-password-close" aria-label="Close password dialog">×</button></div><form class="account-password-form" id="account-password-form"><label for="account-current-password">Current Password</label><div class="account-password-field"><input type="password" id="account-current-password" autocomplete="current-password" required><button type="button" class="account-visibility-toggle" data-target="account-current-password" aria-label="Show current password" aria-pressed="false">Show</button></div><label for="account-new-password">New Password</label><div class="account-password-field"><input type="password" id="account-new-password" autocomplete="new-password" minlength="10" required><button type="button" class="account-visibility-toggle" data-target="account-new-password" aria-label="Show new password" aria-pressed="false">Show</button></div><label for="account-confirm-password">Confirm New Password</label><div class="account-password-field"><input type="password" id="account-confirm-password" autocomplete="new-password" required><button type="button" class="account-visibility-toggle" data-target="account-confirm-password" aria-label="Show confirmation password" aria-pressed="false">Show</button></div><div class="account-password-guidance">Use at least 10 characters, one uppercase letter, one number, and one symbol.</div><p class="account-form-feedback" id="account-password-feedback" role="status" aria-live="polite"></p><div class="account-dialog-actions"><button class="btn btn-light" type="button" id="cancel-password-change">Cancel</button><button class="btn btn-primary" type="submit" id="account-password-submit">Save New Password</button></div></form></dialog></section><section class="panel report-preferences"><div class="panel-heading"><div><h2>Display &amp; Report Preferences</h2></div><span class="profile-account-tag">Browser Preferences</span></div><div class="form-stack"><label>Time Display<select id="pref-time"><option value="12">12-hour Format</option><option value="24">24-hour Format</option></select></label><label>Records per Page<select id="pref-page"><option value="10">10 records</option><option value="25">25 records</option><option value="50">50 records</option></select></label><label>PDF Report Layout<select id="pref-report"><option value="detailed">Detailed Report</option><option value="compact">Compact report</option></select></label><button type="button" class="btn btn-primary" id="save-report-prefs">Save Preferences</button><span id="pref-saved" role="status" aria-live="polite" class="form-note"></span></div></section></div><section class="panel mt-20"><div class="panel-heading"><div><h2>Appearance</h2></div></div><div class="form-stack"><label>Theme<select id="theme-choice"><option value="light">Light Mode</option><option value="dark">Dark Mode</option></select></label></div><p class="form-note">Appearance preferences are saved only in this browser.</p></section><section class="panel mt-20 settings-resources"><div class="panel-heading"><div><h2>Help & Information</h2></div></div><div class="settings-action-grid"><button class="settings-action" id="about-system" type="button"><span class="settings-action-icon">ⓘ</span><span><strong>About This System</strong><small>Project purpose and supported features</small></span><span aria-hidden="true">›</span></button><button class="settings-action" id="help-system" type="button"><span class="settings-action-icon">?</span><span><strong>Help & User Guide</strong><small>Monitoring, feeding records and alerts</small></span><span aria-hidden="true">›</span></button><button class="settings-action" id="privacy-system" type="button"><span class="settings-action-icon">♧</span><span><strong>Data & Safety Information</strong><small>Measurement limits and account protection</small></span><span aria-hidden="true">›</span></button></div></section><dialog class="info-dialog" id="system-info-dialog" aria-labelledby="info-dialog-title"><div class="info-dialog-head"><h2 id="info-dialog-title"></h2><button type="button" class="info-dialog-close" id="info-dialog-close" aria-label="Close dialog">×</button></div><div id="info-dialog-body" class="info-dialog-body"></div><div class="info-dialog-actions"><button type="button" class="btn btn-primary" id="info-dialog-done">Got It</button></div></dialog>`;
    mountHistoricalBackup();
    if(role!=='Admin') mountAccessRequests();
    const verifyState=document.getElementById('email-verification-state');
    const verifyOpen=document.getElementById('verify-email-open');
    const verifyCheck=document.getElementById('verify-email-check');
    const verifyForm=document.getElementById('verify-email-form');
    const verifyFeedback=document.getElementById('verify-email-feedback');
    function displayVerification(verified){
      verifyState.textContent=verified?'Email verified':'Email not verified';
      verifyState.dataset.verified=String(verified);
      verifyOpen.hidden=verified; if(verified){verifyForm.hidden=true;verifyForm.reset();}
    }
    async function checkVerification(){
      verifyCheck.disabled=true;
      try{const result=await api('/api/account/email-verification');displayVerification(result.verified);verifyFeedback.textContent=result.verified?'Your email ownership is verified.':'Your email has not been verified yet.';}
      catch(err){verifyState.textContent='Verification unavailable';verifyFeedback.textContent=err.message;}
      finally{verifyCheck.disabled=false;}
    }
    verifyOpen.onclick=()=>{verifyForm.hidden=!verifyForm.hidden;if(!verifyForm.hidden)verifyForm.querySelector('input').focus();else verifyForm.reset();};
    verifyCheck.onclick=checkVerification;
    verifyForm.onsubmit=async event=>{
      event.preventDefault();const button=verifyForm.querySelector('button');button.disabled=true;verifyFeedback.textContent='Sending verification email…';
      try{const result=await api('/api/account/email-verification',{method:'POST',body:JSON.stringify({password:verifyForm.querySelector('input').value})});displayVerification(result.verified);verifyFeedback.textContent=result.message||'Your email is already verified.';verifyForm.hidden=true;}
      catch(err){verifyFeedback.textContent=err.message;}
      finally{verifyForm.reset();button.disabled=false;}
    };
    void checkVerification();
    const preferenceDefaults={time:'12',page:'10',report:'detailed'};
    for(const [key,defaultValue] of Object.entries(preferenceDefaults)){
      const el=document.getElementById('pref-'+key);
      const saved=localStorage.getItem('enriquez-pref-'+key)||defaultValue;
      el.value=[...el.options].some(o=>o.value===saved)?saved:defaultValue;
    }
    // Audit settings actions for Admin/Farm Owner visibility; never send secrets.
    const recordSettingsActivity = async kind => {
      try { await api('/api/account/settings-activity', {method:'POST',body:JSON.stringify({kind})}); }
      catch (err) { console.warn('Settings audit unavailable:', err.message); }
    };
    document.getElementById('save-report-prefs').onclick=async()=>{
      for(const key of Object.keys(preferenceDefaults))localStorage.setItem('enriquez-pref-'+key,document.getElementById('pref-'+key).value);
      document.getElementById('pref-saved').textContent='Preferences saved. They will apply when you next open Feeding Records or export a report.';
      await recordSettingsActivity('report_preferences');
    };
    const themeChoice=document.getElementById('theme-choice');themeChoice.value=localStorage.getItem('enriquez-theme')==='dark'?'dark':'light';
    themeChoice.onchange=()=>{localStorage.setItem('enriquez-theme',themeChoice.value);applyTheme(themeChoice.value);syncThemeButton();void recordSettingsActivity('theme');};
    const copyEmailButton=document.getElementById('copy-account-email');
    copyEmailButton.onclick=async()=>{
      const feedback=document.getElementById('account-copy-status');
      try {
        if(!user.email) throw new Error('Email unavailable');
        await navigator.clipboard.writeText(user.email);
        feedback.textContent='Email copied';
      } catch {
        feedback.textContent='Copy unavailable; select the email above';
      }
    };
    const passwordDialog=document.getElementById('account-password-dialog');
    const passwordForm=document.getElementById('account-password-form');
    const passwordFeedback=document.getElementById('account-password-feedback');
    const closePasswordDialog=()=>{passwordDialog.close();passwordForm.reset();passwordFeedback.textContent='';passwordDialog.querySelectorAll('.account-visibility-toggle').forEach(button=>{const input=document.getElementById(button.dataset.target);input.type='password';button.textContent='Show';button.setAttribute('aria-pressed','false');button.setAttribute('aria-label','Show '+input.id.replace('account-','').replaceAll('-',' '));});};
    document.getElementById('open-password-change').onclick=()=>{passwordFeedback.textContent='';passwordDialog.showModal();document.getElementById('account-current-password').focus();};
    document.getElementById('cancel-password-change').onclick=closePasswordDialog;
    document.getElementById('account-password-close').onclick=closePasswordDialog;
    passwordDialog.addEventListener('cancel',event=>{event.preventDefault();closePasswordDialog();});
    passwordDialog.querySelectorAll('.account-visibility-toggle').forEach(button=>button.addEventListener('click',()=>{const input=document.getElementById(button.dataset.target);const visible=input.type==='password';input.type=visible?'text':'password';button.textContent=visible?'Hide':'Show';button.setAttribute('aria-pressed',String(visible));button.setAttribute('aria-label',(visible?'Hide ':'Show ')+input.id.replace('account-','').replaceAll('-',' '));}));
    passwordForm.onsubmit=async(event)=>{
      event.preventDefault();
      const currentPassword=document.getElementById('account-current-password').value;
      const newPassword=document.getElementById('account-new-password').value;
      const confirmation=document.getElementById('account-confirm-password').value;
      if(newPassword!==confirmation){passwordFeedback.textContent='New passwords do not match.';return;}
      if(newPassword.length<10||!/[A-Z]/.test(newPassword)||!/[0-9]/.test(newPassword)||!/[^A-Za-z0-9\s]/.test(newPassword)){passwordFeedback.textContent='Password does not meet the security requirements.';return;}
      const submit=document.getElementById('account-password-submit');submit.disabled=true;passwordFeedback.textContent='Updating password…';
      try{
        const response=await fetch('/api/account/change-password',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({currentPassword,newPassword})});
        const data=await response.json();
        if(!response.ok)throw new Error(data.error||'Password change failed.');
        passwordForm.reset();passwordFeedback.textContent=data.message;
        if(data.signOut){document.getElementById('account-copy-status').textContent='Password updated. Please sign in again.';location.replace('/');}
      }catch(error){passwordFeedback.textContent=error.message;}finally{submit.disabled=false;}
    };
    document.getElementById('send-password-reset').onclick=async()=>{
      const feedback=document.getElementById('account-copy-status');
      feedback.textContent='Requesting reset email…';
      try{const response=await fetch('/api/auth/forgot-password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:user.email})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Reset request failed.');feedback.textContent=data.message||'Check your inbox.';await recordSettingsActivity('password_reset_request');}catch(error){feedback.textContent=error.message;}
    };
    const infoDialog=document.getElementById('system-info-dialog');
    const infoTitle=document.getElementById('info-dialog-title');
    const infoBody=document.getElementById('info-dialog-body');
    infoDialog.classList.add('farm-guide'); const logo=document.createElement('img');logo.src='/images/enriquez-automated-feeder-logo.png';logo.alt='Enriquez Automated Feeder';logo.className='guide-logo';infoTitle.before(logo);
    const infoContents={
      'about-system':['About This System',`<section class="guide-section"><h3>Enriquez Automated Feeder</h3><p>The Enriquez Automated Feeder is an IoT-based automated feeding and real-time monitoring platform designed for Enriquez Piggery Farm. It supports scheduled dry-feed dispensing across three hog feeding positions through an ESP32 controller connected to the cloud-based monitoring system.</p></section><section class="guide-section"><h3>Feeding Management</h3><p>The Dashboard provides an overview of feed stock, recorded dispensing quantities and controller connectivity. Feeding Schedule supports one-time and weekly recurring schedules, live feeding progress, execution history and historical schedules. Feeding Records provides measured dispensing data and PDF reporting.</p></section><section class="guide-section"><h3>Monitoring and Notifications</h3><p>Anomaly Detection uses predefined rules to identify abnormal operating conditions and displays PIR activity at each feeding position. Alerts &amp; Notifications provides feeding updates, operational warnings and farm announcements. Supported Android devices can receive push notifications.</p></section><section class="guide-section"><h3>Access and Administration</h3><p>Features are available according to the assigned Admin, Farm Owner or Farm Worker role. Administrators can review controller information, shared activity and user accounts, and conduct website-to-server network performance tests.</p></section><section class="guide-section"><h3>Historical Data Protection</h3><p>Backup &amp; Restore allows authorized users to preserve historical monitoring records. Administrators can recover missing records without overwriting existing data or restoring feeding schedules and device commands.</p></section>`],
      'help-system':['Help & User Guide',`<section class="guide-section"><h3>Getting Started</h3><p>Sign in with your registered email address and password. Verify your email through Account settings. If a feature is unavailable, contact an administrator to review your assigned access role.</p></section><section class="guide-section"><h3>Managing Feeding Schedules</h3><p>Open Feeding Schedule and select the hog position, schedule type, feeding date or recurring days, feeding time and target amount in kilograms. Review the details before saving. Check feed availability and controller connectivity before scheduled operation. Review Live Feeding Progress and execution history for the outcome. Finished one-time schedules can be reviewed in Completed / Archived / Expired Schedules.</p></section><section class="guide-section"><h3>Monitoring Feeding Operations</h3><p>Use the Dashboard to check feed stock and device connectivity. Review Anomaly Detection for rule-based events and PIR activity. Farm Workers may request individual read-only access to anomaly monitoring or recent feeding records. Administrators may grant or revoke access without changing the assigned role. Check Alerts &amp; Notifications for feeding outcomes and warnings. If a feeding attempt fails or feed release is unverified, inspect the equipment before arranging another feeding attempt.</p></section><section class="guide-section"><h3>Reviewing and Exporting Records</h3><p>Open Feeding Records to review measured dispensing quantities. Use Export PDF where available to retain reports for operational review. Android push notifications require a registered device, internet connectivity and notification permission.</p></section><section class="guide-section"><h3>Backing Up and Restoring Records</h3><p>In Settings, authorized Admin and Farm Owner accounts can select Download Backup and store the original JSON file securely. To recover missing records, an administrator selects the original file, chooses Review Backup, checks the record summary and confirms restoration. Existing records are skipped. Feeding schedules and device commands are excluded.</p></section><section class="guide-section"><h3>Administration and Preferences</h3><p>Administrators can open Device &amp; Administration to review controller details, shared activity and user accounts. Network Performance Test measures website-to-server HTTP response latency; it does not measure motor activation. In Settings, change your password, theme, time display, records per page or PDF layout as needed. Display preferences apply to the current browser.</p></section>`],
      'privacy-system':['Data & Safety Information',`<section class="guide-section"><h3>Account Security</h3><p>Access is controlled through authenticated accounts and assigned roles. Use a strong, unique password, verify your email address, keep password reset links private and sign out when using shared devices. Do not share administrative credentials.</p></section><section class="guide-section"><h3>Record Privacy and Retention</h3><p>Feeding records, alerts, anomaly records, PIR activity and shared activity may contain private farm information. Share reports and backups only with authorized personnel. Review records before permanently deleting them.</p></section><section class="guide-section"><h3>Backup and Recovery</h3><p>Historical backups are available to authorized Admin and Farm Owner accounts. Shared activity is included in administrator backups. Only administrators may restore missing records using an original signed backup. Existing records are not overwritten. Schedules, execution history, live commands, accounts and device settings are excluded. Each backup is limited to 1,500 records and 3 MiB. Keep backup files secure and unmodified.</p></section><section class="guide-section"><h3>Measurement and Monitoring Limits</h3><p>Recorded feed weight represents measured dispensing quantities, not confirmed consumption. PIR sensors detect movement near feeding positions and cannot establish whether a hog has eaten. Rule-based warnings indicate conditions requiring review and do not diagnose illness.</p></section><section class="guide-section"><h3>Connectivity and Safe Operation</h3><p>Real-time updates and push notifications depend on connectivity. A reachable website does not confirm that the ESP32 is online. Check controller status and the last reported update before relying on displayed measurements. Inspect failed or unverified feeding attempts before rescheduling. Isolate electrical power before maintenance and keep clear of moving components.</p></section><section class="guide-section"><h3>Browser Preferences</h3><p>Theme, time display and report preferences are stored in the current browser. These preferences do not change feeder operation or account permissions.</p></section>`]
    };
    Object.entries(infoContents).forEach(([id,[title,content]])=>{
      document.getElementById(id).onclick=()=>{infoTitle.textContent=title;infoBody.innerHTML=content;infoDialog.showModal();};
    });
    document.getElementById('info-dialog-close').onclick=()=>infoDialog.close();
    document.getElementById('info-dialog-done').onclick=()=>infoDialog.close();
    infoDialog.addEventListener('click',event=>{if(event.target===infoDialog)infoDialog.close();});

  }
  function exportPdfReport(title, records) {
    if(!records?.length){message('There are no feeding records to export.','warn');return;}
    const popup=window.open('','_blank');
    if(!popup){message('Allow pop-ups to open the printable PDF report.','warn');return;}
    const detailed=localStorage.getItem('enriquez-pref-report')!=='compact';
    const hour12=localStorage.getItem('enriquez-pref-time')!=='24';
    const reportDate=v=>{
      if(!v)return '—';
      const date=new Date(typeof v==='number'&&v<1e11?v*1000:v);
      if(!Number.isFinite(date.getTime()))return escapeHtml(String(v));
      return escapeHtml(date.toLocaleString('en-PH',{timeZone:'Asia/Manila',year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12}));
    };
    const clean=v=>escapeHtml(String(v??'—'));
    const rows=records.map((r,i)=>{
      const date=reportDate(val(r,['timestamp','createdAt','date','time']));
      const hog=clean(val(r,['tray','trayId','feeder','destination'])||'Feeder');
      const actual=kg(val(r,['dispensedWeightKg','dispensedKg','amountKg','weightKg','amount','weight']));
      const target=kg(val(r,['targetWeightKg','targetKg','targetAmountKg']));
      const status=clean(val(r,['status','result'])||'Recorded');
      return `<tr><td class="index">${i+1}</td><td>${date}</td><td><strong>${hog}</strong></td><td>${actual}</td><td>${target}</td>${detailed?`<td>${status}</td>`:''}</tr>`;
    }).join('');
    const generated=reportDate(Date.now());
    const cols=detailed?6:5;
    popup.document.open();
    popup.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)} - Enriquez Piggery Farm</title><style>
      @page{size:A4 portrait;margin:14mm 12mm 17mm}
      *{box-sizing:border-box}body{margin:0;background:#edf3f6;color:#152d3b;font:12px Arial,Helvetica,sans-serif}
      .sheet{max-width:850px;margin:22px auto;padding:32px;background:#fff;box-shadow:0 12px 45px #132e4020}
      .brand{display:flex;align-items:center;gap:13px;padding-bottom:16px;border-bottom:3px solid #0e9879}
      .brand img{width:58px;height:58px;object-fit:contain;border:1px solid #d5e7e0;border-radius:13px;padding:5px}
      .brand h1{margin:0;color:#0d664f;font-size:18px;letter-spacing:.25px}.brand p{margin:5px 0 0;color:#526c79;font-size:10px}
      .heading{display:flex;align-items:flex-end;justify-content:space-between;gap:10px;margin:20px 0 16px}
      .heading h2{margin:0;font-size:22px;color:#142f40}.eyebrow{font-size:9px;font-weight:800;letter-spacing:1.5px;color:#0a8c72;text-transform:uppercase;margin-bottom:5px}
      .stamp{color:#56707b;font-size:10px;text-align:right;line-height:1.6}
      .metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;margin-bottom:20px}
      .metric{background:#edf7f4;border:1px solid #d3e9e1;border-radius:9px;padding:11px 13px}
      .metric span{display:block;color:#55716d;font-size:9px;font-weight:bold}.metric strong{display:block;color:#0d584a;font-size:17px;margin-top:5px}
      .table-title{font-weight:800;font-size:13px;margin:0 0 10px}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px}
      thead{display:table-header-group}th{background:#153f49;color:#fff;text-align:left;font-size:9px;letter-spacing:.2px}
      th,td{padding:9px 6px;vertical-align:top;overflow-wrap:anywhere;border-bottom:1px solid #dce7e6}
      tbody tr:nth-child(even){background:#f3f8f7}tbody tr{break-inside:avoid;page-break-inside:avoid}
      .index{color:#668087;font-weight:700;width:6%}th:first-child{width:6%}th:nth-child(2){width:28%}
      .note{margin-top:20px;padding:12px 14px;border-left:3px solid #0e9879;background:#edf7f4;color:#345960;font-size:10px;line-height:1.5}
      .foot{margin-top:20px;padding-top:12px;border-top:1px solid #d9e5e2;color:#58747b;font-size:9px;text-align:center}
      .toolbar{max-width:850px;margin:18px auto;display:flex;justify-content:flex-end;gap:10px}
      button{background:#08785f;border:0;color:white;border-radius:9px;padding:12px 20px;font-weight:800;cursor:pointer}
      @media print{body{background:#fff}.sheet{max-width:none;margin:0;padding:0;box-shadow:none}.toolbar{display:none}.brand,.heading,.metrics,.note,.foot{-webkit-print-color-adjust:exact;print-color-adjust:exact}th,tbody tr{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
      @media(max-width:600px){.sheet{margin:0;padding:14px}.heading{align-items:flex-start}.metrics{gap:5px}.metric{padding:8px}.metric strong{font-size:14px}th,td{padding:7px 4px;font-size:9px}}
      </style></head><body><div class="toolbar"><button onclick="window.print()">Print / Save as PDF</button></div><main class="sheet"><header class="brand"><img src="${location.origin}/images/enriquez-automated-feeder-logo.png" alt="Enriquez Farm logo"><div><h1>ENRIQUEZ PIGGERY FARM</h1><p>IoT-Based Automated Feeding &amp; Real-Time Monitoring System</p></div></header><section class="heading"><div><div class="eyebrow">Farm operations · Official records</div><h2>${escapeHtml(title)}</h2></div><div class="stamp">Generated<br><strong>${generated}</strong></div></section><section class="metrics"><div class="metric"><span>TOTAL RECORDS</span><strong>${records.length}</strong></div><div class="metric"><span>REPORT LAYOUT</span><strong>${detailed?'Detailed':'Compact'}</strong></div><div class="metric"><span>FEED MEASUREMENT</span><strong>kg</strong></div></section><h3 class="table-title">Dispensing History</h3><table><thead><tr><th>#</th><th>Date &amp; time</th><th>Hog / tray</th><th>Dispensed</th><th>Target</th>${detailed?'<th>Status</th>':''}</tr></thead><tbody>${rows}</tbody></table><p class="note"><strong>Measurement note:</strong> Recorded feed-dispensing amounts do not confirm individual hog consumption. Missing measurements are shown as —. All ${records.length} retrieved records are included in this report.</p><footer class="foot">© 2026 Enriquez Piggery Farm · IoT-Based Automated Feeding &amp; Monitoring</footer></main></body></html>`);
    popup.document.close();
  }
  function exportCsv(filename,rows) { if(!rows?.length){message('There are no records to export.','warn');return;} const keys=[...new Set(rows.flatMap(r=>Object.keys(r||{})))]; const csv=[keys.join(','),...rows.map(r=>keys.map(k=>{let v=r[k];if(v&&typeof v==='object')v=JSON.stringify(v);return `"${String(v??'').replace(/"/g,'""')}"`;}).join(','))].join('\r\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;a.click();URL.revokeObjectURL(url); }
  async function logout(){try { await fetch('/api/auth/logout', {method:'POST', credentials:'same-origin'}); } finally { location.replace('/'); }}
  document.getElementById('logout').onclick=logout;
  // Sidebar navigation swaps the view in-place to avoid a full-page flash/reload.
  const routeToPage = {'dashboard.html':'dashboard','feeding-anomaly-status.html':'anomaly','feeding-schedule.html':'schedules','feed-consumption.html':'records','hog-status.html':'device-settings','reports.html':'records','mobile-app.html':'alerts','device-settings.html':'device-settings','settings.html':'settings'};
  async function navigateTo(file, push=true) {
    const nextPage = routeToPage[file];
    if (!nextPage || !pages[nextPage]) return;
    setMobileNav(false, false);
    if(role==='Farm Worker'&&['anomaly','records'].includes(nextPage)){try{await refreshPermissions();}catch(e){message(e.message,'error');return;}}
    if (!mayAccess(nextPage)) { showAdminOnlyDialog(false, nextPage); return; }
    if (nextPage === page && push) return;
    document.querySelector('.network-test-dialog')?.close();
    routeVersion++;
    selectedActivityIds.clear();
    page = nextPage;
    body.innerHTML = `<section class="panel route-loading" role="status">Loading ${escapeHtml(pages[nextPage][0])}…</section>`;
    window.scrollTo(0,0);
    document.getElementById("refresh-btn").disabled=false;
    document.getElementById("refresh-btn").textContent="↻ Refresh";
    root.dataset.page = nextPage;
    if (push) history.pushState({page}, '', `/${file}`);
    syncBrowserTabTitle();
    document.querySelector('.breadcrumbs').innerHTML = `Enriquez Farm <span>/</span> ${escapeHtml(pages[page][0])}`;
    document.querySelector('.page-heading .eyebrow').textContent = pages[page][2];
    document.querySelector('.page-heading h1').textContent = pages[page][0];
    document.querySelector('.page-heading p').textContent = pages[page][1];
    document.querySelectorAll('#sidebar .nav-link[href]').forEach(a => a.classList.toggle('active', a.getAttribute('href') === `/${file}`));
    loadPage();
  }
  document.querySelectorAll('#sidebar .nav-link[href]').forEach(link => link.addEventListener('click', event => {
    const file = link.getAttribute('href')?.replace(/^\//, '');
    if (!routeToPage[file]) return;
    event.preventDefault();
    navigateTo(file);
  }));
  window.addEventListener('popstate', () => navigateTo(currentFile(), false));
  document.getElementById('refresh-btn').onclick=()=>loadPage(true);
  const sidebar=document.getElementById('sidebar');
  const menuButton=document.getElementById('menu-button');
  const drawerClose=document.getElementById('mobile-drawer-close');
  const mobileViewport=window.matchMedia('(max-width:820px)');
  function setMobileNav(open, restoreFocus=true) {
    open=Boolean(open && mobileViewport.matches);
    const wasOpen=sidebar.classList.contains('open');
    sidebar.classList.toggle('open',open);
    document.body.classList.toggle('mobile-nav-open',open);
    menuButton.setAttribute('aria-expanded',String(open));
    menuButton.setAttribute('aria-label',open?'Close navigation':'Open navigation');
    sidebar.inert=mobileViewport.matches && !open;
    document.querySelector('.main-area').inert=open;
    if(open) drawerClose.focus();
    else if(wasOpen && restoreFocus && mobileViewport.matches) menuButton.focus();
  }
  menuButton.onclick=()=>setMobileNav(true);
  drawerClose.onclick=()=>setMobileNav(false);
  document.getElementById('scrim').onclick=()=>setMobileNav(false);
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && sidebar.classList.contains('open')) {event.preventDefault();setMobileNav(false);}
  });
  mobileViewport.addEventListener('change',()=>setMobileNav(false,false));
  setMobileNav(false,false);
  // Background refresh: never replace a view during editing or a modal.
  let autoRefreshVersion = -1;
  let lastInteraction = 0;
  const editedFields = new Set();
  let settingsPollBusy = false;
  for (const event of ['pointerdown','keydown','input','change','submit']) {
    body.addEventListener(event, e => {
      lastInteraction = Date.now();
      if (['input','change'].includes(event) && e.target.matches('input:not([type=checkbox]), textarea, select')) editedFields.add(e.target);
    }, true);
  }
  function refreshProtected() {
    for (const field of editedFields) if (!field.isConnected) editedFields.delete(field);
    return document.hidden || historyCleanupBusy || selectedActivityIds.size > 0 ||
      Date.now()-lastInteraction < 2500 || editedFields.size > 0 ||
      !!document.querySelector('dialog[open], .permission-overlay, .history-cleanup-check:checked, .schedule-row-check:checked') ||
      !!body.querySelector('details[open], [aria-current="page"]:not([aria-label="Page 1"])') ||
      !!document.activeElement?.closest('input,textarea,select');
  }
  function checkAutoRefresh(version) {
    if (autoRefreshVersion === version && refreshProtected()) throw new Error('__auto_refresh_deferred__');
  }
  async function refreshSettingsStatus() {
    if (settingsPollBusy || document.hidden || document.querySelector('dialog[open], .permission-overlay')) return;
    const state = document.getElementById('email-verification-state');
    const check = document.getElementById('verify-email-check');
    const form = document.getElementById('verify-email-form');
    if (!state || !check || check.disabled || !form?.hidden) return;
    settingsPollBusy = true;
    try {
      const result = await api('/api/account/email-verification', {cache:'no-store'});
      if (page !== 'settings' || !state.isConnected || !form.hidden || check.disabled || typeof result.verified !== 'boolean') return;
      state.textContent = result.verified ? 'Email Verified' : 'Email Not Verified';
      state.dataset.verified = String(result.verified);
      document.getElementById('verify-email-open').hidden = result.verified;
      document.getElementById('last-updated').textContent = `Updated ${new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}`;
    } catch (_) { /* retain last confirmed state */ }
    finally { settingsPollBusy = false; }
  }
  async function autoRefreshPage() {
    if (page === 'settings') return refreshSettingsStatus();
    if (refreshProtected() || loadingVersion === routeVersion) return;
    const version = routeVersion;
    autoRefreshVersion = version;
    try { await loadPage(); } finally { if (autoRefreshVersion === version) autoRefreshVersion = -1; }
  }
  async function loadPage(showRefresh=false) { const version=routeVersion; if(loadingVersion===version)return; loadingVersion=version; if(role==='Farm Worker'&&['anomaly','records'].includes(page)){try{await refreshPermissions();}catch(e){if(version===routeVersion){body.replaceChildren();message(e.message,'error');loadingVersion=-1;}return;}if(version!==routeVersion)return;} if (!mayAccess(page)) { loadingVersion=-1; body.replaceChildren(); showAdminOnlyDialog(true, page); return; } if(showRefresh)hideMessage(); if(showRefresh){document.getElementById('refresh-btn').disabled=true;document.getElementById('refresh-btn').textContent='Refreshing…';} try { if(page==='dashboard') await renderDashboard(); else if(page==='anomaly') await renderAnomaly(); else if(page==='schedules') await renderSchedules(); else if(page==='records') await renderRecords(); else if(page==='device') await renderDevice(); else if(page==='reports') await renderReports(); else if(page==='alerts') await renderAlerts(); else if(page==='settings') await renderSettings(); else if(page==='device-settings') await renderDeviceSettings(); if(version!==routeVersion)return; document.getElementById('last-updated').textContent=`Updated ${new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}`; } catch(err) { if(version!==routeVersion || autoRefreshVersion===version)return; if(page==='alerts' && body.querySelector('#notification-form')) { message(err.message,'error'); return; } body.innerHTML=`<section class="panel">${emptyState('Data is not available',escapeHtml(err.message||'Could not load data from the backend.'))}<div class="center"><button class="btn btn-light" id="retry">Try again</button></div></section>`;document.getElementById('retry').onclick=()=>loadPage(true); } finally {if(loadingVersion===version)loadingVersion=-1; if(showRefresh && version===routeVersion){document.getElementById('refresh-btn').disabled=false;document.getElementById('refresh-btn').textContent='↻ Refresh';}} }
  // One independent, read-only poll for the persistent portal header.
  const headerStatus = document.getElementById('esp32-header-status');
  let connectivityBusy = false;
  function paintConnectivity(state, lastSeen) {
    const styles = { online: ['good','Online'], offline: ['bad','Offline'], unknown: ['neutral','Unknown'] };
    const [tone,label] = styles[state];
    headerStatus.className = `status-badge ${tone}`;
    const text = `ESP32 ${label}`;
    if (headerStatus.lastElementChild.textContent !== text) headerStatus.lastElementChild.textContent = text;
    headerStatus.title = lastSeen ? `Last heartbeat: ${fmtDate(lastSeen)}` : 'No confirmed heartbeat available';
  }
  async function refreshConnectivity() {
    if (connectivityBusy || document.hidden) return;
    connectivityBusy = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const data = await api('/api/device-connectivity', {cache:'no-store', signal:controller.signal});
      paintConnectivity(typeof data.online !== 'boolean' ? 'unknown' : data.online ? 'online' : 'offline', data.lastSeen);
    } catch (_) { paintConnectivity('unknown'); }
    finally { clearTimeout(timeout); connectivityBusy = false; }
  }
  // Allow the header to wrap on narrow screens instead of hiding connectivity.
  const headerLayout = document.createElement('style');
  headerLayout.textContent = '@media(max-width:480px){.topbar{flex-wrap:wrap;height:auto;min-height:56px}.topbar-right{flex-wrap:wrap;justify-content:flex-end;gap:5px}#esp32-header-status{display:inline-flex!important}}';
  document.head.appendChild(headerLayout);
  refreshConnectivity();
  setInterval(refreshConnectivity, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshConnectivity(); });
  window.addEventListener('online', refreshConnectivity);
  window.addEventListener('offline', () => paintConnectivity('unknown'));
  loadPage();
  // Refresh only the dashboard; other pages retain their existing interaction behavior.
  setInterval(() => { if (page === 'dashboard' && !document.hidden) autoRefreshPage(); }, 10000);
})();
