import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// The Proxy card, the --proxy-server flag and the saved-proxy settings are gone:
// Feather connects directly, so nothing may reintroduce them.
const cpp = read('src/Sportly/SportlyWorkspace.cpp');
const ui = read('src/Sportly/SportlyUi.h');
for (const [name, src] of [['SportlyWorkspace.cpp', cpp], ['SportlyUi.h', ui]]) {
  for (const token of ['proxyUrl', 'FEATHER_PROXY', 'sportly_mv_proxy', '--proxy-server', 'proxyCard', 'proxySave', 'NormalizeProxy']) {
    assert.ok(!src.includes(token), `${name} still references ${token}`);
  }
}

// Betano locale list shown in the Accounts URL field.
for (const domain of ['betano.ng', 'betano.com.gh', 'betano.ca', 'betano.pt', 'betano.de', 'betano.co', 'betano.pe', 'betano.cz', 'betano.dk', 'betano.bg', 'betano.bet.ar', 'betano.bet.br', 'betano.com.mx', 'ro.betano.com', 'ec.betano.com', 'betanosports.com', 'betanosports.be']) {
  assert.ok(ui.includes(`https://www.${domain}/`) || ui.includes(`https://${domain}/`), `UI missing ${domain}`);
}
// betano.mx does not resolve (NXDOMAIN); the Mexican site is betano.com.mx.
assert.ok(!ui.includes('https://www.betano.mx/'), 'UI still lists the dead betano.mx domain');

for (const pkg of ['sportybet-fast-bet', 'football-goal-alert']) {
  const manifest = JSON.parse(read(`extensions/sportly/${pkg}/manifest.json`));
  const matches = JSON.stringify(manifest);
  for (const domain of ['betano.ng', 'betano.ca', 'betano.pt', 'betanosports.be', 'betano.com', 'betano.com.mx']) {
    assert.ok(matches.includes(`https://*.${domain}/*`), `${pkg} manifest missing ${domain}`);
  }
  assert.ok(!matches.includes('https://*.betano.mx/*'), `${pkg} manifest still lists dead betano.mx`);
  const bg = read(`extensions/sportly/${pkg}/background.js`);
  assert.match(bg, /https:\/\/\*\.betanosports\.be\/\*/);
  assert.match(bg, /https:\/\/www\.betano\.com\.mx/);
  // betano.co.uk is a BVGroup white-label: the Kaizen watcher cannot read it,
  // so it must not be injected there and show a badge with no scores.
  assert.ok(!matches.includes('betano.co.uk'), `${pkg} manifest still injects into betano.co.uk`);
  assert.ok(!bg.includes('betano.co.uk'), `${pkg} background still targets betano.co.uk`);
}

console.log('Betano location mapping passed; proxy support is absent.');
