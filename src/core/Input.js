/**
 * Keyboard + mouse + gamepad, normalised into one action set.
 * Read `input.move` / `input.look` as analog, and use `pressed()` for edges.
 */
import * as THREE from 'three';

const KEY_ACTIONS = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'jump',
  ShiftLeft: 'charge',
  ShiftRight: 'charge',
  KeyE: 'flame',
  KeyF: 'flame',
  KeyQ: 'flame',
  KeyR: 'restart',
  Escape: 'pause',
  KeyP: 'pause',
  KeyC: 'camReset',
  Tab: 'map',
};

export class Input {
  constructor(domElement) {
    this.dom = domElement;
    this.move = new THREE.Vector2(); // x = strafe, y = forward
    this.look = new THREE.Vector2(); // accumulated look delta, consumed each frame
    this.held = new Set();
    this._pressed = new Set();
    this._released = new Set();
    this.pointerLocked = false;
    this.gamepadIndex = null;
    this.usingGamepad = false;
    this.lookSensitivity = 0.0022;
    this.gamepadLookSpeed = 2.6;
    this.invertY = false;
    this.enabled = true;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onMouseMove = this._onMouseMove.bind(this);
    this._onMouseDown = this._onMouseDown.bind(this);
    this._onMouseUp = this._onMouseUp.bind(this);
    this._onPointerLockChange = this._onPointerLockChange.bind(this);
    this._onBlur = this._onBlur.bind(this);
    this._onWheel = this._onWheel.bind(this);

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('wheel', this._onWheel, { passive: true });
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('pointerlockchange', this._onPointerLockChange);

    window.addEventListener('gamepadconnected', (e) => {
      this.gamepadIndex = e.gamepad.index;
    });
    window.addEventListener('gamepaddisconnected', () => {
      this.gamepadIndex = null;
      this.usingGamepad = false;
    });

    this.zoomDelta = 0;
  }

  requestPointerLock() {
    if (!this.pointerLocked && this.dom.requestPointerLock) {
      const r = this.dom.requestPointerLock();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    }
  }

  exitPointerLock() {
    if (this.pointerLocked && document.exitPointerLock) document.exitPointerLock();
  }

  _onPointerLockChange() {
    this.pointerLocked = document.pointerLockElement === this.dom;
    if (this.onPointerLockChange) this.onPointerLockChange(this.pointerLocked);
  }

  _onKeyDown(e) {
    const action = KEY_ACTIONS[e.code];
    // Only swallow keys we actually bind, so devtools shortcuts still work.
    if (action) e.preventDefault();
    if (e.repeat) return;
    this.usingGamepad = false;
    if (action && !this.held.has(action)) {
      this.held.add(action);
      this._pressed.add(action);
    }
    this._pressed.add('code:' + e.code);
  }

  _onKeyUp(e) {
    const action = KEY_ACTIONS[e.code];
    if (action) {
      this.held.delete(action);
      this._released.add(action);
    }
  }

  _onMouseDown(e) {
    if (!this.enabled) return;
    this.usingGamepad = false;
    const action = e.button === 0 ? 'flame' : e.button === 2 ? 'charge' : null;
    if (action && !this.held.has(action)) {
      this.held.add(action);
      this._pressed.add(action);
    }
  }

  _onMouseUp(e) {
    const action = e.button === 0 ? 'flame' : e.button === 2 ? 'charge' : null;
    if (action) {
      this.held.delete(action);
      this._released.add(action);
    }
  }

  _onMouseMove(e) {
    if (!this.pointerLocked || !this.enabled) return;
    this.usingGamepad = false;
    this.look.x += e.movementX * this.lookSensitivity;
    this.look.y += e.movementY * this.lookSensitivity * (this.invertY ? -1 : 1);
  }

  _onWheel(e) {
    this.zoomDelta += Math.sign(e.deltaY) * 0.6;
  }

  _onBlur() {
    this.held.clear();
    this.move.set(0, 0);
  }

  /** True on the frame the action went down. */
  pressed(action) {
    return this._pressed.has(action);
  }

  released(action) {
    return this._released.has(action);
  }

  down(action) {
    return this.held.has(action);
  }

  _pollGamepad(dt) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = this.gamepadIndex != null ? pads[this.gamepadIndex] : null;
    if (!pad) return;

    const dz = (v) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
    const lx = dz(pad.axes[0] || 0);
    const ly = dz(pad.axes[1] || 0);
    const rx = dz(pad.axes[2] || 0);
    const ry = dz(pad.axes[3] || 0);

    if (lx || ly || rx || ry) this.usingGamepad = true;

    if (this.usingGamepad) {
      this.move.x += lx;
      this.move.y += -ly;
      this.look.x += rx * this.gamepadLookSpeed * dt;
      this.look.y += ry * this.gamepadLookSpeed * dt * (this.invertY ? -1 : 1);
    }

    const btn = (i) => pad.buttons[i] && pad.buttons[i].pressed;
    const map = { 0: 'jump', 2: 'flame', 1: 'charge', 3: 'flame', 9: 'pause', 8: 'map' };
    for (const idx of Object.keys(map)) {
      const action = map[idx];
      const isDown = btn(Number(idx));
      if (isDown) {
        this.usingGamepad = true;
        if (!this.held.has(action)) {
          this.held.add(action);
          this._pressed.add(action);
        }
      } else if (this._padHeld && this._padHeld.has(action)) {
        this.held.delete(action);
        this._released.add(action);
      }
    }
    this._padHeld = new Set(
      Object.entries(map)
        .filter(([i]) => btn(Number(i)))
        .map(([, a]) => a)
    );
  }

  /** Call once at the top of each frame. */
  update(dt) {
    this.move.set(0, 0);
    if (this.enabled) {
      if (this.held.has('left')) this.move.x -= 1;
      if (this.held.has('right')) this.move.x += 1;
      if (this.held.has('up')) this.move.y += 1;
      if (this.held.has('down')) this.move.y -= 1;
      this._pollGamepad(dt);
    }
    if (this.move.lengthSq() > 1) this.move.normalize();
  }

  /** Call at the very end of each frame — clears edges and consumed look delta. */
  endFrame() {
    this._pressed.clear();
    this._released.clear();
    this.look.set(0, 0);
    this.zoomDelta = 0;
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('pointerlockchange', this._onPointerLockChange);
  }
}
