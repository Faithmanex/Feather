// football.com must carry every SportyBet master/follower feature: the
// Feather host relay (same-platform panels), CONFIG/TELEMETRY, API_ORDER to
// followers without the game page open, nonce dedupe across dual transport,
// and follower guards against self-ordering on raw goal/lock signals.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const ROOT = path.resolve(__dirname, "..");
const FC = path.join(ROOT, "extensions/sportly/football-goal-alert");
const SB = path.join(ROOT, "extensions/sportly/sportybet-fast-bet");
const read = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");

const ACTIONS = ["API_ORDER", "STRIKE", "ATTACK", "DANGEROUS", "CONFIRM", "RESET",
  "SELECT_OUTCOME", "DESELECT_OUTCOME", "STAKE", "PLACE", "MIRROR_CONFIRM",
  "CONFIRM_CANCEL", "BIND_MARKET", "CONFIG", "TELEMETRY", "AUX_PICK", "AUX_SYNC_REQ"];

// 1) native-relay.js is byte-identical in both extensions and whitelists
//    exactly the sync actions, sending and receiving.
assert.equal(read(FC, "native-relay.js"), read(SB, "native-relay.js"),
  "native-relay.js identical in both extensions");

function panel(dir, hostname) {
  const handlers = [], hostPackets = [], hostListeners = [], received = [];
  const window = {
    addEventListener: (type, fn) => handlers.push(fn),
    postMessage(data) { handlers.forEach(fn => fn({ source: window, data })); },
    chrome: {
      webview: {
        postMessage: msg => hostPackets.push(msg),
        addEventListener: (type, fn) => hostListeners.push(fn)
      }
    }
  };
  const ctx = {
    window,
    location: { hostname, origin: "https://" + hostname },
    chrome: { runtime: { sendMessage() {}, onMessage: { addListener() {} } } },
    console
  };
  vm.createContext(ctx);
  const bridge = read(path.join(ROOT, "src/Sportly"), "SportlyBridge.h");
  const begin = bridge.indexOf("(function () {");
  const end = bridge.indexOf("  var bigToastEl = null;", begin);
  assert(begin >= 0 && end > begin, "bridge snippet found");
  vm.runInContext(bridge.slice(begin, end) + "})();", ctx);
  vm.runInContext(read(dir, "native-relay.js"), ctx);
  window.SportlyNativeRelay.addListener(msg => received.push(msg));
  return {
    window, hostPackets, received,
    deliverFromHost(msg) { hostListeners.forEach(fn => fn({ data: msg })); }
  };
}

const orderPayload = {
  team: "home",
  pick: { eventId: "sr:match:1234567", marketId: "8", outcomeId: "home", market: "1st Goal", outcome: "Home", odds: "4.30" },
  masterStake: 12,
  orderNonce: "test-nonce",
  _syncNonce: "test-nonce"
};

// Football master panel: every whitelisted action crosses the bridge as a
// sync_signal; non-whitelisted actions and payload-less packets do not.
const fcMaster = panel(FC, "www.football.com");
assert.equal(fcMaster.window.SportlyNativeRelay.isNative(), true);
for (const action of ACTIONS) {
  assert.equal(
    fcMaster.window.SportlyNativeRelay.sendSyncAction({ action, payload: { x: 1 }, origin: "master" }),
    true, `FC master can send ${action}`);
}
assert.equal(fcMaster.hostPackets.filter(m => m.type === "sync_signal").length, ACTIONS.length,
  "bridge forwarded every whitelisted action from a football.com page");
assert.equal(fcMaster.window.SportlyNativeRelay.sendSyncAction({ action: "CASHOUT", payload: {} }), false);
assert.equal(fcMaster.window.SportlyNativeRelay.sendSyncAction({ action: "API_ORDER" }), false);

// Football follower panel (no game page): receives SYNC_ACTION for
// API_ORDER/CONFIG/TELEMETRY, refuses non-whitelisted actions.
const fcFollower = panel(FC, "www.football.com");
fcFollower.deliverFromHost({ type: "sync_signal", payload: { action: "API_ORDER", payload: orderPayload, origin: "master" } });
fcFollower.deliverFromHost({ type: "sync_signal", payload: { action: "CONFIG", payload: { targetProfit: 7000, _syncNonce: "c1" }, origin: "master" } });
fcFollower.deliverFromHost({ type: "sync_signal", payload: { action: "TELEMETRY", payload: { instanceId: "inst-1", status: "PLACED", _syncNonce: "t1" }, origin: "follower" } });
fcFollower.deliverFromHost({ type: "sync_signal", payload: { action: "CASHOUT", payload: {}, origin: "master" } });
const syncMsgs = fcFollower.received.filter(m => m.type === "SYNC_ACTION");
assert.deepEqual(syncMsgs.map(m => m.action), ["API_ORDER", "CONFIG", "TELEMETRY"],
  "follower receives whitelisted sync actions only");
