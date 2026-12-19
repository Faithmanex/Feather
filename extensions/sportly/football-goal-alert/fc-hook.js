/* MAIN-world hook: the site's own AES session key is created inside the app and
 * never exposed. Capture it from either CryptoJS.AES.encrypt (legacy builds) or
 * Web Crypto's SubtleCrypto.importKey (current builds), then forward it to the
 * isolated content script, which mints a transId bound to that exact key. */
(() => {
  "use strict";
  let last = "";
  const publish = (k) => {
    if (!k || k === last) return;
    last = k;
    try {
      sessionStorage.setItem("sportly_fc_key", k);
      sessionStorage.setItem("sportly_sp_key", k);
    } catch (_) {}
    try {
      window.postMessage({ source: "sportly-fc-hook", type: "FC_KEY", key: k }, location.origin);
    } catch (_) {}
  };

  try {
    const saved = sessionStorage.getItem("sportly_fc_key") || sessionStorage.getItem("sportly_sp_key");
    if (saved) {
      last = saved;
      window.postMessage({ source: "sportly-fc-hook", type: "FC_KEY", key: saved }, location.origin);
    }
  } catch (_) {}

  // Web Crypto path: the app imports the raw 16-byte AES key for every
  // request. Capture it before the key becomes an opaque CryptoKey.
  try {
    const proto = Object.getPrototypeOf(window.crypto.subtle);
    const origImport = proto && proto.importKey;
    if (origImport && !proto.__sportlyImportHooked) {
      proto.importKey = function (format, keyData, algorithm, extractable, usages) {
        try {
          if (format === "raw" && keyData && keyData.byteLength === 16 &&
              algorithm && /aes/i.test(String(algorithm.name || algorithm))) {
            const bytes = new Uint8Array(keyData);
            let s = "";
            for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
            publish(btoa(s));
          }
        } catch (_) {}
        return origImport.apply(this, arguments);
      };
      proto.__sportlyImportHooked = true;
    }
  } catch (_) {}

  let _C = window.CryptoJS;
  const install = () => {
    const C = _C || window.CryptoJS;
    if (!C || !C.AES || C.AES.__sportlyHooked) return !!C && !!C.AES;
    const wrap = (name) => {
      const orig = C.AES[name];
      if (!orig || orig.__sportlyKeyHooked) return;
      C.AES[name] = function (msg, key) {
        try {
          const k = key && key.toString ? key.toString(C.enc.Base64) : "";
          publish(k);
        } catch (_) {}
        return orig.apply(this, arguments);
      };
      C.AES[name].__sportlyKeyHooked = true;
    };
    wrap("encrypt");
    wrap("decrypt");
    C.AES.__sportlyHooked = true;
    return true;
  };

  // Catch the exact moment the app assigns window.CryptoJS (bundlers often do
  // this synchronously, before a polling interval could install the wrapper).
  try {
    Object.defineProperty(window, "CryptoJS", {
      configurable: true,
      get() { return _C; },
      set(v) { _C = v; try { install(); } catch (_) {} }
    });
  } catch (_) {}

  if (!install()) {
    const t = setInterval(() => { if (install()) clearInterval(t); }, 100);
    setTimeout(() => clearInterval(t), 120000);
  }
})();
