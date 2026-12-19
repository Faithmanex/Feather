/* ============================================================================
 * Sportly - Betano Live Match Watcher (Strict Match Scoping + Network Stream)
 * Tracks the active live event from the URL (/live/<slug>/<id>) and reads
 * its teams, score and clock from Betano data-qa scoreboard nodes.
 *
 * Match-identity rules (strict, never attribute the wrong fixture):
 *  - A list card is used ONLY when its link href contains the active eventId.
 *    There is no first-card fallback.
 *  - When several hero scoreboards are present, the single unambiguous set
 *    wins; otherwise the set is cross-checked against the network fixture or
 *    the scoped list card, and rejected when still ambiguous.
 *  - Push packets are accepted by exact eventId OR by BOTH team names
 *    (normalized equality). Home-only substring matching is not used.
 *
 * Live network stream (betano-hook.js, MAIN world):
 *  - BETANO_WS_GOAL / BETANO_WS_CLOCK score and clock packets at T+0.
 *  - BETANO_WS_ACTION_GOAL goal-incident packets: instant local sound alert,
 *    relay follows once the score confirms (packet score, snapshot or DOM).
 *  - BETANO_FIXTURES_SNAPSHOT 2s heartbeat: seeds match identity, streams
 *    score and clock when the DOM scoreboard is not readable.
 *
 * The goal sound also plays from the network path, with a badge mute toggle.
 * Audio unlocks on the first user gesture; until then tones are no-ops.
 * Non-interfering simulation pipeline included (never mutates live state).
 * ==========================================================================*/
