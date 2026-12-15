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
    --bg:#0a0e13; --panel:#101720; --panel2:#151f2b; --line:#233040;
    --text:#eef4fb; --muted:#90a2b8; --green:#22c55e; --green-d:#15803d;
    --amber:#f59e0b; --red:#ef4444; --blue:#38bdf8; --radius:9px;
  }
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{height:100%}
  body{
    background:var(--bg);color:var(--text);
    font:13px/1.45 "Segoe UI",system-ui,-apple-system,sans-serif;
    overflow:hidden;user-select:none;
  }
  button,input,select{font:inherit;color:inherit}
  button{cursor:pointer;border:1px solid var(--line);background:var(--panel2);
    border-radius:7px;padding:6px 10px;transition:background .12s,border-color .12s}
  button:hover{background:#1d2b3b;border-color:#3a4f66}
  button:focus-visible,input:focus-visible,select:focus-visible{
    outline:2px solid var(--blue);outline-offset:2px}
  button:disabled{opacity:.45;cursor:not-allowed}
  input,select{background:#080c11;border:1px solid var(--line);border-radius:7px;
    padding:6px 9px;min-width:0}
  input::placeholder{color:#5c6b7c}
  .green{background:var(--green);border-color:var(--green-d);color:#04220f;font-weight:700}
  .green:hover{background:#34d97a}
  .ghost{background:transparent}
  .danger{color:#ffb4b4;border-color:#4a2323;background:#2a1414}
  .danger:hover{background:#3a1b1b}
  .warn{color:#fbbf24;border-color:#5c4614;background:#3a2d10}
  .warn:hover{background:#4a3a14}
  .chip{display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:999px;
    border:1px solid var(--line);background:#0c141d;font-size:11px;color:var(--muted)}
  .dot{width:7px;height:7px;border-radius:50%;background:var(--muted);display:inline-block}
  .dot.ok{background:var(--green);box-shadow:0 0 8px #22c55e99}
  .dot.load{background:var(--amber)}
  .dot.err{background:var(--red)}
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;
    clip:rect(0,0,0,0);white-space:nowrap;border:0}

  /* ---------- TOP TOOLBAR ---------- */
  #top{height:100%;padding:7px 10px;display:none;flex-direction:column;gap:6px;
    overflow:hidden;border-bottom:1px solid var(--line);
    background:linear-gradient(180deg,#101a24,#0b1118)}
  body[data-view="top"] #top{display:flex}
  body[data-view="top"] #side{display:none}
  body[data-view="side"] #top{display:none}
  body[data-view="side"] #side{display:flex}

  .row{display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:nowrap;overflow:hidden}
  .brand{display:flex;align-items:center;gap:8px;font-weight:800;letter-spacing:.2px;
    white-space:nowrap;padding-right:4px}
  .brand .b{width:24px;height:24px;border-radius:7px;background:linear-gradient(135deg,#22c55e,#0ea5e9);
    color:#03120a;display:grid;place-items:center;font-size:14px;font-weight:900}
  .grow{flex:1;min-width:0}
  #url{flex:1;min-width:160px}
  .divider{width:1px;height:30px;background:var(--line);margin:0 2px;flex:none}
  .field{display:flex;align-items:center;gap:5px;background:#0b1219;border:1px solid var(--line);
    border-radius:8px;padding:3px 6px;height:32px;flex:0 1 auto;min-width:0}
  .field label{font-size:10px;text-transform:uppercase;letter-spacing:.4px;color:var(--muted);
    white-space:nowrap}
  .field input{width:52px;border:0;background:transparent;padding:2px 2px}
  .field input.wide{width:64px}
  .seg{display:flex;border:1px solid var(--line);border-radius:8px;overflow:hidden;height:32px}
  .seg button{border:0;border-radius:0;height:100%;padding:0 10px;background:transparent}
  .seg button[aria-pressed="true"]{background:var(--green);color:#04220f;font-weight:700}
  .switch{display:flex;align-items:center;gap:6px;height:32px;padding:0 9px;border:1px solid var(--line);
    border-radius:8px;background:#0b1219;white-space:nowrap}
  .switch input{width:15px;height:15px;accent-color:var(--green)}
  .balance{margin-left:auto;display:flex;align-items:center;gap:7px;white-space:nowrap}
  .balance b{color:var(--green);font-size:14px}
  .tiny{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px}

  /* ---------- SIDEBAR ---------- */
  #side{height:100%;flex-direction:column;border-right:1px solid var(--line);
    background:linear-gradient(180deg,#0e1620,#0a0f15)}
  .sideHead{padding:10px 12px;border-bottom:1px solid var(--line);display:flex;gap:8px;align-items:center}
  .sideHead .brand{font-size:14px}
  .sideHead .x{margin-left:auto}
  .tabs{display:flex;gap:4px;padding:8px 10px;border-bottom:1px solid var(--line)}
  .tabs button{flex:1;background:transparent;border-color:transparent;color:var(--muted);padding:6px}
  .tabs button[aria-selected="true"]{background:#162230;color:var(--text);border-color:var(--line)}
  .scroll{flex:1;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:10px}
  .scroll::-webkit-scrollbar{width:9px}
  .scroll::-webkit-scrollbar-thumb{background:#243447;border-radius:8px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);
    overflow:hidden;flex:none}
  .card>h3{font-size:11px;text-transform:uppercase;letter-spacing:.7px;color:var(--muted);
    padding:9px 11px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:7px}
  .card>h3 .count{margin-left:auto;background:#1a2634;border-radius:999px;padding:1px 7px;
    font-size:10px;color:var(--text)}
  .card>h3 .hbtn{margin-left:6px;padding:2px 8px;font-size:10px;font-weight:700;letter-spacing:.04em;
    text-transform:none;border-radius:6px;background:transparent;color:#9fb0c4}
  .card>h3 .hbtn:hover{background:#2a1414;border-color:#4a2323;color:#ffb4b4}
  .card .body{padding:9px 10px;display:flex;flex-direction:column;gap:7px}
  .empty{padding:16px 12px;color:var(--muted);text-align:center;font-size:12px;line-height:1.6}
  .item{border:1px solid var(--line);background:#0c141d;border-radius:8px;padding:8px 9px;
    display:flex;flex-direction:column;gap:6px}
  .item[draggable="true"]{cursor:grab}
  .item[draggable="true"]:active{cursor:grabbing}
  .item.dragOver{border-color:#38bdf8;box-shadow:inset 0 2px 0 #38bdf8}
  .item.active{border-color:#2f7d4f;background:#0d1a14;box-shadow:inset 3px 0 0 var(--green)}
  .itemTop{display:flex;align-items:center;gap:7px;min-width:0}
  .itemTop .name{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .itemTop .meta{color:var(--muted);font-size:11px;white-space:nowrap;overflow:hidden;
    text-overflow:ellipsis}
  .itemTop .spacer{flex:1}
  .itemActions{display:flex;gap:5px;flex-wrap:wrap}
  .itemActions button{padding:4px 8px;font-size:11px;border-radius:6px}
  .itemActions button.green{flex:1}
  .itemActions button.more{flex:none;min-width:28px;font-weight:700;letter-spacing:.5px}
  .hidden{display:none !important}
  /* Resize handle: a hairline you can grab, brightening while hovered/dragged. */
  .grab{position:fixed;top:0;bottom:0;width:9px;z-index:9998;cursor:col-resize;
    background:transparent;touch-action:none}
  .grab::after{content:"";position:absolute;top:0;bottom:0;left:4px;width:1px;
    background:rgba(255,255,255,.10);transition:background .12s ease}
  .grab:hover::after,.grab.active::after{background:var(--green);
    box-shadow:0 0 8px rgba(16,185,129,.65)}
  .grab.right{right:0}
  .item[role="button"]{cursor:grab}
  .item[role="button"]:focus-visible{outline:2px solid var(--blue);outline-offset:1px}
  .fold{border-top:1px solid var(--line)}
  .fold>summary{cursor:pointer;list-style:none;padding:9px 11px;font-size:11px;font-weight:700;
    text-transform:uppercase;letter-spacing:.7px;color:var(--muted);display:flex;align-items:center;gap:6px}
  .fold>summary::-webkit-details-marker{display:none}
  .fold>summary::after{content:"\25B8";margin-left:auto;color:var(--muted)}
  .fold[open]>summary::after{content:"\25BE"}
  .vpsActions{display:flex;flex-wrap:wrap;gap:5px}
  .vpsActions button{padding:4px 7px;font-size:11px}
  #vpsStatus{font-size:11px;color:var(--muted)}
  #vpsTimeline .log{max-height:120px}
  .acctForm{display:grid;grid-template-columns:1fr 1fr;gap:6px}
  .acctForm .full{grid-column:1/-1}
  .acctForm input,.acctForm select{width:100%}
  .acctForm .actions{grid-column:1/-1;display:flex;gap:6px;justify-content:flex-end}
  .log{font:11px/1.5 Consolas,monospace;color:#9fb2c7;max-height:150px;overflow:auto;
    display:flex;flex-direction:column;gap:2px;user-select:text}
  .log div{white-space:pre-wrap;word-break:break-word}
  .pill{font-size:10px;padding:1px 6px;border-radius:999px;background:#1a2634;color:var(--muted)}
  .pill.sporty{background:#0f2e1e;color:#6ee7a8}
  .pill.football{background:#0e2436;color:#7dd3fc}

  /* ================= MODERN THEME LAYER ================= */
  :root{
    --bg:#080c11; --panel:#0f151d; --panel2:#151d27; --line:rgba(255,255,255,.075);
    --text:#e8eef6; --muted:#8595a8; --green:#10b981; --green-d:#047857;
    --amber:#f59e0b; --red:#f43f5e; --blue:#38bdf8; --radius:12px;
    --bar:#0d131a; --field:#0a0f15; --ring:rgba(16,185,129,.28);
  }
  body{font:13px/1.45 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;
    -webkit-font-smoothing:antialiased;letter-spacing:.005em}
  #top{background:linear-gradient(180deg,#101822 0%,#0a1017 100%);
    border-bottom:1px solid rgba(255,255,255,.06);box-shadow:0 1px 0 rgba(0,0,0,.5)}
  .row{gap:6px}
  .brand{letter-spacing:-.01em;font-size:13.5px}
  .brand .b{width:26px;height:26px;border-radius:9px;
    background:linear-gradient(135deg,#10b981,#0ea5e9);box-shadow:0 2px 10px rgba(16,185,129,.35)}
  .pill{background:rgba(255,255,255,.05);border:1px solid var(--line);color:var(--muted);
    font-size:10px;font-weight:600;padding:2px 7px;letter-spacing:.05em;text-transform:uppercase}
  .divider{background:linear-gradient(180deg,transparent,rgba(255,255,255,.14),transparent);height:24px}

  button{border:1px solid rgba(255,255,255,.08);background:linear-gradient(180deg,#18222d,#121a23);
    border-radius:9px;padding:0 11px;height:32px;font-weight:600;color:#dbe6f2;
    box-shadow:0 1px 2px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.05);
    transition:background .14s,border-color .14s,box-shadow .14s,transform .06s}
  button:hover{background:linear-gradient(180deg,#1e2937,#16202b);border-color:rgba(255,255,255,.16);
    box-shadow:0 2px 8px rgba(0,0,0,.4),inset 0 1px 0 rgba(255,255,255,.06)}
  button:active{transform:translateY(1px);box-shadow:none}
  button:disabled{opacity:.4;box-shadow:none}
  .green{background:linear-gradient(180deg,#16c98a,#0ea371);border-color:rgba(16,185,129,.55);
    color:#04211a;font-weight:700;box-shadow:0 2px 12px rgba(16,185,129,.28),inset 0 1px 0 rgba(255,255,255,.22)}
  .green:hover{background:linear-gradient(180deg,#1dd89a,#12b07c);box-shadow:0 3px 16px rgba(16,185,129,.4)}
  .danger{background:linear-gradient(180deg,#2a1520,#20111a);border-color:rgba(244,63,94,.4);color:#ffb9c6}
  .danger:hover{background:linear-gradient(180deg,#361a27,#28141f);border-color:rgba(244,63,94,.65)}
  .warn{background:linear-gradient(180deg,#261e0f,#1c160b);border-color:rgba(245,158,11,.38);color:#ffd489}
  .warn:hover{background:linear-gradient(180deg,#312611,#241c0d);border-color:rgba(245,158,11,.6)}

  #url{height:32px;border-radius:9px;background:var(--field);border:1px solid var(--line);
    padding:0 12px;font-size:12.5px;color:#cfe0f0;box-shadow:inset 0 1px 3px rgba(0,0,0,.45)}
  #url:focus{outline:none;border-color:rgba(16,185,129,.6);box-shadow:0 0 0 3px var(--ring)}
  input,select{background:var(--field);border:1px solid var(--line);border-radius:9px}
  input:focus,select:focus{outline:none;border-color:rgba(16,185,129,.6);box-shadow:0 0 0 3px var(--ring)}

  .field{height:32px;border-radius:9px;background:var(--field);border:1px solid var(--line);
    padding:0 8px;box-shadow:inset 0 1px 3px rgba(0,0,0,.4);transition:border-color .14s,box-shadow .14s}
  .field:hover{border-color:rgba(255,255,255,.16)}
  .field:focus-within{border-color:rgba(16,185,129,.6);box-shadow:0 0 0 3px var(--ring)}
  .field label{font-size:9.5px;font-weight:700;letter-spacing:.09em;color:#7f8fa3}
  .field input{border:0;background:transparent;box-shadow:none;font-weight:650;color:#e8f2ff}
  .field input:focus{box-shadow:none}
  .field input:disabled{color:#4d5c6d}

  .switch{height:32px;border-radius:9px;background:var(--field);border:1px solid var(--line);
    padding:0 10px;font-size:12px;color:#c3d2e2;transition:border-color .14s,background .14s}
  .switch:hover{border-color:rgba(255,255,255,.16);background:#0c1219}
  .switch input{width:14px;height:14px;border-radius:4px;accent-color:#10b981}
  .switch:has(input:checked){border-color:rgba(16,185,129,.5);background:rgba(16,185,129,.09);color:#c9f7e4}

  .seg{height:32px;border-radius:9px;border:1px solid var(--line);background:var(--field);padding:2px;gap:2px}
  .seg button{height:26px;border:0;border-radius:7px;background:transparent;box-shadow:none;
    font-size:12px;color:#9fb0c4;padding:0 12px}
  .seg button:hover{background:rgba(255,255,255,.06);box-shadow:none}
  .seg button[aria-pressed="true"]{background:linear-gradient(180deg,#16c98a,#0ea371);color:#04211a;
    box-shadow:0 1px 8px rgba(16,185,129,.3)}

  .balance{gap:9px}
  .balance .tiny{font-size:9.5px;font-weight:700;letter-spacing:.09em}
  .balance b{font-variant-numeric:tabular-nums;font-size:14.5px;
    background:linear-gradient(90deg,#34d399,#22d3ee);-webkit-background-clip:text;background-clip:text;
    color:transparent;font-weight:800}
  .chip{border-radius:999px;background:rgba(255,255,255,.05);border:1px solid var(--line);
    font-size:10.5px;font-weight:600;color:#9fb0c4;padding:3px 9px}

  #side{background:linear-gradient(180deg,#0d141c,#090e13);border-right:1px solid rgba(255,255,255,.06)}
  .sideHead{padding:12px 14px}
  .tabs{gap:4px;padding:8px 12px}
  .tabs button{border-radius:8px;height:30px;font-weight:600;color:#8c9cb0}
  .tabs button[aria-selected="true"]{background:rgba(255,255,255,.07);color:#eaf3ff;border-color:rgba(255,255,255,.12)}
  .card{border-radius:12px;border:1px solid var(--line);background:linear-gradient(180deg,#111923,#0d141c)}
  .card>h3{font-size:10px;font-weight:700;letter-spacing:.11em;color:#7f8fa3}
  .item{border-radius:10px}
</style>
</head>
<body data-view="side">
<a class="sr-only" href="#mainContent">Skip to workspace</a>
<script>window.__SPORTLY_VIEW__="__VIEW__";</script>

<!-- ================= TOP TOOLBAR ================= -->
<div id="top" role="toolbar" aria-label="Feather controls">
  <div class="row">
    <div class="brand"><span class="b" aria-hidden="true">F</span> Feather <span class="pill">Multiview</span></div>
    <div class="divider" aria-hidden="true"></div>
    <button id="toggleAgentTop" title="Show or hide the agent panel" aria-label="Toggle agent panel" aria-pressed="false">Agent &#9656;</button>
    <div class="divider" aria-hidden="true"></div>
    <label class="sr-only" for="url">Address bar</label>
    <input id="url" type="url" spellcheck="false" placeholder="https://www.sportybet.com/ng/m/" autocomplete="off">
    <button id="applyUrl" class="green" title="Navigate focused tab to this URL (Enter)">Go</button>
    <button id="applyAllUrl" title="Open this URL in all tabs">Apply all</button>
    <button id="reloadAll" title="Reload every panel" aria-label="Reload all (toolbar)">Reload all</button>
    <label class="switch" title="Mirror scrolling across panels">
      <input type="checkbox" id="syncScroll"> Sync scroll
    </label>
    <div class="seg" role="group" aria-label="Bet style">
      <button id="styleDirect" aria-pressed="true" title="One-click direct bet">Direct bet</button>
      <button id="styleStaged" aria-pressed="false" title="Place, then confirm">Staged</button>
    </div>
    <button id="fillAll" title="Fill the betslip on every panel" aria-label="Fill all (toolbar)">Fill all</button>)HTML";
constexpr std::string_view kSportlyUiPart2 = R"HTML(
    <button id="placeAll" class="danger" title="Place the bet on every panel" aria-label="Place all (toolbar)">Place all</button>
    <button id="cashoutAll" class="warn" title="Cash out every open bet on every panel" aria-label="Cash out all (toolbar)">Cash out all</button>
    <div class="balance" aria-live="polite">
      <span class="tiny">Balance</span><b id="totalBalance">NGN 0.00</b>
      <span class="chip"><span id="panelCount">0</span> panels</span>
    </div>
  </div>
  <div class="row">
    <div class="field" title="Stake cap pushed to every panel's extension (NGN). Blank keeps each extension's own cap">
      <label for="maxStake">Max stake</label>
      <input id="maxStake" class="wide" type="number" min="0" step="100" placeholder="auto" inputmode="decimal"></div>
    <div class="field" title="Stake floor pushed to every panel's extension (NGN). Blank keeps each extension's own floor">
      <label for="minStake">Min stake</label>
      <input id="minStake" type="number" min="0" step="10" placeholder="auto" inputmode="decimal"></div>
    <div class="field" title="Fixed net-profit target (NGN) pushed to every panel's HUD. Blank keeps each extension's own cap">
      <label for="profitCap">Profit cap</label>
      <input id="profitCap" class="wide" type="number" min="0" step="1" placeholder="7000" inputmode="decimal"></div>
    <label class="switch" title="Clear the betslip on every panel at this interval (it does not rebet)"><input type="checkbox" id="autoClear"> Auto clear</label>
    <label class="switch" title="Re-place the same bet after each win (extension auto-rebet)"><input type="checkbox" id="rebet"> Auto rebet</label>
    <label class="switch" title="Fill saved logins automatically"><input type="checkbox" id="autoLogin" checked> Auto login</label>
    <div class="divider" aria-hidden="true"></div>
    <button id="addAccount" title="Open the accounts form" aria-label="Add account">+ Account</button>
    <button id="openAll" class="green" title="Open a panel for every saved account" aria-label="Open all accounts">Open all accounts</button>
  </div>
</div>

<!-- ================= SIDEBAR ================= -->
<aside id="side" aria-label="Feather control deck">
  <div class="sideHead">
    <div class="brand"><span class="b" aria-hidden="true">F</span> Feather</div>
    <span class="pill">Multiview</span>
  </div>
  <div class="tabs" role="tablist" aria-label="Sections">
    <button role="tab" data-tab="panels" aria-selected="true" title="Open panels">Panels</button>
    <button role="tab" data-tab="accounts" aria-selected="false" title="Open saved accounts">Accounts</button>
  </div>
  <div class="scroll" id="mainContent" role="tabpanel">
    <section class="card" id="panelCard">
      <h3>Panels <span class="count" id="panelsBadge">0</span>
        <button id="closeAll" class="hbtn" title="Close every open panel" aria-label="Close every open panel">Close all</button></h3>
      <div class="body" id="panelList"><div class="empty">No panels yet.<br>Open an account to create a panel.</div></div>
    </section>

    <section class="card" id="accountsCard">
      <h3>Accounts <span class="count" id="accountsBadge">0</span></h3>
      <div class="body" id="accountList"><div class="empty">No saved accounts.</div></div>
      <details class="fold newAcct">
        <summary>New account</summary>
        <div class="body">
        <div class="acctForm" id="accountForm">
          <input id="acctLabel" class="full" placeholder="Label (e.g. Main account)" aria-label="Account label">
          <input id="acctPhone" placeholder="Phone number" inputmode="tel" autocomplete="off" aria-label="Phone number">
          <input id="acctPass" type="password" placeholder="Password" autocomplete="new-password" aria-label="Password">
          <select id="acctSite" class="full" aria-label="Betting site">
            <option value="sportybet">SportyBet</option>
            <option value="football">Football.com</option>
            <option value="betano">Betano</option>
          </select>
          <input id="acctUrl" type="text" class="full" list="betanoLocations" spellcheck="false" placeholder="Betano location URL" aria-label="Start URL" value="https://www.sportybet.com/m">
          <datalist id="betanoLocations">
            <option value="https://www.betano.ng/"></option>
            <option value="https://www.betano.com.gh/"></option>
            <option value="https://www.betano.co.uk/"></option>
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
            <button id="acctCancel" class="ghost" title="Clear the account form">Clear</button>
            <button id="acctSave" class="green" title="Save this account">Save account</button>
          </div>
        </div>
        </div>
      </details>
    </section>

    <details class="card fold" id="proxyCard">
      <summary>Proxy</summary>
      <div class="body">
        <div id="proxyStatus" class="status">No proxy configured. Pages connect directly.</div>
        <div class="acctForm">
          <input id="proxyUrl" class="full" type="text" spellcheck="false" placeholder="socks5://host:port or http://host:port" aria-label="Proxy URL">
          <div class="actions">
            <button id="proxySave" class="green" title="Save proxy (applies after restarting Feather)">Save proxy</button>
          </div>
        </div>
        <div class="hint">Applies to all panels after restarting Feather. No username/password in the URL.</div>
      </div>
    </details>
    <details class="card fold">
      <summary>Activity log</summary>
      <div class="body"><div class="log" id="log" aria-live="polite"></div></div>
    </details>
    <details class="card fold" id="vpsCard">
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
  <div class="grab right" id="grabSide" role="separator" aria-orientation="vertical"
       title="Drag to resize the sidebar · double-click to reset" aria-label="Resize sidebar"></div>
</aside>

<script>
(function(){
  "use strict";
  const VIEW = window.__SPORTLY_VIEW__ || "side";
  const $ = (id) => document.getElementById(id);
  const post = (obj) => {
    try { window.chrome.webview.postMessage(obj); } catch(e) {}
  };
  const esc = (s) => String(s == null ? "" : s)
      .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
      .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  const ngn = (n) => {
    const v = Number(n || 0);
    return "NGN " + v.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
  };
  const siteName = (site) => site === "football" ? "Football.com" :
    (site === "betano" ? "Betano" : "SportyBet");
  const state = { accounts:[], panels:[], settings:{}, log:[], focusId:0, agentVisible:false, vps:{} };
  const renderKeys = { panels:"", accounts:"", log:"" };
  let addressPanelId = 0;

  function setView(){
    document.body.dataset.view = VIEW;
    const top = VIEW === "top";
    $("top").style.display = top ? "flex" : "none";
    $("side").style.display = top ? "none" : "flex";
  }
  setView();

  // ---------- tabs ----------
  // Exactly one section is visible at a time; the default tab is applied here so
  // the first paint never shows Panels and Accounts stacked together.
  function applyTab(tab){
    document.querySelectorAll(".tabs button").forEach(x=>x.setAttribute("aria-selected", String(x.dataset.tab === tab)));
    const accounts = tab === "accounts";
    $("panelCard").style.display = accounts ? "none" : "";
    $("accountsCard").style.display = accounts ? "" : "none";
  }
  document.querySelectorAll(".tabs button").forEach((b)=>{
    b.addEventListener("click", () => applyTab(b.dataset.tab));
  });
  if (VIEW === "side") applyTab("panels");
  function showAccountsTab(){
    applyTab("accounts");
    const fold = document.querySelector("details.newAcct");
    if (fold) fold.open = true;
  }

  // ---------- rendering ----------
  function panelHtml(p){
    const active = state.focusId === p.panelId;
    const dot = p.ready ? "ok" : (p.status === "error" ? "err" : "load");
    const label = (p.label || ("Account " + p.accountId)) +
      (state.panels.filter(x => x.accountId === p.accountId).length > 1 ? " · Tab " + p.tabNumber : "");
    const odds = Array.isArray(p.odds) && p.odds.length
      ? p.odds.map(o => Number(o) ? Number(o).toFixed(2) : "\u2013").join(" \u00b7 ")
      : "";
    const timing = p.hasBetTiming
      ? `<div class="itemTop"><span class="meta">Last bet ${p.betMs} ms${p.rttMs ? " \u00b7 " + p.rttMs + " ms RTT" : ""}</span></div>`
      : "";
    return `<div class="item ${active?"active":""}" data-pid="${p.panelId}" draggable="true" role="button" tabindex="0" aria-label="Focus ${esc(label)}">
      <div class="itemTop">
        <span class="dot ${dot}"></span>
        <span class="name" title="${esc(label)}">${esc(label)}</span>
        <span class="pill ${p.site === "football" ? "football" : "sporty"}">${siteName(p.site)}</span>
        <span class="spacer"></span>
        <span class="meta">${esc(p.balance ? ngn(p.balance) : "")}</span>
      </div>
      <div class="itemTop"><span class="meta" title="${esc(p.title || p.url)}">${esc(p.title || p.url || p.status)}${odds ? " \u00b7 " + esc(odds) : ""}</span></div>
      <div class="itemActions">
        <button data-act="fillslip" data-id="${p.panelId}" class="green" title="Fill this panel's betslip with the next pick" aria-label="Fill betslip for ${esc(label)}">Fill</button>
        <button data-act="bet" data-id="${p.panelId}" title="Place the bet on this panel" aria-label="Place bet on ${esc(label)}">Place</button>
        <button data-act="more" data-id="${p.panelId}" class="more" aria-expanded="false" title="More actions" aria-label="More actions for ${esc(label)}">&#8943;</button>
      </div>
      <div class="itemActions extra hidden" data-extra="p${p.panelId}">
        <button data-act="fill" data-id="${p.panelId}" title="Fill this panel's login (phone + password)">Fill login</button>
        <button data-act="reload" data-id="${p.panelId}" title="Reload this panel">Reload</button>
        <button data-act="nav_prompt" data-id="${p.panelId}" title="Change this panel's URL">URL</button>
        <button data-act="cashout" data-id="${p.panelId}" title="Cash out this panel's open bet">Cash out</button>
        <button data-act="reset" data-id="${p.panelId}" title="Reset this panel's betslip">Reset slip</button>
        <button data-act="move_up" data-id="${p.panelId}" title="Move this panel earlier" aria-label="Move up">&#8593;</button>
        <button data-act="move_down" data-id="${p.panelId}" title="Move this panel later" aria-label="Move down">&#8595;</button>
        <button data-act="close" data-id="${p.panelId}" class="danger" title="Close this panel">Close</button>
      </div>
      ${timing}
    </div>`;
  }

  function accountHtml(a){
    const open = state.panels.some(p => p.accountId === a.id);
    return `<div class="item">
      <div class="itemTop">
        <span class="name" title="${esc(a.label || ("Account " + a.id))}">${esc(a.label || ("Account " + a.id))}</span>
        <span class="pill ${a.site === "football" ? "football" : "sporty"}">${siteName(a.site)}</span>
        <span class="spacer"></span>
        <span class="meta">${esc(a.phone)}</span>
      </div>
      <div class="itemActions">
        <button data-act="open" data-id="${a.id}" class="green" title="Open a tab for this account" aria-label="Open another tab for ${esc(a.label || ("Account " + a.id))}">${open ? "New tab" : "Open tab"}</button>
        <button data-act="more" data-kind="a" data-id="${a.id}" class="more" aria-expanded="false" title="More actions" aria-label="More actions for ${esc(a.label || ("Account " + a.id))}">&#8943;</button>
      </div>
      <div class="itemActions extra hidden" data-extra="a${a.id}">
        <button data-act="fillAcct" data-id="${a.id}" title="Fill this account's login on its panels" aria-label="Fill login for ${esc(a.label || ("Account " + a.id))}">Fill login</button>
        <button data-act="editAcct" data-id="${a.id}" title="Edit this account" aria-label="Edit ${esc(a.label || ("Account " + a.id))}">Edit</button>
        <button data-act="delAcct" data-id="${a.id}" class="danger" title="Delete this account (asks to confirm)" aria-label="Delete ${esc(a.label || ("Account " + a.id))}">Delete</button>
      </div>
    </div>`;
  }

  function render(){
    const panels = state.panels || [];
    const accounts = state.accounts || [];
    const s = state.settings || {};

    if (VIEW === "top") {
      const focusedPanel = panels.find(p => p.panelId === state.focusId) || panels[0];
      // Keep the address bar tied to the selected browser panel. Do not replace
      // text while the user is actively editing it, except when tab selection
      // changes (WebView can retain document.activeElement after losing focus).
      if (focusedPanel && (focusedPanel.panelId !== addressPanelId || document.activeElement !== $("url"))) {
        $("url").value = focusedPanel.url || "";
        addressPanelId = focusedPanel.panelId;
      }
      $("panelCount").textContent = panels.length;
      const total = panels.reduce((n,p)=>n + Number(p.balance||0), 0);
      $("totalBalance").textContent = ngn(total);
      $("syncScroll").checked = !!s.syncScroll;
      $("autoLogin").checked = !!s.autoLogin;
      $("styleDirect").setAttribute("aria-pressed", String(!!s.directBet));
      $("styleStaged").setAttribute("aria-pressed", String(!s.directBet));)HTML";
constexpr std::string_view kSportlyUiPart3 = R"HTML(
      if (document.activeElement !== $("maxStake")) $("maxStake").value = s.maxStake || "";
      if (document.activeElement !== $("minStake")) $("minStake").value = s.minStake || "";
      if (document.activeElement !== $("profitCap")) $("profitCap").value = s.profitCap || "";
      $("autoClear").checked = !!s.autoRebet;
      $("rebet").checked = !!s.rebetEnabled;
      $("toggleAgentTop").setAttribute("aria-pressed", String(!!state.agentVisible));
      $("toggleAgentTop").innerHTML = state.agentVisible ? "Agent &#9666;" : "Agent &#9656;";
      return;
    }

    const panelsKey = JSON.stringify([state.focusId, panels]);
    if (panelsKey !== renderKeys.panels) {
      $("panelsBadge").textContent = panels.length;
      $("panelList").innerHTML = panels.length
        ? panels.map(panelHtml).join("")
        : '<div class="empty">No panels yet.<br>Open an account to create a panel.</div>';
      renderKeys.panels = panelsKey;
    }

    const accountsKey = JSON.stringify(accounts);
    if (accountsKey !== renderKeys.accounts) {
      $("accountsBadge").textContent = accounts.length;
      $("accountList").innerHTML = accounts.length
        ? accounts.map(accountHtml).join("")
        : '<div class="empty">No saved accounts.</div>';
      renderKeys.accounts = accountsKey;
    }

    const agentBtn = $("toggleAgentTop");
    if (agentBtn) {
      agentBtn.setAttribute("aria-pressed", String(!!state.agentVisible));
      agentBtn.innerHTML = state.agentVisible ? "Agent &#9666;" : "Agent &#9656;";
    }
    if ($("proxyUrl")) {
      if (document.activeElement !== $("proxyUrl")) $("proxyUrl").value = s.proxyUrl || "";
      $("proxyStatus").textContent = s.proxyUrl
        ? "Saved proxy: " + s.proxyUrl + " — restart Feather to apply."
        : "No proxy configured. Pages connect directly.";
    }
    const log = (state.log || []).slice(-60).reverse();
    const logKey = log.join("\n");
    if (logKey !== renderKeys.log) {
      $("log").innerHTML = log.length
        ? log.map(l => `<div>${esc(l)}</div>`).join("")
        : '<div style="color:#5c6b7c">No activity yet.</div>';
      renderKeys.log = logKey;
    }
  }

  // ---------- events (delegated) ----------
  function focusRow(el){
    const id = Number(el.dataset.pid || 0);
    if (!id) return;
    state.focusId = id;
    post({cmd:"focus_panel", panelId:id});
    render();
  }
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    const row = ev.target.closest(".item[data-pid]");
    if (!row || ev.target.closest("button")) return;
    ev.preventDefault();
    focusRow(row);
  });
  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-act]");
    if (!btn) {
      const row = ev.target.closest(".item[data-pid]");
      if (row) focusRow(row);
      return;
    }
    const id = Number(btn.dataset.id || 0);
    const act = btn.dataset.act;
    if (act === "more") {
      const key = (btn.dataset.kind || "p") + id;
      const extra = document.querySelector(`[data-extra="${key}"]`);
      if (extra) btn.setAttribute("aria-expanded", String(!extra.classList.toggle("hidden")));
    }
    else if (act === "move_up") post({cmd:"move_panel", panelId:id, direction:-1});
    else if (act === "move_down") post({cmd:"move_panel", panelId:id, direction:1});
    else if (act === "nav_prompt") {
      const p = state.panels.find(x => x.panelId === id);
      const current = (p && p.url) || "";
      const newUrl = prompt("Enter URL for this tab:", current);
      if (newUrl != null && newUrl.trim()) post({cmd:"navigate_panel", panelId:id, url:newUrl.trim()});
    }
    else if (act === "fill") post({cmd:"fill_panel", panelId:id});
    else if (act === "fillslip") post({cmd:"fill_slip", panelId:id});
    else if (act === "bet") post({cmd:"place_bet", panelId:id});
    else if (act === "cashout") post({cmd:"cashout", panelId:id});
    else if (act === "reload") post({cmd:"reload_panel", panelId:id});
    else if (act === "close") post({cmd:"close_panel", panelId:id});
    else if (act === "reset") post({cmd:"reset_slip", panelId:id});
    else if (act === "open") post({cmd:"open_panel", accountId:id});
    else if (act === "fillAcct") post({cmd:"fill_login", accountId:id});
    else if (act === "editAcct") {
      const a = state.accounts.find(x => x.id === id);
      if (a) {
        post({cmd:"request_edit", accountId:id});
      }
    }
    else if (act === "delAcct") {
      const del = ev.target.closest("button");
      if (del.dataset.confirm !== "1") {
        del.dataset.confirm = "1";
        del.textContent = "Confirm";
        setTimeout(() => { del.dataset.confirm = "0"; del.textContent = "Delete"; }, 10000);
      } else {
        post({cmd:"delete_account", accountId:id});
      }
    }
  });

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
    post({cmd:"reorder_panel", panelId:draggedPanelId, beforePanelId:Number(item.dataset.pid)});
    draggedPanelId = 0;
  });
  document.addEventListener("dragend", () => {
    draggedPanelId = 0;
    document.querySelectorAll(".item.dragOver").forEach(x => x.classList.remove("dragOver"));
  });

  if (VIEW === "side") {
    $("vpsQuick").onclick = () => post({cmd:"vps_start",minutes:5});
    $("vpsFull").onclick = () => post({cmd:"vps_start",minutes:60});
    $("vpsStop").onclick = () => post({cmd:"vps_stop"});
    $("vpsExport").onclick = () => post({cmd:"vps_export"});
  }
  // top toolbar
  const topHandlers = () => {
    if (VIEW !== "top") return;
    $("applyUrl").onclick = () => post({cmd:"navigate_panel", panelId:state.focusId||0, url:$("url").value.trim()});
    $("applyAllUrl").onclick = () => post({cmd:"apply_url_all", url:$("url").value.trim()});
    $("url").addEventListener("keydown", e => { if (e.key === "Enter") $("applyUrl").click(); });
    $("reloadAll").onclick = () => post({cmd:"reload_all"});
    $("syncScroll").onchange = e => post({cmd:"set_setting", key:"syncScroll", value:e.target.checked});
    $("styleDirect").onclick = () => post({cmd:"set_setting", key:"directBet", value:true});
    $("styleStaged").onclick = () => post({cmd:"set_setting", key:"directBet", value:false});
    $("fillAll").onclick = () => post({cmd:"fill_all"});
    $("placeAll").onclick = () => post({cmd:"place_all"});
    $("cashoutAll").onclick = () => post({cmd:"cashout"});
    $("openAll").onclick = () => post({cmd:"open_all"});
    $("toggleAgentTop").onclick = () => post({cmd:"toggle_agent"});
    $("addAccount").onclick = () => post({cmd:"focus_accounts"});
    $("autoLogin").onchange = e => post({cmd:"set_setting", key:"autoLogin", value:e.target.checked});
    $("autoClear").onchange = e => post({cmd:"set_setting", key:"autoRebet", value:e.target.checked});
    $("rebet").onchange = e => post({cmd:"set_setting", key:"rebetEnabled", value:e.target.checked});
    const bindNum = (id,key) => $(id).addEventListener("change", e => post({cmd:"set_setting", key, value:Number(e.target.value)||0}));
    bindNum("maxStake","maxStake");
    bindNum("minStake","minStake");
    bindNum("profitCap","profitCap");
  };
  topHandlers();

  // sidebar
  const sideHandlers = () => {
    if (VIEW !== "side") return;
    $("closeAll").onclick = () => post({cmd:"close_all"});
    $("acctSave").onclick = () => {
      const label = $("acctLabel").value.trim() || ($("acctSite").value === "betano" ? "Betano" : "");
      const phone = $("acctSite").value === "betano" ? "" : $("acctPhone").value.trim();
      const password = $("acctSite").value === "betano" ? "" : $("acctPass").value;
      const site = $("acctSite").value;
      const url = $("acctUrl").value;
      if (site !== "betano" && (!phone || !password)) {
        const toast = document.createElement("div");
        toast.textContent = "Phone and password are required.";
        toast.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);" +
          "background:#3a1b1b;border:1px solid #6b2b2b;color:#ffd6d6;padding:8px 14px;" +
          "border-radius:8px;z-index:9999;font-size:12px";
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 2600);
        return;
      }
      post({cmd:"save_account", id:Number($("accountForm").dataset.editId||0), label, phone, password, site, url});
      clearForm();
    };
    $("acctCancel").onclick = clearForm;
    $("acctSite").addEventListener("change", () => {
      $("acctUrl").value = {
        sportybet: "https://www.sportybet.com/m",
        football: "https://www.football.com/m/ng",
        betano: "https://www.betano.ng/"
      }[$("acctSite").value];
      updateAccountFields();
    });
    $("acctPhone").addEventListener("input", ()=>{
      if ($("acctLabel").value.trim()) return;
      $("acctPhone").dataset.auto = "1";
    });
    if ($("proxySave")) {
      $("proxySave").onclick = () => post({cmd:"set_setting", key:"proxyUrl", value:$("proxyUrl").value.trim()});
    }
  };
  function updateAccountFields() {
    const betano = $("acctSite").value === "betano";
    $("acctPhone").style.display = betano ? "none" : "";
    $("acctPass").style.display = betano ? "none" : "";
    $("acctUrl").style.display = betano ? "" : "none";
    $("acctLabel").placeholder = betano ? "Betano" : "Label (e.g. Main account)";
  }
  const clearForm = () => {
    $("acctLabel").value = ""; $("acctPhone").value = ""; $("acctPass").value = "";
    $("acctSite").value = "sportybet"; $("acctUrl").value = "https://www.sportybet.com/m";
    $("accountForm").dataset.editId = "0";
    updateAccountFields();
  };
  sideHandlers();

  // ---------- resize handle ----------
  // The handle lives inside this dock, so as the host widens it the handle keeps
  // travelling with the pointer and the drag never leaves the page.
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
      post({cmd, width: widthAt(ev.clientX)});
    });
    const finish = (ev) => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove("active");
      try { el.releasePointerCapture(ev.pointerId); } catch (e) {}
      post({cmd, width: widthAt(ev.clientX), commit: true});
    };
    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);
    el.addEventListener("keydown", (ev) => {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
      ev.preventDefault();
      const step = (ev.key === "ArrowRight" ? 24 : -24) * sign;
      post({cmd, width: Math.round(measure() + step), commit: true});
    });
    el.addEventListener("dblclick", () => post({cmd, width: resetTo, commit: true}));
  }
  wireGrab($("grabSide"), "set_side_width", 1, () => $("side").getBoundingClientRect().width, 344);

  // ---------- host messages ----------
  window.chrome.webview.addEventListener("message", (ev) => {
    const m = ev.data;
    if (!m) return;
    if (m.type === "state") {
      state.accounts = m.accounts || [];
      state.panels = m.panels || [];
      state.settings = m.settings || {};
      state.log = m.log || [];
      state.vps = m.vps || {};
      if (VIEW === "side") {
        const runs = state.vps.run || [], checks = state.vps.checks || [];
        const run = runs[0], stats = (state.vps.stats || [])[0] || {};
        const passed = run && run.status === "finished" && Number(stats.disconnected_checks) >= 12 && Number(stats.disconnected_span_ms) >= 120000 && Number(stats.failures) === 0 && Number(stats.max_gap_ms) <= 20000;
        const verdict = !run ? "No test run yet" : passed ? "Passed while disconnected" :
          run.status === "running" ? "Running" : Number(stats.disconnected_checks) === 0 ?
          "No disconnect detected" : Number(stats.failures) > 0 || Number(stats.max_gap_ms) > 20000 ? "Issues detected" : "Incomplete";
        $("vpsStatus").textContent = run ?
          `${verdict} | ${stats.total || 0} checks | ${stats.failures || 0} failed` :
          "Disconnect Remote Desktop to record automatically.";
        $("vpsResults").innerHTML = checks.map(c =>
          `<div>${esc(c.utc)} UTC | ${c.disconnected ? "Disconnected" : "Connected"} | ${c.ok ? "PASS" : "FAIL"} | ${esc(c.detail)}</div>`
        ).join("") || "No checks yet.";
      }
      state.agentVisible = !!m.agentVisible;
      if (m.focusId) state.focusId = m.focusId;
      else if (!state.focusId && state.panels.length) state.focusId = state.panels[0].panelId;
      if (VIEW === "side" && !state.focusId && state.panels.length) state.focusId = state.panels[0].panelId;
      render();
    } else if (m.type === "edit_account") {
      $("acctLabel").value = m.label || "";
      $("acctPhone").value = m.phone || "";
      $("acctPass").value = m.password || "";
      $("acctSite").value = m.site || "sportybet";
      $("acctUrl").value = m.url || "https://www.sportybet.com/m";
      $("accountForm").dataset.editId = String(m.id || 0);
      updateAccountFields();
      if (VIEW === "side") {
        showAccountsTab();
        $("acctLabel").focus();
      }
    } else if (m.type === "show_accounts") {
      if (VIEW === "side") {
        showAccountsTab();
        $("acctLabel").focus();
      }
    } else if (m.type === "toast") {
      // Lightweight, non-blocking feedback.
      const t = document.createElement("div");
      t.textContent = m.message || "Done";
      t.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);"+
        "background:#173528;border:1px solid #2f7d4f;color:#d9ffe9;padding:8px 14px;"+
        "border-radius:8px;z-index:9999;font-size:12px;max-width:80%;text-align:center";
      document.body.appendChild(t);
      setTimeout(()=>t.remove(), 2600);
    } else if (m.type === "toast_edit_ready") {
      // no-op
    }
  });

  // Keyboard shortcuts while the control deck has focus.
  document.addEventListener("keydown", (ev) => {
    if (!ev.ctrlKey || !ev.shiftKey) return;
    const k = String(ev.key || "").toLowerCase();
    if (k === "o") { ev.preventDefault(); post({cmd:"open_all"}); }
    else if (k === "r") { ev.preventDefault(); post({cmd:"reload_all"}); }
  });

  // initial
  post({cmd:"ui_ready", view:VIEW});
  render();
})();
</script>
</body>
</html>)HTML";

inline const std::string& GetSportlyUiHtml() {
    static const std::string s =
        std::string(kSportlyUiPart1) + std::string(kSportlyUiPart2) + std::string(kSportlyUiPart3);
    return s;
}

} // namespace Feather
