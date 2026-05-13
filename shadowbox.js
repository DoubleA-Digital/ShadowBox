// ================================================================
// SHADOW BOX — Client game logic, network, UI wiring, audio.
// Pairs with arena.js (canvas renderer) and styles.css.
// ================================================================
'use strict';

// ---------- Constants ----------
const COLORS = {
  crimson: '#ff2a3c',
  cyan:    '#22e6ff',
  gold:    '#ffb838',
  emerald: '#37d27c',
  violet:  '#a780ff',
  rose:    '#ff7aa8',
};
const DIRS = ['up','down','left','right'];
const DIR_ARROW = { up:'↑', down:'↓', left:'←', right:'→' };
const TAUNT_LABEL = ['SHRUG', 'SLASH', 'DANCE'];
const TAUNT_GLYPH = ['🤷', '✋', '💃'];

function computeWsUrl() {
  const p = new URLSearchParams(location.search);
  if (p.get('server')) return p.get('server');
  const host = location.hostname || 'localhost';
  if (location.protocol === 'https:') return 'wss://' + host;
  return 'ws://' + host + ':3001';
}
const WS_URL = computeWsUrl();
const DEMO = new URLSearchParams(location.search).has('demo');

// ---------- State ----------
const state = {
  ws: null,
  side: null,
  roomCode: null,
  myName: null,
  myColor: null,
  players: [null, null],
  spectators: 0,
  phase: null,
  round: 1,
  exchange: 0,
  swiper: null,
  scores: { left:0, right:0 },
  swiperUsedDirs: [],
  myInput: null,
  locked: false,
  streaks: { left:0, right:0 },
  mindset: { left:50, right:50 },
  tauntsLeft: 3,
  patternHistory: { left:[], right:[] },
  settings: { roundsToWin:3, timerMs:3000, taunts:true, patternTracker:true },
  muted: false,
  spectator: false,
  phaseEndsAt: 0,
  phaseTimeLimit: 0,
  isHost: false,
};

// ---------- DOM helpers ----------
function $(s) { return document.querySelector(s); }
function $$(s) { return document.querySelectorAll(s); }
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function showScreen(name) {
  $$('.screen').forEach(s => s.classList.remove('active'));
  const el = document.getElementById('screen-' + name);
  if (el) el.classList.add('active');
  if (name === 'game') {
    const c = document.querySelector('#screen-game canvas');
    if (c) c.classList.remove('clutch-tint');
    if (window.Arena) window.Arena.clearClutch();
  }
}

// ---------- Network ----------
function connect(onReady, onFail) {
  if (DEMO) { onReady && onReady(); return; }
  if (state.ws && state.ws.readyState === WebSocket.OPEN) { onReady && onReady(); return; }
  if (state.ws && state.ws.readyState === WebSocket.CONNECTING) {
    const prev = state.ws.onopen;
    state.ws.onopen = (e) => { if (prev) prev(e); if (onReady) onReady(); };
    return;
  }
  let ws;
  try { ws = new WebSocket(WS_URL); }
  catch (err) { console.error('WS construction failed', err); if (onFail) onFail(); return; }
  state.ws = ws;
  let opened = false;
  ws.onopen = () => { opened = true; if (onReady) onReady(); };
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } handleServer(m); };
  ws.onerror = (err) => { console.error('WS error', WS_URL, err); if (!opened && onFail) onFail(); };
  ws.onclose = () => {
    if (!opened && onFail) onFail();
    if (state.roomCode && !DEMO) setTimeout(() => { if (state.roomCode) connect(); }, 1500);
  };
}
function wsSend(obj) {
  if (DEMO) { Demo.recv(obj); return; }
  if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify(obj));
}

