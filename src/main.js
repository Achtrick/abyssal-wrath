import './style.css';
import { Capacitor } from '@capacitor/core';
import { Game } from './game/game.js';
import { roman } from './utils.js';

const $ = (id) => document.getElementById(id);
const game = new Game($('game'));
window.__game = game; // handy for debugging in devtools

const screens = { title: $('title-screen'), death: $('death-screen'), pause: $('pause-screen') };
const showScreen = (name) => {
  for (const [k, el] of Object.entries(screens)) el.classList.toggle('hidden', k !== name);
};

function refreshBest() {
  const best = +(localStorage.getItem('aw-best') || 0);
  $('best-label').textContent = best ? `Deepest descent: Wave ${roman(best)}` : '';
}
refreshBest();

async function lockLandscape() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { ScreenOrientation } = await import('@capacitor/screen-orientation');
    await ScreenOrientation.lock({ orientation: 'landscape' });
  } catch (e) { /* not fatal */ }
}
lockLandscape();

function begin() {
  showScreen(null);
  game.start();
}

$('start-btn').addEventListener('click', begin);
$('retry-btn').addEventListener('click', begin);

const togglePause = () => {
  if (game.state === 'playing') { game.pause(true); showScreen('pause'); }
  else if (game.state === 'paused') { game.pause(false); showScreen(null); }
};
game.input.onPause = togglePause;
$('resume-btn').addEventListener('click', togglePause);
$('mute-btn').addEventListener('click', () => {
  game.audio.setMuted(!game.audio.muted);
  $('mute-btn').textContent = `SOUND: ${game.audio.muted ? 'OFF' : 'ON'}`;
});
$('quit-btn').addEventListener('click', () => {
  game.pause(false);
  game.clearWorld();
  game.player.reset();
  game.state = 'title';
  game.input.enabled = false;
  game.hud.show(false);
  refreshBest();
  showScreen('title');
});

game.onDeath = ({ wave, kills, best, quote }) => {
  $('death-quote').textContent = quote;
  $('death-stats').innerHTML = `Reached Wave ${roman(wave)} &nbsp;·&nbsp; ${kills} slain<br/>Deepest descent: Wave ${roman(best)}`;
  showScreen('death');
};

// Auto-pause when the app is backgrounded
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') togglePause();
});
