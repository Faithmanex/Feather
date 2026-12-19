const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const source = fs.readFileSync(path.join(__dirname, '..', 'extensions', 'sportly', 'football-goal-alert', 'content.js'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert(a >= 0 && b > a, `source section missing: ${start}`);
  return source.slice(a, b);
}
const ticketCode = section('  function orderTicket(team, pick, stake)', '  function pageEventId()');
const eventCode = section('  async function apiEvent(eventId', '  async function apiSelection(team)');
const auxCode = section('  async function apiAuxSelection(desc)', '  function savedAuxPick()');
const orderCode = section('  function apiPickValid(pick)', '  // ---------- Keyboard hotkeys ----------');
const speedCode = section('  const orderNow = () =>', '  async function apiOrder(team, options)');

const main = { eventId: 'sr:match:1111111', product: 1, sport: 'sr:sport:1', marketId: '8', outcomeId: 'home', odds: '3.00', market: '1st Goal', outcome: 'Home' };
const aux = { eventId: 'sr:match:2222222', product: 1, sport: 'sr:sport:1', marketId: '1', outcomeId: 'away', odds: '2.00', market: 'Match Result', outcome: 'Away' };

function baseContext() {
  const ctx = { Date, Math, Number, String, Set, Promise, performance, console, queueMicrotask,
    API_STAKE_UNIT: 10000, API_HDRS: {}, S: { cfg: { apiDirect: true, targetProfit: 7000 }, balanceKnown: false, balance: 100,
      _apiLastAt: 0, _orderLatencies: [], _slowAccountAlertAt: 0, syncRole: 'independent' },
    messages: [], logs: [], fetchBodies: [],
    log(message) { this.logs.push(message); },
    toast(message, kind) { this.messages.push({ message, kind }); },
    flashAlert() {}, renderHud() {}, warmApiSession() {},
    calcStake() { return 12; }, pageEventId() { return main.eventId; },
    apiSelection: async () => main, savedAuxPick: async () => ({ eventId: aux.eventId }),
    apiAuxSelection: async () => aux, apiSession: async () => ({ key: new Uint8Array(16), transId: 'test' }),
    apiEncrypt: async (_key, plain) => plain, apiDecrypt: async () => { throw Error('plain mock'); },
    observeOrderLatency() {}, setTimeout() {}, sendSyncTelemetry() {}, makeSyncNonce: () => 'test-nonce', sendNativeSync: () => false,
    fetch: async (_url, init) => { ctx.fetchBodies.push(JSON.parse(init.body)); return { text: async () => JSON.stringify({ bizCode: 10000, data: { orderId: 'mock' } }) }; }
  };
  ctx.log = message => ctx.logs.push(message);
  ctx.toast = (message, kind) => ctx.messages.push({ message, kind });
  vm.createContext(ctx);
  vm.runInContext(ticketCode + '\n' + 'const orderNow = () => performance.now();\n' + orderCode, ctx);
  return ctx;
}

(async () => {
  const combo = baseContext();
  assert.equal(await combo.apiOrder('home'), true, JSON.stringify({ logs: combo.logs, messages: combo.messages }));
  assert.equal(combo.fetchBodies.length, 1);
  assert.equal(combo.fetchBodies[0].ticket.selections.length, 2);
  assert.equal(combo.fetchBodies[0].ticket.bets.length, 1);
  assert.equal(combo.fetchBodies[0].ticket.bets[0].stake.value, 120000);
  assert.deepEqual(Array.from(combo.fetchBodies[0].ticket.bets[0].selectedSystems), [2]);
  assert.equal(combo.fetchBodies[0].orderType, 2);
  assert(!Object.hasOwn(combo.fetchBodies[0].ticket.bets[0], 'selectionRefs'));

  const fallback = baseContext();
  fallback.apiAuxSelection = async () => null;
  assert.equal(await fallback.apiOrder('home'), false);
  assert.equal(fallback.fetchBodies.length, 0);
  fallback.S._apiLastAt = 0;
  fallback.S.cfg.auxFallbackSingle = true;
  assert.equal(await fallback.apiOrder('home'), true);
  assert.equal(fallback.fetchBodies[0].ticket.selections.length, 1);
  assert.equal(fallback.fetchBodies[0].orderType, 1);
  assert(fallback.messages.some(x => x.message.includes('Aux unavailable') && x.kind === 'warning'));

  const parallel = baseContext();
  let resolveMain, resolveAux, auxStarted = false;
  parallel.apiSelection = () => new Promise(resolve => { resolveMain = resolve; });
  parallel.apiAuxSelection = () => {
    auxStarted = true;
    return new Promise(resolve => { resolveAux = resolve; });
  };
  parallel.S.cfg.targetProfit = 25;
  const pending = parallel.apiOrder('home');
  await new Promise(resolve => setImmediate(resolve));
  assert(auxStarted, 'Aux starts before main resolves');
  resolveMain(main);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(parallel.fetchBodies.length, 0, 'waits for both quotes');
  resolveAux(aux);
  assert.equal(await pending, true);
  const stake = parallel.fetchBodies[0].ticket.bets[0].stake.value / 10000;
  assert.equal(stake, 5);
  assert(stake * (Number(main.odds) * Number(aux.odds) - 1) <= 25);
  const minimum = baseContext();
  minimum.S.cfg.targetProfit = 25;
  minimum.S.cfg.minStake = 10;
  assert.equal(await minimum.apiOrder('home'), false);
  assert.equal(minimum.fetchBodies.length, 0);

  const lookup = { apiEvent: async () => ({ sport: { id: 'sr:sport:1' }, markets: [
    { id: 1, desc: 'Match Result', outcomes: [{ id: 'home', desc: 'Home', odds: '1.80' }, { id: 'away', desc: 'Away', odds: '2.10' }] }
  ] }), titleMatches: (a, b) => a === b };
  vm.createContext(lookup);
  vm.runInContext(auxCode, lookup);
  const desc = { eventId: aux.eventId, marketTitle: 'Match Result', marketId: '1', outcomeId: 'away', label: 'Away' };
  assert.equal((await lookup.apiAuxSelection(desc)).outcomeId, 'away');
  assert.equal(await lookup.apiAuxSelection({ ...desc, outcomeId: 'removed' }), null);

  const prematchCalls = [];
  const prematch = { Date, encodeURIComponent, API_HDRS: {}, S: {}, titleMatches: (a, b) => a === b,
    fetch: async url => {
      prematchCalls.push(url);
      return { json: async () => url.includes('productId=3')
        ? { bizCode: 10000, data: { eventId: aux.eventId, sport: { id: 'sr:sport:1' }, markets: [
          { id: 1, desc: 'Match Result', outcomes: [{ id: 'away', desc: 'Away', odds: '2.20' }] }
        ] } } : { bizCode: 10001, data: null } };
    } };
  vm.createContext(prematch);
  vm.runInContext(eventCode + auxCode, prematch);
  const prematchAux = await prematch.apiAuxSelection({ ...desc, marketId: undefined, outcomeId: undefined });
  assert.equal(prematchAux.outcomeId, 'away');
  assert.equal(prematchAux.product, 3);
  assert(prematchCalls.some(url => url.includes('productId=3')));

  const speed = { Date, Number, Math, performance, S: { _orderLatencies: [], _slowAccountAlertAt: 0, slowAccountWarning: null, syncRole: 'independent' },
    messages: [], toast(message, kind) { speed.messages.push({ message, kind }); }, log() {}, renderHud() {} };
  vm.createContext(speed);
  vm.runInContext(speedCode, speed);
  assert.equal(speed.observeOrderLatency(3200), false);
  assert.equal(speed.observeOrderLatency(3400), true);

  // Auto-rebet fires immediately after an accepted API order, skips 600ms
  // debounce, and works sequentially even when balanceKnown is false and floor is 0.
  const fcRebet = baseContext();
  fcRebet.S.cfg.rebetEnabled = true;
  fcRebet.S.cfg.maxRebets = 2;
  fcRebet.S.cfg.floorBalance = 0;
  fcRebet.rebetStake = () => 10;
  const orderCalls = [];
  fcRebet.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    orderCalls.push(body.ticket.bets[0].stake.value / 10000);
    return { text: async () => JSON.stringify({ bizCode: 10000, data: { orderId: 'r-' + orderCalls.length } }) };
  };
  assert.equal(await fcRebet.apiOrder('home'), true);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(orderCalls.length, 3, 'initial order + 2 immediate sequential rebets placed');
  assert.equal(fcRebet.S.rebetCount, 2);
  assert.equal(fcRebet.S._rebetRunning, false);

  const floorGuard = baseContext();
  floorGuard.S.cfg.rebetEnabled = true;
  floorGuard.S.cfg.maxRebets = 2;
  floorGuard.S.cfg.floorBalance = 50;
  floorGuard.S.balanceKnown = false;
  floorGuard.rebetStake = () => 10;
  let guardedRebets = 0;
  floorGuard.apiOrder = async () => { guardedRebets++; return true; };
  await floorGuard.apiRebetCycle('home', main.eventId);
  assert.equal(guardedRebets, 0, 'non-zero floorBalance blocks rebet when balance is unknown');
  assert(speed.messages.some(x => x.message.includes('Test this account')));
  speed.observeOrderLatency(700); speed.observeOrderLatency(800); speed.observeOrderLatency(900);
  assert.equal(speed.S.slowAccountWarning, null);

  console.log('PASS: football.com aux ticket, single-game fallback, exact aux lookup, slow-account warning');
})().catch(e => { console.error(e); process.exitCode = 1; });