assert.equal(syncMsgs[0].payload.pick.eventId, "sr:match:1234567");
assert.equal(syncMsgs[0].nativeSync, true);

// Bridge hostname gate covers both platforms.
const bridge = read(path.join(ROOT, "src/Sportly"), "SportlyBridge.h");
assert(bridge.includes("(sportybet|football)"), "bridge allows sportybet.com and football.com sync-send");

// 2) Host C++: whitelist, same-platform relay, fixture signals to both.
const cpp = read(path.join(ROOT, "src/Sportly"), "SportlyWorkspace.cpp");
for (const action of ACTIONS) {
  assert(cpp.includes(`"${action}"`), `host whitelist includes ${action}`);
}
assert(cpp.includes('const bool fromSporty = siteHost(panel, L"sportybet.com")'));
assert(cpp.includes('siteHost(panel, L"football.com")'), "host accepts football.com senders");
assert(cpp.includes('target.get() != panel && siteHost(target.get(), domain)'),
  "sync relay stays on the sender platform domain");
assert(cpp.includes("json.size() > 65536"), "64KB cap kept");
assert(cpp.includes('payload["payload"].get_object()'), "nested payload object check kept");
const fixtureBlock = cpp.slice(cpp.indexOf('type == "fixture_signal"'));
assert(fixtureBlock.includes('siteHost(target.get(), L"sportybet.com")') &&
       fixtureBlock.includes('siteHost(target.get(), L"football.com")'),
  "fixture signals relay to SportyBet AND football.com panels");
assert(cpp.includes("signal relayed to"), "host logs relayed count/action/platform");

// 3) FC content.js carries the synced features.
const fc = read(FC, "content.js");
const mustHave = [
  ["function broadcastApiOrder(team, pick, stake)", "master API_ORDER broadcast"],
  ["function apiFollowerOrder(payload)", "follower API order"],
  ["async function refreshApiPick(pick)", "odds re-quote"],
  ["function reportOrderPlaced(team, pick, stake, data, elapsedMs)", "detailed placed log"],
  ["function sendSyncTelemetry(data)", "telemetry helper"],
  ["function duplicateGoalSignal(msg)", "goal dedupe"],
  ['act === "API_ORDER"', "follower API_ORDER case"],
  ["waiting for master API signal", "follower goal/lock guard"],
  ["waiting for master order payload", "follower STRIKE apiDirect guard"],
  ['msg.action === "CONFIG"', "native CONFIG routing"],
  ['msg.action === "TELEMETRY"', "native TELEMETRY routing"],
  ["SportlyNativeRelay || chrome.runtime.onMessage", "native listener registered"],
  ["_syncNonce: makeSyncNonce()", "sync nonce on broadcasts"],
  ["syncNonceSeen(\"_syncSeenNonces\"", "follower nonce dedupe"],
  ["syncNonceSeen(\"_telemetrySeenNonces\"", "master telemetry dedupe"],
  ["syncNonceSeen(\"_configSeenNonces\"", "config dedupe"],
  ["attempt < 3", "3-attempt apiOrder"],
  ["/unable to read request/i", "unreadable-request retry"],
  ["/something went wrong|try again later/i", "transient retry"],
  ["if (attempt === 0) broadcastApiOrder(team, picks, stake);", "broadcast once, before balance/session gates"],
  ["NOT sent to followers", "loud no-transport warning"]
];
for (const [needle, label] of mustHave) {
  assert(fc.includes(needle), `FC content.js: ${label} (${needle})`);
}
// Broadcast happens before the master's balance gate in apiOrder.
const apiOrderBody = fc.slice(fc.indexOf("async function apiOrder(team, options)"));
assert(apiOrderBody.indexOf("broadcastApiOrder(team, picks, stake)") <
       apiOrderBody.indexOf("S.balance < stake"),
  "FC broadcast precedes master balance gate");
// Follower order must not require the game page.
const followerBody = fc.slice(fc.indexOf("async function apiFollowerOrder(payload)"),
                              fc.indexOf("// ---------- Keyboard hotkeys"));
assert(!followerBody.includes("pageEventId()"), "apiFollowerOrder has no page-event check");
assert(followerBody.includes("calcStake(odds, masterStake)"), "follower scales own stake");
assert(followerBody.includes("orderNonce"), "follower order-nonce dedupe");
// No hub-only telemetry call sites left outside the helper.
assert.equal((fc.match(/S\.syncClient\.sendTelemetry/g) || []).length, 1,
  "FC telemetry goes through sendSyncTelemetry");

