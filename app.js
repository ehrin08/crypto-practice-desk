/* Crypto practice desk — standalone version.
   Practice only: pretend pesos, never connects to an exchange or wallet.
   Data lives in this browser's localStorage. Prices come from CoinGecko's free public API. */
(()=>{
'use strict';
const $=i=>document.getElementById(i);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const POP=[['bitcoin','Bitcoin','BTC'],['ethereum','Ethereum','ETH'],['solana','Solana','SOL'],['ripple','XRP','XRP'],['binancecoin','BNB','BNB'],['dogecoin','Dogecoin','DOGE'],['cardano','Cardano','ADA'],['tron','TRON','TRX'],['chainlink','Chainlink','LINK'],['avalanche-2','Avalanche','AVAX'],['the-open-network','Toncoin','TON'],['shiba-inu','Shiba Inu','SHIB'],['polkadot','Polkadot','DOT'],['litecoin','Litecoin','LTC'],['tether','Tether','USDT']];
const DEF={startBalance:100000,watchlist:['bitcoin','ethereum','solana','ripple','dogecoin'],manual:{},bot:{on:false,rules:[]}};
const LS='crypto-practice-desk-v1',LP='crypto-practice-desk-prices-v1';
const API='https://api.coingecko.com/api/v3/coins/markets',CHART='https://api.coingecko.com/api/v3/coins/';
const REFRESH=120000,   // normal refresh: every 2 minutes
      MINGAP=30000,     // never ask CoinGecko more than once per 30 s, even on button presses
      ID_RE=/^[a-z0-9][a-z0-9-]{0,80}$/;
const S={profile:clone(DEF),trades:[],prices:{}};
let editWL=false,tab='panel-markets',lastTotal=null,newTrade=null,newCoin=null;const flash={};const openNotes=new Set();
let ready=false,saveOk=true,pricesAt=0,nextAllowed=0,backoff=0,timer=null,inflight=null,wantIds='',botBusy=false,botLast='',btData=null,pendingBrm=null;const btCache={};

function replay(el,c){if(!el)return;el.classList.remove(c);void el.offsetWidth;el.classList.add(c)}
function clone(o){return JSON.parse(JSON.stringify(o))}
function num(v){const n=typeof v==='string'?parseFloat(v):v;return typeof n==='number'&&isFinite(n)?n:null}
function php(n){if(n==null||!isFinite(n))return '—';const a=Math.abs(n),d=a>=1||a===0?2:a>=0.01?4:8;return new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP',minimumFractionDigits:d,maximumFractionDigits:d}).format(n)}
function sgn(n){if(n==null||!isFinite(n))return '—';if(Math.abs(n)<0.005)n=0;return (n>0?'+':'')+new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP',minimumFractionDigits:2,maximumFractionDigits:2}).format(n)}
function cls(n){return n>0.004?'up':n<-0.004?'dn':''}
function fq(n){return (+n).toLocaleString('en-PH',{maximumFractionDigits:8})}
function pct(n){if(n==null||!isFinite(n))return '—';if(Math.abs(n)<0.005)return '0.00%';return (n>0?'+':'')+n.toFixed(2)+'%'}
function hm(t){return new Date(t).toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit'})}
function meta(id){const p=S.prices[id];if(p)return{name:p.name||id,sym:(p.sym||'').toUpperCase()};const q=POP.find(x=>x[0]===id);return q?{name:q[1],sym:q[2]}:{name:id,sym:''}}
function priceOf(id){const p=S.prices[id]?.price;if(p>0)return{v:p,live:true};const m=num(S.profile.manual?.[id]);return m>0?{v:m,live:false}:{v:null,live:false}}
function newId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,8)}

/* ---------- ledger ---------- */
// Coins sold without a matching buy (say, the buy was deleted) earn nothing: no cash, no profit. `over` counts them per coin.
function ledger(trades=S.trades){
 const t=[...trades].sort((a,b)=>a.at-b.at);
 let cash=num(S.profile.startBalance)??0,wins=0,sells=0,realized=0;const pos={},real={},over={};
 for(const x of t){const p=pos[x.coin]||(pos[x.coin]={qty:0,cost:0});
  if(x.side==='buy'){cash-=x.total;p.qty+=x.qty;p.cost+=x.total}
  else{const avg=p.qty>0?p.cost/p.qty:0,q=Math.min(x.qty,p.qty),extra=x.qty-q,got=extra>x.qty*1e-9?x.total*q/x.qty:x.total,r=got-avg*q;if(got!==x.total)over[x.coin]=(over[x.coin]||0)+extra;cash+=got;p.cost-=avg*q;p.qty-=q;if(p.qty<1e-12){p.qty=0;p.cost=0}if(!(q>0))continue;real[x.id]=r;realized+=r;sells++;if(r>0.004)wins++}}
 let mkt=0,open=0,missing=false;
 for(const [id,p] of Object.entries(pos)){if(p.qty<=0)continue;const pr=priceOf(id).v;if(pr==null){missing=true;mkt+=p.cost;continue}mkt+=p.qty*pr;open+=p.qty*pr-p.cost}
 return{cash,pos,real,over,wins,sells,realized,mkt,open,missing,total:cash+mkt};
}
// True when deleting this trade would leave a later sell with no coins behind it.
function neededBySell(t){return t.side==='buy'&&(ledger(S.trades.filter(x=>x.id!==t.id)).over[t.coin]||0)>(ledger().over[t.coin]||0)+t.qty*1e-9}
function held(){return Object.entries(ledger().pos).filter(([,p])=>p.qty>0).map(([id])=>id)}

function spark(arr,up){
 if(!Array.isArray(arr)||arr.length<2)return '<span class="mut small">—</span>';
 const step=Math.max(1,Math.floor(arr.length/60)),a=arr.filter((_,i)=>i%step===0).map(Number).filter(isFinite);
 if(a.length<2)return '<span class="mut small">—</span>';
 const lo=Math.min(...a),hi=Math.max(...a),r=hi-lo||1;
 const pts=a.map((v,i)=>(i/(a.length-1)*100).toFixed(2)+','+(28-(v-lo)/r*26).toFixed(2)).join(' ');
 return `<svg class="sp ${up?'up':'dn'}" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}

/* ---------- render ---------- */
function render(){
 const L=ledger(),start=num(S.profile.startBalance)??0;
 $('r-total').textContent=php(L.total);if(lastTotal!=null&&Math.abs(L.total-lastTotal)>0.004)replay($('r-total'),L.total>lastTotal?'fl-up':'fl-dn');lastTotal=L.total;
 $('r-cash').textContent=php(L.cash);
 const pl=L.total-start;$('r-pl').textContent=sgn(pl);$('r-pl').className=cls(pl);
 $('r-win').textContent=L.sells?Math.round(L.wins/L.sells*100)+'%':'—';
 if(start>0&&Math.abs(pl)>0.004)$('r-pl').innerHTML=esc(sgn(pl))+' <small>'+esc(pct(pl/start*100))+'</small>';

 const wl=S.profile.watchlist||[];
 const sel=$('t-coin').value,loading=!pricesAt;
 $('watch').innerHTML=wl.length?wl.map(id=>{const m=meta(id),p=S.prices[id],pr=priceOf(id),ch=p?.ch;const sp=p?.spark;const f=flash[id],nw=newCoin===id;return `<tr class="${id===sel?'sel':''}${nw?' new':''}">
  <td class="coin"><b>${esc(m.name)}</b><span>${esc(m.sym)}</span></td>
  <td class="n${f?' fl-'+f:''}">${pr.v?esc(php(pr.v))+(pr.live?'':'<span class="typed">typed</span>'):loading?'<span class="sk" aria-label="Loading"></span>':'<span class="mut">—</span>'}</td>
  <td class="n ${ch==null?'':ch>=0?'up':'dn'}">${ch==null&&loading?'<span class="sk s"></span>':esc(pct(ch))}</td>
  <td class="hide-sm">${spark(sp,Array.isArray(sp)&&sp.length?sp[sp.length-1]>=sp[0]:true)}</td>
  <td class="n"><div class="acts">${editWL?`<button class="btn sm danger" type="button" data-rm="${esc(id)}" aria-label="Remove ${esc(m.name)}">Remove</button>`:`<button class="btn quiet sm" type="button" data-trade="${esc(id)}" aria-label="Trade ${esc(m.name)}">Trade</button>`}</div></td></tr>`}).join(''):'<tr><td colspan="5" class="empty">Your watchlist is empty. Add a coin below, like Bitcoin.</td></tr>';
 for(const k in flash)delete flash[k];newCoin=null;
 $('w-edit').textContent=editWL?'Done':'Edit';$('w-edit').setAttribute('aria-pressed',editWL);$('w-edit').hidden=!wl.length&&!editWL;

 $('w-list').innerHTML=POP.filter(x=>!wl.includes(x[0])).map(x=>`<option value="${x[0]}">${esc(x[1])} (${x[2]})</option>`).join('');

 const hs=Object.entries(L.pos).filter(([,p])=>p.qty>0);
 $('hold-empty').hidden=hs.length>0;
 $('hold').innerHTML=hs.map(([id,p])=>{const m=meta(id),pr=priceOf(id).v,avg=p.cost/p.qty,val=pr?p.qty*pr:null,u=val!=null?val-p.cost:null;return `<tr>
  <td class="coin"><b>${esc(m.name)}</b><span>${esc(m.sym)}</span></td>
  <td class="n">${esc(fq(p.qty))}</td><td class="n">${esc(php(avg))}</td><td class="n">${esc(php(pr))}</td><td class="n">${esc(php(val))}</td>
  <td class="n ${cls(u)}">${esc(sgn(u))}${u!=null&&p.cost?' <span class="small">('+esc(pct(u/p.cost*100))+')</span>':''}</td></tr>`}).join('');

 const opts=[...new Set([...wl,...hs.map(h=>h[0])])],cur=$('t-coin').value;
 $('t-coin').innerHTML=opts.map(id=>`<option value="${esc(id)}">${esc(meta(id).name)}</option>`).join('');
 if(opts.includes(cur))$('t-coin').value=cur;
 ticket(L);
 renderBot(opts);

 const T=[...S.trades].sort((a,b)=>b.at-a.at);
 $('j-n').textContent=T.length;
 $('j-real').textContent=sgn(L.realized);$('j-real').className=cls(L.realized);
 $('j-open').textContent=sgn(L.open);$('j-open').className=cls(L.open);
 $('j-empty').hidden=T.length>0;
 $('tab-j-n').textContent=T.length;$('tab-j-n').hidden=!T.length;
 if(document.activeElement!==$('s-start'))$('s-start').value=start;
 const open=document.activeElement?.id;
 if(open&&open.startsWith('o-'))return;
 const keep={};document.querySelectorAll('#journal textarea').forEach(t=>{if(t.dataset.dirty)keep[t.id]=t.value});
 $('journal').innerHTML=T.map(t=>{const m=meta(t.coin),r=L.real[t.id],o=(t.outcome||'').trim();return `<article class="entry${t.id===newTrade?' new':''}">
  <div class="hd"><span class="tag ${t.side==='buy'?'buy':'sell'}">${t.side==='buy'?'Buy':'Sell'}</span>${t.bot?'<span class="tag bot">Bot</span>':''}<b>${esc(m.name)}</b><span>${esc(fq(t.qty))} at ${esc(php(t.price))}</span><span class="mut">${esc(php(t.total))}</span>${r!=null?`<span class="${cls(r)}">${esc(sgn(r))}</span>`:''}<span class="mut small">${esc(new Date(t.at).toLocaleString('en-PH',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}))}${t.src==='manual'?' · typed price':''}</span></div>
  ${t.why?`<p class="why"><span>Why:</span> ${esc(t.why)}</p>`:''}
  <details class="note" data-note="${esc(t.id)}"${openNotes.has(t.id)?' open':''}><summary>${o?'Your note: <span class="prev">'+esc(o.length>70?o.slice(0,70)+'…':o)+'</span>':'Add what happened'}</summary>
  <div class="body"><label class="f" for="o-${esc(t.id)}" style="margin:0">What happened, and what you learned</label>
  <textarea id="o-${esc(t.id)}" data-out="${esc(t.id)}" rows="3">${esc(t.outcome||'')}</textarea>
  <div class="row"><button class="btn sm" type="button" data-save="${esc(t.id)}">Save note</button><button class="btn quiet sm" type="button" data-del="${esc(t.id)}">Delete trade</button><span class="saved" id="n-${esc(t.id)}" role="status"></span></div></div></details></article>`}).join('');
 newTrade=null;
 for(const [k,v] of Object.entries(keep)){const e=$(k);if(e){e.value=v;e.dataset.dirty=1}}
 labelCells();
}
// Gives each table cell its column name, for the stacked phone layout.
function labelCells(){for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while((p=p.previousElementSibling))i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}

function ticket(L=ledger()){
 const id=$('t-coin').value,pr=priceOf(id),sell=$('t-sell').checked;
 $('t-price').textContent=id?php(pr.v):'Add a coin first';
 $('t-man-wrap').hidden=!id||S.prices[id]?.price>0;
 if(!$('t-man-wrap').hidden&&document.activeElement!==$('t-manual'))$('t-manual').value=S.profile.manual?.[id]??'';
 const h=L.pos[id]?.qty||0;
 $('t-held').textContent=id?`You hold ${fq(h)} ${meta(id).sym||meta(id).name}. Cash ${php(L.cash)}.`:'';
 $('t-all').hidden=!sell;
 const amt=num($('t-amt').value),unit=$('t-unit').value;
 let prev='';
 if(amt>0&&pr.v>0){const q=unit==='php'?amt/pr.v:amt,tot=q*pr.v;prev=sell?`You'd sell ${fq(q)} for ${php(tot)}.`:`You'd get ${fq(q)} ${meta(id).sym||''} for ${php(tot)}.`}
 $('t-prev').textContent=prev;
 $('t-go').disabled=!ready||!id;
 $('t-go').textContent=sell?'Place practice sell':'Place practice buy';
}

function note(t){$('save-note').textContent=t;$('save-note').hidden=!t}
function tmsg(t,bad){$('t-msg').textContent=t;$('t-msg').className='msg'+(bad?' bad':' ok');replay($('t-msg'),'pop')}

/* ---------- storage (this browser only) ---------- */
function validTrade(x){return x&&typeof x==='object'&&typeof x.id==='string'&&x.id.length<=64&&typeof x.coin==='string'&&ID_RE.test(x.coin)&&(x.side==='buy'||x.side==='sell')&&num(x.qty)>0&&num(x.price)>0&&num(x.total)>0&&num(x.at)>0}
function cleanTrade(x){return{id:x.id,coin:x.coin,name:typeof x.name==='string'?x.name.slice(0,100):x.coin,side:x.side,qty:+x.qty,price:+x.price,total:+x.total,at:+x.at,why:typeof x.why==='string'?x.why.slice(0,2000):'',outcome:typeof x.outcome==='string'?x.outcome.slice(0,4000):'',src:x.src==='manual'?'manual':'live',...(x.bot===true?{bot:true,rule:typeof x.rule==='string'?x.rule.slice(0,64):''}:{})}}
function cleanRule(r){
 if(!r||typeof r!=='object'||typeof r.id!=='string'||typeof r.coin!=='string'||!ID_RE.test(r.coin))return null;
 const amt=num(r.amt),drop=num(r.drop),rise=num(r.rise),stop=num(r.stop)??0;
 if(!(amt>0&&drop>0&&drop<100&&rise>0&&stop>=0&&stop<100))return null;
 const qty=num(r.qty)>0?num(r.qty):0,entry=num(r.entry)>0?num(r.entry):null;
 return{id:r.id.slice(0,64),coin:r.coin,amt,drop,rise,stop,off:r.off===true,hi:num(r.hi)>0?num(r.hi):null,qty:qty&&entry?qty:0,entry:qty&&entry?entry:null,short:r.short===true};
}
function cleanProfile(p){
 const o=clone(DEF);if(!p||typeof p!=='object')return o;
 const sb=num(p.startBalance);if(sb!=null&&sb>=0)o.startBalance=sb;
 if(Array.isArray(p.watchlist))o.watchlist=[...new Set(p.watchlist.filter(x=>typeof x==='string'&&ID_RE.test(x)))].slice(0,100);
 if(p.manual&&typeof p.manual==='object')for(const [k,v] of Object.entries(p.manual))if(ID_RE.test(k)&&num(v)>0)o.manual[k]=num(v);
 if(p.bot&&typeof p.bot==='object'){o.bot.on=p.bot.on===true;if(Array.isArray(p.bot.rules))o.bot.rules=p.bot.rules.map(cleanRule).filter(Boolean).slice(0,50)}
 return o;
}
function loadAccount(){try{const d=JSON.parse(localStorage.getItem(LS)||'null');if(d){S.profile=cleanProfile(d.profile);S.trades=Array.isArray(d.trades)?d.trades.filter(validTrade).map(cleanTrade):[]}}catch(e){}}
function load(){loadAccount();
 try{const c=JSON.parse(localStorage.getItem(LP)||'null');if(c&&c.prices&&typeof c.prices==='object'){S.prices=c.prices;pricesAt=num(c.at)||0}}catch(e){}}
function save(){try{localStorage.setItem(LS,JSON.stringify({profile:S.profile,trades:S.trades}));saveOk=true;return true}catch(e){saveOk=false;note('Saving failed in this browser, so changes may be lost when you leave. Save a backup file to be safe.');return false}}
function savePrices(){try{localStorage.setItem(LP,JSON.stringify({prices:S.prices,at:pricesAt}))}catch(e){}}

/* ---------- prices from CoinGecko's free public API ---------- */
function setP(state,text,fresh){$('p-dot').className='dot'+(state==='live'?' live':state==='bad'?' bad':'');$('p-text').textContent=text;if(fresh)replay($('p-dot'),'ping')}
function wanted(){return [...new Set([...(S.profile.watchlist||[]),...held(),...(S.profile.bot?.rules||[]).map(r=>r.coin)])].sort()}
// A hidden tab stops asking for prices, unless the bot has rules to watch.
function botActive(){const B=S.profile.bot;return !!B?.on&&B.rules.some(r=>!r.off)}
function schedule(){
 clearTimeout(timer);if(document.hidden&&!botActive())return;
 const now=Date.now(),changed=wanted().join(',')!==wantIds;
 const due=changed?now:pricesAt+REFRESH;
 timer=setTimeout(()=>fetchPrices(false),Math.max(due,nextAllowed,now+1000)-now);
}
async function fetchPrices(manual){
 const ids=wanted();
 if(!ids.length){setP('','Add a coin to see prices.');wantIds='';return}
 if(inflight)return inflight;
 const now=Date.now();
 if(now<nextAllowed){
  if(manual)setP(pricesAt?'live':'bad',(pricesAt?'Prices from '+hm(pricesAt)+'. ':'')+'CoinGecko asks us to wait a little, so the next update is at '+hm(nextAllowed)+'.');
  schedule();return;
 }
 if(!pricesAt)setP('','Loading live prices…');
 const url=API+'?'+new URLSearchParams({vs_currency:'php',ids:ids.join(','),order:'market_cap_desc',per_page:String(Math.min(250,Math.max(ids.length,10))),page:'1',sparkline:'true',price_change_percentage:'24h'});
 inflight=(async()=>{
  const ctl=new AbortController(),to=setTimeout(()=>ctl.abort(),15000);
  try{
   const r=await fetch(url,{signal:ctl.signal,headers:{accept:'application/json'}});
   if(r.status===429){
    backoff=Math.min(backoff?backoff*2:(pricesAt?120000:30000),900000);
    const ra=num(r.headers.get('retry-after'));
    nextAllowed=Date.now()+Math.max(backoff,ra>0?ra*1000:0);
    setP('bad','CoinGecko is busy right now. '+(pricesAt?'Showing prices from '+hm(pricesAt)+'. ':'')+'Trying again at '+hm(nextAllowed)+'.');
    return;
   }
   if(!r.ok)throw new Error('HTTP '+r.status);
   const rows=await r.json();
   if(!Array.isArray(rows))throw new Error('bad answer');
   for(const x of rows){if(typeof x?.id!=='string')continue;const price=num(x.current_price);if(price==null)continue;
    const old=S.prices[x.id]?.price;if(old>0&&price!==old)flash[x.id]=price>old?'up':'dn';
    S.prices[x.id]={price,name:typeof x.name==='string'?x.name:x.id,sym:typeof x.symbol==='string'?x.symbol:'',ch:num(x.price_change_percentage_24h_in_currency??x.price_change_percentage_24h),spark:Array.isArray(x.sparkline_in_7d?.price)?x.sparkline_in_7d.price.filter(v=>typeof v==='number'):null}}
   backoff=0;pricesAt=Date.now();nextAllowed=pricesAt+MINGAP;wantIds=ids.join(',');savePrices();
   const miss=ids.filter(id=>!rows.some(x=>x?.id===id));
   setP('live','Live from CoinGecko, updated '+hm(pricesAt)+'.'+(miss.length?' No price found for: '+miss.join(', ')+'. Check the coin id, or type a price on the ticket.':''),true);
   render();botTick();
  }catch(e){
   backoff=Math.min(backoff?backoff*2:60000,600000);nextAllowed=Date.now()+backoff;
   setP('bad',(pricesAt?'Prices may be out of date (last update '+hm(pricesAt)+'). ':'')+"Couldn't reach CoinGecko. Trying again at "+hm(nextAllowed)+'. Until then, you can type a price on the trade ticket to practise.');
  }finally{clearTimeout(to);inflight=null;schedule()}
 })();
 return inflight;
}
document.addEventListener('visibilitychange',schedule);

/* ---------- practice bot ---------- */
function bmsg(t,bad){$('bot-msg').textContent=t;$('bot-msg').className='msg inl'+(bad?' bad':'');replay($('bot-msg'),'pop')}
function btm(t,bad){$('bt-msg').textContent=t;$('bt-msg').className='msg'+(bad?' bad':'')}
function pc(n){return (+n).toLocaleString('en-PH',{maximumFractionDigits:2})+'%'}
function ruleText(r){return 'Buy '+php(r.amt)+' after a '+pc(r.drop)+' drop from its recent high. Sell at +'+pc(r.rise)+(r.stop>0?', or at a '+pc(r.stop)+' loss':'')+'.'}
// One price step for one rule. Changes the rule's state and returns a buy or sell, or null.
function step(r,p,cash,heldQty){
 if(r.qty>0){
  const q=Math.min(r.qty,heldQty);
  if(!(q>1e-12)){r.qty=0;r.entry=null;r.hi=p;r.short=false;return null}
  const ch=(p/r.entry-1)*100;
  if(ch>=r.rise||(r.stop>0&&ch<=-r.stop)){const why=ch>=r.rise?'up '+pc(ch)+' from the bot\u2019s buy price, reaching your +'+pc(r.rise)+' target':'down '+pc(-ch)+' from the bot\u2019s buy price, past your '+pc(r.stop)+' stop-loss';r.qty=0;r.entry=null;r.hi=p;return{act:'sell',qty:q,why}}
  return null;
 }
 r.hi=Math.max(r.hi>0?r.hi:p,p);
 const dd=(1-p/r.hi)*100;
 if(dd>=r.drop){
  if(cash+1e-6<r.amt){r.short=true;return null}
  const hi=r.hi;r.short=false;r.qty=r.amt/p;r.entry=p;r.hi=null;
  return{act:'buy',qty:r.qty,why:'down '+pc(dd)+' from its recent high of '+php(hi)+', past your '+pc(r.drop)+' drop'};
 }
 if(r.short)r.short=false;
 return null;
}
function botTick(){
 if(saveOk)loadAccount(); // another open tab may have traded since
 const B=S.profile.bot;
 if(!ready||botBusy||!B?.on||!B.rules?.length||!pricesAt||Date.now()-pricesAt>300000)return;
 botBusy=true;
 try{
  const L=ledger(),hq={},made=[];let cash=L.cash,changed=false;
  for(const [k,v] of Object.entries(L.pos))hq[k]=v.qty;
  for(const r of B.rules){
   if(r.off)continue;const p=S.prices[r.coin]?.price;if(!(p>0))continue;
   const before=JSON.stringify(r),a=step(r,p,cash,hq[r.coin]||0);
   if(JSON.stringify(r)!==before)changed=true;
   if(!a)continue;
   const m=meta(r.coin),tot=a.qty*p;
   if(a.act==='buy'){cash-=tot;hq[r.coin]=(hq[r.coin]||0)+a.qty}else{cash+=tot;hq[r.coin]=(hq[r.coin]||0)-a.qty}
   made.push({id:newId(),coin:r.coin,name:m.name,side:a.act,qty:a.qty,price:p,total:tot,at:Date.now(),why:'Bot rule: '+m.name+' was '+a.why+'.',outcome:'',src:'live',bot:true,rule:r.id});
  }
  if(made.length){S.trades=S.trades.concat(made);const t=made[made.length-1],m=meta(t.coin);botLast='Last bot trade: '+(t.side==='buy'?'bought ':'sold ')+fq(t.qty)+' '+(m.sym||m.name)+' for '+php(t.total)+' at '+hm(t.at)+'.'}
  if(changed||made.length)save();
 }finally{botBusy=false;render()}
}
function renderBot(opts){
 const B=S.profile.bot||{on:false,rules:[]},rs=B.rules||[];
 $('b-power').setAttribute('aria-checked',B.on);$('b-power-l').textContent=B.on?'On':'Off';$('b-power').setAttribute('aria-label','Practice bot '+(B.on?'on':'off'));$('tab-bot-on').hidden=!B.on;
 $('b-state').innerHTML='<span><span class="dot'+(B.on?' live':'')+'"></span>'+esc(B.on?(rs.some(r=>!r.off)?'The bot is on and checks each price update.':rs.length?'The bot is on, but every rule is paused.':'The bot is on, but it has no rules yet.'):'The bot is off.')+'</span>'+(botLast?'<span>'+esc(botLast)+'</span>':'');
 $('b-state').hidden=!B.on&&!botLast;
 $('b-empty').hidden=rs.length>0;$('b-table').hidden=!rs.length;
 $('b-rules').innerHTML=rs.map(r=>{const m=meta(r.coin),pr=priceOf(r.coin);let st;
  if(r.off)st='Paused';
  else if(r.qty>0){const ch=pr.live&&r.entry?(pr.v/r.entry-1)*100:null;st='Holding '+fq(r.qty)+' '+(m.sym||m.name)+' bought at '+php(r.entry)+(ch!=null?' ('+pct(ch)+')':'')}
  else if(r.short)st='Waiting: not enough practice cash for '+php(r.amt);
  else if(r.hi>0)st='Buys at or below '+php(r.hi*(1-r.drop/100))+'. Recent high '+php(r.hi)+'.';
  else st=B.on?'Waiting for the next price':'Starts watching when the bot is on';
  return `<tr><td class="coin"><b>${esc(m.name)}</b><span>${esc(m.sym)}</span></td><td>${esc(ruleText(r))}</td><td>${esc(st)}</td><td class="n"><div class="acts"><button class="btn quiet sm" type="button" data-bt="${esc(r.id)}">Backtest</button><button class="btn quiet sm" type="button" data-bpause="${esc(r.id)}">${r.off?'Resume':'Pause'}</button><button class="btn quiet sm" type="button" data-brm="${esc(r.id)}">${pendingBrm===r.id?'Tap again to remove':'Remove'}</button></div></td></tr>`}).join('');
 const bc=$('b-coin').value;$('b-coin').innerHTML=opts.length?opts.map(id=>`<option value="${esc(id)}">${esc(meta(id).name)}</option>`).join(''):'<option value="">Add a coin to your watchlist first</option>';if(opts.includes(bc))$('b-coin').value=bc;
 const br=$('bt-rule').value;$('bt-rule').innerHTML=rs.length?rs.map(r=>`<option value="${esc(r.id)}">${esc(meta(r.coin).name+': buy on a '+pc(r.drop)+' drop, sell at +'+pc(r.rise)+(r.stop>0?', stop at '+pc(r.stop):''))}</option>`).join(''):'<option value="">Add a rule first</option>';if(rs.some(r=>r.id===br))$('bt-rule').value=br;
}
function backtest(p,rule){
 const r={...rule,hi:null,qty:0,entry:null,short:false},tr=[];let real=0,cost=0,wins=0,sells=0;
 p.forEach((v,i)=>{const a=step(r,v,Infinity,r.qty);if(!a)return;
  if(a.act==='buy'){cost=a.qty*v;tr.push({i,side:'buy',p:v})}else{const g=a.qty*v-cost;real+=g;sells++;if(g>0.004)wins++;cost=0;tr.push({i,side:'sell',p:v})}});
 const last=p[p.length-1],open=r.qty>0?r.qty*last-cost:0;
 return{tr,bot:real+open,hold:rule.amt*(last/p[0]-1),wins,sells,buys:tr.filter(t=>t.side==='buy').length,holding:r.qty>0};
}
async function pastPrices(coin,days){
 const key=coin+'|'+days,c=btCache[key];if(c&&Date.now()-c.at<600000)return c.s;
 const ctl=new AbortController(),to=setTimeout(()=>ctl.abort(),20000);
 try{
  const r=await fetch(CHART+encodeURIComponent(coin)+'/market_chart?'+new URLSearchParams({vs_currency:'php',days:String(days)}),{signal:ctl.signal,headers:{accept:'application/json'}});
  if(r.status===429)throw{code:'busy'};
  if(r.status===404)throw{code:'nocoin'};
  if(!r.ok)throw{code:'http'};
  const d=await r.json(),raw=Array.isArray(d?.prices)?d.prices.filter(x=>Array.isArray(x)&&num(x[0])>0&&num(x[1])>0):[];
  const s={p:raw.map(x=>+x[1]),ts:raw.map(x=>+x[0])};btCache[key]={at:Date.now(),s};return s;
 }catch(e){if(e?.code)throw e;throw{code:'net'}}finally{clearTimeout(to)}
}
async function runBT(){
 const r=(S.profile.bot?.rules||[]).find(x=>x.id===$('bt-rule').value);
 if(!r)return btm('Add a rule first, then pick it here.',1);
 const days=$('bt-days').value,m=meta(r.coin);
 btm('Getting '+days+' days of '+m.name+' prices\u2026');$('bt-go').disabled=true;
 try{
  const s=await pastPrices(r.coin,days);
  if(!s||s.p.length<3){btm('CoinGecko sent no past prices for '+m.name+'.',1);return}
  const R=backtest(s.p,r),h=(R.hold>=0?'made ':'lost ')+php(Math.abs(R.hold));
  btData={...s,tr:R.tr};
  $('bt-head').textContent=R.buys?'Over the last '+days+' days, this rule would have '+(R.bot>=0?'made ':'lost ')+php(Math.abs(R.bot))+'. Buying '+php(r.amt)+' of '+m.name+' at the start and holding would have '+h+'.':'Over the last '+days+' days, '+m.name+' never dropped '+pc(r.drop)+' from a high between price points, so this rule would not have traded. Buying '+php(r.amt)+' at the start and holding would have '+h+'.';
  $('bt-bot').textContent=sgn(R.bot);$('bt-bot').className=cls(R.bot);
  $('bt-hold').textContent=sgn(R.hold);$('bt-hold').className=cls(R.hold);
  $('bt-n').textContent=R.buys+' buys, '+R.sells+' sells';
  $('bt-w').textContent=R.sells?R.wins+' of '+R.sells:'\u2014';
  const hrs=Math.max(1,Math.round(+days*24/Math.max(1,s.p.length-1)));
  $('bt-note').textContent=(R.holding?'The bot was still holding at the end, so that part is valued at the last price. ':'')+'This uses '+s.p.length+' price points, about one every '+hrs+' hour'+(hrs===1?'':'s')+', so it misses quick moves between them. How a rule did in the past doesn\u2019t tell you how it will do next.';
  $('bt-out').hidden=false;btm('');drawBT(true);
 }catch(e){btm(e?.code==='busy'?'CoinGecko is busy right now. Wait a minute, then try again.':e?.code==='nocoin'?'CoinGecko has no past prices for '+m.name+'. Check the coin id.':"Couldn't reach CoinGecko for past prices. Try again in a moment.",1)}
 finally{$('bt-go').disabled=false}
}
function drawBT(fresh){
 const svg=$('bt-svg');if(!btData||!svg||$('bt-out').hidden)return;
 const W=Math.max(280,svg.clientWidth||600),H=220,pl=6,pr=6,pt=22,pb=22,{p,ts,tr}=btData;
 let lo=Infinity,hi=-Infinity;for(const v of p){if(v<lo)lo=v;if(v>hi)hi=v}const rg=hi-lo||1;
 const x=i=>pl+i/(p.length-1)*(W-pl-pr),y=v=>pt+(1-(v-lo)/rg)*(H-pt-pb),d=v=>v?new Date(v).toLocaleDateString('en-PH',{month:'short',day:'numeric'}):'';
 svg.setAttribute('viewBox','0 0 '+W+' '+H);
 if(fresh===true){svg.classList.add('draw');clearTimeout(svg._t);svg._t=setTimeout(()=>svg.classList.remove('draw'),1100)}svg.innerHTML=`<polyline pathLength="1" points="${p.map((v,i)=>x(i).toFixed(1)+','+y(v).toFixed(1)).join(' ')}"/>`+tr.map(t=>`<circle cx="${x(t.i).toFixed(1)}" cy="${y(t.p).toFixed(1)}" r="5" class="${t.side==='buy'?'mb':'ms'}"/>`).join('')+`<text x="${pl}" y="13">High ${esc(php(hi))}</text><text x="${W-pr}" y="13" text-anchor="end">Low ${esc(php(lo))}</text><text x="${pl}" y="${H-5}">${esc(d(ts[0]))}</text><text x="${W-pr}" y="${H-5}" text-anchor="end">${esc(d(ts[ts.length-1]))}</text>`;
}
if(typeof ResizeObserver==='function')new ResizeObserver(()=>drawBT()).observe($('bt-svg'));

function botClick(b){
 if(b.dataset.bt){$('bt-rule').value=b.dataset.bt;$('h-bt').closest('.card').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});runBT();return true}
 if(b.dataset.bpause){const id=b.dataset.bpause,B=S.profile.bot;B.rules=B.rules.map(r=>r.id===id?{...r,off:!r.off,hi:r.off&&!(r.qty>0)?null:r.hi,short:false}:r);save();render();return true}
 if(b.dataset.brm){const id=b.dataset.brm,B=S.profile.bot;if(pendingBrm!==id){pendingBrm=id;b.textContent='Tap again to remove';setTimeout(()=>{if(pendingBrm===id){pendingBrm=null;render()}},4000);return true}
  pendingBrm=null;const had=B.rules.find(r=>r.id===id)?.qty>0;B.rules=B.rules.filter(r=>r.id!==id);save();render();bmsg(had?'Rule removed. Coins it bought stay in your holdings.':'Rule removed.');schedule();return true}
 switch(b.id){
  case 'b-power':{const B=S.profile.bot||{on:false,rules:[]},rs=B.rules||[],on=!B.on;if(on&&!rs.length){bmsg('Add a rule first, then switch the bot on.',1);return true}
   S.profile.bot={...B,on,rules:rs.map(r=>on&&!(r.qty>0)?{...r,hi:null,short:false}:r)};save();render();bmsg(on?'Bot on. It trades on the next price update.':'Bot off. Coins it bought stay in your holdings.');if(on)botTick();return true}
  case 'b-add':{const coin=$('b-coin').value,amt=num($('b-amt').value),drop=num($('b-drop').value),rise=num($('b-rise').value),stop=num($('b-stop').value)??0;
   if(!coin){bmsg('Add a coin to your watchlist first.',1);return true}
   if(!(amt>0)){bmsg('Enter how many pesos the bot buys each time.',1);return true}
   if(!(drop>0&&drop<100)){bmsg('Enter a drop between 0 and 100%.',1);return true}
   if(!(rise>0)){bmsg('Enter how much it should be up before the bot sells.',1);return true}
   if(stop<0||stop>=100){bmsg('Leave stop-loss blank, or enter a number under 100.',1);return true}
   const B=S.profile.bot||{on:false,rules:[]};S.profile.bot={...B,rules:[...(B.rules||[]),{id:newId(),coin,amt,drop,rise,stop,off:false,hi:null,qty:0,entry:null,short:false}]};save();render();
   bmsg(S.profile.bot.on?'Rule added. The bot is using it now.':'Rule added. Switch the bot on when you are ready.');schedule();return true}
  case 'bt-go':runBT();return true;
 }
 return false;
}

/* ---------- actions ---------- */
function addCoin(raw,msgEl){
 let id=String(raw||'').trim().toLowerCase();
 const pop=POP.find(x=>x[0]===id||x[1].toLowerCase()===id||x[2].toLowerCase()===id||(x[1]+' ('+x[2]+')').toLowerCase()===id);
 if(pop)id=pop[0];
 msgEl.className='msg';
 if(!id){msgEl.textContent='Type a coin name, like Bitcoin, or a CoinGecko id, like pepe.';msgEl.className='msg bad';return false}
 if(!ID_RE.test(id)){msgEl.textContent='Use the coin id from CoinGecko, in small letters with dashes, like shiba-inu or pepe.';msgEl.className='msg bad';return false}
 if(S.profile.watchlist.includes(id)){msgEl.textContent='That coin is already on your list.';return false}
 newCoin=id;S.profile.watchlist=[...S.profile.watchlist,id];msgEl.textContent='Added '+meta(id).name+'. Its price shows on the next update.';save();render();schedule();return true;
}
function place(){
 if(!ready)return tmsg('Still loading your saved account.',1);
 const id=$('t-coin').value,sell=$('t-sell').checked,pr=priceOf(id);
 if(!id)return tmsg('Add a coin to your watchlist first.',1);
 if(!(pr.v>0))return tmsg('No price for this coin yet. Type one above to practise with.',1);
 const amt=num($('t-amt').value);if(!(amt>0))return tmsg('Enter how much to '+(sell?'sell.':'buy.'),1);
 const qty=$('t-unit').value==='php'?amt/pr.v:amt,total=qty*pr.v,L=ledger(),h=L.pos[id]?.qty||0;
 if(!sell&&total>L.cash+1e-6)return tmsg('Not enough practice cash. You have '+php(L.cash)+'.',1);
 if(sell&&qty>h*(1+1e-9)+1e-12)return tmsg('You only hold '+fq(h)+'.',1);
 const m=meta(id),q=sell?Math.min(qty,h):qty;
 const t={id:newId(),coin:id,name:m.name,side:sell?'sell':'buy',qty:q,price:pr.v,total:q*pr.v,at:Date.now(),why:$('t-why').value.trim().slice(0,2000),outcome:'',src:pr.live?'live':'manual'};
 S.trades=S.trades.concat(t);newTrade=t.id;
 const ok=save();render();
 $('t-amt').value='';$('t-why').value='';
 tmsg((sell?'Sold ':'Bought ')+fq(t.qty)+' '+(m.sym||m.name)+' for '+php(t.total)+'. It is in your journal.'+(ok?'':' Saving failed, so back it up.'));
 schedule();ticket();
}

function download(name,text,type){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;document.body.appendChild(a);a.click();
 setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000);
}
function stamp(){const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`}
function exportJSON(){
 download(`crypto-practice-desk-backup-${stamp()}.json`,JSON.stringify({app:'crypto-practice-desk',version:1,exportedAt:new Date().toISOString(),profile:S.profile,trades:S.trades},null,2),'application/json');
 $('b-msg').textContent='Backup file saved to your downloads. It holds '+S.trades.length+' trade'+(S.trades.length===1?'':'s')+'.';
}
// Text starting with = + - @ gets a leading ' so a spreadsheet won't run it as a formula. Plain numbers, like losses, stay numbers.
function csvCell(v){v=String(v??'');if(/^-?\d+(\.\d+)?$/.test(v))return v;return /[",\n\r]/.test(v)||/^[=+\-@]/.test(v)?'"'+(/^[=+\-@]/.test(v)?"'":'')+v.replace(/"/g,'""')+'"':v}
function csvPrice(n){return n>=1?n.toFixed(2):n.toFixed(12).replace(/0+$/,'').replace(/\.$/,'')}
function exportCSV(){
 const L=ledger(),rows=[['Date','Side','By','Coin','Amount','Price (PHP)','Total (PHP)','Profit or loss (PHP)','Why','What happened']];
 for(const t of [...S.trades].sort((a,b)=>a.at-b.at))rows.push([new Date(t.at).toLocaleString('en-PH'),t.side,t.bot?'Bot':'You',meta(t.coin).name,t.qty,csvPrice(t.price),t.total.toFixed(2),L.real[t.id]!=null?L.real[t.id].toFixed(2):'',t.why||'',t.outcome||'']);
 download(`crypto-practice-journal-${stamp()}.csv`,'\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n'),'text/csv');
 $('b-msg').textContent='Journal saved as a CSV file you can open in Excel or Google Sheets.';
}
let pendingImport=null,pendingDel=null,pendingReset=false;
function readText(f){return typeof f.text==='function'?f.text():new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=()=>no(r.error);r.readAsText(f)})}
async function readImport(file){
 const bm=$('b-msg');pendingImport=null;
 if(!file)return;
 if(file.size>5e6){bm.textContent='That file is too big to be a backup from this page.';return}
 let d;try{d=JSON.parse(await readText(file))}catch(e){bm.textContent="That file isn't a backup from this page.";return}
 if(!d||typeof d!=='object'||!Array.isArray(d.trades)||!d.profile){bm.textContent="That file isn't a backup from this page.";return}
 const trades=d.trades.filter(validTrade).map(cleanTrade),skipped=d.trades.length-trades.length;
 pendingImport={profile:cleanProfile(d.profile),trades:[...new Map(trades.map(t=>[t.id,t])).values()]};
 bm.innerHTML='';
 const p=document.createElement('span');
 p.textContent=`This backup has ${pendingImport.trades.length} trade${pendingImport.trades.length===1?'':'s'}${skipped?` (${skipped} damaged one${skipped===1?'':'s'} left out)`:''} and a starting balance of ${php(pendingImport.profile.startBalance)}. Loading it replaces what's on this page now. `;
 const b=document.createElement('button');b.type='button';b.className='btn sm pri';b.id='b-confirm';b.textContent='Replace with this backup';
 const c=document.createElement('button');c.type='button';c.className='btn sm quiet';c.id='b-cancel';c.textContent='Cancel';
 const w=document.createElement('div');w.className='row';w.style.marginTop='8px';w.append(b,c);bm.append(p,w);
}

