/**
 * The HUD and menu layer.
 *
 * DOM rather than canvas: text stays crisp at any resolution, layout is free,
 * and none of it competes with the renderer for GPU time. The stylesheet
 * (hud.css) owns all sizing off a single `--u` unit so the whole interface
 * scales from 720p to 4K without any JS measuring anything.
 *
 * Nothing here polls game state. Counters, damage flashes and toasts are driven
 * off the event bus, so the HUD reacts on the same frame as the thing it is
 * reporting, and adding a new event never means touching the update loop.
 */
import * as THREE from 'three';
import './hud.css';
import { DEFS, ICONS } from './icons.js';

const _v = new THREE.Vector3();

const CONTROLS = [
  { keys: ['W', 'A', 'S', 'D'], label: 'Move', star: false },
  { keys: ['Space'], label: 'Jump', star: false },
  { keys: ['Space', 'Space'], label: 'Glide — press again in mid-air', star: true },
  { keys: ['Shift'], label: 'Charge', star: false },
  { keys: ['E'], label: 'Flame breath', star: false },
  { keys: ['Mouse'], label: 'Look around', star: false },
  { keys: ['C'], label: 'Recentre camera', star: false },
  { keys: ['R'], label: 'Generate a brand new realm', star: false },
  { keys: ['Esc'], label: 'Pause', star: false },
];

const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};

export class Hud {
  constructor(ctx) {
    this.ctx = ctx;
    this.root = null;
    this._toasts = [];
    this._marks = [];
    this._gems = 0;
    this._gemsShown = 0;
    this._objective = '';
    this._screen = 'none';
    this._unsub = [];
  }

  build() {
    const root = el('div');
    root.id = 'hud';
    root.innerHTML = `
      <div class="dr-defs">${DEFS}</div>

      <div class="dr-live">
        <div class="dr-corner dr-corner--left">
          <div class="dr-vitals">
            <div class="dr-pips" data-pips></div>
            <div class="dr-lives">${ICONS.dragonHead()}<span class="dr-lives-n" data-lives>3</span></div>
          </div>
        </div>

        <div class="dr-corner dr-corner--right">
          <div class="dr-count" data-count="gems">
            <div class="dr-socket">${ICONS.gem()}</div>
            <div class="dr-readout"><span class="dr-num" data-gems>0</span></div>
          </div>
          <div class="dr-count" data-count="eggs">
            <div class="dr-socket">${ICONS.egg()}</div>
            <div class="dr-readout"><span class="dr-num" data-eggs>0</span><span class="dr-den" data-eggtotal>/0</span></div>
          </div>
        </div>

        <div class="dr-objective" data-objective><span class="dr-obj-text"></span></div>
        <div class="dr-toasts" data-toasts></div>
        <div class="dr-floats" data-floats></div>
        <div class="dr-compass" data-compass></div>
      </div>

      <div class="dr-flash" data-flash></div>
      <div class="dr-screens" data-screens>
        <div class="dr-backdrop"></div>
        <div class="dr-rays"></div>
        <div class="dr-panel" data-panel>
          <i class="dr-rivet"></i><i class="dr-rivet"></i><i class="dr-rivet"></i><i class="dr-rivet"></i>
          <div class="dr-eyebrow" data-eyebrow></div>
          <h1 class="dr-h1" data-title></h1>
          <p class="dr-sub" data-sub></p>
          <div class="dr-bar-row" data-barrow>
            <div class="dr-bar"><i class="dr-bar-fill" data-bar></i></div>
            <span class="dr-bar-pct" data-pct>0%</span>
          </div>
          <div class="dr-stats" data-stats></div>
          <div class="dr-legend" data-legend></div>
          <div class="dr-actions" data-actions></div>
          <div class="dr-hint" data-hint></div>
          <div class="dr-title-foot" data-foot></div>
        </div>
      </div>`;
    document.body.appendChild(root);
    this.root = root;
    this.q = (s) => root.querySelector(s);

    this._pipsEl = this.q('[data-pips]');
    this._screensEl = this.q('[data-screens]');
    this._compassEl = this.q('[data-compass]');
    this._toastsEl = this.q('[data-toasts]');
    this._floatsEl = this.q('[data-floats]');

    this.setHealth(this.ctx.player?.maxHealth ?? 4, this.ctx.player?.maxHealth ?? 4);
    this._wire();
    return root;
  }

  _on(name, fn) {
    this._unsub.push(this.ctx.events.on(name, fn));
  }

  _wire() {
    const ctx = this.ctx;

    this._on('gem:collect', (e) => {
      this._bump('[data-count="gems"]');
      this._float(`+${e.value}`, 'gem');
    });

    this._on('egg:collect', () => {
      this._bump('[data-count="eggs"]');
      this.toast('Dragon egg recovered', 'egg');
    });

    this._on('egg:unlock', () => this.toast('The seal is broken', 'flame'));

    this._on('player:hurt', () => {
      this._flash(false);
      const pips = this._pipsEl.querySelectorAll('.dr-pip');
      const hp = Math.max(0, ctx.player.health);
      const lost = pips[hp];
      if (lost) {
        lost.classList.add('is-lost');
        setTimeout(() => lost.classList.remove('is-lost'), 600);
      }
      this.setHealth(hp, ctx.player.maxHealth);
    });

    this._on('player:respawn', () => {
      this.setHealth(ctx.player.health, ctx.player.maxHealth);
      this.setLives(ctx.player.lives);
    });

    this._on('player:enterIsland', ({ biome }) => this.toast(biome.name, 'crest'));
    this._on('portal:ready', () => this.toast('The portal is open', 'portal'));
  }

