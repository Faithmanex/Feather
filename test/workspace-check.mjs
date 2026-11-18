// Is the dock a workspace agent or a tab assistant?
//
// The failure this guards against: a dropdown in the dock's header asking which
// tab the agent should operate. Anything anchored to one selected tab can only
// ever be a per-tab helper — it cannot see two fixtures at once, so "set up 4
// games" turns into a tour of the tabs.
//
// Drives the running app over its debug port and asks the real dock for its
// workspace observation. Run the app with FEATHER_CDP_PORT=9222.
//
//   FEATHER_CDP_PORT=9222 node test/workspace-check.mjs
const PORT = process.env.FEATHER_CDP_PORT || 9222;
const BASE = `http://127.0.0.1:${PORT}`;

const targets = await fetch(`${BASE}/json/list`).then((r) => r.json());

function evaluate(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('timed out'));
    }, 15000);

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
    const text = await agent.workspaceObservation();
    return {
      hasPicker: !!document.getElementById('panelSelect'),
      viewsLabel: (document.getElementById('views') || {}).textContent || '',
      panels: agent.state.panels.map((p) => ({ id: p.panelId, label: p.label, site: p.site })),
      text,
    };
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

check('the header has no tab picker', !report.hasPicker);
check('the header shows a view count', /view/i.test(report.viewsLabel), report.viewsLabel);

const text = String(report.text || '');
check('the observation is workspace-scoped', /^WORKSPACE:/m.test(text));
check('it says there is no active tab', /no active tab/i.test(text));

for (const panel of report.panels) {
  check(`view ${panel.id} has a block`, new RegExp(`^#${panel.id} `, 'm').test(text), panel.label);
}

const sporty = report.panels.filter((p) => /sportybet/i.test(p.site || ''));
// A listing page has no single fixture and correctly reports none, so only
// require MATCH from a view that is actually on one event.
const onEvent = /sr:match|\/event\//.test(text);
check(
  'a view on one event reports its fixture',
  sporty.length === 0 || !onEvent || /^ *MATCH: \S/m.test(text),
  `${sporty.length} sportybet views, event page: ${onEvent}`,
);
check(
  'listing views do not invent a fixture',
  !/^ *MATCH: .*\(113\)/m.test(text),
  'a listing page named a match',
);

console.log(
  JSON.stringify(
    {
      pass: failed.length === 0,
      failures: failed,
      views: report.panels.map((p) => `${p.id} "${p.label}" ${p.site}`),
      header: report.viewsLabel,
      excerpt: text.split('\n').slice(0, 8),
    },
    null,
    2,
  ),
);

process.exitCode = failed.length === 0 ? 0 : 1;
