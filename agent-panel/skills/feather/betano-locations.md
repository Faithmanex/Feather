## Betano locations mapped from the global site

`https://www.betano.com/` is the corporate location list. These locales run the
same Kaizen sportsbook build (verified: release `181.4`, identical app bundle,
same `danae-webapi` feed), so the installed goal watcher reads scores on all of
them the same way it does on `betano.ng`:

- `https://www.betano.ng/` (Nigeria — default)
- `https://www.betano.com.gh/` (Ghana)
- `https://www.betano.ca/` (Canada)
- `https://www.betano.co/` (Colombia)
- `https://www.betano.pe/` (Peru)
- `https://www.betano.cz/` (Czechia)
- `https://www.betano.bg/` (Bulgaria)
- `https://www.betano.bet.ar/` (Argentina)
- `https://ro.betano.com/` (Romania)
- `https://ec.betano.com/` (Ecuador)
- `https://www.betanosports.com/` (Chile)
- `https://www.betano.pt/` (Portugal — same platform, serves a country-ban page
  outside Portugal)
- `https://www.betano.de/` (Germany — same, country-ban outside Germany)
- `https://www.betano.dk/` (Denmark — same, country-ban outside Denmark)
- `https://www.betanosports.be/` (Belgium — same, country-ban outside Belgium)
- `https://www.betano.com.mx/` (Mexico; `betano.mx` does not exist)

Each locale only serves the real app from its own country: from a US IP every
one of them shows the 403 splash, and from a different licensed country they
show a `myaccount/ban/country-...` page. The proxy therefore has to match the
locale you open, one country at a time.

Not the same platform, do not promise scores:

- `https://www.betano.co.uk/` — a BVGroup white-label (BV Gaming Limited,
  Gibraltar), not Kaizen: `data-testid` + `bvs-*` classes and its own WebSocket
  feed instead of the `data-qa` scoreboard and Danae feed. The goal watcher is
  no longer injected there at all, so no badge and no scores appear. Supporting
  it needs a separate UK adapter and a UK egress to test.
- `https://www.betano.bet.br/` — from outside Brazil it redirects to the
  regulator page `brasilsembets.gov.br`; needs a Brazilian egress and may still
  be blocked.
- `https://www.betano.be/` is only a marketing hub; the Belgian sportsbook is
  `betanosports.be`.

Betting accounts can be saved with a Betano location URL (Accounts form shows
the URL field for Betano, with this list as suggestions).
