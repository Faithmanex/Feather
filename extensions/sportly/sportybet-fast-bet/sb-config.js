/* ============================================================================
 * Sportly SB Fast Bet - Configuration, State & Core Primitives (sb-config.js)
 * ==========================================================================*/
(() => {
  "use strict";

  if (typeof window !== "undefined" && window !== window.top) return;

  const SB = window.SportlySB = window.SportlySB || {};

  SB.onSporty = /(^|\.)sportybet\.com$/i.test(location.hostname);

  // ---------- Defaults ----------
  SB.DEFAULTS = {
    targetProfit: 7000,   // fixed net-profit cap in NGN (toolbar default)
    minStake: 10,         // site minimum stake (NGN)
    maxStake: 500,        // safety cap (NGN)
    marketTitle: "1st Goal",
    marketKey: "market-8",// SportyBet Xth-Goal market (Home/None/Away)
    homeLabel: "Home",
    awayLabel: "Away",
    confirmAuto: true,
    armOnGoal: true,
    armTeam: "scorer",    // fixed: the scoring side is always the target
    armAutoConfirm: true,// on a 365 goal: auto-run full sequence (attack -> dangerous -> confirm)
    focusTab: true,
    invertTeams: false,
    homePick: null,
    awayPick: null,
    pickMode: "double",   // "double" = separate home/away picks; "single" = one option used for any goal
    busyMode: "ignore",   // "ignore" = drop a press while busy; "wait" = wait briefly then run
    sbFeed: false,        // optional: watch SportyBet's own live score (.m-score) and fire the goal arm
    sbFeedMs: 700,        // live-score poll interval (ms)
    rebetEnabled: false,
    maxRebets: 10,
    floorBalance: 10,
    rebetSelector: "",
    activityEnabled: false,// periodic harmless select+reset so the page never goes stale
    activityMs: 120000,   // keep-alive interval (ms); 2 minutes
    apiDirect: true,      // submit via /api/ng/orders/order by default (no DOM clicks, no confirm sheet)
    auxFallbackSingle: false // if the saved aux leg can't be re-quoted, send the active game alone instead of not sending
  };

  // ---------- Selectors ----------
  SB.SEL = {
    marketCard: ".m-market",
    marketTitle: ".m-market-title .text",
    outcome: ".m-outcome",
    odds: ".m-odds-value",
    openBtn: "button.beticon-inner",
    openBtnAlt: "[data-op='float-betslip-icon'], .betslip-theme-icon--float, [data-op='betslip-icon'], [data-op='fast-betslip-single-container'], [data-op='fast-betslip-container']",
    slipShow: ".m-betslips-show, [data-op='fast-betslip-container'], .m-betslips.is-show, .m-betslips.active",
    row: ".m-betslips-show .m-outcomes-row, .m-betslips .m-outcomes-row, [data-op='fast-betslip-container'] .m-outcomes-row, .m-betslip .m-item, [data-op='fast-betslip-container'] .m-item, .m-outcomes-row",
    count: ".betslip-theme-icon__count, [data-op='float-betslip-count'], [data-op='betslip-count'], [data-op='fast-betslip-multiple-count'], .m-betslips-count",
    stakeInput: "[data-op='betslip-single-stake']",
    stakeInputAlt: "[data-op='single-union-keyboard']",
    stakeTotal: "[data-op='betslip-stake-amount']",
    winAmount: "[data-op='betslip-win-amount']",
    payNum: ".m-pay-num",
    keypad: ".m-keyboard, .stake-keyboard",
    kdClear: "[data-key='clear'], [data-op='betslip-keyboard-clear'], [data-op='betslip-keyboard-del'], .m-keyboard-clear",
    kdDone: "[data-key='done'], [data-op='betslip-keyboard-done'], [data-op='done-bottom'], .m-keyboard-done",
    place: "[data-op='single-placebet']",
    placeAlt: "[data-op='betslip-placebet'], [data-op='betslip-placebet-button'], [data-op='fast-betslip-single-placebet']",
    removeAll: "[data-op='betslip-remove-all'], [data-op='remove-all'], [data-op='betslip-clear'], [data-op='betslip-clear-all'], .m-betslips-clear, .m-betslip-clear, [data-op='fast-betslip-multiple-remove-all']",
    singleRemove: "[data-op='fast-betslip-single-content-remove'], [data-op='fast-betslip-single-remove'], [data-op='betslip-single-remove'], .m-fast-betslip-remove",
    closeHandle: "[data-op='betslip-close'], [data-op='fast-betslip-close'], [data-op='fast-betslip-single-close'], [data-op='fast-betslip-multiple-close'], .m-betslips-close, .m-betslip-close",
    confirmWrap: "[data-op='betslip-confirm-wrap'], [data-op='betslip-confirm-to-pay-modal'], [data-op='betslip-confirm-to-pay-content'], .m-confirm-to-pay",
    confirmBtn: "[data-op='betslip-confirm'], [data-op='betslip-confirm-to-pay-confirm']",
    confirmCancel: "[data-op='betslip-confirm-cancel'], [data-op='betslip-confirm-to-pay-cancel']",
    confirmStake: "[data-op='betslip-confirm-stake'], [data-op='betslip-confirm-to-pay-stake']",
    balance: "[data-op='betslip-multi-balance'], [data-op='betslip-login-or-balance'], [data-op='balance-section'], .m-balance, .m-login-balance .m-balance",
    guideClose: "[data-op='close_guide_button']"
  };

  // ---------- State ----------
  SB.S = {
    cfg: { ...SB.DEFAULTS },
    auxPick: null,        // one saved outcome from a different event; synced across all SportyBet panels/tabs
    auxReady: false,
    _auxUpdatedAt: 0,
    _auxSyncedFromRelay: false,
    bound: null,
    team: null,
    stage: "idle",
    odds: 0,
    stake: 0,
    oddsHome: 0,
    oddsAway: 0,
    lastOddsSeen: 0,
    oddsChangedDuringConfirm: false,
    armedHome: false,
    busy: false,
    heldBy: "",
    heldKey: "",
    busySince: 0,
    chain: false,
    _chainToken: null,
    _rebetRunning: false,
    _rebetQueued: false,
    _restakeTarget: null,
    _restakeRunning: false,
    _apiSess: null,       // { key, transId, at } — crypto.CryptoKey-free raw bytes + expiry
    _apiBusy: false,      // an API order is in flight
    _apiLastAt: 0,        // debounce / one-shot stamp for instant-submit strikes
    _orderLatencies: [],  // recent order endpoint response times for this account/tab
    _slowAccountAlertAt: 0,
    slowAccountWarning: null,
    _apiSport: "",        // memoised sport id for the current event
    _apiEvId: "",         // event the memoised sport belongs to
    _apiKeyB64: (typeof sessionStorage !== "undefined" && sessionStorage.getItem("sportly_sp_key")) || "",       // the site's own AES key, captured by sp-hook.js (MAIN)
    _critical: false,     // a keypad sequence is mid-flight; the stuck-lock watchdog must not tear it down
    _placed: false,       // set only when Confirm actually completes
    _activityRunning: false, // the background keep-alive currently owns a DOM action
    _activityAbort: false,   // a goal preempted the keep-alive; it must not reset/cancel anything
    _activityGen: 0,          // generation guard so an old activity can't clear a newer one
    _activityPausedUntil: 0,  // goal in progress — keep-alive must stay out of the way

    epoch: 0,
    hudEl: null,
    _hudClosedByUser: false,
    logLines: [],
    confirmOpenSeen: false,
    rebetCount: 0,
    prevStake: 0,
    balance: 0,
    balanceKnown: false,
    tabRole: (typeof sessionStorage !== "undefined" && sessionStorage.getItem("sbfb_tab_role")) || "dual",
    syncClient: null,
    syncRole: (() => {
      try {
        const p = new URLSearchParams(window.location.search);
        const saved = typeof sessionStorage !== "undefined" && sessionStorage.getItem("sbfb_sync_role");
        const valid = r => r === "master" || r === "follower" || r === "independent";
        if (sessionStorage.getItem("sbfb_sync_role_manual") === "1" && valid(saved)) return saved;
        const r = p.get("sync_role") || p.get("role");
        if (valid(r)) return r;
      } catch (_) {}
      return "independent";
    })(),
    syncMultiplier: (() => {
      try {
        const p = new URLSearchParams(window.location.search);
        const m = parseFloat(p.get("multiplier") || p.get("sync_multiplier"));
        if (m && m > 0) return m;
        const saved = typeof sessionStorage !== "undefined" && sessionStorage.getItem("sbfb_sync_multiplier");
        if (saved) return parseFloat(saved) || 1.0;
      } catch (_) {}
      return 1.0;
    })(),
    syncMaxStake: (() => {
      try {
        const p = new URLSearchParams(window.location.search);
        const s = parseFloat(p.get("max_stake") || p.get("sync_maxstake"));
        if (s && s >= 0) return s;
        const saved = typeof sessionStorage !== "undefined" && sessionStorage.getItem("sbfb_sync_maxstake");
        if (saved) return parseFloat(saved) || 0;
      } catch (_) {}
      return 0;
    })(),
    syncFollowersState: new Map(),
    syncStatus: "DISCONNECTED",
    _cfgSyncedFromMaster: false,
    mirrorActions: null,      // master: capture real page clicks/stakes and replay them (null = settings not loaded yet)
    _mirrorInstalled: false,
    _mirrorLastSelection: null,
    _mirrorLastStake: 0
  };

  // ---------- Primitives & Selectors ----------
  SB.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  SB.$ = (sel, root) => (root || document).querySelector(sel);
  SB.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  SB.isOwnUi = (el) => !!(el && el.closest && el.closest("#sbfb-hud"));
  SB.vis = (el) => {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  SB.isDisabledControl = function isDisabledControl(el) {
    if (!el) return false;
    if (el.disabled === true) return true;
    if (el.getAttribute && el.getAttribute("aria-disabled") === "true") return true;
    const cl = el.classList;
    if (cl && (cl.contains("bet-disabled") || cl.contains("is-disabled"))) return true;
    try { if (window.getComputedStyle(el).pointerEvents === "none") return true; } catch (_) {}
    return false;
  };

  SB.isFixedOrDrawer = function isFixedOrDrawer(el) {
    if (!el) return false;
    if (el.closest && el.closest(
      "#sbfb-hud, #fga-hud, .m-betslip, [data-op*='betslip'], [data-op*='keyboard'], .m-keypad, [role='dialog'], dialog, [data-op*='confirm'], .m-confirm-to-pay, .m-bottom-bar, .m-bottom-nav, .m-footer, .fast-betslip"
    )) {
      return true;
    }
    try {
      let p = el;
      while (p && p !== document.body && p !== document.documentElement) {
        const pos = window.getComputedStyle(p).position;
        if (pos === "fixed" || pos === "sticky") return true;
        p = p.parentElement;
      }
    } catch (_) {}
    return false;
  };

  SB.scrollIntoViewIfNeeded = function scrollIntoViewIfNeeded(el) {
    if (!el || SB.isFixedOrDrawer(el)) return;
    try {
      const r = el.getBoundingClientRect();
      if (r.top >= 10 && r.bottom <= window.innerHeight - 10 && r.left >= 0 && r.right <= window.innerWidth) {
        return;
      }
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    } catch (_) {}
  };

  // ---------- Logging ----------
  SB.log = function log(line, level) {
    const ts = new Date().toTimeString().slice(0, 8);
    const text = String(line == null ? "" : line);
    let lvl = level;
    if (!lvl) {
      if (/error|fail|not placed|collapsed|unavailable/i.test(text)) lvl = "error";
      else if (/warn|skipped|ignored|busy|disabled|not |no /i.test(text)) lvl = "warn";
      else if (/placed|won|ready|connected|success|accepted|ok\b/i.test(text)) lvl = "ok";
      else lvl = "info";
    }
    SB.S.logLines.push({ ts, level: lvl, text });
    if (SB.S.logLines.length > 300) SB.S.logLines.splice(0, SB.S.logLines.length - 300);
    SB.scheduleLogRender();
  };
  SB.scheduleLogRender = function scheduleLogRender() {
    if (SB._logRaf) return;
    SB._logRaf = requestAnimationFrame(() => {
      SB._logRaf = null;
      if (typeof SB.renderHud === "function") SB.renderHud();
    });
  };

  let DEBUG = false;
  try { chrome.storage.local.get({ sbfbDebug: false }, (r) => { DEBUG = !!(r && r.sbfbDebug); }); } catch (e) {}
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === "local" && ch.sbfbDebug) DEBUG = !!ch.sbfbDebug.newValue;
    });
  } catch (e) {}

  // ---------- Settings from the native Feather toolbar ----------
  // The browser writes them into this origin's localStorage and fires an
  // event, so one Max stake / Auto-rebet value governs every panel and
  // survives reloads.
  SB.applyToolbarCfg = function applyToolbarCfg(detail) {
    const d = detail || {};
    const S = SB.S;
    let touched = false;
    const max = Number(d.maxStake);
    const min = Number(d.minStake);
    if (Number.isFinite(max) && max > 0) { S.cfg.maxStake = max; touched = true; }
    if (Number.isFinite(min) && min > 0) { S.cfg.minStake = min; touched = true; }
    const profit = Number(d.profitCap);
    if (Number.isFinite(profit) && profit > 0) { S.cfg.targetProfit = Math.floor(profit); touched = true; }
    if (typeof d.rebetEnabled === "boolean") { S.cfg.rebetEnabled = d.rebetEnabled; touched = true; }
    const rebets = Number(d.maxRebets);
    if (Number.isFinite(rebets) && rebets > 0) { S.cfg.maxRebets = Math.floor(rebets); touched = true; }
    if (!touched) return;
    if (S.cfg.minStake > S.cfg.maxStake) S.cfg.minStake = S.cfg.maxStake;
    try { chrome.storage.local.set({ sbfbCfg: S.cfg }); } catch (e) {}
    if (typeof SB.applyCfgToHud === "function") SB.applyCfgToHud();
    if (typeof SB.renderHud === "function") SB.renderHud();
  };
  (() => {
    try {
      const max = parseFloat(localStorage.getItem("sportly_max_stake") || "");
      const min = parseFloat(localStorage.getItem("sportly_min_stake") || "");
      const profit = parseFloat(localStorage.getItem("sportly_profit_cap") || "");
      const rebet = localStorage.getItem("sportly_rebet");
      if (max > 0 || min > 0 || profit > 0 || rebet === "0" || rebet === "1") {
        SB.applyToolbarCfg({ maxStake: max, minStake: min, profitCap: profit,
          rebetEnabled: rebet === "1" ? true : rebet === "0" ? false : undefined });
      }
    } catch (e) {}
    window.addEventListener("sportly:toolbar-cfg", (ev) => SB.applyToolbarCfg(ev && ev.detail));
  })();

  SB.slog = function slog(level, event, fields) {
    if (level === "debug" && !DEBUG) return null;
    const rec = Object.assign({ ts: Date.now(), iso: new Date().toISOString(), level, event, tabRole: SB.S.tabRole }, fields || {});
    try { console.log("[Sportly][sb]", JSON.stringify(rec)); } catch (e) {}
    return rec;
  };
  SB.setDebug = (v) => { DEBUG = !!v; return DEBUG; };
  SB.getDebug = () => DEBUG;

  // ---------- Single-action lock ----------
  SB.stale = (token) => token !== undefined && token !== SB.S.epoch;

  SB.acquire = async function acquire(what, key) {
    key = key || what;
    if (SB.S.busy) {
      if (SB.S.cfg.busyMode === "wait") {
        const t0 = Date.now();
        while (SB.S.busy && Date.now() - t0 < 3000) await SB.sleep(60);
      }
      if (SB.S.busy) {
        SB.log(SB.S.heldKey === key
          ? `${what}: already in progress — ignored`
          : `${what}: busy with ${SB.S.heldBy || "action"} — ignored`);
        return null;
      }
    }
    SB.S.busy = true; SB.S.heldBy = what; SB.S.heldKey = key; SB.S.busySince = Date.now();
    return SB.S.epoch;
  };

  SB.unlockIfStuck = function unlockIfStuck() {
    if (!SB.S.busy || SB.S.chain || !SB.S.busySince) return;
    if (SB.S._critical) { SB.S.busySince = Date.now(); return; }
    if (Date.now() - SB.S.busySince < 20000) return;
    SB.log(`lock stuck on "${SB.S.heldBy || "?"}" for >20s — force-releasing`);
    SB.S.epoch++;
    SB.S.busy = false; SB.S.heldBy = ""; SB.S.heldKey = ""; SB.S.busySince = 0;
  };

  SB.release = function release(token) {
    if (token !== undefined && token !== SB.S.epoch) return;
    SB.S.busy = false; SB.S.heldBy = ""; SB.S.heldKey = ""; SB.S.busySince = 0;
  };

  // The keep-alive is background work: it must never cost us a goal. Abort it
  // in place (invalidate its in-flight waits, release its lock) so the goal arm
  // can take over immediately. Returns false when the lock belongs to a real
  // user action, which keeps the existing "goal while busy" protection.
  SB.preemptKeepAlive = function preemptKeepAlive() {
    if (!SB.S._activityRunning) return false;
    SB.S._activityGen++;
    SB.S._activityAbort = true;
    SB.S._activityRunning = false;
    SB.S._activityPausedUntil = Date.now() + 8000;
    SB.S.epoch++;
    SB.S.busy = false; SB.S.heldBy = ""; SB.S.heldKey = ""; SB.S.busySince = 0;
    SB.log("keep-alive: preempted by goal — releasing DOM lock");
    return true;
  };

  SB.waitUntil = async function waitUntil(fn, timeoutMs, stepMs, token) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (token !== undefined && token !== SB.S.epoch) return false;
      try { if (fn()) return true; } catch (e) {}
      await SB.sleep(stepMs || 80);
    }
    try { return fn(); } catch (e) { return false; }
  };

  SB.clickAndVerify = async function clickAndVerify(elOrFn, until, timeoutMs, singleClick) {
    const getEl = () => (typeof elOrFn === "function" ? elOrFn() : elOrFn);
    const first = getEl();
    if (!first) { SB.log("clickAndVerify: no target element"); return false; }
    SB.log("clickAndVerify clicking: " + first.tagName + "." + first.className);
    if (typeof SB.uclick === "function") SB.uclick(first);
    else if (first.click) first.click();
    if (await SB.waitUntil(until, timeoutMs, 60)) return true;
    if (singleClick) return false;
    const again = getEl() || first;
    try { again.click(); } catch (_) {}
    return await SB.waitUntil(until, timeoutMs, 60);
  };
})();
