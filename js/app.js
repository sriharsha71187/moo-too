import { openRoom } from './net.js';
import { cow, COATS } from './cow.js';
import { qrcode } from '../vendor/qrcode.mjs';
import QUESTIONS from './questions.js';
import {
  MIN_PLAYERS, MAX_PLAYERS, CODE_LENGTH, groupAnswers, mergeGroups, splitGroup, scoreRound,
  findWinner, newCode, cleanCode, isNewer,
} from './logic.js';

const BEAT = 4000;          // How often every phone repeats itself, so a lost message heals.
const PLAYER_GONE = 14000;  // Host stops waiting for a silent player.
const HOST_GONE = 15000;    // Players are offered the host's job.
const GRACE = 2500;         // After time runs out, wait this long for half-typed answers.

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('mootoo:' + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('mootoo:' + k, JSON.stringify(v)); } catch { /* Private mode. */ } },
  del(k) { try { localStorage.removeItem('mootoo:' + k); } catch { /* Private mode. */ } },
};

// ---------- Who am I ----------

const profile = { name: '', coat: 1 + Math.floor(Math.random() * COATS.length), ...store.get('me') };
let me = null;       // My player id in the current room.
let releaseId = null;

/** Keep the same id after a refresh, but never share one between two open tabs. */
async function claimId(room) {
  const free = (id) => new Promise((done) => {
    if (!navigator.locks) return done(true);
    navigator.locks.request('mootoo-' + id, { ifAvailable: true }, (lock) => {
      done(!!lock);
      return lock ? new Promise((r) => { releaseId = r; }) : undefined;
    }).catch(() => done(true));
  });
  const old = store.get('seat');
  if (old?.room === room) {
    // A refreshed tab can take a moment to let go of its old lock.
    for (let i = 0; i < 3; i++) { if (await free(old.id)) return old.id; await wait(150); }
  }
  const id = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(36).padStart(2, '0')).join('');
  await free(id);
  store.set('seat', { room, id });
  return id;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Room ----------

let code = null;
let net = null;
let up = false;
let S = null;               // Shared state. The host writes it, everyone else reads it.
let H = null;               // Host only: { ans, seen, allInAt }.
let inbox = {};             // Latest message from each player, so any phone can take over.
let myAnswer = null;        // { round, text }
let lastHeard = 0;          // Last sign of life from the host.
let deadline = 0;
let joinedAt = 0;
let picked = null;          // Host's first tap when joining two herds.
let beat = null;
let tick = null;
let seq = 0;
let wasSilent = false;
let wasLate = false;

const amHost = () => !!H;
const player = (id) => S?.players.find((p) => p.id === id);

async function enter(room, asHost) {
  code = room; S = null; H = null; inbox = {}; picked = null; up = false;
  const mine = store.get('mine');
  myAnswer = mine?.room === room ? { round: mine.round, text: mine.text } : null;
  joinedAt = lastHeard = Date.now(); wasSilent = wasLate = false;
  me = await claimId(room);
  store.set('me', profile);
  if (location.hash.slice(1) !== room) history.replaceState(null, '', '#' + room);
  if (asHost) {
    S = {
      epoch: 1, rev: 0, hostId: me, phase: 'lobby', round: 0, target: 8, timer: 60, q: '', used: [],
      players: [], pink: null, groups: [], answers: {}, result: null, winner: null, kicked: [], left: 0,
    };
    startHosting({});
  } else {
    const saved = store.get('host');
    if (saved?.room === room && saved.state.hostId === me) {
      S = saved.state;
      setDeadline();
      startHosting(saved.ans);
    }
  }
  render();
  try {
    net = await openRoom(room, { onMessage: receive, onStatus: (v) => { up = v; if (v) announce(); render(); } });
  } catch (e) {
    console.error(e);
    toast('This browser could not open a secure connection.');
    return exit();
  }
  beat = setInterval(announce, BEAT);
  tick = setInterval(onTick, 500);
  keepAwake();
}

function exit() {
  clearInterval(beat); clearInterval(tick);
  net?.close(); net = null; S = H = null; code = null;
  releaseId?.(); releaseId = null;
  store.del('host'); store.del('seat'); store.del('mine');
  history.replaceState(null, '', location.pathname + location.search);
  wakeLock?.release().catch(() => {}); wakeLock = null;
  render();
}

