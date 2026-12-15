// The agent's tool executor inside Feather.
//
// This is a port of background.js from the Chrome extension. The only thing
// that changed is the transport: chrome.scripting -> CDP Runtime.evaluate, and
// chrome.debugger.sendCommand -> the host's CDP passthrough. The page-side
// checks (rectOf / hit testing / sensitive fields) and the input sequences
// (lib/input.js) are the same code that is unit-tested in browser-cowork.

import { planClick, planDoubleClick, planDrag, planHover, planKey, planScroll } from './lib/input.js';
import { call } from './host.js';

const q = (value) => JSON.stringify(value);

const BROWSER = {
  browser_open: (a) => ['open', String(a.url || '')],
  browser_snapshot: () => ['snapshot', '-c'],
  browser_click: (a) => ['click', String(a.ref || '')],
  browser_click_text: (a) => ['find', 'text', String(a.text || ''), 'click'],
  browser_hover: (a) => ['hover', String(a.ref || '')],
  browser_focus: (a) => ['focus', String(a.ref || '')],
  browser_check: (a) => ['check', String(a.ref || '')],
  browser_uncheck: (a) => ['uncheck', String(a.ref || '')],
  browser_select: (a) => ['select', String(a.ref || ''), String(a.value || '')],
  browser_drag: (a) => ['drag', String(a.from || ''), String(a.to || '')],
  browser_fill: (a) => ['fill', String(a.ref || ''), String(a.text ?? '')],
  browser_press: (a) => ['press', String(a.key || '')],
  browser_scroll: (a) => ['scroll', String(a.direction || 'down'), String(a.pixels || 600)],
  browser_wait: (a) => ['wait', String(a.target || 500)],
  browser_back: () => ['back'],
  browser_forward: () => ['forward'],
  browser_reload: () => ['reload'],
  browser_get: (a) => ['get', String(a.what || 'text'), ...(a.ref ? [String(a.ref)] : []), ...(a.attribute ? [String(a.attribute)] : [])],
};

export const BROWSER_TOOLS = new Set(Object.keys(BROWSER));

async function browserAction(name, args, panelId) {
  if (name === 'browser_fill') {
    for (const attribute of ['type', 'name', 'autocomplete', 'placeholder']) {
      const info = await browserAction('browser_get', { what: 'attr', ref: args.ref, attribute }, panelId);
      if (/(password|passphrase|card|cvv|cvc|pin|otp|secret|account.?number)/i.test(String(info.data?.value || '')))
        throw new Error('This is a password or payment field. The user must fill it.');
    }
  }
  const command = BROWSER[name](args);
  if (!command[0] || command.some((v) => v.length > 8192) ||
      (['browser_click', 'browser_hover', 'browser_focus', 'browser_check', 'browser_uncheck', 'browser_fill', 'browser_select'].includes(name) && !args.ref) ||
      (name === 'browser_click_text' && !String(args.text || '').trim()))
    throw new Error(`Invalid ${name} argument.`);
  const wire = await call('agent_browser', { panelId, command });
  let result;
  try { result = JSON.parse(wire.output || '{}'); }
  catch { throw new Error(`agent-browser returned invalid JSON: ${String(wire.output || '').slice(0, 300)}`); }
  if (!result.success) throw new Error(result.error?.message || result.error || 'agent-browser action failed.');
  return name === 'browser_snapshot'
    ? { ok: true, snapshot: result.data?.snapshot || '' }
    : { ok: true, data: result.data || {}, via: 'agent-browser' };
}

/**
 * Evaluate an expression in the panel's main world and return its value.
 * Runtime.evaluate with awaitPromise is what makes `__bp.rectOf(...)` (a
 * promise) usable; ExecuteScript would serialise the pending promise as {}.
 */
async function evalIn(panelId, expression) {
  const result = await call('cdp', {
    panelId,
    method: 'Runtime.evaluate',
    params: JSON.stringify({
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    }),
  });

  if (result?.exceptionDetails) {
    const detail = result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'Evaluation failed';
    throw new Error(String(detail).split('\n')[0]);
  }
  return result?.result?.value;
}

const dispatch = (panelId, method, params) =>
  call('cdp', { panelId, method, params: JSON.stringify(params) });

/**
 * Call one function on the page's sportsbook bundle, or fail saying it is not
 * there. The bundle is Feather's, injected per document; a new document may not
 * have it yet, and "no bundle" must not look like "no rows".
 */
