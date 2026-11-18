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
  // The view the agent last acted on. It is not a user choice and not a tab
  // selection: the agent works the whole workspace and names a panel per action.
  // The cursor only supplies a sensible default once it has chosen one.
  cursor: 0,
  // One baseline per panel: a diff is only meaningful against the same view.
  obsByPanel: new Map(),
  versionByPanel: new Map(),
  running: false,
  stop: false,
  ctrl: null,
  queued: null,
  conversationId: null,
  pendingShot: null,
  // Shell-style history for the composer. -1 means "editing a new line"; 0 is
  // the most recent entry. The draft is what was being typed before the first
  // ArrowUp, so browsing back and forward never loses it.
  history: [],
  historyAt: -1,
  historyDraft: '',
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

function renderViews() {
  const el = $('views');
  const count = state.panels.length;
  el.textContent = count ? `${count} view${count === 1 ? '' : 's'}` : 'no views';
  el.title = count
    ? 'The agent can act on any of them. There is no active tab.'
    : 'Open an account or a URL to give the agent something to work with.';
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

/**
 * Read one panel and keep that panel's diff baseline current.
 * Returns the formatted text only — the caller adds whichever header it needs.
 *
 * `fresh` asks for the whole view regardless of what was read before. The
 * workspace block needs it: a diff of a page nobody has seen in this task says
 * "no change" and nothing else, which is worse than useless for choosing which
 * view to work in.
 */
async function panelText(panelId, full, fresh = false) {
  if (!panelId) throw new Error('No panel is targeted. Pass panelId.');
  const out = await executeJ('inspect_page', { full }, panelId);
  if (!out?.snapshot) throw new Error('The page returned no observation.');

  const previous = fresh ? null : state.obsByPanel.get(panelId) || null;
  const result = buildObservation(out.snapshot, previous);
  state.obsByPanel.set(panelId, result.state);
  state.versionByPanel.set(panelId, out.snapshot.version);
  return result.text;
}

async function observe(panelId, full = true) {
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

  return head + panelListText() + '\n\n' + (await panelText(panelId, full));
}

/**
 * What a task starts from: every view at once.
 *
 * The dock used to observe whichever panel was in its dropdown, which made the
 * agent a per-tab assistant — it could only ever see the tab someone had picked
 * for it, and "set up 4 games" meant five read_panel calls before any work. One
 * compact block per view costs a moment once per instruction and lets it plan
 * across the whole workspace instead of guessing one tab at a time.
 */
async function workspaceObservation() {
  await ensureAccounts();
  const settings = await call('settings').catch(() => null);

  const out = [
    `WORKSPACE: ${state.panels.length} views. There is no active tab — every page tool takes a panelId.`,
    accountsLine(),
    settingsLine(settings),
    `PANELS: ${state.panels
      .map((p) => `${p.panelId} "${p.label}" ${p.site}${p.focused ? ' (focused)' : ''}`)
      .join(' | ')}`,
  ].filter(Boolean);

  for (const panel of state.panels) {
    try {
      const text = await panelText(panel.panelId, true, true);

      // The account's site and the page on screen are different facts: a
      // SportyBet account can be looking at Betano. Saying only the account site
      // here made the header lie about four views. Name both when they differ.
      const url = /^URL: (.+)$/m.exec(text)?.[1] || '';
      let host = '';
      try {
        host = new URL(url).host.replace(/^www\./, '');
      } catch {
        /* about:blank and friends */
      }
      const on = host && !host.toLowerCase().includes(String(panel.site || '').toLowerCase()) ? `, on ${host}` : '';

      out.push('');
      out.push(`#${panel.panelId} "${panel.label}" (${panel.site || 'web'}${on})`);

      // URL, TITLE, MATCH, scroll, viewport, then the first few controls. The
      // page text is what full observations cost most; skip it here.
      const lines = [];
      for (const line of text.split('\n')) {
        if (/^PAGE TEXT:/.test(line)) break;
        lines.push(line);
        if (lines.length >= 12) break;
      }
      for (const line of lines) out.push(`  ${line}`);
    } catch (err) {
      out.push('');
      out.push(`#${panel.panelId} "${panel.label}" (${panel.site || 'web'})`);
      out.push(`  could not be read: ${err.message}`);
    }
  }

  return out.join('\n');
}

/**
 * What the model sees after an action: the view that changed, or — when the
 * action was about the workspace itself (opening or closing a view) — the whole
 * workspace, which is now different.
 */
async function afterActionObservation(panelId) {
  if (panelId) {
    try {
      return await observe(panelId, false);
    } catch (err) {
      // A closed or crashed view is not a reason to abandon the run.
      if (!state.panels.some((p) => p.panelId === panelId)) return workspaceObservation();
      throw err;
    }
  }
  return workspaceObservation();
}

/** Observe a panel without changing anything else. */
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

      // The HUD's own state rides along. "Is this one already bound?" was
      // answered by reading each panel's whole text, which is most of the cost
      // of a session that touches four panels.
      let bet = {};
      try {
        const hud = await executeJ('panel_summary', {}, panel.panelId);
        if (hud?.hud) {
          bet = {
            hud: true,
            stage: hud.stage,
            bound: hud.bound || '',
            marketKey: hud.marketKey || '',
            stake: hud.stake,
            win: hud.win,
            confirmSheet: hud.confirmSheet,
          };
        } else {
          bet = { hud: false };
        }
      } catch {
        /* the HUD is optional; the row is still useful without it */
      }

      rows.push({
        panelId: panel.panelId,
        label: panel.label,
        site: panel.site,
        url: snap.url,
        title: snap.title,
        match: snap.match || '',
        elements: (snap.elements || []).slice(0, 10).map((e) => `${e.ref} ${e.role} "${e.name}"`),
        ...bet,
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
        const info = await executeJ('page_info', {}, resolvePanel(args));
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
    const probe = await executeJ('describe', { ref }, resolvePanel(args));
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

/**
 * Which panel an action is for.
 *
 * There is no selected tab. The model names a panel per action; the cursor is
 * only the last one it worked on, which makes "and now the stake" work without
 * repeating the id. With a single view open, that view is unambiguous.
 */
function resolvePanel(args = {}) {
  const named = Number(args.panelId);
  if (named && state.panels.some((p) => p.panelId === named)) return named;
  if (named) return named;
  if (state.cursor && state.panels.some((p) => p.panelId === state.cursor)) return state.cursor;
  if (state.panels.length === 1) return state.panels[0].panelId;
  return 0;
}

async function executeAction(action) {
  const { name, args = {} } = action;
  const requested = resolvePanel(args);
  // Remember where the work is happening, for the observation that follows.
  if (requested) state.cursor = requested;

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

    // inspect_page hands the model a snapshot with new refs. If the dock keeps
    // the older version, the next click on a ref the model just read is refused
    // as stale — the page is right and the bookkeeping is wrong.
    if (name === 'inspect_page' && out?.snapshot?.version && requested) {
      state.versionByPanel.set(requested, out.snapshot.version);
      if (out.snapshot.state) state.obsByPanel.set(requested, out.snapshot.state);
    }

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
  if (!state.panels.length) {
    addMsg('error', 'Open an account or a URL first — there is nothing for the agent to work with yet.');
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

    const observation = await workspaceObservation();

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
          body: { conversationId: state.conversationId, observation: await afterActionObservation(null) },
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

      // Observe the panel the action targeted, not "the" panel: a single agent
      // works several views, and the one that changed is the one worth reading.
      const acted =
        reply.action.name === 'open_panel' || reply.action.name === 'close_panel'
          ? 0
          : resolvePanel(reply.action.args || {});

      let observation;
      try {
        observation = await afterActionObservation(acted);
      } catch (err) {
        if (acted) state.obsByPanel.delete(acted);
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
  loadHistory();
  renderViews();
  seedFromConfig().catch(() => {});

  onPanels((panels) => {
    state.panels = panels;
    // The cursor is not a selection. It only stops pointing at a view that has
    // gone away, so the next action that omits panelId does not hit a dead id.
    if (state.cursor && !panels.some((p) => p.panelId === state.cursor)) state.cursor = 0;
    renderViews();
  });

  $('btnNew').addEventListener('click', () => newTask().catch(() => {}));
  $('btnSettings').addEventListener('click', () => $('settings').classList.toggle('hidden'));
  $('btnSave').addEventListener('click', saveSettings);
  $('btnTest').addEventListener('click', testConnection);
  $('btnOpen').addEventListener('click', () => openUrl().catch((err) => ($('statusLine').textContent = err.message)));

  $('input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;

    const input = $('input');
    // Multi-line editing keeps the arrows: Up only means history from the first
    // line, Down only from the last. Inside the text, they move the caret.
    const before = input.value.slice(0, input.selectionStart);
    const after = input.value.slice(input.selectionStart);
    if (e.key === 'ArrowUp' && before.includes('\n')) return;
    if (e.key === 'ArrowDown' && after.includes('\n')) return;

    e.preventDefault();
    navigateHistory(e.key === 'ArrowUp' ? 1 : -1);
  });
  $('btnStop').addEventListener('click', requestStop);
  $('send').addEventListener('click', submit);

  // Ask the host for the panel list once the bridge is live.
  call('panels').then((panels) => {
    state.panels = panels || [];
    renderViews();
  }).catch(() => {});

  // Test surface: the workspace observation is the thing that makes this an
  // agent rather than a tab assistant, so tests must be able to read it without
  // driving a model. The tools themselves are exposed for the same reason —
  // a test that reimplements a tool proves nothing about the tool.
  globalThis.__featherAgent = { workspaceObservation, observe, state, surveyPanels, executeAction, resolvePanel };
}

const HISTORY_KEY = 'feather.promptHistory';
const HISTORY_MAX = 50;

function loadHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    state.history = Array.isArray(raw) ? raw.filter((t) => typeof t === 'string' && t.trim()).slice(-HISTORY_MAX) : [];
  } catch {
    state.history = [];
  }
  state.historyAt = -1;
}

function rememberInstruction(text) {
  // A repeated instruction is not a new entry: pressing Up after sending the
  // same thing twice should feel like one line, not two.
  if (state.history[state.history.length - 1] !== text) {
    state.history.push(text);
    if (state.history.length > HISTORY_MAX) state.history = state.history.slice(-HISTORY_MAX);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
    } catch {
      /* private mode, or the profile is read-only — history just is not saved */
    }
  }
  state.historyAt = -1;
  state.historyDraft = '';
}

/**
 * ArrowUp / ArrowDown walk the history like a shell prompt.
 *
 * Text is left alone while the caret is in the middle of it, so a two-line
 * instruction can still be edited with the arrows. Only at the very start (Up)
 * or end (Down) does the key mean "the previous/next instruction".
 */
function navigateHistory(delta) {
  const input = $('input');
  if (!state.history.length) return;
  if (state.historyAt === -1 && delta > 0) {
    // Up from a fresh line: remember what was being typed.
    state.historyDraft = input.value;
  }

  const next = state.historyAt + delta;
  if (next < -1) return;
  if (next >= state.history.length) return;

  state.historyAt = next;
  const text = next === -1 ? state.historyDraft : state.history[state.history.length - 1 - next];
  input.value = text;
  // Caret at the end, like a shell: the value is ready to edit or resend.
  input.setSelectionRange(text.length, text.length);
}

function submit() {
  const input = $('input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  rememberInstruction(text);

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