// 4) SB parity for the same dual-transport behaviour.
const sbHud = read(SB, "sb-hud.js");
for (const needle of ["SB.sendSyncTelemetry", "_syncNonce: makeSyncNonce()",
                      "syncNonceSeen(\"_syncSeenNonces\"", "NOT sent to followers",
                      'sendNativeSync("CONFIG"']) {
  assert(sbHud.includes(needle), `SB sb-hud.js: ${needle}`);
}
const sbContent = read(SB, "content.js");
assert(sbContent.includes('msg.action === "CONFIG"') && sbContent.includes('msg.action === "TELEMETRY"'),
  "SB native CONFIG/TELEMETRY routing");
assert.equal((read(SB, "sb-betslip.js").match(/S\.syncClient\.sendTelemetry/g) || []).length, 0,
  "SB betslip telemetry through helper");
assert(read(SB, "sb-api.js").includes("_syncNonce: orderNonce"), "SB API_ORDER carries sync nonce");

// 5) Role-agnostic Aux sync (AUX_PICK / AUX_SYNC_REQ) works for independent,
//    master, and follower panels on both SportyBet and Football.com.
for (const [label, dir, file, host] of [
  ["FC", FC, "content.js", "www.football.com"],
  ["SB", SB, "sb-hud.js", "www.sportybet.com"]
]) {
  const src = read(dir, file);
  const start = src.indexOf("  function broadcastAuxPick()");
  const end = label === "FC" ? src.indexOf("  function handleSyncConfig(input)", start) : src.indexOf("  function mirrorSnapshot()", start);
  assert(start >= 0 && end > start, `${label} aux sync helpers missing`);
  const sent = [], stored = [];
  const S = { auxPick: null, auxReady: false, _auxUpdatedAt: 0, _auxSyncedFromRelay: false, syncRole: "independent" };
  const ctx = {
    S, SB: { S, renderAuxInfo() {} }, Date, Number, Object,
    chrome: { storage: { local: { set: (o) => stored.push(o) } } },
    makeSyncNonce: () => "n-" + sent.length,
    sendNativeSync: (action, payload, origin) => { sent.push({ action, payload, origin }); return true; },
    syncNonceSeen: (k, n) => { S[k] = S[k] || []; if (S[k].includes(n)) return true; S[k].push(n); return false; },
    renderAuxInfo() {}, queueConfigBroadcast() {}, log() {}
  };
  vm.createContext(ctx);
  vm.runInContext(src.slice(start, end), ctx);
  // Independent panel picks Aux -> broadcasts AUX_PICK regardless of role.
  const pick = { eventId: "sr:match:99", marketTitle: "Match Result", label: "Home" };
  assert.equal(ctx.applyAuxPick(pick, { updatedAt: 200, persist: true, broadcast: true }), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, "AUX_PICK");
  assert.equal(sent[0].payload.auxPick.eventId, "sr:match:99");
  // Stale timestamp and untimestamped legacy CONFIG must not clobber newer Aux.
  assert.equal(ctx.applyAuxPick(null, { updatedAt: 100, persist: true, broadcast: false }), false);
  assert.equal(ctx.applyAuxPick(null, { updatedAt: 0, persist: true, broadcast: false }), false);
  assert.equal(S.auxPick.eventId, "sr:match:99");
  // Newer clear from another panel applies even on an independent panel.
  ctx.handleAuxSync({ auxPick: null, updatedAt: 300, _syncNonce: "clear-300" });
  assert.equal(S.auxPick, null);
  assert.equal(S._auxUpdatedAt, 300);
  // onReady triggers AUX_SYNC_REQ on newly opened panel.
  ctx.requestAuxSync();
  assert.equal(sent[1].action, "AUX_SYNC_REQ");
  // Same-platform relay delivers AUX_PICK across panels in native-relay.js.
  const p = panel(dir, host);
  p.deliverFromHost({ type: "sync_signal", payload: { action: "AUX_PICK", payload: { auxPick: pick, updatedAt: 400, _syncNonce: "x1" }, origin: "independent" } });
  assert.equal(p.received.some(m => m.type === "SYNC_ACTION" && m.action === "AUX_PICK"), true);
}

// 6) Manifest versions kept stable.
assert.equal(JSON.parse(read(FC, "manifest.json")).version, "1.0.8");
assert.equal(JSON.parse(read(SB, "manifest.json")).version, "1.0.12");

console.log("PASS: football.com sync parity (host relay, CONFIG/TELEMETRY, API_ORDER follower, dedupe, guards, role-agnostic AUX_PICK)");
