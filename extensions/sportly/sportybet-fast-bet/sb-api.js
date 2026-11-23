/* ============================================================================
 * Sportly SB Fast Bet - Direct API Placement & WebCrypto Engine (sb-api.js)
 * ==========================================================================*/
(() => {
  "use strict";

  if (typeof window !== "undefined" && window !== window.top) return;

  const SB = window.SportlySB = window.SportlySB || {};
  const { S, log, flashAlert, freshBound, bindMarket, isSameOption, cardTitle, marketKeyOf, btnLabel, btnOdds, titleMatches, extractGoalNumber, extractLineNumber, calcStake } = SB;
  const toast = (message, kind) => { if (typeof SB.toast === "function") SB.toast(message, kind); };

  const API_STAKE_UNIT = 10000;
  const API_HDRS = SB.API_HDRS;
  const SLOW_ORDER_MS = 3000;
  const VERY_SLOW_ORDER_MS = 6000;
  const SLOW_ALERT_COOLDOWN_MS = 5 * 60 * 1000;

  SB.orderTicket = function orderTicket(team, pick, stake) {
    const picks = Array.isArray(pick) ? pick : [pick];
    if (picks.length < 1 || picks.length > 2 || new Set(picks.map(p => p.eventId)).size !== picks.length) {
      throw new Error("Ticket requires selections from distinct games");
    }
    const ts = Date.now();
    const value = Math.round(stake * API_STAKE_UNIT);
    const selectionId = p => `uof:${p.product}/${p.sport}/${p.marketId}/${p.outcomeId}${p.specifier ? "?" + p.specifier : ""}`;
    return {
      bizType: 1,
      ticket: {
        selections: picks.map(p => ({
          eventId: p.eventId, id: selectionId(p), odds: isNaN(Number(p.odds)) ? String(p.odds) : Number(p.odds).toFixed(2),
          lfbBoost: false, probability: String(p.probability || "0"),
          banker: false, isRelatedBet: false, betPosition: 5, searchBar: false
        })),
        bets: [{ selectedSystems: [picks.length], stake: { value }, selectionRefs: picks.map((_, selectionIndex) => ({ selectionIndex })) }]
      },
      isBonusFactor: false,
      orderType: 1,
      subBizType: 2,
      ticketTracking: { selections: picks.map(p => ({ eventId: p.eventId, id: selectionId(p), lastUpdateTime: ts })) },
      actualPayAmount: value,
      paymentType: 0,
      loadingShareCode: "",
      codeSource: 0,
      multiMakerAction: 0,
      codeProvider: 0,
      userClickBetTimeMillis: ts
    };
  };

  function pageEventId() {
    const p = location.pathname;
    const m = p.match(/sr:match:\d+/i) || p.match(/\/(\d{6,})(?:\/|$)/);
    return m ? String(m[0]).replace(/^\/+|\/+$/g, "") : "";
  }
  SB.pageEventId = pageEventId;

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

    const once = (sid) => fetch(`/api/ng/factsCenter/wapConfigurableIndexLiveEvents?sportId=${encodeURIComponent(sid)}`, { credentials: "include", headers: API_HDRS })
      .then((r) => r.json())
      .then((j) => ({ sid, ev: ((j && j.data) || []).find((e) => e.eventId === eventId) || null }))
      .catch(() => ({ sid, ev: null }));
    if (S._apiSport && S._apiEvId === eventId) {
      const hit = await once(S._apiSport);
      if (hit.ev) return hit.ev;
    }
    const list = await fetch("/api/ng/factsCenter/sportList", { credentials: "include", headers: API_HDRS }).then((r) => r.json()).catch(() => null);
    const ids = ((list && list.data) || []).map((s) => s.id).filter(Boolean);
    if (!ids.length) return null;
    const found = await Promise.any(ids.map(async (sid) => {
      const hit = await once(sid);
      if (!hit.ev) throw new Error("event absent");
      return hit;
    })).catch(() => null);
    if (!found) return null;
    S._apiSport = found.sid;
    S._apiEvId = eventId;
    return found.ev;
  }

  SB.apiSelection = async function apiSelection(team) {
    // API-direct placement only needs the saved market/outcome descriptors.
    // The live page virtualizes off-screen markets, so requiring freshBound()
    // here made an otherwise valid API order depend on the user's scroll.
    if (!freshBound()) {
      bindMarket(true);
    }

    const single = S.cfg.pickMode === "single" || isSameOption();
    const pickDesc = single ? (S.cfg.homePick || S.cfg.awayPick) : (team === "away" ? S.cfg.awayPick : S.cfg.homePick);
    const bound = S.bound || {};
    const btn = (single ? (bound.homeBtn || bound.awayBtn) : (team === "away" ? bound.awayBtn : bound.homeBtn)) || bound.homeBtn || bound.awayBtn || null;

    const eventId = pageEventId();
    if (!eventId) { log("API: cannot resolve event ID from page URL"); return null; }

    const targetTitle = String(S.cfg.marketTitle || (pickDesc && pickDesc.marketTitle) || (S.bound && cardTitle(S.bound.card)) || "").trim();
    if (!targetTitle) {
      log("API: no market selected — bind/pick the market first");
      return null;
    }

    if (S.bound && S.bound.card) {
      const curCardTitle = cardTitle(S.bound.card);
      if (curCardTitle && !titleMatches(curCardTitle, targetTitle)) {
        log(`API: market changed ("${targetTitle}" -> "${curCardTitle}") — skipped`);
        S.bound = null;
        if (typeof SB.renderHud === "function") SB.renderHud();
        return null;
      }
    }

    const key = (bound.card && marketKeyOf(bound.card)) || (pickDesc && pickDesc.marketKey) || S.cfg.marketKey || "";
    const keyMarketId = (key.match(/(\d+)/) || [])[1] || "";
    const op = ((btn && btn.getAttribute && btn.getAttribute("data-op")) || (pickDesc && pickDesc.dataOp) || "").toLowerCase().trim();

    const ev = await apiEvent(eventId);
    if (!ev || !ev.markets) { log(`API: event ${eventId} not in any live list — not placing`); return null; }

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
      if (keyMarketId) {
        m = candidates.find((x) => String(x.id) === keyMarketId);
      }
      if (!m && targetGoalNum !== null) {
        m = candidates.find((x) => String(x.specifier || "").toLowerCase().includes(`goalnr=${targetGoalNum}`));
      }
      if (!m && targetLineNum !== null) {
        m = candidates.find((x) => String(x.specifier || "").toLowerCase().includes(`total=${targetLineNum}`) || String(x.specifier || "").toLowerCase().includes(targetLineNum));
      }
      if (!m && key.includes("?")) {
        const keySpec = key.split("?")[1].toLowerCase().trim();
        m = candidates.find((x) => String(x.specifier || "").toLowerCase().trim() === keySpec);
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
    const isUnder = /(?:^|[-_])under(?:[-_\d]|$)/i.test(strippedOp) || /under/i.test(btnLabel(btn) || (pickDesc && pickDesc.label) || "");
    const isOver = /(?:^|[-_])over(?:[-_\d]|$)/i.test(strippedOp) || /over/i.test(btnLabel(btn) || (pickDesc && pickDesc.label) || "");

    if (isUnder) {
      o = outcomes.find((x) => /^under/i.test(String(x.desc || "").trim()));
    } else if (isOver) {
      o = outcomes.find((x) => /^over/i.test(String(x.desc || "").trim()));
    } else if (single) {
      const lbl = ((btn && btnLabel(btn)) || (pickDesc && pickDesc.label) || "").trim().toLowerCase();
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
      log(`API: market "${m.desc}" [${m.id}${m.specifier ? "?" + m.specifier : ""}] outcome for ${team.toUpperCase()} not offered for ${eventId} — not placing`);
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
  };

  // Resolve the saved aux descriptor against the other game's event data,
  // including pre-match markets when the other game has not started.
  // Never substitute a different market or outcome when that pick disappears.
  SB.apiAuxSelection = async function apiAuxSelection(desc) {
    if (!desc || !desc.eventId || !desc.marketTitle || !desc.label) return null;
    const ev = await apiEvent(desc.eventId, true);
    if (!ev || !Array.isArray(ev.markets)) return null;
    const keyId = desc.marketId || (String(desc.marketKey || "").match(/(?:market-)?(\d+)/) || [])[1];
    const markets = ev.markets.filter(m => titleMatches(m.desc, desc.marketTitle)
      && (!Object.prototype.hasOwnProperty.call(desc, "specifier") || String(m.specifier || "") === String(desc.specifier || "")));
    const keyed = keyId ? markets.filter(m => String(m.id) === String(keyId)) : markets;
    const matchingOdds = keyed.filter(m => (m.outcomes || []).some(o => Number(desc.odds) > 1 && Math.abs(Number(o.odds) - Number(desc.odds)) < 0.02));
    const market = keyed.length === 1 ? keyed[0] : matchingOdds.length === 1 ? matchingOdds[0] : null;
    if (!market) return null;
    const label = String(desc.label).trim().toLowerCase();
    const outcomes = market.outcomes || [];
    const exact = outcomes.find(o => String(o.desc || "").trim().toLowerCase() === label);
    const prefix = outcomes.filter(o => label.startsWith(String(o.desc || "").trim().toLowerCase()) && String(o.desc || "").trim());
    const op = String(desc.dataOp || "").toLowerCase();
    const opSide = /(?:^|[-_])(home|away|draw|none|over|under)(?:$|[-_])/.exec(op);
    const side = opSide && (opSide[1] === "none" ? "draw" : opSide[1]);
    const sideMatches = side ? outcomes.filter(o => String(o.desc || "").trim().toLowerCase().startsWith(side)) : [];
    const bySide = sideMatches.length === 1 ? sideMatches[0] : null;
    const byOdds = outcomes.filter(o => Number(desc.odds) > 1 && Math.abs(Number(o.odds) - Number(desc.odds)) < 0.02);
    const byIndex = Number.isInteger(desc.index) && desc.index >= 0 ? outcomes[desc.index] : null;
    const outcome = desc.outcomeId
      ? outcomes.find(o => String(o.id) === String(desc.outcomeId))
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
  };

  SB.savedAuxPick = function savedAuxPick() {
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.get({ sbfbAuxPick: null }, r => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error("Aux setting unavailable: " + chrome.runtime.lastError.message));
            return;
          }
          S.auxPick = r && r.sbfbAuxPick || null;
          S.auxReady = true;
          resolve(S.auxPick);
        });
      } catch (e) { reject(e); }
    });
  };

  function apiPickValid(pick) {
    if (Array.isArray(pick)) return pick.length === 2 && pick.every(apiPickValid) && pick[0].eventId !== pick[1].eventId;
    if (!pick || typeof pick !== "object") return false;
    if (!pick.eventId || !pick.marketId || !pick.outcomeId) return false;
    const odds = parseFloat(pick.odds);
    return Number.isFinite(odds) && odds > 1;
  }

  function reportApiFollower(status, extra) {
    if (!S.syncClient || typeof S.syncClient.isConnected !== "function" || !S.syncClient.isConnected()) return;
    S.syncClient.sendTelemetry({ action: "API_ORDER", status, balance: S.balance, ...(extra || {}) });
  }

  function broadcastApiOrder(team, pick, stake) {
    if (S.syncRole !== "master") return;
    if (!S.syncClient || typeof S.syncClient.isConnected !== "function" || !S.syncClient.isConnected()) return;
    const orderNonce = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    S.syncClient.broadcastAction("API_ORDER", {
      team,
      pick: Array.isArray(pick) ? pick.map(p => ({ ...p })) : { ...pick },
      masterStake: stake,
      orderNonce
    });
  }

  SB.apiTransmitOrder = async function apiTransmitOrder(team, pick, stake, sess) {
    if (!sess || !sess.key || !sess.transId) {
      return { ok: false, reason: "session key/transId unavailable" };
    }
    const body = await SB.apiEncrypt(sess.key, JSON.stringify(SB.orderTicket(team, pick, stake)));
    // A transaction session is consumed once, including ambiguous network failures.
    if (S._apiSess === sess) S._apiSess = null;
    const requestStarted = orderNow();
    const request = fetch("/api/ng/orders/order", {
      method: "POST", credentials: "include",
      headers: { ...API_HDRS, "content-type": "application/json;charset=UTF-8", transid: sess.transId },
      body
    });
    toast(`${Array.isArray(pick) ? "2-game" : "1-game"} order sent — awaiting result`, "info");
    const res = await request;
    setTimeout(() => SB.warmApiSession(), 50);

    const text = await res.text();
    let out = null;
    try { out = JSON.parse(await SB.apiDecrypt(sess.key, text)); } catch (_) { try { out = JSON.parse(text); } catch (_) {} }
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
  };

  const orderNow = () => typeof performance !== "undefined" ? performance.now() : Date.now();
  SB.observeOrderLatency = function observeOrderLatency(responseMs) {
    if (!Number.isFinite(responseMs) || responseMs < 0) return false;
    const recent = S._orderLatencies = (S._orderLatencies || []).concat(responseMs).slice(-3);
    if (S.slowAccountWarning && recent.length === 3 && recent.every(ms => ms < 2000)) {
      S.slowAccountWarning = null;
      log("Order response speed looks normal again");
      toast("Order response speed looks normal again", "success");
      if (typeof SB.renderHud === "function") SB.renderHud();
      if (S.syncRole === "follower") reportApiFollower("NORMAL", { latencyMs: responseMs });
    }
    const repeated = recent.length >= 2 && recent.slice(-2).every(ms => ms >= SLOW_ORDER_MS);
    if (responseMs < VERY_SLOW_ORDER_MS && !repeated) return false;
    const now = Date.now();
    if (now - (S._slowAccountAlertAt || 0) < SLOW_ALERT_COOLDOWN_MS) return false;
    S._slowAccountAlertAt = now;
    S.slowAccountWarning = { responseMs, at: now };
    const seconds = (responseMs / 1000).toFixed(1);
    const message = `This account may be slow: order response took ${seconds}s. Test this account.`;
    log(message, "warn");
    toast(message, "warning");
    if (typeof SB.renderHud === "function") SB.renderHud();
    if (S.syncRole === "follower") reportApiFollower("SLOW", { latencyMs: responseMs, error: "Account may be slow — test this account" });
    return true;
  };
  SB.prepareApiOrder = async function prepareApiOrder(team, timing) {
    const start = orderNow();
    const [pick, auxDesc, session] = await Promise.all([
      SB.apiSelection(team).finally(() => { timing.selectionMs = Math.round(orderNow() - start); }),
      SB.savedAuxPick().catch(e => {
        log("API: aux setting unavailable — using active game only: " + e.message, "warn");
        toast("Aux setting unavailable — active game only", "warning");
        return null;
      }),
      SB.apiSession().then(sess => ({ sess }), err => ({ err }))
        .finally(() => { timing.sessionMs = Math.round(orderNow() - start); })
    ]);
    let selection = pick;
    if (auxDesc) {
      const aux = await SB.apiAuxSelection(auxDesc).catch(() => null);
      if (!aux || (pick && aux.eventId === pick.eventId)) {
        if (pick) {
          log("API: aux market unavailable or belongs to the active game — using active game only", "warn");
          toast("Aux unavailable — active game only", "warning");
        }
      } else if (pick) selection = [pick, aux];
    }
    timing.prepareMs = Math.round(orderNow() - start);
    return { pick: selection, session };
  };

  function reportOrderPlaced(team, pick, stake, data, elapsedMs) {
    const picks = Array.isArray(pick) ? pick : [pick];
    const amount = Number(data.totalStake || stake).toFixed(2);
    const odds = Number(data.odds || picks.reduce((n, p) => n * Number(p.odds), 1)).toFixed(2);
    const duration = elapsedMs == null ? "" : " · " + (elapsedMs / 1000).toFixed(2) + "s";
    const reference = data.orderId ? " · ID " + data.orderId : "";
    const message = "Placed: " + team.toUpperCase() + " · " + picks.map(p => p.market + " / " + p.outcome).join(" + ") + " · NGN" + amount + " @ " + odds + duration + reference;
    log(message);
    flashAlert(message, "green", { log: false });
    toast(`${picks.length}-game order placed · NGN${amount}`, "success");
  }

  SB.apiOrder = async function apiOrder(team, options) {
    const rebet = !!(options && options.rebet);
    if (S._rebetRunning && !rebet) { log("API: rebet in progress — signal ignored"); return false; }
    if (!S.cfg.apiDirect) return false;
    if (S._apiBusy) { log("API: order already in flight - ignored"); return false; }
    const now = Date.now();
    // A rebet is deliberately launched as soon as the accepted order finishes;
    // it is not a duplicate user strike and must not be blocked by the UI debounce.
    if (!rebet && now - (S._apiLastAt || 0) < 600) { log("API: strike debounced (<600ms)"); return false; }
    S._apiBusy = true; S._apiLastAt = now;
    const started = orderNow();
    let placedForRebet = false;
    const timing = { selectionMs: 0, sessionMs: 0, prepareMs: 0, submitMs: 0 };
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const { pick, session: sessRes } = await SB.prepareApiOrder(team, timing);
        if (!pick) {
          log("API: no resolvable selection for " + team.toUpperCase() + " - see log");
          toast("Order not sent — active market unavailable", "warning");
          return false;
        }
        const mainPick = Array.isArray(pick) ? pick[0] : pick;
        const odds = Array.isArray(pick) ? pick.reduce((n, p) => n * Number(p.odds), 1) : parseFloat(pick.odds);
        // Keep the stake the active game would have used on its own.
        const stakeOdds = parseFloat(mainPick.odds);
        const stake = rebet ? SB.rebetStake(stakeOdds, S.balanceKnown ? S.balance : 0) : calcStake(stakeOdds);
        if (!stake) { log("API: stake n/a at odds " + odds); toast("Order not sent — stake unavailable", "warning"); return false; }
        if (S.balanceKnown && S.balance > 0 && S.balance < stake) {
          log("API: balance NGN" + S.balance.toFixed(2) + " < stake NGN" + stake + " - not sending");
          toast("Order not sent — balance below stake", "warning");
          return false;
        }
        const sess = sessRes && sessRes.sess;
        if (!sess || !sess.key || !sess.transId) {
          log("API: session key/transId unavailable - not placing" + (sessRes && sessRes.err ? ": " + sessRes.err.message : ""));
          toast("Order not sent — session unavailable", "error");
          return false;
        }

        log("Sending: " + team.toUpperCase() + " · " + (Array.isArray(pick) ? "2 games" : pick.market) + " · NGN" + Number(stake).toFixed(2) + " @ " + odds.toFixed(2) + (attempt ? " · retry" : ""));
        if (pageEventId() !== mainPick.eventId) { log("API: match changed during preparation - skipped"); toast("Order not sent — active game changed", "warning"); return false; }
        if (attempt === 0) broadcastApiOrder(team, pick, stake);
        toast(`Sending ${Array.isArray(pick) ? "2-game" : "1-game"} ${team.toUpperCase()} order · NGN${Number(stake).toFixed(2)}`, "info");
        const submitAt = orderNow();
        let r;
        try { r = await SB.apiTransmitOrder(team, pick, stake, sess); }
        finally { timing.submitMs += Math.round(orderNow() - submitAt); }
        SB.observeOrderLatency(r.responseMs);

        if (r.ok) {
          const d = r.data || {};
          S.stage = "idle"; S.team = null; S._placed = true;
          if (S.balanceKnown) S.balance = Math.max(0, S.balance - stake);
          reportOrderPlaced(team, pick, stake, d, orderNow() - started);
          S.prevStake = stake;
          placedForRebet = true;
          return true;
        }

        const msg = String(r.reason || "");
        const requestUnreadable = /unable to read request/i.test(msg);
        const transientFailure = /something went wrong|try again later/i.test(msg);
        const oddsRejected = /odds/i.test(msg);
        // A rejected response is definitive (not an ambiguous network loss), so
        // retrying once cannot duplicate an accepted order. Refresh both the
        // live selection/odds and the one-use cipher transaction. A price
        // rejection ("selection changed") gets a second re-quote: the market
        // reopens with a new price and the freshest quote can still land.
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
          "sent @" + odds.toFixed(2)
        ].filter(Boolean).join(" · ");
        log("API ORDER REJECTED: " + msg + (meta ? " (" + meta + ")" : ""), "error");
        flashAlert("Order rejected — see log", "amber", { log: false });
        toast("Order rejected — see Sportly log", "error");
        return false;
      }
      return false;
    } catch (e) {
      log("API error: " + e.message);
      toast("Order failed — see Sportly log", "error");
      return false;
    } finally {
      timing.totalMs = Math.round(orderNow() - started);
      S.lastApiTiming = timing;
      if (typeof SB.slog === "function") SB.slog("debug", "api.order.timing", timing);
      S._apiBusy = false;
      if (typeof SB.renderHud === "function") SB.renderHud();
      setTimeout(() => SB.warmApiSession(), 100);
      if (placedForRebet && !rebet && S.cfg.rebetEnabled && typeof SB.apiRebetCycle === "function") {
        const eventId = pageEventId();
        queueMicrotask(() => SB.apiRebetCycle(team, eventId));
      }
    }
  };

  SB.apiRebetCycle = async function apiRebetCycle(team, eventId) {
    if (S._rebetRunning || !S.cfg.rebetEnabled || !S.cfg.apiDirect) return;
    S._rebetRunning = true;
    S.rebetCount = 0;
    const max = Math.max(0, Math.floor(Number(S.cfg.maxRebets ?? 10)));
    try {
      while (S.rebetCount < max && S.cfg.rebetEnabled && S.cfg.apiDirect) {
        if (pageEventId() !== eventId) { log("rebet: match changed — stopped"); break; }
        if (!S.balanceKnown || !(S.balance > (S.cfg.floorBalance || 0))) {
          log("rebet: balance unavailable or below floor — stopped"); break;
        }
        // apiOrder awaits the order response before this loop can proceed.
        const ok = await SB.apiOrder(team, { rebet: true });
        if (!ok) { log("rebet: order unavailable or rejected — stopped"); break; }
        S.rebetCount++;
      }
      if (S.rebetCount) log("Rebet complete: " + S.rebetCount + " API order(s)");
    } finally {
      S._rebetRunning = false;
      if (typeof SB.renderHud === "function") SB.renderHud();
    }
  };

  async function refreshApiPick(pick) {
    if (Array.isArray(pick)) {
      const refreshed = await Promise.all(pick.map(refreshApiPick));
      return refreshed.every(Boolean) && refreshed[0].eventId !== refreshed[1].eventId ? refreshed : null;
    }
    const ev = await apiEvent(pick.eventId);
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

  SB.apiFollowerOrder = async function apiFollowerOrder(payload) {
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
    const stake = calcStake(odds, masterStake);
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
      const sess = await SB.apiSession();
      log("API: mirroring " + team.toUpperCase() + " " + (Array.isArray(pick) ? "2 games" : `"${pick.market}"`) + " @ " + odds.toFixed(2) + " stake NGN" + stake);
      toast(`Sending ${Array.isArray(pick) ? "2-game" : "1-game"} mirrored order · NGN${Number(stake).toFixed(2)}`, "info");
      let current = pick;
      let r = await SB.apiTransmitOrder(team, current, stake, sess);
      SB.observeOrderLatency(r.responseMs);
      if (!r.ok && /odds/i.test(String(r.reason || ""))) {
        const fresh = await refreshApiPick(current);
        if (fresh) {
          log("API: " + r.reason + " - re-quoting mirrored selection");
          const sess2 = await SB.apiSession();
          current = fresh;
          r = await SB.apiTransmitOrder(team, current, stake, sess2);
          SB.observeOrderLatency(r.responseMs);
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
      flashAlert("Order rejected — see log", "amber", { log: false });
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
      if (typeof SB.renderHud === "function") SB.renderHud();
      setTimeout(() => SB.warmApiSession(), 100);
    }
  };
})();
