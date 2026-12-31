// Pure game rules. No DOM, no network, so they can be tested on their own.

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 20;

const NUMBERS = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];

/** Reduce an answer to a key, so "The Dogs!" and "dog" land in the same herd. */
export function answerKey(raw) {
  let s = String(raw ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
  s = s.replace(/&/g, ' and ').replace(/['’`]/g, '');
  const cleaned = s.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  if (!cleaned) return s.trim(); // Emoji-only answers still compare with each other.
  let words = cleaned.split(' ');
  while (words.length > 1 && ['a', 'an', 'the', 'my'].includes(words[0])) words.shift();
  words = words.map((w) => { const n = NUMBERS.indexOf(w); return n < 0 ? w : String(n); });
  words.push(singular(words.pop()));
  return words.join('');
}

function singular(w) {
  if (w.length <= 2 || !/^[a-z]+$/.test(w)) return w;
  if (/s$/.test(w) && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 3) w = w.replace(/e$/, '');
  return w.replace(/y$/, 'i');
}

/** answers: { playerId: text }. Returns herds, biggest first. */
export function groupAnswers(answers) {
  const byKey = new Map();
  for (const [id, text] of Object.entries(answers)) {
    if (!String(text ?? '').trim()) continue;
    const key = answerKey(text);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(id);
  }
  return sortGroups([...byKey].map(([key, ids]) => ({ key, ids, label: commonest(ids.map((i) => answers[i])) })));
}

function commonest(texts) {
  const n = new Map();
  for (const t of texts) n.set(t, (n.get(t) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0][0];
}

const sortGroups = (groups) => groups.sort((a, b) => b.ids.length - a.ids.length || a.label.localeCompare(b.label));

export function mergeGroups(groups, keyA, keyB, answers) {
  const a = groups.find((g) => g.key === keyA);
  const b = groups.find((g) => g.key === keyB);
  if (!a || !b || a === b) return groups;
  const ids = [...a.ids, ...b.ids];
  const main = b.ids.length > a.ids.length ? b : a;
  const merged = { key: main.key, ids, label: commonest(main.ids.map((i) => answers[i])), merged: true };
  return sortGroups([...groups.filter((g) => g !== a && g !== b), merged]);
}

export function splitGroup(groups, key, answers) {
  const g = groups.find((x) => x.key === key);
  if (!g) return groups;
  const own = Object.fromEntries(g.ids.map((i) => [i, answers[i]]));
  return sortGroups([...groups.filter((x) => x !== g), ...groupAnswers(own)]);
}

/**
 * One round.
 * - The single biggest herd (two or more) gets a cow each. A tie for biggest pays nobody.
 * - If exactly one player is on their own, and somebody else did match, they take the pink cow.
 */
export function scoreRound(groups) {
  const top = Math.max(0, ...groups.map((g) => g.ids.length));
  const biggest = groups.filter((g) => g.ids.length === top);
  const alone = groups.filter((g) => g.ids.length === 1);
  const matched = top >= 2;
  return {
    winners: matched && biggest.length === 1 ? [...biggest[0].ids] : [],
    winningKey: matched && biggest.length === 1 ? biggest[0].key : null,
    tie: matched && biggest.length > 1,
    pinkTo: matched && alone.length === 1 ? alone[0].ids[0] : null,
  };
}

/** First to the target without the pink cow wins. If level at the top, play on until someone is clear. */
export function findWinner(players, pinkHolder, target) {
  const able = players.filter((p) => p.cows >= target && p.id !== pinkHolder);
  if (!able.length) return null;
  const best = Math.max(...able.map((p) => p.cows));
  const top = able.filter((p) => p.cows === best);
  return top.length === 1 ? top[0].id : null;
}

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // No I, L or O: they get misread aloud and on screen.
export const CODE_LENGTH = 5;
export function newCode() {
  return Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), (n) => LETTERS[n % LETTERS.length]).join('');
}
export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LENGTH);

/** Is state b newer than state a? Epoch goes up whenever a different phone takes over the room. */
export function isNewer(b, a) {
  if (!a) return true;
  if (b.epoch !== a.epoch) return b.epoch > a.epoch;
  if (b.hostId !== a.hostId) return b.hostId < a.hostId;
  return b.rev > a.rev;
}
