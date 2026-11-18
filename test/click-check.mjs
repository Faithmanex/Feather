// Is a click by ref reliable when the page is covered?
//
// The session this guards against: four coordinate clicks in a row landed on the
// wrong row, the wrong tab and an expand caret, each one looking correct on the
// screenshot taken just before it — and every real click on a SportyBet panel is
// refused as "covered" because of the HUD. So the default is now a DOM click on
// the element the observation named, and real:true is the opt-in for when the
// hit-test is the point.
//
// Drives the running app over CDP. The covered element is found by asking the
// page, not by clicking until something breaks: rectOf reports coverage without
// side effects, which is also why it is the right check to build a test on.
//
//   FEATHER_CDP_PORT=9222 node test/click-check.mjs
const PORT = process.env.FEATHER_CDP_PORT || 9222;
const BASE = `http://127.0.0.1:${PORT}`;

const targets = await fetch(`${BASE}/json/list`).then((r) => r.json());

function evaluate(wsUrl, expression, timeout = 60000) {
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

// 1. Which view, and what is on it?
const survey = await evaluate(
  dock.webSocketDebuggerUrl,
  `(async () => (await globalThis.__featherAgent.executeAction({ name: 'survey_panels', args: {} })))()`,
);

// Prefer a panel where the HUD is present: the overlay is the whole point.
const view =
  (survey.panels || []).find((p) => p.hud && p.url && /^https?:/.test(p.url)) ||
  (survey.panels || []).find((p) => p.url && /^https?:/.test(p.url));
if (!view) {
  console.log(JSON.stringify({ pass: true, skipped: 'no panel is on a real page' }, null, 2));
  process.exit(0);
}

const panelTarget = targets.find((t) => t.type === 'page' && t.url === view.url);
if (!panelTarget) {
  console.log(JSON.stringify({ pass: true, skipped: 'no CDP target matches that panel' }, null, 2));
  process.exit(0);
}

// 2. A snapshot through the dock, so the version it stores is the one we probe.
const read = await evaluate(
  dock.webSocketDebuggerUrl,
  `(async () => (await globalThis.__featherAgent.executeAction({
     name: 'inspect_page',
     args: { panelId: ${view.panelId}, full: true },
   })))()`,
);

const snapshot = read?.snapshot;
if (!snapshot?.version) {
  console.log(JSON.stringify({ pass: false, failures: ['inspect_page returned no snapshot'] }, null, 2));
  process.exit(1);
}

// 3. Ask the page which of those refs is covered. rectOf has no side effects.
//
// The candidate must also be safe to click: a test that clicks a real control
// has real consequences. It navigated a panel to SportyBet's terms page once by
// clicking a covered "About Us" link, which is exactly the kind of collateral a
// test must not produce. So: no links, nothing inside the HUD, and only roles
// whose click is inert (a button that scrolls, a tab, a checkbox).
const covered = await evaluate(
  panelTarget.webSocketDebuggerUrl,
  `(async () => {
    const SAFE = new Set(['button', 'tab', 'checkbox', 'radio', 'switch', 'menuitem']);
    const DANGEROUS = /about|terms|privacy|help|contact|log ?out|sign ?out|deposit|withdraw|place|confirm|pay|cash ?out|delete|remove|subscribe|bet slip/i;
    const refs = ${JSON.stringify((snapshot.elements || []).slice(0, 80).map((e) => e.ref))};
    for (const ref of refs) {
      const rect = await __bp.rectOf(ref, ${snapshot.version});
      if (!rect || !rect.covered) continue;
      if (!SAFE.has(rect.role)) continue;
      if (DANGEROUS.test(String(rect.label || ''))) continue;
      return { ref, label: rect.label, role: rect.role, covering: rect.covering };
    }
    return null;
  })()`,
);

const failed = [];
const check = (name, cond, detail) => {
  if (!cond) failed.push(`${name}${detail ? `: ${detail}` : ''}`);
};

if (!covered) {
  console.log(
    JSON.stringify(
      { pass: true, skipped: 'no covered element on this page to click through', panelId: view.panelId },
      null,
      2,
    ),
  );
  process.exit(0);
}

// 4. Opting into a coordinate click on the same element must be refused, with
//    the remedies — that is what stops a "real" click from hitting the HUD. Do
//    this before the DOM click, so a navigation cannot invalidate the ref.
const byReal = await evaluate(
  dock.webSocketDebuggerUrl,
  `(async () => (await globalThis.__featherAgent.executeAction({
     name: 'click_element',
     args: { ref: ${JSON.stringify(covered.ref)}, panelId: ${view.panelId}, real: true },
   })))()`,
);

check('real:true still refuses a covered target', byReal?.ok === false, JSON.stringify(byReal).slice(0, 200));
check(
  'the refusal says how to clear the blocker',
  /drag|set_zoom|dom|real:true/i.test(String(byReal?.error || '')),
  String(byReal?.error || '').slice(0, 160),
);

// 5. The default: click the covered element. It must work.
const byDom = await evaluate(
  dock.webSocketDebuggerUrl,
  `(async () => (await globalThis.__featherAgent.executeAction({
     name: 'click_element',
     args: { ref: ${JSON.stringify(covered.ref)}, panelId: ${view.panelId} },
   })))()`,
);

check('a covered element is clicked by default', byDom?.ok === true, JSON.stringify(byDom).slice(0, 220));
check('the default path is the DOM', byDom?.via === 'dom', String(byDom?.via));
check(
  'the cover is reported even though the click went past it',
  Boolean(byDom?.coveredBy),
  JSON.stringify(byDom).slice(0, 160),
);

// 6. Put the panel back if the click still managed to move it. A test may not
//    leave someone else's workspace on a page it chose.
const after = await evaluate(panelTarget.webSocketDebuggerUrl, `location.href`);
if (after && after !== view.url) {
  await evaluate(
    dock.webSocketDebuggerUrl,
    `(async () => (await globalThis.__featherAgent.executeAction({
       name: 'navigate',
       args: { panelId: ${view.panelId}, url: ${JSON.stringify(view.url)} },
     })))()`,
  );
}

console.log(
  JSON.stringify(
    {
      pass: failed.length === 0,
      failures: failed,
      panelId: view.panelId,
      target: `${covered.label} (covered by ${covered.covering})`,
      dom: byDom?.ok ? byDom.via : byDom?.error,
      real: String(byReal?.error || '').slice(0, 120),
    },
    null,
    2,
  ),
);

process.exitCode = failed.length === 0 ? 0 : 1;
