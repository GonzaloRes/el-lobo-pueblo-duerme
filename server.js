'use strict';
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const os = require('os');
const path = require('path');

const PORT = process.env.PORT || 3001;
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.get('/organizador', (req, res)=> res.sendFile(path.join(__dirname, 'public', 'organizador.html')));
let pendingActions = new Map(); // playerId -> action_request pendiente (reconexión)

function lanIp() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const a of ifaces[name] || []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return 'localhost';
}
const LAN_URL = `http://${lanIp()}:${PORT}/`;

// ---------------- Catálogo de papeles ----------------
const ROLES = {
  lobo:     { name:'Hombre Lobo', icon:'🐺', team:'lobos', teamLabel:'Eres de los Lobos',
              nightInfo:'Te despiertas con los demás lobos y entre todos elegís a una persona del pueblo para eliminarla.',
              dayInfo:'Durante el día finge ser del pueblo: debate y vota sin que te descubran.',
              win:'Ganas si al final quedan tantos lobos como gente del pueblo.' },
  alfa:     { name:'Lobo Alfa', icon:'🐺', team:'lobos', teamLabel:'Eres de los Lobos',
              nightInfo:'Eres como un lobo normal, pero una sola vez en toda la partida puedes convertir a la víctima de esa noche en un nuevo lobo, en vez de eliminarla.',
              dayInfo:'Durante el día finge ser del pueblo: debate y vota sin que te descubran.',
              win:'Ganas si al final quedan tantos lobos como gente del pueblo.' },
  aldeano:  { name:'Aldeano', icon:'🧺', team:'pueblo', teamLabel:'Eres del Pueblo',
              nightInfo:'No tienes ningún poder por la noche. Duerme en silencio y escucha los mensajes de tu teléfono.',
              dayInfo:'Debate, escucha a los demás y vota para expulsar a quien creas que es un lobo.',
              win:'Gana el pueblo si todos los lobos quedan fuera de la partida.' },
  vidente:  { name:'Vidente', icon:'🔮', team:'pueblo', teamLabel:'Eres del Pueblo',
              nightInfo:'Cada noche puedes espiar a un jugador vivo para saber si es Lobo o del Pueblo. Guarda bien tu conclusión y compártela de día si quieres.',
              dayInfo:'Debate y vota. Puedes contar lo que descubriste, pero ten cuidado: los lobos te buscarán.',
              win:'Gana el pueblo si todos los lobos quedan fuera de la partida.' },
  bruja:    { name:'Bruja', icon:'🧪', team:'pueblo', teamLabel:'Eres del Pueblo',
              nightInfo:'Cada noche ves a quién han atacado los lobos. Tienes dos pociones de un solo uso en toda la partida: la Poción de Vida salva a la víctima, y la Poción de Muerte elimina a quien tú elijas.',
              dayInfo:'Debate y vota como el resto del pueblo. No se te ocurra decir que eres la Bruja… o te atacarán.',
              win:'Gana el pueblo si todos los lobos quedan fuera de la partida.' },
  cazador:  { name:'Cazador', icon:'🏹', team:'pueblo', teamLabel:'Eres del Pueblo',
              nightInfo:'No tienes poder por la noche. Pero si los lobos te eliminan o el pueblo te vota, antes de irte puedes elegir a otro jugador para llevártelo contigo (un disparo final).',
              dayInfo:'Debate y vota. Recuerda: si sales de la partida, disparas una última vez.',
              win:'Gana el pueblo si todos los lobos quedan fuera de la partida.' },
  protector:{ name:'Protector (Guardián)', icon:'🛡️', team:'pueblo', teamLabel:'Eres del Pueblo',
              nightInfo:'Cada noche eliges a un jugador vivo para protegerlo de los lobos esa noche. No puedes proteger a la misma persona dos noches seguidas.',
              dayInfo:'Debate y vota como el resto del pueblo.',
              win:'Gana el pueblo si todos los lobos quedan fuera de la partida.' },
  cupido:   { name:'Cupido', icon:'💘', team:'pueblo', teamLabel:'Eres del Pueblo',
              nightInfo:'Solo la primera noche eliges a dos jugadores para enamorarlos. Si uno de los dos muere durante la partida, el otro también muere de pena al instante.',
              dayInfo:'Debate y vota. Nadie debe saber quiénes son los enamorados… ni siquiera ellos.',
              win:'Gana el pueblo si todos los lobos quedan fuera. (Si solo quedan los dos enamorados, ganan ellos.)' },
  nina:     { name:'Niña / Espía', icon:'👧', team:'pueblo', teamLabel:'Eres del Pueblo',
              nightInfo:'Durante la noche de los lobos recibes una pequeña pista anónima en tu teléfono. ¡Úsala bien!',
              dayInfo:'Debate y vota. Puedes usar tu pista para guiar al pueblo.',
              win:'Gana el pueblo si todos los lobos quedan fuera de la partida.' },
  anciano:  { name:'Anciano del Pueblo', icon:'🧓', team:'pueblo', teamLabel:'Eres del Pueblo',
              nightInfo:'Tienes dos vidas frente a los lobos: la primera vez que te atacan sobrevives, sin que nadie se entere.',
              dayInfo:'Debate y vota. Ojo: si el pueblo te vota a ti, el pueblo pierde sus poderes especiales.',
              win:'Gana el pueblo si todos los lobos quedan fuera de la partida.' },
};
const ROLE_NAMES = Object.fromEntries(Object.entries(ROLES).map(([k,v])=>[k,v.name]));
const SPECIAL_KEYS = ['vidente','bruja','cazador','protector','cupido','nina'];

// ---------------- Estado ----------------
let players = new Map(); // playerId -> player
let socketPlayer = new Map(); // socketId -> playerId
let hostSocketId = null;