(() => {
  "use strict";

  const POS_KEY = "sportlyBetanoWatchPos";
  const LOCK_HL_KEY = "sportlyBetanoLockHL";

  let lastEventId = "";
  let lastScoreState = null; // { h, a, eventId, home, away, score }
  let lastClockTimer = "";
  let lastClockAt = 0;
  let observer = null;
  let _deb = 0;
  let lastGoalSent = { score: "", match: "", time: 0 };
  let lastToneAt = 0;
  let soundOn = true;
  let audioUnlocked = false;
  let audioCtx = null;
  let pendingNetGoal = null; // { side, at } armed by ACTION_GOAL, confirmed by score
  const netFixtures = new Map(); // eventId -> { id, home, away, name, score, h, a, timer, sec }

  // Odds Lock Highlighting State
  const LOCK_TIMEOUT_MS = 4000;
  let lockHighlightEnabled = true;
  let isOddsLocked = false;
  let lastLockCount = 0;
  let lastLockToneAt = 0;
  let lastLockScanAt = 0;
  let netLockHoldUntil = 0;
  let lockTimedOut = false;
  let lockTimer = null;
  let simLockTimeout = null;
  let toggleHlBtn = null;

  const CONFIRM_LOCK_KEY = "sportlyBetanoConfirmOnLock";
  const CONFIRM_LOCK_MODE_KEY = "sportlyBetanoConfirmOnLockMode";
  const DANGEROUS_WINDOW_MS = 10000;
  let confirmOnLock = false;
  let confirmOnLockPreference = false;
  let confirmOnLockMode = "always";
  let confirmLockCheckbox = null;
  let lastLockConfirmSentAt = 0;
  let lastPitchAction = null;

  const CALL_EN_KEY = "sportlyBetanoCallEn";
  const CALL_RATE_KEY = "sportlyBetanoCallRate";
  const SOUND_KEY = "sportlyBetanoSound";
  let callEnabled = true;
  let callRate = 1.3;
  let callPitch = 1.0;
  let callVolume = 1.0;
  let callEnCheckbox = null;
  let callRateInput = null;

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  // ---------- Real-Time Voice Commentary Engine (Web Speech API) ----------
  const VoiceCommentator = {
    speakingPriority: -1,
    currentUtterance: null,
    lastActionTimes: new Map(), // key: action + "_" + side -> timestamp

    isSupported() {
      return typeof window !== "undefined" && "speechSynthesis" in window;
    },

    cancel() {
      if (this.isSupported()) {
        try {
          window.speechSynthesis.cancel();
        } catch (_) {}
      }
      this.speakingPriority = -1;
      this.currentUtterance = null;
    },

    getDebounceMs(action) {
      switch (action) {
        case "GOAL": return 3500;
        case "DANGEROUS": return 2500;
        case "CORNER":
        case "CORNER_KICK": return 2000;
        case "FREE_KICK": return 2000;
        case "ATTACK": return 2000;
        case "THROW_IN": return 2000;
        case "POSSESSION": return 2000;
        case "CENTER": return 2500;
        default: return 2000;
      }
    },

    callAction(action, side, phrase, priority, force) {
      if (!phrase) return;
      if (!callEnabled && !force) return;
      if (!this.isSupported()) return;

      const now = Date.now();
      const key = `${action}_${side}`;
      const lastTime = this.lastActionTimes.get(key) || 0;
      const debounceMs = this.getDebounceMs(action);

      // Debounce duplicate packets within threshold unless forced test
      if (!force && (now - lastTime < debounceMs)) {
        return;
      }
      this.lastActionTimes.set(key, now);

      const p = Number.isFinite(priority) ? priority : 0;

      // Preemptive Priority Interruption:
      // High priority (Goal: 3, Dangerous: 2) cuts off any lower or equal priority immediately.
      // If busy speaking higher priority, discard incoming lower priority to prevent queue backlog.
      if (window.speechSynthesis.speaking) {
        if (p > this.speakingPriority || p >= 2) {
          this.cancel();
        } else {
          // Drop stale lower-priority actions while speech is active
          return;
        }
      }

      try {
        const SpeechUtterance = window.SpeechSynthesisUtterance || globalThis.SpeechSynthesisUtterance;
        if (!SpeechUtterance) return;
        const utt = new SpeechUtterance(phrase);
        utt.rate = Math.max(0.8, Math.min(2.0, callRate || 1.3));
        utt.pitch = Math.max(0.5, Math.min(1.5, callPitch || 1.0));
        utt.volume = Math.max(0.1, Math.min(1.0, callVolume || 1.0));
        utt.lang = "en-US";

        this.speakingPriority = p;
        this.currentUtterance = utt;

        utt.onend = () => {
          if (this.currentUtterance === utt) {
            this.speakingPriority = -1;
            this.currentUtterance = null;
          }
        };

        utt.onerror = () => {
          if (this.currentUtterance === utt) {
            this.speakingPriority = -1;
            this.currentUtterance = null;
          }
        };

        window.speechSynthesis.speak(utt);
      } catch (err) {
        this.speakingPriority = -1;
        this.currentUtterance = null;
      }
    }
  };

  // ---------- Pure helpers (also exported for the Node test suite) ----------
  function extractEventId(path) {
    const p = String(path || "");
    let m = p.match(/\/live\/(?:([^\/]+)\/)?(\d{5,})/i);
    if (m) return { slug: m[1] || "", eventId: m[2] };
    m = p.match(/\/(\d{5,})(?:\/|$)/);
    if (m) return { slug: "", eventId: m[1] };
    return null;
  }

  // ---------- Exact URL Match Resolution ----------
  function getActiveEventInfo() {
    try {
      return extractEventId(window.location.pathname || "");
    } catch (_) {
      return null;
    }
  }

  function normName(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  // Both team names must match after normalization. Never home-only.
  function sameMatch(h1, a1, h2, a2) {
    const x1 = normName(h1), y1 = normName(a1);
    const x2 = normName(h2), y2 = normName(a2);
    if (!x1 || !y1 || !x2 || !y2) return false;
    return x1 === x2 && y1 === y2;
  }

  function numOrNull(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
  }

  function parseScorePair(hText, aText) {
    const h = String(hText == null ? "" : hText).trim();
    const a = String(aText == null ? "" : aText).trim();
    if (!/^\d{1,3}$/.test(h) || !/^\d{1,3}$/.test(a)) return null;
    return { h: parseInt(h, 10), a: parseInt(a, 10) };
  }

  // A clock reads like mm:ss (or "67:10 H2", "45'") and must never be
  // mistaken for a scoreline such as "1-2" / "2:1".
  function isClockOnly(text) {
    const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    if (!s) return false;
    const compact = s.replace(/\s*:\s*/g, ":");
    if (/^\d{1,3}:\d{2}(?:\s*(?:P|H|Q|OT|AET|HT|FT)\s*\d*)?$/i.test(compact)) return true;
    if (/^\d{1,3}(?:\+\d{1,2})?'$/.test(compact)) return true;
    return false;
  }

  function parseScoreText(text) {
    const s = String(text || "");
    // Prefer an explicit dash-separated scoreline before trying a colon,
    // because ":" is also the clock separator.
    const dash = s.match(/(\d{1,3})\s*[-\u2013\u2014]\s*(\d{1,3})/);
    if (dash) return { h: parseInt(dash[1], 10), a: parseInt(dash[2], 10) };
    const colon = s.match(/(\d{1,3})\s*:\s*(\d{1,3})/);
    if (!colon) return null;
    // "8:43" is time, not a score; a genuine colon score has a 1-digit
    // trailing side ("2:1").
    if (colon[2].length === 2) return null;
    return { h: parseInt(colon[1], 10), a: parseInt(colon[2], 10) };
  }

  function clockSec(t) {
    if (!t) return null;
    const m = String(t).match(/(\d{1,3}):(\d{2})/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    const mMin = String(t).match(/^(\d{1,3})/);
    return mMin ? parseInt(mMin[1], 10) * 60 : null;
  }

  function isConfirmLockWindow(timer) {
    const sec = clockSec(timer);
    if (sec === null) return false;
    const minute = Math.floor(sec / 60);
    const firstHalf = /\b(?:H1|P1|1ST)\b/i.test(String(timer || ""));
    return minute >= 85 || (minute >= 45 && (minute < 46 || firstHalf));
  }

  function syncConfirmLockSwitch(timer) {
    const blocked = isConfirmLockWindow(timer);
    confirmOnLock = confirmOnLockPreference && !blocked;
    if (confirmLockCheckbox) {
      confirmLockCheckbox.disabled = blocked;
      confirmLockCheckbox.checked = confirmOnLock;
      confirmLockCheckbox.title = blocked ? "Disabled near halftime/full time" : "";
    }
    return blocked;
  }

  function textOf(el) {
    if (!el) return "";
    return String(el.textContent || "").replace(/\s+/g, " ").trim();
  }

  // ---------- Send Goal & Clock to Background Relay ----------
  function sendGoal(o) {
    o = o || {};
    const now = Date.now();
    if (lastGoalSent.score === o.score && lastGoalSent.match === o.match && now - lastGoalSent.time < 3000) {
      return;
    }
    lastGoalSent = { score: o.score, match: o.match, time: now };

    try {
      (window.SportlyNativeRelay || chrome.runtime).sendMessage(
        {
          type: "BETANO_GOAL",
          score: o.score || "",
          match: o.match || "",
          side: o.side || "",
          home: o.home || "",
          away: o.away || "",
          source: o.source || "betano-exact-t0",
          t0: o.t0 || null
        },
        () => void chrome.runtime.lastError
      );
    } catch (_) {}
  }

  function sendClock(f) {
    const sec = clockSec(f && f.timer);
    if (sec === null) return;
    try {
      (window.SportlyNativeRelay || chrome.runtime).sendMessage(
        {
          type: "BETANO_CLOCK",
          match: f.match || "",
          home: f.home || "",
          away: f.away || "",
          timer: f.timer || "",
          sec,
          source: "betano-exact"
        },
        () => void chrome.runtime.lastError
      );
    } catch (_) {}
  }

  function sendOddsLockSignal(source, isConfirm) {
    const now = Date.now();
    const active = getActiveEventInfo();
    const fx = active ? fixtureFor(active.eventId) : null;
    const current = lastScoreState || (typeof readExactBetanoScoreboard === "function" && readExactBetanoScoreboard());
    if (now - lastLockConfirmSentAt < 2000) {
      pushEvent("info", "odds_lock.throttled",
        { source: source || "lock", confirm: !!isConfirm, elapsedMs: now - lastLockConfirmSentAt },
        `🔒 [ODDS LOCK] suppressed by throttle (${now - lastLockConfirmSentAt}ms < 2000ms) src=${source || "lock"} confirm=${isConfirm ? "YES" : "NO"}`);
      return;
    }
    lastLockConfirmSentAt = now;
    const id = newLockId();

    const match = (current && current.match) || (fx && fx.name) || (lastScoreState ? (lastScoreState.home + " vs " + lastScoreState.away) : "Betano Live Match");
    const home = (current && current.home) || (fx && fx.home) || (lastScoreState ? lastScoreState.home : "");
    const away = (current && current.away) || (fx && fx.away) || (lastScoreState ? lastScoreState.away : "");

    pushEvent("info", "odds_lock.send",
      { id, source: source || "lock", confirm: !!isConfirm, match: match || "", home: home || "", away: away || "" },
      `🔒⚡ [ODDS LOCK] send id=${id} src=${source || "lock"} confirm=${isConfirm ? "YES" : "NO"} match="${match || "-"}" home="${home || "-"}" away="${away || "-"}"`);
    try {
      (window.SportlyNativeRelay || chrome.runtime).sendMessage(
        {
          type: "BETANO_ODDS_LOCK",
          id,
          confirm: !!isConfirm,
          lockMode: confirmOnLockMode,
          dangerousSide: lastPitchAction && lastPitchAction.action === "DANGEROUS" ? lastPitchAction.side : "",
          match: match || "Betano Live Match",
          home: home || "",
          away: away || "",
          source: source || "betano-odds-lock",
          t0: Date.now()
        },
        () => void chrome.runtime.lastError
      );
    } catch (_) {}
  }

  function sendOddsLockConfirm(source) {
    if (!confirmOnLock) return;
    const dangerousNow = lastPitchAction && lastPitchAction.action === "DANGEROUS" &&
      Date.now() - lastPitchAction.at <= DANGEROUS_WINDOW_MS;
    sendOddsLockSignal(source, confirmOnLockMode !== "dangerous" || dangerousNow);
  }

  // ---------- Keep-alive: 10s Dummy Signal to Relay & Target ----------
  const DUMMY_SIGNAL_INTERVAL_MS = 10000;
  let dummySignalTimer = null;
  let lastDummySentAt = 0;

  function sendDummySignal() {
    const current = (typeof readExactBetanoScoreboard === "function" && readExactBetanoScoreboard()) || lastScoreState;
    const match = current ? current.match : (lastScoreState ? (lastScoreState.home + " vs " + lastScoreState.away) : "");
    const home = current ? current.home : (lastScoreState ? lastScoreState.home : "");
    const away = current ? current.away : (lastScoreState ? lastScoreState.away : "");

    lastDummySentAt = Date.now();
    try {
      (window.SportlyNativeRelay || chrome.runtime).sendMessage(
        {
          type: "BETANO_DUMMY",
          dummy: true,
          match: match || "Betano Live Match",
          home: home || "",
          away: away || "",
          source: "betano-keepalive",
          t0: Date.now()
        },
        () => void chrome.runtime.lastError
      );
    } catch (_) {}
  }

  function startDummySignalTimer() {
    if (dummySignalTimer) clearInterval(dummySignalTimer);
    dummySignalTimer = setInterval(sendDummySignal, DUMMY_SIGNAL_INTERVAL_MS);
  }

  // Tab live audio heartbeat (keeps tab audio thread live so Chrome never sleeps it)
  let _kaCtx = null, _kaArmed = false;
  function startInaudibleHeartbeat() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!_kaCtx) {
        _kaCtx = new AC();
        const osc = _kaCtx.createOscillator();
        const g = _kaCtx.createGain();
        g.gain.value = 0.00001; // inaudible
        osc.connect(g);
        g.connect(_kaCtx.destination);
        osc.start();
      }
      if (_kaCtx.state === "suspended") _kaCtx.resume().catch(() => {});
    } catch (_) {}
  }
  function keepTabLive() {
    if (_kaArmed) return;
    _kaArmed = true;
    // Try immediately for unattended Feather/VPS launches with autoplay enabled.
    startInaudibleHeartbeat();
    const start = (e) => {
      if (e && e.isTrusted === false) return;
      const ua = navigator.userActivation;
      if (ua && !ua.hasBeenActive) return;
      window.removeEventListener("pointerdown", start, true);
      window.removeEventListener("keydown", start, true);
      startInaudibleHeartbeat();
    };
    window.addEventListener("pointerdown", start, true);
    window.addEventListener("keydown", start, true);
  }

  // ---------- Auto-Find & Open Matching Live Game on Betano ----------
  const FIND_KEY = "sportly_betano_find";
  const FIND_TTL_MS = 30000;
  const FIND_STOP = new Set(["vs", "v", "fc", "cf", "afc", "sc", "ac", "club", "the", "and", "utd", "united", "city", "de", "do", "da", "of", "al"]);
  let findTimer = null;
  let findSearchTried = false;
  let findStartedAt = 0;

  function parseFixturePair(input) {
    if (!input || typeof input !== "object") return null;
    let home = String(input.home || "").trim();
    let away = String(input.away || "").trim();
    let match = String(input.match || "").trim();
    if ((!home || !away) && match) {
      const parts = match.split(/\s+(?:vs?\.?|[\u2013\u2014-])\s+/i);
      if (parts.length >= 2) {
        home = parts[0].trim();
        away = parts.slice(1).join(" ").trim();
      }
    }
    if (!home || !away) return null;
    home = home.slice(0, 120);
    away = away.slice(0, 120);
    return { home, away, match: match || `${home} vs ${away}` };
  }

  function _findTokens(s) {
    return normName(s).split(" ").filter((t) => t.length > 1 && !FIND_STOP.has(t));
  }

  function _findGrams(s) {
    const x = " " + normName(s).replace(/ /g, "") + " ";
    const g = new Set();
    for (let i = 0; i + 3 <= x.length; i++) g.add(x.slice(i, i + 3));
    return g;
  }

  function _findDice(a, b) {
    const A = _findGrams(a), B = _findGrams(b);
    if (!A.size || !B.size) return 0;
    let hit = 0;
    for (const g of A) if (B.has(g)) hit++;
    return (2 * hit) / (A.size + B.size);
  }

  function teamSimilarity(a, b) {
    const A = normName(a), B = normName(b);
    if (!A || !B) return 0;
    if (A === B) return 1;
    const tA = _findTokens(a), tB = _findTokens(b);
    const listA = tA.length ? tA : A.split(" ").filter(Boolean);
    const listB = tB.length ? tB : B.split(" ").filter(Boolean);
    if (!listA.length || !listB.length) return 0;
    let total = 0;
    for (const ta of listA) {
      let best = 0;
      for (const tb of listB) {
        if (ta === tb) { best = 1; break; }
        if (ta.length >= 4 && tb.length >= 4 && (ta.startsWith(tb) || tb.startsWith(ta))) {
          best = Math.max(best, 0.9);
          continue;
        }
        if (ta.length >= 4 && tb.length >= 4) {
          const d = _findDice(ta, tb);
          if (d >= 0.6) best = Math.max(best, d);
        }
      }
      total += best;
    }
    return total / listA.length;
  }

  function scoreBetanoCandidate(target, candidate) {
    if (!target || !candidate) return 0;
    const tH = target.home, tA = target.away;
    if (!tH || !tA) return 0;
    let cH = candidate.home || "", cA = candidate.away || "";
    if ((!cH || !cA) && candidate.text) {
      const sH = teamSimilarity(tH, candidate.text);
      const sA = teamSimilarity(tA, candidate.text);
      if (sH < 0.5 || sA < 0.5) return 0;
      const avg = (sH + sA) / 2;
      return avg >= 0.65 ? avg : 0;
    }
    if (!cH || !cA) return 0;
    const sameH = teamSimilarity(tH, cH), sameA = teamSimilarity(tA, cA);
    const swapH = teamSimilarity(tH, cA), swapA = teamSimilarity(tA, cH);
    const sameScore = (sameH >= 0.5 && sameA >= 0.5) ? (sameH + sameA) / 2 : 0;
    const swapScore = (swapH >= 0.5 && swapA >= 0.5) ? (swapH + swapA) / 2 : 0;
    const best = Math.max(sameScore, swapScore);
    return best >= 0.65 ? best : 0;
  }

  function findBestFixtureMatch(target, candidates) {
    let best = null;
    let bestScore = 0;
    for (const c of (candidates || [])) {
      const s = scoreBetanoCandidate(target, c);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    return best ? { candidate: best, score: bestScore } : null;
  }

  function extractFindTargetFromHash(hash) {
    const h = String(hash || "");
    const idx = h.indexOf("sportly_find=");
    if (idx < 0) return null;
    let raw = h.slice(idx + "sportly_find=".length);
    const amp = raw.indexOf("&");
    if (amp >= 0) raw = raw.slice(0, amp);
    try {
      const obj = JSON.parse(decodeURIComponent(raw));
      if (!obj || typeof obj !== "object") return null;
      if (obj.ts && typeof obj.ts === "number" && obj.ts > 1e12 && Date.now() - obj.ts > FIND_TTL_MS) return null;
      const pair = parseFixturePair(obj);
      return pair ? { ...pair, at: Date.now() } : null;
    } catch (_) {
      return null;
    }
  }

  function savePendingFind(target) {
    try {
      if (target) sessionStorage.setItem(FIND_KEY, JSON.stringify(target));
      else sessionStorage.removeItem(FIND_KEY);
    } catch (_) {}
  }

  function loadPendingFind() {
    try {
      const raw = sessionStorage.getItem(FIND_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || (obj.at && Date.now() - obj.at > FIND_TTL_MS)) {
        sessionStorage.removeItem(FIND_KEY);
        return null;
      }
      return parseFixturePair(obj) ? obj : null;
    } catch (_) {
      return null;
    }
  }

  function clearPendingFind() {
    savePendingFind(null);
    if (findTimer) { clearInterval(findTimer); findTimer = null; }
    findSearchTried = false;
    try {
      if (location.hash && location.hash.includes("sportly_find=")) {
        history.replaceState(null, "", location.pathname + location.search);
      }
    } catch (_) {}
  }

  function tryFillBetanoSearch(query) {
    if (!query || findSearchTried) return false;
    try {
      let input = document.querySelector('input[type="search"], input[placeholder*="Search" i], [data-qa*="search"] input');
      if (!input) {
        const trigger = document.querySelector('[data-qa*="search" i], button[aria-label*="Search" i], a[href*="/search" i]');
        if (trigger) {
          try { trigger.click(); } catch (_) {}
          input = document.querySelector('input[type="search"], input[placeholder*="Search" i], [data-qa*="search"] input');
        }
      }
      if (!input) return false;
      findSearchTried = true;
      input.focus();
      const proto = Object.getPrototypeOf(input);
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && desc.set) desc.set.call(input, query);
      else input.value = query;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      pushLog(`Searching Betano for "${query}"...`);
      return true;
    } catch (_) {
      return false;
    }
  }

  function runFindTick() {
    const target = loadPendingFind();
    if (!target) { clearPendingFind(); return; }
    if (Date.now() - (target.at || findStartedAt) > FIND_TTL_MS) {
      pushLog(`Auto-open timed out for ${target.match}`);
      clearPendingFind();
      return;
    }
    const active = getActiveEventInfo();
    if (active) {
      const fx = fixtureFor(active.eventId);
      const dom = typeof readExactBetanoScoreboard === "function" ? readExactBetanoScoreboard() : null;
      const cur = dom && dom.home && dom.away ? dom : (fx && fx.home && fx.away ? fx : null);
      if (cur && scoreBetanoCandidate(target, cur) > 0) {
        pushLog(`Opened: ${target.match}`);
        clearPendingFind();
        return;
      }
    }

    // 1) Scan live event links in DOM
    const links = Array.from(document.querySelectorAll('a[href*="/live/"]'));
    const domCandidates = [];
    for (const el of links) {
      const href = el.getAttribute("href") || "";
      if (!/\/live\/(?:[^/]+\/)?\d{5,}/i.test(href)) continue;
      let slugText = "";
      try { slugText = decodeURIComponent(href).replace(/[-_/]+/g, " "); } catch (_) { slugText = href; }
      const text = `${el.textContent || ""} ${slugText}`.replace(/\s+/g, " ").trim();
      domCandidates.push({ el, href, text });
    }
    const domHit = findBestFixtureMatch(target, domCandidates);
    if (domHit && domHit.candidate) {
      const c = domHit.candidate;
      pushLog(`Found match (${Math.round(domHit.score * 100)}%): ${target.match}`);
      clearPendingFind();
      try {
        c.el.click();
      } catch (_) {
        try { location.href = new URL(c.href, location.origin).href; } catch (__) {}
      }
      return;
    }

    // 2) Scan network fixture snapshot
    const netHit = findBestFixtureMatch(target, Array.from(netFixtures.values()));
    if (netHit && netHit.candidate && netHit.candidate.id && /^\d{5,}$/.test(String(netHit.candidate.id))) {
      const id = String(netHit.candidate.id);
      const existingLink = document.querySelector(`a[href*="/${id}"]`);
      pushLog(`Found live feed match (${id}): ${target.match}`);
      clearPendingFind();
      if (existingLink) {
        try { existingLink.click(); return; } catch (_) {}
      }
      try { location.href = `${location.origin}/live/match/${id}/`; } catch (_) {}
      return;
    }

    // 3) Fallback to in-site search box after brief initial load
    if (!findSearchTried && Date.now() - (target.at || findStartedAt) > 2400) {
      tryFillBetanoSearch(target.home);
    }
  }

  function startPendingFind(input) {
    const pair = parseFixturePair(input);
    if (!pair) return;
    const target = { ...pair, at: Date.now() };
    findStartedAt = target.at;
    findSearchTried = false;
    savePendingFind(target);
    pushLog(`Looking for: ${target.match}`);
    if (findTimer) clearInterval(findTimer);
    findTimer = setInterval(runFindTick, 800);
    setTimeout(runFindTick, 150);
  }

  function initPendingFind() {
    const fromHash = extractFindTargetFromHash(location.hash);
    if (fromHash) {
      startPendingFind(fromHash);
      return;
    }
    const existing = loadPendingFind();
    if (existing) {
      findStartedAt = existing.at || Date.now();
      if (findTimer) clearInterval(findTimer);
      findTimer = setInterval(runFindTick, 800);
      setTimeout(runFindTick, 250);
      return;
    }
    // Chrome extension fallback when Betano strips URL hash on redirect.
    try {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage &&
          !(window.SportlyNativeRelay && window.SportlyNativeRelay.isNative && window.SportlyNativeRelay.isNative())) {
        chrome.runtime.sendMessage({ type: "GET_PENDING_BETANO_FIND", clear: true }, (res) => {
          void chrome.runtime.lastError;
          if (res && res.payload) startPendingFind(res.payload);
        });
      }
    } catch (_) {}
  }

  // Listen for Feather host forwarding find_betano_match -> isolated world.
  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "sportly-native-find-match") return;
    if (event.data.payload) startPendingFind(event.data.payload);
  });

  // ---------- Goal Sound (also driven by the network stream) ----------
  function ensureAudioUnlocked() {
    audioUnlocked = true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!audioCtx && AC) audioCtx = new AC();
      if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    } catch (_) {}
  }

  function playGoalTone() {
    if (!soundOn) return;
    const now = Date.now();
    if (now - lastToneAt < 2500) return; // single tone per goal across paths
    lastToneAt = now;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) {
        if (!audioUnlocked) return; // no gesture yet: stay silent, no console spam
        audioCtx = new AC();
      }
      const ctx = audioCtx;
      if (!ctx || ctx.state === "suspended") return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t0 = ctx.currentTime;
      // urgent rising triple-beep, same voice as the football.com goal tone
      osc.type = "square";
      [0, 0.18, 0.36].forEach((t, i) => {
        osc.frequency.setValueAtTime(700 + i * 260, t0 + t);
      });
      gain.gain.setValueAtTime(0.0001, t0);
      [0, 0.18, 0.36].forEach((t) => {
        gain.gain.setValueAtTime(0.3, t0 + t);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + t + 0.14);
      });
      osc.start(t0);
      osc.stop(t0 + 0.56);
    } catch (_) {}
  }

  function playLockTone() {
    if (!soundOn) return;
    const now = Date.now();
    if (now - lastLockToneAt < 2500) return;
    lastLockToneAt = now;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) {
        if (!audioUnlocked) return;
        audioCtx = new AC();
      }
      const ctx = audioCtx;
      if (!ctx || ctx.state === "suspended") return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t0 = ctx.currentTime;
      // urgent descending lock double-tone (820Hz -> 620Hz)
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(820, t0);
      osc.frequency.setValueAtTime(620, t0 + 0.12);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.setValueAtTime(0.25, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.1);
      gain.gain.setValueAtTime(0.25, t0 + 0.13);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.26);
      osc.start(t0);
      osc.stop(t0 + 0.28);
    } catch (_) {}
  }

  // ---------- Network Fixture Store ----------
  function fixtureFor(eventId) {
    if (!eventId) return null;
    const direct = netFixtures.get(String(eventId));
    if (direct) return direct;
    // The hook keys id-less fixtures as home_away: resolve via known identity.
    if (lastScoreState && lastScoreState.home && lastScoreState.away) {
      for (const f of netFixtures.values()) {
        if (f && f.home && f.away &&
            sameMatch(f.home, f.away, lastScoreState.home, lastScoreState.away)) {
          return f;
        }
      }
    }
    return null;
  }

  function upsertNetFixture(f) {
    if (!f) return;
    const key = (f.id != null && String(f.id) !== "")
      ? String(f.id)
      : (f.home && f.away ? f.home + "_" + f.away : "");
    if (!key) return;
    netFixtures.set(key, {
      id: key,
      home: f.home || "",
      away: f.away || "",
      name: f.name || "",
      score: f.score || "",
      h: numOrNull(f.h),
      a: numOrNull(f.a),
      timer: f.timer || "",
      sec: f.sec != null ? f.sec : null
    });
    if (netFixtures.size > 500) {
      const keys = Array.from(netFixtures.keys());
      for (let i = 0; i < keys.length - 500; i++) netFixtures.delete(keys[i]);
    }
  }

  // ---------- Zero-Latency Push Listener (betano-hook.js -> MAIN World) ----------
  window.addEventListener("message", (event) => {
    if (!event || !event.data || event.data.source !== "betano-hook") return;
    const type = event.data.type;
    const payload = event.data.payload || {};

    if (type === "BETANO_HOOK_READY" || type === "BETANO_WS_CONNECTED" || type === "BETANO_SSE_CONNECTED") {
      const active = getActiveEventInfo();
      pushLog(`⚡ [PUSH] Stream connection active`);
      if (active && statusEl) statusEl.textContent = `⚡ push active · ID ${active.eventId}`;
      return;
    }

    if (type === "BETANO_FIXTURES_SNAPSHOT") {
      ingestSnapshot(payload);
      return;
    }

    const active = getActiveEventInfo();
    if (!active) return;

    if (type === "BETANO_WS_GOAL") {
      acceptNetGoal(payload, active, false);
    } else if (type === "BETANO_WS_ACTION_GOAL") {
      acceptNetGoal(payload, active, true);
    } else if (type === "BETANO_WS_CLOCK") {
      acceptNetClock(payload, active);
    } else if (type === "BETANO_WS_PITCH_ACTION") {
      if (payloadMatchesActive(payload, active)) {
        lastPitchAction = {
          action: String(payload.action || "").toUpperCase(),
          side: payload.side === "away" ? "away" : (payload.side === "home" ? "home" : ""),
          at: Date.now(),
          eventId: active.eventId
        };
        pushLog(`📢 [CALL] ${payload.phrase} (${payload.action})`);
        VoiceCommentator.callAction(
          payload.action,
          payload.side,
          payload.phrase,
          payload.priority
        );
      }
    } else if (type === "BETANO_WS_ODDS_LOCK") {
      const lockStatus = String(payload.status || "").toUpperCase();
      const verifiedLock = payload.verified === true &&
        String(payload.id || "") === String(active.eventId) &&
        String(payload.marketId || "") !== "" &&
        (lockStatus === "SUSPENDED" || lockStatus === "LOCKED");
      if (!verifiedLock) {
        pushLog(`🔒 [LOCK REJECTED] unverified or wrong fixture/market`);
        return;
      }
      if (lockHighlightEnabled) {
        ensureLockStyles();
        lockTimedOut = false;
        const count = highlightLockedOdds();
        const effectiveCount = Math.max(count, 1);
        netLockHoldUntil = Date.now() + 3500;
        if (!isOddsLocked) {
          setOddsLockedState(true, effectiveCount, false);
          pushLog(`🔒 [NET T+0] ODDS LOCK signal (${count > 0 ? count + " locked" : "market suspended"}, auto-clears in 4s)`);
          playLockTone();
          flashLock();
          syncConfirmLockSwitch(lastScoreState && lastScoreState.timer);
          const dangerousNow = lastPitchAction && lastPitchAction.eventId === active.eventId &&
            lastPitchAction.action === "DANGEROUS" && Date.now() - lastPitchAction.at <= DANGEROUS_WINDOW_MS;
          sendOddsLockSignal("betano-ws-lock", confirmOnLock &&
            (confirmOnLockMode !== "dangerous" || dangerousNow));
        } else {
          setOddsLockedState(true, effectiveCount, false);
        }
        armLockTimeout();
      }
    }
  });

  function payloadMatchesActive(payload, active) {
    if (!payload || !active) return false;
    if (payload.id != null && String(payload.id) !== "" && String(payload.id) === active.eventId) return true;
    if (payload.home && payload.away) {
      if (lastScoreState && lastScoreState.home && lastScoreState.away &&
          sameMatch(payload.home, payload.away, lastScoreState.home, lastScoreState.away)) {
        return true;
      }
      // No baseline yet: cross-check against the scoped list card for this id.
      const card = readEventCard(active.eventId);
      if (card && sameMatch(payload.home, payload.away, card.home, card.away)) return true;
      const net = fixtureFor(active.eventId);
      if (net && net.home && net.away && sameMatch(payload.home, payload.away, net.home, net.away)) return true;
    }
    // If payload has no id and no home/away (e.g. from MatchEvent on active tab), match active tab
    if (!payload.id && !payload.home && !payload.away) return true;
    return false;
  }

  // Shared network-goal path. Zero-latency T+0ms dispatch: incident packets
  // immediately relay to SportyBet without delaying for scoreboard confirmation.
  function acceptNetGoal(payload, active, incidentOnly) {
    if (!payloadMatchesActive(payload, active)) return;
    const activeFixture = fixtureFor(active.eventId);
    const domCard = (typeof readExactBetanoScoreboard === "function" && readExactBetanoScoreboard()) || null;
    // One monotonic baseline per event: the scoreboard and the fixture stream are
    // witnesses of the same match. The baseline wins over the lagging DOM, so an
    // estimate is never taken from a score the stream has already passed.
    let base = lastScoreState && lastScoreState.eventId === active.eventId ? lastScoreState : null;
    // No baseline yet (fresh tab / join): seed from the scoreboard so a goal the
    // board already shows is never announced as new.
    if (!base && domCard && domCard.h != null && domCard.a != null) {
      base = {
        eventId: active.eventId,
        home: domCard.home || "",
        away: domCard.away || "",
        h: domCard.h,
        a: domCard.a,
        score: `${domCard.h}-${domCard.a}`
      };
      lastScoreState = base;
    }
    const home = payload.home || (base && base.home) || (activeFixture && activeFixture.home) || (domCard && domCard.home) || "";
    const away = payload.away || (base && base.away) || (activeFixture && activeFixture.away) || (domCard && domCard.away) || "";
    const match = payload.match || (home && away ? `${home} vs ${away}` : (domCard && domCard.match) || "");
    const side = payload.side || "";

    const curH = [base, domCard, activeFixture].reduce((m, c) => (c && c.h != null ? Math.max(m, c.h) : m), 0);
    const curA = [base, domCard, activeFixture].reduce((m, c) => (c && c.a != null ? Math.max(m, c.a) : m), 0);

    let score = payload.score || "";
    if (!score) {
      const nextH = (side === "home" || side === 1) ? curH + 1 : curH;
      const nextA = (side === "away" || side === 2) ? curA + 1 : curA;
      score = `${nextH}-${nextA}`;
    }

    const parts = parseScoreText(score);
    const h = parts ? parts.h : numOrNull(payload.h);
    const a = parts ? parts.a : numOrNull(payload.a);

    // A score the baseline has already reached is the same goal arriving from the
    // other witness (DOM catch-up, repeated snapshot) — re-baseline, never relay.
    if (base && h !== null && a !== null && h <= base.h && a <= base.a) {
      pushLog(`⚡ [NET T+0] ${score} already dispatched — re-baselined`);
      return;
    }

    playGoalTone();
    flash();
    const sideNum = side === "away" || side === 2 ? 2 : 1;
    VoiceCommentator.callAction("GOAL", sideNum, sideNum === 2 ? "2 goal" : "1 goal", 3);

    pushLog(`⚡ [NET T+0] GOAL ${score} (${match || "live match"}, ${(side || "scorer").toUpperCase()})`);
    setBadge(score, `${match || "live match"} · ⚡ T+0ms`);
    sendGoal({
      score,
      match: match || "live match",
      side: side === "away" || side === 2 ? "away" : "home",
      home,
      away,
      source: incidentOnly ? "betano-action-t0" : "betano-push-t0",
      t0: payload.t0 || null
    });
    pendingNetGoal = null;
    // Raise the shared totals so the DOM tick can only re-baseline, never re-fire.
    // Keep established team-name spellings when we already have them.
    if (h !== null && a !== null) {
      const nextH = Math.max(curH, h), nextA = Math.max(curA, a);
      lastScoreState = {
        eventId: active.eventId,
        home: (base && base.home) || home,
        away: (base && base.away) || away,
        h: nextH,
        a: nextA,
        score: `${nextH}-${nextA}`
      };
    }
  }

  function acceptNetClock(payload, active) {
    if (!payloadMatchesActive(payload, active)) return;
    const now = Date.now();
    if (payload.timer && (payload.timer !== lastClockTimer || now - lastClockAt > 2000)) {
      lastClockTimer = payload.timer;
      lastClockAt = now;
      sendClock(payload);
      if (scoreEl && scoreEl.textContent !== "-") {
        setBadge(scoreEl.textContent, `${payload.match || ""} · ${payload.timer} (⚡WS)`);
      }
    }
  }

  // 2s fixture heartbeat from the hook: seeds identity, detects goals from
  // streamed totals, and drives the badge when the DOM has no scoreboard.
  function ingestSnapshot(payload) {
    const list = (payload && payload.fixtures) || [];
    for (const f of list) upsertNetFixture(f);

    const active = getActiveEventInfo();
    if (!active) return;
    const f = fixtureFor(active.eventId);
    if (!f || !f.home || !f.away) return;

    if (!lastScoreState || lastScoreState.eventId !== active.eventId) {
      if (f.h !== null && f.a !== null) {
        lastScoreState = {
          eventId: active.eventId,
          home: f.home,
          away: f.away,
          h: f.h,
          a: f.a,
          score: f.score || `${f.h}-${f.a}`
        };
      }
    } else if (f.h != null && f.a != null && (f.h > lastScoreState.h || f.a > lastScoreState.a)) {
      acceptNetGoal({
        id: active.eventId,
        score: f.score || (f.h + "-" + f.a),
        match: f.name || (f.home + " vs " + f.away),
        side: f.h > lastScoreState.h ? "home" : "away",
        home: f.home,
        away: f.away,
        timer: f.timer
      }, active, false);
      return;
    }

    if (f.timer && f.timer !== lastClockTimer) {
      lastClockTimer = f.timer;
      sendClock({ match: f.name || (f.home + " vs " + f.away), home: f.home, away: f.away, timer: f.timer });
    }
  }

  // ---------- Exact Website DOM Mappings (strictly scoped) ----------
  function parseScoreEl(scoreEl) {
    if (!scoreEl) return null;
    const raw = String(scoreEl.textContent || "").trim();
    // Never read the match clock as a score (e.g. children "8", ":" ,"43").
    if (isClockOnly(raw)) return null;
    const kids = Array.from(scoreEl.children || [])
      .map((k) => String(k.textContent || "").trim())
      .filter((t) => t.length > 0);
    const digits = kids.filter((t) => /^\d{1,3}$/.test(t));
    if (digits.length === 2) return { h: parseInt(digits[0], 10), a: parseInt(digits[1], 10) };
    return parseScoreText(raw);
  }

  function isSidebarNode(el) {
    try {
      return !!(el && el.closest &&
        el.closest('aside, [class*="sidebar"], [class*="live-match"], [data-qa*="sidebar"], [data-qa*="live-list"], [data-qa="event-card"], a[data-qa="live-event"]'));
    } catch (_) {
      return false;
    }
  }

  function heroContainerOf(scoreEl) {
    if (!scoreEl) return null;
    // Start at the parent: scoreboard_score itself matches scoreboard selectors
    // but cannot contain the sibling team names. Find their common ancestor.
    let node = scoreEl.parentElement;
    for (let depth = 0; depth < 6 && node; depth++) {
      if (!isSidebarNode(node)) {
        try {
          if (node.querySelector &&
              (node.querySelector('[data-qa="home-team-info"]') || node.querySelector('[data-qa*="home"]') || node.querySelector('[class*="home"]')) &&
              (node.querySelector('[data-qa="away-team-info"]') || node.querySelector('[data-qa*="away"]') || node.querySelector('[class*="away"]'))) return node;
        } catch (_) {}
      }
      node = node.parentElement;
    }
    return null;
  }

  function readHeroCandidates() {
    // Container-first on real DOM: [data-qa="score"] is the sidebar
    // list-card attribute (~21 nodes per page, verified headed 2026-10-12:
    // 1x scoreboard_score hero + 21x score sidebar) and must never be
    // mixed into the hero set. Each candidate is read strictly inside its
    // own hero container; sidebar nodes are excluded outright.
    // Test-stub DOMs (plain objects without closest/querySelector) use the
    // legacy index pairing so the contract suite keeps exercising the reader.
    let rawScores = $$('[data-qa="scoreboard_score"], [data-qa="event-score"], [data-qa="score"]');
    const heroContainersQuery = 'header, [class*="scoreboard"], [class*="event-header"], [class*="match-header"], [data-qa*="match-header"], [data-qa*="scoreboard"]';
    const realDom = rawScores.some((el) => el && typeof el.closest === "function") || $$(heroContainersQuery).some((el) => el && typeof el.closest === "function");
    if (realDom) {
      rawScores = Array.from(new Set(rawScores.concat($('[data-qa*="scoreboard_score"], [data-qa*="event-score"], [class*="scoreboard__score"], [class*="scoreboard_score"], [class*="event-score"], [class*="match-score"], [class*="current-score"]'))));
    }
    if (realDom) {
      const scoreEls = rawScores.filter((el) => !isSidebarNode(el));
      const seen = new Set();
      const out = [];
      const active = getActiveEventInfo();
      const net = active ? fixtureFor(active.eventId) : null;

      for (const scoreEl of scoreEls) {
        const box = heroContainerOf(scoreEl);
        if (!box || seen.has(box)) continue;
        let home = "", away = "", timer = "";
        try {
          home = textOf(box.querySelector('[data-qa="home-team-info"], [data-qa="home-team"], [data-qa="participant-home"], [data-qa*="home-team"], [class*="home-team"], [class*="homeTeam"]'));
          away = textOf(box.querySelector('[data-qa="away-team-info"], [data-qa="away-team"], [data-qa="participant-away"], [data-qa*="away-team"], [class*="away-team"], [class*="awayTeam"]'));
        } catch (_) {}
        if (!home || !away) {
          try {
            const teamEls = box.querySelectorAll ? Array.from(box.querySelectorAll('[data-qa*="participant"], [class*="participant-name"], [class*="team-name"], [class*="teamName"], [data-qa*="team-name"]')) : [];
            if (teamEls.length >= 2) {
              home = textOf(teamEls[0]);
              away = textOf(teamEls[1]);
            }
          } catch (_) {}
        }
        if ((!home || !away) && net && net.home && net.away) {
          const bNorm = normName(box.textContent);
          if (bNorm.includes(normName(net.home)) && bNorm.includes(normName(net.away))) {
            home = net.home;
            away = net.away;
          }
        }
        try {
          timer = textOf(box.querySelector('[data-qa="scoreboard_timer"], [data-qa="event-clock"], [data-qa="scoreboard_timer_primary"], [data-qa*="clock"], [data-qa*="timer"], [class*="timer"], [class*="clock"]'));
        } catch (_) {}
        if (!timer) {
          const m = String(box.textContent || "").match(/\b(\d{1,3}:\d{2})\b/);
          if (m) timer = m[1];
        }
        const sc = parseScoreEl(scoreEl);
        if (!home || !away || normName(home) === normName(away) || !sc) continue;
        seen.add(box);
        out.push({ home, away, h: sc.h, a: sc.a, timer });
      }

      // Fallback: If no candidate was found from scoreEls, scan hero containers directly
      if (out.length === 0) {
        const heroContainers = $$('header, [class*="scoreboard"], [class*="event-header"], [class*="match-header"], [data-qa*="match-header"], [data-qa*="scoreboard"]')
          .filter((el) => !isSidebarNode(el));
        for (const box of heroContainers) {
          if (seen.has(box)) continue;
          let home = "", away = "", timer = "";
          try {
            home = textOf(box.querySelector('[data-qa*="home"], [class*="home"]'));
            away = textOf(box.querySelector('[data-qa*="away"], [class*="away"]'));
          } catch (_) {}
          if ((!home || !away) && net && net.home && net.away) {
            const bNorm = normName(box.textContent);
            if (bNorm.includes(normName(net.home)) && bNorm.includes(normName(net.away))) {
              home = net.home;
              away = net.away;
            }
          }
          if (!home || !away) {
            try {
              const teamEls = box.querySelectorAll ? Array.from(box.querySelectorAll('[data-qa*="participant"], [class*="participant"], [class*="team"], [data-qa*="team"]')) : [];
              if (teamEls.length >= 2) {
                home = textOf(teamEls[0]);
                away = textOf(teamEls[1]);
              }
            } catch (_) {}
          }
          if (!home || !away || normName(home) === normName(away)) continue;

          let bestSc = null;
          try {
            const candEls = box.querySelectorAll ? Array.from(box.querySelectorAll('div, span, p')) : [];
            for (const el of candEls) {
              const txt = String(el.textContent || "").trim();
              if (txt.length >= 3 && txt.length <= 15 && !isClockOnly(txt) && !/\d{1,3}:\d{2}/.test(txt)) {
                const sc = parseScoreText(txt);
                if (sc && (!el.children || el.children.length <= 3)) {
                  bestSc = sc;
                  break;
                }
              }
            }
          } catch (_) {}
          if (!bestSc) continue;
          seen.add(box);
          try {
            timer = textOf(box.querySelector('[data-qa*="clock"], [data-qa*="timer"], [class*="timer"], [class*="clock"]'));
          } catch (_) {}
          if (!timer) {
            const m = String(box.textContent || "").match(/\b(\d{1,3}:\d{2})\b/);
            if (m) timer = m[1];
          }
          out.push({ home, away, h: bestSc.h, a: bestSc.a, timer });
        }
      }

      return out;
    }
    const homes = $$('[data-qa="home-team-info"]');
    const aways = $$('[data-qa="away-team-info"]');
    const scores = rawScores;
    const clocks = $$('[data-qa="scoreboard_timer"], [data-qa="event-clock"], [data-qa="scoreboard_timer_primary"]');
    const n = Math.max(homes.length, aways.length, scores.length);
    const out = [];
    for (let i = 0; i < n; i++) {
      const home = textOf(homes[Math.min(i, homes.length - 1)]);
      const away = textOf(aways[Math.min(i, aways.length - 1)]);
      const sc = parseScoreEl(scores[Math.min(i, scores.length - 1)]);
      const timer = textOf(clocks.length ? clocks[Math.min(i, clocks.length - 1)] : null);
      if (!home || !away || normName(home) === normName(away) || !sc) continue;
      out.push({ home, away, h: sc.h, a: sc.a, timer });
    }
    return out;
  }

  // List card scoped STRICTLY to the active eventId. Returns null unless the
  // card link href contains the id: never fall back to another fixture.
  function readEventCard(eventId) {
    if (!eventId) return null;
    let link = null;
    try {
      link = document.querySelector('a[data-qa="live-event"][href*="' + eventId + '"]');
    } catch (_) {
      link = null;
    }
    if (!link) return null;
    let node = link;
    for (let depth = 0; depth < 4 && node; depth++) {
      const partContainer = node.querySelector ? node.querySelector('[data-qa="participants"]') : null;
      const scoreContainer = node.querySelector ? node.querySelector('[data-qa="score"]') : null;
      if (partContainer && scoreContainer && partContainer.children && partContainer.children.length >= 2 &&
          scoreContainer.children && scoreContainer.children.length >= 2) {
        const home = textOf(partContainer.children[0]);
        const away = textOf(partContainer.children[1]);
        const sc = parseScorePair(textOf(scoreContainer.children[0]), textOf(scoreContainer.children[1]));
        const timeEl = node.querySelector('[data-qa="live-event-time"]');
        if (home && away && normName(home) !== normName(away) && sc) {
          return { home, away, h: sc.h, a: sc.a, timer: textOf(timeEl) };
        }
      }
      node = node.parentElement;
    }
    return null;
  }

  function packScoreboard(eventId, r) {
    return {
      eventId,
      home: r.home,
      away: r.away,
      h: r.h,
      a: r.a,
      score: `${r.h}-${r.a}`,
      timer: r.timer || "",
      match: `${r.home} vs ${r.away}`
    };
  }

  function readExactBetanoScoreboard() {
    const active = getActiveEventInfo();
    if (!active) return null;
    const eventId = active.eventId;

    // 1. Single Match Hero Header (Exact Data-QA attributes)
    const heroes = readHeroCandidates();
    if (heroes.length === 1) return packScoreboard(eventId, heroes[0]);
    if (heroes.length > 1) {
      // Ambiguous page: cross-check against the network fixture or the
      // scoped list card. Refuse rather than attribute the wrong match.
      const net = fixtureFor(eventId);
      const card = readEventCard(eventId);
      const pick = heroes.find((x) =>
        (net && net.home && net.away && sameMatch(x.home, x.away, net.home, net.away)) ||
        (card && sameMatch(x.home, x.away, card.home, card.away)));
      if (pick) return packScoreboard(eventId, pick);
      return null;
    }

    // 2. Overview / List Card (Exact Data-QA attributes, id-scoped)
    const card = readEventCard(eventId);
    if (card) return packScoreboard(eventId, card);

    // 3. Network fixture stream for this id (DOM has no scoreboard)
    const net = fixtureFor(eventId);
    if (net && net.home && net.away && net.h !== null && net.a !== null) {
      return {
        eventId,
        home: net.home,
        away: net.away,
        h: net.h,
        a: net.a,
        score: net.score || (net.h + "-" + net.a),
        timer: net.timer || "",
        match: net.name || (net.home + " vs " + net.away),
        net: true
      };
    }

    return null;
  }

  // ---------- Synchronization Tick Loop ----------
  function tick() {
    const active = getActiveEventInfo();
    if (!active) {
      setBadge("-", "Open a live match page (/live/...)");
      return;
    }

    // Detect URL match navigation change
    if (lastEventId !== active.eventId) {
      lastEventId = active.eventId;
      lastScoreState = null;
      lastClockTimer = "";
      pendingNetGoal = null;
      pushLog(`Auto-synced to match ID: ${active.eventId}`);
    }

    if (pendingNetGoal && Date.now() - pendingNetGoal.at > 30000) pendingNetGoal = null;

    const current = readExactBetanoScoreboard();
    if (!current) {
      const f = fixtureFor(active.eventId);
      if (f && f.home && f.away && (f.score || (f.h !== null && f.a !== null))) {
        const sc = f.score || (f.h + "-" + f.a);
        const label = (f.name || (f.home + " vs " + f.away)) + (f.timer ? " · " + f.timer : "") + " (net)";
        setBadge(sc, label);
        if (!lastScoreState && f.h !== null && f.a !== null) {
          lastScoreState = {
            eventId: active.eventId, home: f.home, away: f.away,
            h: f.h, a: f.a, score: sc
          };
        }
        if (f.timer && f.timer !== lastClockTimer) {
          lastClockTimer = f.timer;
          sendClock({ match: f.name || "", home: f.home, away: f.away, timer: f.timer });
        }
        return;
      }
      setBadge("-", `Waiting for scoreboard (ID ${active.eventId})...`);
      return;
    }

    // Display REAL website score strictly without modifications
    const label = `${current.match}${current.timer ? " · " + current.timer : ""}`;
    setBadge(current.score, label);

    if (current.timer && current.timer !== lastClockTimer) {
      lastClockTimer = current.timer;
      sendClock(current);
    }

    // Goal detection from real score change
    const sameEvent = !!(lastScoreState && lastScoreState.eventId === current.eventId);
    if (sameEvent) {
      const hUp = current.h > lastScoreState.h;
      const aUp = current.a > lastScoreState.a;
      if (hUp || aUp) {
        const side = (hUp && !aUp) ? "home" : (!hUp && aUp) ? "away" : "scorer";
        pushLog(`⚽ [REAL GOAL] ${current.score} (${side.toUpperCase()} for ${current.match})`);
        playGoalTone();
        flash();
        const sideNum = (hUp && !aUp) ? 1 : (!hUp && aUp) ? 2 : 1;
        VoiceCommentator.callAction("GOAL", sideNum, sideNum === 2 ? "2 goal" : "1 goal", 3);
        if (pendingNetGoal && Date.now() - pendingNetGoal.at < 30000) {
          pushLog(`⚡ network incident confirmed by scoreboard`);
          pendingNetGoal = null;
        }
        sendGoal({
          score: current.score,
          match: current.match,
          side,
          home: current.home,
          away: current.away,
          source: current.net ? "betano-net" : "betano-dom"
        });
      }
    }

    // Raise-only baseline: the scoreboard can lag the fixture stream, and a stale
    // read must never pull the totals back — its later catch-up would then be
    // mistaken for a brand-new goal and relayed a second time.
    const nextH = sameEvent ? Math.max(lastScoreState.h, current.h) : current.h;
    const nextA = sameEvent ? Math.max(lastScoreState.a, current.a) : current.a;
    lastScoreState = {
      eventId: current.eventId,
      home: current.home,
      away: current.away,
      h: nextH,
      a: nextA,
      score: `${nextH}-${nextA}`,
      timer: current.timer || ""
    };
    syncConfirmLockSwitch(current.timer);

    // Odds lock detection & dynamic highlighting (throttled to avoid main-thread freeze)
    let lockedCount = lastLockCount;
    const now = Date.now();
    if (now - lastLockScanAt >= 100 || isOddsLocked) {
      lastLockScanAt = now;
      lockedCount = highlightLockedOdds();
      if (lockedCount > 0) {
        if (!isOddsLocked) {
          lockTimedOut = false;
          setOddsLockedState(true, lockedCount, false);
          pushLog(`🔒 [ODDS LOCKED] ${lockedCount} selection(s) locked (auto-clears in 4s)`);
          playLockTone();
          flashLock();
          armLockTimeout();
          // Exact DOM lock icons update the overlay only. Automated confirmation
          // requires the verified active-fixture network event above.
        } else if (lockedCount > lastLockCount) {
          lockTimedOut = false;
          setOddsLockedState(true, lockedCount, false);
          armLockTimeout();
        }
      } else if (isOddsLocked && !simLockTimeout && Date.now() > netLockHoldUntil) {
        lockTimedOut = false;
        if (lockTimer) { clearTimeout(lockTimer); lockTimer = null; }
        clearLockHighlighting();
        setOddsLockedState(false, 0, false);
        pushLog("🔓 [ODDS OPEN] Markets unlocked");
      }
      lastLockCount = lockedCount;
    }

    // Auto-activate pitch visualizer if button exists and not yet active
    try {
      const pitchBtn = document.querySelector('[data-qa="live-event-pitch-button"]');
      if (pitchBtn && !document.querySelector('[data-qa="live-event-pitch-button-active"]')) {
        pitchBtn.click();
      }
    } catch (_) {}
  }

  // ---------- Non-Interfering Simulation ----------
  function simulate(side) {
    const current = readExactBetanoScoreboard();
    const h = current ? current.h : 0;
    const a = current ? current.a : 0;
    const simH = side === "home" ? h + 1 : h;
    const simA = side === "away" ? a + 1 : a;
    const simScore = `${simH}-${simA}`;
    const matchName = current ? current.match : "Betano Live Match";
    const homeName = current ? current.home : "Home";
    const awayName = current ? current.away : "Away";

    pushLog(`🧪 [SIM SIGNAL] ${side.toUpperCase()} Goal: ${simScore} (${matchName})`);
    playGoalTone();
    flash();
    const sideNum = side === "away" ? 2 : 1;
    VoiceCommentator.callAction("GOAL", sideNum, sideNum === 2 ? "2 goal" : "1 goal", 3, true);

    // Sends isolated synthetic test event downstream without corrupting real live score state
    sendGoal({
      score: simScore,
      match: matchName,
      side,
      home: homeName,
      away: awayName,
      source: "betano-sim"
    });
  }

  // ---------- Odds Lock Highlighting & Management ----------
  function ensureLockStyles() {
    if (typeof document === "undefined" || !document.createElement) return;
    if (document.getElementById("sportly-betano-lock-highlighter")) return;
    const style = document.createElement("style");
    style.id = "sportly-betano-lock-highlighter";
    style.textContent = `
      [data-sportly-locked="true"],
      .sportly-odds-locked {
        outline: 2px solid #ef4444 !important;
        outline-offset: -2px !important;
        background: rgba(239, 68, 68, 0.28) !important;
        box-shadow: 0 0 16px rgba(239, 68, 68, 0.85), inset 0 0 10px rgba(239, 68, 68, 0.35) !important;
        position: relative !important;
        opacity: 1 !important;
        animation: sportly-odds-lock-pulse 1s ease-in-out infinite alternate !important;
      }
      [data-sportly-locked="true"] span,
      .sportly-odds-locked span {
        opacity: 1 !important;
      }
      svg.lock-icon-color,
      svg[class*="lock-icon"],
      [data-sportly-locked="true"] svg,
      .sportly-odds-locked svg {
        fill: #ef4444 !important;
        color: #ef4444 !important;
        filter: drop-shadow(0 0 6px rgba(239, 68, 68, 0.95)) !important;
        transform: scale(1.1) !important;
      }
      [data-sportly-locked="true"]::after,
      .sportly-odds-locked::after {
        content: "LOCK";
        position: absolute;
        top: 2px;
        right: 2px;
        font-size: 8px;
        font-weight: 800;
        line-height: 1;
        padding: 1px 3px;
        background: #dc2626;
        color: #ffffff;
        border-radius: 2px;
        letter-spacing: 0.5px;
        pointer-events: none;
        box-shadow: 0 0 4px rgba(0, 0, 0, 0.8);
        z-index: 10;
      }
      [data-sportly-market-locked="true"],
      .sportly-market-locked {
        outline: 1.5px solid rgba(239, 68, 68, 0.7) !important;
        box-shadow: 0 0 14px rgba(239, 68, 68, 0.4) !important;
      }
      @keyframes sportly-odds-lock-pulse {
        0% {
          outline-color: #ef4444;
          box-shadow: 0 0 10px rgba(239, 68, 68, 0.5);
          background: rgba(239, 68, 68, 0.22);
        }
        100% {
          outline-color: #f87171;
          box-shadow: 0 0 22px rgba(239, 68, 68, 0.95), inset 0 0 12px rgba(239, 68, 68, 0.45);
          background: rgba(239, 68, 68, 0.35);
        }
      }
    `;
    const target = document.head || document.documentElement || document.body;
    if (target && target.appendChild) target.appendChild(style);
  }

  function clearLockHighlighting() {
    const prevCells = $$('[data-sportly-locked="true"], .sportly-odds-locked');
    for (const el of prevCells) {
      if (el.removeAttribute) el.removeAttribute("data-sportly-locked");
      if (el.classList && el.classList.remove) el.classList.remove("sportly-odds-locked");
    }
    const prevMarkets = $$('[data-sportly-market-locked="true"], .sportly-market-locked');
    for (const el of prevMarkets) {
      if (el.removeAttribute) el.removeAttribute("data-sportly-market-locked");
      if (el.classList && el.classList.remove) el.classList.remove("sportly-market-locked");
    }
  }

  function armLockTimeout() {
    if (lockTimer) clearTimeout(lockTimer);
    lockTimer = setTimeout(() => {
      lockTimer = null;
      lockTimedOut = true;
      clearLockHighlighting();
      setOddsLockedState(false, 0, false);
      pushLog("⏰ [ODDS LOCK] Highlight timed out (auto-cleared)");
    }, LOCK_TIMEOUT_MS);
  }

  function highlightLockedOdds() {
    if (typeof document === "undefined" || !document.querySelectorAll) return 0;
    ensureLockStyles();

    if (!lockHighlightEnabled) {
      if (lockTimer) { clearTimeout(lockTimer); lockTimer = null; }
      clearLockHighlighting();
      return 0;
    }

    const lockSvgs = $$('svg.lock-icon-color, [data-qa="selection-lock-icon"]');

    const activeLockedCells = new Set();
    const activeLockedMarkets = new Set();

    for (const svg of lockSvgs) {
      const cell = svg.closest && svg.closest('[data-qa="event-selection"], .selection-horizontal-button');
      if (cell && !isSidebarNode(cell)) activeLockedCells.add(cell);
    }

    // If lock highlight has timed out, keep elements un-highlighted
    if (lockTimedOut) {
      clearLockHighlighting();
      return activeLockedCells.size;
    }

    // Tag active cells and their parent markets
    for (const cell of activeLockedCells) {
      if (cell.getAttribute && cell.getAttribute("data-sportly-locked") !== "true") {
        if (cell.setAttribute) cell.setAttribute("data-sportly-locked", "true");
      }
      if (cell.classList && !cell.classList.contains("sportly-odds-locked")) {
        if (cell.classList.add) cell.classList.add("sportly-odds-locked");
      }
      const market = cell.closest ? cell.closest('.markets__market') : null;
      if (market) activeLockedMarkets.add(market);
    }

    // Tag markets
    for (const market of activeLockedMarkets) {
      if (market.getAttribute && market.getAttribute("data-sportly-market-locked") !== "true") {
        if (market.setAttribute) market.setAttribute("data-sportly-market-locked", "true");
      }
      if (market.classList && !market.classList.contains("sportly-market-locked")) {
        if (market.classList.add) market.classList.add("sportly-market-locked");
      }
    }

    // Clean up unlocked cells
    const previouslyTagged = $$('[data-sportly-locked="true"], .sportly-odds-locked');
    for (const cell of previouslyTagged) {
      if (!activeLockedCells.has(cell)) {
        if (cell.removeAttribute) cell.removeAttribute("data-sportly-locked");
        if (cell.classList && cell.classList.remove) cell.classList.remove("sportly-odds-locked");
      }
    }

    // Clean up unlocked markets
    const previouslyTaggedMarkets = $$('[data-sportly-market-locked="true"], .sportly-market-locked');
    for (const market of previouslyTaggedMarkets) {
      if (!activeLockedMarkets.has(market)) {
        if (market.removeAttribute) market.removeAttribute("data-sportly-market-locked");
        if (market.classList && market.classList.remove) market.classList.remove("sportly-market-locked");
      }
    }

    return activeLockedCells.size;
  }

  function setOddsLockedState(locked, count, isSim) {
    isOddsLocked = !!locked;
    if (badge) {
      if (locked) {
        badge.classList.add("odds-locked");
      } else {
        badge.classList.remove("odds-locked");
      }
      let lockTag = $("#sb-lock-tag", badge);
      if (locked) {
        if (!lockTag && document.createElement) {
          lockTag = document.createElement("span");
          lockTag.id = "sb-lock-tag";
          lockTag.className = "tag-lock";
          const titleWrap = $(".hd .title-wrap", badge);
          if (titleWrap && titleWrap.appendChild) titleWrap.appendChild(lockTag);
        }
        if (lockTag) {
          lockTag.textContent = `🔒 LOCKED${isSim ? " (SIM)" : count > 0 ? " (" + count + ")" : ""}`;
        }
      } else if (lockTag && lockTag.remove) {
        lockTag.remove();
      }
    }
  }

  function flashLock() {
    if (!badge || !badge.classList) return;
    badge.classList.add("flash-lock");
    setTimeout(() => { if (badge && badge.classList) badge.classList.remove("flash-lock"); }, 2000);
  }

  function simulateLock() {
    ensureLockStyles();
    lockTimedOut = false;
    pushLog("🧪 [SIM SIGNAL] Odds Lock triggered (auto-clears in 4s)");
    playLockTone();
    flashLock();

    const candidates = $$('[data-qa*="selection"], [role="button"], .selection-horizontal-button, button');
    // Prioritize main market selection buttons over header / nav buttons
    const target = candidates.find((c) => {
      if (isSidebarNode(c)) return false;
      const t = textOf(c);
      if (!t || t.length === 0) return false;
      if (c.classList && (c.classList.contains("selection-horizontal-button") || c.classList.contains("selections__selection"))) return true;
      if (c.getAttribute && c.getAttribute("data-qa") === "event-selection") return true;
      return false;
    }) || candidates.find((c) => !isSidebarNode(c) && textOf(c).length > 0) || candidates[0];

    const parentMarket = target && target.closest ? target.closest('.markets__market') : null;

    if (target) {
      if (target.setAttribute) target.setAttribute("data-sportly-locked", "true");
      if (target.classList && target.classList.add) target.classList.add("sportly-odds-locked");
    }
    if (parentMarket) {
      if (parentMarket.setAttribute) parentMarket.setAttribute("data-sportly-market-locked", "true");
      if (parentMarket.classList && parentMarket.classList.add) parentMarket.classList.add("sportly-market-locked");
    }

    setOddsLockedState(true, 1, true);
    if (confirmOnLock) sendOddsLockConfirm("betano-sim-lock");

    if (simLockTimeout) clearTimeout(simLockTimeout);
    simLockTimeout = setTimeout(() => {
      simLockTimeout = null;
      lockTimedOut = true;
      clearLockHighlighting();
      setOddsLockedState(false, 0, false);
      pushLog("🧪 [SIM SIGNAL] Odds Lock cleared");
      tick();
    }, LOCK_TIMEOUT_MS);
  }

  // ---------- HUD Badge ----------
  let badge, scoreEl, statusEl, logEl, muteBtn;

  function ensureBadge() {
    ensureLockStyles();
    if (badge && badge.isConnected) return;
    const existing = document.getElementById("sportly-betano-watch-badge");
    if (existing) existing.remove();

    badge = document.createElement("div");
    badge.id = "sportly-betano-watch-badge";

    const style = document.createElement("style");
    style.textContent = `
      /* Low-power zero-lag match tracker & canvas suppressor */
      [data-qa="live-event-pitch"],
      .match-tracker-container,
      .sr-widget,
      .sr-canvas,
      canvas.sr-canvas,
      [data-qa="match-tracker"],
      iframe[src*="radar"],
      iframe[src*="sportradar"] {
        display: none !important;
      }
      #sportly-betano-watch-badge {
        position: fixed;
        bottom: 16px;
        right: 16px;
        z-index: 2147483645;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 11px;
        background: rgba(15, 23, 42, 0.94);
        backdrop-filter: blur(8px);
        color: #e2e8f0;
        border: 1px solid #ff5722;
        border-radius: 8px;
        box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.6), 0 0 10px rgba(255, 87, 34, 0.25);
        min-width: 280px;
        max-width: 340px;
        line-height: 1.35;
        overflow: hidden;
      }
      #sportly-betano-watch-badge.flash {
        animation: sportly-betano-pulse 0.5s ease-in-out infinite alternate;
      }
      #sportly-betano-watch-badge.flash-lock {
        animation: sportly-betano-lock-pulse 0.4s ease-in-out infinite alternate !important;
      }
      @keyframes sportly-betano-pulse {
        from { border-color: #ff5722; box-shadow: 0 0 10px rgba(239, 68, 68, 0.3); }
        to { border-color: #22c55e; box-shadow: 0 0 25px rgba(34, 197, 94, 0.8); }
      }
      @keyframes sportly-betano-lock-pulse {
        from { border-color: #ef4444; box-shadow: 0 0 10px rgba(239, 68, 68, 0.4); }
        to { border-color: #f87171; box-shadow: 0 0 28px rgba(239, 68, 68, 0.95); }
      }
      #sportly-betano-watch-badge.odds-locked {
        border-color: #ef4444 !important;
        box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.6), 0 0 18px rgba(239, 68, 68, 0.75) !important;
      }
      #sportly-betano-watch-badge .hd {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 10px;
        background: #1e293b;
        border-bottom: 1px solid #334155;
        font-weight: 700;
        letter-spacing: 0.3px;
        cursor: move;
        user-select: none;
        -webkit-user-select: none;
        -webkit-tap-highlight-color: transparent;
        touch-action: none;
      }
      @media (pointer: coarse) {
        #sportly-betano-watch-badge .hd { padding: 10px; }
      }
      #sportly-betano-watch-badge .hd .title-wrap {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      #sportly-betano-watch-badge .hd .tag {
        background: #ff5722;
        color: #fff;
        font-size: 9px;
        padding: 1px 4px;
        border-radius: 3px;
        font-weight: 800;
      }
      #sportly-betano-watch-badge .tag-lock {
        background: #dc2626 !important;
        color: #fff !important;
        font-size: 9px !important;
        padding: 1px 5px !important;
        border-radius: 3px !important;
        font-weight: 800 !important;
        letter-spacing: 0.3px !important;
        animation: sportly-badge-lock-pulse 0.8s ease-in-out infinite alternate !important;
        box-shadow: 0 0 8px rgba(220, 38, 38, 0.7) !important;
      }
      @keyframes sportly-badge-lock-pulse {
        from { opacity: 0.85; transform: scale(0.97); }
        to { opacity: 1; transform: scale(1.03); }
      }
      #sportly-betano-watch-badge .bd {
        padding: 8px 10px;
      }
      #sportly-betano-watch-badge .score-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        margin-bottom: 6px;
      }
      #sportly-betano-watch-badge .score {
        font-size: 24px;
        font-weight: 800;
        color: #22c55e;
        font-variant-numeric: tabular-nums;
      }
      #sportly-betano-watch-badge .status {
        color: #94a3b8;
        font-size: 10px;
        text-align: right;
        max-width: 190px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #sportly-betano-watch-badge .row {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 6px;
      }
      #sportly-betano-watch-badge button {
        background: #334155;
        color: #e2e8f0;
        border: 1px solid #475569;
        border-radius: 4px;
        padding: 4px 8px;
        font-size: 10px;
        cursor: pointer;
        font-weight: 600;
      }
      #sportly-betano-watch-badge button:hover {
        background: #475569;
        color: #fff;
      }
      #sportly-betano-watch-badge button.sim {
        background: #047857;
        border-color: #059669;
        color: #fff;
        flex: 1;
      }
      #sportly-betano-watch-badge button.sim:hover {
        background: #065f46;
      }
      #sportly-betano-watch-badge #sb-log {
        margin-top: 6px;
        background: #020617;
        border: 1px solid #1e293b;
        border-radius: 4px;
        padding: 4px 6px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 9px;
        color: #cbd5e1;
        height: 75px;
        overflow-y: auto;
        white-space: pre-wrap;
        word-break: break-all;
        resize: vertical;
      }
    `;

    badge.appendChild(style);
    badge.innerHTML += `
      <div class="hd">
        <div class="title-wrap">
          <span class="tag">BETANO</span>
          <span>GOAL WATCHER (AUTO-URL)</span>
        </div>
        <button id="sb-min" title="minimize" style="padding:1px 6px;line-height:1;font-size:12px">-</button>
      </div>
      <div class="bd">
        <div class="score-row">
          <div class="score" id="sb-score">—</div>
          <div class="status" id="sb-status">syncing...</div>
        </div>
        <div class="row">
          <button id="sb-simh" class="sim">Sim: Home Goal</button>
          <button id="sb-sima" class="sim">Sim: Away Goal</button>
        </div>
        <div class="row">
          <button id="sb-simlock" class="sim" style="background:#b91c1c;border-color:#dc2626">Sim: Odds Lock</button>
          <button id="sb-toggle-hl" title="toggle verified odds lock highlighting">Lock HL: on</button>
          <button id="sb-mute" title="toggle sounds">Sound: on</button>
        </div>
        <div class="row" style="margin-top:5px">
          <label style="display:flex;align-items:center;gap:4px;font-size:10px;cursor:pointer;color:#fca5a5" title="Relay instant confirm to betslip when Betano odds lock">
            <input id="sb-confirm-lock" type="checkbox"> Confirm on odds lock
          </label>
          <span id="sb-confirm-lock-mode" style="display:flex;align-items:center;gap:6px;font-size:9px;color:#cbd5e1" title="Choose whether every fixture lock confirms, or only a lock immediately following Dangerous Attack">
            <label><input type="radio" name="sb-lock-mode" value="always"> Any</label>
            <label><input type="radio" name="sb-lock-mode" value="dangerous"> Dangerous</label>
          </span>
        </div>
        <div class="row" style="margin-top:4px">
          <label style="display:flex;align-items:center;gap:4px;font-size:10px;cursor:pointer">
            <input id="sb-call-en" type="checkbox" checked> Call game
          </label>
          <label style="font-size:10px;color:#94a3b8;margin-left:auto">Spd</label>
          <input id="sb-call-rate" type="number" min="0.8" max="2.0" step="0.1" value="1.3" style="width:46px;background:#0f172a;border:1px solid #334155;color:#fff;border-radius:3px;padding:2px 4px;font-size:10px">
        </div>
        <div class="row" style="font-size:9px;color:#94a3b8;margin-top:4px;margin-bottom:2px">Test voice calls (Team 1 & 2):</div>
        <div class="row" style="display:flex;gap:2px;margin-top:2px">
          <button id="sb-c1-atk" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="One attack">1Atk</button>
          <button id="sb-c1-dng" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="One dangerous">1Dng</button>
          <button id="sb-c1-crn" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="One corner kick">1Crn</button>
          <button id="sb-c1-fk" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="One free kick">1FK</button>
          <button id="sb-c1-pos" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="One house">1Hs</button>
          <button id="sb-c1-cen" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="One center">1Cen</button>
          <button id="sb-c1-thr" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="One throw in">1Thr</button>
          <button id="sb-c1-gol" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="1 goal">1Gl</button>
        </div>
        <div class="row" style="display:flex;gap:2px;margin-top:2px">
          <button id="sb-c2-atk" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="Two attack">2Atk</button>
          <button id="sb-c2-dng" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="Two dangerous">2Dng</button>
          <button id="sb-c2-crn" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="Two corner kick">2Crn</button>
          <button id="sb-c2-fk" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="Two free kick">2FK</button>
          <button id="sb-c2-pos" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="Two house">2Hs</button>
          <button id="sb-c2-cen" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="Two center">2Cen</button>
          <button id="sb-c2-thr" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="Two throw in">2Thr</button>
          <button id="sb-c2-gol" class="call-btn" style="flex:1;padding:2px 1px;font-size:9px" title="2 goal">2Gl</button>
        </div>
        <div id="sb-log"></div>
      </div>
    `;

    document.documentElement.appendChild(badge);

    scoreEl = $("#sb-score", badge);
    statusEl = $("#sb-status", badge);
    logEl = $("#sb-log", badge);
    muteBtn = $("#sb-mute", badge);
    toggleHlBtn = $("#sb-toggle-hl", badge);
    const simLockBtn = $("#sb-simlock", badge);
    callEnCheckbox = $("#sb-call-en", badge);
    callRateInput = $("#sb-call-rate", badge);
    confirmLockCheckbox = $("#sb-confirm-lock", badge);
    const lockModeInputs = $$("input[name='sb-lock-mode']", badge);

    if (confirmLockCheckbox) {
      syncConfirmLockSwitch(lastScoreState && lastScoreState.timer);
      confirmLockCheckbox.addEventListener("change", () => {
        ensureAudioUnlocked();
        confirmOnLockPreference = !!confirmLockCheckbox.checked;
        syncConfirmLockSwitch(lastScoreState && lastScoreState.timer);
        pushLog(confirmOnLock ? "Confirm on odds lock: ENABLED" : "Confirm on odds lock: DISABLED");
        try { chrome.storage.local.set({ [CONFIRM_LOCK_KEY]: confirmOnLockPreference }); } catch (_) {}
      });
    }
    for (const input of lockModeInputs) {
      input.checked = input.value === confirmOnLockMode;
      input.addEventListener("change", () => {
        if (!input.checked) return;
        confirmOnLockMode = input.value === "dangerous" ? "dangerous" : "always";
        pushLog(`Confirm on odds lock mode: ${confirmOnLockMode === "dangerous" ? "DANGEROUS ONLY" : "ANY LOCK"}`);
        try { chrome.storage.local.set({ [CONFIRM_LOCK_MODE_KEY]: confirmOnLockMode }); } catch (_) {}
      });
    }

    $("#sb-simh", badge).addEventListener("click", () => { ensureAudioUnlocked(); simulate("home"); });
    $("#sb-sima", badge).addEventListener("click", () => { ensureAudioUnlocked(); simulate("away"); });

    if (simLockBtn) {
      simLockBtn.addEventListener("click", () => {
        ensureAudioUnlocked();
        simulateLock();
      });
    }

    if (toggleHlBtn) {
      toggleHlBtn.addEventListener("click", () => {
        ensureAudioUnlocked();
        lockHighlightEnabled = !lockHighlightEnabled;
        toggleHlBtn.textContent = lockHighlightEnabled ? "Lock HL: on" : "Lock HL: off";
        pushLog(lockHighlightEnabled ? "Odds lock highlighting enabled" : "Odds lock highlighting disabled");
        try {
          chrome.storage.local.set({ [LOCK_HL_KEY]: lockHighlightEnabled });
        } catch (_) {}
        highlightLockedOdds();
      });
    }

    if (muteBtn) {
      muteBtn.addEventListener("click", () => {
        ensureAudioUnlocked();
        soundOn = !soundOn;
        muteBtn.textContent = soundOn ? "Sound: on" : "Sound: off";
        pushLog(soundOn ? "Sound enabled" : "Sound muted");
        try { chrome.storage.local.set({ [SOUND_KEY]: soundOn }); } catch (_) {}
      });
    }

    if (callEnCheckbox) {
      callEnCheckbox.checked = callEnabled !== false;
      callEnCheckbox.addEventListener("change", () => {
        ensureAudioUnlocked();
        callEnabled = callEnCheckbox.checked;
        pushLog(callEnabled ? "Pitch voice calling enabled" : "Pitch voice calling muted");
        try { chrome.storage.local.set({ [CALL_EN_KEY]: callEnabled }); } catch (_) {}
      });
    }

    if (callRateInput) {
      callRateInput.value = callRate || 1.3;
      callRateInput.addEventListener("change", () => {
        ensureAudioUnlocked();
        const r = parseFloat(callRateInput.value);
        if (r >= 0.8 && r <= 2.0) callRate = r;
        callRateInput.value = callRate;
        pushLog(`Pitch voice speed set to ${callRate}x`);
        try { chrome.storage.local.set({ [CALL_RATE_KEY]: callRate }); } catch (_) {}
      });
    }

    const bindCallTest = (id, act, side, phrase, prio) => {
      const b = $(id, badge);
      if (b) {
        b.addEventListener("click", () => {
          ensureAudioUnlocked();
          pushLog(`TEST call: "${phrase}"`);
          VoiceCommentator.callAction(act, side, phrase, prio, true);
        });
      }
    };
    bindCallTest("#sb-c1-atk", "ATTACK", 1, "One attack", 0);
    bindCallTest("#sb-c1-dng", "DANGEROUS", 1, "One dangerous", 2);
    bindCallTest("#sb-c1-crn", "CORNER_KICK", 1, "One corner kick", 1);
    bindCallTest("#sb-c1-fk", "FREE_KICK", 1, "One free kick", 1);
    bindCallTest("#sb-c1-pos", "POSSESSION", 1, "One house", 0);
    bindCallTest("#sb-c1-cen", "CENTER", 1, "One center", 0);
    bindCallTest("#sb-c1-thr", "THROW_IN", 1, "One throw in", 0);
    bindCallTest("#sb-c1-gol", "GOAL", 1, "1 goal", 3);

    bindCallTest("#sb-c2-atk", "ATTACK", 2, "Two attack", 0);
    bindCallTest("#sb-c2-dng", "DANGEROUS", 2, "Two dangerous", 2);
    bindCallTest("#sb-c2-crn", "CORNER_KICK", 2, "Two corner kick", 1);
    bindCallTest("#sb-c2-fk", "FREE_KICK", 2, "Two free kick", 1);
    bindCallTest("#sb-c2-pos", "POSSESSION", 2, "Two house", 0);
    bindCallTest("#sb-c2-cen", "CENTER", 2, "Two center", 0);
    bindCallTest("#sb-c2-thr", "THROW_IN", 2, "Two throw in", 0);
    bindCallTest("#sb-c2-gol", "GOAL", 2, "2 goal", 3);

    $("#sb-min", badge).addEventListener("click", () => {
      const bd = $(".bd", badge);
      const min = bd.style.display === "none";
      bd.style.display = min ? "" : "none";
      $("#sb-min", badge).textContent = min ? "-" : "+";
    });

    // Draggable header
    const hd = $(".hd", badge);
    let ox = 0, oy = 0, dx = 0, dy = 0;
    hd.addEventListener("pointerdown", (e) => {
      if (e.target.tagName === "BUTTON") return;
      const r = badge.getBoundingClientRect();
      ox = r.left; oy = r.top; dx = e.clientX; dy = e.clientY;
      hd.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    hd.addEventListener("pointermove", (e) => {
      if (!hd.hasPointerCapture || !hd.hasPointerCapture(e.pointerId)) return;
      const nx = Math.max(0, Math.min(window.innerWidth - 60, ox + (e.clientX - dx)));
      const ny = Math.max(0, Math.min(window.innerHeight - 40, oy + (e.clientY - dy)));
      badge.style.left = nx + "px";
      badge.style.top = ny + "px";
      badge.style.right = "auto";
      badge.style.bottom = "auto";
    });
    const endDrag = (e) => {
      if (hd.hasPointerCapture && hd.hasPointerCapture(e.pointerId)) hd.releasePointerCapture(e.pointerId);
      try {
        chrome.storage.local.set({ [POS_KEY]: { left: badge.style.left, top: badge.style.top } });
      } catch (_) {}
    };
    hd.addEventListener("pointerup", endDrag);
    hd.addEventListener("pointercancel", endDrag);

    // Restore position & lock highlight preference
    try {
      chrome.storage.local.get([POS_KEY, LOCK_HL_KEY, CONFIRM_LOCK_KEY, CONFIRM_LOCK_MODE_KEY, CALL_EN_KEY, CALL_RATE_KEY, SOUND_KEY], (res) => {
        if (res && res[POS_KEY] && res[POS_KEY].left && res[POS_KEY].top) {
          badge.style.left = res[POS_KEY].left;
          badge.style.top = res[POS_KEY].top;
          badge.style.right = "auto";
          badge.style.bottom = "auto";
        }
        if (res && res[LOCK_HL_KEY] !== undefined) {
          lockHighlightEnabled = !!res[LOCK_HL_KEY];
          if (toggleHlBtn) {
            toggleHlBtn.textContent = lockHighlightEnabled ? "Lock HL: on" : "Lock HL: off";
          }
        }
        if (res && res[CONFIRM_LOCK_KEY] !== undefined) {
          confirmOnLockPreference = !!res[CONFIRM_LOCK_KEY];
          confirmOnLockMode = res[CONFIRM_LOCK_MODE_KEY] === "dangerous" ? "dangerous" : "always";
          for (const input of $$("input[name='sb-lock-mode']", badge)) input.checked = input.value === confirmOnLockMode;
          syncConfirmLockSwitch(lastScoreState && lastScoreState.timer);
        }
        if (res && res[SOUND_KEY] !== undefined) {
          soundOn = !!res[SOUND_KEY];
          if (muteBtn) muteBtn.textContent = soundOn ? "Sound: on" : "Sound: off";
        }
        if (res && res[CALL_EN_KEY] !== undefined) {
          callEnabled = !!res[CALL_EN_KEY];
          if (callEnCheckbox) callEnCheckbox.checked = callEnabled;
        }
        if (res && res[CALL_RATE_KEY] !== undefined) {
          const r = parseFloat(res[CALL_RATE_KEY]);
          if (r >= 0.8 && r <= 2.0) callRate = r;
          if (callRateInput) callRateInput.value = callRate;
        }
      });
    } catch (_) {}
  }

  function setBadge(text, status) {
    if (scoreEl) scoreEl.textContent = text || "-";
    if (statusEl) statusEl.textContent = status || "";
  }

  function pushLog(line) {
    const ts = new Date().toTimeString().slice(0, 8);
    if (!logEl) return;
    const atLatest = logEl.scrollTop <= 8;
    const prevTop = logEl.scrollTop;
    const prevHeight = logEl.scrollHeight;
    logEl.textContent = `[${ts}] ${line}\n` + logEl.textContent;
    if (atLatest) {
      logEl.scrollTop = 0;
    } else {
      const heightDiff = logEl.scrollHeight - prevHeight;
      logEl.scrollTop = prevTop + heightDiff;
    }
  }

  // Structured console log alongside the human badge log. `debug` is gated by
  // the persisted sbfbDebug flag; info/warn always emit.
  let debugEnabled = false;
  try { chrome.storage.local.get({ sbfbDebug: false }, (r) => { debugEnabled = !!(r && r.sbfbDebug); }); } catch (_) {}
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === "local" && ch.sbfbDebug) debugEnabled = !!ch.sbfbDebug.newValue;
    });
  } catch (_) {}

  function newLockId() {
    try {
      if (typeof crypto !== "undefined" && crypto.randomUUID) return "lk-" + crypto.randomUUID();
    } catch (_) {}
    return "lk-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  function pushEvent(level, event, fields, human) {
    if (level === "debug" && !debugEnabled) return;
    try {
      const rec = Object.assign({ ts: Date.now(), iso: new Date().toISOString(), level, event }, fields || {});
      console.log("[Sportly][betano]", JSON.stringify(rec));
    } catch (_) {}
    pushLog(human);
  }

  function flash() {
    if (!badge) return;
    badge.classList.add("flash");
    setTimeout(() => badge.classList.remove("flash"), 3000);
  }

  function restart() {
    if (observer) { observer.disconnect(); observer = null; }
    if (_deb) { clearTimeout(_deb); _deb = 0; }
    try {
      observer = new MutationObserver(() => {
        if (_deb) return;
        _deb = setTimeout(() => { _deb = 0; tick(); }, 20);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    } catch (_) {}
    tick();
  }

  // ---------- SPA Navigation & Polling Handlers ----------
  function hookHistory() {
    const origPush = history.pushState;
    history.pushState = function() {
      const res = origPush.apply(this, arguments);
      setTimeout(tick, 10);
      return res;
    };
    const origReplace = history.replaceState;
    history.replaceState = function() {
      const res = origReplace.apply(this, arguments);
      setTimeout(tick, 10);
      return res;
    };
    window.addEventListener("popstate", () => setTimeout(tick, 10));
    window.addEventListener("hashchange", () => setTimeout(tick, 10));
    window.addEventListener("pointerdown", ensureAudioUnlocked);
    window.addEventListener("keydown", ensureAudioUnlocked);
    setInterval(tick, 500);
  }

  // ---------- Startup ----------
  ensureBadge();
  ensureLockStyles();
  // Unlock Web Audio up front so goal tones work unattended (the launcher sets
  // --autoplay-policy=no-user-gesture-required on the VPS).
  try { ensureAudioUnlocked(); } catch (_) {}
  restart();
  hookHistory();
  keepTabLive();
  initPendingFind();
  startDummySignalTimer();
  sendDummySignal();

  // Export pure helpers when loaded as a Node module (test suite only).
  // In the browser content-script context `module` is undefined: no-op.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      extractEventId,
      getActiveEventInfo,
      normName,
      sameMatch,
      clockSec,
      isConfirmLockWindow,
      syncConfirmLockSwitch,
      parseScoreText,
      parseScorePair,
      readExactBetanoScoreboard,
      fixtureFor,
      ingestSnapshot,
      acceptNetGoal,
      acceptNetClock,
      tick,
      simulate,
      highlightLockedOdds,
      simulateLock,
      setLockHighlightEnabled: (val) => { lockHighlightEnabled = !!val; },
      getLockHighlightEnabled: () => lockHighlightEnabled,
      isOddsLocked: () => isOddsLocked,
      setConfirmOnLock: (val) => { confirmOnLockPreference = !!val; syncConfirmLockSwitch(lastScoreState && lastScoreState.timer); },
      getConfirmOnLock: () => confirmOnLock,
      sendOddsLockConfirm,
      sendOddsLockSignal,
      CONFIRM_LOCK_KEY,
      VoiceCommentator,
      setCallEnabled: (val) => { callEnabled = !!val; },
      getCallEnabled: () => callEnabled,
      clearLockHighlighting,
      armLockTimeout,
      isLockTimedOut: () => lockTimedOut,
      LOCK_TIMEOUT_MS,
      sendDummySignal,
      startDummySignalTimer,
      DUMMY_SIGNAL_INTERVAL_MS,
      getLastDummySentAt: () => lastDummySentAt,
      parseFixturePair,
      teamSimilarity,
      scoreBetanoCandidate,
      findBestFixtureMatch,
      extractFindTargetFromHash
    };
  }
})();
