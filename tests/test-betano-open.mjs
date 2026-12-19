import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function loadBetanoWatchHelpers(pkg) {
  const src = read(`extensions/sportly/${pkg}/betano-watch.js`);
  const noop = () => {};
  const makeEl = () => ({
    style: { setProperty: noop, removeProperty: noop },
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    setAttribute: noop, getAttribute: () => '', appendChild: noop,
    addEventListener: noop, querySelector: () => makeEl(), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    textContent: '', innerHTML: '', isConnected: true, checked: false, value: '', disabled: false,
  });
  const doc = {
    body: makeEl(),
    documentElement: makeEl(),
    createElement: makeEl,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: noop,
    head: makeEl(),
  };
  const ctx = {
    module: { exports: {} },
    exports: {},
    console: { log: noop, warn: noop, error: noop, debug: noop },
    setTimeout: () => 0, clearTimeout: noop,
    setInterval: () => 0, clearInterval: noop,
    Date, Math, JSON, URL, Map, Set, RegExp, Number, String, Array, Object, Error,
    decodeURIComponent, encodeURIComponent,
    document: doc,
    location: { pathname: '/live/', search: '', hash: '', origin: 'https://www.betano.ng', href: 'https://www.betano.ng/live/' },
    history: { pushState: noop, replaceState: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    navigator: {},
    chrome: { runtime: { sendMessage: noop, lastError: null }, storage: { local: { get: noop, set: noop }, onChanged: { addListener: noop } } },
    MutationObserver: function () { this.observe = noop; this.disconnect = noop; },
    Event: function () {},
    addEventListener: noop, removeEventListener: noop,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.module.exports;
}

// 1) Pure matching helpers in both extensions
for (const pkg of ['sportybet-fast-bet', 'football-goal-alert']) {
  const h = loadBetanoWatchHelpers(pkg);

  assert.deepEqual({ ...h.parseFixturePair({ home: 'Arsenal', away: 'Chelsea' }) }, {
    home: 'Arsenal', away: 'Chelsea', match: 'Arsenal vs Chelsea',
  });
  assert.deepEqual({ ...h.parseFixturePair({ match: 'Man City – Liverpool' }) }, {
    home: 'Man City', away: 'Liverpool', match: 'Man City – Liverpool',
  });
  assert.equal(h.parseFixturePair({ match: 'OnlyOneTeam' }), null);

  // Exact & swapped match
  const target = { home: 'Arsenal', away: 'Chelsea', match: 'Arsenal vs Chelsea' };
  assert.equal(h.scoreBetanoCandidate(target, { home: 'Arsenal', away: 'Chelsea' }), 1);
  assert.equal(h.scoreBetanoCandidate(target, { home: 'Chelsea', away: 'Arsenal' }), 1);

  // Fuzzy suffix match
  assert.ok(h.scoreBetanoCandidate(target, { home: 'Arsenal FC', away: 'Chelsea FC' }) >= 0.9);

  // Strict rejection of single-team match
  assert.equal(h.scoreBetanoCandidate(target, { home: 'Arsenal', away: 'Tottenham' }), 0);
  assert.equal(h.scoreBetanoCandidate(target, { text: 'Arsenal vs Tottenham' }), 0);

  // Best fixture selection
  const best = h.findBestFixtureMatch(target, [
    { id: '1', home: 'Arsenal', away: 'Tottenham' },
    { id: '2', home: 'Chelsea FC', away: 'Arsenal FC' },
  ]);
  assert.ok(best && best.candidate.id === '2');

  // Hash parsing
  const encoded = encodeURIComponent(JSON.stringify({ home: 'Arsenal', away: 'Chelsea', ts: Date.now() }));
  const parsed = h.extractFindTargetFromHash(`#sportly_find=${encoded}`);
  assert.equal(parsed.home, 'Arsenal');
  assert.equal(parsed.away, 'Chelsea');

  const expired = encodeURIComponent(JSON.stringify({ home: 'Arsenal', away: 'Chelsea', ts: Date.now() - 60000 }));
  assert.equal(h.extractFindTargetFromHash(`#sportly_find=${expired}`), null);
  assert.equal(h.extractFindTargetFromHash('#other=1'), null);
}

// 2) native-relay.js openBetano & sportly-native-find-match e.source validation
for (const pkg of ['sportybet-fast-bet', 'football-goal-alert']) {
  const src = read(`extensions/sportly/${pkg}/native-relay.js`);
  const posted = [];
  const runtimeSent = [];
  const listeners = [];
  const window = {
    addEventListener: (_t, fn) => listeners.push(fn),
    postMessage: (data) => {
      posted.push(data);
      listeners.forEach((fn) => fn({ source: window, data }));
    },
  };
  const chrome = {
    runtime: {
      sendMessage: (m, cb) => { runtimeSent.push(m); if (cb) cb({ ok: true }); },
      onMessage: { addListener() {} },
    },
  };
  const ctx = { window, chrome, location: { origin: 'https://www.sportybet.com' }, Set, Object, console };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);

  // Before native ready -> falls back to chrome.runtime.sendMessage
  window.SportlyNativeRelay.openBetano({ home: 'Arsenal', away: 'Chelsea', match: 'Arsenal vs Chelsea' });
  assert.equal(runtimeSent.length, 1);
  assert.equal(runtimeSent[0].type, 'OPEN_BETANO_MATCH');

  // After native ready -> posts sportly-native-open-betano
  window.postMessage({ source: 'sportly-native-ready' });
  assert.equal(window.SportlyNativeRelay.isNative(), true);
  window.SportlyNativeRelay.openBetano({ home: 'Arsenal', away: 'Chelsea', match: 'Arsenal vs Chelsea' });
  assert.ok(posted.some((m) => m.source === 'sportly-native-open-betano' && m.payload.home === 'Arsenal'));

  // FIND_BETANO_MATCH rejects cross-window messages
  const received = [];
  window.SportlyNativeRelay.addListener((m) => received.push(m));
  listeners.forEach((fn) => fn({ source: {}, data: { source: 'sportly-native-find-match', payload: { home: 'Evil' } } }));
  assert.equal(received.length, 0);
  window.postMessage({ source: 'sportly-native-find-match', payload: { home: 'Arsenal', away: 'Chelsea' } });
  assert.equal(received.length, 1);
  assert.equal(received[0].type, 'FIND_BETANO_MATCH');
}

// 3) background.js OPEN_BETANO_MATCH URL resolution + autoDiscardable: false
for (const pkg of ['sportybet-fast-bet', 'football-goal-alert']) {
  const src = read(`extensions/sportly/${pkg}/background.js`);
  let msgHandler = null;
  const createdTabs = [];
  const updatedTabs = [];
  const stored = {};
  const ctx = {
    URL, decodeURIComponent, encodeURIComponent, JSON, Date, Set, Array, Object, String, Number, Math,
    chrome: {
      alarms: { create() {}, onAlarm: { addListener() {} } },
      runtime: {
        onMessage: { addListener: (fn) => { msgHandler = fn; } },
        onInstalled: { addListener() {} },
        onStartup: { addListener() {} },
        lastError: null,
      },
      storage: {
        local: {
          get: (_d, cb) => cb({ sportlyBetanoBaseUrl: 'https://www.betano.co.uk/' }),
          set: (obj) => Object.assign(stored, obj),
        },
        session: { get: (_d, cb) => cb({}), set() {} },
        onChanged: { addListener() {} },
      },
      tabs: {
        query() {}, onUpdated: { addListener() {} }, onCreated: { addListener() {} },
        create: (opts, cb) => { createdTabs.push(opts); cb({ id: 42 }); },
        update: (id, opts) => { updatedTabs.push({ id, opts }); },
      },
      browsingData: { remove() {} },
    },
    console: { log() {}, warn() {}, error() {}, debug() {} },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  assert.ok(typeof msgHandler === 'function', `${pkg}: missing message handler`);
  let response = null;
  msgHandler({ type: 'OPEN_BETANO_MATCH', home: 'Arsenal', away: 'Chelsea' }, {}, (r) => { response = r; });
  assert.ok(response && response.ok, `${pkg}: OPEN_BETANO_MATCH failed`);
  assert.equal(createdTabs[0].active, true);
  assert.ok(createdTabs[0].url.startsWith('https://www.betano.ng/live/#sportly_find='), 'unsupported locale must fall back to betano.ng');
  assert.equal(updatedTabs[0].id, 42);
  assert.equal(updatedTabs[0].opts.autoDiscardable, false);
  assert.ok(stored.sportlyPendingBetanoFind_42 && stored.sportlyPendingBetanoFind_42.home === 'Arsenal');
}

// 4) Host & UI wiring invariants
const bridgeSrc = read('src/Sportly/SportlyBridge.h');
const workspaceSrc = read('src/Sportly/SportlyWorkspace.cpp');
const uiSrc = read('src/Sportly/SportlyUi.h');
assert.ok(bridgeSrc.includes('sportly-native-open-betano'), 'bridge missing sportly-native-open-betano');
assert.ok(bridgeSrc.includes('sportly-native-find-match'), 'bridge missing sportly-native-find-match');
assert.ok(bridgeSrc.includes('case "get_fixture":'), 'bridge missing get_fixture');
assert.ok(workspaceSrc.includes('OpenBetanoForFixture'), 'workspace missing OpenBetanoForFixture');
assert.ok(workspaceSrc.includes('cmd == "open_betano"'), 'workspace missing open_betano command');
assert.ok(workspaceSrc.includes('betano_auto'), 'workspace missing betano_auto fallback profile');
assert.ok(uiSrc.includes('data-act="open_betano"'), 'UI missing open_betano sidebar button');
assert.ok(read('extensions/sportly/sportybet-fast-bet/sb-hud.js').includes('id="sbfb-open-betano"'), 'SB HUD missing Betano button');
assert.ok(read('extensions/sportly/football-goal-alert/content.js').includes('id="fpc-open-betano"'), 'FC HUD missing Betano button');

console.log('Betano open & auto-find tests passed.');
