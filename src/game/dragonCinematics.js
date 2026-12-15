import * as THREE from 'three';
import { ease, easeIn, easeOut } from './cinematic.js';

/**
 * Shot lists for the Cinder Wyrm fight (see game/cinematic.js for the shot format).
 * Durations are real seconds; `ts` is the game time scale during the shot (slow motion < 1).
 * The dragon's own scripted motion runs on game time, so slow-motion shots stretch it.
 */

const P = () => new THREE.Vector3();
const lerp = (a, b, k) => a + (b - a) * k;

function frame(d) {
  const f = new THREE.Vector3(Math.sin(d.yaw), 0, Math.cos(d.yaw));
  const s = new THREE.Vector3(-f.z, 0, f.x);
  return { f, s };
}

const center = (d, out = P()) => out.set(d.pos.x, d.alt + 4.4, d.pos.z);

/** Keep the camera above the ground. */
function ground(g, v) {
  const h = (g.arena?.heightAt ? g.arena.heightAt(v.x, v.z) : 0) + 0.45;
  if (v.y < h) v.y = h;
  return v;
}

// ---------------------------------------------------------------------------------------------
export function dragonIntro(g, d) {
  const pl = g.player;
  const p0 = pl.pos.clone();
  const L = d.land.clone();
  const f = new THREE.Vector3(L.x - p0.x, 0, L.z - p0.z).normalize();
  const s = new THREE.Vector3(-f.z, 0, f.x);
  const pos = P(), look = P(), c = P();
  return [
    { // 1. Behind the warrior, low: something vast in the storm ahead
      dur: 2.7,
      onStart: () => {
        g.arena.lightning(1.5);
        g.hud.announce('', 'Something vast moves above the storm...', 2.6);
      },
      cam: (k) => {
        pos.copy(p0).addScaledVector(f, -4.6 + k * 0.8).addScaledVector(s, 1.3).setY(1.25 + k * 0.2);
        center(d, c);
        look.copy(p0).setY(6).lerp(c, 0.75);
        return { pos: ground(g, pos), look, fov: 46 - k * 4 };
      },
    },
    { // 2. Lying under it as it thunders overhead
      dur: 1.8,
      onStart: () => { g.shake(0.5); g.audio.wingFlap(1); },
      cam: (k) => {
        pos.copy(p0).addScaledVector(f, 1.2).addScaledVector(s, 2.6).setY(0.8);
        center(d, look);
        return { pos: ground(g, pos), look, fov: 72, roll: 0.12 - k * 0.24 };
      },
    },
    { // 3. Telephoto: it banks around in the burning sky
      dur: 2.1,
      cam: (k) => {
        pos.copy(p0).addScaledVector(f, -3.5).addScaledVector(s, 5).setY(2.2 + k);
        center(d, look);
        return { pos: ground(g, pos), look, fov: 38 };
      },
    },
    { // 4. Slow motion: it drops onto the ground in front of him
      dur: 2.8,
      ts: (k) => (k < 0.75 ? 0.35 : 0.35 + (k - 0.75) * 2.4),
      onStart: () => { g.audio.slowIn(); },
      cam: (k) => {
        pos.copy(p0).addScaledVector(f, -5.2 + k * 1.2).addScaledVector(s, -2.4).setY(0.9);
        center(d, c);
        look.copy(L).setY(4.5).lerp(c, 0.6 * (1 - k));
        return { pos: ground(g, pos), look, fov: 48 - k * 6 };
      },
    },
    { // 5. Close and low on the roaring head, title card
      dur: 3.1,
      onStart: () => {
        g.hud.announce('VHORGRATH', 'THE CINDER WYRM', 3.6, true);
      },
      cam: (k) => {
        const { f: df, s: ds } = frame(d);
        pos.copy(d.pos).addScaledVector(df, 13 - k * 2.5).addScaledVector(ds, 4.5).setY(3.0 + k * 0.6);
        look.copy(d.head).setY(d.head.y - 0.4);
        return { pos: ground(g, pos), look, fov: 42 - k * 7 };
      },
    },
  ];
}

