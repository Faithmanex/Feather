/* ============================================================================
 * SB Fast Bet - background service worker
 * Relays a detected bet365 or Betano goal to every SportyBet tab, shows a desktop
 * notification, and brings the SportyBet tab to the front so the operator
 * can confirm. It never places a bet itself.
 * ==========================================================================*/
"use strict";

const SB_MATCHES = ["https://www.sportybet.com/*", "https://*.sportybet.com/*"];
const BETANO_MATCHES = [
  "https://*.betano.ng/*",
  "https://betano.ng/*",
  "https://*.betano.com/*",
  "https://betano.com/*",
  "https://*.betano.com.gh/*",
  "https://betano.com.gh/*",
  "https://*.betano.com.mx/*",
  "https://betano.com.mx/*",
  "https://*.betano.ca/*",
  "https://betano.ca/*",
  "https://*.betano.pt/*",
  "https://betano.pt/*",
  "https://*.betano.de/*",
  "https://betano.de/*",
  "https://*.betano.co/*",
  "https://betano.co/*",
  "https://*.betano.pe/*",
  "https://betano.pe/*",
  "https://*.betano.cz/*",
  "https://betano.cz/*",
  "https://*.betano.dk/*",
  "https://betano.dk/*",
  "https://*.betano.bg/*",
  "https://betano.bg/*",
  "https://*.betano.bet.br/*",
  "https://betano.bet.br/*",
  "https://*.betano.bet.ar/*",
  "https://betano.bet.ar/*",
  "https://*.betano.bet/*",
  "https://betano.bet/*",
  "https://*.betano.be/*",
  "https://betano.be/*",
  "https://*.betano.ro/*",
  "https://betano.ro/*",
  "https://*.betano.gr/*",
  "https://betano.gr/*",
  "https://*.betano.it/*",
  "https://betano.it/*",
  "https://*.betano.cl/*",
  "https://betano.cl/*",
  "https://*.betano.ec/*",
  "https://betano.ec/*",
  "https://*.betanosports.be/*",
  "https://betanosports.be/*",
  "https://*.betanosports.com/*",
  "https://betanosports.com/*"
];
const LIVE_MATCHES = [...SB_MATCHES, "https://*.bet365.com/*", ...BETANO_MATCHES];

