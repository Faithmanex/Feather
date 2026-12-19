const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { webcrypto } = require('crypto');
const ROOT = process.env.SPORTLY_ROOT || path.resolve(__dirname, '..');
const DIR = path.join(ROOT, process.env.SPORTLY_TEST_BUILT === '1' ? 'dist/sportybet-fast-bet/unpacked' : 'extensions/sportly/sportybet-fast-bet');
function deferred() { let resolve; const promise = new Promise(r => resolve = r); return {promise,resolve}; }
function harness(fetch) {
  const events = [], logs = [], broadcasts = [];
  const S = {cfg:{apiDirect:true,targetProfit:7000},_apiKeyB64:Buffer.alloc(16,1).toString('base64'),balanceKnown:true,balance:100};
  const SB = {S,freshBound:()=>!S._offscreen,bindMarket(){},isSameOption:()=>false,cardTitle:()=>"1st Goal",marketKeyOf:()=>"8",btnLabel:()=>"Away",btnOdds:()=>4.3,titleMatches:(a,b)=>a===b,extractGoalNumber:x=>{const m=String(x||'').match(/(\d+)/);return m?Number(m[1]):null;},extractLineNumber:()=>null,log:x=>logs.push(x),flashAlert(){},calcStake:()=>12};
  const c = {console,queueMicrotask,TextEncoder,TextDecoder,Uint8Array,crypto:webcrypto,performance,fetch,
    atob:x=>Buffer.from(x,'base64').toString('binary'),btoa:x=>Buffer.from(x,'binary').toString('base64'),
    location:{pathname:'/ng/m/sport/football/sr:match:1234567/'},setTimeout:()=>0,
    sessionStorage:{getItem:()=>'',setItem(){}},chrome:{storage:{local:{get:(d,cb)=>cb({}),set(){}}}},
    SportlySB:SB,addEventListener:(type,fn)=>events.push(fn)};
  c.window=c;c.top=c;vm.createContext(c);
  for(const file of ['sb-audio.js','sb-api-session.js','sb-api.js']) vm.runInContext(fs.readFileSync(path.join(DIR,file),'utf8'),c);
  return {c,S,SB,events,logs,broadcasts};
}
(async()=>{
  let requests=0;const response=deferred();
  const h=harness(()=>{requests++;return response.promise;});
  const a=h.SB.apiSession(), b=h.SB.apiSession(), warm=h.SB.warmApiSession();
  assert.strictEqual(a,b,'concurrent preparation shares one promise');
  assert.equal(requests,1);
  response.resolve({json:async()=>({bizCode:10000,data:{transId:'one'}})});
  await Promise.all([a,b,warm]);await h.SB.apiSession();assert.equal(requests,1,'warm cache reused');

  const rotate=deferred();const r=harness(()=>rotate.promise);
  const stale=r.SB.apiSession();
  r.events[0]({source:{},data:{source:'sportly-sp-hook',type:'SP_KEY',key:Buffer.alloc(16,9).toString('base64')}});
  assert.notEqual(r.S._apiKeyB64,Buffer.alloc(16,9).toString('base64'),'cross-frame spoofed SP_KEY ignored');
  r.events[0]({source:vm.runInContext('window',r.c),data:{source:'sportly-sp-hook',type:'SP_KEY',key:Buffer.alloc(16,2).toString('base64')}});
  rotate.resolve({json:async()=>({bizCode:10000,data:{transId:'old'}})});
  await assert.rejects(stale,/key changed/);assert.equal(r.S._apiSess,null);

  const q=harness(async()=>{throw Error('unexpected live fetch');});
  const selection=deferred(), cipher=deferred(), transmitted=deferred();let sends=0;
  q.SB.apiSelection=()=>selection.promise;q.SB.apiSession=()=>cipher.promise;
  q.SB.apiTransmitOrder=()=>{sends++;return transmitted.promise;};
  const order=q.SB.apiOrder('away');assert.equal(await q.SB.apiOrder('away'),false);
  selection.resolve({eventId:'sr:match:1234567',marketId:'8',outcomeId:'away',market:'1st Goal',odds:'4.30'});
  cipher.resolve({key:new Uint8Array(16),transId:'ready'});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(sends,1);
  transmitted.resolve({ok:true,data:{orderId:'test-only'}});assert.equal(await order,true);
  assert.equal(q.logs.filter(x=>x.startsWith("Placed:")).length,1,"one success entry per order");
  assert(!q.logs.some(x=>x.startsWith("!!") || x.startsWith("API timing:")),"no duplicate banner or verbose timing logs");
  assert.equal(q.S.balance,88);assert(q.S.lastApiTiming.totalMs>=0);assert(!q.S._apiBusy);

  const slow=harness(async()=>{throw Error('no live request');});
  const slowToasts=[],slowTelemetry=[];
  slow.SB.toast=(message,kind)=>slowToasts.push({message,kind});
  slow.S.syncRole='follower';
  slow.S.syncClient={isConnected:()=>true,sendTelemetry:x=>slowTelemetry.push(x)};
  assert.equal(slow.SB.observeOrderLatency(900),false);
  assert.equal(slow.SB.observeOrderLatency(3200),false,'one moderately slow response is not enough');
  assert.equal(slow.SB.observeOrderLatency(3400),true,'repeated slow order responses warn');
  assert.equal(slow.S.slowAccountWarning.responseMs,3400);
  assert(slowToasts.some(t=>t.message.includes('may be slow') && t.message.includes('Test this account') && t.kind==='warning'));
  assert(slowTelemetry.some(t=>t.status==='SLOW' && t.latencyMs===3400),'follower warns the master');
  assert.equal(slow.SB.observeOrderLatency(7000),false,'warning has a cooldown');
  slow.SB.observeOrderLatency(700);slow.SB.observeOrderLatency(800);slow.SB.observeOrderLatency(900);
  assert.equal(slow.S.slowAccountWarning,null,'three normal responses clear the warning');
  assert(slowTelemetry.some(t=>t.status==='NORMAL'),'follower tells the master when the warning clears');
  slow.S._slowAccountAlertAt=0;
  assert.equal(slow.SB.observeOrderLatency(6100),true,'one very slow response warns immediately');

  const first=harness(async()=>{throw Error('unexpected fetch');});
  first.S.cfg.rebetEnabled=true;
  first.SB.apiSelection=async()=>({eventId:'sr:match:1234567',marketId:'8',outcomeId:'away',market:'1st Goal',odds:'4.30'});
  first.SB.apiSession=async()=>({key:new Uint8Array(16),transId:'ready'});
  const firstReply=deferred();
  first.SB.apiTransmitOrder=()=>firstReply.promise;
  let startedRebet=0, busyAtStart=true;
  first.SB.apiRebetCycle=()=>{startedRebet++;busyAtStart=first.S._apiBusy;};
  const firstOrder=first.SB.apiOrder('away');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(startedRebet,0,'rebet waits for the initial API response');
  firstReply.resolve({ok:true,data:{orderId:'initial'}});
  assert.equal(await firstOrder,true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(startedRebet,1,'one rebet cycle starts after success');
  assert.equal(busyAtStart,false,'initial API lock is released before rebet');

  const stakeSource=fs.readFileSync(path.join(ROOT,'extensions/sportly/sportybet-fast-bet/sb-betslip.js'),'utf8');
  const stakeStart=stakeSource.indexOf('  SB.rebetStake = function');
  const stakeCode=stakeSource.slice(stakeStart,stakeSource.indexOf('  SB.maybeStartRebet',stakeStart));
  const stakeContext={SB:{S:{cfg:{minStake:1,maxStake:100,floorBalance:0},prevStake:13},calcStake:()=>100}};
  stakeContext.S=stakeContext.SB.S;vm.createContext(stakeContext);
  vm.runInContext(stakeCode,stakeContext);
  assert.equal(stakeContext.SB.rebetStake(1.60,100),12,'first rebet subtracts NGN1');
  stakeContext.S.prevStake=12;
  assert.equal(stakeContext.SB.rebetStake(1.60,100),11,'next rebet subtracts NGN1');

  const immediate=harness(async()=>{throw Error('unexpected fetch');});
  immediate.S.cfg.rebetEnabled=true;
  immediate.S._apiLastAt=Date.now();
  immediate.SB.apiSelection=async()=>({eventId:'sr:match:1234567',marketId:'8',outcomeId:'away',market:'1st Goal',odds:'4.30'});
  immediate.SB.apiSession=async()=>({key:new Uint8Array(16),transId:'ready'});
  immediate.SB.rebetStake=()=>12;
  immediate.SB.apiTransmitOrder=async()=>({ok:true,data:{orderId:'immediate-rebet'}});
  assert.equal(await immediate.SB.apiOrder('away',{rebet:true}),true,'automatic rebet bypasses user-strike debounce');

  const unreadable=harness(async()=>{throw Error('unexpected fetch');});
  unreadable.SB.apiSelection=async()=>({eventId:'sr:match:1234567',marketId:'8',outcomeId:'away',market:'1st Goal',odds:'4.30'});
  let sessionCalls=0, transmitCalls=0;
  unreadable.SB.apiSession=async()=>({key:new Uint8Array(16),transId:'session-'+(++sessionCalls)});
  unreadable.SB.apiTransmitOrder=async()=>++transmitCalls===1
    ? {ok:false,reason:'Unable to read request.',status:200,bizCode:19414}
    : {ok:true,data:{orderId:'retry-ok'}};
  assert.equal(await unreadable.SB.apiOrder('away'),true,'unreadable rejected request is retried once with refreshed selection/session');
  assert.equal(transmitCalls,2);
  const fail=harness(async()=>{throw Error('connection lost');});
  const sess={key:new Uint8Array(16),transId:'consumed'};fail.S._apiSess=sess;
  fail.SB.apiEncrypt=async()=>'';
  await assert.rejects(fail.SB.apiTransmitOrder('away',{eventId:'x'},12,sess),/connection lost/);
  assert.equal(fail.S._apiSess,null,'uncertain submission cannot reuse transaction session');

  const nav=harness(async()=>{throw Error('unexpected fetch');});let navSends=0;
  nav.SB.apiSelection=async()=>({eventId:'sr:match:7654321',market:'1st Goal',odds:'4.30'});
  nav.SB.apiSession=async()=>({key:new Uint8Array(16),transId:'ok'});
  nav.SB.apiTransmitOrder=async()=>{navSends++;return {ok:true};};
  assert.equal(await nav.SB.apiOrder('away'),false);assert.equal(navSends,0);

  const lookup=harness(async url=>{
    if(url.includes('factsCenter/event?')) throw Error('primary unavailable');
    if(url.includes('sportList')) return {json:async()=>({data:[{id:'slow'},{id:'fast'}]})};
    if(url.includes('sportId=slow')) return new Promise(()=>{});
    return {json:async()=>({data:[{eventId:'sr:match:1234567',markets:[{id:'8',desc:'1st Goal',specifier:'goalnr=1',outcomes:[{id:'away',desc:'Away',odds:'4.30'}]}]}]})};
  });
  lookup.S.cfg.marketTitle='1st Goal';lookup.S.bound={card:{},awayBtn:{getAttribute:()=>''}};
  let timeout;
  const picked=await Promise.race([lookup.SB.apiSelection('away'),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('lookup waited on unrelated sport')),1000);})]);
  clearTimeout(timeout);assert.equal(picked.outcomeId,'away');

  const offscreen=harness(async url=>{
    if(url.includes('factsCenter/event?')) return {json:async()=>({bizCode:10000,data:{eventId:'sr:match:1234567',markets:[{id:'8',desc:'6th Goal',specifier:'goalnr=6',outcomes:[{id:'home',desc:'Home',odds:'4.20'},{id:'away',desc:'Away',odds:'6.60'}]}]}})};
    throw Error('unexpected fetch: '+url);
  });
  offscreen.S._offscreen=true;
  offscreen.S.cfg.marketTitle='6th Goal';
  offscreen.S.cfg.marketKey='market-8';
  offscreen.S.cfg.homePick={marketTitle:'6th Goal',marketKey:'market-8',label:'Home',index:0};
  offscreen.S.cfg.awayPick={marketTitle:'6th Goal',marketKey:'market-8',label:'Away',index:1};
  const offscreenPick=await offscreen.SB.apiSelection('away');
  assert.equal(offscreenPick.outcomeId,'away','API selection resolves from saved descriptors while market DOM is off-screen');
  assert.equal(offscreenPick.odds,'6.60');

  const aux=harness(async()=>{throw Error('unexpected fetch');});
  const mainPick={eventId:'sr:match:1234567',product:1,sport:'sr:sport:1',marketId:'8',outcomeId:'home',market:'1st Goal',outcome:'Home',odds:'4.30'};
  const otherPick={eventId:'sr:match:7654321',product:1,sport:'sr:sport:1',marketId:'1',outcomeId:'away',market:'Match Result',outcome:'Away',odds:'2.00'};
  const combined=aux.SB.orderTicket('home',[mainPick,otherPick],12);
  assert.equal(combined.ticket.selections.length,2,'both games appear in one ticket');
  assert.equal(combined.ticket.bets.length,1,'one combined bet');
  assert.equal(combined.ticket.bets[0].stake.value,120000,'the stake is applied once to the combined bet');
  assert.deepEqual(Array.from(combined.ticket.bets[0].selectedSystems),[2]);
  assert.equal(combined.orderType,2,'combined ticket uses SportyBet Multiple order type');
  assert(!Object.hasOwn(combined.ticket.bets[0],'selectionRefs'),'Multiple bet does not carry Single selection refs');
  assert.equal(combined.subBizType,2,'two live selections use live sub-business type');
  const mixed=aux.SB.orderTicket('home',[mainPick,{...otherPick,product:3}],12);
  assert.equal(mixed.subBizType,3,'live plus prematch uses mixed sub-business type');
  const single=aux.SB.orderTicket('home',mainPick,12);
  assert.equal(single.orderType,1);
  assert.deepEqual(Array.from(single.ticket.bets[0].selectionRefs,x=>x.selectionIndex),[0]);
  assert.throws(()=>aux.SB.orderTicket('home',[mainPick,mainPick],12),/distinct games/);
  const mainQuote = deferred();
  const auxQuote = deferred();
  let auxRequested = false;
  aux.SB.apiSelection = () => mainQuote.promise;
  aux.SB.savedAuxPick=async()=>({eventId:otherPick.eventId,marketTitle:'Match Result',label:'Away'});
  aux.SB.apiAuxSelection = () => {
    auxRequested = true;
    return auxQuote.promise;
  };
  aux.SB.apiSession=async()=>({key:new Uint8Array(16),transId:'ready'});
  const auxToasts=[];aux.SB.toast=(message,kind)=>auxToasts.push({message,kind});
  let sentPick=null,sentStake=null;
  aux.SB.apiTransmitOrder=async(_team,pick,stake)=>{sentPick=pick;sentStake=stake;return {ok:true,data:{orderId:'two-game'}};};
  const combinedOrder = aux.SB.apiOrder('home');
  await new Promise(resolve => setImmediate(resolve));
  assert(auxRequested, 'Aux lookup starts while the main lookup is pending');
  mainQuote.resolve(mainPick);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sentPick, null, 'order waits for Aux odds');
  auxQuote.resolve(otherPick);
  assert.equal(await combinedOrder, true);
  assert.equal(sentPick.length,2,'one order transmits both selections');
  assert.equal(sentStake,12,'stake stays within combined profit cap');
  assert(auxToasts.some(t=>t.message.includes('Sending 2-game') && t.kind==='info'));
  assert(auxToasts.some(t=>t.message.includes('2-game order placed') && t.kind==='success'));
  aux.S.cfg.targetProfit = 50;
  aux.SB.rebetStake = () => 12;
  assert.equal(await aux.SB.apiOrder('home', {rebet:true}), true);
  const combinedOdds = sentPick.reduce((product, leg) => product * Number(leg.odds), 1);
  assert(sentStake * (combinedOdds - 1) <= 50, 'combined net profit respects the cap');
  aux.S.cfg.minStake = 100;
  assert.equal(await aux.SB.apiOrder('home', {rebet:true}), false, 'minimum stake cannot override profit cap');
  aux.S.cfg.minStake = 0;
  aux.S.cfg.targetProfit = 7000;
  aux.SB.apiAuxSelection=async()=>null;
  sentPick=null;
  aux.SB.rebetStake=()=>12;
  assert.equal(await aux.SB.apiOrder('home',{rebet:true}),false,'unavailable aux blocks a changed bet by default');
  assert.equal(sentPick,null,'blocked order is not transmitted');
  assert(auxToasts.some(t=>t.message.includes('Aux unavailable') && t.message.includes('not sent') && t.kind==='warning'));
  aux.S.cfg.auxFallbackSingle=true;
  assert.equal(await aux.SB.apiOrder('home',{rebet:true}),true,'unavailable aux sends the active game alone');
  assert.equal(sentPick.eventId,mainPick.eventId,'fallback order contains only the active game');
  assert(auxToasts.some(t=>t.message.includes('Aux unavailable') && t.kind==='warning'));
  assert(auxToasts.some(t=>t.message.includes('Sending 1-game') && t.kind==='info'));
  aux.SB.savedAuxPick=async()=>{throw Error('storage unavailable');};
  sentPick=null;
  assert.equal(await aux.SB.apiOrder('home',{rebet:true}),true,'aux setting read error also sends the active game');
  assert.equal(sentPick.eventId,mainPick.eventId);
  assert(auxToasts.some(t=>t.message.includes('Aux unavailable') && t.kind==='warning'));

  const sentNotice=harness(async()=>({status:200,text:async()=>JSON.stringify({bizCode:10000,data:{orderId:'mock'}})}));
  const sentToasts=[];sentNotice.SB.toast=(message,kind)=>sentToasts.push({message,kind});
  sentNotice.SB.apiEncrypt=async()=>'';
  sentNotice.SB.apiDecrypt=async(_key,text)=>text;
  const sentResult=await sentNotice.SB.apiTransmitOrder('home',[mainPick,otherPick],12,{key:new Uint8Array(16),transId:'mock'});
  assert.equal(sentResult.ok,true);
  assert(Number.isFinite(sentResult.responseMs),'order transport records endpoint response time');
  assert(sentToasts.some(t=>t.message.includes('2-game order sent') && t.kind==='info'));

  const auxLookup=harness(async url=>{
    if(url.includes('factsCenter/event?')) return {json:async()=>({bizCode:10000,data:{eventId:'sr:match:7654321',sport:{id:'sr:sport:1'},markets:[{id:'1',desc:'Match Result',product:1,outcomes:[{id:'home',desc:'Home',odds:'1.70'},{id:'away',desc:'Away',odds:'2.10'}]}]}})};
    throw Error('unexpected fetch: '+url);
  });
  const auxDesc={eventId:'sr:match:7654321',marketTitle:'Match Result',marketKey:'market-1',label:'Away',marketId:'1',outcomeId:'away'};
  const liveAux=await auxLookup.SB.apiAuxSelection(auxDesc);
  assert.equal(liveAux.outcomeId,'away','saved aux resolves the exact outcome on its own game');
  assert.equal(liveAux.odds,'2.10','aux odds are refreshed before the combined order');
  assert.equal(await auxLookup.SB.apiAuxSelection({...auxDesc,outcomeId:'removed'}),null,'removed aux outcome fails closed');

  const prematchCalls=[];
  const prematch=harness(async url=>{
    prematchCalls.push(url);
    if(url.includes('productId=3')) return {json:async()=>({bizCode:10000,data:{eventId:'sr:match:7654321',sport:{id:'sr:sport:1'},markets:[{id:'1',desc:'Match Result',outcomes:[{id:'away',desc:'Away',odds:'2.20'}]}]}})};
    return {json:async()=>({bizCode:10001,data:null})};
  });
  const prematchAux=await prematch.SB.apiAuxSelection({...auxDesc,marketId:undefined,outcomeId:undefined});
  assert.equal(prematchAux.outcomeId,'away','pre-match aux resolves its saved single outcome');
  assert.equal(prematchAux.product,3,'pre-match aux uses the event product in the ticket');
  assert(prematchCalls.some(url=>url.includes('productId=3')),'pre-match feed was queried');

  const sequential=harness(async()=>{throw Error('unexpected fetch');});
  sequential.S.cfg.rebetEnabled=true;
  sequential.S.cfg.maxRebets=2;
  sequential.S.balanceKnown=true;
  sequential.S.balance=100;
  let running=0, peak=0, calls=0;
  const gates=[deferred(),deferred()];
  sequential.SB.apiOrder=async()=>{ const i=calls++; running++; peak=Math.max(peak,running); await gates[i].promise; running--; return true; };
  const sequence=sequential.SB.apiRebetCycle('away','sr:match:1234567');
  assert.equal(calls,1,'first rebet begins');
  assert.equal(sequential.S._rebetRunning,true);
  await sequential.SB.apiRebetCycle('away','sr:match:1234567');
  assert.equal(calls,1,'second cycle is rejected');
  gates[0].resolve(); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,2,'second order begins after first resolves');
  assert.equal(peak,1,'orders never overlap');
  gates[1].resolve(); await sequence;
  assert.equal(sequential.S.rebetCount,2);
  assert.equal(sequential.S._rebetRunning,false);
  const source=fs.readFileSync(path.join(ROOT,'extensions/sportly/sportybet-fast-bet/content.js'),'utf8');
  const code=source.slice(source.indexOf('  const recentGoalSignals'),source.indexOf('  async function onGoalAlert'));
  const ctx={location:{pathname:'/match/1'},normName:s=>s.toLowerCase()};vm.createContext(ctx);
  vm.runInContext(code+'\nthis.check=duplicateGoalSignal;',ctx);
  const signal={home:'Kosovo',away:'Israel',score:'0-1',source:'betano'};
  assert.equal(ctx.check(signal),false);assert.equal(ctx.check(signal),true);
  assert.equal(ctx.check({...signal,score:'0-2'}),false);
  assert.equal(ctx.check({...signal,source:'betano-sim'}),false);
  console.log('PASS: shared/cached sessions, key rotation, concurrent order guard, timing, uncertain session invalidation, navigation guard, goal deduplication');
})().catch(e=>{console.error(e);process.exitCode=1;});
