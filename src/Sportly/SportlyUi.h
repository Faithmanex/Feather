#pragma once

#include <string>
#include <string_view>

namespace Feather {

constexpr std::string_view kSportlyUiPart1 = R"HTML(<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Sportly Multiview</title>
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
  .kv{display:grid;grid-template-columns:78px 1fr;gap:4px 8px;font-size:12px}
  .kv dt{color:var(--muted)}
  .kv dd{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .acctForm{display:grid;grid-template-columns:1fr 1fr;gap:6px}
  .acctForm .full{grid-column:1/-1}
  .acctForm input,.acctForm select{width:100%}
  .acctForm .actions{grid-column:1/-1;display:flex;gap:6px;justify-content:flex-end}
  .log{font:11px/1.5 Consolas,monospace;color:#9fb2c7;max-height:150px;overflow:auto;
    display:flex;flex-direction:column;gap:2px;user-select:text}
  .log div{white-space:pre-wrap;word-break:break-word}
  .foot{padding:8px 10px;border-top:1px solid var(--line);display:flex;gap:6px}
  .foot button{flex:1;font-size:11px}
  .pill{font-size:10px;padding:1px 6px;border-radius:999px;background:#1a2634;color:var(--muted)}
  .pill.sporty{background:#0f2e1e;color:#6ee7a8}
  .pill.football{background:#0e2436;color:#7dd3fc}
  .oddsRow{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px}
  .odds{background:#0c141d;border:1px solid var(--line);border-radius:7px;padding:6px;
    text-align:center}
  .odds small{display:block;color:var(--muted);font-size:10px;text-transform:uppercase}
  .odds b{color:var(--green);font-size:14px}
  .statusline{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--muted)}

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
  .statusline{font-size:11px;letter-spacing:.01em}
</style>
</head>
<body data-view="side">
<a class="sr-only" href="#mainContent">Skip to workspace</a>
<script>window.__SPORTLY_VIEW__="__VIEW__";</script>

<!-- ================= TOP TOOLBAR ================= -->
<div id="top" role="toolbar" aria-label="Sportly multiview controls">
  <div class="row">
    <div class="brand"><span class="b" aria-hidden="true">S</span> Sportly <span class="pill">Multiview</span></div>
    <div class="divider" aria-hidden="true"></div>
    <label class="sr-only" for="url">Address bar</label>
    <input id="url" type="url" spellcheck="false" placeholder="https://www.sportybet.com/ng/m/" autocomplete="off">
    <button id="applyUrl" class="green" title="Navigate focused tab to this URL (Enter)">Go</button>
    <button id="applyAllUrl" title="Open this URL in all tabs">Apply all</button>
    <button id="reloadAll" title="Reload every panel" aria-label="Reload all (toolbar)">Reload all</button>
    <label class="switch" title="Mirror scrolling across panels">
      <input type="checkbox" id="syncScroll" checked> Sync scroll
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
    <div class="field" title="How often the betslip is cleared while Auto clear is on">
      <label for="resetMs">Clear</label>
      <input id="resetMs" type="number" min="40" step="40" placeholder="400"> <span class="tiny">ms</span></div>
    <label class="switch" title="Clear the betslip on every panel at this interval (it does not rebet)"><input type="checkbox" id="autoClear"> Auto clear</label>
    <label class="switch" title="Re-place the same bet after each win (extension auto-rebet)"><input type="checkbox" id="rebet"> Auto rebet</label>
    <label class="switch" title="Fill saved logins automatically"><input type="checkbox" id="autoLogin" checked> Auto login</label>
    <div class="divider" aria-hidden="true"></div>
    <button id="addAccount" title="Open the accounts form" aria-label="Add account">+ Account</button>
    <button id="openAll" class="green" title="Open a panel for every saved account" aria-label="Open all accounts">Open all accounts</button>
  </div>
</div>

<!-- ================= SIDEBAR ================= -->
<aside id="side" aria-label="Sportly control deck">
  <div class="sideHead">
    <div class="brand"><span class="b" aria-hidden="true">S</span> Sportly</div>
    <span class="pill">Multiview</span>
  </div>
  <div class="tabs" role="tablist" aria-label="Sections">
    <button role="tab" data-tab="panels" aria-selected="true">Panels</button>
    <button role="tab" data-tab="accounts" aria-selected="false">Accounts</button>
    <button role="tab" data-tab="live" aria-selected="false">Live</button>
  </div>
  <div class="scroll" id="mainContent" role="tabpanel">
    <section class="card" id="panelCard">
      <h3>Panels <span class="count" id="panelsBadge">0</span></h3>
      <div class="body" id="panelList"><div class="empty">No panels yet.<br>Open an account to create a panel.</div></div>
    </section>

    <section class="card" id="accountsCard">
      <h3>Accounts <span class="count" id="accountsBadge">0</span></h3>
      <div class="body" id="accountList"><div class="empty">No saved accounts.</div></div>
      <div class="body" style="border-top:1px solid var(--line)">
        <div class="acctForm" id="accountForm">
          <input id="acctLabel" class="full" placeholder="Label (e.g. Main account)" aria-label="Account label">
          <input id="acctPhone" placeholder="Phone number" inputmode="tel" autocomplete="off" aria-label="Phone number">
          <input id="acctPass" type="password" placeholder="Password" autocomplete="new-password" aria-label="Password">
          <select id="acctSite" class="full" aria-label="Betting site">
            <option value="sportybet">SportyBet</option>
            <option value="football">Football.com</option>
            <option value="betano">Betano</option>
          </select>
          <select id="acctUrl" class="full" aria-label="Profile start URL">
            <option value="https://www.betano.ng/">betano.ng</option>
            <option value="https://www.football.com/m/ng">football.com/m/ng</option>
            <option value="https://www.football.com/ng/m">football.com/ng/m</option>
            <option value="https://www.sportybet.com/m">sportybet.com/m</option>
          </select>
          <div class="actions">
            <button id="acctCancel" class="ghost">Clear</button>
            <button id="acctSave" class="green">Save account</button>
          </div>
        </div>
      </div>
    </section>

    <section class="card" id="liveCard">
      <h3>Focused panel</h3>
      <div class="body" id="liveBody"><div class="empty">Focus a panel to see live status.</div></div>
    </section>

    <section class="card">
      <h3>Activity log</h3>
      <div class="body"><div class="log" id="log" aria-live="polite"></div></div>
    </section>
  </div>
  <div class="foot">
    <button id="reloadAll2" aria-label="Reload all (sidebar)">Reload all</button>
    <button id="fillAll2" class="green" aria-label="Fill all (sidebar)">Fill all</button>
    <button id="closeAll" class="danger">Close panels</button>
  </div>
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
  const state = { accounts:[], panels:[], settings:{}, log:[], focusId:0 };
  const renderKeys = { panels:"", accounts:"", live:"", log:"" };
  let addressPanelId = 0;

  function setView(){
    document.body.dataset.view = VIEW;
    const top = VIEW === "top";
    $("top").style.display = top ? "flex" : "none";
    $("side").style.display = top ? "none" : "flex";
  }
  setView();

  // ---------- tabs ----------
  document.querySelectorAll(".tabs button").forEach((b)=>{
    b.addEventListener("click", () => {
      document.querySelectorAll(".tabs button").forEach(x=>x.setAttribute("aria-selected", String(x===b)));
      const tab = b.dataset.tab;
      $("panelCard").style.display = tab === "accounts" ? "none" : "";
      $("liveCard").style.display = tab === "accounts" ? "none" : "";
      $("accountsCard").style.display = tab === "accounts" ? "" : "";
      if (tab === "live") $("liveCard").scrollIntoView({block:"start"});
    });
  });

  // ---------- rendering ----------
  function panelHtml(p){
    const active = state.focusId === p.panelId;
    const dot = p.ready ? "ok" : (p.status === "error" ? "err" : "load");
    const label = (p.label || ("Account " + p.accountId)) +
      (state.panels.filter(x => x.accountId === p.accountId).length > 1 ? " · Tab " + p.tabNumber : "");
    return `<div class="item ${active?"active":""}" data-pid="${p.panelId}" draggable="true">
      <div class="itemTop">
        <span class="dot ${dot}"></span>
        <span class="name" title="${esc(label)}">${esc(label)}</span>
        <span class="pill ${p.site === "football" ? "football" : "sporty"}">${siteName(p.site)}</span>
        <span class="spacer"></span>
        <span class="meta">${esc(p.balance ? ngn(p.balance) : "")}</span>
      </div>
      <div class="itemTop"><span class="meta" title="${esc(p.title || p.url)}">${esc(p.title || p.url || p.status)}</span></div>
      <div class="itemActions">
        <button data-act="move_up" data-id="${p.panelId}" title="Move tab up">↑</button>
        <button data-act="move_down" data-id="${p.panelId}" title="Move tab down">↓</button>
        <button data-act="focus" data-id="${p.panelId}" aria-label="Focus panel ${esc(label)}">Focus</button>
        <button data-act="nav_prompt" data-id="${p.panelId}" aria-label="Change URL for ${esc(label)}">URL</button>
        <button data-act="fill" data-id="${p.panelId}" aria-label="Fill login for ${esc(label)}">Fill</button>
        <button data-act="bet" data-id="${p.panelId}" aria-label="Place bet on ${esc(label)}">Place</button>
        <button data-act="cashout" data-id="${p.panelId}" aria-label="Cash out ${esc(label)}">Cash out</button>
        <button data-act="reload" data-id="${p.panelId}" aria-label="Reload ${esc(label)}">Reload</button>
        <button data-act="close" data-id="${p.panelId}" class="danger" aria-label="Close panel ${esc(label)}">Close</button>
      </div>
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
        <button data-act="open" data-id="${a.id}" class="green" aria-label="Open another tab for ${esc(a.label || ("Account " + a.id))}">${open ? "New tab" : "Open tab"}</button>
        <button data-act="fillAcct" data-id="${a.id}" aria-label="Fill login for ${esc(a.label || ("Account " + a.id))}">Fill login</button>
        <button data-act="editAcct" data-id="${a.id}" aria-label="Edit ${esc(a.label || ("Account " + a.id))}">Edit</button>
        <button data-act="delAcct" data-id="${a.id}" class="danger" aria-label="Delete ${esc(a.label || ("Account " + a.id))}">Delete</button>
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
      if (document.activeElement !== $("resetMs")) $("resetMs").value = s.resetIntervalMs || 400;
      $("resetMs").disabled = !s.autoRebet;
      $("autoClear").checked = !!s.autoRebet;
      $("rebet").checked = !!s.rebetEnabled;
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

    const f = panels.find(p => p.panelId === state.focusId) || panels[0];
    const liveKey = JSON.stringify(f || null);
    if (liveKey !== renderKeys.live) {
      if (!f) {
        $("liveBody").innerHTML = '<div class="empty">Focus a panel to see live status.</div>';
      } else {
        $("liveBody").innerHTML = `<dl class="kv">
          <dt>Account</dt><dd>${esc(f.label)}</dd>
          <dt>Site</dt><dd>${siteName(f.site)}</dd>
          <dt>Status</dt><dd>${esc(f.status)}</dd>
          <dt>Title</dt><dd title="${esc(f.title)}">${esc(f.title || "-")}</dd>
          <dt>URL</dt><dd title="${esc(f.url)}">${esc(f.url || "-")}</dd>
          <dt>Balance</dt><dd>${ngn(f.balance)}</dd>
          <dt>Last bet</dt><dd>${f.hasBetTiming ? (f.betMs + " ms send&rarr;placed" + (f.rttMs ? " &middot; " + f.rttMs + " ms RTT" : "")) : "&mdash;"}</dd>
        </dl>
        <div class="oddsRow" aria-label="Detected live odds">
          <div class="odds"><small>Home</small><b>${(f.odds && f.odds[0]) ? f.odds[0].toFixed(2) : "&mdash;"}</b></div>
          <div class="odds"><small>Draw</small><b>${(f.odds && f.odds[1]) ? f.odds[1].toFixed(2) : "&mdash;"}</b></div>
          <div class="odds"><small>Away</small><b>${(f.odds && f.odds[2]) ? f.odds[2].toFixed(2) : "&mdash;"}</b></div>
        </div>
        <div class="itemActions">
          <button data-act="fillslip" data-id="${f.panelId}" class="green" aria-label="Fill betslip for ${esc(f.label)}">Fill betslip</button>
          <button data-act="bet" data-id="${f.panelId}" aria-label="Place bet on ${esc(f.label)}">Place bet</button>
          <button data-act="cashout" data-id="${f.panelId}" aria-label="Cash out ${esc(f.label)}">Cash out</button>
          <button data-act="reset" data-id="${f.panelId}" aria-label="Reset betslip for ${esc(f.label)}">Reset slip</button>
        </div>`;
      }
      renderKeys.live = liveKey;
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
  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-act]");
    if (!btn) return;
    const id = Number(btn.dataset.id || 0);
    const act = btn.dataset.act;
    if (act === "move_up") post({cmd:"move_panel", panelId:id, direction:-1});
    else if (act === "move_down") post({cmd:"move_panel", panelId:id, direction:1});
    else if (act === "focus") { state.focusId = id; post({cmd:"focus_panel", panelId:id}); render(); }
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
    $("addAccount").onclick = () => post({cmd:"focus_accounts"});
    $("autoLogin").onchange = e => post({cmd:"set_setting", key:"autoLogin", value:e.target.checked});
    $("autoClear").onchange = e => post({cmd:"set_setting", key:"autoRebet", value:e.target.checked});
    $("rebet").onchange = e => post({cmd:"set_setting", key:"rebetEnabled", value:e.target.checked});
    const bindNum = (id,key) => $(id).addEventListener("change", e => post({cmd:"set_setting", key, value:Number(e.target.value)||0}));
    bindNum("maxStake","maxStake");
    bindNum("minStake","minStake");
    bindNum("resetMs","resetIntervalMs");
  };
  topHandlers();

  // sidebar
  const sideHandlers = () => {
    if (VIEW !== "side") return;
    $("reloadAll2").onclick = () => post({cmd:"reload_all"});
    $("fillAll2").onclick = () => post({cmd:"fill_all"});
    $("closeAll").onclick = () => post({cmd:"close_all"});
    $("acctSave").onclick = () => {
      const label = $("acctLabel").value.trim();
      const phone = $("acctPhone").value.trim();
      const password = $("acctPass").value;
      const site = $("acctSite").value;
      const url = $("acctUrl").value;
      if (!phone || !password) {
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
    $("acctUrl").addEventListener("change", e => {
      const host = new URL(e.target.value).hostname;
      $("acctSite").value = host.includes("football.com") ? "football" :
        (host.includes("betano.ng") ? "betano" : "sportybet");
    });
    $("acctPhone").addEventListener("input", ()=>{
      if ($("acctLabel").value.trim()) return;
      $("acctPhone").dataset.auto = "1";
    });
  };
  const clearForm = () => {
    $("acctLabel").value = ""; $("acctPhone").value = ""; $("acctPass").value = "";
    $("acctSite").value = "sportybet"; $("acctUrl").value = "https://www.sportybet.com/m";
    $("accountForm").dataset.editId = "0";
  };
  sideHandlers();

  // ---------- host messages ----------
  window.chrome.webview.addEventListener("message", (ev) => {
    const m = ev.data;
    if (!m) return;
    if (m.type === "state") {
      state.accounts = m.accounts || [];
      state.panels = m.panels || [];
      state.settings = m.settings || {};
      state.log = m.log || [];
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
      if (VIEW === "side") {
        document.querySelector('.tabs button[data-tab="accounts"]').click();
        $("acctLabel").focus();
      }
    } else if (m.type === "show_accounts") {
      if (VIEW === "side") {
        const tab = document.querySelector('.tabs button[data-tab="accounts"]');
        if (tab) tab.click();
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
