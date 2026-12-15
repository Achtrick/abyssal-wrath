import './style.css';
import { Capacitor } from '@capacitor/core';
import { Game } from './game/game.js';
import { roman } from './utils.js';
import { preloadAssets } from './engine/assets.js';
import { SKINS, getSkin, isUnlocked, bestWave, savedSkinId, saveSkinId } from './entities/skins.js';

const $ = (id) => document.getElementById(id);
const game = new Game($('game'));
window.__game = game; // handy for debugging in devtools

const screens = { title: $('title-screen'), death: $('death-screen'), pause: $('pause-screen'), victory: $('victory-screen') };
const showScreen = (name) => {
  for (const [k, el] of Object.entries(screens)) el.classList.toggle('hidden', k !== name);
};

// --- skin picker -------------------------------------------------------------
let selectedSkin = savedSkinId();
function renderSkins() {
  const best = bestWave();
  const wrap = $('skin-picker');
  wrap.innerHTML = '';
  for (const s of SKINS) {
    const open = isUnlocked(s, best);
    const b = document.createElement('button');
    b.className = 'skin-card' + (s.id === selectedSkin ? ' selected' : '') + (open ? '' : ' locked');
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', s.id === selectedSkin ? 'true' : 'false');
    b.dataset.skin = s.id;
    b.innerHTML = `<span class="swatch" style="background: radial-gradient(circle at 35% 30%, ${s.swatch[1]} 0 18%, ${s.swatch[0]} 48%, #000 100%)"></span>`
      + `<span class="sname">${s.name}</span>`
      + (open ? '' : `<span class="slock">Reach Wave ${roman(s.unlockWave)}</span>`);
    b.addEventListener('click', () => {
      if (!isUnlocked(s)) { $('skin-desc').textContent = `Locked: survive to Wave ${roman(s.unlockWave)}`; return; }
      selectedSkin = s.id;
      saveSkinId(s.id);
      game.player.applySkin(s.id);
      renderSkins();
    });
    wrap.appendChild(b);
  }
  let desc = $('skin-desc');
  if (!desc) {
    desc = document.createElement('p');
    desc.id = 'skin-desc';
    desc.className = 'skin-desc';
    wrap.after(desc);
  }
  desc.textContent = getSkin(selectedSkin).desc;
}

function refreshBest() {
  const best = +(localStorage.getItem('aw-best') || 0);
  $('best-label').textContent = best ? `Deepest descent: Wave ${roman(best)}` : '';
  selectedSkin = savedSkinId();
  renderSkins();
}
refreshBest();
game.player.applySkin(selectedSkin);

// --- preload the character models before the first descent --------------------
let ready = false;
const assetsReady = preloadAssets((f) => {
  $('load-fill').style.width = `${Math.round(f * 100)}%`;
}).then(() => {
  game.player.upgradeModel();
  game.player.applySkin(selectedSkin);
  ready = true;
  $('loading').classList.add('done');
  $('start-btn').disabled = false;
  $('wyrm-btn').disabled = false;
});

async function lockLandscape() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { ScreenOrientation } = await import('@capacitor/screen-orientation');
    await ScreenOrientation.lock({ orientation: 'landscape' });
  } catch (e) { /* not fatal */ }
}
lockLandscape();

let lastMode = 'waves';
async function begin(mode = lastMode) {
  lastMode = mode;
  game.audio.init(); // must run inside the user gesture for iOS
  game.audio.uiClick?.();
  if (!ready) await assetsReady;
  game.player.applySkin(selectedSkin);
  showScreen(null);
  game.start(mode);
}

$('start-btn').addEventListener('click', () => begin('waves'));
$('wyrm-btn').addEventListener('click', () => begin('wyrm'));
$('retry-btn').addEventListener('click', () => begin());
$('again-btn').addEventListener('click', () => begin('wyrm'));
$('skip-btn').addEventListener('click', () => game.cine.skip());
$('skip-btn').addEventListener('pointerdown', (e) => e.stopPropagation());

const togglePause = () => {
  if (game.state === 'playing') { game.pause(true); showScreen('pause'); }
  else if (game.state === 'paused') { game.pause(false); showScreen(null); }
};
game.input.onPause = togglePause;
$('resume-btn').addEventListener('click', togglePause);
for (const id of ['resume-btn', 'mute-btn', 'quit-btn', 'pause-btn']) $(id).addEventListener('pointerdown', () => game.audio.uiClick?.());
$('mute-btn').addEventListener('click', () => {
  game.audio.setMuted(!game.audio.muted);
  $('mute-btn').textContent = `SOUND: ${game.audio.muted ? 'OFF' : 'ON'}`;
});
const toTitle = () => {
  game.clearWorld();
  game.player.reset();
  game.state = 'title';
  game.input.enabled = false;
  game.hud.show(false);
  refreshBest();
  showScreen('title');
};
$('home-btn').addEventListener('click', () => { game.audio.uiClick?.(); toTitle(); });
game.onVictory = ({ kills, time }) => {
  const m = Math.floor(time / 60), s = Math.floor(time % 60);
  $('victory-stats').innerHTML = `Slain in ${m}:${String(s).padStart(2, '0')} &nbsp;·&nbsp; ${kills} slain`;
  localStorage.setItem('aw-wyrm', '1');
  game.state = 'title';
  game.input.enabled = false;
  game.hud.show(false);
  showScreen('victory');
};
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
