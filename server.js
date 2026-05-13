// === SHADOW BOX SERVER ===
// Node.js WebSocket server. Authoritative game state.
// Run: node server.js   (PORT env supported)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3001;

// === HTTP server to serve index.html ===
const server = http.createServer((req, res) => {
  let url = req.url.split('?')[0];
  if (url === '/' || url === '') url = '/index.html';
  const filePath = path.join(__dirname, url);
  if (!filePath.startsWith(__dirname)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(filePath);
    const types = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.json':'application/json' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'text/plain' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });

// === ROOM REGISTRY ===
const rooms = new Map(); // code -> Room

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  do {
    c = '';
    for (let i = 0; i < 4; i++) c += chars[Math.floor(Math.random()*chars.length)];
  } while (rooms.has(c));
  return c;
}

function send(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg, exclude) {
  for (const p of room.players) if (p && p.ws && p.ws !== exclude) send(p.ws, msg);
  for (const s of room.spectators) if (s && s.ws && s.ws !== exclude) send(s.ws, msg);
}

// === ROOM ===
function createRoom(hostName, hostColor, settings, ws) {
  const code = genCode();
  const room = {
    code,
    players: [
      { name: hostName, color: hostColor, ws, side: 'left', ready: false, connected: true, isHost: true,
        mindset: 50, stats: { totalExchanges:0, hits:0, misses:0, favoriteDirs:{up:0,down:0,left:0,right:0}, maxStreak:0, timeouts:0, tauntsUsed:0 },
        tauntsLeft: 3 },
      null
    ],
    spectators: [],
    settings: Object.assign({ roundsToWin: 3, timerMs: 3000, taunts: true, patternTracker: true }, settings || {}),
    phase: 'lobby',
    round: 1,
    exchange: 0,
    swiper: null,
    scores: { left:0, right:0 },
    streaks: { left:0, right:0 },
    swiperUsedDirs: [],
    rpsInputs: { left:null, right:null },
    dirInputs: { left:null, right:null },
    phaseTimer: null,
    phaseEndsAt: 0,
    rematchVotes: { left:false, right:false },
    lastActivity: Date.now(),
  };
  rooms.set(code, room);
  ws._roomCode = code;
  ws._side = 'left';
  return room;
}

function joinRoom(name, color, code, ws) {
  const room = rooms.get(code);
  if (!room) return { error: 'Room not found' };

  // rejoin?
  for (const p of room.players) {
    if (p && p.name === name && !p.connected) {
      p.ws = ws; p.connected = true;
      ws._roomCode = code; ws._side = p.side;
      return { room, rejoined: true };
    }
  }

  // empty slot?
  if (!room.players[1]) {
    const p = { name, color, ws, side: 'right', ready: false, connected: true, isHost: false,
      mindset: 50, stats: { totalExchanges:0, hits:0, misses:0, favoriteDirs:{up:0,down:0,left:0,right:0}, maxStreak:0, timeouts:0, tauntsUsed:0 },
      tauntsLeft: 3 };
    room.players[1] = p;
    ws._roomCode = code; ws._side = 'right';
    return { room };
  }

  // spectator
  if (room.spectators.length >= 6) return { error: 'Room full' };
  const spec = { name, color, ws };
  room.spectators.push(spec);
  ws._roomCode = code; ws._side = 'spectator';
  broadcast(room, { type:'spectator_join', count: room.spectators.length });
  return { room, spectator: true };
}

function roomStateMsg(room) {
  return {
    type: 'room_state',
    players: room.players.map(p => p ? { name:p.name, color:p.color, ready:p.ready, connected:p.connected, isHost:p.isHost, side:p.side } : null),
    spectators: room.spectators.map(s => ({ name:s.name, color:s.color })),
    roomCode: room.code,
    settings: room.settings,
  };
}

function sendRoomState(room) { broadcast(room, roomStateMsg(room)); }

// === GAME PHASES ===
function clearTimer(room) {
  if (room.phaseTimer) { clearTimeout(room.phaseTimer); room.phaseTimer = null; }
}

function startGame(room) {
  if (!room.players[0] || !room.players[1]) return;
  room.phase = 'starting';
  room.round = 1;
  room.scores = { left:0, right:0 };
  room.streaks = { left:0, right:0 };
  for (const p of room.players) {
    p.mindset = 50;
    p.tauntsLeft = 3;
    p.stats = { totalExchanges:0, hits:0, misses:0, favoriteDirs:{up:0,down:0,left:0,right:0}, maxStreak:0, timeouts:0, tauntsUsed:0 };
  }
  for (const p of room.players) send(p.ws, { type:'game_start', round:1, yourSide:p.side });
  for (const s of room.spectators) send(s.ws, { type:'game_start', round:1, yourSide:'spectator' });
  setTimeout(() => startRPS(room), 1200);
}

function timerForPlayer(room, side) {
  const p = room.players.find(p => p && p.side === side);
  let t = room.settings.timerMs;
  if (p && p.mindset >= 100) t += 500;
  return t;
}

function startRPS(room) {
  clearTimer(room);
  room.phase = 'rps';
  room.exchange = 0;
  room.swiper = null;
  room.swiperUsedDirs = [];
  room.rpsInputs = { left:null, right:null };
  // use max timer between both
  const t = Math.max(timerForPlayer(room,'left'), timerForPlayer(room,'right'));
  room.phaseEndsAt = Date.now() + t;
  broadcast(room, { type:'phase', phase:'rps', timeLimit:t, round:room.round, exchange:0, swiper:null,
    mindset:{ left:room.players[0].mindset, right:room.players[1].mindset } });
  room.phaseTimer = setTimeout(() => resolveRPS(room, true), t);
}

function resolveRPS(room, timeout) {
  clearTimer(room);
  const choices = ['rock','paper','scissors'];
  for (const side of ['left','right']) {
    if (!room.rpsInputs[side]) {
      room.rpsInputs[side] = choices[Math.floor(Math.random()*3)];
      const p = room.players.find(pl => pl && pl.side === side);
      if (p) { p.stats.timeouts++; broadcast(room, { type:'timeout', side }); }
    }
  }
  const l = room.rpsInputs.left, r = room.rpsInputs.right;
  let winner = 'tie';
  if (l === r) winner = 'tie';
  else if ((l==='rock'&&r==='scissors')||(l==='scissors'&&r==='paper')||(l==='paper'&&r==='rock')) winner = 'left';
  else winner = 'right';
  broadcast(room, { type:'rps_result', p1:{ choice:l }, p2:{ choice:r }, winner, swiper: winner==='tie'?null:winner });
  if (winner === 'tie') {
    setTimeout(() => startRPS(room), 1400);
  } else {
    room.swiper = winner;
    room.exchange = 0;
    room.swiperUsedDirs = [];
    setTimeout(() => startSwipe(room), 1400);
  }
}

function startSwipe(room) {
  clearTimer(room);
  room.phase = 'swipe';
  room.dirInputs = { left:null, right:null };
  room.exchange++;
  const t = Math.max(timerForPlayer(room,'left'), timerForPlayer(room,'right'));
  room.phaseEndsAt = Date.now() + t;
  broadcast(room, { type:'phase', phase:'swipe', timeLimit:t, round:room.round, exchange:room.exchange, swiper:room.swiper,
    swiperUsedDirs: room.swiperUsedDirs.slice(),
    mindset:{ left:room.players[0].mindset, right:room.players[1].mindset },
    streaks: room.streaks });
  room.phaseTimer = setTimeout(() => resolveSwipe(room, true), t);
}

const ALL_DIRS = ['up','down','left','right'];
function resolveSwipe(room, timeout) {
  clearTimer(room);
  const swiperSide = room.swiper;
  const dodgerSide = swiperSide === 'left' ? 'right' : 'left';
  if (!room.dirInputs[swiperSide]) {
    const valid = ALL_DIRS.filter(d => !room.swiperUsedDirs.includes(d));
    room.dirInputs[swiperSide] = valid[Math.floor(Math.random()*valid.length)] || 'up';
    const p = room.players.find(pl => pl && pl.side === swiperSide);
    if (p) { p.stats.timeouts++; broadcast(room, { type:'timeout', side:swiperSide }); }
  }
  if (!room.dirInputs[dodgerSide]) {
    room.dirInputs[dodgerSide] = ALL_DIRS[Math.floor(Math.random()*4)];
    const p = room.players.find(pl => pl && pl.side === dodgerSide);
    if (p) { p.stats.timeouts++; broadcast(room, { type:'timeout', side:dodgerSide }); }
  }
  const sDir = room.dirInputs[swiperSide];
  const dDir = room.dirInputs[dodgerSide];
  const hit = sDir !== dDir;
  const swiper = room.players.find(p => p && p.side === swiperSide);
  const dodger = room.players.find(p => p && p.side === dodgerSide);
  swiper.stats.totalExchanges++;
  dodger.stats.totalExchanges++;
  swiper.stats.favoriteDirs[sDir]++;
  dodger.stats.favoriteDirs[dDir]++;

  if (hit) {
    swiper.stats.hits++;
    room.streaks[swiperSide]++;
    room.streaks[dodgerSide] = 0;
    if (room.streaks[swiperSide] > swiper.stats.maxStreak) swiper.stats.maxStreak = room.streaks[swiperSide];
    room.swiperUsedDirs.push(sDir);
    // mindset
    swiper.mindset = Math.max(0, Math.min(100, swiper.mindset + 15));
    dodger.mindset = Math.max(0, Math.min(100, dodger.mindset - 20));
  } else {
    swiper.stats.misses++;
    room.streaks[swiperSide] = 0;
    swiper.mindset = Math.max(0, Math.min(100, swiper.mindset - 20));
    dodger.mindset = Math.max(0, Math.min(100, dodger.mindset + 15));
  }

  broadcast(room, { type:'exchange_result', swiper:swiperSide, swiperDir:sDir, dodgerDir:dDir, hit,
    swiperUsedDirs: room.swiperUsedDirs.slice(), exchange:room.exchange, streak: room.streaks[swiperSide],
    mindset:{ left:room.players[0].mindset, right:room.players[1].mindset } });

  // round end check: 3 consecutive hits
  if (hit && room.streaks[swiperSide] >= 3) {
    return setTimeout(() => endRound(room, swiperSide), 1600);
  }

  if (hit) {
    // swiper continues, must use different dir
    if (room.swiperUsedDirs.length >= 4) {
      // ran out, swap roles
      setTimeout(() => { room.swiper = dodgerSide; room.swiperUsedDirs = []; room.streaks[swiperSide]=0; startRPS(room); }, 1600);
    } else {
      setTimeout(() => startSwipe(room), 1600);
    }
  } else {
    // miss → swap roles, new RPS
    setTimeout(() => { room.swiper = null; room.swiperUsedDirs = []; startRPS(room); }, 1600);
  }
}

function endRound(room, winnerSide) {
  clearTimer(room);
  room.scores[winnerSide]++;
  const loserSide = winnerSide === 'left' ? 'right' : 'left';
  const winner = room.players.find(p => p && p.side === winnerSide);
  const loser = room.players.find(p => p && p.side === loserSide);
  winner.mindset = Math.max(0, Math.min(100, winner.mindset + 25));
  loser.mindset = Math.max(0, Math.min(100, loser.mindset - 30));

  broadcast(room, { type:'round_result', winner:winnerSide, scores:room.scores, streaks:room.streaks,
    stats: { left:room.players[0].stats, right:room.players[1].stats },
    mindset:{ left:room.players[0].mindset, right:room.players[1].mindset } });

  if (room.scores[winnerSide] >= room.settings.roundsToWin) {
    setTimeout(() => endMatch(room, winnerSide), 2500);
  } else {
    room.round++;
    room.streaks = { left:0, right:0 };
    setTimeout(() => startRPS(room), 3000);
  }
}

function endMatch(room, winnerSide) {
  clearTimer(room);
  room.phase = 'match_result';
  broadcast(room, { type:'match_result', winner:winnerSide, scores:room.scores,
    allStats: { left:room.players[0].stats, right:room.players[1].stats } });
  room.rematchVotes = { left:false, right:false };
  for (const p of room.players) if (p) p.ready = false;
}

// === MESSAGE HANDLING ===
wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    handleMessage(ws, msg);
  });
  ws.on('close', () => handleClose(ws));
  ws.on('error', () => {});
});

