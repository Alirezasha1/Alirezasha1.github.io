'use strict';

const COUNT = 10;
const DEFAULT_DIFFICULTY = 'easy';
const DIFFICULTIES = {
  easiest: [1500, 1000],
  easy: [1000, 2000],
  medium: [700, 3000],
  hard: [500, 4000],
};
const STORAGE_KEY = 'harakat-records-v1';

const get = (id) => document.getElementById(id);
const form = get('start-form');
const player = get('player');
const difficulty = get('difficulty');
const start = get('start');
const restart = get('restart');
const stop = get('stop');
const retry = get('retry');
const themeToggle = get('theme-toggle');
const associationLogo = get('association-logo');
const arena = get('arena');
const prompt = get('prompt');
const meter = get('meter');
const result = get('result');
const status = get('status');
const step = get('step');
const recordsWindow = get('records-window');
const recordsList = get('records-list');
const recordsEmpty = get('records-empty');

const formatNumber = new Intl.NumberFormat('fa-IR');
const formatScore = new Intl.NumberFormat('fa-IR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const tiles = Array.from({length: 10}, () => document.createElement('li'));
const markers = {
  waiting: ['·', 'در انتظار'],
  active: ['•', 'حرف فعلی'],
  correct: ['✓', 'درست'],
  wrong: ['×', 'غلط'],
  missed: ['–', 'بی‌پاسخ'],
};

let state = 'idle';
let revision = 0;
let round = null;
let answers = [];
let frame = 0;
let countdownAt = null;
let gameAt = null;
let shownAt = null;
let current = -1;
let ranking = [];
let rankingRevision = 0;
let baseRecords = [];

function getLocalRecords() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalRecords(records) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    throw new Error('مرورگر اجازهٔ ذخیرهٔ رکورد در حافظهٔ محلی را نداد.');
  }
}

function getAllRecords() {
  const map = new Map();
  for (const r of baseRecords) {
    if (r && r.id) map.set(r.id, r);
  }
  for (const r of getLocalRecords()) {
    if (r && r.id) map.set(r.id, r);
  }
  return Array.from(map.values());
}

function recordDifficulty(record) {
  if ('difficulty' in record) return record.difficulty;
  return record.window_ms === 1000 ? 'easy' : null;
}

function computeRanking(diff) {
  const records = getAllRecords().filter((r) => recordDifficulty(r) === diff);
  const indexed = records.map((record, idx) => ({record, idx}));
  indexed.sort((a, b) => {
    if (b.record.points_milli !== a.record.points_milli) {
      return b.record.points_milli - a.record.points_milli;
    }
    if (b.record.correct !== a.record.correct) {
      return b.record.correct - a.record.correct;
    }
    const meanA = a.record.mean_ms === null ? Infinity : a.record.mean_ms;
    const meanB = b.record.mean_ms === null ? Infinity : b.record.mean_ms;
    if (meanA !== meanB) return meanA - meanB;
    return a.idx - b.idx;
  });

  const best = new Map();
  for (const {record} of indexed) {
    if (!best.has(record.name)) {
      best.set(record.name, record);
    }
  }

  return Array.from(best.values()).map((record, index) => ({
    rank: index + 1,
    name: record.name,
    score: record.points_milli / 1000,
  }));
}

function calculateRound(letters, userAnswers, diff) {
  const [windowMs, speedBonus] = DIFFICULTIES[diff] || DIFFICULTIES[DEFAULT_DIFFICULTY];
  const correctTimes = [];
  let wrong = 0;
  let missed = 0;

  for (let i = 0; i < COUNT; i += 1) {
    const letter = letters[i];
    const answer = userAnswers[i];
    if (answer === null || answer === undefined) {
      missed += 1;
      continue;
    }
    if (answer.key === letter) {
      correctTimes.push(answer.ms);
    } else {
      wrong += 1;
    }
  }

  const correct = correctTimes.length;
  const totalMs = correctTimes.reduce((sum, ms) => sum + ms, 0);
  const pointsMilli = correct * 10000 - Math.floor((speedBonus * totalMs) / windowMs);

  return {
    points_milli: pointsMilli,
    correct,
    wrong,
    missed,
    mean_ms: correct > 0 ? totalMs / correct : null,
  };
}

