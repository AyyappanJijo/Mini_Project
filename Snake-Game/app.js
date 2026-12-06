'use strict';
// ═══════════════════════════════════════════════════════════════════════
//  SNEK — Neon Arcade Snake
// ═══════════════════════════════════════════════════════════════════════

// ── Constants ──────────────────────────────────────────────────────────
const GRID  = 25;               // grid cell size in px
const COLS  = 24;               // board width in cells
const ROWS  = 24;               // board height in cells
const SIZE  = GRID * COLS;      // 600px logical canvas size
const POINTS_PER_LEVEL = 5;     // score needed to level up
const MAX_LEVEL        = 10;    // speed bar tops out here
const BONUS_LIFETIME   = 7000;  // ms a golden star stays on the board
const BONUS_CHANCE     = 0.25;  // chance a star spawns after eating fruit
const MAX_QUEUED_TURNS = 2;     // buffered direction inputs

const DIFFICULTIES = {
  easy:   { label: 'EASY',   base: 175, step: 7, min: 95, obstacles: 0, hint: 'Relaxed speed. Great for warming up.' },
  normal: { label: 'NORMAL', base: 150, step: 8, min: 60, obstacles: 0, hint: 'Balanced speed.' },
  hard:   { label: 'HARD',   base: 120, step: 8, min: 45, obstacles: 2, hint: 'Fast snake + crystal blocks every level!' },
};
const MODES = {
  walls: { label: 'WALLS', hint: 'Walls are deadly.' },
  wrap:  { label: 'WRAP',  hint: 'Edges wrap to the other side.' },
};

const COLORS = {
  bg:     '#06050f',
  bg2:    '#0c0a1f',
  cyan:   '#19f0ff',
  violet: '#8b5cff',
  pink:   '#ff3d9a',
  lime:   '#b8ff4a',
  amber:  '#ffbf3c',
};

// ── DOM refs ───────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const landingScreen = $('landing');
const gameScreen    = $('gameScreen');

const canvas = $('gameCanvas');
const ctx    = canvas.getContext('2d');

const scoreEl      = $('score');
const highScoreEl  = $('highScore');
const levelEl      = $('level');
const lengthEl     = $('lengthVal');
const speedBarEl   = $('speedBar');
const speedValEl   = $('speedVal');
const statusDotEl  = $('statusDot');
const statusTxtEl  = $('statusTxt');
const finalScoreEl = $('finalScore');
const finalLevelEl = $('finalLevel');
const finalLengthEl= $('finalLength');
const newBestMsg   = $('newBestMsg');
const modeTagEl    = $('modeTag');
const toastEl      = $('toast');
const progFillEl   = $('levelProgress');
const progTxtEl    = $('levelProgressTxt');

const startOverlay    = $('startOverlay');
const pauseOverlay    = $('pauseOverlay');
const gameOverOverlay = $('gameOverOverlay');

// ── Persistent settings ────────────────────────────────────────────────
const SETTINGS_KEY = 'snek_settings';
const SOUND_KEY    = 'snek_sound';

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (s && DIFFICULTIES[s.difficulty] && MODES[s.mode]) return s;
  } catch (e) {}
  return { difficulty: 'normal', mode: 'walls' };
}
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
}
function bestKey()  { return `snek_best_${settings.difficulty}_${settings.mode}`; }
function loadBest() { try { return parseInt(localStorage.getItem(bestKey())) || 0; } catch (e) { return 0; } }
function saveBest(v){ try { localStorage.setItem(bestKey(), v); } catch (e) {} }

let settings = loadSettings();
let soundOn  = (() => { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch (e) { return true; } })();

// ── Game state ─────────────────────────────────────────────────────────
let snake, dir, dirQueue, food, bonus, obstacles;
let score, level, highScore;
let running = false, paused = false, gameStarted = false, dead = false;
let lastTick = 0, bonusLeft = 0;
let particles = [], floaters = [];
let shake = 0, flash = 0, clock = 0;
let toastTimer = null;

// ── HiDPI canvas setup ─────────────────────────────────────────────────
function setupCanvas(cv, logicalSize) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.width  = logicalSize * dpr;
  cv.height = logicalSize * dpr;
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  return c;
}
setupCanvas(canvas, SIZE);

// ═══════════════════════════════════════════════════════════════════════
//  AUDIO (Web Audio API — no files needed)
// ═══════════════════════════════════════════════════════════════════════
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx;

