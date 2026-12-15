// The agent's loop, inside Feather's right-hand dock.
//
// Mirrors sidepanel.js from the Chrome extension: one action per round trip,
// observations diffed against the previous one, approvals on the panel side.
// It differs in two ways: the target is a Feather panel (not a browser tab),
// and the tool surface includes app commands (open/focus/navigate panels).

import { call, onPanels, onPairRequest, sendPairResult } from './host.js';
import { executeJ } from './exec.js';
import { observation as buildObservation } from './lib/observe.js';
import { MODELS, providerTurn, providerStep, providerConnectionTest, resetProviderTask, isSupportedAction, supportedActions } from './provider.js';
import { BUNDLED_SKILLS, loadSkill, loadSkillFile } from './skills.js';

const SETTLE_MS = 220;

const DEFAULTS = {
  mode: 'built-in',
  provider: 'deepseek',
  model: MODELS.deepseek,
  reasoningEffort: 'default',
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
  // Set up is deterministic work on the views, not a model run, but the two
  // share the panels: one at a time, or they would fight over the same view.
  presetRunning: false,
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
  if (state.settings.mode === 'built-in') {
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    const abortable = (work) => {
      if (!signal) return work;
      return new Promise((resolve, reject) => {
        const stop = () => reject(new DOMException('Stopped', 'AbortError'));
        signal.addEventListener('abort', stop, { once: true });
        work.then(
          (value) => { signal.removeEventListener('abort', stop); resolve(value); },
          (err) => { signal.removeEventListener('abort', stop); reject(err); },
        );
      });
    };
    if (path === '/api/turn' || path === '/api/message') {
      return abortable(providerTurn(state.settings, body.message, body.observation, path === '/api/message'));
    }
    if (path === '/api/step') {
      return abortable(providerStep(state.settings, body.actionResult, body.observation));
    }
    throw new Error('This action needs an external agent backend.');
  }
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
    `min_stake=${settings.minStake} max_stake=${settings.maxStake} ` +
    `proxy=${settings.proxyUrl ? 'configured' : 'off'}`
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
  const out = await executeJ('browser_snapshot', {}, panelId);
  if (!out?.snapshot) throw new Error('agent-browser returned no page snapshot.');
  const panel = state.panels.find((item) => item.panelId === panelId);
  return `URL: ${panel?.url || ''}\nTITLE: ${panel?.title || ''}\n${out.snapshot}`;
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
    state.settings.mode === 'built-in'
      ? ''
      : `SKILL: call use_skill {"name":"${BUNDLED_SKILLS[0]?.name || 'feather'}"} once before acting — bundled playbook for exact tool arguments, known site URLs, and blockers.`,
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
      const out = await executeJ('browser_snapshot', {}, panel.panelId);

      rows.push({
        panelId: panel.panelId,
        label: panel.label,
        site: panel.site,
        url: panel.url,
        title: panel.title,
        match: '',
        elements: (out.snapshot || '').split('\n').slice(0, 10),
      });
    } catch (err) {
      rows.push({ panelId: panel.panelId, label: panel.label, error: err.message });
    }
  }
  return { ok: true, panels: rows };
}

/* -------------------------------------------------------------- actions */

