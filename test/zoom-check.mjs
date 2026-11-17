// Drives the real agent panel through CDP to prove the agent can zoom.
//
// Requires the app to be running with FEATHER_CDP_PORT set (see BrowserFlags
// in SportlyWorkspace.cpp). This types into the panel's own composer and clicks
// its own Send button, so it tests the same path a person uses.
//
//   node test/zoom-check.mjs "zoom out the focused panel to about 60 percent"
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PORT = process.env.FEATHER_CDP_PORT || '9222';
const INSTRUCTION = process.argv[2] || 'zoom out the focused panel to about 60 percent and do not click anything else';

async function loadPlaywright() {
  try {
    return await import('patchright');
  } catch {
    /* not top level */
  }
  const extRoot = join(process.env.USERPROFILE || '', '.vscode', 'extensions');
  for (const dir of existsSync(extRoot) ? readdirSync(extRoot) : []) {
    const candidate = join(extRoot, dir, 'standalone', 'node_modules', 'patchright', 'index.js');
    if (existsSync(candidate)) return import(pathToFileURL(candidate).href);
  }
  throw new Error('patchright not found');
}

const pw = await loadPlaywright();
const chromium = pw.chromium || pw.default?.chromium;

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
const pages = browser.contexts().flatMap((c) => c.pages());
const panel = pages.find((p) => p.url().includes('feather.agent'));

if (!panel) {
  console.error('agent panel not found. pages:', pages.map((p) => p.url()).join(', '));
  process.exit(1);
}

const logBefore = readFileSync(join(ROOT, 'feather_debug.log'), 'utf8');

await panel.evaluate((text) => {
  const input = document.getElementById('input');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('send').click();
}, INSTRUCTION);

console.log('sent:', INSTRUCTION);

// Wait for the host to execute a zoom, then report.
const deadline = Date.now() + 60000;
let zoomLine = null;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 1500));
  const log = readFileSync(join(ROOT, 'feather_debug.log'), 'utf8');
  const fresh = log.slice(logBefore.length);
  const match = fresh.match(/AgentHost: tool set_zoom\{[^}]*\}/);
  if (match) {
    zoomLine = match[0];
    break;
  }
}

const log = readFileSync(join(ROOT, 'feather_debug.log'), 'utf8');
const fresh = log.slice(logBefore.length);
const calls = [...fresh.matchAll(/AgentHost: tool ([a-z_]+)/g)].map((m) => m[1]);

console.log(JSON.stringify({ sawSetZoom: Boolean(zoomLine), zoomLine, toolsCalled: [...new Set(calls)] }, null, 2));

await browser.close().catch(() => {});
process.exitCode = zoomLine ? 0 : 1;