/** Say who I am and what I answered. Repeated on every beat, so it never matters if one is lost. */
function announce() {
  if (!me) return;
  seq = Math.max(seq + 1, Date.now());
  const p = {
    k: 'p', id: me, name: profile.name, coat: profile.coat, seq,
    round: myAnswer?.round ?? 0, answer: myAnswer?.text ?? null,
  };
  net?.send(p); // The host sends it too: whoever takes over needs the host's answer.
  if (amHost()) { takePresence(p); publish(); }
}

function receive(m) {
  if (!code) return;
  if (m.k === 'p') return takePresence(m);
  if (m.k === 's') return takeState(m.s);
}

function takeState(s) {
  if (s.hostId === S?.hostId && s.epoch === S.epoch) lastHeard = Date.now();
  if (!isNewer(s, S)) {
    if (amHost() && s.hostId !== me) publish(); // An old host woke up: tell them the news.
    return;
  }
  const before = S;
  if (H && s.hostId !== me) { H = null; store.del('host'); toast('Someone else is running the room now.'); }
  S = s;
  lastHeard = Date.now();
  setDeadline();
  if (S.kicked.includes(me)) { toast('The host removed you from the room.'); return exit(); }
  if (S.hostId === me && !H) startHosting(null);
  if (before?.round !== S.round) picked = null;
  if (!before) announce();
  render();
}

const setDeadline = () => { deadline = S.phase === 'answer' && S.timer ? Date.now() + S.left : 0; };

// ---------- Hosting ----------

function startHosting(ans) {
  H = { ans: ans || {}, seen: {}, allInAt: 0 };
  for (const p of S.players) H.seen[p.id] = Date.now();
  if (!ans && S.phase === 'answer') {
    for (const p of Object.values(inbox)) if (p.round === S.round && p.answer) H.ans[p.id] = p.answer;
  }
  lastHeard = Date.now();
  announce();
}

function takeOver() {
  S = { ...S, epoch: S.epoch + 1, hostId: me };
  startHosting(null);
  toast('You are running the room now.');
}

function publish() {
  S.rev += 1;
  if (S.phase === 'answer') {
    S.left = S.timer ? Math.max(0, deadline - Date.now()) : 0;
    for (const p of S.players) p.done = !!H.ans[p.id];
  }
  store.set('host', { room: code, state: S, ans: H.ans });
  net?.send({ k: 's', s: S });
  render();
}

function takePresence(p) {
  if (inbox[p.id]?.seq >= p.seq) return;
  inbox[p.id] = p;
  if (!amHost() || S.kicked.includes(p.id)) return;
  let changed = false;
  let pl = player(p.id);
  if (p.bye) {
    if (!pl) return;
    S.players = S.players.filter((x) => x !== pl);
    if (S.pink === p.id) S.pink = null;
    delete H.ans[p.id];
    return publish();
  }
  if (!pl) {
    if (S.players.length >= MAX_PLAYERS) return;
    pl = { id: p.id, name: '', coat: 1, cows: 0, online: true, done: false };
    S.players.push(pl);
    changed = true;
  }
  const name = String(p.name || 'Mystery cow').slice(0, 14);
  const coat = COATS[p.coat - 1] ? p.coat : 1;
  if (pl.name !== name || pl.coat !== coat || !pl.online) { Object.assign(pl, { name, coat, online: true }); changed = true; }
  H.seen[p.id] = Date.now();
  if (S.phase === 'answer' && p.round === S.round) {
    const a = p.answer ? String(p.answer).trim().slice(0, 40) : '';
    if (a !== (H.ans[p.id] || '')) {
      if (a) H.ans[p.id] = a; else delete H.ans[p.id];
      changed = true;
    }
  }
  if (changed && p.id !== me) publish();
}

function hostTick() {
  const now = Date.now();
  let changed = false;
  for (const p of S.players) {
    const online = p.id === me || now - (H.seen[p.id] || 0) < PLAYER_GONE;
    if (online !== p.online) { p.online = online; changed = true; }
  }
  if (S.phase === 'answer') {
    const waiting = S.players.filter((p) => p.online && !H.ans[p.id]);
    const allIn = !waiting.length && Object.keys(H.ans).length >= 2;
    H.allInAt = allIn ? H.allInAt || now : 0;
    if ((H.allInAt && now - H.allInAt > 1200) || (S.timer && now > deadline + GRACE)) return reveal();
  }
  if (changed) publish();
}

