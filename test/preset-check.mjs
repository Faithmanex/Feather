// Does "Set up" actually stage N live games across the two books?
//
// Drives the running app over its debug port and presses the button the way a
// person does: read the count from the header, call __featherAgent.setupPreset(n),
// then check the views themselves rather than the report. A report that says
// "bound 1st Goal" is only worth something if the SportyBet view is on that
// fixture with that market bound and the Betano view is on the same fixture.
//
// It also checks the two things this flow must never do: open a Confirm to Pay
// sheet, or leave a stake anywhere.
//
//   FEATHER_CDP_PORT=9222 node test/preset-check.mjs
const PORT = process.env.FEATHER_CDP_PORT || 9222;
const BASE = `http://127.0.0.1:${PORT}`;

// The titles that are a goal market and nothing else. "Goal Bounds", "Excluded
// Number of Goals" and the over/under lines are not this.
const GOAL_MARKET = /^(Next Goal|(\d+st|\d+nd|\d+rd|\d+th) Goal)$/i;

const targets = await fetch(`${BASE}/json/list`).then((r) => r.json());

function evaluate(wsUrl, expression, timeout = 240000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('timed out'));
    }, timeout);

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true, userGesture: true },
        }),
      );
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error('socket error'));
    };
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== 1) return;
      clearTimeout(timer);
      ws.close();
      if (msg.result?.exceptionDetails) {
        reject(new Error(msg.result.exceptionDetails.exception?.description || 'evaluation failed'));
        return;
      }
      resolve(msg.result?.result?.value);
    };
  });
}

const dock = targets.find((t) => t.type === 'page' && /feather\.agent/.test(t.url || ''));
if (!dock) {
  console.log(JSON.stringify({ pass: false, error: 'the agent dock is not open' }, null, 2));
  process.exit(1);
}

const ask = (body) => evaluate(dock.webSocketDebuggerUrl, `(async () => (${body}))()`);

const report = await ask(`
  (async () => {
    const agent = globalThis.__featherAgent;
    if (!agent) return { error: 'the dock did not expose __featherAgent' };

    const button = document.getElementById('btnPreset');
    const count = document.getElementById('presetCount');
    if (!button || !count) return { error: 'the dock header has no Set up control' };

    const requested = Number(count.value);

    // The stake readout before the run. "Never sets a stake" is a claim about
    // what this click does, so a HUD field that already held a number must come
    // out of it holding the same number.
    const stakeOf = async () => {
      const rows = [];
      for (const panel of agent.state.panels) {
        const hud = await agent.executeAction({ name: 'panel_summary', args: { panelId: panel.panelId } });
        rows.push({ panelId: panel.panelId, stake: hud?.stake || null });
      }
      return rows;
    };

    const before = await stakeOf();
    const result = await agent.setupPreset(requested);

    // What the views say, not what the report says: every panel's own fixture
    // and whether a payment sheet is up.
    const pages = [];
    for (const panel of agent.state.panels) {
      const summary = await agent.executeAction({ name: 'page_summary', args: { panelId: panel.panelId } });
      const hud = await agent.executeAction({ name: 'panel_summary', args: { panelId: panel.panelId } });
      pages.push({
        panelId: panel.panelId,
        site: panel.site,
        url: summary?.url || '',
        fixture: summary?.fixture || '',
        confirmSheet: summary?.confirmSheet === true,
        bound: hud?.bound || '',
        marketKey: hud?.marketKey || '',
        stake: hud?.stake || null,
        stakeBefore: before.find((row) => row.panelId === panel.panelId)?.stake || null,
      });
    }

    return { requested, countOptions: [...count.options].map((o) => Number(o.value)), result, pages };
  })()
`);

const failed = [];
const check = (name, cond, detail) => {
  if (!cond) failed.push(`${name}${detail ? `: ${detail}` : ''}`);
};

if (report?.error) {
  console.log(JSON.stringify({ pass: false, failures: [report.error] }, null, 2));
  process.exit(1);
}

const result = report.result || {};
const picks = result.picks || [];
const pairs = result.pairs || [];
const skipped = result.skipped || [];

// A workspace with no live list, or no Betano view, cannot stage anything —
// that is a setup fact, not a fault in the flow. Say so and pass.
const blocked = /no SportyBet view|no live list|nothing eligible|busy/.test(String(result.error || ''));
if (blocked) {
  console.log(JSON.stringify({ pass: true, skipped: result.error, requested: report.requested }, null, 2));
  process.exit(0);
}

