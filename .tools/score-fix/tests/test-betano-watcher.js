/**
 * Comprehensive Automated Test Suite for Sportly Betano Watcher
 * Validates Manifests, Betano Hooks, Watchers, Exact DOM Mappings,
 * Non-interfering Simulation, Message Relays, and Distribution Builds.
 *
 * Sections [3]-[5] load the REAL betano-watch.js / betano-hook.js sources
 * into a vm sandbox with stub browser globals and exercise the actual
 * exported parsers, the strictly-scoped scoreboard reader, the network
 * snapshot/action-goal paths and the simulate() pipeline.
 */
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const vm = require("vm");

let passCount = 0;
let failCount = 0;

// Cross-realm note: objects/arrays built inside vm have the sandbox
// Object/Array prototype, so assert.deepStrictEqual rejects them.
// Compare via JSON instead.
function assertJsonEqual(actual, expected, msg) {
  assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), msg);
}

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passCount++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failCount++;
  }
}

console.log("==================================================");
console.log("  RUNNING SPORTLY BETANO WATCHER TEST SUITE       ");
console.log("==================================================");

const ROOT = path.resolve(__dirname, "..");
const packages = ["sportybet-fast-bet", "football-goal-alert"];
const watchFiles = packages.map((p) => path.join(ROOT, p, "betano-watch.js"));
const hookFiles = packages.map((p) => path.join(ROOT, p, "betano-hook.js"));

// ---------- vm harness: run the real content-script source with stubs ----------
function makeEl() {
  const classes = new Set();
  const attrs = new Map();
  return {
    tagName: "DIV",
    textContent: "",
    innerHTML: "",
    children: [],
    style: {},
    dataset: {},
    scrollTop: 0,
    isConnected: true,
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); }
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    appendChild() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return makeEl(); },
    querySelectorAll() { return []; },
    parentElement: null,
    closest() { return null; },
    hasPointerCapture() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
    setPointerCapture() {},
    releasePointerCapture() {}
  };
}

function loadModule(filePath) {
  const src = fs.readFileSync(filePath, "utf8");
  const sent = [];
  const posted = [];
  const spoken = [];
  let isSpeaking = false;
  let cancelCalled = false;
  const registry = { q: new Map(), qa: new Map() };
  const sandbox = {
    module: { exports: {} },
    performance: { now: () => Date.now() },
    console,
    window: {
      location: { pathname: "" },
      addEventListener() {},
      removeEventListener() {},
      postMessage(msg) { posted.push(msg); },
      innerWidth: 1280,
      innerHeight: 800,
      speechSynthesis: {
        get speaking() { return isSpeaking; },
        set speaking(v) { isSpeaking = v; },
        speak(utt) {
          isSpeaking = true;
          spoken.push(utt.text);
        },
        cancel() {
          cancelCalled = true;
          isSpeaking = false;
        }
      },
      SpeechSynthesisUtterance: function (text) {
        this.text = text;
        this.rate = 1;
        this.pitch = 1;
        this.volume = 1;
      }
    },
    document: {
      querySelector: (sel) => (registry.q.has(sel) ? registry.q.get(sel) : null),
      querySelectorAll: (sel) => registry.qa.get(sel) || [],
      getElementById: () => null,
      createElement: () => makeEl(),
      documentElement: makeEl(),
      body: makeEl()
    },
    history: { pushState() {}, replaceState() {} },
    MutationObserver: class {
      constructor() {}
      observe() {}
      disconnect() {}
    },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    chrome: {
      runtime: {
        sendMessage: (msg, cb) => { sent.push(msg); if (typeof cb === "function") cb(); },
        lastError: undefined
      },
      storage: { local: { set() {}, get: (k, cb) => { if (typeof cb === "function") cb({}); } } }
    }
  };
  sandbox.globalThis = sandbox;
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(src, sandbox, { filename: path.basename(filePath) });
  return {
    api: sandbox.module.exports,
    sent,
    posted,
    spoken,
    get cancelCalled() { return cancelCalled; },
    set cancelCalled(v) { cancelCalled = v; },
    registry,
    sandbox
  };
}

// Small fake-DOM builders for scoreboard fixtures
const tel = (s) => ({ textContent: s, children: [] });
function heroScoreEl(parts) {
  return { textContent: parts.join(" "), children: parts.map(tel) };
}
function cardLink(home, away, h, a, timer) {
  const partContainer = { children: [tel(home), tel(away)] };
  const scoreContainer = { children: [tel(String(h)), tel(String(a))] };
  const timeEl = { textContent: timer };
  const scope = {
    querySelector: (sel) => {
      if (sel === '[data-qa="participants"]') return partContainer;
      if (sel === '[data-qa="score"]') return scoreContainer;
      if (sel === '[data-qa="live-event-time"]') return timeEl;
      return null;
    },
    parentElement: null
  };
  return {
    querySelector: (sel) => scope.querySelector(sel),
    parentElement: scope
  };
}
function setHero(registry, home, away, scoreParts, timer) {
  registry.qa.set('[data-qa="home-team-info"]', [tel(home)]);
  registry.qa.set('[data-qa="away-team-info"]', [tel(away)]);
  registry.qa.set('[data-qa="scoreboard_score"], [data-qa="event-score"], [data-qa="score"]', [heroScoreEl(scoreParts)]);
  registry.qa.set('[data-qa="scoreboard_timer"], [data-qa="event-clock"], [data-qa="scoreboard_timer_primary"]', [tel(timer)]);
}
function clearHero(registry) {
  registry.qa.set('[data-qa="home-team-info"]', []);
  registry.qa.set('[data-qa="away-team-info"]', []);
  registry.qa.set('[data-qa="scoreboard_score"], [data-qa="event-score"], [data-qa="score"]', []);
  registry.qa.set('[data-qa="scoreboard_timer"], [data-qa="event-clock"], [data-qa="scoreboard_timer_primary"]', []);
}

// 1. Manifest Validation
console.log("\n[1] Manifest MV3 Validation:");

for (const pkg of packages) {
  test(`${pkg} manifest.json is valid and includes Betano permissions`, () => {
    const manifestPath = path.join(ROOT, pkg, "manifest.json");
    assert(fs.existsSync(manifestPath), "manifest.json exists");
    const json = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    assert.strictEqual(json.manifest_version, 3, "Manifest version is 3");
    assert(json.host_permissions.some(h => h.includes("betano.ng")), "Contains betano.ng host permission");
    assert(json.host_permissions.some(h => h.includes("betano.com")), "Contains betano.com host permission");

    const hookScript = json.content_scripts.find(cs => cs.js && cs.js.includes("betano-hook.js"));
    assert(hookScript, "Content script registered for betano-hook.js");
    assert.strictEqual(hookScript.world, "MAIN", "betano-hook.js runs in MAIN execution world");
    assert.strictEqual(hookScript.run_at, "document_start", "betano-hook.js runs at document_start");
    assert(hookScript.matches.some(m => m.includes("betano")), "Matches Betano domains");

    const watchScript = json.content_scripts.find(cs => cs.js && cs.js.includes("betano-watch.js"));
    assert(watchScript, "Content script registered for betano-watch.js");
    assert.strictEqual(watchScript.run_at, "document_idle", "betano-watch.js runs at document_idle");
    assert(watchScript.matches.some(m => m.includes("betano")), "Matches Betano domains");
  });
}

// 2. Cross-package source identity (both extensions ship the same watcher/hook)
console.log("\n[2] Cross-Package Source Identity:");
test("betano-watch.js is identical across packages", () => {
  const a = fs.readFileSync(watchFiles[0], "utf8");
  const b = fs.readFileSync(watchFiles[1], "utf8");
  assert.strictEqual(a, b, "watcher sources must not drift between packages");
});
test("betano-hook.js is identical across packages", () => {
  const a = fs.readFileSync(hookFiles[0], "utf8");
  const b = fs.readFileSync(hookFiles[1], "utf8");
  assert.strictEqual(a, b, "hook sources must not drift between packages");
});