async function sportsbook(panelId, fn, callArgs = '', missing = 'sportsbook bundle') {
  const out = await evalIn(
    panelId,
    `(typeof __sb !== 'undefined' && typeof __sb.${fn} === 'function' ? __sb.${fn}(${callArgs}) : null)`,
  );
  if (out === null || out === undefined) {
    throw new Error(`This panel has no ${missing} loaded, so it cannot read this page. Reload the panel, then try again.`);
  }
  return out;
}

async function sendMouse(panelId, events) {
  for (const event of events) await dispatch(panelId, 'Input.dispatchMouseEvent', event);
}

async function sendKey(panelId, combo) {
  const events = planKey(combo);
  if (!events) throw new Error(`Unsupported key "${combo}".`);
  for (const event of events) await dispatch(panelId, 'Input.dispatchKeyEvent', event);
}

async function rectOf(panelId, args, { dom = false } = {}) {
  const version = Number.isFinite(args.observationVersion) ? args.observationVersion : 'undefined';
  const rect = await evalIn(panelId, `__bp.rectOf(${q(args.ref)}, ${version})`);
  if (!rect) throw new Error('The page did not answer. Reload the panel and try again.');
  if (rect.stale) throw new Error('That ref is from an older observation. Look again before clicking.');
  if (rect.missing) throw new Error(`Ref ${args.ref} is no longer on the page.`);
  if (rect.disabled) throw new Error(`"${rect.label}" is disabled, so this would do nothing.`);
  if (rect.moving) throw new Error(`"${rect.label}" is still moving (animation or layout shift).`);
  // A DOM click does not hit-test, so an overlay cannot intercept it. That is
  // exactly what makes it the right answer for a HUD floating over the page,
  // and the wrong answer for a dialog waiting on a decision — hence opt-in.
  if (rect.covered && !dom) {
    throw new Error(
      `"${rect.label}" is covered by ${rect.covering || 'another element'}; a real click would land on that instead. ` +
        'Drop real:true to dispatch straight to the element instead, which is what the default does. If you need the ' +
        'coordinate click, move the blocker first: drag the SB Fast Bet HUD by its header (#sbfb-drag) to a corner, ' +
        'set_zoom (0.4 on a SportyBet panel), or deal with the dialog.',
    );
  }
  return rect;
}

/** Resolve ref-or-coordinate into a point, for hover/drag/click_at. */
async function pointOf(panelId, args, prefix = '') {
  if (args.ref) {
    const rect = await rectOf(panelId, args);
    return { x: rect.x, y: rect.y, label: rect.label };
  }
  const x = Number(args.x);
  const y = Number(args.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error(`${prefix}needs a ref, or both x and y.`);
  }
  return { x: Math.round(x), y: Math.round(y) };
}

const MODIFIERS = { alt: 1, ctrl: 2, meta: 4, shift: 8 };

function maskOf(keys) {
  const list = Array.isArray(keys) ? keys : keys ? [keys] : [];
  let mask = 0;
  for (const key of list) {
    const name = String(key || '').trim().toLowerCase();
    mask |= MODIFIERS[name === 'control' ? 'ctrl' : name] || 0;
  }
  return mask;
}

/* -------------------------------------------------------------- page tools */