// Multi-game tabs: every game opens in its own tab. A signal is delivered ONLY
// to the tab whose game name matches the signal's fixture. No fallback: if no
// open tab matches the fixture, the signal is dropped.
const NAME_STOP = new Set(["vs", "v", "fc", "cf", "afc", "sc", "ac", "club", "the", "and", "limited", "ltd", "inc", "sa", "cd", "ca", "de", "do", "da", "of", "al"]);
const _norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const _tokens = (s) => _norm(s).split(" ").filter((t) => t.length > 1 && !NAME_STOP.has(t));
function _grams(s) {
  const x = " " + _norm(s).replace(/ /g, "") + " ";
  const g = new Set();
  for (let i = 0; i + 3 <= x.length; i++) g.add(x.slice(i, i + 3));
  return g;
}
function _dice(a, b) {
  const A = _grams(a), B = _grams(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const g of A) if (B.has(g)) hit++;
  return (2 * hit) / (A.size + B.size);
}
function _editSim(a, b) {
  const A = _norm(a).replace(/ /g, ""), B = _norm(b).replace(/ /g, "");
  if (!A || !B) return 0;
  let row = Array.from({ length: B.length + 1 }, (_, i) => i);
  for (let i = 1; i <= A.length; i++) {
    const next = [i];
    for (let j = 1; j <= B.length; j++)
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (A[i - 1] !== B[j - 1] ? 1 : 0));
    row = next;
  }
  return 1 - row[B.length] / Math.max(A.length, B.length);
}
// Name similarity that tolerates different spellings/suffixes of the same club
// but still separates completely different fixtures.
function _tokenSim(a, b) {
  const A = _norm(a), B = _norm(b);
  if (!A || !B) return 0;
  if (A === B) return 1;
  if (A.length >= 4 && B.length >= 4 && (A.startsWith(B) || B.startsWith(A))) return 0.9;
  // Only a genuinely similar spelling counts; unrelated names must score 0.
  const d = A.length >= 4 && B.length >= 4 ? Math.max(_dice(A, B), _editSim(A, B)) : 0;
  return d >= 0.6 ? d : 0;
}
function _teamSim(a, b) {
  const A = _tokens(a), B = _tokens(b);
  if (!A.length || !B.length) return _tokenSim(a, b);
  let total = 0;
  for (const ta of A) {
    let best = 0;
    for (const tb of B) {
      const s = ta === tb ? 1 : _tokenSim(ta, tb);
      if (s > best) best = s;
    }
    total += best;
  }
  return total / A.length;
}
function fixtureNameTokens(payload) {
  const h = payload && payload.home ? String(payload.home).trim() : "";
  const a = payload && payload.away ? String(payload.away).trim() : "";
  if (h && a) return [h, a];
  const m = payload && payload.match ? String(payload.match).trim() : "";
  if (!m) return [];
  const parts = m.split(/\s+(?:vs\.?|v\.?|[-–—])\s+/i);
  return parts.length >= 2 ? [parts[0], parts.slice(1).join(" ")] : [];
}
function _urlTeams(u) {
  try {
    const path = decodeURIComponent(new URL(String(u || "")).pathname);
    const m = path.match(/\/([^/]+?)(?:[-_]vs[-_]|[-_]v[-_])([^/]+?)(?:\/|\.html|$)/i);
    if (!m) return [];
    return [m[1].replace(/[-_]+/g, " ").trim(), m[2].replace(/[-_]+/g, " ").trim()];
  } catch (e) { return []; }
}
function pickFixtureTabs(list, payload) {
  const sig = fixtureNameTokens(payload);
  if (sig.length < 2) return [];
  const matches = [];
  for (const t of (list || [])) {
    const teams = _urlTeams(t.url);
    let score;
    if (teams.length === 2) {
      const same = (_teamSim(sig[0], teams[0]) + _teamSim(sig[1], teams[1])) / 2;
      const swapped = (_teamSim(sig[0], teams[1]) + _teamSim(sig[1], teams[0])) / 2;
      score = Math.max(same, swapped);
      if (score <= 0) {
        let text = String(t.title || "");
        try { text += " " + decodeURIComponent(String(t.url || "")); } catch (e) { text += " " + String(t.url || ""); }
        score = (_teamSim(sig[0], text) + _teamSim(sig[1], text)) / 2;
      }
    } else {
      let text = String(t.title || "");
      try { text += " " + decodeURIComponent(String(t.url || "")); } catch (e) { text += " " + String(t.url || ""); }
      score = (_teamSim(sig[0], text) + _teamSim(sig[1], text)) / 2;
    }
    if (score > 0.05) matches.push({ tab: t, score });
  }
  matches.sort((a, b) => b.score - a.score);
  return matches.map((m) => m.tab);
}
function pickFixtureTab(list, payload) {
  const tabs = pickFixtureTabs(list, payload);
  return tabs[0] || null;
}
function pickSbTab(list, payload) {
  return pickFixtureTab(list, payload);
}

// Keep the working tabs "live": clear Chrome's auto-discard flag so it can never
// freeze/discard the live feeds or the SportyBet panel while they're in the
// background. (Timer throttling is disabled by the launcher's Chrome flags.)
function keepTabsLive() {
  try {
    chrome.tabs.query({ url: LIVE_MATCHES }, (tabs) => {
      for (const t of (tabs || [])) {
        try { chrome.tabs.update(t.id, { autoDiscardable: false }); } catch (e) {}
      }
    });
  } catch (e) {}
}
chrome.tabs.onUpdated.addListener((id, info) => { if (info && info.status === "complete") keepTabsLive(); });
chrome.tabs.onCreated.addListener(keepTabsLive);
chrome.runtime.onStartup.addListener(keepTabsLive);
keepTabsLive();

