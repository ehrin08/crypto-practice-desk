'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),C=require('../core.js');
const H=C.HOUR,D=C.DAY,FREE={fee:0,slip:0},T0=1700000000000-1700000000000%H;
const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<=e,`${a} is not close to ${b}`);
const rule=o=>C.freshRule({id:'r1',coin:'bitcoin',stop:0,...o});
const state=(rules,o={})=>({profile:C.cleanProfile({startBalance:100000,fees:o.fees||FREE,bot:{on:true,rules}}),trades:[],prices:{}});
function rnd(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function walk(n,seed,vol=.006){const r=rnd(seed),p=[100];for(let i=1;i<n;i++)p.push(p[i-1]*Math.exp(vol*(r()+r()+r()-1.5)*2));return p}
const bars=p=>({ts:p.map((_,i)=>T0+i*H),p,v:p.map(()=>1)});
// Plays prices through the real tick, one per hour.
function play(S,ps,sig){const all=[];ps.forEach((p,i)=>{S.prices.bitcoin={price:p,name:'Bitcoin',sym:'btc'};const now=T0+i*H;all.push(...C.runTick(S,{now,sigs:sig?{r1:sig(i,now)}:{}}).made)});return all}

// The bot's rule logic as it was before core.js existed.
function oldStep(r,p,cash,heldQty){
 if(r.qty>0){const q=Math.min(r.qty,heldQty);if(!(q>1e-12)){r.qty=0;r.entry=null;r.hi=p;r.short=false;return null}
  const ch=(p/r.entry-1)*100;if(ch>=r.rise||(r.stop>0&&ch<=-r.stop)){r.qty=0;r.entry=null;r.hi=p;return{act:'sell',qty:q}}return null}
 r.hi=Math.max(r.hi>0?r.hi:p,p);const dd=(1-p/r.hi)*100;
 if(dd>=r.drop){if(cash+1e-6<r.amt){r.short=true;return null}r.short=false;r.qty=r.amt/p;r.entry=p;r.hi=null;return{act:'buy',qty:r.qty}}
 if(r.short)r.short=false;return null;
}
test('with no fees, buy the dip trades exactly as the old bot did',()=>{
 let trades=0;
 for(let seed=1;seed<=20;seed++){
  const cfg={amt:1000,drop:3,rise:4,stop:5},a={...cfg,hi:null,qty:0,entry:null,short:false},b=rule({type:'dip',...cfg});let ha=0,hb=0;
  for(const p of walk(1500,seed)){const cash=seed%3?1e6:500*(p%4),x=oldStep(a,p,cash,ha),y=C.step(b,{p,at:0,cash,held:hb,fees:FREE})[0];
   assert.equal(y?.act,x?.act);if(x){trades++;near(y.qty,x.qty,1e-9);ha+=x.act==='buy'?x.qty:-x.qty;hb+=y.act==='buy'?y.qty:-y.qty}
   assert.equal(b.short,a.short);assert.equal(b.hi,a.hi)}
 }
 assert.ok(trades>100);
});
test('rules and backups from before strategies still load',()=>{
 const p=C.cleanProfile({startBalance:5000,watchlist:['bitcoin'],bot:{on:true,rules:[{id:'a',coin:'bitcoin',amt:1000,drop:5,rise:8,stop:10,off:false,hi:null,qty:.5,entry:2000,short:false}]}});
 const r=p.bot.rules[0];assert.equal(r.type,'dip');assert.equal(r.qty,.5);assert.equal(r.entry,2000);assert.deepEqual(p.fees,{fee:.5,slip:.1});
 const t={id:'t',coin:'bitcoin',side:'buy',qty:1,price:10,total:10,at:1};assert.ok(C.validTrade(t));assert.ok(!('fee' in C.cleanTrade(t)));
});
test('bad rules are dropped and every type survives a save',()=>{
 const good=[{type:'dip',amt:1,drop:5,rise:5},{type:'trend',amt:1,fast:12,slow:48},{type:'schedule',amt:1,every:'day',limit:5},{type:'grid',lo:90,top:110,steps:4,limit:400},{type:'predict',amt:1,conf:60}].map((r,i)=>({id:'g'+i,coin:'bitcoin',stop:0,...r}));
 const bad=[{type:'magic',amt:1},{type:'trend',amt:1,fast:48,slow:12},{type:'grid',lo:110,top:90,steps:4,limit:1},{type:'schedule',amt:10,every:'day',limit:5},{type:'predict',amt:1,conf:20},{type:'dip',amt:1,drop:5,rise:5,stop:100}].map((r,i)=>({id:'b'+i,coin:'bitcoin',stop:0,...r}));
 const p=C.cleanProfile({bot:{on:true,rules:[...good,...bad,null,'x']}});
 assert.deepEqual(p.bot.rules.map(r=>r.id),good.map(r=>r.id));
 assert.deepEqual(C.cleanProfile(JSON.parse(JSON.stringify(p))),p);
});
test('fees and slip are exact',()=>{
 const f={fee:1,slip:2},b=C.buySpend(1000,100,f);near(b.price,102);near(b.qty*102*1.01,1000);near(b.qty*b.price+b.fee,1000);
 const s=C.sellQty(2,100,f);near(s.price,98);near(s.fee,1.96);near(s.total,194.04);
 const q=C.buyQty(2,100,f);near(q.total,206.04);
 near(C.sellQty(b.qty,100*(1+C.roundTrip(f)),f).total,1000);
 const S=state([],{fees:f});S.trades=[{id:'1',coin:'bitcoin',side:'buy',at:1,...b},{id:'2',coin:'bitcoin',side:'sell',at:2,...C.sellQty(b.qty,100,f)}];
 const L=C.ledger(S);near(L.cash,S.profile.startBalance+L.realized);assert.ok(L.realized<0);assert.equal(L.wins,0);
});
test('dip: buys once, sells at target, respects cash and coins sold by hand',()=>{
 const S=state([rule({type:'dip',amt:1000,drop:5,rise:10})]);
 assert.deepEqual(play(S,[100,96,95,94,104,105]).map(t=>t.side),['buy','sell']);
 const P=state([rule({type:'dip',amt:1000,drop:5,rise:10})]);P.profile.startBalance=500;assert.equal(play(P,[100,90]).length,0);assert.equal(P.profile.bot.rules[0].short,true);
 const G=state([rule({type:'dip',amt:1000,drop:5,rise:10})]);play(G,[100,95]);G.trades=[];assert.equal(play(G,[120]).length,0);assert.equal(G.profile.bot.rules[0].qty,0);
});
test('trend: acts only on a new cross, once an hour, and waits again after a long break',()=>{
 const mk=()=>state([rule({type:'trend',amt:1000,fast:2,slow:4,stop:10})]);
 const up=a=>(i,now)=>({h:now,above:a[i]});
 assert.equal(play(mk(),[100,100],up([true,true])).length,0);
 assert.deepEqual(play(mk(),[100,100,100,100],up([false,true,true,false])).map(t=>t.side),['buy','sell']);
 const stop=play(mk(),[100,100,89,89],up([false,true,true,true]));assert.deepEqual(stop.map(t=>t.side),['buy','sell']);assert.match(stop[1].why,/stop-loss/);
 assert.equal(play(mk(),[100,100,100],(i)=>({h:T0,above:i>0})).length,0);
 assert.equal(play(mk(),[100,100],(i)=>({h:T0+i*50*H,above:i>0})).length,0);
});
test('schedule: buys on time, stops at its limit, and a missed buy happens once',()=>{
 const S=state([rule({type:'schedule',amt:100,every:'day',limit:350})]);
 const t=play(S,Array(24*10).fill(100));assert.equal(t.length,3);assert.equal(t[1].at-t[0].at,D);
 const M=state([rule({type:'schedule',amt:100,every:'day',limit:5000})]);M.prices.bitcoin={price:100};
 const n=[T0,T0+9*D,T0+9*D+H].map(now=>C.runTick(M,{now}).made.length);assert.deepEqual(n,[1,1,0]);
});
test('grid: one portion per step, never sells a portion twice, stays inside its limit',()=>{
 const g=()=>rule({type:'grid',lo:90,top:110,steps:4,limit:400,stop:5}); // buys at 90, 95, 100, 105
 const S=state([g()]);
 const t=play(S,[107,104,99,101,99,104,106,106]);
 assert.deepEqual(t.map(x=>x.side),['buy','buy','sell']);assert.equal(S.profile.bot.rules[0].lots.length,1);
 const X=state([g()]),x=play(X,[107,92,80]);assert.equal(x.filter(a=>a.side==='buy').length,3);
 const r=X.profile.bot.rules[0];assert.ok(r.off&&r.stopped);near(C.ledger(X).pos.bitcoin.qty,0);assert.equal(play(X,[92,107]).length,0);
 for(let seed=1;seed<30;seed++){const R=state([g()],{fees:{fee:.5,slip:.1}});for(const [i,p] of walk(800,seed,.02).entries()){R.prices.bitcoin={price:p};C.runTick(R,{now:T0+i*H});const L=C.ledger(R);assert.deepEqual(L.over,{});near(L.pos.bitcoin?.qty||0,C.rulePos(R.profile.bot.rules[0]),1e-7);assert.ok(R.profile.bot.rules[0].lots.length<=4)}}
});
test('predict: buys at the set chance, holds a day, then sells when the chance falls',()=>{
 const S=state([rule({type:'predict',amt:1000,conf:60})]);
 const t=play(S,Array(40).fill(100),(i,now)=>({h:now,prob:i<2?.55:i===2?.6:.4}));
 assert.deepEqual(t.map(x=>x.side),['buy','sell']);assert.equal(t[1].at-t[0].at,D);
});
test('two rules on one coin never sell each other’s coins or overspend',()=>{
 const S=state([rule({type:'dip',amt:700,drop:5,rise:5}),{...rule({type:'dip',amt:700,drop:5,rise:20}),id:'r2'}]);S.profile.startBalance=1000;
 play(S,[100,95]);assert.equal(S.trades.length,1);assert.ok(C.ledger(S).cash>=0);
});
test('a paused bot or rule does nothing',()=>{
 const S=state([{...rule({type:'schedule',amt:1,every:'day',limit:9}),off:true}]);assert.equal(play(S,[1,1]).length,0);
 S.profile.bot.rules[0].off=false;S.profile.bot.on=false;assert.equal(play(S,[1,1]).length,0);
});
test('hourly bars keep the first point of each hour and fill gaps',()=>{
 const b=C.toBars([[T0+5,10],[T0+60000,11],[T0+3*H+9,13],['x',1],[T0,-1]],[[T0+5,7]]);
 assert.deepEqual(b.p,[10,10,10,13]);assert.deepEqual(b.v,[7,7,7,7]);assert.deepEqual(b.ts,[0,1,2,3].map(i=>T0+i*H));
 assert.equal(C.toBars(null).p.length,0);
});
test('predictions never look at the future',()=>{
 const p=walk(1500,7),cut=1300,q=p.map((v,i)=>i>cut?v*(3+i%5):v);
 const a=C.walkForward(bars(p),.012,C.FIRST),b=C.walkForward(bars(q),.012,C.FIRST);
 for(let i=C.FIRST;i<=cut;i++)assert.equal(a[i],b[i]);assert.notEqual(a[1499],b[1499]);
 const live=C.signal(rule({type:'predict',amt:1,conf:60}),bars(p.slice(0,C.FIRST+1)),{fee:.5,slip:.1},T0+C.FIRST*H);
 near(live.prob,C.walkForward(bars(p),C.roundTrip({fee:.5,slip:.1}),C.FIRST)[C.FIRST],1e-12);
});
test('the report card finds a real pattern, and seldom claims one in random prices',()=>{
 const wave=Array.from({length:2160},(_,i)=>100*(1+.05*Math.sin(i/60*2*Math.PI)));
 assert.equal(C.backtest(bars(wave),rule({type:'predict',amt:1000,conf:60}),{fee:.1,slip:0},90).report.better,true);
 let claims=0;for(let s=1;s<=20;s++)if(C.backtest(bars(walk(2160,s*31)),rule({type:'predict',amt:1000,conf:60}),{fee:.5,slip:.1},90).report.better)claims++;
 assert.ok(claims<=1,claims+' of 20 random series looked predictable');
});
test('too little history gives no signal',()=>{
 const b=bars(walk(500,1)),now=T0+499*H;assert.equal(C.signal(rule({type:'predict',amt:1,conf:60}),b,FREE,now).none,'short');
 assert.equal(C.signal(rule({type:'trend',amt:1,fast:2,slow:9}),b,FREE,now+9*H).none,'wait');
 assert.equal(C.backtest(b,rule({type:'predict',amt:1,conf:60}),FREE,90).tooShort,true);
 assert.deepEqual(C.usable({a:{none:'wait'},b:{h:1}}),{b:{h:1}});
});
test('backtest: fees lower the result, and it agrees with the live tick',()=>{
 const p=walk(2000,5,.01),f={fee:.5,slip:.1};
 for(const r of [rule({type:'dip',amt:1000,drop:4,rise:5,stop:8}),rule({type:'trend',amt:1000,fast:12,slow:48,stop:5}),rule({type:'grid',lo:70,top:130,steps:10,limit:1000,stop:10}),rule({type:'schedule',amt:50,every:'week',limit:1000})]){
  const free=C.backtest(bars(p),r,FREE,90),paid=C.backtest(bars(p),r,f,90);
  assert.ok(paid.buys>0,r.type);assert.ok(paid.costs>0);near(free.costs,0);assert.ok(paid.bot<free.bot,r.type);assert.ok(paid.drop>=0&&paid.drop<=100);
  const S=state([C.clone(r)],{fees:f});S.profile.startBalance=1e7;const b=bars(p);
  p.forEach((v,i)=>{S.prices.bitcoin={price:v};C.runTick(S,{now:b.ts[i],sigs:C.usable(C.signals(S.profile,{bitcoin:{ts:b.ts.slice(0,i+1),p:p.slice(0,i+1),v:b.v}},b.ts[i]))})});
  near(C.ledger(S).total-1e7,paid.bot,1e-4);assert.equal(S.trades.length,paid.tr.length);
 }
});
test('needHistory asks only for active hourly rules that are behind',()=>{
 const S=state([rule({type:'trend',amt:1,fast:2,slow:9})]);assert.deepEqual(C.needHistory(S.profile,{},T0),['bitcoin']);
 assert.deepEqual(C.needHistory(S.profile,{bitcoin:{ts:[T0]}},T0+5),[]);assert.deepEqual(C.needHistory(S.profile,{bitcoin:{ts:[T0]}},T0+H),['bitcoin']);
 S.profile.bot.on=false;assert.deepEqual(C.needHistory(S.profile,{},T0),[]);
});