async function riskOf(name, args) {
  if ((name === 'navigate' || name === 'browser_open') && CONSEQUENTIAL.test(String(args.url || ''))) {
    return `Navigate to ${args.url}`;
  }
  if (name === 'type_text' && args.submit) return 'Type and press Enter, which may submit the form.';

  // The HUD binds bare keys: 2/5 press Place Bet, 3/6 press Confirm, n/m run the
  // whole sequence. There is no label to inspect, so "press 3" — a confirmed
  // bet — would otherwise pass with no prompt at all.
  if (name === 'press_key' || name === 'browser_press') {
    const keys = String(args.keys || args.key || '').trim().toLowerCase();
    if (/^([2356]|n|m)$/.test(keys)) {
      try {
        const info = await executeJ('browser_get', { what: 'count', ref: '[id^="sbfb-"]' }, resolvePanel(args));
        if (Number(info?.data?.count) > 0) {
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

  if (['browser_click', 'browser_check', 'browser_uncheck', 'browser_select'].includes(name) && args.ref) {
    try {
      const probe = await executeJ('browser_get', { what: 'text', ref: args.ref }, resolvePanel(args));
      const label = String(probe.data?.text || '');
      if (CONSEQUENTIAL.test(label)) return `Click "${label}"`;
    } catch { /* stale refs fail when the action runs */ }
  }
  if (name === 'browser_click_text' && CONSEQUENTIAL.test(String(args.text || '')))
    return `Click "${args.text}"`;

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

  // Bundled skills live beside the panel and work in both modes. An external
  // backend may also host its own skills; fall back to it only when the local
  // bundle does not know the requested name.
  if (name === 'use_skill' || name === 'read_skill') {
    const card = addToolCard(name, args);
    try {
      let out;
      try {
        out = name === 'use_skill'
          ? await loadSkill(args.name)
          : await loadSkillFile(args.name, args.file || '');
        card.done(name === 'use_skill' ? 'loaded' : out.file);
        return { ok: true, ...out };
      } catch (localErr) {
        if (state.settings.mode === 'built-in') throw localErr;
        const remote = await api('/api/skill', {
          method: 'POST',
          body: { name: args.name, file: name === 'read_skill' ? args.file || '' : '' },
        });
        card.done(name === 'use_skill' ? 'loaded' : remote.file);
        return { ok: true, ...remote };
      }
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

/* --------------------------------------------------------- set up preset */

// One click, no model. Read the live list, open the earliest N fixtures that can
// still carry a goal market on SportyBet, bind that market on each, and put the
// same fixture on Betano so Sportly has a clock and a goal signal to watch.
//
// Every step below is a page tool with a panelId: list, read a row, click it,
// bind a market, navigate. There is no stake field, no Place Bet button and no
// Confirm to Pay sheet anywhere in this path — not as a guard that refuses them,
// but as code that never reaches them.

// A goal market's title is the whole story. "Goal Bounds", "Excluded Number of
// Goals" and the over/under cards all mention goals and none of them is the
// signal the Sportly HUD watches, so the title has to match all of it.
const GOAL_MARKET = /^(Next Goal|(\d+st|\d+nd|\d+rd|\d+th) Goal)$/i;

// Every view this flow drives is zoomed out first. A dock view is narrow, and at
// 100% the live list shows one row's worth of content with the HUD sitting on
// top of the rest; zoomed out, a row, a tab and a market card are all reachable
// without moving anything.
const SETUP_ZOOM = 0.5;

async function zoomOut(panelId) {
  await executeAction({ name: 'set_zoom', args: { panelId, factor: SETUP_ZOOM } });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const byPanelId = (a, b) => a.panelId - b.panelId;

const teamKey = (v) =>
  String(v == null ? '' : v)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The same two teams, whichever order the two sites print them in. */
function sameTeams(a, b) {
  const left = [teamKey(a?.home), teamKey(a?.away)].filter(Boolean).sort();
  const right = [teamKey(b?.home), teamKey(b?.away)].filter(Boolean).sort();
  return left.length === 2 && right.length === 2 && left[0] === right[0] && left[1] === right[1];
}

/** "Qatar vs Ecuador" -> {home, away}. */
function splitFixture(text) {
  const parts = String(text || '')
    .split(/\s+vs\.?\s+/i)
    .map((part) => part.trim());
  return parts.length === 2 ? { home: parts[0], away: parts[1] } : { home: '', away: '' };
}

const goalsIn = (score) =>
  (String(score || '').match(/\d+/g) || []).reduce((sum, n) => sum + Number(n), 0);

/** Minutes played, or null when the row does not say. */
function clockMinutes(row) {
  const digits = /(\d{1,3})/.exec(String(row.clock || ''));
  if (digits) return Number(digits[1]);
  const period = String(row.period || '').toLowerCase();
  if (/ht|half/.test(period)) return 45;
  if (/ft|full|end|finish/.test(period)) return 90;
  return null;
}

/**
 * Fixtures worth staging: live, early, and still offering a goal market.
 *
 * `nextGoal` is the site's own answer to "can this fixture carry a goal market";
 * the score is only the fallback for a row that does not say, and a poor one —
 * a 3-0 game has no 1st Goal card at all.
 */
function presetPicks(rows) {
  return rows
    .filter((row) => row.status === 'live')
    .map((row) => ({ ...row, minutes: clockMinutes(row) }))
    .filter((row) => row.minutes !== null && row.minutes <= 60)
    .filter((row) => (typeof row.nextGoal === 'boolean' ? row.nextGoal : goalsIn(row.score) <= 2))
    .sort((a, b) => a.minutes - b.minutes);
}

/** Goal markets only, next goal first. */
function goalCards(cards) {
  const rank = (title) => {
    if (/^next goal$/i.test(title)) return 0;
    return Number(/^(\d+)(?:st|nd|rd|th) goal$/i.exec(title)?.[1] || 99);
  };
  return (cards || [])
    .filter((card) => card.key && GOAL_MARKET.test(String(card.title || '').trim()))
    .sort((a, b) => rank(a.title) - rank(b.title));
}

/** Which book a view is on. The URL is the truth; the account's site is the fallback. */
function viewSite(panel) {
  const url = String(panel.url || '').toLowerCase();
  if (/sportybet\./.test(url)) return 'sportybet';
  if (/betano\./.test(url)) return 'betano';
  const site = String(panel.site || '').toLowerCase();
  return site === 'sportybet' || site === 'betano' ? site : 'other';
}

/** Wait until a view names the fixture, and say what it named. */
async function waitForFixture(panelId, target, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const out = await executeAction({ name: 'page_summary', args: { panelId } });
    const fixture = String(out?.fixture || '');
    if (out?.ok && fixture && sameTeams(splitFixture(fixture), target)) return fixture;
    if (Date.now() >= deadline) return '';
    await sleep(400);
  }
}

/**
 * Open a live fixture in a SportyBet view by clicking its row.
 *
 * These rows are not links, so there is no URL to navigate to: the click is the
 * route. The row is re-read immediately before every click, because the live
 * list re-renders and re-orders itself, and the fixture is confirmed afterwards
 * from the page — a click that landed on the wrong row must not be reported as
 * success.
 */
async function openSportyFixture(panelId, pick) {
  const target = { home: pick.home, away: pick.away };
  const label = `${pick.home} vs ${pick.away}`;

  await zoomOut(panelId);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const clicked = await executeAction({ name: 'click_row', args: { panelId, ...target } });
    if (clicked?.ok === false && !clicked.missing) {
      return { ok: false, why: String(clicked.error || 'the row could not be clicked') };
    }

    if (!clicked?.clicked) {
      // A view already on the fixture has no list to click.
      const already = await waitForFixture(panelId, target, 1200);
      if (already) return { ok: true, fixture: already };
      return { ok: false, why: `the live list does not show ${label}` };
    }

    const fixture = await waitForFixture(panelId, target, 9000);
    if (fixture) return { ok: true, fixture };
    await sleep(300);
  }

  return { ok: false, why: 'clicking the row did not open the fixture' };
}

/**
 * Open the Goals tab and bind the goal market on the fixture.
 *
 * The tab mounts its markets on a real pointer press, so it is clicked through
 * click_at with a point the page supplies. If no goal card is mounted yet, the
 * page is asked again for a few seconds: markets mount late.
 */
async function bindGoalMarket(panelId) {
  await zoomOut(panelId);

  let cards = await executeAction({ name: 'list_markets', args: { panelId } });
  const mounted = () => goalCards(cards?.cards || []);

  if (!mounted().length) {
    const tab = await executeAction({ name: 'tab_point', args: { panelId, label: 'Goals' } });
    if (tab?.found && tab.inViewport) {
      await executeAction({ name: 'click_at', args: { panelId, x: tab.x, y: tab.y } });
      const deadline = Date.now() + 5000;
      do {
        await sleep(400);
        cards = await executeAction({ name: 'list_markets', args: { panelId } });
      } while (Date.now() < deadline && !mounted().length);
    }
  }

  // Cards mount as the page scrolls, so the mounted set is not the offered set.
  if (!mounted().length) {
    cards = await executeAction({ name: 'scan_markets', args: { panelId } });
  }

  const queue = mounted();
  if (!queue.length) return { ok: false, why: 'no goal market is mounted on the fixture' };

  // bind_market binds the key it is given, and refuses with the keys that are
  // actually mounted. One of those can be the goal market even when the card
  // list was read a moment too early, so a refusal seeds another attempt.
  const tried = new Set();
  let lastError = '';
  let index = 0;
  while (index < queue.length && tried.size < 4) {
    const card = queue[index++];
    if (tried.has(card.key)) continue;
    tried.add(card.key);

    const out = await executeAction({ name: 'bind_market', args: { panelId, marketKey: card.key } });
    if (out?.ok && out.bound) return { ok: true, key: out.marketKey || card.key, title: out.bound };

    lastError = String(out?.error || 'the market would not bind');
    for (const alt of goalCards(out?.available || [])) if (!tried.has(alt.key)) queue.push(alt);
  }

  return { ok: false, why: lastError.slice(0, 200) };
}

/** Put the same fixture on a Betano view, for the clock and the goal signal. */
async function openBetanoFixture(panelId, row, pick) {
  const nav = await executeAction({ name: 'navigate', args: { panelId, url: row.href } });
  if (nav?.ok === false) return { ok: false, why: String(nav.error || 'the Betano view would not navigate') };

  await zoomOut(panelId);

  const fixture = await waitForFixture(panelId, { home: pick.home, away: pick.away }, 20000);
  if (!fixture) return { ok: false, why: 'the Betano page did not come up on the fixture' };
  return { ok: true, fixture };
}

/**
 * Stage N live games: SportyBet view on the fixture with its goal market bound,
 * Betano view on the same fixture.
 *
 * Returns what it did, one entry per pair and per slot it could not fill, so a
 * test can check the report instead of the pixels.
 */
async function setupPreset(rawCount) {
  const asked = Math.round(Number(rawCount ?? $('presetCount')?.value ?? 3));
  const count = Math.min(4, Math.max(1, Number.isFinite(asked) ? asked : 3));
  const result = { ok: false, count, picks: [], pairs: [], skipped: [], confirmSheets: [] };

  if (state.running || state.presetRunning) {
    addMsg('note', 'A run is already working the views. Wait for it to finish, then press Set up.');
    return { ...result, error: 'busy' };
  }

  state.presetRunning = true;
  updateBusy();

  try {
    // The dock's view list can be a beat behind the workspace.
    const panels = await call('panels').catch(() => null);
    if (Array.isArray(panels)) state.panels = panels;
    renderViews();

    const sportyViews = state.panels.filter((p) => viewSite(p) === 'sportybet').sort(byPanelId);
    const betanoViews = state.panels.filter((p) => viewSite(p) === 'betano').sort(byPanelId);

    if (!sportyViews.length) {
      addMsg('error', 'No SportyBet view is open. Open one on the live list, then press Set up.');
      return { ...result, error: 'no SportyBet view' };
    }

    // 1. The live list. Only views that are actually showing it can be clicked
    // into a fixture, and a view on a match page is not one of them.
    const lists = [];
    let rows = null;
    for (const view of sportyViews) {
      const out = await executeAction({ name: 'list_live_fixtures', args: { panelId: view.panelId } });
      if (out?.ok && (out.rows || []).some((row) => row.status === 'live')) {
        lists.push(view);
        if (!rows) rows = out.rows;
      }
    }

    if (!lists.length) {
      addMsg('note', 'No SportyBet view is on a live list. Open /live in one of them, then press Set up.');
      return { ...result, error: 'no live list' };
    }

    const picks = presetPicks(rows).slice(0, count);
    result.picks = picks.map((pick) => ({ home: pick.home, away: pick.away, clock: pick.clock }));

    if (!picks.length) {
      addMsg('note', `No live fixture under 60 minutes can still take a goal market (asked for ${count}).`);
      return { ...result, error: 'nothing eligible' };
    }

    // 4a. The Betano side is read before anything is clicked, so a fixture with
    // no Betano match leaves its SportyBet view where it is.
    const betanoByView = new Map();
    for (const view of betanoViews) {
      const out = await executeAction({ name: 'list_betano_events', args: { panelId: view.panelId } });
      if (out?.ok) betanoByView.set(view.panelId, out.rows || []);
    }

    const usedBetano = new Set();
    const touched = new Set();
    let listIndex = 0;

    for (const pick of picks) {
      const label = `${pick.home} vs ${pick.away}`;

      const betano = [...betanoByView.entries()]
        .filter(([panelId]) => !usedBetano.has(panelId))
        .map(([panelId, betanoRows]) => ({ panelId, row: betanoRows.find((row) => sameTeams(row, pick)) }))
        .find((entry) => entry.row);

      // No Betano side: the slot is reported, never substituted with a
      // different game and never bound on a view it does not belong to.
      if (!betano) {
        result.skipped.push({
          fixture: label,
          kind: 'unmatched',
          why: betanoViews.length ? 'no Betano view offers both team names' : 'no Betano view is open',
        });
        continue;
      }

      const view = lists[listIndex];
      if (!view) {
        result.skipped.push({
          fixture: label,
          kind: 'unavailable',
          why: 'no SportyBet view is left on the live list',
        });
        continue;
      }
      listIndex += 1;
      usedBetano.add(betano.panelId);
      touched.add(view.panelId);
      touched.add(betano.panelId);

      // 2. Open it by its row, then believe the page, not the click.
      const opened = await openSportyFixture(view.panelId, pick);
      if (!opened.ok) {
        result.skipped.push({ fixture: label, kind: 'failed', why: `SportyBet #${view.panelId}: ${opened.why}` });
        continue;
      }

      // 3. The goal market on that fixture.
      const bound = await bindGoalMarket(view.panelId);
      if (!bound.ok) {
        result.skipped.push({ fixture: label, kind: 'failed', why: `SportyBet #${view.panelId}: ${bound.why}` });
        continue;
      }

      // 4. The same fixture on Betano.
      const watched = await openBetanoFixture(betano.panelId, betano.row, pick);
      if (!watched.ok) {
        result.skipped.push({
          fixture: label,
          kind: 'failed',
          why:
            `Betano #${betano.panelId}: ${watched.why} ` +
            `(SportyBet #${view.panelId} is bound to "${bound.title}")`,
        });
        continue;
      }

      result.pairs.push({
        fixture: label,
        sportybet: { panelId: view.panelId, fixture: opened.fixture, market: bound.title, marketKey: bound.key },
        betano: { panelId: betano.panelId, fixture: watched.fixture, href: betano.row.href },
      });
    }

    // Nothing in this flow can bet, and this is the check that says so rather
    // than a promise that it will not.
    for (const panelId of touched) {
      const info = await executeAction({ name: 'page_info', args: { panelId } });
      if (info?.confirmSheet) result.confirmSheets.push(panelId);
    }

    result.ok = result.pairs.length > 0 && result.confirmSheets.length === 0;

    const lines = result.pairs.map(
      (pair, index) =>
        `#${index + 1} SportyBet #${pair.sportybet.panelId} "${pair.sportybet.fixture}" → ` +
        `${pair.sportybet.market} | Betano #${pair.betano.panelId}`,
    );
    for (const skip of result.skipped) lines.push(`– ${skip.fixture}: ${skip.why}`);

    const head = result.pairs.length
      ? `Set up ${result.pairs.length} of ${picks.length} live game${picks.length === 1 ? '' : 's'}.`
      : `No game was set up (${picks.length} live fixture${picks.length === 1 ? '' : 's'} eligible).`;
    addMsg(result.pairs.length ? 'assistant' : 'note', [head, ...lines].join('\n'));

    return result;
  } catch (err) {
    addMsg('error', `Set up stopped: ${err.message || err}`);
    return { ...result, error: err.message || String(err) };
  } finally {
    state.presetRunning = false;
    updateBusy();
  }
}

/* ------------------------------------------------------------------ loop */

async function runTask(message, fresh = false) {
  if (state.presetRunning) {
    addMsg('note', 'Set up is using the views. Give it a moment, then send that again.');
    return;
  }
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
  // Set up drives the same views as a run, so the two take turns.
  $('btnPreset').disabled = state.running || state.presetRunning;
  // The composer stays usable while a run is going: typing is how you redirect
  // the agent mid-task, so disabling the box would remove the only voice you
  // have until it finishes.
  $('send').disabled = false;
  $('input').disabled = false;
}

function requestStop() {
  state.stop = true;
  if (state.settings.mode === 'built-in') {
    resetProviderTask();
    state.conversationId = null;
  }
  state.ctrl?.abort();
}

/* --------------------------------------------------------------- settings */

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem('featherAgent.settings') || '{}');
    state.settings = { ...DEFAULTS, ...saved };
    if (!saved.mode && (saved.token || saved.backendUrl)) state.settings.mode = 'external';
  } catch {
    state.settings = { ...DEFAULTS };
  }
  $('backendUrl').value = state.settings.backendUrl;
  $('token').value = state.settings.token;
  $('agentMode').value = state.settings.mode;
  $('provider').value = state.settings.provider;
  $('model').value = state.settings.model || MODELS[state.settings.provider];
  $('reasoningEffort').value = state.settings.reasoningEffort || 'default';
  $('requireApproval').checked = state.settings.requireApproval;
  updateModeSettings();
}

function updateModeSettings() {
  const external = $('agentMode').value === 'external';
  $('builtInSettings').classList.toggle('hidden', external);
  $('externalSettings').classList.toggle('hidden', !external);
}

async function refreshPairStatus() {
  const status = await call('pair_status');
  $('pairToken').value = status.token || '';
  $('pairToggle').textContent = status.enabled ? 'Disable local pairing' : 'Enable local pairing';
  $('pairToggle').dataset.enabled = status.enabled ? 'true' : 'false';
  $('pairStatus').textContent = status.enabled
    ? 'Listening on this VPS only. Keep Feather running when disconnected.'
    : 'Local pairing is off.';
}

async function togglePairing() {
  const enabled = $('pairToggle').dataset.enabled !== 'true';
  const result = await call('pair_enable', { enabled });
  if (!result.ok) throw new Error(result.error || 'Could not change local pairing.');
  await refreshPairStatus();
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
    if (!cfg.mode && cfg.token) state.settings.mode = 'external';
    localStorage.setItem('featherAgent.settings', JSON.stringify(state.settings));
    $('backendUrl').value = state.settings.backendUrl;
    $('token').value = state.settings.token;
    $('agentMode').value = state.settings.mode;
    $('reasoningEffort').value = state.settings.reasoningEffort || 'default';
    updateModeSettings();
  } catch {
    /* no config file: the settings form is enough */
  }
}

async function saveSettings() {
  const provider = $('provider').value;
  const key = $('apiKey').value.trim();
  if (key) {
    await call('ai_key_save', { provider, key });
    $('apiKey').value = '';
  }
  state.settings = {
    mode: $('agentMode').value,
    provider,
    model: $('model').value.trim() || MODELS[provider],
    reasoningEffort: $('reasoningEffort').value,
    backendUrl: $('backendUrl').value.trim() || DEFAULTS.backendUrl,
    token: $('token').value.trim(),
    requireApproval: $('requireApproval').checked,
  };
  localStorage.setItem('featherAgent.settings', JSON.stringify(state.settings));
  $('statusLine').textContent = key ? 'Saved settings and API key.' : 'Saved.';
}

async function testConnection() {
  const line = $('statusLine');
  line.textContent = 'Checking…';
  try {
    await saveSettings();
    if ($('agentMode').value === 'built-in') {
      const status = await call('ai_key_status', { provider: state.settings.provider });
      if (!status.hasKey) { line.textContent = 'Add an API key and click Save.'; return; }
      await providerConnectionTest(state.settings);
      line.textContent = `${$('provider').selectedOptions[0].text} connected (${state.settings.model}).`;
      return;
    }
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
  if (state.settings.mode === 'built-in') resetProviderTask();
  else
  if (state.conversationId) {
    await fetch(`${baseUrl()}/api/conversation/${state.conversationId}`, {
      method: 'DELETE',
      headers: { 'x-copilot-token': state.settings.token },
    }).catch(() => {});
    state.conversationId = null;
  }
  state.conversationId = null;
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
  onPairRequest(async (request) => {
    try {
      if (request.path === 'state') {
        sendPairResult(request.id, { ok: true, observation: await workspaceObservation(), panels: state.panels });
        return;
      }
      if (request.path === 'tools') {
        sendPairResult(request.id, { ok: true, actions: supportedActions() });
        return;
      }
      if (state.running || state.presetRunning) throw new Error('The Agent is busy in Feather.');
      const action = JSON.parse(request.body || '{}');
      if (!isSupportedAction(action.name) || !action.args || typeof action.args !== 'object') {
        throw new Error('Unsupported action.');
      }
      const result = await executeAction(action);
      sendPairResult(request.id, { ok: true, result });
    } catch (err) {
      sendPairResult(request.id, { ok: false, error: err.message || String(err) });
    }
  });

  $('btnNew').addEventListener('click', () => newTask().catch(() => {}));
  $('btnSettings').addEventListener('click', () => $('settings').classList.toggle('hidden'));
  $('btnSettings').addEventListener('click', () => refreshPairStatus().catch((err) => ($('pairStatus').textContent = err.message)));
  $('btnCollapse').addEventListener('click', () => call('toggle_agent').catch(() => {}));
  $('btnSave').addEventListener('click', () => saveSettings().catch((err) => ($('statusLine').textContent = err.message)));
  $('btnTest').addEventListener('click', testConnection);
  $('agentMode').addEventListener('change', updateModeSettings);
  $('provider').addEventListener('change', () => { $('model').value = MODELS[$('provider').value]; });
  $('pairToggle').addEventListener('click', () => togglePairing().catch((err) => ($('pairStatus').textContent = err.message)));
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
  $('btnPreset').addEventListener('click', () => setupPreset().catch(() => {}));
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
  globalThis.__featherAgent = {
    workspaceObservation,
    observe,
    state,
    surveyPanels,
    executeAction,
    resolvePanel,
    setupPreset,
  };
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
  if (state.presetRunning) {
    addMsg('note', 'Set up is still working the views. Give it a moment.');
    return;
  }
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

// ---------- dock resize handle ----------
// Posts the same command vocabulary the docked UI uses; the host clamps the
// width, re-lays-out live, and only persists on pointerup / keyboard / reset.
(function wireDockGrab() {
  const el = document.getElementById('grabDock');
  if (!el) return;
  const send = (msg) => { try { window.chrome.webview.postMessage(msg); } catch (e) {} };
  const here = () => document.documentElement.clientWidth;
  const DEFAULT_W = 380;
  let dragging = false, startX = 0, startW = 0, lastAt = 0;
  const widthAt = (x) => Math.round(startW - (x - startX)); // drag left = wider
  el.addEventListener('pointerdown', (ev) => {
    dragging = true; startX = ev.clientX; startW = here();
    el.classList.add('active');
    try { el.setPointerCapture(ev.pointerId); } catch (e) {}
    ev.preventDefault();
  });
  el.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const now = performance.now();
    if (now - lastAt < 24) return;
    lastAt = now;
    send({ cmd: 'set_agent_width', width: widthAt(ev.clientX) });
  });
  const finish = (ev) => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove('active');
    try { el.releasePointerCapture(ev.pointerId); } catch (e) {}
    send({ cmd: 'set_agent_width', width: widthAt(ev.clientX), commit: true });
  };
  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', finish);
  el.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    send({ cmd: 'set_agent_width', width: here() + (ev.key === 'ArrowLeft' ? 24 : -24), commit: true });
  });
  el.addEventListener('dblclick', () => send({ cmd: 'set_agent_width', width: DEFAULT_W, commit: true }));
})();
