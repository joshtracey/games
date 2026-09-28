// Player profile shared by every game on the site: the player's name is set
// once (on any game's settings page) and every game picks it up. Each game
// keeps its own preferences (board size, round length…) under its own key.
'use strict';

const PROFILE_KEY = 'games-profile';

// Keys the games used to keep a name under before the shared profile existed.
const LEGACY_NAME_KEYS = ['boggle-settings', 'scat-settings'];

function getPlayerName() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(PROFILE_KEY)) || {}; } catch (e) {}
  if (typeof p.name === 'string' && p.name) return p.name;
  // First run since the shared profile arrived: adopt a name a game saved.
  for (const key of LEGACY_NAME_KEYS) {
    let n = '';
    try { n = (JSON.parse(localStorage.getItem(key)) || {}).name || ''; } catch (e) {}
    if (typeof n === 'string' && n.trim()) return setPlayerName(n);
  }
  return '';
}

function setPlayerName(name) {
  const n = String(name || '').trim().slice(0, 24);
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify({ name: n })); } catch (e) {}
  return n;
}

// Prompt once for a name on pages that need one (leaderboards, online rooms).
function ensurePlayerName() {
  const n = getPlayerName();
  if (n) return n;
  return setPlayerName((window.prompt('What name should we show other players?') || '').trim() || 'Player');
}

// Firebase keys forbid . # $ / [ ]; also normalize case so "gus" === "Gus".
function nameKey(name) {
  const k = name.trim().toLowerCase().replace(/[.#$/\[\]]/g, '').slice(0, 24);
  return k || 'player';
}
