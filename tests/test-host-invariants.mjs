import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const bridgeSrc = read('src/Sportly/SportlyBridge.h');
const workspaceSrc = read('src/Sportly/SportlyWorkspace.cpp');
const uiSrc = read('src/Sportly/SportlyUi.h');
const mainSrc = read('src/main.cpp');
const storeSrc = read('src/Storage/SqliteStore.cpp');
const loaderSrc = read('src/Extension/ExtensionLoader.cpp');

// 1) SportlyBridge.h HUD zoom covers both SportyBet and Football.com real IDs
//    and reserves the proper anchored vs dragged bottom budget.
assert.ok(bridgeSrc.includes('"sbfb-hud"'), 'bridge missing sbfb-hud');
assert.ok(bridgeSrc.includes('"fpc-hud"'), 'bridge missing fpc-hud');
assert.ok(bridgeSrc.includes('"fpc-auth-modal"'), 'bridge missing fpc-auth-modal');
assert.ok(bridgeSrc.includes('"fpc-auth-pill"'), 'bridge missing fpc-auth-pill');
assert.ok(!bridgeSrc.includes('"fga-hud"'), 'bridge still references non-existent fga-hud');
assert.ok(bridgeSrc.includes('contains("dragged") ? 20 : 110'), 'bridge zoom maxHeight must match HUD anchors');

// 2) SportlyBridge.h forwards fixture_signal for every Kaizen Betano domain
//    listed in IsBetanoHost(), while rejecting betano.co.uk and unrelated hosts.
const hostListMatch = workspaceSrc.match(/kDomains\[\]\s*=\s*\{([\s\S]*?)\};/);
assert.ok(hostListMatch, 'IsBetanoHost domain list missing');
const kaizenDomains = [...hostListMatch[1].matchAll(/L"([^"]+)"/g)].map((m) => m[1]);
assert.ok(kaizenDomains.length >= 20, 'expected full Kaizen Betano domain list');

const bridgeBegin = bridgeSrc.indexOf('(function () {');
const bridgeEnd = bridgeSrc.indexOf('  var bigToastEl = null;', bridgeBegin);
assert.ok(bridgeBegin >= 0 && bridgeEnd > bridgeBegin, 'bridge snippet bounds missing');
const bridgeCode = bridgeSrc.slice(bridgeBegin, bridgeEnd) + '})();';

function testBridgeRelay(hostname) {
  const listeners = [];
  const posted = [];
  const window = {
    addEventListener: (_t, fn) => listeners.push(fn),
    postMessage: (data) => listeners.forEach((fn) => fn({ source: window, data })),
    chrome: { webview: { postMessage: (m) => posted.push(m), addEventListener() {} } },
  };
  vm.runInNewContext(bridgeCode, { window, location: { hostname, origin: `https://${hostname}` } });
  window.postMessage({ source: 'sportly-native-send', payload: { type: 'BETANO_CLOCK' } });
  return posted.some((m) => m.type === 'fixture_signal');
}

for (const domain of kaizenDomains) {
  assert.equal(testBridgeRelay(`www.${domain}`), true, `bridge blocked Kaizen host www.${domain}`);
  assert.equal(testBridgeRelay(domain), true, `bridge blocked Kaizen host ${domain}`);
}
assert.equal(testBridgeRelay('www.betano.co.uk'), false, 'bridge must reject BVGroup betano.co.uk');
assert.equal(testBridgeRelay('evil-betano.ng'), false, 'bridge must reject lookalike domain');
assert.equal(testBridgeRelay('www.example.com'), false, 'bridge must reject unrelated domain');

// 3) Every toolbar setting written by set_setting matches the exact key read in Create().
const expectedPairs = [
  ['syncScroll', 'sync_scroll'],
  ['directBet', 'direct_bet'],
  ['autoLogin', 'auto_login'],
  ['autoRebet', 'auto_reset'],
  ['maxStake', 'max_stake'],
  ['minStake', 'min_stake'],
  ['profitCap', 'profit_cap'],
  ['rebetEnabled', 'rebet'],
  ['resetIntervalMs', 'reset_ms'],
  ['autoZoomOnExpand', 'auto_zoom_expand'],
  ['gridCols', 'grid_cols'],
  ['defaultZoom', 'default_zoom'],
  ['loadEngineExtension', 'engine_ext'],
];
for (const [camel, snake] of expectedPairs) {
  assert.match(workspaceSrc, new RegExp(`if \\(k == "${camel}"\\)[\\s\\S]*?storeKey = "${snake}"`), `set_setting missing ${camel} -> ${snake}`);
  assert.match(workspaceSrc, new RegExp(`(flag|num)\\("${snake}"`), `Create() missing read for ${snake}`);
}
assert.ok(!workspaceSrc.includes('SetConfig("sportly_mv_" + k,'), 'set_setting must not persist raw camelCase key');