// Periodically drop the target site's HTTP cache so a long-running SPA can't
// accumulate a bloated disk cache. CacheStorage (service-worker caches) is left
// alone: wiping it mid-load stalls PWA-backed sites. Cookies/localStorage are
// NOT touched, so the session stays logged in. Note: never clear at the top
// level — the MV3 service worker wakes on tab updates, so a startup clear would
// nuke the cache of the very page that is loading.
const CACHE_ORIGINS = [
  "https://www.sportybet.com",
  "https://sportybet.com",
  "https://www.football.com",
  "https://football.com",
  "https://www.bet365.com",
  "https://bet365.com",
  "https://www.betano.ng",
  "https://betano.ng",
  "https://www.betano.com",
  "https://betano.com",
  "https://www.betano.com.gh",
  "https://betano.com.gh",
  "https://www.betano.com.mx",
  "https://betano.com.mx",
  "https://www.betano.ca",
  "https://betano.ca",
  "https://www.betano.pt",
  "https://betano.pt",
  "https://www.betano.de",
  "https://betano.de",
  "https://www.betano.co",
  "https://betano.co",
  "https://www.betano.pe",
  "https://betano.pe",
  "https://www.betano.cz",
  "https://betano.cz",
  "https://www.betano.dk",
  "https://betano.dk",
  "https://www.betano.bg",
  "https://betano.bg",
  "https://www.betano.bet.br",
  "https://betano.bet.br",
  "https://www.betano.bet.ar",
  "https://betano.bet.ar",
  "https://www.betano.bet",
  "https://betano.bet",
  "https://www.betano.be",
  "https://betano.be",
  "https://www.betano.ro",
  "https://betano.ro",
  "https://www.betano.gr",
  "https://betano.gr",
  "https://www.betano.it",
  "https://betano.it",
  "https://www.betano.cl",
  "https://betano.cl",
  "https://www.betano.ec",
  "https://betano.ec",
  "https://www.betanosports.be",
  "https://betanosports.be",
  "https://www.betanosports.com",
  "https://betanosports.com"
];
function clearSiteCache(callback) {
  try {
    chrome.browsingData.remove(
      { origins: CACHE_ORIGINS },
      { cache: true },
      () => {
        if (chrome.runtime.lastError) {}
        if (typeof callback === "function") callback();
      }
    );
  } catch (e) {
    if (typeof callback === "function") callback();
  }
}
chrome.alarms.create("sbfb-cache-clear", { periodInMinutes: 15 });
chrome.alarms.onAlarm.addListener((a) => { if (a && a.name === "sbfb-cache-clear") clearSiteCache(); });

// ---------- Structured event log ----------
// Fixed schema + levels + correlation ids. `debug` is gated by the persisted
// `sbfbDebug` flag; info/warn/error are low-volume and always recorded.
// Records live in chrome.storage.session (transient, no disk churn) behind a
// single in-memory writer, so concurrent emits cannot lose lines.
const LOG_KEY = "sbfbLog";
const LOG_MAX = 300;
let _logArr = [];
let _logReady = false;
let _logTimer = 0;
let _debug = false;

