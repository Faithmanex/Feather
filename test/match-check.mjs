// Does a panel actually report the fixture it is on?
//
// Drives the running app over its debug port and asks each panel's page agent
// for a snapshot, the same object the observation is built from. Run the app
// with FEATHER_CDP_PORT=9222.
//
//   FEATHER_CDP_PORT=9222 node test/match-check.mjs
const PORT = process.env.FEATHER_CDP_PORT || 9222;
const BASE = `http://127.0.0.1:${PORT}`;

const targets = await fetch(`${BASE}/json/list`).then((r) => r.json());

function evaluate(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('timed out'));
    }, 8000);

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

const rows = [];
for (const target of targets) {
  if (target.type !== 'page' || !target.webSocketDebuggerUrl) continue;

  let info;
  try {
    info = await evaluate(
      target.webSocketDebuggerUrl,
      `({
        url: location.href,
        // MATCH is Feather's knowledge of the site, so it comes from the
        // sportsbook bundle; the shared page agent no longer names fixtures.
        match: (typeof __sb !== 'undefined' && typeof __sb.fixture === 'function') ? __sb.fixture() : null,
        hud: !!document.querySelector('[id^="sbfb-"]'),
        confirmSheet: !!document.querySelector('[data-op=betslip-confirm-wrap]'),
      })`,
    );
  } catch (err) {
    rows.push({ title: target.title, error: err.message });
    continue;
  }

  rows.push({
    title: target.title,
    host: (() => {
      try {
        return new URL(info.url).host;
      } catch {
        return info.url;
      }
    })(),
    match: info.match ?? '(no page agent)',
    hud: info.hud,
    confirmSheet: info.confirmSheet,
  });
}

console.log(JSON.stringify(rows, null, 2));

const sporty = rows.filter((r) => /sportybet/i.test(r.host || ''));
const named = sporty.filter((r) => r.match && r.match !== '(no page agent)' && r.match !== '');
const hudCount = sporty.filter((r) => r.hud).length;

console.log(
  JSON.stringify(
    {
      sportyPanels: sporty.length,
      namedFixtures: named.length,
      hudPanels: hudCount,
      pass: sporty.length === 0 || named.length > 0,
    },
    null,
    2,
  ),
);

process.exitCode = sporty.length === 0 || named.length > 0 ? 0 : 1;
