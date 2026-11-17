// The agent's loop, inside Feather's right-hand dock.
//
// Mirrors sidepanel.js from the Chrome extension: one action per round trip,
// observations diffed against the previous one, approvals on the panel side.
// It differs in two ways: the target is a Feather panel (not a browser tab),
// and the tool surface includes app commands (open/focus/navigate panels).

import { call, onPanels } from './host.js';
import { executeJ } from './exec.js';
import { observation as buildObservation } from './lib/observe.js';

const SETTLE_MS = 220;

const DEFAULTS = {
  backendUrl: 'http://127.0.0.1:8787',
  token: '',
  requireApproval: true,
};

// Same list as the extension. Only labelled actions prompt; a canvas click has
// no label to read, and a prompt that never says anything new gets dismissed.
const CONSEQUENTIAL =
  /\b(send|submit|publish|post|delete|remove|purchase|buy|order|checkout|pay|confirm|accept|agree|allow|install|subscribe|unsubscribe|log ?out|sign ?out|cancel|book|reserve|invite|share|save|create|place ?bet)\b/i;

const $ = (id) => document.getElementById(id);

const state = {
  settings: { ...DEFAULTS },
  panels: [],
  accounts: [],
  panelId: 0,
  // One baseline per panel: a diff is only meaningful against the same view.
  obsByPanel: new Map(),
  versionByPanel: new Map(),
  running: false,
  stop: false,
  ctrl: null,
  queued: null,
  conversationId: null,
  pendingShot: null,
};

/* -------------------------------------------------------------------- api */

function baseUrl() {
  return String(state.settings.backendUrl || '').replace(/\/+$/, '');
}

async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method,
      signal,
      headers: {
        'content-type': 'application/json',
        'x-copilot-token': state.settings.token,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error(`Cannot reach the backend at ${baseUrl()}. Is it running?`);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error(
        'The backend rejected the pairing token. Open Settings (gear) and paste the token the server printed.',
      );
    }
    throw Object.assign(new Error(data.error || `Backend returned ${res.status}`), {
      // Code, not prose: callers must not pattern-match an error message that a
      // later wording change can break.
      code: data.code,
    });
  }
  return data;
}

