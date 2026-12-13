/* ============================================================================
 * Sportly SB Fast Bet - Cipher session and encryption (sb-api-session.js)
 * ==========================================================================*/
(() => {
  "use strict";

  if (typeof window !== "undefined" && window !== window.top) return;

  const SB = window.SportlySB = window.SportlySB || {};
  const { S } = SB;

  const API_MOD = "c207d6f2db3fa03c7545b7e73d97550f30ef5c3019c4ba5f303fe7b1d2059c22eebde8a8cbd87310e91f84f7ecf697d365dfdb7ad5522b6fb185ea33281cf456ed845320a2e59cbaf507b1741554a478f7c21e06996018a20f00b0baffc65aeeb3b36193f6992b0f240ce84bce3bc07a4187d5ba5c5543884a6b624aab0507cf";
  // SportyBet can retire a pre-minted transId well before the page key changes.
  // Keep the warm-session speed benefit without holding one long enough to go stale.
  const API_SESSION_MS = 90 * 1000;
  // Renew while idle, ahead of the hard expiry.
  const API_WARM_MS = 75 * 1000;
  const API_HDRS = SB.API_HDRS = { clientid: "wap", operid: "2", platform: "wap" };

  // The page's own AES key, forwarded by sp-hook.js (MAIN world). Every transId
  // is bound to this key, so the session must be re-minted whenever it changes.
  window.addEventListener("message", (e) => {
    if (!e || !e.data || e.data.source !== "sportly-sp-hook") return;
    if (e.data.type !== "SP_KEY" || !e.data.key) return;
    const k = String(e.data.key);
    try { sessionStorage.setItem("sportly_sp_key", k); } catch (_) {}
    try { chrome.storage.local.set({ sbfbApiKeyB64: k }); } catch (_) {}
    if (k === S._apiKeyB64) return;
    S._apiKeyB64 = k;
    S._apiSess = null;
    // New page key invalidates every minted transId — warm a fresh one now.
    if (typeof SB.scheduleApiWarm === "function") SB.scheduleApiWarm();
  });

  try {
    chrome.storage.local.get({ sbfbApiKeyB64: "" }, (r) => {
      if (r && r.sbfbApiKeyB64 && !S._apiKeyB64) {
        S._apiKeyB64 = String(r.sbfbApiKeyB64);
        try { sessionStorage.setItem("sportly_sp_key", S._apiKeyB64); } catch (_) {}
      }
    });
  } catch (_) {}

  const b64enc = (u8) => {
    let s = "";
    for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
  };
  const b64dec = (s) => {
    const raw = atob(s);
    const u8 = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i);
    return u8;
  };
  function modPow(b, e, m) {
    let r = 1n, x = b % m;
    while (e > 0n) { if (e & 1n) r = (r * x) % m; x = (x * x) % m; e >>= 1n; }
    return r;
  }
  // RSAES-PKCS1-v1_5 (0x00 02 PS 00 M), the only block WebCrypto cannot do.
  function rsaWrap(text) {
    const n = BigInt("0x" + API_MOD);
    const k = 128;
    const msg = new TextEncoder().encode(text);
    const psLen = k - msg.length - 3;
    if (psLen < 8) throw new Error("RSA message too long");
    const em = new Uint8Array(k);
    em[1] = 2;
    const rnd = crypto.getRandomValues(new Uint8Array(psLen));
    for (let i = 0; i < psLen; i++) em[2 + i] = rnd[i] || 1;
    em.set(msg, 3 + psLen);
    let m = 0n;
    for (let i = 0; i < k; i++) m = (m << 8n) | BigInt(em[i]);
    let c = modPow(m, 65537n, n);
    const out = new Uint8Array(k);
    for (let i = k - 1; i >= 0; i--) { out[i] = Number(c & 255n); c >>= 8n; }
    return b64enc(out);
  }

  let sessionTask = null;
  let sessionTaskKey = "";
  SB.warmApiSession = () => SB.apiSession().catch(() => null);

  SB.apiSession = function apiSession(timing) {
    const key = S._apiKeyB64 || "";
    if (S._apiSess && S._apiSess.keyB64 === key && Date.now() - S._apiSess.at < API_SESSION_MS) {
      if (timing) timing.sessionSource = "cached";
      return Promise.resolve(S._apiSess);
    }
    if (sessionTask && sessionTaskKey === key) {
      if (timing) timing.sessionSource = "in progress";
      return sessionTask;
    }
    if (timing) timing.sessionSource = "fresh";
    sessionTaskKey = key;
    const task = createApiSession().finally(() => {
      if (sessionTask === task) sessionTask = null;
    });
    sessionTask = task;
    return task;
  };

  // ---------- Keep-warm loop for the one-use transId ----------
  // Without this the cached session is only replaced after an order or when it
  // expires on use, so an idle HUD holds a transId the server has already
  // retired — the order then comes back "unable to read request".
  let warmTimer = null;
  function scheduleApiWarm(delay) {
    if (warmTimer) { clearTimeout(warmTimer); warmTimer = null; }
    warmTimer = setTimeout(runApiWarm, Math.max(0, delay == null ? API_WARM_MS : delay));
  }
  SB.scheduleApiWarm = () => scheduleApiWarm(0);

  async function runApiWarm() {
    warmTimer = null;
    if (S._apiBusy) { scheduleApiWarm(5000); return; }
    const key = S._apiKeyB64 || "";
    const age = (S._apiSess && S._apiSess.keyB64 === key) ? Date.now() - S._apiSess.at : Infinity;
    if (age >= 0 && age < API_WARM_MS - 1500) { scheduleApiWarm(API_WARM_MS - age); return; }
    S._apiSess = null;
    try {
      await SB.apiSession();
      if (typeof SB.slog === "function") SB.slog("debug", "api.session.warmed", { intervalMs: API_WARM_MS });
      scheduleApiWarm(API_WARM_MS);
    } catch (e) {
      if (typeof SB.slog === "function") SB.slog("debug", "api.session.warm-failed", { error: String(e && e.message || e) });
      scheduleApiWarm(15000);
    }
  }
  scheduleApiWarm(0);

  async function createApiSession() {
    if (!S._apiKeyB64) {
      try { S._apiKeyB64 = sessionStorage.getItem("sportly_sp_key") || ""; } catch (_) {}
      if (!S._apiKeyB64) {
        try {
          const r = await new Promise((res) => chrome.storage.local.get({ sbfbApiKeyB64: "" }, res));
          if (r && r.sbfbApiKeyB64) S._apiKeyB64 = String(r.sbfbApiKeyB64);
        } catch (_) {}
      }
    }
    if (!S._apiKeyB64) throw new Error("cipher key not captured yet — log in / reload the page");
    const keyB64 = S._apiKeyB64;
    const key = b64dec(keyB64);
    if (key.length !== 16) throw new Error("captured cipher key is not 16 bytes");
    const res = await fetch("/api/ng/base/cipher", {
      method: "POST", credentials: "include",
      headers: { ...API_HDRS, "content-type": "text/plain" },
      body: rsaWrap("password=" + encodeURIComponent(keyB64))
    });
    const j = await res.json().catch(() => null);
    if (!j || j.bizCode !== 10000 || !j.data || !j.data.transId) {
      throw new Error("cipher failed: " + ((j && j.message) || res.status));
    }
    if (S._apiKeyB64 !== keyB64) throw new Error("cipher key changed during preparation; session discarded");
    S._apiSess = { key, keyB64, transId: j.data.transId, at: Date.now() };
    return S._apiSess;
  };

  SB.apiEncrypt = async function apiEncrypt(key, plain) {
    const iv = crypto.getRandomValues(new Uint8Array(16));
    const ck = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["encrypt"]);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, ck, new TextEncoder().encode(plain)));
    const out = new Uint8Array(16 + ct.length);
    out.set(iv); out.set(ct, 16);
    return b64enc(out);
  };

  SB.apiDecrypt = async function apiDecrypt(key, text) {
    const buf = b64dec(text);
    const ck = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name: "AES-CBC", iv: buf.slice(0, 16) }, ck, buf.slice(16));
    return new TextDecoder().decode(pt);
  };

})();
