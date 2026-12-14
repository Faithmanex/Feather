import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const cpp = read('src/Sportly/SportlyWorkspace.cpp');
assert.match(cpp, /--proxy-server=/);
assert.match(cpp, /--proxy-bypass-list=127\.0\.0\.1;localhost;feather\.agent/);
assert.match(cpp, /sportly_mv_proxy/);
assert.match(cpp, /FEATHER_PROXY/);
assert.match(cpp, /bool NormalizeProxy/);
assert.match(cpp, /bool IsBetanoHost/);
assert.match(cpp, /"proxyUrl\\":\\"/);
assert.match(cpp, /k == "proxyUrl" \|\| k == "proxy"/);

const ui = read('src/Sportly/SportlyUi.h');
assert.match(ui, /id="proxyCard"/);
assert.match(ui, /id="proxyUrl"/);
assert.match(ui, /id="proxySave"/);
assert.match(ui, /key:"proxyUrl", value:\$\("proxyUrl"\)\.value\.trim\(\)/);
assert.match(ui, /id="betanoLocations"/);
for (const domain of ['betano.ng', 'betano.com.gh', 'betano.co.uk', 'betano.ca', 'betano.pt', 'betano.de', 'betano.co', 'betano.pe', 'betano.cz', 'betano.dk', 'betano.bg', 'betano.bet.ar', 'betano.bet.br', 'ro.betano.com', 'ec.betano.com', 'betanosports.com', 'betanosports.be']) {
  assert.ok(ui.includes(`https://www.${domain}/`) || ui.includes(`https://${domain}/`), `UI missing ${domain}`);
}

for (const pkg of ['sportybet-fast-bet', 'football-goal-alert']) {
  const manifest = JSON.parse(read(`extensions/sportly/${pkg}/manifest.json`));
  const matches = JSON.stringify(manifest);
  for (const domain of ['betano.ng', 'betano.ca', 'betano.pt', 'betanosports.be', 'betano.com']) {
    assert.ok(matches.includes(`https://*.${domain}/*`), `${pkg} manifest missing ${domain}`);
  }
  const bg = read(`extensions/sportly/${pkg}/background.js`);
  assert.match(bg, /https:\/\/\*\.betanosports\.be\/\*/);
}
console.log('Proxy config and Betano location mapping passed.');
