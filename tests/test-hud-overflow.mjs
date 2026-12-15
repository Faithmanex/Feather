import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// Both HUDs are anchored 96px above the viewport bottom, so their max-height
// must reserve that offset. With `100vh - 40px` a tall HUD reached 56px above
// the top edge (verified in Edge at 966x603: top = -58).
const huds = [
  { name: 'sportybet-fast-bet', css: 'extensions/sportly/sportybet-fast-bet/hud.css', sel: '#sbfb-hud' },
  { name: 'football-goal-alert', css: 'extensions/sportly/football-goal-alert/hud.css', sel: '#fpc-hud' },
];

for (const hud of huds) {
  const css = read(hud.css);
  assert.match(css, /bottom:\s*96px/, `${hud.name}: expected the 96px bottom anchor`);
  assert.match(css, /max-height:\s*calc\(100vh - 110px\)/, `${hud.name}: max-height must reserve the bottom anchor`);
  assert.ok(!/max-height:\s*calc\(100vh - 40px\)/.test(css), `${hud.name}: stale max-height overflows the top edge`);
  assert.match(css, new RegExp(`\\${hud.sel}\\.dragged\\s*\\{[^}]*max-height:\\s*calc\\(100vh - 20px\\)`), `${hud.name}: dragged HUD needs its own max-height`);
  assert.match(css, new RegExp(`\\${hud.sel}\\s*\\{[^}]*overflow:\\s*hidden`), `${hud.name}: HUD must clip its own content`);
}

// Restored or resized sizes must be clamped to the live viewport, and a phone
// layout must drop inline desktop sizes instead of keeping them.
const hudJs = read('extensions/sportly/sportybet-fast-bet/sb-hud.js');
const alertJs = read('extensions/sportly/football-goal-alert/content.js');

for (const [name, src] of [['sb-hud.js', hudJs], ['goal-alert content.js', alertJs]]) {
  assert.match(src, /Math\.max\(240, window\.innerWidth - 20\)/, `${name}: missing width clamp bound`);
  assert.match(src, /Math\.min\(maxW, w\)/, `${name}: restored width is not clamped`);
  assert.match(src, /Math\.min\(maxH, ht\)/, `${name}: restored height is not clamped`);
  assert.match(src, /h\.style\.removeProperty\("width"\)/, `${name}: mobile layout keeps inline width`);
  assert.match(src, /addEventListener\("resize", \(\) => clampHudToViewport\(h\)\)/, `${name}: no re-clamp on resize`);
}

console.log('HUD overflow guards passed.');