  // ------------------------------------------------------------- counters --

  setGems(n) {
    this._gems = n;
  }

  setEggs(n, total) {
    this.q('[data-eggs]').textContent = n;
    this.q('[data-eggtotal]').textContent = '/' + total;
  }

  setHealth(n, max = 4) {
    const have = this._pipsEl.children.length;
    if (have !== max) {
      this._pipsEl.innerHTML = '';
      for (let i = 0; i < max; i++) {
        const pip = el('span', 'dr-pip', ICONS.heart());
        this._pipsEl.appendChild(pip);
      }
    }
    const pips = this._pipsEl.children;
    for (let i = 0; i < pips.length; i++) {
      pips[i].classList.toggle('is-empty', i >= n);
    }
  }

  setLives(n) {
    const node = this.q('[data-lives]');
    if (!node) return;
    if (node.textContent !== String(n)) {
      node.textContent = n;
      const wrap = node.parentElement;
      wrap.classList.add('is-hit');
      setTimeout(() => wrap.classList.remove('is-hit'), 500);
    }
  }

  _bump(sel) {
    const n = this.q(sel);
    if (!n) return;
    n.classList.remove('is-bumped');
    void n.offsetWidth; // restart the animation
    n.classList.add('is-bumped');
  }

  _flash(heal) {
    const f = this.q('[data-flash]');
    f.classList.toggle('is-heal', !!heal);
    f.classList.remove('is-on');
    void f.offsetWidth;
    f.classList.add('is-on');
    setTimeout(() => f.classList.remove('is-on'), 420);
  }

  /** Small rising number at the centre-bottom, for pickups. */
  _float(text, icon) {
    const n = el('div', 'dr-float', `${icon && ICONS[icon] ? ICONS[icon]() : ''}<span>${text}</span>`);
    this._floatsEl.appendChild(n);
    setTimeout(() => n.remove(), 900);
  }

  // --------------------------------------------------------------- text ----

  setObjective(text) {
    if (text === this._objective) return;
    this._objective = text;
    const box = this.q('[data-objective]');
    const t = box.querySelector('.dr-obj-text');
    t.textContent = text || '';
    box.classList.toggle('is-hidden', !text);
    box.classList.remove('is-changed');
    void box.offsetWidth;
    box.classList.add('is-changed');
  }

  toast(text, icon = 'crest') {
    const n = el('div', 'dr-toast', `${ICONS[icon] ? ICONS[icon]() : ''}<span class="dr-toast-text">${text}</span>`);
    this._toastsEl.appendChild(n);
    this._toasts.push(n);
    // Keep at most three on screen; older ones leave early.
    while (this._toasts.length > 3) this._retire(this._toasts.shift());
    setTimeout(() => {
      const i = this._toasts.indexOf(n);
      if (i >= 0) this._toasts.splice(i, 1);
      this._retire(n);
    }, 2600);
  }

  _retire(n) {
    if (!n || !n.parentNode) return;
    n.classList.add('is-out');
    setTimeout(() => n.remove(), 400);
  }

  // ------------------------------------------------------------ screens ----

  setLoadingProgress(t, label) {
    const pct = Math.round(Math.max(0, Math.min(1, t)) * 100);
    const bar = this.q('[data-bar]');
    if (bar) bar.style.width = pct + '%';
    const p = this.q('[data-pct]');
    if (p) p.textContent = pct + '%';
    if (label) this.q('[data-sub]').textContent = label;
  }