function getAudio() {
  if (!audioCtx) audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function playTone(freq, type, duration, gainVal = 0.15, delay = 0) {
  if (!soundOn) return;
  try {
    const ac   = getAudio();
    const t0   = ac.currentTime + delay;
    const osc  = ac.createOscillator();
    const gain = ac.createGain();
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(gainVal, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
    osc.start(t0);
    osc.stop(t0 + duration);
  } catch (e) {}
}

function sfxEat()   { playTone(520, 'square', 0.08, 0.12); playTone(780, 'square', 0.08, 0.09, 0.06); }
function sfxBonus() { [660, 880, 1100, 1320].forEach((f, i) => playTone(f, 'triangle', 0.1, 0.14, i * 0.06)); }
function sfxDie()   { playTone(180, 'sawtooth', 0.4, 0.25); playTone(100, 'sawtooth', 0.5, 0.25, 0.2); }
function sfxLevel() { [600, 700, 900, 1200].forEach((f, i) => playTone(f, 'square', 0.12, 0.12, i * 0.08)); }
function sfxPause() { playTone(300, 'sine', 0.15, 0.1); }
function sfxClick() { playTone(440, 'sine', 0.06, 0.08); }

function updateSoundButtons() {
  const icon = soundOn ? '🔊' : '🔇';
  $('soundBtn').textContent = icon;
  $('soundBtnLanding').textContent = icon;
}
function toggleSound() {
  soundOn = !soundOn;
  try { localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off'); } catch (e) {}
  updateSoundButtons();
  if (soundOn) sfxClick();
}
$('soundBtn').addEventListener('click', toggleSound);
$('soundBtnLanding').addEventListener('click', toggleSound);
updateSoundButtons();

// ═══════════════════════════════════════════════════════════════════════
//  SCREENS & LANDING PAGE
// ═══════════════════════════════════════════════════════════════════════
let currentScreen = 'landing';

function showScreen(name) {
  currentScreen = name;
  landingScreen.classList.toggle('active', name === 'landing');
  gameScreen.classList.toggle('active', name === 'game');
  window.scrollTo(0, 0);
}

function syncPickerUI() {
  document.querySelectorAll('#diffChips .chip').forEach(c =>
    c.classList.toggle('active', c.dataset.diff === settings.difficulty));
  document.querySelectorAll('#modeChips .chip').forEach(c =>
    c.classList.toggle('active', c.dataset.mode === settings.mode));
  $('pickerHint').textContent = `${DIFFICULTIES[settings.difficulty].hint} ${MODES[settings.mode].hint}`;
  $('landingBest').textContent = loadBest();
  modeTagEl.textContent = `${DIFFICULTIES[settings.difficulty].label} · ${MODES[settings.mode].label}`;
}

document.querySelectorAll('#diffChips .chip').forEach(btn =>
  btn.addEventListener('click', () => { settings.difficulty = btn.dataset.diff; saveSettings(); syncPickerUI(); sfxClick(); }));
document.querySelectorAll('#modeChips .chip').forEach(btn =>
  btn.addEventListener('click', () => { settings.mode = btn.dataset.mode; saveSettings(); syncPickerUI(); sfxClick(); }));

function openGameScreen() {
  showScreen('game');
  highScore = loadBest();
  highScoreEl.textContent = highScore;
  syncPickerUI();
  initGame();
  hideAllOverlays();
  startOverlay.classList.remove('hidden');
  setStatus('READY', 'off');
}

function goToMenu() {
  running = false; paused = false; gameStarted = false;
  hideAllOverlays();
  syncPickerUI();
  showScreen('landing');
}

$('playBtn').addEventListener('click', () => { sfxClick(); openGameScreen(); });
$('menuBtn').addEventListener('click', goToMenu);
$('pauseMenuBtn').addEventListener('click', goToMenu);
$('overMenuBtn').addEventListener('click', goToMenu);

// ═══════════════════════════════════════════════════════════════════════
//  BACKGROUND — drifting neon particles
// ═══════════════════════════════════════════════════════════════════════
const bgCanvas = $('bgCanvas');
let bgCtx, bgW = 0, bgH = 0;
const bgDots = [];

function resizeBg() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  bgW = window.innerWidth; bgH = window.innerHeight;
  bgCanvas.width = bgW * dpr; bgCanvas.height = bgH * dpr;
  bgCtx = bgCanvas.getContext('2d');
  bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  bgDots.length = 0;
  const n = Math.round((bgW * bgH) / 22000);
  for (let i = 0; i < n; i++) {
    bgDots.push({
      x: Math.random() * bgW, y: Math.random() * bgH,
      r: Math.random() * 1.8 + 0.4,
      vx: (Math.random() - 0.5) * 0.25, vy: -(Math.random() * 0.3 + 0.05),
      c: [COLORS.cyan, COLORS.violet, COLORS.pink][i % 3],
      tw: Math.random() * Math.PI * 2,
    });
  }
}
window.addEventListener('resize', resizeBg);
resizeBg();

function drawBg() {
  bgCtx.clearRect(0, 0, bgW, bgH);
  for (const d of bgDots) {
    d.x += d.vx; d.y += d.vy; d.tw += 0.02;
    if (d.y < -4) { d.y = bgH + 4; d.x = Math.random() * bgW; }
    if (d.x < -4) d.x = bgW + 4;
    if (d.x > bgW + 4) d.x = -4;
    bgCtx.globalAlpha = 0.35 + Math.sin(d.tw) * 0.3;
    bgCtx.fillStyle = d.c;
    bgCtx.shadowBlur = 10; bgCtx.shadowColor = d.c;
    bgCtx.beginPath(); bgCtx.arc(d.x, d.y, d.r, 0, Math.PI * 2); bgCtx.fill();
  }
  bgCtx.globalAlpha = 1; bgCtx.shadowBlur = 0;
}

// ═══════════════════════════════════════════════════════════════════════
//  GAME LOGIC
// ═══════════════════════════════════════════════════════════════════════
function cfg() { return DIFFICULTIES[settings.difficulty]; }

function getSpeed() {
  const c = cfg();
  return Math.max(c.min, c.base - (level - 1) * c.step);
}

function initGame() {
  snake     = [{ x: 12, y: 12 }, { x: 11, y: 12 }, { x: 10, y: 12 }];
  dir       = { x: 1, y: 0 };
  dirQueue  = [];
  obstacles = [];
  bonus     = null;
  bonusLeft = 0;
  particles = [];
  floaters  = [];
  score = 0; level = 1;
  running = false; paused = false; dead = false;
  shake = 0; flash = 0;
  placeFood();
  updateUI();
}

function isOccupied(x, y, includeFood = true) {
  if (snake.some(s => s.x === x && s.y === y)) return true;
  if (obstacles.some(o => o.x === x && o.y === y)) return true;
  if (includeFood && food && food.x === x && food.y === y) return true;
  if (bonus && bonus.x === x && bonus.y === y) return true;
  return false;
}

function randomFreeCell(minHeadDist = 0) {
  for (let tries = 0; tries < 500; tries++) {
    const x = Math.floor(Math.random() * COLS);
    const y = Math.floor(Math.random() * ROWS);
    if (isOccupied(x, y)) continue;
    if (minHeadDist) {
      const h = snake[0];
      if (Math.abs(x - h.x) + Math.abs(y - h.y) < minHeadDist) continue;
    }
    return { x, y };
  }
  return null;
}

function placeFood() {
  food = null;
  food = randomFreeCell();
}

function spawnBonus() {
  const pos = randomFreeCell();
  if (!pos) return;
  bonus = pos;
  bonusLeft = BONUS_LIFETIME;
  showToast('★ BONUS STAR!');
}

function addObstacles(n) {
  for (let i = 0; i < n; i++) {
    // keep blocks away from the head and out of the snake's straight path
    const pos = randomFreeCell(7);
    if (pos) obstacles.push(pos);
  }
}

function queueDirection(nd) {
  const ref = dirQueue.length ? dirQueue[dirQueue.length - 1] : dir;
  if (nd.x === ref.x && nd.y === ref.y) return;      // same direction
  if (nd.x === -ref.x && nd.y === -ref.y) return;    // no reversing
  if (dirQueue.length < MAX_QUEUED_TURNS) dirQueue.push(nd);
}

function tick() {
  if (dirQueue.length) dir = dirQueue.shift();

  let hx = snake[0].x + dir.x;
  let hy = snake[0].y + dir.y;

  if (settings.mode === 'wrap') {
    hx = (hx + COLS) % COLS;
    hy = (hy + ROWS) % ROWS;
  } else if (hx < 0 || hx >= COLS || hy < 0 || hy >= ROWS) {
    return endGame();
  }

  const head = { x: hx, y: hy };
  const eatsFood  = food  && head.x === food.x  && head.y === food.y;
  const eatsBonus = bonus && head.x === bonus.x && head.y === bonus.y;
  const grows = eatsFood || eatsBonus;

  // Obstacle collision
  if (obstacles.some(o => o.x === head.x && o.y === head.y)) return endGame();

  // Self collision (the tail cell frees up if we are not growing)
  const body = grows ? snake : snake.slice(0, -1);
  if (body.some(s => s.x === head.x && s.y === head.y)) return endGame();

  snake.unshift(head);

  if (eatsFood) {
    score += 1;
    sfxEat();
    burst(head.x, head.y, COLORS.pink, 14);
    floatText(head.x, head.y, '+1', COLORS.pink);
    placeFood();
    if (!bonus && Math.random() < BONUS_CHANCE) spawnBonus();
  } else if (eatsBonus) {
    score += 5;
    sfxBonus();
    burst(head.x, head.y, COLORS.amber, 26);
    floatText(head.x, head.y, '+5', COLORS.amber);
    bonus = null; bonusLeft = 0;
  } else {
    snake.pop();
  }

  if (grows) {
    popStat(scoreEl);
    const newLevel = Math.floor(score / POINTS_PER_LEVEL) + 1;
    if (newLevel > level) {
      level = newLevel;
      sfxLevel();
      flash = 1;
      showToast(`LEVEL ${level}`);
      if (cfg().obstacles) addObstacles(cfg().obstacles);
    }
  }

  updateUI();
}

function startGame() {
  hideAllOverlays();
  initGame();
  running = true; gameStarted = true;
  lastTick = performance.now();
  setStatus('PLAYING', '');
  try { getAudio(); } catch (e) {}
  sfxClick();
}

function endGame() {
  running = false; dead = true;
  sfxDie();
  shake = 14;
  burst(snake[0].x, snake[0].y, COLORS.cyan, 40);

  finalScoreEl.textContent  = score;
  finalLevelEl.textContent  = level;
  finalLengthEl.textContent = snake.length;

  if (score > highScore) {
    highScore = score;
    saveBest(highScore);
    highScoreEl.textContent = highScore;
    newBestMsg.style.display = 'block';
  } else {
    newBestMsg.style.display = 'none';
  }

  setStatus('DEAD', 'danger');
  // let the player see the crash for a moment before the overlay appears
  setTimeout(() => { if (dead) gameOverOverlay.classList.remove('hidden'); }, 550);
}

function togglePause() {
  if (!gameStarted || dead) return;
  if (paused) {
    paused = false; running = true;
    lastTick = performance.now();
    pauseOverlay.classList.add('hidden');
    setStatus('PLAYING', '');
  } else if (running) {
    paused = true; running = false;
    pauseOverlay.classList.remove('hidden');
    setStatus('PAUSED', 'paused');
  } else return;
  sfxPause();
}

function hideAllOverlays() {
  startOverlay.classList.add('hidden');
  pauseOverlay.classList.add('hidden');
  gameOverOverlay.classList.add('hidden');
}

// ── UI updates ─────────────────────────────────────────────────────────
function updateUI() {
  scoreEl.textContent  = score;
  levelEl.textContent  = level;
  lengthEl.textContent = snake.length;

  const pct = Math.min(((level - 1) / (MAX_LEVEL - 1)) * 100, 100);
  speedBarEl.style.setProperty('--lvl', (10 + pct * 0.9) + '%');
  speedValEl.textContent = level + 'x';

  const into = score % POINTS_PER_LEVEL;
  progFillEl.style.width = (into / POINTS_PER_LEVEL * 100) + '%';
  progTxtEl.textContent  = `${into} / ${POINTS_PER_LEVEL}`;
}

function setStatus(txt, cls) {
  statusTxtEl.textContent = txt;
  statusDotEl.className   = 'status-dot' + (cls ? ' ' + cls : '');
}

function popStat(el) {
  el.classList.add('pop');
  setTimeout(() => el.classList.remove('pop'), 150);
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1400);
}

// ═══════════════════════════════════════════════════════════════════════
//  PARTICLES & FLOATING TEXT
// ═══════════════════════════════════════════════════════════════════════
function burst(gx, gy, color, n) {
  const cx = gx * GRID + GRID / 2, cy = gy * GRID + GRID / 2;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = Math.random() * 3.2 + 0.8;
    particles.push({
      x: cx, y: cy,
      vx: Math.cos(a) * s, vy: Math.sin(a) * s,
      life: 1, decay: Math.random() * 0.025 + 0.02,
      r: Math.random() * 2.6 + 1, color,
    });
  }
}

