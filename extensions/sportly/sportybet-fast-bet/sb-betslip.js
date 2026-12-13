/* ============================================================================
 * Sportly SB Fast Bet - Betslip DOM, Keypad, Staging & Rebet (sb-betslip.js)
 * ==========================================================================*/
(() => {
  "use strict";

  if (typeof window !== "undefined" && window !== window.top) return;

  const SB = window.SportlySB = window.SportlySB || {};
  const { $, $$, S, SEL, vis, log, sleep, stale, acquire, release, isDisabledControl, isOwnUi, clickAndVerify, waitUntil } = SB;

  // ---------- Stake math ----------
  SB.calcStake = function calcStake(odds, overrideMasterStake) {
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
  };

  // ---------- Betslip helpers ----------
  SB.activeSlip = function activeSlip() {
    if (SB.isDesktop()) return $(".m-betslip-wrapper, [data-op='Betslip-panel']");
    return (
      $(".m-betslips-show") ||
      $("[data-op='fast-betslip-container']") ||
      $(".m-betslips") ||
      $(".m-betslip") ||
      $("[data-op='fast-betslip-single-container']") ||
      $("[data-op='fast-betslip-multiple-container']") ||
      $(".m-betslip-drawer") ||
      $(".m-betslips-wrapper") ||
      null
    );
  };

  SB.findStakeInput = function findStakeInput() {
    if (SB.isDesktop()) {
      const ins = $$("input.m-input").filter(vis);
      return ins.find((i) => /min|stake/i.test(i.placeholder || "")) || ins[0] || null;
    }
    const slip = SB.activeSlip();
    if (slip) {
      const el = slip.querySelector(".m-input-keyboard-wrapper [data-op='single-union-keyboard'], .m-input-keyboard-wrapper [data-op='betslip-single-stake'], .m-betslips-stake .m-keybord-input, .m-betslips-stake [data-op='single-union-keyboard'], [data-op='betslip-single-stake']");
      if (vis(el)) return el;
    }
    const alt = $(".m-betslips-stake .m-keybord-input, .m-betslips-stake [data-op='single-union-keyboard']");
    if (vis(alt)) return alt;
    const any = $$("[data-op='betslip-single-stake'], [data-op='single-union-keyboard']").find((e) => vis(e));
    return any || null;
  };

  SB.slipShown = function slipShown() {
    if (SB.isDesktop()) return !!document.querySelector(".m-betslip-wrapper, [data-op='Betslip-panel']");
    const slip = $(".m-betslips-show, [data-op='fast-betslip-container'], .m-betslips.is-show, .m-betslips.active, [data-op='empty-betslip-popup']");
    if (vis(slip)) return true;
    const i = SB.findStakeInput();
    if (vis(i)) return true;
    if (SB.confirmModalOpen()) return true;
    return false;
  };
  SB.slipExpanded = SB.slipShown;

  SB.openSlipBtn = function openSlipBtn() {
    const b = $(SEL.openBtn);
    if (b && vis(b)) return b;
    return $$(SEL.openBtnAlt).find((e) => vis(e)) || null;
  };

  SB.ensureSlipExpanded = async function ensureSlipExpanded() {
    if (SB.isDesktop()) return true;
    if (SB.slipShown()) return true;
    SB.dismissPopups();
    const b = SB.openSlipBtn();
    if (b) SB.uclick(b);
    return await waitUntil(() => SB.slipShown(), 4000, 80);
  };

  SB.slipSelections = function slipSelections() {
    if (SB.isDesktop()) return $$(".m-betslip-wrapper .m-item-main, .m-betslip-wrapper .m-item").filter(vis);
    const slip = SB.activeSlip();
    const rows = slip
      ? $$(
          ".m-outcomes-row, .m-item, .m-outcome-item, [data-op='betslip-item'], [data-op='betslip-outcome-item'], [data-op='fast-betslip-single-content'], .m-betslip-item",
          slip
        )
      : $$(SEL.row);
    return rows.filter((r) => r && r.isConnected);
  };

  SB.slipHasSelection = function slipHasSelection(label, odds) {
    if (S.bound) {
      const btn = S.team === "home" ? S.bound.homeBtn : (S.team === "away" ? S.bound.awayBtn : null);
      if (btn && SB.isBtnActive(btn)) return true;
    }
    const rows = SB.slipSelections();
    if (rows.length) {
      if (!odds && !label) return true;
      for (const r of rows) {
        const t = (r.textContent || "").replace(/\s+/g, " ");
        if (odds && (t.includes(String(odds)) || t.includes(Number(odds).toFixed(2)))) return true;
        if (label && t.toLowerCase().includes(String(label).toLowerCase())) return true;
      }
      return false;
    }
    const cnt = $(SEL.count);
    if (cnt) { const n = parseInt((cnt.textContent || "").replace(/[^\d]/g, ""), 10); if (!isNaN(n) && n > 0) return true; }
    return false;
  };

  SB.selectionCount = function selectionCount() {
    if (SB.isDesktop()) {
      return $$(".m-betslip-wrapper .m-item-main, .m-betslip-wrapper .m-item").filter(vis).length;
    }
    const rows = SB.slipSelections().filter(vis);
    if (rows.length) return rows.length;

    const single = $("[data-op='fast-betslip-single-container'], .m-fast-betslip-single, .m-betslips-single");
    if (single && vis(single)) return 1;

    const cnt = $(SEL.count) || $("[data-op='float-betslip-count'], [data-op='betslip-count'], [data-op='fast-betslip-multiple-count'], .betslip-theme-icon__count, .m-betslips-count");
    if (cnt && vis(cnt)) {
      const n = parseInt((cnt.textContent || "").replace(/[^\d]/g, ""), 10);
      if (!isNaN(n) && n > 0) return n;
    }

    if (S.bound) {
      if (S.bound.homeBtn && SB.isBtnActive(S.bound.homeBtn)) return 1;
      if (S.bound.awayBtn && SB.isBtnActive(S.bound.awayBtn)) return 1;
    }
    return 0;
  };

  // ---------- Number keypad typing ----------
  SB.stakeShown = function stakeShown() {
    const t = SB.findStakeInput();
    if (!t) return "";
    const raw = (t.tagName === "INPUT") ? (t.value || "") : (t.textContent || "");
    return raw.replace(/[^\d]/g, "").trim();
  };

  SB.keypadEl = function keypadEl() {
    const slip = SB.activeSlip();
    const inSlip = slip ? $$(SEL.keypad, slip).find((k) => vis(k)) : null;
    return inSlip || $$(SEL.keypad).find((k) => vis(k)) || $(SEL.keypad);
  };
  SB.kbOpen = () => vis(SB.keypadEl());

  SB.typeStake = async function typeStake(value) {
    const target = String(value);
    const startEpoch = S.epoch;
    if (SB.stakeShown() === target) return true;
    if (SB.isDesktop()) {
      const inp = SB.findStakeInput();
      if (!inp) { log("no stake input"); return false; }
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(inp, target);
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
      try { inp.blur(); } catch (e) {}
      await sleep(200);
      if (S.epoch !== startEpoch) { log("stake typing aborted (preempted)"); return false; }
      const shown = SB.stakeShown();
      if (shown === target) return true;
      log(`stake shows ${shown} (wanted ${target})`);
      return false;
    }
    const trig0 = SB.findStakeInput();
    if (!trig0) { log("no stake field found"); return false; }
    SB.uclick(trig0);
    if (!(await waitUntil(() => SB.kbOpen(), 3000, 50))) { log("keypad did not open"); return false; }
    if (S.epoch !== startEpoch) { log("stake typing aborted (preempted)"); return false; }
    await sleep(120);

    const key = (d) => {
      const k = SB.keypadEl();
      if (!k) return null;
      return $$("[data-op^='betslip-keyboard-']", k).find((b) => {
        const op = (b.getAttribute("data-op") || "").slice("betslip-keyboard-".length);
        return op === d;
      }) || $$("[data-op^='betslip-keyboard-']", k).find((b) => (b.textContent || "").trim() === d);
    };
    const clearBtn = () => { const k = SB.keypadEl(); return k ? $("[data-key='clear']", k) : $(SEL.kdClear); };
    const doneBtn = () => { const k = SB.keypadEl(); return k ? $("[data-key='done']", k) : $(SEL.kdDone); };

    S._critical = true;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!SB.keypadEl()) break;
        if (S.epoch !== startEpoch) { log("stake typing aborted (preempted)"); return false; }
        if (SB.stakeShown() !== "" && SB.stakeShown() !== "0") {
          const c = clearBtn();
          if (c) SB.uclick(c);
          await waitUntil(() => SB.stakeShown() === "" || SB.stakeShown() === "0", 400, 30);
        }
        let typed = "";
        for (const d of target) {
          if (S.epoch !== startEpoch) { log("stake typing aborted (preempted)"); return false; }
          const btn = key(d);
          if (!btn) { log("keypad missing digit " + d); break; }
          SB.uclick(btn); typed += d;
          await waitUntil(() => SB.stakeShown() === typed, 200, 30);
        }
        const dn = doneBtn();
        if (dn) SB.uclick(dn);
        await waitUntil(() => !SB.kbOpen(), 1000, 40);
        const shown = SB.stakeShown();
        if (shown === target) return true;
        log(`stake shows ${shown} (wanted ${target}) — retry ${attempt + 1}`);
        const t = SB.findStakeInput();
        if (t) SB.uclick(t);
        if (!(await waitUntil(() => SB.kbOpen(), 1500, 50))) break;
        await sleep(120);
      }
      return false;
    } finally {
      S._critical = false;
      if (SB.kbOpen()) { const dn = doneBtn(); if (dn) SB.uclick(dn); }
    }
  };

  // ---------- Place / confirm ----------
  SB.placeControl = function placeControl(el) {
    if (!el) return null;
    if (el.tagName === "SPAN" && el.parentElement) return el.parentElement;
    return el;
  };

  SB.placeScope = function placeScope() {
    const fast = $(".m-fast-stake-wrapper, .m-fast-betslip, [data-op='fast-betslip-wrap'], [data-op='fast-betslip-container']");
    if (fast && vis(fast) && $(SEL.place, fast)) return fast;
    const inp = SB.findStakeInput();
    if (inp && vis(inp) && inp.closest) {
      const s = inp.closest(".m-fast-stake, .m-fast-stake-wrapper, .m-betslips-show, .m-betslips, .m-betslip, [data-op='fast-betslip-container'], [data-op='fast-betslip-single-container'], [data-op='fast-betslip-multiple-container']");
      if (s) return s;
    }
    return SB.activeSlip();
  };

  SB.usablePlaceControl = function usablePlaceControl(el, wantDisabled) {
    if (!el || isOwnUi(el)) return null;
    const ctl = SB.placeControl(el);
    if (!ctl || !vis(ctl)) return null;
    const dead = isDisabledControl(el) || isDisabledControl(ctl) ||
      !!(ctl.closest && isDisabledControl(ctl.closest(".place-bet")));
    return !!wantDisabled === !!dead ? ctl : null;
  };

  SB.getPlaceBetButton = function getPlaceBetButton(wantDisabled) {
    if (SB.isDesktop()) {
      const b = $("[data-op='desktop-betslip-place-bet-button']");
      if (b && vis(b) && !!wantDisabled === isDisabledControl(b)) return b;
      return null;
    }
    const fast = $(".m-fast-stake-wrapper, .m-fast-betslip, [data-op='fast-betslip-wrap'], [data-op='fast-betslip-container']");
    if (fast && vis(fast)) {
      const fb = SB.usablePlaceControl($(SEL.place, fast), wantDisabled);
      if (fb) return fb;
      const fa = $$(SEL.placeAlt, fast).map((b) => SB.usablePlaceControl(b, wantDisabled)).find(Boolean);
      if (fa) return fa;
    }
    const slip = SB.placeScope();
    if (slip) {
      const single = SB.usablePlaceControl($(SEL.place, slip), wantDisabled);
      if (single) return single;
      const alt = $$(SEL.placeAlt, slip).map((b) => SB.usablePlaceControl(b, wantDisabled)).find(Boolean);
      if (alt) return alt;
    }
    const any =
      $$(SEL.place).map((b) => SB.usablePlaceControl(b, wantDisabled)).find(Boolean) ||
      $$(SEL.placeAlt).map((b) => SB.usablePlaceControl(b, wantDisabled)).find(Boolean) ||
      $$(".place-bet").map((b) => SB.usablePlaceControl(b, wantDisabled)).find(Boolean);
    return any || null;
  };

  SB.placeClickTarget = function placeClickTarget(fallback) {
    const fresh = SB.getPlaceBetButton();
    if (fresh) return fresh;
    if (!fallback) return null;
    const ctl = SB.placeControl(fallback);
    if (!ctl || !vis(ctl)) return null;
    if (isDisabledControl(ctl) || isDisabledControl(fallback) ||
        (ctl.closest && isDisabledControl(ctl.closest(".place-bet")))) return null;
    return ctl;
  };

  SB.waitForPlaceButton = async function waitForPlaceButton(timeoutMs) {
    const deadline = Date.now() + (timeoutMs || 1500);
    let el = SB.getPlaceBetButton();
    while (!el && Date.now() < deadline) {
      await sleep(100);
      el = SB.getPlaceBetButton();
    }
    return el;
  };

  SB.getAcceptChangesButton = function getAcceptChangesButton() {
    const scope = $(".m-betslip-wrapper, [data-op='Betslip-panel'], [data-op='fast-betslip-container'], .m-betslips") || document;
    if (!scope) return null;
    return $$("button, [role='button']", scope)
      .find((b) => !isOwnUi(b) && vis(b) && /^\s*accept\s*changes?\s*$/i.test((b.textContent || "").trim())) || null;
  };

  SB.siteBlockerDialog = function siteBlockerDialog() {
    const dialogs = $$("[role='dialog'], .m-dialog, .m-dialog__wrapper, [class*='dialog' i], [class*='modal' i]").filter(vis);
    for (const d of dialogs) {
      const t = (d.textContent || "").toLowerCase();
      if (/already being processed|request is already processed|try again after a few minutes/.test(t)) return d;
    }
    return null;
  };

  SB.acceptChanges = async function acceptChanges() {
    const b = SB.getAcceptChangesButton();
    if (!b) return false;
    log("Odds changed — clicking Accept Changes");
    SB.uclick(b);
    await sleep(700);
    return true;
  };

  SB.confirmModalEl = function confirmModalEl() {
    if (SB.isDesktop()) {
      const d = $("[data-op='desktop-betslip-confirm-modal'], [data-op='desktop-betslip-confirm-button'], .m-dialog--confirm, .m-dialog-confirm");
      if (d && vis(d)) return d;
    }
    const wrap = $(
      "[data-op='betslip-confirm-to-pay-modal'], [data-op='betslip-confirm-to-pay-content'], .m-confirm-to-pay, [data-op='betslip-confirm-wrap'], .m-betslip-confirm, .betslip-confirm, .m-dialog--confirm"
    );
    if (wrap && vis(wrap)) return wrap;
    return null;
  };

  SB.confirmModalOpen = function confirmModalOpen() {
    if (SB.isDesktop()) {
      const b = $("[data-op='desktop-betslip-confirm-button']");
      if (b && vis(b)) return true;
    }
    const modal = SB.confirmModalEl();
    if (modal && vis(modal)) return true;
    const b = SB.getConfirmButton();
    if (b && vis(b)) return true;
    return false;
  };

  SB.getConfirmButton = function getConfirmButton() {
    if (SB.isDesktop()) {
      const b = $("[data-op='desktop-betslip-confirm-button']");
      if (b && vis(b)) return b;
      const dModal = $("[data-op='desktop-betslip-confirm-modal'], .m-dialog--confirm, .m-dialog-confirm");
      if (dModal && vis(dModal)) {
        const db = dModal.querySelector("[data-op='desktop-betslip-confirm-button'], [data-op='desktop-betslip-confirm-btn'], .af-button--primary, button.is-primary, button");
        if (db && vis(db)) return db;
      }
    }
    const modal = SB.confirmModalEl();
    if (!modal) return null;

    const exactSelectors = [
      "[data-op='betslip-confirm']",
      "[data-op='betslip-confirm-to-pay-confirm']",
      "[data-op='confirm-to-pay-confirm']",
      "[data-op='confirm-btn']",
      "[data-op='confirm-button']",
      "[data-op='betslip-confirm-btn']",
      "button.m-confirm-btn",
      ".m-confirm-btn",
      "button.btn-confirm",
      ".btn-confirm",
      "button.af-button--primary",
      "button.es-button--primary",
      "button.m-btn--primary"
    ];
    for (const sel of exactSelectors) {
      const el = modal.querySelector(sel);
      if (el && vis(el)) return el;
    }
    return null;
  };

  SB.getConfirmCancelButton = function getConfirmCancelButton() {
    if (SB.isDesktop()) { const b = $("[data-op='desktop-betslip-cancel-button']"); return vis(b) ? b : null; }
    const modal = SB.confirmModalEl();
    if (!modal) return null;
    const b = modal.querySelector("[data-op='betslip-confirm-cancel'], [data-op='betslip-confirm-to-pay-cancel']");
    return b && vis(b) ? b : null;
  };

  SB.confirmAmount = function confirmAmount() {
    const e = $(SEL.confirmStake);
    return e ? (e.textContent || "").trim() : null;
  };

  SB.dismissConfirmModal = async function dismissConfirmModal() {
    const cancelEpoch = S.epoch;
    if (!SB.confirmModalOpen()) return true;
    const c = SB.getConfirmCancelButton();
    if (c) { if (S.epoch !== cancelEpoch) return; SB.uclick(c); await waitUntil(() => !SB.confirmModalOpen(), 1500, 60); }
    S.confirmOpenSeen = false;
    return !SB.confirmModalOpen();
  };

  // ---------- Balance ----------
  SB.readDomBalance = function readDomBalance() {
    const el = $("[data-op='betslip-multi-balance']") || $(".m-login-balance .m-balance") || $(".m-balance");
    if (el) {
      const m = (el.textContent || "").match(/([\d,]+(?:\.\d+)?)/);
      if (m) { const n = parseFloat(m[1].replace(/,/g, "")); if (isFinite(n) && n > 0) { S.balance = n; S.balanceKnown = true; return n; } }
    }
    return 0;
  };
  SB.readBalance = function readBalance() {
    return SB.readDomBalance() || (S.balanceKnown ? S.balance : 0);
  };

  // ---------- Staging Transitions ----------
  SB.auxDomBlocked = function auxDomBlocked() {
    if (S.cfg.apiDirect) return false;
    if (!S.auxReady) { log("Aux setting is loading — order skipped"); return true; }
    if (!S.auxPick) return false;
    log("Aux market requires API direct submit — no single-game order sent");
    return true;
  };
  SB.stageAttack = async function stageAttack(team, internal, overrideMasterStake) {
    if (SB.auxDomBlocked()) return;
    if (S.chain && !internal) { log("sequence running — ignoring attack"); return; }
    const sameOpt = SB.isSameOption();
    if (!internal && (S.team === team || sameOpt) && S.stage === "dangerous" && SB.slipHasSelection(null, S.odds)) {
      if (S.team !== team) {
        S.team = team;
        log(`ATTACK ${team.toUpperCase()}: same option as previous — already staged/staked`);
        if (typeof SB.renderHud === "function") SB.renderHud();
      } else {
        log(`ATTACK ${team.toUpperCase()}: already staked — skipped`);
      }
      return;
    }
    let token;
    if (internal && S._chainToken !== null && S._chainToken !== undefined) token = S._chainToken;
    else { token = await acquire("attack", "attack:" + team); if (token === null) return; }
    try {
      if (!internal && (S.team === team || sameOpt) && S.stage === "dangerous" && SB.slipHasSelection(null, S.odds)) {
        if (S.team !== team) {
          S.team = team;
          log(`ATTACK ${team.toUpperCase()}: same option as previous — already staged/staked`);
          if (typeof SB.renderHud === "function") SB.renderHud();
        } else {
          log(`ATTACK ${team.toUpperCase()}: already staked — skipped`);
        }
        return;
      }
      SB.dismissPopups();

      if (SB.confirmModalOpen()) {
        log(`BACK from confirm modal -> ${team.toUpperCase()}`);
        await SB.dismissConfirmModal();
        if (stale(token)) return;
        if (S.team === team || sameOpt) {
          S.team = team;
          S.stage = "dangerous";
          if (SB.freshBound()) {
            const oddsNow = team === "home" ? SB.btnOdds(S.bound.homeBtn) : SB.btnOdds(S.bound.awayBtn);
            if (oddsNow && Math.abs(oddsNow - S.odds) > 0.001) {
              S.odds = oddsNow;
              const ns = SB.calcStake(oddsNow);
              if (ns) { S.stake = ns; await SB.typeStake(ns); }
            }
          }
          return;
        }
      }

      if (S.team && S.team !== team && S.stage !== "idle") {
        if (!sameOpt) {
          log(`team switch ${S.team.toUpperCase()} -> ${team.toUpperCase()}; clearing previous`);
          await SB.clearFlow(true);
          if (stale(token)) return;
        } else {
          log(`team switch ${S.team.toUpperCase()} -> ${team.toUpperCase()}; same option — preserving betslip`);
        }
      }
      S.team = team; S.stage = "attack"; S.oddsChangedDuringConfirm = false;

      const targetTitle = String(S.cfg.marketTitle || "").trim();
      if (targetTitle && S.bound && S.bound.card && !SB.titleMatches(SB.cardTitle(S.bound.card), targetTitle)) {
        log(`market changed ("${targetTitle}" -> "${SB.cardTitle(S.bound.card)}") — unbinding`);
        S.bound = null;
        S.stage = "idle";
        return;
      }

      if (!SB.freshBound()) {
        await SB.ensureMarketFound(token);
        if (stale(token)) return;
        if (!SB.freshBound()) { log("market failed to load"); S.stage = "idle"; return; }
      }
      if (stale(token)) return;

      const odds = team === "home" ? SB.btnOdds(S.bound.homeBtn) : SB.btnOdds(S.bound.awayBtn);
      S.odds = odds; S.oddsHome = SB.btnOdds(S.bound.homeBtn); S.oddsAway = SB.btnOdds(S.bound.awayBtn); S.lastOddsSeen = odds;
      if (!odds) { log("no live odds (market locked?)"); return; }

      const btn = team === "home" ? S.bound.homeBtn : S.bound.awayBtn;
      if (SB.selectionCount() > 0 && !SB.isBtnActive(btn) && !SB.slipHasSelection(null, odds) && !sameOpt) {
        log("clearing pre-existing betslip selection(s)");
        await SB.clearAllBetslipSelections();
        if (stale(token)) return;
        await SB.ensureSlipExpanded();
      }
      const already = SB.isBtnActive(btn) || SB.slipHasSelection(null, odds);
      if (already) log(`ATTACK ${team.toUpperCase()} @ ${odds} (already selected — staking)`);
      else {
        log(`ATTACK ${team.toUpperCase()} @ ${odds}`);
        SB.uclick(btn);
        await waitUntil(() => SB.isBtnActive(btn) || SB.slipHasSelection(null, odds), 1500, 60);
      }

      if (!(await SB.ensureSlipExpanded())) { log("slip did not expand"); return; }
      if (stale(token)) return;
      const stake = SB.calcStake(odds, overrideMasterStake);
      if (!stake) { log(`stake n/a (odds ${odds})`); return; }
      S.stake = stake;
      if (SB.stakeShown() !== String(stake)) {
        if (!(await SB.typeStake(stake))) { log("stake typing failed"); S.stage = "idle"; return; }
      }
      if (stale(token)) return;
      S.stage = "dangerous";
      log(`stake=${stake}  win=${(odds * stake).toFixed(2)}  profit=${((odds - 1) * stake).toFixed(2)} (cap=${S.cfg.targetProfit})  READY`);
      if (S.syncRole === "follower" && S.syncClient) {
        S.syncClient.sendTelemetry({
          action: "ATTACK",
          status: "ARMED",
          odds,
          stake: S.stake,
          balance: S.balance
        });
      }
    } catch (e) { log("attack error: " + e.message); S.stage = "idle"; }
    finally { if (!internal || token !== S._chainToken) release(token); if (typeof SB.renderHud === "function") SB.renderHud(); }
  };

  SB.stageDangerous = async function stageDangerous(internal) {
    if (SB.auxDomBlocked()) return;
    if (S.chain && !internal) return;
    if (S.stage !== "dangerous" && S.stage !== "attack") { log("not in dangerous stage"); return; }
    if (!internal && SB.confirmModalOpen()) { log("DANGEROUS: confirm modal already open — skipped"); return; }
    let token;
    if (internal && S._chainToken !== null && S._chainToken !== undefined) token = S._chainToken;
    else { token = await acquire("dangerous"); if (token === null) return; }
    try {
      if (SB.confirmModalOpen()) { log("DANGEROUS: confirm modal already open — aborted"); return; }
      const exp = await SB.ensureSlipExpanded();
      if (!exp) { log("slip not expanded for place-bet"); return; }
      const pb = await SB.waitForPlaceButton(1600);
      if (!pb) {
        const dead = SB.getPlaceBetButton(true);
        log(dead ? "Place Bet disabled — not clicking (market settling/suspended)" : "no Place Bet button");
        return;
      }
      if (window.loginStatus === false) { log("NOT LOGGED IN — place-bet would redirect"); return; }
      if (pb.classList && pb.classList.contains("bet-accept-change")) {
        log("DANGEROUS: accepting odds change");
        SB.uclick(pb);
        await sleep(450);
        if (stale(token)) return;
        if (SB.confirmModalOpen()) {
          S.stage = "goal"; S.confirmOpenSeen = true;
          log(`DANGEROUS -> confirm: ${SB.confirmAmount() || "?"}  AWAITING GOAL`);
          return;
        }
      }

      if (SB.freshBound()) {
        const on = S.team === "home" ? SB.btnOdds(S.bound.homeBtn) : SB.btnOdds(S.bound.awayBtn);
        S.oddsHome = SB.btnOdds(S.bound.homeBtn); S.oddsAway = SB.btnOdds(S.bound.awayBtn);
        if (on && Math.abs(on - S.odds) > 0.001) {
          log(`odds moved ${S.odds} -> ${on}; re-staking`);
          S.odds = on; const st = SB.calcStake(on); if (st) { S.stake = st; await SB.typeStake(st); }
        }
      }
      if (stale(token)) return;

      const clicked = await clickAndVerify(() => SB.placeClickTarget(pb), SB.confirmModalOpen, 3000, true);
      if (!SB.confirmModalOpen() && SB.getAcceptChangesButton()) {
        log("Odds changed before confirm — accepting changes and placing again");
        await SB.acceptChanges();
        const pb2 = await SB.waitForPlaceButton(3000);
        if (pb2) {
          await sleep(350);
          await clickAndVerify(() => SB.placeClickTarget(pb2), SB.confirmModalOpen, 3500, true);
        }
      }
      if (SB.confirmModalOpen()) {
        S.stage = "goal"; S.confirmOpenSeen = true;
        log(`DANGEROUS -> confirm: ${SB.confirmAmount() || "?"}  AWAITING GOAL`);
      } else if (SB.getAcceptChangesButton()) {
        log("Odds still changing — Accept Changes pending");
        S.stage = "dangerous";
      } else {
        log(clicked ? "Place Bet clicked but confirm did not appear" : "Place Bet not clickable");
        S.stage = "dangerous";
      }
    } catch (e) { log("dangerous error: " + e.message); }
    finally { if (!internal || token !== S._chainToken) release(token); if (typeof SB.renderHud === "function") SB.renderHud(); }
  };

  SB.stageGoal = async function stageGoal(internal) {
    if (SB.auxDomBlocked()) return;
    if (S.chain && !internal) return;
    if (!SB.confirmModalOpen() && !SB.getConfirmButton()) { log("no confirm modal open"); return; }
    let token;
    if (internal && S._chainToken !== null && S._chainToken !== undefined) token = S._chainToken;
    else { token = await acquire("goal"); if (token === null) return; }
    try {
      const oddsNow = S.team ? (S.team === "home" ? S.oddsHome : S.oddsAway) : 0;
      if (oddsNow && Math.abs(oddsNow - S.odds) > 0.001) { S.oddsChangedDuringConfirm = true; log(`ODDS MOVED ${S.odds} -> ${oddsNow} while confirming`); }
      let c = SB.getConfirmButton();
      if (!c) {
        c = await waitUntil(() => SB.getConfirmButton(), 1500, 50);
      }
      if (!c) { log("no Confirm button"); return; }
      if (stale(token)) { log("goal aborted before confirm"); return; }
      log(`GOAL: CONFIRM sent (${SB.confirmAmount() || "?"})`);
      const successSeen = () => !!SB.successDialogEl();
      const prevCritical = S._critical;
      S._critical = true;
      try {
        await clickAndVerify(() => SB.getConfirmButton() || c, successSeen, 10000, true);
        await waitUntil(() => successSeen() || !!SB.getAcceptChangesButton() || !!SB.siteBlockerDialog(), 50000, 200);
        if (!successSeen() && SB.getAcceptChangesButton()) {
          log("Odds changed during confirm — accepting changes and re-placing");
          await SB.acceptChanges();
          const pb2 = await SB.waitForPlaceButton(4000);
          if (pb2) {
            await clickAndVerify(() => SB.placeClickTarget(pb2), SB.confirmModalOpen, 5000, true);
            if (SB.confirmModalOpen()) {
              await sleep(150);
              await clickAndVerify(() => SB.getConfirmButton(), successSeen, 10000, true);
              await waitUntil(() => successSeen() || !!SB.getAcceptChangesButton() || !!SB.siteBlockerDialog(), 50000, 200);
            }
          }
        }
      } finally { S._critical = prevCritical; }

      await sleep(500);
      const blocker = SB.siteBlockerDialog();
      const stillAccept = !!SB.getAcceptChangesButton();
      const placedOk = SB.isDesktop() ? (successSeen() && !blocker) : (successSeen() && !blocker && !stillAccept);
      const done = placedOk || !SB.confirmModalOpen();
      if (done) {
        const lastStake = S.stake;
        const placedTeam = S.team || (S.tabRole === "away" ? "away" : "home");
        S.stage = "idle"; S.team = null; S.confirmOpenSeen = false;
        S._placed = placedOk;
        if (lastStake && !SB.readDomBalance() && S.balanceKnown) S.balance = Math.max(0, S.balance - lastStake);
        if (placedOk) log(`BET SUCCESSFUL ✓ (bal ≈ ${S.balanceKnown ? S.balance.toFixed(2) : "?"})`);
        else if (blocker) log("site blocked the request (already being processed) — not placed");
        else if (stillAccept) log("confirm closed with Accept Changes pending — not placed");
        else log("confirm modal closed (check Open Bets)");
        if (S.syncRole === "follower" && S.syncClient) {
          S.syncClient.sendTelemetry({
            action: "CONFIRM",
            status: placedOk ? "PLACED" : "FAILED",
            placed: placedOk,
            odds: S.odds,
            stake: lastStake,
            balance: S.balance
          });
        }
        if (!internal && placedOk) await SB.postSettlementFlow(placedTeam);
      } else {
        log("modal still open — confirm may have failed");
        if (S.syncRole === "follower" && S.syncClient) {
          S.syncClient.sendTelemetry({
            action: "CONFIRM",
            status: "FAILED",
            placed: false,
            error: "Modal still open"
          });
        }
      }
    } catch (e) { log("goal error: " + e.message); }
    finally { if (!internal || token !== S._chainToken) release(token); if (typeof SB.renderHud === "function") SB.renderHud(); }
  };

  SB.runSequence = async function runSequence(team, withConfirm) {
    if (SB.auxDomBlocked()) return;
    if (S.chain) { log("busy"); return; }
    if (S.busy) { log("sequence: action in progress — skipped"); return; }
    const token = await acquire("sequence", "sequence:" + team);
    if (token === null) return;
    S.chain = true; S._chainToken = token;
    try {
      if ((SB.confirmModalOpen() || SB.getConfirmButton()) && withConfirm) {
        log(`SEQUENCE ${team.toUpperCase()}: confirm modal already open -> clicking confirm immediately`);
        await SB.stageGoal(true);
        if (S.stage === "idle" && S._placed) await SB.postSettlementFlow(team);
        return;
      }

      await SB.stageAttack(team, true);
      if (S.stage === "dangerous" && !stale(token)) {
        await SB.stageDangerous(true);
        if (withConfirm && !stale(token)) {
          if (!SB.confirmModalOpen()) {
            await waitUntil(() => SB.confirmModalOpen() || !!SB.getConfirmButton(), 2500, 50);
          }
          if ((SB.confirmModalOpen() || SB.getConfirmButton()) && !stale(token)) {
            await sleep(80);
            await SB.stageGoal(true);
          }
        }
      }
      if (withConfirm && S.stage === "idle" && S._placed) await SB.postSettlementFlow(team);
    } finally {
      S.chain = false; S._chainToken = null; release(token); if (typeof SB.renderHud === "function") SB.renderHud();
    }
  };

  SB.strikeDangerousAndGoal = async function strikeDangerousAndGoal(team) {
    if (SB.auxDomBlocked()) return false;
    if (S.cfg.apiDirect) {
      log(`⚡ API STRIKE ${team.toUpperCase()} (instant submit)`);
      if (typeof SB.apiOrder === "function") return SB.apiOrder(team);
      return false;
    }
    if (S.chain) { log("busy"); return; }
    if (S.busy && S.heldBy === "attack") {
      const t0 = Date.now();
      while (S.busy && S.heldBy === "attack" && Date.now() - t0 < 3000) await sleep(50);
    }
    if (S.busy) { log("strike: action in progress — skipped"); return; }
    const token = await acquire("strike", "strike:" + team);
    if (token === null) return;
    S.chain = true; S._chainToken = token;
    try {
      const targetTitle = String(S.cfg.marketTitle || "").trim();
      if (targetTitle && S.bound && S.bound.card && !SB.titleMatches(SB.cardTitle(S.bound.card), targetTitle)) {
        log(`STRIKE: market changed ("${targetTitle}" -> "${SB.cardTitle(S.bound.card)}") — skipped`);
        S.bound = null;
        return;
      }
      log(`⚡ STRIKE ${team.toUpperCase()} (2-Tab Direct Dangerous -> Goal)`);
      if (SB.confirmModalOpen() || SB.getConfirmButton()) {
        log(`STRIKE ${team.toUpperCase()}: confirm modal already open -> clicking confirm immediately`);
        await SB.stageGoal(true);
        if (S.stage === "idle" && S._placed) await SB.postSettlementFlow(team);
        return;
      }

      const sameOpt = SB.isSameOption();
      if ((S.stage !== "dangerous" && S.stage !== "attack") || (S.team !== team && !sameOpt)) {
        log(`STRIKE: not armed on ${team.toUpperCase()} — attacking now`);
        await SB.stageAttack(team, true);
      } else if (S.team !== team && sameOpt) {
        S.team = team;
        log(`STRIKE: ${team.toUpperCase()} shares same option as previous — proceeding directly`);
      }
      if ((S.stage === "dangerous" || S.stage === "attack") && !stale(token)) {
        await SB.stageDangerous(true);
        if (!stale(token)) {
          if (!SB.confirmModalOpen()) {
            await waitUntil(() => SB.confirmModalOpen() || !!SB.getConfirmButton(), 2500, 50);
          }
          if ((SB.confirmModalOpen() || SB.getConfirmButton()) && !stale(token)) {
            await sleep(80);
            await SB.stageGoal(true);
          }
        }
      }
      if (S.stage === "idle" && S._placed) {
        await SB.postSettlementFlow(team);
      }
    } finally {
      S.chain = false; S._chainToken = null; release(token); if (typeof SB.renderHud === "function") SB.renderHud();
    }
  };

  SB.autoPreArmIfTabRole = async function autoPreArmIfTabRole(force) {
    if (S.cfg.apiDirect) return;
    if (S.tabRole !== "home" && S.tabRole !== "away") return;
    if (S.chain || S.busy) return;
    if (!force && S.team === S.tabRole && (SB.confirmModalOpen() || S.stage === "goal")) return;

    if (S.team && S.team !== S.tabRole && S.stage !== "idle") {
      log(`2-Tab mode: Clearing ${S.team.toUpperCase()} before arming dedicated ${S.tabRole.toUpperCase()}`);
      await SB.clearFlow(true);
    }
    if (S.chain || S.busy) return;
    if (SB.confirmModalOpen()) return;
    log(`2-Tab mode: Pre-arming ${S.tabRole.toUpperCase()} -> Stay on Confirm`);
    await SB.runSequence(S.tabRole, false);
  };

  SB.postSettlementFlow = async function postSettlementFlow(team) {
    if (S.cfg.apiDirect) { S.stage = "idle"; S.team = null; return; }
    const targetTeam = team || (S.tabRole === "away" ? "away" : "home");

    if (S.cfg.rebetEnabled) {
      log("Bet settled: checking for Rebet availability...");
      let rb = null;
      const t0 = Date.now();
      while (Date.now() - t0 < 2000) {
        rb = SB.getRebetButton();
        if (rb) break;
        await sleep(100);
      }
      if (rb) {
        log("Rebet button detected -> starting rebet cycle");
        SB.maybeStartRebet();
        return;
      } else {
        log("Rebet unavailable -> proceeding to auto re-arm");
      }
    }

    const ok = SB.successOkButton();
    if (ok && vis(ok)) { SB.uclick(ok); await sleep(300); }
    if (SB.selectionCount() > 0) { await SB.clearAllBetslipSelections(); }
    S.stage = "idle"; S.team = null; S.confirmOpenSeen = false;

    if (S.tabRole === "home" || S.tabRole === "away") {
      log(`2-Tab mode: Auto-re-arming ${S.tabRole.toUpperCase()}`);
      await sleep(350);
      if (!SB.confirmModalOpen() && !S.busy && !S.chain) {
        await SB.runSequence(S.tabRole, false);
      }
    }
  };

  // ---------- Clearing & dismissals ----------
  SB.checkAndDismissRemoveBetslipDialog = function checkAndDismissRemoveBetslipDialog(root) {
    if (!root || !root.querySelectorAll) return false;
    const docText = (root.textContent || "") || "";
    if (!/remove betslip|are you sure to remove all items|remove all items|clear betslip|remove all selections|delete all/i.test(docText)) return false;

    const dialogs = [];
    const sel = ".es-dialog, .m-dialog, .es-dialog-wrap, .m-pop-box, .m-modal, .m-box, [class*='dialog'], [class*='popup'], [class*='modal'], [class*='pop-box'], [role='dialog'], [role='alertdialog']";
    const found = root.querySelectorAll(sel);
    for (const el of found) dialogs.push(el);
    if (root.matches && root.matches(sel)) dialogs.push(root);

    for (const d of dialogs) {
      if (!d || !d.querySelectorAll) continue;

      if (d.closest(SEL.confirmWrap) || d.closest("[data-op='betslip-confirm-to-pay-modal']") || d.closest("[data-op='betslip-confirm-to-pay-content']") || d.closest(".m-confirm-to-pay") || d.closest("[data-op='desktop-betslip-confirm-modal']")) {
        continue;
      }
      if (d.querySelector(SEL.confirmWrap) || d.querySelector(SEL.confirmBtn) || d.querySelector("[data-op='betslip-confirm-to-pay-confirm']") || d.querySelector("[data-op='desktop-betslip-confirm-button']")) {
        continue;
      }

      const txt = (d.textContent || "").toLowerCase();
      if ((!txt.includes("remove betslip") && !txt.includes("are you sure to remove all items") && !txt.includes("remove all items") && !txt.includes("clear betslip") && !txt.includes("remove all selections") && !txt.includes("delete all")) ||
          txt.includes("confirm to pay") || txt.includes("place bet") || txt.includes("confirm bet")) {
        continue;
      }
      if (!vis(d)) continue;

      const okBtn = d.querySelector("[data-op='remove-betslip-confirm-dialog-ok'], [data-op*='remove-betslip'][data-op*='ok'], [data-op='dialog-ok'], [data-op='confirm-dialog-ok'], .es-dialog-footer .es-button--primary, .m-dialog-footer .m-btn--primary, .m-dialog .btn-ok, .m-dialog-footer button:last-child") ||
        Array.from(d.querySelectorAll("button, .btn, [role='button'], span, div, a")).find((el) => {
          if (!vis(el)) return false;
          const bTxt = (el.textContent || "").trim().toLowerCase();
          return bTxt === "ok" || bTxt === "yes" || bTxt === "confirm" || bTxt === "remove" || bTxt === "delete" || bTxt === "clear";
        });

      if (okBtn) {
        if (d._sbfb_ok_clicked && Date.now() - d._sbfb_ok_clicked < 500) continue;
        d._sbfb_ok_clicked = Date.now();
        SB.uclick(okBtn);
        log("Auto-clicked OK on Remove Betslip dialog");
        return true;
      }
    }
    return false;
  };

  try {
    let _rdT = 0;
    const _removeDialogObserver = new MutationObserver((muts) => {
      let any = false;
      for (const m of muts) {
        if (m.type === "childList") {
          for (const n of m.addedNodes) {
            if (n.nodeType === 1) SB.checkAndDismissRemoveBetslipDialog(n);
            any = true;
          }
        } else if (m.type === "attributes" && m.target && m.target.nodeType === 1) {
          SB.checkAndDismissRemoveBetslipDialog(m.target);
          any = true;
        }
      }
      if (any) {
        clearTimeout(_rdT);
        _rdT = setTimeout(() => SB.checkAndDismissRemoveBetslipDialog(document.body || document), 150);
      }
    });
    _removeDialogObserver.observe(document.documentElement || document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class"]
    });
  } catch (_) {}

  SB.dismissPopups = function dismissPopups() {
    SB.neutralizeBookingCode();
    const g = $(SEL.guideClose);
    if (vis(g)) SB.uclick(g);
    for (const sel of ["[class*=dialog] [class*=close]", "[class*=popup] [class*=close]", "[class*=modal] [class*=close]"]) {
      const e = $$(sel).find((x) => vis(x) && !x.closest(SEL.confirmWrap));
      if (e) { SB.uclick(e); break; }
    }
  };

  SB.hideBooking = function hideBooking(el) {
    if (!el) return;
    try { el.setAttribute("data-sbfb-booking-hidden", "1"); el.style.display = "none"; } catch (e) {}
  };

  SB.neutralizeBookingCode = function neutralizeBookingCode() {
    for (const inp of $$("input")) {
      if (!/booking\s*code/i.test(inp.placeholder || "")) continue;
      try {
        inp.setAttribute("data-sbfb-neutralized", "1");
        inp.readOnly = true;
        inp.tabIndex = -1;
        if (!inp.disabled) inp.disabled = true;
        if (document.activeElement === inp) inp.blur();
      } catch (e) {}
      const group = inp.parentElement;
      SB.hideBooking(group);
      SB.hideBooking(inp);
      const scope = (group && group.parentElement) || document;
      for (const el of $$("p, span", scope)) {
        if (/booking code/i.test((el.textContent || "").trim())) SB.hideBooking(el);
      }
    }
    for (const b of $$("[data-sbfb-booking-hidden]")) SB.hideBooking(b);
  };

  SB.collapseBetslipDrawer = async function collapseBetslipDrawer() {
    const cancelEpoch = S.epoch;
    if (SB.isDesktop()) return true;
    if (!SB.slipShown()) return true;

    for (let attempt = 0; attempt < 3; attempt++) {
      const closeHandle = $(
        ".wrapper-item.middle.close, .wrapper-item.close, [data-op='empty-betslip-popup'] .close, [data-op='fast-betslip-single-close'], [data-op='fast-betslip-multiple-close'], [data-op='fast-betslip-close'], [data-op='betslip-close'], [data-op='close-betslip'], .m-betslips-close, .m-betslip-close, .head-container .close"
      );
      if (closeHandle && vis(closeHandle)) {
        if (S.epoch !== cancelEpoch) return; SB.uclick(closeHandle);
        await sleep(200);
        if (!SB.slipShown()) return true;
      }

      const emptyPopup = $("[data-op='empty-betslip-popup'], .m-betslips-show");
      if (emptyPopup && vis(emptyPopup)) {
        const chevron = emptyPopup.querySelector(".icon-font-base, .close, .wrapper-item.middle");
        if (chevron && vis(chevron)) {
          if (S.epoch !== cancelEpoch) return; SB.uclick(chevron);
          await sleep(200);
          if (!SB.slipShown()) return true;
        }

        const mask = $(".drawer__mask, .m-betslips-mask, .m-mask, [class*='mask']");
        if (mask && vis(mask)) {
          if (S.epoch !== cancelEpoch) return; SB.uclick(mask);
          await sleep(200);
          if (!SB.slipShown()) return true;
        }

        const betIcon = $(SEL.openBtn) || $(SEL.openBtnAlt);
        if (betIcon && vis(betIcon)) {
          if (S.epoch !== cancelEpoch) return; SB.uclick(betIcon);
          await sleep(200);
          if (!SB.slipShown()) return true;
        }
      }

      await sleep(150);
    }
    return !SB.slipShown();
  };

  SB.clearAllBetslipSelections = async function clearAllBetslipSelections() {
    const cancelEpoch = S.epoch;
    if (SB.isDesktop()) {
      for (let i = 0; i < 12; i++) {
        const dels = $$(".m-betslip-wrapper .m-icon-delete, .m-betslip-wrapper [class*=delete], .m-betslip-wrapper [class*=remove]").filter(vis);
        if (!dels.length) break;
        if (S.epoch !== cancelEpoch) return; SB.uclick(dels[0]);
        await sleep(350);
      }
      log(SB.selectionCount() === 0 ? "betslip cleared" : `betslip still has ${SB.selectionCount()} selection(s)`);
      return;
    }

    if (!SB.slipShown()) {
      if (S.bound) {
        if (S.bound.homeBtn && SB.isBtnActive(S.bound.homeBtn)) { if (S.epoch !== cancelEpoch) return; SB.uclick(S.bound.homeBtn); await sleep(150); }
        if (S.bound.awayBtn && SB.isBtnActive(S.bound.awayBtn)) { if (S.epoch !== cancelEpoch) return; SB.uclick(S.bound.awayBtn); await sleep(150); }
      }
      const activeBtns = $$(".m-outcome.is-active, .m-outcome.active, [aria-pressed='true']").filter(vis);
      for (const btn of activeBtns) {
        if (S.epoch !== cancelEpoch) return; SB.uclick(btn);
        await sleep(100);
      }
      const singleRemove = $(
        "[data-op='fast-betslip-single-content-remove'], [data-op='fast-betslip-single-remove'], [data-op='betslip-single-remove'], .m-fast-betslip-remove"
      );
      if (singleRemove && vis(singleRemove)) {
        if (S.epoch !== cancelEpoch) return; SB.uclick(singleRemove);
        await sleep(250);
        if (S.epoch !== cancelEpoch) return; SB.checkAndDismissRemoveBetslipDialog(document.body || document);
      }
      if (SB.selectionCount() === 0) {
        log("betslip cleared");
        return;
      }
    }

    for (let pass = 0; pass < 5; pass++) {
      if (SB.selectionCount() === 0) break;
      let acted = false;

      const singleRemove = $(
        "[data-op='fast-betslip-single-content-remove'], [data-op='fast-betslip-single-remove'], [data-op='betslip-single-remove'], .m-fast-betslip-remove"
      );
      if (singleRemove && vis(singleRemove)) {
        if (S.epoch !== cancelEpoch) return; SB.uclick(singleRemove);
        await sleep(350);
        if (S.epoch !== cancelEpoch) return; SB.checkAndDismissRemoveBetslipDialog(document.body || document);
        acted = true;
        if (SB.selectionCount() === 0) break;
      }

      if (!SB.slipShown() && !(await SB.ensureSlipExpanded())) {
        if (S.bound) {
          if (S.bound.homeBtn && SB.isBtnActive(S.bound.homeBtn)) { if (S.epoch !== cancelEpoch) return; SB.uclick(S.bound.homeBtn); await sleep(200); acted = true; }
          if (S.bound.awayBtn && SB.isBtnActive(S.bound.awayBtn)) { if (S.epoch !== cancelEpoch) return; SB.uclick(S.bound.awayBtn); await sleep(200); acted = true; }
        }
        break;
      }

      const slip = SB.activeSlip();
      const ra = slip
        ? slip.querySelector(
            "[data-op='betslip-remove-all'], [data-op='remove-all'], [data-op='betslip-clear'], [data-op='betslip-clear-all'], [data-op='fast-betslip-multiple-remove-all'], .m-betslips-clear, .m-betslip-clear, .m-betslip-trash, .m-icon-delete, .m-icon-trash, [class*='remove-all'], [class*='clear-all']"
          )
        : $(SEL.removeAll);

      if (ra && vis(ra)) {
        if (S.epoch !== cancelEpoch) return; SB.uclick(ra);
        await waitUntil(
          () => SB.selectionCount() === 0 || (S.epoch === cancelEpoch && !!SB.checkAndDismissRemoveBetslipDialog(document.body || document)),
          1200,
          40
        );
        if (S.epoch !== cancelEpoch) return; SB.checkAndDismissRemoveBetslipDialog(document.body || document);
        await sleep(300);
        acted = true;
      }

      const rows = SB.slipSelections();
      if (rows.length) {
        for (const row of rows) {
          const del = row.querySelector(
            "[data-op='betslip-remove-item'], [data-op='remove-item'], [data-op='item-delete'], [data-op='delete'], .m-icon-delete, .m-icon-close, .m-icon-trash, .m-delete-btn, [class*='delete'], [class*='remove'], [class*='close'], svg"
          );
          if (del && vis(del)) {
            if (S.epoch !== cancelEpoch) return; SB.uclick(del);
            await sleep(250);
            if (S.epoch !== cancelEpoch) return; SB.checkAndDismissRemoveBetslipDialog(document.body || document);
            acted = true;
          }
        }
      }

      if (S.bound) {
        if (S.bound.homeBtn && SB.isBtnActive(S.bound.homeBtn)) {
          if (S.epoch !== cancelEpoch) return; SB.uclick(S.bound.homeBtn);
          await sleep(200);
          acted = true;
        }
        if (S.bound.awayBtn && SB.isBtnActive(S.bound.awayBtn)) {
          if (S.epoch !== cancelEpoch) return; SB.uclick(S.bound.awayBtn);
          await sleep(200);
          acted = true;
        }
      }

      if (SB.selectionCount() === 0) break;
      if (!acted) break;
    }

    if (SB.slipShown()) {
      await SB.collapseBetslipDrawer();
    }

    log(SB.selectionCount() === 0 ? "betslip cleared" : `betslip still has ${SB.selectionCount()} selection(s)`);
  };

  SB.clearFlow = async function clearFlow(silent) {
    const cancelEpoch = S.epoch;
    if (typeof SB.cancelPickMode === "function") SB.cancelPickMode();
    await SB.dismissConfirmModal();
    const k = SB.keypadEl();
    if (k && vis(k)) {
      const d = $("[data-key='done'], [data-op='betslip-keyboard-done'], [data-op='done-bottom'], .m-keyboard-done", k);
      if (d) { if (S.epoch !== cancelEpoch) return; SB.uclick(d); await sleep(150); }
    }
    await SB.clearAllBetslipSelections();
    if (SB.slipShown()) {
      await SB.collapseBetslipDrawer();
    }
    if (S.epoch !== cancelEpoch) return;
    S.stage = "idle"; S.team = null; S.confirmOpenSeen = false; S.oddsChangedDuringConfirm = false; S._placed = false;
    if (!silent) log("flow RESET (all selections removed)");
  };

  SB.resetNeeded = function resetNeeded() {
    if (S.busy) return S.heldBy !== "reset";
    if (S.chain) return true;
    if (S.stage !== "idle") return true;
    if (typeof SB.picking !== "undefined" && SB.picking) return true;
    const k = SB.keypadEl();
    if (k && vis(k)) return true;
    if (SB.selectionCount() > 0) return true;
    if (SB.slipShown()) return true;
    if (SB.confirmModalOpen()) return true;
    return false;
  };

  SB.cancelFlow = async function cancelFlow(silent) {
    if (!SB.resetNeeded()) { if (!silent) log("reset: already idle — skipped"); return; }
    S.epoch++; S.chain = false; S._chainToken = null;
    const token = S.epoch;
    S.busy = true; S.heldBy = "reset"; S.heldKey = "reset"; S.busySince = Date.now();
    try { await SB.clearFlow(silent); }
    catch (e) { log("cancel error: " + e.message); }
    finally { release(token); if (typeof SB.renderHud === "function") SB.renderHud(); }
  };

  // ---------- Rebet engine ----------
  SB.successModalEl = function successModalEl() {
    const s = $(".fast-betslip-success, [data-op='betslip-success'], [data-op='betslip-success-modal'], [data-op='fast-betslip-success']");
    return s && vis(s) ? s : null;
  };

  SB.successDialogEl = function successDialogEl() {
    const s = SB.successModalEl();
    if (s) return s;
    const rb = SB.getRebetButton();
    if (rb) {
      const d = rb.closest("[role='dialog'], .m-dialog, .m-dialog__wrapper, [class*='modal' i], [class*='dialog' i], [class*='success' i]");
      if (d && vis(d)) return d;
    }
    const ok = $("[data-op='betslip-success-ok'], .fast-betslip-success-ok");
    if (vis(ok)) {
      const d = ok.closest("[role='dialog'], .m-dialog, .m-dialog__wrapper, [class*='modal' i], [class*='dialog' i]");
      if (d && vis(d)) return d;
    }
    const dlgs = $$("[role='dialog'], .m-dialog, .m-dialog__wrapper, [class*='modal' i], [class*='dialog' i]").filter(vis);
    return dlgs.find((d) => /submission successful/i.test(d.textContent || "")) || null;
  };

  SB.successOkButton = function successOkButton() {
    const known = $("[data-op='betslip-success-ok'], .fast-betslip-success-ok");
    if (vis(known)) return known;
    const success = SB.successDialogEl();
    if (success) {
      const b = Array.from(success.querySelectorAll("button, [role='button'], a"))
        .find((el) => /^\s*(ok|done)\s*$/i.test((el.textContent || "").trim()) && vis(el));
      if (b) return b;
    }
    return null;
  };

  SB.getRebetButton = function getRebetButton() {
    if (S.cfg.rebetSelector) { try { const el = $(S.cfg.rebetSelector); if (vis(el)) return el; } catch (e) {} }
    if (SB.isDesktop()) {
      const success = SB.successModalEl();
      if (success) {
        const opBtn = Array.from(success.querySelectorAll("[data-op*='rebet' i], [data-op*='re-bet' i]")).find(vis);
        if (opBtn) return opBtn;
        const textBtn = Array.from(success.querySelectorAll("button, [role='button'], a"))
          .find((b) => /^\s*re-?bet\s*$/i.test((b.textContent || "").trim()) && vis(b));
        if (textBtn) return textBtn;
      }
    }
    const byOp = $$("[data-op*='rebet' i], [data-op*='re-bet' i]").find((e) => vis(e) && !isOwnUi(e));
    if (byOp) return byOp;
    return $$("button, div[role='button'], a[role='button'], span[role='button']")
      .find((b) => !isOwnUi(b) && /^\s*re-?bet\s*$/i.test((b.textContent || "").trim()) && vis(b)) || null;
  };

  SB.rebetOdds = function rebetOdds() {
    const o = $("[data-op='betslip-outcome-odds-display'], [data-op='betslip-multi-odds']");
    if (o) { const n = parseFloat((o.textContent || "").replace(/[^\d.]/g, "")); if (isFinite(n) && n > 1) return n; }
    if (SB.freshBound()) return S.team === "away" ? SB.btnOdds(S.bound.awayBtn) : SB.btnOdds(S.bound.homeBtn);
    return 0;
  };

  SB.rebetStake = function rebetStake(odds, balance) {
    if (!odds || odds <= 1) return 0;
    const min = S.cfg.minStake || 1;
    const cap = SB.calcStake(odds) || 0;
    const prev = S.prevStake || S.stake || 0;
    const step = prev > 0 ? Math.max(min, prev - 1) : cap;
    const affordable = Math.floor(balance - (S.cfg.floorBalance || 0));
    const max = S.cfg.maxStake > 0 ? S.cfg.maxStake : Infinity;
    let stake = Math.min(cap, step, affordable, max);
    if (!stake || stake < min) return 0;
    return Math.floor(stake);
  };

  SB.maybeStartRebet = function maybeStartRebet() {
    if (!S.cfg.rebetEnabled || S._rebetRunning || S._rebetQueued) return;
    S._rebetQueued = true;
    let tries = 0;
    const kick = () => {
      if (S._rebetRunning) { S._rebetQueued = false; return; }
      if (S.chain && tries < 40) { tries++; setTimeout(kick, 150); return; }
      S._rebetQueued = false;
      SB.rebetCycle();
    };
    setTimeout(kick, 350);
  };

  SB.rebetCycle = async function rebetCycle() {
    if (!S.cfg.rebetEnabled || S._rebetRunning) return;
    if (S.chain) { log("rebet: busy"); return; }
    const token = await acquire("rebet");
    if (token === null) return;
    S._rebetRunning = true; S.chain = true; S._chainToken = token; S.rebetCount = 0;
    const keepTeam = S.team || "home";
    try {
      const maxN = S.cfg.maxRebets || 10;

      if (S.cfg.apiDirect) {
        log("rebet: API cycle is managed by sb-api.js");
        return;
      }
      // ── DOM rebet loop ────────────────────────────────────────────────────

      while (S.rebetCount < maxN) {
        if (stale(token)) { log("rebet: aborted"); break; }
        const rb = SB.getRebetButton();
        if (!rb) { log("rebet: Rebet button not found — stop (set 'Rebet sel')"); break; }
        log(`REBET ${S.rebetCount + 1}/${maxN}`);
        SB.uclick(rb);
        await sleep(400);
        await waitUntil(() => SB.slipShown() && (SB.slipSelections().length > 0 || !!SB.stakeShown()), 4000, 60, token);
        if (!(await SB.ensureSlipExpanded())) { log("rebet: slip not expanded — stop"); break; }
        if (!(await waitUntil(() => SB.rebetOdds() > 1, 3000, 80, token))) { log("rebet: odds not readable — stop"); break; }
        if (stale(token)) break;
        const odds = SB.rebetOdds();
        const cap = SB.calcStake(odds) || 0;
        let bal = SB.readBalance();
        if (!(bal > 0)) bal = S.balance || 0;
        if (!(bal > 0)) { log("rebet: balance unknown — stop"); break; }
        if (bal < (S.cfg.floorBalance || 0)) { log(`rebet: balance ₦${bal.toFixed(2)} ≤ min bal — stop`); break; }
        const prev = S.prevStake || S.stake || 0;
        const stake = SB.rebetStake(odds, bal);
        log(`rebet ${S.rebetCount + 1}: bal ₦${bal.toFixed(2)} odds ${odds} cap ${cap} prev ${prev} → stake ${stake || 0}`);
        if (!stake) { log("rebet: stake below minimum — stop"); break; }
        S.team = keepTeam; S.odds = odds; S.lastOddsSeen = odds; S.stake = stake;
        if (!(await SB.typeStake(stake))) { log("rebet: stake typing failed — stop"); break; }
        if (stale(token)) break;
        S.stage = "dangerous"; S.oddsChangedDuringConfirm = false;
        await SB.stageDangerous(true);
        if (!SB.confirmModalOpen()) { log("rebet: confirm modal did not open — stop"); break; }
        await SB.stageGoal(true);
        if (SB.siteBlockerDialog()) { log("rebet: site blocked the request — stop"); break; }
        if (!SB.successDialogEl()) { log("rebet: no success confirmation — stop"); break; }
        S.prevStake = stake; S.rebetCount++; S.team = keepTeam;
        if (S.stage !== "idle") { log("rebet: confirm incomplete — stop"); break; }
        await waitUntil(() => !!SB.getRebetButton(), 4000, 80, token);
      }
      const ok = SB.successOkButton();
      if (ok) { SB.uclick(ok); await sleep(300); }
      if (SB.selectionCount() > 0) { await SB.clearAllBetslipSelections(); }
      S.stage = "idle"; S.team = null; S.confirmOpenSeen = false;
      log(`rebet finished — ${S.rebetCount} placed (reset)`);
    } catch (e) { log("rebet error: " + e.message); }
    finally {
      S._rebetRunning = false; S.chain = false; S._chainToken = null; release(token); if (typeof SB.renderHud === "function") SB.renderHud();
      if (S.tabRole === "home" || S.tabRole === "away") {
        setTimeout(() => SB.autoPreArmIfTabRole(true), 350);
      }
    }
  };

  // ---------- Live odds watchdog & restaking ----------
  SB.restake = async function restake(value) {
    S._restakeTarget = value;
    if (S._restakeRunning) return;
    S._restakeRunning = true;
    try {
      while (S._restakeTarget !== null) {
        const target = S._restakeTarget;
        S._restakeTarget = null;
        const token = await acquire("restake");
        if (token === null) continue;
        try {
          if (stale(token) || SB.confirmModalOpen()) return;
          if (S.stage !== "attack" && S.stage !== "dangerous") return;
          if (target === S.stake && SB.stakeShown() === String(target)) continue;
          if (await SB.typeStake(target)) { S.stake = target; log(`stake re-capped → ${target}`); }
        } finally { release(token); if (typeof SB.renderHud === "function") SB.renderHud(); }
      }
    } finally {
      S._restakeRunning = false;
    }
  };

  let _confirmRefreshRunning = false;
  SB.refreshConfirmOdds = async function refreshConfirmOdds(liveOdds, newStake) {
    if (_confirmRefreshRunning) return;
    if (S._critical) return;
    if (S.busy && (S.heldBy === "goal" || S.heldBy === "reset" || S.heldBy === "sequence" || S.heldBy === "strike")) return;
    if (!SB.confirmModalOpen() && S.stage !== "goal") return;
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
      SB.flashAlert(`ODDS CHANGED: ${oldOdds} → ${liveOdds} — UPDATING`, "amber");
      SB.playAlertTone("warning");

      const dismissed = await SB.dismissConfirmModal();
      if (!dismissed && SB.confirmModalOpen()) {
        await SB.dismissConfirmModal();
      }
      if (stale(token)) return;

      if (typeof SB.acceptChanges === "function") {
        await SB.acceptChanges();
      }
      if (stale(token)) return;

      await SB.ensureSlipExpanded();

      let currentLive = liveOdds;
      if (SB.freshBound()) {
        const bl = S.team === "home" ? SB.btnOdds(S.bound.homeBtn) : SB.btnOdds(S.bound.awayBtn);
        if (bl && bl > 1.0) currentLive = bl;
      }

      S.odds = currentLive;
      S.lastOddsSeen = currentLive;

      const targetStake = SB.calcStake(currentLive);
      if (targetStake) {
        S.stake = targetStake;
        if (SB.stakeShown() !== String(targetStake)) {
          await SB.typeStake(targetStake);
        }
      }
      if (stale(token)) return;

      await sleep(150);
      const pb = await SB.waitForPlaceButton(2500);
      if (!pb) {
        log("Place bet button not found after odds update");
        S.stage = "dangerous";
        return;
      }

      if (pb.classList && pb.classList.contains("bet-accept-change")) {
        SB.uclick(pb);
        await sleep(350);
      }

      await clickAndVerify(() => SB.placeClickTarget(pb), SB.confirmModalOpen, 3500, true);

      if (!SB.confirmModalOpen() && typeof SB.getAcceptChangesButton === "function" && SB.getAcceptChangesButton()) {
        log("Accept Changes prompted — accepting and re-placing");
        await SB.acceptChanges();
        const pb2 = await SB.waitForPlaceButton(3000);
        if (pb2) {
          await clickAndVerify(() => SB.placeClickTarget(pb2), SB.confirmModalOpen, 3500, true);
        }
      }

      if (SB.confirmModalOpen()) {
        S.stage = "goal";
        S.confirmOpenSeen = true;
        S.oddsChangedDuringConfirm = false;
        log(`BACK ON CONFIRM: ${S.team.toUpperCase()} @ ${currentLive} (stake: ${S.stake})`);
        SB.flashAlert(`STAYING ON CONFIRM: ${S.team.toUpperCase()} @ ${currentLive}`, "green");
      } else {
        log("Could not return to confirm modal — stopped at dangerous");
        S.stage = "dangerous";
      }
    } catch (err) {
      log("refreshConfirmOdds error: " + err.message);
    } finally {
      _confirmRefreshRunning = false;
      release(token);
      if (typeof SB.renderHud === "function") SB.renderHud();
    }
  };

  SB.watchdog = function watchdog() {
    try {
      SB.unlockIfStuck();
      SB.readDomBalance();
      if (!S._lastBC || Date.now() - S._lastBC > 1000) { S._lastBC = Date.now(); SB.neutralizeBookingCode(); }
      if (!S.bound) {
        if (S.stage === "idle" && S.armedHome && !S.busy && !S.chain) {
          const now = Date.now();
          if (!S._nextBindTry || now >= S._nextBindTry) { S._nextBindTry = now + 4000; SB.bindMarket(true); }
        }
      }
      if ((S.tabRole === "home" || S.tabRole === "away") && !SB.confirmModalOpen() && S.stage !== "goal" && !S.busy && !S.chain) {
        const now = Date.now();
        if (!S._nextPreArmTry || now >= S._nextPreArmTry) {
          S._nextPreArmTry = now + 2000;
          SB.autoPreArmIfTabRole();
        }
      }
      if (!S.bound) return;
      const hb = S.bound.homeBtn, ab = S.bound.awayBtn;
      if (!hb || !hb.isConnected || !ab || !ab.isConnected) { SB.freshBound(); return; }
      const ho = SB.btnOdds(hb), ao = SB.btnOdds(ab);
      let changed = false;
      if (ho && (ho !== S.oddsHome || ho !== S.boundLastHome)) changed = true;
      if (ao && (ao !== S.oddsAway || ao !== S.boundLastAway)) changed = true;
      S.oddsHome = ho; S.oddsAway = ao; S.boundLastHome = ho; S.boundLastAway = ao;
      const locked = !ho || !ao;
      if (locked) {
        if (!S.lockedNotified) {
          S.lockedNotified = true;
          SB.flashAlert("MARKET LOCKED", "red");
          if (SB.confirmModalOpen() || S.stage === "goal") {
            SB.playAlertTone("lock");
            SB.triggerHudPulse(3500);
          }
        }
        return;
      }
      S.lockedNotified = false;
      if (changed) {
        if (S.team && (S.stage === "attack" || S.stage === "dangerous" || S.stage === "goal")) {
          const live = S.team === "home" ? ho : ao;
          const newStake = SB.calcStake(live);
          const stakeChanged = !!newStake && newStake !== S.stake;
          S.stake = newStake || S.stake;
          const canRetype = (S.stage === "attack" || S.stage === "dangerous") && !S.busy && !S.chain && !SB.confirmModalOpen() && stakeChanged && Math.abs(live - S.odds) > 0.001;
          if (canRetype) { S.odds = live; SB.restake(newStake); }
          else if ((S.stage === "goal" || SB.confirmModalOpen()) && Math.abs(live - S.odds) > 0.001) {
            SB.refreshConfirmOdds(live, newStake);
          }
          S.lastOddsSeen = live;
        }
        if (typeof SB.renderHud === "function") SB.renderHud();
      }
    } catch (e) {}
  };
})();