// ---------- Server message handler ----------
function handleServer(msg) {
  switch (msg.type) {
    case 'joined':
      state.side = msg.side;
      state.roomCode = msg.roomCode;
      state.spectator = !!msg.spectator;
      showScreen('lobby');
      $('#lobby-code').textContent = state.roomCode;
      break;
    case 'room_state': {
      state.players = msg.players;
      state.settings = msg.settings;
      const me = msg.players.find(p => p && p.side === state.side);
      if (me) state.isHost = !!me.isHost;
      renderLobby();
      break;
    }
    case 'game_start':
      state.round = msg.round || 1;
      state.scores = { left:0, right:0 };
      state.streaks = { left:0, right:0 };
      state.mindset = { left:50, right:50 };
      state.tauntsLeft = 3;
      state.patternHistory = { left:[], right:[] };
      if (state.players[0] && window.Arena) window.Arena.setFighterColor('left',  state.players[0].color);
      if (state.players[1] && window.Arena) window.Arena.setFighterColor('right', state.players[1].color);
      if (window.Arena) { window.Arena.setFighterState('left','idle'); window.Arena.setFighterState('right','idle'); }
      showScreen('game');
      renderHUD();
      flashCenter('FIGHT', 'BEGIN ROUND 1', 'fight');
      AUD.bell();
      break;
    case 'phase':
      state.phase = msg.phase;
      state.round = msg.round || state.round;
      state.exchange = msg.exchange || 0;
      state.swiper = msg.swiper;
      state.swiperUsedDirs = msg.swiperUsedDirs || [];
      state.mindset = msg.mindset || state.mindset;
      state.streaks = msg.streaks || state.streaks;
      state.phaseTimeLimit = msg.timeLimit;
      state.phaseEndsAt = Date.now() + msg.timeLimit;
      state.myInput = null;
      state.locked = false;
      renderHUD();
      renderInputPanel();
      setPhaseLabel(msg.phase);
      break;
    case 'rps_result':
      flashCenter(
        msg.winner === 'tie' ? 'TIE' : (msg.winner === state.side ? 'ATTACKER' : 'DEFENDER'),
        msg.winner === 'tie' ? 'RUN IT BACK' : (msg.winner === state.side ? 'YOU STRIKE' : 'BRACE YOURSELF')
      );
      AUD.rpsReveal();
      break;
    case 'exchange_result':
      handleExchangeResult(msg);
      break;
    case 'round_result':
      handleRoundResult(msg);
      break;
    case 'match_result':
      handleMatchResult(msg);
      break;
    case 'chat':
      addChat(msg.from, msg.text);
      break;
    case 'taunt':
      if (window.Arena) window.Arena.setFighterState(msg.side, 'taunt_' + msg.tauntType, 1200);
      AUD.taunt(msg.tauntType);
      if (msg.side === state.side) {
        state.tauntsLeft = msg.tauntsLeft;
        $('#taunt-count').textContent = state.tauntsLeft;
      }
      break;
    case 'spectator_join': {
      state.spectators = msg.count;
      const sc = $('#spec-count');
      if (msg.count > 0) { sc.style.display = 'block'; sc.textContent = msg.count + ' SPECTATOR' + (msg.count>1?'S':'') + ' WATCHING'; }
      else sc.style.display = 'none';
      break;
    }
    case 'timeout':
      flashCenter('TIMEOUT', 'AUTO-PICK ENGAGED');
      break;
    case 'error':
      alert(msg.msg || 'Server error');
      break;
  }
}

function setPhaseLabel(phase) {
  const el = $('#phase-label');
  el.classList.remove('strike', 'dodge', 'read');
  if (phase === 'rps') { el.textContent = 'READ'; el.classList.add('read'); }
  else if (phase === 'swipe') {
    if (state.swiper === state.side) { el.textContent = 'STRIKE'; el.classList.add('strike'); }
    else { el.textContent = 'DODGE'; el.classList.add('dodge'); }
  } else el.textContent = '—';
}

function handleExchangeResult(msg) {
  const swiper = msg.swiper;
  const dodger = swiper === 'left' ? 'right' : 'left';
  state.swiperUsedDirs = msg.swiperUsedDirs || [];
  state.mindset = msg.mindset || state.mindset;
  state.streaks[swiper] = msg.hit ? msg.streak : 0;

  state.patternHistory[swiper].push(msg.swiperDir);
  state.patternHistory[dodger].push(msg.dodgerDir);
  if (state.patternHistory[swiper].length > 5) state.patternHistory[swiper].shift();
  if (state.patternHistory[dodger].length > 5) state.patternHistory[dodger].shift();

  if (window.Arena) {
    window.Arena.setFighterState(swiper, 'swipe_' + msg.swiperDir, 600);
    window.Arena.setFighterState(dodger, 'dodge_' + msg.dodgerDir, 600);
  }

  setTimeout(() => {
    const swiperColor = (state.players[swiper === 'left' ? 0 : 1] || {}).color || COLORS.crimson;
    if (msg.hit) {
      if (window.Arena) {
        window.Arena.setFighterState(dodger, 'hit', 600);
        window.Arena.shake(Math.min(22, 6 + msg.streak * 3));
        window.Arena.spawnImpactParticles(swiper, swiperColor);
      }
      flashOverlay('rgba(255,42,60,0.28)');
      spawnImpactText(swiper, msg.streak);
      if (msg.streak >= 3) AUD.hitStreak3();
      else if (msg.streak === 2) AUD.hitStreak2();
      else AUD.hit();
    } else {
      if (window.Arena) window.Arena.setFighterState(swiper, 'miss', 600);
      flashOverlay('rgba(34,230,255,0.18)');
      spawnImpactText(null, 0, true);
      AUD.miss();
    }
  }, 260);

  renderHUD();
}

