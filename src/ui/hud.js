import { roman } from '../utils.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor() {
    this.el = {
      hud: $('hud'), controls: $('controls'), hpFill: $('hp-fill'), hpGhost: $('hp-ghost'), rageFill: $('rage-fill'),
      rageBar: document.querySelector('.bar.rage'), rageBtn: $('btn-rage'), wave: $('wave-label'), kills: $('kills-label'),
      bossBar: $('boss-bar'), bossName: $('boss-name'), bossFill: $('boss-fill'), bossGhost: $('boss-ghost'),
      announce: $('announce'), annTitle: $('announce-title'), annSub: $('announce-sub'),
      vignette: $('vignette'), flash: $('damage-flash'), rage: $('rage-overlay'),
    };
    this.hpGhost = 1;
    this.bossGhost = 1;
    this.annT = 0;
    this._last = {};
  }

  show(on) {
    this.el.hud.classList.toggle('hidden', !on);
    this.el.controls.classList.toggle('hidden', !on);
  }

  announce(title, sub = '', dur = 2.5, boss = false) {
    this.el.annTitle.textContent = title;
    this.el.annSub.textContent = sub;
    this.el.announce.classList.toggle('boss', boss);
    this.el.announce.classList.add('show');
    this.annT = dur;
  }

  damageFlash() {
    const f = this.el.flash;
    f.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
  }

  setRage(on) { this.el.rage.classList.toggle('on', on); }

  showBoss(boss) {
    this.el.bossBar.classList.toggle('hidden', !boss);
    if (boss) { this.el.bossName.textContent = boss.name; this.bossGhost = 1; }
  }

  _set(key, val, fn) {
    if (this._last[key] !== val) { this._last[key] = val; fn(val); }
  }

  update(dt, player, boss, wave, kills) {
    const hp = player.hp / player.maxHp;
    this.hpGhost = this.hpGhost > hp ? Math.max(hp, this.hpGhost - dt * 0.4) : hp;
    this._set('hp', hp.toFixed(3), (v) => (this.el.hpFill.style.transform = `scaleX(${v})`));
    this._set('hpg', this.hpGhost.toFixed(3), (v) => (this.el.hpGhost.style.transform = `scaleX(${v})`));
    const rage = player.raging > 0 ? player.raging / 9 : player.rage / 100;
    this._set('rage', rage.toFixed(3), (v) => (this.el.rageFill.style.transform = `scaleX(${v})`));
    const ready = player.rage >= 100 && player.raging <= 0;
    this._set('ready', ready, (v) => { this.el.rageBar.classList.toggle('full', v); this.el.rageBtn.classList.toggle('ready', v); });
    this._set('low', hp < 0.3 && hp > 0, (v) => this.el.vignette.classList.toggle('low', v));
    this._set('wave', wave, (v) => (this.el.wave.textContent = `WAVE ${roman(Math.max(1, v))}`));
    this._set('kills', kills, (v) => (this.el.kills.textContent = `${v} SLAIN`));
    if (boss) {
      const b = Math.max(0, boss.hp / boss.maxHp);
      this.bossGhost = this.bossGhost > b ? Math.max(b, this.bossGhost - dt * 0.25) : b;
      this._set('boss', b.toFixed(3), (v) => (this.el.bossFill.style.transform = `scaleX(${v})`));
      this._set('bossg', this.bossGhost.toFixed(3), (v) => (this.el.bossGhost.style.transform = `scaleX(${v})`));
    }
    if (this.annT > 0) {
      this.annT -= dt;
      if (this.annT <= 0) this.el.announce.classList.remove('show');
    }
  }
}