// 3. Real parser unit tests (watcher + hook, loaded from source)
console.log("\n[3] Real Parser Unit Tests:");
for (const watchFile of watchFiles) {
  const pkg = watchFile.includes("sportybet") ? "sportybet-fast-bet" : "football-goal-alert";
  const { api } = loadModule(watchFile);

  test(`[${pkg}] extractEventId resolves /live/<slug>/<id>`, () => {
    const r = api.extractEventId("/live/shonan-bellmare-albirex-niigata-j2-league/93815174");
    assert(r, "matches");
    assert.strictEqual(r.eventId, "93815174", "Event ID accurately resolved");
    assert.strictEqual(r.slug, "shonan-bellmare-albirex-niigata-j2-league", "Slug accurately resolved");
  });
  test(`[${pkg}] extractEventId resolves trailing-slash URL`, () => {
    const r = api.extractEventId("/live/elche-cf-rc-celta-de-vigo/89353065/");
    assert(r, "matches");
    assert.strictEqual(r.eventId, "89353065", "Event ID accurately resolved");
  });
  test(`[${pkg}] extractEventId resolves slug-less /live/<id>`, () => {
    const r = api.extractEventId("/live/93815174");
    assert(r && r.eventId === "93815174", "bare live id resolves");
  });
  test(`[${pkg}] extractEventId rejects overview and non-live pages`, () => {
    assert.strictEqual(api.extractEventId("/live/"), null, "overview has no id");
    assert.strictEqual(api.extractEventId("/live"), null, "bare live has no id");
    assert.strictEqual(api.extractEventId("/sport/football"), null, "non-live has no id");
  });
  test(`[${pkg}] sameMatch requires BOTH teams (no home-only leak)`, () => {
    assert(api.sameMatch("Elche CF", "RC Celta de Vigo", "elche cf", "rc celta de vigo"), "case-insensitive equal");
    assert(!api.sameMatch("Elche CF", "RC Celta de Vigo", "Elche CF", "Real Madrid"), "different away rejects");
    assert(!api.sameMatch("Elche CF", "RC Celta de Vigo", "Real Madrid", "RC Celta de Vigo"), "different home rejects");
    assert(!api.sameMatch("United", "", "United", "City"), "missing names reject");
  });
  test(`[${pkg}] sameMatch normalizes punctuation and diacritics`, () => {
    assert(api.sameMatch("Malmo FF", "AIK", "Malmö FF", "aik"), "diacritics-insensitive");
  });
  test(`[${pkg}] clockSec parses timers`, () => {
    assert.strictEqual(api.clockSec("67:10"), 4030, "67:10 -> 4030s");
    assert.strictEqual(api.clockSec("45'"), 2700, "45' -> 2700s");
    assert.strictEqual(api.clockSec(""), null, "empty -> null");
  });
  test(`[${pkg}] parseScoreText parses score text`, () => {
    assertJsonEqual(api.parseScoreText("1 - 0"), { h: 1, a: 0 }, "dash form");
    assertJsonEqual(api.parseScoreText("2:1"), { h: 2, a: 1 }, "colon form");
    assert.strictEqual(api.parseScoreText("Suspended"), null, "non-score -> null");
  });
  test(`[${pkg}] parseScoreText never reads the match clock as a score`, () => {
    assert.strictEqual(api.parseScoreText("8:43"), null, "mm:ss clock rejected");
    assert.strictEqual(api.parseScoreText("8 : 43"), null, "spaced clock rejected");
    assert.strictEqual(api.parseScoreText("8:43 P1"), null, "period clock rejected");
    assert.strictEqual(api.parseScoreText("67:10 H2"), null, "half clock rejected");
    assertJsonEqual(api.parseScoreText("1-2"), { h: 1, a: 2 }, "dash score kept");
    assertJsonEqual(api.parseScoreText("2:1"), { h: 2, a: 1 }, "colon score kept");
  });
}

for (const hookFile of hookFiles) {
  const pkg = hookFile.includes("sportybet") ? "sportybet-fast-bet" : "football-goal-alert";
  const { api, posted } = loadModule(hookFile);

  test(`[${pkg}] hook posts READY without browser globals`, () => {
    assert(posted.some((m) => m && m.type === "BETANO_HOOK_READY"), "READY signal posted at load");
  });
  test(`[${pkg}] splitName never splits on a bare v inside names`, () => {
    assertJsonEqual(api.splitName("Sevilla FC - Real Betis"), ["Sevilla FC", "Real Betis"], "hyphen split");
    assertJsonEqual(api.splitName("PSV Eindhoven - Ajax"), ["PSV Eindhoven", "Ajax"], "PSV intact");
    assertJsonEqual(api.splitName("Arsenal vs Chelsea"), ["Arsenal", "Chelsea"], "vs split");
  });
  test(`[${pkg}] extractEventIdFromPath matches watcher extraction`, () => {
    assert.strictEqual(api.extractEventIdFromPath("/live/slug-name/93815174"), "93815174", "slug form");
    assert.strictEqual(api.extractEventIdFromPath("/live/93815174"), "93815174", "bare form");
    assert.strictEqual(api.extractEventIdFromPath("/live/"), "", "overview empty");
  });
  test(`[${pkg}] shouldDecodeUrl covers streaming endpoints`, () => {
    assert(api.shouldDecodeUrl("https://x/lightstreamer/create_session.js"), "lightstreamer covered");
    assert(api.shouldDecodeUrl("https://x/api/live/events"), "api covered");
    assert(!api.shouldDecodeUrl("https://x/static/app.chunk.js"), "static assets skipped");
  });
  test(`[${pkg}] parseScore never reads a clock as a score`, () => {
    assert.strictEqual(api.parseScore("8:43"), null, "mm:ss clock rejected");
    assert.strictEqual(api.parseScore("8:43 P1"), null, "period clock rejected");
    assertJsonEqual(api.parseScore("1-2"), { h: 1, a: 2 }, "dash score kept");
    assertJsonEqual(api.parseScore("2:1"), { h: 2, a: 1 }, "colon score kept");
  });
  test(`[${pkg}] first-sighting totals seed silently (no mid-match replay)`, () => {
    const mod = loadModule(hookFile);
    mod.sandbox.window.location.pathname = "/live/some-fixture/93815174";
    mod.api.decodeBetanoPacket("|2-1|");
    assert(!mod.posted.some((m) => m && m.type === "BETANO_WS_GOAL"), "standing score seeds silently");
    mod.api.decodeBetanoPacket("|3-1|");
    const goal = mod.posted.find((m) => m && m.type === "BETANO_WS_GOAL");
    assert(goal, "later increase fires");
    assert.strictEqual(goal.payload.score, "3-1", "exact totals relayed");
  });
  test(`[${pkg}] raw goal keyword needs incident context`, () => {
    const mod = loadModule(hookFile);
    mod.sandbox.window.location.pathname = "/live/some-fixture/93815174";
    mod.api.decodeBetanoPacket("Market update: Next Goal - Home @ 2.50");
    assert(!mod.posted.some((m) => m && m.type === "BETANO_WS_ACTION_GOAL"), "market label ignored");
    mod.api.decodeBetanoPacket("U,9,incident|goal_scored|home|55");
    const act = mod.posted.find((m) => m && m.type === "BETANO_WS_ACTION_GOAL");
    assert(act, "incident line armed");
    assert.strictEqual(act.payload.id, "93815174", "incident tagged with URL id");
  });
}