function handleRoundResult(msg) {
  state.scores = msg.scores;
  state.mindset = msg.mindset || state.mindset;
  state.streaks = { left:0, right:0 };
  const winner = msg.winner;
  const loser = winner === 'left' ? 'right' : 'left';
  if (window.Arena) {
    window.Arena.setFighterState(winner, 'win_round', 2500);
    window.Arena.setFighterState(loser, 'lose_round', 2500);
  }
  flashCenter(
    winner === state.side ? 'ROUND WIN' : 'ROUND LOST',
    winner === state.side ? 'KEEP COMPOSURE' : 'RESET YOUR READ'
  );
  AUD.roundWin();
  AUD.bell();

  const myScore = state.scores[state.side];
  const oppScore = state.scores[state.side === 'left' ? 'right' : 'left'];
  if (winner === state.side) {
    if (oppScore >= 2 && myScore === 1) setTimeout(() => flashCenter('COMEBACK!', 'AGAINST THE ROPES'), 1500);
    if (oppScore >= 2 && myScore === 2) {
      setTimeout(() => flashCenter('CLUTCH MODE', 'ONE TO WIN', 'victory'), 1500);
      const c = document.querySelector('#screen-game canvas');
      if (c) c.classList.add('clutch-tint');
      if (window.Arena) window.Arena.setClutch(state.side);
    }
  }
  renderHUD();
}

function handleMatchResult(msg) {
  state.scores = msg.scores;
  if (window.Arena) {
    window.Arena.setFighterState(msg.winner, 'win_match', 3000);
    window.Arena.setFighterState(msg.winner === 'left' ? 'right' : 'left', 'lose_round', 3000);
  }
  AUD.matchWin();
  flashCenter(
    msg.winner === state.side ? 'VICTORY' : 'DEFEAT',
    msg.winner === state.side ? 'YOU READ THEM' : 'OUTREAD',
    msg.winner === state.side ? 'victory' : 'defeat'
  );
  setTimeout(() => { showScreen('result'); renderResult(msg); }, 3000);
}

function flashCenter(text, sub, kind) {
  const el = $('#center-msg');
  el.className = 'center-msg';
  if (kind) el.classList.add(kind);
  el.innerHTML = escapeHtml(text) + (sub ? '<span class="sub">' + escapeHtml(sub) + '</span>' : '');
  void el.offsetWidth;
  el.classList.add('show');
}
function flashOverlay(color) {
  const el = $('#flash-overlay');
  el.style.background = color;
  setTimeout(() => { el.style.background = 'transparent'; }, 200);
}

// ---------- Comic-style impact text ----------
const IMPACT_WORDS = ['POW!', 'BAM!', 'WHACK!', 'CRACK!', 'THUMP!', 'SOCK!'];
const IMPACT_STREAK = ['BOOM!!', 'SMASH!!', 'KO-COMING!!'];
function spawnImpactText(side, streak, miss) {
  const layer = $('#impact-layer');
  if (!layer) return;
  const w = window.innerWidth, h = window.innerHeight;
  const cx = side === 'left' ? w * 0.62 : (side === 'right' ? w * 0.38 : w * 0.5);
  const cy = h * 0.42;
  const el = document.createElement('div');
  el.className = 'impact';
  const word = miss ? 'WHIFF!' : (streak >= 2 ? IMPACT_STREAK[Math.min(streak - 2, IMPACT_STREAK.length - 1)] : IMPACT_WORDS[Math.floor(Math.random() * IMPACT_WORDS.length)]);
  const colors = miss ? ['#22e6ff', '#0aa5c2'] : ['#ffd34a', '#ff2a3c'];
  el.style.left = cx + 'px';
  el.style.top = cy + 'px';
  el.style.color = colors[0];
  el.style.background = 'linear-gradient(180deg,' + colors[0] + ',' + colors[1] + ')';
  el.style.webkitBackgroundClip = 'text';
  el.style.backgroundClip = 'text';
  el.style.webkitTextFillColor = 'transparent';
  el.innerHTML = '<span class="word">' + word + '</span>';
  layer.appendChild(el);
  setTimeout(() => el.remove(), 950);
}

// ---------- Lobby ----------
function renderLobby() {
  for (let i = 0; i < 2; i++) {
    const p = state.players[i];
    const root = $('#tape-card-' + (i === 0 ? 'l' : 'r'));
    if (!root) continue;
    if (!p) {
      root.className = 'tape-card empty ' + (i === 0 ? '' : 'right');
      root.innerHTML =
        'WAITING<br/>' +
        '<span class="pulse">FOR CHALLENGER…</span>';
      continue;
    }
    const sideCls = i === 0 ? '' : 'right';
    root.className = 'tape-card ' + sideCls;
    root.style.setProperty('--col', p.color);
    root.innerHTML =
      '<div class="stripe" style="background:' + p.color + '"></div>' +
      '<div class="tape-portrait" style="--col:' + p.color + '">' + boxerSVG() + '</div>' +
      '<div class="tape-name">' + escapeHtml(p.name) + '</div>' +
      '<div class="tape-meta">' +
        (p.connected ? '<span class="chip live">LIVE</span>' : '<span class="chip">OFFLINE</span>') +
        (p.isHost ? '<span class="chip host">HOST</span>' : '') +
        '<span class="chip">' + (i === 0 ? 'RED CORNER' : 'BLUE CORNER') + '</span>' +
      '</div>' +
      '<div class="tape-stats">' +
        '<div class="line"><span>HEIGHT</span><span>' + statForName(p.name, 0) + '</span></div>' +
        '<div class="line"><span>REACH</span><span>' + statForName(p.name, 1) + '</span></div>' +
        '<div class="line"><span>RECORD</span><span>' + statForName(p.name, 2) + '</span></div>' +
        '<div class="line"><span>STYLE</span><span>' + statForName(p.name, 3) + '</span></div>' +
      '</div>' +
      '<div class="tape-ready ' + (p.ready ? 'ready' : '') + '">' + (p.ready ? 'READY' : 'NOT READY') + '</div>';
  }
  $('#tape-bo').textContent = 'BO' + (state.settings.roundsToWin * 2 - 1);
  $('#lobby-code').textContent = state.roomCode || '----';

  const bothReady = state.players[0] && state.players[1] && state.players[0].ready && state.players[1].ready;
  $('#lobby-start').disabled = !(state.isHost && bothReady);
  $('#lobby-start').style.display = state.isHost ? '' : 'none';
  $('#lobby-ready').style.display = state.spectator ? 'none' : '';

  const me = state.players.find(p => p && p.side === state.side);
  $('#lobby-ready').textContent = (me && me.ready) ? 'UNREADY' : 'READY UP';
}

