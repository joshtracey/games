// Firebase setup for Word Tiles (same project as Boggle and Scattergories).
// Pages that use it load the compat SDK from the CDN first:
//   <script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js"></script>
//   <script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js"></script>
//   <script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-database-compat.js"></script>
'use strict';

const firebaseConfig = {
  apiKey: "AIzaSyBklZemb6gLhv6N7kAw1NkPcNYf39DqyJM",
  authDomain: "pgames-60b14.firebaseapp.com",
  databaseURL: "https://pgames-60b14-default-rtdb.firebaseio.com",
  projectId: "pgames-60b14",
  storageBucket: "pgames-60b14.firebasestorage.app",
  messagingSenderId: "1046807851765",
  appId: "1:1046807851765:web:ece66ea270e127b0e68bbc"
};

let _fb = null;

// Lazy init + anonymous sign-in. Returns { db, authReady } where authReady
// resolves with the user (or null if sign-in failed, e.g. offline), or null
// when the SDK never loaded (offline first visit).
function fbBoot() {
  if (_fb) return _fb;
  if (typeof firebase === 'undefined') return null;
  try {
    firebase.initializeApp(firebaseConfig);
  } catch (e) {
    return null;
  }
  const db = firebase.database();
  const authReady = firebase.auth().signInAnonymously()
    .then((cred) => cred.user)
    .catch(() => null);
  _fb = { db, authReady };
  return _fb;
}
