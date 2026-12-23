/* Crypto practice desk — shared logic for the page, the PC bot and the tests.
   Pure functions only: no page, no network, no storage. Pretend pesos, never a real order. */
((root,make)=>{if(typeof module==='object'&&module.exports)module.exports=make();else root.Core=make()})(typeof self!=='undefined'?self:globalThis,()=>{
'use strict';
const HOUR=3600000,DAY=24*HOUR;
const REFRESH=120000,   // normal price refresh: every 2 minutes
      MINGAP=30000,     // never ask CoinGecko more than once per 30 s
      STALE=300000;     // the bot won't trade on prices older than this
const ID_RE=/^[a-z0-9][a-z0-9-]{0,80}$/;
const POP=[['bitcoin','Bitcoin','BTC'],['ethereum','Ethereum','ETH'],['solana','Solana','SOL'],['ripple','XRP','XRP'],['binancecoin','BNB','BNB'],['dogecoin','Dogecoin','DOGE'],['cardano','Cardano','ADA'],['tron','TRON','TRX'],['chainlink','Chainlink','LINK'],['avalanche-2','Avalanche','AVAX'],['the-open-network','Toncoin','TON'],['shiba-inu','Shiba Inu','SHIB'],['polkadot','Polkadot','DOT'],['litecoin','Litecoin','LTC'],['tether','Tether','USDT']];
const DEF={startBalance:100000,watchlist:['bitcoin','ethereum','solana','ripple','dogecoin'],manual:{},fees:{fee:0.5,slip:0.1},bot:{on:false,rules:[]}};
const TYPES={dip:'Buy the dip',trend:'Follow the trend',schedule:'Fixed schedule',grid:'Grid',predict:'Predict'};

/* ---------- small helpers ---------- */
function clone(o){return JSON.parse(JSON.stringify(o))}
function num(v){const n=typeof v==='string'?parseFloat(v):v;return typeof n==='number'&&isFinite(n)?n:null}
function php(n){if(n==null||!isFinite(n))return '—';const a=Math.abs(n),d=a>=1||a===0?2:a>=0.01?4:8;return new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP',minimumFractionDigits:d,maximumFractionDigits:d}).format(n)}
function fq(n){return (+n).toLocaleString('en-PH',{maximumFractionDigits:8})}
function pc(n){return (+n).toLocaleString('en-PH',{maximumFractionDigits:2})+'%'}
function newId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,8)}
function meta(id,prices){const p=prices?.[id];if(p)return{name:p.name||id,sym:(p.sym||'').toUpperCase()};const q=POP.find(x=>x[0]===id);return q?{name:q[1],sym:q[2]}:{name:id,sym:''}}
function priceOf(id,S){const p=S.prices?.[id]?.price;if(p>0)return{v:p,live:true};const m=num(S.profile.manual?.[id]);return m>0?{v:m,live:false}:{v:null,live:false}}

/* ---------- trading costs ---------- */
// A buy fills a little above the price and a sell a little below it (slip), then the fee is taken.
function feesOf(profile){const f=profile?.fees||DEF.fees;return{fee:num(f.fee)??DEF.fees.fee,slip:num(f.slip)??DEF.fees.slip}}
// `spend` is everything that leaves your cash, fee included.
function buySpend(spend,p,f){const price=p*(1+f.slip/100),qty=spend/(price*(1+f.fee/100));return{qty,price,total:spend,fee:spend-qty*price}}
function buyQty(qty,p,f){const price=p*(1+f.slip/100),fee=qty*price*f.fee/100;return{qty,price,total:qty*price+fee,fee}}
function sellQty(qty,p,f){const price=p*(1-f.slip/100),fee=qty*price*f.fee/100;return{qty,price,total:qty*price-fee,fee}}
// How far the price must rise, as a fraction, before a buy and a sell break even.
function roundTrip(f){return (1+f.slip/100)*(1+f.fee/100)/((1-f.slip/100)*(1-f.fee/100))-1}

/* ---------- ledger ---------- */
// Coins sold without a matching buy (say, the buy was deleted) earn nothing: no cash, no profit. `over` counts them per coin.
// Trade totals already include fees, so profit here is always after fees.
function ledger(S,trades=S.trades){
 const t=[...trades].sort((a,b)=>a.at-b.at);
 let cash=num(S.profile.startBalance)??0,wins=0,sells=0,realized=0,fees=0;const pos={},real={},over={};
 for(const x of t){const p=pos[x.coin]||(pos[x.coin]={qty:0,cost:0});fees+=x.fee||0;
  if(x.side==='buy'){cash-=x.total;p.qty+=x.qty;p.cost+=x.total}
  else{const avg=p.qty>0?p.cost/p.qty:0,q=Math.min(x.qty,p.qty),extra=x.qty-q,got=extra>x.qty*1e-9?x.total*q/x.qty:x.total,r=got-avg*q;if(got!==x.total)over[x.coin]=(over[x.coin]||0)+extra;cash+=got;p.cost-=avg*q;p.qty-=q;if(p.qty<1e-12){p.qty=0;p.cost=0}if(!(q>0))continue;real[x.id]=r;realized+=r;sells++;if(r>0.004)wins++}}
 let mkt=0,open=0,missing=false;
 for(const [id,p] of Object.entries(pos)){if(p.qty<=0)continue;const pr=priceOf(id,S).v;if(pr==null){missing=true;mkt+=p.cost;continue}mkt+=p.qty*pr;open+=p.qty*pr-p.cost}
 return{cash,pos,real,over,wins,sells,realized,mkt,open,missing,fees,total:cash+mkt};
}
// True when deleting this trade would leave a later sell with no coins behind it.
function neededBySell(S,t){return t.side==='buy'&&(ledger(S,S.trades.filter(x=>x.id!==t.id)).over[t.coin]||0)>(ledger(S).over[t.coin]||0)+t.qty*1e-9}
function held(S){return Object.entries(ledger(S).pos).filter(([,p])=>p.qty>0).map(([id])=>id)}
function wanted(S){return [...new Set([...(S.profile.watchlist||[]),...held(S),...(S.profile.bot?.rules||[]).map(r=>r.coin)])].sort()}
function botActive(profile){const B=profile.bot;return !!B?.on&&B.rules.some(r=>!r.off)}

/* ---------- checking saved data ---------- */
function validTrade(x){return !!x&&typeof x==='object'&&typeof x.id==='string'&&x.id.length<=64&&typeof x.coin==='string'&&ID_RE.test(x.coin)&&(x.side==='buy'||x.side==='sell')&&num(x.qty)>0&&num(x.price)>0&&num(x.total)>0&&num(x.at)>0}
function cleanTrade(x){return{id:x.id,coin:x.coin,name:typeof x.name==='string'?x.name.slice(0,100):x.coin,side:x.side,qty:+x.qty,price:+x.price,total:+x.total,...(num(x.fee)>0?{fee:num(x.fee)}:{}),at:+x.at,why:typeof x.why==='string'?x.why.slice(0,2000):'',outcome:typeof x.outcome==='string'?x.outcome.slice(0,4000):'',src:x.src==='manual'?'manual':'live',...(x.bot===true?{bot:true,rule:typeof x.rule==='string'?x.rule.slice(0,64):''}:{})}}
function cleanTrades(a){return Array.isArray(a)?a.filter(validTrade).map(cleanTrade):[]}

// What is wrong with a rule's settings, in words for the form. Empty when it is fine.
function ruleError(r){
 const between=(v,lo,hi)=>v!=null&&v>lo&&v<hi,whole=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi;
 if(!TYPES[r.type])return 'Pick a strategy.';
 if(typeof r.coin!=='string'||!ID_RE.test(r.coin))return 'Add a coin to your watchlist first.';
 if(r.type!=='grid'&&!(r.amt>0))return 'Enter how many pesos the bot buys each time.';
 if(r.type==='dip'){
  if(!between(r.drop,0,100))return 'Enter a drop between 0 and 100%.';
  if(!(r.rise>0))return 'Enter how much it should be up before the bot sells.';
 }
 if(r.type==='trend'&&!(whole(r.fast,2,500)&&whole(r.slow,3,500)&&r.fast<r.slow))return 'Use whole hours up to 500, with the short average shorter than the long one.';
 if(r.type==='schedule'){
  if(r.every!=='day'&&r.every!=='week')return 'Pick daily or weekly.';
  if(!(r.limit>=r.amt))return 'Enter a spending limit that covers at least one buy.';
 }
 if(r.type==='grid'){
  if(!(r.lo>0&&r.top>r.lo))return 'Enter a range where the top price is above the bottom price.';
  if(!whole(r.steps,2,30))return 'Use between 2 and 30 steps.';
  if(!(r.limit>0))return 'Enter a spending limit for the grid.';
 }
 if(r.type==='predict'&&!(r.conf>=50&&r.conf<100))return 'Enter a chance from 50 to 99%.';
 if(!(r.stop>=0&&r.stop<100))return 'Leave stop-loss blank, or enter a number under 100.';
 return '';
}
// The price gap between two grid steps, as a percent at the top of the range, where it is tightest.
function gridGap(r){const s=(r.top-r.lo)/r.steps;return s/(r.top-s)*100}
// A rule's settings without what it has bought or seen so far.
function freshRule(r){
 const b={id:r.id,type:r.type||'dip',coin:r.coin,off:r.off===true,stop:num(r.stop)??0,short:false};
 if(b.type==='grid')return{...b,lo:num(r.lo),top:num(r.top),steps:num(r.steps),limit:num(r.limit),lots:[],last:null,stopped:false};
 b.amt=num(r.amt);
 if(b.type==='schedule')return{...b,stop:0,every:r.every,limit:num(r.limit),spent:0,next:null};
 Object.assign(b,{qty:0,entry:null});
 if(b.type==='trend')return{...b,fast:num(r.fast),slow:num(r.slow),above:null,lastH:null};
 if(b.type==='predict')return{...b,conf:num(r.conf),since:null,lastH:null};
 return{...b,drop:num(r.drop),rise:num(r.rise),hi:null};
}
// Rules saved before strategies existed have no type: they are all "buy the dip".
function cleanRule(r){
 if(!r||typeof r!=='object'||typeof r.id!=='string')return null;
 const o=freshRule({...r,id:r.id.slice(0,64)});if(ruleError(o))return null;
 const pos=v=>num(v)>0?num(v):null;
 o.short=r.short===true;
 if(o.type==='grid'){
  const seen=new Set();
  if(Array.isArray(r.lots))for(const l of r.lots)if(Number.isInteger(l?.i)&&l.i>=0&&l.i<o.steps&&num(l.qty)>0&&!seen.has(l.i)){seen.add(l.i);o.lots.push({i:l.i,qty:num(l.qty)})}
  o.last=pos(r.last);o.stopped=r.stopped===true&&o.off;return o;
 }
 if(o.type==='schedule'){o.spent=pos(r.spent)??0;o.next=pos(r.next);return o}
 if(pos(r.qty)&&pos(r.entry)){o.qty=num(r.qty);o.entry=num(r.entry)}
 if(o.type==='dip')o.hi=pos(r.hi);
 else{o.lastH=pos(r.lastH);if(o.type==='trend')o.above=typeof r.above==='boolean'?r.above:null;else o.since=o.qty?pos(r.since):null}
 return o;
}
function cleanProfile(p){
 const o=clone(DEF);if(!p||typeof p!=='object')return o;
 const sb=num(p.startBalance);if(sb!=null&&sb>=0)o.startBalance=sb;
 if(Array.isArray(p.watchlist))o.watchlist=[...new Set(p.watchlist.filter(x=>typeof x==='string'&&ID_RE.test(x)))].slice(0,100);
 if(p.manual&&typeof p.manual==='object')for(const [k,v] of Object.entries(p.manual))if(ID_RE.test(k)&&num(v)>0)o.manual[k]=num(v);
 if(p.fees&&typeof p.fees==='object')for(const k of ['fee','slip']){const v=num(p.fees[k]);if(v!=null&&v>=0&&v<=10)o.fees[k]=v}
 if(p.bot&&typeof p.bot==='object'){o.bot.on=p.bot.on===true;if(Array.isArray(p.bot.rules))o.bot.rules=p.bot.rules.map(cleanRule).filter(Boolean).slice(0,50)}
 return o;
}

/* ---------- strategies ---------- */
// Each takes a rule and one moment c={p,at,cash,held,sig,fees}, updates the rule, and returns the trades to make.
const none=[];
function rulePos(r){return r.type==='grid'?r.lots.reduce((s,l)=>s+l.qty,0):r.qty||0}
function forget(r){r.qty=0;r.entry=null;r.short=false;if(r.type==='dip')r.hi=null;if(r.type==='predict')r.since=null}
function sellAll(r,c,why){const q=Math.min(r.qty,c.held);forget(r);return[{act:'sell',...sellQty(q,c.p,c.fees),why}]}
function buyIn(r,c,why){const f=buySpend(r.amt,c.p,c.fees);r.short=false;r.qty=f.qty;r.entry=f.price;return[{act:'buy',...f,why}]}
function broke(r,c,amt){return r.short=c.cash+1e-6<amt}
function move(r,c){return(c.p/r.entry-1)*100}
function stopHit(r,c){return r.stop>0&&move(r,c)<=-r.stop}
function stopWhy(r,c){return 'down '+pc(-move(r,c))+' from the bot’s buy price, past your '+pc(r.stop)+' stop-loss'}
// Trend and predict act once for each new hourly signal.
function newHour(r,c){if(!c.sig||c.sig.h<=r.lastH)return false;r.lastH=c.sig.h;return true}

const STEP={
 dip(r,c){
  const p=c.p;
  if(r.qty>0){
   if(!(Math.min(r.qty,c.held)>1e-12)){forget(r);r.hi=p;return none}
   const ch=move(r,c);
   if(ch>=r.rise||stopHit(r,c)){const t=sellAll(r,c,ch>=r.rise?'up '+pc(ch)+' from the bot’s buy price, reaching your +'+pc(r.rise)+' target':stopWhy(r,c));r.hi=p;return t}
   return none;
  }
  r.hi=Math.max(r.hi>0?r.hi:p,p);
  const dd=(1-p/r.hi)*100;
  if(dd<r.drop){r.short=false;return none}
  if(broke(r,c,r.amt))return none;
  const hi=r.hi;r.hi=null;
  return buyIn(r,c,'down '+pc(dd)+' from its recent high of '+php(hi)+', past your '+pc(r.drop)+' drop');
 },
 trend(r,c){
  const prevH=r.lastH;let was=r.above;
  const fresh=newHour(r,c);
  if(fresh){if(c.sig.h-prevH>6*HOUR)was=null;r.above=c.sig.above} // after a long break, wait for a new cross
  if(r.qty>0){
   if(!(Math.min(r.qty,c.held)>1e-12)){forget(r);return none}
   if(stopHit(r,c))return sellAll(r,c,stopWhy(r,c));
   if(fresh&&!r.above)return sellAll(r,c,'losing its trend: the '+r.fast+'-hour average fell below the '+r.slow+'-hour average');
   return none;
  }
  if(!r.above){r.short=false;return none}
  if(!(fresh&&was===false)&&!r.short)return none;
  if(broke(r,c,r.amt))return none;
  return buyIn(r,c,'trending up: the '+r.fast+'-hour average rose above the '+r.slow+'-hour average');
 },
 schedule(r,c){
  if(r.next&&c.at<r.next)return none;
  if(r.spent+r.amt>r.limit+1e-6){r.short=false;return none}
  if(broke(r,c,r.amt))return none;
  const f=buySpend(r.amt,c.p,c.fees);r.spent+=r.amt;r.next=c.at+(r.every==='week'?7:1)*DAY;
  return[{act:'buy',...f,why:'due for its '+(r.every==='week'?'weekly':'daily')+' buy, '+php(r.spent)+' of your '+php(r.limit)+' limit'}];
 },
 grid(r,c){
  const p=c.p,gap=(r.top-r.lo)/r.steps,level=i=>r.lo+gap*i,out=[],last=r.last;let cash=c.cash,left=c.held;
  r.last=p;r.short=false;
  r.lots=r.lots.map(l=>{const qty=Math.min(l.qty,left);left-=qty;return{i:l.i,qty}}).filter(l=>l.qty>1e-12); // coins you sold by hand are gone
  if(r.stop>0&&p<=r.lo*(1-r.stop/100)){
   const q=rulePos(r);r.lots=[];r.off=true;r.stopped=true;
   return q>0?[{act:'sell',...sellQty(q,p,c.fees),why:'more than '+pc(r.stop)+' below your range, so the grid sold everything and stopped'}]:none;
  }
  r.lots=r.lots.filter(l=>{if(p<level(l.i+1)*(1-1e-12))return true;const f=sellQty(l.qty,p,c.fees);cash+=f.total;out.push({act:'sell',...f,why:'at or above the '+php(level(l.i+1))+' grid step'});return false});
  if(last>0)for(let i=r.steps-1;i>=0;i--){
   if(!(last>level(i)&&p<=level(i))||r.lots.some(l=>l.i===i))continue;
   const amt=r.limit/r.steps;if(cash+1e-6<amt){r.short=true;continue}
   const f=buySpend(amt,p,c.fees);cash-=amt;r.lots.push({i,qty:f.qty});
   out.push({act:'buy',...f,why:'down to the '+php(level(i))+' grid step'});
  }
  return out;
 },
 predict(r,c){
  const fresh=newHour(r,c),ch=fresh?c.sig.prob*100:null;
  if(r.qty>0){
   if(!(Math.min(r.qty,c.held)>1e-12)){forget(r);return none}
   if(stopHit(r,c))return sellAll(r,c,stopWhy(r,c));
   // The estimate looks 24 hours ahead, so give it that long before acting on a new one.
   if(fresh&&ch<50&&c.at-r.since>=DAY)return sellAll(r,c,'less promising: its estimated chance of a rise fell to '+pc(ch));
   return none;
  }
  if(!fresh)return none;
  if(ch<r.conf){r.short=false;return none}
  if(broke(r,c,r.amt))return none;
  r.since=c.at;
  return buyIn(r,c,'given a '+pc(ch)+' estimated chance of rising within 24 hours, at or above your '+pc(r.conf)+' setting');
 }
};
function step(r,c){return r.off?none:STEP[r.type](r,c)}

// One pass over every rule at the latest prices. Changes S; returns the trades made and whether anything needs saving.
function runTick(S,{sigs={},now=Date.now()}={}){
 const B=S.profile.bot,made=[];let changed=false;
 if(!B?.on||!B.rules?.length)return{made,changed};
 const L=ledger(S),hq={},fees=feesOf(S.profile);let cash=L.cash;
 for(const [k,v] of Object.entries(L.pos))hq[k]=v.qty;
 for(const r of B.rules){
  if(r.off)continue;const p=S.prices[r.coin]?.price;if(!(p>0))continue;
  const before=JSON.stringify(r),m=meta(r.coin,S.prices);
  for(const a of step(r,{p,at:now,cash,held:hq[r.coin]||0,sig:sigs[r.id],fees})){
   if(a.act==='buy'){cash-=a.total;hq[r.coin]=(hq[r.coin]||0)+a.qty}else{cash+=a.total;hq[r.coin]=(hq[r.coin]||0)-a.qty}
   made.push({id:newId(),coin:r.coin,name:m.name,side:a.act,qty:a.qty,price:a.price,total:a.total,...(a.fee>0?{fee:a.fee}:{}),at:now,why:'Bot rule: '+m.name+' was '+a.why+'.',outcome:'',src:'live',bot:true,rule:r.id});
  }
  if(JSON.stringify(r)!==before)changed=true;
 }
 if(made.length){S.trades=S.trades.concat(made);changed=true}
 return{made,changed};
}

/* ---------- hourly history ---------- */
// CoinGecko sends points at uneven times. Keep the first one in each hour, so a finished bar never changes, and carry the price over any gap.
function toBars(prices,volumes){
 const first=a=>{const m=new Map();for(const x of Array.isArray(a)?a:[])if(Array.isArray(x)&&num(x[0])>0&&num(x[1])>0){const h=Math.floor(x[0]/HOUR);if(!m.has(h))m.set(h,+x[1])}return m};
 const P=first(prices),V=first(volumes),b={ts:[],p:[],v:[]};if(!P.size)return b;
 const hs=[...P.keys()].sort((x,y)=>x-y);let p=0,v=0;
 for(let h=hs[0];h<=hs[hs.length-1];h++){p=P.get(h)??p;v=V.get(h)??v;b.ts.push(h*HOUR);b.p.push(p);b.v.push(v)}
 return b;
}
function mean(a,from,to){let s=0;for(let i=from;i<to;i++)s+=a[i];return s/(to-from)}
function isAbove(p,t,fast,slow){return t+1<slow?null:mean(p,t+1-fast,t+1)>mean(p,t+1-slow,t+1)}

/* ---------- predictor ---------- */
const AHEAD=24,       // hours the estimate looks ahead
      WARM=168,       // hours needed before the first set of inputs
      MIN_TRAIN=720,  // hours of examples needed before it may predict
      REFIT=168,      // relearn every week in a backtest
      FIRST=WARM+MIN_TRAIN+AHEAD;
// What the model sees at hour t. Uses nothing after t.
function inputs(b,t){
 const {p,v}=b,ch=n=>p[t]/p[t-n]-1;
 let up=0,dn=0;for(let i=t-13;i<=t;i++){const d=p[i]-p[i-1];if(d>0)up+=d;else dn-=d}
 let s=0,s2=0;for(let i=t-23;i<=t;i++){const r=p[i]/p[i-1]-1;s+=r;s2+=r*r}
 return[ch(1),ch(6),ch(24),ch(72),p[t]/mean(p,t-23,t+1)-1,p[t]/mean(p,t-167,t+1)-1,up+dn>0?up/(up+dn):.5,Math.sqrt(Math.max(0,s2/24-(s/24)**2)),v[t]>0&&v[t-24]>0?Math.log(v[t]/v[t-24]):0];
}
function rose(p,t,cost){return p[t+AHEAD]/p[t]-1>cost?1:0}
// Logistic regression on every hour whose outcome is already known at hour t.
function train(X,p,t,cost){
 const from=WARM,to=t-AHEAD+1,n=to-from,k=X[from].length,mu=Array(k).fill(0),sd=Array(k).fill(0);
 for(let i=from;i<to;i++)for(let j=0;j<k;j++)mu[j]+=X[i][j]/n;
 for(let i=from;i<to;i++)for(let j=0;j<k;j++)sd[j]+=(X[i][j]-mu[j])**2/n;
 for(let j=0;j<k;j++)sd[j]=Math.sqrt(sd[j])||1;
 const z=x=>x.map((v,j)=>Math.max(-4,Math.min(4,(v-mu[j])/sd[j]))),Z=[],Y=[];let ups=0;
 for(let i=from;i<to;i++){Z.push(z(X[i]));const y=rose(p,i,cost);Y.push(y);ups+=y}
 const base=(ups+1)/(n+2),w=Array(k).fill(0);let w0=Math.log(base/(1-base));
 const prob=q=>{let s=w0;for(let j=0;j<k;j++)s+=w[j]*q[j];return 1/(1+Math.exp(-s))};
 for(let it=0;it<200;it++){
  const g=Array(k).fill(0);let g0=0;
  for(let i=0;i<n;i++){const e=prob(Z[i])-Y[i];g0+=e;for(let j=0;j<k;j++)g[j]+=e*Z[i][j]}
  w0-=.4*g0/n;for(let j=0;j<k;j++)w[j]-=.4*(g[j]/n+.05*w[j]);
 }
 return x=>prob(z(x));
}
function allInputs(b){return b.p.map((_,t)=>t<WARM?null:inputs(b,t))}
// Chance of a rise at each hour from `start`, learning only from the hours before it.
function walkForward(b,cost,start){
 const X=allInputs(b),out=Array(b.p.length).fill(null);let model=null;
 for(let t=start;t<b.p.length;t++){if((t-start)%REFIT===0)model=train(X,b.p,t,cost);out[t]=model(X[t])}
 return out;
}
function reportCard(p,probs,cost,start){
 let n=0,right=0,ups=0;
 for(let t=start;t+AHEAD<p.length;t++){const y=rose(p,t,cost);n++;ups+=y;if((probs[t]>=.5?1:0)===y)right++}
 if(n<AHEAD*7)return null;
 const acc=right/n,guess=Math.max(ups,n-ups)/n,days=n/24;
 // Hours in the same day share most of their outcome, so count days, not hours, when judging luck.
 const luck=2*Math.sqrt(Math.max(guess*(1-guess),.01)/days);
 return{acc,guess,days:Math.round(days),luck,better:acc>guess+luck,ups:ups/n};
}

// The latest hourly signal for one rule, or {none:why}. `cache` keeps trained models between calls.
function signal(r,b,fees,now=Date.now(),cache){
 if(r.type!=='trend'&&r.type!=='predict')return null;
 const t=b?b.p.length-1:-1;
 if(t<0||now-b.ts[t]>3*HOUR)return{none:'wait'};
 if(r.type==='trend'){const above=isAbove(b.p,t,r.fast,r.slow);return above==null?{none:'short'}:{h:b.ts[t],above}}
 if(t<FIRST)return{none:'short'};
 const cost=roundTrip(fees),key=[r.coin,b.ts[t],b.p[t],cost].join('|');
 let prob=cache?.get(key);
 if(prob==null){const X=allInputs(b);prob=train(X,b.p,t,cost)(X[t]);if(cache){if(cache.size>200)cache.clear();cache.set(key,prob)}}
 return{h:b.ts[t],prob};
}
function signals(profile,hist,now,cache){const o={},f=feesOf(profile);for(const r of profile.bot?.rules||[]){const s=signal(r,hist[r.coin],f,now,cache);if(s)o[r.id]=s}return o}
// Signals the bot may act on: those with a real reading.
function usable(sigs){return Object.fromEntries(Object.entries(sigs).filter(([,s])=>!s.none))}
// Coins whose hourly history is needed and doesn't cover this hour yet.
function needHistory(profile,hist,now=Date.now()){
 if(!profile.bot?.on)return[];
 return[...new Set(profile.bot.rules.filter(r=>!r.off&&(r.type==='trend'||r.type==='predict')).map(r=>r.coin))].filter(c=>{const b=hist[c];return !b?.ts.length||b.ts[b.ts.length-1]<Math.floor(now/HOUR)*HOUR});
}

/* ---------- backtest ---------- */
function backtest(b,rule,fees,days){
 const n=b.p.length,cost=roundTrip(fees);let start=Math.max(0,n-Math.round(days*24)),probs=null;
 if(rule.type==='predict'){start=Math.max(start,FIRST);if(n-start<48)return{tooShort:true};probs=walkForward(b,cost,start)}
 if(n-start<3)return{tooShort:true};
 const r=freshRule({...rule,off:false}),p=b.p.slice(start),ts=b.ts.slice(start),tr=[],worth=[];
 let flow=0,qty=0,basis=0,wins=0,sells=0,spent=0,costs=0;
 for(let i=0;i<p.length;i++){
  const t=start+i,sig=rule.type==='trend'?{h:b.ts[t],above:isAbove(b.p,t,r.fast,r.slow)}:probs?{h:b.ts[t],prob:probs[t]}:null;
  for(const a of step(r,{p:p[i],at:ts[i],cash:Infinity,held:qty,sig:sig?.above===null?null:sig,fees})){
   costs+=a.fee+a.qty*Math.abs(a.price-p[i]);tr.push({i,side:a.act,p:p[i]});
   if(a.act==='buy'){flow-=a.total;spent+=a.total;qty+=a.qty;basis+=a.total}
   else{const c=basis*a.qty/qty,g=a.total-c;flow+=a.total;basis-=c;qty-=a.qty;if(qty<1e-12){qty=0;basis=0}sells++;if(g>0.004)wins++}
  }
  worth.push(flow+qty*p[i]);
 }
 // The money at stake: the rule's own limit, or what a schedule actually spent in this period.
 const money=rule.type==='schedule'?spent:rule.type==='grid'?rule.limit:rule.amt;
 let peak=0,drop=0;for(const w of worth){peak=Math.max(peak,w);if(money+peak>0)drop=Math.max(drop,(peak-w)/(money+peak))}
 const last=p[p.length-1],hold=money>0?buySpend(money,p[0],fees).qty*last-money:0;
 return{p,ts,tr,bot:worth[worth.length-1],hold,money,costs,drop:drop*100,wins,sells,buys:tr.filter(t=>t.side==='buy').length,holding:qty>0,stopped:r.stopped===true,days:p.length/24,report:probs?reportCard(b.p,probs,cost,start):null};
}

/* ---------- CoinGecko ---------- */
const API='https://api.coingecko.com/api/v3/coins/';
function pricesUrl(ids){return API+'markets?'+new URLSearchParams({vs_currency:'php',ids:ids.join(','),order:'market_cap_desc',per_page:String(Math.min(250,Math.max(ids.length,10))),page:'1',sparkline:'true',price_change_percentage:'24h'})}
function historyUrl(coin){return API+encodeURIComponent(coin)+'/market_chart?'+new URLSearchParams({vs_currency:'php',days:'90'})}
function readPrices(rows){
 if(!Array.isArray(rows))throw new Error('bad answer');const o={};
 for(const x of rows){if(typeof x?.id!=='string'||!ID_RE.test(x.id))continue;const price=num(x.current_price);if(price==null)continue;
  o[x.id]={price,name:typeof x.name==='string'?x.name:x.id,sym:typeof x.symbol==='string'?x.symbol:'',ch:num(x.price_change_percentage_24h_in_currency??x.price_change_percentage_24h),spark:Array.isArray(x.sparkline_in_7d?.price)?x.sparkline_in_7d.price.filter(v=>typeof v==='number'):null}}
 return o;
}

return{HOUR,DAY,REFRESH,MINGAP,STALE,ID_RE,POP,DEF,TYPES,FIRST,clone,num,php,fq,pc,newId,meta,priceOf,feesOf,buySpend,buyQty,sellQty,roundTrip,ledger,neededBySell,held,wanted,botActive,validTrade,cleanTrade,cleanTrades,ruleError,gridGap,freshRule,cleanRule,cleanProfile,rulePos,step,runTick,toBars,isAbove,walkForward,reportCard,signal,signals,usable,needHistory,backtest,pricesUrl,historyUrl,readPrices};
});
