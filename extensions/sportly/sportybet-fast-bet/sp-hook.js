/* MAIN-world hook: the site's own AES session key is created inside the app and
 * never exposed. Wrap CryptoJS.AES.encrypt (window.CryptoJS is global) so the
 * key can be forwarded to the isolated content script, which then mints a
 * transId bound to that exact key. */
(() => {
  "use strict";
  let last = "";
  try {
    const saved = sessionStorage.getItem("sportly_sp_key");
    if (saved) {
      last = saved;
      window.postMessage({ source: "sportly-sp-hook", type: "SP_KEY", key: saved }, location.origin);
    }
  } catch (_) {}

  const install = () => {
    const C = window.CryptoJS;
    if (!C || !C.AES || C.AES.__sportlyHooked) return !!C && !!C.AES;
    const orig = C.AES.encrypt;
    C.AES.encrypt = function (msg, key) {
      try {
        const k = key && key.toString ? key.toString(C.enc.Base64) : "";
        if (k && k !== last) {
          last = k;
          try { sessionStorage.setItem("sportly_sp_key", k); } catch (_) {}
          window.postMessage({ source: "sportly-sp-hook", type: "SP_KEY", key: k }, location.origin);
        }
      } catch (_) {}
      return orig.apply(this, arguments);
    };
    C.AES.__sportlyHooked = true;
    return true;
  };
  if (install()) return;
  const t = setInterval(() => { if (install()) clearInterval(t); }, 100);
  setTimeout(() => clearInterval(t), 120000);
})();
