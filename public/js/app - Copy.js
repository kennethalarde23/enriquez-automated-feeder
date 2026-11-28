(async () => {
  const root = document.getElementById('app');
  let page = root.dataset.page;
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
  const pages = {
    anomaly: ['Feeding anomaly status', 'Monitor dispensing progress and rule-based alerts for all three hog feeding positions.', 'Monitoring'],
    dashboard: ['Dashboard', 'A live overview of feeding operations and device connectivity.', 'Overview'],
    schedules: ['Feeding schedule', 'Manage the schedule stored for the connected feeding system.', 'Operations'],
    records: ['Feeding records', 'Review recorded feed dispensing events from the IoT device.', 'Monitoring'],
    device: ['Device & tray status', 'View feeder connectivity, feed-stock readings, and measured tray data.', 'Monitoring'],
    reports: ['Reports', 'Export feeding records and review system events.', 'Insights'],
    alerts: ['Alerts & notifications', 'Review rule-based events and send a notification record.', 'Monitoring'],
    'device-settings': ['Device configuration', 'Review and queue administrator-only remote device settings and maintenance requests.', 'Administration'],
    settings: ['Settings', 'View your account and check backend connectivity.', 'Account']
  };
  // Keep the Chrome tab title synchronized with the visible SPA page.
  function syncBrowserTabTitle() {
    const current = pages[page];
    if (current) document.title = `${current[0]} · Enriquez Farm`;
  }
  syncBrowserTabTitle();
  const nav = [
    ['dashboard.html','Dashboard','◫'],['feeding-anomaly-status.html','Feeding anomaly status','⚠'],['feeding-schedule.html','Feeding schedule','◷'],['feed-consumption.html','Feeding records','↗'],['hog-status.html','IoT devices & trays','⌁'],['reports.html','Reports','▤'],['mobile-app.html','Mobile alerts','♧'],['device-settings.html','Device configuration','⚙'],['settings.html','Settings','⚙']
  ];
  root.innerHTML = `<div class="app-shell role-${String(role).toLowerCase().replace(/[^a-z]+/g,'-')}"><aside class="sidebar" id="sidebar"><a class="brand" href="/dashboard.html"><span class="brand-logo-frame"><img class="brand-logo" src="/images/smart-feeder-logo.jpg" alt="Enriquez Smart Feeder logo"></span><span><strong>Enriquez Farm</strong><small>IoT FEEDING SYSTEM</small></span></a><div class="side-label">WORKSPACE</div><nav>${nav.map(([href,label,icon])=>`<a class="nav-link ${currentFile()===href?'active':''}" href="/${href}" title="${label}" aria-label="${label}"><span class="nav-icon">${icon}</span><span>${label}</span><span class="nav-tooltip" role="tooltip">${label}</span></a>`).join('')}</nav><div class="sidebar-bottom"><button id="logout" class="nav-link logout"><span class="nav-icon">↪</span><span>Sign out</span></button></div></aside><div class="mobile-scrim" id="scrim"></div><main class="main-area"><header class="topbar"><button class="icon-btn mobile-menu" id="menu-button" aria-label="Open navigation">☰</button><div class="breadcrumbs">Enriquez Farm <span>/</span> ${escapeHtml(pages[page][0])}</div><div class="topbar-right"><span class="live-badge"><i></i> LIVE SYSTEM</span><span class="user-role-pill" title="Signed-in account role">${escapeHtml(role)}</span></div></header><section class="page-content"><div class="page-heading"><div><div class="eyebrow">${pages[page][2]}</div><h1>${pages[page][0]}</h1><p>${pages[page][1]}</p></div><div class="heading-actions"><span id="last-updated" class="muted small-text">Waiting for device data…</span><button class="btn btn-light" id="refresh-btn">↻ Refresh</button></div></div><div id="page-message" class="notice hidden" role="status"></div><div id="page-body"></div></section><footer class="app-footer">Enriquez Piggery Farm <span>·</span> IoT-Based Automated Feeding and Real-Time Monitoring System</footer></main></div>`;
  const body = document.getElementById('page-body');
  const message = (text, type='info') => { const el = document.getElementById('page-message'); el.className = `notice ${type}`; el.textContent = text; el.classList.remove('hidden'); };
  const hideMessage = () => document.getElementById('page-message').classList.add('hidden');
  function showAdminOnlyDialog(redirectAfterClose=false) {
    document.getElementById('admin-only-dialog')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'admin-only-dialog';
    overlay.className = 'permission-overlay';
    overlay.setAttribute('role','presentation');
    overlay.innerHTML = `<section class="permission-dialog" role="alertdialog" aria-modal="true" aria-labelledby="permission-title" aria-describedby="permission-description"><div class="permission-icon">🔒</div><h2 id="permission-title">Admin access required</h2><p id="permission-description">Only users with the <strong>Admin</strong> role can configure the IoT device. Your current role is <strong>${escapeHtml(role)}</strong>.</p><div class="permission-actions"><button type="button" class="btn btn-primary" id="permission-ok">Understood</button></div></section>`;
    document.body.appendChild(overlay);
    const close = () => { overlay.remove(); if (redirectAfterClose) location.replace('/dashboard.html'); };
    overlay.querySelector('#permission-ok').addEventListener('click', close);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    const onKey = e => { if(e.key === 'Escape' && document.getElementById('admin-only-dialog')) { document.removeEventListener('keydown', onKey); close(); } };
    document.addEventListener('keydown', onKey);
    overlay.querySelector('#permission-ok').focus();
  }
  const fmtDate = value => { if (!value) return '—'; const d = new Date(value); return Number.isNaN(d.getTime()) ? escapeHtml(value) : d.toLocaleString([], {dateStyle:'medium',timeStyle:'short'}); };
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
  function emptyState(title, detail) { return `<div class="empty-state"><div class="empty-icon">⌁</div><h3>${title}</h3><p>${detail}</p></div>`; }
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
  async function renderAnomaly() {
    const data = await api('/api/feeding-status');
    const hogs = Array.isArray(data.hogs) ? data.hogs : [];
    const statuses = hogs.map(h => String(h.status || 'NO_RECENT_DATA').toUpperCase());
    const reporting = statuses.filter(x => x !== 'NO_RECENT_DATA').length;
    const anomalies = hogs.reduce((sum,h)=>sum+(Number(h.anomalyCount)||0),0);
    const dispensing = statuses.filter(x=>x==='DISPENSING').length;
    const weights = h => {
      const n = num(h.actualGrams), t = num(h.targetGrams);
      return {n,t,percent:t!==null&&t>0&&n!==null?Math.max(0,Math.min(100,n/t*100)):0};
    };
    const badge = state => {
      const labels = {NO_RECENT_DATA:'No recent data',DISPENSING:'Dispensing',TARGET_REACHED:'Target reached',UNDER_DISPENSED:'Under-dispensed',OVER_DISPENSED:'Over-dispensed',SENSOR_FAULT:'Sensor fault',TIMEOUT:'Timed out'};
      const type = state==='TARGET_REACHED'?'good':state==='DISPENSING'?'warn':/FAULT|TIMEOUT|UNDER|OVER/.test(state)?'bad':'neutral';
      return `<span class="status-badge ${type}"><i></i>${escapeHtml(labels[state]||state.replaceAll('_',' ').toLowerCase())}</span>`;
    };
    body.innerHTML = `<div class="metric-grid">
      ${metric('Feeding positions reporting',reporting+' / 3','Recent device data received','◫')}
      ${metric('Currently dispensing',dispensing,'Based on latest ESP32 reports','↗')}
      ${metric('Reported anomaly count',anomalies,'Counts supplied with latest status','⚠')}
      ${metric('Monitoring interval','10 sec','Automatic status refresh','◷')}
    </div>
    <section class="panel anomaly-overview">
      <div class="panel-heading"><div><h2>Live dispensing overview</h2><p>Three dispensing holes · two servo motors per hog · weight-based closing</p></div>${reporting?statusBadge('Data received'):statusBadge('Awaiting device data')}</div>
      <div class="anomaly-hog-grid">${[1,2,3].map(i=>{
        const h=hogs.find(x=>Number(x.hog)===i)||{hog:i,status:'NO_RECENT_DATA'};
        const state=String(h.status||'NO_RECENT_DATA').toUpperCase();
        const {n,t,percent}=weights(h);
        const command=String(h.gateCommand||'unknown').toLowerCase();
        const gate=['open','closed','close','opening','closing'].includes(command)?command:'unknown';
        return `<article class="anomaly-hog-card">
          <div class="anomaly-hog-top"><div><span class="anomaly-hog-kicker">FEEDING POSITION 0${i}</span><h3>Hog ${i}</h3></div><span class="anomaly-hole-icon">◉</span></div>
          <div class="anomaly-hog-status">${badge(state)}</div>
          <div class="anomaly-weight"><strong>${n===null?'—':(n/1000).toFixed(2)} <small>${n===null?'':'kg'}</small></strong><span>of ${t===null?'—':(t/1000).toFixed(2)+' kg'} target</span></div>
          <div class="anomaly-progress" role="progressbar" aria-label="Hog ${i} dispensing progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(percent)}"><span style="width:${percent}%"></span></div>
          <div class="anomaly-hog-details"><div><span>Servo pair</span><strong>${i*2-1} &amp; ${i*2}</strong></div><div><span>Gate command</span><strong>${escapeHtml(gate)}</strong></div><div><span>Reported alerts</span><strong>${escapeHtml(h.anomalyCount??0)}</strong></div><div><span>Last reading</span><strong>${fmtDate(h.updatedAt)}</strong></div></div>
        </article>`;
      }).join('')}</div>
    </section>
    <div class="content-grid mt-20">
      <section class="panel"><div class="panel-heading"><div><h2>RBAD monitoring notes</h2><p>How the website interprets device measurements</p></div></div>
      <div class="detail-list spacious"><div><span>Dispensing progress</span><strong>Measured feed delivered vs target</strong></div><div><span>Target reached</span><strong>Reported target reached; close command issued</strong></div><div><span>Unexpected dispensing</span><strong>Evaluated by backend rules</strong></div><div><span>PIR motion</span><strong>Per-hog PIR movement observation (not proof of eating)</strong></div></div>
      <p class="form-note">This page does not verify that a hog is eating or that a gate physically closed. The ESP32 must close gates locally on target, timeout, or sensor failure.</p></section>
      <section class="panel"><div class="panel-heading"><div><h2>Connection &amp; updates</h2><p>Live data depends on ESP32 event reporting</p></div></div>
      <div class="device-overview"><div class="device-symbol">⌁</div><div><strong>Feeding status feed</strong><p>${reporting?'Recent status received':'No recent per-hog readings received'}</p></div>${statusBadge(reporting?'Reporting':'No recent data')}</div>
      <div class="detail-list"><div><span>Positions with recent data</span><strong>${reporting} of 3</strong></div><div><span>Last API check</span><strong>${new Date().toLocaleTimeString()}</strong></div><div><span>Auto refresh</span><strong>Every 10 seconds</strong></div></div>
      <a class="btn btn-light btn-wide" href="/feed-consumption.html">View feeding records →</a></section>
    </div>`;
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
  function sharedActivityCards(groups, totalActivity, shownCount) {
    if (!groups.length) return emptyState('No shared activity yet','Schedule changes, device requests, and other logged actions will appear here.');
    return `<div class="shared-actor-grid">${groups.map((g,i) => `
      <article class="shared-actor-card ${/admin/i.test(g.role)?'role-admin':/owner/i.test(g.role)?'role-owner':'role-worker'}">
        <div class="shared-actor-top"><label class="shared-actor-select" title="Select all loaded activities for this user"><input type="checkbox" class="shared-actor-check" data-actor-index="${i}" aria-label="Select activities for ${escapeHtml(g.name)}"> Select</label><span class="shared-actor-avatar" aria-hidden="true">${escapeHtml(String(g.name).trim().slice(0,1).toUpperCase() || '?')}</span><span class="shared-actor-count">${g.items.length} ${g.items.length===1?'activity':'activities'}</span></div>
        <h3>${escapeHtml(g.name)}</h3>
        <span class="shared-actor-role">${escapeHtml(g.role)}</span>
        <p>Last activity: ${fmtDate(g.items[0]?.timestamp)}</p>
        <button type="button" class="btn btn-light btn-wide shared-actor-show" data-actor-index="${i}" aria-label="Show activity for ${escapeHtml(g.name)}">Show activity →</button>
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
      <div class="permission-actions"><button type="button" class="btn btn-light" id="cancel-actor-selection">Cancel selection</button><button type="button" class="btn btn-primary" id="close-actor-activity">Done</button></div>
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
      };
    });
    overlay.querySelector('#cancel-actor-selection').onclick = () => {
      for (const a of group.items) selectedActivityIds.delete(String(a.id));
      updateActivitySelectionControls();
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
      .shared-actor-card.role-admin{--card-accent:#7356ba;--card-light:#f0eafb;border-color:#ded4f3;background:linear-gradient(145deg,#f5f0ff 0%,#ffffff 68%)}
      .shared-actor-card.role-owner{--card-accent:#bd7827;--card-light:#fff3df;border-color:#f0dfc3;background:linear-gradient(145deg,#fff7e8 0%,#ffffff 68%)}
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
  async function renderDashboard() {
    const [d, activityData] = await Promise.all([api('/api/summary'), api('/api/activity')]);
    const sharedActivity = activityData.activity || [];
    const totalActivity = Number.isFinite(Number(activityData.totalCount)) ? Number(activityData.totalCount) : sharedActivity.length;
    const actorGroups = activityActorGroups(sharedActivity);
    currentDashboardActivity = sharedActivity;
    installSharedActorStyles();
    const stock=d.feedStock.percentage===null?'—':`${d.feedStock.percentage}%`;
    const stockSub=d.feedStock.raw===null?'No feed-stock reading received':d.feedStock.low?'Below the configured low-feed threshold':'Latest sensor reading';
    const online=d.device.online?'Online':'Offline';
    body.innerHTML=`<div class="metric-grid">${metric('Feed stock level',stock,stockSub,'◉',d.feedStock.low?'warn':'')}${metric('Feed dispensed today',kg(d.feedDispensedTodayKg),'Sum of records dated today','↗')}${metric('Feeding records',d.recordsCount,'Records currently stored','▤')}${metric('Feeder connectivity',statusBadge(online),d.device.lastSeen?`Last seen ${fmtDate(d.device.lastSeen)}`:'No last-seen timestamp received','⌁',d.device.online?'good':'warn')}</div><div class="content-grid"><section class="panel panel-wide"><div class="panel-heading"><div><h2>Recent feed dispensing</h2><p>Data recorded by the IoT feeding system</p></div><a class="link-button" href="/feed-consumption.html">View all →</a></div><div class="table-scroll"><table><thead><tr><th>Recorded at</th><th>Destination</th><th>Feed dispensed</th><th>Target</th><th>Status</th></tr></thead><tbody>${recordRows(d.recentRecords)}</tbody></table></div></section><section class="panel"><div class="panel-heading"><div><h2>Device overview</h2><p>Most recent device status</p></div></div><div class="device-overview"><div class="device-symbol">⌁</div><div><strong>ESP32 feeder</strong><p>${d.device.online?'Communicating with backend':'No recent connection detected'}</p></div>${statusBadge(d.device.online?'Online':'Offline')}</div><div class="detail-list"><div><span>Schedules stored (farm-wide)</span><strong>${d.schedulesCount}</strong></div><div><span>Rule-based events</span><strong>${d.anomalyCount}</strong></div><div><span>Tray readings</span><strong>${d.trays.length}</strong></div></div><a class="btn btn-light btn-wide" href="/hog-status.html">View device details</a></section></div><section class="panel mt-20"><div class="panel-heading"><div><h2>Recent rule-based events</h2><p>Only events actually stored by the system are displayed.</p></div><a class="link-button" href="/mobile-app.html">View alerts →</a></div>${d.recentAnomalies.length?`<div class="event-list">${d.recentAnomalies.map(a=>`<div class="event-row"><span class="event-dot"></span><div><strong>${escapeHtml(val(a,['title','type','rule','name'])||'System event')}</strong><p>${escapeHtml(val(a,['message','description','details'])||'No event description was stored.')}</p></div><time>${fmtDate(val(a,['timestamp','createdAt','time']))}</time></div>`).join('')}</div>`:emptyState('No events recorded','Rule-based events will appear here after the device or backend writes them to the database.')}</section><section class="panel mt-20"><div class="panel-heading"><div><h2>Recent Shared Activity</h2><p>Recent actions by all shared users across the website</p><span class="activity-total" aria-live="polite">${totalActivity} total ${totalActivity===1?'activity':'activities'} stored · showing ${sharedActivity.length} recent · ${actorGroups.length} ${actorGroups.length===1?'user':'users'}</span></div><div class="activity-heading-actions"><div class="activity-selection-actions"><button type="button" class="btn btn-light" id="cancel-activity-selection" hidden>Cancel</button><button type="button" class="btn btn-danger-outline" id="delete-selected-activity" disabled>Delete selected (0)</button></div><button type="button" class="btn btn-danger-outline" id="clear-shared-activity" ${totalActivity===0?'disabled':''}>Clear all</button></div></div>${sharedActivityCards(actorGroups,totalActivity,sharedActivity.length)}</section>`;
    const clearButton = document.getElementById('clear-shared-activity');
    // Only selectable records that have a Firebase database key are actionable.
    const validActivityIds = new Set(sharedActivity.map(a => String(a.id || '')).filter(Boolean));
    for (const id of selectedActivityIds) if (!validActivityIds.has(id)) selectedActivityIds.delete(id);
    body.querySelectorAll('.shared-actor-check').forEach(box => {
      const group = actorGroups[Number(box.dataset.actorIndex)];
      const ids = (group?.items || []).map(a => String(a.id || '')).filter(Boolean);
      box.disabled = !ids.length;
      box.onchange = () => { ids.forEach(id => box.checked ? selectedActivityIds.add(id) : selectedActivityIds.delete(id)); updateActivitySelectionControls(); };
    });
    body.querySelector('#cancel-activity-selection').onclick = () => { selectedActivityIds.clear(); updateActivitySelectionControls(); };
    body.querySelector('#delete-selected-activity').onclick = () => showSelectedActivityDeleteDialog();
    updateActivitySelectionControls();
    if (clearButton) clearButton.onclick = () => showClearActivityDialog(totalActivity);
    body.querySelectorAll('.shared-actor-show').forEach(button => {
      button.onclick = () => { const group = actorGroups[Number(button.dataset.actorIndex)]; if(group) showActorActivityDialog(group); };
    });
  }

  function updateActivitySelectionControls() {
    const btn = document.getElementById('delete-selected-activity');
    const cancel = document.getElementById('cancel-activity-selection');
    if (btn) { btn.disabled = !selectedActivityIds.size; btn.textContent = `Delete selected (${selectedActivityIds.size})`; }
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
  function showSelectedActivityDeleteDialog() {
    const ids = [...selectedActivityIds];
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
        await renderDashboard().catch(() => {});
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
        await renderDashboard().catch(() => {});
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
  async function renderRecords() {
    const d=await api('/api/feeding-records');
    body.innerHTML=`<section class="panel"><div class="panel-heading"><div><h2>Feeding history</h2><p>Feed dispensed as measured by the system; this is not individual hog consumption.</p></div><button class="btn btn-light" id="export-records">Export CSV ↓</button></div><div class="table-scroll"><table id="records-table"><thead><tr><th>Recorded at</th><th>Tray / destination</th><th>Feed dispensed</th><th>Target amount</th><th>Status</th></tr></thead><tbody>${recordRows(d.records)}</tbody></table></div></section>`;
    document.getElementById('export-records').onclick=()=>exportCsv('feeding-records.csv',d.records);
  }
  async function renderSchedules() {
    const d = await api('/api/schedules');
    const schedules = d.schedules || [];
    body.innerHTML=`<section class="panel"><div class="panel-heading"><div><h2>My configured schedules</h2><p>Only schedules created by your signed-in account are shown here. Other users' schedules remain active on the shared feeder.</p></div><button type="button" class="btn btn-danger" id="bulk-delete-schedules" disabled>Delete selected (0)</button></div><div class="table-scroll"><table><thead><tr><th><input type="checkbox" id="select-all-schedules" aria-label="Select all schedules" title="Select all schedules" ${schedules.length?'':'disabled'}></th><th>Time</th><th>Hog pen</th><th>Target feed</th><th>Type / days</th><th>Created by</th><th>Status</th><th>Actions</th></tr></thead><tbody>${schedules.length?schedules.map(s=>`<tr><td><input type="checkbox" class="schedule-row-check" value="${escapeHtml(s.id)}" aria-label="Select schedule for Hog ${escapeHtml(val(s,['pen','hogPen','destination'])||'unknown')} at ${escapeHtml(s.time||'unknown')}"></td><td>${escapeHtml(s.mode==='weekly'&&Array.isArray(s.meals)&&s.meals.length?s.meals.map(m=>m.time).join(' / '):(s.time||'—'))}</td><td>${escapeHtml(val(s,['pen','hogPen','destination'])||'Not specified')}</td><td>${kg(val(s,['amountKg','targetKg','amount']))}</td><td>${escapeHtml(s.mode==='once'?`One-time: ${s.date||'—'}`:`Weekly: ${(s.days||[]).join(', ')||'—'}${s.meal&&s.meal!=='custom'?' · '+s.meal:''}`)}</td><td><strong>${escapeHtml(s.createdByName||s.createdByEmail||'Unknown user')}</strong><br><small>${escapeHtml(s.createdByRole||'Role not recorded')}</small></td><td>${statusBadge(s.enabled===false?'Paused':'Enabled')}</td><td><div class="row-actions"><button class="mini-btn" data-toggle="${escapeHtml(s.id)}" data-enabled="${s.enabled===false?'false':'true'}">${s.enabled===false?'Enable':'Pause'}</button><button class="mini-btn danger-text" data-delete="${escapeHtml(s.id)}">Delete</button></div></td></tr>`).join(''):`<tr><td colspan="8">No schedules created by this account yet.</td></tr>`}</tbody></table></div></section>
    <div class="mt-20"><section class="panel"><div class="panel-heading"><div><h2>Add schedule</h2><p>Enter the feeding plan to store in Firebase.</p></div></div><form id="schedule-form" class="form-stack"><label>Hog pen<select id="schedule-pen" required><option value="1">Hog Pen 1</option><option value="2">Hog Pen 2</option><option value="3">Hog Pen 3</option></select></label><label>Schedule type<select id="schedule-mode"><option value="once">One-time (remove from active list after attempt)</option><option value="weekly">Weekly recurring (7 days, morning/noon/afternoon)</option></select></label><label id="once-date-label">Feeding date<input type="date" id="schedule-date" required></label><label id="once-time-label">Feeding time<input type="time" id="schedule-time" required></label><div id="weekly-meals" style="display:none"><p class="form-note">Every day (Monday–Sunday). Choose the three feeding times below. You can change each time freely.</p><div class="content-grid"><label>Morning<input type="time" id="meal-morning" value="07:00"></label><label>Noon<input type="time" id="meal-noon" value="12:00"></label><label>Afternoon<input type="time" id="meal-afternoon" value="17:00"></label></div></div><label>Target amount (kg)<input type="number" id="schedule-amount" min="0.01" step="0.01" placeholder="Enter kg" required></label><button class="btn btn-primary btn-wide" type="submit">Save schedule →</button></form><p class="form-note">One-time schedules disappear from the active list after the feeding attempt is queued; execution results remain in history. Weekly schedules stay until paused or deleted. The server scheduler must be enabled after hardware checks.</p></section></div>
    <p class="form-note mt-20">Recent Shared Activity is available on the <a href="/dashboard.html">Dashboard</a>. Device configuration remains restricted to Admin.</p>`;
    body.insertAdjacentHTML('beforeend','<div id="live-feeding-panel" aria-live="polite"></div>');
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
      if(mode==='weekly'){
        let capabilities;
        try { capabilities=await api('/api/schedule-capabilities'); }
        catch (_error) { throw Error('The server is running an older version. Replace server.js, restart npm start, then refresh this page. Your weekly schedule was NOT saved.'); }
        if(!capabilities?.groupedWeeklyMeals) throw Error('The running server does not support combined weekly schedules. Restart the updated server.js.');
      }
      await api('/api/schedules',{method:'POST',body:JSON.stringify(mode==='weekly'?{...base,meals}:{...base,time:document.getElementById('schedule-time').value,meal:'custom'})});
      await renderSchedules();message('One schedule saved. Weekly meal times are grouped in a single row.', 'success');
    }catch(err){message(err.message,'error');}};
    body.querySelectorAll('[data-toggle]').forEach(b=>b.onclick=async()=>{try{await api(`/api/schedules/${encodeURIComponent(b.dataset.toggle)}`,{method:'PATCH',body:JSON.stringify({enabled:b.dataset.enabled==='false'})});await renderSchedules();message('Schedule updated and activity recorded.','success');}catch(e){message(e.message,'error');}});
    body.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>showScheduleDeleteDialog(b.dataset.delete, b.closest('tr')));
    const checks=[...body.querySelectorAll('.schedule-row-check')];
    const selectAll=body.querySelector('#select-all-schedules');
    const bulkButton=body.querySelector('#bulk-delete-schedules');
    const updateSelection=()=>{const count=checks.filter(c=>c.checked).length;bulkButton.disabled=!count;bulkButton.textContent=`Delete selected (${count})`;selectAll.checked=!!checks.length&&count===checks.length;selectAll.indeterminate=count>0&&count<checks.length;};
    selectAll.onchange=()=>{checks.forEach(c=>c.checked=selectAll.checked);updateSelection();};
    checks.forEach(c=>c.onchange=updateSelection);
    bulkButton.onclick=()=>showBulkScheduleDeleteDialog(checks.filter(c=>c.checked).map(c=>c.value),checks.length);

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

    const history=d.history.filter(c=>c.source==='schedule').slice(0,10);
    return `<section class="panel mt-20"><div class="panel-heading"><div><h2>Live feeding progress</h2><p>Measured by ESP32 and HX711. Percentages do not advance without sensor updates.</p></div>${statusBadge(d.schedulerEnabled?'Scheduler enabled':'Scheduler disabled')}</div><p class="form-note">${note} · Time zone: ${escapeHtml(d.timeZone)}</p><div class="hog-progress-grid">${rows}</div><h3 class="mt-20">Scheduled feeding execution history</h3><div class="table-scroll"><table><thead><tr><th>Queued at</th><th>Hog</th><th>Target</th><th>Result</th><th>Device note</th></tr></thead><tbody>${history.length?history.map(c=>`<tr><td>${fmtDate(c.createdAt)}</td><td>${escapeHtml((c.assignments||[]).filter(x=>x.enabled).map(x=>x.hog).join(', ')||'—')}</td><td>${escapeHtml((c.assignments||[]).filter(x=>x.enabled).map(x=>x.targetGrams+' g').join(', ')||'—')}</td><td>${statusBadge(c.status)}</td><td>${escapeHtml(c.deviceNote || (c.status==='failed' ? 'No device failure detail recorded' : '—'))}</td></tr>`).join(''):'<tr><td colspan="5">No scheduled execution yet. Saved schedules are recurring plans, not execution records.</td></tr>'}</tbody></table></div></section>`;
  }
  async function refreshFeedingProgress() {
    if(page!=='schedules' || liveRefreshInFlight)return;
    liveRefreshInFlight=true;
    try {
      const d=await api('/api/feeding-live');
      const panel=document.getElementById('live-feeding-panel');
      if(panel)panel.innerHTML=progressPanel(d);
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
    }catch(e){const panel=document.getElementById('live-feeding-panel');if(panel)panel.textContent='Could not load live feeding progress: '+e.message;}
    finally {liveRefreshInFlight=false;}
  }
  setInterval(refreshFeedingProgress,3000);
  function showScheduleDeleteDialog(scheduleId, row) {
    document.getElementById('schedule-delete-dialog')?.remove();
    const pen = row?.children?.[1]?.textContent?.trim() || 'this feeding schedule';
    const time = row?.children?.[0]?.textContent?.trim() || '';
    const overlay = document.createElement('div');
    overlay.id = 'schedule-delete-dialog';
    overlay.className = 'permission-overlay schedule-delete-overlay';
    overlay.innerHTML = `<section class="permission-dialog schedule-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="schedule-delete-title" aria-describedby="schedule-delete-description"><div class="permission-icon schedule-delete-icon">!</div><h2 id="schedule-delete-title">Delete feeding schedule?</h2><p id="schedule-delete-description">Are you sure you want to delete the schedule for <strong>${escapeHtml(pen)}</strong>${time ? ` at <strong>${escapeHtml(time)}</strong>` : ''}? This action cannot be undone.</p><div class="permission-actions schedule-delete-actions"><button type="button" class="btn btn-light" id="cancel-schedule-delete">Cancel</button><button type="button" class="btn btn-danger" id="confirm-schedule-delete">Delete schedule</button></div></section>`;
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
        showScheduleDeleteResult(overlay, true, 'Schedule deleted successfully', 'The schedule was removed from Firebase. The action has been recorded in the Dashboard shared activity feed.');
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
    overlay.innerHTML=`<section class="permission-dialog schedule-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="schedule-delete-title"><div class="permission-icon schedule-delete-icon">!</div><h2 id="schedule-delete-title">${all?'Delete all schedules?':'Delete selected schedules?'}</h2><p>This will permanently delete <strong>${ids.length}</strong> ${ids.length===1?'schedule':'schedules'} from Firebase. This cannot be undone. Existing feeding history is not deleted.</p><div class="permission-actions schedule-delete-actions"><button type="button" class="btn btn-light" id="cancel-schedule-delete">Cancel</button><button type="button" class="btn btn-danger" id="confirm-schedule-delete">Delete ${ids.length}</button></div></section>`;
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
    dialog.innerHTML = `<div class="permission-icon ${success ? 'schedule-delete-success-icon' : 'schedule-delete-icon'}">${success ? '✓' : '!'}</div><h2 id="schedule-delete-result-title">${escapeHtml(title)}</h2><p>${escapeHtml(detail)}</p><div class="permission-actions schedule-delete-actions"><button type="button" class="btn ${success ? 'btn-primary' : 'btn-light'}" id="close-schedule-delete-result">${success ? 'Done' : 'Close'}</button></div>`;
    overlay.querySelector('#close-schedule-delete-result').onclick = () => overlay.remove();
    overlay.querySelector('#close-schedule-delete-result').focus();
  }

  async function renderDevice() {
    const d=await api('/api/summary');
    const raw=d.feedStock.raw; const stockFields=raw&&typeof raw==='object'?Object.entries(raw):raw===null?[]:[['Reading',raw]];
    body.innerHTML=`<div class="metric-grid">${metric('Feeder status',statusBadge(d.device.online?'Online':'Offline'),d.device.lastSeen?`Last seen ${fmtDate(d.device.lastSeen)}`:'Last-seen time not supplied','⌁')}${metric('Feed-stock level',d.feedStock.percentage===null?'No reading':`${d.feedStock.percentage}%`,d.feedStock.low?'Low-feed threshold reached':'Latest available reading','◉',d.feedStock.low?'warn':'')}${metric('Tray data points',d.trays.length,'Entries currently stored in the tray path','▦')}</div><div class="content-grid"><section class="panel"><div class="panel-heading"><div><h2>Feeder connection</h2><p>Connectivity is based on the device-status fields received from Firebase.</p></div>${statusBadge(d.device.online?'Online':'Offline')}</div><div class="detail-list spacious"><div><span>Device identifier</span><strong>${escapeHtml(val(d.device,['deviceId','id','name'])||'Not provided')}</strong></div><div><span>Last seen</span><strong>${fmtDate(d.device.lastSeen)}</strong></div><div><span>Signal strength (RSSI)</span><strong>${val(d.device,['rssi','RSSI'])===null?'Not provided':`${escapeHtml(val(d.device,['rssi','RSSI']))} dBm`}</strong></div><div><span>Firmware version</span><strong>${escapeHtml(val(d.device,['firmwareVersion','firmware'])||'Not provided')}</strong></div><div><span>RFID reader</span><strong>${d.device.rfidAvailable===true?'Detected':d.device.rfidAvailable===false?'Not detected':'Not reported'}</strong></div><div><span>RTC module</span><strong>${d.device.rtcAvailable===true?'Detected':d.device.rtcAvailable===false?'Not detected':'Not reported'}</strong></div><div><span>RTC time</span><strong>${fmtDate(d.device.rtcTime)}</strong></div><div><span>Backup battery</span><strong>${val(d.device,['batteryVoltage'])===null?'Not reported':`${escapeHtml(Number(d.device.batteryVoltage).toFixed(2))} V`}</strong></div><div><span>Backup power active</span><strong>${d.device.backupPowerActive===true?'Yes':d.device.backupPowerActive===false?'No':'Not reported'}</strong></div><div><span>Pending offline events</span><strong>${val(d.device,['pendingEvents'])===null?'Not reported':escapeHtml(d.device.pendingEvents)}</strong></div><div><span>Last successful sync</span><strong>${fmtDate(d.device.lastSyncAt)}</strong></div></div></section><section class="panel"><div class="panel-heading"><div><h2>Feed-stock sensor</h2><p>Raw values returned by the database.</p></div></div>${stockFields.length?`<div class="detail-list">${stockFields.map(([k,v])=>`<div><span>${escapeHtml(k)}</span><strong>${escapeHtml(typeof v==='object'?JSON.stringify(v):v)}</strong></div>`).join('')}</div>`:emptyState('No feed-stock data','The website does not fill in demo percentages. The sensor/firmware must publish a reading to the configured path.')}</section></div><section class="panel mt-20"><div class="panel-heading"><div><h2>Three-tray distribution</h2><p>Measured amounts only; no equal distribution is assumed.</p></div></div>${d.trays.length?`<div class="table-scroll"><table><thead><tr><th>Tray</th><th>Measured feed amount</th><th>Recorded at</th><th>Status</th></tr></thead><tbody>${d.trays.map((t,i)=>`<tr><td>${escapeHtml(val(t,['tray','trayId','name','id'])||`Tray ${i+1}`)}</td><td>${kg(val(t,['amountKg','dispensedKg','weightKg','amount','weight']))}</td><td>${fmtDate(val(t,['timestamp','createdAt','time']))}</td><td>${statusBadge(val(t,['status'])||'Recorded')}</td></tr>`).join('')}</tbody></table></div>`:emptyState('No tray measurements received','Publish the actual measured amount for each tray to the configured trayDistribution path.')}</section>`;
  }
  async function renderAlerts() {
    const d=await api('/api/alerts');
    body.innerHTML=`<div class="content-grid"><section class="panel"><div class="panel-heading"><div><h2>Send notification record</h2><p>This saves a notification to Firebase; it does not automatically send SMS or push notifications.</p></div></div><form id="notification-form" class="form-stack"><label>Type<select id="notification-type"><option value="info">Information</option><option value="success">Success</option><option value="warning">Warning</option><option value="danger">Alert</option></select></label><label>Title<input id="notification-title" maxlength="120" required placeholder="Enter title"></label><label>Message<textarea id="notification-message" rows="4" maxlength="1000" required placeholder="Enter message"></textarea></label><button class="btn btn-primary btn-wide">Save notification →</button></form><p class="form-note">SMS, email, and mobile push delivery require a separately configured notification service.</p></section><section class="panel"><div class="panel-heading"><div><h2>Rule-based events & notifications</h2><p>Events currently stored in Firebase</p></div></div>${d.alerts.length?`<div class="event-list">${d.alerts.map(a=>`<div class="event-row"><span class="event-dot ${escapeHtml(a.type||'info')}"></span><div><strong>${escapeHtml(val(a,['title','rule','type','name'])||a.source||'Event')}</strong><p>${escapeHtml(val(a,['message','description','details'])||'No details stored.')}</p><small>${escapeHtml(a.source||'system')} · ${fmtDate(val(a,['timestamp','createdAt','time']))}</small></div>${statusBadge(val(a,['status'])||'Recorded')}</div>`).join('')}</div>`:emptyState('No alerts recorded','Low-feed, connectivity, or feeding anomaly events will appear after the system records them.')}</section></div>`;
    document.getElementById('notification-form').onsubmit=async e=>{e.preventDefault();try{await api('/api/notifications',{method:'POST',body:JSON.stringify({type:document.getElementById('notification-type').value,title:document.getElementById('notification-title').value,message:document.getElementById('notification-message').value})});message('Notification record saved.','success');await renderAlerts();}catch(err){message(err.message,'error');}};
  }
  async function renderReports() {
    const d=await api('/api/feeding-records');
    body.innerHTML=`<section class="panel"><div class="panel-heading"><div><h2>Feeding activity report</h2><p>Export records received from the IoT system.</p></div><button class="btn btn-primary" id="export-all">Export CSV ↓</button></div><div class="metric-grid compact">${metric('Total records',d.records.length,'Currently available records','▤')}${metric('Latest record',d.records.length?fmtDate(val(d.records[0],['timestamp','createdAt','date','time'])):'No data','Most recent timestamp available','◷')}</div><div class="table-scroll"><table><thead><tr><th>Recorded at</th><th>Tray / destination</th><th>Feed dispensed</th><th>Target</th><th>Status</th></tr></thead><tbody>${recordRows(d.records)}</tbody></table></div></section><section class="panel mt-20"><div class="panel-heading"><div><h2>Report notes</h2><p>Data limitations</p></div></div><p class="muted">Reports use recorded feed-dispensing events. They do not represent individual hog consumption unless individual intake is separately measured. PDF export is not configured in this version; CSV export is available.</p></section>`;
    document.getElementById('export-all').onclick=()=>exportCsv('enriquez-feeding-report.csv',d.records);
  }

  async function renderDeviceSettings() {
    if (!isDeviceAdmin) { body.innerHTML = `<section class="panel">${emptyState('Admin access required','Only users with the Admin role can configure the IoT device. Return to the dashboard or contact your system administrator if you need access.')}</section>`; showAdminOnlyDialog(true); return; }
    const [health, data] = await Promise.all([
      fetch('/api/health').then(r=>r.json()),
      api('/api/device-config')
    ]);
    const cfg = data.config || {};
    const status = data.deviceStatus || {};
    const commands = data.commands || [];
    body.innerHTML = `
      <div class="notice warn">Remote configuration is saved to Firebase. It reaches the physical ESP32 only if its firmware is programmed to read <code>deviceConfig</code> and process <code>deviceCommands</code>. This page cannot install firmware, recover a powered-off device, or change Wi-Fi credentials unless firmware support is added and tested.</div>
      <div class="metric-grid compact">
        ${metric('Backend',statusBadge(health.firebaseConfigured?'Connected':'Not configured'),'Server-to-Firebase connection','☁')}
        ${metric('Device status',statusBadge(val(status,['status','connection','state']) || (status.online===true?'Online':status.online===false?'Offline':'Unknown')),status.lastSeen?`Last seen ${fmtDate(status.lastSeen)}`:'No device heartbeat received','⌁')}
      </div>
      <div class="content-grid">
        <section class="panel"><div class="panel-heading"><div><h2>Remote configuration</h2><p>Changes are saved as desired settings for the device.</p></div>${statusBadge(cfg.updatedAt?'Configured':'Defaults')}</div>
          <form id="device-config-form" class="form-stack">
            <label>Device display name<input id="cfg-name" maxlength="80" value="${escapeHtml(cfg.deviceName||'Enriquez ESP32 Feeder')}" required></label>
            <label>Device identifier<input id="cfg-id" maxlength="80" value="${escapeHtml(cfg.deviceId||'enriquez-feeder-01')}" required></label>
            <label>Low feed alert threshold (%)<input id="cfg-threshold" type="number" min="1" max="100" value="${escapeHtml(cfg.lowFeedThresholdPercent??20)}" required></label>
            <label>Status reporting interval (seconds)<input id="cfg-interval" type="number" min="10" max="3600" step="5" value="${escapeHtml(cfg.statusReportIntervalSeconds??60)}" required></label>
            <button class="btn btn-primary btn-wide" type="submit">Save remote settings →</button>
          </form>
          <p class="form-note">Last saved: ${fmtDate(cfg.updatedAt)}${cfg.updatedByName?` by ${escapeHtml(cfg.updatedByName)} (Admin)`:''}. Settings are not confirmed as applied until firmware reports an acknowledgement.</p>
        </section>
        <section class="panel"><div class="panel-heading"><div><h2>Remote maintenance requests</h2><p>Requests are queued for compatible firmware to process.</p></div></div>
          <div class="form-stack">
            <button class="btn btn-light" id="cmd-status">Request status refresh</button>
            <button class="btn btn-light" id="cmd-reconnect">Request Wi-Fi reconnect</button>
            <button class="btn btn-light" id="cmd-restart">Request device restart</button>
          </div>
          <p class="form-note">Only use restart when the firmware explicitly supports it and the device is safe to restart. A queued request does not prove the device received or executed it.</p>
        </section>
      </div>
      <section class="panel mt-20"><div class="panel-heading"><div><h2>Recent remote requests</h2><p>Newest requests and their current stored status</p></div></div>
        ${commands.length?`<div class="table-scroll"><table><thead><tr><th>Requested</th><th>Action</th><th>Requested by</th><th>Status</th></tr></thead><tbody>${commands.map(c=>`<tr><td>${fmtDate(c.createdAt)}</td><td>${escapeHtml(c.type||'Request')}</td><td>${escapeHtml(c.createdByName||c.createdByEmail||'Admin')}<br><small>${escapeHtml(c.createdByRole||'Admin')}</small></td><td>${statusBadge(c.status||'pending')}</td></tr>`).join('')}</tbody></table></div>`:emptyState('No maintenance requests','Requests created here will appear after they are stored in Firebase.')}
      </section>
      <section class="panel mt-20"><h2>Integration status and limitations</h2><ul class="check-list"><li>Device status path: <code>${escapeHtml(data.paths?.deviceStatus||'deviceStatus')}</code></li><li>Desired configuration path: <code>${escapeHtml(data.paths?.deviceConfig||'deviceConfig')}</code></li><li>Command queue path: <code>${escapeHtml(data.paths?.commands||'deviceCommands')}</code></li><li>Only Admin can read or change configuration and queue maintenance requests.</li><li>Firmware must read the configuration/command paths and write back acknowledgement/status for remote operations to work end-to-end.</li></ul></section>`;
    document.getElementById('device-config-form').onsubmit=async e=>{
      e.preventDefault();
      const payload={deviceName:document.getElementById('cfg-name').value.trim(),deviceId:document.getElementById('cfg-id').value.trim(),lowFeedThresholdPercent:Number(document.getElementById('cfg-threshold').value),statusReportIntervalSeconds:Number(document.getElementById('cfg-interval').value)};
      try { await api('/api/device-config',{method:'PUT',body:JSON.stringify(payload)}); message('Remote settings saved to Firebase. The ESP32 must support deviceConfig before these settings can be applied to the physical device.','success'); await renderDeviceSettings(); }
      catch(err){message(err.message,'error');}
    };
    const queueCommand=async(type)=>{if(type==='restart_device'&&!confirm('Queue a restart request? It only works if the ESP32 firmware supports it.'))return;try{await api('/api/device-commands',{method:'POST',body:JSON.stringify({type})});message('Maintenance request queued in Firebase. Execution depends on compatible ESP32 firmware.','success');await renderDeviceSettings();}catch(err){message(err.message,'error');}};
    document.getElementById('cmd-status').onclick=()=>queueCommand('request_status');
    document.getElementById('cmd-reconnect').onclick=()=>queueCommand('reconnect_wifi');
    document.getElementById('cmd-restart').onclick=()=>queueCommand('restart_device');
  }

  async function renderSettings() {
    const [health]=await Promise.all([fetch('/api/health').then(r=>r.json())]);
    const user=currentUser;
    body.innerHTML=`<div class="content-grid"><section class="panel"><div class="panel-heading"><div><h2>Account</h2><p>Signed-in account details</p></div></div><div class="profile-block"><div class="profile-avatar">EF</div><div><strong>${escapeHtml(user.displayName||user.email||'Signed-in user')}</strong><p>${escapeHtml(user.email||'')}</p></div></div><button class="btn btn-light" id="signout-settings">Sign out</button></section><section class="panel"><div class="panel-heading"><div><h2>Backend status</h2><p>Node.js API and Firebase connection configuration</p></div>${statusBadge(health.firebaseConfigured?'Configured':'Not configured')}</div><div class="detail-list spacious"><div><span>API server</span><strong>${health.ok?'Reachable':'Unavailable'}</strong></div><div><span>Firebase configured</span><strong>${health.firebaseConfigured?'Yes':'No'}</strong></div><div><span>Checked at</span><strong>${fmtDate(health.timestamp)}</strong></div></div>${!health.firebaseConfigured?'<div class="notice warn">Add Firebase values to the server .env file and restart Node.js.</div>':''}</section></div><section class="panel mt-20"><div class="panel-heading"><div><h2>Integration notes</h2><p>Before using the website with the physical feeder</p></div></div><ul class="check-list"><li>Match the database paths in <code>.env</code> to the actual Firebase Realtime Database tree.</li><li>Confirm that the ESP32 firmware writes feed records, stock readings, device status, and tray measurements using the expected fields.</li><li>For feeding schedules or remote dispense commands to control the hardware, the ESP32 firmware must read the matching command/schedule path.</li><li>Do not put Firebase service-account credentials in the public folder or commit them to source control.</li></ul></section>`;
    document.getElementById('signout-settings').onclick=logout;
  }
  function exportCsv(filename,rows) { if(!rows?.length){message('There are no records to export.','warn');return;} const keys=[...new Set(rows.flatMap(r=>Object.keys(r||{})))]; const csv=[keys.join(','),...rows.map(r=>keys.map(k=>{let v=r[k];if(v&&typeof v==='object')v=JSON.stringify(v);return `"${String(v??'').replace(/"/g,'""')}"`;}).join(','))].join('\r\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;a.click();URL.revokeObjectURL(url); }
  async function logout(){try { await fetch('/api/auth/logout', {method:'POST', credentials:'same-origin'}); } finally { location.replace('/'); }}
  document.getElementById('logout').onclick=logout;
  // Sidebar navigation swaps the view in-place to avoid a full-page flash/reload.
  const routeToPage = {'dashboard.html':'dashboard','feeding-anomaly-status.html':'anomaly','feeding-schedule.html':'schedules','feed-consumption.html':'records','hog-status.html':'device','reports.html':'reports','mobile-app.html':'alerts','device-settings.html':'device-settings','settings.html':'settings'};
  function navigateTo(file, push=true) {
    const nextPage = routeToPage[file];
    if (!nextPage || !pages[nextPage]) return;
    if (nextPage === 'device-settings' && !isDeviceAdmin) { showAdminOnlyDialog(false); return; }
    page = nextPage;
    if (push) history.pushState({page}, '', `/${file}`);
    syncBrowserTabTitle();
    document.querySelector('.breadcrumbs').innerHTML = `Enriquez Farm <span>/</span> ${escapeHtml(pages[page][0])}`;
    document.querySelector('.page-heading .eyebrow').textContent = pages[page][2];
    document.querySelector('.page-heading h1').textContent = pages[page][0];
    document.querySelector('.page-heading p').textContent = pages[page][1];
    document.querySelectorAll('#sidebar .nav-link[href]').forEach(a => a.classList.toggle('active', a.getAttribute('href') === `/${file}`));
    document.getElementById('sidebar').classList.remove('open');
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
  const sidebar=document.getElementById('sidebar');document.getElementById('menu-button').onclick=()=>sidebar.classList.toggle('open');document.getElementById('scrim').onclick=()=>sidebar.classList.remove('open');
  async function loadPage(showRefresh=false) { hideMessage(); if(showRefresh){document.getElementById('refresh-btn').disabled=true;document.getElementById('refresh-btn').textContent='Refreshing…';} try { if(page==='dashboard') await renderDashboard(); else if(page==='anomaly') await renderAnomaly(); else if(page==='schedules') await renderSchedules(); else if(page==='records') await renderRecords(); else if(page==='device') await renderDevice(); else if(page==='reports') await renderReports(); else if(page==='alerts') await renderAlerts(); else if(page==='settings') await renderSettings(); else if(page==='device-settings') await renderDeviceSettings(); document.getElementById('last-updated').textContent=`Updated ${new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}`; } catch(err) { body.innerHTML=`<section class="panel">${emptyState('Data is not available',escapeHtml(err.message||'Could not load data from the backend.'))}<div class="center"><button class="btn btn-light" id="retry">Try again</button></div></section>`;document.getElementById('retry').onclick=()=>loadPage(true); } finally {if(showRefresh){document.getElementById('refresh-btn').disabled=false;document.getElementById('refresh-btn').textContent='↻ Refresh';}} }
  loadPage();
  setInterval(()=>{if(page==='anomaly')loadPage();},10000);
  // Refresh dashboard/device/record views periodically without showing fake placeholder data.
  setInterval(()=>{ if(['dashboard','device','records','alerts'].includes(page)) loadPage(); },30000);
})();