function floatText(gx, gy, text, color) {
  floaters.push({ x: gx * GRID + GRID / 2, y: gy * GRID, text, color, life: 1 });
}

function stepParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx; p.y += p.vy; p.vx *= 0.96; p.vy *= 0.96;
    p.life -= p.decay;
    if (p.life <= 0) particles.splice(i, 1);
  }
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i];
    f.y -= 0.7; f.life -= 0.02;
    if (f.life <= 0) floaters.splice(i, 1);
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  DRAWING
// ═══════════════════════════════════════════════════════════════════════
function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

function drawBoardBackground(c, cols, rows, g, time) {
  const w = cols * g, h = rows * g;
  const grd = c.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, w * 0.75);
  grd.addColorStop(0, '#120e2c');
  grd.addColorStop(1, COLORS.bg);
  c.fillStyle = grd;
  c.fillRect(0, 0, w, h);

  // checker tiles
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      if ((x + y) % 2 === 0) {
        c.fillStyle = 'rgba(139,92,255,0.045)';
        c.fillRect(x * g, y * g, g, g);
      }
    }
  }
  // grid dots
  c.fillStyle = 'rgba(25,240,255,0.10)';
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      c.fillRect(x * g + g / 2 - 1, y * g + g / 2 - 1, 2, 2);
    }
  }
}

