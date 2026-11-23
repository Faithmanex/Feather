const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

for (const [packageName, fileName, savedKey, manualKey] of [
  ['sportybet-fast-bet', 'sb-config.js', 'sbfb_sync_role', 'sbfb_sync_role_manual'],
  ['football-goal-alert', 'content.js', 'fpc_sync_role', 'fpc_sync_role_manual']
]) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'extensions', 'sportly', packageName, fileName), 'utf8');
  const start = source.indexOf('syncRole: (() => {');
  const end = source.indexOf('syncMultiplier:', start);
  assert(start >= 0 && end > start, `${packageName}: role initializer missing`);
  const expression = source.slice(start + 'syncRole: '.length, end).trim().replace(/,$/, '');
  const role = (values) => vm.runInNewContext(expression, {
    window: { location: { search: '?sync_role=follower&inst=run2' } },
    URLSearchParams,
    sessionStorage: { getItem: key => values[key] || null }
  });
  assert.equal(role({ [savedKey]: 'master', [manualKey]: '1' }), 'master', `${packageName}: manual master persists over URL`);
  assert.equal(role({ [savedKey]: 'master' }), 'follower', `${packageName}: launcher role is used before manual override`);
}

console.log('PASS: manual Multi-Sync role survives page reload and URL role');