// 4) Host safety & hygiene invariants.
assert.ok(mainSrc.includes('GetMessageW(&msg, nullptr, 0, 0) > 0'), 'main message loop must handle -1');
assert.ok(storeSrc.includes('sqlite3_busy_timeout'), 'SqliteStore must set busy_timeout');
assert.ok(storeSrc.includes('std::isfinite'), 'SqliteStore must guard non-finite floats');
assert.ok(loaderSrc.includes('IsSafeRelativePath'), 'ExtensionLoader must guard manifest paths');
assert.ok(workspaceSrc.includes('m_alive'), 'SportlyWorkspace must guard async callbacks with m_alive');
assert.ok(workspaceSrc.includes('m_vpsDirty'), 'SportlyWorkspace must cache BuildVpsJson');

// 5) Control deck URL consistency and clean Betano list.
assert.ok(uiSrc.includes('football: "https://www.football.com/ng/m"'), 'UI football default URL must be /ng/m');
assert.ok(!uiSrc.includes('football.com/m/ng'), 'UI still has reversed football.com/m/ng URL');
assert.ok(!uiSrc.includes('betano.co.uk'), 'UI datalist must not offer unsupported betano.co.uk');
assert.ok(uiSrc.includes('account_saved'), 'UI should clear account form only after confirmed save');
assert.ok(!/\bprompt\s*\(/.test(uiSrc), 'UI must not use blocked native prompt()');
assert.ok(uiSrc.includes('closeAllArmed'), 'UI Close all must require two-step confirmation');
assert.ok(uiSrc.includes('openExtras'), 'UI must preserve open More drawers across re-renders');
assert.ok(uiSrc.includes('id="zoomAll"'), 'UI top toolbar must include Zoom All toggle');
assert.ok(!uiSrc.includes('id="fillAll"') && !uiSrc.includes('id="placeAll"') && !uiSrc.includes('id="cashoutAll"'), 'UI top toolbar must not include removed Fill/Place/Cash out all buttons');
assert.ok(workspaceSrc.includes('m_expandedPanelId = 0;') && workspaceSrc.includes('add_AcceleratorKeyPressed'), 'SportlyWorkspace must manage m_expandedPanelId and accelerators');
for (const m of uiSrc.matchAll(/kSportlyUiPart\d+\s*=\s*R"HTML\(([\s\S]*?)\)HTML"/g)) {
  const bytes = Buffer.byteLength(m[1], 'utf8');
  assert.ok(bytes < 16000, `SportlyUi literal chunk is ${bytes} bytes (must be < 16000 for MSVC C2026)`);
}
for (const m of bridgeSrc.matchAll(/kSportlyBridgePart\d+\[\]\s*=\s*LR"JS\(([\s\S]*?)\)JS"/g)) {
  const bytes = Buffer.byteLength(m[1], 'utf8');
  assert.ok(bytes < 16000, `SportlyBridge literal chunk is ${bytes} bytes (must be < 16000 for MSVC C2026)`);
}
assert.ok(bridgeSrc.includes('feather-grid-dock') && workspaceSrc.includes('PushPanelModeToPanel'), 'grid bottom-dock mode must be wired');
const topBlockMatch = uiSrc.match(/<div id="top"[\s\S]*?<aside id="side"/);
assert.ok(topBlockMatch, 'top toolbar block missing');
assert.ok(!/openAll|addAccount|expand/i.test(topBlockMatch[0]), 'top toolbar must not include Open all, + Account, or Expand');

// 6) Football.com sync-client persists fpc_* keys, not sbfb_* keys, and both
//    sync-client implementations respect manual role override over URL params.
for (const [pkg, prefix] of [['football-goal-alert', 'fpc'], ['sportybet-fast-bet', 'sbfb']]) {
  const src = read(`extensions/sportly/${pkg}/sync-client.js`);
  if (prefix === 'fpc') {
    assert.ok(!/sessionStorage\.setItem\("sbfb_/.test(src), 'football sync-client must write fpc_* keys');
    for (const key of ['fpc_sync_hub', 'fpc_instance_id', 'fpc_sync_role', 'fpc_sync_multiplier', 'fpc_sync_maxstake']) {
      assert.ok(src.includes(`setItem("${key}"`), `football sync-client missing setItem for ${key}`);
    }
  }
  const store = {};
  const ss = { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = String(v); } };
  const WS = function () { this.readyState = 1; this.send = () => {}; this.close = () => {}; };
  WS.OPEN = 1; WS.CONNECTING = 0;
  const ctx = {
    location: { hostname: prefix === 'fpc' ? 'www.football.com' : 'www.sportybet.com', search: '?sync_role=master&hub=ws://127.0.0.1:9999&inst=acct1' },
    URLSearchParams, sessionStorage: ss, document: { documentElement: null },
    WebSocket: WS, console: { debug() {}, warn() {}, error() {}, log() {} },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  };
  ctx.window = ctx; ctx.top = ctx; ctx.addEventListener = () => {};
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const sc = new ctx.SportlySyncClient();
  assert.equal(sc.role, 'master');
  assert.equal(store[`${prefix}_sync_role`], 'master');
  assert.equal(store[`${prefix}_sync_hub`], 'ws://127.0.0.1:9999');
  assert.equal(store[`${prefix}_instance_id`], 'acct1');
  if (prefix === 'fpc') assert.equal(store.sbfb_sync_role, undefined);
  sc.setRole('follower');
  sc.setMultiplier(2.5);
  sc.setMaxStake(150);
  assert.equal(store[`${prefix}_sync_role`], 'follower');
  assert.equal(store[`${prefix}_sync_multiplier`], '2.5');
  assert.equal(store[`${prefix}_sync_maxstake`], '150');
  store[`${prefix}_sync_role_manual`] = '1';
  const scReloaded = new ctx.SportlySyncClient();
  assert.equal(scReloaded.role, 'follower', `${pkg}: manual role must persist over URL param`);
}

// 7) Key-hook postMessage origin scoping and e.source validation.
for (const hook of ['extensions/sportly/football-goal-alert/fc-hook.js', 'extensions/sportly/sportybet-fast-bet/sp-hook.js']) {
  const src = read(hook);
  assert.ok(!src.includes('"*")'), `${hook} must not broadcast key via "*" origin`);
  assert.ok(src.includes('location.origin'), `${hook} must postMessage to location.origin`);
}
assert.ok(read('extensions/sportly/sportybet-fast-bet/sb-api-session.js').includes('e.source !== window'), 'sb-api-session must validate e.source');
const fcContent = read('extensions/sportly/football-goal-alert/content.js');
assert.ok(fcContent.includes('e.source !== window'), 'football content.js must validate e.source on key message');
assert.ok(fcContent.includes('split(/\\s+(?:vs?\\.?|–|—)\\s+/i)'), 'football nativeRelay must split vs/v./–/— fixtures');
assert.ok(fcContent.includes('fpcMirrorAll'), 'football content.js must persist fpcMirrorAll');
assert.ok(fcContent.includes('if (S.syncRole === "master") queueConfigBroadcast(true);'), 'football role switch to master must broadcast config');
assert.ok(read('extensions/sportly/sportybet-fast-bet/sb-hud.js').includes('if (S.syncRole === "master") queueConfigBroadcast(true);'), 'sportybet role switch to master must broadcast config');
assert.ok(read('extensions/sportly/sportybet-fast-bet/sb-hud.js').includes('syncRoleSel.value = S.syncRole || "independent"'), 'sportybet role selector default must be independent');

// 8) football-goal-alert/background.js matches SportyBet matching upgrades.
const fcBg = read('extensions/sportly/football-goal-alert/background.js');
assert.ok(fcBg.includes('function _editSim('), 'football background missing _editSim');
assert.ok(fcBg.includes('[-_]vs[-_]|[-_]v[-_]'), 'football background missing hyphen/underscore URL team regex');
assert.ok(fcBg.includes('TAB_CROSS_ATTACK'), 'football background missing TAB_CROSS_ATTACK');
const bgCtx = {
  URL, decodeURIComponent,
  chrome: {
    alarms: { create() {}, onAlarm: { addListener() {} } },
    runtime: { onMessage: { addListener() {} }, onInstalled: { addListener() {} }, onStartup: { addListener() {} } },
    storage: { local: { get() {}, set() {} } },
    tabs: { query() {}, onUpdated: { addListener() {} }, onCreated: { addListener() {} } },
    browsingData: { remove() {} },
  },
  console, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
};
vm.createContext(bgCtx);
vm.runInContext(fcBg, bgCtx);
assert.deepEqual(Array.from(bgCtx._urlTeams('https://www.football.com/ng/m/sport/football/arsenal-vs-chelsea/12345.html')), ['arsenal', 'chelsea']);
assert.deepEqual(Array.from(bgCtx._urlTeams('https://www.football.com/ng/m/sport/football/al_hilal_vs_al_nassr/')), ['al hilal', 'al nassr']);
assert.ok(bgCtx._editSim('Manchster', 'Manchester') > 0.85);
assert.equal(vm.runInContext('NAME_STOP.has("al")', bgCtx), true);

// 9) Clear slip is one-shot (no auto-clear timer) and never clears Aux/HUD.
assert.ok(uiSrc.includes('id="clearSlipAll"'), 'UI must expose one-shot Clear slip button');
assert.ok(!uiSrc.includes('id="autoClear"'), 'UI must not expose repeating Auto clear checkbox');
assert.ok(uiSrc.includes('cmd:"reset_slip_all"'), 'Clear slip button must send reset_slip_all');
assert.ok(workspaceSrc.includes('cmd == "reset_slip_all"'), 'host must handle reset_slip_all');
assert.ok(workspaceSrc.includes('\\"autoReset\\":false'), 'host must keep repeating autoReset disabled');
assert.ok(workspaceSrc.includes('action == "AUX_SYNC_REQ"') && workspaceSrc.includes('action == "AUX_PICK"'), 'host must handle AUX_PICK and AUX_SYNC_REQ');
assert.ok(!/setInterval\(function \(\) \{ resetSlip\(\); \}/.test(bridgeSrc), 'bridge must not start repeating resetSlip interval');

const resetStart = bridgeSrc.indexOf('  function inExtHud(el)');
const resetEnd = bridgeSrc.indexOf('  var rules = {};', resetStart);
assert.ok(resetStart >= 0 && resetEnd > resetStart, 'resetSlip snippet bounds missing');
const resetCode = bridgeSrc.slice(resetStart, resetEnd);
function runResetSlipTest(directEls, nodeEls) {
  const clicked = [];
  const mk = (spec) => ({
    id: spec.id || '', className: spec.className || '', textContent: spec.text || '',
    closest: (sel) => (spec.inHud ? {} : null),
    getAttribute: (a) => (a === 'data-op' ? spec.dataOp || '' : a === 'class' ? (typeof spec.className === 'string' ? spec.className : '') : ''),
    click: () => clicked.push(spec.id || spec.text || spec.dataOp),
  });
  const d = directEls.map(mk), n = nodeEls.map(mk);
  const ctx = {
    visible: () => true,
    txt: (el) => el.textContent || '',
    document: { querySelectorAll: (sel) => sel.includes('betslip-clear-all') ? d : n },
  };
  vm.runInNewContext(`${resetCode}\nvar __res = resetSlip();`, ctx);
  return { res: ctx.__res, clicked };
}
const auxOnly = runResetSlipTest([], [
  { id: 'fpc-clearaux', text: 'Clear Aux', inHud: true },
  { id: 'sbfb-clearaux', text: 'Clear Aux', inHud: true },
  { id: 'page-aux-btn', text: 'Clear Aux', inHud: false },
  { id: 'other-reset', text: 'Reset filters', inHud: false },
]);
assert.equal(auxOnly.res.ok, false, 'resetSlip must not click Clear Aux or unrelated Reset controls');
assert.deepEqual(auxOnly.clicked, []);
const withSlip = runResetSlipTest([{ id: 'slip-clear', dataOp: 'betslip-clear-all', text: 'Clear All' }], []);
assert.equal(withSlip.res.ok, true, 'resetSlip clicks real betslip clear button');
assert.deepEqual(withSlip.clicked, ['slip-clear']);

console.log('PASS: host, UI, bridge, persistence, security, and cross-extension invariants');