function generateLetters() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  for (let i = alphabet.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [alphabet[i], alphabet[j]] = [alphabet[j], alphabet[i]];
  }
  return alphabet.slice(0, COUNT);
}

function setTheme(theme) {
  const light = theme === 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  const themeMeta = document.querySelector('[name="theme-color"]');
  if (themeMeta) themeMeta.content = light ? '#f2f5fb' : '#0b1020';
  themeToggle.setAttribute('aria-pressed', String(light));
  const logoSource = light ? 'logo/black.png' : 'logo/white.png';
  if (associationLogo && associationLogo.getAttribute('src') !== logoSource) {
    associationLogo.src = logoSource;
  }
}

try {
  setTheme(localStorage.getItem('harakat-theme'));
} catch {
  setTheme('dark');
}

themeToggle.addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  setTheme(theme);
  try {
    localStorage.setItem('harakat-theme', theme);
  } catch {
    // Ignore storage block
  }
});

function setTile(index, kind) {
  const tile = tiles[index];
  const [symbol, label] = markers[kind];
  tile.dataset.state = kind;
  tile.textContent = symbol;
  tile.setAttribute('aria-label', `${formatNumber.format(index + 1)}، ${label}`);
  tile.title = label;
}

get('tiles').append(...tiles);
tiles.forEach((tile, index) => {
  tile.className = 'tile';
  setTile(index, 'waiting');
});

function mode(value, message = '') {
  state = value;
  const active = ['loading', 'countdown', 'playing'].includes(value);
  arena.dataset.mode = value;
  form.hidden = value !== 'idle';
  stop.hidden = !active;
  themeToggle.disabled = active;
  restart.hidden = value === 'idle' || value === 'saving';
  retry.hidden = value !== 'save-error';
  status.textContent = message;
}

function reset() {
  revision += 1;
  cancelAnimationFrame(frame);
  round = null;
  answers = [];
  current = -1;
  countdownAt = null;
  gameAt = null;
  shownAt = null;
  tiles.forEach((tile, index) => setTile(index, 'waiting'));
  step.textContent = '00 / 10';
  prompt.textContent = '+';
  prompt.hidden = false;
  result.hidden = true;
  meter.classList.remove('running');
  player.value = '';
  start.disabled = true;
  mode('idle');
  player.focus();
}

function halt() {
  if (!['loading', 'countdown', 'playing'].includes(state)) return;
  revision += 1;
  cancelAnimationFrame(frame);
  round = null;
  meter.classList.remove('running');
  prompt.textContent = '–';
  mode('stopped', 'دور متوقف شد. برای بازی دوباره، شروع مجدد را بزنید.');
}

function renderRanking() {
  const rows = document.createDocumentFragment();
  ranking.forEach(({rank, name, score}) => {
    const row = document.createElement('li');
    row.className = 'record-row';
    if (rank <= 3) row.dataset.podium = rank;
    const columns = [formatNumber.format(rank), name, `${formatScore.format(score)}٪`];
    ['rank', 'name', 'score'].forEach((column, index) => {
      const cell = document.createElement(index === 1 ? 'bdi' : 'span');
      cell.className = `record-${column}`;
      cell.textContent = columns[index];
      if (index === 1) cell.title = name;
      row.append(cell);
    });
    rows.append(row);
  });
  recordsList.replaceChildren(rows);
  recordsEmpty.hidden = ranking.length > 0;
  get('player-count').textContent = ranking.length ? `${formatNumber.format(ranking.length)} بازیکن` : '';
}

function save() {
  mode('saving', 'در حال ثبت نتیجه…');
  prompt.textContent = '…';
  try {
    const stats = calculateRound(round.letters, answers, round.difficulty);
    const record = {
      id: round.id,
      name: round.name,
      difficulty: round.difficulty,
      window_ms: round.window_ms,
      ...stats,
    };

    const existing = getLocalRecords();
    if (!existing.some((r) => r.id === record.id)) {
      existing.push(record);
      saveLocalRecords(existing);
    }

    const updatedRanking = computeRanking(round.difficulty);
    const rankEntry = updatedRanking.find((row) => row.name === record.name);
    const rank = rankEntry ? rankEntry.rank : 1;
    const score = record.points_milli / 1000;

    rankingRevision += 1;
    ranking = updatedRanking;
    renderRanking();

    get('score').textContent = formatScore.format(score);
    get('rank').textContent = `رتبهٔ بازیکن: ${formatNumber.format(rank)}`;
    ['correct', 'wrong', 'missed'].forEach((key) => {
      get(key).textContent = formatNumber.format(record[key]);
    });
    get('reaction').textContent = record.mean_ms === null ? '—' : `${formatNumber.format(Math.round(record.mean_ms))} میلی‌ثانیه`;
    prompt.hidden = true;
    result.hidden = false;
    mode('result', 'نتیجه ثبت شد.');
  } catch (error) {
    mode('save-error', error.message || 'خطا در ثبت نتیجه.');
  }
}

