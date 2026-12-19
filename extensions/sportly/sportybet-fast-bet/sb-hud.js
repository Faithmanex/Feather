/* ============================================================================
 * Sportly SB Fast Bet - HUD Interface, Sync UI & Pick Mode (sb-hud.js)
 * ==========================================================================*/
(() => {
  "use strict";

  if (typeof window !== "undefined" && window !== window.top) return;

  const SB = window.SportlySB = window.SportlySB || {};
  const { $, $$, S, SEL, DEFAULTS, vis, log, isOwnUi, playAlertTone, flashAlert, cardTitle, marketKeyOf, btnLabel, btnOdds, outcomeBtns, isBtnActive, resolveOutcomeBtns, calcStake, restake, cancelFlow, dismissConfirmModal, confirmModalOpen, getConfirmButton, getConfirmCancelButton, getPlaceBetButton, selectionCount, ensureSlipExpanded, stakeShown, typeStake, stageDangerous, stageGoal, stageAttack, strikeDangerousAndGoal, autoPreArmIfTabRole, bindMarket, isDesktop, marketCards, waitUntil, sleep } = SB;

  // Register on every injected copy, not just the one that created the HUD:
  // ensureHud() reuses an existing #sbfb-hud without wiring it, so a second
  // content script would otherwise keep its old log lines.
  try {
    document.addEventListener("sportly:log-clear", () => {
      S.logLines.length = 0;
      renderHud();
    });
  } catch (_) {}

  function clampHudToViewport(h) {
    if (!h || !h.isConnected) return;
    // Clamp any inline size first: a size saved on a larger window (or restored
    // from storage) must never exceed the current viewport.
    const maxW = Math.max(240, window.innerWidth - 20);
    const maxH = Math.max(120, window.innerHeight - 20);
    if (h.style.width) {
      const w = parseInt(h.style.width, 10);
      if (!isNaN(w)) h.style.setProperty("width", Math.max(240, Math.min(maxW, w)) + "px", "important");
    }
    if (h.style.height) {
      const ht = parseInt(h.style.height, 10);
      if (!isNaN(ht)) h.style.setProperty("height", Math.max(120, Math.min(maxH, ht)) + "px", "important");
    }
    if (window.innerWidth <= 680 && !S._mobileDragged) {
      h.classList.remove("dragged");
      h.style.removeProperty("width");
      h.style.removeProperty("height");
      h.style.left = "";
      h.style.top = "";
      h.style.right = "";
      h.style.bottom = "";
      return;
    }
    if (!h.style.left && !h.style.top) return;
    h.classList.add("dragged");
    const rect = h.getBoundingClientRect();
    if (h.style.left) {
      const x = parseInt(h.style.left, 10);
      const maxL = Math.max(0, window.innerWidth - rect.width);
      h.style.setProperty("left", Math.max(0, Math.min(maxL, isNaN(x) ? rect.left : x)) + "px", "important");
    }
    if (h.style.top) {
      const y = parseInt(h.style.top, 10);
      const maxT = Math.max(0, window.innerHeight - rect.height);
      h.style.setProperty("top", Math.max(0, Math.min(maxT, isNaN(y) ? rect.top : y)) + "px", "important");
    }
    h.style.setProperty("right", "auto", "important");
    h.style.setProperty("bottom", "auto", "important");
  }
  SB.clampHudToViewport = clampHudToViewport;

  // Timing bridge from the native Feather browser: log send -> placed latency
  // without blocking the betting flow (CustomEvent + rAF-batched rendering).
  let extVersion = "";
  try { extVersion = chrome.runtime.getManifest().version; } catch (_) {}
  log("SB extension v" + (extVersion || "?") + " loaded", "ok");
  window.addEventListener("feather:bet-timing", (ev) => {
    const d = (ev && ev.detail) || {};
    const ms = Number(d.ms || 0);
    const rtt = Number(d.rtt || 0);
    const suffix = (rtt ? ` (round-trip ${rtt} ms)` : "") + (d.label ? ` | ${d.label}` : "");
    if (!d.ok) {
      log(`API send -> bet failed after ${ms} ms` +
          (d.reason ? ` - ${d.reason}` : "") + suffix, "error");
    } else if (d.staged) {
      log(`API send -> bet staged: ${ms} ms${suffix}`, "timing");
    } else {
      log(`API send -> bet placed: ${ms} ms${suffix}`, "timing");
    }
  });

  let authModalEl = null;
  let authPillEl = null;

  SB.ensureAuthModal = function ensureAuthModal() {
    if (authModalEl && authModalEl.isConnected) return authModalEl;
    let modal = document.getElementById("sbfb-auth-modal");
    let pill = document.getElementById("sbfb-auth-pill");

    if (!pill) {
      pill = document.createElement("div");
      pill.id = "sbfb-auth-pill";
      pill.title = "Click to Sign In to Sportly";
      pill.innerHTML = `
        <span style="width:7px;height:7px;border-radius:50%;background:#9ff611;display:inline-block;box-shadow:0 0 6px #9ff611;"></span>
        <span>Sportly: Sign In</span>
      `;
      (document.body || document.documentElement).appendChild(pill);
      pill.addEventListener("click", () => {
        pill.style.display = "none";
        if (modal) modal.style.display = "block";
      });
    }
    authPillEl = pill;

    if (!modal) {
      modal = document.createElement("div");
      modal.id = "sbfb-auth-modal";
      modal.innerHTML = `
        <div id="sbfb-auth-modal-header">
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="width:8px;height:8px;border-radius:50%;background:#9ff611;box-shadow:0 0 6px #9ff611;display:inline-block;"></span>
            <b style="color:#fff;font-size:11px;letter-spacing:0.4px;">SPORTLY</b>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:9px;padding:1px 5px;border-radius:3px;background:#ef4444;color:#fff;font-weight:700;">LOCKED</span>
            <button id="sbfb-auth-modal-min" title="Minimize" style="background:transparent;border:none;color:#94a3b8;font-size:14px;cursor:pointer;padding:0 3px;line-height:1;">–</button>
          </div>
        </div>
        <div id="sbfb-auth-modal-body" style="padding:10px 12px;">
          <div style="margin-bottom:8px;">
            <label style="display:block;font-size:10px;color:#94a3b8;margin-bottom:3px;font-weight:600;">Email</label>
            <input id="sbfb-modal-login-email" type="email" value="fmanekponne@gmail.com" placeholder="email" autocomplete="username">
          </div>
          <div style="margin-bottom:10px;">
            <label style="display:block;font-size:10px;color:#94a3b8;margin-bottom:3px;font-weight:600;">Password</label>
            <input id="sbfb-modal-login-password" type="password" value="admin" placeholder="••••••••" autocomplete="current-password">
          </div>
          <button id="sbfb-modal-login-btn">Sign In</button>
          <div id="sbfb-modal-login-err" style="color:#ef4444;font-size:10px;margin-top:8px;display:none;background:rgba(239,68,68,0.1);padding:4px 8px;border-radius:4px;border:1px solid rgba(239,68,68,0.3);"></div>
          <details style="margin-top:10px;font-size:10px;color:#64748b;border-top:1px solid #232039;padding-top:6px;">
            <summary style="cursor:pointer;user-select:none;">Server</summary>
            <div style="margin-top:6px;">
              <input id="sbfb-modal-server-url" type="text" placeholder="https://sportly-auth.vercel.app">
            </div>
          </details>
        </div>
      `;
      (document.body || document.documentElement).appendChild(modal);

      const modalHeader = modal.querySelector("#sbfb-auth-modal-header");
      if (modalHeader) {
        let mDragging = false, mdx = 0, mdy = 0, mox = 0, moy = 0;
        const endMDrag = (e) => {
          if (!mDragging) return;
          mDragging = false;
          try { if (e && e.pointerId) modalHeader.releasePointerCapture(e.pointerId); } catch (_) {}
        };
        modalHeader.addEventListener("pointerdown", (e) => {
          if (e.target.tagName === "BUTTON") return;
          mDragging = true;
          mdx = e.clientX;
          mdy = e.clientY;
          const r = modal.getBoundingClientRect();
          mox = r.left;
          moy = r.top;
          try { modalHeader.setPointerCapture(e.pointerId); } catch (_) {}
          e.preventDefault();
        });
        const onModalMove = (e) => {
          if (!mDragging) return;
          const nx = mox + (e.clientX - mdx);
          const ny = moy + (e.clientY - mdy);
          modal.style.setProperty("left", Math.max(0, Math.min(window.innerWidth - modal.offsetWidth, nx)) + "px", "important");
          modal.style.setProperty("top", Math.max(0, Math.min(window.innerHeight - modal.offsetHeight, ny)) + "px", "important");
          modal.style.setProperty("right", "auto", "important");
        };
        window.addEventListener("pointermove", onModalMove, { passive: false });
        window.addEventListener("pointerup", endMDrag);
        window.addEventListener("pointercancel", endMDrag);
      }

      const minBtn = modal.querySelector("#sbfb-auth-modal-min");
      if (minBtn) {
        minBtn.addEventListener("click", () => {
          modal.style.display = "none";
          if (pill) pill.style.display = "flex";
        });
      }

      const emailIn = modal.querySelector("#sbfb-modal-login-email");
      const passIn = modal.querySelector("#sbfb-modal-login-password");
      const btn = modal.querySelector("#sbfb-modal-login-btn");
      const errEl = modal.querySelector("#sbfb-modal-login-err");
      const srvIn = modal.querySelector("#sbfb-modal-server-url");

      if (srvIn && window.SportlyAuth) {
        srvIn.value = window.SportlyAuth.getServerUrl();
        srvIn.addEventListener("change", () => {
          window.SportlyAuth.setServerUrl(srvIn.value);
        });
      }

      const doLogin = async () => {
        if (!window.SportlyAuth) return;
        const email = (emailIn.value || "").trim();
        const pass = passIn.value || "";
        if (!email || !pass) {
          if (errEl) { errEl.textContent = "Email and password are required."; errEl.style.display = "block"; }
          return;
        }
        btn.textContent = "Signing In...";
        btn.disabled = true;
        if (errEl) errEl.style.display = "none";
        try {
          await window.SportlyAuth.login(email, pass);
          log(`Signed in successfully as ${email}`);
          SB.renderHud();
        } catch (err) {
          if (errEl) {
            errEl.textContent = err.message || "Login failed";
            errEl.style.display = "block";
          }
        } finally {
          btn.textContent = "Sign In";
          btn.disabled = false;
        }
      };

      if (btn) btn.addEventListener("click", doLogin);
      const onEnter = (e) => { if (e.key === "Enter") { e.preventDefault(); doLogin(); } };
      if (emailIn) emailIn.addEventListener("keydown", onEnter);
      if (passIn) passIn.addEventListener("keydown", onEnter);
    }
    authModalEl = modal;
    return modal;
  };

  SB.ensureHud = function ensureHud() {
    if (S.hudEl && S.hudEl.isConnected) return S.hudEl;
    const existing = document.getElementById("sbfb-hud");
    if (existing) { S.hudEl = existing; return existing; }
    const el = document.createElement("div");
    el.id = "sbfb-hud";
    if (!window.SportlyAuth || !window.SportlyAuth.isLoggedIn()) {
      el.style.display = "none";
    }
    el.innerHTML = `
      <div id="sbfb-drag" title="drag me">
        <span id="sbfb-dot"></span><b>SB FAST BET</b>
        <span id="sbfb-tab-badge" style="font-size:9px;padding:1px 5px;border-radius:3px;margin-left:4px;background:#3b82f6;color:#fff;font-weight:700;">DUAL</span>
        <span id="sbfb-auth-badge" style="font-size:9px;padding:1px 5px;border-radius:3px;margin-left:4px;background:#ef4444;color:#fff;font-weight:700;">LOCKED</span>
        <span id="sbfb-sync-badge" class="disconnected" title="Multi-Account Sync Status">SYNC: OFF</span>
        <span id="sbfb-slow-badge" title="This account may be slow. Test it before relying on signals." style="display:none;background:#92400e;color:#fff;font-size:9px;font-weight:800;padding:2px 5px;border-radius:4px;">SLOW?</span>
        <span id="sbfb-state">IDLE</span>
        <div id="sbfb-mobile-quickbar">
          <button id="sbfb-m-cancel" class="sbfb-m-btn sbfb-m-x" title="Cancel / Reset">✕</button>
        </div>
        <span class="sbfb-sp"></span>
        <button id="sbfb-min" type="button" title="Minimize HUD (-)" aria-label="Minimize HUD">–</button>
        <button id="sbfb-close" title="hide HUD (Ctrl+Shift+F)">×</button>
      </div>
      <div id="sbfb-body">
        <div id="sbfb-alert" style="display:none"></div>
        <div id="sbfb-auth-user-bar" style="display:none; align-items:center; justify-content:space-between; background:rgba(34,197,94,0.12); border:1px solid rgba(34,197,94,0.3); border-radius:6px; padding:4px 8px; margin-bottom:8px; font-size:10px;">
          <span style="color:#22c55e; font-weight:600; display:flex; align-items:center; gap:5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:180px;">
            <span style="width:6px; height:6px; border-radius:50%; background:#22c55e; flex-shrink:0;"></span>
            <span id="sbfb-user-display" style="overflow:hidden; text-overflow:ellipsis;">-</span>
          </span>
          <button id="sbfb-quick-logout" style="background:#1e293b; color:#ef4444; border:1px solid #334155; border-radius:4px; padding:2px 7px; font-size:10px; cursor:pointer; font-weight:700; flex-shrink:0;">Log Out</button>
        </div>
        <div class="sbfb-read">
          <div><span class="k">Bound</span><span id="sbfb-bound">—</span></div>
          <div><span class="k">Home</span><span id="sbfb-ho">—</span> <span class="k">Away</span><span id="sbfb-ao">—</span></div>
          <div><span class="k">Team</span><span id="sbfb-team">—</span></div>
          <div><span class="k">Stake</span><span id="sbfb-stake">—</span></div>
          <div><span class="k">Win</span><span id="sbfb-win">—</span></div>
          <div><span class="k">Bal</span><span id="sbfb-bal">—</span></div>
        </div>
        <div class="sbfb-row">
          <label>Tab Role</label>
          <select id="sbfb-tabrole" style="flex:1;background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:4px;padding:2px 4px;font-size:11px">
            <option value="dual">Dual (Standard 1/4 or N/M)</option>
            <option value="home">Tab 1: Dedicated HOME (Key: N)</option>
            <option value="away">Tab 2: Dedicated AWAY (Key: M)</option>
          </select>
        </div>
        <div class="sbfb-foot" id="sbfb-api-row" style="display:none;gap:6px;margin-top:4px">
          <button id="sbfb-api-home" title="Instant API order — HOME (bypasses Place Bet/Confirm)" style="flex:1;font-weight:700">⚡ HOME GOAL</button>
          <button id="sbfb-api-away" title="Instant API order — AWAY (bypasses Place Bet/Confirm)" style="flex:1;font-weight:700">⚡ AWAY GOAL</button>
        </div>
        <div class="sbfb-row" style="margin-top:4px;border-top:1px solid #334155;padding-top:4px">
          <label>Multi-Sync</label>
          <select id="sbfb-sync-role" style="flex:1;background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:4px;padding:2px 4px;font-size:11px">
            <option value="master">Master (Broadcast)</option>
            <option value="follower">Follower (Mirror)</option>
            <option value="independent">Independent (Off)</option>
          </select>
        </div>
        <div class="sbfb-row" id="sbfb-sync-scale-row">
          <label>Stake Scale</label>
          <input id="sbfb-sync-multiplier" type="number" min="0.1" max="10" step="0.1" value="1.0" inputmode="decimal" style="flex:0 0 52px" title="Stake scale multiplier vs Master (e.g. 0.5 = 50%, 1.0 = 100%)">
          <label style="margin-left:6px">Max ₦</label>
          <input id="sbfb-sync-maxstake" type="number" min="0" step="50" placeholder="Cap" inputmode="numeric" style="flex:1" title="Account hard ceiling">
        </div>
        <div class="sbfb-row" id="sbfb-mirror-row" style="display:none">
          <label style="flex:1" title="Mirror manual clicks, selections, stake typing, Place Bet and Confirm from this Master page to all followers">
            <input type="checkbox" id="sbfb-mirror-actions"> Mirror all page actions
          </label>
        </div>
        <div id="sbfb-followers-panel" style="margin-top:4px;padding:4px 6px;background:rgba(15,23,42,0.6);border:1px solid #334155;border-radius:6px;font-size:10px;display:none;">
          <div style="display:flex;justify-content:space-between;color:#94a3b8;margin-bottom:3px;font-weight:600;">
            <span>FOLLOWERS (<span id="sbfb-follower-count">0</span>)</span>
            <span id="sbfb-sync-ping" style="color:#22c55e">0ms</span>
          </div>
          <div id="sbfb-follower-chips" style="display:flex;flex-wrap:wrap;gap:4px;"></div>
        </div>
        <div class="sbfb-row"><label>Profit Cap (NGN)</label><input id="sbfb-target" type="number" min="1" step="1" inputmode="numeric"></div>
        <div class="sbfb-row"><label>Min</label><input id="sbfb-mins" type="number" min="1" step="1" inputmode="numeric"><label>Max</label><input id="sbfb-maxs" type="number" min="1" step="1" inputmode="numeric"></div>
        <div class="sbfb-row">
          <label>Market</label>
          <input id="sbfb-market" type="text" placeholder="1st Goal">
          <button id="sbfb-clearmarket" class="sbfb-clear-btn" title="Clear / Reset Market (unbind)">✕</button>
        </div>
        <div class="sbfb-row"><label>Key</label><input id="sbfb-marketkey" type="text" placeholder="market-8"></div>
        <div class="sbfb-foot"><label><input type="checkbox" id="sbfb-picksingle"> Single option — same pick on any goal</label></div>
        <div class="sbfb-row"><label>Picked</label><span id="sbfb-pickshow" style="font-size:11px;color:#94a3b8;flex:1;word-break:break-word;">-</span></div>
        <div class="sbfb-foot">
          <button id="sbfb-pick">Pick Market</button>
          <button id="sbfb-pickoption">Pick Option</button>
          <button id="sbfb-pickhome">Pick Home</button>
          <button id="sbfb-pickaway">Pick Away</button>
        </div>
        <div class="sbfb-row sbfb-aux-row"><label>Aux market</label><span id="sbfb-auxshow">Off</span></div>
        <div class="sbfb-foot"><button id="sbfb-pickaux" title="On the other game's tab, click this and then its outcome">Pick Aux</button><button id="sbfb-clearaux">Clear Aux</button><button id="sbfb-open-betano" title="Open this same live game on Betano">Betano ↗</button></div>
        <div class="sbfb-foot"><label><input type="checkbox" id="sbfb-auxfallback"> Place single if aux unavailable</label></div>
        <div class="sbfb-foot"><label><input type="checkbox" id="sbfb-autoconfirm"> One-shot auto-confirm (1-2-3 / 4-5-6)</label></div>
        <div class="sbfb-foot"><label class="sbfb-danger"><input type="checkbox" id="sbfb-arm-autoconfirm"> Auto-place on goal (real bet)</label></div>
        <div class="sbfb-section">Rebet</div>
        <div class="sbfb-foot">
          <label><input type="checkbox" id="sbfb-rebet"> Auto-rebet</label>
          <label>Max</label><input id="sbfb-maxrebet" type="number" min="1" step="1" inputmode="numeric" style="flex:0 0 44px">
          <label>Min bal. ₦</label><input id="sbfb-floor" type="number" min="0" step="1" inputmode="numeric" style="flex:0 0 60px">
        </div>
        <div class="sbfb-foot"><label>Rebet sel</label><input id="sbfb-rebetsel" type="text" placeholder="(auto) CSS selector"></div>
        <details class="sbfb-adv">
          <summary>Advanced settings</summary>
          <div class="sbfb-adv-body">
            <div class="sbfb-section">Submit mode</div>
            <div class="sbfb-foot"><label class="sbfb-danger"><input type="checkbox" id="sbfb-apidirect"> API direct — instant submit (no Place Bet / Confirm sheet)</label></div>
            <div class="sbfb-section sbfb-section-kb">Keyboard Controls</div>
            <div class="sbfb-guide">
              <div><kbd>n</kbd><span class="lbl">Strike HOME (Dangerous → Goal)</span></div>
              <div><kbd>m</kbd><span class="lbl">Strike AWAY (Dangerous → Goal)</span></div>
              <div><kbd>1</kbd><kbd>4</kbd><span class="lbl">Attack Home / Away</span></div>
              <div><kbd>2</kbd><kbd>5</kbd><span class="lbl">Place Bet</span></div>
              <div><kbd>3</kbd><kbd>6</kbd><span class="lbl">Confirm</span></div>
              <div><kbd>0</kbd><kbd>Esc</kbd><span class="lbl">Reset / Cancel</span></div>
            </div>
            <div class="sbfb-foot">
              <label>On busy</label>
              <select id="sbfb-busymode" title="what to do when a key is pressed while an action is running">
                <option value="ignore">Ignore (drop it)</option>
                <option value="wait">Wait, then run</option>
              </select>
            </div>
            <div class="sbfb-section">365 goal</div>
            <div class="sbfb-foot">
              <label><input type="checkbox" id="sbfb-arm"> On 365 goal, arm</label>
            </div>
            <div class="sbfb-foot">
              <label><input type="checkbox" id="sbfb-focus"> focus tab</label>
            </div>
            <div class="sbfb-foot"><label><input type="checkbox" id="sbfb-invert"> Invert Home/Away</label></div>
            <div class="sbfb-foot"><button id="sbfb-sim">Simulate goal</button></div>
            <div class="sbfb-section">Account & Subscription</div>
            <div id="sbfb-account-section" style="padding:6px 8px; background:#0f172a; border-radius:4px; font-size:11px; margin-bottom:6px;">
              <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <span style="color:#94a3b8">User:</span>
                <span id="sbfb-acc-email" style="color:#fff; font-weight:600;">-</span>
              </div>
              <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
                <span style="color:#94a3b8">Access:</span>
                <span id="sbfb-acc-exp" style="color:#9ff611; font-weight:600;">-</span>
              </div>
              <button id="sbfb-logout-btn" style="width:100%; padding:4px; background:#1e293b; color:#ef4444; border:1px solid #334155; border-radius:4px; font-size:10px; cursor:pointer;">Sign Out</button>
            </div>
            <div class="sbfb-section">Keep-alive</div>
            <div class="sbfb-foot"><label><input type="checkbox" id="sbfb-keepalive"> Page activity (attack + reset)</label></div>
            <div class="sbfb-foot"><label>every</label><input id="sbfb-keepalivemin" type="number" min="0.1" step="0.5" inputmode="decimal" style="flex:0 0 56px"><label>min</label></div>
          </div>
        </details>
        <div class="sbfb-log-bar">
          <span>LOG</span>
          <button id="sbfb-log-expand" title="Open logs in a large window">Expand</button>
          <button id="sbfb-log-copy" title="Copy log to clipboard">Copy</button>
          <button id="sbfb-log-clear" title="Clear log">Clear</button>
        </div>
        <div id="sbfb-log"></div>
      </div>
      <div id="sbfb-resize-handle" title="Drag to Resize · Double-click to reset">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <path d="M12 2L2 12M12 6L6 12M12 10L10 12" stroke="#9ff611" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
      </div>`;
    (document.body || document.documentElement).appendChild(el);
    S.hudEl = el;
    wireHud();
    return el;
  };


  // ---------- Dual-transport sync (Feather host relay + WebSocket hub) ----
  // Inside Feather there is no sync hub, so master/follower traffic must
  // travel panel-to-panel through the host relay; in plain Chrome the hub
  // carries it. Send on both when both exist and dedupe on _syncNonce at
  // the receiver, so dual delivery can never double-execute an action.
  function makeSyncNonce() {
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }
  SB.makeSyncNonce = makeSyncNonce;

  function sendNativeSync(action, payload, origin) {
    try {
      return !!(window.SportlyNativeRelay &&
        typeof window.SportlyNativeRelay.sendSyncAction === "function" &&
        window.SportlyNativeRelay.sendSyncAction({ action, payload, origin: origin || "master" }));
    } catch (_) { return false; }
  }
  SB.sendNativeSync = sendNativeSync;

  function syncNonceSeen(store, nonce) {
    if (!nonce) return false;
    const seen = S[store] = S[store] || [];
    if (seen.indexOf(nonce) >= 0) return true;
    seen.push(nonce);
    if (seen.length > 200) seen.splice(0, seen.length - 200);
    return false;
  }
  SB.syncNonceSeen = syncNonceSeen;

  function syncInstanceId() {
    if (S.syncClient && S.syncClient.instanceId) return S.syncClient.instanceId;
    if (!S._syncInstanceId) S._syncInstanceId = "inst-" + makeSyncNonce();
    return S._syncInstanceId;
  }
  SB.syncInstanceId = syncInstanceId;

  // Follower -> master status. Native relay first, hub too when connected;
  // the master dedupes on _syncNonce.
  SB.sendSyncTelemetry = function sendSyncTelemetry(data) {
    const payload = { ...(data || {}), instanceId: syncInstanceId(), _syncNonce: makeSyncNonce() };
    const sentNative = sendNativeSync("TELEMETRY", payload, "follower");
    let sentHub = false;
    try {
      sentHub = !!(S.syncClient && S.syncClient.isConnected() && S.syncClient.sendTelemetry(payload));
    } catch (_) {}
    return sentNative || sentHub;
  };

  let cfgBroadcastTimer = null;
  let cfgBroadcastAt = 0;

  function broadcastAuxPick() {
    const payload = {
      auxPick: S.auxPick || null,
      updatedAt: Number(S._auxUpdatedAt) || Date.now(),
      _syncNonce: makeSyncNonce()
    };
    sendNativeSync("AUX_PICK", payload, S.syncRole || "independent");
  }
  SB.broadcastAuxPick = broadcastAuxPick;

  function requestAuxSync() {
    sendNativeSync("AUX_SYNC_REQ", { _syncNonce: makeSyncNonce() }, S.syncRole || "independent");
  }
  SB.requestAuxSync = requestAuxSync;

  function applyAuxPick(auxPick, opts) {
    const o = opts || {};
    const incomingTs = Number(o.updatedAt) || 0;
    const currentTs = Number(S._auxUpdatedAt) || 0;
    if (currentTs > 0 && (incomingTs === 0 || incomingTs < currentTs)) return false;
    S.auxPick = auxPick || null;
    S.auxReady = true;
    S._auxUpdatedAt = incomingTs > 0 ? incomingTs : Date.now();
    if (o.fromRelay) S._auxSyncedFromRelay = true;
    if (o.persist !== false) {
      try { chrome.storage.local.set({ sbfbAuxPick: S.auxPick, sbfbAuxUpdatedAt: S._auxUpdatedAt }); } catch (_) {}
    }
    if (typeof SB.renderAuxInfo === "function") SB.renderAuxInfo();
    if (o.broadcast) {
      broadcastAuxPick();
      if (S.syncRole === "master") queueConfigBroadcast(true);
    }
    return true;
  }
  SB.applyAuxPick = applyAuxPick;

  function handleAuxSync(payload) {
    if (!payload || typeof payload !== "object") return;
    if (syncNonceSeen("_auxSeenNonces", payload._syncNonce)) return;
    if (!Object.prototype.hasOwnProperty.call(payload, "auxPick")) return;
    const applied = applyAuxPick(payload.auxPick || null, {
      updatedAt: Number(payload.updatedAt) || 0,
      fromRelay: true,
      persist: true,
      broadcast: false
    });
    if (applied) log(S.auxPick ? `[Aux Sync] Received: ${S.auxPick.marketTitle || ""} · ${S.auxPick.label || ""}` : "[Aux Sync] Cleared from another SportyBet panel");
  }
  SB.handleAuxSync = handleAuxSync;

  function mirrorSnapshot() {
    let cfg;
    try { cfg = JSON.parse(JSON.stringify(S.cfg)); } catch (_) { cfg = { ...S.cfg }; }
    return {
      cfg,
      tabRole: S.tabRole || "dual",
      auxPick: S.auxPick || null,
      auxUpdatedAt: Number(S._auxUpdatedAt) || 0
    };
  }
  SB.mirrorSnapshot = mirrorSnapshot;

  function queueConfigBroadcast(immediate) {
    if (S.syncRole !== "master") return;
    if (cfgBroadcastTimer) clearTimeout(cfgBroadcastTimer);
    const wait = immediate ? 0 : Math.max(0, 120 - (Date.now() - cfgBroadcastAt));
    cfgBroadcastTimer = setTimeout(() => {
      cfgBroadcastTimer = null;
      cfgBroadcastAt = Date.now();
      const config = { ...mirrorSnapshot(), _syncNonce: makeSyncNonce() };
      const sentNative = sendNativeSync("CONFIG", config, "master");
      let sentHub = false;
      try {
        sentHub = !!(S.syncClient && S.syncClient.isConnected() && S.syncClient.broadcastConfig(config));
      } catch (_) {}
      if (!sentNative && !sentHub) log("[Multi-Sync] config NOT sent to followers - no Feather relay and sync hub not connected", "warn");
    }, wait);
  }
  SB.queueConfigBroadcast = queueConfigBroadcast;

  function saveCfg() {
    try { chrome.storage.local.set({ sbfbCfg: S.cfg }); } catch (e) {}
    queueConfigBroadcast();
  }
  SB.saveCfg = saveCfg;

  function applyCfgToHud() {
    const h = S.hudEl;
    if (!h) return;
    const setVal = (sel, val) => { const el = h.querySelector(sel); if (el && document.activeElement !== el) el.value = val; };
    const setCheck = (sel, val) => { const el = h.querySelector(sel); if (el) el.checked = !!val; };
    setVal("#sbfb-target", S.cfg.targetProfit);
    setVal("#sbfb-mins", S.cfg.minStake);
    setVal("#sbfb-maxs", S.cfg.maxStake);
    setVal("#sbfb-market", S.cfg.marketTitle);
    setVal("#sbfb-marketkey", S.cfg.marketKey || "");
    setCheck("#sbfb-autoconfirm", S.cfg.confirmAuto);
    setVal("#sbfb-busymode", S.cfg.busyMode || "ignore");
    setCheck("#sbfb-arm", S.cfg.armOnGoal);
    setCheck("#sbfb-arm-autoconfirm", S.cfg.armAutoConfirm);
    setCheck("#sbfb-focus", S.cfg.focusTab);
    setCheck("#sbfb-invert", S.cfg.invertTeams);
    setCheck("#sbfb-picksingle", S.cfg.pickMode === "single");
    setCheck("#sbfb-auxfallback", S.cfg.auxFallbackSingle);
    setCheck("#sbfb-rebet", S.cfg.rebetEnabled);
    setVal("#sbfb-maxrebet", S.cfg.maxRebets);
    setVal("#sbfb-floor", S.cfg.floorBalance);
    setVal("#sbfb-rebetsel", S.cfg.rebetSelector || "");
    const kaCb = h.querySelector("#sbfb-keepalive");
    if (kaCb) kaCb.checked = !!S.cfg.activityEnabled;
    const kaMin = h.querySelector("#sbfb-keepalivemin");
    if (kaMin && document.activeElement !== kaMin) kaMin.value = Math.max(0.1, (S.cfg.activityMs || 120000) / 60000);
    applyPickMode();
    renderPickInfo();
  }
  SB.applyCfgToHud = applyCfgToHud;

  function handleSyncConfig(msg) {
    if (!msg || !msg.config || S.syncRole !== "follower") return;
    if (syncNonceSeen("_configSeenNonces", msg.config._syncNonce)) return;
    const incoming = msg.config;
    if (!incoming.cfg || typeof incoming.cfg !== "object") return;

    const nextCfg = { ...DEFAULTS, ...incoming.cfg };
    const marketSig = (c) => [c.marketTitle, c.marketKey, c.pickMode, JSON.stringify(c.homePick || null), JSON.stringify(c.awayPick || null)].join("|");
    const marketChanged = marketSig(S.cfg) !== marketSig(nextCfg);

    S.cfg = nextCfg;
    S._cfgSyncedFromMaster = true;
    saveCfg();

    if (incoming.tabRole && ["dual", "home", "away"].includes(incoming.tabRole) && incoming.tabRole !== S.tabRole) {
      S.tabRole = incoming.tabRole;
      try { sessionStorage.setItem("sbfb_tab_role", S.tabRole); } catch (_) {}
      const sel = S.hudEl && S.hudEl.querySelector("#sbfb-tabrole");
      if (sel) sel.value = S.tabRole;
      autoPreArmIfTabRole(false).catch(() => {});
    }

    if (Object.prototype.hasOwnProperty.call(incoming, "auxPick")) {
      applyAuxPick(incoming.auxPick || null, {
        updatedAt: Number(incoming.auxUpdatedAt) || 0,
        fromRelay: true,
        persist: true,
        broadcast: false
      });
    }

    if (marketChanged) {
      S.bound = null;
      bindMarket();
    }

    if (S.odds && (S.stage === "attack" || S.stage === "dangerous")) {
      try {
        const ns = calcStake(S.odds);
        if (ns && ns !== S.stake) { S.stake = ns; restake(ns); }
      } catch (_) {}
    }

    applyCfgToHud();
    if (typeof SB.restartActivity === "function") SB.restartActivity();
    renderHud();
    log(`[Multi-Sync] Settings mirrored from master${msg.origin ? " (" + msg.origin + ")" : ""}`);
  }
  SB.handleSyncConfig = handleSyncConfig;

  function wireHud() {
    const h = S.hudEl;

    const logoutBtn = h.querySelector("#sbfb-logout-btn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        if (!window.SportlyAuth) return;
        await window.SportlyAuth.logout();
        S._hudClosedByUser = false;
        log("Signed out of Sportly account");
        renderHud();
      });
    }

    const quickLogoutBtn = h.querySelector("#sbfb-quick-logout");
    if (quickLogoutBtn) {
      quickLogoutBtn.addEventListener("click", async () => {
        if (!window.SportlyAuth) return;
        await window.SportlyAuth.logout();
        S._hudClosedByUser = false;
        log("Signed out of Sportly account");
        renderHud();
      });
    }

    const authBadgeEl = h.querySelector("#sbfb-auth-badge");
    if (authBadgeEl) {
      authBadgeEl.addEventListener("click", async () => {
        if (!window.SportlyAuth || !window.SportlyAuth.isLoggedIn()) return;
        const u = window.SportlyAuth.getUser();
        if (confirm(`Log out of Sportly account (${u ? u.email : ""})?`)) {
          await window.SportlyAuth.logout();
          S._hudClosedByUser = false;
          log("Signed out of Sportly account");
          renderHud();
        }
      });
    }

    const tabRoleSel = h.querySelector("#sbfb-tabrole");
    if (tabRoleSel) {
      tabRoleSel.value = S.tabRole || "dual";
      tabRoleSel.addEventListener("change", async () => {
        const oldRole = S.tabRole;
        S.tabRole = tabRoleSel.value;
        try { sessionStorage.setItem("sbfb_tab_role", S.tabRole); } catch (_) {}
        log(`Tab role set to: ${S.tabRole.toUpperCase()}`);
        queueConfigBroadcast(true);
        renderHud();
        if (S.tabRole === "home" || S.tabRole === "away") {
          await autoPreArmIfTabRole(true);
        } else if (oldRole !== "dual") {
          log("Tab role: Returned to Dual mode.");
        }
      });
    }

    const syncRoleSel = h.querySelector("#sbfb-sync-role");
    const syncMultIn = h.querySelector("#sbfb-sync-multiplier");
    const syncMaxStakeIn = h.querySelector("#sbfb-sync-maxstake");

    if (syncRoleSel) {
      syncRoleSel.value = S.syncRole || "independent";
      syncRoleSel.addEventListener("change", () => {
        S.syncRole = syncRoleSel.value;
        try { sessionStorage.setItem("sbfb_sync_role", S.syncRole); sessionStorage.setItem("sbfb_sync_role_manual", "1"); } catch (_) {}
        if (S.syncRole !== "follower") mirrorGen++;
        if (S.syncClient) S.syncClient.setRole(S.syncRole);
        log(`Multi-Sync role set to: ${S.syncRole.toUpperCase()}`);
        if (S.syncRole === "master") queueConfigBroadcast(true);
        updateSyncHud();
      });
    }

    if (syncMultIn) {
      syncMultIn.value = S.syncMultiplier || 1.0;
      syncMultIn.addEventListener("change", () => {
        const m = parseFloat(syncMultIn.value) || 1.0;
        S.syncMultiplier = m;
        try { sessionStorage.setItem("sbfb_sync_multiplier", String(m)); } catch (_) {}
        if (S.syncClient) S.syncClient.setMultiplier(m);
        log(`Multi-Sync stake multiplier: ${m}x`);
      });
    }

    if (syncMaxStakeIn) {
      syncMaxStakeIn.value = S.syncMaxStake || "";
      syncMaxStakeIn.addEventListener("change", () => {
        const mx = parseFloat(syncMaxStakeIn.value) || 0;
        S.syncMaxStake = mx;
        try { sessionStorage.setItem("sbfb_sync_maxstake", String(mx)); } catch (_) {}
        if (S.syncClient) S.syncClient.setMaxStake(mx);
        log(`Multi-Sync stake cap: ₦${mx || "None"}`);
      });
    }

    const mirrorCb = h.querySelector("#sbfb-mirror-actions");
    if (mirrorCb) {
      mirrorCb.checked = S.mirrorActions === true;
      mirrorCb.addEventListener("change", () => {
        S.mirrorActions = !!mirrorCb.checked;
        try { chrome.storage.local.set({ sbfbMirrorAll: S.mirrorActions }); } catch (_) {}
        log(`Mirror all page actions: ${S.mirrorActions ? "ON" : "OFF"}`);
        updateSyncHud();
      });
    }

    const t = h.querySelector("#sbfb-target"), mk = h.querySelector("#sbfb-market");
    const mkey = h.querySelector("#sbfb-marketkey");
    const mn = h.querySelector("#sbfb-mins"), mx = h.querySelector("#sbfb-maxs");
    t.value = S.cfg.targetProfit; mk.value = S.cfg.marketTitle; mkey.value = S.cfg.marketKey || "";
    mn.value = S.cfg.minStake; mx.value = S.cfg.maxStake;
    const updTarget = () => { const v = parseInt(t.value, 10); if (v && v >= 1) { S.cfg.targetProfit = v; saveCfg(); if (S.odds) { const ns = calcStake(S.odds); if (ns) { S.stake = ns; if (document.activeElement !== t && (S.stage === "attack" || S.stage === "dangerous")) restake(ns); } } renderHud(); } };
    t.addEventListener("input", updTarget); t.addEventListener("change", updTarget);
    const updBounds = () => { const a = parseInt(mn.value, 10), b = parseInt(mx.value, 10); if (a && a >= 1) S.cfg.minStake = a; if (b && b >= 1) S.cfg.maxStake = Math.max(S.cfg.minStake, b); mn.value = S.cfg.minStake; mx.value = S.cfg.maxStake; saveCfg(); renderHud(); };
    mn.addEventListener("change", updBounds); mx.addEventListener("change", updBounds);
    const applyMarketTitle = () => {
      const val = (mk.value || "").trim();
      S.cfg.marketTitle = val;
      S.cfg.marketKey = "";
      if (mkey) mkey.value = "";
      S.cfg.homePick = null;
      S.cfg.awayPick = null;
      S.bound = null;
      bindMarket();
      saveCfg();
      renderHud();
    };
    mk.addEventListener("change", applyMarketTitle);
    mk.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyMarketTitle();
        mk.blur();
      }
    });

    if (mkey) {
      mkey.addEventListener("change", () => {
        S.cfg.marketKey = (mkey.value || "").trim();
        S.bound = null;
        bindMarket();
        saveCfg();
        renderHud();
      });
      mkey.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          mkey.blur();
        }
      });
    }

    const clearMarketBtn = h.querySelector("#sbfb-clearmarket");
    if (clearMarketBtn) {
      clearMarketBtn.addEventListener("click", () => {
        S.cfg.marketTitle = "";
        S.cfg.marketKey = "";
        S.cfg.homePick = null;
        S.cfg.awayPick = null;
        S.bound = null;
        mk.value = "";
        if (mkey) mkey.value = "";
        saveCfg();
        log("Market cleared (unbound). Pick a market or type a title.");
        renderHud();
      });
    }

    const ac = h.querySelector("#sbfb-autoconfirm"); ac.checked = S.cfg.confirmAuto; ac.addEventListener("change", () => { S.cfg.confirmAuto = ac.checked; saveCfg(); });
    const apiCb = h.querySelector("#sbfb-apidirect");
    if (apiCb) {
      apiCb.checked = !!S.cfg.apiDirect;
      apiCb.addEventListener("change", () => {
        S.cfg.apiDirect = apiCb.checked;
        if (S.cfg.apiDirect) {
          try { cancelFlow(false); } catch (_) {}
          S._apiSess = null;
          log("Submit mode: API DIRECT (instant order, no confirm sheet)");
        } else {
          S._apiSess = null;
          log("Submit mode: DOM (Place Bet -> Confirm)");
        }
        saveCfg();
        renderHud();
      });
    }
    const busySel = h.querySelector("#sbfb-busymode");
    if (busySel) { busySel.value = S.cfg.busyMode || "ignore"; busySel.addEventListener("change", () => { S.cfg.busyMode = busySel.value; saveCfg(); }); }

    const armCb = h.querySelector("#sbfb-arm"), armAutoCb = h.querySelector("#sbfb-arm-autoconfirm"), focusCb = h.querySelector("#sbfb-focus");
    armCb.checked = S.cfg.armOnGoal; armAutoCb.checked = S.cfg.armAutoConfirm; focusCb.checked = S.cfg.focusTab;
    armCb.addEventListener("change", () => { S.cfg.armOnGoal = armCb.checked; saveCfg(); });
    armAutoCb.addEventListener("change", () => { S.cfg.armAutoConfirm = armAutoCb.checked; saveCfg(); });
    focusCb.addEventListener("change", () => { S.cfg.focusTab = focusCb.checked; saveCfg(); });
    const invCb = h.querySelector("#sbfb-invert"); invCb.checked = S.cfg.invertTeams; invCb.addEventListener("change", () => { S.cfg.invertTeams = invCb.checked; saveCfg(); renderHud(); });
    const simBtn = h.querySelector("#sbfb-sim");
    if (simBtn) simBtn.addEventListener("click", () => {
      if (typeof SB.onGoalAlert === "function") SB.onGoalAlert({ score: "1-0", match: "SIMULATE", side: S.cfg.armTeam === "away" ? "away" : "home" });
    });
    const apiHomeBtn = h.querySelector("#sbfb-api-home"), apiAwayBtn = h.querySelector("#sbfb-api-away");
    const apiGoalPress = (team) => {
      if (!S.cfg.apiDirect) { log("API button: enable Advanced → Submit mode → API direct"); return; }
      log(`⚡ API BUTTON ${team.toUpperCase()} — instant order`);
      if (typeof SB.apiOrder === "function") SB.apiOrder(team);
    };
    if (apiHomeBtn) apiHomeBtn.addEventListener("click", () => apiGoalPress("home"));
    if (apiAwayBtn) apiAwayBtn.addEventListener("click", () => apiGoalPress("away"));

    const mCancelBtn = h.querySelector("#sbfb-m-cancel");
    if (mCancelBtn) {
      mCancelBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        S.epoch++; S.chain = false; S._chainToken = null;
        S._restakeTarget = null; S._rebetQueued = false;
        S._activityAbort = true; S._activityGen = (S._activityGen || 0) + 1;
        try { S._apiAbort?.abort(); } catch (_) {}
        while (S.waiters?.length) { try { S.waiters.shift().resolve(null); } catch (_) {} }
        S.busy = false; S.heldBy = ""; S.heldKey = ""; S.busySince = 0;
        S.stage = "idle"; S.team = null;
        log("force stopped; check bet history if an order was already sent");
        renderHud();
      });
    }

    const rebetCb = h.querySelector("#sbfb-rebet"), maxRebetIn = h.querySelector("#sbfb-maxrebet"), floorIn = h.querySelector("#sbfb-floor"), rebetSelIn = h.querySelector("#sbfb-rebetsel");
    rebetCb.checked = S.cfg.rebetEnabled; maxRebetIn.value = S.cfg.maxRebets; floorIn.value = S.cfg.floorBalance; rebetSelIn.value = S.cfg.rebetSelector || "";
    rebetCb.addEventListener("change", () => { S.cfg.rebetEnabled = rebetCb.checked; saveCfg(); });
    maxRebetIn.addEventListener("change", () => { const v = parseInt(maxRebetIn.value, 10); if (v > 0) S.cfg.maxRebets = v; saveCfg(); });
    floorIn.addEventListener("change", () => { const v = parseInt(floorIn.value, 10); if (v >= 0) S.cfg.floorBalance = v; saveCfg(); });
    rebetSelIn.addEventListener("change", () => { S.cfg.rebetSelector = (rebetSelIn.value || "").trim(); saveCfg(); });

    const kaCb = h.querySelector("#sbfb-keepalive"), kaMinIn = h.querySelector("#sbfb-keepalivemin");
    if (kaCb) {
      kaCb.checked = S.cfg.activityEnabled;
      kaMinIn.value = Math.max(0.1, (S.cfg.activityMs || 120000) / 60000);
      kaCb.addEventListener("change", () => { S.cfg.activityEnabled = kaCb.checked; saveCfg(); if (typeof SB.restartActivity === "function") SB.restartActivity(); });
      kaMinIn.addEventListener("change", () => {
        const m = parseFloat(kaMinIn.value);
        if (m > 0) S.cfg.activityMs = Math.round(m * 60000);
        kaMinIn.value = Math.max(0.1, (S.cfg.activityMs || 120000) / 60000);
        saveCfg(); if (typeof SB.restartActivity === "function") SB.restartActivity();
      });
    }

    const pickToggle = (side) => (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      if (SB.picking === side) {
        if (typeof SB.cancelPickMode === "function") SB.cancelPickMode();
      } else {
        if (typeof SB.enterPickMode === "function") SB.enterPickMode(side);
      }
    };
    h.querySelector("#sbfb-pick").addEventListener("click", pickToggle("both"));
    h.querySelector("#sbfb-pickoption").addEventListener("click", pickToggle("single"));
    h.querySelector("#sbfb-pickhome").addEventListener("click", pickToggle("home"));
    h.querySelector("#sbfb-pickaway").addEventListener("click", pickToggle("away"));
    h.querySelector("#sbfb-pickaux").addEventListener("click", pickToggle("aux"));
    h.querySelector("#sbfb-clearaux").addEventListener("click", () => {
      applyAuxPick(null, { updatedAt: Date.now(), persist: true, broadcast: true });
      log("Aux market cleared");
      if (typeof SB.toast === "function") SB.toast("Aux market cleared", "info");
    });
    const openBetanoBtn = h.querySelector("#sbfb-open-betano");
    if (openBetanoBtn) {
      openBetanoBtn.addEventListener("click", () => {
        const match = (typeof auxFixtureName === "function" ? auxFixtureName() : "") || "";
        const parts = match ? match.split(/\s+(?:vs?\.?|–|—)\s+/i) : [];
        const home = parts.length >= 2 ? parts[0].trim() : "";
        const away = parts.length >= 2 ? parts.slice(1).join(" ").trim() : "";
        if (!home || !away) {
          log("Open a live match page first so the team names can be detected.", "warn");
          if (typeof SB.toast === "function") SB.toast("Open a live match page first", "warn");
          return;
        }
        const fixture = { home, away, match: `${home} vs ${away}` };
        const relay = window.SportlyNativeRelay;
        if (relay && typeof relay.openBetano === "function") {
          relay.openBetano(fixture, (res) => {
            if (res && res.ok === false) log("Could not open Betano: " + (res.error || "unknown error"), "error");
          });
        } else {
          try {
            chrome.runtime.sendMessage({ type: "OPEN_BETANO_MATCH", ...fixture }, () => void chrome.runtime.lastError);
          } catch (_) {}
        }
        log(`Opening Betano for ${fixture.match}...`, "ok");
      });
    }
    const auxFallbackCb = h.querySelector("#sbfb-auxfallback");
    if (auxFallbackCb) {
      auxFallbackCb.checked = !!S.cfg.auxFallbackSingle;
      auxFallbackCb.addEventListener("change", () => {
        S.cfg.auxFallbackSingle = auxFallbackCb.checked;
        saveCfg();
        log(auxFallbackCb.checked ? "Aux fallback on: single is sent if the aux leg is unavailable" : "Aux fallback off: an unresolvable aux leg blocks the order");
      });
    }
    try {
      chrome.storage.local.get({ sbfbAuxPick: null, sbfbAuxUpdatedAt: 0 }, r => {
        if (chrome.runtime && chrome.runtime.lastError) return;
        const storedTs = Number(r && r.sbfbAuxUpdatedAt) || 0;
        if (!S._auxSyncedFromRelay || storedTs > (S._auxUpdatedAt || 0)) {
          S.auxPick = r && r.sbfbAuxPick || null;
          S._auxUpdatedAt = storedTs;
        }
        S.auxReady = true;
        SB.renderAuxInfo();
      });
      if (!SB._auxStorageListener) {
        SB._auxStorageListener = true;
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== "local" || (!changes.sbfbAuxPick && !changes.sbfbAuxUpdatedAt)) return;
          if (changes.sbfbAuxUpdatedAt) S._auxUpdatedAt = Number(changes.sbfbAuxUpdatedAt.newValue) || 0;
          if (changes.sbfbAuxPick) {
            S.auxPick = changes.sbfbAuxPick.newValue || null;
            S.auxReady = true;
            SB.renderAuxInfo();
          }
        });
      }
      if (window.SportlyNativeRelay && typeof window.SportlyNativeRelay.onReady === "function") {
        window.SportlyNativeRelay.onReady(() => requestAuxSync());
      }
    } catch (_) {}
    const pickSingleCb = h.querySelector("#sbfb-picksingle");
    if (pickSingleCb) {
      pickSingleCb.checked = S.cfg.pickMode === "single";
      pickSingleCb.addEventListener("change", () => {
        S.cfg.pickMode = pickSingleCb.checked ? "single" : "double";
        if (S.cfg.pickMode === "single" && S.cfg.homePick) S.cfg.awayPick = Object.assign({}, S.cfg.homePick);
        if (typeof SB.applyPickMode === "function") SB.applyPickMode();
        saveCfg();
        S.bound = null;
        bindMarket();
      });
    }
    if (typeof SB.applyPickMode === "function") SB.applyPickMode();
    if (typeof SB.renderPickInfo === "function") SB.renderPickInfo();
    const minBtn = h.querySelector("#sbfb-min");
    const bodyEl = h.querySelector("#sbfb-body");
    const applyMinimized = (min) => {
      bodyEl.style.display = min ? "none" : "";
      h.classList.toggle("collapsed", min);
      minBtn.textContent = min ? "+" : "–";
      minBtn.title = min ? "Expand HUD (= or +)" : "Minimize HUD (-)";
      minBtn.setAttribute("aria-label", min ? "Expand HUD" : "Minimize HUD");
      clampHudToViewport(h);
    };
    minBtn.addEventListener("click", () => {
      const isMin = bodyEl.style.display === "none";
      applyMinimized(!isMin);
      try { chrome.storage.local.set({ sbfbMin: !isMin }); } catch (_) {}
    });
    h.querySelector("#sbfb-close").addEventListener("click", () => {
      S._hudClosedByUser = true;
      h.style.display = "none";
    });

    const drag = h.querySelector("#sbfb-drag");
    let dx = 0, dy = 0, dragWidth = 0, dragHeight = 0, dragging = false;
    drag.addEventListener("pointerdown", (e) => {
      if (e.target.tagName === "BUTTON") return;
      dragging = true;
      dx = e.clientX;
      dy = e.clientY;
      const r = h.getBoundingClientRect();
      S._ox = r.left;
      S._oy = r.top;
      dragWidth = r.width;
      dragHeight = r.height;
      h.classList.add("dragged");
      // Mobile CSS changes from a left/right anchored sheet to a freely
      // positioned card when `.dragged` is added. Freeze the measured size
      // first so that mode switch cannot make the HUD grow while moving it.
      if (dragWidth) h.style.setProperty("width", dragWidth + "px", "important");
      if (window.innerWidth <= 680) S._mobileDragged = true;
      try { drag.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    const onDragMove = (e) => {
      if (!dragging) return;
      h.classList.add("dragged");
      if (window.innerWidth <= 680) S._mobileDragged = true;
      const nx = S._ox + (e.clientX - dx);
      const ny = S._oy + (e.clientY - dy);
      const maxL = Math.max(0, window.innerWidth - dragWidth);
      const maxT = Math.max(0, window.innerHeight - dragHeight);
      const cx = Math.max(0, Math.min(maxL, nx));
      const cy = Math.max(0, Math.min(maxT, ny));
      h.style.setProperty("left", cx + "px", "important");
      h.style.setProperty("top", cy + "px", "important");
      h.style.setProperty("right", "auto", "important");
      h.style.setProperty("bottom", "auto", "important");
    };
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      try { if (e && e.pointerId) drag.releasePointerCapture(e.pointerId); } catch (_) {}
      try {
        if (h.style.left && h.style.top) {
          chrome.storage.local.set({ sbfbPos: { left: h.style.left, top: h.style.top, mobileDragged: S._mobileDragged } });
        }
      } catch (err) {}
    };
    window.addEventListener("pointermove", onDragMove, { passive: false });
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);

    drag.addEventListener("dblclick", (e) => {
      if (e.target.tagName === "BUTTON") return;
      h.classList.remove("dragged");
      h.style.width = "";
      h.style.height = "";
      h.style.left = "";
      h.style.top = "";
      h.style.right = "";
      h.style.bottom = "";
      S._mobileDragged = false;
      try { chrome.storage.local.remove(["sbfbSize", "sbfbPos"]); } catch (_) {}
      clampHudToViewport(h);
    });

    const resizeHandle = h.querySelector("#sbfb-resize-handle");
    if (resizeHandle) {
      let rx = 0, ry = 0, rw = 0, rh = 0, resizing = false;
      resizeHandle.addEventListener("pointerdown", (e) => {
        resizing = true;
        rx = e.clientX;
        ry = e.clientY;
        const rect = h.getBoundingClientRect();
        rw = rect.width;
        rh = rect.height;
        h.classList.add("dragged");
        try { resizeHandle.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
        e.stopPropagation();
      });
      const onResizeMove = (e) => {
        if (!resizing) return;
        h.classList.add("dragged");
        const nw = Math.max(240, Math.min(window.innerWidth - 20, rw + (e.clientX - rx)));
        const nh = Math.max(120, Math.min(window.innerHeight - 20, rh + (e.clientY - ry)));
        h.style.setProperty("width", nw + "px", "important");
        h.style.setProperty("height", nh + "px", "important");
        clampHudToViewport(h);
      };
      const stopResize = (e) => {
        if (!resizing) return;
        resizing = false;
        try { if (e && e.pointerId) resizeHandle.releasePointerCapture(e.pointerId); } catch (_) {}
        try {
          if (h.style.width && h.style.height) {
            chrome.storage.local.set({ sbfbSize: { width: h.style.width, height: h.style.height } });
          }
        } catch (_) {}
      };
      window.addEventListener("pointermove", onResizeMove, { passive: false });
      window.addEventListener("pointerup", stopResize);
      window.addEventListener("pointercancel", stopResize);
      resizeHandle.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        h.style.width = "";
        h.style.height = "";
        try { chrome.storage.local.remove(["sbfbSize"]); } catch (_) {}
        clampHudToViewport(h);
      });
    }

    const logCopy = h.querySelector("#sbfb-log-copy");
    if (logCopy) {
      logCopy.addEventListener("click", () => {
        const text = S.logLines.map((l) => typeof l === "string" ? l : `[${l.ts}] ${l.text}`).join("\n");
        const done = () => { logCopy.textContent = "Copied"; setTimeout(() => { logCopy.textContent = "Copy"; }, 1200); };
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(() => {});
          }
        } catch (_) {}
      });
    }
    const logExpand = h.querySelector("#sbfb-log-expand");
    if (logExpand) {
      logExpand.addEventListener("click", () => {
        let modal = document.getElementById("sbfb-log-modal");
        if (!modal) {
          modal = document.createElement("div");
          modal.id = "sbfb-log-modal";
          modal.innerHTML = `
            <div class="sbfb-log-modal-card" role="dialog" aria-modal="true" aria-label="Activity log">
              <div class="sbfb-log-modal-head">
                <strong>ACTIVITY LOG</strong>
                <button type="button" class="sbfb-log-modal-close" title="Close logs" aria-label="Close logs">×</button>
              </div>
              <div class="sbfb-log-modal-content"></div>
            </div>`;
          (document.body || document.documentElement).appendChild(modal);
          const close = () => { modal.hidden = true; };
          modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
          modal.querySelector(".sbfb-log-modal-close").addEventListener("click", close);
          document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && !modal.hidden) close();
          });
        }
        const source = h.querySelector("#sbfb-log");
        const content = modal.querySelector(".sbfb-log-modal-content");
        if (source && content) content.replaceChildren(...Array.from(source.childNodes, (node) => node.cloneNode(true)));
        modal.hidden = false;
        if (content) content.scrollTop = content.scrollHeight;
      });
    }
    const logClear = h.querySelector("#sbfb-log-clear");
    if (logClear) {
      logClear.addEventListener("click", () => {
        S.logLines.length = 0;
        // A stale duplicate content-script instance would otherwise keep its
        // own copy and repaint the log seconds later. The DOM event crosses
        // isolated worlds, so every instance clears its buffer.
        try { document.dispatchEvent(new CustomEvent("sportly:log-clear")); } catch (_) {}
        renderHud();
      });
    }

    const logBox = h.querySelector("#sbfb-log");
    if (logBox) {
      logBox.title = "Double-click to toggle expanded log / reset to compact";
      logBox.addEventListener("dblclick", () => {
        if (h.style.height) {
          h.style.height = "";
          try { chrome.storage.local.remove(["sbfbSize"]); } catch (_) {}
        } else {
          h.style.height = Math.min(window.innerHeight - 40, 520) + "px";
          try { chrome.storage.local.set({ sbfbSize: { width: h.style.width || "300px", height: h.style.height } }); } catch (_) {}
        }
        clampHudToViewport(h);
      });
    }

    try {
      if (window.ResizeObserver) {
        let _resizeT = null;
        const ro = new ResizeObserver((entries) => {
          for (const entry of entries) {
            if (entry.target === h && (h.style.width || h.style.height)) {
              clearTimeout(_resizeT);
              _resizeT = setTimeout(() => {
                try {
                  chrome.storage.local.set({ sbfbSize: { width: h.style.width, height: h.style.height } });
                } catch (_) {}
              }, 400);
            }
          }
        });
        ro.observe(h);
      }
    } catch (_) {}

    window.addEventListener("resize", () => clampHudToViewport(h));
  }

  function renderHud() {
    SB.ensureHud();
    SB.ensureAuthModal();

    const isAuthed = window.SportlyAuth && window.SportlyAuth.isLoggedIn();
    const user = isAuthed ? window.SportlyAuth.getUser() : null;

    if (!isAuthed) {
      if (S.hudEl) S.hudEl.style.display = "none";
      if (authModalEl && authPillEl) {
        if (authPillEl.style.display !== "flex") {
          authModalEl.style.display = "block";
        }
      }
      return;
    }

    if (authModalEl) authModalEl.style.display = "none";
    if (authPillEl) authPillEl.style.display = "none";
    if (S.hudEl && !S._hudClosedByUser) {
      S.hudEl.style.display = "";
    }

    if (!S.hudEl || !S.hudEl.isConnected) return;
    const q = (s) => S.hudEl.querySelector(s);
    const slowBadge = q("#sbfb-slow-badge");
    if (slowBadge) {
      slowBadge.style.display = S.slowAccountWarning ? "inline-block" : "none";
      if (S.slowAccountWarning) slowBadge.title = `Order response took ${(S.slowAccountWarning.responseMs / 1000).toFixed(1)}s. This account may be slow; test it.`;
    }

    const authBadge = q("#sbfb-auth-badge");
    const userBar = q("#sbfb-auth-user-bar");
    const userDisplay = q("#sbfb-user-display");
    const accountSection = q("#sbfb-account-section");

    if (authBadge) {
      if (isAuthed && user) {
        authBadge.textContent = (user.plan && user.plan.toLowerCase() === "basic") ? "BASIC" : "VIP";
        authBadge.style.background = "#22c55e";
        authBadge.style.cursor = "pointer";
        authBadge.title = `Active (${user.email}) - Click to Log Out`;
      } else {
        authBadge.textContent = "LOCKED";
        authBadge.style.background = "#ef4444";
        authBadge.style.cursor = "default";
        authBadge.title = "Paid Account Required";
      }
    }

    if (userBar) {
      userBar.style.display = isAuthed && user ? "flex" : "none";
      if (isAuthed && user && userDisplay) {
        const days = user.expiresAt > 0 ? Math.max(0, Math.ceil((user.expiresAt - Date.now()) / 86400000)) + "d left" : "Lifetime";
        userDisplay.textContent = `${user.email} [${(user.plan || "pro").toUpperCase()}] · ${days}`;
      }
    }

    if (accountSection) {
      accountSection.style.display = isAuthed ? "block" : "none";
      if (isAuthed && user) {
        const emailSpan = q("#sbfb-acc-email");
        const expSpan = q("#sbfb-acc-exp");
        if (emailSpan) emailSpan.textContent = user.email;
        if (expSpan) {
          const exp = user.expiresAt;
          if (!exp) expSpan.textContent = "Lifetime";
          else {
            const days = Math.max(0, Math.ceil((exp - Date.now()) / 86400000));
            expSpan.textContent = `${days} day${days === 1 ? "" : "s"} left`;
          }
        }
      }
    }

    const dot = q("#sbfb-dot");
    const st = q("#sbfb-state");
    const dotColors = { idle: "#9ff611", attack: "#22c55e", dangerous: "#f59e0b", goal: "#ef4444" };
    if (dot) dot.style.background = dotColors[S.stage] || "#9ff611";
    if (st) st.textContent = (S.stage || "idle").toUpperCase();

    const tabBadge = q("#sbfb-tab-badge");
    if (tabBadge) {
      const role = (S.tabRole || "dual").toUpperCase();
      tabBadge.textContent = role;
      if (role === "HOME") {
        tabBadge.style.background = "#10b981";
      } else if (role === "AWAY") {
        tabBadge.style.background = "#f59e0b";
      } else {
        tabBadge.style.background = "#3b82f6";
      }
    }
    const tabRoleSel = q("#sbfb-tabrole");
    if (tabRoleSel && document.activeElement !== tabRoleSel) {
      tabRoleSel.value = S.tabRole || "dual";
    }

    if (q("#sbfb-bound")) q("#sbfb-bound").textContent = S.bound ? `"${cardTitle(S.bound.card)}"` : "—";
    if (q("#sbfb-ho")) q("#sbfb-ho").textContent = S.oddsHome ? S.oddsHome.toFixed(2) : "—";
    if (q("#sbfb-ao")) q("#sbfb-ao").textContent = S.oddsAway ? S.oddsAway.toFixed(2) : "—";
    if (q("#sbfb-team")) q("#sbfb-team").textContent = S.team ? S.team.toUpperCase() : "—";
    if (q("#sbfb-stake")) q("#sbfb-stake").textContent = S.stake ? `${S.stake} NGN` : "—";
    if (q("#sbfb-win")) q("#sbfb-win").textContent = S.stake && S.odds ? (S.stake * S.odds).toFixed(2) : "—";
    if (q("#sbfb-bal")) q("#sbfb-bal").textContent = S.balanceKnown ? `₦${S.balance.toFixed(2)}` : "—";

    const logEl = q("#sbfb-log");
    if (logEl) {
      const entries = S.logLines.slice(-120).map((l) =>
        typeof l === "string" ? { ts: "", level: "info", text: l } : l
      );
      const sig = entries.length + "|" + (entries.length
        ? String(entries[entries.length - 1].ts) + String(entries[entries.length - 1].text)
        : "");
      if (logEl.dataset.sig !== sig) {
        const atLatest = (logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight) <= 15;
        const prevTop = logEl.scrollTop;
        const frag = document.createDocumentFragment();
        if (!entries.length) {
          const empty = document.createElement("div");
          empty.className = "sb-log-empty";
          empty.textContent = "No activity yet.";
          frag.appendChild(empty);
        }
        for (const entry of entries) {
          const row = document.createElement("div");
          row.className = "sb-log-line " + (entry.level || "info");
          const t = document.createElement("span");
          t.className = "sb-log-ts";
          t.textContent = entry.ts || "";
          const m = document.createElement("span");
          m.className = "sb-log-msg";
          m.textContent = entry.text || "";
          row.appendChild(t);
          row.appendChild(m);
          frag.appendChild(row);
        }
        logEl.replaceChildren(frag);
        const modal = document.getElementById("sbfb-log-modal");
        const modalContent = modal && !modal.hidden ? modal.querySelector(".sbfb-log-modal-content") : null;
        if (modalContent) {
          const modalAtLatest = (modalContent.scrollHeight - modalContent.scrollTop - modalContent.clientHeight) <= 15;
          modalContent.replaceChildren(...Array.from(logEl.childNodes, (node) => node.cloneNode(true)));
          if (modalAtLatest) modalContent.scrollTop = modalContent.scrollHeight;
        }
        logEl.dataset.sig = sig;
        if (atLatest) logEl.scrollTop = logEl.scrollHeight;
        else logEl.scrollTop = prevTop;
      }
    }

    const mark = (id, on) => { const b = q(id); if (b) b.classList.toggle("on", on); };
    mark("#sbfb-attack-home", S.team === "home" && S.stage === "attack");
    mark("#sbfb-attack-away", S.team === "away" && S.stage === "attack");
    mark("#sbfb-dangerous", S.stage === "dangerous");
    mark("#sbfb-goal", S.stage === "goal" && S.confirmOpenSeen);
    const apiRow = q("#sbfb-api-row");
    if (apiRow) apiRow.style.display = S.cfg.apiDirect ? "flex" : "none";
    SB.updateSyncHud();
  }
  SB.renderHud = renderHud;

  SB.updateSyncHud = function updateSyncHud() {
    if (!S.hudEl) return;
    const badge = S.hudEl.querySelector("#sbfb-sync-badge");
    const panel = S.hudEl.querySelector("#sbfb-followers-panel");
    const roleSel = S.hudEl.querySelector("#sbfb-sync-role");
    const scaleRow = S.hudEl.querySelector("#sbfb-sync-scale-row");
    if (roleSel && roleSel.value !== S.syncRole) roleSel.value = S.syncRole;

    if (badge) {
      badge.className = "";
      if (S.syncStatus === "CONNECTED") {
        if (S.syncRole === "master") {
          badge.style.display = "";
          badge.className = "master";
          badge.textContent = "SYNC: MASTER · MIRROR";
        } else if (S.syncRole === "follower") {
          badge.style.display = "";
          badge.className = "follower";
          badge.textContent = `FOLLOWER · MIRROR (${S.syncMultiplier}x)`;
        } else {
          badge.style.display = "none";
          badge.textContent = "";
        }
      } else {
        badge.style.display = S.syncRole === "independent" ? "none" : "";
        badge.className = "disconnected";
        badge.textContent = S.syncRole === "independent" ? "" : `${S.syncRole.toUpperCase()} · ${S.syncStatus === "CONNECTING" ? "CONNECTING" : "HUB OFFLINE"}`;
      }
    }

    if (scaleRow) {
      scaleRow.style.display = S.syncRole === "follower" ? "flex" : "none";
    }

    const mirrorRow = S.hudEl.querySelector("#sbfb-mirror-row");
    if (mirrorRow) mirrorRow.style.display = S.syncRole === "master" ? "flex" : "none";
    const mirrorCb = S.hudEl.querySelector("#sbfb-mirror-actions");
    if (mirrorCb && document.activeElement !== mirrorCb) mirrorCb.checked = S.mirrorActions === true;

    if (panel) {
      panel.style.display = S.syncRole === "master" && S.syncStatus === "CONNECTED" ? "block" : "none";
      const cntEl = S.hudEl.querySelector("#sbfb-follower-count");
      const pingEl = S.hudEl.querySelector("#sbfb-sync-ping");
      const chipsEl = S.hudEl.querySelector("#sbfb-follower-chips");
      if (pingEl && S.syncClient) pingEl.textContent = `${S.syncClient.latencyMs || 0}ms`;

      if (chipsEl && cntEl) {
        const followers = Array.from(S.syncFollowersState.values());
        cntEl.textContent = String(followers.length);
        chipsEl.innerHTML = "";
        for (const f of followers) {
          const chip = document.createElement("span");
          const st = f.slowAccount ? "slow" : (f.lastStatus || f.status || "IDLE").toLowerCase();
          chip.className = `sbfb-chip ${st}`;
          const idShort = (f.instanceId || "").replace("inst-", "#").replace("run", "#");
          chip.textContent = `${idShort}: ${f.slowAccount ? "SLOW?" : f.lastStatus || f.status || "READY"}${f.lastStake || f.stake ? " ₦" + (f.lastStake || f.stake) : ""}`;
          chip.title = `Account ${f.instanceId}: ${f.slowAccount ? "may be slow — test it" : f.lastStatus || f.status || "READY"} (Scale: ${f.multiplier || 1}x, Balance: ₦${f.balance || "?"})`;
          chipsEl.appendChild(chip);
        }
      }
    }
  };

  SB.handleSyncClientList = function handleSyncClientList(clients) {
    if (!clients || !Array.isArray(clients)) return;
    const previous = new Map(S.syncFollowersState);
    S.syncFollowersState.clear();
    for (const c of clients) {
      if (c.role === "follower") {
        S.syncFollowersState.set(c.instanceId, { ...c, slowAccount: previous.get(c.instanceId)?.slowAccount || false });
      }
    }
    SB.updateSyncHud();
  };

  SB.handleSyncTelemetry = function handleSyncTelemetry(msg) {
    if (!msg || !msg.instanceId || S.syncRole !== "master") return;
    if (syncNonceSeen("_telemetrySeenNonces", msg._syncNonce)) return;
    const existing = S.syncFollowersState.get(msg.instanceId) || {};
    const slowAccount = msg.status === "SLOW" ? true : msg.status === "NORMAL" ? false : !!existing.slowAccount;
    S.syncFollowersState.set(msg.instanceId, { ...existing, ...msg, slowAccount, lastStatus: msg.status, lastStake: msg.stake, lastOdds: msg.odds });
    log(`[Multi-Sync] ${msg.instanceId}: ${msg.status} ${msg.stake ? "₦" + msg.stake : ""} ${msg.error ? "(" + msg.error + ")" : ""}`);
    if (msg.status === "PLACED") {
      playAlertTone("goal");
    }
    if (msg.action === "API_ORDER" && msg.status === "SLOW") {
      const seconds = Number(msg.latencyMs || 0) / 1000;
      const warning = `${msg.instanceId} may be slow${seconds ? ` (${seconds.toFixed(1)}s order response)` : ""}. Test this account.`;
      if (typeof SB.toast === "function") SB.toast(warning, "warning");
      log(`[Multi-Sync] ${warning}`, "warn");
    }
    if (msg.action === "API_ORDER" && msg.status === "NORMAL") {
      if (typeof SB.toast === "function") SB.toast(`${msg.instanceId} order speed looks normal again`, "success");
    }
    SB.updateSyncHud();
  };

  SB.handleSyncStatus = function handleSyncStatus(st) {
    S.syncStatus = st.status;
    if (st.status === "CONNECTED") {
      log(`Multi-Sync connected as ${S.syncRole.toUpperCase()} (ID: ${S.syncClient ? S.syncClient.instanceId : "?"})`);
      if (S.syncRole === "master") queueConfigBroadcast(true);
    }
    SB.updateSyncHud();
  };

  SB.broadcastSyncAction = function broadcastSyncAction(action, payload = {}) {
    if (S.syncRole !== "master") return false;
    if (action === "RESET") { S._mirrorLastSelection = null; S._mirrorLastStake = 0; }
    const full = {
      marketTitle: S.cfg.marketTitle,
      marketKey: S.cfg.marketKey,
      masterStake: S.stake,
      odds: S.odds,
      ...payload,
      _syncNonce: makeSyncNonce()
    };
    const sentNative = sendNativeSync(action, full, "master");
    let sentHub = false;
    try {
      sentHub = !!(S.syncClient && S.syncClient.isConnected() && S.syncClient.broadcastAction(action, full));
    } catch (_) {}
    if (!sentNative && !sentHub) {
      log(`[Multi-Sync] WARNING master ${action} signal NOT sent to followers - no Feather relay and sync hub not connected`, "warn");
      if (typeof SB.toast === "function") SB.toast(`Master ${action} signal not sent to followers`, "warning");
    }
    return sentNative || sentHub;
  };

  // ---------- Master: capture real page interactions ----------
  function mirrorCaptureEnabled() {
    return S.syncRole === "master" && S.mirrorActions === true &&
      (!!(window.SportlyNativeRelay && window.SportlyNativeRelay.isNative && window.SportlyNativeRelay.isNative()) ||
       !!(S.syncClient && S.syncClient.isConnected()));
  }

  function mirrorStakeNow() {
    const n = parseInt(stakeShown(), 10);
    return isNaN(n) ? 0 : n;
  }

  let stakeMirrorTimer = null;
  function flushMirrorStake() {
    if (stakeMirrorTimer) { clearTimeout(stakeMirrorTimer); stakeMirrorTimer = null; }
  }
  function scheduleMirrorStake() {
    if (!mirrorCaptureEnabled()) return;
    flushMirrorStake();
    stakeMirrorTimer = setTimeout(() => {
      stakeMirrorTimer = null;
      if (!mirrorCaptureEnabled()) return;
      const stake = mirrorStakeNow();
      if (!stake || stake === S._mirrorLastStake) return;
      S._mirrorLastStake = stake;
      SB.broadcastSyncAction("STAKE", { stake, hotkey: "click" });
    }, 300);
  }

  function mirrorSelectionPayload(el, card) {
    const btns = outcomeBtns(card);
    return {
      marketTitle: cardTitle(card),
      marketKey: marketKeyOf(card),
      index: btns.indexOf(el),
      label: (btnLabel(el) || "").trim(),
      hotkey: "click"
    };
  }

  function onMirrorPageClick(e) {
    try {
      if (!e || e.isTrusted !== true) return;
      if (!mirrorCaptureEnabled()) return;
      if (isOwnUi(e.target)) return;
      if (picking) return;

      const t = e.target;
      const cm = SB.confirmModalEl ? SB.confirmModalEl() : null;
      if (cm && cm.contains(t)) {
        const cb = getConfirmButton();
        if (cb && cb.contains(t)) {
          flushMirrorStake();
          SB.broadcastSyncAction("MIRROR_CONFIRM", { hotkey: "click" });
          return;
        }
        const xb = getConfirmCancelButton();
        if (xb && xb.contains(t)) {
          flushMirrorStake();
          SB.broadcastSyncAction("CONFIRM_CANCEL", { hotkey: "click" });
          return;
        }
        return;
      }

      const pb = getPlaceBetButton(false);
      if (pb && (pb === t || pb.contains(t) || (t.contains && t.contains(pb)))) {
        flushMirrorStake();
        const stake = mirrorStakeNow();
        if (!(stake > 0)) {
          log("[Mirror] Place Bet with unknown stake — not mirrored");
          return;
        }
        S._mirrorLastStake = stake;
        const payload = { stake, hotkey: "click" };
        const sel = S._mirrorLastSelection;
        if (sel && mirrorSelectionStillActive(sel)) {
          payload.marketTitle = sel.marketTitle;
          payload.marketKey = sel.marketKey;
          payload.index = sel.index;
          payload.label = sel.label;
        }
        SB.broadcastSyncAction("PLACE", payload);
        return;
      }

      if (t.closest && t.closest(SEL.removeAll)) {
        flushMirrorStake();
        S._mirrorLastSelection = null;
        S._mirrorLastStake = 0;
        SB.broadcastSyncAction("RESET", { hotkey: "click" });
        return;
      }

      const ob = t.closest && t.closest(".m-outcome");
      const descCell = !ob && isDesktop() && t.closest && t.closest(".m-table-cell");
      const el = ob || descCell;
      if (el) {
        const card = el.closest(".m-market") || el.closest(".m-table__wrapper");
        if (!card) return;
        if (outcomeBtns(card).indexOf(el) < 0) return;
        flushMirrorStake();
        const payload = mirrorSelectionPayload(el, card);
        const wasActive = isBtnActive(el);
        S._mirrorLastSelection = wasActive ? null : payload;
        SB.broadcastSyncAction(wasActive ? "DESELECT_OUTCOME" : "SELECT_OUTCOME", payload);
        return;
      }

      if (t.closest && t.closest(".m-keyboard, .stake-keyboard, [data-op='betslip-single-stake'], [data-op='single-union-keyboard'], .m-keybord-input")) {
        scheduleMirrorStake();
      }
    } catch (err) {
      console.warn("[Sportly][sb] mirror capture error:", err && err.message);
    }
  }

  function onMirrorPageInput(e) {
    try {
      if (!e || e.isTrusted !== true) return;
      if (!mirrorCaptureEnabled()) return;
      const t = e.target;
      if (!t || !t.closest) return;
      if (t.closest("[data-op='betslip-single-stake'], [data-op='single-union-keyboard'], .m-keybord-input")) {
        scheduleMirrorStake();
      }
    } catch (_) {}
  }

  SB.installPageActionMirror = function installPageActionMirror() {
    if (S._mirrorInstalled) return;
    S._mirrorInstalled = true;
    document.addEventListener("click", onMirrorPageClick, true);
    document.addEventListener("input", onMirrorPageInput, true);
    document.addEventListener("change", onMirrorPageInput, true);
  };

  // ---------- Follower: apply mirrored page interactions ----------
  let mirrorGen = 0;
  let mirrorChain = Promise.resolve();
  function queueMirror(fn, label) {
    const gen = mirrorGen;
    mirrorChain = mirrorChain
      .then(() => (gen !== mirrorGen ? undefined : fn()))
      .catch((err) => {
        console.error("[Sync Follower Error] Mirrored page action failed:", err && err.message);
        reportMirrorFailure(label || "MIRROR", err && err.message ? err.message : String(err));
      });
    return mirrorChain;
  }

  function reportMirrorFailure(action, reason) {
    const detail = String(reason || "unknown");
    log(`[Mirror] ${action} FAILED: ${detail}`);
    SB.sendSyncTelemetry({
      action,
      status: "FAILED",
      placed: false,
      error: detail,
      balance: S.balance
    });
  }

  function mirrorFindCard(key, title) {
    const cards = marketCards();
    const k = String(key || "").trim();
    if (k) return cards.find((c) => marketKeyOf(c) === k) || null;
    const want = String(title || "").toLowerCase().trim();
    if (!want) return null;
    return cards.find((c) => cardTitle(c).toLowerCase().trim() === want) || null;
  }

  function mirrorSelectionStillActive(sel) {
    if (!sel) return false;
    const card = mirrorFindCard(sel.marketKey, sel.marketTitle);
    if (!card) return false;
    const btns = outcomeBtns(card);
    if (typeof sel.index !== "number" || sel.index < 0 || sel.index >= btns.length) return false;
    return isBtnActive(btns[sel.index]);
  }

  function mirrorSlipHasOutcome(btn) {
    const rows = SB.slipSelections ? SB.slipSelections() : [];
    if (!rows.length) return false;
    const odds = btnOdds(btn);
    const label = String(btnLabel(btn) || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (!odds && !label) return false;
    for (const r of rows) {
      const text = String(r.textContent || "").replace(/\s+/g, " ").toLowerCase();
      if (label && text.includes(label)) return true;
      if (odds && (text.includes(String(odds)) || text.includes(Number(odds).toFixed(2)))) return true;
    }
    return false;
  }

  async function applyMirrorSelection(p, deselect) {
    if (!p) return false;
    const key = String(p.marketKey || "").trim();
    const title = String(p.marketTitle || "").trim();
    if (!key && !title) {
      reportMirrorFailure(deselect ? "DESELECT" : "SELECT", "no market identifier");
      return false;
    }

    let card = mirrorFindCard(key, title);
    if (!card) {
      await waitUntil(() => !!mirrorFindCard(key, title), 1500, 50);
      card = mirrorFindCard(key, title);
    }
    if (!card) {
      reportMirrorFailure(deselect ? "DESELECT" : "SELECT", `market not mounted: ${key || title}`);
      return false;
    }

    const btns = outcomeBtns(card);
    if (!btns.length) {
      reportMirrorFailure(deselect ? "DESELECT" : "SELECT", "market has no outcomes");
      return false;
    }
    if (typeof p.index !== "number" || p.index < 0 || p.index >= btns.length) {
      reportMirrorFailure(deselect ? "DESELECT" : "SELECT", `outcome index ${p.index} out of range (${btns.length})`);
      return false;
    }

    const btn = btns[p.index];
    const want = String(p.label || "").toLowerCase().trim();
    const actual = String(btnLabel(btn) || "").toLowerCase().trim();
    if (want && actual && want !== actual) {
      reportMirrorFailure(deselect ? "DESELECT" : "SELECT", `outcome mismatch "${want}" != "${actual}"`);
      return false;
    }

    if (deselect) {
      if (isBtnActive(btn)) {
        SB.uclick(btn);
        if (!(await waitUntil(() => !isBtnActive(btn), 1500, 60))) {
          reportMirrorFailure("DESELECT", "outcome stayed selected");
          return false;
        }
      }
      await sleep(120);
      if (selectionCount() === 0) { S.stage = "idle"; S.team = null; }
      SB.renderHud();
      return true;
    }

    const odds = btnOdds(btn);
    if (!(odds > 1)) {
      reportMirrorFailure("SELECT", `no live odds on outcome (${odds || 0})`);
      return false;
    }
    const already = isBtnActive(btn) || (isDesktop() && mirrorSlipHasOutcome(btn));
    if (!already) {
      SB.uclick(btn);
      if (!(await waitUntil(() => isBtnActive(btn) || (isDesktop() && mirrorSlipHasOutcome(btn)), 2000, 60))) {
        reportMirrorFailure("SELECT", "outcome did not become active");
        return false;
      }
    }

    if (!(await ensureSlipExpanded())) {
      reportMirrorFailure("SELECT", "betslip did not expand");
      return false;
    }

    S.odds = odds;
    S.lastOddsSeen = odds;
    if (S.stage !== "dangerous") S.stage = "attack";
    const r = resolveOutcomeBtns(card);
    S.team = r.homeBtn === btn ? "home" : (r.awayBtn === btn ? "away" : null);
    SB.renderHud();
    SB.sendSyncTelemetry({ action: "MIRROR_SELECT", status: "SELECTED", odds: S.odds, balance: S.balance });
    return true;
  }

  async function applyMirrorStake(masterStake) {
    const ms = parseFloat(masterStake);
    if (!(ms > 0)) {
      reportMirrorFailure("STAKE", `invalid master stake (${masterStake})`);
      return false;
    }
    if (S.stage !== "attack" && S.stage !== "dangerous") {
      reportMirrorFailure("STAKE", "no active selection");
      return false;
    }
    const target = calcStake(S.odds, ms);
    if (!(target > 0)) {
      reportMirrorFailure("STAKE", "stake calculation produced no value");
      return false;
    }
    if (String(target) === stakeShown()) { S.stake = target; SB.renderHud(); return true; }
    if (!(await typeStake(target))) {
      reportMirrorFailure("STAKE", `could not type ₦${target}`);
      return false;
    }
    S.stake = target;
    log(`[Mirror] stake → ${target}`);
    SB.renderHud();
    return true;
  }

  SB.handleFollowerSyncAction = function handleFollowerSyncAction(packet) {
    if (!packet || S.syncRole !== "follower") return;
    try {
      const act = packet.action;
      const p = packet.payload || {};
      // Dual transport (Feather relay + hub) must execute exactly once.
      if (syncNonceSeen("_syncSeenNonces", p._syncNonce)) {
        log(`[Sync Follower] duplicate ${act} signal ignored`);
        return;
      }
      log(`[Sync Follower] Executing ${act} from ${packet.origin || "master"}`);

      if (act === "RESET") {
        mirrorGen++;
        S.epoch++;
        cancelFlow(false);
        SB.sendSyncTelemetry({ action: "RESET", status: "RESET_OK" });
        return;
      }

      if (act === "SELECT_OUTCOME" || act === "DESELECT_OUTCOME") {
        const deselect = act === "DESELECT_OUTCOME";
        queueMirror(() => applyMirrorSelection(p, deselect), act);
        return;
      }

      if (act === "STAKE") {
        queueMirror(() => applyMirrorStake(p.stake), "STAKE");
        return;
      }

      if (act === "PLACE") {
        queueMirror(async () => {
          if (typeof p.index === "number") {
            if (!(await applyMirrorSelection(p, false))) return;
          }
          if (S.stage === "idle" && selectionCount() > 0) S.stage = "attack";
          if (parseFloat(p.stake) > 0) {
            if (!(await applyMirrorStake(p.stake))) return;
          }
          if (S.stage !== "attack" && S.stage !== "dangerous") {
            reportMirrorFailure("PLACE", "nothing selected on follower");
            return;
          }
          await stageDangerous();
          if (!confirmModalOpen()) await waitUntil(() => confirmModalOpen(), 1500, 50);
          if (!confirmModalOpen()) {
            reportMirrorFailure("PLACE", "confirm sheet did not open");
          } else {
            SB.sendSyncTelemetry({ action: "PLACE", status: "STAGED", stake: S.stake, balance: S.balance });
          }
        }, "PLACE");
        return;
      }

      if (act === "MIRROR_CONFIRM") {
        queueMirror(async () => {
          if (!confirmModalOpen()) await waitUntil(() => confirmModalOpen(), 2500, 50);
          if (!confirmModalOpen()) {
            reportMirrorFailure("CONFIRM", "confirm sheet not open");
            return;
          }
          await stageGoal();
        }, "CONFIRM");
        return;
      }

      if (act === "CONFIRM_CANCEL") {
        queueMirror(async () => {
          if (!(await dismissConfirmModal())) reportMirrorFailure("CONFIRM_CANCEL", "confirm sheet stayed open");
        }, "CONFIRM_CANCEL");
        return;
      }

      if (act === "ATTACK") {
        S.epoch++;
        const team = p.team || "home";
        stageAttack(team, false, p.masterStake);
        return;
      }

      if (act === "DANGEROUS") {
        S.epoch++;
        stageDangerous();
        return;
      }

      if (act === "CONFIRM") {
        S.epoch++;
        stageGoal();
        return;
      }

      if (act === "API_ORDER") {
        if (typeof SB.apiFollowerOrder !== "function") {
          reportMirrorFailure("API_ORDER", "API engine not loaded");
          return;
        }
        S.epoch++;
        SB.apiFollowerOrder(p);
        return;
      }

      if (act === "STRIKE") {
        S.epoch++;
        const team = p.team || "home";
        if (S.cfg.apiDirect) {
          log(`[Sync Follower] API mode: waiting for master order payload for ${team.toUpperCase()}`);
          return;
        }
        strikeDangerousAndGoal(team);
        return;
      }

      if (act === "BIND_MARKET") {
        if (p.marketTitle) {
          S.cfg.marketTitle = p.marketTitle;
          S.cfg.marketKey = p.marketKey || "";
          saveCfg();
          bindMarket();
        }
        return;
      }
    } catch (err) {
      console.error("[Sync Follower Error] Failed to process sync action:", err.message, { packet, stack: err.stack });
      log(`[Sync Error] ${err.message}`);
    }
  };

  // ---------- Pick mode ----------
  let picking = null, pickListener = null;
  Object.defineProperty(SB, "picking", {
    get: () => picking,
    set: (v) => { picking = v; },
    configurable: true
  });

  SB.pickButton = function pickButton(side) {
    const id = side === "home" ? "#sbfb-pickhome" : side === "away" ? "#sbfb-pickaway" : side === "single" ? "#sbfb-pickoption" : side === "aux" ? "#sbfb-pickaux" : "#sbfb-pick";
    return S.hudEl && S.hudEl.querySelector(id);
  };
  SB.pickLabel = function pickLabel(side) {
    return side === "home" ? "Pick Home" : side === "away" ? "Pick Away" : side === "single" ? "Pick Option" : side === "aux" ? "Pick Aux" : "Pick Market";
  };

  function auxFixtureName() {
    const names = [...document.querySelectorAll('[class*="team-name"]')]
      .filter(el => el.getClientRects().length)
      .map(el => (el.textContent || "").replace(/\s+\d{1,2}$/, "").trim())
      .filter(Boolean);
    if (names.length === 2 && names[0] !== names[1]) return `${names[0]} vs ${names[1]}`;
    const heading = document.querySelector('h1, [class*="match-title"], [class*="event-title"]');
    const title = (heading?.textContent || document.title || "").replace(/\s*[-|]\s*SportyBet.*$/i, "").trim();
    return /\S+\s+(?:vs?\.?|–|—)\s+\S+/i.test(title) ? title : "";
  }

  function auxSummary(p) {
    const odds = Number(p.odds);
    const price = odds > 1 ? odds.toFixed(2) : "";
    const rawLabel = String(p.option || p.outcome || p.label || "").trim();
    const label = !p.option && !p.outcome && price
      ? rawLabel.replace(new RegExp(`(?:^|\\s+)${price.replace('.', '\\.')}\\s*$`), "").trim()
      : rawLabel;
    const detail = `${p.dataOp || ""} ${p.specifier || ""}`;
    const sides = [...detail.matchAll(/\b(over|under)\b/ig)];
    const side = sides.length === 1 || sides.length > 2 ? sides.at(-1)[1] : "";
    const line = detail.match(/(?:total=|\b)(\d+\.\d+)\b/i)?.[1];
    const option = label || (side ? `${side}${line ? ` ${line}` : ""}` : p.marketTitle || "Option");
    return [p.fixture || p.eventId, option, price].filter(Boolean).join(" · ");
  }

  SB.renderAuxInfo = function renderAuxInfo() {
    const el = S.hudEl && S.hudEl.querySelector("#sbfb-auxshow");
    if (!el) return;
    const p = S.auxPick;
    el.textContent = !S.auxReady ? "Loading…" : p ? auxSummary(p) : "Off";
    el.title = p ? auxSummary(p) : "";
  };

  SB.renderPickInfo = function renderPickInfo() {
    const el = S.hudEl && S.hudEl.querySelector("#sbfb-pickshow");
    if (!el) return;
    const fmt = (p) => {
      if (!p) return "-";
      const title = p.marketTitle || "?";
      let lbl = p.label || "";
      if (p.dataOp) {
        const cleanOp = p.dataOp.replace(/^.*?-/, "").replace(/-/g, " ");
        if (cleanOp) lbl = cleanOp;
      }
      return `${title}${lbl ? " · " + lbl : ""}`;
    };
    if (S.cfg.pickMode === "single") {
      el.textContent = fmt(S.cfg.homePick || S.cfg.awayPick);
    } else {
      el.textContent = (S.cfg.homePick || S.cfg.awayPick) ? `Home: ${fmt(S.cfg.homePick)}  |  Away: ${fmt(S.cfg.awayPick)}` : "-";
    }
  };

  SB.applyPickMode = function applyPickMode() {
    const single = S.cfg.pickMode === "single";
    const show = (sel, on) => { const el = S.hudEl && S.hudEl.querySelector(sel); if (el) el.style.display = on ? "" : "none"; };
    show("#sbfb-pickoption", single);
    show("#sbfb-pickhome", !single);
    show("#sbfb-pickaway", !single);
  };

  let pickListenerPreventer = null;

  SB.cancelPickMode = function cancelPickMode() {
    if (!picking) return;
    const side = picking; picking = null; document.body.style.cursor = "";
    if (pickListener) {
      document.removeEventListener("click", pickListener, true);
      if (pickListenerPreventer) {
        document.removeEventListener("pointerdown", pickListenerPreventer, true);
        pickListenerPreventer = null;
      }
      pickListener = null;
    }
    const btn = SB.pickButton(side); if (btn) { btn.textContent = SB.pickLabel(side); btn.classList.remove("picking"); }
  };

  SB.storePick = function storePick(desc) {
    if (picking === "single") { S.cfg.homePick = desc; S.cfg.awayPick = Object.assign({}, desc); }
    else if (picking === "home") S.cfg.homePick = desc;
    else S.cfg.awayPick = desc;
  };

  SB.enterPickMode = function enterPickMode(side) {
    if (picking) { const previous = picking; SB.cancelPickMode(); if (previous === side) return; }
    picking = side;
    const btn = SB.pickButton(side); if (btn) { btn.textContent = "Cancel"; btn.classList.add("picking"); }
    document.body.style.cursor = "crosshair";
    flashAlert(side === "both" ? "PICK MARKET: click any part of the market" : side === "single" ? "PICK OPTION: click the exact outcome (used for any goal)" : side === "aux" ? "PICK AUX: click an outcome on the other game's tab" : `PICK ${side.toUpperCase()}: click the exact outcome`, "green");

    pickListenerPreventer = (e) => {
      if (!picking) return;
      let tgt = e.target;
      if (!tgt) return;
      if (tgt.nodeType === 3) tgt = tgt.parentElement;
      if (!tgt) return;
      if (typeof isOwnUi === "function" && isOwnUi(tgt)) return;
      if (tgt.closest("#sbfb-hud, #sbfb-auth-modal, #sbfb-auth-pill")) return;
      const card = tgt.closest(".m-market, .m-table__wrapper, [market-key], [data-market-id], .m-market-wrapper") ||
                   tgt.closest(".m-market-title, .m-marker-title-wrap, .m-table-header, .m-table-header-title, .m-market-header, .m-outcome, .m-table-cell")?.closest(".m-market, .m-table__wrapper, [market-key]");
      if (card) {
        e.preventDefault();
      }
    };
    document.addEventListener("pointerdown", pickListenerPreventer, true);

    pickListener = async (e) => {
      if (!picking) return;
      let tgt = e.target;
      if (!tgt) return;
      if (tgt.nodeType === 3) tgt = tgt.parentElement;
      if (!tgt) return;

      // Ignore clicks inside our own HUD or modals
      if (typeof isOwnUi === "function" && isOwnUi(tgt)) return;
      if (tgt.closest("#sbfb-hud, #sbfb-auth-modal, #sbfb-auth-pill")) return;

      // Universal Card Resolution across mobile and desktop SportyBet
      const card = tgt.closest(".m-market, .m-table__wrapper, [market-key], [data-market-id], .m-market-wrapper") ||
                   tgt.closest(".m-market-title, .m-marker-title-wrap, .m-table-header, .m-table-header-title, .m-market-header, .m-outcome, .m-table-cell")?.closest(".m-market, .m-table__wrapper, [market-key]");
      if (!card) return;

      e.preventDefault();
      e.stopPropagation();

      const title = cardTitle(card);
      const key = marketKeyOf(card);

      if (picking === "aux") {
        const eventId = typeof SB.pageEventId === "function" ? SB.pageEventId() : "";
        const cell = tgt.closest(".m-outcome, .m-table-cell");
        const label = cell ? (btnLabel(cell) || "").trim() : "";
        if (!eventId || !title || !label) {
          flashAlert("Aux needs a game page and an exact outcome", "amber");
          return;
        }
        const desc = { eventId, marketTitle: title, marketKey: key, label,
          dataOp: cell.getAttribute("data-op") || "",
          index: outcomeBtns(card).indexOf(cell), odds: btnOdds(cell) };
        const resolved = typeof SB.apiAuxSelection === "function" ? await SB.apiAuxSelection(desc) : null;
        if (picking !== "aux") return;
        const fixture = auxFixtureName();
        const nextAux = { ...desc, ...(resolved ? { marketId: resolved.marketId, outcomeId: resolved.outcomeId, specifier: resolved.specifier } : {}),
          fixture, option: resolved?.outcome || "", odds: resolved?.odds || desc.odds };
        applyAuxPick(nextAux, { updatedAt: Date.now(), persist: true, broadcast: true });
        flashAlert(`AUX PICKED: ${title} · ${label}`, "green");
        if (typeof SB.toast === "function") SB.toast(resolved ? `Aux saved: ${title} · ${label}` : `Aux saved: ${title} · ${label} (checked when sent)`, "success");
      } else if (picking === "both") {
        S.cfg.marketTitle = title;
        S.cfg.marketKey = key;
        S.cfg.homePick = null;
        S.cfg.awayPick = null;
        const mi = S.hudEl && S.hudEl.querySelector("#sbfb-market"); if (mi) mi.value = S.cfg.marketTitle;
        const ki = S.hudEl && S.hudEl.querySelector("#sbfb-marketkey"); if (ki) ki.value = S.cfg.marketKey;
        flashAlert(`PICKED MARKET: "${title || key}"`, "green");
      } else {
        let cellEl = tgt.closest(".m-outcome, .m-table-cell, [data-op*='outcome'], [data-op*='btn']");
        const btns = outcomeBtns(card);
        if (!cellEl && btns.length) {
          cellEl = btns.find(b => b.contains(tgt)) || btns[0];
        }

        S.cfg.marketTitle = title;
        S.cfg.marketKey = key;
        const mi = S.hudEl && S.hudEl.querySelector("#sbfb-market"); if (mi) mi.value = S.cfg.marketTitle;
        const ki = S.hudEl && S.hudEl.querySelector("#sbfb-marketkey"); if (ki) ki.value = S.cfg.marketKey;

        const cellIndex = cellEl ? btns.indexOf(cellEl) : 0;
        const cellLabel = cellEl ? (btnLabel(cellEl) || "").trim() : "";
        const cellOp = cellEl ? (cellEl.getAttribute("data-op") || "") : "";

        const desc = {
          marketTitle: title,
          marketKey: key,
          dataOp: cellOp,
          index: cellIndex,
          label: cellLabel
        };
        SB.storePick(desc);
        flashAlert(`PICKED ${picking.toUpperCase()}: "${title} · ${cellLabel || cellOp || ('#' + (cellIndex + 1))}"`, "green");
      }

      const done = picking;
      picking = null;
      document.body.style.cursor = "";
      document.removeEventListener("click", pickListener, true);
      if (pickListenerPreventer) {
        document.removeEventListener("pointerdown", pickListenerPreventer, true);
        pickListenerPreventer = null;
      }
      pickListener = null;

      const b = SB.pickButton(done);
      if (b) {
        b.textContent = SB.pickLabel(done);
        b.classList.remove("picking");
      }
      if (done !== "aux") {
        saveCfg();
        SB.renderPickInfo();
        S.bound = null;
        bindMarket();
      }
    };

    document.addEventListener("click", pickListener, true);
    setTimeout(() => { if (picking) SB.cancelPickMode(); }, 30000);
  };
})();