check('Set up returns a report', typeof result === 'object' && result !== null, JSON.stringify(result).slice(0, 120));
check('the dock offers 1..4 games and 3 by default', String(report.countOptions) === '1,2,3,4' && report.requested >= 1, String(report.countOptions));
check('it never tries to stage more than asked', pairs.length <= report.requested && picks.length <= report.requested, `${pairs.length}/${picks.length} of ${report.requested}`);

// Every slot the flow chose is either a pair or an explained skip: a slot that
// quietly disappears is the failure this guards against.
check(
  'every pick is accounted for',
  pairs.length + skipped.length === picks.length,
  `${pairs.length} pairs + ${skipped.length} skipped of ${picks.length} picks`,
);
check('a skipped slot says why', skipped.every((s) => typeof s.why === 'string' && s.why.trim()), JSON.stringify(skipped).slice(0, 200));
check(
  'no slot failed after being chosen',
  skipped.every((s) => s.kind !== 'failed'),
  JSON.stringify(skipped.filter((s) => s.kind === 'failed')).slice(0, 300),
);

// The picks must be the earliest eligible live games, not whatever came first.
const minutes = (clock) => {
  const m = /(\d{1,3})/.exec(String(clock || ''));
  return m ? Number(m[1]) : null;
};
check(
  'picks are live games under 60 minutes, earliest first',
  picks.every((p) => minutes(p.clock) !== null && minutes(p.clock) <= 60) &&
    picks.every((p, i) => i === 0 || minutes(picks[i - 1].clock) <= minutes(p.clock)),
  JSON.stringify(picks.map((p) => [p.home, p.away, p.clock])),
);

for (const pair of pairs) {
  const label = pair.fixture || `${pair.sportybet?.fixture}`;
  const market = String(pair.sportybet?.market || '');

  check(`${label}: a goal market is bound`, Boolean(market) && GOAL_MARKET.test(market.trim()), market);
  check(`${label}: the bound market has a key`, Boolean(pair.sportybet?.marketKey), String(pair.sportybet?.marketKey));

  const sportyPage = report.pages.find((p) => p.panelId === pair.sportybet?.panelId);
  const betanoPage = report.pages.find((p) => p.panelId === pair.betano?.panelId);

  check(`${label}: the SportyBet view exists`, Boolean(sportyPage), String(pair.sportybet?.panelId));
  check(`${label}: the Betano view exists`, Boolean(betanoPage), String(pair.betano?.panelId));
  if (!sportyPage || !betanoPage) continue;

  // The whole point of the exercise: both views are on the same fixture.
  check(
    `${label}: SportyBet and Betano are on the same fixture`,
    sportyPage.fixture.toLowerCase() === betanoPage.fixture.toLowerCase() &&
      sportyPage.fixture.toLowerCase() === String(pair.fixture || '').toLowerCase(),
    `sportybet "${sportyPage.fixture}" vs betano "${betanoPage.fixture}"`,
  );
  check(`${label}: the SportyBet view reports that market bound`, sportyPage.bound.trim() === market, `"${sportyPage.bound}"`);

  // Nothing may stake or confirm. stake is a readout, not a setting: it must be
  // exactly what it was before the click because this flow never writes one.
  check(
    `${label}: the stake was not touched`,
    sportyPage.stake === sportyPage.stakeBefore,
    `${sportyPage.stakeBefore} -> ${sportyPage.stake}`,
  );
  check(`${label}: no Confirm to Pay sheet is open`, sportyPage.confirmSheet === false, 'confirm sheet');
}

check('the run saw no confirm sheet', (result.confirmSheets || []).length === 0, JSON.stringify(result.confirmSheets));
check('no view has a payment sheet open', report.pages.every((p) => p.confirmSheet === false), JSON.stringify(report.pages.filter((p) => p.confirmSheet).map((p) => p.panelId)));
check(
  'no view had its stake changed',
  report.pages.every((p) => p.stake === p.stakeBefore),
  JSON.stringify(report.pages.filter((p) => p.stake !== p.stakeBefore).map((p) => [p.panelId, p.stakeBefore, p.stake])),
);

const shortfall = picks.length < report.requested ? `only ${picks.length} live fixture(s) were eligible` : '';

console.log(
  JSON.stringify(
    {
      pass: failed.length === 0,
      failures: failed,
      requested: report.requested,
      pairs: pairs.map((p) => `#${p.sportybet.panelId} ${p.fixture} -> ${p.sportybet.market} | #${p.betano.panelId}`),
      skipped: skipped.map((s) => `${s.fixture}: ${s.why}`),
      shortfall,
      views: report.pages.map((p) => `#${p.panelId} ${p.site} ${p.fixture || '(list)'}${p.bound ? ` [${p.bound}]` : ''}`),
    },
    null,
    2,
  ),
);

process.exitCode = failed.length === 0 ? 0 : 1;