function loadDebug() {
  try {
    chrome.storage.local.get({ sbfbDebug: false }, (r) => { _debug = !!(r && r.sbfbDebug); });
  } catch (e) {}
}
function loadLog() {
  try {
    chrome.storage.session.get({ [LOG_KEY]: [] }, (r) => {
      const stored = Array.isArray(r && r[LOG_KEY]) ? r[LOG_KEY] : [];
      // Keep anything emitted while the async load was in flight.
      _logArr = stored.concat(_logArr);
      if (_logArr.length > LOG_MAX) _logArr.splice(0, _logArr.length - LOG_MAX);
      _logReady = true;
      scheduleLogFlush();
    });
  } catch (e) { _logReady = true; }
}
function scheduleLogFlush() {
  if (_logTimer) return;
  _logTimer = setTimeout(() => {
    _logTimer = 0;
    try { chrome.storage.session.set({ [LOG_KEY]: _logArr }); } catch (e) {}
  }, 500);
}
function emit(level, event, fields) {
  if (level === "debug" && !_debug) return null;
  const rec = Object.assign({ ts: Date.now(), iso: new Date().toISOString(), level, event }, fields || {});
  try { console.log("[Sportly]", JSON.stringify(rec)); } catch (e) {}
  _logArr.push(rec);
  if (_logArr.length > LOG_MAX) _logArr.splice(0, _logArr.length - LOG_MAX);
  if (_logReady) scheduleLogFlush();
  return rec;
}
function setDebug(v) {
  _debug = !!v;
  try { chrome.storage.local.set({ sbfbDebug: _debug }); } catch (e) {}
  emit("info", "log.debug", { enabled: _debug });
}
function newLockId() {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return "lk-" + crypto.randomUUID();
  } catch (e) {}
  return "lk-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}
loadDebug();
loadLog();
try {
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === "local" && ch.sbfbDebug) _debug = !!ch.sbfbDebug.newValue;
  });
} catch (e) {}

function relayGoal(payload) {
  chrome.tabs.query({ url: SB_MATCHES }, (tabs) => {
    const targets = pickFixtureTabs(tabs || [], payload);
    if (!targets.length) {
      return;
    }
    for (const target of targets) {
      try { chrome.tabs.sendMessage(target.id, { type: "GOAL_ALERT", ...payload }, () => void chrome.runtime.lastError); } catch (e) {}
    }
    // Bring the best matching tab to the front so the operator is ready.
    try {
      const target = targets[0];
      chrome.tabs.update(target.id, { active: true });
      if (target.windowId != null) chrome.windows.update(target.windowId, { focused: true });
    } catch (e) {}
  });
}

function describe(payload) {
  const s = payload && payload.score ? payload.score : "";
  const m = payload && payload.match ? payload.match : "live match";
  return `${m}${s ? "  " + s : ""}`.trim();
}

// Clock-only relay: no notification, no tab focus — just keep SportyBet's
// clock comparison fresh.
function relayClock(payload) {
  chrome.tabs.query({ url: SB_MATCHES }, (tabs) => {
    const targets = pickFixtureTabs(tabs || [], payload);
    for (const target of targets) {
      try { chrome.tabs.sendMessage(target.id, { type: "CLOCK_ALERT", ...payload }, () => void chrome.runtime.lastError); } catch (e) {}
    }
  });
}

function relayOddsLock(payload) {
  const id = payload.id || "";
  chrome.tabs.query({ url: SB_MATCHES }, (tabs) => {
    const list = tabs || [];
    const targets = pickFixtureTabs(list, payload);
    if (!targets.length) {
      const reason = fixtureNameTokens(payload).length < 2 ? "fixture_unparsed" : "no_tab_match";
      emit("warn", "odds_lock.no_route", {
        id,
        reason,
        openTabs: list.length,
        fixture: payload.match || "",
        home: payload.home || "",
        away: payload.away || ""
      });
      return;
    }
    const delivered = [];
    for (const target of targets) {
      let ok = true;
      try { chrome.tabs.sendMessage(target.id, { type: "ODDS_LOCK_ALERT", ...payload }, () => { if (chrome.runtime.lastError) ok = false; }); } catch (e) { ok = false; }
      delivered.push({ tabId: target.id, ok, title: target.title || "" });
      if (payload.confirm) {
        try {
          chrome.tabs.update(target.id, { active: true });
          if (target.windowId != null) chrome.windows.update(target.windowId, { focused: true });
        } catch (e) {}
      }
    }
    emit("info", "odds_lock.dispatch", { id, count: targets.length, tabs: delivered });
  });
}

