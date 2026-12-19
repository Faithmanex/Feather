#pragma once

#include <string>

namespace Feather {

constexpr wchar_t kSportlyBridgePart1[] = LR"JS((function () {
  "use strict";
  if (window.__featherSportly) return;
  window.__featherSportly = true;

  var H = window.chrome && window.chrome.webview ? window.chrome.webview : null;
  function post(msg) {
    if (!H) return;
    try { H.postMessage(msg); } catch (e) {}
  }
  // Connect the isolated extension world to the host's cross-profile relay.
  window.addEventListener("message", function (ev) {
    if (ev.source !== window || !ev.data || !H) return;
    if (ev.data.source === "sportly-native-probe") {
      window.postMessage({ source: "sportly-native-ready" }, location.origin);
    } else if (ev.data.source === "sportly-native-send" &&
               /(^|\.)(betano\.(ng|com|com\.gh|com\.mx|ca|pt|de|co|pe|cz|dk|bg|bet\.br|bet\.ar|bet|be|ro|gr|it|cl|ec)|betanosports\.(be|com))$/i.test(location.hostname)) {
      post({ type: "fixture_signal", payload: ev.data.payload });
    } else if (ev.data.source === "sportly-native-sync-send" &&
               /(^|\.)(sportybet|football)\.com$/.test(location.hostname)) {
      // Master panel -> host -> follower panels on the same platform
      // (API_ORDER and the other whitelisted sync actions). The host
      // re-checks the panel URL and action before relaying.
      post({ type: "sync_signal", payload: ev.data.payload });
    } else if (ev.data.source === "sportly-native-open-betano" &&
               /(^|\.)(sportybet|football)\.com$/i.test(location.hostname)) {
      post({ type: "open_betano", payload: ev.data.payload });
    }
  });
  if (H) H.addEventListener("message", function (ev) {
    if (ev.data && ev.data.type === "fixture_signal") {
      window.postMessage({ source: "sportly-native-receive", payload: ev.data.payload }, location.origin);
    } else if (ev.data && ev.data.type === "sync_signal") {
      window.postMessage({ source: "sportly-native-sync-receive", payload: ev.data.payload }, location.origin);
    } else if (ev.data && ev.data.type === "find_betano_match" &&
               /(^|\.)(betano\.(ng|com|com\.gh|com\.mx|ca|pt|de|co|pe|cz|dk|bg|bet\.br|bet\.ar|bet|be|ro|gr|it|cl|ec)|betanosports\.(be|com))$/i.test(location.hostname)) {
      window.postMessage({ source: "sportly-native-find-match", payload: ev.data.payload }, location.origin);
    }
  });
  var bigToastEl = null;
  var bigToastTimer = null;
  function bigToast(text, tone) {
    if (!bigToastEl) {
      bigToastEl = document.createElement("div");
      bigToastEl.id = "__featherSportlyToast";
      bigToastEl.setAttribute("role", "status");
      bigToastEl.setAttribute("aria-live", "assertive");
      bigToastEl.style.cssText =
        "position:fixed;left:50%;top:22%;transform:translate(-50%,-50%) scale(.9);" +
        "z-index:2147483647;pointer-events:none;min-width:300px;max-width:82vw;" +
        "padding:22px 34px;border-radius:18px;text-align:center;white-space:pre-line;" +
        "font:800 24px/1.25 'Segoe UI',system-ui,sans-serif;letter-spacing:.3px;" +
        "color:#03120a;background:#22c55e;border:2px solid rgba(255,255,255,.35);" +
        "box-shadow:0 24px 70px rgba(0,0,0,.65);opacity:0;" +
        "transition:opacity .18s ease,transform .18s ease;";
      (document.body || document.documentElement).appendChild(bigToastEl);
    }
    if (tone === "err") {
      bigToastEl.style.background = "#ef4444"; bigToastEl.style.color = "#fff";
    } else if (tone === "warn") {
      bigToastEl.style.background = "#f59e0b"; bigToastEl.style.color = "#1c1200";
    } else {
      bigToastEl.style.background = "linear-gradient(135deg,#22c55e,#16a34a)";
      bigToastEl.style.color = "#03120a";
    }
    bigToastEl.textContent = text;
    bigToastEl.style.opacity = "1";
    bigToastEl.style.transform = "translate(-50%,-50%) scale(1)";
    if (bigToastTimer) clearTimeout(bigToastTimer);
    bigToastTimer = setTimeout(function () {
      bigToastEl.style.opacity = "0";
      bigToastEl.style.transform = "translate(-50%,-50%) scale(.92)";
    }, 4500);
  }
  function txt(el) {
    if (!el) return "";
    return String(el.innerText || el.textContent || el.value || "").trim();
  }
  function visible(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    var s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
  }
  function parseMoney(s) {
    if (!s) return 0;
    var m = String(s).replace(/\s+/g, " ").match(/(?:NGN|N|\u20a6|\u20b9|\$)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
    if (!m) return 0;
    var v = Number(m[1].replace(/,/g, ""));
    return isFinite(v) ? v : 0;
  }
  function setVal(el, value) {
    if (!el) return false;
    try {
      var proto = Object.getPrototypeOf(el);
      var d = Object.getOwnPropertyDescriptor(proto, "value");
      if (d && d.set) d.set.call(el, value); else el.value = value;
    } catch (e) { el.value = value; }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Unidentified" }));
    return true;
  }
  function findBalance() {
    var sels = [
      "[data-op='betslip-multi-balance']",
      ".m-login-balance .m-balance",
      ".m-balance",
      "[class*='balance']",
      "[data-testid*='balance']",
      "[id*='balance']"
    ];
    for (var i = 0; i < sels.length; i++) {
      var list = document.querySelectorAll(sels[i]);
      for (var j = 0; j < list.length; j++) {
        var v = parseMoney(txt(list[j]));
        if (v > 0) return v;
      }
    }
    var m = (document.body ? document.body.innerText : "").match(/(?:NGN|N|\u20a6)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
    return m ? Number(m[1].replace(/,/g, "")) : 0;
  }
  function oddsList() {
    var out = [];
    var nodes = document.querySelectorAll("[data-op*='outcome'], [class*='outcome'], [class*='odd']");
    for (var i = 0; i < nodes.length; i++) {
      if (!visible(nodes[i])) continue;
      var t = txt(nodes[i]);
      var m = t.match(/\b([0-9]{1,2}\.[0-9]{2})\b/);
      if (!m) continue;
      var v = Number(m[1]);
      if (!(v >= 1.01 && v <= 1000)) continue;
      if (out.indexOf(v) < 0) out.push(v);
      if (out.length >= 3) break;
    }
    return out;
  }
  function currentOdds() {
    var list = oddsList();
    return list.length ? list[0] : 0;
  }
  function clickMatch(re, root) {
    var scope = root || document;
    var nodes = scope.querySelectorAll("button,[role=button],a,input[type=button],input[type=submit],[data-op]");
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!visible(el)) continue;
      var t = (txt(el) || el.value || "").toLowerCase();
      if (re.test(t)) {
        try { el.click(); } catch (e) { continue; }
        return { ok: true, text: t.slice(0, 60) };
      }
    }
    return { ok: false };
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function findInput(re) {
    var inputs = document.querySelectorAll("input");
    for (var i = 0; i < inputs.length; i++) {
      var el = inputs[i];
      if (!visible(el)) continue;
      var sig = ((el.name || "") + " " + (el.id || "") + " " + (el.type || "") + " " +
                 (el.placeholder || "") + " " + (el.getAttribute("autocomplete") || "")).toLowerCase();
      if (re.test(sig)) return el;
    }
    return null;
  }
  function fillCredentials(phone, password) {
    var phoneEl = findInput(/tel|phone|mobile|username|account|login/);
    var passEl = findInput(/password|pass/);)JS";
constexpr wchar_t kSportlyBridgePart2[] = LR"JS(
    if (!phoneEl || !passEl) return { ok: false, reason: "login fields not found" };
    setVal(phoneEl, phone);
    setVal(passEl, password);
    wait(120).then(function () {
      var r = clickMatch(/^(log ?in|sign ?in|login|submit|continue)$/i);
      if (!r.ok) clickMatch(/log ?in|sign ?in/i);
      post({ type: "event", event: "login_filled" });
    });
    return { ok: true };
  }
  function openSiteLogin() {
    // The two supported sites use different login controls. Click the site's
    // own visible Login/Sign In control, never the extension's subscription UI.
    var controls = document.querySelectorAll("a,button,[role='button'],[data-op*='login'],[class*='login'],[class*='Login'],span,div");
    for (var i = 0; i < controls.length; i++) {
      var el = controls[i];
      if (!visible(el) || el.closest("#sbfb-hud,#sbfb-auth-modal,#fpc-hud,#fpc-auth-modal")) continue;
      var href = el.getAttribute("href") || "";
      var label = txt(el).replace(/\s+/g, " ").trim();
      if (!/(?:^|\/)(?:log-?in|sign-?in)(?:[/?#]|$)/i.test(href) &&
          !/^(?:log\s?in|sign\s?in)$/i.test(label)) continue;
      try { el.click(); return true; } catch (e) {}
    }
    return false;
  }
  function selectFirstOutcome() {
    var sels = ["[data-op*='outcome']", ".m-outcome", "[class*='outcome']", "[class*='odd']", "button"];
    for (var i = 0; i < sels.length; i++) {
      var nodes = document.querySelectorAll(sels[i]);
      for (var j = 0; j < nodes.length; j++) {
        var el = nodes[j];
        if (!visible(el)) continue;
        var t = txt(el);
        if (!/\b[0-9]{1,2}\.[0-9]{2}\b/.test(t)) continue;
        try { el.click(); } catch (e) { continue; }
        return { ok: true, text: t.slice(0, 60) };
      }
    }
    return { ok: false, reason: "no outcome found" };
  }
  function placeBet(rules) {
    rules = rules || {};
    var r = clickMatch(/place\s*bet|placebet|bet\s*now|confirm\s*bet/i);
    if (!r.ok) return Promise.resolve({ ok: false, reason: "place bet button not found" });
    if (rules.directBet === false) {
      return Promise.resolve({ ok: true, staged: true });
    }
    return wait(260).then(function () {
      var c = clickMatch(/confirm|yes,?\s*place|place\s*bet|ok|continue/i);
      return c.ok ? { ok: true, confirmed: true } : { ok: false, reason: "confirm not found" };
    });
  }
  function cashOut() {
    var r = clickMatch(/cash\s*out|cashout/i);
    if (!r.ok) return Promise.resolve({ ok: false, reason: "cashout button not found" });
    return wait(220).then(function () {
      var c = clickMatch(/confirm|yes|ok|cash\s*out/i);
      return { ok: true, confirmed: c.ok };
    });
  }
  function inExtHud(el) {
    return !!(el && el.closest && el.closest("#sbfb-hud,#sbfb-auth-modal,#sbfb-auth-pill,#fpc-hud,#fpc-auth-modal,#fpc-auth-pill"));
  }
  function isAuxControl(el) {
    if (!el) return false;
    var cls = typeof el.className === "string" ? el.className : ((el.getAttribute && el.getAttribute("class")) || "");
    var sig = ((el.id || "") + " " + cls + " " +
               ((el.getAttribute && el.getAttribute("data-op")) || "") + " " +
               txt(el)).toLowerCase();
    return /\baux\b|clearaux|pickaux/.test(sig);
  }
  function clickSafe(list) {
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (!visible(el) || inExtHud(el) || isAuxControl(el)) continue;
      try { el.click(); return { ok: true }; } catch (e) {}
    }
    return null;
  }
  function resetSlip() {
    // Only target the sportsbook's own betslip controls; never click inside
    // extension HUDs or any Aux control (e.g. Clear Aux).
    var direct = document.querySelectorAll(
      "[data-op='betslip-clear-all'], [data-op*='betslip-clear'], " +
      "[data-op*='betslip'] [data-op*='remove'], [data-op*='betslip'] [data-op*='delete'], " +
      "[class*='betslip'] [class*='clear'], .m-betslip [class*='remove'], .m-betslip [class*='delete']"
    );
    var hit = clickSafe(direct);
    if (hit) return hit;
    var nodes = document.querySelectorAll("button,[role=button],a,input[type=button],input[type=submit],[data-op]");
    var re = /\bclear\s*(all|slip|betslip)\b|\bremove\s*all\b/i;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!visible(el) || inExtHud(el) || isAuxControl(el)) continue;
      var t = (txt(el) || el.value || "").toLowerCase();
      if (re.test(t)) {
        try { el.click(); return { ok: true, text: t.slice(0, 60) }; } catch (e) {}
      }
    }
    return { ok: false, reason: "betslip clear control not found" };
  }

  var rules = {};
  var pendingCreds = null;
  var resetTimer = null;

  function extractFixture() {
    var names = [];
    var els = document.querySelectorAll('[class*="team-name"], [data-op*="team-name"]');
    for (var i = 0; i < els.length; i++) {
      if (!visible(els[i])) continue;
      var t = txt(els[i]).replace(/\s+\d{1,2}$/, "").trim();
      if (t) names.push(t);
    }
    if (names.length >= 2 && names[0] !== names[1]) {
      return { home: names[0], away: names[1], match: names[0] + " vs " + names[1], url: location.href, title: document.title || "" };
    }
    var heading = document.querySelector('h1, [class*="match-title"], [class*="event-title"]');
    var rawTitle = (heading ? txt(heading) : (document.title || ""))
      .replace(/\s*[-|]\s*(?:SportyBet|football\.com).*$/i, "").trim();
    var m = rawTitle.match(/^(.+?)\s+(?:vs?\.?|\u2013|\u2014)\s+(.+)$/i);
    if (m) {
      return { home: m[1].trim(), away: m[2].trim(), match: m[1].trim() + " vs " + m[2].trim(), url: location.href, title: document.title || "" };
    }
    return { home: "", away: "", match: "", url: location.href, title: document.title || "" };
  }

  function status() {
    return {
      type: "status",
      url: location.href,
      title: document.title || "",
      balance: findBalance(),
      odds: currentOdds(),
      oddsList: oddsList(),
      at: Date.now()
    };
  }
  function reportStatus() { post(status()); }

  var suppressScrollUntil = 0;
  window.addEventListener("scroll", function () {
    if (Date.now() < suppressScrollUntil) return;
    post({ type: "scroll", y: window.scrollY || document.documentElement.scrollTop || 0 });
  }, { passive: true });

  var lastBalance = -1;
  var lastUrl = location.href;
  setInterval(function () {
    applyHudZoom();
    var b = findBalance();
    if (b !== lastBalance || location.href !== lastUrl) {
      lastBalance = b; lastUrl = location.href;
      reportStatus();
    }
  }, 1200);

  // Cash-out is one explicit toolbar action now ("Cash out all"); there are no
  // per-amount or per-percent cash-out rules to monitor in the page.
)JS";
constexpr wchar_t kSportlyBridgePart3[] = LR"JS(
  // Settings shared with the installed extensions. They read the same
  // localStorage keys at load, and the CustomEvent lets a running HUD adopt
  // them live, so one value governs every panel.
  function applyToolbarCfg(r) {
    var max = Number(r && r.maxStake) || 0;
    var min = Number(r && r.minStake) || 0;
    var profit = Number(r && r.profitCap) || 0;
    var rebet = r && typeof r.rebetEnabled === "boolean" ? r.rebetEnabled : null;
    var rebets = Number(r && r.maxRebets) || 0;
    try {
      if (max > 0) localStorage.setItem("sportly_max_stake", String(max));
      else localStorage.removeItem("sportly_max_stake");
      if (min > 0) localStorage.setItem("sportly_min_stake", String(min));
      else localStorage.removeItem("sportly_min_stake");
      if (profit > 0) localStorage.setItem("sportly_profit_cap", String(profit));
      else localStorage.removeItem("sportly_profit_cap");
      if (rebet !== null) localStorage.setItem("sportly_rebet", rebet ? "1" : "0");
      if (rebets > 0) localStorage.setItem("sportly_max_rebets", String(rebets));
    } catch (e) {}
    try {
      window.dispatchEvent(new CustomEvent("sportly:toolbar-cfg", { detail: {
        maxStake: max, minStake: min, profitCap: profit, rebetEnabled: rebet, maxRebets: rebets
      }}));
    } catch (e) {}
  }

  // ---- HUD zoom compensation ----------------------------------------------
  // A panel is often zoomed (set_zoom fit, or Ctrl+scroll) to show a whole
  // sportsbook page. Page zoom shrinks the extension's injected HUD with it,
  // which leaves an unreadable strip at 60-70%. The host pushes its ZoomFactor
  // here and the HUD counter-scales, so the panel chrome keeps a constant
  // on-screen size while the page around it scales normally.
  var pageZoom = 1;
  var HUD_IDS = ["sbfb-hud", "sbfb-auth-modal", "sbfb-auth-pill", "fpc-hud", "fpc-auth-modal", "fpc-auth-pill"];
  function hudScale() {
    var z = Number(pageZoom);
    if (!(z > 0)) z = 1;
    return Math.min(2.5, Math.max(0.5, 1 / z));
  }
  function applyHudZoom() {
    var k = hudScale();
    var v = Math.abs(k - 1) < 0.01 ? "" : String(k);
    for (var i = 0; i < HUD_IDS.length; i++) {
      var el = document.getElementById(HUD_IDS[i]);
      if (!el) continue;
      var isMainHud = HUD_IDS[i] === "sbfb-hud" || HUD_IDS[i] === "fpc-hud";
      if (isMainHud && !hudExpandedMode) {
        el.style.zoom = v;
        applyHudDockInline(el, k);
        continue;
      }
      if (isMainHud && hudExpandedMode && el.dataset && el.dataset.featherDocked) {
        clearHudDockInline(el);
      }
      var reserveH = el.classList && el.classList.contains("dragged") ? 20 : 110;
      var wantMaxH = v ? "calc((100vh - " + reserveH + "px) / " + k + ")" : "";
      var wantMaxW = v ? "calc((100vw - 28px) / " + k + ")" : "";
      if (el.style.zoom !== v || el.style.maxHeight !== wantMaxH || el.style.maxWidth !== wantMaxW) {
        el.style.zoom = v;
        // The HUD's own max-width/max-height are viewport caps in unzoomed CSS
        // pixels, so divide them by the scale to keep the same screen budget.
        el.style.maxHeight = wantMaxH;
        el.style.maxWidth = wantMaxW;
      }
    }
  }
  function setPageZoom(z) {
    var v = Number(z);
    pageZoom = v > 0 ? v : 1;
    applyHudZoom();
  }

  // ---- Grid bottom-dock mode for extension HUDs ---------------------------
  // Apply inline !important styles directly on #sbfb-hud / #fpc-hud so neither
  // site CSP nor extension stylesheet rules can break docking. In grid mode
  // each HUD hugs the bottom edge full-width (zoom-compensated) and collapses
  // once to a slim bar that expands cleanly upward when clicked. Expanding the
  // panel from the sidebar clears these overrides for the full settings HUD.
  var hudExpandedMode = false;
  function setImp(el, prop, val) {
    if (el && el.style) el.style.setProperty(prop, val, "important");
  }
  function clearImp(el, props) {
    if (!el || !el.style) return;
    for (var i = 0; i < props.length; i++) el.style.removeProperty(props[i]);
  }
  function applyHudDockInline(el, k) {
    var prefix = el.id === "fpc-hud" ? "fpc" : "sbfb";
    var edge = Math.max(1, Math.round((4 / k) * 100) / 100) + "px";
    var rad = Math.max(4, Math.round((10 / k) * 100) / 100) + "px";
    el.classList.remove("dragged");
    setImp(el, "position", "fixed");
    setImp(el, "left", edge);
    setImp(el, "right", edge);
    setImp(el, "bottom", edge);
    setImp(el, "top", "auto");
    setImp(el, "width", "auto");
    setImp(el, "min-width", "0");
    setImp(el, "max-width", "calc((100vw - 8px) / " + k + ")");
    setImp(el, "height", "auto");
    setImp(el, "min-height", "0");
    setImp(el, "max-height", "calc((100vh - 16px) / " + k + ")");
    setImp(el, "border-radius", rad);
    setImp(el, "box-shadow", "0 4px 18px rgba(0,0,0,.6)");
    var dragEl = document.getElementById(prefix + "-drag");
    if (dragEl) {
      setImp(dragEl, "cursor", "default");
      setImp(dragEl, "min-height", Math.max(16, Math.round((30 / k) * 100) / 100) + "px");
      setImp(dragEl, "padding", Math.max(2, Math.round((4 / k) * 100) / 100) + "px " +
                                Math.max(4, Math.round((8 / k) * 100) / 100) + "px");
    }
    var bodyEl = document.getElementById(prefix + "-body");
    if (bodyEl) {
      setImp(bodyEl, "max-height", "calc(45vh / " + k + ")");
    }
    if (el.dataset && el.dataset.featherDocked !== "1") {
      el.dataset.featherDocked = "1";
      var minBtn = document.getElementById(prefix + "-min");
      if (minBtn && !el.classList.contains("collapsed")) {
        try { minBtn.click(); } catch (e) {}
      }
    }
  }
  function clearHudDockInline(el) {
    var prefix = el.id === "fpc-hud" ? "fpc" : "sbfb";
    if (el.dataset) delete el.dataset.featherDocked;
    clearImp(el, ["position", "left", "right", "bottom", "top", "width", "min-width",
                  "max-width", "height", "min-height", "max-height", "border-radius", "box-shadow"]);
    var dragEl = document.getElementById(prefix + "-drag");
    if (dragEl) clearImp(dragEl, ["cursor", "min-height", "padding"]);
    var bodyEl = document.getElementById(prefix + "-body");
    if (bodyEl) clearImp(bodyEl, ["max-height"]);
  }
  function setPanelMode(expanded) {
    hudExpandedMode = !!expanded;
    if (document.documentElement) {
      document.documentElement.classList.toggle("feather-grid-dock", !hudExpandedMode);
    }
    applyHudZoom();
  }
  setPanelMode(false);
)JS";
constexpr wchar_t kSportlyBridgePart4[] = LR"JS(
  function handle(msg) {
    if (!msg || !msg.cmd) return;
    var reply = function (extra) {
      post(Object.assign({ type: "result", cmd: msg.cmd, manual: msg.manual === true }, extra || {}));
    };
    switch (msg.cmd) {
      case "scroll_to":
        suppressScrollUntil = Date.now() + 90;
        window.scrollTo(0, Number(msg.y || 0));
        break;
      case "fill_credentials":
        pendingCreds = { phone: String(msg.phone || ""), password: String(msg.password || "") };
        var fr = fillCredentials(pendingCreds.phone, pendingCreds.password);
        if (!fr.ok) {
          var tries = 0;
          var opened = openSiteLogin();
          var t = setInterval(function () {
            tries++;
            if (!pendingCreds) { clearInterval(t); return; }
            var retry = fillCredentials(pendingCreds.phone, pendingCreds.password);
            if (retry.ok) { pendingCreds = null; clearInterval(t); reply(retry); return; }
            if (!opened) opened = openSiteLogin();
            if (tries > 60) { pendingCreds = null; clearInterval(t); reply(retry); }
          }, 500);
        } else { pendingCreds = null; reply(fr); }
        break;
      case "fill_betslip":
        reply(selectFirstOutcome());
        break;
      case "place_bet":
        var placeRules = msg.rules || rules;
        var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
        placeBet(placeRules).then(function (res) {
          res = res || {};
          var t1 = (window.performance && performance.now) ? performance.now() : Date.now();
          res.elapsedMs = Math.max(0, Math.round(t1 - t0));
          if (res.ok) {
            bigToast((res.staged ? "BET STAGED\nConfirm on this panel" : "BET PLACED\n" + (placeRules.label || "Sportly")) +
                     "\n" + res.elapsedMs + " ms", "ok");
          } else {
            bigToast("BET NOT PLACED\n" + (res.reason || "Check the betslip") + "\n" + res.elapsedMs + " ms", "err");
          }
          reply(res);
        });
        break;
      case "cashout":
        cashOut().then(function (res) {
          bigToast(res && res.ok ? "CASH OUT REQUESTED\n" + (rules.label || "Sportly") : "CASH OUT FAILED", res && res.ok ? "ok" : "err");
          reply(res);
        });
        break;
      case "reset_slip":
        reply(resetSlip());
        break;
      case "set_zoom":
        setPageZoom(msg.zoom);
        reply({ ok: true });
        break;
      case "set_panel_mode":
        setPanelMode(msg.expanded === true);
        reply({ ok: true });
        break;
      case "set_rules":
        rules = msg.rules || {};
        if (resetTimer) { clearInterval(resetTimer); resetTimer = null; }
        applyToolbarCfg(rules);
        reply({ ok: true });
        break;
      case "log_timing":
        try {
          window.dispatchEvent(new CustomEvent("feather:bet-timing", { detail: {
            ms: Number(msg.ms || 0),
            rtt: Number(msg.rtt || 0),
            ok: msg.ok !== false,
            staged: msg.staged === true,
            reason: String(msg.reason || ""),
            label: String(msg.label || "")
          }}));
        } catch (e) {}
        reply({ ok: true });
        break;
      case "get_fixture":
        reply({ ok: true, fixture: extractFixture() });
        break;
      case "get_status":
        reply({ ok: true, status: status() });
        break;
    }
  }

  if (H) H.addEventListener("message", function (ev) { handle(ev.data); });
  window.__featherSportlyApi = {
    status: status,
    fillCredentials: fillCredentials,
    selectFirstOutcome: selectFirstOutcome,
    placeBet: placeBet,
    cashOut: cashOut,
    resetSlip: resetSlip
  };
  post({ type: "bridge_ready", url: location.href });
})();)JS";

inline const wchar_t* GetSportlyBridgeScript() {
    static const std::wstring s =
        std::wstring(kSportlyBridgePart1) + std::wstring(kSportlyBridgePart2) +
        std::wstring(kSportlyBridgePart3) + std::wstring(kSportlyBridgePart4);
    return s.c_str();
}

} // namespace Feather