function nextQuestion(custom) {
  const typed = custom?.trim().slice(0, 120);
  if (typed) S.q = typed;
  else {
    let left = QUESTIONS.map((_, i) => i).filter((i) => !S.used.includes(i));
    if (!left.length) { S.used = []; left = QUESTIONS.map((_, i) => i); }
    const i = left[Math.floor(Math.random() * left.length)];
    S.used.push(i);
    S.q = QUESTIONS[i];
  }
  S.phase = 'answer'; S.round += 1; S.groups = []; S.answers = {}; S.result = null; S.winner = null;
  H.ans = {}; H.allInAt = 0; myAnswer = null; picked = null;
  deadline = S.timer ? Date.now() + S.timer * 1000 : 0;
  announce();
}

function reveal() {
  const here = new Set(S.players.map((p) => p.id));
  S.answers = Object.fromEntries(Object.entries(H.ans).filter(([id]) => here.has(id)));
  S.groups = groupAnswers(S.answers);
  S.phase = 'reveal';
  publish();
}

function score() {
  const r = scoreRound(S.groups);
  for (const id of r.winners) { const p = player(id); if (p) p.cows += 1; }
  if (r.pinkTo && player(r.pinkTo)) S.pink = r.pinkTo; else r.pinkTo = null;
  S.result = r;
  S.winner = findWinner(S.players, S.pink, S.target);
  S.phase = S.winner ? 'over' : 'result';
  publish();
}

const hostDo = {
  start() { if (S.players.filter((p) => p.online).length >= MIN_PLAYERS) nextQuestion(); },
  skip() { nextQuestion(); },
  reveal() { if (Object.keys(H.ans).length) reveal(); else toast('Nobody has answered yet.'); },
  score,
  next() { nextQuestion($('#own')?.value); },
  again() {
    for (const p of S.players) p.cows = 0;
    Object.assign(S, { pink: null, winner: null, phase: 'lobby', result: null, groups: [], answers: {} });
    publish();
  },
  target(v) { S.target = +v; publish(); },
  timer(v) { S.timer = +v; publish(); },
  herd(key) {
    if (picked === null) picked = key;
    else if (picked === key) picked = null;
    else { S.groups = mergeGroups(S.groups, picked, key, S.answers); picked = null; return publish(); }
    render();
  },
  split(key) { S.groups = splitGroup(S.groups, key, S.answers); picked = null; publish(); },
  kick(id) {
    if (id === me) return;
    S.kicked.push(id);
    S.players = S.players.filter((p) => p.id !== id);
    if (S.pink === id) S.pink = null;
    delete H.ans[id];
    publish();
  },
};

// ---------- Playing ----------

function lockIn(text) {
  text = String(text || '').trim().slice(0, 40);
  if (!text || S?.phase !== 'answer') return;
  myAnswer = { round: S.round, text };
  store.set('mine', { room: code, ...myAnswer });
  announce();
  render();
}

function leave() {
  const heir = amHost() && S.players.find((p) => p.id !== me && p.online);
  if (heir) {
    S.players = S.players.filter((p) => p.id !== me);
    if (S.pink === me) S.pink = null;
    delete H.ans[me];
    S.epoch += 1; S.hostId = heir.id;
    publish();
  } else if (!amHost()) net?.send({ k: 'p', id: me, bye: true, seq: Math.max(seq + 1, Date.now()) });
  // Give the message a moment to go out before the connection closes.
  const old = net; net = null;
  setTimeout(() => old?.close(), 800);
  exit();
}

/** Written outside the template, so a ticking clock never redraws the question. */
function paintClock() {
  const el = $('#clock');
  if (!el || !deadline) return;
  const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  if (el.textContent !== String(left)) { el.textContent = left; el.parentElement.classList.toggle('is-low', left <= 10); }
}