document.addEventListener('click',ev=>{
 const b=ev.target.closest('button');if(!b)return;
 if(botClick(b))return;
 if(b.dataset.trade){$('t-coin').value=b.dataset.trade;ticket();render();if(matchMedia('(max-width:959px)').matches)$('ticket').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});$('t-amt').focus({preventScroll:true});return}
 if(b.getAttribute('role')==='tab'){showTab(b.getAttribute('aria-controls'),true);return}
 if(b.dataset.rm){const nm=meta(b.dataset.rm).name;S.profile.watchlist=S.profile.watchlist.filter(x=>x!==b.dataset.rm);if(!S.profile.watchlist.length)editWL=false;save();render();schedule();$('w-msg').className='msg';$('w-msg').textContent='Removed '+nm+'.';return}
 if(b.dataset.q){$('t-unit').value='php';$('t-amt').value=b.dataset.q;ticket();return}
 if(b.dataset.save){const id=b.dataset.save,i=S.trades.findIndex(x=>x.id===id),ta=$('o-'+id);if(i<0||!ta)return;S.trades[i]={...S.trades[i],outcome:ta.value.slice(0,4000)};delete ta.dataset.dirty;save();render();const s=$('n-'+id);if(s)s.textContent='Saved';return}
 if(b.dataset.del){const id=b.dataset.del,t=S.trades.find(x=>x.id===id);if(t&&neededBySell(t)){pendingDel=null;b.textContent='Delete trade';const s=$('n-'+id);if(s)s.textContent='You already sold coins from this buy. Delete the later sell first.';return}if(pendingDel!==id){pendingDel=id;b.textContent='Tap again to delete';setTimeout(()=>{if(pendingDel===id){pendingDel=null;b.textContent='Delete trade'}},4000);return}pendingDel=null;S.trades=S.trades.filter(x=>x.id!==id);save();render();schedule();return}
 switch(b.id){
  case 't-go':place();break;
  case 't-all':{const h=ledger().pos[$('t-coin').value]?.qty||0;$('t-unit').value='coin';$('t-amt').value=h?String(+h.toFixed(10)):'';ticket();break}
  case 'w-edit':editWL=!editWL;render();break;
  case 'p-refresh':fetchPrices(true);break;
  case 's-save':{const v=num($('s-start').value);if(!(v>=0)){$('s-msg').className='msg bad';$('s-msg').textContent='Enter a starting balance in pesos.';break}S.profile.startBalance=v;save();render();$('s-msg').className='msg ok';$('s-msg').textContent='Starting balance saved.';break}
  case 's-reset':{if(!pendingReset){pendingReset=true;b.textContent='Tap again to delete all trades';$('r-msg').className='msg';$('r-msg').textContent=S.trades.length?'This deletes '+S.trades.length+' trade'+(S.trades.length===1?'':'s')+'. Save a backup file first if you want to keep them.':'There are no trades to delete yet.';setTimeout(()=>{pendingReset=false;b.textContent='Start over'},5000);break}
   pendingReset=false;b.textContent='Start over';S.trades=[];openNotes.clear();save();render();$('r-msg').className='msg ok';$('r-msg').textContent='Practice account reset. Your cash is back to '+php(num(S.profile.startBalance)??0)+'.';schedule();break}
  case 'b-export':exportJSON();break;
  case 'b-csv':exportCSV();break;
  case 'b-confirm':if(pendingImport){S.profile=pendingImport.profile;S.trades=pendingImport.trades;pendingImport=null;save();render();$('b-msg').textContent='Backup loaded.';$('b-file').value='';schedule()}break;
  case 'b-cancel':pendingImport=null;$('b-msg').textContent='';$('b-file').value='';break;
 }
});
document.addEventListener('input',e=>{const t=e.target;if(t.dataset?.out)t.dataset.dirty=1;if(['t-amt','t-unit','t-buy','t-sell','t-coin'].includes(t.id))ticket()});
document.addEventListener('change',e=>{const t=e.target;if(t.id==='t-coin')render();else if(['t-buy','t-sell','t-unit'].includes(t.id))ticket();
 if(t.id==='t-manual'){const id=$('t-coin').value,v=num(t.value);if(!id)return;S.profile.manual={...(S.profile.manual||{})};if(v>0)S.profile.manual[id]=v;else delete S.profile.manual[id];save();render()}
 if(t.id==='b-file')readImport(t.files?.[0]);
});
$('w-form').addEventListener('submit',e=>{e.preventDefault();if(addCoin($('w-id').value,$('w-msg')))$('w-id').value=''});
// A note's body slides in only when you open it, not each time the journal redraws.
document.addEventListener('click',e=>{const s=e.target.closest?.('details.note>summary');if(s)requestAnimationFrame(()=>{if(s.parentElement.open)replay(s.parentElement,'opening')})});
document.addEventListener('toggle',e=>{const d=e.target;if(d.dataset?.note){if(d.open)openNotes.add(d.dataset.note);else openNotes.delete(d.dataset.note)}},true);

