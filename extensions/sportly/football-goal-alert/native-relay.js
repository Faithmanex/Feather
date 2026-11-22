(() => {
  "use strict";
  let native = false;
  const listeners = new Set();
  const types = { BETANO_GOAL: "GOAL_ALERT", BETANO_CLOCK: "CLOCK_ALERT", BETANO_ODDS_LOCK: "ODDS_LOCK_ALERT" };
  window.addEventListener("message", event => {
    if (event.source !== window || !event.data) return;
    if (event.data.source === "sportly-native-ready") native = true;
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
    addListener(listener) {
      listeners.add(listener);
      chrome.runtime.onMessage.addListener(listener);
    }
  };
  window.postMessage({ source: "sportly-native-probe" }, location.origin);
})();