function drawFruit(c, gx, gy, g, time) {
  const cx = gx * g + g / 2;
  const cy = gy * g + g / 2;
  const pulse = 1 + Math.sin(time * 0.006) * 0.08;
  const R = (g / 2 - 3) * pulse;

  // glow
  const glow = c.createRadialGradient(cx, cy, 2, cx, cy, g * 1.2);
  glow.addColorStop(0, 'rgba(255,61,154,0.55)');
  glow.addColorStop(1, 'rgba(255,61,154,0)');
  c.fillStyle = glow;
  c.beginPath(); c.arc(cx, cy, g * 1.2, 0, Math.PI * 2); c.fill();

  // body
  const body = c.createRadialGradient(cx - R * 0.3, cy - R * 0.3, 1, cx, cy, R);
  body.addColorStop(0, '#ff9ac8');
  body.addColorStop(1, COLORS.pink);
  c.fillStyle = body;
  c.shadowBlur = 16; c.shadowColor = COLORS.pink;
  c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();
  c.shadowBlur = 0;

  // stem + leaf
  c.strokeStyle = '#7a4a2a'; c.lineWidth = 2; c.lineCap = 'round';
  c.beginPath(); c.moveTo(cx, cy - R + 1); c.lineTo(cx + 1.5, cy - R - 4); c.stroke();
  c.fillStyle = COLORS.lime;
  c.beginPath(); c.ellipse(cx + 5, cy - R - 2, 4.5, 2.2, -0.5, 0, Math.PI * 2); c.fill();

  // shine
  c.fillStyle = 'rgba(255,255,255,0.55)';
  c.beginPath(); c.arc(cx - R * 0.35, cy - R * 0.35, R * 0.22, 0, Math.PI * 2); c.fill();
}

