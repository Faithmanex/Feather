// Does the composer remember what you typed?
//
// Drives the real dock over CDP and dispatches the same KeyboardEvents a person
// would: ArrowUp walks back through previous instructions, ArrowDown walks
// forward and lands on the draft that was being typed. History survives a reload
// because it is kept in localStorage.
//
//   FEATHER_CDP_PORT=9222 node test/history-check.mjs
const PORT = process.env.FEATHER_CDP_PORT || 9222;
const BASE = `http://127.0.0.1:${PORT}`;

const targets = await fetch(`${BASE}/json/list`).then((r) => r.json());

function evaluate(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('timed out'));
    }, 20000);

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
  `(() => {
    const agent = globalThis.__featherAgent;
    const input = document.getElementById('input');
    if (!agent || !input) return { error: 'no composer, or the dock did not expose __featherAgent' };

    // A known history, so this does not depend on what was typed before.
    agent.state.history = ['first instruction', 'second instruction', 'third instruction'];
    agent.state.historyAt = -1;
    agent.state.historyDraft = '';

    const press = (key) => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      return input.value;
    };

    input.value = 'a draft';
    input.setSelectionRange(input.value.length, input.value.length);

    const up1 = press('ArrowUp');
    const up2 = press('ArrowUp');
    const up3 = press('ArrowUp');
    const up4 = press('ArrowUp');
    const down1 = press('ArrowDown');
    const down2 = press('ArrowDown');
    const down3 = press('ArrowDown');

    // Caret below the first line must keep ArrowUp for editing.
    input.value = 'line one\\nline two';
    const caret = input.value.indexOf('two') + 1;
    input.setSelectionRange(caret, caret);
    const midUp = press('ArrowUp');

    // And a submitted line becomes history.
    input.value = '';
    agent.state.history = [];
    agent.state.historyAt = -1;
    input.value = 'remember me';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const remembered = agent.state.history.slice(-1)[0];

    const stored = (() => {
      try { return JSON.parse(localStorage.getItem('feather.promptHistory') || '[]').slice(-1)[0]; }
      catch { return null; }
    })();

    return { up1, up2, up3, up4, down1, down2, down3, midUp, remembered, stored };
  })()`,
);

const failed = [];
const check = (name, cond, detail) => {
  if (!cond) failed.push(`${name}${detail !== undefined ? `: ${JSON.stringify(detail)}` : ''}`);
};

if (report.error) {
  console.log(JSON.stringify({ pass: false, failures: [report.error] }, null, 2));
  process.exit(1);
}

check('Up recalls the last instruction', report.up1 === 'third instruction', report.up1);
check('Up again goes further back', report.up2 === 'second instruction', report.up2);
check('Up reaches the oldest', report.up3 === 'first instruction', report.up3);
check('Up at the oldest stays put', report.up4 === 'first instruction', report.up4);
check('Down comes forward', report.down1 === 'second instruction', report.down1);
check('Down again', report.down2 === 'third instruction', report.down2);
check('Down restores the draft you were typing', report.down3 === 'a draft', report.down3);
check('the arrows still edit text in the middle', report.midUp === 'line one\nline two', report.midUp);
check('sending remembers the instruction', report.remembered === 'remember me', report.remembered);
check('history survives a reload (localStorage)', report.stored === 'remember me', report.stored);

console.log(
  JSON.stringify(
    {
      pass: failed.length === 0,
      failures: failed,
      recalled: [report.up1, report.up2, report.up3],
      forward: [report.down1, report.down2, report.down3],
    },
    null,
    2,
  ),
);

process.exitCode = failed.length === 0 ? 0 : 1;
