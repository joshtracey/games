// Word Tiles — the play screen shared by pass-and-play and online: board,
// rack, tile placement (tap-tap or drag), live preview, exchange/pass dialogs,
// plus renderers for the score strip, move log and final scores.
//
// The page owns the game state and decides what a move does (save locally or
// write to Firebase); this file only turns taps into { idx, ch } placements.
'use strict';

/* ---------- modal dialogs ---------- */

// buttons: [{ label, cls, onClick }] — each closes the dialog after onClick.
function showModal(title, body, buttons) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  const box = document.createElement('div');
  box.className = 'panel modal';
  box.innerHTML = `<h2>${escapeHtml(title)}</h2>`;
  if (typeof body === 'string') {
    const p = document.createElement('div');
    p.className = 'lbl';
    p.style.fontSize = '.9rem';
    p.textContent = body;
    box.appendChild(p);
  } else if (body) {
    box.appendChild(body);
  }
  const close = () => back.remove();
  if (buttons && buttons.length) {
    const row = document.createElement('div');
    row.className = 'btns';
    for (const b of buttons) {
      const btn = document.createElement('button');
      btn.className = 'btn ' + (b.cls || '');
      btn.textContent = b.label;
      btn.onclick = () => { close(); if (b.onClick) b.onClick(); };
      row.appendChild(btn);
    }
    box.appendChild(row);
  }
  back.appendChild(box);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  document.body.appendChild(back);
  return { close, box };
}

function confirmModal(title, body, okLabel, onOk, okCls) {
  showModal(title, body, [
    { label: 'Cancel', cls: 'ghost' },
    { label: okLabel, cls: okCls || '', onClick: onOk },
  ]);
}

function pickBlankLetter(onPick) {
  const grid = document.createElement('div');
  grid.className = 'letter-grid';
  let m = null;
  for (let i = 0; i < 26; i++) {
    const ch = String.fromCharCode(65 + i);
    const b = document.createElement('button');
    b.textContent = ch;
    b.onclick = () => { m.close(); onPick(ch); };
    grid.appendChild(b);
  }
  m = showModal('Blank tile — which letter?', grid, [{ label: 'Cancel', cls: 'ghost' }]);
}

/* ---------- tile markup ---------- */

function tileFace(ch) {
  // ch: rack char ('A'..'Z' or '?').
  if (ch === '?') return '<span class="l"></span>';
  return `<span class="l">${ch}</span><span class="v">${WT.VALUES[ch]}</span>`;
}

/* ---------- the game screen ---------- */