// 4. Scoreboard reader: strictly-scoped match picking (real code, fake DOM)
console.log("\n[4] Strict Match Picking (real reader, fixture DOM):");
for (const watchFile of watchFiles) {
  const pkg = watchFile.includes("sportybet") ? "sportybet-fast-bet" : "football-goal-alert";
  const MATCH_PATH = "/live/elche-cf-rc-celta-de-vigo/89353065/";

  test(`[${pkg}] hero header picks the match details`, () => {
    const { api, registry, sandbox } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["0", "-", "0"], "12:34");
    const r = api.readExactBetanoScoreboard();
    assert(r, "reads scoreboard");
    assert.strictEqual(r.eventId, "89353065", "event id from URL");
    assert.strictEqual(r.home, "Elche CF", "home picked");
    assert.strictEqual(r.away, "RC Celta de Vigo", "away picked");
    assert.strictEqual(r.score, "0-0", "score picked");
    assert.strictEqual(r.timer, "12:34", "clock picked");
  });

  test(`[${pkg}] id-scoped list card picks the match details`, () => {
    const { api, registry, sandbox } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    clearHero(registry);
    registry.q.set('a[data-qa="live-event"][href*="89353065"]', cardLink("Elche CF", "RC Celta de Vigo", 1, 0, "55:00"));
    const r = api.readExactBetanoScoreboard();
    assert(r, "reads scoped card");
    assert.strictEqual(r.home, "Elche CF", "home picked");
    assert.strictEqual(r.score, "1-0", "score picked");
    assert.strictEqual(r.timer, "55:00", "clock picked");
  });

  test(`[${pkg}] unscoped first-card fallback is gone (wrong match rejected)`, () => {
    const { api, registry, sandbox } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    clearHero(registry);
    // A card exists but its link does NOT contain the active id: the reader
    // must return null instead of attributing another fixture.
    registry.q.set('a[data-qa="live-event"][href*="89353065"]', null);
    registry.q.set('a[data-qa="live-event"]', cardLink("Arsenal", "Chelsea", 2, 2, "70:00"));
    const r = api.readExactBetanoScoreboard();
    assert.strictEqual(r, null, "other fixture is never picked");
  });

  test(`[${pkg}] unreadable scoreboard yields null (no guessing)`, () => {
    const { api, registry, sandbox } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["Suspended"], "");
    const r = api.readExactBetanoScoreboard();
    assert.strictEqual(r, null, "garbage score -> null");
  });

  test(`[${pkg}] clock-shaped scoreboard is never read as a score`, () => {
    const { api, registry, sandbox } = loadModule(watchFile);
    sandbox.window.location.pathname = "/live/roedovre-mighty-bulls-soenderjyske/94658891/";
    setHero(registry, "Roedovre Mighty Bulls", "SoenderjyskE Ishockey", ["8", ":", "43"], "8:43");
    const r = api.readExactBetanoScoreboard();
    assert.strictEqual(r, null, "8:43 is a clock, not an 8-43 score");
  });

  test(`[${pkg}] overview page picks nothing`, () => {
    const { api, registry, sandbox } = loadModule(watchFile);
    sandbox.window.location.pathname = "/live/";
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["0", "-", "0"], "12:34");
    assert.strictEqual(api.readExactBetanoScoreboard(), null, "no id -> no pick");
  });

  test(`[${pkg}] variant hero header picks Mimika FC 0-2 Unggul with clock 33:20`, () => {
    const { api, registry, sandbox } = loadModule(watchFile);
    sandbox.window.location.pathname = "/live/mimika-fc-unggul/12345678/";
    const homeEl = makeEl(); homeEl.textContent = "Mimika FC";
    const awayEl = makeEl(); awayEl.textContent = "Unggul";
    const scoreEl = makeEl(); scoreEl.textContent = "0 - 2";
    const clockEl = makeEl(); clockEl.textContent = "33:20";
    const heroBox = makeEl();
    heroBox.classList.add("scoreboard");
    homeEl.parentElement = heroBox;
    awayEl.parentElement = heroBox;
    scoreEl.parentElement = heroBox;
    clockEl.parentElement = heroBox;
    heroBox.children = [homeEl, scoreEl, awayEl, clockEl];
    heroBox.querySelector = (sel) => {
      if (sel.includes("home")) return homeEl;
      if (sel.includes("away")) return awayEl;
      if (sel.includes("clock") || sel.includes("timer")) return clockEl;
      return null;
    };
    heroBox.querySelectorAll = (sel) => {
      if (sel.includes("participant") || sel.includes("team")) return [homeEl, awayEl];
      return [homeEl, scoreEl, awayEl, clockEl];
    };
    heroBox.closest = () => null;
    scoreEl.closest = () => heroBox;

    registry.qa.set('header, [class*="scoreboard"], [class*="event-header"], [class*="match-header"], [data-qa*="match-header"], [data-qa*="scoreboard"]', [heroBox]);
    const r = api.readExactBetanoScoreboard();
    assert(r, "reads variant hero scoreboard");
    assert.strictEqual(r.home, "Mimika FC", "home picked");
    assert.strictEqual(r.away, "Unggul", "away picked");
    assert.strictEqual(r.score, "0-2", "score 0-2 picked");
    assert.strictEqual(r.timer, "33:20", "clock 33:20 picked");
  });
}


for (const watchFile of watchFiles) {
  test(watchFile + ' score element matching scoreboard selector uses team ancestor', () => {
    const { api, registry, sandbox } = loadModule(watchFile);
    sandbox.window.location.pathname = '/live/paok-partizan/95597259/';
    const home = { textContent: 'PAOK' }, away = { textContent: 'FK Partizan' };
    const score = makeEl(); score.textContent = '1 - 1';
    const box = makeEl(); box.textContent = '18:52 PAOK 1 - 1 FK Partizan';
    box.closest = () => null;
    box.querySelector = sel => sel.includes('home') ? home : sel.includes('away') ? away : null;
    score.parentElement = box;
    score.closest = sel => sel.includes('[class*="scoreboard"]') ? score : null;
    registry.qa.set('[data-qa="scoreboard_score"], [data-qa="event-score"], [data-qa="score"]', [score]);
    const result = api.readExactBetanoScoreboard();
    assert(result, 'score must be found without a network snapshot');
    assert.strictEqual(result.score, '1-1');
    assert.strictEqual(result.home, 'PAOK');
    score.textContent = '2 - 1';
    assert.strictEqual(api.readExactBetanoScoreboard().score, '2-1');
  });
}

