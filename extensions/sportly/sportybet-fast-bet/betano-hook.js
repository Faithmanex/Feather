/**
 * Zero-Latency Betano (Kaizen Gaming) Network & Push Hook (Stealth Build)
 * Runs in the page's MAIN execution world at document_start.
 * Intercepts Lightstreamer, WebSockets, EventSource (SSE), and Fetch/XHR deltas
 * to detect live score and clock updates at T + 0ms.
 *
 * Stealth Contract: window.WebSocket, window.EventSource, window.fetch, and
 * window.XMLHttpRequest must be indistinguishable from native implementations.
 * No own-properties, intact prototypes, and bound native toString responses.
 */
(() => {
  "use strict";

  if (window.__BETANO_HOOK_INSTALLED__) return;
  try {
    Object.defineProperty(window, "__BETANO_HOOK_INSTALLED__", {
      value: true,
      enumerable: false,
      configurable: true,
      writable: true
    });
  } catch (_) {}

  const FIXTURES = new Map(); // id/key -> fixture state
  let wsActiveCount = 0;
  let sseActiveCount = 0;

  function postToWatcher(type, payload) {
    const msg = {
      source: "betano-hook",
      type,
      payload: {
        ...payload,
        t0: performance.now(),
        epoch: Date.now()
      }
    };
    try {
      window.postMessage(msg, "*");
    } catch (_) {}
    try {
      if (typeof window !== "undefined" && window.top && window.top !== window) {
        window.top.postMessage(msg, "*");
      }
    } catch (_) {}
  }

  function parseTimerToSec(timerStr) {
    if (!timerStr) return null;
    const str = String(timerStr).trim();
    const m = str.match(/(\d{1,3}):(\d{2})/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    const mMin = str.match(/^(\d{1,3})(?:'|\s*min)?$/i);
    if (mMin) return parseInt(mMin[1], 10) * 60;
    return null;
  }

  function parseScore(scoreStr) {
    if (!scoreStr) return null;
    const s = String(scoreStr).trim();
    const dash = s.match(/^(\d{1,3})\s*[-\u2013\u2014]\s*(\d{1,3})/);
    if (dash) return { h: parseInt(dash[1], 10), a: parseInt(dash[2], 10) };
    const colon = s.match(/^(\d{1,3})\s*:\s*(\d{1,3})/);
    // "8:43" is a clock, not a score.
    if (!colon || colon[2].length === 2) return null;
    return { h: parseInt(colon[1], 10), a: parseInt(colon[2], 10) };
  }

  function normalizeMatchName(home, away) {
    return home && away ? `${home} vs ${away}` : "";
  }

  // Split a fixture label into home and away. Separators require spacing or
  // word shape: a bare v must never split names like PSV or Sevilla.
  function splitName(name) {
    const parts = String(name || "").split(/\s+(?:vs\.?|v\.?)\s+|\s+[-\u2013\u2014]\s+|\s*\/\s*/i);
    if (parts.length >= 2) return [parts[0].trim(), parts[1].trim()];
    return [String(name || "").trim(), ""];
  }

  // Canonical event id, shared with betano-watch.js: /live/<slug>/<id>,
  // /live/<id>, or a trailing long numeric path segment.
  function extractEventIdFromPath(path) {
    const p = String(path || "");
    let m = p.match(/\/live\/(?:([^\/]+)\/)?(\d{5,})/i);
    if (m) return m[2];
    m = p.match(/\/(\d{5,})(?:\/|$)/);
    return m ? m[1] : "";
  }

  // Feed-URL filter for fetch/XHR decoding. Lightstreamer and streaming
  // endpoints do not contain api/live/event, so match them explicitly.
  const FEED_URL_RE = /\/api\/|live|event|lightstreamer|stream|push|subscri|delta|update|poll|score|match|fixture|xhr/i;
  function shouldDecodeUrl(url) {
    const u = String((url && url.url) || url || "");
    return u.length > 0 && u.length < 4096 && FEED_URL_RE.test(u);
  }

  function updateFixture(id, updates) {
    if (!id) return null;
    const key = String(id);
    let f = FIXTURES.get(key);
    const isNew = !f;
    if (!f) {
      f = {
        id: key,
        home: "",
        away: "",
        name: "",
        score: null,
        h: null,
        a: null,
        timer: "",
        sec: null,
        sport: "football",
        lastSeen: Date.now()
      };
      FIXTURES.set(key, f);
    }

    let scoreChanged = false;
    let clockChanged = false;
    const prevH = f.h;
    const prevA = f.a;

    if (updates.home && updates.home !== f.home) f.home = updates.home;
    if (updates.away && updates.away !== f.away) f.away = updates.away;
    if (updates.name && updates.name !== f.name) {
      f.name = updates.name;
      if (!f.home || !f.away) {
        const sp = splitName(updates.name);
        f.home = f.home || sp[0];
        f.away = f.away || sp[1];
      }
    }
    if (!f.name && f.home && f.away) {
      f.name = normalizeMatchName(f.home, f.away);
    }

    if (updates.score) {
      const parsed = parseScore(updates.score);
      if (parsed) {
        if (f.h === null || f.a === null || parsed.h !== f.h || parsed.a !== f.a) {
          scoreChanged = true;
          f.h = parsed.h;
          f.a = parsed.a;
          f.score = `${parsed.h}-${parsed.a}`;
        }
      }
    } else if (updates.h != null && updates.a != null) {
      const nh = parseInt(updates.h, 10);
      const na = parseInt(updates.a, 10);
      if (Number.isFinite(nh) && Number.isFinite(na) && (f.h === null || f.a === null || nh !== f.h || na !== f.a)) {
        scoreChanged = true;
        f.h = nh;
        f.a = na;
        f.score = `${nh}-${na}`;
      }
    }

    if (updates.timer && updates.timer !== f.timer) {
      clockChanged = true;
      f.timer = updates.timer;
      f.sec = parseTimerToSec(updates.timer);
    }

    if (updates.sport) f.sport = updates.sport;
    f.lastSeen = Date.now();

    // Zero-latency goal dispatch upon packet arrival (T + 0 ms).
    // First sighting of a fixture seeds silently: connecting mid-match must
    // never replay the standing score as a fresh goal.
    if (!isNew && prevH !== null && prevA !== null && scoreChanged && (f.h > prevH || f.a > prevA)) {
      const side = f.h > prevH ? "home" : "away";
      const sideNum = f.h > prevH ? 1 : 2;
      postToWatcher("BETANO_WS_GOAL", {
        id: f.id,
        match: f.name || normalizeMatchName(f.home, f.away),
        home: f.home,
        away: f.away,
        score: f.score,
        side,
        timer: f.timer,
        sec: f.sec,
        delta: { prev: `${prevH}-${prevA}`, next: f.score }
      });
      postToWatcher("BETANO_WS_PITCH_ACTION", {
        id: f.id,
        action: "GOAL",
        side: sideNum,
        phrase: sideNum === 2 ? "2 goal" : "1 goal",
        priority: 3,
        rawText: `Goal ${f.score}`,
        match: f.name || normalizeMatchName(f.home, f.away),
        home: f.home,
        away: f.away
      });
    }

    if (clockChanged && f.timer) {
      postToWatcher("BETANO_WS_CLOCK", {
        id: f.id,
        match: f.name || normalizeMatchName(f.home, f.away),
        home: f.home,
        away: f.away,
        timer: f.timer,
        sec: f.sec
      });
    }

    return f;
  }

  // Match-scoped team sides cache: matchId -> Map(teamId -> side 1 or 2)
  const MATCH_TEAM_SIDES = new Map();

  function resolveTeamSide(matchId, teamId, ed) {
    const key = String(matchId || "active");
    let m = MATCH_TEAM_SIDES.get(key);
    if (!m) {
      m = new Map();
      MATCH_TEAM_SIDES.set(key, m);
    }
    if (teamId && m.has(teamId)) return m.get(teamId);

    // Deterministic extraction from direct boolean/text properties on ed
    if (ed) {
      const ts = betanoTeamSide(ed);
      if (ts) {
        if (teamId) m.set(teamId, ts);
        return ts;
      }
      if (ed.is_home === true || ed.isHome === true || ed.side === "home" || ed.team_type === "home") {
        if (teamId) m.set(teamId, 1);
        return 1;
      }
      if (ed.is_away === true || ed.isAway === true || ed.side === "away" || ed.team_type === "away") {
        if (teamId) m.set(teamId, 2);
        return 2;
      }
    }

    // Pair inference without guessing: if one team is already mapped deterministically, the other MUST be the opposite
    if (teamId && m.size === 1) {
      const existingSide = m.values().next().value;
      const opposite = existingSide === 1 ? 2 : 1;
      m.set(teamId, opposite);
      return opposite;
    }

    // Default to Team 1 without polluting cache with guesses
    return 1;
  }

  function flagOn(v) {
    return v === true || v === 1 || v === "1" || v === "true";
  }

  // Betano Danae incidents encode teamSide as 0 = home, 1 = away.
  function betanoTeamSide(obj) {
    if (!obj || typeof obj !== "object") return 0;
    const v = obj.teamSide;
    if (v === 0 || v === "0") return 1;
    if (v === 1 || v === "1") return 2;
    if (typeof v === "string") {
      const s = v.trim().toLowerCase();
      if (s === "home" || s === "h") return 1;
      if (s === "away" || s === "a") return 2;
    }
    return 0;
  }

  function seedTeamSide(matchId, teamId, side) {
    if (!matchId || !teamId || (side !== 1 && side !== 2)) return;
    const key = String(matchId);
    let m = MATCH_TEAM_SIDES.get(key);
    if (!m) {
      m = new Map();
      MATCH_TEAM_SIDES.set(key, m);
    }
    m.set(String(teamId), side);
  }

  const TEAM_SIDE_FETCHES = new Set();

  function hasAnyTeamSide(matchId) {
    const m = MATCH_TEAM_SIDES.get(String(matchId || ""));
    return !!(m && m.size);
  }

  // The pitch widget may fetch this aggregate before our document_start hook
  // runs. Hydrate it on the first RunningBall event instead of letting
  // resolveTeamSide default the attacking side to the home team.
  function ensureStatsTeamSides(matchId) {
    const key = String(matchId || "");
    if (!key || TEAM_SIDE_FETCHES.has(key)) return;
    TEAM_SIDE_FETCHES.add(key);
    try {
      fetch(`/api/statsstream/${encodeURIComponent(key)}/info/aggregated/?lang=en`, { credentials: "include" })
        .then((res) => (res && res.ok ? res.json() : null))
        .then((payload) => {
          const statsMatch = payload && payload.data && payload.data.match;
          if (!statsMatch) return;
          seedTeamSide(key, statsMatch.home_team_id, 1);
          seedTeamSide(key, statsMatch.away_team_id, 2);
        })
        .catch(() => {})
        .finally(() => {
          if (!hasAnyTeamSide(key)) TEAM_SIDE_FETCHES.delete(key);
        });
    } catch (_) {
      TEAM_SIDE_FETCHES.delete(key);
    }
  }

  function needsStatsTeamSides(ev, matchId) {
    const ed = ev && (ev.event_data || ev);
    const provider = String((ev && (ev.event_provider_type || ev.provider)) || "").toUpperCase();
    const teamId = ed && (ed.team_id || ed.teamId);
    if (provider !== "RB" || !matchId || !teamId || hasAnyTeamSide(matchId)) return false;
    ensureStatsTeamSides(matchId);
    return true;
  }

  const NON_GOAL_RE = /\b(?:goal[\s_-]*kick|goal[\s_-]*line|goal[\s_-]*area|goal[\s_-]*attempt|goal[\s_-]*saver|goal[\s_-]*save|goal[\s_-]*disallowed|disallowed[\s_-]*goal|no[\s_-]*goal|goal[\s_-]*cancelled|goal[\s_-]*canceled|cancelled[\s_-]*goal|canceled[\s_-]*goal|goal[\s_-]*not[\s_-]*(?:awarded|given|counted))\b/i;

  function goalText(s) {
    const t = String(s || "");
    return /(?:^|[^a-z])(?:goal|scored)(?:[^a-z]|$)/i.test(t) && !NON_GOAL_RE.test(t);
  }

  function isGoalIncident(inc) {
    if (!inc || typeof inc !== "object") return false;
    const ed = inc.event_data || inc;
    const text = String(ed.type || ed.incidentType || ed.action || ed.name || ed.description || inc.type || inc.action || "");
    if (NON_GOAL_RE.test(text)) return false;
    if (flagOn(ed.is_goal) || flagOn(inc.is_goal)) return true;
    const eventType = typeof inc.event_type === "number" ? inc.event_type : (typeof ed.event_type === "number" ? ed.event_type : null);
    const provider = String(ed.event_provider_type || inc.event_provider_type || "").toUpperCase();
    if (provider === "RB") return eventType === 8 || eventType === 21;
    if (eventType === 16) return true;
    return goalText(text);
  }

  // ---------- Betano Pitch Simulation / Match Action Classifier ----------
  function classifyBetanoPitchAction(inc, fixture, rawText, matchId) {
    let rawAction = "";
    let rawSide = "";
    let detectedAction = null;
    let detectedPriority = 0;
    let detectedSide = 1;

    if (inc && typeof inc === "object") {
      const ed = inc.event_data || inc;
      const eventType = typeof inc.event_type === "number" ? inc.event_type : (typeof ed.event_type === "number" ? ed.event_type : null);
      const provider = String(ed.event_provider_type || inc.event_provider_type || "").toUpperCase();
      const isRB = provider === "RB";
      const teamId = String(ed.team_id || inc.team_id || ed.teamId || inc.teamId || "");

      // 1. Direct boolean flags from SignalR statsstream / Opta.
      // RunningBall pitches use a different numeric enum than Opta:
      // 3 free kick, 8 goal, 12 corner, 13 goal kick, 14 throw-in, 21 penalty scored.
      if (flagOn(ed.is_dangerous_attack)) {
        detectedAction = "DANGEROUS";
        detectedPriority = 2;
      } else if (isGoalIncident(inc)) {
        detectedAction = "GOAL";
        detectedPriority = 3;
      } else if (isRB ? eventType === 12 : (eventType === 6 || flagOn(ed.is_corner))) {
        detectedAction = "CORNER_KICK";
        detectedPriority = 1;
      } else if (isRB ? eventType === 3 : (eventType === 8 || eventType === 9 || eventType === 15 || flagOn(ed.is_free_kick))) {
        detectedAction = "FREE_KICK";
        detectedPriority = 1;
      } else if (isRB ? eventType === 14 : (eventType === 14 || flagOn(ed.is_throw_in))) {
        detectedAction = "THROW_IN";
        detectedPriority = 0;
      } else if (flagOn(ed.is_possession) || /possession/i.test(String(ed.type || ed.action || ""))) {
        detectedAction = "POSSESSION";
        detectedPriority = 0;
      } else if (isRB ? eventType === 23 : (eventType === 1 || eventType === 32 || (ed.ball_position && ed.ball_position.x >= 35 && ed.ball_position.x <= 65 && !flagOn(ed.is_attack)))) {
        detectedAction = "CENTER";
        detectedPriority = 0;
      } else if (flagOn(ed.is_attack)) {
        detectedAction = "ATTACK";
        detectedPriority = 0;
      }

      if (teamId || betanoTeamSide(ed) || betanoTeamSide(inc)) {
        detectedSide = resolveTeamSide(matchId || inc.sportsbook_match_id || "", teamId, ed);
      }

      rawAction = String(ed.type || ed.incidentType || ed.action || ed.name || ed.description || inc.type || inc.action || "").trim();
      rawSide = String(ed.side || ed.team || ed.participantId || (ed.isHome ? "1" : (ed.isAway ? "2" : "")) || "").trim().toLowerCase();
    } else if (typeof inc === "string") {
      rawAction = inc.trim();
    } else if (rawText) {
      rawAction = String(rawText).trim();
    }

    let action = detectedAction;
    let priority = detectedPriority;

    if (!action && rawAction) {
      if (goalText(rawAction)) {
        action = "GOAL";
        priority = 3;
      } else if (/\bdangerous(?:\s*attack)?\b/i.test(rawAction) || /\bdanger\b/i.test(rawAction)) {
        action = "DANGEROUS";
        priority = 2;
      } else if (/\bcorner(?:\s*kick)?\b/i.test(rawAction)) {
        action = "CORNER_KICK";
        priority = 1;
      } else if (/\bfree[\s-]?kick\b|\bfreekick\b|\bfk\b|\bfoul\b/i.test(rawAction)) {
        action = "FREE_KICK";
        priority = 1;
      } else if (/\battack\b/i.test(rawAction)) {
        action = "ATTACK";
        priority = 0;
      } else if (/\bthrow[\s-]?in\b|\bthrowin\b/i.test(rawAction)) {
        action = "THROW_IN";
        priority = 0;
      } else if (/\bpossession\b|\bhouse\b/i.test(rawAction)) {
        action = "POSSESSION";
        priority = 0;
      } else if (/\bcent(?:er|re)\b|\bmidfield\b|\bkick[\s-]?off\b/i.test(rawAction)) {
        action = "CENTER";
        priority = 0;
      }
    }

    if (!action) return null;

    let side = detectedSide;
    if (rawSide === "2" || rawSide === "away" || rawSide === "a" || rawSide === "team2" || rawSide === "t2") {
      side = 2;
    } else if (rawSide === "1" || rawSide === "home" || rawSide === "h" || rawSide === "team1" || rawSide === "t1") {
      side = 1;
    } else if (/\b(?:team\s*2|side\s*2|\(t2\)|\bt2\b|\(away\)|away)\b/i.test(rawAction)) {
      side = 2;
    } else if (/\b(?:team\s*1|side\s*1|\(t1\)|\bt1\b|\(home\)|home)\b/i.test(rawAction)) {
      side = 1;
    } else if (fixture && fixture.away && fixture.home) {
      const actLower = rawAction.toLowerCase();
      const hasHome = fixture.home.length >= 3 && actLower.includes(fixture.home.toLowerCase());
      const hasAway = fixture.away.length >= 3 && actLower.includes(fixture.away.toLowerCase());
      if (hasAway && !hasHome) {
        side = 2;
      } else if (hasHome && !hasAway) {
        side = 1;
      }
    }

    const prefix = side === 2 ? "Two" : "One";
    let phrase = "";
    switch (action) {
      case "GOAL":
        phrase = side === 2 ? "2 goal" : "1 goal";
        break;
      case "DANGEROUS":
        phrase = `${prefix} dangerous`;
        break;
      case "CORNER_KICK":
      case "CORNER":
        phrase = `${prefix} corner kick`;
        break;
      case "FREE_KICK":
        phrase = `${prefix} free kick`;
        break;
      case "ATTACK":
        phrase = `${prefix} attack`;
        break;
      case "THROW_IN":
        phrase = `${prefix} throw in`;
        break;
      case "POSSESSION":
        phrase = side === 2 ? "Two house" : "One house";
        break;
      case "CENTER":
        phrase = `${prefix} center`;
        break;
    }

    return {
      action,
      side,
      phrase,
      priority,
      rawText: rawAction
    };
  }

  // ---------- Betano / Lightstreamer / JSON Packet Sniffer ----------
  function processJsonStructure(obj) {
    if (!obj || typeof obj !== "object") return;

    // Betano Danae snapshots wrap the live event as { version, event, markets }.
    // Seed the deterministic home/away map from participants without replaying
    // the historical incidents included in the same snapshot.
    const eventRoot = obj.event && typeof obj.event === "object" ? obj.event : null;
    const participants = Array.isArray(obj.participants)
      ? obj.participants
      : (eventRoot && Array.isArray(eventRoot.participants) ? eventRoot.participants : null);
    const explicitMatchId = String(
      obj.sportsbook_match_id ||
      obj.sportsbookId ||
      obj.id ||
      obj.eventId ||
      obj.matchId ||
      (eventRoot && (eventRoot.sportsbook_match_id || eventRoot.sportsbookId || eventRoot.id || eventRoot.eventId)) ||
      (obj.data && (obj.data.sportsbook_match_id || obj.data.sportsbookId || obj.data.id || obj.data.eventId)) ||
      ""
    );
    const rootMatchId = explicitMatchId || extractEventIdFromPath(
      typeof window !== "undefined" && window.location ? window.location.pathname : "");
    const homeP = participants ? (participants.find((p) => p && p.isHome === true) || participants[0]) : null;
    const awayP = participants ? (participants.find((p) => p && p.isHome === false) || participants.find((p) => p && p !== homeP)) : null;
    if (rootMatchId) {
      seedTeamSide(rootMatchId, homeP && (homeP.teamId || homeP.team_id || homeP.id), 1);
      seedTeamSide(rootMatchId, awayP && (awayP.teamId || awayP.team_id || awayP.id), 2);
    }

    // /api/statsstream/<id>/info/aggregated/ maps the RunningBall team ids
    // carried by MatchEvent packets onto the sportsbook home/away sides.
    const statsMatch = obj.data && obj.data.match;
    if (statsMatch) {
      const statsBookId = String(statsMatch.sportsbook_id || statsMatch.sportsbook_match_id || "");
      seedTeamSide(statsBookId, statsMatch.home_team_id, 1);
      seedTeamSide(statsBookId, statsMatch.away_team_id, 2);
    }

    // SignalR Hub Protocol target handling (e.g. MatchEvent from statsstream / matchhub)
    if (obj.target === "MatchEvent" && Array.isArray(obj.arguments)) {
      for (const arg of obj.arguments) {
        try {
          const ev = typeof arg === "string" ? JSON.parse(arg) : arg;
          const matchId = String(ev.sportsbook_match_id || ev.match_id || ev.eventId || "");
          if (needsStatsTeamSides(ev, matchId)) continue;
          const pitchAct = classifyBetanoPitchAction(ev, null, "", matchId);
          if (pitchAct) {
            postToWatcher("BETANO_WS_PITCH_ACTION", {
              id: matchId,
              action: pitchAct.action,
              side: pitchAct.side,
              phrase: pitchAct.phrase,
              priority: pitchAct.priority,
              rawText: pitchAct.rawText,
              match: ""
            });
          }
        } catch (_) {}
      }
      return;
    }

    if (obj.type === 3 && obj.result && obj.result.data) {
      try {
        const ev = obj.result.data;
        const matchId = String(ev.sportsbook_match_id || ev.match_id || ev.eventId || "");
        if (needsStatsTeamSides(ev, matchId)) return;
        const pitchAct = classifyBetanoPitchAction(ev, null, "", matchId);
        if (pitchAct) {
          postToWatcher("BETANO_WS_PITCH_ACTION", {
            id: matchId,
            action: pitchAct.action,
            side: pitchAct.side,
            phrase: pitchAct.phrase,
            priority: pitchAct.priority,
            rawText: pitchAct.rawText,
            match: ""
          });
        }
      } catch (_) {}
    }

    // Direct event structure check
    const id = rootMatchId;
    let home = obj.homeTeam || obj.home || (homeP && (homeP.name || homeP.text));
    let away = obj.awayTeam || obj.away || (awayP && (awayP.name || awayP.text));
    const sb = obj.scoreboard || obj.scoreBoard || (obj.data && (obj.data.scoreboard || obj.data.scoreBoard));
    let score = obj.score || obj.currentScore || obj.eventScore || (eventRoot && (eventRoot.score || eventRoot.currentScore)) || (sb && (sb.score || sb.currentScore));
    let timer = obj.timer || obj.clock || obj.currentTime || obj.liveTime || (eventRoot && (eventRoot.timer || eventRoot.clock)) || (sb && (sb.timer || sb.clock || sb.liveTime));

    // Handle nested scoreboard objects common in Kaizen / Betano APIs
    if (sb) {
      if (sb.scores && typeof sb.scores === "object") {
        const h = sb.scores.home ?? sb.scores.h ?? sb.scores.currentHome;
        const a = sb.scores.away ?? sb.scores.a ?? sb.scores.currentAway;
        if (h != null && a != null) score = `${h}-${a}`;
      }
      if (sb.homeScore != null && sb.awayScore != null) {
        score = `${sb.homeScore}-${sb.awayScore}`;
      }
      if (sb.home_score != null && sb.away_score != null) {
        score = `${sb.home_score}-${sb.away_score}`;
      }
      if (sb.time || sb.minute) {
        timer = sb.time || `${sb.minute}'`;
      }
    }

    if (!score && obj.scores && typeof obj.scores === "object") {
      const h = obj.scores.home ?? obj.scores.h ?? obj.scores.currentHome;
      const a = obj.scores.away ?? obj.scores.a ?? obj.scores.currentAway;
      if (h != null && a != null) score = `${h}-${a}`;
    }
    if (!score && obj.homeScore != null && obj.awayScore != null) {
      score = `${obj.homeScore}-${obj.awayScore}`;
    }
    if (!score && obj.home_score != null && obj.away_score != null) {
      score = `${obj.home_score}-${obj.away_score}`;
    }

    // Incidents / Event triggers (e.g. goal incident)
    if (Array.isArray(obj.incidents) || Array.isArray(obj.events)) {
      const incidents = obj.incidents || obj.events;
      const hName = typeof home === "string" ? home : "";
      const aName = typeof away === "string" ? away : "";
      for (const inc of incidents) {
        if (!inc) continue;
        if (isGoalIncident(inc)) {
          const incSide = betanoTeamSide(inc) || betanoTeamSide(inc.event_data);
          const incHome = incSide === 1 || inc.team === "home" || inc.side === "home" || inc.participantId === 1;
          const incAway = incSide === 2 || inc.team === "away" || inc.side === "away" || inc.participantId === 2;
          // Attach fixture context (clock, canonical names) without moving
          // totals: name-only updates never emit score or clock packets.
          let fxTimer = typeof timer === "string" ? timer : "";
          let fxSec = null;
          let finalHome = hName;
          let finalAway = aName;
          try {
            const fxKey = id || (hName && aName ? hName + "_" + aName : "");
            if (fxKey) {
              const fx = updateFixture(fxKey, {
                home: hName || undefined,
                away: aName || undefined
              });
              if (fx) {
                if (!fxTimer && fx.timer) fxTimer = fx.timer;
                fxSec = fx.sec;
                if (!finalHome && fx.home) finalHome = fx.home;
                if (!finalAway && fx.away) finalAway = fx.away;
              }
            }
          } catch (_) {}
          postToWatcher("BETANO_WS_ACTION_GOAL", {
            id: id || "",
            match: normalizeMatchName(finalHome, finalAway),
            home: finalHome,
            away: finalAway,
            side: incHome ? "home" : (incAway ? "away" : ""),
            // Snapshot incidents carry the totals they belong to, which lets the
            // watcher drop a historical incident instead of estimating a new goal.
            score: typeof score === "string" ? score : "",
            timer: fxTimer,
            sec: fxSec
          });
        }

        // Check Pitch Simulation match actions (Center, Corner, Attack, Dangerous, Goal, Throw-in)
        const pitchAct = classifyBetanoPitchAction(inc, { home: hName, away: aName });
        if (pitchAct) {
          postToWatcher("BETANO_WS_PITCH_ACTION", {
            id: id || "",
            action: pitchAct.action,
            side: pitchAct.side,
            phrase: pitchAct.phrase,
            priority: pitchAct.priority,
            rawText: pitchAct.rawText,
            match: normalizeMatchName(hName, aName),
            home: hName,
            away: aName
          });
        }
      }
    }

    // Odds / Market suspension detection
    if (explicitMatchId && obj.markets && Array.isArray(obj.markets)) {
      const activeUrlId = extractEventIdFromPath(window.location.pathname);
      for (const m of obj.markets) {
        if (!m || String(explicitMatchId) !== String(activeUrlId)) continue;
        const status = String(m.status || m.state || m.tradingStatus || "").toUpperCase();
        const marketId = String(m.id || m.marketId || m.market_id || "");
        const suspended = status === "SUSPENDED" || status === "LOCKED" ||
          m.isSuspended === true || m.locked === true || m.suspended === true;
        if (suspended && marketId) {
          postToWatcher("BETANO_WS_ODDS_LOCK", {
            id: explicitMatchId,
            marketId,
            status: status || "SUSPENDED",
            verified: true
          });
          break;
        }
      }
    }

    if (id || (home && away) || score) {
      const fixtureId = id || (home && away ? `${home}_${away}` : null);
      if (fixtureId) {
        updateFixture(fixtureId, {
          home: typeof home === "string" ? home : undefined,
          away: typeof away === "string" ? away : undefined,
          score: typeof score === "string" ? score : undefined,
          timer: typeof timer === "string" ? timer : (typeof timer === "number" ? `${timer}'` : undefined)
        });
      }
    }

    // Traverse arrays of events/fixtures
    if (Array.isArray(obj.events)) {
      for (const ev of obj.events) processJsonStructure(ev);
    }
    if (Array.isArray(obj.data)) {
      for (const item of obj.data) processJsonStructure(item);
    }
    if (obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)) {
      processJsonStructure(obj.data);
    }
  }

  function decodeBetanoPacket(raw) {
    if (!raw) return;
    let text = "";
    if (typeof raw === "string") {
      text = raw;
    } else if (raw instanceof ArrayBuffer) {
      text = new TextDecoder("utf-8").decode(raw);
    } else if (ArrayBuffer.isView(raw)) {
      text = new TextDecoder("utf-8").decode(raw.buffer);
    }
    if (!text) return;

    // Handle SignalR record-separated packets (delimited by \x1e / 0x1E)
    if (text.includes("\x1e")) {
      const parts = text.split("\x1e");
      for (const part of parts) {
        const tr = part.trim();
        if (!tr) continue;
        if (tr.startsWith("{") || tr.startsWith("[")) {
          try {
            const parsed = JSON.parse(tr);
            processJsonStructure(parsed);
          } catch (_) {}
        }
      }
      return;
    }

    // 1. Try parsing JSON format
    const trimmed = text.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        processJsonStructure(parsed);
        return;
      } catch (_) {}
    }

    // 2. Lightstreamer line-based or piped delta format
    // Format: U,<table>,<item>|<val1>|<val2>|... or key-value deltas
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const l = line.trim();
      if (!l) continue;

      // Goal incident keyword in a raw update. Tightened to incident-shaped
      // lines so market labels like Next Goal never arm the alert: the line
      // must carry incident, scoring, minute, clock or scoreline context.
      if (goalText(l) && /incident|scor|_goal|goal_|minute|timer|\d\s*[-:]\s*\d/i.test(l)) {
        postToWatcher("BETANO_WS_ACTION_GOAL", {
          id: extractEventIdFromPath(window.location.pathname),
          raw: l.slice(0, 100)
        });
      }

      // Check line-based pitch simulation match action incidents
      if (/incident|action|event|attack|corner|throw|cent(?:er|re)|danger/i.test(l)) {
        const activeUrlId = extractEventIdFromPath(window.location.pathname);
        const fx = activeUrlId ? FIXTURES.get(String(activeUrlId)) : null;
        const lineAct = classifyBetanoPitchAction(null, fx, l);
        if (lineAct) {
          postToWatcher("BETANO_WS_PITCH_ACTION", {
            id: activeUrlId || "",
            action: lineAct.action,
            side: lineAct.side,
            phrase: lineAct.phrase,
            priority: lineAct.priority,
            rawText: lineAct.rawText,
            match: fx ? fx.name : "",
            home: fx ? fx.home : "",
            away: fx ? fx.away : ""
          });
        }
      }

      // Detect market or odds suspension keywords
      // Raw keyword lines are intentionally not treated as lock events: they
      // lack an exact fixture ID and market ID and caused cross-market false positives.

      // Detect piped score patterns (e.g. |1-0| or |2:1| or |1|0|)
      const pipeMatch = l.match(/\|(\d{1,2})[-:–](\d{1,2})\|/);
      if (pipeMatch) {
        const h = parseInt(pipeMatch[1], 10);
        const a = parseInt(pipeMatch[2], 10);
        // Find any referenced fixture or update active URL fixture
        const activeUrlId = extractEventIdFromPath(window.location.pathname);
        if (activeUrlId) {
          updateFixture(activeUrlId, { h, a, score: `${h}-${a}` });
        }
      }

      // Detect timer pattern (e.g. |45:12| or |68'|)
      const clockMatch = l.match(/\|(\d{1,3}:\d{2}|\d{1,3}')\|/);
      if (clockMatch) {
        const activeUrlId = extractEventIdFromPath(window.location.pathname);
        if (activeUrlId) {
          updateFixture(activeUrlId, { timer: clockMatch[1] });
        }
      }
    }
  }

  // ---------- Stealth WebSocket Interceptor ----------
  function installWebSocketInterceptor() {
    const NativeWebSocket = window.WebSocket;
    if (!NativeWebSocket) return;

    const nativeToString = Function.prototype.toString.bind(NativeWebSocket);

    function wrapSocket(ws) {
      const methodCache = new Map();
      const listenerMap = new Map();

      const decode = (data) => {
        try {
          decodeBetanoPacket(data);
        } catch (_) {}
      };

      const addEventListener = function (type, listener, options) {
        if (type === "message" && typeof listener === "function") {
          let wrapped = listenerMap.get(listener);
          if (!wrapped) {
            wrapped = function (event) {
              decode(event && event.data);
              return listener.apply(this, arguments);
            };
            listenerMap.set(listener, wrapped);
          }
          return ws.addEventListener(type, wrapped, options);
        }
        return ws.addEventListener(type, listener, options);
      };

      const removeEventListener = function (type, listener, options) {
        if (type === "message" && listenerMap.has(listener)) {
          return ws.removeEventListener(type, listenerMap.get(listener), options);
        }
        return ws.removeEventListener(type, listener, options);
      };

      return new Proxy(ws, {
        get(target, prop) {
          if (prop === "addEventListener") return addEventListener;
          if (prop === "removeEventListener") return removeEventListener;
          if (prop === "constructor") return HookedWebSocket;
          const value = Reflect.get(target, prop, target);
          if (typeof value === "function") {
            let bound = methodCache.get(value);
            if (!bound) {
              bound = value.bind(target);
              methodCache.set(value, bound);
            }
            return bound;
          }
          return value;
        },
        set(target, prop, value) {
          if (prop === "onmessage" && typeof value === "function") {
            const wrapped = function (event) {
              decode(event && event.data);
              return value.apply(this, arguments);
            };
            return Reflect.set(target, prop, wrapped, target);
          }
          return Reflect.set(target, prop, value, target);
        }
      });
    }

    const HookedWebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        const ws = Reflect.construct(target, args, target);
        wsActiveCount++;
        postToWatcher("BETANO_WS_CONNECTED", { url: String(args[0]), protocols: args[1] });
        try {
          ws.addEventListener("close", () => {
            wsActiveCount = Math.max(0, wsActiveCount - 1);
          });
        } catch (_) {}
        return wrapSocket(ws);
      },
      get(target, prop) {
        if (prop === "toString") return nativeToString;
        return Reflect.get(target, prop, target);
      }
    });

    window.WebSocket = HookedWebSocket;
  }

  // ---------- Stealth EventSource (SSE) Interceptor ----------
  function installEventSourceInterceptor() {
    const NativeEventSource = window.EventSource;
    if (!NativeEventSource) return;

    const nativeToString = Function.prototype.toString.bind(NativeEventSource);

    function wrapEventSource(es) {
      const listenerMap = new Map();
      const decode = (data) => {
        try { decodeBetanoPacket(data); } catch (_) {}
      };

      const addEventListener = function (type, listener, options) {
        if (typeof listener === "function") {
          let wrapped = listenerMap.get(listener);
          if (!wrapped) {
            wrapped = function (event) {
              decode(event && event.data);
              return listener.apply(this, arguments);
            };
            listenerMap.set(listener, wrapped);
          }
          return es.addEventListener(type, wrapped, options);
        }
        return es.addEventListener(type, listener, options);
      };

      return new Proxy(es, {
        get(target, prop) {
          if (prop === "addEventListener") return addEventListener;
          if (prop === "constructor") return HookedEventSource;
          const value = Reflect.get(target, prop, target);
          if (typeof value === "function") return value.bind(target);
          return value;
        },
        set(target, prop, value) {
          if (prop === "onmessage" && typeof value === "function") {
            const wrapped = function (event) {
              decode(event && event.data);
              return value.apply(this, arguments);
            };
            return Reflect.set(target, prop, wrapped, target);
          }
          return Reflect.set(target, prop, value, target);
        }
      });
    }

    const HookedEventSource = new Proxy(NativeEventSource, {
      construct(target, args) {
        const es = Reflect.construct(target, args, target);
        sseActiveCount++;
        postToWatcher("BETANO_SSE_CONNECTED", { url: String(args[0]) });
        try {
          es.addEventListener("error", () => {
            if (es.readyState === 2) sseActiveCount = Math.max(0, sseActiveCount - 1);
          });
        } catch (_) {}
        return wrapEventSource(es);
      },
      get(target, prop) {
        if (prop === "toString") return nativeToString;
        return Reflect.get(target, prop, target);
      }
    });

    window.EventSource = HookedEventSource;
  }

  // ---------- Stealth XHR Interceptor (polling / snapshot fallback feeds) ----------
  function installXhrInterceptor() {
    const NativeXHR = window.XMLHttpRequest;
    if (!NativeXHR || !NativeXHR.prototype) return;
    const proto = NativeXHR.prototype;
    const nativeOpen = proto.open;
    const nativeSend = proto.send;
    if (typeof nativeOpen !== "function" || typeof nativeSend !== "function") return;
    const openToString = Function.prototype.toString.bind(nativeOpen);
    const sendToString = Function.prototype.toString.bind(nativeSend);

    function patchedOpen(method, url) {
      try {
        this.__betanoFeedUrl = String((url && url.url) || url || "");
      } catch (_) {}
      return nativeOpen.apply(this, arguments);
    }
    function patchedSend() {
      try {
        const self = this;
        const onDone = function () {
          try {
            if (!shouldDecodeUrl(self.__betanoFeedUrl)) return;
            const st = self.status;
            if (st && (st < 200 || st >= 300)) return;
            const txt = self.responseText;
            if (typeof txt === "string" && txt) decodeBetanoPacket(txt);
          } catch (_) {}
        };
        if (typeof self.addEventListener === "function") {
          self.addEventListener("load", onDone);
        } else {
          const prev = self.onreadystatechange;
          self.onreadystatechange = function () {
            try { if (self.readyState === 4) onDone(); } catch (_) {}
            if (typeof prev === "function") return prev.apply(this, arguments);
          };
        }
      } catch (_) {}
      return nativeSend.apply(this, arguments);
    }
    try {
      patchedOpen.toString = openToString;
      patchedSend.toString = sendToString;
      proto.open = patchedOpen;
      proto.send = patchedSend;
    } catch (_) {}
  }

  // ---------- Stealth Fetch & XHR Interceptor (API Snapshot / Fallback) ----------
  function installFetchAndXhrInterceptors() {
    installXhrInterceptor();
    const NativeFetch = window.fetch;
    if (NativeFetch) {
      const nativeFetchToString = Function.prototype.toString.bind(NativeFetch);
      const HookedFetch = new Proxy(NativeFetch, {
        apply(target, thisArg, args) {
          const resPromise = Reflect.apply(target, thisArg, args);
          try {
            const url = String((args[0] && (args[0].url || args[0])) || "");
            if (shouldDecodeUrl(url)) {
              resPromise.then((res) => {
                try {
                  const clone = res.clone();
                  clone.text().then((txt) => decodeBetanoPacket(txt)).catch(() => {});
                } catch (_) {}
              }).catch(() => {});
            }
          } catch (_) {}
          return resPromise;
        },
        get(target, prop) {
          if (prop === "toString") return nativeFetchToString;
          return Reflect.get(target, prop, target);
        }
      });
      window.fetch = HookedFetch;
    }
  }

  // Export pure helpers when loaded as a Node module (test suite only).
  // In the page MAIN world `module` is undefined: no-op.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      parseTimerToSec,
      parseScore,
      normalizeMatchName,
      splitName,
      extractEventIdFromPath,
      shouldDecodeUrl,
      decodeBetanoPacket,
      classifyBetanoPitchAction
    };
  }

  // ---------- Initialize Hooks ----------
  installWebSocketInterceptor();
  installEventSourceInterceptor();
  installFetchAndXhrInterceptors();

  // Signal watcher that hook is active in MAIN world
  postToWatcher("BETANO_HOOK_READY", {
    version: "1.0.0",
    wsActive: wsActiveCount,
    sseActive: sseActiveCount
  });

  // Heartbeat sync every 2 seconds
  setInterval(() => {
    if (FIXTURES.size > 0) {
      postToWatcher("BETANO_FIXTURES_SNAPSHOT", {
        count: FIXTURES.size,
        fixtures: Array.from(FIXTURES.values())
      });
    }
  }, 2000);
})();