function starPath(c, cx, cy, spikes, outer, inner, rot) {
  let a = rot;
  const step = Math.PI / spikes;
  c.beginPath();
  for (let i = 0; i < spikes; i++) {
    c.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer); a += step;
    c.lineTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner); a += step;
  }
  c.closePath();
}

function drawBonus(c, gx, gy, g, time) {
  const cx = gx * g + g / 2;
  const cy = gy * g + g / 2;
  const frac = Math.max(bonusLeft / BONUS_LIFETIME, 0);

  // flicker when about to vanish
  if (frac < 0.25 && Math.floor(time / 120) % 2 === 0) return;

  const glow = c.createRadialGradient(cx, cy, 2, cx, cy, g * 1.5);
  glow.addColorStop(0, 'rgba(255,191,60,0.6)');
  glow.addColorStop(1, 'rgba(255,191,60,0)');
  c.fillStyle = glow;
  c.beginPath(); c.arc(cx, cy, g * 1.5, 0, Math.PI * 2); c.fill();

  c.fillStyle = COLORS.amber;
  c.shadowBlur = 20; c.shadowColor = COLORS.amber;
  starPath(c, cx, cy, 5, g / 2 - 1, g / 4.2, time * 0.003 - Math.PI / 2);
  c.fill();
  c.shadowBlur = 0;

  // countdown ring
  c.strokeStyle = 'rgba(255,191,60,0.85)';
  c.lineWidth = 2;
  c.beginPath();
  c.arc(cx, cy, g * 0.78, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
  c.stroke();
}

function drawObstacle(c, gx, gy, g, time) {
  const x = gx * g + 2, y = gy * g + 2, s = g - 4;
  const grd = c.createLinearGradient(x, y, x + s, y + s);
  grd.addColorStop(0, '#5b3bd1');
  grd.addColorStop(1, '#241160');
  c.fillStyle = grd;
  c.shadowBlur = 12; c.shadowColor = COLORS.violet;
  roundRect(c, x, y, s, s, 5);
  c.fill();
  c.shadowBlur = 0;
  c.strokeStyle = 'rgba(25,240,255,0.55)';
  c.lineWidth = 1.2;
  roundRect(c, x, y, s, s, 5);
  c.stroke();
  // facet lines
  c.strokeStyle = 'rgba(255,255,255,0.18)';
  c.beginPath();
  c.moveTo(x + 3, y + s - 3); c.lineTo(x + s / 2, y + s / 2); c.lineTo(x + s - 3, y + 3);
  c.stroke();
}

// colour ramp head (cyan) → tail (violet/pink)
function segmentColor(t) {
  const h = 185 + t * 95;           // 185 (cyan) → 280 (violet)
  const l = 58 - t * 12;
  return `hsl(${h}, 100%, ${l}%)`;
}

function drawSnake(c, body, d, g, time) {
  const n = body.length;
  const pad = 2;
  const sz = g - pad * 2;

  // pass 1: connectors so the body looks continuous
  for (let i = n - 1; i > 0; i--) {
    const a = body[i], b = body[i - 1];
    if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) !== 1) continue; // skip wrap jumps
    c.fillStyle = segmentColor(i / Math.max(n - 1, 1));
    // draw a rect spanning the seam between the two cells
    const sx = a.x !== b.x ? Math.min(a.x, b.x) * g + g - pad - 4 : a.x * g + pad;
    const sy = a.y !== b.y ? Math.min(a.y, b.y) * g + g - pad - 4 : a.y * g + pad;
    c.fillRect(sx, sy, a.x !== b.x ? 8 : sz, a.y !== b.y ? 8 : sz);
  }

  // pass 2: segments, tail first so the head sits on top
  for (let i = n - 1; i >= 0; i--) {
    const seg = body[i];
    const x = seg.x * g + pad, y = seg.y * g + pad;
    const t = i / Math.max(n - 1, 1);
    const isHead = i === 0;

    if (isHead) { c.shadowBlur = 24; c.shadowColor = COLORS.cyan; }
    else if (i < 6) { c.shadowBlur = 8; c.shadowColor = 'rgba(25,240,255,0.5)'; }

    // taper the tail slightly
    const shrink = i > n - 4 && n > 5 ? (i - (n - 4)) * 1.2 : 0;
    c.fillStyle = segmentColor(t);
    roundRect(c, x + shrink, y + shrink, sz - shrink * 2, sz - shrink * 2, isHead ? 8 : 6);
    c.fill();
    c.shadowBlur = 0;

    // glossy highlight
    if (!isHead) {
      c.fillStyle = 'rgba(255,255,255,0.12)';
      roundRect(c, x + 3 + shrink, y + 3 + shrink, sz - 6 - shrink * 2, (sz - shrink * 2) / 3, 3);
      c.fill();
    } else {
      drawHead(c, x, y, sz, d, time);
    }
  }
}