// el: { boardWrap, board, rack, preview, play, recall, shuffle, exchange, pass, zoom }
// opts: { isWord, preview: bool, onPlay(placements) -> Promise<string|null>,
//         onExchange(tiles) -> Promise<string|null>, onPass() -> Promise<string|null> }
function createGameUI(el, opts) {
  const SIZE = WT.SIZE;
  let game = null;
  let seat = -1;
  let canAct = false;
  let busy = false;
  let turnKey = '';
  let slots = [];        // [{ id, ch, at: -1 | boardIdx, as: blank letter }]
  let nextId = 1;
  let selected = null;   // slot id
  let suppressClick = false;

  /* board cells, built once */
  const cells = [];
  const LABEL = { T: 'TW', D: 'DW', t: 'TL', d: 'DL', '*': '★' };
  for (let i = 0; i < SIZE * SIZE; i++) {
    const c = document.createElement('div');
    c.dataset.idx = i;
    cells.push(c);
    el.board.appendChild(c);
  }

  const slotById = (id) => slots.find((s) => s.id === id);
  const slotAt = (idx) => slots.find((s) => s.at === idx);
  const placed = () => slots.filter((s) => s.at >= 0);

  function placements() {
    return placed().map((s) => ({ idx: s.at, ch: s.ch === '?' ? s.as.toLowerCase() : s.ch }));
  }

  // Keep the player's own tile arrangement across turns: letters still on the
  // rack stay where they were, new draws go on the end.
  function reconcile(rack) {
    const pool = rack.split('');
    const kept = [];
    for (const s of slots) {
      const i = pool.indexOf(s.ch);
      if (i !== -1) {
        pool.splice(i, 1);
        kept.push({ id: s.id, ch: s.ch, at: -1, as: '' });
      }
    }
    for (const ch of pool) kept.push({ id: nextId++, ch, at: -1, as: '' });
    slots = kept;
    selected = null;
  }

  function update(g, mySeat, mayAct) {
    game = g;
    seat = mySeat;
    canAct = mayAct && !g.ended;
    const rack = seat >= 0 && g.players[seat] ? g.players[seat].rack : '';
    const key = `${g.turn}|${seat}|${rack}`;
    if (key !== turnKey) {
      turnKey = key;
      reconcile(rack);
    }
    if (!canAct) for (const s of slots) { s.at = -1; s.as = ''; }
    render();
  }

  /* ---- rendering ---- */

  function render() {
    if (!game) return;
    const last = [...(game.log || [])].reverse().find((e) => e.type === 'play');
    const lastCells = new Set(last ? last.cells : []);
    const pl = placements();
    const res = pl.length ? WT.evaluate(game.board, pl, opts.isWord) : null;
    const bad = new Set();
    if (res && opts.preview) for (const w of res.words) if (!w.valid) w.cells.forEach((i) => bad.add(i));

    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const ch = game.board[i];
      const s = slotAt(i);
      const prem = WT.PREMIUM[i];
      let cls = 'cell';
      let html = '';
      if (ch !== '.') {
        const blank = ch === ch.toLowerCase();
        cls += ' has' + (blank ? ' blank' : '') + (lastCells.has(i) ? ' last' : '');
        html = blank ? `<span class="l">${ch.toUpperCase()}</span>`
                     : `<span class="l">${ch}</span><span class="v">${WT.VALUES[ch]}</span>`;
      } else if (s) {
        cls += ' has new' + (s.ch === '?' ? ' blank' : '') + (bad.has(i) ? ' word-bad' : '');
        html = s.ch === '?' ? `<span class="l">${s.as}</span>` : tileFace(s.ch);
      } else {
        if (prem !== '.') cls += ' ' + (prem === '*' ? 'star' : prem);
        html = LABEL[prem] || '';
      }
      if (c.className !== cls) c.className = cls;
      if (c.innerHTML !== html) c.innerHTML = html;
      if (s) c.dataset.slot = s.id; else delete c.dataset.slot;
    }

    el.rack.innerHTML = '';
    el.rack.classList.toggle('off', seat < 0);
    for (const s of slots) {
      if (s.at >= 0) continue;
      const t = document.createElement('div');
      t.className = 'rtile tile' + (s.id === selected ? ' sel' : '');
      t.dataset.slot = s.id;
      t.innerHTML = tileFace(s.ch);
      el.rack.appendChild(t);
    }

    // Preview line
    if (busy) setPreview('…');
    else if (!pl.length) setPreview(canAct ? 'Tap a tile, then a square — or drag it.' : '');
    else if (!opts.preview) setPreview('');
    else if (res.ok) {
      const parts = res.words.map((w) => `${w.word} ${w.score}`);
      if (res.bingo) parts.push(`all 7 tiles +${WT.BINGO}`);
      setPreview(parts.length > 1 ? `${parts.join(' · ')} = ${res.score}` : `${parts[0]} points`, 'ok');
    } else setPreview(res.error, 'err');

    el.play.disabled = !canAct || busy || !pl.length;
    el.recall.disabled = !pl.length;
    el.shuffle.disabled = slots.length < 2;
    el.exchange.disabled = !canAct || busy || game.bag.length < WT.RACK;
    el.pass.disabled = !canAct || busy;
  }

  function setPreview(text, cls) {
    el.preview.textContent = text;
    el.preview.className = 'preview ' + (cls || '');
  }

  /* ---- placing tiles ---- */

  function placeSlot(s, idx) {
    if (!canAct || game.board[idx] !== '.') return;
    const other = slotAt(idx);
    if (other && other !== s) return;
    if (s.ch === '?' && !s.as) {
      pickBlankLetter((letter) => { s.as = letter; s.at = idx; selected = null; render(); });
      return;
    }
    s.at = idx;
    selected = null;
    render();
  }

  function toRack(s, beforeId) {
    s.at = -1;
    s.as = '';
    if (beforeId != null && beforeId !== s.id) {
      slots.splice(slots.indexOf(s), 1);
      const j = slots.findIndex((x) => x.id === beforeId);
      slots.splice(j === -1 ? slots.length : j, 0, s);
    }
    render();
  }

  function recall() {
    for (const s of slots) { s.at = -1; s.as = ''; }
    selected = null;
    render();
  }

  /* taps */
  el.rack.addEventListener('click', (e) => {
    if (suppressClick) return;
    const t = e.target.closest('.rtile');
    if (!t) return;
    const id = Number(t.dataset.slot);
    selected = selected === id ? null : id;
    render();
  });

  el.board.addEventListener('click', (e) => {
    if (suppressClick) return;
    const c = e.target.closest('[data-idx]');
    if (!c) return;
    const idx = Number(c.dataset.idx);
    const s = slotAt(idx);
    if (s) return toRack(s);
    if (selected != null) placeSlot(slotById(selected), idx);
  });

  /* drags (rack → board, board → board, anything → rack to reorder/return) */
  let drag = null;
  function onDown(e) {
    const src = e.target.closest('.rtile, .cell.new');
    if (!src || e.button > 0) return;
    drag = { id: Number(src.dataset.slot), x: e.clientX, y: e.clientY, src, ghost: null, pid: e.pointerId };
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
      const s = slotById(drag.id);
      if (!s) { drag = null; return; }
      const g = document.createElement('div');
      g.className = 'rtile tile drag-ghost';
      g.innerHTML = s.ch === '?' && s.as ? `<span class="l">${s.as}</span>` : tileFace(s.ch);
      document.body.appendChild(g);
      drag.ghost = g;
      drag.src.classList.add('dragging');
    }
    e.preventDefault();
    drag.ghost.style.left = e.clientX + 'px';
    drag.ghost.style.top = e.clientY + 'px';
    for (const c of el.board.querySelectorAll('.drop-ok')) c.classList.remove('drop-ok');
    const over = document.elementFromPoint(e.clientX, e.clientY);
    const cell = over && over.closest('[data-idx]');
    if (cell && canAct && game.board[cell.dataset.idx] === '.' && !cell.dataset.slot) cell.classList.add('drop-ok');
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag;
    drag = null;
    if (!d.ghost) return; // plain tap: the click handlers deal with it
    d.ghost.remove();
    d.src.classList.remove('dragging');
    for (const c of el.board.querySelectorAll('.drop-ok')) c.classList.remove('drop-ok');
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    const s = slotById(d.id);
    if (!s || e.type === 'pointercancel') return render();
    const over = document.elementFromPoint(e.clientX, e.clientY);
    const cell = over && over.closest('[data-idx]');
    const rt = over && over.closest('.rtile');
    if (cell && el.board.contains(cell)) {
      const idx = Number(cell.dataset.idx);
      if (canAct && game.board[idx] === '.' && !slotAt(idx)) {
        const keepAs = s.as;
        s.at = -1;
        if (s.ch === '?' && keepAs) { s.as = keepAs; s.at = idx; selected = null; return render(); }
        return placeSlot(s, idx);
      }
      return render();
    }
    if (over && el.rack.contains(over)) return toRack(s, rt ? Number(rt.dataset.slot) : -1);
    render();
  }
  for (const node of [el.rack, el.board]) node.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);

  /* ---- buttons ---- */

  async function run(fn) {
    busy = true;
    render();
    let err = null;
    try { err = await fn(); } catch (x) { err = 'Something went wrong — try again.'; }
    busy = false;
    render();
    if (err) setPreview(err, 'err');
  }

  el.play.onclick = () => {
    const pl = placements();
    const res = WT.evaluate(game.board, pl, opts.isWord);
    if (!res.ok) return setPreview(res.error, 'err');
    run(() => opts.onPlay(pl));
  };
  el.recall.onclick = recall;
  el.shuffle.onclick = () => {
    const rackSlots = slots.filter((s) => s.at < 0);
    for (let i = rackSlots.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rackSlots[i], rackSlots[j]] = [rackSlots[j], rackSlots[i]];
    }
    slots = [...rackSlots, ...slots.filter((s) => s.at >= 0)];
    render();
  };
  el.pass.onclick = () => confirmModal('Pass your turn?', 'You score nothing this turn.', 'Pass', () => run(() => opts.onPass()));
  el.exchange.onclick = () => {
    recall();
    const wrap = document.createElement('div');
    wrap.innerHTML = '<div class="lbl" style="margin-bottom:10px">Tap the tiles to put back in the bag. You’ll draw the same number and lose this turn.</div>';
    const row = document.createElement('div');
    row.className = 'pick-rack';
    const chosen = new Set();
    for (const s of slots) {
      const t = document.createElement('div');
      t.className = 'rtile tile pick';
      t.innerHTML = tileFace(s.ch);
      t.onclick = () => {
        if (chosen.has(s.id)) chosen.delete(s.id); else chosen.add(s.id);
        t.classList.toggle('on', chosen.has(s.id));
      };
      row.appendChild(t);
    }
    wrap.appendChild(row);
    showModal('Exchange tiles', wrap, [
      { label: 'Cancel', cls: 'ghost' },
      { label: 'Exchange', onClick: () => {
        const tiles = slots.filter((s) => chosen.has(s.id)).map((s) => s.ch);
        if (tiles.length) run(() => opts.onExchange(tiles));
      } },
    ]);
  };
  if (el.zoom) {
    el.zoom.onclick = () => {
      const on = el.boardWrap.classList.toggle('zoomed');
      el.zoom.classList.toggle('active', on);
      if (on) {
        // Centre on the tiles being placed, else the middle of the board.
        const pl = placed();
        const idx = pl.length ? pl[0].at : WT.CENTER;
        const cell = cells[idx];
        el.boardWrap.scrollLeft = cell.offsetLeft - el.boardWrap.clientWidth / 2;
        el.boardWrap.scrollTop = cell.offsetTop - el.boardWrap.clientHeight / 2;
      }
    };
  }

  return { update, recall, render, setPreview };
}

