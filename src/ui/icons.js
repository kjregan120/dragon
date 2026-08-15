/**
 * Inline SVG iconography for the HUD.
 *
 * Every gradient lives once in `DEFS`, mounted at the HUD root; the icons just
 * reference the ids. Nothing here touches the network — the whole set is a few
 * hundred bytes of path data.
 */

const S = (body, extra = '') =>
  `<svg viewBox="0 0 32 32" ${extra} xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

/** Shared gradients + filters. Mounted once. */
export const DEFS = `
<svg class="dr-defs" aria-hidden="true"><defs>
  <linearGradient id="drGold" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#fff7de"/>
    <stop offset="38%" stop-color="#ffdf8e"/>
    <stop offset="64%" stop-color="#eeb442"/>
    <stop offset="100%" stop-color="#a86c1c"/>
  </linearGradient>
  <linearGradient id="drGoldEdge" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#ffeec0"/>
    <stop offset="100%" stop-color="#7a4a13"/>
  </linearGradient>
  <linearGradient id="drGemA" x1="0.2" y1="0" x2="0.8" y2="1">
    <stop offset="0%" stop-color="#ffd0ff"/>
    <stop offset="45%" stop-color="#c76bff"/>
    <stop offset="100%" stop-color="#6320a8"/>
  </linearGradient>
  <linearGradient id="drGemB" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="#ffffff"/>
    <stop offset="100%" stop-color="#e39cff"/>
  </linearGradient>
  <linearGradient id="drEgg" x1="0.25" y1="0" x2="0.8" y2="1">
    <stop offset="0%" stop-color="#fffdf4"/>
    <stop offset="52%" stop-color="#ffe9bd"/>
    <stop offset="100%" stop-color="#d09b4e"/>
  </linearGradient>
  <linearGradient id="drRuby" x1="0.3" y1="0" x2="0.7" y2="1">
    <stop offset="0%" stop-color="#ff9db0"/>
    <stop offset="42%" stop-color="#f2364f"/>
    <stop offset="100%" stop-color="#8e0f26"/>
  </linearGradient>
  <linearGradient id="drPortal" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="#ffffff"/>
    <stop offset="45%" stop-color="#8ff3ff"/>
    <stop offset="100%" stop-color="#2f7bd6"/>
  </linearGradient>
  <radialGradient id="drCrestGlow" cx="0.5" cy="0.42" r="0.6">
    <stop offset="0%" stop-color="#fff4cf"/>
    <stop offset="60%" stop-color="#f7c košt"/>
  </radialGradient>
