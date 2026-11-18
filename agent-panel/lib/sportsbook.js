// SportyBet and Betano knowledge, for Feather only.
//
// This file deliberately does not live in browser-cowork/lib. That library is
// the shared page agent: the Chrome extension loads it into every tab, and
// nothing in it knows what a betting site is. The HUD readouts, the market keys
// and the live-list rows below are Feather's job — it is the app that runs
// SportyBet panels — so they live here and Feather injects them.
//
// Exposed as window.__sb. Loaded after page-agent.js, which it does not use.
(() => {
  if (globalThis.__sb) return;

  const norm = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

  // Team names differ between books in case, spacing and punctuation only. This
  // is as far as normalising goes on purpose: "CD Árabe Unido" and "CD Arabe
  // Unido FC" are two different fixtures, and a looser match would pair them.
  const teamKey = (v) =>
    norm(v)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const isVisible = (el) => {
    if (!el) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    const r = el.getBoundingClientRect();
    return r.width >= 4 || r.height >= 4;
  };

  /* ------------------------------------------------------------ fixture ---- */

  // "Set up 4 live games" is unanswerable if every panel reports the same title:
  // the agent cannot tell a fixture list from a match page, or one panel's game
  // from another's. SportyBet and Betano both print two team names under
  // different class names, so read those, then the most prominent heading, then
  // the URL — never the first match on a listing page.
  function fixture() {
    const names = [];
    const add = (value) => {
      let text = norm(value || '');
      // SportyBet renders the score inside the team element: "Qatar 0".
      text = text.replace(/\s+\d{1,2}$/, '').trim();
      if (!text || text.length > 48) return;
      if (names.some((n) => n.toLowerCase() === text.toLowerCase())) return;
      names.push(text);
    };

    const fromUrl = () => {
      const m = /[/_]([A-Za-z0-9.'’%()-]+)_vs_([A-Za-z0-9.'’%()-]+)(?:[/?_]|$)/.exec(
        decodeURIComponent(location.pathname || ''),
      );
      if (!m) return '';
      const clean = (s) => s.replace(/_/g, ' ').trim();
      return `${clean(m[1])} vs ${clean(m[2])}`;
    };

    // Explicit sides first: this is what a Betano event page exposes, and its
    // header carries the full names while the score box next to it carries three
    // letter codes. `querySelector` with a list answers in document order, not
    // selector order, which is how a hidden `home-team` badge once won over the
    // visible `home-team-info`; so the selectors are tried one at a time.
    const firstVisible = (selectors) => {
      for (const selector of selectors) {
        const el = [...document.querySelectorAll(selector)].find(isVisible);
        if (el) return el;
      }
      return null;
    };

    const home = firstVisible([
      '[data-qa="home-team-info"]',
      '[data-qa*="home-team"]',
      '[data-qa*="participant-home"]',
      '[class*="home-team"]',
      '[class*="homeTeam"]',
    ]);
    const away = firstVisible([
      '[data-qa="away-team-info"]',
      '[data-qa*="away-team"]',
      '[data-qa*="participant-away"]',
      '[class*="away-team"]',
      '[class*="awayTeam"]',
    ]);
    if (home && away) {
      add(home.textContent);
      add(away.textContent);
      if (names.length === 2) return `${names[0]} vs ${names[1]}`;
    }

    // Two elements, one per team, and the page had better contain exactly two:
    // a listing page has dozens, and naming its first match would be a lie.
    const pair = (selector) => {
      const els = [...document.querySelectorAll(selector)].filter(isVisible);
      if (els.length !== 2) return null;
      names.length = 0;
      for (const el of els) add(el.textContent);
      return names.length === 2 ? `${names[0]} vs ${names[1]}` : null;
    };

    // SportyBet mobile: two team-name elements carrying the score.
    const sporty = pair('[class*="team-name"]');
    if (sporty) return sporty;

    // Betano's event page prints both names inside one participants block, so
    // the pair lives one level down rather than being two sibling elements.
    const betano = pair('[data-qa="participants"] .tw-truncate');
    if (betano) return betano;
    // A single event page that exposes exactly two participants.
    const participants = pair('[data-qa*="participant"], [class*="participant-name"]');
    if (participants) return participants;

    // "A vs B" in one heading.
    const heading = document.querySelector('h1, [class*="match-title"], [class*="event-title"]');
    const text = heading ? norm(heading.textContent) : '';
    const parts = text.split(/\s+(?:vs\.?|v|-|–|—)\s+/i).map((p) => p.trim());
    if (parts.length === 2) {
      names.length = 0;
      add(parts[0]);
      add(parts[1]);
      if (names.length === 2) return `${names[0]} vs ${names[1]}`;
    }

    // Last resort, and the most reliable one on a match page whose header is
    // off-screen or re-rendered: the fixture is in the URL.
    return fromUrl();
  }

  /* ------------------------------------------------------- the SB HUD ------ */

  // The HUD's own state lives in the extension's isolated world, so
  // window.SportlySB is undefined here even while the HUD is on screen. What is
  // shared is the DOM: every readout is rendered into an element with an sbfb-
  // id. Reading those is what makes "is this panel bound?" one short call
  // instead of a full observation per panel.
  const hudEl = () => document.getElementById('sbfb-hud') || document.querySelector('[id^="sbfb-hud"]');

  const hudText = (id) => {
    const el = document.getElementById(id);
    const raw = el ? (el.value !== undefined && el.value !== '' ? el.value : el.textContent) : '';
    return norm(raw || '');
  };

  // The HUD writes an em dash or a hyphen when a field is empty.
  const emptyReadout = (v) => !v || v === '—' || v === '–' || v === '-';

  function hudState() {
    if (!hudEl()) return { present: false };

    const bound = hudText('sbfb-bound');
    return {
      present: true,
      stage: (hudText('sbfb-state') || 'idle').toLowerCase(),
      fixture: fixture(),
      bound: emptyReadout(bound) ? '' : bound.replace(/^"|"$/g, ''),
      marketKey: hudText('sbfb-marketkey'),
      marketTitle: hudText('sbfb-market'),
      oddsHome: emptyReadout(hudText('sbfb-ho')) ? null : hudText('sbfb-ho'),
      oddsAway: emptyReadout(hudText('sbfb-ao')) ? null : hudText('sbfb-ao'),
      team: emptyReadout(hudText('sbfb-team')) ? null : hudText('sbfb-team'),
      stake: emptyReadout(hudText('sbfb-stake')) ? null : hudText('sbfb-stake'),
      win: emptyReadout(hudText('sbfb-win')) ? null : hudText('sbfb-win'),
      balance: emptyReadout(hudText('sbfb-bal')) ? null : hudText('sbfb-bal'),
      confirmSheet: !!document.querySelector('[data-op=betslip-confirm-wrap]'),
    };
  }

  /** The market cards the page has mounted right now, keyed. */
  function marketCards() {
    return [...document.querySelectorAll('.m-market[market-key]')]
      .map((el) => ({
        key: el.getAttribute('market-key') || '',
        title: norm(
          (el.querySelector('.m-market-title .text') || el.querySelector('.m-market-title') || {}).textContent ||
            '',
        ),
      }))
      .filter((m) => m.key);
  }

  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * Bring a lazily-mounted market card into the DOM.
   *
   * SportyBet mounts markets as the page scrolls, and a card that is not mounted
   * looks exactly like a market that does not exist. Without this walk, "not
   * mounted" and "not offered" are the same answer, and only one is true.
   */
  async function mountMarket(key) {
    if (!key) return null;
    const find = () => document.querySelector(`.m-market[market-key="${key}"]`);
    const found = find();
    if (found) return found;

    const y0 = window.scrollY;
    try {
      for (let i = 0; i < 8; i += 1) {
        const atBottom =
          window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 60;
        if (atBottom && i > 0) break;
        window.scrollBy(0, 400);
        await sleepMs(200);
        const card = find();
        if (card) {
          card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          return card;
        }
      }
    } finally {
      if (!find()) window.scrollTo(0, y0);
    }
    return null;
  }

  /** The same walk, but satisfied by the first keyed market of any kind. */
  async function mountAnyMarket() {
    if (document.querySelector('.m-market[market-key]')) return;
    for (let i = 0; i < 8; i += 1) {
      window.scrollBy(0, 400);
      await sleepMs(180);
      if (document.querySelector('.m-market[market-key]')) return;
    }
  }

  /**
   * Bind a market by key, through the HUD's own key field.
   *
   * The failure this replaces: Pick Market binds whatever card is nearest the
   * click, and in a narrow panel that was routinely the wrong market.
   *
   * Two traps are handled here. The HUD's own binder falls back to the *first
   * card on the page* when a key matches nothing and no title is set, so a typo
   * silently bound a different market — this proves the card is mounted before
   * letting the HUD near it. And values go through the native setter, because
   * the site's inputs ignore a plain assignment.
   */
  async function bindMarket(marketKey, title) {
    if (!hudEl()) {
      return {
        ok: false,
        missingHud: true,
        error:
          'The SB Fast Bet HUD is not on this page, so there is no market to bind. ' +
          'Reload the panel first — the extension injects the HUD on load and a ' +
          'reload is usually all it takes. If it is still missing, this is not a ' +
          'SportyBet match page.',
      };
    }

    const key = norm(marketKey);
    const wanted = norm(title);
    if (!key && !wanted) return { ok: false, error: 'marketKey is required, e.g. "market-8".' };

    const keyInput = document.getElementById('sbfb-marketkey');
    const titleInput = document.getElementById('sbfb-market');
    if (!keyInput || !titleInput) {
      return {
        ok: false,
        error: 'The HUD is on the page but its market fields are not, so it cannot be driven from here.',
      };
    }

    const setField = (el, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };

    // The HUD keeps one of the two: a title clears the key and vice versa. So
    // clear both first, then set the one that was asked for.
    setField(titleInput, '');
    setField(keyInput, '');

    if (!wanted && key && !(await mountMarket(key))) {
      await mountAnyMarket();
      const available = marketCards();
      return {
        ok: false,
        marketKey: key,
        error:
          `No market with key "${key}" is on this page, so nothing was bound (the HUD would otherwise ` +
          'fall back to the first market it can see). Markets mount as the page scrolls, and a late-stage ' +
          'match drops them as it progresses. ' +
          (available.length
            ? 'This page offers the keys in available — choose the goal market from there.'
            : 'Nothing is mounted: open a market tab (All, Goals) on the match page first.'),
        available,
      };
    }

    // One or the other, never both: the HUD's title field clears its key field,
    // so setting both would leave whichever ran second in charge.
    if (wanted) setField(titleInput, wanted);
    else setField(keyInput, key);

    // renderHud is synchronous, but the page's own market listener may not have
    // run yet; a few frames is cheaper than a wrong answer.
    let state = hudState();
    for (let i = 0; i < 6 && !state.bound; i += 1) {
      await sleepMs(120);
      state = hudState();
    }

    const available = marketCards();

    if (!state.bound) {
      // "Not found" is only useful if it says what *is* there.
      if (!available.length) {
        await mountAnyMarket();
        available.push(...marketCards());
      }

      const hasKey = available.some((m) => m.key === key);
      return {
        ok: false,
        marketKey: state.marketKey || key,
        error: hasKey
          ? `"${key}" is mounted but the HUD would not bind it: the card must offer two sides.`
          : `No market with key "${key}" is mounted on this page. Markets mount as the page scrolls, and a ` +
            'late-stage match drops them as it progresses (a 4-0 game has no 1st Goal card at all). ' +
            (available.length
              ? 'This page currently offers the keys in available — pick the goal market from there.'
              : 'Nothing is mounted: open a market tab (All, Goals) on the match page first.'),
        available,
      };
    }

    return {
      ok: true,
      marketKey: state.marketKey || key,
      bound: state.bound,
      home: state.oddsHome,
      away: state.oddsAway,
      stage: state.stage,
      fixture: state.fixture,
    };
  }

  /* --------------------------------------------------------- live rows ----- */

  /** The row elements of the live and upcoming lists, with their status. */
  function liveRowEls() {
    const out = [];
    const seen = new Set();
    const add = (el, status) => {
      if (!el || seen.has(el) || !isVisible(el)) return;
      seen.add(el);
      out.push({ el, status });
    };

    // data-op is the semantic hook; the classes are what changed between two
    // builds of the same page.
    for (const el of document.querySelectorAll('[data-op="label-event-live"], .m-event-live, .m-live-row')) {
      add(el, 'live');
    }
    for (const el of document.querySelectorAll('[data-op="label-prematch"], .m-event-sport, .m-sports-row')) {
      add(el, 'upcoming');
    }
    return out;
  }

  const rowTeams = (row) =>
    [...row.querySelectorAll('.m-info-cell .team, .team')].map((el) => norm(el.textContent)).filter(Boolean);

  /**
   * The live list as rows, not text: fixture, clock, period, score, and which
   * extra markets the row offers.
   *
   * Picking a fixture by eye from a screenshot is how you end up staging a game
   * that kicked off ninety minutes ago. `nextGoal` is the honest answer to "can
   * this fixture carry a goal market at all?".
   */
  function liveRows() {
    const rows = [];

    for (const { el: row, status } of liveRowEls()) {
      const teams = rowTeams(row);
      if (teams.length < 2) continue;

      const score = [...row.querySelectorAll('.m-table-cell.score .set-score, .set-score')].map((el) =>
        norm(el.textContent),
      );
      const chips = [...row.querySelectorAll('.m-additional-market-wrapper .m-info-cell')].map((el) =>
        norm(el.textContent),
      );
      const rect = row.getBoundingClientRect();

      rows.push({
        status,
        home: teams[0],
        away: teams[1],
        score: score.length >= 2 ? `${score[0]}-${score[1]}` : '',
        // A live row has a running clock and a period; an upcoming one has a
        // kickoff time. Reporting kickoff as "clock" would be the lie that made
        // a finished match look playable.
        clock: norm(row.querySelector('.m-event-time')?.textContent || ''),
        period: norm(row.querySelector('.match-status')?.textContent || ''),
        kickoff: norm(row.querySelector('.m-time')?.textContent || ''),
        league: norm(row.querySelector('.m-league-name')?.textContent || ''),
        gameId: norm(row.querySelector('.m-game-id')?.textContent || '').replace(/^ID\s*/i, ''),
        markets: chips,
        // Unknown on an upcoming row: the chips are only rendered for live.
        nextGoal: chips.length ? chips.some((c) => /goal/i.test(c)) : null,
        // No href on these rows — the click is what routes. These are viewport
        // coordinates for click_at, and inViewport says whether it can be hit.
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2),
        inViewport: rect.bottom > 0 && rect.top < window.innerHeight,
      });
    }

    return rows;
  }

  /**
   * Open a live fixture by clicking its row.
   *
   * The click is dispatched on the row's team cell rather than at a point. A
   * coordinate click on a live row is swallowed before it reaches the page's
   * handler — the row is a dense table of odds buttons under a moving score
   * animation — while a click on the cell is the one that routes. It also cannot
   * land on an odds chip and put a stray selection in the bet slip.
   */
  function clickRow({ home, away } = {}) {
    const want = [teamKey(home), teamKey(away)].filter(Boolean).sort().join('|');
    if (want.split('|').filter(Boolean).length !== 2) {
      return { ok: false, error: 'both team names are required' };
    }

    for (const { el: row } of liveRowEls()) {
      const teams = rowTeams(row);
      if (teams.length < 2) continue;
      if ([teamKey(teams[0]), teamKey(teams[1])].sort().join('|') !== want) continue;

      row.scrollIntoView({ block: 'center', inline: 'nearest' });
      const cell = row.querySelector('.m-info-cell') || row;
      cell.click();
      return { ok: true, clicked: `${teams[0]} vs ${teams[1]}`, url: location.href };
    }

    return { ok: false, missing: true, error: `no live row on this page is ${home} vs ${away}` };
  }

  /* ----------------------------------------------------------- betano ----- */

  /**
   * Betano's live list as rows: both team names and the event link.
   *
   * Unlike SportyBet's, these rows are anchors, so the fixture can be opened by
   * navigating to the href instead of clicking a point. A link is only an event
   * if it is at least /live/<slug>/<id>/ — the lobby and the competition pages
   * are /live/ and /live/<sport>/ and must not be offered as a fixture.
   */
  function betanoRows() {
    const rows = [];
    const seen = new Set();

    for (const a of document.querySelectorAll('a[href*="/live/"]')) {
      if (!isVisible(a)) continue;

      const names = [...a.querySelectorAll('[data-qa="participants"] .tw-truncate')]
        .map((el) => norm(el.textContent))
        .filter(Boolean);
      if (names.length < 2) continue;

      let href = '';
      try {
        const url = new URL(a.getAttribute('href') || a.href, location.href);
        if (!/^\/live\/(?:[^/]+\/)+[A-Za-z0-9_-]{4,}\/?$/.test(url.pathname)) continue;
        href = url.href;
      } catch {
        continue;
      }
      if (seen.has(href)) continue;
      seen.add(href);

      rows.push({
        status: 'live',
        home: names[0],
        away: names[1],
        href,
        id: href.split('/').filter(Boolean).pop() || '',
      });
    }

    return rows;
  }

  /* ------------------------------------------------------------- tabs ----- */

  /**
   * Where a market tab is, for a pointer click.
   *
   * The Goals tab mounts its markets on a real pointer press: a scripted
   * .click() dispatches the event and the page re-renders nothing, so the only
   * thing this can honestly return is a point to click at.
   */
  function tabPoint(label) {
    const want = norm(label).toLowerCase() || 'goals';
    // The site labels this tab "Goal" in one build and "Goals" in another, and a
    // tab that is not clicked mounts nothing — so both spellings count.
    const isTab = (text) => text === want || text === want.replace(/s$/, '');
    const items = [...document.querySelectorAll('.m-snap-nav-item, [role="tab"]')].filter(isVisible);
    const el = items.find((item) => isTab(norm(item.textContent).toLowerCase()));
    if (!el) {
      return { found: false, candidates: items.map((item) => norm(item.textContent)).filter(Boolean) };
    }

    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = el.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    return {
      found: true,
      label: norm(el.textContent),
      x,
      y,
      inViewport: x > 0 && y > 8 && y < window.innerHeight - 8,
    };
  }

  /**
   * Every market card this tab will mount, keyed and titled.
   *
   * SportyBet mounts markets as the page scrolls, so reading what is on screen
   * answers "what is mounted", not "what does this tab offer" — and a goal card
   * that is not mounted looks exactly like a goal market that does not exist.
   * This walks the page the way mountMarket does, keeps every card it sees, and
   * puts the scroll position back.
   */
  async function scanMarkets() {
    const seen = new Map();
    const keep = () => {
      for (const card of marketCards()) if (!seen.has(card.key)) seen.set(card.key, card);
      return seen.size;
    };

    const y0 = window.scrollY;
    keep();
    try {
      for (let i = 0; i < 12; i += 1) {
        const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 60;
        if (atBottom && i > 0) break;
        window.scrollBy(0, 420);
        await sleepMs(220);
        keep();
      }
    } finally {
      window.scrollTo(0, y0);
    }

    return [...seen.values()];
  }

  globalThis.__sb = {
    fixture,
    hudState,
    bindMarket,
    liveRows,
    betanoRows,
    clickRow,
    tabPoint,
    marketCards,
    scanMarkets,
  };
})();
