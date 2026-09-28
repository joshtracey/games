#!/usr/bin/env node
// Rules-engine checks: node tools/test-engine.mjs  (exits non-zero on failure)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const WT = require('../engine.js');

const wordsSrc = readFileSync(fileURLToPath(new URL('../words.js', import.meta.url)), 'utf8');
const dict = WT.makeDictionary(JSON.parse(wordsSrc.match(/const WT_WORDS = (".*?");\n/)[1]));

let failures = 0, passes = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) passes++;
  else { failures++; console.log(`FAIL ${name}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`); }
}

const S = WT.SIZE;
const at = (r, c) => r * S + c;
const across = (r, c, word) => [...word].map((ch, i) => ({ idx: at(r, c + i), ch }));
const down = (r, c, word) => [...word].map((ch, i) => ({ idx: at(r + i, c), ch }));
const put = (board, placements) => {
  const b = board.split('');
  for (const p of placements) b[p.idx] = p.ch;
  return b.join('');
};
const EMPTY = '.'.repeat(S * S);

/* ---- tile set + layout ---- */
check('100 tiles', Object.values(WT.COUNTS).reduce((a, b) => a + b, 0), 100);
const count = (k) => [...WT.PREMIUM].filter((x) => x === k).length;
check('premium counts', { T: count('T'), D: count('D'), t: count('t'), d: count('d'), star: count('*') },
  { T: 8, D: 16, t: 12, d: 28, star: 1 });
check('center is start', WT.PREMIUM[WT.CENTER], '*');
// Symmetric under transpose and both mirrors.
let sym = true;
for (let r = 0; r < S; r++) for (let c = 0; c < S; c++) {
  const k = WT.PREMIUM[at(r, c)];
  if (k !== WT.PREMIUM[at(c, r)] || k !== WT.PREMIUM[at(S - 1 - r, c)] || k !== WT.PREMIUM[at(r, S - 1 - c)]) sym = false;
}
check('layout symmetric', sym, true);

/* ---- dictionary ---- */
check('twos in', ['qi', 'za', 'ok', 'ew', 'et', 'xu', 'aa'].map(dict), [true, true, true, true, true, true, true]);
check('Collins-only twos out', ['zo', 'ch', 'ee'].map(dict), [false, false, false]);
check('long words', ['quixotic', 'aardvarks', 'zyzzyva'].map(dict), [true, true, true]);
check('blocked + junk out', ['xyzzy', 'qzx'].map(dict), [false, false]);

/* ---- first move ---- */
// CAT across row 7 from col 6: C(6) A(7,*) T(8) — no letter bonuses there.
let e = WT.evaluate(EMPTY, across(7, 6, 'CAT'), dict);
check('first move CAT', [e.ok, e.score], [true, (3 + 1 + 1) * 2]);
e = WT.evaluate(EMPTY, across(6, 6, 'CAT'), dict);
check('first move must cover star', e.error, 'The first word must cover the ★.');
e = WT.evaluate(EMPTY, [{ idx: WT.CENTER, ch: 'A' }], dict);
check('first move needs 2', e.error, 'The first word needs at least two letters.');
e = WT.evaluate(EMPTY, across(7, 6, 'CXT'), dict);
check('invalid word', [e.ok, e.error, e.score], [false, 'Not a word: CXT', 24]);
e = WT.evaluate(EMPTY, [{ idx: at(7, 6), ch: 'C' }, { idx: at(7, 8), ch: 'T' }], dict);
check('gap', e.error, 'No gaps — the tiles must form one word.');
e = WT.evaluate(EMPTY, [{ idx: at(7, 7), ch: 'A' }, { idx: at(8, 8), ch: 'T' }], dict);
check('not in line', e.error, 'Tiles must be in one row or column.');