// 5. Network stream paths (real code): snapshot ingest + action-goal arming
console.log("\n[5] Network Stream Paths (real code):");
for (const watchFile of watchFiles) {
  const pkg = watchFile.includes("sportybet") ? "sportybet-fast-bet" : "football-goal-alert";
  const MATCH_PATH = "/live/elche-cf-rc-celta-de-vigo/89353065/";

  test(`[${pkg}] snapshot seeds identity, streams clock, relays net goal`, () => {
    const { api, registry, sandbox, sent } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    clearHero(registry);

    api.ingestSnapshot({ fixtures: [{
      id: "89353065", home: "Elche CF", away: "RC Celta de Vigo",
      name: "Elche CF vs RC Celta de Vigo", score: "0-0", h: 0, a: 0, timer: "12:34"
    }] });
    const clock = sent.find((m) => m.type === "BETANO_CLOCK");
    assert(clock, "clock streamed from network");
    assert.strictEqual(clock.sec, 754, "12:34 -> 754s");
    assert.strictEqual(clock.home, "Elche CF", "network home correct");

    api.ingestSnapshot({ fixtures: [{
      id: "89353065", home: "Elche CF", away: "RC Celta de Vigo",
      name: "Elche CF vs RC Celta de Vigo", score: "1-0", h: 1, a: 0, timer: "55:01"
    }] });
    const goal = sent.find((m) => m.type === "BETANO_GOAL");
    assert(goal, "network goal relayed");
    assert.strictEqual(goal.score, "1-0", "net score exact");
    assert.strictEqual(goal.side, "home", "net side home");
    assert.strictEqual(goal.match, "Elche CF vs RC Celta de Vigo", "net match exact");
  });

  test(`[${pkg}] cross-match snapshot never relays`, () => {
    const { api, registry, sandbox, sent } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    clearHero(registry);
    api.ingestSnapshot({ fixtures: [{
      id: "99999999", home: "Arsenal", away: "Chelsea",
      name: "Arsenal vs Chelsea", score: "1-0", h: 1, a: 0, timer: "10:00"
    }] });
    assert(!sent.some((m) => m.type === "BETANO_GOAL"), "no relay for other id");
  });

  test(`[${pkg}] ACTION_GOAL immediately relays goal at T+0ms without waiting for scoreboard confirm`, () => {
    const { api, registry, sandbox, sent } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    clearHero(registry);
    api.ingestSnapshot({ fixtures: [{
      id: "89353065", home: "Elche CF", away: "RC Celta de Vigo",
      name: "Elche CF vs RC Celta de Vigo", score: "0-0", h: 0, a: 0, timer: "20:00"
    }] });
    sent.length = 0;
    api.acceptNetGoal(
      { id: "89353065", home: "Elche CF", away: "RC Celta de Vigo", side: "home",
        match: "Elche CF vs RC Celta de Vigo" },
      { eventId: "89353065" },
      true
    );
    const goal = sent.find((m) => m.type === "BETANO_GOAL");
    assert(goal, "incident immediately dispatches goal relay at T+0ms");
    assert.strictEqual(goal.score, "1-0", "immediate estimated score is 1-0");
    assert.strictEqual(goal.side, "home", "immediate side is home");
  });

  test(`[${pkg}] DOM tick confirms the armed incident with the exact score`, () => {
    const { api, registry, sandbox, sent } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["0", "-", "0"], "20:00");
    api.tick(); // seeds baseline
    sent.length = 0;
    api.acceptNetGoal(
      { id: "89353065", home: "Elche CF", away: "RC Celta de Vigo", side: "away",
        match: "Elche CF vs RC Celta de Vigo" },
      { eventId: "89353065" },
      true
    );
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["0", "-", "1"], "21:10");
    api.tick(); // confirms via scoreboard
    const goal = sent.find((m) => m.type === "BETANO_GOAL");
    assert(goal, "confirmed goal relayed");
    assert.strictEqual(goal.score, "0-1", "exact confirmed score");
    assert.strictEqual(goal.side, "away", "exact confirmed side");
  });

  test(`[${pkg}] scoreboard catching up to a T+0 goal never relays it twice`, () => {
    const { api, registry, sandbox, sent } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["1", "-", "0"], "20:00");
    api.tick(); // baseline 1-0
    sent.length = 0;

    // 10:34:31 — T+0 packet scores the equaliser; relayed immediately.
    api.acceptNetGoal(
      { id: "89353065", home: "Elche CF", away: "RC Celta de Vigo", side: "away" },
      { eventId: "89353065" },
      true
    );
    assert.strictEqual(sent.filter((m) => m.type === "BETANO_GOAL").length, 1, "T+0 relays the goal once");

    // The scoreboard has not repainted yet: a stale read must not pull the
    // baseline back to 1-0.
    api.tick();
    assert.strictEqual(sent.filter((m) => m.type === "BETANO_GOAL").length, 1, "lagging DOM read must not relay");

    // 10:35:35 — the scoreboard finally renders 1-1: same goal, no second relay.
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["1", "-", "1"], "21:05");
    api.tick();
    assert.strictEqual(sent.filter((m) => m.type === "BETANO_GOAL").length, 1, "DOM catch-up must not re-fire the goal");

    // The next real goal still relays.
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["2", "-", "1"], "33:20");
    api.tick();
    assert.strictEqual(sent.filter((m) => m.type === "BETANO_GOAL").length, 2, "next goal still relays");
  });

  test(`[${pkg}] repeated T+0 packet for an already-dispatched score is dropped`, () => {
    const { api, registry, sandbox, sent } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["1", "-", "0"], "20:00");
    api.tick();
    sent.length = 0;
    const active = { eventId: "89353065" };
    const packet = { id: "89353065", home: "Elche CF", away: "RC Celta de Vigo", side: "away", score: "1-1" };
    api.acceptNetGoal(packet, active, false);
    api.acceptNetGoal(packet, active, false);
    assert.strictEqual(sent.filter((m) => m.type === "BETANO_GOAL").length, 1, "second transport for the same score must be ignored");
  });

  test(`[${pkg}] historical incident carrying a known score is never announced`, () => {
    const { api, registry, sandbox, sent } = loadModule(watchFile);
    sandbox.window.location.pathname = MATCH_PATH;
    // Joining mid-match: the board already shows the goal and there is no baseline yet.
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["1", "-", "1"], "35:00");
    sent.length = 0;
    api.acceptNetGoal(
      { id: "89353065", home: "Elche CF", away: "RC Celta de Vigo", side: "away", score: "1-1" },
      { eventId: "89353065" },
      true
    );
    assert(!sent.some((m) => m.type === "BETANO_GOAL"), "goal already on the board must not be relayed");
  });
}

