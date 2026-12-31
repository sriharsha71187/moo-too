import test from 'node:test';
import assert from 'node:assert/strict';
import { answerKey, groupAnswers, mergeGroups, splitGroup, scoreRound, findWinner, isNewer, newCode, cleanCode } from '../js/logic.js';

const same = (a, b) => assert.equal(answerKey(a), answerKey(b), `${a} = ${b}`);
const differ = (a, b) => assert.notEqual(answerKey(a), answerKey(b), `${a} != ${b}`);

test('small spelling differences match', () => {
  for (const [a, b] of [['The Dogs!', 'dog'], ['ice cream', 'Ice-Cream'], ['cherries', 'cherry'], ['horse', 'horses'],
    ['boxes', 'box'], ['tomatoes', 'Tomato'], ['Café', 'cafe'], ['two', '2'], ['TVs', 'tv'], ['glasses', 'glass'], ['mac & cheese', 'mac and cheese']]) same(a, b);
});
test('different answers stay apart', () => {
  for (const [a, b] of [['horse', 'house'], ['cat', 'car'], ['bus', 'bu'], ['🐮', '🐷'], ['పిల్లి', 'పులి'], ['a', 'b']]) differ(a, b);
});
test('majority wins, lone answer takes the pink cow', () => {
  const r = scoreRound(groupAnswers({ a: 'Pizza', b: 'pizza', c: 'Pasta' }));
  assert.deepEqual(r.winners.sort(), ['a', 'b']);
  assert.equal(r.pinkTo, 'c');
});
test('a tie pays nobody', () => {
  const r = scoreRound(groupAnswers({ a: 'x', b: 'x', c: 'y', d: 'y' }));
  assert.equal(r.tie, true); assert.deepEqual(r.winners, []); assert.equal(r.pinkTo, null);
});
test('two odd ones out are both safe', () => {
  assert.equal(scoreRound(groupAnswers({ a: 'x', b: 'x', c: 'y', d: 'z' })).pinkTo, null);
});
test('all different, or nobody answered, changes nothing', () => {
  for (const a of [{ a: 'x', b: 'y', c: 'z' }, { a: 'x' }, { a: ' ' }, {}]) {
    const r = scoreRound(groupAnswers(a));
    assert.deepEqual([r.winners, r.pinkTo, r.tie], [[], null, false]);
  }
});
test('host can join and separate herds', () => {
  const ans = { a: 'telly', b: 'TV', c: 'TV', d: 'sofa' };
  let g = mergeGroups(groupAnswers(ans), answerKey('telly'), answerKey('TV'), ans);
  assert.equal(g.length, 2); assert.equal(g[0].label, 'TV'); assert.equal(g[0].ids.length, 3);
  g = splitGroup(g, g[0].key, ans);
  assert.equal(g.length, 3);
});
test('winning', () => {
  const P = (...c) => c.map((cows, i) => ({ id: 'abcd'[i], cows }));
  assert.equal(findWinner(P(8, 7), null, 8), 'a');
  assert.equal(findWinner(P(8, 7), 'a', 8), null);
  assert.equal(findWinner(P(8, 8), null, 8), null);
  assert.equal(findWinner(P(9, 8), null, 8), 'a');
  assert.equal(findWinner(P(9, 8), 'a', 8), 'b');
});
test('a takeover beats the old host', () => {
  assert.ok(isNewer({ epoch: 2, rev: 1, hostId: 'z' }, { epoch: 1, rev: 99, hostId: 'a' }));
  assert.ok(!isNewer({ epoch: 1, rev: 5, hostId: 'a' }, { epoch: 1, rev: 5, hostId: 'a' }));
});
test('codes', () => { assert.match(newCode(), /^[A-HJKMNP-Z]{5}$/); assert.equal(cleanCode(' ab-c de '), 'ABCDE'); });