// Dummy keep-alive relay: keeps communication pipe and service worker warm
// without triggering alerts, tab focus, or bet placement ("GO").
function relayDummy(payload) {
  chrome.tabs.query({ url: SB_MATCHES }, (tabs) => {
    const list = tabs || [];
    for (const t of list) {
      try {
        chrome.tabs.sendMessage(t.id, { type: "DUMMY_ALERT", dummy: true, ...payload }, () => void chrome.runtime.lastError);
      } catch (e) {}
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "BETANO_DUMMY" || msg.type === "DUMMY_PING") {
    const payload = {
      source: msg.source || "betano-keepalive",
      match: msg.match || "",
      home: msg.home || "",
      away: msg.away || "",
      dummy: true,
      at: Date.now(),
    };
    relayDummy(payload);
    sendResponse({ ok: true, relayed: true, dummy: true });
    return true;
  }
  if (msg.type === "BETANO_ODDS_LOCK") {
    const id = msg.id || newLockId();
    const payload = {
      id,
      source: msg.source || "betano-odds-lock",
      match: msg.match || "",
      home: msg.home || "",
      away: msg.away || "",
      confirm: !!msg.confirm,
      at: Date.now(),
    };
    emit("info", "odds_lock.received", {
      id,
      source: payload.source,
      confirm: payload.confirm,
      match: payload.match,
      home: payload.home,
      away: payload.away
    });
    if (!payload.confirm) emit("debug", "odds_lock.confirm_disabled", { id });
    relayOddsLock(payload);
    sendResponse({ ok: true, relayed: true, id });
    return true;
  }
  if (msg.type === "ODDS_LOCK_RESULT") {
    const id = msg.id || "";
    const placed = !!msg.placed;
    const reason = msg.reason || (placed ? "confirmed" : "no reason reported");
    emit(placed ? "info" : "warn", "odds_lock.result", {
      id,
      placed,
      stage: msg.stage || "",
      reason,
      match: msg.match || ""
    });
    sendResponse({ ok: true });
    return true;
  }
  if (msg.type === "SB_LOG_DUMP") {
    sendResponse({ ok: true, log: _logArr.slice() });
    return true;
  }
  if (msg.type === "SB_SET_DEBUG") {
    setDebug(!!msg.enabled);
    sendResponse({ ok: true, debug: _debug });
    return true;
  }
  if (msg.type === "SB_GET_DEBUG") {
    sendResponse({ ok: true, debug: _debug });
    return true;
  }
  if (msg.type === "BET365_CLOCK" || msg.type === "BETANO_CLOCK") {
    relayClock({
      match: msg.match || "",
      home: msg.home || "",
      away: msg.away || "",
      timer: msg.timer || "",
      sec: msg.sec,
      source: msg.source || (msg.type === "BETANO_CLOCK" ? "betano" : "bet365"),
      at: Date.now(),
    });
    sendResponse({ ok: true, relayed: true });
    return true;
  }
  if (msg.type === "BET365_GOAL" || msg.type === "BETANO_GOAL" || msg.type === "TEST_GOAL") {
    const isBetano = msg.type === "BETANO_GOAL" || (msg.source && String(msg.source).includes("betano"));
    const payload = {
      source: msg.source || (sender && sender.tab ? sender.tab.url : (isBetano ? "betano" : "bet365")),
      match: msg.match || "",
      score: msg.score || "",
      side: msg.side || "",
      home: msg.home || "",
      away: msg.away || "",
      at: Date.now(),
    };
    relayGoal(payload);
    sendResponse({ ok: true, relayed: true });
    return true;
  }
  if (msg.type === "TAB_CROSS_STRIKE") {
    chrome.tabs.query({ url: SB_MATCHES }, (tabs) => {
      const list = tabs || [];
      for (const t of list) {
        if (sender && sender.tab && t.id === sender.tab.id) continue;
        try {
          chrome.tabs.sendMessage(t.id, { type: "EXECUTE_STRIKE", team: msg.team }, () => void chrome.runtime.lastError);
          if (msg.focus !== false) {
            chrome.tabs.update(t.id, { active: true });
            if (t.windowId != null) chrome.windows.update(t.windowId, { focused: true });
          }
        } catch (e) {}
      }
    });
    sendResponse({ ok: true, relayed: true });
    return true;
  }
  if (msg.type === "TAB_CROSS_ATTACK") {
    chrome.tabs.query({ url: SB_MATCHES }, (tabs) => {
      const list = tabs || [];
      for (const t of list) {
        if (sender && sender.tab && t.id === sender.tab.id) continue;
        try {
          chrome.tabs.sendMessage(t.id, { type: "EXECUTE_ATTACK", team: msg.team }, () => void chrome.runtime.lastError);
          if (msg.focus !== false) {
            chrome.tabs.update(t.id, { active: true });
            if (t.windowId != null) chrome.windows.update(t.windowId, { focused: true });
          }
        } catch (e) {}
      }
    });
    sendResponse({ ok: true, relayed: true });
    return true;
  }
  if (msg.type === "OPEN_BETANO_MATCH") {
    const tokens = fixtureNameTokens(msg);
    const home = String(msg.home || tokens[0] || "").trim().slice(0, 120);
    const away = String(msg.away || tokens[1] || "").trim().slice(0, 120);
    const match = String(msg.match || (home && away ? `${home} vs ${away}` : "")).trim().slice(0, 240);
    if (!home || !away) {
      sendResponse({ ok: false, error: "missing_fixture" });
      return true;
    }
    const resolveOrigin = (raw) => {
      try {
        const u = new URL(String(raw || "https://www.betano.ng/"));
        const host = u.hostname.toLowerCase();
        const ok = BETANO_MATCHES.some((pat) => {
          const d = pat.replace(/^https:\/\/(\*\.)?/, "").replace(/\/\*$/, "").toLowerCase();
          return host === d || host.endsWith("." + d);
        });
        return ok ? `https://${host}` : "https://www.betano.ng";
      } catch (_) {
        return "https://www.betano.ng";
      }
    };
    const payload = { home, away, match, ts: Date.now() };
    chrome.storage.local.get({ sportlyBetanoBaseUrl: "https://www.betano.ng/" }, (res) => {
      const origin = resolveOrigin(res && res.sportlyBetanoBaseUrl);
      const url = `${origin}/live/#sportly_find=${encodeURIComponent(JSON.stringify(payload))}`;
      try {
        chrome.tabs.create({ url, active: true }, (tab) => {
          if (chrome.runtime.lastError || !tab || tab.id == null) {
            sendResponse({ ok: false, error: "tab_create_failed" });
            return;
          }
          try { chrome.tabs.update(tab.id, { autoDiscardable: false }); } catch (_) {}
          try { chrome.storage.local.set({ [`sportlyPendingBetanoFind_${tab.id}`]: payload }); } catch (_) {}
          sendResponse({ ok: true, tabId: tab.id, url });
        });
      } catch (_) {
        sendResponse({ ok: false, error: "tab_create_failed" });
      }
    });
    return true;
  }
  if (msg.type === "GET_PENDING_BETANO_FIND") {
    const tabId = sender && sender.tab && sender.tab.id;
    if (tabId == null) {
      sendResponse({ ok: false, payload: null });
      return true;
    }
    const key = `sportlyPendingBetanoFind_${tabId}`;
    chrome.storage.local.get({ [key]: null }, (res) => {
      const payload = res && res[key] ? res[key] : null;
      if (msg.clear && payload) {
        try { chrome.storage.local.remove(key); } catch (_) {}
      }
      sendResponse({ ok: true, payload });
    });
    return true;
  }
  if (msg.type === "FORCE_CLEAR_CACHE" || msg.type === "CLEAR_SITE_CACHE") {
    clearSiteCache(() => {
      sendResponse({ ok: true, cleared: true });
    });
    return true;
  }
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get({ sbfbCfg: null }, (r) => {
    if (!r || !r.sbfbCfg) {
      chrome.storage.local.set({
        sbfbCfg: { selector: "", match: "", enabled: true },
      });
    }
  });
});
