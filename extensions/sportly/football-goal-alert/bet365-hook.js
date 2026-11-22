/**
 * Zero-Latency bet365 WebSocket Delta Hook (stealth build)
 * Runs in the page's MAIN execution world at document_start.
 * Decodes zap-protocol-v1 WebSocket frames into score/clock deltas at T + 0ms.
 *
 * Stealth contract: window.WebSocket must be indistinguishable from native and
 * must not change native semantics, so the host page behaves exactly as if the
 * extension were not present. Interception uses a Proxy over the native
 * constructor plus a Proxy over each socket; no prototype method is replaced,
 * no own-property is added to a socket, and no page-visible helper global is
 * exposed, so toString / instanceof / constructor / readyState-constant and
 * own-key checks all see the untouched native API.
 */
(() => {
  "use strict";

  // Temporary diagnostic toggle: disable network stream (WebSocket interception) on bet365
  const ENABLE_NETWORK_STREAM = false;
  if (!ENABLE_NETWORK_STREAM && typeof module === "undefined") {
    return;
  }

  if (typeof window !== "undefined" && window.__BET365_ZAP_HOOK_INSTALLED__) return;
  try {
    if (typeof window !== "undefined") {
      Object.defineProperty(window, "__BET365_ZAP_HOOK_INSTALLED__", {
        value: true,
        enumerable: false,
        configurable: true,
        writable: true
      });
    }
  } catch (_) {}

  const FIXTURES = new Map(); // id/key -> fixture state
  let wsActiveCount = 0;

  function postToWatcher(type, payload) {
    try {
      window.postMessage(
        {
          source: "bet365-zap-hook",
          type,
          payload: {
            ...payload,
            t0: performance.now(),
            epoch: Date.now()
          }
        },
        "*"
      );
    } catch (_) {}
  }

  function parseTimerToSec(timerStr) {
    if (!timerStr) return null;
    const m = String(timerStr).match(/(\d{1,3}):(\d{2})/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
  }

  function parseScore(scoreStr) {
    if (!scoreStr) return null;
    const m = String(scoreStr).match(/^(\d{1,3})\s*[-:–]\s*(\d{1,3})/);
    if (!m) return null;
    return { h: parseInt(m[1], 10), a: parseInt(m[2], 10) };
  }

  function normalizeMatchName(home, away) {
    return home && away ? `${home} vs ${away}` : "";
  }

  function updateFixture(id, updates) {
    if (!id) return;
    const key = String(id);
    let f = FIXTURES.get(key);
    if (!f) {
      f = {
        id: key,
        home: "",
        away: "",
        name: "",
        score: "0-0",
        h: 0,
        a: 0,
        timer: "",
        sec: null,
        sport: "",
        lastSeen: Date.now()
      };
      FIXTURES.set(key, f);
    }

    let scoreChanged = false;
    let clockChanged = false;
    let prevH = f.h;
    let prevA = f.a;

    if (updates.home && updates.home !== f.home) f.home = updates.home;
    if (updates.away && updates.away !== f.away) f.away = updates.away;
    if (updates.name && updates.name !== f.name) {
      f.name = updates.name;
      if (!f.home || !f.away) {
        const parts = updates.name.split(/\s*(?:vs|v|-|–|\/)\s*/i);
        if (parts.length >= 2) {
          f.home = f.home || parts[0].trim();
          f.away = f.away || parts[1].trim();
        }
      }
    }
    if (!f.name && f.home && f.away) {
      f.name = normalizeMatchName(f.home, f.away);
    }

    if (updates.score) {
      const parsed = parseScore(updates.score);
      if (parsed) {
        if (parsed.h !== f.h || parsed.a !== f.a) {
          scoreChanged = true;
          f.h = parsed.h;
          f.a = parsed.a;
          f.score = `${parsed.h}-${parsed.a}`;
        }
      }
    } else if (updates.h != null && updates.a != null) {
      const nh = parseInt(updates.h, 10);
      const na = parseInt(updates.a, 10);
      if (Number.isFinite(nh) && Number.isFinite(na) && (nh !== f.h || na !== f.a)) {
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

    // Zero-latency dispatch upon packet arrival (T + 0 ms)
    if (scoreChanged && (f.h > prevH || f.a > prevA)) {
      const side = f.h > prevH ? "home" : "away";
      const sideNum = f.h > prevH ? 1 : 2;
      postToWatcher("BET365_WS_GOAL", {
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
      postToWatcher("BET365_WS_PITCH_ACTION", {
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
      postToWatcher("BET365_WS_CLOCK", {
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

  // ---------- Pitch Simulation / Match Action Parser ----------
  function classifyPitchAction(fields, recordType, fixture) {
    if (!fields && !recordType) return null;
    const rawAction = String(
      (fields && (fields.MA || fields.ma || fields.TX || fields.tx || fields.EV || fields.ev)) || ""
    ).trim();
    if (!rawAction) return null;

    let action = null;
    let priority = 0;

    if (/\b(?:goal|scored)\b/i.test(rawAction)) {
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

    if (!action) return null;

    // Determine side (1 = Home / Team 1, 2 = Away / Team 2) without guessing
    const rawSide = String(
      (fields && (fields.SI || fields.si || fields.TI || fields.ti || fields.TU || fields.tu || fields.SIDE || fields.side || fields.PI || fields.pi)) || ""
    ).trim().toLowerCase();
    let side = 1;

    if (rawSide === "2" || rawSide === "away" || rawSide === "a" || rawSide === "t2" || rawSide === "team2" || rawSide === "team 2") {
      side = 2;
    } else if (rawSide === "1" || rawSide === "home" || rawSide === "h" || rawSide === "t1" || rawSide === "team1" || rawSide === "team 1") {
      side = 1;
    } else if (rawSide === "0") {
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

  // ---------- zap-protocol-v1 Frame Sniffer & Decoder ----------
  function decodeZapPacket(raw) {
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

    // Bet365 zap protocol frames split on ASCII control characters (\x14, \x01, \x02, \x08, \n, |)
    const records = text.split(/[\x14\x01\x02\x08\n]/);
    for (let r = 0; r < records.length; r++) {
      const rec = records[r].trim();
      if (!rec) continue;

      // Extract key-value pairs (e.g. IT=12:34;SS=1-0;NA=Team A v Team B;ID=12345;MA=Goal)
      const fields = {};
      const tokens = rec.split(/[;|]/);
      let recordType = "";

      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        const eq = tok.indexOf("=");
        if (eq !== -1) {
          const k = tok.substring(0, eq).trim();
          const v = tok.substring(eq + 1).trim();
          fields[k] = v;
        } else if (i === 0 && (tok.startsWith("F") || tok.startsWith("D") || tok.startsWith("CL") || tok.startsWith("EV") || tok.startsWith("SC") || tok.startsWith("MA"))) {
          recordType = tok;
        }
      }

      const id = fields.ID || fields.FI || fields.id || fields.fi;
      const ss = fields.SS || fields.ss || fields.SC || fields.sc;
      const it = fields.IT || fields.it || fields.TM || fields.tm;
      const na = fields.NA || fields.na || fields.FD || fields.fd;
      const n1 = fields.N1 || fields.n1 || fields.T1 || fields.t1;
      const n2 = fields.N2 || fields.n2 || fields.T2 || fields.t2;
      const ma = fields.MA || fields.ma;

      let fixtureObj = null;
      if (id || na || ss || it) {
        const fixtureId = id || (na ? `NAME_${na}` : (n1 && n2 ? `NAME_${n1}_${n2}` : null));
        if (fixtureId) {
          fixtureObj = updateFixture(fixtureId, {
            home: n1,
            away: n2,
            name: na,
            score: ss,
            timer: it,
            sport: fields.CT || fields.CL
          });
        }
      }

      // Check Pitch Action classification (Goal, Dangerous, Corner, Attack, Throw-in, Center)
      const pitchAction = classifyPitchAction(fields, recordType, fixtureObj);
      if (pitchAction) {
        postToWatcher("BET365_WS_PITCH_ACTION", {
          id: id || (fixtureObj ? fixtureObj.id : ""),
          action: pitchAction.action,
          side: pitchAction.side,
          phrase: pitchAction.phrase,
          priority: pitchAction.priority,
          rawText: pitchAction.rawText,
          match: (fixtureObj && fixtureObj.name) || na || normalizeMatchName(n1, n2),
          home: (fixtureObj && fixtureObj.home) || n1 || "",
          away: (fixtureObj && fixtureObj.away) || n2 || ""
        });
      }

      // Check Match Action delta alert (e.g. MA=Goal or MA=1)
      if (ma && /goal/i.test(ma)) {
        postToWatcher("BET365_WS_ACTION_GOAL", {
          id: id || "",
          action: ma,
          match: na || normalizeMatchName(n1, n2),
          home: n1 || "",
          away: n2 || ""
        });
      }
    }
  }

  // ---------- Stealth WebSocket Interception (MAIN World) ----------
  function installWebSocketInterceptor() {
    const NativeWebSocket = window.WebSocket;
    if (!NativeWebSocket) return;

    // Native `Function.prototype.toString` bound to the real constructor so
    // `WebSocket.toString()` still reports "function WebSocket() { [native code] }".
    const nativeToString = Function.prototype.toString.bind(NativeWebSocket);

    // Wrap a single native socket in a transparent Proxy. Only message delivery
    // is intercepted; every other member resolves to the live native value and
    // function values are bound to the real socket (and cached, so identity
    // comparisons such as `ws.send === ws.send` stay stable).
    function wrapSocket(ws) {
      const methodCache = new Map();
      const listenerMap = new Map();

      const decode = (data) => {
        try {
          decodeZapPacket(data);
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

    // Proxy over the native constructor: statics (CONNECTING/OPEN/CLOSING/
    // CLOSED), name, length and prototype are served straight from native; only
    // construction is intercepted.
    const HookedWebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        const ws = Reflect.construct(target, args, target);
        wsActiveCount++;
        postToWatcher("BET365_WS_CONNECTED", { url: String(args[0]), protocols: args[1] });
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

  // Export pure helpers when loaded as a Node module (test suite only).
  // In the page MAIN world `module` is undefined: no-op.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      parseTimerToSec,
      parseScore,
      normalizeMatchName,
      classifyPitchAction,
      decodeZapPacket
    };
  }

  // ---------- Initialize Hook ----------
  installWebSocketInterceptor();

  // Signal watcher that hook is active in MAIN world
  postToWatcher("BET365_HOOK_READY", {
    version: "1.1.0",
    wsActive: wsActiveCount
  });

  // Heartbeat sync every 2 seconds
  setInterval(() => {
    if (FIXTURES.size > 0) {
      postToWatcher("BET365_FIXTURES_SNAPSHOT", {
        count: FIXTURES.size,
        fixtures: Array.from(FIXTURES.values())
      });
    }
  }, 2000);
})();
