(function(){
  'use strict';
  const $ = id => document.getElementById(id);
  const socket = io();
  socket.emit('host_join');

  const ROLE_DEFS = [
    ['vidente','🔮 Vidente','Cada noche espía a un jugador'],
    ['bruja','🧪 Bruja','Ve el ataque y tiene 2 pociones de un solo uso'],
    ['cazador','🏹 Cazador','Al caer, dispara una última vez'],
    ['protector','🛡️ Protector (Guardián)','Protege a alguien cada noche'],
    ['cupido','💘 Cupido','Enamora a dos en la primera noche'],
    ['nina','👧 Niña / Espía','Recibe una pista anónima de noche'],
    ['anciano','🧓 Anciano del Pueblo','Dos vidas frente a los lobos'],
    ['alfa','🐺 Lobo Alfa','Una vez puede convertir a su víctima en lobo'],
  ];
  let config = { wolves:1, alfa:false, vidente:true, bruja:true, cazador:false, protector:false, cupido:false, nina:false, anciano:false };
  let playerCount = 0, serverErrors = [], inGame = false;
  let lastPhase = 'lobby';
  let manualMode = false, manualAssignments = {}, lastPlayers = [];
  let ambMode = 'night';
  const MANUAL_ROLES = [
    ['lobo','🐺 Hombre Lobo'],['alfa','🐺 Lobo Alfa'],['aldeano','🧺 Aldeano'],
    ['vidente','🔮 Vidente'],['bruja','🧪 Bruja'],['cazador','🏹 Cazador'],
    ['protector','🛡️ Protector'],['cupido','💘 Cupido'],['nina','👧 Niña / Espía'],['anciano','🧓 Anciano'],
  ];
  function pushManual(){ socket.emit('update_manual_roles', { manualMode, assignments: manualAssignments }); }
  function renderManual(){
    $('manualToggle').checked = manualMode;
    $('manualBox').classList.toggle('hidden', !manualMode);
    document.querySelectorAll('#roleSwitches input, #wolfMinus, #wolfPlus, #recommendedBtn').forEach(el=>{ el.disabled = manualMode; });
    const list = $('manualList'); list.innerHTML = '';
    if (!manualMode) return;
    lastPlayers.forEach(p=>{
      const row = document.createElement('div'); row.className = 'switchrow';
      const nm = document.createElement('div'); nm.className = 'nm';
      const b = document.createElement('strong'); b.textContent = '👤 ' + p.name + (p.connected===false ? ' (sin conexión)' : '');
      nm.appendChild(b);
      const sel = document.createElement('select'); sel.style.width = '210px'; sel.setAttribute('aria-label', 'Papel de ' + p.name);
      MANUAL_ROLES.forEach(([key,label])=>{
        const o = document.createElement('option'); o.value = key; o.textContent = label; sel.appendChild(o);
      });
      sel.value = manualAssignments[p.playerId] || 'aldeano';
      sel.addEventListener('change', ()=>{ manualAssignments[p.playerId] = sel.value; pushManual(); });
      row.append(nm, sel); list.appendChild(row);
    });
  }
  $('manualToggle').addEventListener('change', (e)=>{
    manualMode = e.target.checked;
    if (manualMode){
      // Siembra: conserva lo que haya y rellena huecos con Aldeano
      lastPlayers.forEach(p=>{ if (!manualAssignments[p.playerId]) manualAssignments[p.playerId] = 'aldeano'; });
    }
    pushManual(); renderManual(); renderValidation();
  });

  const toastEl=$('toast'); let tt=null;
  function toast(t){ toastEl.textContent=t; toastEl.classList.add('show'); clearTimeout(tt); tt=setTimeout(()=>toastEl.classList.remove('show'),4500); }

  // Interruptores
  const swBox = $('roleSwitches');
  ROLE_DEFS.forEach(([key,label,small])=>{
    const row=document.createElement('div'); row.className='switchrow';
    const nm=document.createElement('div'); nm.className='nm';
    nm.innerHTML=''; const b=document.createElement('strong'); b.textContent=label;
    const s=document.createElement('small'); s.textContent=small;
    nm.append(b,s);
    const lab=document.createElement('label'); lab.className='switch';
    const inp=document.createElement('input'); inp.type='checkbox'; inp.id='sw-'+key; inp.checked=!!config[key];
    const sl=document.createElement('span'); sl.className='slider';
    lab.append(inp,sl);
    inp.addEventListener('change', ()=>{ config[key]=inp.checked; pushConfig(); renderValidation(); });
    row.append(nm,lab); swBox.appendChild(row);
  });

  function pushConfig(){ socket.emit('update_roles_config', config); }
  function clientErrors(){
    if (manualMode) return serverErrors;
    const errs=[];
    const specials = ['vidente','bruja','cazador','protector','cupido','nina'].filter(k=>config[k]).length + (config.anciano?1:0);
    if (playerCount < 4) errs.push('Hacen falta al menos 4 jugadores y ahora hay '+playerCount+'. Que todo el mundo entre con el código.');
    if (playerCount>=4 && config.wolves<1) errs.push('Debe haber al menos 1 Hombre Lobo.');
    if (playerCount>=4 && config.wolves*2>=playerCount) errs.push('Con '+playerCount+' jugadores no puede haber '+config.wolves+' lobos: deben ser menos que la gente del pueblo al empezar.');
    if (playerCount>0 && config.wolves+specials>playerCount) errs.push('Has activado '+specials+' papeles especiales y '+config.wolves+' lobo(s), pero solo hay '+playerCount+' jugadores. Apaga algún papel.');
    return errs.length?errs:serverErrors;
  }
  function renderValidation(){
    const errs = clientErrors();
    const box=$('configError');
    if (errs.length){ box.textContent='⚠️ '+errs[0]; box.classList.remove('hidden'); $('configOk').classList.add('hidden'); }
    else { box.classList.add('hidden'); const ok=$('configOk'); ok.textContent='✅ Así se puede empezar: '+playerCount+' jugadores, '+config.wolves+' lobo(s) y los papeles encendidos caben todos.'; ok.classList.remove('hidden'); }
    $('startBtn').disabled = errs.length>0 || inGame;
    $('startBtn').textContent = inGame ? '🌙 La partida está en marcha…' : (lastPhase==='game_over' ? '🌙 Empezar una partida nueva' : '🌙 Empezar la partida');
  }
  $('wolfMinus').addEventListener('click', ()=>{ config.wolves=Math.max(1,config.wolves-1); $('wolfNum').textContent=config.wolves; pushConfig(); renderValidation(); });
  $('wolfPlus').addEventListener('click', ()=>{ config.wolves=Math.min(6,config.wolves+1); $('wolfNum').textContent=config.wolves; pushConfig(); renderValidation(); });
  $('recommendedBtn').addEventListener('click', ()=>{ socket.emit('recommended_roles'); toast('Reparto recomendado aplicado según el número de jugadores.'); });
  // Ritmo y poderes: se sincronizan con el servidor
  function syncSettings(){
    if ($('paceSel')) $('paceSel').value = config.pace || 'slow';
    if ($('revealSel')) $('revealSel').value = String(config.revealSeconds || 20);
    if ($('seerStartSel')) $('seerStartSel').value = String(config.seerStartNight || 1);
    if ($('witchStartSel')) $('witchStartSel').value = String(config.witchStartNight || 1);
    if ($('protectorStartSel')) $('protectorStartSel').value = String(config.protectorStartNight || 1);
    if ($('witchLifeSel')) $('witchLifeSel').value = String(config.witchLifePotions ?? 1);
    if ($('witchDeathSel')) $('witchDeathSel').value = String(config.witchDeathPotions ?? 1);
    if ($('seerUsesSel')) $('seerUsesSel').value = config.seerUsesMode==='unlimited' ? 'unlimited' : config.seerUsesMode==='fixed' ? String(config.seerUses || 1) : 'wolves';
  }
  [['paceSel','pace'],['revealSel','revealSeconds'],['seerStartSel','seerStartNight'],['witchStartSel','witchStartNight'],['protectorStartSel','protectorStartNight'],['witchLifeSel','witchLifePotions'],['witchDeathSel','witchDeathPotions']].forEach(([id,key])=>{
    const el = $(id); if (!el) return;
    el.addEventListener('change', ()=>{ config[key] = (key==='pace') ? el.value : parseInt(el.value); pushConfig(); });
  });
  const seerUsesEl = $('seerUsesSel');
  if (seerUsesEl) seerUsesEl.addEventListener('change', ()=>{
    if (seerUsesEl.value==='wolves') config.seerUsesMode='wolves';
    else if (seerUsesEl.value==='unlimited') config.seerUsesMode='unlimited';
    else { config.seerUsesMode='fixed'; config.seerUses=parseInt(seerUsesEl.value)||1; }
    pushConfig();
  });
  $('startBtn').addEventListener('click', ()=>{ if(!clientErrors().length) socket.emit('start_game'); });
  $('skipBtn').addEventListener('click', ()=>{ socket.emit('skip_phase'); toast('Fase saltada.'); });
  $('repeatBtn').addEventListener('click', ()=>{ socket.emit('repeat_narration'); });
  document.querySelectorAll('.resetBtn').forEach(btn=> btn.addEventListener('click', ()=>{ if(confirm('¿Seguro? Se cancela la partida y todos vuelven a la sala de espera.')){ socket.emit('reset_game'); } }));

  socket.on('connect', ()=>{ socket.emit('host_join'); $('connPill').textContent='Conectado ✓'; });
  socket.on('host_state', (s)=>{
    if (typeof s.manualMode==='boolean') manualMode = s.manualMode;
    if (s.manualAssignments) manualAssignments = s.manualAssignments;
    lastPlayers = s.players || [];
    renderManual();
    playerCount = (s.players||[]).length;
    serverErrors = s.errors||[];
    config = Object.assign(config, s.config||{});
    $('wolfNum').textContent = config.wolves;
    syncSettings();
    ambMode = ['day','dawn','day_resolved','game_over'].includes(s.phase) ? 'day' : 'night';
    ROLE_DEFS.forEach(([key])=>{ const el=$('sw-'+key); if(el) el.checked=!!config[key]; });
    $('countLbl').textContent = playerCount;
    inGame = s.phase && s.phase!=='lobby' && s.phase!=='game_over';
    document.body.classList.toggle('day', ['day','dawn','day_resolved','game_over'].includes(s.phase));
    $('stageIcon').textContent = ['day','dawn','day_resolved','game_over'].includes(s.phase) ? '☀️' : '🌙';
    $('stagePhase').textContent = s.phaseLabel || 'Sala de espera';
    $('stageMsg').textContent = s.message || '';
    const an=$('stageAnnounce');
    if (s.announcement){ an.textContent=s.announcement; an.classList.remove('hidden'); } else an.classList.add('hidden');
    if (s.qr) $('qrImg').src=s.qr; if (s.lanUrl) $('lanUrlTxt').textContent=s.lanUrl;
    if (s.lastNarration) $('lastNarration').textContent='Último mensaje de la voz: «'+s.lastNarration+'»';
    const list=$('playerList'); list.innerHTML='';
    (s.players||[]).forEach(p=>{
      const row=document.createElement('div'); row.className='playerline';
      const av=document.createElement('div'); av.className='avatar'; av.textContent=(p.name||'?').slice(0,1).toUpperCase();
      const nm=document.createElement('span'); nm.className = p.alive?'':'dead'; nm.style.flex='1';
      nm.textContent = p.name + (p.connected===false?' · sin conexión':'') + (['day','dawn','day_resolved','game_over','cupid','protector','seer','wolves','nina','witch','hunter','night_intro'].includes(s.phase) ? (p.alive?'':' · fuera de la partida') : '');
      row.append(av,nm);
      if (s.canKick){
        const kb=document.createElement('button'); kb.type='button'; kb.className='btn secondary kickbtn'; kb.textContent='Sacar de la sala';
        kb.addEventListener('click', ()=> socket.emit('kick_player', { playerId:p.playerId }));
        row.appendChild(kb);
      }
      list.appendChild(row);
    });
    lastPhase = s.phase;
    renderValidation();
  });
  socket.on('phase_change', (p)=>{
    ambMode = (!p.isNight && p.phase!=='lobby') ? 'day' : 'night';
    if (p.phase==='dawn') bell(880);
    document.body.classList.toggle('day', !p.isNight && p.phase!=='lobby');
    $('stageIcon').textContent = p.isNight ? '🌙' : (p.phase==='lobby'?'🌙':'☀️');
    $('stagePhase').textContent = p.phaseLabel;
    $('stageMsg').textContent = p.message||'';
    if (p.announcement){ $('stageAnnounce').textContent=p.announcement; $('stageAnnounce').classList.remove('hidden'); }
    inGame = p.phase!=='lobby' && p.phase!=='game_over';
    lastPhase = p.phase;
    renderValidation();
    if (p.phase==='game_over'){ /* el texto llega por narrator_speak */ }
  });
  socket.on('error_msg', ({text})=> toast(text));

  // ---------- Voz del narrador ----------
  const voiceSel=$('voiceSel'), rateRange=$('rateRange'), volRange=$('volRange'), voiceOn=$('voiceOn');
  function loadVoices(){
    const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    const es = voices.filter(v=>/^es(-|_)/i.test(v.lang));
    const list = es.length?es:voices;
    const prev = voiceSel.value;
    voiceSel.innerHTML='';
    list.forEach((v,i)=>{
      const o=document.createElement('option'); o.value=v.name; o.textContent=v.name+' ('+v.lang+')'; voiceSel.appendChild(o);
    });
    const saved = localStorage.getItem('lobo_voice');
    if (saved && list.some(v=>v.name===saved)) voiceSel.value=saved;
    else if (prev) voiceSel.value=prev;
  }
  if ('speechSynthesis' in window){ loadVoices(); speechSynthesis.onvoiceschanged=loadVoices; }
  else { voiceSel.innerHTML='<option>Este navegador no tiene voz</option>'; }
  rateRange.value = localStorage.getItem('lobo_rate') || '0.9';
  function updRate(){ $('rateLbl').textContent=Number(rateRange.value).toFixed(1)+'x'; localStorage.setItem('lobo_rate', rateRange.value); }
  rateRange.addEventListener('input', updRate); updRate();
  function updVol(){ $('volLbl').textContent=Math.round(volRange.value*100)+'%'; }
  volRange.addEventListener('input', updVol); updVol();
  voiceSel.addEventListener('change', ()=> localStorage.setItem('lobo_voice', voiceSel.value));

  function speak(text){
    if (!('speechSynthesis' in window) || !voiceOn.checked) return;
    try{
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang='es-ES'; u.rate=parseFloat(rateRange.value); u.volume=parseFloat(volRange.value);
      const v = speechSynthesis.getVoices().find(x=>x.name===voiceSel.value);
      if (v) u.voice=v;
      speechSynthesis.speak(u);
    }catch(e){}
  }
  socket.on('narrator_speak', ({text})=>{ $('lastNarration').textContent='Último mensaje de la voz: «'+text+'»'; speak(text); });
  $('testVoiceBtn').addEventListener('click', ()=>{
    const wasOff = !voiceOn.checked; voiceOn.checked=true;
    speak('Cae la noche en el pueblo. Todos cierran los ojos y miran sus teléfonos.');
    voiceOn.checked = !wasOff;
  });

  // ---------- Sonido ambiente (música suave generada, sin archivos) ----------
  let actx = null, ambOn = false, ambTimer = null, chordIdx = 0;
  const CHORDS_NIGHT = [[110,164.81,220],[87.31,130.81,174.61],[98,146.83,196],[110,164.81,246.94]];
  const CHORDS_DAY = [[130.81,164.81,196],[87.31,110,174.61],[98,123.47,196],[110,164.81,220]];
  function bell(freq){
    if (!actx || !ambOn) return;
    try{
      const t = actx.currentTime;
      const o = actx.createOscillator(), g = actx.createGain();
      o.type='sine'; o.frequency.value=freq||880;
      g.gain.setValueAtTime(0.12,t); g.gain.exponentialRampToValueAtTime(0.001,t+2.2);
      o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t+2.3);
    }catch(e){}
  }
  function padChord(freqs, dur){
    if (!actx || !ambOn) return;
    try{
      const t = actx.currentTime;
      const volEl = document.getElementById('ambVolRange');
      const vol = volEl ? parseFloat(volEl.value) : 0.35;
      const master = actx.createGain();
      master.gain.setValueAtTime(0,t);
      master.gain.linearRampToValueAtTime(Math.max(0.02, vol*0.4), t+1.4);
      master.gain.linearRampToValueAtTime(0, t+dur);
      const filter = actx.createBiquadFilter();
      filter.type='lowpass'; filter.frequency.value = ambMode==='day' ? 1500 : 650;
      master.connect(filter); filter.connect(actx.destination);
      freqs.forEach(f=>{
        const o = actx.createOscillator(), g = actx.createGain();
        o.type='sine'; o.frequency.value=f;
        g.gain.value = 0.3/freqs.length;
        o.connect(g); g.connect(master); o.start(t); o.stop(t+dur+0.2);
      });
    }catch(e){}
  }
  function playChord(){
    const chords = ambMode==='day' ? CHORDS_DAY : CHORDS_NIGHT;
    padChord(chords[chordIdx % chords.length], 5.2);
    chordIdx++;
  }
  function setAmbient(on){
    const btn = $('ambientBtn');
    if (!actx){ try{ actx = new (window.AudioContext || window.webkitAudioContext)(); }catch(e){} }
    if (on){
      if (actx && actx.state==='suspended') actx.resume();
      ambOn = true; playChord();
      if (!ambTimer) ambTimer = setInterval(playChord, 4500);
      btn.textContent = '🎵 Sonido ambiente: ENCENDIDO (pulsa para apagar)';
    } else {
      ambOn = false;
      if (ambTimer){ clearInterval(ambTimer); ambTimer=null; }
      btn.textContent = '🎵 Activar sonido ambiente';
    }
  }
  if ($('ambientBtn')) $('ambientBtn').addEventListener('click', ()=> setAmbient(!ambOn));
  const ambVolRange = $('ambVolRange');
  if (ambVolRange) ambVolRange.addEventListener('input', ()=>{ $('ambVolLbl').textContent = Math.round(ambVolRange.value*100)+'%'; });
  // Tarjetas plegables: recuerda si el organizador las dejó abiertas o cerradas
  ['papelesCard','ritmoCard'].forEach(id=>{
    const el = $(id); if (!el) return;
    const saved = localStorage.getItem('lobo_open_'+id);
    if (saved !== null) el.open = saved==='1';
    el.addEventListener('toggle', ()=> localStorage.setItem('lobo_open_'+id, el.open ? '1' : '0'));
  });
  syncSettings();
  renderValidation();
})();
