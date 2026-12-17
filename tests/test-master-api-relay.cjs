// Master -> follower API_ORDER must reach follower panels inside Feather
// even when the follower does not have the game page open, and even though
// Feather runs no WebSocket sync hub (ws://127.0.0.1:8787).
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const { webcrypto } = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const DIR = path.join(ROOT, "extensions/sportly/sportybet-fast-bet");

// One simulated Feather panel: native-relay.js (extension world) + the host
// bridge snippet from SportlyBridge.h (page world), sharing one window.
function panel(hostname) {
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
  const bridge = fs.readFileSync(path.join(ROOT, "src/Sportly/SportlyBridge.h"), "utf8");
  const begin = bridge.indexOf("(function () {");
  const end = bridge.indexOf("  var bigToastEl = null;", begin);
  assert(begin >= 0 && end > begin, "bridge snippet found");
  vm.runInContext(bridge.slice(begin, end) + "})();", ctx);
  vm.runInContext(fs.readFileSync(path.join(DIR, "native-relay.js"), "utf8"), ctx);
  window.SportlyNativeRelay.addListener(msg => received.push(msg));
  return {
    window, hostPackets, received,
    // Host -> panel delivery, as SendToPanel/PostWebMessageAsJson does.
    deliverFromHost(msg) { hostListeners.forEach(fn => fn({ data: msg })); }
  };
}

const orderPayload = {
  team: "home",
  pick: { eventId: "sr:match:1234567", marketId: "8", outcomeId: "home", market: "1st Goal", outcome: "Home", odds: "4.30" },
  masterStake: 12,
  orderNonce: "test-nonce"
};

// 1) Master panel (game page open) sends; host receives a sync_signal.
const master = panel("www.sportybet.com");
assert.equal(master.window.SportlyNativeRelay.isNative(), true, "master detects Feather host");
assert.equal(
  master.window.SportlyNativeRelay.sendSyncAction({ action: "API_ORDER", payload: orderPayload, origin: "master" }),
  true, "master sendSyncAction accepted");
const syncPacket = master.hostPackets.find(m => m.type === "sync_signal");
assert(syncPacket, "host received sync_signal from master panel");
assert.equal(syncPacket.payload.action, "API_ORDER");
assert.equal(syncPacket.payload.payload.pick.eventId, "sr:match:1234567");

// Whitelisted sync actions relay panel-to-panel; anything else is refused.
assert.equal(master.window.SportlyNativeRelay.sendSyncAction({ action: "ATTACK", payload: {} }), true);
assert.equal(master.window.SportlyNativeRelay.sendSyncAction({ action: "PLACE_BET_NOW", payload: {} }), false);
assert.equal(master.window.SportlyNativeRelay.sendSyncAction({ action: "API_ORDER" }), false, "payload required");

// 2) Follower panel (SportyBet home, NO game page) receives it as SYNC_ACTION,
//    bypassing the fixture-name filter that drops goal signals there.
const follower = panel("www.sportybet.com");
follower.deliverFromHost(syncPacket);
const syncAction = follower.received.find(m => m.type === "SYNC_ACTION");
assert(syncAction, "follower received SYNC_ACTION without game page");
assert.equal(syncAction.action, "API_ORDER");
assert.equal(syncAction.payload.pick.outcomeId, "home");
assert.equal(syncAction.payload.masterStake, 12);

// 3) Host (C++) relays whitelisted actions, same-platform panels only.
const cpp = fs.readFileSync(path.join(ROOT, "src/Sportly/SportlyWorkspace.cpp"), "utf8");
assert(cpp.includes('type == "sync_signal"'), "host handles sync_signal");
assert(cpp.includes("kSyncActions") && cpp.includes('"API_ORDER"') && cpp.includes('"TELEMETRY"'),
  "host whitelists sync actions");
assert(cpp.includes('siteHost(panel, L"sportybet.com")'), "host checks sender platform");
assert(cpp.includes('siteHost(panel, L"football.com")'), "host accepts football.com senders");
assert(cpp.includes('target.get() != panel && siteHost(target.get(), domain)'),
  "host relays only to other panels on the same platform domain");
assert(cpp.includes("json.size() > 65536"), "host keeps the 64KB cap");

// 4) content.js routes SYNC_ACTION to the follower handler before the
//    fixture filter, and followers do not self-order on raw goal/lock signals.
const content = fs.readFileSync(path.join(DIR, "content.js"), "utf8");
const syncIdx = content.indexOf('msg.type === "SYNC_ACTION"');
const fixtureIdx = content.indexOf("if (msg.nativeRelay)");
assert(syncIdx >= 0 && fixtureIdx > syncIdx, "SYNC_ACTION handled before fixture filter");
assert(content.includes('S.syncRole === "follower"') &&
       content.includes("waiting for master API signal"),
  "follower waits for master signal instead of double-betting");

// 5) broadcastApiOrder sends via the Feather relay with NO sync hub connected
//    (the old code returned silently in exactly this state).
(function broadcastWithoutHub() {
  const logs = [], sent = [];
  const S = { cfg: { apiDirect: true, targetProfit: 7000 }, syncRole: "master", syncClient: null };
  const SB = {
    S, freshBound: () => true, bindMarket() {}, isSameOption: () => false,
    cardTitle: () => "1st Goal", marketKeyOf: () => "8", btnLabel: () => "Home",
    btnOdds: () => 4.3, titleMatches: (a, b) => a === b,
    extractGoalNumber: () => 1, extractLineNumber: () => null,
    log: x => logs.push(x), flashAlert() {}, calcStake: () => 12,
    toast() {}
  };
  const c = {
    console, queueMicrotask, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto,
    performance, fetch: async () => { throw Error("no live fetch in test"); },
    atob: x => Buffer.from(x, "base64").toString("binary"),
    btoa: x => Buffer.from(x, "binary").toString("base64"),
    location: { pathname: "/ng/m/sport/football/sr:match:1234567/" },
    setTimeout: () => 0,
    sessionStorage: { getItem: () => "", setItem() {} },
    chrome: { storage: { local: { get: (d, cb) => cb({}), set() {} } } },
    SportlySB: SB, addEventListener() {}
  };
  c.window = c; c.top = c;
  c.SportlyNativeRelay = { sendSyncAction: packet => { sent.push(packet); return true; } };
  vm.createContext(c);
  for (const file of ["sb-audio.js", "sb-api-session.js", "sb-api.js"]) {
    vm.runInContext(fs.readFileSync(path.join(DIR, file), "utf8"), c);
  }
  assert.equal(typeof SB.broadcastApiOrder, "function");
  assert.equal(SB.broadcastApiOrder("home", orderPayload.pick, 12), true,
    "broadcast succeeds via Feather relay with no hub");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, "API_ORDER");
  assert.equal(sent[0].payload.pick.eventId, "sr:match:1234567");
  assert(sent[0].payload.orderNonce, "nonce present for follower dedupe");
  assert(logs.some(x => x.includes("signal sent to follower panels")), "master logs the send");

  // And when neither transport exists it must say so, not fail silently.
  c.SportlyNativeRelay = { sendSyncAction: () => false };
  assert.equal(SB.broadcastApiOrder("home", orderPayload.pick, 12), false);
  assert(logs.some(x => x.includes("NOT sent to followers")), "missing transport is logged loudly");
})();

console.log("PASS: master API_ORDER reaches follower panels via Feather relay, no game page or sync hub needed");
