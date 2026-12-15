import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const skillText = readFileSync(
  fileURLToPath(new URL('../agent-panel/skills/feather/SKILL.md', import.meta.url)),
  'utf8',
);
globalThis.fetch = async (url) => {
  assert.match(String(url), /agent-panel\/skills\/feather\/SKILL\.md$/);
  return { ok: true, text: async () => skillText };
};

let listener;
let lastRequest;
let providerReply;
globalThis.window = {
  chrome: { webview: {
    addEventListener(_name, fn) { listener = fn; },
    postMessage(request) {
      lastRequest = request;
      const reply = Array.isArray(providerReply) ? providerReply.shift() : providerReply;
      queueMicrotask(() => listener({ data: {
        type: 'agent:result', id: request.id, ok: true,
        result: { status: 200, body: JSON.stringify(reply) },
      } }));
    },
  } },
};

const { providerTurn, providerStep, resetProviderTask, isSupportedAction, MODELS } =
  await import('../agent-panel/provider.js');

const decision = JSON.stringify({ text: 'Opening the view.', done: false,
  action: { name: 'open_panel', args: { url: 'https://example.com' } } });
const replies = {
  openai: { output: [{ type: 'message', content: [{ type: 'output_text', text: decision }] }] },
  deepseek: { choices: [{ message: { content: decision } }] },
  gemini: { candidates: [{ content: { parts: [{ text: decision }] } }] },
  claude: { content: [{ type: 'text', text: decision }] },
};

for (const provider of Object.keys(replies)) {
  resetProviderTask();
  providerReply = replies[provider];
  const settings = { provider, model: MODELS[provider] };
  const first = await providerTurn(settings, 'Open example.com', 'PANELS: none', false);
  assert.equal(first.action.name, 'open_panel');
  assert.equal(first.done, false);
  const body = JSON.parse(JSON.parse(lastRequest.args).body);
  assert.equal(lastRequest.tool, 'ai_request');
  assert.equal(provider === 'openai' ? body.input[0].content.includes('Open example.com') :
    provider === 'gemini' ? body.contents[0].parts[0].text.includes('Open example.com') :
    provider === 'claude' ? body.messages[0].content.includes('Open example.com') :
      body.messages[1].content.includes('Open example.com'), true);
  const system = provider === 'openai' ? body.instructions
    : provider === 'gemini' ? body.systemInstruction.parts[0].text
    : provider === 'claude' ? body.system
    : body.messages[0].content;
  assert.match(system, /PLATFORM SKILL — feather/);
  assert.match(system, /https:\/\/www\.betano\.ng\//);
  assert.match(system, /set_zoom.*factor/s);
  assert.match(system, /Proxy support/);

  providerReply = provider === 'openai'
    ? { output: [{ type: 'message', content: [{ type: 'output_text', text: '{"text":"Done.","done":true,"action":null}' }] }] }
    : provider === 'gemini'
    ? { candidates: [{ content: { parts: [{ text: '{"text":"Done.","done":true,"action":null}' }] } }] }
    : provider === 'claude'
      ? { content: [{ type: 'text', text: '{"text":"Done.","done":true,"action":null}' }] }
      : { choices: [{ message: { content: '{"text":"Done.","done":true,"action":null}' } }] };
  const second = await providerStep(settings, { ok: true }, 'PAGE: Example');
  assert.equal(second.done, true);
}

for (const provider of Object.keys(replies)) {
  providerReply = replies[provider];
  await providerTurn({ provider, model: MODELS[provider], reasoningEffort: 'high' },
    'Check reasoning', 'PANELS: none', false);
  const body = JSON.parse(JSON.parse(lastRequest.args).body);
  if (provider === 'openai') assert.equal(body.reasoning.effort, 'high');
  if (provider === 'gemini') assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'high');
  if (provider === 'claude') assert.equal(body.output_config.effort, 'high');
  if (provider === 'deepseek') assert.equal(body.reasoning_effort, 'high');
}

assert.equal(isSupportedAction('place_bet'), false);
assert.equal(isSupportedAction('capture_screenshot'), false);
assert.equal(isSupportedAction('list_live_fixtures'), false);
assert.equal(isSupportedAction('navigate'), false);
assert.equal(isSupportedAction('browser_snapshot'), true);
assert.equal(isSupportedAction('browser_click'), true);
assert.equal(isSupportedAction('browser_select'), true);
assert.equal(isSupportedAction('browser_click_text'), true);
assert.equal(isSupportedAction('use_skill'), true);
assert.equal(isSupportedAction('read_skill'), true);
assert.equal(isSupportedAction('set_setting'), true);
providerReply = [
  { choices: [{ message: { content: 'Opening the page.' } }] },
  { choices: [{ message: { content: '{"text":"Recovered","done":true,"action":null}' } }] },
];
const recovered = await providerTurn({ provider: 'deepseek', model: MODELS.deepseek },
  'Read the page', 'PANEL: 1', false);
assert.equal(recovered.text, 'Recovered');
assert.equal(recovered.done, true);
console.log('Agent provider adapters passed.');
