# SB Fast Bet — SportyBet (mobile)

The football.com **FC Fast Bet** engine, ported to **SportyBet mobile**
(`sportybet.com/ng/m`). Same HUD, same feel, same 3-stage hotkey flow, same
profit-cap stake math and auto-rebet — with SportyBet's own DOM wired in.

## The 3 stages

| Stage | Hotkey | What it does |
|---|---|---|
| **1 · ATTACK** | `1` (Home) / `4` (Away) | clicks the team's outcome in the bound market, opens the betslip, types the capped stake on the keypad |
| **2 · DANGEROUS** | `2` / `5` | clicks **Place Bet** → the **Confirm to Pay** sheet opens |
| **3 · GOAL** | `3` / `6` | clicks **Confirm** → the bet is placed |
| **RESET** | `0` / `Esc` | cancels the confirm/keypad and clears the betslip |

One-shots `n` / `m` run Attack→Place (→Confirm if *One-shot auto-confirm* is on).

## SportyBet specifics handled

- **Lazy markets.** Only a few `.m-market` cards are mounted at a time. The
  extension scrolls to bring the bound market into the DOM before selecting.
- **Dynamic goal market.** The next-scoring-event market is `market-key="market-8"`;
  its title changes with the score (`Next Goal` 0-0 → `1st Goal` → `2nd Goal`
  → `3rd Goal` …). Bind by **Key** (`market-8`, default) rather than title.
- **Custom keypad.** Stake is typed via the on-screen keypad (`Clear` → digits →
  `Done`), verified against `[data-op=betslip-single-stake]`.
- **Confirm to Pay sheet.** `[data-op=betslip-confirm-wrap]` →
  `[data-op=betslip-confirm]` / `[data-op=betslip-confirm-cancel]`.
- **Balance.** Not shown on the match page; read from the open betslip
  (`[data-op=betslip-multi-balance]`) and tracked across rebets.
- **Stale/unavailable picks** left in the betslip from a previous session are
  cleared automatically before a new attack (otherwise it becomes a multi-bet).
- **Min stake.** SportyBet's minimum is 10 NGN, so the rebet step-down is
  floored at the minimum (it holds at 10 instead of going to 9/8/…).
- **Promo popups** (e.g. Sporty Survivor) and the first-run guide popup are
  dismissed automatically (`[data-op=close_guide_button]`).

## Controls (HUD)

Identical to the football.com HUD: draggable, `–` minimise, `×` hide
(`Ctrl+Shift+F` toggles).

**Always visible:** the readout (Bound / Home / Away / Team / Stake / Win /
Bal), Profit Cap, Min/Max, Market title, Market **Key**, Pick Market / Pick
Home / Pick Away, the **Auto-place on goal (real bet)** toggle, a **keyboard
hotkey guide** (text — the controls are driven by hotkeys), and the log.

**Collapsed "▸ Advanced settings"** (click to expand): One-shot auto-confirm,
the 365-goal section (arm / side / focus tab), Invert Home/Away, Simulate goal,
and Auto-rebet (Max, Min bal, Rebet sel).

Hotkeys: `1`/`4` attack Home/Away, `2`/`5` place bet, `3`/`6` confirm,
`0`/`Esc` reset, `n`/`m` one-shot Home/Away.

## Aux market (two-game ticket)

Open the second live SportyBet game in another tab. On that game's HUD, click
**Pick Aux**, then click one exact outcome from another game, including a game
that has not started. The selected game, market,
and outcome appear under **Aux market** in every SportyBet tab. **Clear Aux**
turns it off. The aux pick is saved across tab reloads.

With **API direct** enabled, each Home/Away signal sends the active game's
selection and the saved aux selection as **one multiple bet with one stake**.
The stake is calculated from the active game's odds exactly as before. The
aux game's current odds are checked again before each order. Sending,
placement, and rejection also show toasts. DOM submit mode is blocked while an
aux pick is active.

Aux picks work on **live and not-started games**: SportyBet publishes one board
per product (1 = live, 3 = pre-match) and a not-started event still answers the
live product with a short shell, so `sb-api.js` merges both boards and tags each
market with the product the ticket needs.

If the aux leg cannot be re-quoted (line pulled, market suspended, or the pick
was taken from the active game), the order is **not sent**. Dropping it would
turn the multiple into a single at full stake — a different bet — so that only
happens with **Place single if aux unavailable** ticked. The log names which
case stopped the order.

## Slow account warning

Sportly measures the time from sending an order request until the order endpoint
returns a result. Two consecutive responses of at least 3 seconds, or one of
at least 6 seconds, show a warning toast and a **SLOW?** badge asking the user
to test that account. A follower account also reports the warning to the sync
master. Warnings are limited to one every 5 minutes; three responses under
2 seconds clear the badge. This is an observed delay, not a diagnosis of its
cause.

## bet365 & Betano goal bridges

- **bet365 Bridge:** `bet365-watch.js` (bet365) + `bet365-hook.js` (zap-protocol-v1 WebSocket frames at T+0ms).
- **Betano Bridge:** `betano-watch.js` (Betano live match pages) + `betano-hook.js` (Lightstreamer/WebSocket/API deltas at T+0ms).
  - Open any live match on Betano (e.g. `https://www.betano.ng/live/.../:id` or `/live`).
  - The **BETANO GOAL WATCHER** badge appears with live score, status, match auto-binding from URL, and interactive "Pick match" / "Simulate" controls.
  - Relays `BETANO_GOAL` & `BETANO_CLOCK` to background.js → arms/confirms on SportyBet at T+0ms.
- On a detected goal it plays a tone, pulses, and (if **On 365/Betano goal, arm** is on) pre-selects the chosen side and stakes it. With **Auto-place on goal** on it runs the whole sequence. Use **Simulate goal** to test safely.

## Install (unpacked)

1. Chrome for Testing: `chrome-launcher\cft136\chrome-win64\chrome.exe` (Chrome
   137+ refuses `--load-extension`). Or via `Launch Chrome Instances.cmd`.
   For SportyBet: `Launch Chrome Instances.cmd -Url https://www.sportybet.com/ng/m`.
2. `chrome://extensions` → Developer mode → **Load unpacked** → this folder.
3. Open a SportyBet match (mobile site), pick a market, and use `1`/`4`.

## Verified live (Oct 2026)

- Attack → Place → Confirm placed real ₦10 pre-match singles on the
  `1st Goal` (market-8) market; success sheet confirmed each time.
- Auto-rebet ran the loop (`rebet finished — 3 placed`) and returned to the
  normal interface.
- Goal bridge armed a side on a simulated goal.

> ⚠️ Places real bets with real money. Use at your own risk.

## Master / follower sync in Feather

Panels can follow a master panel. Set one panel's sync role to **Master**
(with the game page open) and the others to **Follower**. The master sends
its sync actions — API order, strike/attack/confirm/reset, mirrored page
actions, settings (CONFIG) — directly panel-to-panel through the Feather
host relay (the WebSocket sync hub is also used when one is connected;
followers dedupe, so an action never executes twice). Follower status and
order results (telemetry) travel back the same way. Relay is same-platform
only: SportyBet panels sync with SportyBet panels, football.com panels with
football.com panels.

For an **API order** the follower does **not** need the game page open: the
master's signal carries the full selection (event/market/outcome/odds), and
the follower places it with its own stake scaling, balance and session
checks. The follower panel only needs a SportyBet page where it is logged
into the follower account. Roles must be set explicitly — panels start as
independent and ignore sync signals until set to Master/Follower.
Followers never self-order on raw goal/odds-lock signals; they wait for the
master's API signal, so there is no double bet.
