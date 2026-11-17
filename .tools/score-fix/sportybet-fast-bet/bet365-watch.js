/* ============================================================================
 * SB Fast Bet - bet365 watcher (Zero-Latency Zap WebSocket + DOM Bridge)
 * Listens to direct zap-protocol-v1 WebSocket frames and Web Audio interceptors
 * injected in the MAIN execution world. Relays goal alerts and clock updates
 * to background / SportyBet at T + 0 ms upon packet arrival.
 * ==========================================================================*/
(() => {
  "use strict";

  const DEFAULTS = {
    selector: "",
    match: "",
    enabled: true,
    keepAlive: true,
    keepAliveMs: 60000,
    callEnabled: true,
    callRate: 1.3,
    callPitch: 1.0,
    callVolume: 1.0
  };
  const cfg = { ...DEFAULTS };
  const lastMap = new Map();   // "home|away" -> { h, a }
  let observer = null;
  let _deb = 0;
  let picking = false, pickListener = null;
  let lastClockTimer = "", lastClockAt = 0;
  let wsConnected = false;
  let wsFixtureCount = 0;


  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const $ = (sel, root) => (root || document).querySelector(sel);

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
      if (!cfg.callEnabled && !force) return;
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
        utt.rate = Math.max(0.8, Math.min(2.0, cfg.callRate || 1.3));
        utt.pitch = Math.max(0.5, Math.min(1.5, cfg.callPitch || 1.0));
        utt.volume = Math.max(0.1, Math.min(1.0, cfg.callVolume || 1.0));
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

  // ---------- Match Matcher ----------
  function isMatchTarget(targetMatch, home, away) {
    const want = (cfg.match || "").trim().toLowerCase();
    if (!want) return true;
    const combined = `${targetMatch || ""} ${home || ""} ${away || ""}`.toLowerCase();
    const toks = want.split(/\s*(?:vs|v|-|–|\/)\s*/i).filter((t) => t);
    if (!toks.length) return true;
    return toks.every((t) => combined.includes(t));
  }

  function nameOf(f) {
    return f && f.home && f.away ? `${f.home} vs ${f.away}` : (cfg.match || "bet365 match");
  }

  // ---------- Shared score baseline ----------
  // The T+0 WebSocket stream and the DOM observer are two witnesses of the same
  // fixture. A goal is dispatched by whichever witness sees the change first; the
  // other may only move the baseline forward. Without this, a scoreboard that
  // catches up a minute after the packet re-fires the same goal as a new one.
  const scoreKey = (home, away) =>
    ((home || "") + "|" + (away || "")).replace(/\s+/g, " ").trim().toLowerCase();
  function scorePair(score) {
    const m = String(score || "").match(/(\d{1,3})\s*[-:–]\s*(\d{1,3})/);
    return m ? { h: +m[1], a: +m[2] } : null;
  }
  // Returns the goal when `key` advanced past the baseline, null when it is a
  // repeat or a lagging read. `authoritative` (T+0 packets) may open a fixture
  // the DOM has not rendered yet; a DOM read never invents a goal on first sight.
  function advanceScore(key, h, a, authoritative) {
    if (!isFinite(h) || !isFinite(a)) return null;
    if (!key) return authoritative ? { prev: { h: 0, a: 0 }, next: { h, a }, side: "" } : null;
    const prev = lastMap.get(key);
    if (prev && h <= prev.h && a <= prev.a) return null;
    const next = prev ? { h: Math.max(prev.h, h), a: Math.max(prev.a, a) } : { h, a };
    lastMap.set(key, next);
    if (!prev && !authoritative) return null;   // first sighting is a baseline, not a goal
    const base = prev || { h: 0, a: 0 };
    const side = next.h > base.h ? "home" : next.a > base.a ? "away" : "";
    return { prev: base, next, side };
  }


  function sendGoal(o) {
    o = o || {};

    try {
      chrome.runtime.sendMessage(
        {
          type: "BET365_GOAL",
          score: o.score || "",
          match: o.match || cfg.match || "",
          side: o.side || "",
          home: o.home || "",
          away: o.away || "",
          source: o.source || "ws-zap-t0",
          t0: o.t0 || null
        },
        () => void chrome.runtime.lastError
      );
    } catch (e) {}
  }

  function clockSec(t) {
    const m = (t || "").match(/(\d{1,3}):(\d{2})/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }

  function sendClock(f) {
    const sec = f.sec != null ? f.sec : clockSec(f && f.timer);
    if (sec === null) return;
    try {
      chrome.runtime.sendMessage(
        {
          type: "BET365_CLOCK",
          match: f.match || nameOf(f),
          home: f.home || "",
          away: f.away || "",
          timer: f.timer || "",
          sec,
          source: f.source || "ws-zap"
        },
        () => void chrome.runtime.lastError
      );
    } catch (e) {}
  }

  // ---------- Zero-Latency Message Bridge (CDP / MAIN -> ISOLATED) ----------
  function handleZapEvent(type, payload) {
    if (!type || !payload) return;

    if (type === "BET365_HOOK_READY" || type === "BET365_WS_CONNECTED") {
      wsConnected = true;
      const methodLabel = payload && payload.method === "cdp" ? "CDP" : "WebSocket hook";
      pushLog(`⚡ [ZAP] ${methodLabel} active (T+0ms mode)`);
      if (statusEl && !cfg.match) statusEl.textContent = "⚡ zap active (ready to pick)";
    } else if (type === "BET365_FIXTURES_SNAPSHOT") {
      wsFixtureCount = payload.count || 0;
    } else if (type === "BET365_WS_GOAL") {
      if (!cfg.enabled) return;
      if (isMatchTarget(payload.match, payload.home, payload.away)) {
        const pair = scorePair(payload.score);
        const advanced = pair
          ? advanceScore(payload.home && payload.away ? scoreKey(payload.home, payload.away) : "", pair.h, pair.a, true)
          : true;
        if (!advanced) {
          pushLog(`[WS T+0ms] ${payload.score} already dispatched — re-baselined (${payload.match})`);
          setBadge(payload.score, `${payload.match} · ⚡ T+0ms`);
          return;
        }
        pushLog(`⚡ [WS T+0ms] GOAL ${payload.score} (${payload.match}, ${payload.side})`);
        setBadge(payload.score, `${payload.match} · ⚡ T+0ms`);
        sendGoal({
          score: payload.score,
          match: payload.match,
          side: payload.side,
          home: payload.home,
          away: payload.away,
          source: payload.source || "zap-protocol-v1",
          t0: payload.t0
        });
        flash();
        const sideNum = payload.side === "away" || payload.side === 2 ? 2 : 1;
        VoiceCommentator.callAction("GOAL", sideNum, sideNum === 2 ? "2 goal" : "1 goal", 3);
      }
    } else if (type === "BET365_WS_CLOCK") {
      if (!cfg.enabled) return;
      if (isMatchTarget(payload.match, payload.home, payload.away)) {
        const now = Date.now();
        if (payload.timer && (payload.timer !== lastClockTimer || now - lastClockAt > 2000)) {
          lastClockTimer = payload.timer;
          lastClockAt = now;
          sendClock(payload);
          if (scoreEl) {
            setBadge(scoreEl.textContent, `${payload.match} · ${payload.timer} (⚡WS)`);
          }
        }
      }
    } else if (type === "BET365_AUDIO_ALERT") {
      pushLog(`🔔 [AUDIO ALERT] ${payload.kind || "Alert sound"} detected`);
      flash();
    } else if (type === "BET365_WS_ACTION_GOAL") {
      if (!cfg.enabled) return;
      if (isMatchTarget(payload.match, payload.home, payload.away)) {
        pushLog(`⚡ [ACTION ALERT] Goal event flagged for ${payload.match}`);
      }
    } else if (type === "BET365_WS_PITCH_ACTION") {
      if (!cfg.enabled) return;
      if (isMatchTarget(payload.match, payload.home, payload.away)) {
        pushLog(`📢 [CALL] ${payload.phrase} (${payload.action})`);
        VoiceCommentator.callAction(
          payload.action,
          payload.side,
          payload.phrase,
          payload.priority
        );
      }
    }
  }

  window.addEventListener("message", (event) => {
    if (!event || !event.data || event.data.source !== "bet365-zap-hook") return;
    handleZapEvent(event.data.type, event.data.payload);
  });

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage && typeof chrome.runtime.onMessage.addListener === "function") {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || msg.source !== "bet365-zap-cdp") return;
      handleZapEvent(msg.type, msg.payload);
    });
  }

  // ---------- DOM Reading & In-Play Sync ----------
  function teamNames(row) {
    const names = [];
    for (const e of $$('[class*="TeamName"], [class*="_Team"]', row)) {
      if (e.children.length) continue;
      const t = (e.textContent || "").trim();
      if (t && !names.includes(t)) names.push(t);
      if (names.length === 2) break;
    }
    return names;
  }

  function readFixtures() {
    const out = [];
    for (const r of $$(".ovm-Fixture")) {
      const names = teamNames(r);
      if (names.length < 2) continue;
      const pills = $$(".ovm-ScorePill", r)
        .map((e) => (e.textContent || "").trim())
        .filter((t) => /^\d+$/.test(t));
      if (pills.length < 2) continue;
      const h = parseInt(pills[0], 10);
      const a = parseInt(pills[1], 10);
      if (!isFinite(h) || !isFinite(a)) continue;
      const setsInner = $('[class*="SetsBasedScores_SetsInner"]', r);
      const ptsWrap = $('[class*="SetsBasedScores_PointsWrapper"]', r);
      let points = "";
      if (ptsWrap) {
        const pp = $$(".ovm-ScorePill", ptsWrap).map((e) => (e.textContent || "").trim());
        if (pp.length >= 2 && /^\d+$/.test(pp[0]) && /^\d+$/.test(pp[1])) points = `${pp[0]}-${pp[1]}`;
      }
      const t = $('[class*="ovm-InPlayTimer"]', r);
      out.push({
        home: names[0],
        away: names[1],
        h, a,
        sets: setsInner ? `${h}-${a}` : "",
        points,
        score: `${h}-${a}${points ? " (" + points + ")" : ""}`,
        timer: t ? (t.textContent || "").trim() : "",
      });
    }
    return out;
  }

  function readBySelector() {
    if (!cfg.selector) return null;
    try {
      for (const el of $$(cfg.selector)) {
        const m = (el.textContent || "").match(/(\d{1,3})\s*[-:–]\s*(\d{1,3})/);
        if (m) return { home: "", away: "", h: +m[1], a: +m[2], score: `${m[1]}-${m[2]}`, timer: "" };
      }
    } catch (e) {}
    return null;
  }

  function pickFixture(list) {
    if (!list.length) return null;
    const want = (cfg.match || "").trim().toLowerCase();
    if (!want) return null;
    const toks = want.split(/\s*(?:vs|v|-|–|\/)\s*/i).filter((t) => t);
    if (!toks.length) return null;
    return list.find((f) => {
      const text = (f.home + " " + f.away).toLowerCase();
      return toks.every((t) => text.includes(t));
    }) || null;
  }

  function simulate(side) {
    const f = pickFixture(readFixtures()) || readBySelector();
    const o = { side, score: side === "home" ? "1-0" : "0-1", match: cfg.match || "test", home: "", away: "" };
    if (f) {
      const h = f.h + (side === "home" ? 1 : 0);
      const a = f.a + (side === "away" ? 1 : 0);
      o.score = `${h}-${a}`;
      o.home = f.home; o.away = f.away;
      if (f.home && f.away) o.match = `${f.home} vs ${f.away}`;
    }
    sendGoal(o);
    pushLog(`TEST ${side} goal sent (${o.score})`);
    flash();
    const sideNum = side === "away" ? 2 : 1;
    VoiceCommentator.callAction("GOAL", sideNum, sideNum === 2 ? "2 goal" : "1 goal", 3, true);
  }

  function tick() {
    if (!cfg.enabled) return;

    const fixture = pickFixture(readFixtures());
    let f = fixture;
    let key = fixture ? scoreKey(fixture.home, fixture.away) : "sel";

    if (!f) {
      f = readBySelector();
      if (!f) {
        setBadge("—", cfg.match ? `no live match for "${cfg.match}"` : (wsConnected ? "⚡ zap-ws active · click “Pick match”" : "no match picked — click “Pick match”"));
        return;
      }
    }

    setBadge(f.score, [f.home, f.away].filter(Boolean).join(" vs ") + (f.timer ? "   " + f.timer : "") + (wsConnected ? " ⚡WS" : ""));

    const now = Date.now();
    if (f.timer && (f.timer !== lastClockTimer || now - lastClockAt > 2000)) {
      lastClockTimer = f.timer;
      lastClockAt = now;
      sendClock(f);
    }

    const goal = advanceScore(key, f.h, f.a, false);
    if (goal) {
      const side = goal.side;
      const sideNum = side === "home" ? 1 : 2;
      pushLog(`GOAL ${goal.prev.h}-${goal.prev.a} -> ${goal.next.h}-${goal.next.a}   (${nameOf(f)}, ${side})`);
      sendGoal({ score: `${goal.next.h}-${goal.next.a}`, match: nameOf(f), side, home: f.home, away: f.away });
      flash();
      VoiceCommentator.callAction("GOAL", sideNum, sideNum === 2 ? "2 goal" : "1 goal", 3);
    }
  }

  // ---------- UI Badge ----------
  let badge, scoreEl, statusEl, logEl, selInput, matchInput, enInput, kaInput, kaSecInput, callEnInput, callRateInput;

  function buildBadge() {
    if (document.getElementById("sbfbw-badge")) return;
    const style = document.createElement("style");
    style.textContent = `
      /* Low-power zero-lag match live pitch & canvas suppressor */
      .ml-MatchLive, .ml1-MatchLiveRenderer, .ipe-EventViewDetail_MatchLiveContainer,
      .ml-PitchLive, .ml-PitchAnimation, .ml-SoccerPitch, .ml-MatchLiveWrapper,
      canvas.ml-Canvas { display: none !important; }
      #sbfbw-badge{position:fixed;right:12px;bottom:12px;z-index:2147483647;width:284px;
        font:12px -apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#e8ecff;
        background:rgba(12,10,24,.96);border:1px solid #6d5cff;border-radius:12px;
        box-shadow:0 10px 30px rgba(0,0,0,.5);overflow:hidden}
      #sbfbw-badge .hd{display:flex;align-items:center;gap:6px;padding:7px 9px;cursor:grab;
        background:linear-gradient(180deg,rgba(109,92,255,.25),rgba(109,92,255,.06));font-weight:700;
        touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
      #sbfbw-badge .hd:active{cursor:grabbing}
      @media (pointer: coarse) { #sbfbw-badge .hd{padding:11px 9px} }
      #sbfbw-badge .hd .dot{width:8px;height:8px;border-radius:50%;background:#22c55e;box-shadow:0 0 6px #22c55e}
      #sbfbw-badge .bd{padding:8px 9px}
      #sbfbw-badge .row{display:flex;align-items:center;gap:6px;margin-bottom:6px}
      #sbfbw-badge label{color:#9aa0bd;min-width:46px}
      #sbfbw-badge input[type=text],#sbfbw-badge input[type=number]{flex:1;min-width:0;background:#1c1930;
        color:#fff;border:1px solid #3b3760;border-radius:7px;padding:5px 7px;font-size:11px}
      #sbfbw-badge button{border:1px solid #3b3760;background:#241f3d;color:#e8ecff;border-radius:7px;
        padding:5px 8px;font-size:11px;cursor:pointer}
      #sbfbw-badge button:hover{border-color:#6d5cff}
      #sbfbw-badge button.call-btn{background:#1e1a38;border-color:#483f7a;padding:3px 2px;font-size:10px;flex:1}
      #sbfbw-badge button.call-btn:hover{background:#312a5c;border-color:#8b5cf6}
      #sbfbw-badge button#sbfbw-pick{flex:1}
      #sbfbw-badge button#sbfbw-pick.picking{background:#7f1d1d;border-color:#ef4444;color:#fecaca;font-weight:700}
      #sbfbw-score{font-size:20px;font-weight:800;color:#9ff611;text-align:center;margin:2px 0 4px}
      #sbfbw-status{color:#9aa0bd;font-size:10px;text-align:center;margin-bottom:6px}
      #sbfbw-log{height:60px;overflow:auto;background:#08060f;border:1px solid #241f3d;border-radius:7px;
        padding:5px 6px;font:10px Consolas,monospace;color:#9ff611;white-space:pre-wrap;
        resize:vertical;min-height:40px;max-height:60vh}
      #sbfbw-badge.flash{border-color:#f87171;box-shadow:0 0 22px rgba(248,113,113,.8)}
      #sbfbw-badge .hd button{margin-left:auto}
      #sbfbw-ws-tag{display:inline-block;padding:1px 4px;border-radius:4px;background:#059669;color:#fff;font-size:9px;font-weight:700;margin-left:4px}
    `;
    document.documentElement.appendChild(style);

    badge = document.createElement("div");
    badge.id = "sbfbw-badge";
    badge.innerHTML = `
      <div class="hd"><span class="dot"></span><b>SB WATCHER · 365</b><span id="sbfbw-ws-tag">⚡ ZAP-T0</span><button id="sbfbw-min">–</button></div>
      <div class="bd">
        <div id="sbfbw-score">—</div>
        <div id="sbfbw-status">connecting zap engine…</div>
        <div class="row"><label>Match</label><input id="sbfbw-match" type="text" placeholder="e.g. Finland vs Albania"></div>
        <div class="row"><label><input id="sbfbw-en" type="checkbox"> watch</label>
          <button id="sbfbw-save">Save</button></div>
        <div class="row"><label><input id="sbfbw-call-en" type="checkbox"> Call game</label>
          <label style="min-width:24px">Spd</label>
          <input id="sbfbw-call-rate" type="number" min="0.8" max="2.0" step="0.1" style="flex:0 0 46px"></div>
        <div class="row" style="margin-bottom:2px"><button id="sbfbw-pick">Pick match</button></div>
        <div class="row" style="margin-bottom:2px"><button id="sbfbw-simh">Sim: home goal</button><button id="sbfbw-sima">Sim: away goal</button></div>
        <div class="row" style="font-size:10px;color:#9aa0bd;margin-bottom:2px">Test voice calls (Team 1 & 2):</div>
        <div class="row" style="display:flex;gap:2px;margin-bottom:2px">
          <button id="sbfbw-c1-atk" class="call-btn" title="One attack">1Atk</button>
          <button id="sbfbw-c1-dng" class="call-btn" title="One dangerous">1Dng</button>
          <button id="sbfbw-c1-crn" class="call-btn" title="One corner kick">1Crn</button>
          <button id="sbfbw-c1-fk" class="call-btn" title="One free kick">1FK</button>
          <button id="sbfbw-c1-pos" class="call-btn" title="One house">1Hs</button>
          <button id="sbfbw-c1-cen" class="call-btn" title="One center">1Cen</button>
          <button id="sbfbw-c1-thr" class="call-btn" title="One throw in">1Thr</button>
          <button id="sbfbw-c1-gol" class="call-btn" title="1 goal">1Gl</button>
        </div>
        <div class="row" style="display:flex;gap:2px;margin-bottom:6px">
          <button id="sbfbw-c2-atk" class="call-btn" title="Two attack">2Atk</button>
          <button id="sbfbw-c2-dng" class="call-btn" title="Two dangerous">2Dng</button>
          <button id="sbfbw-c2-crn" class="call-btn" title="Two corner kick">2Crn</button>
          <button id="sbfbw-c2-fk" class="call-btn" title="Two free kick">2FK</button>
          <button id="sbfbw-c2-pos" class="call-btn" title="Two house">2Hs</button>
          <button id="sbfbw-c2-cen" class="call-btn" title="Two center">2Cen</button>
          <button id="sbfbw-c2-thr" class="call-btn" title="Two throw in">2Thr</button>
          <button id="sbfbw-c2-gol" class="call-btn" title="2 goal">2Gl</button>
        </div>
        <div class="row"><label>Fallback</label><input id="sbfbw-sel" type="text" placeholder="(optional) score CSS selector"></div>
        <div class="row"><label><input id="sbfbw-ka" type="checkbox"> Keep-alive</label>
          <input id="sbfbw-kas" type="number" min="5" step="5" style="flex:0 0 58px"><label>s</label></div>
        <div id="sbfbw-log"></div>
      </div>`;
    document.documentElement.appendChild(badge);

    scoreEl = $("#sbfbw-score");
    statusEl = $("#sbfbw-status");
    logEl = $("#sbfbw-log");
    if (logEl) {
      logEl.title = "drag the corner to resize · double-click to expand";
      logEl.addEventListener("dblclick", () => {
        logEl.style.height = logEl.style.height === "50vh" ? "" : "50vh";
      });
    }
    selInput = $("#sbfbw-sel");
    matchInput = $("#sbfbw-match");
    enInput = $("#sbfbw-en");
    kaInput = $("#sbfbw-ka");
    kaSecInput = $("#sbfbw-kas");
    callEnInput = $("#sbfbw-call-en");
    callRateInput = $("#sbfbw-call-rate");

    if (selInput) selInput.value = cfg.selector;
    if (matchInput) matchInput.value = cfg.match;
    if (enInput) enInput.checked = cfg.enabled;
    if (kaInput) kaInput.checked = cfg.keepAlive !== false;
    if (kaSecInput) kaSecInput.value = Math.max(5, Math.round((cfg.keepAliveMs || 60000) / 1000));
    if (callEnInput) callEnInput.checked = cfg.callEnabled !== false;
    if (callRateInput) callRateInput.value = cfg.callRate || 1.3;

    if (kaInput) kaInput.addEventListener("change", () => { cfg.keepAlive = kaInput.checked; chrome.storage.local.set({ sbfbWatchCfg: cfg }); restartKeepAlive(); });
    if (kaSecInput) kaSecInput.addEventListener("change", () => {
      const s = parseInt(kaSecInput.value, 10);
      if (s >= 5) cfg.keepAliveMs = s * 1000;
      kaSecInput.value = Math.max(5, Math.round((cfg.keepAliveMs || 60000) / 1000));
      chrome.storage.local.set({ sbfbWatchCfg: cfg }); restartKeepAlive();
    });
    if (callEnInput) callEnInput.addEventListener("change", () => {
      cfg.callEnabled = callEnInput.checked;
      chrome.storage.local.set({ sbfbWatchCfg: cfg });
      pushLog(`pitch calling ${cfg.callEnabled ? "enabled" : "muted"}`);
    });
    if (callRateInput) callRateInput.addEventListener("change", () => {
      const r = parseFloat(callRateInput.value);
      if (r >= 0.8 && r <= 2.0) cfg.callRate = r;
      callRateInput.value = cfg.callRate || 1.3;
      chrome.storage.local.set({ sbfbWatchCfg: cfg });
      pushLog(`pitch call speed set to ${cfg.callRate}x`);
    });

    const bindTestCall = (btnId, act, side, phrase, prio) => {
      const b = $(btnId);
      if (b) {
        b.addEventListener("click", () => {
          pushLog(`TEST call: "${phrase}"`);
          VoiceCommentator.callAction(act, side, phrase, prio, true);
        });
      }
    };
    bindTestCall("#sbfbw-c1-atk", "ATTACK", 1, "One attack", 0);
    bindTestCall("#sbfbw-c1-dng", "DANGEROUS", 1, "One dangerous", 2);
    bindTestCall("#sbfbw-c1-crn", "CORNER_KICK", 1, "One corner kick", 1);
    bindTestCall("#sbfbw-c1-fk", "FREE_KICK", 1, "One free kick", 1);
    bindTestCall("#sbfbw-c1-pos", "POSSESSION", 1, "One house", 0);
    bindTestCall("#sbfbw-c1-cen", "CENTER", 1, "One center", 0);
    bindTestCall("#sbfbw-c1-thr", "THROW_IN", 1, "One throw in", 0);
    bindTestCall("#sbfbw-c1-gol", "GOAL", 1, "1 goal", 3);

    bindTestCall("#sbfbw-c2-atk", "ATTACK", 2, "Two attack", 0);
    bindTestCall("#sbfbw-c2-dng", "DANGEROUS", 2, "Two dangerous", 2);
    bindTestCall("#sbfbw-c2-crn", "CORNER_KICK", 2, "Two corner kick", 1);
    bindTestCall("#sbfbw-c2-fk", "FREE_KICK", 2, "Two free kick", 1);
    bindTestCall("#sbfbw-c2-pos", "POSSESSION", 2, "Two house", 0);
    bindTestCall("#sbfbw-c2-cen", "CENTER", 2, "Two center", 0);
    bindTestCall("#sbfbw-c2-thr", "THROW_IN", 2, "Two throw in", 0);
    bindTestCall("#sbfbw-c2-gol", "GOAL", 2, "2 goal", 3);

    const saveBtn = $("#sbfbw-save");
    if (saveBtn) {
      saveBtn.addEventListener("click", () => {
        cfg.selector = (selInput && selInput.value ? selInput.value : "").trim();
        cfg.match = (matchInput && matchInput.value ? matchInput.value : "").trim();
        cfg.enabled = enInput ? enInput.checked : true;
        if (callEnInput) cfg.callEnabled = callEnInput.checked;
        if (callRateInput) {
          const r = parseFloat(callRateInput.value);
          if (r >= 0.8 && r <= 2.0) cfg.callRate = r;
        }
        lastMap.clear();
        chrome.storage.local.set({ sbfbWatchCfg: cfg });
        restart();
        restartKeepAlive();
        pushLog(`saved${cfg.match ? ` match="${cfg.match}"` : " (first live football)"}`);
      });
    }
    const simhBtn = $("#sbfbw-simh");
    if (simhBtn) simhBtn.addEventListener("click", () => simulate("home"));
    const simaBtn = $("#sbfbw-sima");
    if (simaBtn) simaBtn.addEventListener("click", () => simulate("away"));
    const minBtn = $("#sbfbw-min");
    if (minBtn) {
      minBtn.addEventListener("click", () => {
        const bd = $(".bd", badge);
        if (!bd) return;
        const min = bd.style.display === "none";
        bd.style.display = min ? "" : "none";
        minBtn.textContent = min ? "–" : "+";
      });
    }
    const pickBtn = $("#sbfbw-pick");
    if (pickBtn) pickBtn.addEventListener("click", () => { if (picking) cancelPickMode(); else enterPickMode(); });

    // Drag by the header
    const hd = $(".hd", badge);
    if (!hd) return;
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
      try { chrome.storage.local.set({ sbfbWatchPos: { left: badge.style.left, top: badge.style.top } }); } catch (err) {}
    };
    hd.addEventListener("pointerup", endDrag);
    hd.addEventListener("pointercancel", endDrag);
  }

  function setBadge(text, status) {
    if (scoreEl) scoreEl.textContent = text || "—";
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
  function flash() {
    if (!badge) return;
    badge.classList.add("flash");
    setTimeout(() => badge.classList.remove("flash"), 3000);
  }
  function watchTarget() {
    return document.querySelector(".ovm-FixtureList, .ovm-InPlayList, #ovm-InPlayList, .ovm-FixtureDetailsWithIndicators")
        || document.body;
  }
  function restart() {
    if (observer) { observer.disconnect(); observer = null; }
    if (_deb) { clearTimeout(_deb); _deb = 0; }
    try {
      observer = new MutationObserver(() => {
        if (_deb) return;
        _deb = setTimeout(() => { _deb = 0; tick(); }, 20);
      });
      observer.observe(watchTarget(), { childList: true, subtree: true, characterData: true });
    } catch (e) {}
    tick();
  }

  // ---------- Keep-alive: gentle scroll nudge ----------
  let keepAliveTimer = null;
  function nudgeScroll() {
    if (cfg.keepAlive === false) return;
    try {
      let el = document.querySelector(".ovm-FixtureList, .ovm-InPlayList, #ovm-InPlayList");
      while (el && el !== document.body && el.scrollHeight <= el.clientHeight + 4) el = el.parentElement;
      const sc = (el && el !== document.body) ? el : (document.scrollingElement || document.documentElement);
      const y = sc.scrollTop;
      sc.scrollTop = y + 2;
      setTimeout(() => { try { sc.scrollTop = y; } catch (e) {} }, 100);
    } catch (e) {}
  }
  function restartKeepAlive() {
    if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
    if (cfg.keepAlive === false) return;
    keepAliveTimer = setInterval(nudgeScroll, Math.max(5000, cfg.keepAliveMs || 60000));
  }

  // ---------- Pick-match Mode ----------
  function namesOf(row) {
    const n = teamNames(row);
    return n.length >= 2 ? `${n[0]} vs ${n[1]}` : "";
  }
  function isPickableRow(row) {
    return !!row && teamNames(row).length >= 2;
  }
  function cancelPickMode() {
    if (!picking) return;
    picking = false;
    document.body.style.cursor = "";
    if (pickListener) { document.removeEventListener("click", pickListener, true); pickListener = null; }
    const btn = $("#sbfbw-pick");
    if (btn) { btn.textContent = "Pick match"; btn.classList.remove("picking"); }
    pushLog("pick mode cancelled");
  }
  function enterPickMode() {
    if (picking) { cancelPickMode(); return; }
    picking = true;
    const btn = $("#sbfbw-pick");
    if (btn) { btn.textContent = "Cancel pick"; btn.classList.add("picking"); }
    document.body.style.cursor = "crosshair";
    flash();
    pushLog("pick mode: click a live fixture");

    pickListener = (e) => {
      if (!picking) return;
      const row = e.target && e.target.closest ? e.target.closest(".ovm-Fixture") : null;
      if (!isPickableRow(row)) return;
      e.preventDefault();
      e.stopPropagation();

      const name = namesOf(row);
      picking = false;
      document.body.style.cursor = "";
      document.removeEventListener("click", pickListener, true);
      pickListener = null;
      const b = $("#sbfbw-pick");
      if (b) { b.textContent = "Pick match"; b.classList.remove("picking"); }

      if (!name) { pushLog("could not read that fixture"); return; }
      cfg.match = name;
      lastMap.clear();
      if (matchInput) matchInput.value = name;
      chrome.storage.local.set({ sbfbWatchCfg: cfg });
      pushLog(`picked match "${name}"`);
      tick();
    };
    document.addEventListener("click", pickListener, true);
    setTimeout(() => { if (picking) cancelPickMode(); }, 30000);
  }

  window.addEventListener("keydown", (e) => {
    if (picking && (e.key === "Escape" || e.key === "0" || e.key === "Numpad0")) {
      e.preventDefault();
      cancelPickMode();
    }
  }, true);

  // Tab live audio heartbeat
  let _kaCtx = null, _kaArmed = false;
  function keepTabLive() {
    if (_kaArmed) return;
    _kaArmed = true;
    const start = (e) => {
      if (e && e.isTrusted === false) return;
      const ua = navigator.userActivation;
      if (ua && !ua.hasBeenActive) return;
      window.removeEventListener("pointerdown", start, true);
      window.removeEventListener("keydown", start, true);
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!_kaCtx) {
          _kaCtx = new AC();
          const osc = _kaCtx.createOscillator();
          const g = _kaCtx.createGain();
          g.gain.value = 0.00001;
          osc.frequency.value = 440;
          osc.connect(g).connect(_kaCtx.destination);
          osc.start();
        }
        if (_kaCtx.state === "suspended") _kaCtx.resume().catch(() => {});
      } catch (e) {}
    };
    window.addEventListener("pointerdown", start, true);
    window.addEventListener("keydown", start, true);
  }

  function init() {
    buildBadge();
    keepTabLive();
    try {
      chrome.storage.local.get({ sbfbWatchCfg: null, sbfbWatchPos: null }, (r) => {
        if (r && r.sbfbWatchCfg) {
          Object.assign(cfg, r.sbfbWatchCfg);
          if (cfg.pollMs != null && cfg.pollMs !== 10) {
            cfg.pollMs = 10;
            chrome.storage.local.set({ sbfbWatchCfg: cfg });
          }
          if (selInput) selInput.value = cfg.selector;
          if (matchInput) matchInput.value = cfg.match;
          if (enInput) enInput.checked = cfg.enabled;
          if (kaInput) kaInput.checked = cfg.keepAlive !== false;
          if (kaSecInput) kaSecInput.value = Math.max(5, Math.round((cfg.keepAliveMs || 60000) / 1000));
          if (callEnInput) callEnInput.checked = cfg.callEnabled !== false;
          if (callRateInput) callRateInput.value = cfg.callRate || 1.3;
        }
        if (r && r.sbfbWatchPos && r.sbfbWatchPos.left && r.sbfbWatchPos.top && badge) {
          const x = parseInt(r.sbfbWatchPos.left, 10), y = parseInt(r.sbfbWatchPos.top, 10);
          if (!isNaN(x) && !isNaN(y)) {
            badge.style.left = Math.max(0, Math.min(window.innerWidth - 60, x)) + "px";
            badge.style.top = Math.max(0, Math.min(window.innerHeight - 40, y)) + "px";
            badge.style.right = "auto";
            badge.style.bottom = "auto";
          }
        }
        pushLog(`watcher ready${cfg.match ? ` match="${cfg.match}"` : " (zap-ws live mode)"}`);
        restart();
        restartKeepAlive();
      });
    } catch (e) {
      restart();
      restartKeepAlive();
    }
  }

  // Export pure helpers when loaded as a Node module (test suite only).
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      isMatchTarget,
      clockSec,
      scoreKey,
      advanceScore,
      VoiceCommentator,
      simulate
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