/* ---- premiums: letter bonus only on new tiles, word bonus multiplies ---- */
// Row 6 col 6 is DL; row 5 col 5 is DW. DOG down col 6 from row 6: D on DL(6,6), O(7,6), G(8,6) DL.
e = WT.evaluate(EMPTY, down(6, 7, 'DOG'), dict); // D(6,7) O(7,7 *) G(8,7)
check('DOG through star', e.score, (2 + 1 + 2) * 2);
let b = put(EMPTY, across(7, 6, 'CAT'));
// Extend to CATS: S at (7,9). (7,9) is plain → 3+1+1+1 = 6 (star already used).
e = WT.evaluate(b, [{ idx: at(7, 9), ch: 'S' }], dict);
check('extend CATS no re-use of star', [e.ok, e.score, e.words.map((w) => w.word)], [true, 6, ['CATS']]);
// (7,10) is DL: CATS + nothing — put an S at (7,9) and... use HAT: H at (6,6) is DL? check: (6,6) is d.
check('(6,6) is DL', WT.PREMIUM[at(6, 6)], 'd');
// Play "HA" down col 7 ending on the A? Place H at (6,7): makes HA down (H 3 + A 1) = 4.
e = WT.evaluate(b, [{ idx: at(6, 7), ch: 'H' }], dict);
check('lone tile goes down', [e.ok, e.words.map((w) => [w.word, w.score])], [true, [['HA', 4]]]);

/* ---- cross words ---- */
// Board: CAT across (7,6..8). Play "AT" across row 8 at cols 6..7 → A under C, T under A.
// Main AT = 2; cross words CA (3+1=4) and AT (1+1=2). (8,6) and (8,7) are d and . ?
const k86 = WT.PREMIUM[at(8, 6)], k87 = WT.PREMIUM[at(8, 7)];
check('(8,6) DL, (8,7) plain', [k86, k87], ['d', '.']);
e = WT.evaluate(b, across(8, 6, 'AT'), null); // CA isn't a word; this checks scoring only
// AT: A on DL (2) + T (1) = 3. CA: C 3 + A(DL) 2 = 5. AT (col 7): A 1 + T 1 = 2.
check('cross words', [e.ok, e.words.map((w) => [w.word, w.score]), e.score], [true, [['AT', 3], ['CA', 5], ['AT', 2]], 10]);

/* ---- blanks score zero ---- */
e = WT.evaluate(EMPTY, [{ idx: at(7, 7), ch: 'q' }, { idx: at(7, 8), ch: 'I' }], dict);
check('blank Q worth 0', [e.ok, e.score, e.words[0].word], [true, (0 + 1) * 2, 'QI']);

/* ---- connection ---- */
e = WT.evaluate(b, across(0, 0, 'AT'), dict);
check('must connect', e.error, 'New words must connect to tiles already on the board.');
e = WT.evaluate(b, [{ idx: at(7, 7), ch: 'E' }], dict);
check('occupied', e.error, 'That square is taken.');

/* ---- bingo ---- */
// RETAINS across row 7 from col 4 on an empty board: R(4) E(5) T(6) A(7*) I(8) N(9) S(10)
// (7,4) is DL, (7,10) is DL. Sum: R 2 + E 1 + T 1 + A 1 + I 1 + N 1 + S 2 = 9, ×2 = 18, +50.
check('(7,4),(7,10) DL', [WT.PREMIUM[at(7, 4)], WT.PREMIUM[at(7, 10)]], ['d', 'd']);
e = WT.evaluate(EMPTY, across(7, 4, 'RETAINS'), dict);
check('bingo', [e.ok, e.bingo, e.score], [true, true, 18 + 50]);

/* ---- word across a row edge doesn't wrap ---- */
b = put(EMPTY, [{ idx: at(3, 14), ch: 'A' }]);
e = WT.evaluate(b, [{ idx: at(4, 0), ch: 'T' }], null);
check('no wrap across rows', e.error, 'New words must connect to tiles already on the board.');

