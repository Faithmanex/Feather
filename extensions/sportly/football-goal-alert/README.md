# FC Goal Alert — bet365 → football.com

Watches a live fixture on **bet365** or Betano and, the moment its score
increases, alerts you and acts on the matching football.com market. With
**API direct** and auto-place enabled, it sends the order automatically.

## Components

| File | Where it runs | Role |
|---|---|---|
| `bet365-watch.js` | `https://*.bet365.com/*` | Reads the live score of the picked fixture on bet365; on a score increase sends `BET365_GOAL` |
| `betano-watch.js` | `https://*.betano.ng/*`, `*.betano.com` | Reads live score/clock on Betano live match pages; on score increase sends `BETANO_GOAL` |
| `background.js` | service worker | Notification + focuses the football.com tab + relays `GOAL_ALERT` |
| `content.js` | `https://www.football.com/*` | The FC FAST BET HUD; on `GOAL_ALERT` plays a tone, pulses, and pre-fills the bet (stage 1) |
| `hud.css` | football.com | HUD styling |

## Setup

1. `chrome://extensions` → Developer mode → **Load unpacked** → this folder
   (`football-goal-alert`). Do **not** also run `football-profit-cap` — both
   inject a HUD on football.com.
2. On **bet365**: open **In-Play** for the sport and pick the fixture
   (e.g. Ice Hockey `#/IP/B17`, Football `#/IP/B1`). The **FC GOAL WATCHER**
   badge appears bottom-right.
   - Click **Pick match**, then click your fixture row (like football.com's
     Pick Market). Or type the team names in **Match** and **Save**.
3. On **football.com**: open the **same match**. In the HUD set:
   - **Profit cap**, **Min/Max**, and the **Market** title (exact text), or use
     **Pick Market**.
   - **"On 365 goal, arm"** = on, choose side (**Home** / **Away** / **Scorer** / **Conceded**), and optionally check **auto-confirm** if you want the full sequence placed and confirmed automatically.
4. Test with the badge's **Simulate goal** button.

## What happens on a score change

Notification + goal tone + football.com tab focused.
- **When auto-confirm is OFF**: betslip is **pre-filled** (side selected, capped stake typed) → HUD shows **DANGEROUS**. You then press **`2`** (Place Bet) and **`3`/`6`** (Confirm).
- **When auto-confirm is ON**: the extension automatically runs the full 3-stage sequence (**Attack → Dangerous → Confirm**) end-to-end without requiring manual keypresses.

## Supported sports (verified on football.com, Oct 2026)

The bet365 watcher reads any 2-team sport. What matters is whether football.com
offers a **Home/Away "next scoring event"** market:

| Sport | Home/Away goal market | Notes |
|---|---|---|
| Football | ✅ `1st Goal` / `2nd Goal` / `Next Goal` | Main tab; the intended flow |
| Ice Hockey | ✅ `1st period - 1st goal` | **Periods** tab; Home / **None** / Away |
| Basketball | ❌ | only `Winner (incl. OT)` / Over-Under |
| American Football | ❌ | only `Winner (incl. OT)` |

For sports without a goal market, you can only bind `Winner` / `1X2`, which
re-arms on every score — not a goal bet.

> Live markets are **suspended/hidden during breaks** (e.g. hockey intermission),
> and outcome buttons only render after a market is **expanded**. Bind the exact
> live title, or use Pick Market.

## Controls (football.com HUD)

- `1`/`4` attack Home/Away · `2`/`5` Dangerous · `3`/`6` Goal · `0`/`Esc` reset.
- `h`/`a` one-shot sequence. `GOAL auto-confirms` affects only those one-shots.
- Watcher badge: **Match** + **Poll ms** + **watch** + **Save** + **Simulate goal** + **Pick match**.

## Aux market and order feedback

Open the second live game in another football.com tab. On its HUD, click
**Pick Aux**, then one exact outcome from another game, including a game that
has not started. The aux pick stays saved across tabs and
reloads until **Clear Aux** is used. With API direct enabled, each Home/Away
signal sends the active pick and aux pick as one two-game ticket with one
stake. The active game's odds determine that stake. If the aux outcome is
unavailable, the active game is sent alone and a warning toast appears.

Toasts show when an order is being prepared, sent, placed, rejected, or
blocked. A **SLOW?** badge and toast ask the user to test an account after two
consecutive order responses of at least 3 seconds or one of at least 6
seconds. Three responses under 2 seconds clear the badge. A follower account
also alerts the sync master. These times show observed order delay; they do
not identify its cause. DOM submit mode is blocked while an aux pick is active.

## Caveats

- **No match cross-check**: it arms whatever market is bound on football.com, so
  keep the same match on both sites.
- **bet365 selectors** are the in-play `ovm-` classes (`.ovm-Fixture`,
  `.ovm-ScorePill`, `[class*="TeamName"]`, `[class*="InPlayTimer"]`); the badge
  has a fallback selector field in case bet365's class names change.
- This tool drives **real bets with real money**. Use at your own risk.

## Master / follower sync in Feather

Panels can follow a master panel. Set one panel's sync role to **Master**
(with the game page open) and the others to **Follower**. The master sends
its sync actions — API order, strike/attack/confirm/reset, mirrored page
actions, settings (CONFIG) — directly panel-to-panel through the Feather
host relay (the WebSocket sync hub is also used when one is connected;
followers dedupe, so an action never executes twice). Follower status and
order results (telemetry) travel back the same way.

For an **API order** the follower does **not** need the game page open: the
master's signal carries the full selection (event/market/outcome/odds), and
the follower places it with its own stake scaling, balance and session
checks. The follower panel only needs a football.com page where it is
logged into the follower account. Roles must be set explicitly — panels
start as independent and ignore sync signals until set to Master/Follower.
Followers never self-order on raw goal/odds-lock signals; they wait for the
master's API signal, so there is no double bet. Betano goal/clock/odds-lock
signals are relayed to football.com panels too, filtered to the fixture
each panel is showing.

## Future implementations (required)

- **Confirm non-NG Football.com API endpoints before using GH/KE accounts**:
  `content.js` dynamically maps `FC_COUNTRY` (`ng`/`gh`/`ke`) into `API_HDRS.operid` (`8`/`7`/`1`),
  but all five API calls remain hardcoded to `/api/ng/`:
  - `content.js:4289` — `/api/ng/base/cipher`
  - `content.js:4363` — `/api/ng/factsCenter/event`
  - `content.js:4379` — `/api/ng/factsCenter/wapConfigurableIndex${kind}Events`
  - `content.js:4390` — `/api/ng/factsCenter/sportList`
  - `content.js:4741` — `/api/ng/orders/order`
  In addition, `src/Sportly/SportlyWorkspace.cpp:1388` (`FillLogin`) hardcodes `https://www.football.com/ng/m/`
  (and `https://www.sportybet.com/ng/m/`). Verify the live GH/KE endpoint paths and login entry URLs before
  enabling non-NG accounts.