// Pseudo-random stable "fight card" stats keyed off name
function statForName(name, kind) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  if (kind === 0) {
    const ft = 5 + (h % 2); const inch = h % 12;
    return ft + "' " + inch + '"';
  }
  if (kind === 1) {
    return (68 + (h % 14)) + '" REACH';
  }
  if (kind === 2) {
    const w = 4 + ((h >> 3) % 18);
    const l = ((h >> 7) % 9);
    const d = ((h >> 11) % 4);
    return w + '-' + l + '-' + d;
  }
  if (kind === 3) {
    const styles = ['SOUTHPAW', 'ORTHODOX', 'COUNTER-PUNCHER', 'SWARMER', 'OUT-BOXER', 'SLUGGER'];
    return styles[h % styles.length];
  }
  return '—';
}

function addChat(from, text) {
  const log = $('#chat-log');
  if (!log) return;
  const div = document.createElement('div');
  div.className = 'chat-msg';
  div.innerHTML = '<span class="who">' + escapeHtml(from) + ':</span>' + escapeHtml(text);
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

// ---------- HUD ----------
function renderHUD() {
  const l = state.players[0], r = state.players[1];
  for (const side of ['left', 'right']) {
    const code = side === 'left' ? 'l' : 'r';
    const p = side === 'left' ? l : r;
    const card = $('#hud-card-' + code);
    if (!card) continue;
    if (p) {
      card.style.setProperty('--col', p.color);
      $('#hud-name-' + code).textContent = p.name;
      $('#hud-avatar-' + code).style.color = p.color;
    }
    $('#hud-score-' + code).textContent = state.scores[side];
    // pips
    const pips = $('#hud-pips-' + code);
    if (pips) {
      const need = state.settings.roundsToWin;
      let html = '';
      for (let i = 0; i < need; i++) html += '<span class="pip ' + (i < state.scores[side] ? 'on' : '') + '" style="--col:' + (p ? p.color : '#fff') + '"></span>';
      pips.innerHTML = html;
    }
    // mindset
    const v = state.mindset[side];
    const fill = $('#mindset-fill-' + code);
    const lbl = $('#mindset-lbl-' + code);
    fill.style.width = v + '%';
    fill.style.background = p ? p.color : '#888';
    fill.style.boxShadow = '0 0 16px ' + (p ? p.color : '#888');
    lbl.classList.remove('locked', 'tilted');
    let name;
    if (v >= 100) { name = 'LOCKED IN'; lbl.classList.add('locked'); }
    else if (v <= 0) { name = 'TILTED'; lbl.classList.add('tilted'); }
    else name = 'MINDSET';
    lbl.querySelector('.mindset-name').textContent = name;
    lbl.querySelector('.mindset-val').textContent = Math.round(v);

    // streak
    const sb = $('#streak-' + code);
    const s = state.streaks[side];
    if (s >= 1) { sb.style.display = ''; sb.textContent = 'STREAK ×' + s; }
    else sb.style.display = 'none';

    // pattern
    const pr = $('#pattern-' + code);
    if (!state.settings.patternTracker) { pr.innerHTML = ''; }
    else {
      const hist = state.patternHistory[side].slice(-3);
      let warn = hist.length >= 2 && hist[hist.length - 1] === hist[hist.length - 2];
      pr.innerHTML = hist.length
        ? '<span>READ:</span>' + hist.map((d, i) => {
            const isLast = i === hist.length - 1;
            return '<span class="pattern-arrow ' + (warn && isLast ? 'warn' : '') + '">' + DIR_ARROW[d] + '</span>';
          }).join('')
        : '';
    }
  }
  $('#round-num').textContent = 'R' + state.round;
  $('#round-bo').textContent = 'BEST OF ' + (state.settings.roundsToWin * 2 - 1);

  $('#taunt-count').textContent = state.tauntsLeft;
  $$('.taunt-btn').forEach(b => { b.disabled = state.tauntsLeft <= 0 || state.phase === null; });
  $('#taunt-strip').style.display = (state.settings.taunts && !state.spectator) ? '' : 'none';
}

// ---------- Input Panel ----------
function renderInputPanel() {
  const panel = $('#input-panel');
  if (state.spectator) { panel.style.display = 'none'; return; }
  panel.style.display = '';
  panel.classList.toggle('tilted', state.mindset[state.side] <= 0);

  if (state.phase === 'rps') {
    panel.innerHTML =
      '<div class="panel-title">CHOOSE — <strong>READ YOUR OPPONENT</strong></div>' +
      '<div class="rps-grid">' +
        '<button class="rps-btn" data-choice="rock"><span class="glyph">✊</span>ROCK<kbd>1</kbd></button>' +
        '<button class="rps-btn" data-choice="paper"><span class="glyph">✋</span>PAPER<kbd>2</kbd></button>' +
        '<button class="rps-btn" data-choice="scissors"><span class="glyph">✌</span>SCISSORS<kbd>3</kbd></button>' +
      '</div>' +
      '<div class="locked-msg" id="locked-msg" style="display:none;">WAITING FOR OPPONENT…</div>';
    panel.querySelectorAll('.rps-btn').forEach(b => b.addEventListener('click', () => submitRPS(b.dataset.choice)));
  } else if (state.phase === 'swipe') {
    const amSwiper = state.swiper === state.side;
    const title = amSwiper ? 'STRIKE — <strong>PICK A DIRECTION</strong>' : 'DODGE — <strong>PICK A DIRECTION</strong>';
    panel.innerHTML =
      '<div class="panel-title">' + title + '</div>' +
      '<div class="dir-grid">' +
        '<button class="dir-btn up"    data-dir="up"><span class="arrow">↑</span>UP<kbd>W</kbd></button>' +
        '<button class="dir-btn left"  data-dir="left"><span class="arrow">←</span>LEFT<kbd>A</kbd></button>' +
        '<button class="dir-btn right" data-dir="right"><span class="arrow">→</span>RIGHT<kbd>D</kbd></button>' +
        '<button class="dir-btn down"  data-dir="down"><span class="arrow">↓</span>DOWN<kbd>S</kbd></button>' +
      '</div>' +
      '<div class="locked-msg" id="locked-msg" style="display:none;">WAITING FOR OPPONENT…</div>';
    panel.querySelectorAll('.dir-btn').forEach(b => {
      if (amSwiper && state.swiperUsedDirs.includes(b.dataset.dir)) b.disabled = true;
      b.addEventListener('click', () => submitDir(b.dataset.dir));
    });
  } else {
    panel.innerHTML = '';
  }
}

function submitRPS(choice) {
  if (state.locked) return;
  state.locked = true;
  state.myInput = choice;
  wsSend({ type:'rps_input', choice });
  AUD.tick();
  $$('#input-panel .rps-btn').forEach(b => {
    if (b.dataset.choice === choice) b.classList.add('selected');
    b.disabled = true;
  });
  const lm = $('#locked-msg'); if (lm) lm.style.display = '';
}
function submitDir(dir) {
  if (state.locked) return;
  const amSwiper = state.swiper === state.side;
  if (amSwiper && state.swiperUsedDirs.includes(dir)) return;
  state.locked = true;
  state.myInput = dir;
  wsSend({ type:'direction_input', dir });
  AUD.tick();
  $$('#input-panel .dir-btn').forEach(b => {
    if (b.dataset.dir === dir) b.classList.add('selected');
    b.disabled = true;
  });
  const lm = $('#locked-msg'); if (lm) lm.style.display = '';
}

// ---------- Timer loop ----------
function tickTimer() {
  const fill = $('#timer-fill');
  if (state.phase && state.phaseTimeLimit > 0) {
    const remaining = Math.max(0, state.phaseEndsAt - Date.now());
    const ratio = remaining / state.phaseTimeLimit;
    if (fill) {
      fill.style.transform = 'scaleX(' + ratio + ')';
      if (remaining < 1000) fill.classList.add('warning'); else fill.classList.remove('warning');
    }
  } else if (fill) {
    fill.style.transform = 'scaleX(0)';
    fill.classList.remove('warning');
  }
  requestAnimationFrame(tickTimer);
}

// ---------- Audio ----------
const AUD = {
  ctx: null,
  init() { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} },
  ensure() { if (!this.ctx) this.init(); if (this.ctx && this.ctx.state === 'suspended') { try { this.ctx.resume(); } catch(e){} } return this.ctx; },
  _noise(dur) {
    const ctx = this.ensure(); if (!ctx || state.muted) return null;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buf;
    return src;
  },
  _tone(freq, dur, type, vol) {
    type = type || 'sine'; vol = (vol == null) ? 0.2 : vol;
    const ctx = this.ensure(); if (!ctx || state.muted) return;
    const osc = ctx.createOscillator(); const g = ctx.createGain();
    osc.type = type; osc.frequency.value = freq;
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + dur);
  },
  hit() {
    const ctx = this.ensure(); if (!ctx || state.muted) return;
    this._tone(80, 0.18, 'sine', 0.5);
    this._tone(120, 0.12, 'square', 0.18);
    const src = this._noise(0.15); if (!src) return;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.35, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
    src.connect(f); f.connect(g); g.connect(ctx.destination); src.start();
  },
  miss() {
    const ctx = this.ensure(); if (!ctx || state.muted) return;
    const src = this._noise(0.22); if (!src) return;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900;
    f.frequency.exponentialRampToValueAtTime(220, ctx.currentTime + 0.22);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.16, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.22);
    src.connect(f); f.connect(g); g.connect(ctx.destination); src.start();
  },
  hitStreak2() { this.hit(); setTimeout(() => this.hit(), 95); },
  hitStreak3() {
    this.hit();
    const ctx = this.ensure(); if (!ctx || state.muted) return;
    const src = this._noise(1.0); if (!src) return;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.28, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.0);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 600;
    src.connect(f); f.connect(g); g.connect(ctx.destination); src.start();
  },
  rpsReveal() {
    const ctx = this.ensure(); if (!ctx || state.muted) return;
    this._tone(440, 0.08, 'square', 0.1);
    this._tone(660, 0.08, 'square', 0.1);
  },
  roundWin() {
    this._tone(523, 0.6, 'triangle', 0.18);
    this._tone(659, 0.6, 'triangle', 0.18);
    this._tone(784, 0.6, 'triangle', 0.18);
  },
  bell() {
    const ctx = this.ensure(); if (!ctx || state.muted) return;
    [880, 1320, 1760].forEach((f, i) => setTimeout(() => this._tone(f, 0.4, 'sine', 0.18), i * 30));
  },
  matchWin() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => setTimeout(() => this._tone(n, 0.5, 'triangle', 0.22), i * 120));
    setTimeout(() => {
      this._tone(523, 1.5, 'triangle', 0.2);
      this._tone(659, 1.5, 'triangle', 0.2);
      this._tone(784, 1.5, 'triangle', 0.2);
    }, 500);
  },
  tick() { this._tone(1200, 0.03, 'square', 0.08); },
  taunt(type) {
    if (type === 0) this._tone(220, 0.2, 'sawtooth', 0.15);
    else if (type === 1) { this._tone(440, 0.1, 'square', 0.18); this._tone(330, 0.15, 'square', 0.18); }
    else [440, 554, 659, 880].forEach((n, i) => setTimeout(() => this._tone(n, 0.12, 'triangle', 0.15), i * 80));
  },
};