/* ---- turns ---- */
let rngSeed = 1;
const rng = () => { rngSeed = (rngSeed * 16807) % 2147483647; return rngSeed / 2147483647; };
let g = WT.newGame([{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo' }], rng);
check('deal', [g.players[0].rack.length, g.players[1].rack.length, g.bag.length], [7, 7, 86]);
g.current = 0;
g.players[0].rack = 'CATXYZ?';
let r = WT.play(g, across(7, 6, 'CAT'), dict);
check('play draws back to 7', [r.ok, r.state.players[0].rack.length, r.state.bag.length, r.state.players[0].score, r.state.current, r.state.turn],
  [true, 7, 83, 10, 1, 1]);
r = WT.play(g, across(7, 6, 'DOG'), dict);
check('tiles must be on rack', r.error, 'Those tiles aren’t on your rack.');
r = WT.play(g, [{ idx: at(7, 7), ch: 'q' }, { idx: at(7, 8), ch: 'I' }], dict);
check('blank needs ?, I missing', r.error, 'Those tiles aren’t on your rack.');
g.players[0].rack = 'QI?ABCD';
r = WT.play(g, [{ idx: at(7, 7), ch: 'z' }, { idx: at(7, 8), ch: 'A' }], dict);
check('blank consumed', [r.ok, r.state.players[0].rack.slice(0, 5), r.state.players[0].rack.length], [true, 'QIBCD', 7]);

// Exchange
g = WT.newGame([{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo' }], rng);
g.current = 0;
const before = g.players[0].rack;
r = WT.exchange(g, before.slice(0, 3).split(''), rng);
check('exchange keeps counts', [r.ok, r.state.players[0].rack.length, r.state.bag.length, r.state.current, r.state.scoreless], [true, 7, 86, 1, 1]);
g.bag = 'ABCDEF';
r = WT.exchange(g, [before[0]], rng);
check('exchange needs 7 in bag', r.ok, false);

// Scoreless end: 6 passes (2 players), everyone loses rack value.
g = WT.newGame([{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo' }], rng);
g.players[0].rack = 'QZ'; g.players[1].rack = 'AE';
g.players[0].score = 30; g.players[1].score = 20;
for (let i = 0; i < 6; i++) g = WT.pass(g).state;
check('six passes end it', [g.ended && g.ended.reason, g.players.map((p) => p.score)], ['stuck', [10, 18]]);
g = WT.newGame([1, 2, 3, 4].map((i) => ({ id: 'p' + i, name: 'P' + i })), rng);
for (let i = 0; i < 7; i++) g = WT.pass(g).state;
check('four players need eight passes', g.ended, null);
g = WT.pass(g).state;
check('…and end on the eighth', g.ended && g.ended.reason, 'stuck');

// Going out: bag empty, last tiles played; gains others' racks, they lose theirs.
g = WT.newGame([{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo' }], rng);
g.board = put(EMPTY, across(7, 6, 'CAT'));
g.bag = '';
g.current = 0;
g.players[0].rack = 'S'; g.players[0].score = 50;
g.players[1].rack = 'QE'; g.players[1].score = 40;
r = WT.play(g, [{ idx: at(7, 9), ch: 'S' }], dict);
check('going out', [r.state.ended.reason, r.state.ended.adj, r.state.players.map((p) => p.score)], ['out', [11, -11], [50 + 6 + 11, 40 - 11]]);
check('winner', WT.winners(r.state), [0]);
check('describe', WT.describe(r.state, r.state.log[0]), 'Ann played CATS for 6');

// Firebase round-trip: empty arrays/strings vanish; normalize restores them.
const fbShape = JSON.parse(JSON.stringify(r.state));
delete fbShape.log[0].cells;
fbShape.players[0].rack = undefined;
const n = WT.normalize(fbShape);
check('normalize', [n.players[0].rack, n.log[0].cells], ['', []]);
check('stop', WT.stop(WT.newGame([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], rng)).state.ended.reason, 'stopped');

console.log(`${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