function onTick() {
  if (!code) return;
  if (amHost()) hostTick();
  const box = $('#answer');
  if (S?.phase === 'answer' && deadline) {
    paintClock();
    if (Date.now() >= deadline && box?.value.trim()) lockIn(box.value);
  }
  // These two notices depend on the clock, not on a message, so redraw when either flips.
  const silent = !amHost() && !!S && Date.now() - lastHeard > HOST_GONE;
  const late = !S && Date.now() - joinedAt > 9000;
  if (silent !== wasSilent || late !== wasLate) { wasSilent = silent; wasLate = late; render(); }
}

// ---------- Drawing ----------

const drawn = new Map();
/** Replace a region only when it really changed, so typing and focus are left alone. */
function put(sel, html) {
  const el = $(sel);
  if (!el || (drawn.get(sel)?.el === el && drawn.get(sel).html === html)) return false;
  const focus = el.contains(document.activeElement) ? document.activeElement.dataset.f : null;
  el.innerHTML = html;
  drawn.set(sel, { el, html });
  if (focus) el.querySelector(`[data-f="${CSS.escape(focus)}"]`)?.focus();
  return true;
}
const act = (name, arg = '') => `data-act="${name}" data-arg="${esc(arg)}" data-f="${esc(name + arg)}"`;
const names = (ids) => {
  const n = ids.map((i) => (i === me ? 'You' : player(i)?.name || 'Someone')).sort((a, b) => (b === 'You') - (a === 'You'));
  return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n.at(-1);
};
const cows = (n) => `${n} ${n === 1 ? 'cow' : 'cows'}`;

function render() {
  if (code) drawRoom(); else drawHome();
}

function drawHome() {
  const invited = cleanCode(location.hash.slice(1));
  const invite = invited.length === CODE_LENGTH;
  put('#app', `<main class="home">
<section class="pitch">
  <p class="mark">Moo Too</p>
  <h1>Think like the herd.</h1>
  <p class="lede">Everyone answers the same question. Match the most people and you win a cow.</p>
  <div class="field" aria-hidden="true">${[1, 6, 'pink', 2, 5].map((c) => cow(c)).join('')}</div>
</section>
<form id="join" class="card" autocomplete="off">
  <label for="name">Your name</label>
  <input id="name" maxlength="14" required autocomplete="nickname" enterkeyhint="done">
  <fieldset class="coats"><legend>Your cow</legend>${COATS.map((n, i) => `<label class="coat"><input type="radio" name="coat" value="${i + 1}"><span class="sr">${n}</span>${cow(i + 1)}</label>`).join('')}</fieldset>
  ${invite
    ? `<button class="btn btn--primary btn--wide" name="go" value="join">Join room ${invited}</button><button class="btn btn--wide" type="button" ${act('forget')}>Go somewhere else</button>`
    : `<button class="btn btn--primary btn--wide" name="go" value="new">Start a new room</button>
  <div class="join-row"><label for="code">Or join with a code</label><input id="code" maxlength="${CODE_LENGTH + 2}" autocapitalize="characters" spellcheck="false" enterkeyhint="go"><button class="btn" name="go" value="code">Join</button></div>`}
</form>
<p class="foot"><button class="link" type="button" ${act('rules')}>How to play</button><span>Free, no sign-up. Best with 4 or more.</span></p>
</main>`);
  const n = $('#name');
  if (n && !n.dataset.set) {
    n.dataset.set = 1; n.value = profile.name;
    const r = document.querySelector(`[name=coat][value="${profile.coat}"]`); if (r) r.checked = true;
  }
}

function drawRoom() {
  if (!$('.room')) {
    $('#app').innerHTML = `<div class="room"><header class="bar"><span class="mark">Moo Too</span><span id="bar"></span></header><div id="note"></div><main id="stage" tabindex="-1"></main><div id="under"></div><aside id="herd" aria-label="Players"></aside></div>`;
    drawn.clear();
  }
  put('#bar', `<button class="btn btn--small" ${act('share')} aria-label="Invite people to room ${code}"><span class="wide">Room </span>${code}</button><button class="btn btn--small" ${act('rules')}>Rules</button><button class="btn btn--small" ${act('leave')}>Leave</button>`);
  put('#note', drawNote());
  const key = S ? S.phase + S.round : 'wait';
  if (put('#stage', S ? stages[S.phase]() : drawWaiting()) && drawRoom.key !== key) {
    drawRoom.key = key;
    $('#stage').classList.remove('fresh'); void $('#stage').offsetWidth; $('#stage').classList.add('fresh');
    scrollTo(0, 0);
    if (S) speak();
    if (S?.phase === 'answer' && matchMedia('(hover: hover)').matches) $('#answer')?.focus();
  }
  paintClock();
  put('#under', S?.phase === 'answer' ? drawProgress() : '');
  put('#herd', S ? drawHerd() : '');
}