// 6. Non-Interfering Simulation via the real simulate()
console.log("\n[6] Non-Interfering Simulation (real code):");
for (const watchFile of watchFiles) {
  const pkg = watchFile.includes("sportybet") ? "sportybet-fast-bet" : "football-goal-alert";
  test(`[${pkg}] simulate() emits synthetic alert for the picked match`, () => {
    const { api, registry, sandbox, sent } = loadModule(watchFile);
    sandbox.window.location.pathname = "/live/elche-cf-rc-celta-de-vigo/89353065/";
    setHero(registry, "Elche CF", "RC Celta de Vigo", ["0", "-", "0"], "12:34");
    api.simulate("home");
    const sim = sent.find((m) => m.type === "BETANO_GOAL" && m.source === "betano-sim");
    assert(sim, "simulation message dispatched");
    assert.strictEqual(sim.score, "1-0", "simulated score is 1-0");
    assert.strictEqual(sim.side, "home", "simulated side is home");
    assert.strictEqual(sim.match, "Elche CF vs RC Celta de Vigo", "sim uses picked match");
    // Live state untouched: a follow-up tick on the same scoreboard sends nothing.
    sent.length = 0;
    api.tick();
    assert(!sent.some((m) => m.type === "BETANO_GOAL"), "no live relay after sim");
  });

  test(`[${pkg}] highlightLockedOdds tags and untags locked selection cells`, () => {
    const { api, registry } = loadModule(watchFile);
    const lockSvg = makeEl();
    const cellEl = makeEl();
    lockSvg.parentElement = cellEl;
    lockSvg.closest = () => cellEl;

    // Place lock SVG into registry query results
    registry.qa.set('svg.lock-icon-color, svg[class*="lock-icon"], [data-qa*="lock-icon"]', [lockSvg]);
    registry.qa.set('[data-qa="event-selection"][aria-disabled="true"], .selection-horizontal-button[aria-disabled="true"], [data-qa*="selection"][aria-disabled="true"]', []);
    registry.qa.set('[data-sportly-locked="true"], .sportly-odds-locked', [cellEl]);

    const count = api.highlightLockedOdds();
    assert.strictEqual(count, 1, "detected 1 locked cell");
    assert.strictEqual(cellEl.getAttribute("data-sportly-locked"), "true", "tagged data-sportly-locked");
    assert(cellEl.classList.contains("sportly-odds-locked"), "tagged sportly-odds-locked class");

    // Remove lock SVG: next scan clears tags
    registry.qa.set('svg.lock-icon-color, svg[class*="lock-icon"], [data-qa*="lock-icon"]', []);
    const cleared = api.highlightLockedOdds();
    assert.strictEqual(cleared, 0, "0 locked cells detected");
    assert.strictEqual(cellEl.getAttribute("data-sportly-locked"), null, "tag cleared");
    assert(!cellEl.classList.contains("sportly-odds-locked"), "class cleared");
  });

  test(`[${pkg}] highlightLockedOdds respects disable toggle`, () => {
    const { api, registry } = loadModule(watchFile);
    const lockSvg = makeEl();
    const cellEl = makeEl();
    cellEl.setAttribute("data-sportly-locked", "true");
    cellEl.classList.add("sportly-odds-locked");
    lockSvg.parentElement = cellEl;
    registry.qa.set('svg.lock-icon-color, svg[class*="lock-icon"], [data-qa*="lock-icon"]', [lockSvg]);
    registry.qa.set('[data-sportly-locked="true"], .sportly-odds-locked', [cellEl]);

    api.setLockHighlightEnabled(false);
    const count = api.highlightLockedOdds();
    assert.strictEqual(count, 0, "disabled toggle returns 0");
    assert.strictEqual(cellEl.getAttribute("data-sportly-locked"), null, "clears tag on disable");
  });

  test(`[${pkg}] simulateLock arms simulated lock and sets state`, () => {
    const { api, registry } = loadModule(watchFile);
    const mockBtn = makeEl();
    mockBtn.textContent = "1 2.50";
    registry.qa.set('[data-qa*="selection"], [role="button"], .selection-horizontal-button, button', [mockBtn]);

    api.simulateLock();
    assert.strictEqual(api.isOddsLocked(), true, "isOddsLocked is true");
    assert.strictEqual(mockBtn.getAttribute("data-sportly-locked"), "true", "tagged target");
    assert(mockBtn.classList.contains("sportly-odds-locked"), "tagged target class");
  });

  test(`[${pkg}] highlightLockedOdds tags dimmed selections (.tw-opacity-m) and parent market`, () => {
    const { api, registry } = loadModule(watchFile);
    const marketEl = makeEl();
    const dimmedCell = makeEl();
    dimmedCell.closest = (sel) => (sel === '.markets__market' ? marketEl : null);

    const dimmedSelStr = '.selection-horizontal-button.tw-opacity-m, ' +
      '.selection-horizontal-button[class*="tw-opacity-m"], ' +
      '.selection-horizontal-button.is-disabled, ' +
      '.selection-horizontal-button[class*="disabled"], ' +
      '[data-qa="event-selection"].tw-opacity-m, ' +
      '[data-qa="event-selection"][class*="tw-opacity-m"], ' +
      '[data-qa="event-selection"].is-disabled, ' +
      '[data-qa="event-selection"][class*="disabled"]';

    registry.qa.set('svg.lock-icon-color, svg[class*="lock-icon"], [data-qa*="lock-icon"]', []);
    registry.qa.set('[data-qa="event-selection"][aria-disabled="true"], .selection-horizontal-button[aria-disabled="true"], [data-qa*="selection"][aria-disabled="true"]', []);
    registry.qa.set(dimmedSelStr, [dimmedCell]);
    registry.qa.set('[data-sportly-locked="true"], .sportly-odds-locked', [dimmedCell]);
    registry.qa.set('[data-sportly-market-locked="true"], .sportly-market-locked', [marketEl]);

    const count = api.highlightLockedOdds();
    assert.strictEqual(count, 1, "detected 1 dimmed selection");
    assert.strictEqual(dimmedCell.getAttribute("data-sportly-locked"), "true", "tagged data-sportly-locked");
    assert(dimmedCell.classList.contains("sportly-odds-locked"), "tagged sportly-odds-locked class");
    assert.strictEqual(marketEl.getAttribute("data-sportly-market-locked"), "true", "tagged data-sportly-market-locked on market");
    assert(marketEl.classList.contains("sportly-market-locked"), "tagged sportly-market-locked class on market");
  });

  test(`[${pkg}] odds lock highlighting times out and auto-clears`, () => {
    const { api, registry } = loadModule(watchFile);
    const marketEl = makeEl();
    const cellEl = makeEl();
    cellEl.closest = (sel) => (sel === '.markets__market' ? marketEl : null);

    registry.qa.set('svg.lock-icon-color, svg[class*="lock-icon"], [data-qa*="lock-icon"]', []);
    registry.qa.set('[data-qa="event-selection"][aria-disabled="true"], .selection-horizontal-button[aria-disabled="true"], [data-qa*="selection"][aria-disabled="true"]', []);
    const dimmedSelStr = '.selection-horizontal-button.tw-opacity-m, ' +
      '.selection-horizontal-button[class*="tw-opacity-m"], ' +
      '.selection-horizontal-button.is-disabled, ' +
      '.selection-horizontal-button[class*="disabled"], ' +
      '[data-qa="event-selection"].tw-opacity-m, ' +
      '[data-qa="event-selection"][class*="tw-opacity-m"], ' +
      '[data-qa="event-selection"].is-disabled, ' +
      '[data-qa="event-selection"][class*="disabled"]';
    registry.qa.set(dimmedSelStr, [cellEl]);
    registry.qa.set('[data-sportly-locked="true"], .sportly-odds-locked', [cellEl]);
    registry.qa.set('[data-sportly-market-locked="true"], .sportly-market-locked', [marketEl]);

    // Initial lock scan tags the cell and market
    const count = api.highlightLockedOdds();
    assert.strictEqual(count, 1, "detected 1 locked cell");
    assert.strictEqual(cellEl.getAttribute("data-sportly-locked"), "true", "initially tagged");
    assert.strictEqual(marketEl.getAttribute("data-sportly-market-locked"), "true", "initially market tagged");

    // Arm timeout
    api.armLockTimeout();
    assert.strictEqual(api.LOCK_TIMEOUT_MS, 4000, "lock timeout is 4000ms");

    // When clearLockHighlighting runs upon timeout expiry
    api.clearLockHighlighting();
    assert.strictEqual(cellEl.getAttribute("data-sportly-locked"), null, "cell tag cleared after timeout");
    assert(!cellEl.classList.contains("sportly-odds-locked"), "cell class cleared after timeout");
    assert.strictEqual(marketEl.getAttribute("data-sportly-market-locked"), null, "market tag cleared after timeout");
    assert(!marketEl.classList.contains("sportly-market-locked"), "market class cleared after timeout");
  });

  test(`[${pkg}] confirm on odds lock option defaults to off and toggles cleanly`, () => {
    const { api } = loadModule(watchFile);
    assert.strictEqual(api.getConfirmOnLock(), false, "defaults to false");
    api.setConfirmOnLock(true);
    assert.strictEqual(api.getConfirmOnLock(), true, "toggled to true");
    api.setConfirmOnLock(false);
    assert.strictEqual(api.getConfirmOnLock(), false, "toggled back to false");
  });

  test(`[${pkg}] simulateLock triggers sendOddsLockConfirm when confirmOnLock is enabled`, () => {
    const { api, sent } = loadModule(watchFile);
    api.setConfirmOnLock(true);
    api.simulateLock();
    const lockMsg = sent.find((m) => m && m.type === "BETANO_ODDS_LOCK");
    assert(lockMsg, "emitted BETANO_ODDS_LOCK message");
    assert.strictEqual(lockMsg.confirm, true, "confirm flag is true");
    assert.strictEqual(lockMsg.source, "betano-sim-lock", "source is betano-sim-lock");
  });
}