function drawHead(c, x, y, sz, d, time) {
  // tongue flicker
  if (Math.floor(time / 260) % 3 === 0) {
    const mx = x + sz / 2 + d.x * (sz / 2);
    const my = y + sz / 2 + d.y * (sz / 2);
    c.strokeStyle = COLORS.pink; c.lineWidth = 1.6; c.lineCap = 'round';
    c.beginPath(); c.moveTo(mx, my);
    c.lineTo(mx + d.x * 6, my + d.y * 6);
    c.moveTo(mx + d.x * 6, my + d.y * 6);
    c.lineTo(mx + d.x * 9 + d.y * 3, my + d.y * 9 + d.x * 3);
    c.moveTo(mx + d.x * 6, my + d.y * 6);
    c.lineTo(mx + d.x * 9 - d.y * 3, my + d.y * 9 - d.x * 3);
    c.stroke();
  }

  // eyes sit on either side of the facing direction
  const cx = x + sz / 2, cy = y + sz / 2;
  const fwd = sz * 0.2, side = sz * 0.24;
  const px = -d.y, py = d.x; // perpendicular
  const eyes = [
    { x: cx + d.x * fwd + px * side, y: cy + d.y * fwd + py * side },
    { x: cx + d.x * fwd - px * side, y: cy + d.y * fwd - py * side },
  ];
  for (const e of eyes) {
    c.fillStyle = '#fff';
    c.beginPath(); c.arc(e.x, e.y, sz * 0.15, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#06050f';
    c.beginPath(); c.arc(e.x + d.x * 1.6, e.y + d.y * 1.6, sz * 0.085, 0, Math.PI * 2); c.fill();
  }
}

function drawParticles(c) {
  for (const p of particles) {
    c.globalAlpha = Math.max(p.life, 0);
    c.fillStyle = p.color;
    c.shadowBlur = 10; c.shadowColor = p.color;
    c.beginPath(); c.arc(p.x, p.y, p.r, 0, Math.PI * 2); c.fill();
  }
  c.globalAlpha = 1; c.shadowBlur = 0;

  c.font = "16px 'Audiowide', sans-serif";
  c.textAlign = 'center';
  for (const f of floaters) {
    c.globalAlpha = Math.max(f.life, 0);
    c.fillStyle = f.color;
    c.shadowBlur = 12; c.shadowColor = f.color;
    c.fillText(f.text, f.x, f.y);
  }
  c.globalAlpha = 1; c.shadowBlur = 0;
}

function drawFrame(time) {
  ctx.save();

  // screen shake on death
  if (shake > 0.3) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    shake *= 0.88;
  }

  drawBoardBackground(ctx, COLS, ROWS, GRID, time);

  obstacles.forEach(o => drawObstacle(ctx, o.x, o.y, GRID, time));
  if (food)  drawFruit(ctx, food.x, food.y, GRID, time);
  if (bonus) drawBonus(ctx, bonus.x, bonus.y, GRID, time);
  drawSnake(ctx, snake, dir, GRID, time);
  drawParticles(ctx);

  // level-up flash
  if (flash > 0.02) {
    ctx.fillStyle = `rgba(25,240,255,${flash * 0.18})`;
    ctx.fillRect(0, 0, SIZE, SIZE);
    flash *= 0.9;
  }
  // death tint
  if (dead) {
    ctx.fillStyle = 'rgba(255,61,154,0.14)';
    ctx.fillRect(0, 0, SIZE, SIZE);
  }
  // wrap mode: dashed border to show edges are open
  if (settings.mode === 'wrap') {
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = 'rgba(25,240,255,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, SIZE - 2, SIZE - 2);
    ctx.setLineDash([]);
  } else {
    ctx.strokeStyle = 'rgba(255,61,154,0.45)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, SIZE - 3, SIZE - 3);
  }

  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════════════
//  LANDING PAGE DEMO — autopilot snake
// ═══════════════════════════════════════════════════════════════════════
const demoCanvas = $('demoCanvas');
const DEMO_G = 20, DEMO_COLS = 20, DEMO_ROWS = 20, DEMO_SIZE = DEMO_G * DEMO_COLS;
const dctx = setupCanvas(demoCanvas, DEMO_SIZE);
let demo = null, demoLast = 0;

function demoReset() {
  demo = {
    snake: [{ x: 6, y: 10 }, { x: 5, y: 10 }, { x: 4, y: 10 }],
    dir: { x: 1, y: 0 },
    food: null, score: 0,
    particles: [],
  };
  demoPlaceFood();
}
function demoPlaceFood() {
  let p;
  do {
    p = { x: Math.floor(Math.random() * DEMO_COLS), y: Math.floor(Math.random() * DEMO_ROWS) };
  } while (demo.snake.some(s => s.x === p.x && s.y === p.y));
  demo.food = p;
}
function demoSafe(x, y, body) {
  if (x < 0 || x >= DEMO_COLS || y < 0 || y >= DEMO_ROWS) return false;
  return !body.some((s, i) => i < body.length - 1 && s.x === x && s.y === y);
}
function demoStep() {
  const h = demo.snake[0];
  const options = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]
    .filter(d => !(d.x === -demo.dir.x && d.y === -demo.dir.y))
    .filter(d => demoSafe(h.x + d.x, h.y + d.y, demo.snake));
  if (!options.length) { demoReset(); return; }
  // greedy: pick the option that gets closest to the food
  options.sort((a, b) =>
    (Math.abs(h.x + a.x - demo.food.x) + Math.abs(h.y + a.y - demo.food.y)) -
    (Math.abs(h.x + b.x - demo.food.x) + Math.abs(h.y + b.y - demo.food.y)));
  demo.dir = options[0];
  const nh = { x: h.x + demo.dir.x, y: h.y + demo.dir.y };
  demo.snake.unshift(nh);
  if (nh.x === demo.food.x && nh.y === demo.food.y) {
    demo.score++;
    demoPlaceFood();
    if (demo.snake.length > 40) demoReset();
  } else {
    demo.snake.pop();
  }
}
function drawDemo(time) {
  if (time - demoLast > 110) { demoStep(); demoLast = time; }
  drawBoardBackground(dctx, DEMO_COLS, DEMO_ROWS, DEMO_G, time);
  drawFruit(dctx, demo.food.x, demo.food.y, DEMO_G, time);
  drawSnake(dctx, demo.snake, demo.dir, DEMO_G, time);
  dctx.strokeStyle = 'rgba(25,240,255,0.25)';
  dctx.lineWidth = 2;
  dctx.strokeRect(1, 1, DEMO_SIZE - 2, DEMO_SIZE - 2);
}
demoReset();