function handleMessage(ws, msg) {
  if (msg.type === 'create_room') {
    const name = (msg.name||'Player').slice(0,16);
    const color = msg.color || '#3b82f6';
    const room = createRoom(name, color, msg.settings, ws);
    send(ws, { type:'joined', side:'left', roomCode: room.code });
    sendRoomState(room);
    return;
  }
  if (msg.type === 'join_room') {
    const code = (msg.roomCode||'').toUpperCase().slice(0,4);
    const name = (msg.name||'Player').slice(0,16);
    const color = msg.color || '#ef4444';
    const res = joinRoom(name, color, code, ws);
    if (res.error) return send(ws, { type:'error', msg: res.error });
    send(ws, { type:'joined', side: res.spectator ? 'spectator' : 'right', roomCode: res.room.code, spectator: !!res.spectator });
    sendRoomState(res.room);
    return;
  }

  const room = rooms.get(ws._roomCode);
  if (!room) return;
  const side = ws._side;

  if (msg.type === 'ready' && side !== 'spectator') {
    const p = room.players.find(p => p && p.side === side);
    if (p) p.ready = !!msg.ready;
    sendRoomState(room);
    return;
  }
  if (msg.type === 'start_game') {
    const p = room.players.find(p => p && p.side === side);
    if (!p || !p.isHost) return;
    if (!room.players[0] || !room.players[1]) return;
    if (!room.players[0].ready || !room.players[1].ready) return;
    return startGame(room);
  }
  if (msg.type === 'rps_input' && room.phase === 'rps' && side !== 'spectator') {
    if (!['rock','paper','scissors'].includes(msg.choice)) return;
    if (room.rpsInputs[side]) return;
    room.rpsInputs[side] = msg.choice;
    if (room.rpsInputs.left && room.rpsInputs.right) resolveRPS(room, false);
    return;
  }
  if (msg.type === 'direction_input' && room.phase === 'swipe' && side !== 'spectator') {
    if (!ALL_DIRS.includes(msg.dir)) return;
    if (room.dirInputs[side]) return;
    // swiper can't reuse dirs
    if (side === room.swiper && room.swiperUsedDirs.includes(msg.dir)) return;
    room.dirInputs[side] = msg.dir;
    if (room.dirInputs.left && room.dirInputs.right) resolveSwipe(room, false);
    return;
  }
  if (msg.type === 'chat') {
    const text = String(msg.text||'').slice(0,200);
    if (!text.trim()) return;
    let from = 'Spectator';
    if (side !== 'spectator') {
      const p = room.players.find(p => p && p.side === side);
      if (p) from = p.name;
    } else {
      const s = room.spectators.find(s => s.ws === ws);
      if (s) from = s.name + ' (spec)';
    }
    broadcast(room, { type:'chat', from, text, t: Date.now() });
    return;
  }
  if (msg.type === 'taunt' && side !== 'spectator') {
    if (!room.settings.taunts) return;
    const p = room.players.find(p => p && p.side === side);
    if (!p || p.tauntsLeft <= 0) return;
    const tauntType = [0,1,2].includes(msg.tauntType) ? msg.tauntType : 0;
    p.tauntsLeft--;
    p.stats.tauntsUsed++;
    broadcast(room, { type:'taunt', side, tauntType, tauntsLeft: p.tauntsLeft });
    return;
  }
  if (msg.type === 'rematch' && side !== 'spectator') {
    room.rematchVotes[side] = true;
    broadcast(room, { type:'chat', from:'SYSTEM', text:`${side} wants rematch`, t:Date.now() });
    if (room.rematchVotes.left && room.rematchVotes.right) {
      startGame(room);
    }
    return;
  }
}

function handleClose(ws) {
  const code = ws._roomCode;
  if (!code) return;
  const room = rooms.get(code);
  if (!room) return;
  const side = ws._side;
  if (side === 'spectator') {
    room.spectators = room.spectators.filter(s => s.ws !== ws);
    broadcast(room, { type:'spectator_join', count: room.spectators.length });
    return;
  }
  const p = room.players.find(p => p && p.side === side);
  if (p) {
    p.connected = false;
    p.ready = false;
    sendRoomState(room);
  }
  // cleanup empty rooms after delay
  setTimeout(() => {
    const r = rooms.get(code);
    if (!r) return;
    const anyConnected = r.players.some(p => p && p.connected) || r.spectators.length > 0;
    if (!anyConnected) { clearTimer(r); rooms.delete(code); }
  }, 60000);
}

server.listen(PORT, () => {
  console.log(`[SHADOW BOX] listening on http://localhost:${PORT}`);
});