// ---------------------------------------------------------------------------------------------
export function dragonPhase2(g, d) {
  d.mode = 'cine';
  d.invulnerable = true;
  d.act = { name: 'phaseRoar', t: 0, fn: d.act_phaseRoar, flames: false };
  const pos = P(), look = P();
  let base = null;
  return [
    { // under its chin as it roars
      dur: 1.9,
      ts: 0.5,
      onStart: () => {
        g.audio.slowIn();
        g.hud.announce('', 'VHORGRATH TAKES TO THE BURNING SKY', 3.2, true);
      },
      cam: (k) => {
        const { f, s } = frame(d);
        pos.copy(d.pos).addScaledVector(f, 9.5 - k * 1.5).addScaledVector(s, -4).setY(1.3);
        look.copy(d.head);
        return { pos: ground(g, pos), look, fov: 52 - k * 4, roll: -0.05 };
      },
    },
    { // wide: the take-off
      dur: 2.6,
      onStart: () => {
        d.act = null;
        d.startAct('takeoff');
        const { f, s } = frame(d);
        base = { f, s, p: d.pos.clone() };
      },
      cam: (k) => {
        pos.copy(base.p).addScaledVector(base.f, 25).addScaledVector(base.s, 13).setY(2.5 + k * 3);
        center(d, look);
        return { pos: ground(g, pos), look, fov: 54 };
      },
    },
  ];
}

// ---------------------------------------------------------------------------------------------
export function dragonPhase3(g, d) {
  d.mode = 'cine';
  d.invulnerable = true;
  d.flapHz = 0;
  d.act = { name: 'phaseRoar', t: 0, fn: d.act_phaseRoar, flames: true };
  const pos = P(), look = P();
  return [
    { // the head, close: fire into the sky, the veins ignite
      dur: 2.4,
      ts: 0.4,
      onStart: () => {
        d.veinTarget = 1;
        g.audio.slowIn();
        g.arena.lightning(1.5);
        g.hud.announce('', 'ITS BLOOD TURNS TO MAGMA', 3.2, true);
      },
      cam: (k) => {
        const { f, s } = frame(d);
        pos.copy(d.head).addScaledVector(f, 6.5 - k * 1.2).addScaledVector(s, 3.2).setY(d.head.y - 1.8);
        look.copy(d.head);
        return { pos: ground(g, pos), look, fov: 46 - k * 5 };
      },
    },
    { // orbiting wide as the storm answers
      dur: 1.9,
      onStart: () => { g.arena.lightning(1.2); g.flash(0.25); },
      cam: (k) => {
        const a = d.yaw + 0.9 + k * 0.5;
        pos.set(d.pos.x + Math.sin(a) * 24, 6 - k * 2, d.pos.z + Math.cos(a) * 24);
        center(d, look);
        return { pos: ground(g, pos), look, fov: 50 };
      },
    },
  ];
}

// ---------------------------------------------------------------------------------------------
/** CLEAVE on the downed wyrm: a leaping slow-motion strike to the skull. */
export function dragonExecute(g, d) {
  const pl = g.player;
  const hg = d.headGround();
  // the warrior stands in front of the lowered head, facing it (the body is behind the head)
  const fwd = new THREE.Vector3(Math.sin(d.yaw), 0, Math.cos(d.yaw));
  const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
  if ((pl.pos.x - hg.x) * side.x + (pl.pos.z - hg.z) * side.z < 0) side.negate();   // film from his side
  const start = hg.clone().addScaledVector(fwd, 3.4);
  const pos = P(), look = P(), c = P();
  const aim = () => { pl.yaw = Math.atan2(hg.x - pl.pos.x, hg.z - pl.pos.z); };
  const base = Math.atan2(fwd.x, fwd.z);
  return [
    { // 1. low side angle as he launches himself
      dur: 0.45,
      onStart: () => {
        pl.pos.copy(start);
        pl.knock.set(0, 0, 0);
        pl._startHeavy(null);
        aim();
        g.audio.slowIn();
        g.hud.comboName('EXECUTION', true);
      },
      onUpdate: aim,
      cam: (k) => {
        pos.copy(start).addScaledVector(side, 5.2).addScaledVector(fwd, 1.6 - k * 0.6).setY(1.1);
        look.copy(pl.pos).setY(1.7).lerp(c.copy(hg).setY(1.5), 0.4);
        return { pos: ground(g, pos), look, fov: 50 };
      },
    },
    { // 2. orbiting in front of him at the top of the leap, the skull behind him, almost frozen
      dur: 1.5,
      ts: 0.13,
      onUpdate: aim,
      cam: (k) => {
        const a = base + 1.05 - ease(k) * 0.7;
        pos.set(pl.pos.x + Math.sin(a) * 6.8, 1.5 + k * 0.6, pl.pos.z + Math.cos(a) * 6.8);
        look.copy(pl.pos).setY(2.0).lerp(c.copy(d.head), 0.3);
        return { pos: ground(g, pos), look, fov: 46 - k * 4 };
      },
    },
    { // 3. the blow lands: the skull from the side
      dur: 1.35,
      ts: (k) => 0.08 + k * 0.35,
      onStart: () => { d.executeHit(); g.blur(0.16, 0.3); },
      cam: (k) => {
        pos.copy(hg).addScaledVector(side, 6.5 + k * 1.5).addScaledVector(fwd, 2.5).setY(Math.max(1.4, d.head.y + 0.8 - k * 0.4));
        look.copy(d.head).lerp(c.copy(pl.pos).setY(1.4), 0.35);
        return { pos: ground(g, pos), look, fov: 44 + k * 4, roll: 0.1 * (1 - k) };
      },
    },
    { // 4. pull out as it shudders
      dur: 1.0,
      ts: 0.8,
      cam: (k) => {
        const a = base + 0.7;
        pos.set(hg.x + Math.sin(a) * (10 + k * 4), 3 + k * 2, hg.z + Math.cos(a) * (10 + k * 4));
        center(d, look).lerp(c.copy(pl.pos).setY(1.5), 0.4);
        return { pos: ground(g, pos), look, fov: 50 };
      },
    },
  ];
}