// ---------- Keyboard ----------
document.addEventListener('keydown', (e) => {
  if (state.phase === 'rps' && !state.locked) {
    if (e.key === '1') submitRPS('rock');
    if (e.key === '2') submitRPS('paper');
    if (e.key === '3') submitRPS('scissors');
  } else if (state.phase === 'swipe' && !state.locked) {
    const k = e.key.toLowerCase();
    if (k === 'w' || e.key === 'ArrowUp') submitDir('up');
    if (k === 'a' || e.key === 'ArrowLeft') submitDir('left');
    if (k === 's' || e.key === 'ArrowDown') submitDir('down');
    if (k === 'd' || e.key === 'ArrowRight') submitDir('right');
  }
});

// ---------- Color picker ----------
function buildColorPicker(containerSel, initialKey) {
  const c = $(containerSel);
  if (!c) return;
  c.innerHTML = '';
  const keys = Object.keys(COLORS);
  let chosenKey = initialKey || keys[0];
  keys.forEach(k => {
    const s = document.createElement('div');
    s.className = 'color-swatch' + (k === chosenKey ? ' selected' : '');
    s.style.background = COLORS[k];
    s.style.boxShadow = '0 0 16px ' + COLORS[k] + '40';
    s.dataset.key = k;
    s.addEventListener('click', () => {
      chosenKey = k;
      c.querySelectorAll('.color-swatch').forEach(x => x.classList.toggle('selected', x.dataset.key === k));
      c._chosen = COLORS[k];
    });
    c.appendChild(s);
  });
  c._chosen = COLORS[chosenKey];
}

