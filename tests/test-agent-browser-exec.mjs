import assert from 'node:assert/strict';

let listener;
const requests = [];
globalThis.window = { chrome: { webview: {
  addEventListener(_name, fn) { listener = fn; },
  postMessage(message) {
    requests.push(message);
    const args = JSON.parse(message.args);
    const data = args.command[0] === 'snapshot' ? { snapshot: '- button "Continue" [ref=e1]' } : { url: 'https://example.com/' };
    queueMicrotask(() => listener({ data: { type: 'agent:result', id: message.id, ok: true,
      result: { output: JSON.stringify({ success: true, data }) } } }));
  },
} } };

const { executeJ } = await import('../agent-panel/exec.js');
const observed = await executeJ('browser_snapshot', {}, 7);
assert.match(observed.snapshot, /Continue/);
assert.deepEqual(JSON.parse(requests[0].args).command, ['snapshot', '-c']);
assert.equal(JSON.parse(requests[0].args).panelId, 7);
await executeJ('browser_open', { url: 'https://example.com/' }, 7);
assert.deepEqual(JSON.parse(requests[1].args).command, ['open', 'https://example.com/']);
await executeJ('browser_click', { ref: '@e1' }, 7);
assert.deepEqual(JSON.parse(requests[2].args).command, ['click', '@e1']);
await executeJ('browser_click_text', { text: 'Chelsea (imagin)' }, 7);
assert.deepEqual(JSON.parse(requests[3].args).command, ['find', 'text', 'Chelsea (imagin)', 'click']);
console.log('agent-browser executor adapter passed.');
