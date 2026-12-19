# Feather (C-Browser) Workspace Rules

## Build & Windows Release Packaging
- Build Windows binaries with MSVC (`scripts/build.ps1`), never Linux/MinGW cross-compiles until `CreateCoreWebView2EnvironmentWithOptions` `E_NOINTERFACE` (`0x80004002`) is resolved and verified on Windows.
- Check `Get-Process feather` before overwriting root `feather.exe`; use `-Out build/feather.exe` while Feather is running.
- Every Windows release zip must use `Feather\` root layout, include `feather.exe`, `VPS.md`, `scripts/setup-vps.ps1`, and tracked `extensions/` files only (no profiles, `.db`, `.log`, or credentials), and pass an isolated unpacked-zip smoke test confirming `feather_debug.log` has no `CRASH!`, `failed hr=`, `unavailable`, or `Could not` errors.
- Always quote git braces in PowerShell 5.1 (e.g., `'stash@{0}'`).

## C++ Host, Bridge & UI Parity
- Keep `SportlyWorkspace.cpp` `set_setting` SQLite keys strictly matched to the snake_case keys read in `Create()` (`sync_scroll`, `direct_bet`, `auto_login`, `auto_reset`, `max_stake`, `min_stake`, `profit_cap`, `rebet`, `reset_ms`).
- Guard async WebView2 callbacks in `SportlyWorkspace` with `m_alive`; keep `BuildVpsJson()` cached behind `m_vpsDirty`.
- Keep `SportlyBridge.h` Betano `sportly-native-send` regex aligned with `IsBetanoHost()` in `SportlyWorkspace.cpp`. Strictly exclude BVGroup white-label `betano.co.uk` from `manifest.json`, `background.js`, `SportlyBridge.h`, `SportlyWorkspace.cpp`, and `SportlyUi.h` datalist.
- Keep `SportlyBridge.h` `HUD_IDS` aligned to actual DOM IDs (`sbfb-hud`, `sbfb-auth-modal`, `sbfb-auth-pill`, `fpc-hud`, `fpc-auth-modal`, `fpc-auth-pill`), with `110px` anchored / `20px` dragged `maxHeight`.
- Keep `SportlyUi.h` Football.com default URL `/ng/m` (matching `SiteUrl()`), never `/m/ng`.

## Extension Isolation, Sync & Security
- `football-goal-alert` MUST persist `fpc_*` `sessionStorage` keys (`fpc_sync_hub`, `fpc_instance_id`, `fpc_sync_role`, `fpc_sync_multiplier`, `fpc_sync_maxstake`), never `sbfb_*`.
- Both `sync-client.js` implementations MUST check `*_sync_role_manual === "1"` before URL `?sync_role=`.
- Switching sync role to `master` MUST trigger `queueConfigBroadcast(true)`.
- `football-goal-alert/content.js` `nativeRelay` fixture split MUST handle `vs?\.?|–|—` to match `auxFixtureName()`.
- Same-window key hooks (`fc-hook.js`, `sp-hook.js`) MUST use `window.postMessage(..., location.origin)`, and receivers MUST verify `e.source === window`. In Node `vm` tests, pass `source: vm.runInContext('window', ctx)`.
- Do not change hardcoded `/api/ng/` paths for GH/KE without verifying live endpoints (see `TODO.md`).

## Verification Gate
- Run all Node tests under `tests/` (including `tests/test-host-invariants.mjs`) and `node --check` on modified extension JS files before committing or releasing.
