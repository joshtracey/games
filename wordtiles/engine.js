// Word Tiles — rules engine. Pure functions over a plain game-state object, so
// pass-and-play (saved to localStorage) and online (saved to Firebase) share
// every rule. Works in the browser (global WT) and in Node (module.exports).
//
// Game state (all JSON; no undefined values, so Firebase accepts it as-is):
//   board    225-char string, row-major. '.' empty, 'A'..'Z' a tile,
//            'a'..'z' a blank played as that letter.
//   bag      shuffled string of undrawn tiles; draws come off the end. '?' = blank.
//   players  [{ id, name, rack, score }] in turn order. rack is a string.
//   current  index into players whose turn it is.
//   turn     count of turns taken; online moves check it to reject stale ones.
//   scoreless  consecutive turns that scored nothing (passes, exchanges).
//   log      [{ seat, type: 'play'|'exchange'|'pass', score, words, cells, count }]
//   ended    null, or { reason: 'out'|'stuck'|'stopped', adj: [per-seat change] }
(function (root) {
  'use strict';

  const SIZE = 15;
  const CENTER = 7 * SIZE + 7;
  const RACK = 7;
  const BINGO = 50;

  // Our own mix: the classic 100-tile set with one more E, one fewer I,
  // H worth 3 and V worth 5.
  const COUNTS = {
    A: 9, B: 2, C: 2, D: 4, E: 13, F: 2, G: 3, H: 2, I: 8, J: 1, K: 1, L: 4, M: 2,
    N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1, '?': 2,
  };
  const VALUES = {
    A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 3, I: 1, J: 8, K: 5, L: 1, M: 3,
    N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 5, W: 4, X: 8, Y: 4, Z: 10, '?': 0,
  };

  // Our own bonus-square layout, 8-way symmetric. One octant is listed; the
  // rest are mirror images. T = triple word, D = double word, t = triple
  // letter, d = double letter, * = start square (double word).
  const OCTANT = {
    T: [[0, 4]],
    D: [[2, 2], [3, 6], [5, 5]],
    t: [[1, 6], [4, 4]],
    d: [[0, 0], [1, 3], [2, 5], [4, 7], [6, 6]],
  };
  const PREMIUM = (() => {
    const g = Array(SIZE * SIZE).fill('.');
    const last = SIZE - 1;
    for (const kind of Object.keys(OCTANT)) {
      for (const [r, c] of OCTANT[kind]) {
        for (const [a, b] of [[r, c], [c, r]]) {
          for (const x of [a, last - a]) for (const y of [b, last - b]) g[x * SIZE + y] = kind;
        }
      }
    }
    g[CENTER] = '*';
    return g.join('');
  })();

  const letterMult = (idx) => (PREMIUM[idx] === 't' ? 3 : PREMIUM[idx] === 'd' ? 2 : 1);
  const wordMult = (idx) => (PREMIUM[idx] === 'T' ? 3 : (PREMIUM[idx] === 'D' || PREMIUM[idx] === '*') ? 2 : 1);

  // A board char's score: blanks (lowercase) are worth nothing.
  const tileValue = (ch) => (ch >= 'A' && ch <= 'Z' ? VALUES[ch] : 0);

  function rackValue(rack) {
    let v = 0;
    for (const ch of rack) v += VALUES[ch] || 0;
    return v;
  }

  function shuffle(str, rng) {
    const a = str.split('');
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.join('');
  }

  function fullBag() {
    let s = '';
    for (const [ch, n] of Object.entries(COUNTS)) s += ch.repeat(n);
    return s;
  }

  function clone(state) {
    return JSON.parse(JSON.stringify(state));
  }

  // Fill in what Firebase drops (empty arrays, null fields, empty strings).
  function normalize(state) {
    const s = clone(state);
    s.log = Array.isArray(s.log) ? s.log : Object.values(s.log || {});
    s.players = Array.isArray(s.players) ? s.players : Object.values(s.players || {});
    for (const p of s.players) {
      p.rack = p.rack || '';
      p.score = p.score || 0;
    }
    s.bag = s.bag || '';
    s.turn = s.turn || 0;
    s.current = s.current || 0;
    s.scoreless = s.scoreless || 0;
    s.ended = s.ended || null;
    for (const e of s.log) {
      e.words = e.words || [];
      e.cells = e.cells || [];
    }
    return s;
  }

  // players: [{ id, name }] in turn order.
  function newGame(players, rng) {
    rng = rng || Math.random;
    let bag = shuffle(fullBag(), rng);
    const seats = players.map((p) => {
      const rack = bag.slice(-RACK);
      bag = bag.slice(0, -RACK);
      return { id: p.id, name: p.name, rack, score: 0 };
    });
    return {
      v: 1,
      board: '.'.repeat(SIZE * SIZE),
      bag,
      players: seats,
      current: Math.floor(rng() * seats.length),
      turn: 0,
      scoreless: 0,
      log: [],
      ended: null,
    };
  }

  /* ---------- Move evaluation ---------- */

  // Reads the full word through `idx` along a direction (1 = across,
  // SIZE = down) on a board where the new tiles are already written.
  function wordAt(board, idx, step) {
    const r0 = Math.floor(idx / SIZE);
    const sameLine = (i) => step === 1 ? Math.floor(i / SIZE) === r0 : i >= 0 && i < SIZE * SIZE;
    let start = idx;
    while (sameLine(start - step) && start - step >= 0 && board[start - step] !== '.') start -= step;
    const cells = [];
    for (let i = start; sameLine(i) && i < SIZE * SIZE && board[i] !== '.'; i += step) cells.push(i);
    return cells;
  }

  function scoreWord(board, cells, fresh) {
    let sum = 0, mult = 1;
    for (const i of cells) {
      let v = tileValue(board[i]);
      if (fresh.has(i)) {
        v *= letterMult(i);
        mult *= wordMult(i);
      }
      sum += v;
    }
    return sum * mult;
  }

  // placements: [{ idx, ch }] with ch 'A'..'Z' (tile) or 'a'..'z' (blank).
  // isWord(lowercaseWord) -> bool; omit to skip the dictionary check.
  // Returns { ok, error, words: [{ word, score, cells, valid }], score, bingo }.
  // Words and score are filled in whenever the shape is legal, even if a word
  // isn't, so the UI can preview "not a word: XYZ".
  function evaluate(board, placements, isWord) {
    const fail = (error, extra) => Object.assign({ ok: false, error, words: [], score: 0, bingo: false }, extra);
    if (!placements.length) return fail('Place some tiles on the board.');

    const idxs = placements.map((p) => p.idx);
    const fresh = new Set(idxs);
    if (fresh.size !== idxs.length) return fail('Two tiles on one square.');
    for (const p of placements) {
      if (p.idx < 0 || p.idx >= SIZE * SIZE || board[p.idx] !== '.') return fail('That square is taken.');
      if (!/^[A-Za-z]$/.test(p.ch)) return fail('Bad tile.');
    }

    const rows = new Set(idxs.map((i) => Math.floor(i / SIZE)));
    const cols = new Set(idxs.map((i) => i % SIZE));
    if (rows.size > 1 && cols.size > 1) return fail('Tiles must be in one row or column.');

    const b = board.split('');
    for (const p of placements) b[p.idx] = p.ch;
    const nb = b.join('');

    // Direction of the main word. A lone tile goes whichever way it makes a word.
    let step;
    if (idxs.length > 1) step = rows.size === 1 ? 1 : SIZE;
    else step = wordAt(nb, idxs[0], 1).length > 1 ? 1 : SIZE;

    const lo = Math.min(...idxs), hi = Math.max(...idxs);
    for (let i = lo; i <= hi; i += step) {
      if (nb[i] === '.') return fail('No gaps — the tiles must form one word.');
    }

    const firstMove = !/[A-Za-z]/.test(board);
    if (firstMove) {
      if (!fresh.has(CENTER)) return fail('The first word must cover the ★.');
      if (idxs.length < 2) return fail('The first word needs at least two letters.');
    } else {
      const touches = idxs.some((i) => {
        const r = Math.floor(i / SIZE), c = i % SIZE;
        return (r > 0 && board[i - SIZE] !== '.') || (r < SIZE - 1 && board[i + SIZE] !== '.') ||
               (c > 0 && board[i - 1] !== '.') || (c < SIZE - 1 && board[i + 1] !== '.');
      });
      if (!touches) return fail('New words must connect to tiles already on the board.');
    }

    const words = [];
    const addWord = (cells) => {
      if (cells.length < 2) return;
      const word = cells.map((i) => nb[i]).join('');
      words.push({
        word: word.toUpperCase(),
        score: scoreWord(nb, cells, fresh),
        cells,
        valid: isWord ? isWord(word.toLowerCase()) : true,
      });
    };
    addWord(wordAt(nb, idxs[0], step));
    const cross = step === 1 ? SIZE : 1;
    for (const i of idxs) addWord(wordAt(nb, i, cross));

    const bingo = placements.length === RACK;
    const score = words.reduce((s, w) => s + w.score, 0) + (bingo ? BINGO : 0);
    const bad = words.filter((w) => !w.valid).map((w) => w.word);
    if (bad.length) {
      return fail(`Not ${bad.length > 1 ? 'words' : 'a word'}: ${bad.join(', ')}`, { words, score, bingo });
    }
    return { ok: true, error: '', words, score, bingo };
  }

  /* ---------- Turns ---------- */

  // Removes tiles from a rack; returns the new rack or null if any is missing.
  function takeFromRack(rack, tiles) {
    const r = rack.split('');
    for (const t of tiles) {
      const i = r.indexOf(t);
      if (i === -1) return null;
      r.splice(i, 1);
    }
    return r.join('');
  }

  function advance(s, scored) {
    s.turn += 1;
    s.scoreless = scored ? 0 : s.scoreless + 1;
    s.current = (s.current + 1) % s.players.length;
    // Every player has gone twice in a row without scoring (at least six turns).
    if (!s.ended && s.scoreless >= Math.max(6, 2 * s.players.length)) finish(s, 'stuck', -1);
  }

  // Final adjustments. 'out': the player who used their last tile gains
  // everyone else's leftover points. 'stuck'/'stopped': everyone loses their own.
  function finish(s, reason, outSeat) {
    const adj = s.players.map((p) => (reason === 'stopped' ? 0 : -rackValue(p.rack)));
    if (reason === 'out') adj[outSeat] = -adj.reduce((a, b) => a + b, 0);
    s.players.forEach((p, i) => { p.score += adj[i]; });
    s.ended = { reason, adj };
  }

  function play(state, placements, isWord) {
    const s = normalize(state);
    if (s.ended) return { ok: false, error: 'The game is over.' };
    const res = evaluate(s.board, placements, isWord);
    if (!res.ok) return { ok: false, error: res.error, eval: res };
    const me = s.players[s.current];
    const used = placements.map((p) => (p.ch === p.ch.toLowerCase() ? '?' : p.ch));
    const rack = takeFromRack(me.rack, used);
    if (rack === null) return { ok: false, error: 'Those tiles aren’t on your rack.' };

    const b = s.board.split('');
    for (const p of placements) b[p.idx] = p.ch;
    s.board = b.join('');
    const draw = Math.min(RACK - rack.length, s.bag.length);
    me.rack = rack + s.bag.slice(s.bag.length - draw);
    s.bag = s.bag.slice(0, s.bag.length - draw);
    me.score += res.score;
    s.log.push({
      seat: s.current, type: 'play', score: res.score, bingo: res.bingo,
      words: res.words.map((w) => ({ word: w.word, score: w.score })),
      cells: placements.map((p) => p.idx), count: placements.length,
    });
    const seat = s.current;
    advance(s, res.score > 0);
    if (!s.ended && !me.rack.length && !s.bag.length) finish(s, 'out', seat);
    return { ok: true, state: s, eval: res };
  }

  // tiles: the rack characters to swap ('?' for a blank).
  function exchange(state, tiles, rng) {
    rng = rng || Math.random;
    const s = normalize(state);
    if (s.ended) return { ok: false, error: 'The game is over.' };
    if (!tiles.length) return { ok: false, error: 'Pick tiles to exchange.' };
    if (s.bag.length < RACK) return { ok: false, error: `Exchanges need at least ${RACK} tiles in the bag.` };
    const me = s.players[s.current];
    const rack = takeFromRack(me.rack, tiles);
    if (rack === null) return { ok: false, error: 'Those tiles aren’t on your rack.' };
    const drawn = s.bag.slice(s.bag.length - tiles.length);
    s.bag = shuffle(s.bag.slice(0, s.bag.length - tiles.length) + tiles.join(''), rng);
    me.rack = rack + drawn;
    s.log.push({ seat: s.current, type: 'exchange', score: 0, bingo: false, words: [], cells: [], count: tiles.length });
    advance(s, false);
    return { ok: true, state: s };
  }

  function pass(state) {
    const s = normalize(state);
    if (s.ended) return { ok: false, error: 'The game is over.' };
    s.log.push({ seat: s.current, type: 'pass', score: 0, bingo: false, words: [], cells: [], count: 0 });
    advance(s, false);
    return { ok: true, state: s };
  }

  // Ends the game where it stands (scores as they are, no rack penalties).
  function stop(state) {
    const s = normalize(state);
    if (!s.ended) finish(s, 'stopped', -1);
    return { ok: true, state: s };
  }

  function winners(state) {
    const best = Math.max(...state.players.map((p) => p.score));
    return state.players.map((p, i) => (p.score === best ? i : -1)).filter((i) => i >= 0);
  }

  // One-line description of a log entry, e.g. "Gus played SPLIT, TO for 27".
  function describe(state, e) {
    const who = state.players[e.seat] ? state.players[e.seat].name : '?';
    if (e.type === 'pass') return `${who} passed`;
    if (e.type === 'exchange') return `${who} exchanged ${e.count} tile${e.count === 1 ? '' : 's'}`;
    const list = (e.words || []).map((w) => w.word).join(', ');
    return `${who} played ${list} for ${e.score}${e.bingo ? ' (all 7 tiles! +50)' : ''}`;
  }

  function makeDictionary(wordString) {
    const set = new Set(wordString.split(' '));
    return (w) => set.has(w);
  }

  const WT = {
    SIZE, CENTER, RACK, BINGO, COUNTS, VALUES, PREMIUM,
    tileValue, rackValue, newGame, normalize, evaluate, play, exchange, pass, stop,
    winners, describe, makeDictionary, shuffle,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = WT;
  else root.WT = WT;
})(this);