function advance(now) {
  if (document.hidden) {
    halt();
    return;
  }
  if (countdownAt === null) countdownAt = now;
  const remaining = 3000 - (now - countdownAt);
  if (remaining > 0) {
    const number = String(Math.ceil(remaining / 1000));
    if (prompt.textContent !== number) prompt.textContent = number;
    frame = requestAnimationFrame(advance);
    return;
  }
  if (gameAt === null) {
    gameAt = now;
    mode('playing');
  }
  const index = Math.floor((now - gameAt) / round.window_ms);
  if (index !== current) {
    for (let previous = Math.max(0, current); previous < Math.min(index, tiles.length); previous += 1) {
      if (answers[previous] === null) setTile(previous, 'missed');
    }
    if (index >= tiles.length) {
      meter.classList.remove('running');
      save();
      return;
    }
    current = index;
    shownAt = now;
    prompt.textContent = round.letters[index];
    step.textContent = `${String(index + 1).padStart(2, '0')} / 10`;
    setTile(index, 'active');
    const [animation] = meter.getAnimations();
    if (animation) {
      animation.currentTime = 0;
      animation.play();
    } else {
      meter.classList.add('running');
    }
  }
  frame = requestAnimationFrame(advance);
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = player.value.trim();
  if (state !== 'idle' || !name) return;
  revision += 1;
  const selectedDiff = difficulty.value in DIFFICULTIES ? difficulty.value : DEFAULT_DIFFICULTY;
  const [windowMs] = DIFFICULTIES[selectedDiff];

  round = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name,
    difficulty: selectedDiff,
    letters: generateLetters(),
    window_ms: windowMs,
  };

  meter.style.setProperty('--answer-window', `${round.window_ms}ms`);
  answers = Array(tiles.length).fill(null);
  mode('countdown', 'آماده شوید.');
  frame = requestAnimationFrame(advance);
});

window.addEventListener('keydown', (event) => {
  if (state !== 'playing' || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  if (!/^Key[A-Z]$/.test(event.code) || current < 0 || answers[current] !== null) return;
  const elapsed = event.timeStamp - shownAt;
  const deadline = gameAt + (current + 1) * round.window_ms;
  if (elapsed < 0 || event.timeStamp >= deadline) return;
  const key = event.code.slice(3);
  answers[current] = {key, ms: Math.floor(elapsed)};
  setTile(current, key === round.letters[current] ? 'correct' : 'wrong');
});

player.addEventListener('input', () => {
  start.disabled = !player.value.trim();
});
restart.addEventListener('click', reset);
stop.addEventListener('click', halt);
retry.addEventListener('click', save);
window.addEventListener('blur', halt);
window.addEventListener('pagehide', halt);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) halt();
});

function refreshRankingDisplay() {
  rankingRevision += 1;
  recordsWindow.scrollTop = 0;
  get('ranking-level').textContent = difficulty.selectedOptions[0].textContent.split(' · ')[0];
  recordsEmpty.textContent = 'هنوز رکوردی ثبت نشده.';
  ranking = computeRanking(difficulty.value);
  renderRanking();
}

async function initRanking() {
  get('ranking-level').textContent = difficulty.selectedOptions[0].textContent.split(' · ')[0];
  recordsEmpty.textContent = 'در حال دریافت رکوردها…';
  try {
    const response = await fetch('records.json', {cache: 'no-cache'});
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data)) {
        baseRecords = data;
      }
    }
  } catch {
    // اگر records.json موجود نبود یا خطایی رخ داد، بازی همچنان با رکوردهای محلی کار می‌کند
  }
  refreshRankingDisplay();
}

difficulty.addEventListener('change', refreshRankingDisplay);
initRanking();
