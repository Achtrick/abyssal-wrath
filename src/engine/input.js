/**
 * Unified input: virtual joystick + action buttons (pointer events, multi-touch safe),
 * right-side drag to orbit the camera, and keyboard/mouse fallback for desktop testing.
 */
export class Input {
  constructor() {
    this.stick = { x: 0, y: 0 };
    this.camDelta = 0;
    this.pressed = new Set();
    this.keys = new Set();
    this.enabled = false;
    this.onPause = null;

    this._stickId = null;
    this._stickOrigin = { x: 0, y: 0 };
    this._camId = null;
    this._camLastX = 0;

    this._bindStick();
    this._bindButtons();
    this._bindCamera();
    this._bindKeyboard();
  }

  _bindStick() {
    const zone = document.getElementById('stick-zone');
    const base = document.getElementById('stick-base');
    const knob = document.getElementById('stick-knob');
    const R = 55;
    const reset = () => {
      this._stickId = null;
      this.stick.x = this.stick.y = 0;
      knob.style.transform = '';
      base.classList.remove('active');
      base.style.left = ''; base.style.top = ''; base.style.bottom = '';
    };
    zone.addEventListener('pointerdown', (e) => {
      if (this._stickId !== null) return;
      e.preventDefault();
      this._stickId = e.pointerId;
      zone.setPointerCapture?.(e.pointerId);
      this._stickOrigin.x = e.clientX;
      this._stickOrigin.y = e.clientY;
      base.style.left = e.clientX + 'px';
      base.style.top = e.clientY + 'px';
      base.style.bottom = 'auto';
      base.classList.add('active');
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this._stickId) return;
      let dx = e.clientX - this._stickOrigin.x;
      let dy = e.clientY - this._stickOrigin.y;
      const len = Math.hypot(dx, dy);
      if (len > R) { dx = (dx / len) * R; dy = (dy / len) * R; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.stick.x = dx / R;
      this.stick.y = dy / R;
    });
    const end = (e) => { if (e.pointerId === this._stickId) reset(); };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
    zone.addEventListener('lostpointercapture', end);
  }

  _bindButtons() {
    const map = { 'btn-attack': 'attack', 'btn-heavy': 'heavy', 'btn-dodge': 'dodge', 'btn-rage': 'rage' };
    for (const [id, action] of Object.entries(map)) {
      const el = document.getElementById(id);
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.press(action);
        el.classList.add('pressed');
        navigator.vibrate?.(8);
      });
      const up = () => el.classList.remove('pressed');
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
    }
    document.getElementById('pause-btn').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onPause?.();
    });
  }

  _bindCamera() {
    const target = document.getElementById('game');
    target.addEventListener('pointerdown', (e) => {
      if (this._camId !== null) return;
      this._camId = e.pointerId;
      this._camLastX = e.clientX;
      target.setPointerCapture?.(e.pointerId);
    });
    target.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this._camId) return;
      this.camDelta += (e.clientX - this._camLastX) * 0.006;
      this._camLastX = e.clientX;
    });
    const end = (e) => { if (e.pointerId === this._camId) this._camId = null; };
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
    target.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _bindKeyboard() {
    const actions = { KeyJ: 'attack', KeyK: 'heavy', Space: 'dodge', ShiftLeft: 'dodge', KeyL: 'rage', KeyF: 'rage' };
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (actions[e.code]) { this.press(actions[e.code]); e.preventDefault(); }
      if (e.code === 'Escape' || e.code === 'KeyP') this.onPause?.();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  press(action) { if (this.enabled) this.pressed.add(action); }

  consume(action) {
    if (this.pressed.has(action)) { this.pressed.delete(action); return true; }
    return false;
  }

  /** Movement in screen space: x right, y down (like the stick). Magnitude 0..1. */
  getMove() {
    let x = this.stick.x, y = this.stick.y;
    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) y -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    return { x, y, len: Math.min(1, len) };
  }

  getCamDelta(dt) {
    let d = this.camDelta;
    this.camDelta = 0;
    if (this.keys.has('KeyQ')) d -= 2.2 * dt;
    if (this.keys.has('KeyE')) d += 2.2 * dt;
    return d;
  }

  endFrame() {
    this.pressed.clear();
  }

  clear() {
    this.pressed.clear();
    this.stick.x = this.stick.y = 0;
  }
}
