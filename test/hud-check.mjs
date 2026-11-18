// Do the HUD tools actually work through the dock's tool path?
//
// The session this guards against: four SportyBet panels, and no way to answer
// "is this one bound?" without reading each panel's whole observation. The
// replacement is panel_summary / survey_panels / bind_market, so this drives
// the real dock over CDP and calls those tools the way the model does.
//
// It asserts honesty rather than success: binding may legitimately fail when a
// fixture has no goal market left, but a success must come back with a title and
// a failure must say why and what the page does have. Nothing is placed,
// confirmed or staked.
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
    }, 120000);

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

    const survey = await agent.executeAction({ name: 'survey_panels', args: {} });
    const sporty = (survey.panels || []).filter((p) => p.hud);
    if (!sporty.length) return { survey, skipped: 'no panel with the HUD is open' };

    const summaries = [];
    const missing = [];
    const binds = [];

    for (const panel of sporty) {
      const panelId = panel.panelId;
      const summary = await agent.executeAction({ name: 'panel_summary', args: { panelId } });
      summaries.push({ panelId, summary });

      const refused = await agent.executeAction({
        name: 'bind_market',
        args: { panelId, marketKey: 'market-0' },
      });
      missing.push({ panelId, refused });

      const key = summary?.marketKey || 'market-8';
      const bound = await agent.executeAction({ name: 'bind_market', args: { panelId, marketKey: key } });
      binds.push({ panelId, key, bound });
    }

    return { survey, summaries, missing, binds };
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
check(
  'panel_summary answers with the HUD',
  report.summaries.every((s) => s.summary?.hud === true),
  JSON.stringify(report.summaries[0]?.summary).slice(0, 160),
);
check(
  'panel_summary names the market key',
  report.summaries.every((s) => typeof s.summary?.marketKey === 'string'),
  'missing key',
);

for (const { panelId, refused } of report.missing) {
  check(
    `panel ${panelId}: an impossible key is refused, not thrown`,
    refused?.ok === false && typeof refused?.error === 'string',
    JSON.stringify(refused).slice(0, 200),
  );
  check(
    `panel ${panelId}: the refusal says what the page does have`,
    Array.isArray(refused?.available) || /market tab|not mounted|two sides|nothing is mounted/i.test(String(refused?.error || '')),
    JSON.stringify(refused?.available || '').slice(0, 120),
  );
  check(
    `panel ${panelId}: a refused key bound nothing`,
    refused?.ok === false && !refused?.bound,
    JSON.stringify(refused?.bound || ''),
  );
}

for (const { panelId, key, bound } of report.binds) {
  check(
    `panel ${panelId}: ${key} either binds with a title or explains itself`,
    (bound?.ok === true && Boolean(bound?.bound)) ||
      (bound?.ok === false && /market|HUD|mounted|sides/i.test(String(bound?.error || ''))),
    JSON.stringify(bound).slice(0, 220),
  );
}

const bound = report.binds.filter((b) => b.bound?.ok === true);

console.log(
  JSON.stringify(
    {
      pass: failed.length === 0,
      failures: failed,
      bound: bound.map((b) => `#${b.panelId} ${b.key} -> ${b.bound.bound} (${b.bound.home}/${b.bound.away})`),
      refused: report.binds
        .filter((b) => b.bound?.ok !== true)
        .map((b) => `#${b.panelId} ${b.key}: ${String(b.bound?.error || '').slice(0, 90)}`),
    },
    null,
    2,
  ),
);

process.exitCode = failed.length === 0 ? 0 : 1;