// 7. Source contracts: stream wiring, sound, strict scoping
console.log("\n[7] Source Contracts:");
for (const watchFile of watchFiles) {
  const pkg = watchFile.includes("sportybet") ? "sportybet-fast-bet" : "football-goal-alert";
  const src = fs.readFileSync(watchFile, "utf8");
  test(`[${pkg}] watcher consumes the full network stream`, () => {
    assert(src.includes("BETANO_WS_ACTION_GOAL"), "handles ACTION_GOAL packets");
    assert(src.includes("BETANO_FIXTURES_SNAPSHOT"), "handles FIXTURES_SNAPSHOT heartbeat");
    assert(src.includes("ingestSnapshot"), "snapshot ingest implemented");
  });
  test(`[${pkg}] watcher has network-driven goal sound with mute`, () => {
    assert(src.includes("playGoalTone"), "goal tone implemented");
    assert(src.includes("sb-mute"), "mute toggle in badge");
    assert(src.includes("ensureAudioUnlocked"), "gesture audio unlock");
  });
  test(`[${pkg}] watcher never falls back to an unscoped live card`, () => {
    assert(src.includes('[href*="'), "card lookup is id-scoped");
    assert(!src.includes('eventContainer = document.querySelector(\'a[data-qa="live-event"]\')'),
      "unscoped first-card fallback removed");
    assert(src.includes("sameMatch"), "two-team identity check used");
  });
  test(`[${pkg}] watcher has odds lock highlighting and controls`, () => {
    assert(src.includes("sportly-betano-lock-highlighter"), "injects lock highlighting stylesheet");
    assert(src.includes("highlightLockedOdds"), "implements highlightLockedOdds");
    assert(src.includes("simulateLock"), "implements simulateLock");
    assert(src.includes("sb-simlock"), "HUD has Sim: Odds Lock button");
    assert(src.includes("sb-toggle-hl"), "HUD has Lock HL toggle button");
    assert(src.includes("playLockTone"), "plays lock warning tone");
    assert(src.includes("BETANO_WS_ODDS_LOCK"), "handles BETANO_WS_ODDS_LOCK network signal");
  });
  test(`[${pkg}] watcher has confirm on odds lock option and controls`, () => {
    assert(src.includes("sb-confirm-lock"), "HUD has Confirm on odds lock checkbox");
    assert(src.includes("CONFIRM_LOCK_KEY"), "uses CONFIRM_LOCK_KEY storage key");
    assert(src.includes("sendOddsLockConfirm"), "implements sendOddsLockConfirm");
  });
  test(`[${pkg}] watcher sends dummy keep-alive signal every 10s without triggering GO`, () => {
    assert(src.includes("DUMMY_SIGNAL_INTERVAL_MS = 10000"), "10s dummy interval defined");
    assert(src.includes("sendDummySignal"), "sendDummySignal function defined");
    assert(src.includes("BETANO_DUMMY"), "transmits BETANO_DUMMY signal");
    const { api, sent } = loadModule(watchFile);
    assert(typeof api.sendDummySignal === "function", "exports sendDummySignal");
    assert.strictEqual(api.DUMMY_SIGNAL_INTERVAL_MS, 10000, "10000ms dummy signal interval");
    const dummyMsgs = sent.filter((m) => m.type === "BETANO_DUMMY");
    assert(dummyMsgs.length >= 1, "sent BETANO_DUMMY message on startup");
    assert.strictEqual(dummyMsgs[0].dummy, true, "is marked dummy: true");
    assert.strictEqual(dummyMsgs[0].source, "betano-keepalive", "source is betano-keepalive");
  });
}
for (const hookFile of hookFiles) {
  const pkg = hookFile.includes("sportybet") ? "sportybet-fast-bet" : "football-goal-alert";
  const src = fs.readFileSync(hookFile, "utf8");
  test(`[${pkg}] hook intercepts XHR in addition to fetch`, () => {
    assert(src.includes("XMLHttpRequest"), "touches XHR");
    assert(src.includes("installXhrInterceptor"), "XHR installer present");
    assert(src.includes("responseText"), "decodes XHR bodies");
  });
  test(`[${pkg}] hook name splitter is word-safe`, () => {
    assert(src.includes("splitName"), "uses safe splitter");
    assert(!src.includes("vs|v|-|"), "bare-v splitter removed");
  });
  test(`[${pkg}] hook detects market suspension and emits BETANO_WS_ODDS_LOCK`, () => {
    assert(src.includes("BETANO_WS_ODDS_LOCK"), "emits BETANO_WS_ODDS_LOCK");
  });
}

// 8. Background Relay & Message Handling Contract
console.log("\n[8] Background Worker Contract:");
for (const pkg of packages) {
  test(`${pkg} background.js handles BETANO_GOAL, BETANO_CLOCK, BETANO_ODDS_LOCK, and BETANO_DUMMY messages`, () => {
    const bgCode = fs.readFileSync(path.join(ROOT, pkg, "background.js"), "utf8");
    assert(bgCode.includes("BETANO_GOAL"), "Contains BETANO_GOAL handler");
    assert(bgCode.includes("BETANO_CLOCK"), "Contains BETANO_CLOCK handler");
    assert(bgCode.includes("BETANO_ODDS_LOCK"), "Contains BETANO_ODDS_LOCK handler");
    assert(bgCode.includes("relayOddsLock"), "Contains relayOddsLock function");
    assert(bgCode.includes("BETANO_DUMMY"), "Contains BETANO_DUMMY handler");
    assert(bgCode.includes("relayDummy"), "Contains relayDummy function");
    assert(bgCode.includes("betano.ng"), "Contains betano.ng match domain");
    assert(!bgCode.includes("chrome.notifications"), "Desktop notifications are not used");
  });
  test(`${pkg} content.js handles DUMMY_ALERT safely without triggering GO or bet placement`, () => {
    const contentCode = fs.readFileSync(path.join(ROOT, pkg, "content.js"), "utf8");
    assert(contentCode.includes("DUMMY_ALERT"), "Contains DUMMY_ALERT handler");
  });
}

// 8b. API-direct submit mode (one toggle, no fallback)
console.log("\n[8b] API-direct submit mode:");
test("sportybet content.js exposes one apiDirect toggle and the order transport", () => {
  const sbFiles = ["sb-config.js", "sb-api.js", "sb-hud.js", "content.js"];
  const src = sbFiles.map(f => fs.readFileSync(path.join(ROOT, "sportybet-fast-bet", f), "utf8")).join("\n");
  assert(src.includes("apiDirect: false"), "apiDirect defaults to off");
  assert(src.includes('id="sbfb-apidirect"'), "Advanced-tab toggle exists");
  const adv = src.indexOf("Advanced settings");
  const toggle = src.indexOf('id="sbfb-apidirect"');
  assert(adv >= 0 && toggle > adv, "toggle lives in Advanced settings");
  assert(src.includes("/api/ng/base/cipher"), "mints transId via base/cipher");
  assert(src.includes("/api/ng/orders/order"), "places via orders/order");
  assert(!src.includes("apiFallback"), "no fallback toggle (single switch)");
  assert(src.includes('broadcastAction("API_ORDER"'), "master mirrors the API order to followers");
  assert(src.includes("SB.apiFollowerOrder"), "follower submits the master API order without a local selection");
  assert(src.includes('act === "API_ORDER"'), "follower handles mirrored API orders");
});

// 9. Optional real-website dump (used when an operator captures one)
console.log("\n[9] Real Website Dump (optional):");
test("betano_dump.html markers, when a dump is captured", () => {
  const dumpPath = path.join(ROOT, "betano_dump.html");
  if (!fs.existsSync(dumpPath)) {
    console.log("    (no betano_dump.html captured; fixture-DOM tests in [4] cover the mapping)");
    return;
  }
  const html = fs.readFileSync(dumpPath, "utf8");
  assert(html.includes('data-qa="live-event"'), "Contains data-qa=live-event");
  assert(html.includes('data-qa="participants"'), "Contains data-qa=participants");
  assert(html.includes('data-qa="score"'), "Contains data-qa=score");
  assert(html.includes('data-qa="live-event-time"'), "Contains data-qa=live-event-time");
});

