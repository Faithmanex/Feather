/* ============================================================================
 * Sportly SB Fast Bet - Market Detection & Outcome Resolution (sb-market.js)
 * ==========================================================================*/
(() => {
  "use strict";

  if (typeof window !== "undefined" && window !== window.top) return;

  const SB = window.SportlySB = window.SportlySB || {};
  const { $, $$, S, SEL, vis, log, sleep, stale, scrollIntoViewIfNeeded } = SB;

  // ---------- Synthetic pointer click (verified live on SportyBet) ----------
  SB.uclick = function uclick(el) {
    if (!el) return false;
    scrollIntoViewIfNeeded(el);
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y };
    const p = { ...base, pointerId: 1, pointerType: "touch", button: 0, isPrimary: true };
    try {
      el.dispatchEvent(new PointerEvent("pointerover", p));
      el.dispatchEvent(new PointerEvent("pointerdown", p));
      el.dispatchEvent(new MouseEvent("mousedown", p));
      try { el.focus({ preventScroll: true }); } catch (e) {}
      el.dispatchEvent(new PointerEvent("pointerup", p));
      el.dispatchEvent(new MouseEvent("mouseup", p));
      if (typeof el.click === "function") {
        el.click();
      } else {
        el.dispatchEvent(new MouseEvent("click", p));
      }
      return true;
    } catch (e) {
      try { el.click(); return true; } catch (e2) { return false; }
    }
  };

  // ---------- Layout detection (mobile /m vs desktop) ----------
  SB.isDesktop = function isDesktop() {
    if (document.querySelector("[data-op='desktop-betslip-place-bet-button'], [data-op='Betslip-panel'], .m-betslip-wrapper")) return true;
    if (document.querySelector("button.beticon-inner, .m-betslips-show")) return false;
    return !!document.querySelector("input.m-input[placeholder^='min'], .m-table__wrapper");
  };

  SB.marketCards = function marketCards() {
    return SB.isDesktop() ? $$(".m-table__wrapper") : $$(SEL.marketCard);
  };

  SB.cardTitle = function cardTitle(card) {
    if (!card) return "";
    const t = card.querySelector(SEL.marketTitle) ||
              card.querySelector(".m-market-title .text") ||
              card.querySelector(".m-market-title span") ||
              card.querySelector(".m-market-title") ||
              card.querySelector(".m-table-header-title") ||
              card.querySelector(".m-table-header .title") ||
              card.querySelector(".m-table-header") ||
              card.querySelector(".m-market-header") ||
              card.querySelector(".m-marker-title-wrap") ||
              card.querySelector("[data-op*='title']");
    if (!t) return "";
    let clone = t.cloneNode(true);
    try {
      const noise = clone.querySelectorAll(".badge, .count, .odds, .icon, i, svg, .m-arrow");
      noise.forEach((el) => el.remove());
    } catch (_) {}
    return (clone.textContent || "").trim();
  };

  SB.marketKeyOf = function marketKeyOf(card) {
    if (!card) return "";
    return card.getAttribute("market-key") ||
           card.getAttribute("data-market-id") ||
           card.getAttribute("data-key") ||
           card.querySelector("[market-key]")?.getAttribute("market-key") ||
           card.querySelector("[data-market-id]")?.getAttribute("data-market-id") ||
           "";
  };

  SB.extractGoalNumber = function extractGoalNumber(text) {
    if (!text) return null;
    const str = String(text).toLowerCase();
    const mOrd = str.match(/(\d+)(?:st|nd|rd|th)\s*goal/i) || str.match(/goal\s*(?:nr\.?|no\.?|#)?\s*(\d+)/i);
    if (mOrd) return parseInt(mOrd[1], 10);
    const mGoal = str.match(/(?:^|\D)(\d+)\s*goal/i) || str.match(/goal\s*(\d+)(?:\D|$)/i);
    if (mGoal) return parseInt(mGoal[1], 10);
    return null;
  };

  SB.extractLineNumber = function extractLineNumber(text) {
    if (!text) return null;
    const m = String(text).match(/(?:over|under|total|handicap|spread)?\s*(\d+\.\d+)/i);
    return m ? m[1] : null;
  };

  SB.titleMatches = function titleMatches(candidateTitle, wantedTitle) {
    if (!wantedTitle) return true;
    const c = String(candidateTitle || "").toLowerCase().trim();
    const w = String(wantedTitle || "").toLowerCase().trim();
    if (!c) return false;
    if (c === w) return true;

    // Check goal numbers: if wanted specifies a goal number, candidate MUST match that exact number!
    const cGoal = SB.extractGoalNumber(c);
    const wGoal = SB.extractGoalNumber(w);
    if (wGoal !== null) {
      if (cGoal !== null && cGoal !== wGoal) return false;
      if (cGoal === wGoal) return true;
      return false;
    }

    // Check lines (e.g. 2.5 vs 3.5)
    const cLine = SB.extractLineNumber(c);
    const wLine = SB.extractLineNumber(w);
    if (wLine !== null) {
      if (cLine !== null && cLine !== wLine) return false;
      if (cLine === wLine) return true;
      return false;
    }

    if (c.includes(w) || w.includes(c)) return true;
    return false;
  };

  SB.findMarketCard = function findMarketCard() {
    const want = String(S.cfg.marketTitle || "").toLowerCase().trim();
    const cards = SB.marketCards();

    // 1. If marketKey is specified, verify it matches wanted title if specified
    if (S.cfg.marketKey) {
      const byKey = document.querySelector(`.m-market[market-key="${S.cfg.marketKey}"]`);
      if (byKey && (!want || SB.titleMatches(SB.cardTitle(byKey), want))) return byKey;
    }
    if (S.cfg.homePick && S.cfg.homePick.marketKey) {
      const c = document.querySelector(`.m-market[market-key="${S.cfg.homePick.marketKey}"]`);
      if (c && (!want || SB.titleMatches(SB.cardTitle(c), want))) return c;
    }
    if (S.cfg.awayPick && S.cfg.awayPick.marketKey) {
      const c = document.querySelector(`.m-market[market-key="${S.cfg.awayPick.marketKey}"]`);
      if (c && (!want || SB.titleMatches(SB.cardTitle(c), want))) return c;
    }

    if (!want) return cards[0] || null;

    // 2. Exact match
    const exact = cards.find((c) => SB.cardTitle(c).toLowerCase().trim() === want);
    if (exact) {
      const k = SB.marketKeyOf(exact);
      if (k && S.cfg.marketKey !== k) {
        S.cfg.marketKey = k;
        const ki = S.hudEl && S.hudEl.querySelector("#sbfb-marketkey");
        if (ki && document.activeElement !== ki) ki.value = k;
      }
      return exact;
    }

    // 3. Structured / goal-number match
    const match = cards.find((c) => SB.titleMatches(SB.cardTitle(c), want));
    if (match) {
      const k = SB.marketKeyOf(match);
      if (k && S.cfg.marketKey !== k) {
        S.cfg.marketKey = k;
        const ki = S.hudEl && S.hudEl.querySelector("#sbfb-marketkey");
        if (ki && document.activeElement !== ki) ki.value = k;
      }
      return match;
    }

    return null;
  };

  SB.outcomeBtns = function outcomeBtns(card) {
    if (!card) return [];
    if (SB.isDesktop()) return $$(".m-table-row.m-outcome .m-table-cell", card);
    return $$(SEL.outcome, card);
  };

  SB.isBtnActive = function isBtnActive(btn) {
    if (!btn) return false;
    if (SB.isDesktop()) return false;
    if (btn.classList && (btn.classList.contains("m-outcome--checked") || btn.classList.contains("is-active") || btn.classList.contains("active"))) return true;
    if (btn.getAttribute("aria-pressed") === "true") return true;
    if (btn.getAttribute("data-active") === "true" || btn.getAttribute("data-checked") === "true") return true;
    return false;
  };

  SB.btnLabel = function btnLabel(btn) {
    if (!btn) return "";
    if (SB.isDesktop()) { const it = btn.querySelector(".m-table-cell-item"); return (it ? it.textContent : btn.textContent) || ""; }
    return btn.textContent || "";
  };

  SB.resolveOutcomeBtns = function resolveOutcomeBtns(card) {
    const btns = SB.outcomeBtns(card);
    if (!btns.length) return { homeBtn: null, awayBtn: null, noneBtn: null };
    const clean = (s) => (s || "").trim().toLowerCase();
    const opOf = (b) => (b.getAttribute("data-op") || "").toLowerCase();
    let homeBtn = btns.find((b) => opOf(b).endsWith("-home"));
    let awayBtn = btns.find((b) => opOf(b).endsWith("-away"));
    let noneBtn = btns.find((b) => opOf(b).endsWith("-none") || opOf(b).endsWith("-draw"));
    const lab = (b) => clean(SB.btnLabel(b));
    if (!homeBtn) homeBtn = btns.find((b) => lab(b).startsWith("home") || lab(b).startsWith("1") || lab(b) === "1");
    if (!awayBtn) awayBtn = btns.find((b) => lab(b).startsWith("away") || lab(b).startsWith("2") || lab(b) === "2");
    if (!noneBtn) noneBtn = btns.find((b) => lab(b).startsWith("none") || lab(b).startsWith("draw") || lab(b).startsWith("x") || lab(b) === "x");
    if (!homeBtn && btns.length >= 1) homeBtn = btns[0];
    if (!awayBtn) awayBtn = btns.length >= 3 ? btns[2] : btns[1];
    if (!noneBtn && btns.length >= 3) noneBtn = btns[1];
    if (S.cfg.invertTeams) { const t = homeBtn; homeBtn = awayBtn; awayBtn = t; }
    return { homeBtn, awayBtn, noneBtn };
  };

  SB.btnOdds = function btnOdds(btn) {
    if (!btn) return 0;
    if (SB.isDesktop()) {
      const items = $$(".m-table-cell-item", btn);
      const last = items[items.length - 1] || btn;
      const n = parseFloat((last.textContent || "").replace(/[^\d.]/g, ""));
      return isFinite(n) ? n : 0;
    }
    const o = btn.querySelector(SEL.odds);
    if (o) { const n = parseFloat((o.textContent || "").replace(/[^\d.]/g, "")); if (isFinite(n)) return n; }
    const m = (btn.textContent || "").replace(/[^\d.]/g, " ").trim().split(/\s+/);
    const n = parseFloat(m[m.length - 1]);
    return isFinite(n) ? n : 0;
  };

  SB.resolvePick = function resolvePick(desc) {
    if (!desc) return null;
    let card = null;
    const want = desc.marketTitle ? String(desc.marketTitle).toLowerCase().trim() : "";
    if (desc.marketKey) {
      const byKey = document.querySelector(`.m-market[market-key="${desc.marketKey}"]`);
      if (byKey && (!want || SB.titleMatches(SB.cardTitle(byKey), want))) card = byKey;
    }
    if (!card && want) {
      card = SB.marketCards().find((c) => SB.cardTitle(c).toLowerCase().trim() === want) || null;
      if (!card) card = SB.marketCards().find((c) => SB.titleMatches(SB.cardTitle(c), want)) || null;
    }
    if (!card) return null;
    const btns = SB.outcomeBtns(card);
    let btn = null;
    if (desc.dataOp) btn = btns.find((b) => (b.getAttribute("data-op") || "").toLowerCase() === desc.dataOp.toLowerCase()) || card.querySelector(`[data-op="${desc.dataOp}"]`);
    if (!btn && typeof desc.index === "number") btn = btns[desc.index];
    if (!btn && desc.label) btn = btns.find((b) => (SB.btnLabel(b) || "").trim().toLowerCase().startsWith(String(desc.label).toLowerCase()));
    return btn ? { card, btn } : null;
  };

  SB.freshBound = function freshBound() {
    let card = null, homeBtn = null, awayBtn = null, noneBtn = null;
    if (S.cfg.pickMode === "single") {
      const singlePick = S.cfg.homePick || S.cfg.awayPick;
      if (singlePick) {
        const p = SB.resolvePick(singlePick);
        if (p) { homeBtn = p.btn; awayBtn = p.btn; card = p.card; }
      }
    } else {
      if (S.cfg.homePick) { const p = SB.resolvePick(S.cfg.homePick); if (p) { homeBtn = p.btn; card = p.card; } }
      if (S.cfg.awayPick) { const p = SB.resolvePick(S.cfg.awayPick); if (p) { awayBtn = p.btn; card = card || p.card; } }
    }
    if (!homeBtn || !awayBtn) {
      const c = SB.findMarketCard();
      if (c) {
        const r = SB.resolveOutcomeBtns(c);
        if (!homeBtn && r.homeBtn) { homeBtn = r.homeBtn; card = card || c; }
        if (!awayBtn && r.awayBtn) { awayBtn = r.awayBtn; card = card || c; }
        if (!noneBtn) noneBtn = r.noneBtn;
      }
    }
    if (!homeBtn || !awayBtn || !card) {
      S.bound = null;
      return false;
    }

    // STRICT INVARIANT: If marketTitle configured, card MUST match!
    const targetTitle = String(S.cfg.marketTitle || "").trim();
    if (targetTitle && !SB.titleMatches(SB.cardTitle(card), targetTitle)) {
      S.bound = null;
      return false;
    }

    S.bound = { card, homeBtn, awayBtn, noneBtn };
    return true;
  };

  SB.isSameOption = function isSameOption() {
    if (S.cfg.pickMode === "single") return true;
    if (S.cfg.homePick && S.cfg.awayPick) {
      const hp = S.cfg.homePick;
      const ap = S.cfg.awayPick;
      if (hp.dataOp && ap.dataOp && hp.dataOp.toLowerCase() === ap.dataOp.toLowerCase()) return true;
      const sameMarketKey = !!(hp.marketKey && ap.marketKey && hp.marketKey === ap.marketKey);
      const sameMarketTitle = !!(hp.marketTitle && ap.marketTitle && hp.marketTitle.trim().toLowerCase() === ap.marketTitle.trim().toLowerCase());
      if (sameMarketKey || sameMarketTitle) {
        if (typeof hp.index === "number" && typeof ap.index === "number" && hp.index === ap.index) return true;
        if (hp.label && ap.label && hp.label.trim().toLowerCase() === ap.label.trim().toLowerCase()) return true;
      }
    }
    if (!S.bound) { try { SB.freshBound(); } catch (_) {} }
    if (S.bound && S.bound.homeBtn && S.bound.awayBtn) {
      if (S.bound.homeBtn === S.bound.awayBtn) return true;
      if (S.bound.homeBtn.isSameNode && S.bound.homeBtn.isSameNode(S.bound.awayBtn)) return true;
      const hOp = S.bound.homeBtn.getAttribute ? S.bound.homeBtn.getAttribute("data-op") : null;
      const aOp = S.bound.awayBtn.getAttribute ? S.bound.awayBtn.getAttribute("data-op") : null;
      if (hOp && aOp && hOp === aOp) return true;
    }
    return false;
  };

  // Bring the bound market into the lazily-mounted DOM by scrolling.
  SB.ensureMarketFound = async function ensureMarketFound(token) {
    let card = SB.findMarketCard();
    if (card) return card;
    const key = S.cfg.marketKey;
    const want = String(S.cfg.marketTitle || "").toLowerCase().trim();
    if (!key && !want) return null;
    const y0 = window.scrollY;
    let found = null;
    try {
      try { window.scrollTo(0, 0); await sleep(120); } catch (_) {}
      const maxScrolls = 8;
      for (let i = 0; i < maxScrolls; i++) {
        if (stale(token)) return null;
        const atBottom = window.innerHeight + window.scrollY >= (document.documentElement.scrollHeight - 60);
        if (atBottom && i > 0) break;
        window.scrollBy(0, 400);
        await sleep(150);
        if (key && document.querySelector(`.m-market[market-key="${key}"]`)) {
          const el = document.querySelector(`.m-market[market-key="${key}"]`);
          if (!want || SB.titleMatches(SB.cardTitle(el), want)) {
            found = el;
            break;
          }
        }
        card = SB.findMarketCard();
        if (card) {
          found = card;
          break;
        }
      }
    } finally {
      if (!found) {
        try { window.scrollTo(0, y0); } catch (_) {}
      } else {
        try { found.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (_) {}
      }
    }
    return found;
  };

  let lastMarketNotFoundLogged = null;
  SB.bindMarket = function bindMarket(silent) {
    if (!SB.freshBound()) {
      S.bound = null;
      if (typeof SB.renderPickInfo === "function") SB.renderPickInfo();
      if (typeof SB.renderHud === "function") SB.renderHud();
      const msg = `key:"${S.cfg.marketKey || "-"}" title:"${S.cfg.marketTitle}"`;
      if (!silent && lastMarketNotFoundLogged !== msg) {
        lastMarketNotFoundLogged = msg;
        log(`market not found — ${msg} (scroll to load?)`);
      }
      return false;
    }
    lastMarketNotFoundLogged = null;
    S.cfg.marketKey = SB.marketKeyOf(S.bound.card);
    const ki = S.hudEl && S.hudEl.querySelector("#sbfb-marketkey");
    if (ki && document.activeElement !== ki) ki.value = S.cfg.marketKey;
    if (typeof SB.renderPickInfo === "function") SB.renderPickInfo();
    S.oddsHome = SB.btnOdds(S.bound.homeBtn);
    S.oddsAway = SB.btnOdds(S.bound.awayBtn);
    if (SB.isSameOption()) {
      log(`BOUND "${SB.cardTitle(S.bound.card)}" [${SB.marketKeyOf(S.bound.card)}]  Home & Away share SAME option (${S.oddsHome})`);
    } else {
      log(`BOUND "${SB.cardTitle(S.bound.card)}" [${SB.marketKeyOf(S.bound.card)}]  Home ${S.oddsHome} | Away ${S.oddsAway}`);
    }
    if (typeof SB.autoPreArmIfTabRole === "function") SB.autoPreArmIfTabRole();
    if (typeof SB.renderHud === "function") SB.renderHud();
    return true;
  };
})();
