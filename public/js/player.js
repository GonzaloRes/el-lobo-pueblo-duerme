(function(){
  'use strict';
  const $ = id => document.getElementById(id);
  const socket = io();

  let playerId = localStorage.getItem('lobo_playerId');
  if (!playerId){ playerId = 'p-' + Math.random().toString(36).slice(2,10) + Date.now().toString(36); localStorage.setItem('lobo_playerId', playerId); }
  let myName = localStorage.getItem('lobo_name') || '';
  let joined = false;
  let myRole = null;      // your_role
  let myAlive = true;
  let inGame = false;
  let phase = 'lobby';
  let currentAction = null; // action_request
  let announcement = '';
  let gameInfoData = null;
  let lobbyCfg = null;
  let selectedTarget = null; // for cupid second select etc handled in action area state

  const toastEl = $('toast');
  let toastTimer = null;
  function toast(text){
    toastEl.textContent = text; toastEl.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(()=>toastEl.classList.remove('show'), 4500);
  }
  const NIGHT_PHASES = ['cupid','protector','seer','wolves','nina','witch','night_intro','hunter'];
  function isNightPhase(ph){ return NIGHT_PHASES.includes(ph); }
  function syncScrollLock(){ document.body.style.overflow = document.querySelector('.modal.open') ? 'hidden' : ''; }
  function openModal(id){ $(id).classList.add('open'); syncScrollLock(); }
  function closeModal(id){ $(id).classList.remove('open'); syncScrollLock(); }
  function esc(s){ return String(s||'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  // Sin vibración: que el móvil no haga ruido ni se mueva.

  // ---------- Entrada ----------
  const nameInput = $('nameInput');
  nameInput.value = myName;
  function doJoin(){
    const name = nameInput.value.trim();
    if (!name){ toast('Escribe tu nombre primero, por favor.'); nameInput.focus(); return; }
    localStorage.setItem('lobo_name', name); myName = name;
    socket.emit('join_room', { playerId, name });
  }
  $('joinBtn').addEventListener('click', doJoin);
  nameInput.addEventListener('keydown', e=>{ if (e.key==='Enter') doJoin(); });
  $('leaveBtn').addEventListener('click', ()=>{
    socket.emit('leave_room');
    joined=false; inGame=false; myRole=null;
    localStorage.removeItem('lobo_name');
    showEntry(); render();
  });
  function showEntry(){ $('entryView').classList.remove('hidden'); $('mainView').classList.add('hidden'); $('infoBtn').classList.add('hidden'); }
  function showMain(){ $('entryView').classList.add('hidden'); $('mainView').classList.remove('hidden'); }

  socket.on('join_ok', ()=>{ joined=true; showMain(); render(); });
  socket.on('kicked', ({text})=>{ joined=false; toast(text); showEntry(); });
  socket.on('error_msg', ({text})=> toast(text));

  // Reconexión automática si ya tenía nombre guardado
  socket.on('connect', ()=>{
    if (myName) socket.emit('join_room', { playerId, name: myName });
  });
  socket.on('disconnect', ()=>{ /* el servidor guarda tu sitio si la partida empezó */ });

  // ---------- Estado que llega del servidor ----------
  socket.on('lobby_update', (data)=>{
    lobbyCfg = data.config;
    $('countLbl').textContent = data.players.length;
    const list = $('lobbyList'); list.innerHTML='';
    data.players.forEach(p=>{
      const row = document.createElement('div'); row.className='playerline';
      const av = document.createElement('div'); av.className='avatar'; av.textContent = (p.name||'?').slice(0,1).toUpperCase();
      const nm = document.createElement('span'); nm.textContent = p.name + (p.playerId===playerId ? ' (tú)' : '') + (p.connected===false ? ' · sin conexión' : '');
      row.append(av, nm);
      list.appendChild(row);
    });
    const chips = $('activeRolesChips'); chips.innerHTML='';
    (data.info && data.info.activeRoles || []).forEach(r=>{
      const c=document.createElement('span'); c.className='chip'; c.textContent = r.icon+' '+r.name; chips.appendChild(c);
    });
    if (data.info && data.info.wolves) { const c=document.createElement('span'); c.className='chip'; c.textContent='🐺 Lobos: '+data.info.wolves; chips.appendChild(c); }
    if (joined) render();
  });

  socket.on('game_info', (info)=>{ gameInfoData = info; fillInfoAll(); });

  socket.on('your_role', (r)=>{
    myRole = r;
    $('roleIcon').textContent = r.icon;
    $('roleName').textContent = r.roleName;
    const teamEl = $('roleTeam');
    teamEl.textContent = r.teamLabel;
    teamEl.className = r.team==='lobos' ? 'team-wolves' : 'team-village';
    $('roleCompanions').textContent = r.companions && r.companions.length
      ? 'Tus compañeros lobo: ' + r.companions.map(c=>c.name).join(', ') : '';
    $('infoBtn').classList.remove('hidden');
    fillInfoMine(); fillInfoAll();
    render();
  });

  socket.on('self_state', (s)=>{
    myAlive = s.alive !== false;
    inGame = !!s.inGame;
    if (s.name) $('myNameLbl').textContent = s.name;
    render();
  });

  socket.on('phase_change', (p)=>{
    phase = p.phase;
    announcement = p.announcement || '';
    currentAction = null; // se repite si te toca, llega un action_request justo después
    document.body.classList.toggle('day', !p.isNight && phase!=='lobby');
    $('topMoon').textContent = p.isNight ? '🌙' : (phase==='lobby' ? '🌙' : '☀️');
    $('phasePill').textContent = p.isNight ? '🌙 Noche' : (phase==='lobby' ? 'Sala de espera' : '☀️ Día');
    $('nightPill').textContent = p.night ? ('Noche '+p.night+' · Día '+p.day) : '';
    const ab = $('announceBox');
    if (announcement && inGame){ ab.textContent = announcement; ab.classList.remove('hidden'); }
    else ab.classList.add('hidden');
    if (phase==='lobby'){ inGame=false; }
    render();
  });

  socket.on('action_result', ({title,text})=>{
    $('resultIcon').textContent = (title||'🔮').split(' ')[0];
    $('resultTitle').textContent = title;
    $('resultText').textContent = text;
    $('resultModal').classList.toggle('modal-dark', isNightPhase(phase) || (currentAction && isNightPhase(currentAction.phase)));
    openModal('resultModal');
  });
  $('resultClose').addEventListener('click', ()=> closeModal('resultModal'));

  socket.on('action_request', (a)=>{
    currentAction = a;
    $('resultBox').innerHTML = '';
    renderAction();
  });

  socket.on('game_over', ({winnerLabel, explanation})=>{
    toast(winnerLabel);
    if (explanation){
      const ab = $('announceBox');
      ab.textContent = winnerLabel + ' ' + explanation;
      ab.classList.remove('hidden');
    }
  });

  // ---------- Render general ----------
  function render(){
    if (!joined) return;
    showMain();
    $('myNameLbl').textContent = myName;
    $('lobbyCard').classList.toggle('hidden', inGame);
    $('inGameView').classList.toggle('hidden', !inGame);
    $('deadBox').classList.toggle('hidden', !(inGame && !myAlive && phase!=='hunter'));
    // La pantalla de dormir solo se muestra si no tengo acción y estoy vivo
    const hasAction = !!currentAction;
    $('sleepBox').classList.toggle('hidden', !inGame || !myAlive || hasAction);
    if (inGame && myAlive && !hasAction){
      $('sleepText').innerHTML = phase==='day'
        ? '<strong>Es hora de debatir 🗳️</strong><br>Dejad los teléfonos y hablad en voz alta. Cuando llegue el momento de votar, aquí aparecerá tu voto.'
        : '<strong>El pueblo duerme…</strong><br>Espera en silencio. Cuando sea tu turno, tu pantalla lo avisará.';
      $('sleepIcon').textContent = phase==='day' ? '☀️' : '🌙';
    }
    if (!currentAction) closeModal('actionModal');
  }

  // ---------- Acciones ----------
  function targetButton(label, value, group){
    const b = document.createElement('button');
    b.type='button'; b.className='targetbtn'; b.textContent=label; b.dataset.value=value; b.dataset.group=group||'main';
    b.addEventListener('click', ()=>{
      document.querySelectorAll('.targetbtn[data-group="'+(group||'main')+'"]').forEach(x=>x.classList.remove('sel'));
      b.classList.add('sel');
    });
    return b;
  }
  function send(action, extra){
    socket.emit('role_action', Object.assign({ action }, extra||{}));
  }

  function renderAction(){
    const area = $('actionContent');
    area.innerHTML = '';
    if (!currentAction) { render(); return; }
    const a = currentAction;
    const card = document.createElement('div'); card.className='card card-in-modal';

    const h = document.createElement('h2'); h.className='title'; h.textContent = a.title; card.appendChild(h);
    const t = document.createElement('p'); t.className='sub'; t.textContent = a.text||''; card.appendChild(t);

    function getSel(group){
      const el = card.querySelector('.targetbtn.sel[data-group="'+group+'"]');
      return el ? el.dataset.value : null;
    }
    function confirmBtn(label, cls, fn){
      const b=document.createElement('button'); b.type='button'; b.className='btn '+(cls||''); b.textContent=label; b.style.marginTop='10px';
      b.addEventListener('click', fn); card.appendChild(b); return b;
    }
    function targetGrid(targets, group){
      const g=document.createElement('div'); g.className='targetlist';
      (targets||[]).forEach(tg=> g.appendChild(targetButton('👤 '+tg.name, tg.playerId, group)));
      card.appendChild(g);
    }

    if (a.phase==='seer' || a.phase==='protector' || a.phase==='hunter'){
      const lbl=document.createElement('label'); lbl.className='lbl'; lbl.textContent='Elige a una persona:'; card.appendChild(lbl);
      const targets = (a.targets||[]).filter(tg => !(a.phase==='protector' && a.excludeId && tg.playerId===a.excludeId));
      targetGrid(targets,'main');
      if (a.phase==='protector' && a.excludeId){
        const locked = (a.targets||[]).find(tg=>tg.playerId===a.excludeId);
        if (locked){ const n=document.createElement('p'); n.className='sub'; n.textContent='🚫 '+locked.name+' (protegido anoche, no puedes repetir)'; card.appendChild(n); }
      }
      const label = a.phase==='seer' ? '🔮 Descubrir si es Lobo' : a.phase==='hunter' ? '🏹 Disparar' : '🛡️ Proteger a esta persona';
      confirmBtn(label,'', ()=>{ const v=getSel('main'); if(!v){ toast('Toca primero el nombre de una persona.'); return; } send(a.phase==='seer'?'seer_inspect':a.phase==='hunter'?'hunter_shoot':'protector_save', { targetId:v }); });
    }
    else if (a.phase==='cupid'){
      const l1=document.createElement('label'); l1.className='lbl'; l1.textContent='Primera persona enamorada:'; card.appendChild(l1);
      targetGrid(a.targets,'one');
      const l2=document.createElement('label'); l2.className='lbl'; l2.textContent='Segunda persona enamorada:'; card.appendChild(l2);
      targetGrid(a.targets,'two');
      confirmBtn('💘 Enamorar a estas dos personas','', ()=>{
        const v1=getSel('one'), v2=getSel('two');
        if(!v1||!v2){ toast('Elige a dos personas.'); return; }
        if(v1===v2){ toast('Tienen que ser dos personas distintas.'); return; }
        send('cupid_link', { targetId:v1, targetId2:v2 });
      });
    }
    else if (a.phase==='wolves'){
      const lbl=document.createElement('label'); lbl.className='lbl'; lbl.textContent='¿A quién eliminamos esta noche?'; card.appendChild(lbl);
      targetGrid(a.targets,'main');
      let convertCheck=null;
      if (a.isAlfa && a.alfaAvailable){
        const wrap=document.createElement('label'); wrap.className='checkrow';
        convertCheck=document.createElement('input'); convertCheck.type='checkbox';
        const sp=document.createElement('span'); sp.textContent='🐺 Lobo Alfa: en vez de eliminar, convertir a la víctima en un nuevo lobo (solo una vez en la partida).';
        wrap.append(convertCheck, sp); card.appendChild(wrap);
      }
      confirmBtn('🐺 Votar a esta persona','red', ()=>{ const v=getSel('main'); if(!v){ toast('Toca primero el nombre de la víctima.'); return; } send('wolf_vote', { targetId:v, convert: convertCheck ? convertCheck.checked : false }); });
      const note=document.createElement('p'); note.className='sub'; note.textContent='Los lobos deciden entre todos: gana la persona más votada.'; card.appendChild(note);
    }
    else if (a.phase==='nina'){
      const clue=document.createElement('div'); clue.className='notice'; clue.textContent=a.clue||a.text||''; card.appendChild(clue);
      confirmBtn('Entendido, a seguir durmiendo','', ()=> send('nina_ack', {}));
    }
    else if (a.phase==='witch'){
      if (a.wolfVictimName){
        const n=document.createElement('div'); n.className='notice red'; n.innerHTML=''; n.textContent='Esta noche los lobos atacaron a '+a.wolfVictimName+'.'; card.appendChild(n);
      } else {
        const n=document.createElement('div'); n.className='notice'; n.textContent='Esta noche los lobos no atacaron a nadie.'; card.appendChild(n);
      }
      // Vida
      const saveBtn=document.createElement('button'); saveBtn.type='button'; saveBtn.className='btn'; saveBtn.style.marginTop='10px';
      const saveLeft = (typeof a.saveLeft==='number') ? a.saveLeft : (a.saveUsed?0:1);
      if (saveLeft<=0){ saveBtn.disabled=true; saveBtn.textContent='🧪 Poción de Vida — ya no queda ninguna'; }
      else if (!a.canSave){ saveBtn.disabled=true; saveBtn.textContent='🧪 Poción de Vida (sin víctima esta noche)'; }
      else saveBtn.textContent='🧪 Salvar con la Poción de Vida (quedan '+saveLeft+')';
      saveBtn.addEventListener('click', ()=> send('witch_action', { choice:'save' }));
      card.appendChild(saveBtn);

      // Muerte
      const killBtn=document.createElement('button'); killBtn.type='button'; killBtn.className='btn red'; killBtn.style.marginTop='10px';
      const killLeft = (typeof a.killLeft==='number') ? a.killLeft : (a.killUsed?0:1);
      if (killLeft<=0){ killBtn.disabled=true; killBtn.textContent='☠️ Poción de Muerte — ya no queda ninguna'; }
      else killBtn.textContent='☠️ Eliminar con la Poción de Muerte (quedan '+killLeft+')';
      card.appendChild(killBtn);
      if (killLeft>0){
        const lbl=document.createElement('label'); lbl.className='lbl'; lbl.textContent='¿A quién eliminas con la Poción de Muerte?'; card.appendChild(lbl);
        targetGrid(a.targets,'kill');
        killBtn.addEventListener('click', ()=>{ const v=getSel('kill'); if(!v){ toast('Primero toca el nombre de la persona a eliminar.'); return; } send('witch_action', { choice:'kill', targetId:v }); });
      }
      const pass=document.createElement('button'); pass.type='button'; pass.className='btn secondary'; pass.style.marginTop='10px';
      pass.textContent='No hacer nada esta noche (Pasar)';
      pass.addEventListener('click', ()=> send('witch_action', { choice:'pass' }));
      card.appendChild(pass);
    }
    else if (a.phase==='day'){
      const lbl=document.createElement('label'); lbl.className='lbl'; lbl.textContent='¿A quién quieres expulsar del pueblo?'; card.appendChild(lbl);
      targetGrid(a.targets,'main');
      confirmBtn('🗳️ Votar a esta persona','', ()=>{ const v=getSel('main'); if(!v){ toast('Toca primero un nombre, o pulsa «No votar / Pasar».'); return; } send('day_vote', { targetId:v }); });
      const pass=document.createElement('button'); pass.type='button'; pass.className='btn secondary'; pass.style.marginTop='10px'; pass.textContent='No votar / Pasar';
      pass.addEventListener('click', ()=> send('day_vote', { targetId:null }));
      card.appendChild(pass);
    }

    area.appendChild(card);
    $('actionModal').classList.toggle('modal-dark', isNightPhase(a.phase));
    openModal('actionModal');
    render();
  }

  // ---------- Mantener pulsado SOLO la cubierta, más de 0,9 s, para ver el papel ----------
  const cover = $('roleCover');
  function showRole(){ if(!myRole) return; $('roleCover').classList.add('hidden'); $('roleShown').classList.remove('hidden'); }
  function hideRole(){ $('roleShown').classList.add('hidden'); $('roleCover').classList.remove('hidden'); }
  let holdTimer = null;
  function startHold(){
    clearTimeout(holdTimer);
    cover.classList.add('holding');
    holdTimer = setTimeout(showRole, 900);
  }
  function stopHold(){
    clearTimeout(holdTimer);
    cover.classList.remove('holding');
    hideRole();
  }
  cover.addEventListener('pointerdown', e=>{
    e.preventDefault();
    try{ if (cover.setPointerCapture) cover.setPointerCapture(e.pointerId); }catch(err){}
    startHold();
  });
  // Al soltar en cualquier sitio (o si la página toma el gesto para hacer scroll) se tapa.
  // Sin «pointerleave»: al revelarse, la cubierta se oculta y eso soltaba el toque en el ordenador.
  document.addEventListener('pointerup', stopHold);
  document.addEventListener('pointercancel', stopHold);
  window.addEventListener('blur', stopHold);
  cover.addEventListener('keydown', e=>{
    if ((e.key===' ' || e.key==='Enter') && !e.repeat){ e.preventDefault(); startHold(); }
  });
  cover.addEventListener('keyup', e=>{
    if (e.key===' ' || e.key==='Enter'){ stopHold(); }
  });
  cover.addEventListener('contextmenu', e=> e.preventDefault());

  // Si el móvil se bloquea o cambia de pestaña y vuelve, reconectar enseguida
  document.addEventListener('visibilitychange', ()=>{
    if (document.visibilityState==='visible' && !socket.connected) socket.connect();
  });

  // ---------- + Info ----------
  function fillInfoMine(){
    if (!myRole) return;
    $('infoIcon').textContent = myRole.icon;
    $('infoName').textContent = myRole.roleName;
    $('infoTeam').innerHTML = myRole.team==='lobos' ? '<span class="team-wolves">'+esc(myRole.teamLabel)+'</span>' : '<span class="team-village">'+esc(myRole.teamLabel)+'</span>';
    const box = $('infoMine'); box.innerHTML='';
    const items = [
      ['🌙 Qué haces por la noche', myRole.nightInfo],
      ['☀️ Qué haces por el día', myRole.dayInfo],
      ['🏆 Cómo ganas', myRole.winCondition],
    ];
    if (myRole.companions && myRole.companions.length) items.push(['🐺 Tus compañeros lobo', myRole.companions.map(c=>c.name).join(', ')]);
    items.forEach(([t,txt])=>{
      const h=document.createElement('h4'); h.textContent=t; h.style.margin='14px 0 2px';
      const p=document.createElement('p'); p.textContent=txt; p.style.lineHeight='1.5';
      box.append(h,p);
    });
  }
  function fillInfoAll(){
    const box = $('infoAll'); if (!box) return;
    const roles = (gameInfoData && gameInfoData.activeRoles) || [];
    box.innerHTML='';
    if (!roles.length){ box.innerHTML='<p>Aún no hay partida. Los papeles se verán aquí cuando empiece.</p>'; return; }
    roles.forEach(r=>{
      const d=document.createElement('div'); d.style.borderTop='1px solid #ddd2b8'; d.style.padding='10px 2px';
      const h=document.createElement('h4'); h.textContent=r.icon+' '+r.name+' — '+r.teamLabel; h.style.margin='2px 0';
      const p=document.createElement('p'); p.textContent=r.nightInfo; p.style.margin='2px 0'; p.style.lineHeight='1.45';
      d.append(h,p); box.appendChild(d);
    });
  }
  $('infoBtn').addEventListener('click', ()=>{ fillInfoMine(); fillInfoAll(); $('infoModal').classList.toggle('modal-dark', isNightPhase(phase)); $('infoModal').classList.add('open'); syncScrollLock(); });
  $('infoClose').addEventListener('click', ()=> closeModal('infoModal'));
  $('infoModal').addEventListener('click', e=>{ if(e.target===$('infoModal')) closeModal('infoModal'); });
  $('tabMine').addEventListener('click', ()=>{ $('infoMine').classList.remove('hidden'); $('infoAll').classList.add('hidden'); });
  $('tabAll').addEventListener('click', ()=>{ $('infoAll').classList.remove('hidden'); $('infoMine').classList.add('hidden'); fillInfoAll(); });

  // Al cargar: si hay nombre, la reconexión automática ya entra
  if (myName) showMain();
  render();
})();