/** The dive-bomb: low by the warrior, looking up at the wyrm falling out of the sky. */
export function dragonDive(g, d, mark) {
  const pl = g.player;
  const pos = P(), look = P();
  return [{
    dur: 1.25,
    ts: (k) => (k < 0.8 ? 0.22 : 0.22 + (k - 0.8) * 3.9),
    cam: (k) => {
      // low, off to the side of the impact point: the ground, the warrior and the falling wyrm in one frame
      let a = Math.atan2(pl.pos.x - mark.x, pl.pos.z - mark.z);
      if (Math.hypot(pl.pos.x - mark.x, pl.pos.z - mark.z) < 1) a = d.yaw;
      const r = 15, side = 0.75;
      pos.set(mark.x + Math.sin(a + side) * r, 1.6, mark.z + Math.cos(a + side) * r);
      center(d, look).lerp(new THREE.Vector3(mark.x, 2, mark.z), 0.45);
      return { pos: ground(g, pos), look, fov: 62 + k * 6 };
    },
  }];
}

// ---------------------------------------------------------------------------------------------
export function dragonDeath(g, d) {
  d.cinematicDeath = true;
  const pos = P(), look = P();
  let base = null;
  return [
    { // the last roar, in slow motion
      dur: 2.4,
      ts: 0.3,
      onStart: () => { g.audio.slowIn(); g.arena.lightning(1.5); },
      cam: (k) => {
        const { f, s } = frame(d);
        pos.copy(d.pos).addScaledVector(f, 8 - k).addScaledVector(s, 3.5).setY(Math.max(1.2, d.head.y - 3));
        look.copy(d.head);
        return { pos: ground(g, pos), look, fov: 44 - k * 4 };
      },
    },
    { // wide and low: the collapse
      dur: 3.8,
      onStart: () => { const { f, s } = frame(d); base = { f, s, p: d.pos.clone() }; },
      cam: (k) => {
        pos.copy(base.p).addScaledVector(base.s, 21).addScaledVector(base.f, 7).setY(3.5 - k);
        look.copy(base.p).setY(3.5 - k * 1.5);
        return { pos: ground(g, pos), look, fov: 50 };
      },
    },
    { // slow orbit away from the smoking corpse
      dur: 4.2,
      ts: (k) => 0.6 + k * 0.4,
      onStart: () => {
        g.hud.announce('THE CINDER WYRM IS SLAIN', 'Its fire goes out. Yours does not.', 4.5);
      },
      cam: (k) => {
        const a = d.yaw + 1.3 + ease(k) * 0.9;
        const r = 17 + k * 9;
        pos.set(d.pos.x + Math.sin(a) * r, 4.5 + k * 5, d.pos.z + Math.cos(a) * r);
        look.set(d.pos.x, 2.2, d.pos.z).lerp(g.player.pos.clone().setY(1.5), 0.25 * k);
        return { pos: ground(g, pos), look, fov: 50 };
      },
    },
  ];
}

export { easeIn, easeOut, lerp };