const PAGE = {
  async inspect_page(args, panelId) {
    const maxElements = args.full ? 250 : 120;
    const maxText = args.full ? 4000 : 1200;
    const snapshot = await evalIn(panelId, `__bp.snapshot(${maxElements}, ${maxText})`);
    if (!snapshot) throw new Error('The page agent is not installed in this panel.');
    // MATCH is site knowledge, and it lives in the Feather bundle: the shared
    // page agent does not know what a fixture is. Best effort — an empty answer
    // means this page does not name one.
    snapshot.match =
      (await evalIn(
        panelId,
        `(typeof __sb !== 'undefined' && typeof __sb.fixture === 'function' ? __sb.fixture() : '')`,
      ).catch(() => '')) || '';
    return { ok: true, snapshot };
  },

  async find_on_page(args, panelId) {
    const limit = Math.min(Math.max(Number(args.max_results) || 20, 1), 50);
    const found = await evalIn(panelId, `__bp.find(${q(args.query || '')}, ${limit})`);
    if (!found) throw new Error('The page agent is not installed in this panel.');
    return { ok: true, ...found };
  },

  async describe(args, panelId) {
    const info = await evalIn(panelId, `__bp.describe(${q(args.ref)})`);
    return info ? { ok: true, info } : { ok: false, error: `Unknown ref ${args.ref}` };
  },

  async click_element(args, panelId) {
    // DOM dispatch is the default, not the fallback.
    //
    // A coordinate click is a bet on what is painted at a point: the HUD moves,
    // rows re-render, a league header sits a few pixels above the row you meant,
    // and a live list re-orders itself between the screenshot and the click. A
    // DOM click addresses the element the observation named, so it cannot land
    // on a neighbour or be eaten by an overlay. Pass real:true when the
    // hit-test is the point — checking what a person would actually hit.
    const real = args.real === true || args.dom === false;
    const rect = await rectOf(panelId, args, { dom: !real });

    if (!real) {
      const done = await evalIn(panelId, `__bp.clickDom(${q(args.ref)})`);
      if (!done) throw new Error(`Ref ${args.ref} could not be clicked through the DOM.`);
      // Say it was covered: the model should still know an overlay is sitting
      // there, even though this click went past it.
      return {
        ok: true,
        via: 'dom',
        clicked: rect.label,
        ...(rect.covered ? { coveredBy: rect.covering || 'another element' } : {}),
      };
    }

    const point = { x: rect.x, y: rect.y };
    try {
      await sendMouse(panelId, args.double ? planDoubleClick(point) : planClick(point));
      return { ok: true, via: 'cdp', clicked: rect.label };
    } catch (err) {
      const done = await evalIn(panelId, `__bp.clickDom(${q(args.ref)})`);
      if (done) return { ok: true, via: 'dom', clicked: rect.label };
      throw new Error(`Click failed: ${err.message}`);
    }
  },

  /**
   * What the HUD currently has on screen. Approvals need this: a bare digit is
   * a bet shortcut on a SportyBet page, and nothing in the tool arguments says
   * so. Also reports an open Confirm to Pay sheet, which changes what a click
   * in the slip will do.
   */
  async page_info(_args, panelId) {
    return evalIn(
      panelId,
      `({
        hud: !!document.querySelector('[id^="sbfb-"]'),
        confirmSheet: !!document.querySelector('[data-op=betslip-confirm-wrap]'),
      })`,
    );
  },

  /**
   * Bind a market by key instead of by clicking the card nearest a coordinate.
   *
   * Pick Market binds whatever card is in view; in a narrow panel that was
   * routinely the wrong one, and the first honest signal came from the BOUND
   * readout afterwards. This asks the HUD for the key directly and reports what
   * it actually bound — or, when the key is not mounted, which keys are.
   */
  async bind_market(args, panelId) {
    const out = await evalIn(
      panelId,
      `(typeof __sb !== 'undefined' && typeof __sb.bindMarket === 'function' ? __sb.bindMarket(${q(args.marketKey)}, ${q(args.title || '')}) : null)`,
    );
    if (!out) {
      throw new Error(
        'This panel has no sportsbook bundle loaded, so it cannot bind by key. Reload the panel, then try again.',
      );
    }
    return out;
  },

  /** One row per live fixture: teams, score, clock, period, and its markets. */
  async list_live_fixtures(_args, panelId) {
    const rows = await evalIn(
      panelId,
      `(typeof __sb !== 'undefined' && typeof __sb.liveRows === 'function' ? __sb.liveRows() : null)`,
    );
    if (!rows) {
      throw new Error(
        'This panel has no sportsbook bundle loaded, so it cannot list fixtures. Reload the panel, then try again.',
      );
    }
    if (!rows.length) {
      return {
        ok: true,
        rows,
        note:
          'No live rows on this page. It is only a live list if the URL is /live or /live_list; ' +
          'on a match page use page_summary instead.',
      };
    }
    return { ok: true, rows };
  },

  /**
   * The URL, title and fixture of a view, whichever site it is on.
   *
   * A whole observation answers this, at the cost of a DOM snapshot per poll.
   * Setting a fixture up means asking "is this page there yet?" a dozen times,
   * so the answer gets its own short tool. confirmSheet rides along because
   * "did anything open a payment sheet?" is asked at the same moments.
   */
  async page_summary(_args, panelId) {
    const out = await evalIn(
      panelId,
      `({
        url: location.href,
        title: document.title,
        fixture: (typeof __sb !== 'undefined' && typeof __sb.fixture === 'function' ? __sb.fixture() : ''),
        hud: !!document.querySelector('[id^="sbfb-"]'),
        confirmSheet: !!document.querySelector('[data-op=betslip-confirm-wrap]'),
      })`,
    );
    return { ok: true, panelId, ...out };
  },

  /** Live Betano rows: both team names and the event link each one opens. */
  async list_betano_events(_args, panelId) {
    const rows = await sportsbook(panelId, 'betanoRows', '', 'Betano row reader');
    return { ok: true, rows };
  },

  /** The market cards mounted right now, as key and title. */
  async list_markets(_args, panelId) {
    const cards = await sportsbook(panelId, 'marketCards', '', 'market card reader');
    return { ok: true, cards };
  },

  /**
   * Every market card the page will mount for the open tab, key and title.
   *
   * Markets mount as the page scrolls, so this walks the page (and puts the
   * scroll back). "Not mounted" and "not offered" look identical otherwise,
   * and only one of them is true.
   */
  async scan_markets(_args, panelId) {
    const cards = await sportsbook(panelId, 'scanMarkets', '', 'market card reader');
    return { ok: true, cards };
  },

  /**
   * Where a market tab is on the page.
   *
   * The Goals tab only mounts markets on a real pointer press, so the honest
   * answer is a point: click_at takes it. A scripted .click() here would look
   * like a click and mount nothing.
   */
  async tab_point(args, panelId) {
    return sportsbook(panelId, 'tabPoint', q(args.label || 'Goals'), 'market tab reader');
  },

  /**
   * Open a live row by clicking it, and say which fixture the click was for.
   *
   * Rows are not links, so the click is the route — and only the page can click
   * the cell that carries the handler without landing on an odds chip.
   */
  async click_row(args, panelId) {
    return sportsbook(
      panelId,
      'clickRow',
      `{home: ${q(args.home || '')}, away: ${q(args.away || '')}}`,
      'live row reader',
    );
  },

  /**
   * The whole SportyBet state for one panel in one call: fixture, clock, bound
   * market, sides, stake, slip count. Re-reading a full observation per panel to
   * answer "is this bound?" was most of the token cost of a session.
   */
  async panel_summary(_args, panelId) {
    const out = await evalIn(
      panelId,
      `(typeof __sb !== 'undefined' && typeof __sb.hudState === 'function' ? __sb.hudState() : null)`,
    );
    if (!out) {
      throw new Error(
        'This panel has no sportsbook bundle loaded, so it cannot read the HUD. Reload the panel, then try again.',
      );
    }
    if (!out.present) {
      return {
        ok: true,
        panelId,
        hud: false,
        note:
          'No SB Fast Bet HUD in this panel. Reload the page first — the extension injects it on load. ' +
          'If it is still absent, this is not a SportyBet page.',
      };
    }
    return { ok: true, panelId, hud: true, ...out };
  },

  async type_text(args, panelId) {
    const rect = await rectOf(panelId, args, { dom: true });
    if (rect.sensitive || rect.role === 'password') {
      throw new Error('That is a password or secret field. The user must fill it.');
    }

    // Focus the field the observation named instead of clicking at a coordinate
    // that may now be under a floating HUD or a re-rendered bar. The click stays
    // as the fallback for elements that refuse programmatic focus.
    const focused = await evalIn(panelId, `__bp.focusRef(${q(args.ref)})`).catch(() => null);
    let via = 'focus';
    if (!focused?.ok) {
      await sendMouse(panelId, planClick({ x: rect.x, y: rect.y }));
      via = 'cdp';
    }

    if (args.clear !== false) {
      await sendKey(panelId, 'ctrl+a');
      await sendKey(panelId, 'Delete');
    }
    await dispatch(panelId, 'Input.insertText', { text: String(args.text ?? '') });
    if (args.submit) await sendKey(panelId, 'Enter');
    return { ok: true, via, into: rect.label, submitted: Boolean(args.submit) };
  },

  async select_option(args, panelId) {
    const out = await evalIn(panelId, `__bp.selectOption(${q(args.ref)}, ${q(args.value)})`);
    return out || { ok: false, error: 'The page did not answer.' };
  },

  async set_range(args, panelId) {
    const out = await evalIn(panelId, `__bp.setRange(${q(args.ref)}, ${q(args.value)})`);
    return out || { ok: false, error: 'The page did not answer.' };
  },

  async hover(args, panelId) {
    const point = await pointOf(panelId, args);
    await sendMouse(panelId, planHover(point));
    const over = await evalIn(panelId, `__bp.hitTest(${point.x}, ${point.y})`);
    return { ok: true, via: 'cdp', at: point, over: over?.label || null };
  },

  async drag(args, panelId) {
    const from = await pointOf(panelId, { ref: args.from_ref, x: args.from_x, y: args.from_y }, 'Drag start: ');
    const to = await pointOf(panelId, { ref: args.to_ref, x: args.to_x, y: args.to_y }, 'Drag end: ');
    if (from.x === to.x && from.y === to.y) {
      throw new Error('Start and end are the same point, which is a click, not a drag.');
    }
    await sendMouse(panelId, planDrag(from, to, { steps: args.steps, mask: maskOf(args.keys) }));
    const over = await evalIn(panelId, `__bp.hitTest(${to.x}, ${to.y})`);
    return { ok: true, via: 'cdp', from, to, released_on: over?.label || null };
  },

  async click_at(args, panelId) {
    const view = await evalIn(panelId, '__bp.viewport()');
    if (!view) throw new Error('The page agent is not installed in this panel.');

    let x = Number(args.x);
    let y = Number(args.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('click_at needs numeric x and y.');

    if (args.from_image) {
      x /= view.dpr || 1;
      y /= view.dpr || 1;
    }
    x = Math.round(x);
    y = Math.round(y);

    if (x < 0 || y < 0 || x > view.w - 1 || y > view.h - 1) {
      throw new Error(`(${x}, ${y}) is outside the ${view.w}x${view.h} viewport. Scroll it into view first.`);
    }

    const before = await evalIn(panelId, `__bp.hitTest(${x}, ${y})`);
    const point = { x, y };
    const mask = maskOf(args.keys);
    await sendMouse(panelId, args.double ? planDoubleClick(point, { mask }) : planClick(point, { mask }));
    return { ok: true, via: 'cdp', clicked: point, on: before?.label || null };
  },

  async scroll_page(args, panelId) {
    const view = await evalIn(panelId, '__bp.viewport()');
    const at = {
      x: Number.isFinite(Number(args.x)) && args.x != null ? Math.round(Number(args.x)) : Math.round((view?.w || 1000) / 2),
      y: Number.isFinite(Number(args.y)) && args.y != null ? Math.round(Number(args.y)) : Math.round((view?.h || 800) / 2),
    };
    await sendMouse(panelId, planScroll(at, { dx: args.dx || 0, dy: args.dy ?? 600 }));
    return { ok: true, via: 'cdp', dx: args.dx || 0, dy: args.dy ?? 600, at };
  },

  async press_key(args, panelId) {
    await sendKey(panelId, args.keys || 'Enter');
    return { ok: true, via: 'cdp', pressed: args.keys };
  },

  async capture_screenshot(_args, panelId) {
    const [dataUrl, view] = await Promise.all([
      call('screenshot', { panelId }),
      evalIn(panelId, '__bp.viewport()'),
    ]);
    return { ok: true, dataUrl, viewport: view };
  },
};

/* ------------------------------------------------------------------ entry */

/**
 * Run one tool. Page tools get the panel id injected; app commands (open_panel,
 * navigate, focus_panel, ...) go straight to the host, which owns them.
 */
export async function executeJ(name, args = {}, panelId = 0) {
  if (BROWSER[name]) {
    const target = Number(args.panelId) || panelId;
    if (!target) throw new Error('Pass panelId for the browser action.');
    return browserAction(name, args, target);
  }
  if (PAGE[name]) {
    // A page tool may target any panel, not only the one on screen. That is
    // what lets one agent work several views in a task.
    const target = Number(args.panelId) || panelId;
    if (!target) {
      throw new Error(
        'No panel was named. There is no active tab — pass panelId (survey_panels lists them).',
      );
    }
    return PAGE[name](args, target);
  }
  return call(name, { ...args, panelId: args.panelId || panelId || 0 });
}

export const PAGE_TOOLS = new Set(Object.keys(PAGE));
