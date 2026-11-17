// Proves the Stop button and interrupt-by-typing work in the real panel.
// Requires FEATHER_CDP_PORT (BrowserFlags in SportlyWorkspace.cpp).
//
//   node test/stop-check.mjs
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PORT = process.env.FEATHER_CDP_PORT || '9222';

async function loadPlaywright() {
  try {
    return await import('patchright');
  } catch {
    /* noop */
  }
  const root = join(process.env.USERPROFILE || '', '.vscode', 'extensions');
  for (const d of existsSync(root) ? readdirSync(root) : []) {
    const c = join(root, d, 'standalone', 'node_modules', 'patchright', 'index.js');
    if (existsSync(c)) return import(pathToFileURL(c).href);
  }
  throw new Error('patchright not found');
}

const pw = await loadPlaywright();
const chromium = pw.chromium || pw.default?.chromium;
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
const panel = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('feather.agent'));
if (!panel) {
  console.error('agent panel not found');
  process.exit(1);
}

const say = (text) =>
  panel.evaluate((t) => {
    const input = document.getElementById('input');
    input.value = t;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('send').click();
  }, text);

const stopVisible = () => panel.evaluate(() => !document.getElementById('btnStop').classList.contains('hidden'));
const feedText = () => panel.evaluate(() => document.getElementById('feed').innerText);

// 1. Start a long, read-only task.
await say('survey every panel, then read each one in full and list what each is showing');
await new Promise((r) => setTimeout(r, 4000));
const running = await stopVisible();

// 2. Interrupt by typing: this must stop the run and queue the new message.
await say('never mind, just tell me which panel is focused');
await new Promise((r) => setTimeout(r, 3000));
const queuedNote = /stopping, then sending/i.test(await feedText());

await new Promise((r) => setTimeout(r, 12000));
const feed = await feedText();
const stopped = /stopped/i.test(feed);
const finished = !(await stopVisible());

const result = {
  stopButtonVisibleWhileRunning: running,
  queuedNoteShown: queuedNote,
  stopped,
  finished,
  tail: feed.slice(-400),
};
console.log(JSON.stringify(result, null, 2));

await browser.close().catch(() => {});
process.exitCode = running && queuedNote && (stopped || finished) ? 0 : 1;
