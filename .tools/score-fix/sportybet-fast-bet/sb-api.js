/* ============================================================================
 * Sportly SB Fast Bet - Direct API Placement & WebCrypto Engine (sb-api.js)
 * ==========================================================================*/
(() => {
  "use strict";

  if (typeof window !== "undefined" && window !== window.top) return;

  const SB = window.SportlySB = window.SportlySB || {};
  const { S, log, flashAlert, freshBound, bindMarket, isSameOption, cardTitle, marketKeyOf, btnLabel, btnOdds, titleMatches, extractGoalNumber, extractLineNumber, calcStake } = SB;

  const API_MOD = "c207d6f2db3fa03c7545b7e73d97550f30ef5c3019c4ba5f303fe7b1d2059c22eebde8a8cbd87310e91f84f7ecf697d365dfdb7ad5522b6fb185ea33281cf456ed845320a2e59cbaf507b1741554a478f7c21e06996018a20f00b0baffc65aeeb3b36193f6992b0f240ce84bce3bc07a4187d5ba5c5543884a6b624aab0507cf";
  const API_STAKE_UNIT = 10000;   // observed: stake.value 100000 == NGN 10
  const API_SESSION_MS = 45 * 60 * 1000;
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

  let _warmSessPromise = null;
  SB.warmApiSession = function warmApiSession() {
    if (_warmSessPromise) return _warmSessPromise;
    const now = Date.now();
    if (S._apiSess && now - S._apiSess.at < 45000) return Promise.resolve(S._apiSess);
    _warmSessPromise = SB.apiSession().catch(() => null).finally(() => {
      _warmSessPromise = null;
    });
    return _warmSessPromise;
  };

  SB.apiSession = async function apiSession() {
    const now = Date.now();
    if (S._apiSess && now - S._apiSess.at < API_SESSION_MS) return S._apiSess;
    if (_warmSessPromise) {
      const w = await _warmSessPromise;
      if (w) return w;
    }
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

  SB.orderTicket = function orderTicket(team, pick, stake) {
    const spec = pick.specifier ? `?${pick.specifier}` : "";
    const selId = `uof:${pick.product}/${pick.sport}/${pick.marketId}/${pick.outcomeId}${spec}`;
    const ts = Date.now();
    const value = Math.round(stake * API_STAKE_UNIT);
    const oddsStr = isNaN(Number(pick.odds)) ? String(pick.odds) : Number(pick.odds).toFixed(2);
    return {
      bizType: 1,
      ticket: {
        selections: [{
          eventId: pick.eventId, id: selId, odds: oddsStr,
          lfbBoost: false, probability: String(pick.probability || "0"),
          banker: false, isRelatedBet: false, betPosition: 5, searchBar: false
        }],
        bets: [{ selectedSystems: [1], stake: { value }, selectionRefs: [{ selectionIndex: 0 }] }]
      },
      isBonusFactor: false,
      orderType: 1,
      subBizType: 2,
      ticketTracking: { selections: [{ eventId: pick.eventId, id: selId, lastUpdateTime: ts }] },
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

  async function apiEvent(eventId) {
    if (!eventId) return null;
    try {
      const res = await fetch(`/api/ng/factsCenter/event?productId=1&eventId=${encodeURIComponent(eventId)}&_t=${Date.now()}`, {
        credentials: "include",
        headers: API_HDRS
      });
      const j = await res.json().catch(() => null);
      if (j && j.bizCode === 10000 && j.data && j.data.eventId) {
        if (j.data.sport && j.data.sport.id) S._apiSport = j.data.sport.id;
        S._apiEvId = eventId;
        return j.data;
      }
    } catch (_) {}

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
    const found = (await Promise.all(ids.map(once))).find((x) => x.ev);
    if (!found) return null;
    S._apiSport = found.sid;
    S._apiEvId = eventId;
    return found.ev;
  }

  SB.apiSelection = async function apiSelection(team) {
    if (!freshBound()) {
      bindMarket(true);
    }
    if (!freshBound()) { log("API: no bound market — bind/pick the market first"); return null; }

    const single = S.cfg.pickMode === "single" || isSameOption();
    const pickDesc = single ? (S.cfg.homePick || S.cfg.awayPick) : (team === "away" ? S.cfg.awayPick : S.cfg.homePick);
    const btn = (single ? (S.bound.homeBtn || S.bound.awayBtn) : (team === "away" ? S.bound.awayBtn : S.bound.homeBtn)) || S.bound.homeBtn || S.bound.awayBtn;

    const eventId = pageEventId();
    if (!eventId) { log("API: cannot resolve event ID from page URL"); return null; }

    const targetTitle = String(S.cfg.marketTitle || (pickDesc && pickDesc.marketTitle) || (S.bound && cardTitle(S.bound.card)) || "").trim();
    if (!targetTitle) {
      log("API: no market selected");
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

    const key = marketKeyOf(S.bound.card) || (pickDesc && pickDesc.marketKey) || "";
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

  function apiPickValid(pick) {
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
      pick: { ...pick },
      masterStake: stake,
      orderNonce
    });
  }

  SB.apiTransmitOrder = async function apiTransmitOrder(team, pick, stake, sess) {
    if (!sess || !sess.key || !sess.transId) {
      return { ok: false, reason: "session key/transId unavailable" };
    }
    const body = await SB.apiEncrypt(sess.key, JSON.stringify(SB.orderTicket(team, pick, stake)));
    const res = await fetch("/api/ng/orders/order", {
      method: "POST", credentials: "include",
      headers: { ...API_HDRS, "content-type": "application/json;charset=UTF-8", transid: sess.transId },
      body
    });
    S._apiSess = null;
    setTimeout(() => SB.warmApiSession(), 50);

    const text = await res.text();
    let out = null;
    try { out = JSON.parse(await SB.apiDecrypt(sess.key, text)); } catch (_) { try { out = JSON.parse(text); } catch (_) {} }
    if (out && out.bizCode === 10000) return { ok: true, data: out.data || {} };
    return { ok: false, reason: String((out && (out.message || out.innerMsg)) || text.slice(0, 120) || "empty response") };
  };

  SB.apiOrder = async function apiOrder(team) {
    if (!S.cfg.apiDirect) return false;
    if (S._apiBusy) { log("API: order already in flight - ignored"); return false; }
    const now = Date.now();
    if (now - (S._apiLastAt || 0) < 600) { log("API: strike debounced (<600ms)"); return false; }
    S._apiBusy = true; S._apiLastAt = now;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const [pick, sessRes] = await Promise.all([
          SB.apiSelection(team),
          SB.apiSession().then((sess) => ({ sess }), (err) => ({ err }))
        ]);
        if (!pick) { log("API: no resolvable selection for " + team.toUpperCase() + " - see log"); return false; }
        const odds = parseFloat(pick.odds);
        const stake = calcStake(odds);
        if (!stake) { log("API: stake n/a at odds " + odds); return false; }
        if (attempt === 0) broadcastApiOrder(team, pick, stake);
        if (S.balanceKnown && S.balance > 0 && S.balance < stake) {
          log("API: balance NGN" + S.balance.toFixed(2) + " < stake NGN" + stake + " - not sending");
          return false;
        }
        const sess = sessRes && sessRes.sess;
        if (!sess || !sess.key || !sess.transId) {
          log("API: session key/transId unavailable - not placing" + (sessRes && sessRes.err ? ": " + sessRes.err.message : ""));
          return false;
        }

        log("API: sending " + team.toUpperCase() + " \"" + pick.market + "\" [market " + pick.marketId + (pick.specifier ? "?" + pick.specifier : "") + " / outcome " + pick.outcomeId + " " + pick.outcome + "] @ " + pick.odds + " (prob " + (pick.probability || "0") + ") stake NGN" + stake + (attempt ? " - retry " + (attempt + 1) : ""));
        const r = await SB.apiTransmitOrder(team, pick, stake, sess);

        if (r.ok) {
          const d = r.data || {};
          S.stage = "idle"; S.team = null; S._placed = true;
          if (S.balanceKnown) S.balance = Math.max(0, S.balance - stake);
          log("API ORDER OK " + team.toUpperCase() + " \"" + pick.market + "\" NGN" + (d.totalStake || stake) + " @ " + (d.odds || pick.odds) + " (" + (d.orderId || "?") + ")");
          flashAlert("API order placed - " + team.toUpperCase() + " NGN" + (d.totalStake || stake), "green");
          return true;
        }

        const msg = String(r.reason || "");
        if (attempt === 0 && /odds/i.test(msg)) {
          log("API: " + msg + " - re-quoting from the live market");
          continue;
        }
        log("API order rejected: " + msg);
        flashAlert("API order rejected - see log", "amber");
        return false;
      }
      return false;
    } catch (e) {
      log("API error: " + e.message);
      return false;
    } finally {
      S._apiBusy = false;
      if (typeof SB.renderHud === "function") SB.renderHud();
      setTimeout(() => SB.warmApiSession(), 100);
    }
  };

  async function refreshApiPick(pick) {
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
    const odds = parseFloat(pick.odds);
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
      log("API: mirroring " + team.toUpperCase() + " \"" + pick.market + "\" @ " + pick.odds + " stake NGN" + stake);
      let current = pick;
      let r = await SB.apiTransmitOrder(team, current, stake, sess);
      if (!r.ok && /odds/i.test(String(r.reason || ""))) {
        const fresh = await refreshApiPick(current);
        if (fresh) {
          log("API: " + r.reason + " - re-quoting mirrored selection");
          const sess2 = await SB.apiSession();
          current = fresh;
          r = await SB.apiTransmitOrder(team, current, stake, sess2);
        }
      }
      if (r.ok) {
        const d = r.data || {};
        S.stage = "idle"; S.team = null; S._placed = true;
        if (S.balanceKnown) S.balance = Math.max(0, S.balance - stake);
        log("API ORDER OK " + team.toUpperCase() + " \"" + current.market + "\" NGN" + (d.totalStake || stake) + " @ " + (d.odds || current.odds) + " (" + (d.orderId || "?") + ")");
        flashAlert("API order placed - " + team.toUpperCase() + " NGN" + (d.totalStake || stake), "green");
        reportApiFollower("PLACED", { placed: true, stake, odds: current.odds, orderId: d.orderId || null });
        return true;
      }
      log("API order rejected: " + (r.reason || "unknown"));
      flashAlert("API order rejected - see log", "amber");
      reportApiFollower("FAILED", { placed: false, stake, odds, error: r.reason || "rejected" });
      return false;
    } catch (e) {
      log("API error: " + e.message);
      reportApiFollower("FAILED", { placed: false, stake, odds, error: e.message });
      return false;
    } finally {
      S._apiBusy = false;
      if (typeof SB.renderHud === "function") SB.renderHud();
      setTimeout(() => SB.warmApiSession(), 100);
    }
  };
})();
