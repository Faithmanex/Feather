/* ============================================================================
 * Sportly SB Fast Bet - Main Orchestrator, Hotkeys & Boot (content.js)
 * ==========================================================================*/
(() => {
  "use strict";

  if (typeof window !== "undefined" && window !== window.top) return;

  const SB = window.SportlySB = window.SportlySB || {};
  const {
    $, $$, S, DEFAULTS, onSporty, log, slog,
    ensureAudioUnlocked, playAlertTone, triggerHudPulse, flashAlert,
    freshBound, bindMarket, isDesktop, cardTitle,
    stageAttack, stageDangerous, stageGoal, runSequence, strikeDangerousAndGoal,
    autoPreArmIfTabRole, cancelFlow, confirmModalOpen, getConfirmButton,
    neutralizeBookingCode, watchdog, calcStake, restake,
    ensureHud, ensureAuthModal, renderHud, clampHudToViewport,
    applyCfgToHud, updateSyncHud, broadcastSyncAction,
    handleFollowerSyncAction, handleSyncClientList, handleSyncTelemetry,
    handleSyncConfig, handleAuxSync, handleSyncStatus, installPageActionMirror,
    cancelPickMode, queueConfigBroadcast, mirrorSnapshot, warmApiSession
  } = SB;

  // =====================================================================
  //  GOAL BRIDGE & ODDS LOCK
  // =====================================================================
  function localTeamNames() {
    if (S._localTeams && S._localTeams.length === 2) return S._localTeams;
    const names = [];
    for (const sel of [".m-team-name", ".m-team", "[class*='team-name']"]) {
      for (const e of $$(sel)) {
        const t = (e.textContent || "").replace(/\s+/g, " ").trim();
        if (t && t.length < 40 && !names.includes(t)) {
          names.push(t);
          if (names.length === 2) { S._localTeams = names; return names; }
        }
      }
      if (names.length) break;
    }
    if (names.length === 2) S._localTeams = names;
    return names;
  }

  const normName = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const significantName = (s) => (String(s || "").toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter((word) => !["al", "fc", "cf", "sc", "club"].includes(word)).join("");
  const editSimilarity = (a, b) => {
    if (a.length < 4 || b.length < 4) return 0;
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++)
        next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0));
      row = next;
    }
    return 1 - row[b.length] / Math.max(a.length, b.length);
  };
  const teamEq = (a, b) => {
    const na = normName(a), nb = normName(b);
    if (!na || !nb) return false;
    if (na === nb || na.includes(nb) || nb.includes(na)) return true;
    const wa = ((a || "").toLowerCase().match(/[a-z]{4,}/g) || []);
    const wb = ((b || "").toLowerCase().match(/[a-z]{4,}/g) || []);
    if (wa.some((w) => nb.includes(w)) || wb.some((w) => na.includes(w))) return true;
    if (Math.abs(na.length - nb.length) <= 1 && na.length >= 5) {
      let diff = 0;
      for (let i = 0, j = 0; i < na.length && j < nb.length; i++, j++) {
        if (na[i] !== nb[j]) {
          diff++;
          if (diff > 1) break;
          if (na.length > nb.length) j--;
          else if (nb.length > na.length) i--;
        }
      }
      if (diff <= 1) return true;
    }
    return editSimilarity(significantName(a), significantName(b)) >= 0.6;
  };

  // Reserve a real signal before the first async step, including failed/uncertain orders.
  const recentGoalSignals = new Map();
  function duplicateGoalSignal(msg) {
    if (!msg || !msg.score || !msg.home || !msg.away || /sim/i.test(msg.source || "")) return false;
    const now = Date.now();
    for (const [key, at] of recentGoalSignals) if (now - at > 60000) recentGoalSignals.delete(key);
    const key = JSON.stringify([location.pathname, normName(msg.home), normName(msg.away), msg.score]);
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
    if (duplicateGoalSignal(msg)) { log("goal: duplicate signal ignored"); return; }
    const src = (msg && msg.source) ? String(msg.source).toLowerCase() : "";
    const srcLabel = src.includes("betano") ? "Betano" : "365";
    const label = `⚽ GOAL${msg && msg.side ? " (" + String(msg.side).toUpperCase() + ")" : ""}${msg && msg.score ? " " + msg.score : ""}${msg && msg.match ? " — " + msg.match : ""}`;

    if (!S.cfg.armOnGoal || !S.cfg.armTeam || S.cfg.armTeam === "none") {
      ensureHud(); flashAlert(label, "red"); playAlertTone("goal"); triggerHudPulse(6000);
      log("goal: alert only");
      return;
    }

    let flip = false;
    const local = localTeamNames();
    const sHome = ((msg && msg.home) || "").trim();
    const sAway = ((msg && msg.away) || "").trim();
    if (sHome && sAway && local.length === 2) {
      const same = teamEq(local[0], sHome) && teamEq(local[1], sAway);
      const swapped = teamEq(local[0], sAway) && teamEq(local[1], sHome);
      flip = swapped;
      if (!same) log(swapped ? `Teams reversed vs ${srcLabel} — side remapped` : "Team names differ — using configured side");
    }
    const scorerSide = msg && (msg.side === "home" || msg.side === "away") ? msg.side : "";
    let team = S.cfg.armTeam;
    if (team === "scorer") team = scorerSide;
    else if (team === "conceder") team = scorerSide ? (scorerSide === "home" ? "away" : "home") : "";
    if (!team || team === "none") {
      ensureHud(); flashAlert(label, "red"); playAlertTone("goal");
      log("goal: no side to arm");
      return;
    }
    if (flip) team = team === "home" ? "away" : "home";

    if (S.tabRole === "home" || S.tabRole === "away") {
      if (S.tabRole !== team) {
        log(`Goal is for ${team.toUpperCase()} — skipped on dedicated ${S.tabRole.toUpperCase()} tab (handled by partner tab)`);
        return;
      }
    }

    if ((!S.auxReady || S.auxPick) && !S.cfg.apiDirect) {
      log("Goal order skipped: aux market requires API direct submit");
      flashAlert("Aux market requires API direct", "amber", { log: false });
      return;
    }

    const apiDirectMode = !!S.cfg.apiDirect;
    // The keep-alive is background work and must never cost us a goal: abort it
    // in place. A real user action still keeps the "goal while busy" guard.
    const preemptedActivity = (SB.preemptKeepAlive && S._activityRunning) ? SB.preemptKeepAlive() : false;

    if ((S.busy || S.chain) && !apiDirectMode && !preemptedActivity) {
      log("goal received while busy — arm skipped");
      return;
    }

    const targetTitle = String(S.cfg.marketTitle || "").trim();
    if (targetTitle) {
      if (S.bound && S.bound.card) {
        const curCard = cardTitle(S.bound.card);
        if (!SB.titleMatches(curCard, targetTitle)) {
          log(`goal: market changed ("${targetTitle}" -> "${curCard}") — bet skipped`);
          S.bound = null;
          renderHud();
          return;
        }
      }
    }

    // --- INSTANT T+0 API DIRECT DISPATCH ---
    if (S.cfg.armAutoConfirm && S.cfg.apiDirect) {
      setTimeout(() => {
        try {
          ensureHud();
          triggerHudPulse(6000);
          playAlertTone("goal");
          if (S.cfg.focusTab) { try { window.focus(); } catch (_) {} }
        } catch (_) {}
      }, 0);

      const ok = await SB.apiOrder(team);
      if (!ok) flashAlert("Goal order not placed — see log", "amber", { log: false });
      return;
    }

    ensureHud(); flashAlert(label, "red"); playAlertTone("goal"); triggerHudPulse(6000);
    if (S.cfg.focusTab) { try { window.focus(); } catch (e) {} }

    if (preemptedActivity) {
      // Let the aborted keep-alive finish unwinding (its current DOM step can
      // be mid-typing) before the arm takes the lock; never wait forever.
      const task = typeof SB.getActivityTask === "function" ? SB.getActivityTask() : null;
      if (task) await Promise.race([task, SB.sleep(1200)]);
    }

    if (S.cfg.armAutoConfirm) {
      if ((S.tabRole === "home" || S.tabRole === "away") && S.team === team && (S.stage === "dangerous" || S.stage === "goal" || confirmModalOpen())) {
        await strikeDangerousAndGoal(team);
      } else {
        await runSequence(team, true);
      }
      flashAlert(S.stage === "idle" ? `${label} — AUTO-CONFIRMED ${team.toUpperCase()}` : `${label} — stopped at ${S.stage.toUpperCase()}`, S.stage === "idle" ? "green" : "amber");
    } else {
      if (S.cfg.apiDirect) {
        flashAlert(`${label} — ARMED ${team.toUpperCase()} · press N (home) / M (away)`, "green");
        return;
      }
      if ((S.stage === "dangerous" || S.stage === "goal" || confirmModalOpen()) && S.team === team) {
        flashAlert(`${label} — ARMED ${team.toUpperCase()} · ON CONFIRM (press 3/6)`, "green");
      } else {
        await stageAttack(team);
        if (S.stage === "dangerous" || confirmModalOpen()) flashAlert(`${label} — ARMED ${team.toUpperCase()} · press 2 then 3/6`, "green");
        else log("goal: arm did not reach READY");
      }
    }
  }
  SB.onGoalAlert = onGoalAlert;

  function reportOddsLockResult(msg, placed, reason, stage) {
  // Non‑blocking HUD logging of odds‑lock outcomes
  // Category: success (green) vs failure (red) vs info (blue)
  const logCategory = placed ? 'success' : 'error';
  const logColor = placed ? '#10b981' : '#ef4444'; // Tailwind green/red
  setTimeout(() => {
    try {
      const logBox = document.getElementById('sbfb-log');
      if (logBox) {
        const line = document.createElement('div');
        const ts = new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
        const cat = placed ? '[PLACED]' : '[NOT PLACED]';
        const why = reason ? ` (${reason})` : '';
        line.textContent = `${ts} ${cat}${why}`;
        line.style.color = logColor;
        logBox.appendChild(line);
        logBox.scrollTop = logBox.scrollHeight;
      }
    } catch (e) {
      console.error('oddsLock HUD log failed', e);
    }
  }, 0);

    const id = (msg && msg.id) || "";
    const resultStage = stage || S.stage;
    slog(placed ? "info" : "warn", "odds_lock.result", {
      id,
      placed: !!placed,
      reason: String(reason || ""),
      stage: resultStage,
      match: (msg && msg.match) || ""
    });
    try {
      chrome.runtime.sendMessage(
        {
          type: "ODDS_LOCK_RESULT",
          id,
          placed: !!placed,
          reason: String(reason || ""),
          stage: resultStage,
          match: (msg && msg.match) || ""
        },
        () => void chrome.runtime.lastError
      );
    } catch (e) {}
    log(`🔒 lock result${id ? " [lk " + id + "]" : ""}: ${placed ? "PLACED ✓" : "NOT PLACED"}${reason ? " — " + reason : ""} (stage=${resultStage})`);
  }

  async function onOddsLockAlert(msg) {
    if (S.syncRole === "follower") {
      log("odds lock: follower panel - waiting for master API signal");
      return;
    }
    const id = (msg && msg.id) || "";
    const tag = id ? ` [lk ${id}]` : "";
    const label = `🔒 ODDS LOCKED on Betano${msg && msg.match ? " — " + msg.match : ""}`;

    slog(msg && msg.confirm ? "info" : "debug", "odds_lock.received", {
      id,
      confirm: !!(msg && msg.confirm),
      match: (msg && msg.match) || "",
      home: (msg && msg.home) || "",
      away: (msg && msg.away) || "",
      stage: S.stage
    });

    if (!msg || !msg.confirm) {
      ensureHud();
      flashAlert(label, "red");
      playAlertTone("lock");
      triggerHudPulse(5000);
      if (S.cfg.focusTab) { try { window.focus(); } catch (e) {} }
      log(`${label}${tag} received (confirm=NO)`);
      log(`🔒 lock${tag}: highlight only — confirm not requested`);
      return;
    }

    const configuredTeam = (S.tabRole === "home" || S.tabRole === "away")
      ? S.tabRole
      : (S.cfg.armTeam === "away" ? "away" : "home");
    if (msg.lockMode === "dangerous" && msg.dangerousSide && msg.dangerousSide !== configuredTeam) {
      log(`🔒 lock${tag}: Dangerous Attack was ${msg.dangerousSide.toUpperCase()}, configured order is ${configuredTeam.toUpperCase()} — skipped`);
      return;
    }

    S._placed = false;
    const report = (reason) => reportOddsLockResult(msg, S._placed, reason, S.stage);
    // Same rule as goals: an alert is time-critical, the keep-alive is not.
    const preemptedActivity = (SB.preemptKeepAlive && S._activityRunning) ? SB.preemptKeepAlive() : false;

    if ((!S.auxReady || S.auxPick) && !S.cfg.apiDirect) {
      log("Odds-lock order skipped: aux market requires API direct submit");
      report("aux market requires API direct");
      return;
    }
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

      slog("info", "odds_lock.branch", { id, branch: "api_direct" });
      const team = configuredTeam;
      log(`🔒 lock${tag}: API direct -> instant order ${team.toUpperCase()}`);
      await SB.apiOrder(team);
      report(S._placed ? "api order accepted" : "api order rejected — see HUD log");
      return;
    }

    ensureHud();
    flashAlert(label + " — CONFIRMING", "red");
    playAlertTone("lock");
    triggerHudPulse(5000);
    if (S.cfg.focusTab) { try { window.focus(); } catch (e) {} }
    log(`${label}${tag} received (confirm=YES)`);

    if (preemptedActivity) {
      const task = typeof SB.getActivityTask === "function" ? SB.getActivityTask() : null;
      if (task) await Promise.race([task, SB.sleep(1200)]);
    }

    if (confirmModalOpen() || getConfirmButton()) {
      slog("info", "odds_lock.branch", { id, branch: "modal_open" });
      log(`🔒 lock${tag}: confirm modal open -> clicking Confirm immediately`);
      await stageGoal();
      report(S._placed ? "confirm clicked and success dialog seen" : "confirm did not complete — see HUD log");
      return;
    }

    if (S.stage === "dangerous") {
      slog("info", "odds_lock.branch", { id, branch: "dangerous" });
      log(`🔒 lock${tag}: in dangerous stage -> placing bet & confirming`);
      await stageDangerous();
      if (confirmModalOpen() || getConfirmButton()) {
        await SB.sleep(80);
        await stageGoal();
      }
      report(S._placed ? "place bet + confirm completed" : (S.stage === "dangerous" ? "Place Bet did not open confirm modal" : "confirm did not complete"));
      return;
    }

    if (S.tabRole === "home" || S.tabRole === "away") {
      const wasBusy = S.busy || S.chain;
      slog("info", "odds_lock.branch", { id, branch: "dedicated_tab", role: S.tabRole });
      log(`🔒 lock${tag}: dedicated tab (${S.tabRole.toUpperCase()}) -> strike`);
      await strikeDangerousAndGoal(S.tabRole);
      report(S._placed ? "strike confirmed" : (wasBusy ? "strike skipped — another action was busy" : "strike did not complete"));
      return;
    }

    if (S.cfg.armAutoConfirm && S.cfg.armTeam && S.cfg.armTeam !== "none") {
      let team = S.cfg.armTeam;
      if (team === "scorer" || team === "conceder") team = "home";
      slog("info", "odds_lock.branch", { id, branch: "auto_confirm", team });
      log(`🔒 lock${tag}: auto-confirm sequence for ${team.toUpperCase()}`);
      await runSequence(team, true);
      report(S._placed ? `auto-confirm placed ${team.toUpperCase()}` : "auto-confirm did not complete");
      return;
    }

    slog("warn", "odds_lock.not_staged", { id, stage: S.stage });
    log(`🔒 lock${tag}: bet is NOT staged — open the confirm modal or enable armAutoConfirm`);
    report("bet not staged — no confirm modal and armAutoConfirm off");
  }

  // =====================================================================
  //  KEEP-ALIVE ACTIVITY LOOP
  // =====================================================================
  let _activityTimer = null;
  let _lastSweep = 0;
  let _activityTask = Promise.resolve();
  function activityTeam() { return S.cfg.armTeam === "away" ? "away" : "home"; }
  function getActivityTask() { return _activityTask; }
  SB.getActivityTask = getActivityTask;

  function cacheSweep(force = false) {
    const now = Date.now();
    if (!force && now - _lastSweep < 10 * 60 * 1000) return;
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
    if (S._activityPausedUntil && Date.now() < S._activityPausedUntil) return;
    if (S.busy || S.chain || S.stage !== "idle" || confirmModalOpen()) return;
    if (S._activityRunning) return;
    const gen = ++S._activityGen;
    S._activityRunning = true;
    S._activityAbort = false;
    try {
      cacheSweep();
      log("keep-alive: attack + reset");
      await stageAttack(activityTeam());
      if (S._activityAbort || gen !== S._activityGen) return;
      const holdUntil = Date.now() + 2500;
      while (Date.now() < holdUntil && !S._activityAbort && gen === S._activityGen) await SB.sleep(50);
      if (S._activityAbort || gen !== S._activityGen) return;
      if (!S.busy && !S.chain) await cancelFlow(true);
    } catch (e) {
    } finally {
      if (gen === S._activityGen) {
        S._activityRunning = false;
        S._activityAbort = false;
      }
    }
  }

  function restartActivity() {
    if (_activityTimer) { clearInterval(_activityTimer); _activityTimer = null; }
    if (!S.cfg.activityEnabled) return;
    const ms = Math.max(6000, S.cfg.activityMs || 120000);
    _activityTimer = setInterval(() => { _activityTask = activityPing(); }, ms);
  }
  SB.restartActivity = restartActivity;

  // =====================================================================
  //  HOTKEYS
  // =====================================================================
  function onKey(e) {
    try { ensureAudioUnlocked(); } catch (_) {}
    const tag = ((e.target && e.target.tagName) || "").toLowerCase();
    const isInput = tag === "input" || tag === "textarea" || tag === "select" || !!(e.target && e.target.isContentEditable);
    const onBooking = e.target && e.target.tagName === "INPUT" && /booking\s*code/i.test(e.target.placeholder || "");
    if (onBooking) { try { e.target.blur(); neutralizeBookingCode(); } catch (_) {} }

    const k = e.key;
    const code = e.code || "";

    if (isInput) {
      const isGoalKey = k === "3" || k === "6" || k === "Numpad3" || k === "Numpad6" || code === "Digit3" || code === "Digit6" || code === "Numpad3" || code === "Numpad6";
      const isCancelKey = k === "0" || k === "Escape" || k === "Numpad0" || (k && k.toLowerCase() === "z") || code === "Digit0" || code === "Numpad0" || code === "Escape";
      if (confirmModalOpen() && (isGoalKey || isCancelKey)) {
        try { e.target.blur(); } catch (_) {}
      } else {
        return;
      }
    }
    if (e.repeat) return;
    if (e.isTrusted === false) return;

    if (e.ctrlKey && e.shiftKey && k && k.toLowerCase() === "f") {
      e.preventDefault();
      const isAuthed = window.SportlyAuth && window.SportlyAuth.isLoggedIn();
      if (!isAuthed) {
        ensureAuthModal();
        const authModal = document.getElementById("sbfb-auth-modal");
        const authPill = document.getElementById("sbfb-auth-pill");
        if (authModal) {
          if (authModal.style.display === "none") {
            authModal.style.display = "block";
            if (authPill) authPill.style.display = "none";
          } else {
            authModal.style.display = "none";
            if (authPill) authPill.style.display = "flex";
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

    // Use the same +/– header control for keyboard expand/minimize. Never
    // intercept these keys while typing in a page or HUD input.
    if (k === "+" || k === "=" || k === "NumpadAdd" ||
        k === "-" || k === "_" || k === "NumpadSubtract") {
      const h = S.hudEl;
      if (h && h.style.display !== "none") {
        const minimize = k === "-" || k === "_" || k === "NumpadSubtract";
        if (h.classList.contains("collapsed") !== minimize) h.querySelector("#sbfb-min")?.click();
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }

    if (!window.SportlyAuth || !window.SportlyAuth.isLoggedIn()) {
      if (
        k === "1" || k === "2" || k === "3" || k === "4" || k === "5" || k === "6" ||
        k === "n" || k === "m" || k === "N" || k === "M" ||
        code === "Digit1" || code === "Digit2" || code === "Digit3" || code === "Digit4" || code === "Digit5" || code === "Digit6" ||
        code === "KeyN" || code === "KeyM"
      ) {
        ensureAuthModal();
        const authModal = document.getElementById("sbfb-auth-modal");
        const authPill = document.getElementById("sbfb-auth-pill");
        if (authModal) {
          authModal.style.display = "block";
          if (authPill) authPill.style.display = "none";
        }
        flashAlert("LOCKED", "red");
        log("[AUTH REQUIRED] Please sign in to activate hotkeys.");
        const emailIn = document.getElementById("sbfb-modal-login-email");
        if (emailIn) emailIn.focus();
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
    if (typeof SB.cancelPickMode === "function" && (k === "0" || k === "Escape" || k === "Numpad0" || code === "Escape" || code === "Digit0" || code === "Numpad0")) {
      const pBtn = S.hudEl && S.hudEl.querySelector(".picking");
      if (pBtn) { e.preventDefault(); e.stopPropagation(); cancelPickMode(); return; }
    }

    const isGoalKey = k === "3" || k === "6" || k === "Numpad3" || k === "Numpad6" || code === "Digit3" || code === "Digit6" || code === "Numpad3" || code === "Numpad6";
    const isCancelKey = k === "0" || k === "Escape" || k === "Numpad0" || (k && k.toLowerCase() === "z") || code === "Digit0" || code === "Numpad0" || code === "Escape";

    if (confirmModalOpen() && (isGoalKey || isCancelKey)) {
      if (e.target && e.target.blur) {
        try { e.target.blur(); } catch (_) {}
      }
    }

    let handled = true;
    if (k === "1" || k === "Numpad1" || code === "Digit1" || code === "Numpad1") {
      if (S.tabRole === "away") {
        log("2-Tab mode: Relaying HOME attack (1) to Tab 1");
        try { chrome.runtime.sendMessage({ type: "TAB_CROSS_ATTACK", team: "home" }); } catch (_) {}
      } else {
        stageAttack("home");
      }
      broadcastSyncAction("ATTACK", { team: "home", hotkey: "1" });
    }
    else if (k === "4" || k === "Numpad4" || code === "Digit4" || code === "Numpad4") {
      if (S.tabRole === "home") {
        log("2-Tab mode: Relaying AWAY attack (4) to Tab 2");
        try { chrome.runtime.sendMessage({ type: "TAB_CROSS_ATTACK", team: "away" }); } catch (_) {}
      } else {
        stageAttack("away");
      }
      broadcastSyncAction("ATTACK", { team: "away", hotkey: "4" });
    }
    else if (k === "2" || k === "5" || k === "Numpad2" || k === "Numpad5" || code === "Digit2" || code === "Digit5" || code === "Numpad2" || code === "Numpad5") {
      stageDangerous();
      broadcastSyncAction("DANGEROUS", { hotkey: k });
    }
    else if (isGoalKey) {
      stageGoal();
      broadcastSyncAction("CONFIRM", { hotkey: k });
    }
    else if (isCancelKey) {
      cancelFlow(false);
      broadcastSyncAction("RESET", { hotkey: "0" });
    }
    else if ((k && k.toLowerCase() === "n") || code === "KeyN") {
      if (S.tabRole === "away") {
        log("2-Tab mode: Relaying HOME strike (N) to Tab 1");
        try { chrome.runtime.sendMessage({ type: "TAB_CROSS_STRIKE", team: "home" }); } catch (_) {}
      } else {
        strikeDangerousAndGoal("home");
      }
      if (!S.cfg.apiDirect) broadcastSyncAction("STRIKE", { team: "home", hotkey: "n" });
    }
    else if ((k && k.toLowerCase() === "m") || code === "KeyM") {
      if (S.tabRole === "home") {
        log("2-Tab mode: Relaying AWAY strike (M) to Tab 2");
        try { chrome.runtime.sendMessage({ type: "TAB_CROSS_STRIKE", team: "away" }); } catch (_) {}
      } else {
        strikeDangerousAndGoal("away");
      }
      if (!S.cfg.apiDirect) broadcastSyncAction("STRIKE", { team: "away", hotkey: "m" });
    }
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }

  // =====================================================================
  //  INIT & BOOT
  // =====================================================================
  function init() {
    if (window.__sbfbInit) return;
    window.__sbfbInit = true;
    try {
      ensureHud();
      ensureAuthModal();
      S.armedHome = true;
      neutralizeBookingCode();
      try {
        chrome.storage.local.get({ sbfbCfg: null, sbfbPos: null, sbfbSize: null, sbfbMin: false, sbfbMirrorAll: true }, (r) => {
          if (r) S.mirrorActions = r.sbfbMirrorAll !== false;
          const mirrorCb0 = S.hudEl && S.hudEl.querySelector("#sbfb-mirror-actions");
          if (mirrorCb0) mirrorCb0.checked = S.mirrorActions === true;
          if (r && r.sbfbCfg && !S._cfgSyncedFromMaster) {
            S.cfg = { ...DEFAULTS, ...r.sbfbCfg };
            // The arm target is always the scoring side; older saves may carry
            // "none"/"home"/"away" and must not disable goal arming.
            S.cfg.armTeam = "scorer";
            if (S.cfg.pickMode === "single" && S.cfg.homePick) S.cfg.awayPick = Object.assign({}, S.cfg.homePick);
            applyCfgToHud();
          }
          if (r && r.sbfbPos && r.sbfbPos.mobileDragged) {
            S._mobileDragged = true;
          }
          if (window.innerWidth > 680 || S._mobileDragged) {
            if (r && r.sbfbSize && S.hudEl) {
              if (r.sbfbSize.width) S.hudEl.style.setProperty("width", r.sbfbSize.width, "important");
              if (r.sbfbSize.height) S.hudEl.style.setProperty("height", r.sbfbSize.height, "important");
            }
            if (r && r.sbfbPos && r.sbfbPos.left && r.sbfbPos.top && S.hudEl) {
              const x = parseInt(r.sbfbPos.left, 10), y = parseInt(r.sbfbPos.top, 10);
              if (!isNaN(x) && !isNaN(y)) {
                S.hudEl.classList.add("dragged");
                S.hudEl.style.setProperty("left", x + "px", "important");
                S.hudEl.style.setProperty("top", y + "px", "important");
                S.hudEl.style.setProperty("right", "auto", "important");
                S.hudEl.style.setProperty("bottom", "auto", "important");
              }
            }
          }
          if (r && r.sbfbMin && S.hudEl) {
            const body = S.hudEl.querySelector("#sbfb-body");
            const button = S.hudEl.querySelector("#sbfb-min");
            if (body) body.style.display = "none";
            if (button) {
              button.textContent = "+";
              button.title = "Expand HUD (= or +)";
              button.setAttribute("aria-label", "Expand HUD");
            }
            S.hudEl.classList.add("collapsed");
          }
          clampHudToViewport(S.hudEl);
          SB.readDomBalance();
          if (window.SportlyAuth) {
            window.SportlyAuth.init(() => {
              renderHud();
            });
          }
          renderHud(); bindMarket();
          restartActivity();
        });
      } catch (e) {}

      if (typeof window.SportlySyncClient === "function") {
        try {
          S.syncClient = new window.SportlySyncClient({
            role: S.syncRole,
            multiplier: S.syncMultiplier,
            maxStake: S.syncMaxStake
          });
          S.syncRole = S.syncClient.role;
          S.syncMultiplier = S.syncClient.multiplier;
          S.syncMaxStake = S.syncClient.maxStake;

          S.syncClient.onAction(handleFollowerSyncAction);
          S.syncClient.onClientList(handleSyncClientList);
          S.syncClient.onTelemetry(handleSyncTelemetry);
          S.syncClient.onConfig(handleSyncConfig);
          S.syncClient.onStatus(handleSyncStatus);
          S.syncClient.connect();
          updateSyncHud();
        } catch (err) {
          log("SyncClient init error: " + err.message);
        }
      }
    } catch (e) { log("init error: " + e.message); }

    const unlockAudio = () => { ensureAudioUnlocked(); window.removeEventListener("pointerdown", unlockAudio, true); window.removeEventListener("keydown", unlockAudio, true); };
    window.addEventListener("pointerdown", unlockAudio, true);
    window.addEventListener("keydown", unlockAudio, true);
    document.addEventListener("keydown", onKey, true);
    installPageActionMirror();
    setInterval(watchdog, 300);
    restartActivity();
    cacheSweep(true);
    log("SB HUD ready. Bind market, then 1/4 Attack, 2/5 Place, 3/6 Confirm, 0 Reset.");
    setTimeout(() => { SB.readDomBalance(); bindMarket(); warmApiSession(); }, 1500);
    setInterval(() => {
      if (S.cfg && S.cfg.apiDirect) warmApiSession();
    }, 45000);

    window.__sbfb = {
      state: () => ({
        stage: S.stage,
        team: S.team,
        tabRole: S.tabRole || "dual",
        odds: S.odds,
        oddsHome: S.oddsHome,
        oddsAway: S.oddsAway,
        stake: S.stake,
        bound: !!S.bound,
        market: S.cfg.marketTitle,
        key: S.cfg.marketKey,
        busy: S.busy,
        heldBy: S.heldBy,
        balance: S.balance,
        balanceKnown: S.balanceKnown,
        syncRole: S.syncRole,
        syncStatus: S.syncStatus,
        syncMultiplier: S.syncMultiplier,
        mirrorActions: S.mirrorActions === true,
        syncFollowers: Array.from(S.syncFollowersState.values())
      }),
      sync: () => ({
        client: S.syncClient,
        role: S.syncRole,
        multiplier: S.syncMultiplier,
        status: S.syncStatus,
        followers: Array.from(S.syncFollowersState.values())
      }),
      mirror: () => mirrorSnapshot(),
      pushConfig: () => { queueConfigBroadcast(true); return true; },
      broadcast: (act, p) => broadcastSyncAction(act, p),
      setSyncRole: (r) => {
        if (r !== "master" && r !== "follower" && r !== "independent") return S.syncRole;
        S.syncRole = r;
        try { sessionStorage.setItem("sbfb_sync_role", r); sessionStorage.setItem("sbfb_sync_role_manual", "1"); } catch (_) {}
        if (S.syncClient) S.syncClient.setRole(r);
        updateSyncHud();
        return S.syncRole;
      },
      setSyncMultiplier: (m) => {
        if (S.syncClient) S.syncClient.setMultiplier(m);
        S.syncMultiplier = m;
        try { sessionStorage.setItem("sbfb_sync_multiplier", String(m)); } catch (_) {}
        updateSyncHud();
      },
      setMirrorActions: (v) => {
        S.mirrorActions = !!v;
        try { chrome.storage.local.set({ sbfbMirrorAll: S.mirrorActions }); } catch (_) {}
        const cb = S.hudEl && S.hudEl.querySelector("#sbfb-mirror-actions");
        if (cb) cb.checked = S.mirrorActions;
        updateSyncHud();
        return S.mirrorActions;
      },
      setTabRole: async (role) => {
        if (role !== "dual" && role !== "home" && role !== "away") return false;
        S.tabRole = role;
        try { sessionStorage.setItem("sbfb_tab_role", role); } catch (_) {}
        const sel = S.hudEl && S.hudEl.querySelector("#sbfb-tabrole");
        if (sel) sel.value = role;
        renderHud();
        if (role === "home" || role === "away") {
          await autoPreArmIfTabRole(true);
        }
        return true;
      },
      strike: (team) => strikeDangerousAndGoal(team),
      attack: (team) => stageAttack(team), dangerous: () => stageDangerous(), goal: () => stageGoal(),
      reset: () => cancelFlow(false), run: (team, w) => runSequence(team, w !== false), bind: () => bindMarket(),
      calcStake, simulateGoal: (score, match) => onGoalAlert({ score, match }), rebet: () => SB.rebetCycle(),
      cancelPick: () => cancelPickMode(),
      clearCache: () => cacheSweep(true),
      setCfg: (o) => { S.cfg = { ...S.cfg, ...o }; renderHud(); },
      log: () => S.logLines.map((l) => typeof l === "string" ? l : `[${l.ts}] ${l.text}`),
      setDebug: (v) => SB.setDebug(v),
      debug: () => SB.getDebug(),
      bgLog: () => new Promise((resolve) => {
        try { chrome.runtime.sendMessage({ type: "SB_LOG_DUMP" }, (r) => resolve((r && r.log) || [])); } catch (e) { resolve([]); }
      })
    };
  }

  // ---------- bet365 & Betano goal bridges ----------
  if (onSporty) {
    try {
      (window.SportlyNativeRelay || chrome.runtime.onMessage).addListener((msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "SYNC_ACTION") {
          // Sync signal relayed directly panel-to-panel. No fixture check
          // and no game page required: an API_ORDER payload carries the
          // full selection. Each handler enforces its own role (CONFIG ->
          // follower, TELEMETRY -> master, actions -> follower).
          if (msg.action === "AUX_PICK") { if (typeof handleAuxSync === "function") handleAuxSync(msg.payload); }
          else if (msg.action === "CONFIG") handleSyncConfig({ config: msg.payload, origin: msg.origin || "master panel" });
          else if (msg.action === "TELEMETRY") handleSyncTelemetry(msg.payload);
          else handleFollowerSyncAction({ action: msg.action, payload: msg.payload, origin: msg.origin || "master panel" });
          return;
        }
        if (msg.nativeRelay) {
          // Re-read after SPA navigation; never use a previous fixture's names.
          S._localTeams = null;
          const local = localTeamNames();
          if (local.length !== 2 || !msg.home || !msg.away) return;
          const same = teamEq(local[0], msg.home) && teamEq(local[1], msg.away);
          const swapped = teamEq(local[0], msg.away) && teamEq(local[1], msg.home);
          if (!same && !swapped) return;
        }
        if (msg.type === "CLOCK_ALERT") {
          const fixture = String(msg.home || "") + " vs " + String(msg.away || "");
          if (!S.sourceClock || S.sourceClock.fixture !== fixture) log("Betano sync connected: " + fixture);
          S.sourceClock = { fixture, timer: msg.timer, sec: msg.sec, receivedAt: Date.now() };
          return;
        }
        if (msg.type === "GOAL_ALERT") {
          const src = (msg && msg.source) ? String(msg.source).toLowerCase() : "";
          const srcLabel = src.includes("betano") ? "Betano" : "365";
          try { log(`${srcLabel} goal: ${msg.match || ""} ${msg.score || ""}${msg.side ? " · " + msg.side.toUpperCase() : ""}`.trim()); } catch (e) {}
          onGoalAlert(msg);
        } else if (msg.type === "ODDS_LOCK_ALERT") {
          onOddsLockAlert(msg);
        } else if (msg.type === "DUMMY_ALERT") {
          S.lastDummyAt = Date.now();
        } else if (msg.type === "EXECUTE_STRIKE") {
          const targetTeam = msg.team;
          if (S.tabRole === targetTeam) {
            log(`⚡ Incoming cross-tab strike: ${targetTeam.toUpperCase()}`);
            strikeDangerousAndGoal(targetTeam);
          }
        } else if (msg.type === "EXECUTE_ATTACK") {
          const targetTeam = msg.team;
          if (S.tabRole === targetTeam) {
            log(`Incoming cross-tab attack: ${targetTeam.toUpperCase()}`);
            stageAttack(targetTeam);
          }
        }
      });
    } catch (e) {}
  }

  // ---------- boot ----------
  (function boot() {
    if (!onSporty) return;
    const ready = () => !!document.querySelector(".m-outcome, .m-market, .m-event-sport, .m-betslips, [data-op]");
    if (ready()) { init(); return; }
    let tries = 0;
    const t = setInterval(() => {
      if (++tries > 20) {
        clearInterval(t);
        init();
        return;
      }
      if (ready()) { clearInterval(t); init(); }
    }, 250);
  })();
})();