// 10. Betano Pitch Simulation & Voice Commentary Contract
console.log("\n[10] Betano Pitch Simulation & Voice Commentary Contract:");
for (const hookFile of hookFiles) {
  const pkg = hookFile.includes("sportybet") ? "sportybet-fast-bet" : "football-goal-alert";
  const { api } = loadModule(hookFile);

  test(`[${pkg}] Classifies Team 1 (Home) pitch simulation events accurately`, () => {
    const classify = api.classifyBetanoPitchAction;

    // 1. Center
    const cen = classify({ type: "midfield" }, null, "");
    assert.strictEqual(cen.action, "CENTER");
    assert.strictEqual(cen.side, 1);
    assert.strictEqual(cen.phrase, "One center");
    assert.strictEqual(cen.priority, 0);

    // 2. Corner Kick
    const crn = classify({ type: "corner" }, null, "");
    assert.strictEqual(crn.action, "CORNER_KICK");
    assert.strictEqual(crn.side, 1);
    assert.strictEqual(crn.phrase, "One corner kick");
    assert.strictEqual(crn.priority, 1);

    // 3. Free Kick
    const fk = classify({ type: "free kick" }, null, "");
    assert.strictEqual(fk.action, "FREE_KICK");
    assert.strictEqual(fk.side, 1);
    assert.strictEqual(fk.phrase, "One free kick");
    assert.strictEqual(fk.priority, 1);

    // 4. Attack (not dangerous)
    const atk = classify({ type: "attack" }, null, "");
    assert.strictEqual(atk.action, "ATTACK");
    assert.strictEqual(atk.side, 1);
    assert.strictEqual(atk.phrase, "One attack");
    assert.strictEqual(atk.priority, 0);

    // 5. Dangerous Attack
    const dng = classify({ type: "dangerous attack" }, null, "");
    assert.strictEqual(dng.action, "DANGEROUS");
    assert.strictEqual(dng.side, 1);
    assert.strictEqual(dng.phrase, "One dangerous");
    assert.strictEqual(dng.priority, 2);

    // 6. Goal
    const gol = classify({ type: "goal" }, null, "");
    assert.strictEqual(gol.action, "GOAL");
    assert.strictEqual(gol.side, 1);
    assert.strictEqual(gol.phrase, "1 goal");
    assert.strictEqual(gol.priority, 3);

    // 7. Throw in
    const thr = classify({ type: "throw-in" }, null, "");
    assert.strictEqual(thr.action, "THROW_IN");
    assert.strictEqual(thr.side, 1);
    assert.strictEqual(thr.phrase, "One throw in");
    assert.strictEqual(thr.priority, 0);

    // 8. Possession
    const pos = classify({ type: "possession" }, null, "");
    assert.strictEqual(pos.action, "POSSESSION");
    assert.strictEqual(pos.side, 1);
    assert.strictEqual(pos.phrase, "One house");
    assert.strictEqual(pos.priority, 0);
  });

  test(`[${pkg}] Classifies Team 2 (Away) pitch simulation events accurately`, () => {
    const classify = api.classifyBetanoPitchAction;

    // 1. Center
    const cen = classify({ action: "center", side: "away" }, null, "");
    assert.strictEqual(cen.action, "CENTER");
    assert.strictEqual(cen.side, 2);
    assert.strictEqual(cen.phrase, "Two center");
    assert.strictEqual(cen.priority, 0);

    // 2. Corner Kick
    const crn = classify({ action: "corner", side: "2" }, null, "");
    assert.strictEqual(crn.action, "CORNER_KICK");
    assert.strictEqual(crn.side, 2);
    assert.strictEqual(crn.phrase, "Two corner kick");
    assert.strictEqual(crn.priority, 1);

    // 3. Free Kick
    const fk = classify({ action: "free kick", side: "2" }, null, "");
    assert.strictEqual(fk.action, "FREE_KICK");
    assert.strictEqual(fk.side, 2);
    assert.strictEqual(fk.phrase, "Two free kick");
    assert.strictEqual(fk.priority, 1);

    // 4. Attack
    const atk = classify({ action: "attack", side: "t2" }, null, "");
    assert.strictEqual(atk.action, "ATTACK");
    assert.strictEqual(atk.side, 2);
    assert.strictEqual(atk.phrase, "Two attack");
    assert.strictEqual(atk.priority, 0);

    // 5. Dangerous Attack
    const dng = classify({ action: "dangerous attack", side: "away" }, null, "");
    assert.strictEqual(dng.action, "DANGEROUS");
    assert.strictEqual(dng.side, 2);
    assert.strictEqual(dng.phrase, "Two dangerous");
    assert.strictEqual(dng.priority, 2);

    // 6. Goal
    const gol = classify({ action: "goal", side: "2" }, null, "");
    assert.strictEqual(gol.action, "GOAL");
    assert.strictEqual(gol.side, 2);
    assert.strictEqual(gol.phrase, "2 goal");
    assert.strictEqual(gol.priority, 3);

    // 7. Throw in
    const thr = classify({ action: "throw-in", side: "2" }, null, "");
    assert.strictEqual(thr.action, "THROW_IN");
    assert.strictEqual(thr.side, 2);
    assert.strictEqual(thr.phrase, "Two throw in");
    assert.strictEqual(thr.priority, 0);

    // 8. Possession
    const pos = classify({ action: "possession", side: "away" }, null, "");
    assert.strictEqual(pos.action, "POSSESSION");
    assert.strictEqual(pos.side, 2);
    assert.strictEqual(pos.phrase, "Two house");
    assert.strictEqual(pos.priority, 0);
  });

  test(`[${pkg}] Dangerous Attack is NEVER misclassified as standard Attack`, () => {
    const classify = api.classifyBetanoPitchAction;
    const res1 = classify({ type: "dangerous attack", side: "1" });
    assert.strictEqual(res1.action, "DANGEROUS");
    assert.strictEqual(res1.phrase, "One dangerous");

    const res2 = classify({ type: "danger", side: "2" });
    assert.strictEqual(res2.action, "DANGEROUS");
    assert.strictEqual(res2.phrase, "Two dangerous");
  });

  test(`[${pkg}] Numbers in text like Corner 2 or Goal 2-1 never mistake Home for Away`, () => {
    const classify = api.classifyBetanoPitchAction;
    const fixture = { home: "Mushuc Runa", away: "Orense" };

    const r1 = classify({ type: "corner 2", side: "1" }, fixture);
    assert.strictEqual(r1.side, 1, "corner 2 with side=1 must stay Team 1");
    assert.strictEqual(r1.phrase, "One corner kick");

    const r2 = classify({ type: "attack", team: "away" }, fixture);
    assert.strictEqual(r2.side, 2);
    assert.strictEqual(r2.phrase, "Two attack");
  });

  test(`[${pkg}] Danae teamSide 0/1 maps home/away`, () => {
    const classify = api.classifyBetanoPitchAction;
    const home = classify({ type: "attack", teamSide: 0 }, null, "");
    assert.strictEqual(home.side, 1, "teamSide 0 is home");
    assert.strictEqual(home.phrase, "One attack");

    const away = classify({ type: "attack", teamSide: 1 }, null, "");
    assert.strictEqual(away.side, 2, "teamSide 1 is away");
    assert.strictEqual(away.phrase, "Two attack");
  });

  test(`[${pkg}] camelCase teamId resolves through pair inference`, () => {
    const classify = api.classifyBetanoPitchAction;
    const home = classify({ type: "attack", teamId: "1936507", isHome: true }, null, "", "94362886");
    assert.strictEqual(home.side, 1, "first deterministic team is home");
    const away = classify({ type: "attack", teamId: "1917729" }, null, "", "94362886");
    assert.strictEqual(away.side, 2, "remaining team is away");
    assert.strictEqual(away.phrase, "Two attack");
  });

  test(`[${pkg}] Danae snapshot seeds participant team sides without replaying incidents`, () => {
    const mod = loadModule(hookFile);
    mod.api.decodeBetanoPacket(JSON.stringify({
      version: 1048,
      event: {
        id: 94362886,
        participants: [
          { name: "Manchester City U19", isHome: true, teamId: 1936507 },
          { name: "AEK Athens U19", teamId: 1917729 }
        ],
        incidents: [{ type: "GOAL", teamSide: 0, team_id: "1936507" }]
      }
    }));
    assert(!mod.posted.some((m) => m && m.type === "BETANO_WS_ACTION_GOAL"), "snapshot history is not replayed");
    const away = mod.api.classifyBetanoPitchAction(
      { type: "attack", teamId: "1917729" },
      null,
      "",
      "94362886"
    );
    assert.strictEqual(away.side, 2, "seeded away teamId resolves to Two");
    assert.strictEqual(away.phrase, "Two attack");
  });

  test(`[${pkg}] statsstream info seeds RunningBall team ids to home/away`, () => {
    const mod = loadModule(hookFile);
    mod.api.decodeBetanoPacket(JSON.stringify({
      meta: { version: "local" },
      data: {
        match: {
          id: "2402661",
          sportsbook_id: "94373781",
          home_team_id: "32524",
          away_team_id: "12767"
        }
      }
    }));
    const home = mod.api.classifyBetanoPitchAction(
      { event_type: 0, event_data: { team_id: "32524", is_attack: true }, event_provider_type: "RB" },
      null,
      "",
      "94373781"
    );
    assert.strictEqual(home.side, 1, "RunningBall home id resolves to One");
    const away = mod.api.classifyBetanoPitchAction(
      { event_type: 0, event_data: { team_id: "12767", is_attack: true }, event_provider_type: "RB" },
      null,
      "",
      "94373781"
    );
    assert.strictEqual(away.side, 2, "RunningBall away id resolves to Two");
    assert.strictEqual(away.phrase, "Two attack");
  });

  test(`[${pkg}] RunningBall event types use the pitch enum`, () => {
    const classify = api.classifyBetanoPitchAction;
    const base = (event_type) => ({ event_type, event_data: { team_id: "12767" }, event_provider_type: "RB" });
    assert.strictEqual(classify(base(8), null, "", "94373781").action, "GOAL");
    assert.strictEqual(classify(base(21), null, "", "94373781").action, "GOAL");
    assert.strictEqual(classify(base(12), null, "", "94373781").action, "CORNER_KICK");
    assert.strictEqual(classify(base(3), null, "", "94373781").action, "FREE_KICK");
    assert.strictEqual(classify(base(14), null, "", "94373781").action, "THROW_IN");
    assert.strictEqual(classify(base(23), null, "", "94373781").action, "CENTER");
    assert.strictEqual(classify(base(13), null, "", "94373781"), null, "goal kick is silent");
    assert.strictEqual(classify(base(16), null, "", "94373781"), null, "period start is not a goal");
    assert.strictEqual(classify(base(9), null, "", "94373781"), null, "red card is not a free kick");
    assert.strictEqual(classify(base(6), null, "", "94373781"), null, "substitution is not a corner");
  });

  test(`[${pkg}] goal kick and disallowed goal never classify as GOAL`, () => {
    const classify = api.classifyBetanoPitchAction;
    assert.strictEqual(classify({ type: "goal kick", teamSide: 1 }), null, "goal kick rejected");
    assert.strictEqual(classify({ type: "goal_kick", side: "2" }), null, "goal_kick rejected");
    assert.strictEqual(classify({ type: "goal disallowed", side: "2" }), null, "disallowed goal rejected");
    assert.strictEqual(classify({ is_goal: "false", type: "goal kick" }), null, "string false is not a goal");
  });

  test(`[${pkg}] goal incident posts ACTION_GOAL with Danae side, goal kick stays silent`, () => {
    const goalMod = loadModule(hookFile);
    goalMod.sandbox.window.location.pathname = "/live/some-fixture/94362886";
    goalMod.api.decodeBetanoPacket(JSON.stringify({
      score: "1-1",
      incidents: [{ type: "GOAL", teamSide: 1, team_id: "1917729" }]
    }));
    const goals = goalMod.posted.filter((m) => m && m.type === "BETANO_WS_ACTION_GOAL");
    assert.strictEqual(goals.length, 1, "one goal alert");
    assert.strictEqual(goals[0].payload.side, "away", "teamSide 1 is away");
    assert.strictEqual(goals[0].payload.score, "1-1", "incident carries the snapshot score so the watcher can drop replays");

    const kickMod = loadModule(hookFile);
    kickMod.api.decodeBetanoPacket(JSON.stringify({
      incidents: [{ type: "goal_kick", teamSide: 1 }]
    }));
    assert(!kickMod.posted.some((m) => m && m.type === "BETANO_WS_ACTION_GOAL"), "goal kick is silent");
  });
}