// ---------- Result ----------
function renderResult(msg) {
  const winnerSide = msg.winner;
  const winnerPlayer = state.players[winnerSide === 'left' ? 0 : 1];
  $('#winner-name').textContent = winnerPlayer ? winnerPlayer.name : winnerSide.toUpperCase();
  $('#winner-name').style.color = winnerPlayer ? winnerPlayer.color : '#fff';
  $('#result-score').innerHTML = '<strong>' + msg.scores.left + '</strong>—<strong>' + msg.scores.right + '</strong>';
  const grid = $('#stat-grid');
  grid.innerHTML = '';
  ['left', 'right'].forEach(side => {
    const s = msg.allStats[side];
    const p = state.players[side === 'left' ? 0 : 1];
    const totalHM = (s.hits + s.misses) || 1;
    const hitPct = Math.round((s.hits / totalHM) * 100);
    const fav = Object.entries(s.favoriteDirs).sort((a, b) => b[1] - a[1])[0];
    const block = document.createElement('div');
    block.className = 'stat-block';
    block.innerHTML =
      '<h4 style="color:' + (p ? p.color : '#fff') + '">' + (p ? escapeHtml(p.name) : side) + '</h4>' +
      '<div class="stat-line"><span>HIT %</span><span>' + hitPct + '%</span></div>' +
      '<div class="stat-line"><span>HITS / MISS</span><span>' + s.hits + ' / ' + s.misses + '</span></div>' +
      '<div class="stat-line"><span>MAX STREAK</span><span>×' + s.maxStreak + '</span></div>' +
      '<div class="stat-line"><span>FAV. DIR</span><span>' + (fav && fav[1] ? (DIR_ARROW[fav[0]] + ' ' + fav[0].toUpperCase()) : '—') + '</span></div>' +
      '<div class="stat-line"><span>TIMEOUTS</span><span>' + s.timeouts + '</span></div>' +
      '<div class="stat-line"><span>TAUNTS</span><span>' + s.tauntsUsed + '</span></div>';
    grid.appendChild(block);
  });
  $('#btn-rematch').textContent = 'REMATCH';
  $('#btn-rematch').disabled = false;
}