/* ---------- tabs ---------- */
const TABS=['panel-markets','panel-bot','panel-journal','panel-account'],HASH={'panel-markets':'','panel-bot':'bot','panel-journal':'journal','panel-account':'account'};
function showTab(id,user){
 if(!TABS.includes(id))id='panel-markets';tab=id;
 for(const t of TABS){const on=t===id,b=document.querySelector(`[aria-controls="${t}"]`);$(t).hidden=!on;b.setAttribute('aria-selected',on);b.tabIndex=on?0:-1}
 if(user)replay($(id),'enter');
 if(user){const h=HASH[id];history.replaceState(null,'',h?'#'+h:location.pathname+location.search);
  const nav=document.querySelector('.tabs'),sticky=getComputedStyle(nav).position==='sticky',top=document.querySelector('main').getBoundingClientRect().top+scrollY-(sticky?nav.offsetHeight:0);
  if(scrollY>top)scrollTo({top})}
 if(id==='panel-bot')requestAnimationFrame(drawBT);
}
function tabFromHash(){const h=location.hash.slice(1);return Object.keys(HASH).find(k=>HASH[k]===h&&h)||'panel-markets'}
document.querySelector('[role=tablist]').addEventListener('keydown',e=>{
 const i=TABS.indexOf(tab);let j=null;
 if(e.key==='ArrowRight')j=(i+1)%TABS.length;else if(e.key==='ArrowLeft')j=(i+TABS.length-1)%TABS.length;else if(e.key==='Home')j=0;else if(e.key==='End')j=TABS.length-1;
 if(j==null)return;e.preventDefault();showTab(TABS[j],true);document.querySelector(`[aria-controls="${TABS[j]}"]`).focus();
});
addEventListener('hashchange',()=>showTab(tabFromHash()));

/* ---------- look (Classic or iOS) ---------- */
const LT='crypto-practice-desk-theme';
function themeColor(){const m=document.querySelector('meta[name=theme-color]');if(m)m.content=getComputedStyle(document.body).backgroundColor}
function setTheme(t,store){t=t==='ios'?'ios':'classic';document.documentElement.dataset.theme=t;$('th-'+t).checked=true;if(store)try{localStorage.setItem(LT,t)}catch(e){}themeColor();requestAnimationFrame(drawBT)}
document.addEventListener('change',e=>{if(e.target.name==='theme')setTheme(e.target.value,true)});
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change',themeColor);
addEventListener('storage',e=>{if(e.key===LS){load();render()}});

/* ---------- start ---------- */
load();ready=true;
setTheme(document.documentElement.dataset.theme,false);
showTab(tabFromHash());if(location.hash)scrollTo(0,0);
render();
if(pricesAt)setP('', 'Showing prices from '+hm(pricesAt)+'. Updating…');
fetchPrices(false);
})();