/* ---------- shared renderers ---------- */

// Score strip: one pill per player, current turn highlighted, plus the bag.
function renderScores(node, game, mySeat) {
  const pills = game.players.map((p, i) => {
    const cls = ['score-pill'];
    if (!game.ended && i === game.current) cls.push('turn');
    if (i === mySeat) cls.push('me');
    return `<div class="${cls.join(' ')}"><span class="nm">${escapeHtml(p.name)}</span>` +
           `<span class="pts">${p.score}</span></div>`;
  });
  pills.push(`<div class="score-pill bag-pill"><span class="nm">Bag</span><span class="pts">${game.bag.length}</span></div>`);
  node.innerHTML = pills.join('');
}

function renderLog(node, game) {
  const items = [...(game.log || [])].reverse().map((e) => `<li>${escapeHtml(WT.describe(game, e))}</li>`);
  node.innerHTML = items.join('') || '<li class="lbl">No moves yet.</li>';
}

function renderFinal(node, game) {
  const win = new Set(WT.winners(game));
  const order = game.players.map((p, i) => i).sort((a, b) => game.players[b].score - game.players[a].score);
  const adj = (game.ended && game.ended.adj) || [];
  const why = {
    out: (() => {
      const i = adj.findIndex((a) => a > 0);
      return i >= 0 ? `${game.players[i].name} used their last tile and gains everyone’s leftovers.` : 'A player used their last tile.';
    })(),
    stuck: 'Everyone passed twice in a row — leftover tiles are subtracted.',
    stopped: 'The game was ended early — scores stand as they were.',
  }[game.ended ? game.ended.reason : 'stopped'];
  const names = [...win].map((i) => game.players[i].name);
  node.innerHTML =
    `<h2 class="center">${win.size > 1 ? 'Tie: ' + escapeHtml(names.join(' & ')) : escapeHtml(names[0]) + ' wins!'}</h2>` +
    `<ul class="final">` + order.map((i) => {
      const p = game.players[i];
      const a = adj[i] ? `<span class="adj">(${adj[i] > 0 ? '+' : ''}${adj[i]})</span>` : '';
      return `<li class="${win.has(i) ? 'win' : ''}"><span>${escapeHtml(p.name)}</span><span>${p.score}${a}</span></li>`;
    }).join('') + `</ul><div class="lbl center">${escapeHtml(why)}</div>`;
}