// ═══════════════════════════════════════════════════════════════════════
//  MAIN LOOP (requestAnimationFrame)
// ═══════════════════════════════════════════════════════════════════════
let lastFrame = 0;
function frame(time) {
  const dt = Math.min(time - (lastFrame || time), 100);
  lastFrame = time;
  clock = time;

  drawBg();

  if (currentScreen === 'landing') {
    drawDemo(time);
  } else {
    if (running && !paused) {
      // fixed-timestep logic, catching up if the tab lagged
      let guard = 0;
      while (time - lastTick >= getSpeed() && running && guard++ < 4) {
        lastTick += getSpeed();
        tick();
      }
      // bonus star countdown
      if (bonus) {
        bonusLeft -= dt;
        if (bonusLeft <= 0) { bonus = null; bonusLeft = 0; }
      }
    }
    stepParticles();
    drawFrame(time);
  }
  requestAnimationFrame(frame);
}

// ═══════════════════════════════════════════════════════════════════════
//  CONTROLS
// ═══════════════════════════════════════════════════════════════════════
const DIRS = {
  arrowup:    { x: 0, y: -1 }, w: { x: 0, y: -1 },
  arrowdown:  { x: 0, y:  1 }, s: { x: 0, y:  1 },
  arrowleft:  { x: -1, y: 0 }, a: { x: -1, y: 0 },
  arrowright: { x:  1, y: 0 }, d: { x:  1, y: 0 },
};
const BTN_DIRS = {
  up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
};