let config = {
  wolves: 1, alfa:false,
  vidente:true, bruja:true, cazador:false, protector:false,
  cupido:false, nina:false, anciano:false,
  pace:'slow', revealSeconds:20,
  seerStartNight:1, seerUsesMode:'wolves', seerUses:3,
  witchStartNight:1, protectorStartNight:1,
  witchLifePotions:1, witchDeathPotions:1,
};
const PACES = {
  slow:   { step:3500, intro:6000, dawn:9000, hunter:5000 },
  normal: { step:1800, intro:4000, dawn:6000, hunter:4000 },
  fast:   { step:600,  intro:2500, dawn:3500, hunter:2500 },
};
function paceMs(kind){ return (PACES[config.pace] || PACES.normal)[kind] || 2000; }
function clampInt(v, min, max, fallback){
  const n = parseInt(v);
  if (isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

let game = null;

function newGame() {
  return {
    phase:'lobby', night:1, day:1,
    steps:[], stepIndex:0,
    acted:new Set(),
    cupidPair:[], protectedId:null, lastProtectedId:null,
    wolfVotes:{}, wolfVictim:null, alfaConvertChoice:false,
    witchSaveLeft:1, witchKillLeft:1, witchKillTarget:null, witchSaveChoice:false,
    alfaUsed:false, ancianoHitUsed:false, elderPowersLost:false,
    pendingHunters:[], afterHunter:null,
    hunterShotDone:false,
    announcement:'La partida aún no ha empezado.',
    lastDeaths:[],
    started:false,
    stepToken:0,
  };
}
game = newGame();

function alivePlayers() { return [...players.values()].filter(p=>p.alive); }
function playerById(id){ return players.get(id); }
function byRole(key){ return [...players.values()].find(p=>p.role===key); }
function wolvesAlive(){ return alivePlayers().filter(p=>p.team==='lobos'); }
function publicList(){
  return [...players.values()].map(p=>({ playerId:p.playerId, name:p.name, alive:p.phase==='lobby'?true:p.alive, connected:p.connected }));
}
function activeRoleKeys(){
  if (manualMode){
    const set = new Set(Object.values(manualAssignments).filter(k=>ROLES[k]));
    return [...set];
  }
  const keys = ['lobo','aldeano'];
  if (config.alfa) keys.push('alfa');
  for (const k of SPECIAL_KEYS) if (config[k]) keys.push(k);
  if (config.anciano) keys.push('anciano');
  return keys;
}
function gameInfo(){
  return {
    wolves: config.wolves,
    activeRoles: activeRoleKeys().map(k=>({ key:k, name:ROLES[k].name, icon:ROLES[k].icon, teamLabel:ROLES[k].teamLabel, nightInfo:ROLES[k].nightInfo, dayInfo:ROLES[k].dayInfo, win:ROLES[k].win })),
  };
}

let manualMode = false;
let manualAssignments = {}; // playerId -> roleKey

function validateConfig(){
  const errs = [];
  if (manualMode){
    const ids = [...players.keys()];
    if (ids.length < 4) errs.push(`Hacen falta al menos 4 jugadores y ahora hay ${ids.length}.`);
    let wolves = 0; const seenSpecial = {};
    for (const pid of ids){
      const role = manualAssignments[pid];
      const p = playerById(pid);
      if (!role || !ROLES[role]){ errs.push(`Falta asignar el papel de ${p ? p.name : 'un jugador'}. Elige uno en «Reparto a mano».`); return errs; }
      if (ROLES[role].team==='lobos') wolves++;
      if (!['lobo','aldeano'].includes(role)){
        if (seenSpecial[role]) errs.push(`Hay dos personas con el papel «${ROLES[role].name}». Cada papel especial solo puede estar una vez.`);
        seenSpecial[role] = true;
      }
    }
    if (!errs.length && wolves < 1) errs.push('Debe haber al menos 1 Hombre Lobo. Asigna algún lobo en «Reparto a mano».');
    if (!errs.length && ids.length>=4 && wolves*2 >= ids.length) errs.push(`Hay ${wolves} lobos para ${ids.length} jugadores: los lobos deben ser menos que la gente del pueblo al empezar.`);
    return errs;
  }
  const n = players.size;
  const specials = SPECIAL_KEYS.filter(k=>config[k]).length + (config.anciano?1:0);
  if (n < 4) errs.push(`Hacen falta al menos 4 jugadores y ahora hay ${n}.`);
  if (config.wolves < 1) errs.push('Debe haber al menos 1 Hombre Lobo.');
  if (n >= 4 && config.wolves*2 >= n) errs.push(`Con ${n} jugadores no puede haber ${config.wolves} lobos: los lobos deben ser menos que la gente del pueblo al empezar.`);
  if (config.wolves + specials > n && n > 0)
    errs.push(`Has activado ${specials} papeles especiales y ${config.wolves} lobo(s), pero solo hay ${n} jugadores. Apaga algún papel.`);
  return errs;
}
function recommended(){
  const n = Math.max(players.size, 4);
  config.wolves = n >= 9 ? 3 : n >= 7 ? 2 : 1;
  config.vidente = true; config.bruja = true;
  config.cazador = n >= 6;
  config.protector = n >= 7;
  config.cupido = n >= 8;
  config.nina = n >= 8;
  config.anciano = n >= 9;
  config.alfa = n >= 9 && config.wolves >= 2;
}

// ---------------- Emisiones ----------------
function hablar(text){
  if (!text) return;
  game.lastNarration = text;
  io.emit('narrator_speak', { text }); // solo escucha la pantalla del organizador
}
function phaseLabel(){
  const map = {
    lobby:'Sala de espera', cupid:'Cupido', protector:'El Protector', seer:'La Vidente',
    wolves:'Los Hombres Lobo', nina:'La Niña', witch:'La Bruja', hunter:'El Cazador',
    day:'Debate y votación', game_over:'Fin de la partida',
  };
  return map[game.phase] || game.phase;
}
function phaseMessage(){
  const m = {
    lobby:'Que todo el mundo entre con su código. Cuando estéis listos, el organizador pulsa «Empezar la partida».',
    cupid:'Cupido está eligiendo a dos personas para enamorar…',
    protector:'El Protector está eligiendo a quién cuidar esta noche…',
    seer:'La Vidente está mirando a un jugador…',
    wolves:'Los hombres lobo están eligiendo a su víctima en silencio…',
    nina:'La Niña espía está recibiendo su pista…',
    witch:'La Bruja está decidiendo qué hacer con sus pociones…',
    hunter:'El Cazador ha caído… tiene un último disparo.',
    day:'¡Dejad los teléfonos y a debatir! Después, cada uno vota desde su móvil.',
    game_over: game.announcement,
  };
  return m[game.phase] || '';
}
function emitPhase(){ pendingActions.clear(); io.emit('phase_change', { phase:game.phase, phaseLabel:phaseLabel(), message:phaseMessage(), night:game.night, day:game.day, announcement:game.announcement, isNight:['cupid','protector','seer','wolves','nina','witch'].includes(game.phase) }); }
function emitSelfStates(){
  for (const p of players.values()){
    if (p.socketId) io.to(p.socketId).emit('self_state', { playerId:p.playerId, name:p.name, alive:p.alive, inGame:game.started, roleKey:p.role, team:p.team });
  }
}
function emitLobby(){
  const payload = { players:publicList(), config, phase:game.phase, errors:validateConfig(), info:gameInfo(), hostConnected:!!hostSocketId, manualMode, manualAssignments };
  io.emit('lobby_update', payload);
  emitHostState(payload);
}
async function emitHostState(payload){
  if (!hostSocketId) return;
  let qr = '';
  try { qr = await QRCode.toDataURL(LAN_URL, { width: 320, margin: 2 }); } catch(e){}
  io.to(hostSocketId).emit('host_state', {
    ...(payload || { players:publicList(), config, phase:game.phase, errors:validateConfig(), info:gameInfo(), hostConnected:!!hostSocketId, manualMode, manualAssignments }),
    phaseLabel: phaseLabel(), message: phaseMessage(), night:game.night, day:game.day,
    announcement: game.announcement, lanUrl: LAN_URL, qr, lastNarration: game.lastNarration || '',
    canKick: game.phase==='lobby',
  });
}
function sendRole(p){
  if (!p.socketId || !p.role) return;
  const r = ROLES[p.role];
  const companions = p.team==='lobos' ? alivePlayers().filter(x=>x.team==='lobos' && x.playerId!==p.playerId).map(x=>({playerId:x.playerId,name:x.name})) : [];
  io.to(p.socketId).emit('your_role', {
    roleKey:p.role, roleName:r.name, icon:r.icon, team:p.team, teamLabel:r.teamLabel,
    nightInfo:r.nightInfo, dayInfo:r.dayInfo, winCondition:r.win, companions,
    isAlfa: p.role==='alfa', alfaAvailable: p.role==='alfa' && !game.alfaUsed,
  });
}
function sendAllRoles(){ for (const p of players.values()) sendRole(p); }
function actionReq(p, data){ pendingActions.set(p.playerId, data); if (p.socketId) io.to(p.socketId).emit('action_request', data); }
function resultMsg(p, title, text){ if (p.socketId) io.to(p.socketId).emit('action_result', { title, text }); }

// ---------------- Flujo de la noche ----------------
function canWake(key){
  if (!config[key]) return false;
  if (game.elderPowersLost && ['vidente','bruja','protector'].includes(key)) return false;
  const p = byRole(key);
  return p && p.alive;
}
function startNight(){
  game.stepsBuilt = false; game.steps = [];
  game.phase = 'night_intro';
  game.announcement = `Noche ${game.night}. Todos cerrad los ojos y mirad vuestros teléfonos.`;
  game.acted = new Set(); game.wolfVotes = {}; game.wolfVictim = null; game.alfaConvertChoice=false;
  game.protectedId = null; game.witchKillTarget=null; game.witchSaveChoice=false;
  emitPhase(); emitSelfStates();
  hablar('Cae la noche en el pueblo. Todos cierran los ojos y miran sus teléfonos.');
  setTimeout(()=>{ if (game.phase==='night_intro') nextNightStep(); }, paceMs('intro'));
}
function buildNightSteps(){
  const steps = [];
  if (game.night===1 && canWake('cupido')) steps.push('cupid');
  if (canWake('protector') && game.night >= (config.protectorStartNight||1)) steps.push('protector');
  if (canWake('vidente') && game.night >= (config.seerStartNight||1) && game.seerUsesLeft > 0) steps.push('seer');
  if (wolvesAlive().length) steps.push('wolves');
  if (canWake('nina')) steps.push('nina');
  if (canWake('bruja') && game.night >= (config.witchStartNight||1) && (game.witchSaveLeft>0 || game.witchKillLeft>0)) steps.push('witch');
  return steps;
}
function nextNightStep(){
  if (!game.stepsBuilt){ game.steps = buildNightSteps(); game.stepsBuilt = true; }
  const step = game.steps.shift();
  if (!step) return resolveDawn();
  // Pausa entre turnos: da tiempo a leer el resultado anterior y a preparar el siguiente papel.
  const token = ++game.stepToken;
  setTimeout(()=>{ if (game.started && game.stepToken===token) enterNightStep(step); }, paceMs('step'));
}
function enterNightStep(step){
  game.phase = step;
  game.acted = new Set();
  emitPhase(); emitSelfStates();
  const aliveTargets = alivePlayers().map(p=>({playerId:p.playerId,name:p.name}));

  if (step==='cupid'){
    hablar('Cupido despierta y elige a dos personas para enamorar.');
    const p = byRole('cupido');
    actionReq(p, { phase:step, title:'¡Es tu turno, Cupido! 💘', text:'Elige a dos jugadores para enamorarlos. Si uno muere, el otro muere de pena.', targets:aliveTargets, twoTargets:true });
  } else if (step==='protector'){
    hablar('El protector despierta y elige a quién cuidar esta noche.');
    const p = byRole('protector');
    actionReq(p, { phase:step, title:'¡Es tu turno, Protector! 🛡️', text:'Elige a un jugador vivo para protegerlo de los lobos esta noche.' + (game.lastProtectedId?' No puedes elegir a la misma persona de anoche.':''), targets:aliveTargets, excludeId: game.lastProtectedId });
  } else if (step==='seer'){
    hablar('La vidente despierta y elige a un jugador para conocer su secreto.');
    const p = byRole('vidente');
    const usesText = game.seerUsesLeft===Infinity ? 'Puedes espiar cada noche, sin límite.' : `Te quedan ${game.seerUsesLeft} ${game.seerUsesLeft===1?'visión':'visiones'} en toda la partida. Elígelas bien.`;
    actionReq(p, { phase:step, title:'¡Es tu turno, Vidente! 🔮', text:'Elige a un jugador vivo para espiar. '+usesText, targets:aliveTargets.filter(t=>t.playerId!==p.playerId) });
  } else if (step==='wolves'){
    hablar('Los hombres lobo despiertan. Elegid en silencio a vuestra víctima.');
    for (const w of wolvesAlive()){
      actionReq(w, { phase:step, title:'¡Sois los Hombres Lobo! 🐺', text:'Toca despertar. Elegid entre todos a la víctima de esta noche. Tus compañeros lobo salen en tu lista de ayuda.',
        targets:aliveTargets.filter(t=>t.team!=='lobos' || true).filter(t=>!wolvesAlive().some(w2=>w2.playerId===t.playerId)),
        isAlfa: w.role==='alfa', alfaAvailable: w.role==='alfa' && !game.alfaUsed });
    }
  } else if (step==='nina'){
    const p = byRole('nina');
    const nonWolves = alivePlayers().filter(x=>x.team!=='lobos' && x.playerId!==p.playerId);
    const cluePlayer = nonWolves.length ? nonWolves[Math.floor(Math.random()*nonWolves.length)] : null;
    const clue = cluePlayer ? `Has visto una sombra… y crees que ${cluePlayer.name} NO es un lobo. Guárdalo en secreto.` : 'Has visto una sombra pasar… pero no has podido distinguir a nadie esta noche.';
    actionReq(p, { phase:step, title:'Pista de la Niña 👧', text:clue, clue });
  } else if (step==='witch'){
    hablar('La bruja despierta. Mira quién ha sido atacado y decide si quieres usar tus pociones.');
    const p = byRole('bruja');
    const victim = game.wolfVictim ? playerById(game.wolfVictim) : null;
    actionReq(p, { phase:step, title:'¡Es tu turno, Bruja! 🧪',
      text: victim ? `Esta noche los lobos atacaron a ${victim.name}.` : 'Esta noche los lobos no han atacado a nadie.',
      wolfVictimName: victim ? victim.name : null, wolfVictimId: game.wolfVictim,
      canSave: game.witchSaveLeft>0 && !!victim, saveUsed: game.witchSaveLeft<=0, saveLeft: game.witchSaveLeft,
      canKill: game.witchKillLeft>0, killUsed: game.witchKillLeft<=0, killLeft: game.witchKillLeft,
      targets: aliveTargets.filter(t=>t.playerId!==p.playerId) });
  }
}

function resolveWolfVotes(){
  const votes = Object.values(game.wolfVotes).filter(Boolean);
  if (!votes.length){ game.wolfVictim = null; return; }
  const tally = {};
  for (const v of votes) tally[v] = (tally[v]||0)+1;
  let best=null, bestN=-1, tie=false;
  for (const [id,n] of Object.entries(tally)){ if (n>bestN){best=id;bestN=n;tie=false;} else if (n===bestN) tie=true; }
  game.wolfVictim = tie ? null : best;
}
function wolfFinished(){
  resolveWolfVotes();
  nextNightStep();
}

// Procesa muertes en cadena (penas de enamorados). Devuelve lista de muertes {name, roleName, cause}
function applyDeaths(list){
  const deaths = [];
  const queue = [...list];
  while (queue.length){
    const { playerId, cause } = queue.shift();
    const p = playerById(playerId);
    if (!p || !p.alive) continue;
    p.alive = false;
    deaths.push({ playerId:p.playerId, name:p.name, roleKey:p.role, roleName:ROLE_NAMES[p.role]||'', cause });
    if (cause==='voto' && p.role==='anciano') game.elderPowersLost = true;
    // enamorado muere de pena
    if (game.cupidPair.includes(p.playerId)){
      const partner = game.cupidPair.find(id=>id!==p.playerId);
      const pp = partner && playerById(partner);
      if (pp && pp.alive) queue.push({ playerId:partner, cause:'pena' });
    }
    // cazador entra en cola de disparo (aún no se ha resuelto)
    if (p.role==='cazador' && !game.hunterShotDone) game.pendingHunters.push(p.playerId);
  }
  return deaths;
}
function deathText(deaths){
  if (!deaths.length) return 'Nadie murió esta noche.';
  return deaths.map(d=>{
    const por = d.cause==='voto' ? ' (expulsado por el pueblo)' : d.cause==='pena' ? ' (murió de pena por su enamorado)' : d.cause==='bruja' ? ' (poción de la Bruja)' : d.cause==='cazador' ? ' (disparo del Cazador)' : '';
    return `Nos dejó ${d.name}, que era ${d.roleName}${por}.`;
  }).join(' ');
}
function checkWin(){
  const alive = alivePlayers();
  if (!alive.length) return 'wolves';
  if (game.cupidPair.length===2 && alive.length===2 && game.cupidPair.every(id=>alive.some(p=>p.playerId===id))) return 'lovers';
  const w = alive.filter(p=>p.team==='lobos').length;
  if (w===0) return 'village';
  if (w >= alive.length - w) return 'wolves';
  return null;
}
function finishGame(winner){
  game.phase='game_over'; game.started=false;
  const label = winner==='wolves' ? '¡Ganan los Hombres Lobo! 🐺' : winner==='lovers' ? '¡Ganan los enamorados! 💘' : '¡Gana el Pueblo! 🌞';
  const plural = (n,a,b)=> n===1 ? a : b;
  const listNames = arr => arr.map(p=>p.name).join(', ');
  const alive = alivePlayers();
  const wolvesAlive = alive.filter(p=>p.team==='lobos');
  const villagersAlive = alive.filter(p=>p.team!=='lobos');
  const allWolves = [...players.values()].filter(p=>p.team==='lobos');
  const dead = [...players.values()].filter(p=>!p.alive);
  let explanation = '';
  if (winner==='wolves'){
    explanation = `¿Por qué? Al final quedaban ${wolvesAlive.length} ${plural(wolvesAlive.length,'lobo','lobos')} (${listNames(wolvesAlive)}) y ${villagersAlive.length} ${plural(villagersAlive.length,'persona del pueblo','personas del pueblo')}${villagersAlive.length ? ' ('+listNames(villagersAlive)+')' : ''}. En ese momento los lobos ya eran tantos como la gente del pueblo, y eso les da la victoria.`;
    if (dead.length) explanation += ` Los demás (${listNames(dead)}) murieron durante la partida.`;
  } else if (winner==='lovers'){
    explanation = `¿Por qué? ${listNames(alive)} eran los dos únicos jugadores que quedaban vivos, y estaban enamorados gracias a Cupido.`;
    if (dead.length) explanation += ` Los demás (${listNames(dead)}) murieron durante la partida.`;
  } else {
    explanation = `¿Por qué? Todos los lobos han quedado fuera de la partida: eran ${listNames(allWolves)}.`;
    if (alive.length) explanation += ` Quedan vivos: ${listNames(alive)}.`;
    if (dead.length) explanation += ` Murieron durante la partida: ${listNames(dead)}.`;
  }
  game.announcement = label + ' ' + explanation;
  const reveal = [...players.values()].map(p=>({ name:p.name, roleName:ROLE_NAMES[p.role]||'', icon:(ROLES[p.role]||{}).icon||'', team:p.team, alive:p.alive }));
  io.emit('game_over', { winner, winnerLabel:label, explanation, rolesReveal:reveal });
  hablar((winner==='wolves' ? 'La partida ha terminado. Ganan los hombres lobo. Enhorabuena, lobos escondidos. ' : winner==='lovers' ? 'La partida ha terminado. Ganan los dos enamorados. ' : 'La partida ha terminado. Gana el pueblo. Todos podéis ver quién era quién. ') + explanation);
  emitPhase(); emitHostState(); emitLobby();
}
function afterHunter(announcementExtra){
  if (game.pendingHunters.length) return startHunterPhase();
  const winner = checkWin();
  if (winner) return finishGame(winner);
  if (game.afterHunter==='day'){ startDayVote(announcementExtra); }
  else if (game.afterHunter==='night'){ game.night++; game.day++; startNight(); }
  else { startDayVote(announcementExtra); }
  game.afterHunter = null;
}
function startHunterPhase(){
  const hunterId = game.pendingHunters.shift();
  game.phase='hunter'; game.acted=new Set([hunterId+'-pending']);
  game.currentHunterId = hunterId;
  emitPhase(); emitSelfStates();
  hablar('El cazador ha caído. Tiene un último disparo: elige a quién te llevas contigo.');
  const h = playerById(hunterId);
  if (h) actionReq(h, { phase:'hunter', title:'¡Cazador, tu último disparo! 🏹', text:'Has caído, pero aún puedes elegir a un jugador vivo para llevártelo contigo.', targets: alivePlayers().map(p=>({playerId:p.playerId,name:p.name})) });
}
function resolveDawn(){
  const deathsToProcess = [];
  const victim = game.wolfVictim ? playerById(game.wolfVictim) : null;
  let converted = null;
  if (victim && victim.alive){
    const protectedNow = game.protectedId === victim.playerId;
    if (game.alfaConvertChoice && !game.alfaUsed && byRole('alfa') && byRole('alfa').alive && victim.team!=='lobos' && !protectedNow){
      victim.team='lobos'; victim.role='lobo'; game.alfaUsed=true; converted=victim;
      sendRole(victim);
    } else if (!protectedNow && !game.witchSaveChoice){
      if (victim.role==='anciano' && !game.ancianoHitUsed){
        game.ancianoHitUsed = true; // sobrevive en secreto
      } else {
        deathsToProcess.push({ playerId:victim.playerId, cause:'lobos' });
      }
    }
  }
  if (game.witchKillTarget){
    const t = playerById(game.witchKillTarget);
    if (t && t.alive && t!==converted) deathsToProcess.push({ playerId:t.playerId, cause:'bruja' });
  }
  game.lastProtectedId = game.protectedId;
  const deaths = applyDeaths(deathsToProcess);
  game.lastDeaths = deaths;
  game.phase='dawn';
  let msg = deaths.length ? `☀️ Amanece. ${deathText(deaths)}` : '☀️ Amanece. Nadie murió esta noche. ¡Buen trabajo, pueblo!';
  if (game.elderPowersLost && deaths.some(d=>d.cause==='voto' && d.roleKey==='anciano')) msg += ' El Anciano ha muerto por votación: el pueblo pierde sus poderes especiales.';
  game.announcement = msg;
  emitPhase(); emitSelfStates(); sendAllRoles();
  hablar(deaths.length ? `¡Amanece en el pueblo! Todos pueden abrir los ojos. ${deathText(deaths)}` : '¡Amanece en el pueblo! Todos pueden abrir los ojos. Nadie murió esta noche.');
  game.afterHunter='day';
  setTimeout(()=>{ if (game.phase==='dawn') afterHunter(); }, paceMs('dawn'));
}
function startDayVote(extra){
  if (extra) game.announcement = extra;
  game.phase='day'; game.dayVotes={}; game.acted=new Set();
  emitPhase(); emitSelfStates();
  hablar('Es hora de debatir y votar en el pueblo. Hablad, escuchad y luego votad desde vuestros teléfonos.');
  for (const p of alivePlayers()){
    actionReq(p, { phase:'day', title:'Debate y votación 🗳️', text:'Hablad en voz alta. Cuando estéis listos, vota a quién quieres expulsar del pueblo (o pasa tu voto).',
      targets: alivePlayers().filter(x=>x.playerId!==p.playerId).map(x=>({playerId:x.playerId,name:x.name})) });
  }
}
function resolveDayVote(){
  const votes = Object.values(game.dayVotes || {}).filter(Boolean);
  let expelled=null, tie=false;
  if (votes.length){
    const tally={}; for (const v of votes) tally[v]=(tally[v]||0)+1;
    let bestN=-1;
    for (const [id,n] of Object.entries(tally)){ if(n>bestN){bestN=n;expelled=id;tie=false;} else if(n===bestN) tie=true; }
    if (tie) expelled=null;
  }
  const deaths = expelled ? applyDeaths([{playerId:expelled, cause:'voto'}]) : [];
  game.lastDeaths = deaths;
  let msg = expelled ? `🗳️ El pueblo ha expulsado a ${playerById(expelled).name}. ${deathText(deaths)}` : '🗳️ El pueblo no ha expulsado a nadie esta vez.';
  if (game.elderPowersLost && deaths.some(d=>d.cause==='voto' && d.roleKey==='anciano')) msg += ' El Anciano ha muerto por votación: el pueblo pierde sus poderes especiales.';
  game.announcement = msg;
  emitPhase(); emitSelfStates(); sendAllRoles();
  hablar(expelled ? `El pueblo ha decidido expulsar a ${playerById(expelled).name}. ${deathText(deaths)}` : 'El pueblo no ha expulsado a nadie esta vez.');
  game.afterHunter='night';
  setTimeout(()=>{ if (['day','dawn'].includes(game.phase) || game.phase==='day_resolved') afterHunter(); }, paceMs('dawn'));
  game.phase='day_resolved';
}

// ---------------- Comienzo de partida ----------------
function startGame(){
  const errs = validateConfig();
  if (errs.length){ io.emit('error_msg', { text:errs[0] }); if (hostSocketId) io.to(hostSocketId).emit('error_msg',{text:errs[0]}); emitLobby(); return; }
  const ids = [...players.keys()];
  // barajar jugadores
  for (let i=ids.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [ids[i],ids[j]]=[ids[j],ids[i]]; }
  const pool = [];
  if (config.alfa){ pool.push('alfa'); for(let i=1;i<config.wolves;i++) pool.push('lobo'); }
  else for(let i=0;i<config.wolves;i++) pool.push('lobo');
  for (const k of SPECIAL_KEYS) if (config[k]) pool.push(k);
  if (config.anciano) pool.push('anciano');
  while (pool.length < ids.length) pool.push('aldeano');
  pool.length = ids.length;

  game = newGame();
  game.started = true;
  if (manualMode){
    for (const pid of Object.keys(manualAssignments)){
      const p = playerById(pid);
      if (p && ROLES[manualAssignments[pid]]){
        p.role = manualAssignments[pid]; p.team = ROLES[p.role].team; p.alive = true;
      }
    }
  } else {
    ids.forEach((pid, idx)=>{
      const p = playerById(pid);
      p.role = pool[idx]; p.team = ROLES[p.role].team; p.alive = true;
    });
  }
  const assignedWolves = [...players.values()].filter(p=>p.team==='lobos').length;
  game.seerUsesLeft = config.seerUsesMode==='unlimited' ? Infinity
    : config.seerUsesMode==='fixed' ? clampInt(config.seerUses,1,10,1)
    : assignedWolves;
  game.witchSaveLeft = clampInt(config.witchLifePotions,0,5,1);
  game.witchKillLeft = clampInt(config.witchDeathPotions,0,5,1);
  io.emit('game_info', gameInfo());
  sendAllRoles(); emitSelfStates();
  hablar('La partida comienza. Cada jugador, mirad vuestro teléfono en secreto: ahí está vuestro papel. Mantenedlo pulsado para verlo, sin que nadie mire. Tenéis unos segundos para mirarlo con calma.');
  game.night=1; game.day=1;
  setTimeout(()=>startNight(), clampInt(config.revealSeconds,5,60,20)*1000);
  game.phase='lobby'; game.announcement='🎭 Los papeles se han repartido. Mira el tuyo en secreto manteniendo pulsada la cubierta, con calma: la noche empieza en unos segundos.';
  emitPhase(); emitLobby();
}

// ---------------- Saltar fase (organizador) ----------------
function skipPhase(){
  if (!game.started && game.phase!=='lobby') return;
  switch(game.phase){
    case 'cupid': case 'protector': case 'seer': case 'nina': nextNightStep(); break;
    case 'wolves': wolfFinished(); break;
    case 'witch': nextNightStep(); break;
    case 'hunter': {
      game.hunterShotDone=true; game.currentHunterId=null;
      afterHunter(game.announcement); break; }
    case 'day': resolveDayVote(); break;
    case 'night_intro': case 'dawn': case 'day_resolved':
      if (game.phase==='night_intro') nextNightStep(); else afterHunter(); break;
    default: break;
  }
}

// ---------------- Socket.IO ----------------
io.on('connection', (socket)=>{
  socket.emit('lobby_update', { players:publicList(), config, phase:game.phase, errors:validateConfig(), info:gameInfo(), hostConnected:!!hostSocketId });
  if (game.started) socket.emit('game_info', gameInfo());
  emitPhaseTo(socket);

  socket.on('host_join', ()=>{
    hostSocketId = socket.id; socket.isHost = true;
    emitHostState(); emitLobby();
  });

  socket.on('join_room', ({ playerId, name }={})=>{
    name = String(name||'').trim().slice(0,20);
    if (!name){ socket.emit('error_msg',{text:'Escribe un nombre para entrar al pueblo.'}); return; }
    if (!playerId){ socket.emit('error_msg',{text:'Falta tu código de jugador. Recarga la página e inténtalo de nuevo.'}); return; }
    const duplicate = [...players.values()].find(p=>p.playerId!==playerId && p.name.toLowerCase()===name.toLowerCase());
    if (duplicate){ socket.emit('error_msg',{text:`El nombre «${name}» ya está en el pueblo. Elige otro, por ejemplo «${name} 2».`}); return; }
    let p = players.get(playerId);
    if (p){
      p.name = name; p.socketId = socket.id; p.connected = true;
    } else {
      if (game.started){ socket.emit('error_msg',{text:'La partida ya ha empezado. Espera a que termine para entrar en la siguiente.'}); return; }
      p = { playerId, name, socketId:socket.id, connected:true, alive:true, role:null, team:null };
      players.set(playerId, p);
    }
    socketPlayer.set(socket.id, playerId);
    socket.emit('join_ok', { playerId, name });
    if (p.role) sendRole(p);
    emitSelfStates(); emitLobby();
    if (pendingActions.has(playerId)) socket.emit('action_request', pendingActions.get(playerId));
  });

  socket.on('request_state', ()=>{
    const pid = socketPlayer.get(socket.id);
    const p = pid && playerById(pid);
    if (p && p.role) sendRole(p);
    if (p) socket.emit('self_state', { playerId:p.playerId, name:p.name, alive:p.alive, inGame:game.started, roleKey:p.role, team:p.team });
    socket.emit('lobby_update', { players:publicList(), config, phase:game.phase, errors:validateConfig(), info:gameInfo(), hostConnected:!!hostSocketId });
    emitPhaseTo(socket);
    if (game.started) socket.emit('game_info', gameInfo());
    if (p && pendingActions.has(p.playerId)) socket.emit('action_request', pendingActions.get(p.playerId));
  });

  socket.on('leave_room', ()=>{
    const pid = socketPlayer.get(socket.id);
    if (pid && !game.started){ players.delete(pid); socketPlayer.delete(socket.id); }
    emitLobby();
  });

  socket.on('update_roles_config', (newCfg)=>{
    if (socket.id!==hostSocketId) return;
    if (game.phase!=='lobby' && game.started) return;
    if (newCfg){
      config.wolves = Math.max(0, Math.min(6, parseInt(newCfg.wolves)||1));
      for (const k of ['alfa',...SPECIAL_KEYS,'anciano']) config[k] = !!newCfg[k];
      if (config.alfa && config.wolves<1) config.wolves=1;
      if (['slow','normal','fast'].includes(newCfg.pace)) config.pace = newCfg.pace;
      config.revealSeconds = clampInt(newCfg.revealSeconds, 5, 60, config.revealSeconds);
      config.seerStartNight = clampInt(newCfg.seerStartNight, 1, 4, config.seerStartNight);
      config.witchStartNight = clampInt(newCfg.witchStartNight, 1, 3, config.witchStartNight);
      config.protectorStartNight = clampInt(newCfg.protectorStartNight, 1, 3, config.protectorStartNight);
      if (['wolves','fixed','unlimited'].includes(newCfg.seerUsesMode)) config.seerUsesMode = newCfg.seerUsesMode;
      config.seerUses = clampInt(newCfg.seerUses, 1, 10, config.seerUses);
      config.witchLifePotions = clampInt(newCfg.witchLifePotions, 0, 5, config.witchLifePotions);
      config.witchDeathPotions = clampInt(newCfg.witchDeathPotions, 0, 5, config.witchDeathPotions);
    }
    emitLobby();
  });

  socket.on('update_manual_roles', (data={})=>{
    if (socket.id!==hostSocketId || game.started) return;
    if (typeof data.manualMode==='boolean') manualMode = data.manualMode;
    if (data.assignments && typeof data.assignments==='object'){
      const clean = {};
      for (const [pid, role] of Object.entries(data.assignments)){
        if (players.has(pid) && ROLES[role]) clean[pid] = role;
      }
      manualAssignments = clean;
    }
    emitLobby();
  });

  socket.on('recommended_roles', ()=>{
    if (socket.id!==hostSocketId) return;
    recommended(); emitLobby();
  });

  socket.on('start_game', ()=>{ if (socket.id===hostSocketId) startGame(); });

  socket.on('kick_player', ({ playerId }={})=>{
    if (socket.id!==hostSocketId || game.started) return;
    const p = playerById(playerId); if (!p) return;
    if (p.socketId){ io.to(p.socketId).emit('kicked', { text:'El organizador te ha sacado de la sala. Entra de nuevo con el nombre correcto.' }); }
    players.delete(playerId);
    delete manualAssignments[playerId];
    emitLobby();
  });

  socket.on('reset_game', ()=>{
    if (socket.id!==hostSocketId) return;
    game = newGame();
    for (const p of players.values()){ p.role=null; p.team=null; p.alive=true; }
    hablar('La partida se ha reiniciado. Volved a la sala de espera.');
    emitPhase(); emitSelfStates(); emitLobby();
  });

  socket.on('skip_phase', ()=>{ if (socket.id===hostSocketId) skipPhase(); });
  socket.on('repeat_narration', ()=>{ if (socket.id===hostSocketId && game.lastNarration) hablar(game.lastNarration); });

  socket.on('role_action', (data={})=>{
    const pid = socketPlayer.get(socket.id);
    const p = pid && playerById(pid);
    if (!p || !game.started) return;
    pendingActions.delete(p.playerId);
    const { action, targetId, targetId2, choice, convert } = data;
    const target = targetId ? playerById(targetId) : null;

    if (action==='cupid_link'){
      if (game.phase!=='cupid' || p.role!=='cupido' || !p.alive || game.acted.has(p.playerId)) return;
      const t2 = targetId2 ? playerById(targetId2) : null;
      if (!target || !t2 || !target.alive || !t2.alive || targetId===targetId2){ socket.emit('error_msg',{text:'Elige a dos personas distintas que estén vivas.'}); return; }
      game.cupidPair=[targetId,targetId2]; game.acted.add(p.playerId);
      resultMsg(p,'💘 Enamorados','Has enamorado a '+target.name+' y a '+t2.name+'. Nadie lo sabe.');
      nextNightStep();
    }
    else if (action==='protector_save'){
      if (game.phase!=='protector' || p.role!=='protector' || !p.alive || game.acted.has(p.playerId)) return;
      if (!target || !target.alive){ socket.emit('error_msg',{text:'Elige a un jugador vivo.'}); return; }
      if (targetId===game.lastProtectedId){ socket.emit('error_msg',{text:'No puedes proteger a la misma persona dos noches seguidas.'}); return; }
      game.protectedId=targetId; game.acted.add(p.playerId);
      resultMsg(p,'🛡️ Protegido','Esta noche proteges a '+target.name+'.');
      nextNightStep();
    }
    else if (action==='seer_inspect'){
      if (game.phase!=='seer' || p.role!=='vidente' || !p.alive || game.acted.has(p.playerId)) return;
      if (!target || !target.alive || targetId===p.playerId){ socket.emit('error_msg',{text:'Elige a un jugador vivo (que no seas tú).'}); return; }
      game.acted.add(p.playerId);
      if (isFinite(game.seerUsesLeft)) game.seerUsesLeft--;
      const leftText = game.seerUsesLeft===Infinity ? '' : game.seerUsesLeft>0 ? ` Te quedan ${game.seerUsesLeft} ${game.seerUsesLeft===1?'visión':'visiones'}.` : ' Era tu última visión: ya no podrás espiar más esta partida.';
      resultMsg(p,'🔮 Tu visión', target.name + (target.team==='lobos' ? ' ES un Hombre Lobo. 🐺' : ' es del Pueblo. No es un lobo.') + leftText);
      nextNightStep();
    }
    else if (action==='wolf_vote'){
      if (game.phase!=='wolves' || p.team!=='lobos' || !p.alive || game.acted.has(p.playerId)) return;
      if (!target || !target.alive || target.team==='lobos'){ socket.emit('error_msg',{text:'Elige a una persona del pueblo (no a un compañero lobo).'}); return; }
      game.wolfVotes[p.playerId]=targetId; game.acted.add(p.playerId);
      if (p.role==='alfa' && convert && !game.alfaUsed) game.alfaConvertChoice=true;
      resultMsg(p,'🐺 Voto guardado','Has votado a '+target.name+'. Espera en silencio a que voten los demás lobos.');
      if (wolvesAlive().every(w=>game.acted.has(w.playerId))) wolfFinished();
    }
    else if (action==='nina_ack'){
      if (game.phase!=='nina' || p.role!=='nina' || game.acted.has(p.playerId)) return;
      game.acted.add(p.playerId); nextNightStep();
    }
    else if (action==='witch_action'){
      if (game.phase!=='witch' || p.role!=='bruja' || !p.alive || game.acted.has(p.playerId)) return;
      if (choice==='save'){
        if (game.witchSaveLeft<=0 || !game.wolfVictim){ socket.emit('error_msg',{text:'Ya no te queda Poción de Vida, o no hay víctima esta noche.'}); return; }
        game.witchSaveChoice=true; game.witchSaveLeft--;
        resultMsg(p,'🧪 Poción de Vida','Has salvado a '+playerById(game.wolfVictim).name+'.'+(game.witchSaveLeft>0?` Te quedan ${game.witchSaveLeft} ${game.witchSaveLeft===1?'poción':'pociones'} de Vida.`:' Era tu última Poción de Vida.'));
      } else if (choice==='kill'){
        if (game.witchKillLeft<=0){ socket.emit('error_msg',{text:'Ya no te queda Poción de Muerte.'}); return; }
        if (!target || !target.alive){ socket.emit('error_msg',{text:'Elige a un jugador vivo para la Poción de Muerte.'}); return; }
        game.witchKillTarget=targetId; game.witchKillLeft--;
        resultMsg(p,'🧪 Poción de Muerte','Has usado la Poción de Muerte contra '+target.name+'.'+(game.witchKillLeft>0?` Te quedan ${game.witchKillLeft} ${game.witchKillLeft===1?'poción':'pociones'} de Muerte.`:' Era tu última Poción de Muerte.'));
      } else {
        resultMsg(p,'🧪 Sin pociones','Esta noche no usas ninguna poción.');
      }
      game.acted.add(p.playerId); nextNightStep();
    }
    else if (action==='hunter_shoot'){
      if (game.phase!=='hunter' || p.role!=='cazador' || game.currentHunterId!==p.playerId || game.hunterShotDone) return;
      const deaths=[];
      if (target && target.alive && targetId!==p.playerId) deaths.push({playerId:targetId,cause:'cazador'});
      game.hunterShotDone=true; game.currentHunterId=null;
      const applied = applyDeaths(deaths);
      game.announcement = (game.announcement||'') + (applied.length ? ` El Cazador disparó a ${applied[0].name}.` : ' El Cazador no disparó a nadie.');
      resultMsg(p,'🏹 Disparo hecho','Tu disparo ya está hecho. Ahora observa en silencio.');
      emitPhase(); emitSelfStates(); sendAllRoles();
      hablar(applied.length ? `El cazador disparó a ${applied[0].name}.` : 'El cazador decidió no disparar.');
      setTimeout(()=>afterHunter(), paceMs('hunter'));
    }
    else if (action==='day_vote'){
      if (game.phase!=='day' || !p.alive || game.acted.has(p.playerId)) return;
      if (targetId && (!target || !target.alive || targetId===p.playerId)){ socket.emit('error_msg',{text:'Vota a un jugador vivo (que no seas tú), o pulsa «No votar / Pasar».'}); return; }
      game.dayVotes[p.playerId]=targetId||null; game.acted.add(p.playerId);
      resultMsg(p,'🗳️ Voto guardado', target ? 'Has votado a '+target.name+'.' : 'Has decidido no votar a nadie.');
      if (alivePlayers().every(x=>game.acted.has(x.playerId))) resolveDayVote();
    }
  });

  socket.on('disconnect', ()=>{
    if (socket.id===hostSocketId) hostSocketId=null;
    const pid = socketPlayer.get(socket.id);
    socketPlayer.delete(socket.id);
    if (pid){
      const p = playerById(pid);
      if (p){
        // No se borra al jugador: si bloquea el móvil o pierde la Wi-Fi un momento,
        // al volver su teléfono recupera su sitio y su papel. Solo sale si el
        // organizador lo saca de la sala en la espera.
        p.connected=false; p.socketId=null;
      }
    }
    emitLobby();
  });
});
function emitPhaseTo(socket){
  socket.emit('phase_change', { phase:game.phase, phaseLabel:phaseLabel(), message:phaseMessage(), night:game.night, day:game.day, announcement:game.announcement, isNight:['cupid','protector','seer','wolves','nina','witch','night_intro'].includes(game.phase) });
}

server.listen(PORT, '0.0.0.0', ()=>{
  console.log(`\n  🐺 El Lobo / Pueblo Duerme`);
  console.log(`  En este ordenador:  http://localhost:${PORT}/`);
  console.log(`  En los móviles:      ${LAN_URL}`);
  console.log(`  Pantalla del organizador: http://localhost:${PORT}/organizador\n`);
});
