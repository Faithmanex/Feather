/* ============================================================================
 * FC Fast Bet - Profit Cap  (football.com)
 * 3-stage fast betting: ATTACK (select team + auto-stake) -> DANGEROUS (Place Bet)
 * -> GOAL (Confirm). Profit cap: stake = floor(target / (odds - 1)), clamped to
 * [minStake, maxStake]. Floor keeps net profit <= cap.
 * All element targeting uses football.com's stable data-op attributes.
 * ==========================================================================*/
(() => {
  "use strict";

  // ---------- Guard: only run in the frame that hosts the betting app ----------
  const boot = () => {
    // If this document is an outer desktop wrapper embedding the mobile app iframe, exit
    if (document.querySelector("iframe#app, iframe[src*='/m/']")) {
      return;
    }
    const hasApp = () => {
      if (document.querySelector("iframe#app, iframe[src*='/m/']")) return false;
      return !!document.querySelector("[data-op]");
    };
    if (!hasApp()) {
      let tries = 0;
      const t = setInterval(() => {
        if (++tries > 40) return clearInterval(t);
        if (hasApp()) { clearInterval(t); init(); }
      }, 250);
      return;
    }
    init();
  };

  // ---------- Defaults ----------
  const DEFAULTS = {
    targetProfit: 7000,   // fixed net-profit cap in NGN (toolbar default)
    minStake: 10,         // site minimum stake (NGN)
    maxStake: 500,        // safety cap (NGN)
    marketTitle: "1st Goal",
    marketKey: "",
    homeLabel: "Home",
    awayLabel: "Away",
    confirmAuto: true,    // if true, GOAL auto-confirms; if false it waits for hotkey
    armOnGoal: true,      // on a 365 goal: pre-select + stake (stops at DANGEROUS)
    armTeam: "scorer",    // fixed: the scoring side is always the armed side
    armAutoConfirm: true, // on a 365 goal: auto-run full sequence (attack -> dangerous -> confirm)
    focusTab: true,       // bring this tab to the front on a goal
    invertTeams: false,   // swap Home/Away (football.com mirrors bet365's order)
    homePick: null,       // explicit Home outcome: { marketTitle, index }
    awayPick: null,       // explicit Away outcome: { marketTitle, index }
    pickMode: "double",   // "double" = separate home/away picks; "single" = one option used for any goal
    busyMode: "ignore",   // "ignore" = drop a press while busy; "wait" = wait briefly then run
    rebetEnabled: false,  // after a bet, auto-run the Rebet cycle
    maxRebets: 10,        // hard cap on automatic rebets
    floorBalance: 10,     // stop when balance < this (NGN)
    rebetSelector: "",    // optional CSS selector for the Rebet button
    activityEnabled: false,// periodic harmless select+reset so the page never goes stale
    activityMs: 120000,   // keep-alive interval (ms); 2 minutes
    apiDirect: true,      // submit via /api/ng/orders/order by default (no DOM clicks, no confirm sheet)
    auxFallbackSingle: false // if the saved aux leg can't be re-quoted, send the active game alone instead of not sending
  };

  // ---------- State ----------
  const S = {
    cfg: { ...DEFAULTS },
    auxPick: null,
    auxReady: false,
    _auxUpdatedAt: 0,
    _auxSyncedFromRelay: false,
    bound: null,          // { marketEl, homeBtn, awayBtn, homeOdds, awayOdds }
    team: null,           // "home" | "away" currently in flow
    stage: "idle",        // idle | attack | dangerous | goal
    odds: 0,
    stake: 0,
    oddsHome: 0,
    oddsAway: 0,
    lastOddsSeen: 0,
    oddsChangedDuringConfirm: false,
    armedHome: false,     // HUD attack buttons ready
    busy: false,
    heldBy: "",           // what currently holds the lock (diagnostics)
    heldKey: "",          // dedupe key of the lock holder (state-gated queue)
    busySince: 0,         // when the lock was taken (stuck-lock watchdog)
    chain: false,
    _chainToken: null,    // lock token held by a running one-shot sequence
    _rebetRunning: false,
    _rebetQueued: false,  // a rebet start is already scheduled (single-flight)
    _restakeTarget: null, // newest stake a live-odds move wants typed (coalesced)
    _restakeRunning: false,// a single-flight restake runner is draining the target
    _critical: false,     // a keypad sequence is mid-flight; the stuck-lock watchdog must not tear it down
    _placed: false,       // a bet actually confirmed in the current sequence (not just stage==idle)
    _mobileDragged: false,
    balance: 0,
    balanceKnown: false,

    _apiSess: null,       // { key, transId, at } — crypto.CryptoKey-free raw bytes + expiry
    _apiBusy: false,      // an API order is in flight
    _apiLastAt: 0,        // debounce / one-shot stamp for instant-submit strikes
    _orderLatencies: [],
    _slowAccountAlertAt: 0,
    slowAccountWarning: null,
    _apiSport: "",        // memoised sport id for the current event
    _apiEvId: "",         // event the memoised sport belongs to
    _apiKeyB64: (typeof sessionStorage !== "undefined" && (sessionStorage.getItem("sportly_fc_key") || sessionStorage.getItem("sportly_sp_key"))) || "",

    syncClient: null,
    syncRole: (() => {
      try {
        const p = new URLSearchParams(window.location.search);
        const saved = typeof sessionStorage !== "undefined" && (sessionStorage.getItem("fpc_sync_role") || sessionStorage.getItem("sbfb_sync_role"));
        const valid = r => r === "master" || r === "follower" || r === "independent";
        if (sessionStorage.getItem("fpc_sync_role_manual") === "1" && valid(saved)) return saved;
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
        const saved = typeof sessionStorage !== "undefined" && (sessionStorage.getItem("fpc_sync_multiplier") || sessionStorage.getItem("sbfb_sync_multiplier"));
        if (saved) return parseFloat(saved) || 1.0;
      } catch (_) {}
      return 1.0;
    })(),
    syncMaxStake: (() => {
      try {
        const p = new URLSearchParams(window.location.search);
        const s = parseFloat(p.get("max_stake") || p.get("sync_maxstake"));
        if (s && s >= 0) return s;
        const saved = typeof sessionStorage !== "undefined" && (sessionStorage.getItem("fpc_sync_maxstake") || sessionStorage.getItem("sbfb_sync_maxstake"));
        if (saved) return parseFloat(saved) || 0;
      } catch (_) {}
      return 0;
    })(),
    syncFollowersState: new Map(),
    syncStatus: "OFF",
    _cfgSyncedFromMaster: false,
    mirrorActions: false,
    _mirrorInstalled: false,
    _mirrorLastSelection: null,
    _mirrorLastStake: 0,

    epoch: 0,             // bumped on reset; stale async sees it and bails
    hudEl: null,
    _hudClosedByUser: false,
    logLines: [],
    confirmOpenSeen: false,
    waiters: [],          // queued actions waiting for the lock
    rebetCount: 0,        // rebets placed in the current auto-run
    prevStake: 0,         // last stake placed (for the >=1 NGN step-down)
    bridge: { sec: null, at: 0, match: "", dir: 0, localDir: 0, localPrev: null, localPrevAt: 0 },   // bet365 clock (time-diff display)
    tabRole: (typeof sessionStorage !== "undefined" && (sessionStorage.getItem("fpc_tab_role") || sessionStorage.getItem("sbfb_tab_role"))) || "dual"
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $  = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  // Never match our own HUD when scanning the page (its buttons read
  // "PLACE BET" / "CONFIRM", which would otherwise shadow the real ones).
  const isOwnUi = (el) => !!(el && el.closest && el.closest("#fpc-hud"));

  function scheduleLogRender() {
    if (S._logRaf) return;
    S._logRaf = requestAnimationFrame(() => {
      S._logRaf = null;
      renderHud();
    });
  }
  function log(line, level) {
    const ts = new Date().toTimeString().slice(0, 8);
    const text = String(line == null ? "" : line);
    let lvl = level;
    if (!lvl) {
      if (/error|fail|not placed|collapsed|unavailable/i.test(text)) lvl = "error";
      else if (/warn|skipped|ignored|busy|disabled|not |no /i.test(text)) lvl = "warn";
      else if (/placed|won|ready|connected|success|accepted|ok\b/i.test(text)) lvl = "ok";
      else lvl = "info";
    }
    S.logLines.push({ ts, level: lvl, text });
    if (S.logLines.length > 300) S.logLines.splice(0, S.logLines.length - 300);
    scheduleLogRender();
  }
  // Register on every injected copy, not just the one that created the HUD.
  try {
    document.addEventListener("sportly:log-clear", () => {
      S.logLines.length = 0;
      renderHud();
    });
  } catch (_) {}
  log("FC extension v1.0.1 loaded", "ok");
  window.addEventListener("feather:bet-timing", (ev) => {
    const d = (ev && ev.detail) || {};
    const ms = Number(d.ms || 0);
    const rtt = Number(d.rtt || 0);
    const suffix = (rtt ? ` (round-trip ${rtt} ms)` : "") + (d.label ? ` | ${d.label}` : "");
    if (!d.ok) {
      log(`API send -> bet failed after ${ms} ms` +
          (d.reason ? ` - ${d.reason}` : "") + suffix, "error");
    } else if (d.staged) {
      log(`API send -> bet staged: ${ms} ms${suffix}`, "timing");
    } else {
      log(`API send -> bet placed: ${ms} ms${suffix}`, "timing");
    }
  });

  // Helper: check if element is inside fixed bottom sheet, modal, keypad, or drawer
  function isFixedOrDrawer(el) {
    if (!el) return false;
    if (el.closest && el.closest(
      "#fga-hud, #sbfb-hud, .m-betslip, [data-op*='betslip'], [data-op*='keyboard'], .m-keypad, [role='dialog'], dialog, [data-op*='confirm'], .m-confirm-to-pay, .m-bottom-bar, .m-bottom-nav, .m-footer, .fast-betslip"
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
  }

  function scrollIntoViewIfNeeded(el) {
    if (!el || isFixedOrDrawer(el)) return;
    try {
      const r = el.getBoundingClientRect();
      if (r.top >= 10 && r.bottom <= window.innerHeight - 10 && r.left >= 0 && r.right <= window.innerWidth) {
        return;
      }
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    } catch (_) {}
  }

  // ---------- Untrusted-but-working click (verified live) ----------
  // football.com's Vue handlers respond to a synthetic pointer sequence.
  // We always dispatch the full over->down->up->click chain with real coords.
  function uclick(el) {
    if (!el) return false;
    scrollIntoViewIfNeeded(el);
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y };
    const p = { ...base, pointerId: 1, pointerType: "mouse", button: 0, isPrimary: true };
    try {
      el.dispatchEvent(new PointerEvent("pointerover", p));
      el.dispatchEvent(new PointerEvent("pointerenter", { ...p, bubbles: false }));
      el.dispatchEvent(new PointerEvent("pointerdown", p));
      el.dispatchEvent(new MouseEvent("mousedown", p));
      try { el.focus({ preventScroll: true }); } catch (e) {}
      el.dispatchEvent(new PointerEvent("pointerup", p));
      el.dispatchEvent(new MouseEvent("mouseup", p));
      el.dispatchEvent(new MouseEvent("click", p));
      return true;
    } catch (e) {
      try { el.click(); return true; } catch (e2) { return false; }
    }
  }

  function extractGoalNumber(text) {
    if (!text) return null;
    const str = String(text).toLowerCase();
    const mOrd = str.match(/(\d+)(?:st|nd|rd|th)\s*goal/i) || str.match(/goal\s*(?:nr\.?|no\.?|#)?\s*(\d+)/i);
    if (mOrd) return parseInt(mOrd[1], 10);
    const mGoal = str.match(/(?:^|\D)(\d+)\s*goal/i) || str.match(/goal\s*(\d+)(?:\D|$)/i);
    if (mGoal) return parseInt(mGoal[1], 10);
    return null;
  }

  function extractLineNumber(text) {
    if (!text) return null;
    const m = String(text).match(/(?:over|under|total|handicap|spread)?\s*(\d+\.\d+)/i);
    return m ? m[1] : null;
  }

  function titleMatches(candidateTitle, wantedTitle) {
    if (!wantedTitle) return true;
    const c = String(candidateTitle || "").toLowerCase().trim();
    const w = String(wantedTitle || "").toLowerCase().trim();
    if (!c) return false;
    if (c === w) return true;

    // Check goal numbers: if wanted specifies a goal number, candidate MUST match that exact number!
    const cGoal = extractGoalNumber(c);
    const wGoal = extractGoalNumber(w);
    if (wGoal !== null) {
      if (cGoal !== null && cGoal !== wGoal) return false;
      if (cGoal === wGoal) return true;
      return false;
    }

    // Check lines (e.g. 2.5 vs 3.5)
    const cLine = extractLineNumber(c);
    const wLine = extractLineNumber(w);
    if (wLine !== null) {
      if (cLine !== null && cLine !== wLine) return false;
      if (cLine === wLine) return true;
      return false;
    }

    if (c.includes(w) || w.includes(c)) return true;
    return false;
  }

  function findMarket(title) {
    const want = String(title || "").toLowerCase().trim();
    if (!want) return null;
    const collect = (pred) => {
      const out = [];
      for (const t of $$("[data-op='event-detail-market-title']")) {
        const p = t.querySelector("p");
        const label = ((p ? p.textContent : t.textContent) || "").trim();
        if (pred(label)) {
          const single = t.closest("[data-op='event-detail-market-single']");
          if (single) out.push(single);
        }
      }
      return out;
    };
    const pickBest = (cards) => {
      if (cards.length === 1) return cards[0];
      let best = cards[0], bestScore = -1;
      for (const c of cards) { const s = maxOdds(c); if (s > bestScore) { bestScore = s; best = c; } }
      return best;
    };
    // 1. Exact title match
    let cards = collect((lab) => lab.toLowerCase() === want);
    if (cards.length) return pickBest(cards);
    // 2. Strict title match (goal number & line safe)
    cards = collect((lab) => titleMatches(lab, want));
    if (cards.length) return pickBest(cards);
    return null;
  }

  function outcomeBtns(single) {
    return $$("[data-op='outcome-btn']", single);
  }

  function isBtnActive(btn) {
    if (!btn) return false;
    if (btn.classList) {
      if (
        btn.classList.contains("is-active") ||
        btn.classList.contains("active") ||
        btn.classList.contains("selected") ||
        btn.classList.contains("is-selected") ||
        btn.classList.contains("checked") ||
        btn.classList.contains("is-checked") ||
        btn.classList.contains("m-outcome--checked")
      ) return true;
    }
    if (btn.getAttribute("aria-pressed") === "true") return true;
    if (btn.getAttribute("data-active") === "true" || btn.getAttribute("data-checked") === "true") return true;
    return false;
  }

  function resolveOutcomeBtns(single) {
    const btns = outcomeBtns(single);
    if (!btns.length) return { homeBtn: null, awayBtn: null, drawBtn: null };

    const clean = (s) => (s || "").trim().toLowerCase();
    let homeBtn = btns.find((b) => {
      const t = clean(b.textContent);
      return t.startsWith("home") || t.startsWith("1") || (S.cfg.homeLabel && t.startsWith(clean(S.cfg.homeLabel)));
    });
    let awayBtn = btns.find((b) => {
      const t = clean(b.textContent);
      return t.startsWith("away") || t.startsWith("2") || (S.cfg.awayLabel && t.startsWith(clean(S.cfg.awayLabel)));
    });
    let drawBtn = btns.find((b) => {
      const t = clean(b.textContent);
      return t.startsWith("draw") || t.startsWith("x");
    });

    if (!homeBtn && btns.length >= 1) homeBtn = btns[0];
    if (!awayBtn) {
      if (btns.length === 2) awayBtn = btns[1];
      else if (btns.length >= 3) awayBtn = btns[2];
    }
    if (!drawBtn && btns.length >= 3) drawBtn = btns[1];

    // The two platforms often mirror home/away (football.com exposes the teams
    // in the opposite order to bet365). Swap the resolved sides when enabled.
    if (S.cfg.invertTeams) { const t = homeBtn; homeBtn = awayBtn; awayBtn = t; }

    return { homeBtn, awayBtn, drawBtn };
  }

  function btnOdds(btn) {
    if (!btn) return 0;
    // Last span or number inside text holds the odds
    const m = (btn.textContent || "").replace(/[^\d.]/g, " ").trim().split(/\s+/);
    const n = parseFloat(m[m.length - 1]);
    return isFinite(n) ? n : 0;
  }

  // Highest of this market's Home/Away odds (0 if collapsed/unreadable).
  function maxOdds(single) {
    const r = resolveOutcomeBtns(single);
    return Math.max(btnOdds(r.homeBtn), btnOdds(r.awayBtn));
  }

  // --- Explicit per-side binding (Pick Home / Pick Away) ---
  function labelOf(single) {
    if (!single) return "";
    const t = single.querySelector("[data-op='event-detail-market-title']");
    if (t) {
      const p = t.querySelector("p");
      const v = ((p ? p.textContent : t.textContent) || "").trim();
      if (v) return v;
    }
    // Fallback for markets whose title node differs: any heading text in the card.
    const h = single.querySelector("[class*='market-title'], [class*='title'], p");
    return h ? (h.textContent || "").trim() : "";
  }

  // Resolve an explicit { marketTitle, marketKey, dataOp, index, label } pick to a button.
  function resolvePick(desc) {
    if (!desc) return null;
    let single = null;
    if (desc.marketKey) single = document.querySelector(`[data-op='event-detail-market-single'][market-key='${desc.marketKey}']`) || document.querySelector(`.m-market[market-key='${desc.marketKey}']`);
    if (!single && desc.marketTitle) single = findMarket(desc.marketTitle);
    if (!single) return null;
    const btns = outcomeBtns(single);
    let btn = null;
    if (desc.dataOp) btn = btns.find((b) => (b.getAttribute("data-op") || "").toLowerCase() === desc.dataOp.toLowerCase()) || single.querySelector(`[data-op='${desc.dataOp}']`);
    if (!btn && typeof desc.index === "number") btn = btns[desc.index];
    if (!btn && desc.label) {
      btn = btns.find((b) => (b.textContent || "").trim().toLowerCase().startsWith(String(desc.label).toLowerCase()));
    }
    return btn ? { marketEl: single, btn } : null;
  }

  let lastMarketNotFoundLogged = null;
  function bindMarket(silent) {
    if (!freshBound()) {
      const hm = (S.cfg.homePick && S.cfg.homePick.marketTitle) || S.cfg.marketTitle;
      const am = (S.cfg.awayPick && S.cfg.awayPick.marketTitle) || S.cfg.marketTitle;
      const msg = `Home:"${hm}" Away:"${am}"`;
      if (!silent && lastMarketNotFoundLogged !== msg) {
        lastMarketNotFoundLogged = msg;
        log(`market(s) not found — ${msg} (collapsed / scrolled in?)`);
      }
      return false;
    }
    lastMarketNotFoundLogged = null;
    S.oddsHome = btnOdds(S.bound.homeBtn);
    S.oddsAway = btnOdds(S.bound.awayBtn);
    if (isSameOption()) {
      log(`BOUND  Home & Away share SAME option:"${labelOf(S.bound.homeMarketEl)}" (${S.oddsHome})${S.cfg.invertTeams ? " (inverted)" : ""}`);
    } else {
      log(`BOUND  Home:"${labelOf(S.bound.homeMarketEl)}" ${S.oddsHome} | Away:"${labelOf(S.bound.awayMarketEl)}" ${S.oddsAway}${S.cfg.invertTeams ? " (inverted)" : ""}`);
    }
    autoPreArmIfTabRole();
    return true;
  }

  // Re-resolve the bound buttons FRESH. Each side is independent: an explicit
  // Pick Home/Away button wins; otherwise we fall back to Home/Away inside the
  // combined market title.
  function freshBound() {
    let homeBtn = null, awayBtn = null, homeMarketEl = null, awayMarketEl = null;

    if (S.cfg.pickMode === "single") {
      const singlePick = S.cfg.homePick || S.cfg.awayPick;
      if (singlePick) {
        const p = resolvePick(singlePick);
        if (p) { homeBtn = p.btn; awayBtn = p.btn; homeMarketEl = p.marketEl; awayMarketEl = p.marketEl; }
      }
    } else {
      if (S.cfg.homePick) {
        const p = resolvePick(S.cfg.homePick);
        if (p) { homeBtn = p.btn; homeMarketEl = p.marketEl; }
      }
      if (S.cfg.awayPick) {
        const p = resolvePick(S.cfg.awayPick);
        if (p) { awayBtn = p.btn; awayMarketEl = p.marketEl; }
      }
    }

    if (!homeBtn || !awayBtn) {
      const single = findMarket(S.cfg.marketTitle);
      if (single) {
        const r = resolveOutcomeBtns(single);
        if (!homeBtn && r.homeBtn) { homeBtn = r.homeBtn; homeMarketEl = single; }
        if (!awayBtn && r.awayBtn) { awayBtn = r.awayBtn; awayMarketEl = single; }
      }
    }

    if (!homeBtn || !awayBtn) {
      const single = findMarket(S.cfg.marketTitle);
      if (single) {
        const title = single.querySelector("[data-op='event-detail-market-title']");
        if (title) { uclick(title); }
      }
      S.bound = null;
      return false;
    }

    S.bound = { homeBtn, awayBtn, homeMarketEl, awayMarketEl, marketEl: homeMarketEl || awayMarketEl };
    return true;
  }

  function isSameOption() {
    if (S.cfg.pickMode === "single") return true;
    if (S.cfg.homePick && S.cfg.awayPick) {
      const hp = S.cfg.homePick;
      const ap = S.cfg.awayPick;
      if (hp.dataOp && ap.dataOp && hp.dataOp.toLowerCase() === ap.dataOp.toLowerCase()) return true;
      const sameMarketTitle = !!(hp.marketTitle && ap.marketTitle && hp.marketTitle.trim().toLowerCase() === ap.marketTitle.trim().toLowerCase());
      if (sameMarketTitle) {
        if (typeof hp.index === "number" && typeof ap.index === "number" && hp.index === ap.index) return true;
        if (hp.label && ap.label && hp.label.trim().toLowerCase() === ap.label.trim().toLowerCase()) return true;
      }
    }
    if (!S.bound) { try { freshBound(); } catch (_) {} }
    if (S.bound && S.bound.homeBtn && S.bound.awayBtn) {
      if (S.bound.homeBtn === S.bound.awayBtn) return true;
      if (S.bound.homeBtn.isSameNode && S.bound.homeBtn.isSameNode(S.bound.awayBtn)) return true;
      const hOp = S.bound.homeBtn.getAttribute ? S.bound.homeBtn.getAttribute("data-op") : null;
      const aOp = S.bound.awayBtn.getAttribute ? S.bound.awayBtn.getAttribute("data-op") : null;
      if (hOp && aOp && hOp === aOp) return true;
    }
    return false;
  }

  // Poll until fn() is true. When a `token` is supplied, bail immediately if
  // the epoch changed (a reset happened) so no wait can ever trap the operator.
  async function waitUntil(fn, timeoutMs, stepMs, token) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (token !== undefined && token !== S.epoch) return false;
      if (fn()) return true;
      await sleep(stepMs || 100);
    }
    return token !== undefined && token !== S.epoch ? false : fn();
  }

  // A token is the epoch at the moment an action started. It goes stale the
  // instant cancelFlow bumps S.epoch, which is how "abort always wins" works.
  const stale = (token) => token !== undefined && token !== S.epoch;

  // Hand the lock to the next queued action, or free it if none are waiting.
  // Stale waiters (enqueued before a reset) are dropped instead of granted.
  function grantNext() {
    while (S.waiters.length) {
      const w = S.waiters.shift();
      if (w.epoch !== S.epoch) { w.resolve(null); continue; }
      S.busy = true;
      S.heldBy = w.what || "action";
      S.heldKey = w.key || w.what || "action";
      S.busySince = Date.now();
      w.resolve(S.epoch);
      // clear the "waiting…" toast now that the queued action is running
      const a = S.hudEl && S.hudEl.querySelector("#fpc-alert");
      if (a) a.style.display = "none";
      return;
    }
    S.busy = false;
    S.heldBy = "";
    S.heldKey = "";
  }

  // Take the single-action lock. If it's held, park on a waiter and get the
  // lock the instant the holder releases — no polling, no hardcoded timeout.
  // Returns the epoch token, or null if a reset dropped the wait.
  async function acquire(what, key) {
    key = key || what;
    // State-gate: this exact action is already running or already queued, so the
    // UI is (or will be) in its target state — drop the duplicate instantly
    // instead of stacking another wait on the queue.
    if (S.busy && S.heldKey === key) { log(`${what}: already in progress — skipped`); return null; }
    if (S.waiters.some((w) => w.key === key)) { log(`${what}: already queued — skipped`); return null; }
    if (!S.busy) { S.busy = true; S.heldBy = what; S.heldKey = key; S.busySince = Date.now(); return S.epoch; }
    if (S.cfg.busyMode !== "wait") {
      log(`${what}: busy with ${S.heldBy || "current action"} — ignored`);
      return null;
    }
    flashAlert(`${what}: waiting for ${S.heldBy || "current action"}…`, "amber");
    log(`${what}: waiting for ${S.heldBy || "current action"} to finish`);
    return await new Promise((resolve) => S.waiters.push({ resolve, epoch: S.epoch, what, key }));
  }

  // Safety net: if the lock has somehow been held for too long, free it and
  // drop any waiters so the operator can never be permanently locked out.
  function unlockIfStuck() {
    if (!S.busy || S.chain || !S.busySince) return;   // a sequence/rebet owns it legitimately
    // A keypad sequence is in flight. Force-releasing here is what corrupted the
    // stake (epoch bump + a second action tapping the same keypad mid-type), so
    // hold the timer instead of tearing it down; typeStake always closes the
    // keypad and releases the lock itself.
    if (S._critical) { S.busySince = Date.now(); return; }
    if (Date.now() - S.busySince < 5000) return;
    log(`lock stuck on "${S.heldBy || "?"}" for >5s — force-releasing`);
    S.epoch++;   // invalidate the wedged action's token so its late release is a no-op
    while (S.waiters.length) { try { S.waiters.shift().resolve(null); } catch (e) {} }
    S.busy = false; S.heldBy = ""; S.heldKey = ""; S.busySince = 0;
    renderHud();
  }

  // Only the action that still owns the current epoch may unlock; an action
  // aborted by a reset must not free the lock that reset now holds.
  function release(token) {
    if (token !== undefined && token !== S.epoch) return;
    grantNext();
  }

  // Click `el` with the synthetic pointer sequence; if `until()` doesn't come
  // true in time, retry ONCE with a native .click(). Verifying first means we
  // never fire two real actions (e.g. two bets) when the synthetic click works.
  async function clickAndVerify(elOrFn, until, timeoutMs) {
    const getEl = () => (typeof elOrFn === "function" ? elOrFn() : elOrFn);
    const first = getEl();
    if (!first) return false;
    uclick(first);
    if (await waitUntil(until, timeoutMs, 60)) return true;
    const again = getEl() || first;
    try { again.click(); } catch (_) {}
    return await waitUntil(until, timeoutMs, 60);
  }

  // ---------- Stake math (profit cap) ----------
  // Net profit = stake * (odds - 1). Floor guarantees profit <= cap.
  function calcStake(odds, overrideMasterStake) {
    if (overrideMasterStake && overrideMasterStake > 0) {
      const mult = S.syncRole === "follower" ? (S.syncMultiplier || 1.0) : 1.0;
      const scaled = Math.round(overrideMasterStake * mult);
      const min = S.cfg.minStake > 0 ? S.cfg.minStake : 1;
      let max = S.cfg.maxStake > 0 ? S.cfg.maxStake : Infinity;
      if (S.syncMaxStake > 0) max = Math.min(max, S.syncMaxStake);
      return Math.max(min, Math.min(max, scaled));
    }
    if (!odds || odds <= 1) return null;
    const raw = S.cfg.targetProfit / (odds - 1);
    const min = S.cfg.minStake > 0 ? S.cfg.minStake : 1;
    let max = S.cfg.maxStake > 0 ? S.cfg.maxStake : Infinity;
    if (S.syncMaxStake > 0) max = Math.min(max, S.syncMaxStake);
    let stake = Math.floor(raw * (S.syncRole === "follower" ? (S.syncMultiplier || 1.0) : 1.0));
    if (stake < min) stake = min;
    if (stake > max) stake = max;
    return stake;
  }

  // ---------- Betslip panel helpers ----------
  // Exact mapping (football.com live DOM): the place CTA is the BUTTON with
  // data-op="betslip-placebet" inside the betslip container. No text matching.
  function betslipRoots() {
    return $$("[data-op='betslip-container'], [data-op='betslip-bottom-sheet'], [data-op='betslip-single-container'], [data-op='betslip-multiple-container']");
  }
  // A rendered control can still be dead (market settling/suspended): clicking it
  // does nothing, so it must never be resolved as an actionable place target.
  function isDisabledControl(el) {
    if (!el) return false;
    if (el.disabled === true) return true;
    if (el.getAttribute && el.getAttribute("aria-disabled") === "true") return true;
    const cl = el.classList;
    if (cl && (cl.contains("is-disabled") || cl.contains("bet-disabled"))) return true;
    try { if (window.getComputedStyle(el).pointerEvents === "none") return true; } catch (_) {}
    return false;
  }
  function getPlaceBetButton(wantDisabled) {
    // 1) Canonical football.com op attribute inside the betslip roots.
    for (const root of betslipRoots()) {
      const b = $("[data-op='betslip-placebet']", root);
      if (b && b.offsetWidth > 0 && b.offsetHeight > 0 && !!wantDisabled === isDisabledControl(b)) return b;
    }
    // 2) Same op rendered outside a known root (bottom sheet re-renders).
    for (const b of $$("[data-op='betslip-placebet'], [data-op='betslip-accept-placebet'], [data-op='betslip-accept-changes-placebet']")) {
      if (!b || isOwnUi(b) || b.offsetWidth <= 0 || b.offsetHeight <= 0) continue;
      if (!!wantDisabled === isDisabledControl(b)) return b;
    }
    // 3) Football.com sometimes labels the combined CTA
    //    "Accept Changes and Place Bet"; match that text as a last resort.
    const re = /accept changes.*place bet|place bet.*accept changes|^place bet$|^accept changes$/i;
    for (const b of $$("button, [role='button'], a")) {
      if (isOwnUi(b) || b.offsetWidth <= 0 || b.offsetHeight <= 0) continue;
      const t = (b.innerText || b.textContent || "").replace(/\s+/g, " ").trim();
      if (!re.test(t)) continue;
      if (!!wantDisabled === isDisabledControl(b)) return b;
    }
    return null;
  }
  // Re-resolve at click time; fall back to the captured node only while it is
  // still live, so a control that went disabled mid-flow is never tapped.
  function placeClickTarget(fallback) {
    const fresh = getPlaceBetButton();
    if (fresh) return fresh;
    return fallback && !isDisabledControl(fallback) ? fallback : null;
  }

  function slipExpanded() {
    const pb = getPlaceBetButton();
    if (pb && pb.offsetWidth > 0) return true;
    const sels = slipSelections();
    if (sels.length > 0 && sels[0].offsetWidth > 0) return true;
    const ra = $("[data-op='betslip-remove-all']");
    if (ra && ra.offsetWidth > 0) return true;
    return false;
  }

  // Every affordance that can open the collapsed betslip. We try them all, on a
  // loop, instead of trusting a single selector (which is what made the old
  // "slip did not expand" aborts possible).
  function expandHandles() {
    const sels = [
      "[data-op='fast-betslip-single-expand']",
      "[data-op='fast-betslip-multiple-expand']",
      "[data-op='fast-betslip-container']",
      "[data-op='fast-betslip-single-container']",
      "[data-op='float-betslip-icon']",
      ".betslip-theme-icon--float",
      "[data-op='betslip-icon']",
      "button.beticon-inner",
      "[data-op='float-betslip-count']",
      "[data-op='betslip-count']",
      "[data-op='fast-betslip-multiple-count']",
      ".m-betslips-count",
      "[data-op='event-detail-header-open-bets-count']",
      "[data-op='bet-slip-odds']"
    ];
    const out = [];
    for (const s of sels) for (const el of $$(s)) if (el && el.offsetWidth > 0 && el.offsetHeight > 0) out.push(el);
    return out;
  }

  // Open the betslip, hard. Keeps hitting every expand affordance until it is
  // open; returns true the instant it is, and only false after the budget.
  async function ensureSlipExpanded(token) {
    if (slipExpanded()) return true;
    const handles = expandHandles();
    if (!handles.length) {
      await sleep(150);
      return !stale(token) && slipExpanded();
    }
    const deadline = Date.now() + 1800;
    while (Date.now() < deadline) {
      for (const h of expandHandles()) {
        if (stale(token)) return false;
        uclick(h);
        await sleep(60);
        if (stale(token)) return false;
        if (slipExpanded()) return true;
      }
      await sleep(80);
      if (stale(token)) return false;
      if (slipExpanded()) return true;
    }
    return !stale(token) && slipExpanded();
  }

  // Does the slip already hold our outcome? (checks active button state + expanded list + collapsed bar)
  function slipHasSelection(label, odds) {
    if (S.bound) {
      const btn = S.team === "home" ? S.bound.homeBtn : (S.team === "away" ? S.bound.awayBtn : null);
      if (btn && isBtnActive(btn)) return true;
    }
    const sels = slipSelections();
    if (sels.length > 0) {
      if (!odds && !label) return true;
      for (const s of sels) {
        const t = (s.textContent || "").replace(/\s+/g, " ");
        if (odds && (t.includes(String(odds)) || t.includes(Number(odds).toFixed(2)))) return true;
        if (label && t.toLowerCase().includes(String(label).toLowerCase())) return true;
      }
      return false;
    }
    const fbc = $("[data-op='fast-betslip-container'], [data-op='fast-betslip-single-expand'], [data-op='fast-betslip-multiple-expand']");
    if (fbc && fbc.offsetWidth > 0) {
      const t = (fbc.textContent || "").replace(/\s+/g, "");
      if (!odds && !label) return true;
      if (odds && (t.includes(String(odds)) || t.includes(Number(odds).toFixed(2)))) return true;
      if (label && t.toLowerCase().includes(String(label).toLowerCase())) return true;
      return false;
    }
    const countEl = $("[data-op='event-detail-header-open-bets-count'], [data-op='bet-slip-odds']");
    if (countEl) {
      const cnt = parseInt(countEl.textContent.trim(), 10);
      if (!isNaN(cnt) && cnt > 0) return true;
    }
    return false;
  }

  // ---------- Number keypad typing ----------
  // Current stake as shown on the trigger (digits only).
  function stakeShown() {
    const t = $("[data-op='betslip-keyboard-trigger']");
    if (!t) return "";
    const p = t.querySelector("p");
    return (((p ? p.textContent : t.textContent) || "").replace(/[^\d]/g, "")).trim();
  }

  async function typeStake(value) {
    const target = String(value);
    const token = S.epoch;
    if (stakeShown() === target) return true;
    const keypad = () => $(".stake-keyboard");
    const kbOpen = () => { const k = keypad(); return !!k && k.offsetWidth > 0; };

    const trig0 = $("[data-op='betslip-keyboard-trigger']");
    if (!trig0) { log("no stake trigger found"); return false; }
    uclick(trig0);
    if (!(await waitUntil(() => kbOpen() && !!$(".stake-keyboard button[data-op='appendKey']"), 2500, 40, token))) {
      log("keypad did not open"); return false;
    }
    await sleep(110);   // short settle; the retry below absorbs a rare dropped tap
    if (stale(token)) return false;

    // Mark a critical section: the stuck-lock watchdog must not force-release
    // (epoch bump / parallel keypad taps) while these keys are being pressed.
    S._critical = true;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (stale(token)) return false;
        const kb = keypad();
        if (!kb || !kb.isConnected) break;

        // Clear AND verify the field emptied. A silently-failed Clear is exactly
        // what let stale digits prefix the new stake (2857 typed onto 285 → 2852857,
        // then the loose endsWith() check accepted it). Bounded so it can never
        // out-wait a fixed sleep when the tap lands first time.
        if (stakeShown() !== "" && stakeShown() !== "0") {
          const clr = $("[data-op='clearAll']", kb);
          if (clr) uclick(clr);
          await waitUntil(() => stakeShown() === "" || stakeShown() === "0", 400, 30, token);
        }

        // Type; advance the instant the field reflects EXACTLY what we've typed.
        const key = (t) => $$("button[data-op='appendKey']", kb).find((b) => (b.textContent || "").trim() === t);
        let typed = "";
        for (const d of target) {
          if (stale(token)) return false;
          const btn = key(d);
          if (!btn) { log("keypad missing digit " + d); break; }
          uclick(btn);
          typed += d;
          await waitUntil(() => stakeShown() === typed, 200, 30, token);
        }

        if (stale(token)) return false;

        const done = $("[data-op='done-bottom']", kb);
        if (done) uclick(done);
        // Return as soon as the keypad closes instead of a fixed 500ms wait.
        await waitUntil(() => { const k = keypad(); return !k || k.offsetWidth === 0; }, 900, 40, token);

        if (stale(token)) return false;

        const shown = stakeShown();
        if (shown === target) return true;
        log(`stake shows ${shown} (wanted ${target}) — retry ${attempt + 1}`);
        const t = $("[data-op='betslip-keyboard-trigger']");
        if (t) uclick(t);
        if (!(await waitUntil(() => kbOpen() && !!$(".stake-keyboard button[data-op='appendKey']"), 1500, 40, token))) break;
        await sleep(110);
      }
      return false;
    } finally {
      S._critical = false;
      // Hard guarantee: never leave the keypad open for the next action to fight.
      const k = keypad();
      if (k && k.offsetWidth > 0) {
        const done = $("[data-op='done-bottom']", k);
        if (done) uclick(done);
      }
    }
  }

  // ---------- Betslip selection helpers ----------
  function slipSelections() {
    return $$("[data-op='betslip-selection']");
  }

  // ---------- Bet state introspection ----------
  // Exact mappings (football.com live DOM). Confirm/cancel are resolved ONLY
  // inside the Confirm-to-Pay modal hierarchy. No text matching.
  function confirmModalEl() {
    return $$("[data-op='betslip-confirm-to-pay-modal'], [data-op='betslip-confirm-to-pay-content'], [data-op='betslip-confirm-to-pay-sheet']")
      .find((e) => e.offsetWidth > 0 && e.offsetHeight > 0) || null;
  }

  function getConfirmButton() {
    const modal = confirmModalEl();
    if (!modal) return null;
    const b = modal.querySelector("[data-op='betslip-confirm-to-pay-confirm']");
    return b && b.offsetWidth > 0 ? b : null;
  }

  function getConfirmCancelButton() {
    const modal = confirmModalEl();
    if (!modal) return null;
    const b = modal.querySelector("[data-op='betslip-confirm-to-pay-cancel']");
    return b && b.offsetWidth > 0 ? b : null;
  }

  async function dismissConfirmModal() {
    if (!confirmModalOpen()) return true;
    const cancel = getConfirmCancelButton();
    if (cancel) {
      uclick(cancel);
      await waitUntil(() => !confirmModalOpen(), 1500, 50);
    }
    S.confirmOpenSeen = false;
    return !confirmModalOpen();
  }

  function confirmModalOpen() {
    return !!(getConfirmButton() || confirmModalEl());
  }

  function confirmAmount() {
    const content = $("[data-op='betslip-confirm-to-pay-content']");
    if (!content) return null;
    const m = (content.textContent || "").match(/NGN\s*[\d,]+(?:\.\d+)?/i);
    return m ? m[0] : null;
  }

  // =====================================================================
  //  THE 3-STAGE ENGINE
  // =====================================================================

  // STAGE 1 — ATTACK: select team, open/expand slip, type capped stake.
  function auxDomBlocked() {
    if (S.cfg.apiDirect) return false;
    if (!S.auxReady) { log("Aux setting is loading — order skipped"); return true; }
    if (!S.auxPick) return false;
    log("Aux market requires API direct submit — no single-game order sent");
    toast("Aux market requires API direct", "warning");
    return true;
  }
  async function stageAttack(team, internal, overrideMasterStake) {
    if (auxDomBlocked()) return;
    if (S.chain && !internal) { log("sequence running — ignoring attack"); return; }
    // State-gate: this side is already selected AND sitting in the slip at the
    // live odds — the UI is already where an attack would put it, so no-op
    // instead of queueing a redundant attack. In-flight duplicate presses are
    // dropped by acquire()'s dedupe key ("attack:<team>"). A different side
    // still switches, and an open confirm modal still steps back below.
    const sameOpt = isSameOption();
    if (!internal && (S.team === team || sameOpt) && S.stage === "dangerous" && slipHasSelection(null, S.odds)) {
      if (S.team !== team) {
        S.team = team;
        log(`ATTACK ${team.toUpperCase()}: same option as previous — already staged/staked`);
        renderHud();
      } else {
        log(`ATTACK ${team.toUpperCase()}: already staked — skipped`);
      }
      return;
    }
    let token;
    if (internal && S._chainToken !== null && S._chainToken !== undefined) {
      token = S._chainToken;                 // sequence already owns the lock
    } else {
      token = await acquire("attack", "attack:" + team);
      if (token === null) return;
    }
    try {
      // Re-validate at execution time: a queued attack must no-op if the side is
      // already staked (another action completed it while we waited).
      if (!internal && (S.team === team || sameOpt) && S.stage === "dangerous" && slipHasSelection(null, S.odds)) {
        if (S.team !== team) {
          S.team = team;
          log(`ATTACK ${team.toUpperCase()}: same option as previous — already staged/staked`);
          renderHud();
        } else {
          log(`ATTACK ${team.toUpperCase()}: already staked — skipped`);
        }
        return;
      }
      // --- If confirm modal is open, go back from confirm ---
      if (confirmModalOpen()) {
        log(`BACK from confirm modal -> ${team.toUpperCase()}`);
        await dismissConfirmModal();
        if (stale(token)) return;
        if (S.team === team || sameOpt) {
          S.team = team;
          // Returned back to the same team flow: ready at Dangerous
          S.stage = "dangerous";
          if (freshBound()) {
            const oddsNow = team === "home" ? btnOdds(S.bound.homeBtn) : btnOdds(S.bound.awayBtn);
            if (oddsNow && Math.abs(oddsNow - S.odds) > 0.001) {
              log(`odds moved ${S.odds} -> ${oddsNow}; re-staking`);
              S.odds = oddsNow;
              const newStake = calcStake(oddsNow);
              if (newStake) { S.stake = newStake; await typeStake(newStake); }
            }
          }
          return;
        }
      }

      // --- switch team if different: close the old side, then open the new ---
      // clearFlow (not cancelFlow) keeps this action's token/epoch alive.
      if (S.team && S.team !== team && S.stage !== "idle") {
        if (!sameOpt) {
          log(`team switch ${S.team.toUpperCase()} -> ${team.toUpperCase()}; clearing previous selection`);
          await clearFlow(true);
          if (stale(token)) return;
        } else {
          log(`team switch ${S.team.toUpperCase()} -> ${team.toUpperCase()}; same option — preserving betslip`);
        }
      }
      S.team = team;
      S.stage = "attack";
      S.oddsChangedDuringConfirm = false;

      // --- ensure bound market is available ---
      if (!freshBound()) {
        // bindMarket() also clicks the title to expand a collapsed market,
        // so always give it a chance to come up before giving up.
        bindMarket();
        if (!(await waitUntil(() => freshBound(), 2500, 150, token))) {
          log("market failed to expand");
          S.stage = "idle";
          return;
        }
      }
      if (stale(token)) return;

      // --- re-read LIVE odds from the freshly-bound buttons ---
      const odds = team === "home" ? btnOdds(S.bound.homeBtn) : btnOdds(S.bound.awayBtn);
      S.odds = odds;
      S.oddsHome = btnOdds(S.bound.homeBtn);
      S.oddsAway = btnOdds(S.bound.awayBtn);
      S.lastOddsSeen = odds;
      if (!odds) { log("no live odds on buttons (market locked?)"); return; }

      const btn = team === "home" ? S.bound.homeBtn : S.bound.awayBtn;
      const alreadyActive = isBtnActive(btn);
      const alreadyInSlip = slipHasSelection(null, odds);

      if (alreadyActive || alreadyInSlip || (sameOpt && selectionCount() > 0)) {
        log(`ATTACK ${team.toUpperCase()} @ ${odds} (already selected — staking)`);
      } else {
        log(`ATTACK ${team.toUpperCase()} @ ${odds}`);
        uclick(btn);
        await waitUntil(() => isBtnActive(btn) || slipHasSelection(null, odds), 800, 40);
      }

      // --- open the slip; if the selection didn't stick, re-click and retry ---
      let opened = await ensureSlipExpanded();
      for (let attempt = 0; !opened && attempt < 2 && !stale(token); attempt++) {
        freshBound();
        const live = team === "home" ? (S.bound && S.bound.homeBtn) : (S.bound && S.bound.awayBtn);
        if (live && live.isConnected && (!isBtnActive(live) || !slipHasSelection(null, odds))) {
          log(`ATTACK ${team.toUpperCase()}: selection didn't stick — re-clicking (${attempt + 1})`);
          uclick(live);
          await waitUntil(() => isBtnActive(live) || slipHasSelection(null, odds), 800, 40);
        }
        opened = await ensureSlipExpanded();
      }
      if (!opened) { log("betslip could not be opened after retries — aborting attack"); S.stage = "idle"; return; }
      if (stale(token)) return;
      const stake = calcStake(odds, overrideMasterStake);
      if (!stake) { log(`stake n/a (odds ${odds})`); return; }
      S.stake = stake;
      const ok = await typeStake(stake);
      if (!ok) { log("stake typing failed"); S.stage = "idle"; return; }
      if (stale(token)) return;
      S.stage = "dangerous";
      const potentialWin = (odds * stake).toFixed(2);
      const netProfit = ((odds - 1) * stake).toFixed(2);
      log(`stake=${stake}  win=${potentialWin}  profit=${netProfit} (cap=${S.cfg.targetProfit})  READY`);
      if (S.syncRole === "master" && !internal) {
        broadcastSyncAction("ATTACK", { team, masterStake: S.stake });
      } else if (S.syncRole === "follower") {
        sendSyncTelemetry({
          action: "ATTACK",
          status: "ARMED",
          odds,
          stake: S.stake,
          balance: S.balance
        });
      }
    } catch (e) {
      log("attack error: " + e.message);
      S.stage = "idle";
    } finally {
      if (!internal || token !== S._chainToken) release(token);
      renderHud();
    }
  }

  // STAGE 2 — DANGEROUS: click Place Bet -> Confirm-to-Pay modal.
  async function stageDangerous(internal) {
    if (auxDomBlocked()) return;
    if (S.chain && !internal) return;
    if (S.stage !== "dangerous" && S.stage !== "attack") { log("not in dangerous stage"); return; }
    // State-gate: the confirm modal is already open, so Place Bet has already
    // been actioned — never queue a second place-bet (double-bet guard).
    if (!internal && confirmModalOpen()) { log("DANGEROUS: confirm modal already open — skipped"); return; }
    let token;
    if (internal && S._chainToken !== null && S._chainToken !== undefined) { token = S._chainToken; }
    else {
      token = await acquire("dangerous");
      if (token === null) return;
    }
    try {
      // Re-validate at execution time: a queued place-bet must abort if the
      // confirm modal is already open (another action advanced the flow).
      if (confirmModalOpen()) { log("DANGEROUS: confirm modal already open — aborted"); return; }
      if (!(await ensureSlipExpanded())) { log("could not open betslip for place-bet — aborting"); return; }
      const pb = getPlaceBetButton();
      if (!pb) {
        log(getPlaceBetButton(true) ? "Place Bet disabled — not clicking (market settling/suspended)" : "no Place Bet / Accept Changes button");
        return;
      }
      const loginCta = $("[data-op='betslip-login-or-balance'] a[href*='login' i]");
      if (loginCta && loginCta.offsetWidth > 0) { log("NOT LOGGED IN — place-bet would redirect"); return; }
      // LAST-MOMENT live-odds guard: re-read the bound button directly
      let oddsNow = S.odds;
      if (freshBound()) {
        oddsNow = S.team === "home" ? btnOdds(S.bound.homeBtn) : btnOdds(S.bound.awayBtn);
        S.oddsHome = btnOdds(S.bound.homeBtn); S.oddsAway = btnOdds(S.bound.awayBtn);
      }
      if (!oddsNow) { log("no live odds — aborting place-bet (market locked?)"); S.stage = "attack"; return; }
      if (Math.abs(oddsNow - S.odds) > 0.001) {
        log(`odds moved ${S.odds} -> ${oddsNow}; re-staking`);
        S.odds = oddsNow;
        const stake = calcStake(oddsNow);
        if (stake) { S.stake = stake; await typeStake(stake); }
      }
      if (stale(token)) return;
      // Click Place Bet (synthetic first, native .click() only if the modal
      // doesn't appear) — re-resolve the button each try since the drawer re-renders.
      const clicked = await clickAndVerify(
        () => placeClickTarget(pb),
        confirmModalOpen,
        2500
      );
      if (confirmModalOpen()) {
        S.stage = "goal";
        S.confirmOpenSeen = true;
        log(`DANGEROUS -> confirm modal: ${confirmAmount() || "?"}  AWAITING GOAL`);
        if (S.syncRole === "master" && !internal) broadcastSyncAction("DANGEROUS");
      } else {
        log(clicked ? "Place Bet clicked but confirm modal did not appear" : "Place Bet button not clickable");
        S.stage = "dangerous";
      }
    } catch (e) {
      log("dangerous error: " + e.message);
    } finally {
      if (!internal || token !== S._chainToken) release(token);
      renderHud();
    }
  }

  // STAGE 3 — GOAL: click Confirm to place the bet.
  async function stageGoal(internal) {
    if (auxDomBlocked()) return;
    if (S.chain && !internal) return;
    if (!confirmModalOpen() && !getConfirmButton()) { log("no confirm modal open"); return; }
    let token;
    if (internal && S._chainToken !== null && S._chainToken !== undefined) { token = S._chainToken; }
    else {
      token = await acquire("goal");
      if (token === null) return;
    }
    try {
      // live-odds re-verification before commit
      const oddsNow = S.team ? (S.team === "home" ? S.oddsHome : S.oddsAway) : 0;
      if (oddsNow && Math.abs(oddsNow - S.odds) > 0.001) {
        S.oddsChangedDuringConfirm = true;
        log(`ODDS MOVED ${S.odds} -> ${oddsNow} while confirming`);
      }
      const c = getConfirmButton();
      if (!c) { log("no Confirm button"); return; }
      if (stale(token)) { log("goal aborted before confirm"); return; }
      log(`GOAL: CONFIRM sent (${confirmAmount() || "?"})`);
      // A retry only happens if the modal is STILL open AND no success message
      // is showing, so a successful first click can never double-place.
      const betDone = () => !confirmModalOpen() || /bet successful/i.test(document.body.innerText || "");
      await clickAndVerify(() => getConfirmButton() || c, betDone, 2500);
      await sleep(1500);
      if (!confirmModalOpen()) {
        const win = /bet successful/i.test(document.body.innerText || "");
        S.stage = "idle";
        S.team = null;
        S.confirmOpenSeen = false;
        S._placed = true;   // confirm click completed → a bet really went through
        if (win) log("BET SUCCESSFUL ✓");
        else log("modal closed (check Open Bets)");
        if (S.syncRole === "master" && !internal) broadcastSyncAction("CONFIRM");
        if (S.syncRole === "follower") {
          sendSyncTelemetry({
            action: "CONFIRM",
            status: win ? "PLACED" : "FAILED",
            placed: win,
            odds: S.odds,
            stake: S.stake,
            balance: S.balance
          });
        }
        if (!internal) postSettlementFlow(S.tabRole || "home");
      } else {
        log("modal still open — confirm may have failed");
        if (S.syncRole === "follower") {
          sendSyncTelemetry({
            action: "CONFIRM",
            status: "FAILED",
            placed: false,
            error: "Modal still open"
          });
        }
      }
    } catch (e) {
      log("goal error: " + e.message);
    } finally {
      if (!internal || token !== S._chainToken) release(token);
      renderHud();
    }
  }

  // One-shot full sequence used by HUD big buttons: attack+dangerous (+goal if armed)
  async function runSequence(team, withConfirm) {
    if (auxDomBlocked()) return;
    if (S.chain) { log("busy"); return; }
    // State-gate: a one-shot is heavy and auto-advances the whole flow; if the
    // lock is already held the UI is progressing — skip rather than queue a
    // parallel sequence that would re-drive attack→dangerous.
    if (S.busy) { log("sequence: action in progress — skipped"); return; }
    const token = await acquire("sequence", "sequence:" + team);
    if (token === null) return;
    S.chain = true;
    S._chainToken = token;
    S._placed = false;
    try {
      if ((confirmModalOpen() || getConfirmButton()) && withConfirm) {
        log(`SEQUENCE ${team.toUpperCase()}: confirm modal already open -> clicking confirm immediately`);
        await stageGoal(true);
        if (S.stage === "idle" && S._placed) postSettlementFlow(team);
        return;
      }

      await stageAttack(team, true);
      if (S.stage === "dangerous" && !stale(token)) {
        await stageDangerous(true);
        if (withConfirm && !stale(token)) {
          if (!confirmModalOpen()) {
            await waitUntil(() => confirmModalOpen() || !!getConfirmButton(), 2500, 50);
          }
          if ((confirmModalOpen() || getConfirmButton()) && !stale(token)) {
            await sleep(120);
            await stageGoal(true);
          }
        }
      }
      if (withConfirm && S.stage === "idle" && S._placed) postSettlementFlow(team);
    } finally {
      if (S._chainToken === token) { S.chain = false; S._chainToken = null; }
      release(token);
      renderHud();
    }
  }

  // ---------- 2-Tab Workflow Fast Strike (Dangerous -> Goal) ----------
  async function strikeDangerousAndGoal(team) {
    if (auxDomBlocked()) return false;
    if (S.cfg.apiDirect) {
      log(`⚡ API STRIKE ${team.toUpperCase()} (instant submit)`);
      if (S.syncRole === "master") broadcastSyncAction("STRIKE", { team });
      return apiOrder(team);
    }
    if (S.syncRole === "master") broadcastSyncAction("STRIKE", { team });
    if (S.chain) { log("busy"); return; }
    if (S.busy && S.heldBy !== "attack") { log("strike: action in progress — skipped"); return; }
    const token = await acquire("strike", "strike:" + team);
    if (token === null) return;
    S.chain = true;
    S._chainToken = token;
    S._placed = false;
    try {
      log(`⚡ STRIKE ${team.toUpperCase()} (2-Tab Direct Dangerous -> Goal)`);
      if (confirmModalOpen() || getConfirmButton()) {
        log(`STRIKE ${team.toUpperCase()}: confirm modal already open -> clicking confirm immediately`);
        await stageGoal(true);
        if (S.stage === "idle" && S._placed) postSettlementFlow(team);
        return;
      }

      const sameOpt = isSameOption();
      if ((S.stage !== "dangerous" && S.stage !== "attack") || (S.team !== team && !sameOpt)) {
        log(`STRIKE: not armed on ${team.toUpperCase()} — attacking now`);
        await stageAttack(team, true);
      } else if (S.team !== team && sameOpt) {
        S.team = team;
        log(`STRIKE: ${team.toUpperCase()} shares same option as previous — proceeding directly`);
      }
      if ((S.stage === "dangerous" || S.stage === "attack") && !stale(token)) {
        await stageDangerous(true);
        if (!stale(token)) {
          if (!confirmModalOpen()) {
            await waitUntil(() => confirmModalOpen() || !!getConfirmButton(), 2500, 50);
          }
          if ((confirmModalOpen() || getConfirmButton()) && !stale(token)) {
            await sleep(60);
            await stageGoal(true);
          }
        }
      }
      if (S.stage === "idle" && S._placed) {
        postSettlementFlow(team);
      }
    } finally {
      if (S._chainToken === token) { S.chain = false; S._chainToken = null; }
      release(token);
      renderHud();
    }
  }

  function autoPreArmIfTabRole(force) {
    if (S.tabRole !== "home" && S.tabRole !== "away") return;
    if (S.chain || S.busy) return;
    if (!force && S.team === S.tabRole && (confirmModalOpen() || S.stage === "goal")) return;

    if (S.team && S.team !== S.tabRole && S.stage !== "idle") {
      log(`2-Tab mode: Clearing ${S.team.toUpperCase()} before arming dedicated ${S.tabRole.toUpperCase()}`);
      clearFlow(true).then(() => {
        if (!confirmModalOpen() && !S.busy && !S.chain) {
          log(`2-Tab mode: Pre-arming ${S.tabRole.toUpperCase()} -> Stay on Confirm`);
          runSequence(S.tabRole, false);
        }
      });
      return;
    }
    if (confirmModalOpen()) return;
    log(`2-Tab mode: Pre-arming ${S.tabRole.toUpperCase()} -> Stay on Confirm`);
    runSequence(S.tabRole, false);
  }

  async function postSettlementFlow(team) {
    const targetTeam = team || S.tabRole || "home";

    // 1) If rebet is enabled, attempt rebet
    if (S.cfg.rebetEnabled) {
      log("Bet settled: checking for Rebet availability...");
      let rb = null;
      const t0 = Date.now();
      while (Date.now() - t0 < 2000) {
        rb = getRebetButton();
        if (rb) break;
        await sleep(100);
      }
      if (rb) {
        log("Rebet button detected -> starting rebet cycle");
        await rebetCycle();
      } else {
        log("Rebet unavailable -> proceeding to auto re-arm");
      }
    }

    // 2) Dismiss success dialog / clear residual betslip
    const ok = $("[data-op='betslip-success-ok'], [data-op='betslip-success-close']");
    if (ok && ok.offsetWidth > 0) { uclick(ok); await sleep(300); }
    if (selectionCount() > 0 || slipExpanded()) { await clearAllBetslipSelections(); }
    S.stage = "idle"; S.team = null; S.confirmOpenSeen = false;

    // 3) Auto re-arm if in dedicated tab mode
    if (S.tabRole === "home" || S.tabRole === "away") {
      log(`2-Tab mode: Auto-re-arming ${S.tabRole.toUpperCase()}`);
      setTimeout(() => {
        if (!confirmModalOpen() && !S.busy && !S.chain) {
          runSequence(S.tabRole, false);
        }
      }, 400);
    }
  }

  // ---------- Betslip selection clearing ----------
  // What's still sitting in the betslip (covers the collapsed bar + expanded list).
  function selectionCount() {
    const expanded = slipSelections().length;
    if (expanded) return expanded;
    const single = $("[data-op='fast-betslip-single-container']");
    if (single && single.offsetWidth > 0) return 1;
    const cnt = $("[data-op='fast-betslip-multiple-count']");
    if (cnt) {
      const v = parseInt((cnt.textContent || "").replace(/[^0-9]/g, ""), 10);
      if (!isNaN(v) && v > 0) return v;
    }
    return 0;
  }

  async function clearAllBetslipSelections(token) {
    for (let pass = 0; pass < 5; pass++) {
      if (stale(token)) return;
      let acted = false;

      // 1) Collapsed single-selection bar: click its trash icon.
      //    NB: fast-betslip-single-close is only the collapse "X" — clicking it
      //    just minimizes the slip without deleting, which is the old bug.
      const singleRemove = $("[data-op='fast-betslip-single-content-remove']");
      if (singleRemove && singleRemove.offsetWidth > 0) {
        uclick(singleRemove);
        await sleep(500);
        if (stale(token)) return;
        acted = true;
        if (selectionCount() === 0) break;
        continue;
      }

      // 2) Expanded (or multiple) slip: remove-all, then per-row trash fallback.
      if (!slipExpanded() && !(await ensureSlipExpanded(token))) break;
      if (stale(token)) return;

      const ra = $("[data-op='betslip-remove-all']");
      if (ra && ra.offsetWidth > 0) {
        uclick(ra);
        await waitUntil(() => !!$("[data-op='remove-betslip-confirm-dialog-ok']"), 1200, 60, token);
        if (stale(token)) return;
        const okBtns = $$("[data-op='remove-betslip-confirm-dialog-ok']");
        const ok = okBtns.find((b) => b.offsetWidth > 0) || okBtns[0];
        if (ok) { uclick(ok); await sleep(300); }
        if (stale(token)) return;
        acted = true;
      }
      for (const sel of slipSelections()) {
        if (stale(token)) return;
        const trash = sel.querySelector('[role="button"]') || sel.querySelector("svg");
        if (trash) { uclick(trash); await sleep(250); acted = true; }
      }

      if (stale(token)) return;

      if (selectionCount() === 0) break;
      if (!acted) break;
    }

    // 3) Only collapse the drawer once the slip is actually empty.
    if (!stale(token) && selectionCount() === 0 && slipExpanded()) {
      const closeHandle = $("[data-op='fast-betslip-single-close'], [data-op='fast-betslip-multiple-close']");
      if (closeHandle && closeHandle.offsetWidth > 0) {
        uclick(closeHandle);
        await sleep(200);
      }
    }

    log(selectionCount() === 0 ? "betslip cleared" : `betslip still has ${selectionCount()} selection(s)`);
  }

  // ---------- Cancel / reset ----------
  // The cleanup itself: close modal/keypad, remove selections, drop the flow
  // state. Touches neither the lock nor the epoch, so it is safe to call while
  // already holding the lock (e.g. a team switch mid-attack) — doing so must
  // NOT invalidate the caller's own token.
  async function clearFlow(silent, token) {
    // 0) cancel pick mode if active
    cancelPickMode();

    // 1) close confirm modal if open
    await dismissConfirmModal();
    if (stale(token)) return;

    // 2) close keypad if open
    const kb = $(".stake-keyboard");
    if (kb) {
      const done = $("[data-op='done-bottom']", kb);
      if (done) {
        uclick(done);
        await sleep(200);
        if (stale(token)) return;
      }
    }

    // 3) thoroughly clear and remove all active bet selections
    await clearAllBetslipSelections(token);
    if (stale(token)) return;

    S.stage = "idle";
    S.team = null;
    S.confirmOpenSeen = false;
    S.oddsChangedDuringConfirm = false;
    if (!silent) log("flow RESET (all selections removed)");
  }

  // Is there anything to reset? Reset is a heavy, state-clearing action — if the
  // UI is already clean (idle, no modal/keypad/slip/pick, nothing in flight) a
  // reset press is a no-op, and a reset already running absorbs repeats.
  function resetNeeded() {
    if (S.busy) return S.heldBy !== "reset";   // in flight: abort, unless a reset is already doing it
    if (S.chain) return true;
    if (S.stage !== "idle") return true;
    if (picking) return true;
    const kb = $(".stake-keyboard");
    if (kb && kb.offsetWidth > 0) return true;
    if (selectionCount() > 0) return true;
    if (slipExpanded()) return true;
    if (confirmModalOpen()) return true;
    return false;
  }

  async function cancelFlow(silent) {
    if (S.syncRole === "master") broadcastSyncAction("RESET");
    if (!resetNeeded()) {
      if (!silent) log("reset: already idle — skipped");
      return;
    }
    S.epoch++;                 // abort anything in flight — reset always wins
    S.chain = false;
    S._chainToken = null;
    const token = S.epoch;     // cancelFlow now owns the lock
    S.busy = true; S.heldBy = "reset"; S.heldKey = "reset"; S.busySince = Date.now();
    try {
      await clearFlow(silent, token);
    } catch (e) {
      log("cancel error: " + e.message);
    } finally {
      release(token);
      renderHud();
    }
  }

  // The HUD X is an emergency stop. It does not start another reset: pressing
  // it while reset is busy must release the UI immediately and prevent the old
  // cleanup from issuing later clicks when its pending wait resolves.
  function forceCancel() {
    const sentOrder = !!S._apiRequestSent;
    S.epoch++;
    S.chain = false; S._chainToken = null;
    S._restakeTarget = null;
    S._rebetQueued = false;
    S._activityAbort = true;
    S._activityGen = (S._activityGen || 0) + 1;
    while (S.waiters.length) { try { S.waiters.shift().resolve(null); } catch (_) {} }
    try { S._apiAbort?.abort(); } catch (_) {}
    S.busy = false; S.heldBy = ""; S.heldKey = ""; S.busySince = 0;
    S.stage = "idle"; S.team = null; S.confirmOpenSeen = false;
    S.oddsChangedDuringConfirm = false;
    S._placed = false;
    cancelPickMode();
    log(sentOrder ? "force stopped; order may have reached the site — check bet history" : "force stopped");
    renderHud();
  }

  // =====================================================================
  //  REBET  (capped auto-loop; immediate mode — reads the post-deduction balance)
  // =====================================================================
  // Balance, read from the betslip's top-right wallet element.
  function readBalance() {
    // Read ONLY the wallet element — never a random "NGN x" on the page, which
    // can be the stake on the success sheet. Returns 0 if not rendered yet.
    for (const sel of ["[data-op='betslip-login-or-balance']", "[data-op='balance-section']"]) {
      const el = $(sel);
      if (!el) continue;
      const m = (el.textContent || "").match(/([\d,]+(?:\.\d+)?)/);
      if (m) { const n = parseFloat(m[1].replace(/,/g, "")); if (isFinite(n) && n > 0) return n; }
    }
    return 0;
  }

  function getRebetButton() {
    if (S.cfg.rebetSelector) {
      try { const el = $(S.cfg.rebetSelector); if (el && el.offsetWidth > 0) return el; } catch (e) {}
    }
    // Verified on football.com: the post-bet success sheet's Rebet button.
    const known = $("[data-op='betslip-success-rebet']");
    if (known && known.offsetWidth > 0) return known;
    const byOp = $$("[data-op*='rebet' i], [data-op*='re-bet' i]").find((e) => e.offsetWidth > 0);
    if (byOp) return byOp;
    return null;
  }

  // Odds shown on the repopulated slip (locked price); fallback to the button.
  function rebetOdds() {
    const o = $("[data-op='betslip-outcome-odds-display']");
    if (o) { const n = parseFloat((o.textContent || "").replace(/[^\d.]/g, "")); if (isFinite(n) && n > 1) return n; }
    return S.team === "away" ? btnOdds(S.bound && S.bound.awayBtn) : btnOdds(S.bound && S.bound.homeBtn);
  }

  // Next stake: <= profit cap AND >=1 NGN below the previous stake AND affordable
  // from the (post-deduction) balance above the floor. 0 = stop.
  function rebetStake(odds, balance) {
    if (!odds || odds <= 1) return 0;
    const min = S.cfg.minStake || 1;
    const cap = calcStake(odds) || 0;
    const prev = S.prevStake || S.stake || 0;
    const step = prev > 0 ? Math.max(min, prev - 1) : cap;
    const affordable = Math.floor(balance - (S.cfg.floorBalance || 0));
    const max = S.cfg.maxStake > 0 ? S.cfg.maxStake : Infinity;
    let stake = Math.min(cap, step, affordable, max);
    if (!stake || stake < min) return 0;
    return Math.floor(stake);
  }

  function maybeStartRebet() {
    if (!S.cfg.rebetEnabled || S._rebetRunning || S._rebetQueued) return;
    S._rebetQueued = true;   // single-flight: only one scheduled start at a time
    setTimeout(() => { S._rebetQueued = false; rebetCycle(); }, 0);
  }

  // ---------- Page keep-alive activity ----------
  // Sites go stale/laggy when idle. Periodically run a harmless select → stake →
  // reset on the bound market so the page stays fully interactive, then clear it
  // (nothing is ever placed — it stops at DANGEROUS and resets).
  let _activityTimer = null;
  let _lastSweep = 0;
  function activityTeam() { return S.cfg.armTeam === "away" ? "away" : "home"; }
  // Drop the site's CacheStorage + resource-timing buffer + browser HTTP cache
  // (never cookies or localStorage) so a long-running SPA can't accumulate cache/memory and lag.
  function cacheSweep(force = false) {
    const now = Date.now();
    if (!force && now - _lastSweep < 10 * 60 * 1000) return;   // at most once every 10 min unless forced
    _lastSweep = now;
    try {
      if (window.caches && caches.keys) {
        caches.keys().then((ks) => {
          if (ks && ks.length) {
            ks.forEach((k) => caches.delete(k));
          }
        });
      }
    } catch (e) {}
    try { performance.clearResourceTimings(); } catch (e) {}
    try {
      chrome.runtime.sendMessage({ type: "FORCE_CLEAR_CACHE" }, () => void chrome.runtime.lastError);
    } catch (e) {}
    if (force) log("cache: force sweep executed");
  }
  async function activityPing() {
    if (!S.cfg.activityEnabled) return;
    if (S.busy || S.chain || S.stage !== "idle" || confirmModalOpen()) return;
    try {
      cacheSweep();
      log("keep-alive: attack + reset");
      await stageAttack(activityTeam());
      await sleep(2500);                       // let the slip open + stake settle
      if (!S.busy && !S.chain) await cancelFlow(true);
    } catch (e) {}
  }
  function restartActivity() {
    if (_activityTimer) { clearInterval(_activityTimer); _activityTimer = null; }
    if (!S.cfg.activityEnabled) return;
    const ms = Math.max(6000, S.cfg.activityMs || 120000);
    _activityTimer = setInterval(activityPing, ms);
  }

  async function rebetCycle() {
    if (!S.cfg.rebetEnabled || S._rebetRunning) return;
    if (S.chain) { log("rebet: busy"); return; }
    const token = await acquire("rebet");
    if (token === null) return;
    S._rebetRunning = true;
    S.chain = true; S._chainToken = token;
    S.rebetCount = 0;
    const keepTeam = S.team || "home";
    try {
      const maxN = S.cfg.maxRebets || 10;
      while (S.rebetCount < maxN) {
        if (stale(token)) { log("rebet: aborted"); break; }

        const rb = getRebetButton();
        if (!rb) { log("rebet: Rebet button not found — stop (set 'Rebet sel')"); break; }

        log(`REBET ${S.rebetCount + 1}/${maxN}`);
        uclick(rb);
        // Wait for the slip to repopulate and expand it. The wallet balance is
        // ONLY rendered while the slip is open, so read it here — not before.
        await waitUntil(() => slipSelections().length > 0 || !!$("[data-op='betslip-keyboard-trigger']"), 4000, 60, token);
        if (!(await ensureSlipExpanded())) { log("rebet: could not open betslip — stop"); break; }

        let bal = readBalance();
        if (!(bal > 0)) { await waitUntil(() => readBalance() > 0, 3000, 100, token); bal = readBalance(); }
        if (!(bal > 0)) { log("rebet: balance unreadable — stop"); break; }
        if (bal < (S.cfg.floorBalance || 0)) { log(`rebet: balance ₦${bal.toFixed(2)} ≤ min bal — stop`); break; }
        if (!(await waitUntil(() => rebetOdds() > 1, 3000, 80, token))) { log("rebet: odds not readable — stop"); break; }
        if (stale(token)) break;

        const odds = rebetOdds();
        const cap = calcStake(odds) || 0;
        const prev = S.prevStake || S.stake || 0;
        const stake = rebetStake(odds, bal);
        log(`rebet ${S.rebetCount + 1}: bal ₦${bal.toFixed(2)} odds ${odds} cap ${cap} prev ${prev} → stake ${stake || 0}`);
        if (!stake) { log("rebet: stake below minimum — stop"); break; }

        S.team = keepTeam;
        S.odds = odds; S.lastOddsSeen = odds; S.stake = stake;
        if (!(await typeStake(stake))) { log("rebet: stake typing failed — stop"); break; }
        if (stale(token)) break;

        S.stage = "dangerous"; S.oddsChangedDuringConfirm = false;
        await stageDangerous(true);
        if (!confirmModalOpen()) { log("rebet: confirm modal did not open — stop"); break; }
        await stageGoal(true);

        S.prevStake = stake;
        S.rebetCount++;
        S.team = keepTeam;
        if (S.stage !== "idle") { log("rebet: confirm incomplete — stop"); break; }
        await waitUntil(() => !!getRebetButton(), 4000, 80, token);
      }
      const ok = $("[data-op='betslip-success-ok'], [data-op='betslip-success-close']");
      if (ok && ok.offsetWidth > 0) { uclick(ok); await sleep(300); }
      if (selectionCount() > 0 || slipExpanded()) { await clearAllBetslipSelections(); }
      S.stage = "idle"; S.team = null; S.confirmOpenSeen = false;
      log(`rebet finished — ${S.rebetCount} placed (reset)`);
    } catch (e) {
      log("rebet error: " + e.message);
    } finally {
      S._rebetRunning = false;
      S.chain = false; S._chainToken = null;
      release(token);
      renderHud();
      if (S.tabRole === "home" || S.tabRole === "away") {
        setTimeout(() => autoPreArmIfTabRole(true), 400);
      }
    }
  }

  // =====================================================================
  //  LIVE ODDS WATCHDOG  (real-time recalculation)
  // =====================================================================
  // Re-type the capped stake after a live-odds move. Runs under the same lock
  // as manual actions so it can never race one; bails if the confirm modal opens.
  // Coalesced + single-flight: a fast-moving market OVERWRITES the pending target
  // instead of stacking a backlog, so the newest stake is applied with no added
  // latency the instant the lock frees. Manual actions queued ahead still win.
  async function restake(value) {
    S._restakeTarget = value;
    if (S._restakeRunning) return;          // the runner will pick up the newest target
    S._restakeRunning = true;
    try {
      while (S._restakeTarget !== null) {
        const target = S._restakeTarget;
        S._restakeTarget = null;
        const token = await acquire("restake");
        if (token === null) continue;       // dropped by a reset — take the next value
        try {
          // State-gate at execution time: only re-type while the slip is still
          // editable and the confirm modal is closed.
          if (stale(token) || confirmModalOpen()) return;
          if (S.stage !== "attack" && S.stage !== "dangerous") return;
          if (target === S.stake && stakeShown() === String(target)) continue;  // already correct
          const ok = await typeStake(target);
          if (ok) { S.stake = target; log(`stake re-capped → ${target}`); }
        } finally {
          release(token);
          renderHud();
        }
      }
    } finally {
      S._restakeRunning = false;
    }
  }

  async function waitForPlaceButton(timeoutMs) {
    const deadline = Date.now() + (timeoutMs || 1500);
    let el = getPlaceBetButton();
    while (!el && Date.now() < deadline) {
      await sleep(100);
      el = getPlaceBetButton();
    }
    return el;
  }

  let _confirmRefreshRunning = false;
  async function refreshConfirmOdds(liveOdds, newStake) {
    if (_confirmRefreshRunning) return;
    if (S._critical) return;
    if (S.busy && (S.heldBy === "goal" || S.heldBy === "reset" || S.heldBy === "sequence")) return;
    if (!confirmModalOpen() && S.stage !== "goal") return;
    if (!liveOdds || liveOdds <= 1.0) return;

    _confirmRefreshRunning = true;
    const oldOdds = S.odds;
    const token = await acquire("confirm-refresh");
    if (token === null) {
      _confirmRefreshRunning = false;
      return;
    }

    try {
      if (S._critical || stale(token)) return;
      log(`ODDS MOVED (${oldOdds} -> ${liveOdds}) on confirm — cycling back to update`);
      flashAlert(`ODDS CHANGED: ${oldOdds} → ${liveOdds} — UPDATING`, "amber");
      playAlertTone("warning");

      // 1. Go back from confirm modal
      const dismissed = await dismissConfirmModal();
      if (!dismissed && confirmModalOpen()) {
        await dismissConfirmModal();
      }
      if (stale(token)) return;

      // 2. Change the odds & stake in betslip
      await ensureSlipExpanded();

      let currentLive = liveOdds;
      if (freshBound()) {
        const bl = S.team === "home" ? btnOdds(S.bound.homeBtn) : btnOdds(S.bound.awayBtn);
        if (bl && bl > 1.0) currentLive = bl;
      }

      S.odds = currentLive;
      S.lastOddsSeen = currentLive;

      const targetStake = calcStake(currentLive);
      if (targetStake) {
        S.stake = targetStake;
        const inp = getStakeInput();
        if (inp && (inp.value || "").trim() !== String(targetStake)) {
          await typeStake(targetStake);
        }
      }
      if (stale(token)) return;

      // 3. Return to stay on confirm
      await sleep(150);
      const pb = await waitForPlaceButton(2500);
      if (!pb) {
        log("Place bet button not found after odds update");
        S.stage = "dangerous";
        return;
      }

      await clickAndVerify(() => placeClickTarget(pb), confirmModalOpen, 3500);

      // 4. Verify back on confirm
      if (confirmModalOpen()) {
        S.stage = "goal";
        S.confirmOpenSeen = true;
        S.oddsChangedDuringConfirm = false;
        log(`BACK ON CONFIRM: ${S.team.toUpperCase()} @ ${currentLive} (stake: ${S.stake})`);
        flashAlert(`STAYING ON CONFIRM: ${S.team.toUpperCase()} @ ${currentLive}`, "green");
      } else {
        log("Could not return to confirm modal — stopped at dangerous");
        S.stage = "dangerous";
      }
    } catch (err) {
      log("refreshConfirmOdds error: " + err.message);
    } finally {
      _confirmRefreshRunning = false;
      release(token);
      renderHud();
    }
  }

  function watchdog() {
    try {
      unlockIfStuck();   // never stay locked out if an action wedged
      renderClock();     // age/refresh the 365-vs-football time difference
      if (!S.bound) {
        if (S.stage === "idle" && S.armedHome && !S.busy && !S.chain) {
          const now = Date.now();
          if (!S._nextBindTry || now >= S._nextBindTry) {
            S._nextBindTry = now + 5000;
            bindMarket(true);
          }
        }
        return;
      }
      if ((S.tabRole === "home" || S.tabRole === "away") && !confirmModalOpen() && S.stage !== "goal" && !S.busy && !S.chain) {
        const now = Date.now();
        if (!S._nextPreArmTry || now >= S._nextPreArmTry) {
          S._nextPreArmTry = now + 2500;
          autoPreArmIfTabRole();
        }
      }
      const hb = S.bound.homeBtn, ab = S.bound.awayBtn;
      if (!hb || !hb.isConnected || !ab || !ab.isConnected) {
        freshBound();
        return;
      }
      const ho = btnOdds(hb), ao = btnOdds(ab);
      let changed = false;
      if (ho && (ho !== S.oddsHome || ho !== S.boundLastHome)) changed = true;
      if (ao && (ao !== S.oddsAway || ao !== S.boundLastAway)) changed = true;
      S.oddsHome = ho; S.oddsAway = ao;
      S.boundLastHome = ho; S.boundLastAway = ao;

      // suspended/locked detection: button loses odds text
      const locked = !ho || !ao;
      if (locked) {
        if (!S.lockedNotified) {
          log("MARKET LOCKED/SUSPENDED");
          S.lockedNotified = true;
          flashAlert("MARKET LOCKED", "red");
          if (confirmModalOpen() || S.stage === "goal") {
            playAlertTone("lock");
            triggerHudPulse(3500);
          }
        }
        return;
      }
      S.lockedNotified = false;

      if (changed) {
        // recalc displayed stake
        if (S.team && (S.stage === "attack" || S.stage === "dangerous" || S.stage === "goal")) {
          const live = S.team === "home" ? ho : ao;
          const newStake = calcStake(live);
          // Only re-type when the capped stake ACTUALLY changes — an odds tick
          // that leaves floor(cap/(odds-1)) the same needs no keypad round-trip.
          const stakeChanged = !!newStake && newStake !== S.stake;
          S.stake = newStake || S.stake;

          // Auto re-cap the stake on any live odds move while the slip is still
          // editable (ATTACK or DANGEROUS), via the lock so it can't race a press.
          const canRetype = (S.stage === "attack" || S.stage === "dangerous")
            && !S.busy && !S.chain && !confirmModalOpen()
            && stakeChanged && Math.abs(live - S.odds) > 0.001;

          if (canRetype) {
            S.odds = live;
            restake(newStake);
          } else if ((S.stage === "goal" || confirmModalOpen()) && Math.abs(live - S.odds) > 0.001) {
            refreshConfirmOdds(live, newStake);
          }
          S.lastOddsSeen = live;
        }
        renderHud();
      }
    } catch (e) { /* watchdog must never throw */ }
  }

  let audioCtx = null;
  let audioUnlocked = false;

  // Chrome blocks AudioContext until a real user gesture. Unlock only from a
  // gesture (keydown/pointerdown); until then tone calls are no-ops instead of
  // creating a suspended context and spamming the console with the warning.
  function ensureAudioUnlocked() {
    audioUnlocked = true;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!audioCtx && AudioCtx) audioCtx = new AudioCtx();
      if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      startKeepAliveOsc();
    } catch (e) {}
  }

  // Near-silent oscillator → the tab stays marked "audible", so Chrome never
  // throttles/freezes it while backgrounded. Starts on the first user gesture
  // (same unlock as the alert tones).
  let _kaOsc = null;
  function startKeepAliveOsc() {
    try {
      if (_kaOsc || !audioCtx) return;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      g.gain.value = 0.00001;
      osc.frequency.value = 440;
      osc.connect(g).connect(audioCtx.destination);
      osc.start();
      _kaOsc = osc;
    } catch (e) {}
  }

  function getAudioContext() {
    if (!audioUnlocked) return null;
    if (!audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) audioCtx = new AudioCtx();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playAlertTone(type) {
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      const now = ctx.currentTime;
      if (type === "goal") {
        // urgent rising triple-beep so a goal is unmistakable
        osc.type = "square";
        [0, 0.18, 0.36].forEach((t, i) => {
          osc.frequency.setValueAtTime(700 + i * 260, now + t);
        });
        gain.gain.setValueAtTime(0.0001, now);
        [0, 0.18, 0.36].forEach((t) => {
          gain.gain.setValueAtTime(0.3, now + t);
          gain.gain.exponentialRampToValueAtTime(0.001, now + t + 0.14);
        });
        osc.start(now);
        osc.stop(now + 0.56);
      } else if (type === "lock") {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.exponentialRampToValueAtTime(180, now + 0.25);
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
      } else {
        osc.type = "sine";
        osc.frequency.setValueAtTime(750, now);
        osc.frequency.setValueAtTime(950, now + 0.08);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.linearRampToValueAtTime(0.2, now + 0.16);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.22);
      }
    } catch (e) {}
  }

  function triggerHudPulse(durationMs = 3000) {
    if (!S.hudEl) return;
    S.hudEl.classList.add("pulse-alert");
    clearTimeout(S._pulseT);
    S._pulseT = setTimeout(() => {
      if (S.hudEl) S.hudEl.classList.remove("pulse-alert");
    }, durationMs);
  }

  function flashAlert(msg, color) {
    log("!! " + msg);
    const a = S.hudEl && S.hudEl.querySelector("#fpc-alert");
    if (!a) return;
    a.textContent = msg;
    a.style.background = color === "red" ? "#7f1d1d" : color === "amber" ? "#78350f" : "#052e16";
    a.style.color = "#fff";
    a.style.display = "block";
    clearTimeout(S._alertT);
    S._alertT = setTimeout(() => { a.style.display = "none"; }, 4000);
  }

  function toast(message, kind = "info") {
    let stack = document.getElementById("fpc-toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "fpc-toast-stack";
      (document.body || document.documentElement).appendChild(stack);
    }
    const item = document.createElement("div");
    item.className = "fpc-toast fpc-toast-" + (["info", "success", "warning", "error"].includes(kind) ? kind : "info");
    item.setAttribute("role", kind === "warning" || kind === "error" ? "alert" : "status");
    item.textContent = String(message);
    stack.appendChild(item);
    while (stack.children.length > 4) stack.firstElementChild.remove();
    setTimeout(() => item.remove(), kind === "warning" || kind === "error" ? 7000 : 4500);
  }

  // =====================================================================
  //  GOAL BRIDGE  (from bet365, via the background worker)
  // =====================================================================

  // ---------- Cross-platform clock (time difference) ----------
  // football.com's live clock reads like "Live 40:32H1" / "67:10H2".
  function parseClock(text) {
    const raw = (text || "").replace(/\s+/g, " ").trim();
    const m = raw.match(/(\d{1,3}):(\d{2})/);
    if (!m) return null;
    return { sec: (+m[1]) * 60 + (+m[2]), raw, half: /H2/i.test(raw) ? "H2" : /H1/i.test(raw) ? "H1" : "" };
  }
  function localClock() {
    const el = $("[data-op='event-detail-status-bar-live-time']");
    return el ? parseClock(el.textContent) : null;
  }
  const fmtClock = (s) => (s == null ? "—" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);

  // Some sports' clocks count DOWN (ice hockey on bet365, e.g. "12:30" left in
  // the period) while others count UP (football elapsed). Learn each clock's
  // direction from its own successive readings: a normal tick moves ~1x real
  // time; anything larger is a period/match reset and is ignored.
  function detectDir(prevVal, prevAt, val, at, curDir) {
    if (prevVal == null) return curDir;
    const dt = (at - prevAt) / 1000;
    if (dt <= 0.05 || dt > 8) return curDir;       // too fast to trust / stale gap
    const dv = val - prevVal;
    if (Math.abs(dv) <= dt + 1.5) {                // consistent with a 1x tick
      if (dv <= -1) return -1;                     // counting down
      if (dv >= 1) return 1;                       // counting up
    }
    return curDir;                                 // reset/jump or paused → keep
  }

  // A countdown clock (bet365 ice hockey) reads time REMAINING in the period, so
  // its elapsed time is (20:00 - remaining). Football and other count-up sports
  // use the value directly. Both advance at 1x, so the difference is the delay.
  const COUNTDOWN_PERIOD_SEC = 20 * 60;

  function clockDiff() {
    const b = S.bridge || {};
    const lc = localClock();
    const lsec = lc ? lc.sec : null;

    // Learn the local clock's direction from successive reads. Only advance the
    // baseline when the displayed value changes, otherwise the 250ms sampling
    // makes the elapsed gap ~0 and direction is never learned.
    if (lsec != null && lsec !== b.localPrev) {
      b.localDir = detectDir(b.localPrev, b.localPrevAt, lsec, Date.now(), b.localDir || 0);
      b.localPrev = lsec;
      b.localPrevAt = Date.now();
    }

    if (b.sec == null && lsec == null) return null;
    let bLive = null;
    if (b.sec != null) {
      const age = Math.min(Math.max((Date.now() - (b.at || 0)) / 1000, 0), 10);
      const dir = b.dir || 1;
      bLive = Math.max(0, Math.round(b.sec + dir * age));
    }

    const bDir = b.dir || 0, lDir = b.localDir || 0;
    const toElapsed = (val, dir) => {
      if (val == null || !dir) return null;
      if (dir > 0) return val;                                        // counts up → elapsed = value
      return Math.max(0, COUNTDOWN_PERIOD_SEC - val);                 // counts down → elapsed = period - remaining
    };
    const bElapsed = toElapsed(bLive, bDir);
    const lElapsed = toElapsed(lsec, lDir);
    // Delay: how far football.com lags bet365 (positive = FC behind).
    const delay = (bElapsed != null && lElapsed != null) ? bElapsed - lElapsed : null;
    return {
      bLive, lsec, delay, bDir, lDir,
      half: lc ? lc.half : "",
      stale: b.sec != null && (Date.now() - (b.at || 0)) > 5000,
    };
  }

  // Relay from bet365: keep the 365 clock fresh.
  function onClockAlert(msg) {
    if (!msg || !isFinite(Number(msg.sec))) return;
    const sec = Number(msg.sec);
    const at = Date.now();
    S.bridge.dir = detectDir(S.bridge.sec, S.bridge.at, sec, at, S.bridge.dir || 0);
    S.bridge.sec = sec;
    S.bridge.at = at;
    S.bridge.match = msg.match || "";
    renderHud();
  }

  // Reserve a real signal before the first async step, including
  // failed/uncertain orders. The same goal can arrive via the Feather host
  // relay AND the background worker; it must only ever act once.
  const recentGoalSignals = new Map();
  function duplicateGoalSignal(msg) {
    if (!msg || !msg.score || !msg.home || !msg.away || /sim/i.test(msg.source || "")) return false;
    const now = Date.now();
    for (const [key, at] of recentGoalSignals) if (now - at > 60000) recentGoalSignals.delete(key);
    const norm = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const key = JSON.stringify([location.pathname, norm(msg.home), norm(msg.away), msg.score]);
    if (recentGoalSignals.has(key)) return true;
    recentGoalSignals.set(key, now);
    return false;
  }

  async function onGoalAlert(msg) {
    if (S.syncRole === "follower") {
      log("goal: follower panel - waiting for master API signal");
      return;
    }
    if (!window.SportlyAuth || !window.SportlyAuth.isLoggedIn()) {
      log("[AUTH REQUIRED] Bet automation disabled - user not authenticated.");
      return;
    }
    const label = `⚽ GOAL${msg && msg.side ? " (" + String(msg.side).toUpperCase() + ")" : ""}${msg && msg.score ? " " + msg.score : ""}${msg && msg.match ? " — " + msg.match : ""}`;
    if (duplicateGoalSignal(msg)) { log("goal: duplicate signal ignored"); return; }

    if (!S.cfg.armOnGoal || !S.cfg.armTeam || S.cfg.armTeam === "none") {
      ensureHud();
      flashAlert(label, "red");
      playAlertTone("goal");
      triggerHudPulse(6000);
      log("goal: alert only (set 'arm' + a side to pre-fill)");
      return;
    }

    // Target side, stated in 365 terms: fixed home/away, or who scored.
    const scorerSide = msg && (msg.side === "home" || msg.side === "away") ? msg.side : "";
    let team = S.cfg.armTeam;
    if (team === "scorer") team = scorerSide;
    else if (team === "conceder") team = scorerSide ? (scorerSide === "home" ? "away" : "home") : "";
    if (!team || team === "none") {
      ensureHud(); flashAlert(label, "red"); playAlertTone("goal");
      log("goal: no side to arm");
      return;
    }

    if (auxDomBlocked()) return;

    if (S.busy || S.chain) { log("goal received while busy — arm skipped"); return; }

    // Verify bound market matches user selected market
    const targetTitle = String(S.cfg.marketTitle || "").trim();
    if (targetTitle) {
      if ((S.bound && S.bound.marketEl)) {
        const curCard = labelOf((S.bound && S.bound.marketEl));
        if (!titleMatches(curCard, targetTitle)) {
          log(`goal: market changed ("${targetTitle}" -> "${curCard}") — bet skipped`);
          S.bound = null;
          renderHud();
          return;
        }
      }
    }

    if (S.cfg.armAutoConfirm) {
      if (S.cfg.apiDirect) {
        setTimeout(() => {
          try {
            ensureHud();
            triggerHudPulse(6000);
            playAlertTone("goal");
            if (S.cfg.focusTab) { try { window.focus(); } catch (_) {} }
          } catch (_) {}
        }, 0);
        const ok = await apiOrder(team);
        flashAlert(ok ? `${label} — API ORDER ${team.toUpperCase()}` : `${label} — API rejected (see log)`, ok ? "green" : "amber");
        return;
      }
      log(`goal: auto-confirming full sequence for ${team.toUpperCase()}`);
      S._placed = false;
      await runSequence(team, true);
      if (S._placed) {
        flashAlert(`${label} — AUTO-CONFIRMED ${team.toUpperCase()}`, "green");
      } else {
        const why = S.stage === "idle" ? "no bet placed (market gone?)" : `stopped at ${S.stage.toUpperCase()}`;
        flashAlert(`${label} — AUTO-CONFIRM FAILED — ${why}`, "red");
        log("goal: auto-confirm aborted — nothing placed");
      }
    } else {
      ensureHud();
      flashAlert(label, "red");
      playAlertTone("goal");
      triggerHudPulse(6000);
      if (S.cfg.focusTab) { try { window.focus(); } catch (e) {} }
      // Pre-select + stake ONLY. This stops at DANGEROUS; it never clicks
      // Place Bet or Confirm — pressing 3/6 remains your decision.
      await stageAttack(team);
      if (S.stage === "dangerous") {
        flashAlert(`${label} — ARMED ${team.toUpperCase()} · press 2 then 3/6`, "green");
      } else {
        log("goal: arm did not reach READY");
      }
    }
  }

  async function onOddsLockAlert(msg) {
    if (S.syncRole === "follower") {
      log("odds lock: follower panel - waiting for master API signal");
      return;
    }
    const label = `🔒 ODDS LOCKED on Betano${msg && msg.match ? " — " + msg.match : ""}`;
    if (!msg || !msg.confirm) {
      ensureHud();
      flashAlert(label, "red");
      playAlertTone("lock");
      triggerHudPulse(5000);
      if (S.cfg.focusTab) { try { window.focus(); } catch (e) {} }
      return;
    }

    if (auxDomBlocked()) return;
    if (S.cfg.apiDirect) {
      setTimeout(() => {
        try {
          ensureHud();
          flashAlert(label + " — CONFIRMING", "red");
          playAlertTone("lock");
          triggerHudPulse(5000);
          if (S.cfg.focusTab) { try { window.focus(); } catch (_) {} }
        } catch (_) {}
      }, 0);
      const team = (S.tabRole === "home" || S.tabRole === "away") ? S.tabRole : (S.cfg.armTeam === "away" ? "away" : "home");
      log(`🔒 Betano odds lock: API direct -> instant order ${team.toUpperCase()}`);
      await apiOrder(team);
      return;
    }

    if (confirmModalOpen()) {
      log("🔒 Betano odds lock: confirm modal is open -> clicking Confirm immediately");
      await stageGoal();
      return;
    }

    if (S.stage === "dangerous") {
      log("🔒 Betano odds lock: in dangerous stage -> placing bet & confirming");
      await stageDangerous();
      if (confirmModalOpen()) {
        await sleep(100);
        await stageGoal();
      }
      return;
    }

    if (S.tabRole === "home" || S.tabRole === "away") {
      log(`🔒 Betano odds lock: triggering strike for dedicated tab (${S.tabRole.toUpperCase()})`);
      await strikeDangerousAndGoal(S.tabRole);
      return;
    }

    if (S.cfg.armAutoConfirm && S.cfg.armTeam && S.cfg.armTeam !== "none") {
      let team = S.cfg.armTeam;
      if (team === "scorer" || team === "conceder") team = "home";
      log(`🔒 Betano odds lock: auto-confirming sequence for ${team.toUpperCase()}`);
      await runSequence(team, true);
      return;
    }

    log("🔒 Betano odds lock received, but bet is not staged (open confirm modal or arm bet to auto-confirm)");
  }

  // =====================================================================
  //  HUD
  // =====================================================================
  // Keep a dragged/resized HUD fully inside the viewport (also after a resize
  // or orientation change, which used to strand it off-screen).
  function clampHudToViewport(h) {
    if (!h || !h.isConnected) return;
    // Clamp any inline size first: a size saved on a larger window (or restored
    // from storage) must never exceed the current viewport.
    const maxW = Math.max(240, window.innerWidth - 20);
    const maxH = Math.max(120, window.innerHeight - 20);
    if (h.style.width) {
      const w = parseInt(h.style.width, 10);
      if (!isNaN(w)) h.style.setProperty("width", Math.max(240, Math.min(maxW, w)) + "px", "important");
    }
    if (h.style.height) {
      const ht = parseInt(h.style.height, 10);
      if (!isNaN(ht)) h.style.setProperty("height", Math.max(120, Math.min(maxH, ht)) + "px", "important");
    }
    if (window.innerWidth <= 680 && !S._mobileDragged) {
      h.classList.remove("dragged");
      h.style.removeProperty("width");
      h.style.removeProperty("height");
      h.style.left = "";
      h.style.top = "";
      h.style.right = "";
      h.style.bottom = "";
      return;
    }
    if (!h.style.left && !h.style.top) return;
    h.classList.add("dragged");
    const rect = h.getBoundingClientRect();
    if (h.style.left) {
      const x = parseInt(h.style.left, 10);
      const maxL = Math.max(0, window.innerWidth - rect.width);
      h.style.setProperty("left", Math.max(0, Math.min(maxL, isNaN(x) ? rect.left : x)) + "px", "important");
    }
    if (h.style.top) {
      const y = parseInt(h.style.top, 10);
      const maxT = Math.max(0, window.innerHeight - rect.height);
      h.style.setProperty("top", Math.max(0, Math.min(maxT, isNaN(y) ? rect.top : y)) + "px", "important");
    }
    h.style.setProperty("right", "auto", "important");
    h.style.setProperty("bottom", "auto", "important");
  }

  let authModalEl = null;
  let authPillEl = null;

  function ensureAuthModal() {
    if (authModalEl && authModalEl.isConnected) return authModalEl;
    let modal = document.getElementById("fpc-auth-modal");
    let pill = document.getElementById("fpc-auth-pill");

    if (!pill) {
      pill = document.createElement("div");
      pill.id = "fpc-auth-pill";
      pill.title = "Click to Sign In to Sportly";
      pill.innerHTML = `
        <span style="width:7px;height:7px;border-radius:50%;background:#9ff611;display:inline-block;box-shadow:0 0 6px #9ff611;"></span>
        <span>Sportly: Sign In</span>
      `;
      (document.body || document.documentElement).appendChild(pill);
      pill.addEventListener("click", () => {
        pill.style.display = "none";
        if (modal) modal.style.display = "block";
      });
    }
    authPillEl = pill;

    if (!modal) {
      modal = document.createElement("div");
      modal.id = "fpc-auth-modal";
      modal.innerHTML = `
        <div id="fpc-auth-modal-header">
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="width:8px;height:8px;border-radius:50%;background:#9ff611;box-shadow:0 0 6px #9ff611;display:inline-block;"></span>
            <b style="color:#fff;font-size:11px;letter-spacing:0.4px;">SPORTLY</b>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:9px;padding:1px 5px;border-radius:3px;background:#ef4444;color:#fff;font-weight:700;">LOCKED</span>
            <button id="fpc-auth-modal-min" title="Minimize" style="background:transparent;border:none;color:#94a3b8;font-size:14px;cursor:pointer;padding:0 3px;line-height:1;">–</button>
          </div>
        </div>
        <div id="fpc-auth-modal-body" style="padding:10px 12px;">
          <div style="margin-bottom:8px;">
            <label style="display:block;font-size:10px;color:#94a3b8;margin-bottom:3px;font-weight:600;">Email</label>
            <input id="fpc-modal-login-email" type="email" value="fmanekponne@gmail.com" placeholder="email" autocomplete="username">
          </div>
          <div style="margin-bottom:10px;">
            <label style="display:block;font-size:10px;color:#94a3b8;margin-bottom:3px;font-weight:600;">Password</label>
            <input id="fpc-modal-login-password" type="password" value="admin" placeholder="••••••••" autocomplete="current-password">
          </div>
          <button id="fpc-modal-login-btn">Sign In</button>
          <div id="fpc-modal-login-err" style="color:#ef4444;font-size:10px;margin-top:8px;display:none;background:rgba(239,68,68,0.1);padding:4px 8px;border-radius:4px;border:1px solid rgba(239,68,68,0.3);"></div>
          <details style="margin-top:10px;font-size:10px;color:#64748b;border-top:1px solid #232039;padding-top:6px;">
            <summary style="cursor:pointer;user-select:none;">Server</summary>
            <div style="margin-top:6px;">
              <input id="fpc-modal-server-url" type="text" placeholder="https://sportly-auth.vercel.app">
            </div>
          </details>
        </div>
      `;
      (document.body || document.documentElement).appendChild(modal);

      const modalHeader = modal.querySelector("#fpc-auth-modal-header");
      if (modalHeader) {
        let mDragging = false, mdx = 0, mdy = 0, mox = 0, moy = 0;
        const endMDrag = (e) => {
          if (!mDragging) return;
          mDragging = false;
          try { if (e && e.pointerId) modalHeader.releasePointerCapture(e.pointerId); } catch (_) {}
        };
        modalHeader.addEventListener("pointerdown", (e) => {
          if (e.target.tagName === "BUTTON") return;
          mDragging = true;
          mdx = e.clientX;
          mdy = e.clientY;
          const r = modal.getBoundingClientRect();
          mox = r.left;
          moy = r.top;
          try { modalHeader.setPointerCapture(e.pointerId); } catch (_) {}
          e.preventDefault();
        });
        const onModalMove = (e) => {
          if (!mDragging) return;
          const nx = mox + (e.clientX - mdx);
          const ny = moy + (e.clientY - mdy);
          modal.style.setProperty("left", Math.max(0, Math.min(window.innerWidth - modal.offsetWidth, nx)) + "px", "important");
          modal.style.setProperty("top", Math.max(0, Math.min(window.innerHeight - modal.offsetHeight, ny)) + "px", "important");
          modal.style.setProperty("right", "auto", "important");
        };
        window.addEventListener("pointermove", onModalMove, { passive: false });
        window.addEventListener("pointerup", endMDrag);
        window.addEventListener("pointercancel", endMDrag);
      }

      const minBtn = modal.querySelector("#fpc-auth-modal-min");
      if (minBtn) {
        minBtn.addEventListener("click", () => {
          modal.style.display = "none";
          if (pill) pill.style.display = "flex";
        });
      }

      const emailIn = modal.querySelector("#fpc-modal-login-email");
      const passIn = modal.querySelector("#fpc-modal-login-password");
      const btn = modal.querySelector("#fpc-modal-login-btn");
      const errEl = modal.querySelector("#fpc-modal-login-err");
      const srvIn = modal.querySelector("#fpc-modal-server-url");

      if (srvIn && window.SportlyAuth) {
        srvIn.value = window.SportlyAuth.getServerUrl();
        srvIn.addEventListener("change", () => {
          window.SportlyAuth.setServerUrl(srvIn.value);
        });
      }

      const doLogin = async () => {
        if (!window.SportlyAuth) return;
        const email = (emailIn.value || "").trim();
        const pass = passIn.value || "";
        if (!email || !pass) {
          if (errEl) { errEl.textContent = "Email and password are required."; errEl.style.display = "block"; }
          return;
        }
        btn.textContent = "Signing In...";
        btn.disabled = true;
        if (errEl) errEl.style.display = "none";
        try {
          await window.SportlyAuth.login(email, pass);
          log(`Signed in successfully as ${email}`);
          renderHud();
        } catch (err) {
          if (errEl) {
            errEl.textContent = err.message || "Login failed";
            errEl.style.display = "block";
          }
        } finally {
          btn.textContent = "Sign In";
          btn.disabled = false;
        }
      };

      if (btn) btn.addEventListener("click", doLogin);
      const onEnter = (e) => { if (e.key === "Enter") { e.preventDefault(); doLogin(); } };
      if (emailIn) emailIn.addEventListener("keydown", onEnter);
      if (passIn) passIn.addEventListener("keydown", onEnter);
    }
    authModalEl = modal;
    return modal;
  }

  function ensureHud() {
    if (S.hudEl && S.hudEl.isConnected) return S.hudEl;
    const existing = document.getElementById("fpc-hud");
    if (existing) { S.hudEl = existing; return existing; }
    const el = document.createElement("div");
    el.id = "fpc-hud";
    if (!window.SportlyAuth || !window.SportlyAuth.isLoggedIn()) {
      el.style.display = "none";
    }
    el.innerHTML = `
      <div id="fpc-drag" title="drag me">
        <span id="fpc-dot"></span><b>FC FAST BET</b>
        <span id="fpc-tab-badge" style="font-size:9px;padding:1px 5px;border-radius:3px;margin-left:4px;background:#3b82f6;color:#fff;font-weight:700;">DUAL</span>
        <span id="fpc-auth-badge" style="font-size:9px;padding:1px 5px;border-radius:3px;margin-left:4px;background:#ef4444;color:#fff;font-weight:700;">LOCKED</span>
        <span id="fpc-sync-badge" class="disconnected" title="Multi-Account Sync Status">SYNC: OFF</span>
        <span id="fpc-slow-badge" title="This account may be slow. Test it before relying on signals." style="display:none;background:#92400e;color:#fff;font-size:9px;font-weight:800;padding:2px 5px;border-radius:4px;">SLOW?</span>
        <span id="fpc-state">IDLE</span>
        <div id="fpc-mobile-quickbar">
          <button id="fpc-m-cancel" class="fpc-m-btn fpc-m-x" title="Cancel / Reset">✕</button>
        </div>
        <span class="fpc-sp"></span>
        <button id="fpc-min" type="button" title="Minimize HUD (-)" aria-label="Minimize HUD">–</button>
        <button id="fpc-close" title="hide HUD (Ctrl+Shift+F to reopen)">×</button>
      </div>
      <div id="fpc-body">
        <div id="fpc-alert" style="display:none"></div>
        <div id="fpc-auth-user-bar" style="display:none; align-items:center; justify-content:space-between; background:rgba(34,197,94,0.12); border:1px solid rgba(34,197,94,0.3); border-radius:6px; padding:4px 8px; margin-bottom:8px; font-size:10px;">
          <span style="color:#22c55e; font-weight:600; display:flex; align-items:center; gap:5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:180px;">
            <span style="width:6px; height:6px; border-radius:50%; background:#22c55e; flex-shrink:0;"></span>
            <span id="fpc-user-display" style="overflow:hidden; text-overflow:ellipsis;">-</span>
          </span>
          <button id="fpc-quick-logout" style="background:#1e293b; color:#ef4444; border:1px solid #334155; border-radius:4px; padding:2px 7px; font-size:10px; cursor:pointer; font-weight:700; flex-shrink:0;">Log Out</button>
        </div>
        <div class="fpc-read">
          <div><span class="k">Bound</span><span id="fpc-bound">—</span></div>
          <div><span class="k">Home</span><span id="fpc-ho">—</span> <span class="k">Away</span><span id="fpc-ao">—</span></div>
          <div><span class="k">Team</span><span id="fpc-team">—</span></div>
          <div><span class="k">Stake</span><span id="fpc-stake">—</span></div>
          <div><span class="k">Win</span><span id="fpc-win">—</span></div>
          <div><span class="k">Bal</span><span id="fpc-bal">—</span></div>
        </div>
        <div id="fpc-clock" class="fpc-clock">⏱ 365 — · FC —</div>
        <div class="fpc-row">
          <label>Tab Role</label>
          <select id="fpc-tabrole" style="flex:1;background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:4px;padding:2px 4px;font-size:11px">
            <option value="dual">Dual (Standard 1/4 or N/M)</option>
            <option value="home">Tab 1: Dedicated HOME (Key: N)</option>
            <option value="away">Tab 2: Dedicated AWAY (Key: M)</option>
          </select>
        </div>
        <div class="fpc-foot" id="fpc-api-row" style="display:none;gap:6px;margin-top:4px">
          <button id="fpc-api-home" title="Instant API order — HOME (bypasses Place Bet/Confirm)" style="flex:1;font-weight:700">⚡ HOME GOAL</button>
          <button id="fpc-api-away" title="Instant API order — AWAY (bypasses Place Bet/Confirm)" style="flex:1;font-weight:700">⚡ AWAY GOAL</button>
        </div>
        <div class="fpc-row" style="margin-top:4px;border-top:1px solid #334155;padding-top:4px">
          <label>Multi-Sync</label>
          <select id="fpc-sync-role" style="flex:1;background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:4px;padding:2px 4px;font-size:11px">
            <option value="master">Master (Broadcast)</option>
            <option value="follower">Follower (Mirror)</option>
            <option value="independent">Independent (Off)</option>
          </select>
        </div>
        <div class="fpc-row" id="fpc-sync-scale-row">
          <label>Stake Scale</label>
          <input id="fpc-sync-multiplier" type="number" min="0.1" max="10" step="0.1" value="1.0" inputmode="decimal" style="flex:0 0 52px" title="Stake scale multiplier vs Master (e.g. 0.5 = 50%, 1.0 = 100%)">
          <label style="margin-left:6px">Max ₦</label>
          <input id="fpc-sync-maxstake" type="number" min="0" step="50" placeholder="Cap" inputmode="numeric" style="flex:1" title="Account hard ceiling">
        </div>
        <div class="fpc-row" id="fpc-mirror-row" style="display:none">
          <label style="flex:1" title="Mirror manual clicks, selections, stake typing, Place Bet and Confirm from this Master page to all followers">
            <input type="checkbox" id="fpc-mirror-actions"> Mirror all page actions
          </label>
        </div>
        <div id="fpc-followers-panel" style="margin-top:4px;padding:4px 6px;background:rgba(15,23,42,0.6);border:1px solid #334155;border-radius:6px;font-size:10px;display:none;">
          <div style="display:flex;justify-content:space-between;color:#94a3b8;margin-bottom:3px;font-weight:600;">
            <span>FOLLOWERS (<span id="fpc-follower-count">0</span>)</span>
            <span id="fpc-sync-ping" style="color:#22c55e">0ms</span>
          </div>
          <div id="fpc-follower-chips" style="display:flex;flex-wrap:wrap;gap:4px;"></div>
        </div>
        <div class="fpc-row"><label>Profit Cap (NGN)</label><input id="fpc-target" type="number" min="1" step="1" inputmode="numeric"></div>
        <div class="fpc-row"><label>Min</label><input id="fpc-mins" type="number" min="1" step="1" inputmode="numeric"><label>Max</label><input id="fpc-maxs" type="number" min="1" step="1" inputmode="numeric"></div>
        <div class="fpc-row">
          <label>Market</label>
          <input id="fpc-market" type="text" placeholder="1st Goal">
          <button id="fpc-clearmarket" class="fpc-clear-btn" title="Clear / Reset Market (unbind)">✕</button>
        </div>
        <div class="fpc-row"><label>Key</label><input id="fpc-marketkey" type="text" placeholder="market-8"></div>
        <div class="fpc-foot"><label><input type="checkbox" id="fpc-picksingle"> Single option — same pick on any goal</label></div>
        <div class="fpc-row"><label>Picked</label><span id="fpc-pickshow" style="font-size:11px;color:#94a3b8;flex:1;word-break:break-word;">-</span></div>
        <div class="fpc-foot">
          <button id="fpc-pick">Pick Market</button>
          <button id="fpc-pickoption">Pick Option</button>
          <button id="fpc-pickhome">Pick Home</button>
          <button id="fpc-pickaway">Pick Away</button>
        </div>
        <div class="fpc-row fpc-aux-row"><label>Aux market</label><span id="fpc-auxshow">Loading…</span></div>
        <div class="fpc-foot"><button id="fpc-pickaux" title="On the other game's football.com tab, click this and then its outcome">Pick Aux</button><button id="fpc-clearaux">Clear Aux</button><button id="fpc-open-betano" title="Open this same live game on Betano">Betano ↗</button></div>
        <div class="fpc-foot">
          <label><input type="checkbox" id="fpc-autoconfirm"> One-shot auto-confirm (1-2-3 / 4-5-6)</label>
        </div>
        <div class="fpc-foot">
          <label class="fpc-danger"><input type="checkbox" id="fpc-arm-autoconfirm"> Auto-place on goal (real bet)</label>
        </div>
        <div class="fpc-section">Rebet</div>
        <div class="fpc-foot">
          <label><input type="checkbox" id="fpc-rebet"> Auto-rebet</label>
          <label>Max</label><input id="fpc-maxrebet" type="number" min="1" step="1" inputmode="numeric" style="flex:0 0 44px">
          <label>Min bal. ₦</label><input id="fpc-floor" type="number" min="0" step="1" inputmode="numeric" style="flex:0 0 60px">
        </div>
        <div class="fpc-foot">
          <label>Rebet sel</label><input id="fpc-rebetsel" type="text" placeholder="(auto) CSS selector">
        </div>
        <details class="fpc-adv">
          <summary>Advanced settings</summary>
          <div class="fpc-adv-body">
            <div class="fpc-section">Submit mode</div>
            <div class="fpc-foot"><label class="fpc-danger"><input type="checkbox" id="fpc-apidirect"> API direct — instant submit (no Place Bet / Confirm sheet)</label></div>
            <div class="fpc-section fpc-section-kb">Keyboard Controls</div>
            <div class="fpc-guide">
              <div><kbd>n</kbd><span class="lbl">Strike HOME (Dangerous → Goal)</span></div>
              <div><kbd>m</kbd><span class="lbl">Strike AWAY (Dangerous → Goal)</span></div>
              <div><kbd>1</kbd><kbd>4</kbd><span class="lbl">Attack Home / Away</span></div>
              <div><kbd>2</kbd><kbd>5</kbd><span class="lbl">Place Bet</span></div>
              <div><kbd>3</kbd><kbd>6</kbd><span class="lbl">Confirm</span></div>
              <div><kbd>0</kbd><kbd>Esc</kbd><span class="lbl">Reset / Cancel</span></div>
            </div>
            <div class="fpc-foot">
              <label>On busy</label>
              <select id="fpc-busymode" title="what to do when a key is pressed while an action is running">
                <option value="ignore">Ignore (drop it)</option>
                <option value="wait">Wait, then run</option>
              </select>
            </div>
            <div class="fpc-section">365 goal</div>
            <div class="fpc-foot">
              <label><input type="checkbox" id="fpc-arm"> On 365 goal, arm</label>
            </div>
            <div class="fpc-foot">
              <label><input type="checkbox" id="fpc-focus"> focus tab</label>
            </div>
            <div class="fpc-foot">
              <label><input type="checkbox" id="fpc-invert"> Invert Home/Away</label>
            </div>
            <div class="fpc-foot"><button id="fpc-sim">Simulate goal</button></div>
            <div class="fpc-section">Account & Subscription</div>
            <div id="fpc-account-section" style="padding:6px 8px; background:#0f172a; border-radius:4px; font-size:11px; margin-bottom:6px;">
              <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <span style="color:#94a3b8">User:</span>
                <span id="fpc-acc-email" style="color:#fff; font-weight:600;">-</span>
              </div>
              <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
                <span style="color:#94a3b8">Access:</span>
                <span id="fpc-acc-exp" style="color:#9ff611; font-weight:600;">-</span>
              </div>
              <button id="fpc-logout-btn" style="width:100%; padding:4px; background:#1e293b; color:#ef4444; border:1px solid #334155; border-radius:4px; font-size:10px; cursor:pointer;">Sign Out</button>
            </div>
            <div class="fpc-section">Keep-alive</div>
            <div class="fpc-foot">
              <label><input type="checkbox" id="fpc-keepalive"> Page activity (attack + reset)</label>
            </div>
            <div class="fpc-foot">
              <label>every</label><input id="fpc-keepalivemin" type="number" min="0.1" step="0.5" inputmode="decimal" style="flex:0 0 56px"><label>min</label>
            </div>
          </div>
        </details>
        <div class="sbfb-log-bar">
          <span>LOG</span>
          <button id="fpc-log-copy" title="Copy log to clipboard">Copy</button>
          <button id="fpc-log-clear" title="Clear log">Clear</button>
        </div>
        <div id="fpc-log"></div>
      </div>
      <div id="fpc-resize-handle" title="Drag to Resize · Double-click to reset">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <path d="M12 2L2 12M12 6L6 12M12 10L10 12" stroke="#9ff611" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
      </div>`;
    (document.body || document.documentElement).appendChild(el);
    S.hudEl = el;
    wireHud();
    return el;
  }

  function wireHud() {
    const h = S.hudEl;

    const mCancel = h.querySelector("#fpc-m-cancel");
    if (mCancel) mCancel.addEventListener("click", (e) => { e.stopPropagation(); forceCancel(); });

    const apiDirectCb = h.querySelector("#fpc-apidirect");
    if (apiDirectCb) {
      apiDirectCb.checked = S.cfg.apiDirect;
      apiDirectCb.addEventListener("change", () => {
        S.cfg.apiDirect = apiDirectCb.checked;
        if (S.cfg.apiDirect) {
          try { cancelFlow(false); } catch (_) {}
          S._apiSess = null;
          log("Submit mode: API DIRECT (instant order, no confirm sheet)");
        } else {
          S._apiSess = null;
          log("Submit mode: DOM (Place Bet -> Confirm)");
        }
        saveCfgHud();
        renderHud();
      });
      const apiRow = h.querySelector("#fpc-api-row");
      if (apiRow) apiRow.style.display = S.cfg.apiDirect ? "flex" : "none";
    }

    const syncRoleSel = h.querySelector("#fpc-sync-role");
    const syncMultIn = h.querySelector("#fpc-sync-multiplier");
    const syncMaxStakeIn = h.querySelector("#fpc-sync-maxstake");
    const mirrorCb = h.querySelector("#fpc-mirror-actions");
    if (syncRoleSel) {
      syncRoleSel.value = S.syncRole || "independent";
      syncRoleSel.addEventListener("change", () => {
        S.syncRole = syncRoleSel.value;
        try { sessionStorage.setItem("fpc_sync_role", S.syncRole); sessionStorage.setItem("fpc_sync_role_manual", "1"); } catch (_) {}
        if (S.syncRole !== "follower") mirrorGen++;
        log(`Multi-Sync role set to: ${S.syncRole.toUpperCase()}`);
        if (S.syncClient) S.syncClient.setRole(S.syncRole);
        if (S.syncRole === "master") queueConfigBroadcast(true);
        updateSyncHud();
      });
    }
    if (syncMultIn) {
      syncMultIn.value = S.syncMultiplier;
      syncMultIn.addEventListener("change", () => {
        const val = parseFloat(syncMultIn.value);
        if (val && val > 0) {
          S.syncMultiplier = val;
          try { sessionStorage.setItem("fpc_sync_multiplier", String(val)); } catch (_) {}
          if (S.syncClient) S.syncClient.multiplier = val;
          log(`Sync multiplier set to: ${val}x`);
        }
      });
    }
    if (syncMaxStakeIn) {
      syncMaxStakeIn.value = S.syncMaxStake || "";
      syncMaxStakeIn.addEventListener("change", () => {
        const val = parseFloat(syncMaxStakeIn.value) || 0;
        S.syncMaxStake = val;
        try { sessionStorage.setItem("fpc_sync_maxstake", String(val)); } catch (_) {}
        if (S.syncClient) S.syncClient.maxStake = val;
        log(`Sync max stake set to: ${val ? "₦" + val : "no cap"}`);
      });
    }
    if (mirrorCb) {
      mirrorCb.checked = S.mirrorActions === true;
      mirrorCb.addEventListener("change", () => {
        S.mirrorActions = !!mirrorCb.checked;
        try { chrome.storage.local.set({ fpcMirrorAll: S.mirrorActions }); } catch (_) {}
        log(`Mirror all page actions: ${S.mirrorActions ? "ON" : "OFF"}`);
        if (S.mirrorActions) installPageActionMirror();
      });
    }

    const pickSingleCb = h.querySelector("#fpc-picksingle");
    if (pickSingleCb) {
      pickSingleCb.checked = S.cfg.pickMode === "single";
      pickSingleCb.addEventListener("change", () => {
        S.cfg.pickMode = pickSingleCb.checked ? "single" : "double";
        saveCfgHud();
        applyPickMode();
        renderPickInfo();
        S.bound = null;
        bindMarket();
      });
    }
    const pickOptionBtn = h.querySelector("#fpc-pickoption");
    if (pickOptionBtn) {
      pickOptionBtn.addEventListener("click", () => {
        if (picking === "single") cancelPickMode();
        else enterPickMode("single");
      });
    }

    const logoutBtn = h.querySelector("#fpc-logout-btn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        if (!window.SportlyAuth) return;
        await window.SportlyAuth.logout();
        S._hudClosedByUser = false;
        log("Signed out of Sportly account");
        renderHud();
      });
    }

    const quickLogoutBtn = h.querySelector("#fpc-quick-logout");
    if (quickLogoutBtn) {
      quickLogoutBtn.addEventListener("click", async () => {
        if (!window.SportlyAuth) return;
        await window.SportlyAuth.logout();
        S._hudClosedByUser = false;
        log("Signed out of Sportly account");
        renderHud();
      });
    }

    const authBadgeEl = h.querySelector("#fpc-auth-badge");
    if (authBadgeEl) {
      authBadgeEl.addEventListener("click", async () => {
        if (!window.SportlyAuth || !window.SportlyAuth.isLoggedIn()) return;
        const u = window.SportlyAuth.getUser();
        if (confirm(`Log out of Sportly account (${u ? u.email : ""})?`)) {
          await window.SportlyAuth.logout();
          S._hudClosedByUser = false;
          log("Signed out of Sportly account");
          renderHud();
        }
      });
    }

    const tabRoleSel = h.querySelector("#fpc-tabrole");
    if (tabRoleSel) {
      tabRoleSel.value = S.tabRole || "dual";
      tabRoleSel.addEventListener("change", () => {
        S.tabRole = tabRoleSel.value;
        try { sessionStorage.setItem("fpc_tab_role", S.tabRole); } catch (_) {}
        log(`Tab role set to: ${S.tabRole.toUpperCase()}`);
        renderHud();
        autoPreArmIfTabRole();
      });
    }

    const saveCfgHud = () => { try { chrome.storage.local.set({ fpcCfg: S.cfg }); } catch (e) {} };
    const t = h.querySelector("#fpc-target"), mk = h.querySelector("#fpc-market");
    const mn = h.querySelector("#fpc-mins"), mx = h.querySelector("#fpc-maxs");
    t.value = S.cfg.targetProfit; mk.value = S.cfg.marketTitle;
    mn.value = S.cfg.minStake; mx.value = S.cfg.maxStake;
    const updateTargetProfit = () => {
      const val = parseInt(t.value, 10);
      if (val && val >= 1) {
        S.cfg.targetProfit = val;
        try { chrome.storage.local.set({ fpcCfg: S.cfg }); } catch (e) {}
        if (S.odds) {
          const newStake = calcStake(S.odds);
          if (newStake) {
            S.stake = newStake;
            const isFocused = document.activeElement === t;
            if (!isFocused && (S.stage === "attack" || S.stage === "dangerous")) {
              restake(newStake).catch(() => {});   // lock-protected: never races a running action
            }
          }
        }
        renderHud();
      }
    };
    t.addEventListener("input", updateTargetProfit);
    t.addEventListener("change", updateTargetProfit);
    t.addEventListener("keydown", (e) => {
      if (e.key === "Enter") t.blur();
    });
    t.addEventListener("blur", () => {
      if (!t.value || parseInt(t.value, 10) < 1) {
        t.value = S.cfg.targetProfit || DEFAULTS.targetProfit;
      }
      if ((S.stage === "attack" || S.stage === "dangerous") && S.stake) {
        restake(S.stake).catch(() => {});   // lock-protected: never races a running action
      }
    });

    const updateBounds = () => {
      const mnVal = parseInt(mn.value, 10);
      const mxVal = parseInt(mx.value, 10);
      if (mnVal && mnVal >= 1) S.cfg.minStake = mnVal;
      if (mxVal && mxVal >= 1) S.cfg.maxStake = Math.max(S.cfg.minStake, mxVal);
    mn.value = S.cfg.minStake; mx.value = S.cfg.maxStake;
      try { chrome.storage.local.set({ fpcCfg: S.cfg }); } catch (e) {}
      if (S.odds) {
        const newStake = calcStake(S.odds);
        if (newStake) S.stake = newStake;
      }
      renderHud();
    };
    mn.addEventListener("change", updateBounds);
    mx.addEventListener("change", updateBounds);

    mk.addEventListener("change", () => {
      const nm = (mk.value || "").trim() || "1st Goal";
      if (nm !== S.cfg.marketTitle) {
        // typing a combined market title clears any explicit per-side picks
        S.cfg.marketTitle = nm;
        S.cfg.marketKey = "";
        if (mkey) mkey.value = "";
        S.cfg.homePick = null;
        S.cfg.awayPick = null;
        S.bound = null;
        bindMarket();
      }
      try { chrome.storage.local.set({ fpcCfg: S.cfg }); } catch (e) {}
      renderHud();
    });

    const mkey = h.querySelector("#fpc-marketkey");
    if (mkey) {
      mkey.value = S.cfg.marketKey || "";
      mkey.addEventListener("change", () => {
        S.cfg.marketKey = (mkey.value || "").trim();
        S.bound = null;
        bindMarket();
        try { chrome.storage.local.set({ fpcCfg: S.cfg }); } catch (e) {}
        renderHud();
      });
      mkey.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); mkey.blur(); }
      });
    }

    const clearMarketBtn = h.querySelector("#fpc-clearmarket");
    if (clearMarketBtn) {
      clearMarketBtn.addEventListener("click", () => {
        S.cfg.marketTitle = "";
        S.cfg.marketKey = "";
        S.cfg.homePick = null;
        S.cfg.awayPick = null;
        S.bound = null;
        mk.value = "";
        if (mkey) mkey.value = "";
        try { chrome.storage.local.set({ fpcCfg: S.cfg }); } catch (e) {}
        log("Market cleared (unbound). Pick a market or type a title.");
        renderHud();
      });
    }



    const ac = h.querySelector("#fpc-autoconfirm");
    ac.checked = S.cfg.confirmAuto;
    ac.addEventListener("change", () => { S.cfg.confirmAuto = ac.checked; saveCfgHud(); });

    const armCb = h.querySelector("#fpc-arm");
    const armAutoCb = h.querySelector("#fpc-arm-autoconfirm");
    const focusCb = h.querySelector("#fpc-focus");
    armCb.checked = S.cfg.armOnGoal;
    if (armAutoCb) armAutoCb.checked = S.cfg.armAutoConfirm;
    focusCb.checked = S.cfg.focusTab;
    armCb.addEventListener("change", () => { S.cfg.armOnGoal = armCb.checked; saveCfgHud(); });
    if (armAutoCb) armAutoCb.addEventListener("change", () => { S.cfg.armAutoConfirm = armAutoCb.checked; saveCfgHud(); });
    focusCb.addEventListener("change", () => { S.cfg.focusTab = focusCb.checked; saveCfgHud(); });
    const invCb = h.querySelector("#fpc-invert");
    if (invCb) {
      invCb.checked = S.cfg.invertTeams;
      invCb.addEventListener("change", () => { S.cfg.invertTeams = invCb.checked; saveCfgHud(); renderHud(); });
    }

    const busySel = h.querySelector("#fpc-busymode");
    if (busySel) {
      busySel.value = S.cfg.busyMode || "ignore";
      busySel.addEventListener("change", () => { S.cfg.busyMode = busySel.value; saveCfgHud(); });
    }
    const simBtn = h.querySelector("#fpc-sim");
    if (simBtn) simBtn.addEventListener("click", () => {
      onGoalAlert({ score: "1-0", match: "SIMULATE", side: S.cfg.armTeam === "away" ? "away" : "home" });
    });
    const apiHomeBtn = h.querySelector("#fpc-api-home");
    const apiAwayBtn = h.querySelector("#fpc-api-away");
    const apiGoalPress = (team) => {
      if (!S.cfg.apiDirect) { log("API button: enable Advanced → Submit mode → API direct"); return; }
      log(`⚡ API BUTTON ${team.toUpperCase()} — instant order`);
      apiOrder(team);
    };
    if (apiHomeBtn) apiHomeBtn.addEventListener("click", () => apiGoalPress("home"));
    if (apiAwayBtn) apiAwayBtn.addEventListener("click", () => apiGoalPress("away"));

    const rebetCb = h.querySelector("#fpc-rebet");
    const maxRebetIn = h.querySelector("#fpc-maxrebet");
    const floorIn = h.querySelector("#fpc-floor");
    const rebetSelIn = h.querySelector("#fpc-rebetsel");
    if (rebetCb) {
      rebetCb.checked = S.cfg.rebetEnabled;
      maxRebetIn.value = S.cfg.maxRebets;
      floorIn.value = S.cfg.floorBalance;
      rebetSelIn.value = S.cfg.rebetSelector || "";
      rebetCb.addEventListener("change", () => { S.cfg.rebetEnabled = rebetCb.checked; saveCfgHud(); });
      maxRebetIn.addEventListener("change", () => { const v = parseInt(maxRebetIn.value, 10); if (v > 0) S.cfg.maxRebets = v; saveCfgHud(); });
      floorIn.addEventListener("change", () => { const v = parseInt(floorIn.value, 10); if (v >= 0) S.cfg.floorBalance = v; saveCfgHud(); });
      rebetSelIn.addEventListener("change", () => { S.cfg.rebetSelector = (rebetSelIn.value || "").trim(); saveCfgHud(); });
    }

    const kaCb = h.querySelector("#fpc-keepalive");
    const kaMinIn = h.querySelector("#fpc-keepalivemin");
    if (kaCb) {
      kaCb.checked = S.cfg.activityEnabled;
      kaMinIn.value = Math.max(0.1, (S.cfg.activityMs || 120000) / 60000);
      kaCb.addEventListener("change", () => { S.cfg.activityEnabled = kaCb.checked; saveCfgHud(); restartActivity(); });
      kaMinIn.addEventListener("change", () => {
        const m = parseFloat(kaMinIn.value);
        if (m > 0) S.cfg.activityMs = Math.round(m * 60000);
        kaMinIn.value = Math.max(0.1, (S.cfg.activityMs || 120000) / 60000);
        saveCfgHud(); restartActivity();
      });
    }

    h.querySelector("#fpc-pick").addEventListener("click", () => { if (picking === "both") cancelPickMode(); else enterPickMode("both"); });
    h.querySelector("#fpc-pickoption").addEventListener("click", () => { if (picking === "single") cancelPickMode(); else enterPickMode("single"); });
    h.querySelector("#fpc-pickhome").addEventListener("click", () => { if (picking === "home") cancelPickMode(); else enterPickMode("home"); });
    h.querySelector("#fpc-pickaway").addEventListener("click", () => { if (picking === "away") cancelPickMode(); else enterPickMode("away"); });
    h.querySelector("#fpc-pickaux").addEventListener("click", () => { if (picking === "aux") cancelPickMode(); else enterPickMode("aux"); });
    h.querySelector("#fpc-clearaux").addEventListener("click", () => {
      applyAuxPick(null, { updatedAt: Date.now(), persist: true, broadcast: true });
      toast("Aux market cleared", "info");
    });
    const openBetanoBtn = h.querySelector("#fpc-open-betano");
    if (openBetanoBtn) {
      openBetanoBtn.addEventListener("click", () => {
        const match = (typeof auxFixtureName === "function" ? auxFixtureName() : "") || "";
        const parts = match ? match.split(/\s+(?:vs?\.?|–|—)\s+/i) : [];
        const home = parts.length >= 2 ? parts[0].trim() : "";
        const away = parts.length >= 2 ? parts.slice(1).join(" ").trim() : "";
        if (!home || !away) {
          log("Open a live match page first so the team names can be detected.", "warn");
          toast("Open a live match page first", "warn");
          return;
        }
        const fixture = { home, away, match: `${home} vs ${away}` };
        const relay = window.SportlyNativeRelay;
        if (relay && typeof relay.openBetano === "function") {
          relay.openBetano(fixture, (res) => {
            if (res && res.ok === false) log("Could not open Betano: " + (res.error || "unknown error"), "error");
          });
        } else {
          try {
            chrome.runtime.sendMessage({ type: "OPEN_BETANO_MATCH", ...fixture }, () => void chrome.runtime.lastError);
          } catch (_) {}
        }
        log(`Opening Betano for ${fixture.match}...`, "ok");
      });
    }
    applyPickMode();
    renderPickInfo();
    const minBtn = h.querySelector("#fpc-min");
    const bodyEl = h.querySelector("#fpc-body");
    const applyMinimized = (min) => {
      bodyEl.style.display = min ? "none" : "";
      h.classList.toggle("collapsed", min);
      minBtn.textContent = min ? "+" : "–";
      minBtn.title = min ? "Expand HUD (= or +)" : "Minimize HUD (-)";
      minBtn.setAttribute("aria-label", min ? "Expand HUD" : "Minimize HUD");
      clampHudToViewport(h);
    };
    minBtn.addEventListener("click", () => {
      const isMin = bodyEl.style.display === "none";
      applyMinimized(!isMin);
      try { chrome.storage.local.set({ fpcMin: !isMin }); } catch (e) {}
    });
    h.querySelector("#fpc-close").addEventListener("click", () => {
      S._hudClosedByUser = true;
      h.style.display = "none";
    });

    const logCopy = h.querySelector("#fpc-log-copy");
    if (logCopy) {
      logCopy.addEventListener("click", () => {
        const text = S.logLines.map((l) => typeof l === "string" ? l : `[${l.ts}] ${l.text}`).join("\n");
        const done = () => { logCopy.textContent = "Copied"; setTimeout(() => { logCopy.textContent = "Copy"; }, 1200); };
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(() => {});
          }
        } catch (_) {}
      });
    }
    const logClear = h.querySelector("#fpc-log-clear");
    if (logClear) {
      logClear.addEventListener("click", () => {
        S.logLines.length = 0;
        // A stale duplicate content-script instance would otherwise keep its
        // own copy and repaint the log seconds later. The DOM event crosses
        // isolated worlds, so every instance clears its buffer.
        try { document.dispatchEvent(new CustomEvent("sportly:log-clear")); } catch (_) {}
        renderHud();
      });
    }

    // Expandable log: double-click to toggle expanded HUD / reset to compact.
    const logPanel = h.querySelector("#fpc-log");
    if (logPanel) {
      logPanel.title = "double-click to toggle expanded log / reset to compact";
      logPanel.addEventListener("dblclick", () => {
        if (h.style.height) {
          h.style.height = "";
          try { chrome.storage.local.remove(["fpcSize"]); } catch (_) {}
        } else {
          h.style.height = Math.min(window.innerHeight - 40, 520) + "px";
          try { chrome.storage.local.set({ fpcSize: { width: h.style.width || "300px", height: h.style.height } }); } catch (_) {}
        }
        clampHudToViewport(h);
      });
    }

    // dragging
    const drag = h.querySelector("#fpc-drag");
    let dx = 0, dy = 0, dragging = false;
    drag.addEventListener("pointerdown", (e) => {
      if (e.target.tagName === "BUTTON") return;
      dragging = true; dx = e.clientX; dy = e.clientY;
      const r = h.getBoundingClientRect();
      S._ox = r.left; S._oy = r.top;
      h.classList.add("dragged");
      if (window.innerWidth <= 680) S._mobileDragged = true;
      try { drag.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });
    const onDragMove = (e) => {
      if (!dragging) return;
      h.classList.add("dragged");
      if (window.innerWidth <= 680) S._mobileDragged = true;
      const nx = S._ox + (e.clientX - dx);
      const ny = S._oy + (e.clientY - dy);
      const rect = h.getBoundingClientRect();
      const maxL = Math.max(0, window.innerWidth - rect.width);
      const maxT = Math.max(0, window.innerHeight - rect.height);
      const cx = Math.max(0, Math.min(maxL, nx));
      const cy = Math.max(0, Math.min(maxT, ny));
      h.style.setProperty("left", cx + "px", "important");
      h.style.setProperty("top", cy + "px", "important");
      h.style.setProperty("right", "auto", "important");
      h.style.setProperty("bottom", "auto", "important");
      if (rect.width) h.style.setProperty("width", rect.width + "px", "important");
    };
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      try { if (e && e.pointerId) drag.releasePointerCapture(e.pointerId); } catch (_) {}
      try {
        const left = h.style.left;
        const top = h.style.top;
        if (left && top) {
          chrome.storage.local.set({ fpcPos: { left, top, mobileDragged: S._mobileDragged } });
        }
      } catch (err) {}
    };
    window.addEventListener("pointermove", onDragMove, { passive: false });
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    drag.addEventListener("dblclick", (e) => {
      if (e.target.tagName === "BUTTON") return;
      h.classList.remove("dragged");
      S._mobileDragged = false;
      h.style.left = "";
      h.style.top = "";
      h.style.right = "";
      h.style.bottom = "";
      h.style.width = "";
      h.style.height = "";
      try { chrome.storage.local.remove(["fpcPos", "fpcSize"]); } catch (_) {}
      clampHudToViewport(h);
    });

    // ---------- Resize Handler ----------
    const resizeHandle = h.querySelector("#fpc-resize-handle");
    if (resizeHandle) {
      let rx = 0, ry = 0, rw = 0, rh = 0, resizing = false;
      resizeHandle.addEventListener("pointerdown", (e) => {
        resizing = true;
        rx = e.clientX;
        ry = e.clientY;
        const rect = h.getBoundingClientRect();
        rw = rect.width;
        rh = rect.height;
        h.classList.add("dragged");
        try { resizeHandle.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
        e.stopPropagation();
      });
      const onResizeMove = (e) => {
        if (!resizing) return;
        h.classList.add("dragged");
        const nw = Math.max(240, Math.min(window.innerWidth - 20, rw + (e.clientX - rx)));
        const nh = Math.max(120, Math.min(window.innerHeight - 20, rh + (e.clientY - ry)));
        h.style.setProperty("width", nw + "px", "important");
        h.style.setProperty("height", nh + "px", "important");
        clampHudToViewport(h);
      };
      const stopResize = (e) => {
        if (!resizing) return;
        resizing = false;
        try { if (e && e.pointerId) resizeHandle.releasePointerCapture(e.pointerId); } catch (_) {}
        try {
          if (h.style.width && h.style.height) {
            chrome.storage.local.set({ fpcSize: { width: h.style.width, height: h.style.height } });
          }
        } catch (_) {}
      };
      window.addEventListener("pointermove", onResizeMove, { passive: false });
      window.addEventListener("pointerup", stopResize);
      window.addEventListener("pointercancel", stopResize);
      resizeHandle.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        h.style.width = "";
        h.style.height = "";
        try { chrome.storage.local.remove(["fpcSize"]); } catch (_) {}
        clampHudToViewport(h);
      });
    }

    try {
      if (window.ResizeObserver) {
        let _resizeT = null;
        const ro = new ResizeObserver((entries) => {
          for (const entry of entries) {
            if (entry.target === h && (h.style.width || h.style.height)) {
              clearTimeout(_resizeT);
              _resizeT = setTimeout(() => {
                try {
                  chrome.storage.local.set({ fpcSize: { width: h.style.width, height: h.style.height } });
                } catch (_) {}
              }, 400);
            }
          }
        });
        ro.observe(h);
      }
    } catch (_) {}

    window.addEventListener("resize", () => clampHudToViewport(h));
  }

  function renderHud() {
    ensureHud();
    ensureAuthModal();

    const isAuthed = window.SportlyAuth && window.SportlyAuth.isLoggedIn();
    const user = isAuthed ? window.SportlyAuth.getUser() : null;

    if (!isAuthed) {
      if (S.hudEl) S.hudEl.style.display = "none";
      if (authModalEl && authPillEl) {
        if (authPillEl.style.display !== "flex") {
          authModalEl.style.display = "block";
        }
      }
      return;
    }

    if (authModalEl) authModalEl.style.display = "none";
    if (authPillEl) authPillEl.style.display = "none";
    if (S.hudEl && !S._hudClosedByUser) {
      S.hudEl.style.display = "";
    }

    if (!S.hudEl || !S.hudEl.isConnected) return;
    updateSyncHud();
    renderPickInfo();
    renderAuxInfo();
    const q = (s) => S.hudEl.querySelector(s);
    const slowBadge = q("#fpc-slow-badge");
    if (slowBadge) {
      slowBadge.style.display = S.slowAccountWarning ? "inline-block" : "none";
      if (S.slowAccountWarning) slowBadge.title = `Order response took ${(S.slowAccountWarning.responseMs / 1000).toFixed(1)}s. This account may be slow; test it.`;
    }
    const balEl = q("#fpc-bal");
    if (balEl) balEl.textContent = S.balanceKnown ? "₦" + S.balance.toFixed(2) : "—";

    const authBadge = q("#fpc-auth-badge");
    const userBar = q("#fpc-auth-user-bar");
    const userDisplay = q("#fpc-user-display");
    const accountSection = q("#fpc-account-section");

    if (authBadge) {
      if (isAuthed && user) {
        authBadge.textContent = (user.plan && user.plan.toLowerCase() === "basic") ? "BASIC" : "VIP";
        authBadge.style.background = "#22c55e";
        authBadge.style.cursor = "pointer";
        authBadge.title = `Active (${user.email}) - Click to Log Out`;
      } else {
        authBadge.textContent = "LOCKED";
        authBadge.style.background = "#ef4444";
        authBadge.style.cursor = "default";
        authBadge.title = "Paid Account Required";
      }
    }

    if (userBar) {
      userBar.style.display = isAuthed && user ? "flex" : "none";
      if (isAuthed && user && userDisplay) {
        const days = user.expiresAt > 0 ? Math.max(0, Math.ceil((user.expiresAt - Date.now()) / 86400000)) + "d left" : "Lifetime";
        userDisplay.textContent = `${user.email} [${(user.plan || "pro").toUpperCase()}] · ${days}`;
      }
    }

    if (accountSection) {
      accountSection.style.display = isAuthed ? "block" : "none";
      if (isAuthed && user) {
        const emailSpan = q("#fpc-acc-email");
        const expSpan = q("#fpc-acc-exp");
        if (emailSpan) emailSpan.textContent = user.email;
        if (expSpan) {
          const exp = user.expiresAt;
          if (!exp) expSpan.textContent = "Lifetime";
          else {
            const days = Math.max(0, Math.ceil((exp - Date.now()) / 86400000));
            expSpan.textContent = `${days} day${days === 1 ? "" : "s"} left`;
          }
        }
      }
    }

    const dot = q("#fpc-dot");
    const dotColors = { idle: "#9ff611", attack: "#22c55e", dangerous: "#f59e0b", goal: "#ef4444" };
    if (dot) dot.style.background = dotColors[S.stage] || "#9ff611";
    const st = q("#fpc-state");
    if (st) {
      st.textContent = S.stage.toUpperCase() + (S.team ? " · " + S.team.toUpperCase() : "") + (S.busy && S.heldBy ? " [busy:" + S.heldBy + "]" : "");
      st.className = S.stage;
    }
    const tabBadge = q("#fpc-tab-badge");
    if (tabBadge) {
      const role = (S.tabRole || "dual").toUpperCase();
      tabBadge.textContent = role;
      if (role === "HOME") {
        tabBadge.style.background = "#10b981";
      } else if (role === "AWAY") {
        tabBadge.style.background = "#f59e0b";
      } else {
        tabBadge.style.background = "#3b82f6";
      }
    }
    const tabRoleSel = q("#fpc-tabrole");
    if (tabRoleSel && document.activeElement !== tabRoleSel) {
      tabRoleSel.value = S.tabRole || "dual";
    }
    const bq = q("#fpc-bound");
    if (bq) {
      if (!S.bound) bq.textContent = "—";
      else {
        const hm = labelOf(S.bound.homeMarketEl) || S.cfg.marketTitle;
        const am = labelOf(S.bound.awayMarketEl) || S.cfg.marketTitle;
        bq.textContent = hm === am ? `"${hm}"` : `H:"${hm}" · A:"${am}"`;
      }
    }
    if (q("#fpc-ho")) q("#fpc-ho").textContent = S.oddsHome ? S.oddsHome.toFixed(2) : "—";
    if (q("#fpc-ao")) q("#fpc-ao").textContent = S.oddsAway ? S.oddsAway.toFixed(2) : "—";
    if (q("#fpc-team")) q("#fpc-team").textContent = S.team ? S.team.toUpperCase() : "—";
    if (q("#fpc-stake")) q("#fpc-stake").textContent = S.stake ? `${S.stake} NGN` : "—";
    if (q("#fpc-win")) q("#fpc-win").textContent = S.stake && S.odds ? `${(S.stake * S.odds).toFixed(2)}` : "—";
    renderClock();
    const logEl = q("#fpc-log");
    if (logEl) {
      const entries = S.logLines.slice(-120).map((l) =>
        typeof l === "string" ? { ts: "", level: "info", text: l } : l
      );
      const sig = entries.length + "|" + (entries.length
        ? String(entries[entries.length - 1].ts) + String(entries[entries.length - 1].text)
        : "");
      if (logEl.dataset.sig !== sig) {
        const atLatest = (logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight) <= 15;
        const prevTop = logEl.scrollTop;
        const frag = document.createDocumentFragment();
        if (!entries.length) {
          const empty = document.createElement("div");
          empty.className = "sb-log-empty";
          empty.textContent = "No activity yet.";
          frag.appendChild(empty);
        }
        for (const entry of entries) {
          const row = document.createElement("div");
          row.className = "sb-log-line " + (entry.level || "info");
          const t = document.createElement("span");
          t.className = "sb-log-ts";
          t.textContent = entry.ts || "";
          const m = document.createElement("span");
          m.className = "sb-log-msg";
          m.textContent = entry.text || "";
          row.appendChild(t);
          row.appendChild(m);
          frag.appendChild(row);
        }
        logEl.replaceChildren(frag);
        logEl.dataset.sig = sig;
        if (atLatest) logEl.scrollTop = logEl.scrollHeight;
        else logEl.scrollTop = prevTop;
      }
    }
    // highlight active stage buttons
    const mark = (id, on) => { const b = q(id); if (b) b.classList.toggle("on", on); };
    mark("#fpc-attack-home", S.team === "home" && S.stage === "attack");
    mark("#fpc-attack-away", S.team === "away" && S.stage === "attack");
    mark("#fpc-dangerous", S.stage === "dangerous");
    mark("#fpc-goal", S.stage === "goal" && S.confirmOpenSeen);
    const apiRow = q("#fpc-api-row");
    if (apiRow) apiRow.style.display = S.cfg.apiDirect ? "flex" : "none";
  }

  // Light, frequent update — only the clock line (called from the watchdog).
  function renderClock() {
    if (!S.hudEl || !S.hudEl.isConnected) return;
    const clockEl = S.hudEl.querySelector("#fpc-clock");
    if (!clockEl) return;
    const c = clockDiff();
    if (!c) { clockEl.textContent = "⏱ 365 — · FC —"; clockEl.className = "fpc-clock"; return; }
    const arrow = (dir) => (dir < 0 ? "↓" : dir > 0 ? "↑" : "");
    const d = c.delay;
    const label = d == null ? "delay —"
      : Math.abs(d) <= 1 ? "synced"
      : d > 0 ? `FC lags ${fmtClock(d)}`
      : `FC leads ${fmtClock(-d)}`;
    clockEl.textContent = `⏱ 365 ${arrow(c.bDir)}${fmtClock(c.bLive)} · FC ${arrow(c.lDir)}${fmtClock(c.lsec)} · ${label}${c.stale && c.bLive != null ? " (stale)" : ""}`;
    clockEl.className = "fpc-clock" + (d == null ? "" : Math.abs(d) <= 2 ? " ok" : Math.abs(d) <= 15 ? " warn" : " bad");
  }

  // ---------- Pick mode ----------
  // "both" = click a market header, bind Home+Away from it (combined/custom).
  // "home" / "away" = click the EXACT outcome button for that side (may live in
  // a different market).
  let picking = null;   // null | "both" | "home" | "away"
  let pickListener = null;

  function pickButton(side) {
    if (!S.hudEl) return null;
    return S.hudEl.querySelector(side === "home" ? "#fpc-pickhome" : side === "away" ? "#fpc-pickaway" : side === "single" ? "#fpc-pickoption" : side === "aux" ? "#fpc-pickaux" : "#fpc-pick");
  }
  function pickLabel(side) {
    return side === "home" ? "Pick Home" : side === "away" ? "Pick Away" : side === "single" ? "Pick Option" : side === "aux" ? "Pick Aux" : "Pick Market";
  }
  function auxFixtureName() {
    const names = [...document.querySelectorAll('[class*="team-name"], [data-op*="team-name"]')]
      .filter(el => el.getClientRects().length)
      .map(el => (el.textContent || "").replace(/\s+\d{1,2}$/, "").trim())
      .filter(Boolean);
    if (names.length === 2 && names[0] !== names[1]) return `${names[0]} vs ${names[1]}`;
    const heading = document.querySelector('h1, [class*="match-title"], [class*="event-title"]');
    const title = (heading?.textContent || document.title || "").replace(/\s*[-|]\s*football\.com.*$/i, "").trim();
    return /\S+\s+(?:vs?\.?|–|—)\s+\S+/i.test(title) ? title : "";
  }
  function auxSummary(p) {
    const odds = Number(p.odds);
    const price = odds > 1 ? odds.toFixed(2) : "";
    const rawLabel = String(p.option || p.outcome || p.label || "").trim();
    const label = !p.option && !p.outcome && price
      ? rawLabel.replace(new RegExp(`(?:^|\\s+)${price.replace('.', '\\.')}\\s*$`), "").trim()
      : rawLabel;
    const detail = `${p.dataOp || ""} ${p.specifier || ""}`;
    const sides = [...detail.matchAll(/\b(over|under)\b/ig)];
    const side = sides.length === 1 || sides.length > 2 ? sides.at(-1)[1] : "";
    const line = detail.match(/(?:total=|\b)(\d+\.\d+)\b/i)?.[1];
    const option = label || (side ? `${side}${line ? ` ${line}` : ""}` : p.marketTitle || "Option");
    return [p.fixture || p.eventId, option, price].filter(Boolean).join(" · ");
  }
  function renderAuxInfo() {
    const el = S.hudEl && S.hudEl.querySelector("#fpc-auxshow");
    if (!el) return;
    const p = S.auxPick;
    el.textContent = !S.auxReady ? "Loading…" : p ? auxSummary(p) : "Off";
    el.title = p ? auxSummary(p) : "";
  }
  function renderPickInfo() {
    const el = S.hudEl && S.hudEl.querySelector("#fpc-pickshow");
    if (!el) return;
    const fmt = (p) => {
      if (!p) return "-";
      const title = p.marketTitle || "?";
      let lbl = p.label || "";
      if (p.dataOp) {
        const cleanOp = p.dataOp.replace(/^.*?-/, "").replace(/-/g, " ");
        if (cleanOp) lbl = cleanOp;
      }
      return `${title}${lbl ? " · " + lbl : ""}`;
    };
    if (S.cfg.pickMode === "single") {
      el.textContent = fmt(S.cfg.homePick || S.cfg.awayPick);
    } else {
      el.textContent = (S.cfg.homePick || S.cfg.awayPick) ? `Home: ${fmt(S.cfg.homePick)}  |  Away: ${fmt(S.cfg.awayPick)}` : "-";
    }
  }
  function applyPickMode() {
    const single = S.cfg.pickMode === "single";
    const show = (sel, on) => { const el = S.hudEl && S.hudEl.querySelector(sel); if (el) el.style.display = on ? "" : "none"; };
    show("#fpc-pickoption", single);
    show("#fpc-pickhome", !single);
    show("#fpc-pickaway", !single);
  }

  function cancelPickMode() {
    if (!picking) return;
    const side = picking;
    picking = null;
    document.body.style.cursor = "";
    if (pickListener) { document.removeEventListener("click", pickListener, true); pickListener = null; }
    const btn = pickButton(side);
    if (btn) { btn.textContent = pickLabel(side); btn.classList.remove("picking"); }
    log("pick cancelled");
  }

  function enterPickMode(side) {
    if (picking) { const previous = picking; cancelPickMode(); if (previous === side) return; }
    picking = side;
    const btn = pickButton(side);
    if (btn) { btn.textContent = "Cancel"; btn.classList.add("picking"); }
    document.body.style.cursor = "crosshair";
    flashAlert(side === "both" ? "PICK MARKET: click a market header" : side === "single" ? "PICK OPTION: click the exact outcome (used for any goal)" : side === "aux" ? "PICK AUX: click an outcome on the other game's tab" : `PICK ${side.toUpperCase()}: click the exact outcome button`, "green");

    pickListener = async (e) => {
      if (!picking) return;
      let tgt = e.target;
      if (!tgt) return;
      if (tgt.nodeType === 3) tgt = tgt.parentElement;
      if (!tgt || tgt.closest("#fpc-hud, #fpc-auth-modal, #fpc-auth-pill")) return;

      if (picking === "both") {
        const single = tgt.closest("[data-op='event-detail-market-single'], .market-box, [data-op='market-container']") ||
                       tgt.closest("[data-op='event-detail-market-title']")?.closest("[data-op='event-detail-market-single']");
        const titleEl = (single && single.querySelector("[data-op='event-detail-market-title']")) || tgt.closest("[data-op='event-detail-market-title']");
        if (!single && !titleEl) return;
        e.preventDefault();
        e.stopPropagation();
        const p = titleEl ? titleEl.querySelector("p") : null;
        const label = ((p ? p.textContent : (titleEl ? titleEl.textContent : (single ? labelOf(single) : ""))) || "").trim();
        S.cfg.marketTitle = label;
        S.cfg.homePick = null;
        S.cfg.awayPick = null;
        const mi = S.hudEl && S.hudEl.querySelector("#fpc-market");
        if (mi) mi.value = label;
      } else {
        const ob = tgt.closest("[data-op='outcome-btn'], .outcome-btn, button");
        if (!ob) return;
        const single = ob.closest("[data-op='event-detail-market-single'], .market-box");
        if (!single) return;
        e.preventDefault();
        e.stopPropagation();
        const btns = outcomeBtns(single);
        const desc = { marketTitle: labelOf(single), dataOp: ob.getAttribute("data-op") || "", index: btns.indexOf(ob), label: (ob.textContent || "").trim() };
        if (picking === "aux") {
          const eventId = pageEventId();
          if (!eventId || !desc.marketTitle || !desc.label) { toast("Aux needs a game page and an exact outcome", "warning"); return; }
          const candidate = { ...desc, eventId, odds: btnOdds(ob),
            marketKey: single.getAttribute("market-key") || single.getAttribute("data-market-id") || "" };
          const resolved = await apiAuxSelection(candidate).catch(() => null);
          if (picking !== "aux") return;
          const fixture = auxFixtureName();
          const nextAux = { ...candidate, ...(resolved ? { marketId: resolved.marketId, outcomeId: resolved.outcomeId, specifier: resolved.specifier } : {}),
            fixture, option: resolved?.outcome || "", odds: resolved?.odds || candidate.odds };
          applyAuxPick(nextAux, { updatedAt: Date.now(), persist: true, broadcast: true });
          toast(resolved ? `Aux saved: ${desc.marketTitle} · ${desc.label}` : `Aux saved: ${desc.marketTitle} · ${desc.label} (checked when sent)`, "success");
        } else if (picking === "single") {
          S.cfg.homePick = desc;
          S.cfg.awayPick = Object.assign({}, desc);
        } else if (picking === "home") {
          S.cfg.homePick = desc;
        } else {
          S.cfg.awayPick = desc;
        }
      }

      const done = picking;
      picking = null;
      document.body.style.cursor = "";
      document.removeEventListener("click", pickListener, true);
      pickListener = null;
      const b = pickButton(done);
      if (b) { b.textContent = pickLabel(done); b.classList.remove("picking"); }

      if (done !== "aux") {
        try { chrome.storage.local.set({ fpcCfg: S.cfg }); } catch (err) {}
        queueConfigBroadcast(true);
        S.bound = null;
        const ok = bindMarket();
        log(ok ? `bound ${done === "both" ? "market (both sides)" : done}` : `${done} pick could not be resolved`);
      }
    };

    document.addEventListener("click", pickListener, true);
    setTimeout(() => { if (picking) cancelPickMode(); }, 30000);
  }



  // ---------- Dual-transport sync (Feather host relay + WebSocket hub) ----
  // Inside Feather there is no sync hub, so master/follower traffic must
  // travel panel-to-panel through the host relay; in plain Chrome the hub
  // carries it. Send on both when both exist and dedupe on _syncNonce at
  // the receiver, so dual delivery can never double-execute an action.
  function makeSyncNonce() {
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }
  function sendNativeSync(action, payload, origin) {
    try {
      return !!(window.SportlyNativeRelay &&
        typeof window.SportlyNativeRelay.sendSyncAction === "function" &&
        window.SportlyNativeRelay.sendSyncAction({ action, payload, origin: origin || "master" }));
    } catch (_) { return false; }
  }
  function syncNonceSeen(store, nonce) {
    if (!nonce) return false;
    const seen = S[store] = S[store] || [];
    if (seen.indexOf(nonce) >= 0) return true;
    seen.push(nonce);
    if (seen.length > 200) seen.splice(0, seen.length - 200);
    return false;
  }
  function syncInstanceId() {
    if (S.syncClient && S.syncClient.instanceId) return S.syncClient.instanceId;
    if (!S._syncInstanceId) S._syncInstanceId = "inst-" + makeSyncNonce();
    return S._syncInstanceId;
  }
  // Follower -> master status. Native relay first, hub too when connected;
  // the master dedupes on _syncNonce.
  function sendSyncTelemetry(data) {
    const payload = { ...(data || {}), instanceId: syncInstanceId(), _syncNonce: makeSyncNonce() };
    const sentNative = sendNativeSync("TELEMETRY", payload, "follower");
    let sentHub = false;
    try {
      sentHub = !!(S.syncClient && S.syncClient.isConnected() && S.syncClient.sendTelemetry(payload));
    } catch (_) {}
    return sentNative || sentHub;
  }

  // =====================================================================
  //  MULTI-ACCOUNT SYNC ENGINE (Master-Follower local WebSocket hub)
  // =====================================================================
  function initSyncClient() {
    if (typeof window.SportlySyncClient === "undefined") return;
    if (S.syncClient) return;

    S.syncClient = new window.SportlySyncClient({
      role: S.syncRole,
      multiplier: S.syncMultiplier,
      maxStake: S.syncMaxStake,
      platform: "football",
      onAction: handleFollowerSyncAction,
      onTelemetry: handleSyncTelemetry,
      onStatusChange: handleSyncStatus,
      onClientList: handleSyncClientList,
      onConfig: handleSyncConfig
    });
    if (S.syncRole !== "independent") {
      S.syncClient.connect();
    }
    updateSyncHud();
  }

  function broadcastAuxPick() {
    const payload = {
      auxPick: S.auxPick || null,
      updatedAt: Number(S._auxUpdatedAt) || Date.now(),
      _syncNonce: makeSyncNonce()
    };
    sendNativeSync("AUX_PICK", payload, S.syncRole || "independent");
  }

  function requestAuxSync() {
    sendNativeSync("AUX_SYNC_REQ", { _syncNonce: makeSyncNonce() }, S.syncRole || "independent");
  }

  function applyAuxPick(auxPick, opts) {
    const o = opts || {};
    const incomingTs = Number(o.updatedAt) || 0;
    const currentTs = Number(S._auxUpdatedAt) || 0;
    if (currentTs > 0 && (incomingTs === 0 || incomingTs < currentTs)) return false;
    S.auxPick = auxPick || null;
    S.auxReady = true;
    S._auxUpdatedAt = incomingTs > 0 ? incomingTs : Date.now();
    if (o.fromRelay) S._auxSyncedFromRelay = true;
    if (o.persist !== false) {
      try { chrome.storage.local.set({ fpcAuxPick: S.auxPick, fpcAuxUpdatedAt: S._auxUpdatedAt }); } catch (_) {}
    }
    renderAuxInfo();
    if (o.broadcast) {
      broadcastAuxPick();
      if (S.syncRole === "master") queueConfigBroadcast(true);
    }
    return true;
  }

  function handleAuxSync(payload) {
    if (!payload || typeof payload !== "object") return;
    if (syncNonceSeen("_auxSeenNonces", payload._syncNonce)) return;
    if (!Object.prototype.hasOwnProperty.call(payload, "auxPick")) return;
    const applied = applyAuxPick(payload.auxPick || null, {
      updatedAt: Number(payload.updatedAt) || 0,
      fromRelay: true,
      persist: true,
      broadcast: false
    });
    if (applied) log(S.auxPick ? `[Aux Sync] Received: ${S.auxPick.marketTitle || ""} · ${S.auxPick.label || ""}` : "[Aux Sync] Cleared from another football.com panel");
  }

  function handleSyncConfig(input) {
    const cfg = input && typeof input === "object" && input.config && typeof input.config === "object"
      ? input.config : input;
    if (!cfg || typeof cfg !== "object") return;
    if (S.syncRole !== "follower") return;
    if (syncNonceSeen("_configSeenNonces", cfg._syncNonce)) return;
    log("[Sync] Master configuration received");
    S._cfgSyncedFromMaster = true;
    let changed = false;
    if (cfg.targetProfit && cfg.targetProfit !== S.cfg.targetProfit) { S.cfg.targetProfit = cfg.targetProfit; changed = true; }
    if (cfg.minStake && cfg.minStake !== S.cfg.minStake) { S.cfg.minStake = cfg.minStake; changed = true; }
    if (cfg.maxStake && cfg.maxStake !== S.cfg.maxStake) { S.cfg.maxStake = cfg.maxStake; changed = true; }
    if (cfg.marketTitle && cfg.marketTitle !== S.cfg.marketTitle) { S.cfg.marketTitle = cfg.marketTitle; changed = true; }
    if (cfg.marketKey && cfg.marketKey !== S.cfg.marketKey) { S.cfg.marketKey = cfg.marketKey; changed = true; }
    if (cfg.pickMode && cfg.pickMode !== S.cfg.pickMode) { S.cfg.pickMode = cfg.pickMode; changed = true; }
    if (Object.prototype.hasOwnProperty.call(cfg, "homePick") && JSON.stringify(cfg.homePick || null) !== JSON.stringify(S.cfg.homePick || null)) { S.cfg.homePick = cfg.homePick || null; changed = true; }
    if (Object.prototype.hasOwnProperty.call(cfg, "awayPick") && JSON.stringify(cfg.awayPick || null) !== JSON.stringify(S.cfg.awayPick || null)) { S.cfg.awayPick = cfg.awayPick || null; changed = true; }
    if (cfg.apiDirect !== undefined && cfg.apiDirect !== S.cfg.apiDirect) { S.cfg.apiDirect = !!cfg.apiDirect; changed = true; }
    if (Object.prototype.hasOwnProperty.call(cfg, "auxPick")) {
      applyAuxPick(cfg.auxPick || null, {
        updatedAt: Number(cfg.auxUpdatedAt) || 0,
        fromRelay: true,
        persist: true,
        broadcast: false
      });
    }
    if (changed) {
      saveCfgHud();
      renderHud();
      applyPickMode();
      S.bound = null;
      bindMarket();
    }
  }

  let cfgBroadcastTimer = null;
  let cfgBroadcastAt = 0;
  function queueConfigBroadcast(immediate) {
    if (S.syncRole !== "master") return;
    if (cfgBroadcastTimer) clearTimeout(cfgBroadcastTimer);
    const wait = immediate ? 0 : Math.max(0, 120 - (Date.now() - cfgBroadcastAt));
    cfgBroadcastTimer = setTimeout(() => {
      cfgBroadcastTimer = null;
      if (S.syncRole !== "master") return;
      cfgBroadcastAt = Date.now();
      const config = {
        targetProfit: S.cfg.targetProfit,
        minStake: S.cfg.minStake,
        maxStake: S.cfg.maxStake,
        marketTitle: S.cfg.marketTitle,
        marketKey: S.cfg.marketKey,
        pickMode: S.cfg.pickMode,
        homePick: S.cfg.homePick,
        awayPick: S.cfg.awayPick,
        apiDirect: S.cfg.apiDirect,
        auxPick: S.auxPick,
        auxUpdatedAt: Number(S._auxUpdatedAt) || 0,
        _syncNonce: makeSyncNonce()
      };
      const sentNative = sendNativeSync("CONFIG", config, "master");
      let sentHub = false;
      try {
        sentHub = !!(S.syncClient && S.syncClient.isConnected() && S.syncClient.broadcastConfig(config));
      } catch (_) {}
      if (!sentNative && !sentHub) log("[Multi-Sync] config NOT sent to followers - no Feather relay and sync hub not connected", "warn");
    }, wait);
  }

  function handleSyncClientList(clients) {
    if (!clients || !Array.isArray(clients)) return;
    const previous = new Map(S.syncFollowersState);
    S.syncFollowersState.clear();
    for (const c of clients) {
      if (c.role === "follower") {
        S.syncFollowersState.set(c.instanceId, { ...c, slowAccount: previous.get(c.instanceId)?.slowAccount || false });
      }
    }
    updateSyncHud();
  }

  function handleSyncTelemetry(msg) {
    if (!msg || !msg.instanceId || S.syncRole !== "master") return;
    if (syncNonceSeen("_telemetrySeenNonces", msg._syncNonce)) return;
    const existing = S.syncFollowersState.get(msg.instanceId) || {};
    const slowAccount = msg.status === "SLOW" ? true : msg.status === "NORMAL" ? false : !!existing.slowAccount;
    S.syncFollowersState.set(msg.instanceId, { ...existing, ...msg, slowAccount, lastStatus: msg.status, lastStake: msg.stake, lastOdds: msg.odds });
    log(`[Multi-Sync] ${msg.instanceId}: ${msg.status} ${msg.stake ? "₦" + msg.stake : ""} ${msg.error ? "(" + msg.error + ")" : ""}`);
    if (msg.status === "PLACED") {
      playAlertTone("goal");
    }
    if (msg.action === "API_ORDER" && msg.status === "SLOW") {
      const seconds = Number(msg.latencyMs || 0) / 1000;
      toast(`${msg.instanceId} may be slow${seconds ? ` (${seconds.toFixed(1)}s order response)` : ""}. Test this account.`, "warning");
    }
    if (msg.action === "API_ORDER" && msg.status === "NORMAL") toast(`${msg.instanceId} order speed looks normal again`, "success");
    updateSyncHud();
  }

  function handleSyncStatus(st) {
    S.syncStatus = st.status;
    if (st.status === "CONNECTED") {
      log(`Multi-Sync connected as ${S.syncRole.toUpperCase()} (ID: ${S.syncClient ? S.syncClient.instanceId : "?"})`);
      if (S.syncRole === "master") queueConfigBroadcast(true);
    }
    updateSyncHud();
  }

  function broadcastSyncAction(action, payload = {}) {
    if (S.syncRole !== "master") return false;
    if (action === "RESET") { S._mirrorLastSelection = null; S._mirrorLastStake = 0; }
    const full = {
      marketTitle: S.cfg.marketTitle,
      marketKey: S.cfg.marketKey,
      masterStake: S.stake,
      odds: S.odds,
      ...payload,
      _syncNonce: makeSyncNonce()
    };
    const sentNative = sendNativeSync(action, full, "master");
    let sentHub = false;
    try {
      sentHub = !!(S.syncClient && S.syncClient.isConnected() && S.syncClient.broadcastAction(action, full));
    } catch (_) {}
    if (!sentNative && !sentHub) {
      log(`[Multi-Sync] WARNING master ${action} signal NOT sent to followers - no Feather relay and sync hub not connected`, "warn");
      toast(`Master ${action} signal not sent to followers`, "warning");
    }
    return sentNative || sentHub;
  }

  function updateSyncHud() {
    if (!S.hudEl) return;
    const badge = S.hudEl.querySelector("#fpc-sync-badge");
    const panel = S.hudEl.querySelector("#fpc-followers-panel");
    const roleSel = S.hudEl.querySelector("#fpc-sync-role");
    const scaleRow = S.hudEl.querySelector("#fpc-sync-scale-row");
    if (roleSel && roleSel.value !== S.syncRole) roleSel.value = S.syncRole;

    if (badge) {
      badge.className = "";
      if (S.syncStatus === "CONNECTED") {
        if (S.syncRole === "master") {
          badge.style.display = "";
          badge.className = "master";
          badge.textContent = "SYNC: MASTER · MIRROR";
        } else if (S.syncRole === "follower") {
          badge.style.display = "";
          badge.className = "follower";
          badge.textContent = `FOLLOWER · MIRROR (${S.syncMultiplier}x)`;
        } else {
          badge.style.display = "none";
          badge.textContent = "";
        }
      } else {
        badge.style.display = S.syncRole === "independent" ? "none" : "";
        badge.className = "disconnected";
        badge.textContent = S.syncRole === "independent" ? "" : `${S.syncRole.toUpperCase()} · ${S.syncStatus === "CONNECTING" ? "CONNECTING" : "HUB OFFLINE"}`;
      }
    }

    if (scaleRow) {
      scaleRow.style.display = S.syncRole === "follower" ? "flex" : "none";
    }

    const mirrorRow = S.hudEl.querySelector("#fpc-mirror-row");
    if (mirrorRow) mirrorRow.style.display = S.syncRole === "master" ? "flex" : "none";
    const mirrorCb = S.hudEl.querySelector("#fpc-mirror-actions");
    if (mirrorCb && document.activeElement !== mirrorCb) mirrorCb.checked = S.mirrorActions === true;

    if (panel) {
      panel.style.display = S.syncRole === "master" && S.syncStatus === "CONNECTED" ? "block" : "none";
      const cntEl = S.hudEl.querySelector("#fpc-follower-count");
      const pingEl = S.hudEl.querySelector("#fpc-sync-ping");
      const chipsEl = S.hudEl.querySelector("#fpc-follower-chips");
      if (pingEl && S.syncClient) pingEl.textContent = `${S.syncClient.latencyMs || 0}ms`;

      if (chipsEl && cntEl) {
        const followers = Array.from(S.syncFollowersState.values());
        cntEl.textContent = String(followers.length);
        chipsEl.innerHTML = "";
        for (const f of followers) {
          const chip = document.createElement("span");
          const st = f.slowAccount ? "slow" : (f.lastStatus || f.status || "IDLE").toLowerCase();
          chip.className = `fpc-chip ${st}`;
          const idShort = (f.instanceId || "").replace("inst-", "#").replace("run", "#");
          chip.textContent = `${idShort}: ${f.slowAccount ? "SLOW?" : f.lastStatus || f.status || "READY"}${f.lastStake || f.stake ? " ₦" + (f.lastStake || f.stake) : ""}`;
          chip.title = `Account ${f.instanceId}: ${f.slowAccount ? "may be slow — test it" : f.lastStatus || f.status || "READY"} (Scale: ${f.multiplier || 1}x, Balance: ₦${f.balance || "?"})`;
          chipsEl.appendChild(chip);
        }
      }
    }
  }

  function mirrorCaptureEnabled() {
    return S.syncRole === "master" && S.mirrorActions === true &&
      (!!(window.SportlyNativeRelay && window.SportlyNativeRelay.isNative && window.SportlyNativeRelay.isNative()) ||
       !!(S.syncClient && S.syncClient.isConnected()));
  }

  function mirrorStakeNow() {
    const el = getStakeInput();
    const val = el ? parseInt(el.value, 10) : 0;
    return isNaN(val) ? 0 : val;
  }

  let stakeMirrorTimer = null;
  function flushMirrorStake() {
    if (stakeMirrorTimer) { clearTimeout(stakeMirrorTimer); stakeMirrorTimer = null; }
  }
  function scheduleMirrorStake() {
    if (!mirrorCaptureEnabled()) return;
    flushMirrorStake();
    stakeMirrorTimer = setTimeout(() => {
      stakeMirrorTimer = null;
      if (!mirrorCaptureEnabled()) return;
      const stake = mirrorStakeNow();
      if (!stake || stake === S._mirrorLastStake) return;
      S._mirrorLastStake = stake;
      broadcastSyncAction("STAKE", { stake, hotkey: "click" });
    }, 300);
  }

  function mirrorSelectionPayload(el, card) {
    const btns = outcomeBtns(card);
    return {
      marketTitle: labelOf(card),
      marketKey: card.getAttribute("market-key") || "",
      index: btns.indexOf(el),
      label: (el.textContent || "").trim(),
      hotkey: "click"
    };
  }

  function onMirrorPageClick(e) {
    try {
      if (!e || e.isTrusted !== true) return;
      if (!mirrorCaptureEnabled()) return;
      if (isOwnUi(e.target)) return;
      if (picking) return;

      const t = e.target;
      if (confirmModalOpen() && (confirmModalEl().contains(t) || t.contains(confirmModalEl()))) {
        const cb = getConfirmButton();
        if (cb && cb.contains(t)) {
          flushMirrorStake();
          broadcastSyncAction("MIRROR_CONFIRM", { hotkey: "click" });
          return;
        }
        const xb = getConfirmCancelButton();
        if (xb && xb.contains(t)) {
          flushMirrorStake();
          broadcastSyncAction("CONFIRM_CANCEL", { hotkey: "click" });
          return;
        }
        return;
      }

      const pb = getPlaceBetButton(false);
      if (pb && (pb === t || pb.contains(t) || (t.contains && t.contains(pb)))) {
        flushMirrorStake();
        const stake = mirrorStakeNow();
        if (!(stake > 0)) {
          log("[Mirror] Place Bet with unknown stake — not mirrored");
          return;
        }
        S._mirrorLastStake = stake;
        const payload = { stake, hotkey: "click" };
        const sel = S._mirrorLastSelection;
        if (sel) {
          payload.marketTitle = sel.marketTitle;
          payload.marketKey = sel.marketKey;
          payload.index = sel.index;
          payload.label = sel.label;
        }
        broadcastSyncAction("PLACE", payload);
        return;
      }

      const ob = t.closest && t.closest("[data-op='outcome-btn']");
      if (ob) {
        const card = ob.closest("[data-op='event-detail-market-single']");
        if (!card) return;
        if (outcomeBtns(card).indexOf(ob) < 0) return;
        flushMirrorStake();
        const payload = mirrorSelectionPayload(ob, card);
        const wasActive = isBtnActive(ob);
        S._mirrorLastSelection = wasActive ? null : payload;
        broadcastSyncAction(wasActive ? "DESELECT_OUTCOME" : "SELECT_OUTCOME", payload);
        return;
      }

      if (t.closest && t.closest(".stake-keyboard, [data-op='betslip-keyboard-trigger'], [data-op='betslip-single-stake']")) {
        scheduleMirrorStake();
      }
    } catch (err) {
      console.warn("[Sportly][fc] mirror capture error:", err && err.message);
    }
  }

  function onMirrorPageInput(e) {
    try {
      if (!e || e.isTrusted !== true) return;
      if (!mirrorCaptureEnabled()) return;
      const t = e.target;
      if (!t || !t.closest) return;
      if (t.closest("[data-op='betslip-single-stake'], [data-op='keyboard'], .stake-keyboard")) {
        scheduleMirrorStake();
      }
    } catch (_) {}
  }

  function installPageActionMirror() {
    if (S._mirrorInstalled) return;
    S._mirrorInstalled = true;
    document.addEventListener("click", onMirrorPageClick, true);
    document.addEventListener("input", onMirrorPageInput, true);
    document.addEventListener("change", onMirrorPageInput, true);
  }

  let mirrorGen = 0;
  let mirrorChain = Promise.resolve();
  function queueMirror(fn, label) {
    const gen = mirrorGen;
    mirrorChain = mirrorChain
      .then(() => (gen !== mirrorGen ? undefined : fn()))
      .catch((err) => {
        console.error("[Sync Follower Error] Mirrored action failed:", err && err.message);
        reportMirrorFailure(label || "MIRROR", err && err.message ? err.message : String(err));
      });
    return mirrorChain;
  }

  function reportMirrorFailure(action, reason) {
    const detail = String(reason || "unknown");
    log(`[Mirror] ${action} FAILED: ${detail}`);
    sendSyncTelemetry({
      action,
      status: "FAILED",
      placed: false,
      error: detail,
      balance: S.balance
    });
  }

  function mirrorFindCard(key, title) {
    const cards = $$("[data-op='event-detail-market-single']");
    const want = String(title || "").toLowerCase().trim();
    if (!want) return null;
    return cards.find((c) => labelOf(c).toLowerCase().trim() === want) || null;
  }

  async function applyMirrorSelection(p, deselect) {
    if (!p) return false;
    const title = String(p.marketTitle || "").trim();
    if (!title) { reportMirrorFailure(deselect ? "DESELECT" : "SELECT", "no market title"); return false; }
    let card = mirrorFindCard(p.marketKey, title);
    if (!card) {
      await waitUntil(() => !!mirrorFindCard(p.marketKey, title), 1500, 50);
      card = mirrorFindCard(p.marketKey, title);
    }
    if (!card) { reportMirrorFailure(deselect ? "DESELECT" : "SELECT", `market not mounted: ${title}`); return false; }

    const btns = outcomeBtns(card);
    if (!btns.length) { reportMirrorFailure(deselect ? "DESELECT" : "SELECT", "market has no outcomes"); return false; }
    if (typeof p.index !== "number" || p.index < 0 || p.index >= btns.length) {
      reportMirrorFailure(deselect ? "DESELECT" : "SELECT", `outcome index ${p.index} out of range (${btns.length})`);
      return false;
    }
    const btn = btns[p.index];
    if (deselect) {
      if (isBtnActive(btn)) {
        uclick(btn);
        await waitUntil(() => !isBtnActive(btn), 1500, 60);
      }
      await sleep(120);
      if (selectionCount() === 0) { S.stage = "idle"; S.team = null; }
      renderHud();
      return true;
    }

    const odds = btnOdds(btn);
    if (!(odds > 1)) { reportMirrorFailure("SELECT", `no live odds on outcome (${odds || 0})`); return false; }
    if (!isBtnActive(btn)) {
      uclick(btn);
      if (!(await waitUntil(() => isBtnActive(btn), 2000, 60))) {
        reportMirrorFailure("SELECT", "outcome did not become active");
        return false;
      }
    }
    if (!(await ensureSlipExpanded())) {
      reportMirrorFailure("SELECT", "betslip did not expand");
      return false;
    }
    S.odds = odds; S.lastOddsSeen = odds;
    if (S.stage !== "dangerous") S.stage = "attack";
    const r = resolveOutcomeBtns(card);
    S.team = r.homeBtn === btn ? "home" : (r.awayBtn === btn ? "away" : null);
    renderHud();
    sendSyncTelemetry({ action: "MIRROR_SELECT", status: "SELECTED", odds: S.odds, balance: S.balance });
    return true;
  }

  async function applyMirrorStake(masterStake) {
    const ms = parseFloat(masterStake);
    if (!(ms > 0)) { reportMirrorFailure("STAKE", `invalid master stake (${masterStake})`); return false; }
    if (S.stage !== "attack" && S.stage !== "dangerous") { reportMirrorFailure("STAKE", "no active selection"); return false; }
    const target = calcStake(S.odds, ms);
    if (!(target > 0)) { reportMirrorFailure("STAKE", "stake calculation produced no value"); return false; }
    if (String(target) === stakeShown()) { S.stake = target; renderHud(); return true; }
    if (!(await typeStake(target))) { reportMirrorFailure("STAKE", `could not type ₦${target}`); return false; }
    S.stake = target;
    log(`[Mirror] stake → ${target}`);
    renderHud();
    return true;
  }

  function handleFollowerSyncAction(packet) {
    if (!packet || S.syncRole !== "follower") return;
    try {
      const act = packet.action;
      const p = packet.payload || {};
      // Dual transport (Feather relay + hub) must execute exactly once.
      if (syncNonceSeen("_syncSeenNonces", p._syncNonce)) {
        log(`[Sync Follower] duplicate ${act} signal ignored`);
        return;
      }
      log(`[Sync Follower] Executing ${act} from ${packet.origin || "master"}`);

      if (act === "RESET") {
        mirrorGen++;
        S.epoch++;
        cancelFlow(false);
        sendSyncTelemetry({ action: "RESET", status: "RESET_OK" });
        return;
      }

      if (act === "SELECT_OUTCOME" || act === "DESELECT_OUTCOME") {
        const deselect = act === "DESELECT_OUTCOME";
        queueMirror(() => applyMirrorSelection(p, deselect), act);
        return;
      }

      if (act === "STAKE") {
        queueMirror(() => applyMirrorStake(p.stake), "STAKE");
        return;
      }

      if (act === "PLACE") {
        queueMirror(async () => {
          if (typeof p.index === "number") {
            if (!(await applyMirrorSelection(p, false))) return;
          }
          if (S.stage === "idle" && selectionCount() > 0) S.stage = "attack";
          if (parseFloat(p.stake) > 0) {
            if (!(await applyMirrorStake(p.stake))) return;
          }
          if (S.stage !== "attack" && S.stage !== "dangerous") {
            reportMirrorFailure("PLACE", "nothing selected on follower");
            return;
          }
          await stageDangerous();
          if (!confirmModalOpen()) await waitUntil(() => confirmModalOpen(), 1500, 50);
          if (!confirmModalOpen()) {
            reportMirrorFailure("PLACE", "confirm sheet did not open");
          } else {
            sendSyncTelemetry({ action: "PLACE", status: "STAGED", stake: S.stake, balance: S.balance });
          }
        }, "PLACE");
        return;
      }

      if (act === "MIRROR_CONFIRM") {
        queueMirror(async () => {
          if (!confirmModalOpen()) await waitUntil(() => confirmModalOpen(), 2500, 50);
          if (!confirmModalOpen()) {
            reportMirrorFailure("CONFIRM", "confirm sheet not open");
            return;
          }
          await stageGoal();
        }, "CONFIRM");
        return;
      }

      if (act === "CONFIRM_CANCEL") {
        queueMirror(async () => {
          if (!(await dismissConfirmModal())) reportMirrorFailure("CONFIRM_CANCEL", "confirm sheet stayed open");
        }, "CONFIRM_CANCEL");
        return;
      }

      if (act === "ATTACK") {
        S.epoch++;
        const team = p.team || "home";
        stageAttack(team, false, p.masterStake);
        return;
      }

      if (act === "DANGEROUS") {
        S.epoch++;
        stageDangerous();
        return;
      }

      if (act === "CONFIRM") {
        S.epoch++;
        stageGoal();
        return;
      }

      if (act === "API_ORDER") {
        S.epoch++;
        apiFollowerOrder(p);
        return;
      }

      if (act === "STRIKE") {
        S.epoch++;
        const team = p.team || "home";
        if (S.cfg.apiDirect) {
          // The master's API_ORDER payload is authoritative in API mode;
          // striking locally too would double-order.
          log(`[Sync Follower] API mode: waiting for master order payload for ${team.toUpperCase()}`);
          return;
        }
        strikeDangerousAndGoal(team);
        return;
      }

      if (act === "BIND_MARKET") {
        if (p.marketTitle) {
          S.cfg.marketTitle = p.marketTitle;
          S.cfg.marketKey = p.marketKey || "";
          saveCfgHud();
          bindMarket();
        }
        return;
      }
    } catch (err) {
      console.error("[Sync Follower Error] Failed to process sync action:", err.message);
      log(`[Sync Error] ${err.message}`);
    }
  }

  // =====================================================================
  //  API-DIRECT TRANSPORT (instant submit, no DOM clicks / confirm sheet)
  // =====================================================================
  const API_MOD = "c207d6f2db3fa03c7545b7e73d97550f30ef5c3019c4ba5f303fe7b1d2059c22eebde8a8cbd87310e91f84f7ecf697d365dfdb7ad5522b6fb185ea33281cf456ed845320a2e59cbaf507b1741554a478f7c21e06996018a20f00b0baffc65aeeb3b36193f6992b0f240ce84bce3bc07a4187d5ba5c5543884a6b624aab0507cf";
  const API_STAKE_UNIT = 10000;
  const API_SESSION_MS = 45 * 60 * 1000;
  // football.com NG/GH/KE use operId 8/7/1 (sportybet NG uses 2).
  const FC_COUNTRY = (() => {
    try {
      const m = String(location.pathname || "").match(/^\/([a-z]{2})(?:\/|$)/i);
      if (m) return m[1].toLowerCase();
    } catch (_) {}
    return "ng";
  })();
  const API_HDRS = { clientid: "wap", operid: ({ ng: "8", gh: "7", ke: "1" })[FC_COUNTRY] || "8", platform: "wap" };

  window.addEventListener("message", (e) => {
    if (!e || e.source !== window || !e.data || (e.data.source !== "sportly-fc-hook" && e.data.source !== "sportly-sp-hook")) return;
    if ((e.data.type !== "FC_KEY" && e.data.type !== "SP_KEY") || !e.data.key) return;
    const k = String(e.data.key);
    try { sessionStorage.setItem("sportly_fc_key", k); } catch (_) {}
    try { chrome.storage.local.set({ fpcApiKeyB64: k }); } catch (_) {}
    if (k === S._apiKeyB64) return;
    S._apiKeyB64 = k;
    S._apiSess = null;
  });

  try {
    chrome.storage.local.get({ fpcApiKeyB64: "", sbfbApiKeyB64: "" }, (r) => {
      if (r && (r.fpcApiKeyB64 || r.sbfbApiKeyB64) && !S._apiKeyB64) {
        S._apiKeyB64 = String(r.fpcApiKeyB64 || r.sbfbApiKeyB64);
        try { sessionStorage.setItem("sportly_fc_key", S._apiKeyB64); } catch (_) {}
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
  // football.com does not expose CryptoJS on window, so the usual hook cannot
  // see its key. The app itself caches the session key + transId in a
  // "<country>_transId" cookie as URL-encoded JSON: { transId, key, date }.
  // key is itself URL-encoded base64 of the raw 16-byte AES key.
  function readFcTransIdCookie() {
    try {
      const all = String(document.cookie || "");
      const m = all.match(/(?:^|;\s*)([a-z]{2})_transId=([^;]*)/i);
      if (!m) return null;
      const raw = m[2];
      let j = null;
      try { j = JSON.parse(decodeURIComponent(raw)); }
      catch (_) { try { j = JSON.parse(raw); } catch (_) { return null; } }
      if (!j || !j.key || !j.transId) return null;
      let kb64 = String(j.key);
      try { kb64 = decodeURIComponent(kb64); } catch (_) {}
      const key = b64dec(kb64);
      if (key.length !== 16) return null;
      return { key, keyB64: kb64, transId: String(j.transId), date: Number(j.date) || 0 };
    } catch (_) {
      return null;
    }
  }
  function modPow(b, e, m) {
    let r = 1n, x = b % m;
    while (e > 0n) { if (e & 1n) r = (r * x) % m; x = (x * x) % m; e >>= 1n; }
    return r;
  }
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
  let _warmSessPromise = null;
  function warmApiSession() {
    if (_warmSessPromise) return _warmSessPromise;
    const now = Date.now();
    if (S._apiSess && now - S._apiSess.at < 45000) return Promise.resolve(S._apiSess);
    _warmSessPromise = apiSession().catch(() => null).finally(() => {
      _warmSessPromise = null;
    });
    return _warmSessPromise;
  }
  async function apiSession() {
    const now = Date.now();
    if (S._apiSess && now - S._apiSess.at < API_SESSION_MS) return S._apiSess;
    if (_warmSessPromise) {
      const w = await _warmSessPromise;
      if (w) return w;
    }
    if (!S._apiKeyB64) {
      try { S._apiKeyB64 = sessionStorage.getItem("sportly_fc_key") || sessionStorage.getItem("sportly_sp_key") || ""; } catch (_) {}
      if (!S._apiKeyB64) {
        try {
          const r = await new Promise((res) => chrome.storage.local.get({ fpcApiKeyB64: "", sbfbApiKeyB64: "" }, res));
          if (r && (r.fpcApiKeyB64 || r.sbfbApiKeyB64)) S._apiKeyB64 = String(r.fpcApiKeyB64 || r.sbfbApiKeyB64);
        } catch (_) {}
      }
    }

    // Reuse the session the app already minted (same key + transId while its
    // cookie is still valid) — this is exactly what football.com's own client
    // does in createAesCipher().
    const cookieSess = readFcTransIdCookie();
    if (cookieSess) {
      if (!S._apiKeyB64) S._apiKeyB64 = cookieSess.keyB64;
      if (cookieSess.keyB64 === S._apiKeyB64 && cookieSess.date > now) {
        S._apiSess = { key: cookieSess.key, transId: cookieSess.transId, at: now };
        return S._apiSess;
      }
    }

    // football.com mints with a fresh random 16-byte key (CryptoJS
    // WordArray.random(16)), unlike sportybet which is bound to the browser's
    // own key. So generating one here works even on a cold tab.
    if (!S._apiKeyB64) {
      S._apiKeyB64 = b64enc(crypto.getRandomValues(new Uint8Array(16)));
      try { sessionStorage.setItem("sportly_fc_key", S._apiKeyB64); } catch (_) {}
    }

    const key = b64dec(S._apiKeyB64);
    if (key.length !== 16) throw new Error("captured cipher key is not 16 bytes");
    const res = await fetch("/api/ng/base/cipher", {
      method: "POST", credentials: "include",
      headers: { ...API_HDRS, "content-type": "text/plain" },
      body: rsaWrap("password=" + encodeURIComponent(S._apiKeyB64))
    });
    const j = await res.json().catch(() => null);
    if (!j || j.bizCode !== 10000 || !j.data || !j.data.transId) {
      throw new Error("cipher failed: " + ((j && j.message) || res.status));
    }
    S._apiSess = { key, transId: j.data.transId, at: now };
    return S._apiSess;
  }
  async function apiEncrypt(key, plain) {
    const iv = crypto.getRandomValues(new Uint8Array(16));
    const ck = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["encrypt"]);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, ck, new TextEncoder().encode(plain)));
    const out = new Uint8Array(16 + ct.length);
    out.set(iv); out.set(ct, 16);
    return b64enc(out);
  }
  async function apiDecrypt(key, text) {
    const buf = b64dec(text);
    const ck = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name: "AES-CBC", iv: buf.slice(0, 16) }, ck, buf.slice(16));
    return new TextDecoder().decode(pt);
  }

  function orderTicket(team, pick, stake) {
    const picks = Array.isArray(pick) ? pick : [pick];
    if (picks.length < 1 || picks.length > 2 || new Set(picks.map(p => p.eventId)).size !== picks.length) {
      throw new Error("Ticket requires selections from distinct games");
    }
    const ts = Date.now();
    const value = Math.round(stake * API_STAKE_UNIT);
    const selectionId = p => `uof:${p.product}/${p.sport}/${p.marketId}/${p.outcomeId}${p.specifier ? "?" + p.specifier : ""}`;
    const multiple = picks.length > 1;
    const bet = { selectedSystems: [picks.length], stake: { value } };
    if (!multiple) bet.selectionRefs = [{ selectionIndex: 0 }];
    const subBizType = (picks.some(p => Number(p.product) === 1) ? 2 : 0)
      + (picks.some(p => Number(p.product) === 3) ? 1 : 0);
    return {
      bizType: 1,
      ticket: {
        selections: picks.map(p => ({
          eventId: p.eventId, id: selectionId(p), odds: isNaN(Number(p.odds)) ? String(p.odds) : Number(p.odds).toFixed(2),
          lfbBoost: false, probability: String(p.probability || "0"),
          banker: false, isRelatedBet: false, betPosition: 5, searchBar: false
        })),
        bets: [bet]
      },
      isBonusFactor: false,
      orderType: multiple ? 2 : 1,
      subBizType,
      ticketTracking: { selections: picks.map(p => ({ eventId: p.eventId, id: selectionId(p), lastUpdateTime: ts })) },
      actualPayAmount: value,
      paymentType: 0,
      loadingShareCode: "",
      codeSource: 0,
      multiMakerAction: 0,
      codeProvider: 0,
      userClickBetTimeMillis: ts
    };
  }

  function pageEventId() {
    const p = location.pathname;
    const m = p.match(/sr:match:\d+/i) || p.match(/\/(\d{6,})(?:\/|$)/);
    return m ? String(m[0]).replace(/^\/+|\/+$/g, "") : "";
  }

  async function apiEvent(eventId, includePrematch = false) {
    if (!eventId) return null;
    for (const productId of includePrematch ? [1, 3, 2] : [1]) {
      try {
        const res = await fetch(`/api/ng/factsCenter/event?productId=${productId}&eventId=${encodeURIComponent(eventId)}&_t=${Date.now()}`, {
          credentials: "include",
          headers: API_HDRS
        });
        const j = await res.json().catch(() => null);
        if (j && j.bizCode === 10000 && j.data && j.data.eventId && Array.isArray(j.data.markets) && j.data.markets.length) {
          if (j.data.sport && j.data.sport.id) S._apiSport = j.data.sport.id;
          S._apiEvId = eventId;
          return { ...j.data, _sportlyProductId: productId };
        }
      } catch (_) {}
    }

    // A pre-match event is absent from the live index, so when this is an
    // aux pick also probe the pre-match index. The per-event factsCenter call
    // above is the primary path; this is the fallback for events it misses.
    const once = (sid, kind = "Live") => fetch(`/api/ng/factsCenter/wapConfigurableIndex${kind}Events?sportId=${encodeURIComponent(sid)}`, { credentials: "include", headers: API_HDRS })
      .then((r) => r.json())
      .then((j) => ({ sid, ev: ((j && j.data) || []).find((e) => e.eventId === eventId) || null }))
      .catch(() => ({ sid, ev: null }));
    const kinds = includePrematch ? ["Live", "Prematch"] : ["Live"];
    if (S._apiSport && S._apiEvId === eventId) {
      for (const kind of kinds) {
        const hit = await once(S._apiSport, kind);
        if (hit.ev) return hit.ev;
      }
    }
    const list = await fetch("/api/ng/factsCenter/sportList", { credentials: "include", headers: API_HDRS }).then((r) => r.json()).catch(() => null);
    const ids = ((list && list.data) || []).map((s) => s.id).filter(Boolean);
    if (!ids.length) return null;
    const probes = ids.flatMap((sid) => kinds.map((kind) => async () => {
      const hit = await once(sid, kind);
      if (!hit.ev) throw new Error("event absent");
      return hit;
    }));
    const found = await Promise.any(probes.map((probe) => probe())).catch(() => null);
    if (!found) return null;
    S._apiSport = found.sid;
    S._apiEvId = eventId;
    return found.ev;
  }

  async function apiSelection(team) {
    if (!freshBound()) {
      bindMarket(true);
    }

    const single = S.cfg.pickMode === "single" || isSameOption();
    const pickDesc = single ? (S.cfg.homePick || S.cfg.awayPick) : (team === "away" ? S.cfg.awayPick : S.cfg.homePick);
    const bound = S.bound || {};
    const btn = (single ? (bound.homeBtn || bound.awayBtn) : (team === "away" ? bound.awayBtn : bound.homeBtn)) || bound.homeBtn || bound.awayBtn || null;

    const eventId = pageEventId();
    if (!eventId) { log("API: cannot resolve event ID from page URL"); return null; }

    const targetTitle = String(S.cfg.marketTitle || (pickDesc && pickDesc.marketTitle) || ((S.bound && S.bound.marketEl) && labelOf((S.bound && S.bound.marketEl))) || "").trim();
    if (!targetTitle) {
      log("API: no market selected");
      return null;
    }

    if ((S.bound && S.bound.marketEl)) {
      const curCardTitle = labelOf((S.bound && S.bound.marketEl));
      if (curCardTitle && !titleMatches(curCardTitle, targetTitle)) {
        log(`API: market changed ("${targetTitle}" -> "${curCardTitle}") — skipped`);
        S.bound = null;
        renderHud();
        return null;
      }
    }

    const op = ((btn && btn.getAttribute && btn.getAttribute("data-op")) || (pickDesc && pickDesc.dataOp) || "").toLowerCase().trim();

    const ev = await apiEvent(eventId);
    if (!ev || !ev.markets) { log(`API: event ${eventId} not in live list — not placing`); return null; }

    const targetGoalNum = extractGoalNumber(targetTitle);
    const targetLineNum = extractLineNumber(targetTitle);

    let candidates = (ev.markets || []).filter((x) => {
      if (!titleMatches(x.desc, targetTitle)) return false;
      if (targetGoalNum !== null) {
        const g = extractGoalNumber(x.desc);
        const specM = (String(x.specifier || "").match(/goalnr=(\d+)/i) || [])[1];
        const specG = specM ? parseInt(specM, 10) : null;
        if (g !== null && g !== targetGoalNum) return false;
        if (specG !== null && specG !== targetGoalNum) return false;
      }
      if (targetLineNum !== null) {
        const l = extractLineNumber(x.desc);
        const specL = (String(x.specifier || "").match(/total=(\d+(?:\.\d+)?)/i) || [])[1];
        if (l !== null && l !== targetLineNum) return false;
        if (specL !== null && specL !== targetLineNum) return false;
      }
      return true;
    });

    if (!candidates.length) {
      log(`API: "${targetTitle}" closed/unavailable — skipped`);
      return null;
    }

    let m = null;
    if (candidates.length === 1) {
      m = candidates[0];
    } else {
      if (targetGoalNum !== null) {
        m = candidates.find((x) => String(x.specifier || "").toLowerCase().includes(`goalnr=${targetGoalNum}`));
      }
      if (!m && targetLineNum !== null) {
        m = candidates.find((x) => String(x.specifier || "").toLowerCase().includes(`total=${targetLineNum}`) || String(x.specifier || "").toLowerCase().includes(targetLineNum));
      }
      if (!m) {
        m = candidates.find((x) => String(x.desc || "").toLowerCase().trim() === targetTitle.toLowerCase().trim());
      }
      if (!m) {
        m = candidates[0];
      }
    }

    if (!m || !titleMatches(m.desc, targetTitle)) {
      log(`API: market mismatch ("${(m && m.desc) || "none"}" !== "${targetTitle}") — skipped`);
      return null;
    }

    const outcomes = m.outcomes || [];
    let o = null;

    const strippedOp = op.replace(/^over\/under[-_]?/i, "");
    const isUnder = /(?:^|[-_])under(?:[-_\d]|$)/i.test(strippedOp) || /under/i.test((btn && btn.textContent) || (pickDesc && pickDesc.label) || "");
    const isOver = /(?:^|[-_])over(?:[-_\d]|$)/i.test(strippedOp) || /over/i.test((btn && btn.textContent) || (pickDesc && pickDesc.label) || "");

    if (isUnder) {
      o = outcomes.find((x) => /^under/i.test(String(x.desc || "").trim()));
    } else if (isOver) {
      o = outcomes.find((x) => /^over/i.test(String(x.desc || "").trim()));
    } else if (single) {
      const lbl = ((btn && btn.textContent) || (pickDesc && pickDesc.label) || "").trim().toLowerCase();
      if (lbl) {
        o = outcomes.find((x) => String(x.desc || "").trim().toLowerCase() === lbl);
        if (!o) o = outcomes.find((x) => String(x.desc || "").trim().toLowerCase().startsWith(lbl) || lbl.startsWith(String(x.desc || "").trim().toLowerCase()));
      }
      if (!o && pickDesc && typeof pickDesc.index === "number" && outcomes[pickDesc.index]) {
        o = outcomes[pickDesc.index];
      }
    }

    if (!o) {
      const want = team === "away" ? /^away$/i : /^home$/i;
      o = outcomes.find((x) => want.test(String(x.desc || "").trim()));
    }

    if (!o && btn) {
      const bOdds = btnOdds(btn);
      if (bOdds > 1) {
        o = outcomes.find((x) => Math.abs(parseFloat(x.odds) - bOdds) < 0.02);
      }
    }

    if (!o && single && outcomes.length > 0) {
      o = outcomes[0];
    }

    if (!o) {
      log(`API: market "${m.desc}" outcome for ${team.toUpperCase()} not offered — not placing`);
      return null;
    }

    return {
      eventId,
      marketId: String(m.id),
      outcomeId: String(o.id),
      product: m.product || 1,
      sport: (ev.sport && ev.sport.id) || "sr:sport:1",
      specifier: m.specifier || "",
      odds: o.odds,
      probability: o.probability,
      market: m.desc || "",
      outcome: o.desc || ""
    };
  }

  async function apiAuxSelection(desc) {
    if (!desc || !desc.eventId || !desc.marketTitle || !desc.label) return null;
    const ev = await apiEvent(desc.eventId, true);
    if (!ev || !Array.isArray(ev.markets)) return null;

    const keyId = desc.marketId || (String(desc.marketKey || "").match(/(?:market-)?(\d+)/) || [])[1];
    const descSpec = String(desc.specifier || "").trim();
    const op = String(desc.dataOp || "").toLowerCase();
    const goalNumber = (text) => {
      if (!text) return null;
      const str = String(text).toLowerCase();
      const m = str.match(/(\d+)(?:st|nd|rd|th)\s*goal/i)
        || str.match(/goal\s*(?:nr\.?|no\.?|#)?\s*(\d+)/i)
        || str.match(/(?:^|\D)(\d+)\s*goal/i);
      return m ? parseInt(m[1], 10) : null;
    };
    const lineNumber = (text) => {
      if (!text) return null;
      const m = String(text).match(/(?:over|under|total|handicap|spread)?\s*(\d+\.\d+)/i);
      return m ? m[1] : null;
    };
    const targetGoal = goalNumber(desc.marketTitle)
      ?? (op.match(/(\d+)(?:st|nd|rd|th)[-_ ]*goal/) || [])[1]
      ?? null;
    const targetLine = lineNumber(desc.marketTitle)
      ?? (op.match(/(?:over|under)[-_ ]?(\d+(?:\.\d+)?)/) || [])[1]
      ?? null;
    const targetHandicap = (op.match(/handicap[-_ ]([0-9]+:[0-9]+)/) || [])[1] || null;
    const opSide = ((op.match(/(?:^|[-_])(home|away|draw|none|over|under)(?:$|[-_])/) || [])[1] || "");
    const wantedSide = opSide === "none" ? "draw" : opSide;

    const markets = ev.markets.filter((m) => titleMatches(m.desc, desc.marketTitle)
      && (!descSpec || String(m.specifier || "").trim() === descSpec));
    let pool = keyId ? markets.filter((m) => String(m.id) === String(keyId)) : markets;
    if (!pool.length) pool = markets;

    // A title like "Over/Under" or "Handicap" names many lines. Resolve the
    // exact line from the picked outcome's data-op before falling back to odds,
    // because odds move between picking and sending.
    const specOf = (m) => String(m.specifier || "").toLowerCase();
    if (pool.length > 1 && targetGoal != null) {
      const exactGoal = pool.filter((m) => {
        const specGoal = (specOf(m).match(/goalnr=(\d+)/) || [])[1];
        return specGoal != null && Number(specGoal) === Number(targetGoal);
      });
      if (exactGoal.length) pool = exactGoal;
    }
    if (pool.length > 1 && targetLine != null) {
      const exactLine = pool.filter((m) => {
        const specLine = (specOf(m).match(/total=(\d+(?:\.\d+)?)/) || [])[1];
        return specLine != null && Math.abs(Number(specLine) - Number(targetLine)) < 0.0001;
      });
      if (exactLine.length) pool = exactLine;
    }
    if (pool.length > 1 && targetHandicap) {
      const exactHandicap = pool.filter((m) => specOf(m).includes(targetHandicap.toLowerCase())
        || (m.outcomes || []).some((o) => String(o.desc || "").includes(targetHandicap)));
      if (exactHandicap.length) pool = exactHandicap;
    }

    const matchingOdds = pool.filter((m) => (m.outcomes || []).some((o) => Number(desc.odds) > 1 && Math.abs(Number(o.odds) - Number(desc.odds)) < 0.02));
    let market = pool.length === 1 ? pool[0] : matchingOdds.length === 1 ? matchingOdds[0] : null;
    if (!market && pool.length > 1) {
      const l = String(desc.label || "").trim().toLowerCase();
      const byLabel = pool.filter((m) => (m.outcomes || []).some((o) => {
        const od = String(o.desc || "").trim().toLowerCase();
        return !!od && (od === l || l.startsWith(od) || od.startsWith(l));
      }));
      if (byLabel.length === 1) market = byLabel[0];
    }
    if (!market) return null;

    const label = String(desc.label).trim().toLowerCase();
    const outcomes = market.outcomes || [];
    const exact = outcomes.find((o) => {
      const od = String(o.desc || "").trim().toLowerCase();
      return od === label || (!!label && od.startsWith(label));
    });
    const prefix = outcomes.filter((o) => label.startsWith(String(o.desc || "").trim().toLowerCase()) && String(o.desc || "").trim());
    const sideMatches = wantedSide ? outcomes.filter((o) => String(o.desc || "").trim().toLowerCase().startsWith(wantedSide)) : [];
    const bySide = sideMatches.length === 1 ? sideMatches[0] : null;
    const byOdds = outcomes.filter((o) => Number(desc.odds) > 1 && Math.abs(Number(o.odds) - Number(desc.odds)) < 0.02);
    const byIndex = Number.isInteger(desc.index) && desc.index >= 0 ? outcomes[desc.index] : null;
    const outcome = desc.outcomeId
      ? outcomes.find((o) => String(o.id) === String(desc.outcomeId))
      : exact || bySide || (prefix.length === 1 ? prefix[0] : null)
        || (byOdds.length === 1 ? byOdds[0] : null)
        || (byIndex && byOdds.includes(byIndex) ? byIndex : null);
    if (!outcome || !(Number(outcome.odds) > 1)) return null;
    return {
      eventId: desc.eventId, marketId: String(market.id), outcomeId: String(outcome.id),
      product: market.product || ev.product || ev.productId || ev._sportlyProductId || 1, sport: (ev.sport && ev.sport.id) || "sr:sport:1",
      specifier: market.specifier || "", odds: outcome.odds, probability: outcome.probability,
      market: market.desc, outcome: outcome.desc
    };
  }

  function savedAuxPick() {
    if (S.auxReady) return Promise.resolve(S.auxPick || null);
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.get({ fpcAuxPick: null, fpcAuxUpdatedAt: 0 }, r => {
          if (chrome.runtime && chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          const storedTs = Number(r && r.fpcAuxUpdatedAt) || 0;
          if (!S._auxSyncedFromRelay || storedTs > (S._auxUpdatedAt || 0)) {
            S.auxPick = r && r.fpcAuxPick || null;
            S._auxUpdatedAt = storedTs;
          }
          S.auxReady = true;
          resolve(S.auxPick);
        });
      } catch (e) { reject(e); }
    });
  }

  const orderNow = () => typeof performance !== "undefined" ? performance.now() : Date.now();
  function reportApiSpeed(status, responseMs) {
    if (S.syncRole !== "follower") return;
    sendSyncTelemetry({ action: "API_ORDER", status, latencyMs: responseMs, balance: S.balance,
      error: status === "SLOW" ? "Account may be slow — test this account" : "" });
  }
  function observeOrderLatency(responseMs) {
    if (!Number.isFinite(responseMs) || responseMs < 0) return false;
    const recent = S._orderLatencies = S._orderLatencies.concat(responseMs).slice(-3);
    if (S.slowAccountWarning && recent.length === 3 && recent.every(ms => ms < 2000)) {
      S.slowAccountWarning = null;
      log("Order response speed looks normal again");
      toast("Order response speed looks normal again", "success");
      reportApiSpeed("NORMAL", responseMs);
      renderHud();
    }
    if (responseMs < 6000 && !(recent.length >= 2 && recent.slice(-2).every(ms => ms >= 3000))) return false;
    const now = Date.now();
    if (now - S._slowAccountAlertAt < 5 * 60 * 1000) return false;
    S._slowAccountAlertAt = now;
    S.slowAccountWarning = { responseMs, at: now };
    const message = `This account may be slow: order response took ${(responseMs / 1000).toFixed(1)}s. Test this account.`;
    log(message);
    toast(message, "warning");
    reportApiSpeed("SLOW", responseMs);
    renderHud();
    return true;
  }

  function apiPickValid(pick) {
    if (Array.isArray(pick)) return pick.length === 2 && pick.every(apiPickValid) && pick[0].eventId !== pick[1].eventId;
    if (!pick || typeof pick !== "object") return false;
    if (!pick.eventId || !pick.marketId || !pick.outcomeId) return false;
    const odds = parseFloat(pick.odds);
    return Number.isFinite(odds) && odds > 1;
  }

  function reportApiFollower(status, extra) {
    sendSyncTelemetry({ action: "API_ORDER", status, balance: S.balance, ...(extra || {}) });
  }

  // Master -> followers: the full selection travels in the payload, so a
  // follower panel does not need the game page open. Feather host relay
  // first (no sync hub exists inside Feather), hub too when connected;
  // followers dedupe on orderNonce/_syncNonce.
  function broadcastApiOrder(team, pick, stake) {
    if (S.syncRole !== "master") return false;
    const orderNonce = makeSyncNonce();
    const payload = {
      team,
      pick: Array.isArray(pick) ? pick.map(p => ({ ...p })) : { ...pick },
      masterStake: stake,
      orderNonce,
      _syncNonce: orderNonce
    };
    const sentNative = sendNativeSync("API_ORDER", payload, "master");
    let sentHub = false;
    try {
      sentHub = !!(S.syncClient && S.syncClient.isConnected() && S.syncClient.broadcastAction("API_ORDER", payload));
    } catch (_) {}
    if (sentNative || sentHub) {
      log(`API: signal sent to follower panels (${[sentNative && "Feather relay", sentHub && "sync hub"].filter(Boolean).join(" + ")})`);
    } else {
      log("API: WARNING master signal NOT sent to followers - no Feather relay and sync hub not connected", "warn");
      toast("Master signal not sent to followers", "warning");
    }
    return sentNative || sentHub;
  }

  async function apiTransmitOrder(team, pick, stake, sess) {
    if (!sess || !sess.key || !sess.transId) {
      return { ok: false, reason: "session key/transId unavailable" };
    }
    if (Array.isArray(pick)) {
      const combinedOdds = pick.reduce((product, leg) => product * Number(leg.odds), 1);
      if (!(Number.isFinite(combinedOdds) && combinedOdds > 1) ||
          !(Number.isFinite(S.cfg.targetProfit) && S.cfg.targetProfit > 0) ||
          stake * (combinedOdds - 1) > S.cfg.targetProfit) {
        return { ok: false, reason: "multiple profit exceeds cap" };
      }
    }
    const body = await apiEncrypt(sess.key, JSON.stringify(orderTicket(team, pick, stake)));
    // A transaction session is consumed once, including ambiguous failures.
    if (S._apiSess === sess) S._apiSess = null;
    const requestStarted = orderNow();
    const request = fetch("/api/ng/orders/order", {
      method: "POST", credentials: "include",
      headers: { ...API_HDRS, "content-type": "application/json;charset=UTF-8", transid: sess.transId },
      body
    });
    toast(`${Array.isArray(pick) ? "2-game" : "1-game"} order sent — awaiting result`, "info");
    const res = await request;
    setTimeout(() => warmApiSession(), 50);
    const text = await res.text();
    let out = null;
    try { out = JSON.parse(await apiDecrypt(sess.key, text)); } catch (_) { try { out = JSON.parse(text); } catch (_) {} }
    const responseMs = Math.round(orderNow() - requestStarted);
    if (out && out.bizCode === 10000) return { ok: true, data: out.data || {}, status: res.status, bizCode: out.bizCode, responseMs };
    return {
      ok: false,
      reason: String((out && (out.message || out.innerMsg)) || text.slice(0, 120) || "empty response"),
      innerMsg: String((out && out.innerMsg) || ""),
      status: res.status,
      responseMs,
      bizCode: out && out.bizCode != null ? out.bizCode : null
    };
  }

  function reportOrderPlaced(team, pick, stake, data, elapsedMs) {
    const picks = Array.isArray(pick) ? pick : [pick];
    const amount = Number(data.totalStake || stake).toFixed(2);
    const odds = Number(data.odds || picks.reduce((n, p) => n * Number(p.odds), 1)).toFixed(2);
    const duration = elapsedMs == null ? "" : " · " + (elapsedMs / 1000).toFixed(2) + "s";
    const reference = data.orderId ? " · ID " + data.orderId : "";
    const message = "Placed: " + team.toUpperCase() + " · " + picks.map(p => p.market + " / " + p.outcome).join(" + ") + " · NGN" + amount + " @ " + odds + duration + reference;
    log(message);
    flashAlert(message, "green");
    toast(`${picks.length}-game order placed · NGN${amount}`, "success");
  }

  async function apiOrder(team, options) {
    const rebet = !!(options && options.rebet);
    if (S._rebetRunning && !rebet) { log("API: rebet in progress — signal ignored"); return false; }
    if (!S.cfg.apiDirect) return false;
    if (S._apiBusy) { log("API: order already in flight — ignored"); return false; }
    const now = Date.now();
    // A rebet launches as soon as the accepted order returns; never block it
    // behind the user-strike debounce.
    if (!rebet && now - (S._apiLastAt || 0) < 600) { log("API: strike debounced (<600ms)"); return false; }
    S._apiBusy = true; S._apiLastAt = now;
    const started = orderNow();
    let placedForRebet = false;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const [pick, auxResult, sessRes] = await Promise.all([
          apiSelection(team),
          savedAuxPick().then(async desc => ({
            desc, aux: desc ? await apiAuxSelection(desc).catch(() => null) : null
          }), error => ({ error })),
          apiSession().then(sess => ({ sess }), err => ({ err }))
        ]);
        if (!pick) { log(`API: no resolvable selection for ${team.toUpperCase()} — see log`); toast("Order not sent — active market unavailable", "warning"); return false; }
        const { desc: auxDesc, aux, error: auxError } = auxResult;
        let picks = pick;
        const auxProblem = auxError || (auxDesc && (!aux || aux.eventId === pick.eventId));
        if (auxProblem) {
          if (!S.cfg.auxFallbackSingle) {
            log("API: Aux unavailable — order not sent");
            toast("Aux unavailable — order not sent", "warning");
            return false;
          }
          log("API: Aux unavailable — active game only (fallback enabled)");
          toast("Aux unavailable — active game only", "warning");
        } else if (auxDesc) picks = [pick, aux];
        const combinedOdds = Array.isArray(picks)
          ? picks.reduce((product, leg) => product * Number(leg.odds), 1)
          : Number(pick.odds);
        if (!S.balanceKnown && typeof readBalance === "function") {
          const domBal = readBalance();
          if (domBal > 0) { S.balance = domBal; S.balanceKnown = true; }
        }
        let stake = rebet ? rebetStake(combinedOdds, S.balanceKnown ? S.balance : Infinity) : calcStake(combinedOdds);
        if (Array.isArray(picks)) {
          const cap = Number(S.cfg.targetProfit);
          stake = Number.isFinite(cap) && cap > 0 && Number.isFinite(combinedOdds) && combinedOdds > 1
            ? Math.min(stake || 0, Math.floor(cap / (combinedOdds - 1))) : 0;
          if (stake < (S.cfg.minStake > 0 ? S.cfg.minStake : 1) ||
              stake * (combinedOdds - 1) > cap) stake = 0;
        }
        if (!stake) { log("API: stake unavailable"); toast("Order not sent — stake unavailable", "warning"); return false; }
        if (pageEventId() !== pick.eventId) { log("API: active game changed — not sending"); toast("Order not sent — active game changed", "warning"); return false; }
        // Signal followers as soon as the selection and stake are resolved.
        // The master's own balance/session checks below must not block the
        // followers, who check their own balance and session.
        if (attempt === 0) broadcastApiOrder(team, picks, stake);
        if (S.balanceKnown && S.balance > 0 && S.balance < stake) {
          log(`API: balance ₦${S.balance.toFixed(2)} < stake ₦${stake} — not sending`);
          toast("Order not sent — balance below stake", "warning");
          return false;
        }
        const sess = sessRes && sessRes.sess;
        if (!sess || !sess.key || !sess.transId) {
          log("API: session unavailable — not placing" + (sessRes && sessRes.err ? ": " + sessRes.err.message : ""));
          toast("Order not sent — session unavailable", "error");
          return false;
        }

        log(`Sending: ${team.toUpperCase()} · ${Array.isArray(picks) ? "2 games" : pick.market} · NGN${Number(stake).toFixed(2)} @ ${combinedOdds.toFixed(2)}${attempt ? " · retry" : ""}`);
        toast(`Sending ${Array.isArray(picks) ? "2-game" : "1-game"} ${team.toUpperCase()} order · NGN${Number(stake).toFixed(2)}`, "info");
        const r = await apiTransmitOrder(team, picks, stake, sess);
        observeOrderLatency(r.responseMs);
        if (r.ok) {
          const d = r.data || {};
          S.stage = "idle"; S.team = null; S._placed = true;
          if (S.balanceKnown) S.balance = Math.max(0, S.balance - stake);
          reportOrderPlaced(team, picks, stake, d, orderNow() - started);
          S.prevStake = stake;
          placedForRebet = true;
          return true;
        }
        const msg = String(r.reason || "");
        const requestUnreadable = /unable to read request/i.test(msg);
        const transientFailure = /something went wrong|try again later/i.test(msg);
        const oddsRejected = /odds/i.test(msg);
        // A rejected response is definitive (not an ambiguous network loss),
        // so retrying cannot duplicate an accepted order. Refresh both the
        // live selection/odds and the one-use cipher transaction. A price
        // rejection gets a second re-quote.
        if (attempt < 2 && (oddsRejected || (attempt === 0 && (requestUnreadable || transientFailure)))) {
          S._apiSess = null;
          const why = oddsRejected ? "price moved (" + msg + ")"
            : requestUnreadable ? "server could not decode the encrypted request"
            : msg;
          log(`API: ${why} — refreshing live odds/session and retrying (attempt ${attempt + 2}/3)`, "warn");
          continue;
        }
        const meta = [
          r.status != null ? "HTTP " + r.status : "",
          r.bizCode != null ? "code " + r.bizCode : "",
          r.innerMsg && r.innerMsg !== msg ? r.innerMsg : "",
          "sent @" + combinedOdds.toFixed(2)
        ].filter(Boolean).join(" · ");
        log("API ORDER REJECTED: " + msg + (meta ? " (" + meta + ")" : ""), "error");
        flashAlert("Order rejected — see log", "amber");
        toast("Order rejected — see Sportly log", "error");
        return false;
      }
      return false;
    } catch (e) {
      log("API error: " + e.message);
      toast("Order failed — see Sportly log", "error");
      return false;
    } finally {
      S.lastApiTiming = { totalMs: Math.round(orderNow() - started) };
      S._apiBusy = false;
      renderHud();
      setTimeout(() => warmApiSession(), 100);
      if (placedForRebet && !rebet && S.cfg.rebetEnabled) {
        const eventId = pageEventId();
        queueMicrotask(() => apiRebetCycle(team, eventId));
      }
    }
  }

  async function apiRebetCycle(team, eventId) {
    if (S._rebetRunning || !S.cfg.rebetEnabled || !S.cfg.apiDirect) return;
    S._rebetRunning = true;
    S.rebetCount = 0;
    const max = Math.max(0, Math.floor(Number(S.cfg.maxRebets ?? 10)));
    try {
      while (S.rebetCount < max && S.cfg.rebetEnabled && S.cfg.apiDirect) {
        if (pageEventId() !== eventId) { log("rebet: match changed — stopped"); break; }
        if (!S.balanceKnown && typeof readBalance === "function") {
          const domBal = readBalance();
          if (domBal > 0) { S.balance = domBal; S.balanceKnown = true; }
        }
        const floor = Number(S.cfg.floorBalance) || 0;
        if (floor > 0 && !S.balanceKnown) {
          log("rebet: balance unreadable for floor check — stopped"); break;
        }
        if (S.balanceKnown && !(S.balance > floor)) {
          log("rebet: balance below floor — stopped"); break;
        }
        // apiOrder awaits the accepted/rejected response before sending the next rebet.
        const ok = await apiOrder(team, { rebet: true });
        if (!ok) { log("rebet: order unavailable or rejected — stopped"); break; }
        S.rebetCount++;
      }
      if (S.rebetCount) log("Rebet complete: " + S.rebetCount + " API order(s)");
    } finally {
      S._rebetRunning = false;
      renderHud();
    }
  }

  async function refreshApiPick(pick) {
    if (Array.isArray(pick)) {
      const refreshed = await Promise.all(pick.map(refreshApiPick));
      return refreshed.every(Boolean) && refreshed[0].eventId !== refreshed[1].eventId ? refreshed : null;
    }
    const ev = await apiEvent(pick.eventId, Number(pick.product) === 3);
    if (!ev || !ev.markets) return null;
    const wantSpec = String(pick.specifier || "").toLowerCase().trim();
    const m = (ev.markets || []).find((x) => String(x.id) === String(pick.marketId) && String(x.specifier || "").toLowerCase().trim() === wantSpec);
    if (!m) return null;
    const o = (m.outcomes || []).find((x) => String(x.id) === String(pick.outcomeId));
    if (!o) return null;
    const odds = parseFloat(o.odds);
    if (!(odds > 1)) return null;
    return {
      ...pick,
      odds: o.odds,
      probability: o.probability,
      market: m.desc || pick.market,
      outcome: o.desc || pick.outcome,
      product: m.product || pick.product,
      sport: (ev.sport && ev.sport.id) || pick.sport
    };
  }

  // Follower side of the master's API_ORDER. The payload carries the full
  // selection, so this deliberately does NOT check the page event: the
  // follower panel only needs a football.com page, logged in.
  async function apiFollowerOrder(payload) {
    const p = payload || {};
    const team = p.team === "away" ? "away" : p.team === "home" ? "home" : "";
    if (!team) {
      log("API: mirrored order has no valid team - ignored");
      reportApiFollower("FAILED", { placed: false, error: "invalid team" });
      return false;
    }
    const pick = p.pick;
    if (!apiPickValid(pick)) {
      log("API: mirrored order has no valid selection - ignored");
      reportApiFollower("FAILED", { placed: false, error: "invalid selection" });
      return false;
    }
    const odds = Array.isArray(pick) ? pick.reduce((n, item) => n * Number(item.odds), 1) : parseFloat(pick.odds);
    const masterStake = parseFloat(p.masterStake);
    if (!(masterStake > 0)) {
      log("API: mirrored order has no valid master stake - ignored");
      reportApiFollower("FAILED", { placed: false, error: "invalid master stake" });
      return false;
    }
    let stake = calcStake(odds, masterStake);
    if (Array.isArray(pick)) {
      stake = Math.min(stake || 0, Math.floor(S.cfg.targetProfit / (odds - 1)));
      if (stake < (S.cfg.minStake > 0 ? S.cfg.minStake : 1)) stake = 0;
    }
    if (!(stake > 0)) {
      log("API: stake calculation produced no value for mirrored order - not sending");
      reportApiFollower("FAILED", { placed: false, error: "stake calculation produced no value" });
      return false;
    }

    if (p.orderNonce) {
      S._apiSeenNonces = S._apiSeenNonces || [];
      if (S._apiSeenNonces.indexOf(p.orderNonce) >= 0) {
        log("API: duplicate mirrored order ignored");
        return false;
      }
      S._apiSeenNonces.push(p.orderNonce);
      if (S._apiSeenNonces.length > 20) S._apiSeenNonces.shift();
    }

    if (S._apiBusy) {
      log("API: order already in flight - mirrored order ignored");
      reportApiFollower("FAILED", { placed: false, error: "order already in flight" });
      return false;
    }
    if (S.balanceKnown && S.balance > 0 && S.balance < stake) {
      const reason = "balance NGN" + S.balance.toFixed(2) + " < stake NGN" + stake;
      log("API: " + reason + " - not sending");
      reportApiFollower("FAILED", { placed: false, stake, odds, error: reason });
      return false;
    }

    S._apiBusy = true;
    try {
      const sess = await apiSession();
      log("API: mirroring " + team.toUpperCase() + " " + (Array.isArray(pick) ? "2 games" : `"${pick.market}"`) + " @ " + odds.toFixed(2) + " stake NGN" + stake);
      toast(`Sending ${Array.isArray(pick) ? "2-game" : "1-game"} mirrored order · NGN${Number(stake).toFixed(2)}`, "info");
      let current = pick;
      let r = await apiTransmitOrder(team, current, stake, sess);
      observeOrderLatency(r.responseMs);
      if (!r.ok && /odds/i.test(String(r.reason || ""))) {
        const fresh = await refreshApiPick(current);
        if (fresh) {
          log("API: " + r.reason + " - re-quoting mirrored selection");
          const sess2 = await apiSession();
          current = fresh;
          r = await apiTransmitOrder(team, current, stake, sess2);
          observeOrderLatency(r.responseMs);
        }
      }
      if (r.ok) {
        const d = r.data || {};
        S.stage = "idle"; S.team = null; S._placed = true;
        if (S.balanceKnown) S.balance = Math.max(0, S.balance - stake);
        reportOrderPlaced(team, current, stake, d);
        reportApiFollower("PLACED", { placed: true, stake, odds: Array.isArray(current) ? current.reduce((n, item) => n * Number(item.odds), 1) : current.odds, orderId: d.orderId || null });
        return true;
      }
      log("API ORDER REJECTED: " + (r.reason || "unknown"), "error");
      flashAlert("Order rejected — see log", "amber");
      toast("Mirrored order rejected — see Sportly log", "error");
      reportApiFollower("FAILED", { placed: false, stake, odds, error: r.reason || "rejected" });
      return false;
    } catch (e) {
      log("API error: " + e.message);
      toast("Mirrored order failed — see Sportly log", "error");
      reportApiFollower("FAILED", { placed: false, stake, odds, error: e.message });
      return false;
    } finally {
      S._apiBusy = false;
      renderHud();
      setTimeout(() => warmApiSession(), 100);
    }
  }

  // ---------- Keyboard hotkeys ----------
  function onKey(e) {
    try { ensureAudioUnlocked(); } catch (_) {}
    const tag = (e.target && e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || (e.target && e.target.isContentEditable)) return;
    const k = e.key;
    // Ctrl+Shift+F toggles HUD visibility
    if (e.ctrlKey && e.shiftKey && k.toLowerCase() === "f") {
      e.preventDefault();
      const isAuthed = window.SportlyAuth && window.SportlyAuth.isLoggedIn();
      if (!isAuthed) {
        ensureAuthModal();
        if (authModalEl) {
          if (authModalEl.style.display === "none") {
            authModalEl.style.display = "block";
            if (authPillEl) authPillEl.style.display = "none";
          } else {
            authModalEl.style.display = "none";
            if (authPillEl) authPillEl.style.display = "flex";
          }
        }
        return;
      }
      const h = ensureHud();
      const show = h.style.display === "none";
      h.style.display = show ? "" : "none";
      S._hudClosedByUser = !show;
      if (show) clampHudToViewport(h);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // The header's +/– button and these keyboard keys control the same HUD
    // state. Do not take the keys while a form field owns focus.
    if ((k === "+" || k === "=" || k === "NumpadAdd" ||
         k === "-" || k === "_" || k === "NumpadSubtract") && !e.repeat) {
      const h = S.hudEl;
      if (h && h.style.display !== "none") {
        const minimize = k === "-" || k === "_" || k === "NumpadSubtract";
        if (h.classList.contains("collapsed") !== minimize) h.querySelector("#fpc-min")?.click();
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }

    if (!window.SportlyAuth || !window.SportlyAuth.isLoggedIn()) {
      if (
        k === "1" || k === "2" || k === "3" || k === "4" || k === "5" || k === "6" ||
        k === "n" || k === "m" || k === "N" || k === "M" ||
        k === "Numpad1" || k === "Numpad2" || k === "Numpad3" || k === "Numpad4" || k === "Numpad5" || k === "Numpad6"
      ) {
        ensureAuthModal();
        if (authModalEl) {
          authModalEl.style.display = "block";
          if (authPillEl) authPillEl.style.display = "none";
        }
        flashAlert("LOCKED", "red");
        log("[AUTH REQUIRED] Please sign in to activate hotkeys.");
        const emailIn = document.getElementById("fpc-modal-login-email");
        if (emailIn) emailIn.focus();
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    if (picking && (k === "0" || k === "Escape" || k === "Numpad0")) {
      e.preventDefault();
      e.stopPropagation();
      cancelPickMode();
      return;
    }
    // While picking a market, hotkeys must not place bets — only cancel is live.
    if (picking) { e.preventDefault(); e.stopPropagation(); return; }

    let handled = true;
    if (k === "1" || k === "Numpad1") stageAttack("home");
    else if (k === "4" || k === "Numpad4") stageAttack("away");
    else if (k === "2" || k === "5" || k === "Numpad2" || k === "Numpad5") stageDangerous();
    else if (k === "3" || k === "6" || k === "Numpad3" || k === "Numpad6") stageGoal();
    else if (k === "0" || k === "Escape" || k === "Numpad0" || k.toLowerCase() === "z") cancelFlow(false);
    else if (k.toLowerCase() === "n") {
      if (S.tabRole === "away") {
        log("2-Tab mode: Relaying HOME strike (N) to Tab 1");
        try { chrome.runtime.sendMessage({ type: "TAB_CROSS_STRIKE", team: "home" }); } catch (_) {}
      } else {
        strikeDangerousAndGoal("home");
      }
    }
    else if (k.toLowerCase() === "m") {
      if (S.tabRole === "home") {
        log("2-Tab mode: Relaying AWAY strike (M) to Tab 2");
        try { chrome.runtime.sendMessage({ type: "TAB_CROSS_STRIKE", team: "away" }); } catch (_) {}
      } else {
        strikeDangerousAndGoal("away");
      }
    }
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }

  // ---------- init ----------
  function init() {
    if (window.__fpcInit) return;
    window.__fpcInit = true;
    try {
      const h = ensureHud();
      ensureAuthModal();
      S.armedHome = true;
      try {
        chrome.storage.local.get({ fpcAuxPick: null, fpcAuxUpdatedAt: 0 }, r => {
          if (chrome.runtime && chrome.runtime.lastError) return;
          const storedTs = Number(r && r.fpcAuxUpdatedAt) || 0;
          if (!S._auxSyncedFromRelay || storedTs > (S._auxUpdatedAt || 0)) {
            S.auxPick = r && r.fpcAuxPick || null;
            S._auxUpdatedAt = storedTs;
          }
          S.auxReady = true;
          renderAuxInfo();
        });
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== "local" || (!changes.fpcAuxPick && !changes.fpcAuxUpdatedAt)) return;
          if (changes.fpcAuxUpdatedAt) S._auxUpdatedAt = Number(changes.fpcAuxUpdatedAt.newValue) || 0;
          if (changes.fpcAuxPick) {
            S.auxPick = changes.fpcAuxPick.newValue || null;
            S.auxReady = true;
            renderAuxInfo();
          }
        });
        if (window.SportlyNativeRelay && typeof window.SportlyNativeRelay.onReady === "function") {
          window.SportlyNativeRelay.onReady(() => requestAuxSync());
        }
      } catch (_) {}
      try {
        chrome.storage.local.get({ fpcCfg: null, fpcPos: null, fpcSize: null, fpcMin: false, fpcMirrorAll: false }, (r) => {
          if (r) {
            if (typeof r.fpcMirrorAll === "boolean") {
              S.mirrorActions = r.fpcMirrorAll;
              const mirrorCb0 = S.hudEl && S.hudEl.querySelector("#fpc-mirror-actions");
              if (mirrorCb0) mirrorCb0.checked = S.mirrorActions === true;
            }
            if (!S._cfgSyncedFromMaster && r.fpcCfg) {
              S.cfg = { ...DEFAULTS, ...r.fpcCfg };
              // Arm target is always the scoring side; old saves may say none.
              S.cfg.armTeam = "scorer";
              if (S.hudEl) {
                S.hudEl.querySelector("#fpc-target").value = S.cfg.targetProfit;
                S.hudEl.querySelector("#fpc-mins").value = S.cfg.minStake;
                S.hudEl.querySelector("#fpc-maxs").value = S.cfg.maxStake;
                S.hudEl.querySelector("#fpc-market").value = S.cfg.marketTitle;
                S.hudEl.querySelector("#fpc-autoconfirm").checked = S.cfg.confirmAuto;
                const armCb = S.hudEl.querySelector("#fpc-arm");
                const armAutoCb = S.hudEl.querySelector("#fpc-arm-autoconfirm");
                const focusCb = S.hudEl.querySelector("#fpc-focus");
                if (armCb) armCb.checked = S.cfg.armOnGoal;
                if (armAutoCb) armAutoCb.checked = S.cfg.armAutoConfirm;
                if (focusCb) focusCb.checked = S.cfg.focusTab;
                const invCb2 = S.hudEl.querySelector("#fpc-invert");
                if (invCb2) invCb2.checked = S.cfg.invertTeams;
                const rebetCb2 = S.hudEl.querySelector("#fpc-rebet");
                if (rebetCb2) {
                  rebetCb2.checked = S.cfg.rebetEnabled;
                  S.hudEl.querySelector("#fpc-maxrebet").value = S.cfg.maxRebets;
                  S.hudEl.querySelector("#fpc-floor").value = S.cfg.floorBalance;
                  S.hudEl.querySelector("#fpc-rebetsel").value = S.cfg.rebetSelector || "";
                }
                const kaCb2 = S.hudEl.querySelector("#fpc-keepalive");
                const kaMinIn2 = S.hudEl.querySelector("#fpc-keepalivemin");
                if (kaCb2) { kaCb2.checked = S.cfg.activityEnabled; kaMinIn2.value = Math.max(0.1, (S.cfg.activityMs || 120000) / 60000); }
              }
            }
            if (r.fpcPos && r.fpcPos.mobileDragged) {
              S._mobileDragged = true;
            }
            if (window.innerWidth > 680 || S._mobileDragged) {
              if (r.fpcSize && S.hudEl) {
                if (r.fpcSize.width) S.hudEl.style.setProperty("width", r.fpcSize.width, "important");
                if (r.fpcSize.height) S.hudEl.style.setProperty("height", r.fpcSize.height, "important");
              }
              if (r.fpcPos && r.fpcPos.left && r.fpcPos.top && S.hudEl) {
                const x = parseInt(r.fpcPos.left, 10);
                const y = parseInt(r.fpcPos.top, 10);
                if (!isNaN(x) && !isNaN(y)) {
                  S.hudEl.classList.add("dragged");
                  S.hudEl.style.setProperty("left", x + "px", "important");
                  S.hudEl.style.setProperty("top", y + "px", "important");
                  S.hudEl.style.setProperty("right", "auto", "important");
                  S.hudEl.style.setProperty("bottom", "auto", "important");
                }
              }
            }
            if (r.fpcMin && S.hudEl) {
              const bodyEl = S.hudEl.querySelector("#fpc-body");
              const minBtn = S.hudEl.querySelector("#fpc-min");
              if (bodyEl) bodyEl.style.display = "none";
              if (minBtn) {
                minBtn.textContent = "+";
                minBtn.title = "Expand HUD (= or +)";
                minBtn.setAttribute("aria-label", "Expand HUD");
              }
              S.hudEl.classList.add("collapsed");
            }
            clampHudToViewport(S.hudEl);
            renderHud();
            bindMarket();
            restartActivity();
          }
        });
      } catch (e) {}
    } catch (e) { log("init error: " + e.message); }

    // Unlock audio on the first real gesture (keydown OR pointer) so tones work
    // afterwards without tripping Chrome's autoplay warning.
    const unlockAudio = () => {
      ensureAudioUnlocked();
      window.removeEventListener("pointerdown", unlockAudio, true);
      window.removeEventListener("keydown", unlockAudio, true);
    };
    window.addEventListener("pointerdown", unlockAudio, true);
    window.addEventListener("keydown", unlockAudio, true);

    document.addEventListener("keydown", onKey, true);
    initSyncClient();
    installPageActionMirror();
    applyPickMode();
    if (window.SportlyAuth) {
      window.SportlyAuth.init(() => {
        renderHud();
      });
    }
    setInterval(watchdog, 250);
    restartActivity();
    cacheSweep(true);
    setTimeout(() => { bindMarket(); warmApiSession(); }, 1200);
    setInterval(() => {
      if (S.cfg && S.cfg.apiDirect) warmApiSession();
    }, 45000);

    // Goal alerts relayed from the bet365/betano watcher (background worker
    // and/or Feather host relay), plus master/follower sync actions relayed
    // panel-to-panel by the Feather host. SportlyNativeRelay.addListener
    // registers both transports; duplicateGoalSignal dedupes the overlap.
    try {
      (window.SportlyNativeRelay || chrome.runtime.onMessage).addListener((msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "SYNC_ACTION") {
          // Sync signal relayed directly panel-to-panel. No fixture check
          // and no game page required: an API_ORDER payload carries the
          // full selection. Each handler enforces its own role (CONFIG ->
          // follower, TELEMETRY -> master, actions -> follower).
          if (msg.action === "AUX_PICK") handleAuxSync(msg.payload);
          else if (msg.action === "CONFIG") handleSyncConfig(msg.payload);
          else if (msg.action === "TELEMETRY") handleSyncTelemetry(msg.payload);
          else handleFollowerSyncAction({ action: msg.action, payload: msg.payload, origin: msg.origin || "master panel" });
          return;
        }
        if (msg.nativeRelay) {
          // Host fixture signals reach every football.com panel; only the
          // panel showing this fixture may act on them.
          const fixture = auxFixtureName();
          const parts = fixture.split(/\s+(?:vs?\.?|–|—)\s+/i).map(v => v.trim()).filter(Boolean);
          const norm = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
          const eq = (a, b) => { const na = norm(a), nb = norm(b); return !!na && !!nb && (na === nb || na.includes(nb) || nb.includes(na)); };
          if (parts.length !== 2 || !msg.home || !msg.away) return;
          const same = eq(parts[0], msg.home) && eq(parts[1], msg.away);
          const swapped = eq(parts[0], msg.away) && eq(parts[1], msg.home);
          if (!same && !swapped) return;
        }
        if (msg.type === "GOAL_ALERT") {
          const src = (msg && msg.source) ? String(msg.source).toLowerCase() : "";
          const srcLabel = src.includes("betano") ? "Betano" : "365";
          try { log(`${srcLabel} signal: ${msg.match || ""} ${msg.score || ""}`.trim()); } catch (e) {}
          onGoalAlert(msg);
        }
        else if (msg.type === "ODDS_LOCK_ALERT") onOddsLockAlert(msg);
        else if (msg.type === "CLOCK_ALERT") onClockAlert(msg);
        else if (msg.type === "DUMMY_ALERT") {
          // Keep-alive dummy signal: keeps communication channel warm without triggering GO or bet placement
          if (S.bridge) S.bridge.lastDummyAt = Date.now();
        }
        else if (msg.type === "EXECUTE_STRIKE") {
          const targetTeam = msg.team;
          if (S.tabRole === targetTeam || S.tabRole === "dual") {
            log(`⚡ Incoming cross-tab strike: ${targetTeam.toUpperCase()}`);
            strikeDangerousAndGoal(targetTeam);
          }
        }
      });
    } catch (e) {}

    window.__fpc = {
      state: () => ({ stage: S.stage, team: S.team, odds: S.odds, oddsHome: S.oddsHome, oddsAway: S.oddsAway, stake: S.stake, bound: !!S.bound, market: S.cfg.marketTitle, busy: S.busy, heldBy: S.heldBy, heldKey: S.heldKey, waiters: S.waiters.length }),
      attack: (team) => stageAttack(team),
      dangerous: () => stageDangerous(),
      goal: () => stageGoal(),
      reset: () => cancelFlow(false),
      run: (team, withConfirm) => runSequence(team, withConfirm !== false ? S.cfg.confirmAuto : withConfirm),
      bind: () => bindMarket(),
      calcStake,
      simulateGoal: (score, match) => onGoalAlert({ score, match }),
      clock: () => clockDiff(),
      rebet: () => rebetCycle(),
      cancelPick: () => cancelPickMode(),
      clearCache: () => cacheSweep(true),
      setCfg: (o) => {
        S.cfg = { ...S.cfg, ...o };
        if (S.hudEl) {
          S.hudEl.querySelector("#fpc-target").value = S.cfg.targetProfit;
          S.hudEl.querySelector("#fpc-mins").value = S.cfg.minStake;
          S.hudEl.querySelector("#fpc-maxs").value = S.cfg.maxStake;
        }
        renderHud();
      },
      log: () => S.logLines.map((l) => typeof l === "string" ? l : `[${l.ts}] ${l.text}`),
    };
  }

  // ---------- Settings from the native Feather toolbar ----------
  // One Max stake / Auto-rebet value for every panel, written by the browser
  // into this origin's localStorage and announced with an event.
  (() => {
    const apply = (detail) => {
      const d = detail || {};
      let touched = false;
      const max = Number(d.maxStake);
      const min = Number(d.minStake);
      if (Number.isFinite(max) && max > 0) { S.cfg.maxStake = max; S.syncMaxStake = max; touched = true; }
      if (Number.isFinite(min) && min > 0) { S.cfg.minStake = min; touched = true; }
      const profit = Number(d.profitCap);
      if (Number.isFinite(profit) && profit > 0) { S.cfg.targetProfit = Math.floor(profit); touched = true; }
      if (typeof d.rebetEnabled === "boolean") { S.cfg.rebetEnabled = d.rebetEnabled; touched = true; }
      const rebets = Number(d.maxRebets);
      if (Number.isFinite(rebets) && rebets > 0) { S.cfg.maxRebets = Math.floor(rebets); touched = true; }
      if (!touched) return;
      if (S.cfg.minStake > S.cfg.maxStake) S.cfg.minStake = S.cfg.maxStake;
      try { chrome.storage.local.set({ fpcCfg: S.cfg }); } catch (e) {}
      try {
        const rebetCb = S.hudEl && S.hudEl.querySelector("#fpc-rebet");
        if (rebetCb && typeof d.rebetEnabled === "boolean") rebetCb.checked = S.cfg.rebetEnabled;
        const maxRebetIn = S.hudEl && S.hudEl.querySelector("#fpc-maxrebet");
        if (maxRebetIn && document.activeElement !== maxRebetIn && Number.isFinite(rebets) && rebets > 0) maxRebetIn.value = S.cfg.maxRebets;
      } catch (e) {}
      try { if (typeof renderHud === "function") renderHud(); } catch (e) {}
    };
    try {
      const max = parseFloat(localStorage.getItem("sportly_max_stake") || "");
      const min = parseFloat(localStorage.getItem("sportly_min_stake") || "");
      const profit = parseFloat(localStorage.getItem("sportly_profit_cap") || "");
      const rebet = localStorage.getItem("sportly_rebet");
      if (max > 0 || min > 0 || profit > 0 || rebet === "0" || rebet === "1") {
        apply({ maxStake: max, minStake: min, profitCap: profit,
          rebetEnabled: rebet === "1" ? true : rebet === "0" ? false : undefined });
      }
    } catch (e) {}
    window.addEventListener("sportly:toolbar-cfg", (ev) => apply(ev && ev.detail));
  })();

  boot();
})();