function speak() {
  const r = S.result;
  $('#say').textContent = {
    lobby: '', answer: `Round ${S.round}. ${S.q}`, reveal: 'The answers are in.',
    result: r && resultHead(r), over: `${player(S.winner)?.name} wins the game.`,
  }[S.phase] || '';
}

function drawNote() {
  if (!up && Date.now() - joinedAt > 3000) return '<p class="note">Connecting to the room. Check your internet if this stays here.</p>';
  if (S && !amHost() && Date.now() - lastHeard > HOST_GONE) {
    return `<p class="note"><span>${esc(player(S.hostId)?.name || 'The host')} has dropped off. The game is paused until they're back.</span><button class="btn btn--small btn--primary" ${act('takeover')}>Take over as host</button></p>`;
  }
  return '';
}

const drawWaiting = () => (Date.now() - joinedAt < 9000
  ? `<div class="center">${cow(profile.coat, 'big')}<h1>Finding room ${code}</h1></div>`
  : `<div class="center">${cow(profile.coat, 'big')}<h1>Nobody's in room ${code} yet</h1><p>Check the code, or ask the host to open the game on their phone. You'll go in as soon as they do.</p><button class="btn" ${act('leave-now')}>Back to the start</button></div>`);

const seg = (name, label, opts, value) => `<fieldset class="seg"><legend>${label}</legend><div>${opts.map(([v, t]) => `<button type="button" ${act(name, v)} aria-pressed="${v === value}">${t}</button>`).join('')}</div></fieldset>`;
const hostName = () => esc(player(S.hostId)?.name || 'the host');

const stages = {
  lobby() {
    const n = S.players.filter((p) => p.online).length;
    const need = MIN_PLAYERS - n;
    return `<div class="lobby"><div class="card invite"><div><h1>Room <span class="code">${code}</span></h1><p>Send the link, or have people scan this.</p><button class="btn btn--dark" ${act('share')}>Send the link</button></div>${qr()}</div>
${amHost() ? `<div class="setup">${seg('target', 'Cows to win', [[5, '5'], [8, '8'], [10, '10']], S.target)}${seg('timer', 'Seconds to answer', [[30, '30'], [60, '60'], [90, '90'], [0, 'No limit']], S.timer)}
<button class="btn btn--primary btn--wide" ${act('start')} ${need > 0 ? 'disabled' : ''}>${need > 0 ? `Waiting for ${need} more ${need === 1 ? 'player' : 'players'}` : 'Start the game'}</button></div>`
    : `<p class="lede">${hostName()} will start the game. First to ${cows(S.target)} wins.</p>`}</div>`;
  },
  answer() {
    const mine = myAnswer?.round === S.round ? myAnswer.text : null;
    return `<div class="card ask"><p class="round"><span>Round ${S.round}</span>${S.timer ? '<span class="clock"><b id="clock"></b> seconds left</span>' : ''}</p>
<h1>${esc(S.q)}</h1>${mine === null
    ? `<form id="say-it" autocomplete="off"><label for="answer">What will most people say?</label><div class="join-row"><input id="answer" maxlength="40" enterkeyhint="send" autocapitalize="sentences"><button class="btn btn--dark">Lock it in</button></div></form>`
    : `<div class="locked"><p>You said <strong>${esc(mine)}</strong></p><button class="btn" ${act('change')}>Change it</button></div>`}</div>`;
  },
  reveal() {
    return `<h1 class="q">${esc(S.q)}</h1>${herds()}
<div class="under">${amHost()
    ? `<p>${S.groups.length < 2 ? 'Ready to count.' : picked === null ? 'Do two answers mean the same thing? Tap one, then the other, to join them.' : 'Now tap the answer to join it with.'}</p><button class="btn btn--primary btn--wide" ${act('score')}>Count the herds</button>`
    : `<p>${hostName()} is checking for answers that mean the same thing.</p>`}</div>`;
  },
  result() {
    const r = S.result;
    return `<h1>${resultHead(r)}</h1><p class="lede">${resultLine(r)}</p><p class="asked">${esc(S.q)}</p>${herds()}
<div class="under">${amHost()
    ? `<button class="btn btn--primary btn--wide" ${act('next')}>Next question</button><details><summary>Ask your own question</summary><label for="own">Leave it empty to get one from the deck</label><input id="own" maxlength="120"></details>`
    : `<p>${hostName()} will bring the next question.</p>`}</div>`;
  },
  over() {
    const w = player(S.winner);
    return `<div class="center win">${cow(w?.coat || 1, 'big')}<h1>${S.winner === me ? 'You win' : `${esc(w?.name)} wins`} with ${cows(w?.cows || 0)}.</h1><p class="lede">${resultLine(S.result)}</p>${amHost() ? `<button class="btn btn--primary" ${act('again')}>Play again</button>` : `<p>${hostName()} can start another game.</p>`}</div>${herds()}`;
  },
};

