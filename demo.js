// ================================================================
// SHADOW BOX — Demo mode
// Simulates a full match against an AI opponent so the visuals can
// be previewed without the websocket server.
// ================================================================
(function () {
  'use strict';
  const SIDES = ['left', 'right'];
  const DIRS = ['up','down','left','right'];

  let running = false;
  let myInput = null;
  let oppInput = null;
  let queue = null;

  // Simulated state on top of the client's `state`
  const sim = {
    swiper: null,
    swiperUsedDirs: [],
    rpsInputs: { left:null, right:null },
    dirInputs: { left:null, right:null },
    mindset: { left:50, right:50 },
    streaks: { left:0, right:0 },
    stats: {
      left:  { totalExchanges:0, hits:0, misses:0, favoriteDirs:{up:0,down:0,left:0,right:0}, maxStreak:0, timeouts:0, tauntsUsed:0 },
      right: { totalExchanges:0, hits:0, misses:0, favoriteDirs:{up:0,down:0,left:0,right:0}, maxStreak:0, timeouts:0, tauntsUsed:0 },
    },
    phaseEndsAt: 0,
    phaseTimeLimit: 0,
    timer: null,
  };

  function send(type, payload) {
    const m = Object.assign({ type }, payload || {});
    setTimeout(() => window.__demo_dispatch(m), 5);
  }

  function start() {
    if (running) return;
    running = true;
    // Set up state: player on left, AI on right
    state.side = 'left';
    state.spectator = false;
    state.isHost = true;
    state.roomCode = 'DEMO';
    state.players = [
      { name: (state.myName || 'YOU').toUpperCase(),  color: state.myColor || '#ff2a3c', ready:true, connected:true, isHost:true, side:'left' },
      { name: 'SHADOW',                                color: '#22e6ff',                  ready:true, connected:true, isHost:false, side:'right' },
    ];
    state.settings = Object.assign({}, state.settings, { roundsToWin: 3, timerMs: 3500, taunts:true, patternTracker:true });
    state.scores = { left:0, right:0 };
    state.streaks = { left:0, right:0 };
    state.mindset = { left:50, right:50 };
    state.tauntsLeft = 3;
    state.patternHistory = { left:[], right:[] };
    sim.mindset = { left:50, right:50 };
    sim.streaks = { left:0, right:0 };
    sim.stats.left  = { totalExchanges:0, hits:0, misses:0, favoriteDirs:{up:0,down:0,left:0,right:0}, maxStreak:0, timeouts:0, tauntsUsed:0 };
    sim.stats.right = { totalExchanges:0, hits:0, misses:0, favoriteDirs:{up:0,down:0,left:0,right:0}, maxStreak:0, timeouts:0, tauntsUsed:0 };

    send('joined', { side:'left', roomCode:'DEMO', spectator:false });
    send('room_state', {
      players: state.players,
      spectators: [],
      roomCode: 'DEMO',
      settings: state.settings,
    });
    setTimeout(() => {
      send('game_start', { round:1, yourSide:'left' });
      setTimeout(startRPS, 1400);
    }, 800);
  }

  function stop() {
    running = false;
    if (sim.timer) { clearTimeout(sim.timer); sim.timer = null; }
  }

  function setMindset(side, delta) {
    sim.mindset[side] = Math.max(0, Math.min(100, sim.mindset[side] + delta));
  }

  function startRPS() {
    if (!running) return;
    sim.swiper = null;
    sim.swiperUsedDirs = [];
    sim.rpsInputs = { left:null, right:null };
    const t = state.settings.timerMs + 500;
    sim.phaseEndsAt = Date.now() + t;
    sim.phaseTimeLimit = t;
    send('phase', {
      phase: 'rps', timeLimit: t, round: state.round, exchange: 0, swiper: null,
      mindset: { left: sim.mindset.left, right: sim.mindset.right },
    });
    myInput = null; oppInput = null;
    // AI thinks for a random short while
    const aiDelay = 500 + Math.random() * 1700;
    sim.timer = setTimeout(() => {
      oppInput = pickRPS();
      sim.rpsInputs.right = oppInput;
      maybeResolveRPS();
    }, aiDelay);
  }

  function pickRPS() {
    return ['rock','paper','scissors'][Math.floor(Math.random()*3)];
  }

  function maybeResolveRPS() {
    if (!running) return;
    if (!sim.rpsInputs.left || !sim.rpsInputs.right) {
      // wait for slower side, but cap with timeout
      if (Date.now() >= sim.phaseEndsAt) resolveRPS(true);
      return;
    }
    resolveRPS(false);
  }

  function resolveRPS(timeout) {
    if (!running) return;
    if (sim.timer) { clearTimeout(sim.timer); sim.timer = null; }
    if (!sim.rpsInputs.left)  sim.rpsInputs.left  = pickRPS();
    if (!sim.rpsInputs.right) sim.rpsInputs.right = pickRPS();
    const l = sim.rpsInputs.left, r = sim.rpsInputs.right;
    let winner = 'tie';
    if (l === r) winner = 'tie';
    else if ((l==='rock'&&r==='scissors')||(l==='scissors'&&r==='paper')||(l==='paper'&&r==='rock')) winner = 'left';
    else winner = 'right';
    send('rps_result', { winner, swiper: winner==='tie'?null:winner });
    if (winner === 'tie') setTimeout(startRPS, 1500);
    else {
      sim.swiper = winner;
      sim.swiperUsedDirs = [];
      setTimeout(startSwipe, 1500);
    }
  }

  function startSwipe() {
    if (!running) return;
    sim.dirInputs = { left:null, right:null };
    const t = state.settings.timerMs + 500;
    sim.phaseEndsAt = Date.now() + t;
    sim.phaseTimeLimit = t;
    send('phase', {
      phase: 'swipe', timeLimit: t, round: state.round, exchange: 0, swiper: sim.swiper,
      swiperUsedDirs: sim.swiperUsedDirs.slice(),
      mindset: { left: sim.mindset.left, right: sim.mindset.right },
      streaks: sim.streaks,
    });
    // AI picks a direction (smart-ish on dodge)
    const aiDelay = 600 + Math.random() * 1800;
    sim.timer = setTimeout(() => {
      const dir = pickAIDir();
      sim.dirInputs.right = dir;
      maybeResolveSwipe();
    }, aiDelay);
  }

  function pickAIDir() {
    const valid = DIRS.filter(d => !(sim.swiper === 'right' && sim.swiperUsedDirs.includes(d)));
    // If AI is dodging and player has a recent pattern, lean into matching it
    if (sim.swiper === 'left' && state.patternHistory.left.length >= 2) {
      const last = state.patternHistory.left[state.patternHistory.left.length - 1];
      const prev = state.patternHistory.left[state.patternHistory.left.length - 2];
      if (last === prev && Math.random() < 0.55) return last;
    }
    // If AI is swiping, avoid the player's last dodge
    if (sim.swiper === 'right' && state.patternHistory.left.length >= 1 && Math.random() < 0.5) {
      const lastDodge = state.patternHistory.left[state.patternHistory.left.length - 1];
      const avoid = valid.filter(d => d !== lastDodge);
      if (avoid.length) return avoid[Math.floor(Math.random()*avoid.length)];
    }
    return valid[Math.floor(Math.random()*valid.length)] || 'up';
  }

  function maybeResolveSwipe() {
    if (!running) return;
    if (!sim.dirInputs.left || !sim.dirInputs.right) {
      if (Date.now() >= sim.phaseEndsAt) resolveSwipe(true);
      return;
    }
    resolveSwipe(false);
  }

  function resolveSwipe(timeout) {
    if (!running) return;
    if (sim.timer) { clearTimeout(sim.timer); sim.timer = null; }
    const swiperSide = sim.swiper;
    const dodgerSide = swiperSide === 'left' ? 'right' : 'left';

    if (!sim.dirInputs[swiperSide]) {
      const valid = DIRS.filter(d => !sim.swiperUsedDirs.includes(d));
      sim.dirInputs[swiperSide] = valid[Math.floor(Math.random()*valid.length)] || 'up';
      sim.stats[swiperSide].timeouts++;
      send('timeout', { side: swiperSide });
    }
    if (!sim.dirInputs[dodgerSide]) {
      sim.dirInputs[dodgerSide] = DIRS[Math.floor(Math.random()*4)];
      sim.stats[dodgerSide].timeouts++;
      send('timeout', { side: dodgerSide });
    }
    const sDir = sim.dirInputs[swiperSide];
    const dDir = sim.dirInputs[dodgerSide];
    const hit = sDir !== dDir;
    sim.stats[swiperSide].totalExchanges++;
    sim.stats[dodgerSide].totalExchanges++;
    sim.stats[swiperSide].favoriteDirs[sDir]++;
    sim.stats[dodgerSide].favoriteDirs[dDir]++;

    if (hit) {
      sim.stats[swiperSide].hits++;
      sim.streaks[swiperSide]++;
      sim.streaks[dodgerSide] = 0;
      if (sim.streaks[swiperSide] > sim.stats[swiperSide].maxStreak) sim.stats[swiperSide].maxStreak = sim.streaks[swiperSide];
      sim.swiperUsedDirs.push(sDir);
      setMindset(swiperSide, +15);
      setMindset(dodgerSide, -20);
    } else {
      sim.stats[swiperSide].misses++;
      sim.streaks[swiperSide] = 0;
      setMindset(swiperSide, -20);
      setMindset(dodgerSide, +15);
    }

    send('exchange_result', {
      swiper: swiperSide, swiperDir: sDir, dodgerDir: dDir, hit,
      swiperUsedDirs: sim.swiperUsedDirs.slice(), exchange: 0,
      streak: sim.streaks[swiperSide],
      mindset: { left: sim.mindset.left, right: sim.mindset.right },
    });

    if (hit && sim.streaks[swiperSide] >= 3) {
      setTimeout(() => endRound(swiperSide), 1800);
      return;
    }
    if (hit) {
      if (sim.swiperUsedDirs.length >= 4) {
        setTimeout(() => { sim.swiper = dodgerSide; sim.swiperUsedDirs = []; sim.streaks[swiperSide] = 0; startRPS(); }, 1800);
      } else setTimeout(startSwipe, 1800);
    } else {
      setTimeout(() => { sim.swiper = null; sim.swiperUsedDirs = []; startRPS(); }, 1800);
    }
  }

  function endRound(winnerSide) {
    state.scores[winnerSide]++;
    const loserSide = winnerSide === 'left' ? 'right' : 'left';
    setMindset(winnerSide, +25);
    setMindset(loserSide, -30);
    send('round_result', {
      winner: winnerSide, scores: state.scores, streaks: sim.streaks,
      stats: { left: sim.stats.left, right: sim.stats.right },
      mindset: { left: sim.mindset.left, right: sim.mindset.right },
    });
    if (state.scores[winnerSide] >= state.settings.roundsToWin) {
      setTimeout(() => endMatch(winnerSide), 2800);
    } else {
      state.round++;
      sim.streaks = { left:0, right:0 };
      setTimeout(startRPS, 3200);
    }
  }

  function endMatch(winnerSide) {
    send('match_result', {
      winner: winnerSide, scores: state.scores,
      allStats: { left: sim.stats.left, right: sim.stats.right },
    });
    stop();
  }

  // ---------- Hooks ----------
  function recv(msg) {
    if (!running) return;
    if (msg.type === 'rps_input') {
      sim.rpsInputs.left = msg.choice;
      maybeResolveRPS();
    } else if (msg.type === 'direction_input') {
      sim.dirInputs.left = msg.dir;
      maybeResolveSwipe();
    } else if (msg.type === 'taunt') {
      // echo a taunt from player
      sim.stats.left.tauntsUsed++;
      const left = state.tauntsLeft - 1;
      send('taunt', { side:'left', tauntType: msg.tauntType, tauntsLeft: Math.max(0, left) });
      // chance of an AI taunt back
      if (Math.random() < 0.3) {
        setTimeout(() => {
          sim.stats.right.tauntsUsed++;
          send('taunt', { side:'right', tauntType: Math.floor(Math.random()*3), tauntsLeft: 3 });
        }, 1000);
      }
    } else if (msg.type === 'chat') {
      send('chat', { from:'YOU', text: msg.text });
    } else if (msg.type === 'rematch') {
      // restart immediately
      state.round = 1;
      state.scores = { left:0, right:0 };
      running = false;
      setTimeout(start, 200);
    }
  }

  window.__demo_dispatch = function (msg) {
    // Forward through the normal handler
    if (typeof handleServer === 'function') handleServer(msg);
  };

  window.Demo = { start, stop, recv };
})();
