(() => {
  "use strict";
  let native = false;
  const listeners = new Set();
  const readyListeners = new Set();
  const types = { BETANO_GOAL: "GOAL_ALERT", BETANO_CLOCK: "CLOCK_ALERT", BETANO_ODDS_LOCK: "ODDS_LOCK_ALERT" };
  // Master/follower sync actions (and role-agnostic AUX_PICK / AUX_SYNC_REQ)
  // relayed panel-to-panel by the Feather host. Identical in the SportyBet and
  // football.com extensions; the host relays only to other panels on the SAME
  // platform domain and re-checks this whitelist against the sender panel's
  // actual WebView URL.
  const SYNC_ACTIONS = new Set([
    "API_ORDER", "STRIKE", "ATTACK", "DANGEROUS", "CONFIRM", "RESET",
    "SELECT_OUTCOME", "DESELECT_OUTCOME", "STAKE", "PLACE", "MIRROR_CONFIRM",
    "CONFIRM_CANCEL", "BIND_MARKET", "CONFIG", "TELEMETRY",
    "AUX_PICK", "AUX_SYNC_REQ"
  ]);
  window.addEventListener("message", event => {
    if (event.source !== window || !event.data) return;
    if (event.data.source === "sportly-native-ready") {
      if (!native) {
        native = true;
        for (const cb of readyListeners) {
          try { cb(); } catch (_) {}
        }
        readyListeners.clear();
      }
    }
    if (event.data.source === "sportly-native-sync-receive") {
      // Master -> follower sync action relayed panel-to-panel by the Feather
      // host. This deliberately bypasses the fixture-name filter applied to
      // goal signals: an API_ORDER payload carries the full selection
      // (event/market/outcome), so a follower panel does not need the game
      // page open to act on it.
      const packet = event.data.payload;
      if (!packet || !SYNC_ACTIONS.has(packet.action) || !packet.payload) return;
      for (const listener of listeners) {
        listener({
          type: "SYNC_ACTION",
          action: packet.action,
          payload: packet.payload,
          origin: packet.origin || "master panel",
          nativeSync: true
        });
      }
      return;
    }
    if (event.data.source === "sportly-native-find-match") {
      const payload = event.data.payload;
      if (!payload || typeof payload !== "object") return;
      for (const listener of listeners) {
        listener({ ...payload, type: "FIND_BETANO_MATCH", nativeRelay: true });
      }
      return;
    }
    if (event.data.source !== "sportly-native-receive") return;
    const payload = event.data.payload;
    if (!payload || !types[payload.type]) return;
    for (const listener of listeners) listener({ ...payload, type: types[payload.type], nativeRelay: true });
  });
  window.SportlyNativeRelay = {
    sendMessage(message, callback) {
      if (native && types[message.type]) {
        window.postMessage({ source: "sportly-native-send", payload: message }, location.origin);
        if (callback) callback();
      } else chrome.runtime.sendMessage(message, callback);
    },
    // Panel -> other Feather panels on the same platform, via the host relay.
    // Returns false when not running inside Feather (plain Chrome), so
    // callers can fall back to the WebSocket sync hub.
    sendSyncAction(packet) {
      if (!native || !packet || !SYNC_ACTIONS.has(packet.action) || !packet.payload) return false;
      window.postMessage({ source: "sportly-native-sync-send", payload: packet }, location.origin);
      return true;
    },
    openBetano(fixture, callback) {
      if (!fixture || typeof fixture !== "object") return false;
      if (native) {
        window.postMessage({ source: "sportly-native-open-betano", payload: fixture }, location.origin);
        if (callback) callback({ ok: true, native: true });
        return true;
      }
      chrome.runtime.sendMessage({ type: "OPEN_BETANO_MATCH", ...fixture }, callback);
      return true;
    },
    isNative() { return native; },
    onReady(cb) {
      if (typeof cb !== "function") return;
      if (native) { try { cb(); } catch (_) {} }
      else readyListeners.add(cb);
    },
    addListener(listener) {
      listeners.add(listener);
      chrome.runtime.onMessage.addListener(listener);
    }
  };
  window.postMessage({ source: "sportly-native-probe" }, location.origin);
})();
