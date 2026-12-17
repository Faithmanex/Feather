(() => {
  "use strict";
  let native = false;
  const listeners = new Set();
  const types = { BETANO_GOAL: "GOAL_ALERT", BETANO_CLOCK: "CLOCK_ALERT", BETANO_ODDS_LOCK: "ODDS_LOCK_ALERT" };
  window.addEventListener("message", event => {
    if (event.source !== window || !event.data) return;
    if (event.data.source === "sportly-native-ready") native = true;
    if (event.data.source === "sportly-native-sync-receive") {
      // Master -> follower sync action relayed panel-to-panel by the Feather
      // host. This deliberately bypasses the fixture-name filter applied to
      // goal signals: an API_ORDER payload carries the full selection
      // (event/market/outcome), so a follower panel does not need the game
      // page open to act on it.
      const packet = event.data.payload;
      if (!packet || packet.action !== "API_ORDER" || !packet.payload) return;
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
    // Master -> other Feather panels, via the host relay. Returns false when
    // not running inside Feather (plain Chrome), so callers can fall back to
    // the WebSocket sync hub.
    sendSyncAction(packet) {
      if (!native || !packet || packet.action !== "API_ORDER") return false;
      window.postMessage({ source: "sportly-native-sync-send", payload: packet }, location.origin);
      return true;
    },
    isNative() { return native; },
    addListener(listener) {
      listeners.add(listener);
      chrome.runtime.onMessage.addListener(listener);
    }
  };
  window.postMessage({ source: "sportly-native-probe" }, location.origin);
})();