// ---------- Inline boxer SVG (used in poster & lobby) ----------
function boxerSVG() {
  return (
    '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" fill="currentColor" stroke="none">' +
      // hood
      '<path d="M14 22 Q14 6 32 6 Q50 6 50 22 L48 30 Q40 26 32 26 Q24 26 16 30 Z" opacity=".85"/>' +
      // shoulders / torso
      '<path d="M10 60 Q14 38 26 36 L38 36 Q50 38 54 60 Z" opacity=".95"/>' +
      // face shadow
      '<ellipse cx="32" cy="24" rx="10" ry="9" fill="#000" opacity=".55"/>' +
      // eyes
      '<rect x="26" y="22" width="3.5" height="1.6" rx="0.5"/>' +
      '<rect x="34.5" y="22" width="3.5" height="1.6" rx="0.5"/>' +
      // glove (front)
      '<circle cx="46" cy="44" r="6.5" opacity=".95"/>' +
      '<rect x="44.5" y="44" width="3" height="2"/>' +
    '</svg>'
  );
}

// ---------- Poster fighters: large silhouette + reach pose ----------
function posterFighterSVG() {
  return (
    '<svg viewBox="0 0 200 360" xmlns="http://www.w3.org/2000/svg" fill="currentColor">' +
      // ground shadow
      '<ellipse cx="100" cy="354" rx="64" ry="6" fill="#000" opacity=".6"/>' +
      // back leg
      '<path d="M82 220 L70 330 L86 332 L98 230 Z" fill="#0c0d11"/>' +
      // front leg
      '<path d="M112 220 L122 330 L138 332 L128 230 Z" fill="#0c0d11"/>' +
      // shoes
      '<ellipse cx="78" cy="334" rx="14" ry="4" fill="#1a1c22"/>' +
      '<ellipse cx="130" cy="334" rx="16" ry="4" fill="#1a1c22"/>' +
      // torso
      '<path d="M68 90 Q60 130 76 220 L128 220 Q146 130 132 90 Z" fill="#13151c" stroke="currentColor" stroke-width="2.5"/>' +
      // belt
      '<rect x="76" y="206" width="50" height="6" fill="currentColor" opacity=".9"/>' +
      // hood
      '<path d="M60 80 Q60 18 100 18 Q140 18 140 80 L136 110 Q120 100 100 100 Q80 100 64 110 Z" fill="#0a0b10" stroke="currentColor" stroke-width="2.5"/>' +
      // face shadow
      '<ellipse cx="100" cy="68" rx="20" ry="18" fill="#000"/>' +
      // eye glow
      '<rect x="88" y="60" width="6" height="3" fill="currentColor"/>' +
      '<rect x="106" y="60" width="6" height="3" fill="currentColor"/>' +
      // back arm/glove
      '<path d="M76 96 Q60 120 56 150" stroke="#0c0d11" stroke-width="14" fill="none" stroke-linecap="round"/>' +
      '<circle cx="58" cy="150" r="14" fill="currentColor"/>' +
      // front arm cocked back (ready)
      '<path d="M132 96 Q160 110 178 96" stroke="#0c0d11" stroke-width="16" fill="none" stroke-linecap="round"/>' +
      '<circle cx="182" cy="92" r="17" fill="currentColor"/>' +
      '<circle cx="174" cy="85" r="6" fill="#fff" opacity=".3"/>' +
    '</svg>'
  );
}