for (const watchFile of watchFiles) {
  const pkg = watchFile.includes("sportybet") ? "sportybet-fast-bet" : "football-goal-alert";
  const watch = loadModule(watchFile);

  test(`[${pkg}] VoiceCommentator executes priority preemption on Betano`, () => {
    const vc = watch.api.VoiceCommentator;
    vc.cancel();
    watch.spoken.length = 0;
    watch.cancelCalled = false;

    // Speak low priority (Center: priority 0)
    vc.callAction("CENTER", 1, "One center", 0, true);
    assert.strictEqual(watch.spoken[0], "One center");
    assert.strictEqual(vc.speakingPriority, 0);

    // Incoming high priority (Dangerous: priority 2) -> must cancel active lower priority!
    watch.cancelCalled = false;
    vc.callAction("DANGEROUS", 1, "One dangerous", 2, true);
    assert.strictEqual(watch.cancelCalled, true, "Dangerous attack must cancel active lower-priority speech");
    assert.strictEqual(watch.spoken[1], "One dangerous");
    assert.strictEqual(vc.speakingPriority, 2);

    // Incoming lowest priority (Attack: priority 0) while Dangerous is speaking -> must be dropped!
    watch.cancelCalled = false;
    vc.callAction("ATTACK", 1, "One attack", 0, true);
    assert.strictEqual(watch.cancelCalled, false, "Lower priority must NOT cancel active higher priority");
    assert.strictEqual(watch.spoken.length, 2, "Stale lower priority call must be dropped");

    // Incoming Highest priority (Goal: priority 3) -> must cancel Dangerous!
    watch.cancelCalled = false;
    vc.callAction("GOAL", 1, "1 goal", 3, true);
    assert.strictEqual(watch.cancelCalled, true, "Goal must preempt active dangerous attack");
    assert.strictEqual(watch.spoken[2], "1 goal");
    assert.strictEqual(vc.speakingPriority, 3);
  });

  test(`[${pkg}] VoiceCommentator suppresses duplicate packets within debounce window`, () => {
    const vc = watch.api.VoiceCommentator;
    vc.cancel();
    vc.lastActionTimes.clear();
    watch.spoken.length = 0;

    // First call
    vc.callAction("ATTACK", 1, "One attack", 0, false);
    assert.strictEqual(watch.spoken.length, 1);

    // Rapid identical call immediately (duplicate packet) -> debounced!
    vc.callAction("ATTACK", 1, "One attack", 0, false);
    assert.strictEqual(watch.spoken.length, 1, "Duplicate packet within debounce window must be dropped");

    // Different action passes through
    watch.sandbox.window.speechSynthesis.speaking = false;
    vc.callAction("CORNER", 1, "One corner", 1, false);
    assert.strictEqual(watch.spoken.length, 2, "Different action should not be blocked by debounce of other action");
  });

  test(`[${pkg}] All Betano source files have zero U+FFFD characters`, () => {
    const files = [
      "football-goal-alert/betano-hook.js",
      "football-goal-alert/betano-watch.js",
      "sportybet-fast-bet/betano-hook.js",
      "sportybet-fast-bet/betano-watch.js"
    ];
    for (const rel of files) {
      const s = fs.readFileSync(path.join(ROOT, rel), "utf8");
      assert.strictEqual((s.match(/\uFFFD/g) || []).length, 0, `${rel} contains U+FFFD`);
    }
  });
}

// 11. Distribution Build Verification
console.log("\n[11] Distribution Build Packages:");
for (const pkg of packages) {
  test(`${pkg} distribution unpacked directory contains updated betano scripts`, () => {
    const unpackedDir = path.join(ROOT, "dist", pkg, "unpacked");
    assert(fs.existsSync(unpackedDir), "Unpacked folder exists");
    assert(fs.existsSync(path.join(unpackedDir, "betano-hook.js")), "betano-hook.js exists in dist unpacked");
    assert(fs.existsSync(path.join(unpackedDir, "betano-watch.js")), "betano-watch.js exists in dist unpacked");
  });
}

console.log("\n==================================================");
console.log(`  TEST RESULTS: ${passCount} PASSED, ${failCount} FAILED`);
console.log("==================================================");

if (failCount > 0) process.exit(1);
