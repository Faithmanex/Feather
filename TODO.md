# Future Implementations & Required Follow-Ups

## 1. Confirm non-NG Football.com (and SportyBet) API endpoints
Before enabling Ghana (`gh`) or Kenya (`ke`) Football.com accounts:

- `extensions/sportly/football-goal-alert/content.js` dynamically maps `FC_COUNTRY` (`ng` -> `8`, `gh` -> `7`, `ke` -> `1`) into `API_HDRS.operid`, **but all five API paths are still hardcoded to `/api/ng/`**:
  - `content.js:4289`: `/api/ng/base/cipher`
  - `content.js:4363`: `/api/ng/factsCenter/event`
  - `content.js:4379`: `/api/ng/factsCenter/wapConfigurableIndex${kind}Events`
  - `content.js:4390`: `/api/ng/factsCenter/sportList`
  - `content.js:4741`: `/api/ng/orders/order`
- `src/Sportly/SportlyWorkspace.cpp:1388` (`FillLogin`) also hardcodes `https://www.football.com/ng/m/` and `https://www.sportybet.com/ng/m/`.
- `extensions/sportly/sportybet-fast-bet/` similarly hardcodes `/api/ng/` in `sb-api-session.js:142` and `sb-api.js:96,118,129,496`.

**Required work:** Confirm the actual GH/KE endpoint URLs against live sessions (never assume `/api/${FC_COUNTRY}/...` without verifying), parameterize the endpoints and `FillLogin` locale origin, and add regression coverage.

## 2. Windows release builds & Linux/MinGW WebView2 failure (`v1.0.0-vps.17`)
The published `v1.0.0-vps.17` release binary (`Feather-v1.0.0-vps.17-Windows-x64.zip`, `3,303,424` bytes, cross-compiled on Linux with MinGW) renders a blank dark window on Windows because `CreateCoreWebView2EnvironmentWithOptions` fails immediately with:

```text
SportlyWorkspace: CreateCoreWebView2EnvironmentWithOptions failed hr=-2147467262
```

(`-2147467262` = `0x80004002` = `E_NOINTERFACE`.) No WebView2 environment, toolbar, sidebar, or panel is created, leaving only the `#0a0e13` background window. Additionally, the `v1.0.0-vps.17` zip omitted `scripts/setup-vps.ps1`.

**Required work:**
- Build Windows releases with MSVC (`scripts/build.ps1`) — or Windows GitHub Actions (`windows-latest`) — and smoke-test the packaged zip before tagging.
- Do not ship Linux/MinGW cross-compiled `feather.exe` until the `CoreWebView2EnvironmentOptions` / WRL `Callback` `QueryInterface` (`E_NOINTERFACE`) incompatibility is resolved and verified on Windows.
- Stop tracking compiled `feather.exe` in git once CI/release packaging replaces it, to prevent stale-binary drift.
- Keep `scripts/setup-vps.ps1` included in every VPS release archive.
