#pragma once

#include <string>
#include <string_view>

namespace Feather {

constexpr std::string_view kSportlyUiPart1 = R"HTML(<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Feather</title>
<style>
  :root{
    --bg:#080c11; --panel:#0f151d; --panel2:#151d27; --line:rgba(255,255,255,.08);
    --text:#e8eef6; --muted:#8595a8; --green:#10b981; --green-d:#047857;
    --amber:#f59e0b; --red:#f43f5e; --blue:#38bdf8; --radius:10px;
    --field:#0a0f15; --ring:rgba(16,185,129,.28);
  }
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{height:100%}
  body{
    background:var(--bg);color:var(--text);
    font:12px/1.4 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;
    -webkit-font-smoothing:antialiased;overflow:hidden;user-select:none;
  }
  button,input,select{font:inherit;color:inherit}
  button{
    cursor:pointer;border:1px solid var(--line);background:linear-gradient(180deg,#18222d,#121a23);
    border-radius:7px;padding:0 9px;height:28px;font-weight:600;color:#dbe6f2;white-space:nowrap;
    transition:background .12s,border-color .12s,transform .05s;display:inline-flex;align-items:center;justify-content:center;gap:4px;
  }
  button:hover:not(:disabled){background:linear-gradient(180deg,#1e2937,#16202b);border-color:rgba(255,255,255,.18)}
  button:active:not(:disabled){transform:translateY(1px)}
  button:focus-visible,input:focus-visible,select:focus-visible,.item:focus-visible{
    outline:2px solid var(--blue);outline-offset:1px}
  button:disabled{opacity:.4;cursor:not-allowed}
  input,select{background:var(--field);border:1px solid var(--line);border-radius:7px;
    padding:0 8px;height:28px;min-width:0}
  input:focus,select:focus{outline:none;border-color:rgba(16,185,129,.65);box-shadow:0 0 0 2px var(--ring)}
  input::placeholder{color:#5c6b7c}
  .green{background:linear-gradient(180deg,#16c98a,#0ea371);border-color:rgba(16,185,129,.55);color:#04211a;font-weight:700}
  .green:hover:not(:disabled){background:linear-gradient(180deg,#1dd89a,#12b07c)}
  .blue{background:linear-gradient(180deg,#38bdf8,#0ea5e9);border-color:rgba(56,189,248,.6);color:#041926;font-weight:700}
  .ghost{background:transparent}
  .danger{color:#ffb9c6;border-color:rgba(244,63,94,.42);background:rgba(42,21,32,.8)}
  .danger:hover:not(:disabled){background:#361a27;border-color:rgba(244,63,94,.7)}
  .dangerSolid{background:#e11d48;border-color:#f43f5e;color:#fff;font-weight:700}
  .chip{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;
    border:1px solid var(--line);background:#0c141d;font-size:11px;font-weight:600;color:#9fb0c4;white-space:nowrap}
  .dot{width:7px;height:7px;border-radius:50%;background:var(--muted);display:inline-block;flex:none}
  .dot.ok{background:var(--green);box-shadow:0 0 6px #10b98188}
  .dot.load{background:var(--amber)}
  .dot.err{background:var(--red)}
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;
    clip:rect(0,0,0,0);white-space:nowrap;border:0}
  .hidden{display:none !important}
  .tabular{font-variant-numeric:tabular-nums}
  .kbd{display:inline-flex;align-items:center;padding:1px 6px;border-radius:5px;
    border:1px solid var(--line);background:var(--field);font:11px/1.3 Consolas,monospace;color:#cfe0f0}

  /* ---------- TOP TOOLBAR ---------- */
  #top{height:100%;padding:6px 9px;display:none;flex-direction:column;justify-content:center;gap:6px;
    overflow:hidden;border-bottom:1px solid var(--line);
    background:linear-gradient(180deg,#101822,#0a1017)}
  body[data-view="top"] #top{display:flex}
  body[data-view="top"] #side{display:none}
  body[data-view="side"] #top{display:none}
  body[data-view="side"] #side{display:flex}

  .row{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
  .row::-webkit-scrollbar{display:none}
  .brandMark{width:24px;height:24px;border-radius:7px;flex:none;
    background:linear-gradient(135deg,#10b981,#0ea5e9);color:#03120a;
    display:grid;place-items:center;font-size:13px;font-weight:900}
  .iconBtn{padding:0 7px;min-width:28px}
  .focusChip{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 8px;border-radius:7px;
    background:#0d151e;border:1px solid var(--line);max-width:140px;flex:none;font-weight:600}
  .focusChip span.lbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #url{flex:1;min-width:150px;height:28px;color:#cfe0f0;font-size:12px}
  .zoomGrp{display:inline-flex;align-items:center;height:28px;border-radius:7px;border:1px solid var(--line);
    background:var(--field);overflow:hidden;flex:none}
  .zoomGrp button{height:100%;border:0;border-radius:0;background:transparent;padding:0 7px;font-size:11.5px}
  .zoomGrp button:hover:not(:disabled){background:rgba(255,255,255,.07)}
  .zoomGrp button+button{border-left:1px solid var(--line)}
  .zoomGrp #zoomVal{min-width:44px}
  .zoomGrp #zoomAll[aria-pressed="true"]{background:var(--green);color:#04211a;font-weight:700}

  .field{display:inline-flex;align-items:center;gap:4px;background:var(--field);border:1px solid var(--line);
    border-radius:7px;padding:0 6px;height:28px;flex:none}
  .field label{font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);font-weight:700;white-space:nowrap}
  .field input{width:50px;height:22px;border:0;background:transparent;box-shadow:none;padding:0 2px;font-weight:600}
  .field input.wide{width:58px}
  .field input:focus{box-shadow:none}
  .seg{display:inline-flex;border:1px solid var(--line);border-radius:7px;background:var(--field);padding:2px;gap:2px;height:28px;flex:none}
  .seg button{height:22px;border:0;border-radius:5px;background:transparent;padding:0 8px;color:#9fb0c4;font-size:11.5px}
  .seg button[aria-pressed="true"]{background:var(--green);color:#04211a;font-weight:700}
  .switch{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 8px;border:1px solid var(--line);
    border-radius:7px;background:var(--field);white-space:nowrap;flex:none;cursor:pointer;color:#c3d2e2}
  .switch input{width:13px;height:13px;accent-color:#10b981;margin:0}
  .switch:has(input:checked){border-color:rgba(16,185,129,.45);background:rgba(16,185,129,.08);color:#c9f7e4}
  .grow{flex:1;min-width:4px}
  .balance{display:inline-flex;align-items:center;gap:7px;white-space:nowrap;flex:none;padding-left:8px;border-left:1px solid var(--line)}
  .balance b{color:#34d399;font-size:12.5px;font-variant-numeric:tabular-nums}
  #toggleSide[aria-pressed="true"]{border-color:rgba(56,189,248,.6);color:#7dd3fc}

  /* ---------- SIDEBAR ---------- */
  #side{height:100%;flex-direction:column;border-right:1px solid var(--line);
    background:linear-gradient(180deg,#0d141c,#090e13);position:relative}
  .tabs{display:flex;gap:4px;padding:7px 8px;border-bottom:1px solid var(--line);flex:none}
  .tabs button{flex:1;height:28px;background:transparent;border-color:transparent;color:#8c9cb0;padding:0 6px}
  .tabs button[aria-selected="true"]{background:rgba(255,255,255,.07);color:#eaf3ff;border-color:rgba(255,255,255,.12)}
  .scroll{flex:1;overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:8px;min-height:0}
  .scroll::-webkit-scrollbar{width:7px}
  .scroll::-webkit-scrollbar-thumb{background:#243447;border-radius:8px}
  .restoreBar{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 8px;
    border-radius:8px;border:1px solid rgba(56,189,248,.6);background:rgba(14,165,233,.12);flex:none}
  .restoreBar span{font-size:11.5px;font-weight:700;color:#7dd3fc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .restoreBar button{height:24px;padding:0 8px;font-size:11px}

  .card{background:linear-gradient(180deg,#111923,#0d141c);border:1px solid var(--line);border-radius:var(--radius);
    overflow:hidden;flex:none}
  .card>h3{font-size:10px;text-transform:uppercase;letter-spacing:.09em;color:#7f8fa3;
    padding:7px 9px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:6px}
  .card>h3 .count{background:#1a2634;border-radius:999px;padding:1px 6px;font-size:10px;color:var(--text)}
  .card>h3 .hbtn{margin-left:auto;padding:0 8px;height:22px;font-size:10.5px;text-transform:none;letter-spacing:0;border-radius:6px}
  .card .body{padding:7px;display:flex;flex-direction:column;gap:6px}
  .empty{padding:14px 8px;color:var(--muted);text-align:center;font-size:11.5px;line-height:1.5}

  .item{border:1px solid var(--line);background:#0b1219;border-radius:8px;padding:6px 7px;
    display:flex;flex-direction:column;gap:5px;cursor:grab}
  .item:active{cursor:grabbing}
  .item.dragOver{border-color:var(--blue);box-shadow:inset 0 2px 0 var(--blue)}
  .item.active{border-color:#2f7d4f;background:#0d1a14}
  .item.expanded{border-color:rgba(56,189,248,.75);background:#0b1a26}
  .itemTop{display:flex;align-items:center;gap:5px;min-width:0}
  .itemTop .name{font-weight:700;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .itemTop .meta{color:var(--muted);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .itemTop .bal{color:#34d399;font-size:11px;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}
  .itemTop .spacer{flex:1}
  .itemActions{display:flex;gap:4px;align-items:center;flex-wrap:nowrap}
  .itemActions button{height:24px;padding:0 6px;font-size:11px;border-radius:6px}
  .itemActions button.growBtn{flex:1;min-width:0}
  .itemActions.extra{flex-wrap:wrap;padding-top:4px;border-top:1px solid var(--line)}
  .inlineUrl{display:flex;gap:4px;align-items:center;padding-top:2px}
  .inlineUrl input{flex:1;height:25px;font-size:11px;padding:0 6px}
  .inlineUrl button{height:25px;padding:0 7px;font-size:11px}

  .grab{position:fixed;top:0;bottom:0;right:0;width:7px;z-index:9998;cursor:col-resize;background:transparent;touch-action:none}
  .grab::after{content:"";position:absolute;top:0;bottom:0;left:3px;width:1px;background:rgba(255,255,255,.10);transition:background .12s}
  .grab:hover::after,.grab.active::after{background:var(--green);width:2px;left:2.5px}

  .fold>summary{cursor:pointer;list-style:none;padding:7px 9px;font-size:10px;font-weight:700;
    text-transform:uppercase;letter-spacing:.09em;color:#7f8fa3;display:flex;align-items:center;gap:6px}
  .fold>summary::-webkit-details-marker{display:none}
  .fold>summary::after{content:"\25B8";margin-left:auto;color:var(--muted)}
  .fold[open]>summary::after{content:"\25BE"}
  .acctForm{display:flex;flex-direction:column;gap:6px}
  .acctForm .passRow{display:flex;gap:4px}
  .acctForm .passRow input{flex:1}
  .acctForm .actions{display:flex;gap:6px;justify-content:flex-end;padding-top:2px}
  .editTag{margin-left:auto;color:#7dd3fc;font-size:10px;font-weight:700;text-transform:uppercase}
  .setRow{display:flex;flex-direction:column;gap:4px;font-size:11.5px}
  .setRow label{font-weight:600;color:#cfe0f0}
  .setCheck{display:flex;align-items:flex-start;gap:7px;font-size:11.5px;color:#c3d2e2;cursor:pointer;line-height:1.35}
  .setCheck input{width:14px;height:14px;margin-top:1px;accent-color:#10b981;flex:none}
  .scRow{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:var(--muted)}
  .vpsActions{display:flex;flex-wrap:wrap;gap:4px}
  .vpsActions button{height:24px;padding:0 7px;font-size:11px}
  #vpsStatus{font-size:11px;color:var(--muted)}
  .log{font:11px/1.45 Consolas,monospace;color:#9fb2c7;max-height:130px;overflow:auto;
    display:flex;flex-direction:column;gap:2px;user-select:text}
  .log div{white-space:pre-wrap;word-break:break-word}
  .toast{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);padding:6px 12px;border-radius:8px;
    z-index:9999;font-size:11.5px;font-weight:600;max-width:88%;text-align:center;
    background:#173528;border:1px solid #2f7d4f;color:#d9ffe9}
  .toast.warn{background:#2d220d;border-color:#8a6419;color:#fde68a}
  .toast.err{background:#3a1b1b;border-color:#7f2a33;color:#ffd6d6}
</style>
</head>
<body data-view="side">
<a class="sr-only" href="#mainContent">Skip to workspace</a>
<script>window.__SPORTLY_VIEW__="__VIEW__";</script>
)HTML";

constexpr std::string_view kSportlyUiPart2 = R"HTML(
<!-- ================= TOP TOOLBAR (minimal) ================= -->
<div id="top" role="toolbar" aria-label="Feather controls">
  <div class="row">
    <span class="brandMark" aria-hidden="true">F</span>
    <button id="toggleSide" class="iconBtn" aria-pressed="false" title="Show or hide the left sidebar (Ctrl+B)" aria-label="Toggle sidebar">&#9703;</button>
    <button id="navBack" class="iconBtn" title="Go back in the focused panel" aria-label="Back">&#8249;</button>
    <button id="navFwd" class="iconBtn" title="Go forward in the focused panel" aria-label="Forward">&#8250;</button>
    <button id="navReload" class="iconBtn" title="Reload the focused panel (keeps its zoom)" aria-label="Reload focused panel">&#8635;</button>
    <div class="focusChip" title="Active panel controlled by the address bar and navigation buttons">
      <span id="focusDot" class="dot"></span>
      <span id="focusName" class="lbl">No panel</span>
    </div>
    <label class="sr-only" for="url">Address bar</label>
    <input id="url" type="url" spellcheck="false" placeholder="https://www.sportybet.com/m" autocomplete="off">
    <button id="applyUrl" class="green" title="Navigate only the focused panel to this URL (Enter)">Go</button>
    <button id="applyAllUrl" title="Navigate every open panel to this same URL at once">Apply all</button>
    <div class="zoomGrp" role="group" aria-label="Zoom control">
      <button id="zoomOut" title="Zoom out 10% (focused panel, or all panels when All is on)" aria-label="Zoom out">&#8722;</button>
      <button id="zoomVal" class="tabular" title="Reset zoom to 100% (all panels when All is on)">100%</button>
      <button id="zoomIn" title="Zoom in 10% (focused panel, or all panels when All is on)" aria-label="Zoom in">+</button>
      <button id="zoomAll" aria-pressed="false" title="When on, zoom controls (- / 100% / +) apply to every open panel together">All</button>
    </div>
  </div>
  <div class="row">
    <button id="reloadAll" title="Reload every open panel while preserving each panel's zoom">Reload all</button>
    <label class="switch" title="Scroll all open panels together when you scroll one">
      <input type="checkbox" id="syncScroll"> Sync scroll
    </label>
    <div class="seg" role="group" aria-label="Bet style">
      <button id="styleDirect" aria-pressed="true" title="Places bets immediately on trigger with no extra confirmation click">Direct</button>
      <button id="styleStaged" aria-pressed="false" title="Fills and stages the betslip first so you confirm before placing">Staged</button>
    </div>
    <div class="field" title="Max stake cap (NGN) pushed to every panel's HUD. Blank uses each HUD's own cap">
      <label for="maxStake">Max</label>
      <input id="maxStake" class="wide" type="number" min="0" step="100" placeholder="auto" inputmode="decimal">
    </div>
    <div class="field" title="Min stake floor (NGN) pushed to every panel's HUD. Blank uses each HUD's own floor">
      <label for="minStake">Min</label>
      <input id="minStake" type="number" min="0" step="10" placeholder="auto" inputmode="decimal">
    </div>
    <div class="field" title="Target net profit (NGN) used by HUD stake calculation. Blank uses HUD default">
      <label for="profitCap">Profit</label>
      <input id="profitCap" class="wide" type="number" min="0" step="1" placeholder="7000" inputmode="decimal">
    </div>
    <button id="clearSlipAll" title="One-shot clear of the betslip on every panel (never clears Aux or HUD settings)">Clear slip</button>
    <label class="switch" title="Automatically re-place the same bet after a win">
      <input type="checkbox" id="rebet"> Rebet
    </label>
    <label class="switch" title="Auto-fill saved phone and password when panels finish loading">
      <input type="checkbox" id="autoLogin" checked> Auto login
    </label>
    <div class="grow"></div>
    <div class="balance" aria-live="polite">
      <b id="totalBalance">NGN 0.00</b>
      <span class="chip tabular"><span id="panelCount">0</span></span>
    </div>
  </div>
</div>

<!-- ================= SIDEBAR ================= -->
<aside id="side" aria-label="Feather control deck">
  <div class="tabs" role="tablist" aria-label="Sections">
    <button role="tab" data-tab="panels" aria-selected="true">Panels</button>
    <button role="tab" data-tab="accounts" aria-selected="false">Accounts</button>
    <button role="tab" data-tab="settings" aria-selected="false">Settings</button>
  </div>
  <div class="scroll" id="mainContent" role="tabpanel">
    <div id="restoreBar" class="restoreBar hidden">
      <span id="restoreText">Expanded</span>
      <button id="restoreBtn" class="blue" title="Restore multi-panel grid (F11)">Restore</button>
    </div>

    <section class="card" id="panelCard">
      <h3>Panels <span class="count tabular" id="panelsBadge">0</span>
        <button id="closeAll" class="hbtn danger" title="Close every open panel">Close all</button>
      </h3>
      <div class="body" id="panelList"><div class="empty">No panels yet.<br>Open an account from Accounts.</div></div>
    </section>

    <details class="card fold" id="logCard">
      <summary>Log</summary>
      <div class="body"><div class="log" id="log" aria-live="polite"></div></div>
    </details>

    <section class="card hidden" id="accountsCard">
      <h3>Accounts <span class="count tabular" id="accountsBadge">0</span>
        <button id="openAll" class="hbtn green" title="Open every saved account">Open all</button>
      </h3>
      <div class="body" id="accountList"><div class="empty">No saved accounts.</div></div>
    </section>

    <section class="card hidden" id="accountFormCard">
      <h3><span id="acctFormTitle">New account</span>
        <span id="acctEditTag" class="editTag hidden">Editing</span>
      </h3>
      <div class="body">
        <div class="acctForm" id="accountForm">
          <input id="acctLabel" placeholder="Label" aria-label="Account label">
          <input id="acctPhone" placeholder="Phone number" inputmode="tel" autocomplete="off" aria-label="Phone number">
          <div class="passRow" id="acctPassRow">
            <input id="acctPass" type="password" placeholder="Password" autocomplete="new-password" aria-label="Password">
            <button id="acctPassToggle" type="button" title="Show or hide password">Show</button>
          </div>
          <select id="acctSite" aria-label="Betting site">
            <option value="sportybet">SportyBet</option>
            <option value="football">Football.com</option>
            <option value="betano">Betano</option>
          </select>
          <input id="acctUrl" type="text" list="betanoLocations" spellcheck="false" placeholder="Start URL" aria-label="Start URL" value="https://www.sportybet.com/m">
          <datalist id="betanoLocations">
            <option value="https://www.betano.ng/"></option>
            <option value="https://www.betano.com.gh/"></option>
            <option value="https://www.betano.com.mx/"></option>
            <option value="https://www.betano.ca/"></option>
            <option value="https://www.betano.pt/"></option>
            <option value="https://www.betano.de/"></option>
            <option value="https://www.betano.co/"></option>
            <option value="https://www.betano.pe/"></option>
            <option value="https://www.betano.cz/"></option>
            <option value="https://www.betano.dk/"></option>
            <option value="https://www.betano.bg/"></option>
            <option value="https://www.betano.bet.ar/"></option>
            <option value="https://www.betano.bet.br/"></option>
            <option value="https://ro.betano.com/"></option>
            <option value="https://ec.betano.com/"></option>
            <option value="https://www.betanosports.com/"></option>
            <option value="https://www.betanosports.be/"></option>
          </datalist>
          <div class="actions">
            <button id="acctCancel" class="ghost">Clear</button>
            <button id="acctSave" class="green">Save</button>
          </div>
        </div>
      </div>
    </section>

    <section class="card hidden" id="settingsLayoutCard">
      <h3>Layout</h3>
      <div class="body">
        <div class="setRow">
          <label for="gridCols">Grid columns</label>
          <select id="gridCols">
            <option value="0">Auto (balanced grid)</option>
            <option value="1">1 column</option>
            <option value="2">2 columns</option>
            <option value="3">3 columns</option>
            <option value="4">4 columns</option>
          </select>
        </div>
        <div class="setRow">
          <label for="defaultZoom">Default zoom (new panels)</label>
          <select id="defaultZoom" class="tabular">
            <option value="0.6">60%</option>
            <option value="0.7">70%</option>
            <option value="0.75">75%</option>
            <option value="0.8">80%</option>
            <option value="0.9">90%</option>
            <option value="1">100%</option>
            <option value="1.1">110%</option>
            <option value="1.25">125%</option>
          </select>
        </div>
        <label class="setCheck">
          <input type="checkbox" id="autoZoomExpand">
          <span>Reset zoom to 100% on expand, restore grid zoom on return</span>
        </label>
        <button id="resetSideWidth">Reset sidebar width</button>
      </div>
    </section>

    <section class="card hidden" id="settingsAutoCard">
      <h3>Automation</h3>
      <div class="body">
        <div class="setRow">
          <label for="resetMs">Auto-clear interval (ms)</label>
          <input id="resetMs" class="tabular" type="number" min="40" max="60000" step="20">
        </div>
        <label class="setCheck">
          <input type="checkbox" id="engineExt">
          <span>Load betting extensions on new panels</span>
        </label>
      </div>
    </section>

    <section class="card hidden" id="settingsKeysCard">
      <h3>Shortcuts</h3>
      <div class="body">
        <div class="scRow"><span>Expand / restore</span><span class="kbd">F11 / Ctrl+Shift+E</span></div>
        <div class="scRow"><span>Hide / show sidebar</span><span class="kbd">Ctrl+B</span></div>
        <div class="scRow"><span>Next / prev panel</span><span class="kbd">Ctrl+Tab</span></div>
        <div class="scRow"><span>Jump to panel</span><span class="kbd">Ctrl+1–9</span></div>
        <div class="scRow"><span>Address bar</span><span class="kbd">Ctrl+L</span></div>
        <div class="scRow"><span>Restore (deck)</span><span class="kbd">Esc</span></div>
        <div class="scRow"><span>Open / reload all</span><span class="kbd">Ctrl+Shift+O / R</span></div>
      </div>
    </section>

    <details class="card fold hidden" id="vpsCard">
      <summary>VPS connection test</summary>
      <div class="body">
        <div id="vpsStatus" aria-live="polite">Disconnect Remote Desktop to record automatically.</div>
        <div class="vpsActions">
          <button id="vpsQuick">Test 5 min</button>
          <button id="vpsFull">Test 60 min</button>
          <button id="vpsStop">Stop</button>
          <button id="vpsExport">Export</button>
        </div>
        <details class="fold" id="vpsTimeline">
          <summary>Recent checks</summary>
          <div class="body"><div class="log" id="vpsResults"></div></div>
        </details>
      </div>
    </details>
  </div>
  <div class="grab" id="grabSide" role="separator" aria-orientation="vertical"
       title="Drag to resize sidebar · double-click to reset" aria-label="Resize sidebar"></div>
</aside>
)HTML";

constexpr std::string_view kSportlyUiPart3 = R"HTML(
<script>
(function(){
  "use strict";
  const VIEW = window.__SPORTLY_VIEW__ || "side";
  const $ = (id) => document.getElementById(id);
  const post = (obj) => { try { window.chrome.webview.postMessage(obj); } catch(e) {} };
  const esc = (s) => String(s == null ? "" : s)
      .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
      .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  const ngn = (n) => "NGN " + Number(n || 0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
  const ngnShort = (n) => "\u20a6" + Math.round(Number(n || 0)).toLocaleString();
  const siteShort = (site) => site === "football" ? "FC" : (site === "betano" ? "BN" : "SB");
  const state = { accounts:[], panels:[], settings:{}, log:[], focusId:0, expandedPanelId:0, sideCollapsed:false, vps:{} };
  const renderKeys = { panels:"", accounts:"", log:"" };
  const openExtras = new Set();
  let editingUrlId = 0;
  let editingUrlDraft = "";
  let closeAllArmed = false;
  let closeAllTimer = 0;
  let delConfirmId = 0;
  let delConfirmTimer = 0;
  let zoomAllMode = false;
  let addressPanelId = 0;
  let lastFocusScrolled = 0;

  function showToast(message, tone){
    const old = document.querySelector(".toast");
    if (old) old.remove();
    const t = document.createElement("div");
    t.className = "toast" + (tone === "err" ? " err" : (tone === "warn" ? " warn" : ""));
    t.setAttribute("role", "status");
    t.textContent = message || "Done";
    document.body.appendChild(t);
    setTimeout(() => { if (t.isConnected) t.remove(); }, 2500);
  }

  function setView(){
    document.body.dataset.view = VIEW;
    const top = VIEW === "top";
    $("top").style.display = top ? "flex" : "none";
    $("side").style.display = top ? "none" : "flex";
  }
  setView();

  function applyTab(tab){
    document.querySelectorAll(".tabs button").forEach(x => x.setAttribute("aria-selected", String(x.dataset.tab === tab)));
    const p = tab === "panels";
    const a = tab === "accounts";
    const s = tab === "settings";
    $("panelCard").classList.toggle("hidden", !p);
    $("logCard").classList.toggle("hidden", !p);
    $("restoreBar").classList.toggle("hidden", !p || !state.expandedPanelId);
    $("accountsCard").classList.toggle("hidden", !a);
    $("accountFormCard").classList.toggle("hidden", !a);
    $("settingsLayoutCard").classList.toggle("hidden", !s);
    $("settingsAutoCard").classList.toggle("hidden", !s);
    $("settingsKeysCard").classList.toggle("hidden", !s);
    $("vpsCard").classList.toggle("hidden", !s);
  }
  document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => applyTab(b.dataset.tab)));
  if (VIEW === "side") applyTab("panels");

  function panelHtml(p){
    const active = state.focusId === p.panelId;
    const expanded = state.expandedPanelId === p.panelId;
    const dot = p.ready ? "ok" : (p.status === "error" ? "err" : "load");
    const dup = state.panels.filter(x => x.accountId === p.accountId).length > 1;
    const label = (p.label || ("Account " + p.accountId)) + (dup ? " \u00b7 " + p.tabNumber : "");
    const zoomPct = Math.round(Number(p.zoom || 1) * 100);
    const extraOpen = openExtras.has("p" + p.panelId);
    const inlineOpen = editingUrlId === p.panelId;
    const isBetano = p.site === "betano";
    return `<div class="item ${active ? "active" : ""} ${expanded ? "expanded" : ""}" data-pid="${p.panelId}" draggable="true" role="button" tabindex="0" aria-label="Focus ${esc(label)}" title="Click to focus \u00b7 double-click to expand / restore">
      <div class="itemTop">
        <span class="dot ${dot}"></span>
        <span class="name" title="${esc(label)}">${esc(label)}</span>
        ${zoomPct !== 100 ? `<span class="meta tabular">${zoomPct}%</span>` : ""}
        <span class="spacer"></span>
        ${p.balance ? `<span class="bal">${esc(ngnShort(p.balance))}</span>` : `<span class="meta">${siteShort(p.site)}</span>`}
      </div>
      <div class="itemActions">
        <button data-act="fill" data-id="${p.panelId}" class="growBtn" ${isBetano ? 'disabled title="Betano logs in directly on the site"' : 'title="Open login page and auto-fill saved phone and password"'}>Login</button>
        <button data-act="reload" data-id="${p.panelId}" class="growBtn" title="Reload this panel while keeping its zoom">Reload</button>
        <button data-act="move_up" data-id="${p.panelId}" title="Move this panel earlier in the grid" aria-label="Move ${esc(label)} up">&#8593;</button>
        <button data-act="move_down" data-id="${p.panelId}" title="Move this panel later in the grid" aria-label="Move ${esc(label)} down">&#8595;</button>
        <button data-act="expand" data-id="${p.panelId}" class="${expanded ? "blue" : ""}" title="${expanded ? "Return to multi-panel grid and restore saved zoom (F11)" : "Expand panel to full workspace for settings (F11)"}" aria-label="${expanded ? "Restore" : "Expand"} ${esc(label)}">${expanded ? "&#10532;" : "&#10530;"}</button>
        <button data-act="more" data-id="${p.panelId}" aria-expanded="${extraOpen}" title="Show URL, Cash out, Reset, and Close" aria-label="More actions for ${esc(label)}">&#8943;</button>
      </div>
      ${inlineOpen ? `<form class="inlineUrl" data-url-form="${p.panelId}">
        <input type="url" data-inline-url="${p.panelId}" value="${esc(editingUrlDraft)}" aria-label="URL for ${esc(label)}">
        <button type="submit" class="green">Go</button>
        <button type="button" data-act="url_cancel" data-id="${p.panelId}" aria-label="Cancel">&times;</button>
      </form>` : ""}
      <div class="itemActions extra ${extraOpen ? "" : "hidden"}" data-extra="p${p.panelId}">
        <button data-act="url_edit" data-id="${p.panelId}" class="${inlineOpen ? "blue" : ""}" title="Edit and navigate this panel's URL inline">URL</button>
        ${!isBetano ? `<button data-act="open_betano" data-id="${p.panelId}" title="Open this live game on Betano">Betano</button>` : ""}
        <button data-act="cashout" data-id="${p.panelId}" title="Request cash out on this panel's open bet">Cash out</button>
        <button data-act="reset" data-id="${p.panelId}" title="Clear this panel's current betslip">Reset</button>
        <button data-act="close" data-id="${p.panelId}" class="danger" style="margin-left:auto" title="Close this panel (keeps account and cookies)">Close</button>
      </div>
    </div>`;
  }

  function accountHtml(a){
    const open = state.panels.some(p => p.accountId === a.id);
    const extraOpen = openExtras.has("a" + a.id);
    const armed = delConfirmId === a.id;
    return `<div class="item" style="cursor:default">
      <div class="itemTop">
        <span class="name" title="${esc(a.label || ("Account " + a.id))}">${esc(a.label || ("Account " + a.id))}</span>
        <span class="spacer"></span>
        <span class="meta">${esc(a.phone || siteShort(a.site))}</span>
      </div>
      <div class="itemActions">
        <button data-act="open" data-id="${a.id}" class="green growBtn">${open ? "New tab" : "Open"}</button>
        <button data-act="more" data-kind="a" data-id="${a.id}" aria-expanded="${extraOpen}" title="More">&#8943;</button>
      </div>
      <div class="itemActions extra ${extraOpen ? "" : "hidden"}" data-extra="a${a.id}">
        <button data-act="editAcct" data-id="${a.id}" class="growBtn">Edit</button>
        <button data-act="delAcct" data-id="${a.id}" class="${armed ? "dangerSolid" : "danger"} growBtn">${armed ? "Confirm" : "Delete"}</button>
      </div>
    </div>`;
  }
)HTML";

constexpr std::string_view kSportlyUiPart4 = R"HTML(
  function renderTop(){
    const panels = state.panels || [];
    const s = state.settings || {};
    const fp = panels.find(p => p.panelId === state.focusId) || panels[0];
    if (fp && (fp.panelId !== addressPanelId || document.activeElement !== $("url"))) {
      $("url").value = fp.url || "";
      addressPanelId = fp.panelId;
    } else if (!fp && addressPanelId !== 0) {
      if (document.activeElement !== $("url")) $("url").value = "";
      addressPanelId = 0;
    }
    $("toggleSide").setAttribute("aria-pressed", String(!!state.sideCollapsed));
    $("navBack").disabled = !fp || !fp.canGoBack;
    $("navFwd").disabled = !fp || !fp.canGoForward;
    $("navReload").disabled = !fp;
    $("focusName").textContent = fp ? (fp.label || ("Account " + fp.accountId)) : "No panel";
    $("focusDot").className = "dot " + (fp ? (fp.ready ? "ok" : "load") : "");
    $("zoomVal").textContent = fp ? Math.round(Number(fp.zoom || 1) * 100) + "%" : "100%";
    $("zoomAll").setAttribute("aria-pressed", String(zoomAllMode));
    $("panelCount").textContent = panels.length;
    const total = panels.reduce((n, p) => n + Number(p.balance || 0), 0);
    $("totalBalance").textContent = ngn(total);
    $("syncScroll").checked = !!s.syncScroll;
    $("autoLogin").checked = !!s.autoLogin;
    $("styleDirect").setAttribute("aria-pressed", String(!!s.directBet));
    $("styleStaged").setAttribute("aria-pressed", String(!s.directBet));
    if (document.activeElement !== $("maxStake")) $("maxStake").value = s.maxStake || "";
    if (document.activeElement !== $("minStake")) $("minStake").value = s.minStake || "";
    if (document.activeElement !== $("profitCap")) $("profitCap").value = s.profitCap || "";
    $("rebet").checked = !!s.rebetEnabled;
  }

  function renderSide(){
    const panels = state.panels || [];
    const accounts = state.accounts || [];
    const s = state.settings || {};
    const exp = panels.find(p => p.panelId === state.expandedPanelId);
    const onPanelsTab = !$("panelCard").classList.contains("hidden");
    $("restoreBar").classList.toggle("hidden", !exp || !onPanelsTab);
    if (exp) $("restoreText").textContent = "Expanded: " + (exp.label || ("Account " + exp.accountId));

    const closeBtn = $("closeAll");
    closeBtn.disabled = panels.length === 0;
    closeBtn.textContent = closeAllArmed ? "Confirm" : "Close all";
    closeBtn.className = "hbtn " + (closeAllArmed ? "dangerSolid" : "danger");

    const openInline = $("panelList").querySelector("input[data-inline-url]");
    const activeInlineId = (document.activeElement && document.activeElement.dataset && document.activeElement.dataset.inlineUrl) || "";
    if (openInline) editingUrlDraft = openInline.value;

    const panelsKey = JSON.stringify([state.focusId, state.expandedPanelId, panels, [...openExtras], editingUrlId]);
    if (panelsKey !== renderKeys.panels) {
      $("panelsBadge").textContent = panels.length;
      $("panelList").innerHTML = panels.length
        ? panels.map(panelHtml).join("")
        : '<div class="empty">No panels yet.<br>Open an account from Accounts.</div>';
      renderKeys.panels = panelsKey;
      if (activeInlineId) {
        const inp = $("panelList").querySelector(`input[data-inline-url="${activeInlineId}"]`);
        if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      }
    }

    if (state.focusId && state.focusId !== lastFocusScrolled) {
      lastFocusScrolled = state.focusId;
      const card = $("panelList").querySelector(`.item[data-pid="${state.focusId}"]`);
      if (card) card.scrollIntoView({ block: "nearest" });
    }

    const accountsKey = JSON.stringify([accounts, panels.map(p => p.accountId), [...openExtras], delConfirmId]);
    if (accountsKey !== renderKeys.accounts) {
      $("accountsBadge").textContent = accounts.length;
      $("accountList").innerHTML = accounts.length
        ? accounts.map(accountHtml).join("")
        : '<div class="empty">No saved accounts.</div>';
      renderKeys.accounts = accountsKey;
    }

    if (document.activeElement !== $("gridCols")) $("gridCols").value = String(Number(s.gridCols || 0));
    if (document.activeElement !== $("defaultZoom")) $("defaultZoom").value = String(Number(s.defaultZoom || 1));
    $("autoZoomExpand").checked = s.autoZoomOnExpand !== false;
    if (document.activeElement !== $("resetMs")) $("resetMs").value = String(Number(s.resetIntervalMs || 400));
    $("engineExt").checked = s.loadEngineExtension !== false;

    const log = (state.log || []).slice(-60).reverse();
    const logKey = log.join("\n");
    if (logKey !== renderKeys.log) {
      $("log").innerHTML = log.length
        ? log.map(l => `<div>${esc(l)}</div>`).join("")
        : '<div style="color:#5c6b7c">No activity yet.</div>';
      renderKeys.log = logKey;
    }
  }

  function render(){ if (VIEW === "top") renderTop(); else renderSide(); }

  function focusRow(el){
    const id = Number(el.dataset.pid || 0);
    if (!id) return;
    state.focusId = id;
    post({ cmd: "focus_panel", panelId: id });
    render();
  }

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && editingUrlId) {
      editingUrlId = 0; renderKeys.panels = ""; render(); return;
    }
    if (ev.key !== "Enter" && ev.key !== " ") return;
    const row = ev.target.closest(".item[data-pid]");
    if (!row || ev.target.closest("button,input")) return;
    ev.preventDefault();
    focusRow(row);
  });

  document.addEventListener("dblclick", (ev) => {
    const row = ev.target.closest(".item[data-pid]");
    if (!row || ev.target.closest("button,input")) return;
    post({ cmd: "toggle_expand", panelId: Number(row.dataset.pid || 0) });
  });

  document.addEventListener("submit", (ev) => {
    const form = ev.target.closest("form[data-url-form]");
    if (!form) return;
    ev.preventDefault();
    const pid = Number(form.dataset.urlForm || 0);
    const inp = form.querySelector("input[data-inline-url]");
    if (pid && inp && inp.value.trim()) {
      post({ cmd: "navigate_panel", panelId: pid, url: inp.value.trim() });
      editingUrlId = 0; renderKeys.panels = ""; render();
    }
  });

  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-act]");
    if (!btn) {
      if (ev.target.closest("input,form")) return;
      const row = ev.target.closest(".item[data-pid]");
      if (row) focusRow(row);
      return;
    }
    const id = Number(btn.dataset.id || 0);
    const act = btn.dataset.act;
    if (act === "more") {
      const key = (btn.dataset.kind || "p") + id;
      if (openExtras.has(key)) openExtras.delete(key); else openExtras.add(key);
      renderKeys.panels = ""; renderKeys.accounts = ""; render();
    } else if (act === "expand") {
      post({ cmd: "toggle_expand", panelId: id });
    } else if (act === "url_edit") {
      const p = state.panels.find(x => x.panelId === id);
      if (!p) return;
      openExtras.add("p" + id);
      editingUrlId = editingUrlId === id ? 0 : id;
      editingUrlDraft = p.url || "";
      renderKeys.panels = ""; render();
      const inp = $("panelList").querySelector(`input[data-inline-url="${id}"]`);
      if (inp) { inp.focus(); inp.select(); }
    } else if (act === "url_cancel") {
      editingUrlId = 0; renderKeys.panels = ""; render();
    } else if (act === "move_up") post({ cmd: "move_panel", panelId: id, direction: -1 });
    else if (act === "move_down") post({ cmd: "move_panel", panelId: id, direction: 1 });
    else if (act === "fill") post({ cmd: "fill_panel", panelId: id });
    else if (act === "open_betano") post({ cmd: "open_betano", panelId: id });
    else if (act === "cashout") post({ cmd: "cashout", panelId: id });
    else if (act === "reload") post({ cmd: "reload_panel", panelId: id });
    else if (act === "close") { openExtras.delete("p" + id); post({ cmd: "close_panel", panelId: id }); }
    else if (act === "reset") post({ cmd: "reset_slip", panelId: id });
    else if (act === "open") post({ cmd: "open_panel", accountId: id });
    else if (act === "editAcct") post({ cmd: "request_edit", accountId: id });
    else if (act === "delAcct") {
      if (delConfirmId !== id) {
        delConfirmId = id;
        clearTimeout(delConfirmTimer);
        delConfirmTimer = setTimeout(() => { delConfirmId = 0; renderKeys.accounts = ""; render(); }, 10000);
        renderKeys.accounts = ""; render();
      } else {
        clearTimeout(delConfirmTimer);
        delConfirmId = 0;
        btn.disabled = true;
        btn.textContent = "Deleting\u2026";
        post({ cmd: "delete_account", accountId: id });
      }
    }
  });
)HTML";

constexpr std::string_view kSportlyUiPart5 = R"HTML(
  let draggedPanelId = 0;
  document.addEventListener("dragstart", (ev) => {
    const item = ev.target.closest('.item[draggable="true"][data-pid]');
    if (!item) return;
    draggedPanelId = Number(item.dataset.pid || 0);
    if (ev.dataTransfer) ev.dataTransfer.setData("text/plain", String(draggedPanelId));
  });
  document.addEventListener("dragover", (ev) => {
    const item = ev.target.closest('.item[draggable="true"][data-pid]');
    if (!item || Number(item.dataset.pid) === draggedPanelId) return;
    ev.preventDefault();
    document.querySelectorAll(".item.dragOver").forEach(x => x.classList.remove("dragOver"));
    item.classList.add("dragOver");
  });
  document.addEventListener("drop", (ev) => {
    const item = ev.target.closest('.item[draggable="true"][data-pid]');
    document.querySelectorAll(".item.dragOver").forEach(x => x.classList.remove("dragOver"));
    if (!item || !draggedPanelId) return;
    ev.preventDefault();
    post({ cmd: "reorder_panel", panelId: draggedPanelId, beforePanelId: Number(item.dataset.pid) });
    draggedPanelId = 0;
  });
  document.addEventListener("dragend", () => {
    draggedPanelId = 0;
    document.querySelectorAll(".item.dragOver").forEach(x => x.classList.remove("dragOver"));
  });

  if (VIEW === "top") {
    $("toggleSide").onclick = () => post({ cmd: "toggle_sidebar" });
    $("navBack").onclick = () => post({ cmd: "nav_back", panelId: state.focusId || 0 });
    $("navFwd").onclick = () => post({ cmd: "nav_forward", panelId: state.focusId || 0 });
    $("navReload").onclick = () => { if (state.focusId) post({ cmd: "reload_panel", panelId: state.focusId }); };
    $("applyUrl").onclick = () => post({ cmd: "navigate_panel", panelId: state.focusId || 0, url: $("url").value.trim() });
    $("applyAllUrl").onclick = () => post({ cmd: "apply_url_all", url: $("url").value.trim() });
    $("url").addEventListener("keydown", e => { if (e.key === "Enter") $("applyUrl").click(); });
    $("zoomOut").onclick = () => post({ cmd: "set_zoom", panelId: state.focusId || 0, delta: -0.1, applyAll: zoomAllMode });
    $("zoomIn").onclick = () => post({ cmd: "set_zoom", panelId: state.focusId || 0, delta: 0.1, applyAll: zoomAllMode });
    $("zoomVal").onclick = () => post({ cmd: "set_zoom", panelId: state.focusId || 0, zoom: 1.0, applyAll: zoomAllMode });
    $("zoomAll").onclick = () => {
      zoomAllMode = !zoomAllMode;
      renderTop();
      showToast(zoomAllMode ? "Zoom All ON" : "Zoom All OFF");
    };
    $("reloadAll").onclick = () => post({ cmd: "reload_all" });
    $("syncScroll").onchange = e => post({ cmd: "set_setting", key: "syncScroll", value: e.target.checked });
    $("styleDirect").onclick = () => post({ cmd: "set_setting", key: "directBet", value: true });
    $("styleStaged").onclick = () => post({ cmd: "set_setting", key: "directBet", value: false });
    $("autoLogin").onchange = e => post({ cmd: "set_setting", key: "autoLogin", value: e.target.checked });
    $("clearSlipAll").onclick = () => post({cmd:"reset_slip_all"});
    $("rebet").onchange = e => post({ cmd: "set_setting", key: "rebetEnabled", value: e.target.checked });
    const bindNum = (id, key) => $(id).addEventListener("change", e => {
      post({ cmd: "set_setting", key, value: Number(e.target.value) || 0 });
      showToast("Applied to open panels");
    });
    bindNum("maxStake", "maxStake");
    bindNum("minStake", "minStake");
    bindNum("profitCap", "profitCap");
  } else {
    $("restoreBtn").onclick = () => post({ cmd: "restore_grid" });
    $("openAll").onclick = () => post({ cmd: "open_all" });
    $("closeAll").onclick = () => {
      if (!state.panels.length) return;
      if (!closeAllArmed) {
        closeAllArmed = true;
        clearTimeout(closeAllTimer);
        closeAllTimer = setTimeout(() => { closeAllArmed = false; renderSide(); }, 5000);
        renderSide();
        return;
      }
      clearTimeout(closeAllTimer);
      closeAllArmed = false;
      post({ cmd: "close_all" });
    };
    $("vpsQuick").onclick = () => post({ cmd: "vps_start", minutes: 5 });
    $("vpsFull").onclick = () => post({ cmd: "vps_start", minutes: 60 });
    $("vpsStop").onclick = () => post({ cmd: "vps_stop" });
    $("vpsExport").onclick = () => post({ cmd: "vps_export" });

    $("gridCols").onchange = e => post({ cmd: "set_setting", key: "gridCols", value: Number(e.target.value) || 0 });
    $("defaultZoom").onchange = e => post({ cmd: "set_setting", key: "defaultZoom", value: Number(e.target.value) || 1 });
    $("autoZoomExpand").onchange = e => post({ cmd: "set_setting", key: "autoZoomOnExpand", value: e.target.checked });
    $("resetSideWidth").onclick = () => post({ cmd: "set_side_width", width: 296, commit: true });
    $("resetMs").onchange = e => post({ cmd: "set_setting", key: "resetIntervalMs", value: Number(e.target.value) || 400 });
    $("engineExt").onchange = e => post({ cmd: "set_setting", key: "loadEngineExtension", value: e.target.checked });

    $("acctPassToggle").onclick = () => {
      const inp = $("acctPass");
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      $("acctPassToggle").textContent = show ? "Hide" : "Show";
    };
    $("acctSave").onclick = () => {
      const site = $("acctSite").value;
      const label = $("acctLabel").value.trim() || (site === "betano" ? "Betano" : "");
      const phone = site === "betano" ? "" : $("acctPhone").value.trim();
      const password = site === "betano" ? "" : $("acctPass").value;
      const url = $("acctUrl").value.trim();
      if (site !== "betano" && (!phone || (!password && !Number($("accountForm").dataset.editId || 0)))) {
        showToast("Phone and password are required.", "err");
        return;
      }
      post({ cmd: "save_account", id: Number($("accountForm").dataset.editId || 0), label, phone, password, site, url });
    };
    $("acctCancel").onclick = clearForm;
    $("acctSite").addEventListener("change", () => {
      $("acctUrl").value = {
        sportybet: "https://www.sportybet.com/m",
        football: "https://www.football.com/ng/m",
        betano: "https://www.betano.ng/"
      }[$("acctSite").value];
      updateAccountFields();
    });
  }

  function updateAccountFields(){
    const betano = $("acctSite").value === "betano";
    $("acctPhone").style.display = betano ? "none" : "";
    $("acctPassRow").style.display = betano ? "none" : "flex";
    $("acctUrl").style.display = betano ? "" : "none";
    $("acctLabel").placeholder = betano ? "Betano" : "Label";
  }
  function clearForm(){
    $("acctLabel").value = ""; $("acctPhone").value = ""; $("acctPass").value = "";
    $("acctPass").type = "password"; $("acctPassToggle").textContent = "Show";
    $("acctSite").value = "sportybet"; $("acctUrl").value = "https://www.sportybet.com/m";
    $("accountForm").dataset.editId = "0";
    $("acctFormTitle").textContent = "New account";
    $("acctEditTag").classList.add("hidden");
    $("acctCancel").textContent = "Clear";
    updateAccountFields();
  }

  function wireGrab(el, cmd, sign, measure, resetTo){
    if (!el) return;
    let dragging = false, startX = 0, startW = 0, lastAt = 0;
    const widthAt = (x) => Math.round(startW + sign * (x - startX));
    el.addEventListener("pointerdown", (ev) => {
      dragging = true; startX = ev.clientX; startW = measure();
      el.classList.add("active");
      try { el.setPointerCapture(ev.pointerId); } catch (e) {}
      ev.preventDefault();
    });
    el.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      const now = performance.now();
      if (now - lastAt < 24) return;
      lastAt = now;
      post({ cmd, width: widthAt(ev.clientX) });
    });
    const finish = (ev) => {
      if (!dragging) return;
      dragging = false; el.classList.remove("active");
      try { el.releasePointerCapture(ev.pointerId); } catch (e) {}
      post({ cmd, width: widthAt(ev.clientX), commit: true });
    };
    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);
    el.addEventListener("dblclick", () => post({ cmd, width: resetTo, commit: true }));
  }
  wireGrab($("grabSide"), "set_side_width", 1, () => $("side").getBoundingClientRect().width, 296);

  window.chrome.webview.addEventListener("message", (ev) => {
    const m = ev.data;
    if (!m) return;
    if (m.type === "state") {
      state.accounts = m.accounts || [];
      state.panels = m.panels || [];
      state.settings = m.settings || {};
      state.log = m.log || [];
      state.vps = m.vps || {};
      state.expandedPanelId = Number(m.expandedPanelId || 0);
      state.sideCollapsed = !!m.sideCollapsed;
      if (VIEW === "side") {
        const runs = state.vps.run || [], checks = state.vps.checks || [];
        const run = runs[0], stats = (state.vps.stats || [])[0] || {};
        const passed = run && run.status === "finished" && Number(stats.disconnected_checks) >= 12 && Number(stats.disconnected_span_ms) >= 120000 && Number(stats.failures) === 0 && Number(stats.max_gap_ms) <= 20000;
        const verdict = !run ? "No test run yet" : passed ? "Passed while disconnected" :
          run.status === "running" ? "Running" : Number(stats.disconnected_checks) === 0 ?
          "No disconnect detected" : Number(stats.failures) > 0 || Number(stats.max_gap_ms) > 20000 ? "Issues detected" : "Incomplete";
        $("vpsStatus").textContent = run ? `${verdict} | ${stats.total || 0} checks | ${stats.failures || 0} failed` : "Disconnect Remote Desktop to record automatically.";
        const vpsActive = !!state.vps.running;
        $("vpsQuick").disabled = vpsActive;
        $("vpsFull").disabled = vpsActive;
        $("vpsStop").disabled = !vpsActive;
        $("vpsResults").innerHTML = checks.map(c =>
          `<div>${esc(c.utc)} UTC | ${c.disconnected ? "Disconnected" : "Connected"} | ${c.ok ? "PASS" : "FAIL"} | ${esc(c.detail)}</div>`
        ).join("") || "No checks yet.";
      }
      state.focusId = m.focusId || 0;
      if (!state.focusId && state.panels.length) state.focusId = state.panels[0].panelId;
      render();
    } else if (m.type === "account_saved") {
      if (m.ok && VIEW === "side") clearForm();
    } else if (m.type === "edit_account") {
      if (VIEW === "side") {
        $("acctLabel").value = m.label || "";
        $("acctPhone").value = m.phone || "";
        $("acctPass").value = m.password || "";
        $("acctSite").value = m.site || "sportybet";
        $("acctUrl").value = m.url || "https://www.sportybet.com/m";
        $("accountForm").dataset.editId = String(m.id || 0);
        $("acctFormTitle").textContent = "Edit: " + (m.label || ("Account " + m.id));
        $("acctEditTag").classList.remove("hidden");
        $("acctCancel").textContent = "Cancel";
        updateAccountFields();
        applyTab("accounts");
        $("acctLabel").focus();
      }
    } else if (m.type === "focus_url") {
      if (VIEW === "top") { $("url").focus(); $("url").select(); }
    } else if (m.type === "toast") {
      showToast(m.message || "Done", m.tone || "ok");
    }
  });

  post({ cmd: "ui_ready", view: VIEW });
  render();
})();
</script>
</body>
</html>)HTML";

inline const std::string& GetSportlyUiHtml() {
    static const std::string s =
        std::string(kSportlyUiPart1) + std::string(kSportlyUiPart2) +
        std::string(kSportlyUiPart3) + std::string(kSportlyUiPart4) +
        std::string(kSportlyUiPart5);
    return s;
}

} // namespace Feather