</defs></svg>`
  // guard against a stray typo ever shipping a broken stop colour
  .replace('#f7c košt', '#f7c451');

/** Spyro-ish elongated jewel with cut facets. */
export const gem = () =>
  S(`
    <path d="M16 1.6 29 13.2 16 30.4 3 13.2Z" fill="url(#drGemA)" stroke="#3d0f6b" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M16 1.6 3 13.2h26Z" fill="url(#drGemB)" opacity=".95"/>
    <path d="M16 1.6 10.4 13.2 16 30.4 21.6 13.2Z" fill="#ffffff" opacity=".22"/>
    <path d="M3 13.2h26" stroke="#ffffff" stroke-width="1" opacity=".5"/>
    <path d="M7.6 6.6 10.6 9.4" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" opacity=".85"/>
  `);

/** Dragon egg — ovoid with speckles and a warm rim. */
export const egg = () =>
  S(`
    <path d="M16 2.2c5.1 0 9.4 6.6 9.4 12.6A9.4 9.4 0 0 1 6.6 14.8C6.6 8.8 10.9 2.2 16 2.2Z"
          fill="url(#drEgg)" stroke="#8a5518" stroke-width="1.2"/>
    <ellipse cx="12.4" cy="9.6" rx="2.5" ry="3.4" fill="#ffffff" opacity=".62" transform="rotate(-18 12.4 9.6)"/>
    <circle cx="19.4" cy="12" r="1.5" fill="#c98a3c" opacity=".55"/>
    <circle cx="14.6" cy="18.2" r="1.9" fill="#c98a3c" opacity=".5"/>
    <circle cx="20.4" cy="19.6" r="1.2" fill="#c98a3c" opacity=".45"/>
    <circle cx="10.8" cy="15.4" r="1.1" fill="#c98a3c" opacity=".4"/>
  `);

/** Health pip: enamelled ruby heart in a gold bezel. */
export const heart = () =>
  S(`
    <g class="husk">
      <path d="M16 27.4 5.9 16.9a6.6 6.6 0 0 1 9.3-9.3l.8.8.8-.8a6.6 6.6 0 0 1 9.3 9.3Z"
            fill="rgba(255,255,255,.06)" stroke="rgba(255,226,156,.5)" stroke-width="1.6"/>
    </g>
    <g class="fill">
      <path d="M16 27.4 5.9 16.9a6.6 6.6 0 0 1 9.3-9.3l.8.8.8-.8a6.6 6.6 0 0 1 9.3 9.3Z"
            fill="url(#drRuby)" stroke="url(#drGoldEdge)" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M10.6 10.4a3.6 3.6 0 0 0-1.5 3.6c.2 1 .9 1.9 1.7 2.5" stroke="#fff" stroke-width="1.7"
            stroke-linecap="round" fill="none" opacity=".7"/>
    </g>
  `);

/** Lives: dragon head in profile. */
export const dragonHead = () =>
  S(`
    <path d="M4 18.6c0-5.4 4.2-9.8 9.6-10.2l4.6-4.8.5 5.2c3.9 1.1 6.8 4 7.5 7.6l3.4 2.2-3.5 1.3c-.4 1.3-1.1 2.5-2.1 3.4l1.3 3.4-4.3-1.7c-1.4.7-3 1.1-4.7 1.1h-3.4C7.7 26.1 4 22.7 4 18.6Z"
          fill="url(#drGold)" stroke="#6b3f10" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M18.2 3.6 22.9 1l-1.4 6.5" fill="url(#drGold)" stroke="#6b3f10" stroke-width="1.2" stroke-linejoin="round"/>
    <circle cx="13.6" cy="15" r="1.9" fill="#3a1c05"/>
    <circle cx="14.2" cy="14.4" r=".7" fill="#fff" opacity=".9"/>
    <path d="M6.2 20.4c2.4 1.6 5.4 2.3 8.4 2" stroke="#8a5518" stroke-width="1.2" fill="none" stroke-linecap="round" opacity=".8"/>
  `);

/** Portal marker — a ring with a spark. */
export const portal = () =>
  S(`
    <circle cx="16" cy="16" r="11" fill="none" stroke="url(#drPortal)" stroke-width="3.4"/>
    <circle cx="16" cy="16" r="6" fill="url(#drPortal)" opacity=".35"/>
    <path d="M16 5.5 18 13l7.5 3-7.5 3-2 7.5-2-7.5L6.5 16 14 13Z" fill="#ffffff" opacity=".9"/>
  `);

/** Flame — used for the flame-breath legend row and biome toasts. */
export const flame = () =>
  S(`
    <path d="M16 2.5c1.6 4.4-1.2 6.6-3.4 8.9-2.4 2.5-5.1 5.1-5.1 9.4A8.5 8.5 0 0 0 16 29.4a8.5 8.5 0 0 0 8.5-8.6c0-3.3-1.4-5.4-3-7.4-.6 1.5-1.8 2.4-3 2.6.9-4.6-1-9.6-2.5-13.5Z"
          fill="url(#drGold)" stroke="#7a4a13" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M16 17c1.2 2 1.8 3.2 1.8 4.5A2.4 2.4 0 0 1 16 24a2.4 2.4 0 0 1-1.8-2.5c0-1.3.6-2.5 1.8-4.5Z" fill="#fff6d8"/>
  `);

/** Clock face for the run timer stat. */
export const clock = () =>
  S(`
    <circle cx="16" cy="16.6" r="12" fill="rgba(10,6,28,.5)" stroke="url(#drGold)" stroke-width="2.4"/>
    <path d="M16 9.4v7.6l5.2 3" stroke="url(#drGold)" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <path d="M11.4 2.6 8 5.6M20.6 2.6 24 5.6" stroke="url(#drGold)" stroke-width="2.4" stroke-linecap="round"/>
  `);

/** Big framed crest used on the title / loading screens. */
export const crest = () => `
<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M60 4 116 60 60 116 4 60Z" fill="rgba(12,7,32,.55)" stroke="url(#drGold)" stroke-width="3.5" stroke-linejoin="round"/>
  <path d="M60 13 107 60 60 107 13 60Z" fill="none" stroke="url(#drGold)" stroke-width="1.4" opacity=".65"/>
  <g transform="translate(24 24) scale(2.25)">
    <path d="M4 18.6c0-5.4 4.2-9.8 9.6-10.2l4.6-4.8.5 5.2c3.9 1.1 6.8 4 7.5 7.6l3.4 2.2-3.5 1.3c-.4 1.3-1.1 2.5-2.1 3.4l1.3 3.4-4.3-1.7c-1.4.7-3 1.1-4.7 1.1h-3.4C7.7 26.1 4 22.7 4 18.6Z"
          fill="url(#drGold)" stroke="#6b3f10" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M18.2 3.6 22.9 1l-1.4 6.5" fill="url(#drGold)" stroke="#6b3f10" stroke-width="1" stroke-linejoin="round"/>
    <circle cx="13.6" cy="15" r="1.9" fill="#3a1c05"/>
    <circle cx="14.2" cy="14.4" r=".7" fill="#fff" opacity=".9"/>
  </g>
</svg>`;

export const ICONS = { gem, egg, heart, dragonHead, portal, flame, clock, crest };