const resultHead = (r) => {
  if (r.winningKey !== null) return `“${esc(S.groups.find((g) => g.key === r.winningKey)?.label)}” is the herd.`;
  return r.tie ? 'It’s a tie, so no cows.' : 'Nobody matched, so no cows.';
};
function resultLine(r) {
  const out = [];
  if (r.winners.length) out.push(`${esc(names(r.winners))} each get a cow.`);
  if (r.pinkTo) out.push(r.pinkTo === me ? 'You were the odd one out, so the pink cow is yours.' : `${esc(names([r.pinkTo]))} was the odd one out and has the pink cow.`);
  const blocked = S.players.filter((p) => p.id === S.pink && p.cows >= S.target)[0];
  if (blocked) out.push(`${blocked.id === me ? 'You have' : `${esc(blocked.name)} has`} enough cows to win but must lose the pink one first.`);
  return out.join(' ');
}

function herds() {
  if (!S.groups.length) return '<p class="lede">Nobody answered this one.</p>';
  const host = amHost() && S.phase === 'reveal';
  return `<ul class="herds">${S.groups.map((g) => {
    const won = S.result?.winningKey === g.key;
    const variants = [...new Set(g.ids.map((i) => S.answers[i]))].filter((t) => t !== g.label);
    const inner = `<span class="label">${esc(g.label)}</span>${variants.length ? `<span class="also">also ${esc(variants.join(', '))}</span>` : ''}<span class="cows">${g.ids.map((i) => `<span class="who">${cow(player(i)?.coat || 1)}<span>${esc(i === me ? 'You' : player(i)?.name)}</span></span>`).join('')}${S.result?.pinkTo && g.ids.includes(S.result.pinkTo) ? `<span class="who gets-pink">${cow('pink')}<span>Pink cow</span></span>` : ''}</span>`;
    return `<li class="${won ? 'won' : ''} ${picked === g.key && host ? 'picked' : ''}">${host ? `<button type="button" class="herd" ${act('herd', g.key)} aria-pressed="${picked === g.key}">${inner}</button>${g.merged ? `<button type="button" class="link" ${act('split', g.key)}>Separate them</button>` : ''}` : `<div class="herd">${inner}</div>`}</li>`;
  }).join('')}</ul>`;
}

/** Kept apart from the question, so answers coming in never disturb someone who is typing. */
function drawProgress() {
  const all = S.players.filter((p) => p.online || p.done);
  return `<div class="under"><p>${all.filter((p) => p.done).length} of ${all.length} answers are in.</p>${amHost() ? `<div class="row"><button class="btn" ${act('skip')}>Skip question</button><button class="btn" ${act('reveal')}>Show answers now</button></div>` : ''}</div>`;
}