/* ---------------------------------------------------------------- render */

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function renderMarkdown(text) {
  const blocks = [];
  let src = escapeHtml(text).replace(/```(\w*)\n?([\s\S]*?)```/g, (_m, _l, code) => {
    blocks.push(`<pre><code>${code.replace(/\n$/, '')}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });

  src = src
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noreferrer">$2</a>')
    .replace(/^[-*] (.+)$/gm, '<li>$1</li>');

  const out = [];
  for (const chunk of src.split(/\n{2,}/)) {
    if (/^\u0000\d+\u0000$/.test(chunk.trim())) out.push(chunk.trim());
    else if (/^<li>/.test(chunk.trim())) out.push(`<ul>${chunk}</ul>`);
    else if (chunk.trim()) out.push(`<p>${chunk.replace(/\n/g, '<br>')}</p>`);
  }
  return out.join('').replace(/\u0000(\d+)\u0000/g, (_m, i) => blocks[Number(i)]);
}

function hideEmpty() {
  $('empty')?.remove();
}

function scrollDown() {
  const feed = $('feed');
  feed.scrollTop = feed.scrollHeight;
}

function addMsg(kind, text) {
  hideEmpty();
  const el = document.createElement('div');
  el.className = `msg ${kind}`;
  el.innerHTML = renderMarkdown(text);
  $('feed').appendChild(el);
  scrollDown();
}

function addShot(dataUrl) {
  const img = document.createElement('img');
  img.className = 'shot';
  img.src = dataUrl;
  $('feed').appendChild(img);
  scrollDown();
}

function addToolCard(name, args = {}) {
  hideEmpty();
  const el = document.createElement('div');
  el.className = 'tool';
  const argText = Object.entries(args)
    .filter(([k]) => k !== 'observationVersion' && k !== 'panelId')
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' ');
  el.innerHTML =
    `<span class="name">${escapeHtml(name)}</span>` +
    `<span class="args">${escapeHtml(argText.slice(0, 80))}</span>` +
    `<span class="res">…</span>`;
  $('feed').appendChild(el);
  scrollDown();

  return {
    done: (status = 'ok') => {
      el.querySelector('.res').textContent = status;
    },
    fail: (status = 'failed') => {
      el.classList.add('failed');
      el.querySelector('.res').textContent = status;
    },
  };
}

function askApproval(reason, callText) {
  hideEmpty();
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'approval';
    el.innerHTML = `
      <div class="a-title">Approval needed</div>
      <div class="a-body">${escapeHtml(callText)}<br><br>${escapeHtml(reason)}</div>
      <div class="a-actions">
        <button class="ok">Do it</button>
        <button class="no">Skip</button>
      </div>`;
    el.querySelector('.ok').onclick = () => {
      el.remove();
      resolve(true);
    };
    el.querySelector('.no').onclick = () => {
      el.remove();
      resolve(false);
    };
    $('feed').appendChild(el);
    scrollDown();
  });
}

/* --------------------------------------------------------------- panels */

function renderPanels() {
  const select = $('panelSelect');
  const selected = state.panelId;

  select.innerHTML = '';
  if (!state.panels.length) {
    const opt = document.createElement('option');
    opt.textContent = 'No panels open';
    opt.value = '';
    select.appendChild(opt);
    select.disabled = true;
    return;
  }

  select.disabled = false;
  for (const panel of state.panels) {
    const opt = document.createElement('option');
    opt.value = String(panel.panelId);
    opt.textContent = `${panel.label} · ${panel.site || 'web'}`;
    if (panel.panelId === selected) opt.selected = true;
    select.appendChild(opt);
  }
}

function selectPanel(panelId) {
  state.panelId = Number(panelId) || 0;
  // Switching the view does not discard other panels' baselines: the agent may
  // come back to them later in the same task.
  renderPanels();
}

/* ---------------------------------------------------------- observation */

function panelListText() {
  if (!state.panels.length) return 'PANELS: none open.';
  return (
    'PANELS: ' +
    state.panels
      .map((p) => `${p.panelId} "${p.label}" ${p.site}${p.focused ? ' (focused)' : ''}`)
      .join(' | ')
  );
}

async function ensureAccounts() {
  if (state.accounts.length) return;
  try {
    const list = await call('list_accounts');
    state.accounts = Array.isArray(list) ? list : [];
  } catch {
    /* the accounts line is helpful, not required */
  }
}

/**
 * The configured profiles, so "the vector account" resolves to an id without
 * the agent having to guess or ask. Phone numbers are deliberately omitted.
 */
function accountsLine() {
  const usable = state.accounts.filter((a) => a.enabled !== false);
  if (!usable.length) return 'ACCOUNTS: none configured.';
  return (
    'ACCOUNTS: ' + usable.map((a) => `${a.id} "${a.label}" ${a.site}`).join(' | ')
  );
}

/** Deck settings, so the agent knows whether scrolling one panel moves them all. */
function settingsLine(settings) {
  if (!settings) return '';
  const on = (v) => (v ? 'on' : 'off');
  return (
    `SETTINGS: sync_scroll=${on(settings.syncScroll)} auto_login=${on(settings.autoLogin)} ` +
    `auto_rebet=${on(settings.autoRebet)} direct_bet=${on(settings.directBet)} ` +
    `min_stake=${settings.minStake} max_stake=${settings.maxStake}`
  );
}

async function observe(panelId, full = true) {
  if (!panelId) throw new Error('No panel is selected.');
  const out = await executeJ('inspect_page', { full }, panelId);
  if (!out?.snapshot) throw new Error('The page returned no observation.');

  const result = buildObservation(out.snapshot, state.obsByPanel.get(panelId) || null);
  state.obsByPanel.set(panelId, result.state);
  state.versionByPanel.set(panelId, out.snapshot.version);

  const panel = state.panels.find((p) => p.panelId === panelId);
  let head = `PANEL: ${panelId} "${panel?.label || 'view'}" (${panel?.site || 'web'})\n`;

  // The account list is stable across a task, so it only rides on the full
  // observation; diffs stay small and the model still has it in history.
  if (full) {
    await ensureAccounts();
    head += `${accountsLine()}\n`;
    const settings = await call('settings').catch(() => null);
    if (settings) head += `${settingsLine(settings)}\n`;
  }

  return head + panelListText() + '\n\n' + result.text;
}

/** Observe a panel without changing the one the user has selected. */
async function readPanel(panelId, full) {
  return observe(panelId, full === true);
}

/** Compact view of every panel, so the model can compare views cheaply. */
async function surveyPanels() {
  const rows = [];
  for (const panel of state.panels) {
    try {
      const out = await executeJ('inspect_page', { full: false }, panel.panelId);
      const snap = out.snapshot || {};
      rows.push({
        panelId: panel.panelId,
        label: panel.label,
        site: panel.site,
        url: snap.url,
        title: snap.title,
        match: snap.match || '',
        elements: (snap.elements || []).slice(0, 10).map((e) => `${e.ref} ${e.role} "${e.name}"`),
      });
    } catch (err) {
      rows.push({ panelId: panel.panelId, label: panel.label, error: err.message });
    }
  }
  return { ok: true, panels: rows };
}

/* -------------------------------------------------------------- actions */

async function riskOf(name, args) {
  if (name === 'navigate' && CONSEQUENTIAL.test(String(args.url || ''))) {
    return `Navigate to ${args.url}`;
  }
  if (name === 'type_text' && args.submit) return 'Type and press Enter, which may submit the form.';

  // The HUD binds bare keys: 2/5 press Place Bet, 3/6 press Confirm, n/m run the
  // whole sequence. There is no label to inspect, so "press 3" — a confirmed
  // bet — would otherwise pass with no prompt at all.
  if (name === 'press_key') {
    const keys = String(args.keys || '').trim().toLowerCase();
    if (/^([2356]|n|m)$/.test(keys)) {
      try {
        const info = await executeJ('page_info', {}, Number(args.panelId) || state.panelId);
        if (info?.hud) {
          const effect = {
            2: 'press Place Bet',
            5: 'press Place Bet',
            3: 'confirm the payment',
            6: 'confirm the payment',
            n: 'place the bet and, with auto-confirm on, pay it',
            m: 'place the bet and, with auto-confirm on, pay it',
          }[keys];
          return `Press "${keys}" on the SportyBet HUD, which would ${effect}.`;
        }
      } catch {
        /* probing is best effort */
      }
    }
  }

  // Only labelled element actions can be judged; canvas clicks do not prompt.
  const ref = name === 'drag' ? args.from_ref : name === 'click_element' ? args.ref : null;
  if (!ref) return null;

  try {
    const probe = await executeJ('describe', { ref }, Number(args.panelId) || state.panelId);
    const info = probe?.info;
    if (!info) return null;
    const target = `${info.role} "${info.name}"${info.href ? ` → ${info.href}` : ''}`;
    if (CONSEQUENTIAL.test(info.name) || CONSEQUENTIAL.test(info.href || '')) {
      return `${name === 'drag' ? 'Dragging this looks consequential' : 'This looks consequential'}: ${target}`;
    }
  } catch {
    /* probing is best effort */
  }
  return null;
}

async function executeAction(action) {
  const { name, args = {} } = action;
  const requested = Number(args.panelId) || state.panelId;

  // Skills live on the server; load the body or a reference on demand.
  if (name === 'use_skill' || name === 'read_skill') {
    const card = addToolCard(name, args);
    try {
      const out = await api('/api/skill', {
        method: 'POST',
        body: { name: args.name, file: name === 'read_skill' ? args.file || '' : '' },
      });
      card.done(name === 'use_skill' ? 'loaded' : out.file);
      return { ok: true, ...out };
    } catch (err) {
      card.fail(err.message);
      return { ok: false, error: err.message };
    }
  }

  // Reads that return an observation instead of touching the page.
  if (name === 'read_panel') {
    const card = addToolCard(name, args);
    try {
      const text = await readPanel(requested, args.full);
      card.done('read');
      return { ok: true, panelId: requested, observation: text };
    } catch (err) {
      card.fail(err.message);
      return { ok: false, error: err.message };
    }
  }

  if (name === 'survey_panels') {
    const card = addToolCard(name, args);
    try {
      const out = await surveyPanels();
      card.done(`${out.panels.length} views`);
      return out;
    } catch (err) {
      card.fail(err.message);
      return { ok: false, error: err.message };
    }
  }

  if (state.settings.requireApproval) {
    const reason = await riskOf(name, args);
    if (reason) {
      const callText = `${name}(${Object.entries(args)
        .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
        .join(', ')})`;
      const approved = await askApproval(reason, callText);
      if (!approved) {
        addToolCard(name, args).fail('declined');
        return { ok: false, error: 'The user declined this action. Do not retry it.' };
      }
    }
  }

  const card = addToolCard(name, args);

  try {
    const out = await executeJ(
      name,
      { ...args, observationVersion: state.versionByPanel.get(requested) },
      requested,
    );

    if (out?.dataUrl) {
      addShot(out.dataUrl);
      const [meta, base64] = String(out.dataUrl).split(',');
      state.pendingShot = {
        mime: /data:([^;]+)/.exec(meta)?.[1] || 'image/jpeg',
        data: base64,
      };
      card.done('captured');
      const vp = out.viewport;
      return {
        ok: true,
        note: vp
          ? `Screenshot attached in the next observation. It is ${vp.dpr}x the ${vp.w}x${vp.h} CSS viewport; pass image pixels to click_at with from_image=true.`
          : 'Screenshot attached in the next observation.',
      };
    }

    if (out && out.ok === false) {
      card.fail(out.error || 'failed');
      return out;
    }

    card.done(out?.via ? `ok (${out.via})` : out?.selected ? `ok "${out.selected}"` : 'ok');
    return out ?? { ok: true };
  } catch (err) {
    card.fail(err.message);
    return { ok: false, error: err.message };
  }
}

/* ------------------------------------------------------------------ loop */

async function runTask(message, fresh = false) {
  if (!state.panelId) {
    addMsg('error', 'Open a panel first (or use “Open” in settings).');
    return;
  }

  state.running = true;
  state.stop = false;
  state.ctrl = new AbortController();
  const signal = state.ctrl.signal;
  updateBusy();

  try {
    addMsg('user', message);

    // A follow-up keeps the conversation: "you had to zoom out" only means
    // something next to the task that just ran out of steps. Starting fresh is
    // explicit (the + button), not the default.
    const continuing = !fresh && Boolean(state.conversationId);
    if (!continuing) {
      state.obsByPanel.clear();
      state.versionByPanel.clear();
    }

    const observation = await observe(state.panelId, true);

    let reply;
    try {
      reply = await api(continuing ? '/api/message' : '/api/turn', {
        method: 'POST',
        signal,
        body: {
          message,
          observation,
          surface: 'feather',
          ...(continuing ? { conversationId: state.conversationId } : {}),
        },
      });
    } catch (err) {
      // The server pruned the conversation (or restarted). Start over rather
      // than failing the instruction.
      if (continuing && err.code === 'unknown_conversation') {
        state.conversationId = null;
        state.obsByPanel.clear();
        state.versionByPanel.clear();
        reply = await api('/api/turn', {
          method: 'POST',
          signal,
          body: { message, observation, surface: 'feather' },
        });
      } else {
        throw err;
      }
    }
    state.conversationId = reply.conversationId || state.conversationId;

    // No step cap: the run ends when the model finishes, you stop it, or the
    // server sees the same action three times in a row.
    for (;;) {
      if (state.stop) break;
      if (reply.text) addMsg('assistant', reply.text);
      if (reply.notice) addMsg('note', reply.notice);
      if (reply.rejected) addMsg('note', `Rejected that action: ${reply.rejected}`);
      if (reply.done) break;

      if (reply.retry) {
        reply = await api('/api/step', {
          method: 'POST',
          signal,
          body: { conversationId: state.conversationId, observation: await observe(state.panelId, false) },
        });
        continue;
      }

      if (!reply.action) break;
      if (reply.action.name === 'finish_task') {
        addMsg('assistant', reply.action.args?.summary || 'Done.');
        break;
      }

      const result = await executeAction(reply.action);
      await new Promise((r) => setTimeout(r, SETTLE_MS));

      // Observe the panel the action targeted, not just the selected one: that
      // is what makes a single agent usable across several views.
      const acted =
        reply.action.name === 'open_panel' || reply.action.name === 'close_panel'
          ? state.panelId
          : Number(reply.action.args?.panelId) || state.panelId;

      let observation;
      try {
        observation = await observe(acted, false);
      } catch (err) {
        state.obsByPanel.delete(acted);
        observation = `[The page could not be read after the action: ${err.message}]`;
      }

      const shot = state.pendingShot;
      state.pendingShot = null;

      reply = await api('/api/step', {
        method: 'POST',
        signal,
        body: {
          conversationId: state.conversationId,
          actionResult: result,
          observation,
          ...(shot ? { image: shot } : {}),
        },
      });
    }

    if (state.stop) addMsg('note', 'Stopped. Send another instruction whenever you are ready.');
  } catch (err) {
    if (err?.name === 'AbortError') {
      addMsg('note', 'Stopped.');
    } else {
      addMsg('error', err.message || String(err));
    }
  } finally {
    state.running = false;
    state.ctrl = null;
    updateBusy();

    // A message typed during the run goes out as soon as it has stopped.
    const queued = state.queued;
    state.queued = null;
    if (queued) setTimeout(() => runTask(queued), 0);
  }
}

function updateBusy() {
  $('btnStop').classList.toggle('hidden', !state.running);
  // The composer stays usable while a run is going: typing is how you redirect
  // the agent mid-task, so disabling the box would remove the only voice you
  // have until it finishes.
  $('send').disabled = false;
  $('input').disabled = false;
}

function requestStop() {
  state.stop = true;
  state.ctrl?.abort();
}

/* --------------------------------------------------------------- settings */

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem('featherAgent.settings') || '{}');
    state.settings = { ...DEFAULTS, ...saved };
  } catch {
    state.settings = { ...DEFAULTS };
  }
  $('backendUrl').value = state.settings.backendUrl;
  $('token').value = state.settings.token;
  $('requireApproval').checked = state.settings.requireApproval;
}

/**
 * config.json (gitignored) lets the panel come up already paired, so the first
 * instruction does not fail on a 401. Saved settings still win: this only fills
 * the gap when nothing has been stored yet.
 */
async function seedFromConfig() {
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem('featherAgent.settings') || 'null');
  } catch {
    stored = null;
  }
  if (stored?.token) return;
  try {
    const res = await fetch('config.json', { cache: 'no-store' });
    if (!res.ok) return;
    const cfg = await res.json();
    state.settings = { ...state.settings, ...cfg };
    localStorage.setItem('featherAgent.settings', JSON.stringify(state.settings));
    $('backendUrl').value = state.settings.backendUrl;
    $('token').value = state.settings.token;
  } catch {
    /* no config file: the settings form is enough */
  }
}

function saveSettings() {
  state.settings = {
    backendUrl: $('backendUrl').value.trim() || DEFAULTS.backendUrl,
    token: $('token').value.trim(),
    requireApproval: $('requireApproval').checked,
  };
  localStorage.setItem('featherAgent.settings', JSON.stringify(state.settings));
  $('statusLine').textContent = 'Saved.';
}

async function testConnection() {
  const line = $('statusLine');
  line.textContent = 'Checking…';
  try {
    const health = await api('/api/health');
    const keyNote = health.hasKey ? '' : ' — no API key on the backend (see server/.env)';
    line.textContent = `${health.provider} / ${health.model}${keyNote}`;
  } catch (err) {
    line.textContent = err.message;
  }
}

async function openUrl() {
  const url = $('openUrl').value.trim();
  if (!/^https?:\/\//i.test(url)) {
    $('statusLine').textContent = 'Enter an http(s) URL.';
    return;
  }
  await call('open_panel', { url });
  $('openUrl').value = '';
  $('statusLine').textContent = 'Opening…';
}

async function newTask() {
  if (state.conversationId) {
    await fetch(`${baseUrl()}/api/conversation/${state.conversationId}`, {
      method: 'DELETE',
      headers: { 'x-copilot-token': state.settings.token },
    }).catch(() => {});
    state.conversationId = null;
  }
  state.obsByPanel.clear();
  state.versionByPanel.clear();
  addMsg('note', 'New task. The agent no longer has the previous conversation.');
}

/* ------------------------------------------------------------------ init */

function init() {
  loadSettings();
  renderPanels();
  seedFromConfig().catch(() => {});

  onPanels((panels) => {
    state.panels = panels;
    if (!state.panelId || !panels.some((p) => p.panelId === state.panelId)) {
      const focused = panels.find((p) => p.focused) || panels[0];
      state.panelId = focused?.panelId || 0;
    }
    renderPanels();
  });

  $('panelSelect').addEventListener('change', (e) => selectPanel(e.target.value));
  $('btnNew').addEventListener('click', () => newTask().catch(() => {}));
  $('btnSettings').addEventListener('click', () => $('settings').classList.toggle('hidden'));
  $('btnSave').addEventListener('click', saveSettings);
  $('btnTest').addEventListener('click', testConnection);
  $('btnOpen').addEventListener('click', () => openUrl().catch((err) => ($('statusLine').textContent = err.message)));

  $('input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  });
  $('btnStop').addEventListener('click', requestStop);
  $('send').addEventListener('click', submit);

  // Ask the host for the panel list once the bridge is live.
  call('panels').then((panels) => {
    state.panels = panels || [];
    if (!state.panelId && state.panels.length) state.panelId = state.panels[0].panelId;
    renderPanels();
  }).catch(() => {});
}

function submit() {
  const input = $('input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';

  if (state.running) {
    // Interrupt and redirect. The new instruction continues the same
    // conversation, so the agent still knows what it was doing.
    state.queued = text;
    addMsg('note', 'Stopping, then sending your message…');
    requestStop();
    return;
  }

  runTask(text);
}

init();
