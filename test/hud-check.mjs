// Do the HUD tools actually work through the dock's tool path?
//
// The session this guards against: four SportyBet panels, and no way to answer
// "is this one bound?" without reading each panel's whole observation. The
// replacement is panel_summary / survey_panels / bind_market, so this drives
// the real dock over CDP and calls those tools the way the model does.
//
// Read-only where it can be: it binds the panel's configured key (which is what
// the HUD was already going to use) and never places, confirms or stakes.
//
//   FEATHER_CDP_PORT=9222 node test/hud-check.mjs
const PORT = process.env.FEATHER_CDP_PORT || 9222;
const BASE = `http://127.0.0.1:${PORT}`;

const targets = await fetch(`${BASE}/json/list`).then((r) => r.json());

function evaluate(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('timed out'));
    }, 60000);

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

const report = await evaluate(
  dock.webSocketDebuggerUrl,
  `(async () => {
    const agent = globalThis.__featherAgent;
    if (!agent) return { error: 'the dock did not expose __featherAgent' };

    // A SportyBet view that actually carries the HUD.
    const survey = await agent.executeAction({ name: 'survey_panels', args: {} });
    const sporty = (survey.panels || []).filter((p) => p.hud);

    if (!sporty.length) return { survey, skipped: 'no panel with the HUD is open' };

    const panelId = sporty[0].panelId;
    const summary = await agent.executeAction({ name: 'panel_summary', args: { panelId } });
    const before = summary?.marketKey || 'market-8';

    // A key no page has: the reply must explain itself, not throw.
    const missing = await agent.executeAction({
      name: 'bind_market',
      args: { panelId, marketKey: 'market-0' },
    });

    // Put the panel back on the key it was configured with.
    const restored = await agent.executeAction({
      name: 'bind_market',
      args: { panelId, marketKey: before },
    });

    return { survey, summary, missing, restored, panelId, before };
  })()`,
);

const failed = [];
const check = (name, cond, detail) => {
  if (!cond) failed.push(`${name}${detail ? `: ${detail}` : ''}`);
};

if (report.error) {
  console.log(JSON.stringify({ pass: false, failures: [report.error] }, null, 2));
  process.exit(1);
}

if (report.skipped) {
  console.log(
    JSON.stringify({ pass: true, skipped: report.skipped, views: report.survey.panels?.length }, null, 2),
  );
  process.exit(0);
}

check('survey_panels reports the HUD stage', report.survey.panels.some((p) => 'stage' in p), 'no stage field');
check(
  'survey_panels reports whether a view is bound',
  report.survey.panels.some((p) => p.hud && typeof p.bound === 'string'),
  'no bound field',
);
check('panel_summary answers with the HUD', report.summary?.hud === true, JSON.stringify(report.summary).slice(0, 160));
check('panel_summary names the market key', Boolean(report.summary?.marketKey), String(report.summary?.marketKey));

check(
  'an impossible key is refused, not thrown',
  report.missing?.ok === false && typeof report.missing?.error === 'string',
  JSON.stringify(report.missing).slice(0, 200),
);
check(
  'the refusal names what the page does have, or why it has nothing',
  Array.isArray(report.missing?.available) ||
    /market tab|not mounted|two sides/i.test(String(report.missing?.error || '')),
  JSON.stringify(report.missing?.available || '').slice(0, 120),
);
check(
  'binding the configured key works',
  report.restored?.ok === true,
  JSON.stringify(report.restored).slice(0, 220),
);
check(
  'the bound market comes back with its title',
  report.restored?.ok !== true || Boolean(report.restored?.bound),
  'no bound title',
);

console.log(
  JSON.stringify(
    {
      pass: failed.length === 0,
      failures: failed,
      panelId: report.panelId,
      key: report.before,
      bound: report.restored?.bound,
      odds: report.restored ? `${report.restored.home}/${report.restored.away}` : null,
      refused: report.missing?.error,
      available: report.missing?.available,
    },
    null,
    2,
  ),
);

process.exitCode = failed.length === 0 ? 0 : 1;
