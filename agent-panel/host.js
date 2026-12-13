// Bridge to the native AgentHost (src/Agent/AgentHost.cpp).
//
// The host is deliberately dumb: it evaluates a script, passes a CDP command
// through, captures a preview or runs an app command. Everything about *what*
// to click lives in exec.js, so it can be read and changed without recompiling.

const pending = new Map();
let seq = 0;
const panelListeners = [];
const pairListeners = [];

if (window.chrome?.webview) {
  window.chrome.webview.addEventListener('message', (event) => {
    const msg = event.data || {};

    if (msg.type === 'agent:result') {
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      if (msg.ok) {
        waiter.resolve(msg.result);
      } else {
        waiter.reject(new Error(typeof msg.result === 'string' ? msg.result : JSON.stringify(msg.result)));
      }
      return;
    }

    if (msg.type === 'agent:panels') {
      for (const fn of panelListeners) fn(msg.panels);
    }
    if (msg.type === 'agent:pair-request') {
      for (const fn of pairListeners) fn(msg);
    }
  });
}

/** Call a host tool. Args are serialised here because the host hands them to
 *  simdjson as a string, never by reaching into the message. */
export function call(tool, args = {}) {
  if (!window.chrome?.webview) {
    return Promise.reject(new Error('Not running inside Feather: no host bridge.'));
  }
  return new Promise((resolve, reject) => {
    const id = `r${++seq}`;
    pending.set(id, { resolve, reject });
    window.chrome.webview.postMessage({ type: 'agent', id, tool, args: JSON.stringify(args) });
  });
}

/** Subscribe to the host's panel list. Fires immediately with the current one. */
export function onPanels(fn) {
  panelListeners.push(fn);
}

export function onPairRequest(fn) {
  pairListeners.push(fn);
}

export function sendPairResult(id, result) {
  window.chrome?.webview?.postMessage({
    type: 'agent:pair-result', id, result: JSON.stringify(result),
  });
}