// ---------- Init / Wiring ----------
function init() {
  // Insert poster fighters
  $('#poster-fighter-l').innerHTML = posterFighterSVG();
  $('#poster-fighter-r').innerHTML = posterFighterSVG();

  buildColorPicker('#create-colors', 'crimson');
  buildColorPicker('#join-colors', 'cyan');

  const params = new URLSearchParams(location.search);
  if (params.get('room')) $('#join-code').value = params.get('room').toUpperCase();

  // generic goto
  document.body.addEventListener('click', (e) => {
    const t = e.target.closest('[data-goto]');
    if (t) { AUD.ensure(); showScreen(t.dataset.goto); }
  });

  // toggles
  document.body.addEventListener('click', (e) => {
    const t = e.target.closest('.toggle');
    if (t) { t.classList.toggle('on'); }
  });

  // CREATE
  $('#btn-create').addEventListener('click', () => {
    AUD.ensure();
    const name = ($('#create-name').value || '').trim().toUpperCase() || 'FIGHTER';
    const color = $('#create-colors')._chosen || COLORS.crimson;
    state.myName = name; state.myColor = color;
    const settings = {
      roundsToWin: parseInt($('#set-rounds').value, 10) || 3,
      timerMs: parseInt($('#set-timer').value, 10) || 3000,
      taunts: $('#set-taunts').classList.contains('on'),
      patternTracker: $('#set-pattern').classList.contains('on'),
    };
    const btn = $('#btn-create');
    btn.textContent = DEMO ? 'STARTING…' : 'CONNECTING…'; btn.disabled = true;
    connect(
      () => {
        btn.textContent = 'OPEN ROOM'; btn.disabled = false;
        wsSend({ type:'create_room', name, color, settings });
      },
      () => {
        btn.textContent = 'OPEN ROOM'; btn.disabled = false;
        alert('Could not connect to server (' + WS_URL + ').\nTip: try ?demo to preview visuals.');
      }
    );
  });

  // JOIN
  $('#btn-join').addEventListener('click', () => {
    AUD.ensure();
    const name = ($('#join-name').value || '').trim().toUpperCase() || 'CHALLENGER';
    const color = $('#join-colors')._chosen || COLORS.cyan;
    const code = ($('#join-code').value || '').trim().toUpperCase();
    if (code.length !== 4) { alert('Enter 4-character room code'); return; }
    state.myName = name; state.myColor = color;
    const btn = $('#btn-join');
    btn.textContent = 'CONNECTING…'; btn.disabled = true;
    connect(
      () => { btn.textContent = 'JOIN'; btn.disabled = false; wsSend({ type:'join_room', name, color, roomCode: code }); },
      () => { btn.textContent = 'JOIN'; btn.disabled = false; alert('Could not connect to server (' + WS_URL + ').'); }
    );
  });

  // COPY
  $('#copy-btn').addEventListener('click', () => {
    const url = location.origin + location.pathname + '?room=' + state.roomCode;
    const done = () => {
      $('#copy-btn').textContent = 'COPIED';
      setTimeout(() => { $('#copy-btn').textContent = 'COPY LINK'; }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done).catch(() => prompt('Copy this link:', url));
    else prompt('Copy this link:', url);
  });

  // LOBBY
  $('#lobby-ready').addEventListener('click', () => {
    const me = state.players.find(p => p && p.side === state.side);
    const newReady = !(me && me.ready);
    wsSend({ type:'ready', ready: newReady });
  });
  $('#lobby-start').addEventListener('click', () => wsSend({ type:'start_game' }));
  $('#lobby-leave').addEventListener('click', () => {
    state.roomCode = null;
    if (state.ws) { try { state.ws.close(); } catch(e){} state.ws = null; }
    if (DEMO) Demo.stop();
    showScreen('landing');
  });

  $('#chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const text = e.target.value.trim();
      if (text) { wsSend({ type:'chat', text }); e.target.value = ''; }
    }
  });

  $('#btn-mute').addEventListener('click', () => {
    state.muted = !state.muted;
    $('#btn-mute').innerHTML = state.muted ? '🔇' : '♪';
  });
  $('#btn-leave-game').addEventListener('click', () => {
    if (confirm('Leave game?')) {
      state.roomCode = null;
      if (state.ws) { try { state.ws.close(); } catch(e){} state.ws = null; }
      if (DEMO) Demo.stop();
      showScreen('landing');
    }
  });

  document.querySelectorAll('.taunt-btn').forEach(b => {
    b.addEventListener('click', () => {
      if (state.tauntsLeft <= 0) return;
      wsSend({ type:'taunt', tauntType: parseInt(b.dataset.taunt, 10) });
    });
  });

  $('#btn-rematch').addEventListener('click', () => {
    wsSend({ type:'rematch' });
    $('#btn-rematch').textContent = 'WAITING…';
    $('#btn-rematch').disabled = true;
    if (DEMO) Demo.start();
  });
  $('#btn-new-opp').addEventListener('click', () => {
    state.roomCode = null;
    if (state.ws) { try { state.ws.close(); } catch(e){} state.ws = null; }
    if (DEMO) Demo.stop();
    showScreen('landing');
  });

  // DEMO button on landing
  $('#btn-demo').addEventListener('click', () => {
    AUD.ensure();
    Demo.start();
  });

  requestAnimationFrame(tickTimer);
  if (DEMO) Demo.start();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