function drawHerd() {
  const lobby = S.phase === 'lobby';
  const list = [...S.players].sort((a, b) => (lobby ? 0 : b.cows - a.cows));
  return `<h2>${lobby ? `${S.players.length} in the field` : `First to ${S.target}`}</h2><ul class="players">${list.map((p) => {
    const pink = S.pink === p.id;
    const state = !p.online ? 'Dropped off' : S.phase === 'answer' ? (p.done ? 'Answered' : 'Thinking') : pink ? 'Has the pink cow' : p.id === S.hostId ? 'Host' : '';
    return `<li class="${p.online ? '' : 'off'} ${p.done && S.phase === 'answer' ? 'in' : ''}">${cow(p.coat)}<span class="pname"><b>${esc(p.name)}${p.id === me ? ' (you)' : ''}</b>${state ? `<small>${state}</small>` : ''}</span>${pink ? `<span class="pink" title="Holds the pink cow">${cow('pink')}<span class="sr">Holds the pink cow</span></span>` : ''}${lobby ? '' : `<span class="count"><span class="sr">Cows: </span>${p.cows}</span>`}${amHost() && p.id !== me && (lobby || !p.online) ? `<button class="link" ${act('kick', p.id)} aria-label="Remove ${esc(p.name)}">Remove</button>` : ''}</li>`;
  }).join('')}</ul>`;
}

const link = () => `${location.origin}${location.pathname}${location.search}#${code}`;
let qrFor = {};
function qr() {
  if (qrFor.code !== code) {
    const q = qrcode(0, 'M');
    q.addData(link()); q.make();
    const n = q.getModuleCount();
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    qrFor = { code, html: `<svg class="qr" viewBox="-2 -2 ${n + 4} ${n + 4}" role="img" aria-label="QR code for the room link"><path d="${d}"/></svg>` };
  }
  return qrFor.html;
}

function toast(text) {
  const t = $('#toast');
  t.textContent = text; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3500);
}

async function share() {
  const data = { title: 'Moo Too', text: `Join my Moo Too room: ${code}`, url: link() };
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { return await navigator.share(data); } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(link()); toast('Link copied.'); } catch { toast(`Ask them to enter the code ${code}.`); }
}

// ---------- Input ----------

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const { act: a, arg } = b.dataset;
  if (a === 'rules') return $('#rules').showModal();
  if (a === 'share') return share();
  if (a === 'leave') return S && S.players.length > 1 ? $('#leave').showModal() : leave();
  if (a === 'leave-now') return exit();
  if (a === 'forget') { history.replaceState(null, '', location.pathname + location.search); return render(); }
  if (a === 'takeover') return takeOver();
  if (a === 'change') { const old = myAnswer?.text; myAnswer = { round: S.round, text: null }; store.del('mine'); announce(); render(); const i = $('#answer'); if (i) { i.value = old; i.focus(); } return; }
  if (amHost()) hostDo[a]?.(arg);
});

document.addEventListener('submit', (e) => {
  if (e.target.id === 'say-it') { e.preventDefault(); return lockIn($('#answer').value); }
  if (e.target.id !== 'join') return;
  e.preventDefault();
  profile.name = $('#name').value.trim().slice(0, 14);
  if (!profile.name) { $('#name').value = ''; return $('#name').reportValidity(); }
  profile.coat = +new FormData(e.target).get('coat') || 1;
  // Pressing enter in the code box means "join", not the first button in the form.
  const typed = cleanCode($('#code')?.value);
  const go = document.activeElement?.id === 'code' ? 'code' : e.submitter?.value;
  if (go === 'new') return enter(newCode(), true);
  const room = go === 'join' ? cleanCode(location.hash.slice(1)) : typed;
  if (room.length !== CODE_LENGTH) { toast(`Room codes have ${CODE_LENGTH} letters.`); return $('#code')?.focus(); }
  enter(room, false);
});

$('#leave').addEventListener('close', (e) => { if (e.target.returnValue === 'leave') leave(); e.target.returnValue = ''; });

let wakeLock = null;
async function keepAwake() {
  try { if (code && !document.hidden) wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* Low battery. */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !code) return;
  if (!amHost()) lastHeard = Date.now(); // Give the host a fair chance after my own phone slept.
  announce(); keepAwake();
});
addEventListener('hashchange', () => { if (!code) render(); else if (cleanCode(location.hash.slice(1)) !== code) location.reload(); });

// Coming back after a refresh: go straight to my seat.
const seat = store.get('seat');
if (profile.name && seat?.room && seat.room === cleanCode(location.hash.slice(1))) enter(seat.room, false);
else render();
