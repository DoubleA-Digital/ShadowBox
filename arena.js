// ================================================================
// SHADOW BOX — Arena & Fighter rendering
// Stylized boxer silhouettes, arena background with crowd & lights.
// All canvas state is local to this module; expose a few hooks
// on window for the main script.
// ================================================================
(function () {
  'use strict';

  // ---------- Canvas setup ----------
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');

  let DPR = Math.min(window.devicePixelRatio || 1, 2);

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width  = Math.floor(window.innerWidth  * DPR);
    canvas.height = Math.floor(window.innerHeight * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // ---------- Fighter state ----------
  // states: idle, swipe_<dir>, dodge_<dir>, hit, miss, win_round, lose_round, win_match, taunt_<n>
  const fighters = {
    left:  { state:'idle', stateStart:0, stateDur:0, dir:null, color:'#ff2a3c', trail: [], lastSwipe: 0 },
    right: { state:'idle', stateStart:0, stateDur:0, dir:null, color:'#22e6ff', trail: [], lastSwipe: 0 },
  };

  let particles = [];
  let dustPuffs = [];
  let screenShake = 0;
  let clutchSide = null;
  let nowMs = 0;

  // ---------- Crowd ----------
  const crowd = [];
  function makeCrowd() {
    crowd.length = 0;
    for (let row = 0; row < 4; row++) {
      const count = 22 + row * 4;
      for (let i = 0; i < count; i++) {
        crowd.push({
          row,
          col: i / (count - 1),
          phase: Math.random() * Math.PI * 2,
          speed: 0.001 + Math.random() * 0.002,
          height: 0.7 + Math.random() * 0.4,
          width: 0.9 + Math.random() * 0.3,
        });
      }
    }
  }
  makeCrowd();

  // ---------- Embers (drifting motes) ----------
  const embers = [];
  for (let i = 0; i < 28; i++) {
    embers.push({
      x: Math.random(),
      y: Math.random(),
      vy: -0.0002 - Math.random() * 0.0005,
      vx: (Math.random() - 0.5) * 0.0003,
      r: 0.6 + Math.random() * 1.6,
      phase: Math.random() * Math.PI * 2,
    });
  }

  // ---------- API ----------
  function setFighterState(side, st, dur) {
    const f = fighters[side];
    f.state = st;
    f.stateStart = performance.now();
    f.stateDur = dur || 600;
    if (st.startsWith('swipe_')) { f.dir = st.slice(6); f.lastSwipe = performance.now(); f.trail = []; }
    if (st.startsWith('dodge_')) { f.dir = st.slice(6); }
  }
  function setFighterColor(side, color) { fighters[side].color = color; }
  function getFighter(side) { return fighters[side]; }
  function shake(amount) { screenShake = Math.max(screenShake, amount); }
  function setClutch(side) { clutchSide = side; }
  function clearClutch() { clutchSide = null; }

  function spawnImpactParticles(side, color) {
    const w = window.innerWidth, h = window.innerHeight;
    const cx = w * (side === 'left' ? 0.62 : 0.38);
    const cy = h * 0.58;
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2 + Math.random() * 6;
      particles.push({
        x: cx, y: cy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 1.5,
        life: 600 + Math.random() * 300,
        born: performance.now(),
        color: color,
        size: 2 + Math.random() * 3,
        kind: 'spark',
      });
    }
    // Concussive ring
    particles.push({
      x: cx, y: cy, vx: 0, vy: 0,
      life: 500, born: performance.now(),
      color: '#fff', size: 8, kind: 'ring',
    });
  }
  function spawnDust(side) {
    const w = window.innerWidth, h = window.innerHeight;
    const cx = w * (side === 'left' ? 0.28 : 0.72);
    const cy = h * 0.78;
    for (let i = 0; i < 8; i++) {
      dustPuffs.push({
        x: cx + (Math.random() - 0.5) * 40,
        y: cy + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 1.2,
        vy: -0.5 - Math.random() * 0.8,
        life: 600,
        born: performance.now(),
        size: 6 + Math.random() * 8,
      });
    }
  }

  // ---------- Rendering helpers ----------
  function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
  function easeInOut(t) { return t < 0.5 ? 2*t*t : 1 - Math.pow(-2*t+2, 2)/2; }

  function drawBackground(w, h) {
    // Floor → ceiling gradient
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0,    '#06070a');
    g.addColorStop(0.45, '#0c0e14');
    g.addColorStop(0.78, '#15171f');
    g.addColorStop(1,    '#0a0c11');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Spotlight cones from upper-left and upper-right
    drawSpotCone(w * 0.22, -40, w * 0.5, h * 0.85, 0.10, '#ff5a6a');
    drawSpotCone(w * 0.78, -40, w * 0.5, h * 0.85, 0.10, '#5be7ff');
    drawSpotCone(w * 0.5,  -60, w * 0.5, h * 1.0,  0.06, '#ffffff');

    // Ring floor — perspective trapezoid with subtle grid
    const ringTop = h * 0.7;
    const ringBot = h;
    const ringTopHalf = w * 0.22;
    const ringBotHalf = w * 0.55;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(w/2 - ringTopHalf, ringTop);
    ctx.lineTo(w/2 + ringTopHalf, ringTop);
    ctx.lineTo(w/2 + ringBotHalf, ringBot);
    ctx.lineTo(w/2 - ringBotHalf, ringBot);
    ctx.closePath();
    const ringGrad = ctx.createLinearGradient(0, ringTop, 0, ringBot);
    ringGrad.addColorStop(0, '#15171f');
    ringGrad.addColorStop(1, '#0a0c11');
    ctx.fillStyle = ringGrad;
    ctx.fill();
    // grid lines on floor
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      const y = ringTop + (ringBot - ringTop) * t;
      const halfW = ringTopHalf + (ringBotHalf - ringTopHalf) * t;
      ctx.beginPath(); ctx.moveTo(w/2 - halfW, y); ctx.lineTo(w/2 + halfW, y); ctx.stroke();
    }
    for (let i = -4; i <= 4; i++) {
      const tx = i / 4;
      ctx.beginPath();
      ctx.moveTo(w/2 + tx * ringTopHalf, ringTop);
      ctx.lineTo(w/2 + tx * ringBotHalf, ringBot);
      ctx.stroke();
    }
    // Ring center logo (faint)
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    ctx.font = 'bold ' + Math.floor(w * 0.06) + 'px Anton, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SHADOW BOX', w/2, ringTop + (ringBot - ringTop) * 0.55);
    ctx.restore();

    // Ring rope (single bar near eye level for fighters)
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, ringTop); ctx.lineTo(w, ringTop); ctx.stroke();

    // Crowd silhouettes above ring
    drawCrowd(w, h, ringTop);

    // Drifting embers
    drawEmbers(w, h);

    // Spotlight bloom
    const bloom = ctx.createRadialGradient(w/2, h * 0.18, 0, w/2, h * 0.18, h * 0.7);
    bloom.addColorStop(0, 'rgba(255,255,255,0.06)');
    bloom.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, w, h);
  }

  function drawSpotCone(sx, sy, tx, ty, alpha, color) {
    const dx = tx - sx, dy = ty - sy;
    const len = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    const spread = 0.35;
    const halfW = len * spread;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(ang);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, hexAlpha(color, alpha));
    g.addColorStop(1, hexAlpha(color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len, halfW);
    ctx.lineTo(len, -halfW);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function hexAlpha(hex, a) {
    // accepts #rrggbb
    const r = parseInt(hex.slice(1,3),16);
    const g = parseInt(hex.slice(3,5),16);
    const b = parseInt(hex.slice(5,7),16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }

  function drawCrowd(w, h, ringTop) {
    const crowdTop = h * 0.32;
    const crowdBot = ringTop - 4;
    for (const c of crowd) {
      const rowT = c.row / 3;
      const y = crowdTop + (crowdBot - crowdTop) * rowT;
      const rowWidthFactor = 0.7 + rowT * 0.3;
      const x = (c.col - 0.5) * w * rowWidthFactor + w/2;
      const bob = Math.sin(nowMs * c.speed + c.phase) * 1.5;
      const headR = 4 + (1 - rowT) * 3;
      const shade = 8 + Math.floor(rowT * 14);
      ctx.fillStyle = 'rgb(' + shade + ',' + shade + ',' + (shade + 4) + ')';
      // body
      ctx.beginPath();
      ctx.ellipse(x, y + bob + headR * c.height, headR * c.width * 1.4, headR * 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
      // head
      ctx.beginPath();
      ctx.arc(x, y + bob, headR * c.height, 0, Math.PI * 2);
      ctx.fill();
      // occasional phone light
      if (c.phase < 0.4 && c.row < 2) {
        ctx.fillStyle = 'rgba(255,220,180,0.5)';
        ctx.fillRect(x - 0.5, y + bob + headR - 1, 1.5, 2.5);
      }
    }
  }

  function drawEmbers(w, h) {
    for (const e of embers) {
      e.x += e.vx; e.y += e.vy;
      if (e.y < 0) e.y = 1;
      if (e.x < 0) e.x = 1; if (e.x > 1) e.x = 0;
      const flick = 0.6 + Math.sin(nowMs * 0.003 + e.phase) * 0.4;
      ctx.fillStyle = 'rgba(255,200,140,' + (0.15 * flick) + ')';
      ctx.beginPath();
      ctx.arc(e.x * w, e.y * h, e.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------- Fighter drawing ----------
  // Stylized hooded boxer silhouette. Body parts are computed so we can
  // articulate arms, head and stance based on state.
  function drawFighter(side, baseX, baseY) {
    const f = fighters[side];
    const now = performance.now();
    const t = Math.min(1, (now - f.stateStart) / f.stateDur);

    // Offsets driven by state
    let offX = 0, offY = 0, leanX = 0, leanY = 0;
    let armReach = 0, armDir = null, armSwung = 0;
    let flash = 0, slumped = 0, raised = 0, jump = 0, wobble = 0;
    let crouch = 0;

    const breath = Math.sin(now / 700) * 1.5;
    offY = breath;
    crouch = Math.sin(now / 900 + (side === 'left' ? 0 : 1)) * 1.2; // idle bob in stance

    if (f.state.startsWith('dodge_')) {
      const dir = f.dir;
      const amt = (t < 0.45 ? t/0.45 : 1 - (t - 0.45)/0.55) * 36;
      if (dir === 'up')    leanY = -amt;
      if (dir === 'down')  leanY = amt * 0.6;
      if (dir === 'left')  leanX = -amt;
      if (dir === 'right') leanX = amt;
      if ((dir === 'left' || dir === 'right') && t > 0.1 && t < 0.5) spawnFootDust(side, baseX, baseY, dir);
    } else if (f.state.startsWith('swipe_')) {
      armDir = f.dir;
      armReach = (t < 0.35 ? (t/0.35) : (1 - (t-0.35)/0.65)) * 70;
      armSwung = t;
      // Forward lunge
      const fwd = side === 'left' ? 1 : -1;
      offX = fwd * 12 * Math.sin(t * Math.PI);
    } else if (f.state === 'hit') {
      flash = 1 - t;
      const back = side === 'left' ? -1 : 1;
      offX = back * 36 * (1 - easeOut(t));
      wobble = Math.sin(t * Math.PI * 6) * 4 * (1 - t);
      offY -= Math.sin(t * Math.PI) * 6;
    } else if (f.state === 'miss') {
      const fwd = side === 'left' ? 1 : -1;
      offX = fwd * 26 * Math.sin(t * Math.PI);
      leanY = 6 * Math.sin(t * Math.PI);
    } else if (f.state === 'win_round') {
      raised = Math.min(1, t * 2);
      offY -= Math.sin(t * Math.PI * 1.5) * 6;
    } else if (f.state === 'lose_round') {
      slumped = Math.min(1, t * 2);
    } else if (f.state === 'win_match') {
      jump = Math.abs(Math.sin(t * Math.PI * 2.5)) * 40;
      raised = 1;
    } else if (f.state.startsWith('taunt_')) {
      const tt = parseInt(f.state.slice(6), 10);
      if (tt === 0) raised = Math.sin(t * Math.PI * 3) * 0.5 + 0.5;
      else if (tt === 1) { armReach = Math.abs(Math.sin(t * Math.PI * 3)) * 50; armDir = side === 'left' ? 'right' : 'left'; }
      else offX = Math.sin(t * Math.PI * 6) * 14;
    }

    const x = baseX + offX + leanX + wobble;
    const y = baseY + offY + leanY - jump + slumped * 16 - crouch;
    const facing = side === 'left' ? 1 : -1;

    // -- Floor glow in player color (dramatic spot) --
    ctx.save();
    const floorGlow = ctx.createRadialGradient(baseX, baseY + 60, 4, baseX, baseY + 60, 180);
    floorGlow.addColorStop(0, hexAlpha(f.color, 0.55));
    floorGlow.addColorStop(0.35, hexAlpha(f.color, 0.22));
    floorGlow.addColorStop(1, hexAlpha(f.color, 0));
    ctx.fillStyle = floorGlow;
    ctx.beginPath();
    ctx.ellipse(baseX, baseY + 60, 180, 36, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // -- Backlight halo --
    ctx.save();
    const halo = ctx.createRadialGradient(baseX, baseY - 70, 6, baseX, baseY - 70, 220);
    halo.addColorStop(0, hexAlpha(f.color, 0.5));
    halo.addColorStop(0.5, hexAlpha(f.color, 0.15));
    halo.addColorStop(1, hexAlpha(f.color, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(baseX, baseY - 70, 220, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // -- Ground shadow ellipse --
    ctx.save();
    const shadowAlpha = 0.65 - jump * 0.008;
    ctx.fillStyle = 'rgba(0,0,0,' + Math.max(0.2, shadowAlpha) + ')';
    ctx.beginPath();
    ctx.ellipse(baseX, baseY + 62, 56 + jump * 0.4, 11 - jump * 0.05, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // -- Body silhouette --
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(facing, 1);

    // Scale up the whole fighter
    ctx.scale(1.35, 1.35);

    // Rim glow
    ctx.shadowColor = f.color;
    ctx.shadowBlur = 40;

    // Dimensions
    const torsoH = 78;
    const torsoTopW = 52;
    const torsoBotW = 44;
    const headR = 22;
    const hoodOverhang = 6;

    // Lean / dodge tilt
    const lean = leanX * 0.06;
    ctx.rotate(lean * 0.02);

    // -- Legs (boxer stance, slight separation) --
    drawLegs(slumped, raised);

    // -- Torso (hooded silhouette) --
    drawTorso(torsoH, torsoTopW, torsoBotW, headR, f.color, flash, slumped, raised);

    // -- Head with hood --
    drawHooded(torsoH, headR, hoodOverhang, slumped, raised, f.color, flash, side);

    // -- Belt accent --
    ctx.fillStyle = f.color;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(-torsoBotW/2 + 2, -6, torsoBotW - 4, 3);
    ctx.globalAlpha = 1;

    // -- Back arm (glove behind body) --
    drawArm({
      shoulderX: -16, shoulderY: -torsoH + 8,
      reach: raised * 50, dir: raised > 0 ? 'up' : null,
      gloveColor: f.color, gloveR: 11, sleeve: '#0c0d11',
      isBack: true, slumpY: slumped * 32,
    });

    // -- Front arm (the punching one) --
    drawArm({
      shoulderX: 16, shoulderY: -torsoH + 8,
      reach: armReach, dir: armDir,
      gloveColor: f.color, gloveR: 13, sleeve: '#0c0d11',
      isBack: false, swing: armSwung, slumpY: slumped * 24,
      raiseY: raised * 50,
    });

    ctx.restore();

    // -- Punch motion trail (after restoring transform) --
    if (armReach > 0 && armDir) {
      drawPunchTrail(x, y, armReach, armDir, facing, f.color);
    }

    // -- Clutch aura --
    if (clutchSide === side) {
      ctx.save();
      const aura = ctx.createRadialGradient(x, y - 30, 8, x, y - 30, 90);
      aura.addColorStop(0, 'rgba(255,184,56,0.35)');
      aura.addColorStop(1, 'rgba(255,184,56,0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(x, y - 30, 90, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawLegs(slumped, raised) {
    const stanceW = 18;
    ctx.fillStyle = '#0c0d11';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 0;
    // Back leg
    ctx.beginPath();
    ctx.moveTo(-stanceW - 4, -4);
    ctx.lineTo(-stanceW - 16, 56 + slumped * 4);
    ctx.lineTo(-stanceW - 4, 60 + slumped * 4);
    ctx.lineTo(-stanceW + 8, 0);
    ctx.closePath();
    ctx.fill();
    // Front leg
    ctx.beginPath();
    ctx.moveTo(stanceW - 4, -4);
    ctx.lineTo(stanceW + 4, 60 + slumped * 4);
    ctx.lineTo(stanceW + 18, 60 + slumped * 4);
    ctx.lineTo(stanceW + 10, 0);
    ctx.closePath();
    ctx.fill();
    // Shoes
    ctx.fillStyle = '#1a1c22';
    ctx.beginPath();
    ctx.ellipse(-stanceW - 8, 60 + slumped * 4, 14, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(stanceW + 10, 60 + slumped * 4, 16, 4, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawTorso(h, topW, botW, headR, color, flash, slumped, raised) {
    // Tapered torso silhouette
    const baseFill = '#1c2030';
    ctx.fillStyle = flash > 0 ? mixHex('#ff6677', baseFill, flash) : baseFill;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.5;
    const slump = slumped * 8;

    ctx.beginPath();
    ctx.moveTo(-topW/2, -h + slump);
    ctx.quadraticCurveTo(-topW/2 - 4, -h * 0.65, -botW/2 - 2, 0);
    ctx.lineTo(botW/2 + 2, 0);
    ctx.quadraticCurveTo(topW/2 + 4, -h * 0.65, topW/2, -h + slump);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Chest highlight
    const grad = ctx.createLinearGradient(0, -h, 0, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0.05)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle ribcage / muscle hints
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -h + 6);
    ctx.lineTo(0, -6);
    ctx.stroke();
  }

  function drawHooded(torsoH, headR, hoodOverhang, slumped, raised, color, flash, side) {
    const headX = 0;
    const headY = -torsoH - headR + 4 + slumped * 4;

    // Hood (drapes over shoulders)
    ctx.fillStyle = '#0a0b10';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.shadowBlur = 24;
    ctx.beginPath();
    ctx.moveTo(-headR - 12, headY + headR - 4);
    ctx.quadraticCurveTo(-headR - 10, headY - headR - 12, headX, headY - headR - 10);
    ctx.quadraticCurveTo(headR + 10, headY - headR - 12, headR + 12, headY + headR - 4);
    ctx.lineTo(headR + 6, headY + headR);
    ctx.quadraticCurveTo(headX, headY + headR - 2, -headR - 6, headY + headR);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Face shadow inside hood
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(headX - 2, headY + 2, headR - 4, headR - 2, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#000';
    ctx.fillRect(headX - headR, headY - headR, headR * 2, headR * 2);
    // Eye glow
    ctx.fillStyle = flash > 0 ? '#ff8a96' : color;
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 14;
    ctx.fillRect(headX - 8, headY - 4, 4, 2);
    ctx.fillRect(headX + 2, headY - 4, 4, 2);
    ctx.restore();

    ctx.shadowBlur = 0;
  }

  function drawArm({ shoulderX, shoulderY, reach, dir, gloveColor, gloveR, sleeve, isBack, swing, slumpY, raiseY }) {
    let endX = shoulderX + (isBack ? -10 : 22);
    let endY = shoulderY - 2;
    raiseY = raiseY || 0;
    slumpY = slumpY || 0;

    if (raiseY > 0) {
      endY -= raiseY; endX += isBack ? -10 : 10;
    } else if (slumpY > 0) {
      endY += slumpY * 0.8;
      endX += isBack ? -4 : 6;
    } else if (dir) {
      if (dir === 'up')    { endY -= reach;        endX += 4;       }
      if (dir === 'down')  { endY += reach * 0.65; endX += 6;       }
      if (dir === 'left')  { endX -= reach;        endY -= 6;       }
      if (dir === 'right') { endX += reach;        endY -= 4;       }
    }

    // Sleeve / forearm
    ctx.strokeStyle = sleeve;
    ctx.lineWidth = isBack ? 9 : 11;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    // Bend the arm
    const midX = (shoulderX + endX) / 2 + (isBack ? -4 : 6);
    const midY = (shoulderY + endY) / 2 + 4;
    ctx.quadraticCurveTo(midX, midY, endX, endY);
    ctx.stroke();

    // Sleeve accent stripe
    ctx.strokeStyle = gloveColor;
    ctx.lineWidth = 2;
    ctx.globalAlpha = isBack ? 0.5 : 0.85;
    ctx.beginPath();
    ctx.moveTo(shoulderX + (isBack ? -3 : 5), shoulderY + 4);
    ctx.quadraticCurveTo(midX, midY, endX, endY);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Glove
    ctx.shadowColor = gloveColor;
    ctx.shadowBlur = isBack ? 8 : 22;
    ctx.fillStyle = gloveColor;
    ctx.beginPath();
    ctx.arc(endX, endY, gloveR, 0, Math.PI * 2);
    ctx.fill();
    // Glove highlight
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.arc(endX - gloveR * 0.3, endY - gloveR * 0.4, gloveR * 0.45, 0, Math.PI * 2);
    ctx.fill();
    // Glove laces
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(endX + gloveR * 0.5, endY - 2);
    ctx.lineTo(endX + gloveR * 0.5, endY + 2);
    ctx.stroke();
  }

  function drawPunchTrail(x, y, reach, dir, facing, color) {
    if (reach < 8) return;
    const baseShoulder = { x: x + 16 * facing, y: y - 70 };
    let dx = 0, dy = 0;
    if (dir === 'up')    { dy = -reach; }
    if (dir === 'down')  { dy = reach * 0.65; }
    if (dir === 'left')  { dx = -reach * facing; dy = -6; }
    if (dir === 'right') { dx = reach * facing; dy = -4; }
    const end = { x: baseShoulder.x + dx, y: baseShoulder.y + dy };

    ctx.save();
    ctx.strokeStyle = hexAlpha(color, 0.35);
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      ctx.globalAlpha = 0.18 - i * 0.04;
      ctx.lineWidth = 18 - i * 3;
      ctx.beginPath();
      ctx.moveTo(baseShoulder.x, baseShoulder.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    }
    // Speed lines parallel to punch
    ctx.globalAlpha = 0.45;
    ctx.strokeStyle = hexAlpha(color, 0.7);
    ctx.lineWidth = 1.5;
    for (let i = 1; i <= 3; i++) {
      const off = i * 8;
      const perpX = -dy; const perpY = dx;
      const pLen = Math.hypot(perpX, perpY) || 1;
      const ox = (perpX / pLen) * off;
      const oy = (perpY / pLen) * off;
      ctx.beginPath();
      ctx.moveTo(baseShoulder.x + ox * 0.4, baseShoulder.y + oy * 0.4);
      ctx.lineTo(end.x + ox * 0.4, end.y + oy * 0.4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(baseShoulder.x - ox * 0.4, baseShoulder.y - oy * 0.4);
      ctx.lineTo(end.x - ox * 0.4, end.y - oy * 0.4);
      ctx.stroke();
    }
    ctx.restore();
  }

  function spawnFootDust(side, baseX, baseY, dir) {
    if (Math.random() > 0.35) return;
    dustPuffs.push({
      x: baseX + (Math.random() - 0.5) * 30,
      y: baseY + 56,
      vx: (dir === 'left' ? 0.4 : dir === 'right' ? -0.4 : 0) + (Math.random() - 0.5) * 0.5,
      vy: -0.3 - Math.random() * 0.4,
      life: 500,
      born: performance.now(),
      size: 4 + Math.random() * 6,
    });
  }

  function drawParticles(now) {
    particles = particles.filter(p => now - p.born < p.life);
    for (const p of particles) {
      const age = now - p.born;
      const t = age / p.life;
      if (p.kind === 'spark') {
        p.x += p.vx; p.y += p.vy;
        p.vy += 0.18;
        p.vx *= 0.97;
        ctx.save();
        ctx.globalAlpha = 1 - t;
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1 - t * 0.5) + 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (p.kind === 'ring') {
        ctx.save();
        ctx.globalAlpha = (1 - t) * 0.6;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 6 * (1 - t);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4 + t * 90, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    dustPuffs = dustPuffs.filter(d => now - d.born < d.life);
    for (const d of dustPuffs) {
      const age = now - d.born;
      const t = age / d.life;
      d.x += d.vx; d.y += d.vy;
      d.vy += 0.01;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.35;
      ctx.fillStyle = '#7a7464';
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size * (1 + t * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function mixHex(h1, h2, t) {
    const a = parseInt(h1.slice(1), 16);
    const b = parseInt(h2.slice(1), 16);
    const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
    const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
    const rr = Math.round(ar * t + br * (1 - t));
    const rg = Math.round(ag * t + bg * (1 - t));
    const rb = Math.round(ab * t + bb * (1 - t));
    return 'rgb(' + rr + ',' + rg + ',' + rb + ')';
  }

  // ---------- Main loop ----------
  function loop() {
    nowMs = performance.now();
    const w = window.innerWidth, h = window.innerHeight;

    // Screen shake
    let sx = 0, sy = 0;
    if (screenShake > 0) {
      sx = (Math.random() - 0.5) * screenShake;
      sy = (Math.random() - 0.5) * screenShake;
      screenShake *= 0.85;
      if (screenShake < 0.2) screenShake = 0;
    }

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.translate(sx, sy);

    drawBackground(w, h);
    // Fighters — out to the sides so they flank the input panel
    drawFighter('left',  w * 0.22, h * 0.66);
    drawFighter('right', w * 0.78, h * 0.66);

    drawParticles(nowMs);

    ctx.restore();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  // Also draw one frame synchronously so the canvas is non-empty even
  // when RAF is throttled (offscreen capture, background tab, etc.).
  try { loop(); } catch (e) { console.error('[ARENA] initial draw failed', e); }

  // ---------- Expose API ----------
  window.Arena = {
    setFighterState,
    setFighterColor,
    getFighter,
    shake,
    setClutch,
    clearClutch,
    spawnImpactParticles,
    spawnDust,
  };
})();