document.addEventListener('keydown', e => {
  const key = e.key.toLowerCase();

  if (key === 'm') { toggleSound(); return; }

  // landing page: Enter / Space starts the game
  if (currentScreen === 'landing') {
    if (e.key === 'Enter') { e.preventDefault(); openGameScreen(); }
    return;
  }

  // game screen
  if (key === 'escape') { goToMenu(); return; }

  if (e.key === ' ') {
    e.preventDefault();
    if (!gameStarted) startGame();
    else if (dead) startGame();
    else togglePause();
    return;
  }
  if (e.key === 'Enter' && (dead || !gameStarted)) { startGame(); return; }

  if (key === 'p') { e.preventDefault(); togglePause(); return; }
  if (key === 'r') { e.preventDefault(); if (gameStarted || dead) startGame(); return; }

  const nd = DIRS[key];
  if (!nd) return;
  e.preventDefault();
  if (!running || paused) return;
  queueDirection(nd);
});

// ── Overlay buttons ────────────────────────────────────────────────────
$('startBtn').addEventListener('click', startGame);
$('resumeBtn').addEventListener('click', togglePause);
$('restartBtn').addEventListener('click', startGame);

// ── On-screen D-pad ────────────────────────────────────────────────────
document.querySelectorAll('#dpad button').forEach(btn => {
  const act = () => {
    const k = btn.dataset.dir;
    if (k === 'pause') {
      if (!gameStarted || dead) startGame(); else togglePause();
      return;
    }
    if (!gameStarted) { startGame(); }
    if (running && !paused) queueDirection(BTN_DIRS[k]);
  };
  btn.addEventListener('touchstart', e => { e.preventDefault(); act(); }, { passive: false });
  btn.addEventListener('click', act);
});

// ── Swipe support ──────────────────────────────────────────────────────
let touchStart = null;
canvas.addEventListener('touchstart', e => {
  touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });

canvas.addEventListener('touchend', e => {
  if (!touchStart) return;
  const dx = e.changedTouches[0].clientX - touchStart.x;
  const dy = e.changedTouches[0].clientY - touchStart.y;
  touchStart = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;   // tap, not swipe
  if (running && !paused) {
    if (Math.abs(dx) > Math.abs(dy)) queueDirection(dx > 0 ? { x: 1, y: 0 } : { x: -1, y: 0 });
    else                              queueDirection(dy > 0 ? { x: 0, y: 1 } : { x: 0, y: -1 });
  }
}, { passive: true });

// Tap on the start overlay starts the game on touch devices
startOverlay.addEventListener('touchend', e => { if (e.target === startOverlay) startGame(); }, { passive: true });

// Auto-pause when the tab is hidden
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running && !paused) togglePause();
});

// ═══════════════════════════════════════════════════════════════════════
//  BOOT
// ═══════════════════════════════════════════════════════════════════════
highScore = loadBest();
highScoreEl.textContent = highScore;
syncPickerUI();
initGame();
requestAnimationFrame(frame);
