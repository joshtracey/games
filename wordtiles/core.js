// Word Tiles — page helpers: settings, room codes, small utilities.
// The player's name comes from the shared profile (../profile.js).
'use strict';

const SETTINGS_KEY = 'wordtiles-settings';

function getSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch (e) {}
  return {
    name: getPlayerName(),
    preview: s.preview !== false,   // live score / word check while placing
    hideRack: s.hideRack !== false, // pass-and-play: cover tiles between turns
  };
}

function saveSettings(patch) {
  const s = Object.assign(getSettings(), patch);
  if ('name' in patch) s.name = setPlayerName(patch.name);
  const own = Object.assign({}, s);
  delete own.name;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(own));
  return s;
}

function randomRoomCode() {
  const blocked = new Set(typeof WT_CODE_BLOCKLIST === 'string' ? WT_CODE_BLOCKLIST.split(' ') : []);
  for (;;) {
    let code = '';
    for (let i = 0; i < 3; i++) code += String.fromCharCode(65 + Math.floor(Math.random() * 26));
    if (!blocked.has(code.toLowerCase())) return code;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Built lazily: splitting 168k words takes a moment, so only game pages pay it.
let _isWord = null;
function isWord(w) {
  if (!_isWord) _isWord = WT.makeDictionary(WT_WORDS);
  return _isWord(w);
}