  showScreen(name, data = {}) {
    this._screen = name;
    const s = this._screensEl;
    const on = name !== 'none';
    s.classList.toggle('is-on', on);
    s.classList.toggle('is-win', name === 'win');
    this.root.classList.toggle('is-screened', on);
    if (!on) return;

    const set = (sel, v) => {
      const n = this.q(sel);
      if (n) n.innerHTML = v ?? '';
    };
    const show = (sel, v) => {
      const n = this.q(sel);
      if (n) n.style.display = v ? '' : 'none';
    };

    const graph = this.ctx.graph;
    const stats = data.stats;

    set('[data-eyebrow]', data.eyebrow ?? (name === 'loading' ? 'Forging a realm' : ''));
    set('[data-title]', data.title ?? '');
    set('[data-sub]', data.sub ?? '');
    set('[data-hint]', data.hint ?? '');
    set('[data-foot]', graph ? `seed ${this.ctx.seed}` : '');

    show('[data-barrow]', name === 'loading');
    show('[data-legend]', name === 'title' || name === 'pause');
    show('[data-stats]', !!stats);

    if (name === 'title' || name === 'pause') {
      this.q('[data-legend]').innerHTML = CONTROLS.map(
        (c) =>
          `<div class="dr-legend-row${c.star ? ' is-star' : ''}">
             <span class="dr-legend-keys">${c.keys.map((k) => `<kbd class="dr-key">${k}</kbd>`).join('')}</span>
             <span class="dr-legend-label">${c.label}</span>
           </div>`
      ).join('');
    }

    if (stats) {
      const mm = Math.floor(stats.time / 60);
      const ss = String(Math.floor(stats.time % 60)).padStart(2, '0');
      this.q('[data-stats]').innerHTML = `
        <div class="dr-stat">${ICONS.egg()}<span class="dr-stat-v">${stats.eggs}</span><span class="dr-stat-k">eggs</span></div>
        <div class="dr-stat">${ICONS.gem()}<span class="dr-stat-v">${stats.gems}</span><span class="dr-stat-k">gems</span></div>
        <div class="dr-stat">${ICONS.clock()}<span class="dr-stat-v">${mm}:${ss}</span><span class="dr-stat-k">time</span></div>`;
    }

    const actions = this.q('[data-actions]');
    actions.innerHTML = '';
    const addBtn = (label, quiet, fn) => {
      const b = el('button', quiet ? 'dr-btn-quiet' : '', label);
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        fn();
      });
      actions.appendChild(b);
    };
    const game = this.ctx.game;
    if (name === 'pause') {
      addBtn('Resume', false, () => game.setPaused(false));
      addBtn('New realm', true, () => game.startRun());
    } else if (name === 'win' || name === 'lose') {
      addBtn('Fly a new realm', false, () => game.startRun());
    }
  }

  // ------------------------------------------------------------ compass ----

  /**
   * Edge markers for off-screen objectives. Projects each target into clip
   * space; on-screen targets get a soft ring, off-screen ones get an arrow
   * pinned inside the viewport border.
   */
  compass(targets) {
    const cam = this.ctx.engine.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Keep markers well clear of the screen edge, and out of the lane the
    // objective banner occupies along the top.
    const margin = Math.min(w, h) * 0.13;

    while (this._marks.length < targets.length) {
      const m = el('div', 'dr-mark', `<span class="dr-mark-ring"></span><span class="dr-mark-arrow"></span><span class="dr-mark-dist"></span>`);
      this._compassEl.appendChild(m);
      this._marks.push(m);
    }
    for (let i = targets.length; i < this._marks.length; i++) this._marks[i].style.display = 'none';

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const node = this._marks[i];
      node.style.display = '';

      _v.copy(t.position).project(cam);
      const behind = _v.z > 1;
      let x = (_v.x * 0.5 + 0.5) * w;
      let y = (-_v.y * 0.5 + 0.5) * h;
      if (behind) {
        x = w - x;
        y = h - y;
      }
      const offscreen =
        behind || x < margin || x > w - margin || y < margin || y > h - margin;

      if (offscreen) {
        // Clamp to the border and point the arrow outward from centre.
        const cx = w / 2;
        const cy = h / 2;
        const dx = x - cx;
        const dy = y - cy;
        const scale = Math.min(
          (w / 2 - margin) / Math.max(1e-3, Math.abs(dx)),
          (h / 2 - margin) / Math.max(1e-3, Math.abs(dy))
        );
        x = cx + dx * scale;
        y = cy + dy * scale;
        node.classList.add('is-edge');
        node.style.setProperty('--rot', Math.atan2(dy, dx) + 'rad');
      } else {
        node.classList.remove('is-edge');
      }

      const dist = Math.round(t.position.distanceTo(this.ctx.player.position));
      node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      node.style.setProperty('--tint', t.color || '#f2c14a');
      const d = node.querySelector('.dr-mark-dist');
      if (d) d.textContent = dist + 'm';
    }
  }

  update(dt, ctx) {
    // Roll the gem counter rather than snapping it — a number that counts up
    // reads as a reward; a number that jumps reads as a variable.
    const target = ctx.collectibles?.gemsCollected ?? this._gems;
    if (this._gemsShown !== target) {
      const delta = target - this._gemsShown;
      const step = Math.max(1, Math.ceil(Math.abs(delta) * dt * 8));
      this._gemsShown += Math.sign(delta) * Math.min(step, Math.abs(delta));
      this.q('[data-gems]').textContent = this._gemsShown;
    }

    if (this._screen !== 'none') return;

    // Point at every egg still out there, plus the portal once it opens.
    const targets = [];
    const c = ctx.collectibles;
    if (c) {
      for (const egg of c.eggs) {
        if (egg.taken) continue;
        targets.push({ position: egg.holder.position, color: egg.locked ? '#c76bff' : '#f2c14a' });
      }
    }
    if (ctx.mission?.portalOpen && ctx.mission.ring) {
      targets.push({ position: ctx.mission.ring.position, color: '#6be8ff' });
    }
    this.compass(targets);
  }

  dispose() {
    for (const off of this._unsub) off();
    this._unsub.length = 0;
    this.root?.remove();
    this.root = null;
    this._marks.length = 0;
    this._toasts.length = 0;
  }
}
