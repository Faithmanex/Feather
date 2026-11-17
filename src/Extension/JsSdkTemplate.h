#pragma once

#include <string_view>

namespace Feather {

// JavaScript SDK template.
// %1$s is replaced with the 256-bit SESSION_SECRET hex string.
// %2$s is replaced with the user's automation extension script code.
constexpr std::wstring_view kJsSdkTemplate = LR"JS(
(() => {
  'use strict';
  const __FEATHER_SECRET = "%1$s";
  const postNative = window.chrome && window.chrome.webview && window.chrome.webview.postMessage 
    ? window.chrome.webview.postMessage.bind(window.chrome.webview) 
    : null;

  if (!postNative) {
    console.error("[FeatherExt] WebView2 IPC channel not available.");
    return;
  }

  let rpcCounter = 0;
  const pendingCallbacks = new Map();

  window.chrome.webview.addEventListener("message", (event) => {
    try {
      const msg = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      if (!msg || typeof msg.id === "undefined") return;

      const callback = pendingCallbacks.get(msg.id);
      if (callback) {
        pendingCallbacks.delete(msg.id);
        if (msg.error) {
          callback.reject(new Error(msg.error));
        } else {
          callback.resolve(msg.result);
        }
      }
    } catch (e) {
      console.error("[FeatherExt] Error handling IPC response:", e);
    }
  });

  function sendRpc(cmd, payload = {}) {
    return new Promise((resolve, reject) => {
      const id = ++rpcCounter;
      pendingCallbacks.set(id, { resolve, reject });
      postNative(JSON.stringify({ id, tok: __FEATHER_SECRET, cmd, ...payload }));
    });
  }

  const feather = Object.freeze({
    input: {
      click: (x, y) => sendRpc("mouse_click", { x: Math.round(x), y: Math.round(y) }),
      type: (selector, text) => sendRpc("key_type", { selector, text }),
      keyPress: (key) => sendRpc("key_press", { key })
    },
    db: {
      exec: (sql, params = []) => sendRpc("db_exec", { sql, params }),
      query: (sql, params = []) => sendRpc("db_query", { sql, params })
    },
    net: {
      fetch: (url, options = {}) => sendRpc("net_fetch", { url, options })
    },
    tab: {
      setRender: (visible) => sendRpc("set_render", { visible: Boolean(visible) }),
      clearState: () => sendRpc("clear_state", {})
    }
  });

  // --- USER EXTENSION SCRIPT INJECTED BELOW ---
  try {
%2$s
  } catch (err) {
    console.error("[FeatherExt] Extension execution error:", err);
  }
})();
)JS";

} // namespace Feather
