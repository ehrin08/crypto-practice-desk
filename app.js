/* Crypto practice desk — standalone version.
   Practice only: pretend pesos, never connects to an exchange or wallet.
   On the website, data lives in this browser's localStorage and prices come from CoinGecko's free public API.
   Opened through start-bot.cmd, the bot on this PC (bot/server.js) keeps the account, gets prices and trades.
   Shared logic is in core.js. */
(()=>{
'use strict';
const $=i=>document.getElementById(i);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const {ID_RE,POP,DEF,REFRESH,MINGAP,TYPES,clone,num,php,fq,pc,newId,cleanProfile,cleanTrades}=Core;
const LS='crypto-practice-desk-v1',LP='crypto-practice-desk-prices-v1';
const S={profile:clone(DEF),trades:[],prices:{}};
let editWL=false,tab='panel-markets',lastTotal=null,newTrade=null,newCoin=null;const flash={};const openNotes=new Set();
let ready=false,saveOk=true,pricesAt=0,nextAllowed=0,backoff=0,timer=null,inflight=null,wantIds='',botBusy=false,botLast='',btData=null,pendingBrm=null,sigs={};const hist={},histAt={},models=new Map();
// The bot on this PC, when the page was opened through it. `edits` counts changes made here, so an older answer can't undo them.
const PC={on:false,down:false,rev:0,busy:false,dirty:false,edits:0};

function replay(el,c){if(!el)return;el.classList.remove(c);void el.offsetWidth;el.classList.add(c)}
function sgn(n){if(n==null||!isFinite(n))return '—';if(Math.abs(n)<0.005)n=0;return (n>0?'+':'')+new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP',minimumFractionDigits:2,maximumFractionDigits:2}).format(n)}
function cls(n){return n>0.004?'up':n<-0.004?'dn':''}
function pct(n){if(n==null||!isFinite(n))return '—';if(Math.abs(n)<0.005)return '0.00%';return (n>0?'+':'')+n.toFixed(2)+'%'}
function hm(t){return new Date(t).toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit'})}
function meta(id){return Core.meta(id,S.prices)}
function priceOf(id){return Core.priceOf(id,S)}
function ledger(){return Core.ledger(S)}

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
 const fees=Core.feesOf(S.profile);for(const k of ['fee','slip'])if(document.activeElement!==$('f-'+k))$('f-'+k).value=fees[k];
 $('j-fees').textContent=php(L.fees);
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
 const amt=num($('t-amt').value);
 let prev='';
 if(amt>0&&pr.v>0){const x=fill(amt,sell,pr.v),c=x.fee>0?`, with a ${php(x.fee)} fee included`:'';prev=sell?`You'd sell ${fq(x.qty)} and get ${php(x.total)}${x.fee>0?` after a ${php(x.fee)} fee`:''}.`:`You'd get ${fq(x.qty)} ${meta(id).sym||''} for ${php(x.total)}${c}.`}
 $('t-prev').textContent=prev;
 $('t-go').disabled=!ready||!id;
 $('t-go').textContent=sell?'Place practice sell':'Place practice buy';
}

function note(t){$('save-note').textContent=t;$('save-note').hidden=!t}
function tmsg(t,bad){$('t-msg').textContent=t;$('t-msg').className='msg'+(bad?' bad':' ok');replay($('t-msg'),'pop')}

/* ---------- storage (this browser only) ---------- */
function loadAccount(){try{const d=JSON.parse(localStorage.getItem(LS)||'null');if(d){S.profile=cleanProfile(d.profile);S.trades=cleanTrades(d.trades)}}catch(e){}}
function load(){loadAccount();
 try{const c=JSON.parse(localStorage.getItem(LP)||'null');if(c&&c.prices&&typeof c.prices==='object'){S.prices=c.prices;pricesAt=num(c.at)||0}}catch(e){}}
function save(){if(PC.on){PC.edits++;PC.dirty=true;pcPush();return true}
 try{localStorage.setItem(LS,JSON.stringify({profile:S.profile,trades:S.trades}));saveOk=true;return true}catch(e){saveOk=false;note('Saving failed in this browser, so changes may be lost when you leave. Save a backup file to be safe.');return false}}
/* ---------- the bot on this PC ---------- */
async function pcAsk(path,o={}){return fetch(path,{...o,cache:'no-store',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(30000)})}
function pcDown(){PC.down=true;note('The bot has stopped, so nothing is trading and changes are off. Double-click start-bot.cmd to start it again.');setP('bad','The bot on this PC is not running.')}
function pcTake(d){
 const back=PC.down;PC.down=false;if(back)note('');
 const moved=d.pricesAt!==pricesAt,sg=JSON.stringify(d.sigs)!==JSON.stringify(sigs);let draw=back||moved||sg||d.last!==botLast;
 if(d.profile){S.profile=cleanProfile(d.profile);S.trades=cleanTrades(d.trades);draw=true}
 if(d.prices){for(const [id,p] of Object.entries(d.prices)){const old=S.prices[id]?.price;if(old>0&&p.price!==old)flash[id]=p.price>old?'up':'dn'}S.prices=d.prices}
 PC.rev=d.rev;pricesAt=d.pricesAt;sigs=d.sigs||{};botLast=d.last||'';setP(d.status?.state||'',d.status?.text||'',moved&&pricesAt>0);
 if(draw)render();
}
async function pcPull(all){
 if(PC.busy||PC.dirty)return;const n=PC.edits;
 try{const r=await pcAsk('/api/state'+(all?'':'?rev='+PC.rev+'&at='+pricesAt));if(!r.ok)throw 0;const d=await r.json();if(n===PC.edits)pcTake(d)}catch(e){if(!PC.down)pcDown()}
}
// Sends changes one at a time. If the bot traded first, its version wins and you are asked to repeat yours.
async function pcPush(){
 if(PC.busy)return;PC.busy=true;let lost='';
 while(PC.dirty){PC.dirty=false;
  try{const r=await pcAsk('/api/state',{method:'PUT',body:JSON.stringify({rev:PC.rev,profile:S.profile,trades:S.trades})});
   if(r.ok){PC.rev=(await r.json()).rev;if(!PC.dirty)note('')}
   else{PC.dirty=false;lost=r.status===409?'The bot traded at the same moment, so your last change was not saved. Please do it again.':'The bot could not save your last change. Check your disk space, then do it again.'}
  }catch(e){PC.dirty=false;lost='The bot stopped before your last change was saved. Start it again, then check your journal.'}
 }
 PC.busy=false;await pcPull(!!lost);
 if(lost&&!PC.down){note(lost);tmsg('Not saved. See the message at the top.',1)}
}
function pcBlocked(){if(PC.down)pcDown();return PC.down}
async function pcFind(){
 if(!['localhost','127.0.0.1'].includes(location.hostname))return;
 try{const r=await pcAsk('/api/state'),d=await r.json();if(d.app!=='crypto-practice-desk')return;PC.on=true;pcTake(d);setInterval(()=>pcPull(),4000)}catch(e){}
}
function savePrices(){try{localStorage.setItem(LP,JSON.stringify({prices:S.prices,at:pricesAt}))}catch(e){}}

/* ---------- prices from CoinGecko's free public API ---------- */
function setP(state,text,fresh){$('p-dot').className='dot'+(state==='live'?' live':state==='bad'?' bad':'');$('p-text').textContent=text;if(fresh)replay($('p-dot'),'ping')}
function wanted(){return Core.wanted(S)}
// A hidden tab stops asking for prices, unless the bot has rules to watch.
function botActive(){return Core.botActive(S.profile)}
function schedule(){
 clearTimeout(timer);if(PC.on||document.hidden&&!botActive())return;
 const now=Date.now(),changed=wanted().join(',')!==wantIds;
 const due=changed?now:pricesAt+REFRESH;
 timer=setTimeout(()=>fetchPrices(false),Math.max(due,nextAllowed,now+1000)-now);
}
async function fetchPrices(manual){
 if(PC.on){if(!manual)return;const was=pricesAt;try{const d=await(await pcAsk('/api/refresh',{method:'POST',body:'{}'})).json();await pcPull();if(pricesAt===was&&!PC.down&&d.nextAllowed>Date.now())setP(pricesAt?'live':'bad','CoinGecko asks us to wait a little, so the next update is after '+hm(d.nextAllowed)+'.')}catch(e){pcDown()}return}
 const ids=wanted();
 if(!ids.length){setP('','Add a coin to see prices.');wantIds='';return}
 if(inflight)return inflight;
 const now=Date.now();
 if(now<nextAllowed){
  if(manual)setP(pricesAt?'live':'bad',(pricesAt?'Prices from '+hm(pricesAt)+'. ':'')+'CoinGecko asks us to wait a little, so the next update is at '+hm(nextAllowed)+'.');
  schedule();return;
 }
 if(!pricesAt)setP('','Loading live prices…');
 const url=Core.pricesUrl(ids);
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
   const got=Core.readPrices(await r.json());
   for(const [id,p] of Object.entries(got)){const old=S.prices[id]?.price;if(old>0&&p.price!==old)flash[id]=p.price>old?'up':'dn';S.prices[id]=p}
   backoff=0;pricesAt=Date.now();nextAllowed=pricesAt+MINGAP;wantIds=ids.join(',');savePrices();
   const miss=ids.filter(id=>!got[id]);
   setP('live','Live from CoinGecko, updated '+hm(pricesAt)+'.'+(miss.length?' No price found for: '+miss.join(', ')+'. Check the coin id, or type a price on the ticket.':''),true);
   render();botTick(miss);
   const need=Core.needHistory(S.profile,hist)[0];if(need)pastPrices(need).then(()=>botTick(miss)).catch(()=>{}); // one coin per update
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
function ruleText(r){
 const stop=r.stop>0?', or at a '+pc(r.stop)+' loss':'';
 if(r.type==='trend')return 'Buy '+php(r.amt)+' when the '+r.fast+'-hour average rises above the '+r.slow+'-hour average. Sell when it falls below'+stop+'.';
 if(r.type==='schedule')return 'Buy '+php(r.amt)+' every '+r.every+' until '+php(r.limit)+' is spent.';
 if(r.type==='grid')return r.steps+' buys of '+php(r.limit/r.steps)+' between '+php(r.lo)+' and '+php(r.top)+', each sold one step higher.'+(r.stop>0?' Stops '+pc(r.stop)+' below the range.':'');
 if(r.type==='predict')return 'Buy '+php(r.amt)+' when the chance of a rise is '+pc(r.conf)+' or more. Sell when it falls below 50%'+stop+'.';
 return 'Buy '+php(r.amt)+' after a '+pc(r.drop)+' drop from its recent high. Sell at +'+pc(r.rise)+stop+'.';
}
function ruleState(r,on){
 const m=meta(r.coin),pr=priceOf(r.coin),g=sigs[r.id],unit=m.sym||m.name;
 if(r.stopped)return 'Stopped: the price fell below your range. Resume to start again.';
 if(r.off)return 'Paused';
 const chance=g?.prob!=null?'Chance of a rise in 24 hours: '+Math.round(g.prob*100)+'%.':'';
 if(r.type==='schedule'){
  if(r.spent+r.amt>r.limit+1e-6)return 'Done: spent '+php(r.spent)+' of '+php(r.limit);
  return 'Spent '+php(r.spent)+' of '+php(r.limit)+'. '+(r.short?'Waiting: not enough practice cash.':r.next>Date.now()?'Next buy '+new Date(r.next).toLocaleString('en-PH',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+'.':on?'Buys at the next price.':'Buys when the bot is on.');
 }
 if(r.type==='grid'){
  if(!on&&!r.lots.length)return 'Starts watching when the bot is on';
  return 'Holding '+r.lots.length+' of '+r.steps+' steps'+(r.lots.length?', '+fq(Core.rulePos(r))+' '+unit:'')+'.'+(r.short?' Not enough practice cash for the last step.':'');
 }
 if(r.qty>0){const ch=pr.live&&r.entry?(pr.v/r.entry-1)*100:null;return 'Holding '+fq(r.qty)+' '+unit+' bought at '+php(r.entry)+(ch!=null?' ('+pct(ch)+')':'')+(chance?'. '+chance:'')}
 if(r.short)return 'Waiting: not enough practice cash for '+php(r.amt);
 if(!on)return 'Starts watching when the bot is on';
 if(r.type==='dip')return r.hi>0?'Buys at or below '+php(r.hi*(1-r.drop/100))+'. Recent high '+php(r.hi)+'.':'Waiting for the next price';
 if(!g||g.none==='wait')return 'Getting past hourly prices…';
 if(g.none==='short')return 'Not enough past prices for this rule yet';
 return r.type==='predict'?chance+' Buys at '+pc(r.conf)+'.':g.above?'Already above. Buys at the next fresh cross.':'Below for now. Buys when it crosses above.';
}
function ruleName(r){const m=meta(r.coin).name+': ';return m+(r.type==='trend'?'trend, '+r.fast+' over '+r.slow+' hours':r.type==='schedule'?php(r.amt)+' every '+r.every:r.type==='grid'?'grid, '+php(r.lo)+' to '+php(r.top):r.type==='predict'?'predict, buy at '+pc(r.conf):'buy on a '+pc(r.drop)+' drop, sell at +'+pc(r.rise)+(r.stop>0?', stop at '+pc(r.stop):''))}
function readSignals(){if(!PC.on)sigs=Core.signals(S.profile,hist,Date.now(),models)}
// The website's own bot. When the page runs from this PC, bot/server.js trades instead.
function botTick(miss=[]){
 if(PC.on)return;
 if(saveOk)loadAccount(); // another open tab may have traded since
 if(!ready||botBusy||!S.profile.bot?.on||!pricesAt||Date.now()-pricesAt>Core.STALE){render();return}
 botBusy=true;
 try{
  readSignals();
  const W={profile:S.profile,trades:S.trades,prices:Object.fromEntries(Object.entries(S.prices).filter(([id])=>!miss.includes(id)))},{made,changed}=Core.runTick(W,{sigs:Core.usable(sigs)});S.trades=W.trades;
  if(made.length){const t=made[made.length-1],m=meta(t.coin);botLast='Last bot trade: '+(t.side==='buy'?'bought ':'sold ')+fq(t.qty)+' '+(m.sym||m.name)+' for '+php(t.total)+' at '+hm(t.at)+'.'}
  if(changed)save();
 }finally{botBusy=false;render()}
}
function renderBot(opts){
 const B=S.profile.bot||{on:false,rules:[]},rs=B.rules||[];
 $('b-power').setAttribute('aria-checked',B.on);$('b-power-l').textContent=B.on?'On':'Off';$('b-power').setAttribute('aria-label','Practice bot '+(B.on?'on':'off'));$('tab-bot-on').hidden=!B.on;
 $('b-state').innerHTML='<span><span class="dot'+(B.on?' live':'')+'"></span>'+esc(B.on?(rs.some(r=>!r.off)?'The bot is on and checks each price update.':rs.length?'The bot is on, but every rule is paused.':'The bot is on, but it has no rules yet.'):'The bot is off.')+'</span>'+(botLast?'<span>'+esc(botLast)+'</span>':'');
 $('b-state').hidden=!B.on&&!botLast;
 $('b-empty').hidden=rs.length>0;$('b-table').hidden=!rs.length;
 $('b-rules').innerHTML=rs.map(r=>{const m=meta(r.coin);
  return `<tr><td class="coin"><b>${esc(m.name)}</b><span>${esc(TYPES[r.type])}</span></td><td>${esc(ruleText(r))}</td><td>${esc(ruleState(r,B.on))}</td><td class="n"><div class="acts"><button class="btn quiet sm" type="button" data-bt="${esc(r.id)}">Backtest</button><button class="btn quiet sm" type="button" data-bpause="${esc(r.id)}">${r.off?'Resume':'Pause'}</button><button class="btn quiet sm" type="button" data-brm="${esc(r.id)}">${pendingBrm===r.id?'Tap again to remove':'Remove'}</button></div></td></tr>`}).join('');
 const bc=$('b-coin').value;$('b-coin').innerHTML=opts.length?opts.map(id=>`<option value="${esc(id)}">${esc(meta(id).name)}</option>`).join(''):'<option value="">Add a coin to your watchlist first</option>';if(opts.includes(bc))$('b-coin').value=bc;
 const br=$('bt-rule').value;$('bt-rule').innerHTML=rs.length?rs.map(r=>`<option value="${esc(r.id)}">${esc(ruleName(r))}</option>`).join(''):'<option value="">Add a rule first</option>';if(rs.some(r=>r.id===br))$('bt-rule').value=br;
 ruleForm();
}
// Shows only the fields the chosen strategy needs, and suggests a grid around today's price.
let gridFor='';
function ruleForm(){
 const type=$('b-type').value,coin=$('b-coin').value,p=priceOf(coin).v;
 for(const e of document.querySelectorAll('#b-form [data-for]'))e.hidden=!e.dataset.for.split(' ').includes(type);
 $('b-about').textContent={dip:'Buys after a drop and hopes for a bounce. Tends to do worst when a price keeps falling.',trend:'Buys when the recent average price climbs above the longer one. Tends to lose small amounts often when the price moves sideways.',schedule:'Buys the same amount each time, whatever the price is. It never sells, so you decide when to.',grid:'Splits your limit into equal buys inside a price range, and sells each one a step higher. Can lose badly if the price falls out of the range.',predict:'Learns from about 90 days of hourly prices and volume, then estimates the chance of a rise bigger than your trading costs in the next 24 hours. It holds for at least 24 hours unless the stop-loss is hit. Run a backtest to see whether its guesses beat luck.'}[type];
 $('b-stop-l').textContent=type==='grid'?'Stop when this far below the range (%)':'Stop-loss when down (%)';
 if(type==='grid'&&p>0&&gridFor!==coin){gridFor=coin;const r=v=>+v.toPrecision(3);$('b-lo').value=r(p*.9);$('b-top').value=r(p*1.1)}
}

async function pastPrices(coin){
 if(hist[coin]&&Date.now()-histAt[coin]<600000)return hist[coin];
 let r;
 try{r=await fetch(PC.on?'/api/history?coin='+encodeURIComponent(coin):Core.historyUrl(coin),{signal:AbortSignal.timeout(25000),headers:{accept:'application/json'}})}catch(e){throw{code:'net'}}
 if(PC.on&&!r.ok)throw{code:(await r.json().catch(()=>({}))).error||'net'};
 if(r.status===429)throw{code:'busy'};
 if(r.status===404)throw{code:'nocoin'};
 if(!r.ok)throw{code:'net'};
 let d;try{d=await r.json()}catch(e){throw{code:'net'}}
 histAt[coin]=Date.now();return hist[coin]=PC.on?d:Core.toBars(d?.prices,d?.total_volumes);
}
function idle(r,name){return {dip:name+' never dropped '+pc(r.drop||0)+' from a high',trend:'the averages never made a fresh upward cross',grid:'the price never came down to a grid step',predict:'the estimated chance never reached '+pc(r.conf||0),schedule:'there was nothing to buy'}[r.type]}
async function runBT(){
 const r=(S.profile.bot?.rules||[]).find(x=>x.id===$('bt-rule').value);
 if(!r)return btm('Add a rule first, then pick it here.',1);
 const m=meta(r.coin);
 btm('Testing on past '+m.name+' prices\u2026');$('bt-go').disabled=true;
 try{
  const b=await pastPrices(r.coin);await new Promise(ok=>setTimeout(ok,30)); // let the message show before the sums start
  const R=Core.backtest(b,r,Core.feesOf(S.profile),+$('bt-days').value),said=n=>(n>=0?'made ':'lost ')+php(Math.abs(n));
  if(R.tooShort){btm('There are not enough past prices for '+m.name+' to test this rule.',1);$('bt-out').hidden=true;btData=null;return}
  btData=R;const days=Math.round(R.days);
  $('bt-head').textContent=R.buys?'Over the last '+days+' days, after costs, this rule would have '+said(R.bot)+'. Putting the same '+php(R.money)+' into '+m.name+' at the start and holding would have '+said(R.hold)+'.':'Over the last '+days+' days, '+idle(r,m.name)+', so this rule would not have traded. Putting '+php(R.money)+' into '+m.name+' at the start and holding would have '+said(R.hold)+'.';
  $('bt-bot').textContent=sgn(R.bot);$('bt-bot').className=cls(R.bot);
  $('bt-hold').textContent=sgn(R.hold);$('bt-hold').className=cls(R.hold);
  $('bt-cost').textContent=php(R.costs);$('bt-drop').textContent=R.buys?pc(+R.drop.toFixed(1)):'\u2014';
  $('bt-n').textContent=R.buys+(R.buys===1?' buy, ':' buys, ')+R.sells+(R.sells===1?' sell':' sells');
  $('bt-w').textContent=R.sells?R.wins+' of '+R.sells:'\u2014';
  const c=R.report,pp=v=>(v*100).toFixed(1)+'%';$('bt-card').hidden=r.type!=='predict';
  if(r.type==='predict'){
   $('bt-verdict').textContent=!c?'There is not enough unseen data to judge the predictions.':c.better?'The predictions beat simple guessing in this period. That can still stop working at any time.':c.acc>c.guess?'The predictions were only slightly ahead of simple guessing, which could easily be luck.':'The predictions did no better than simple guessing, so don\u2019t rely on them for '+m.name+'.';
   $('bt-acc').textContent=c?pp(c.acc):'\u2014';$('bt-guess').textContent=c?pp(c.guess):'\u2014';
   $('bt-how').textContent=c?'Checked on '+c.days+' days the model had not seen when it made each guess. \u201cSimple guessing\u201d means always picking whichever outcome was more common. The price rose by more than your trading costs within 24 hours '+pp(c.ups)+' of the time.':'';
  }
  $('bt-note').textContent=(R.stopped?'The price fell below the range, so the grid sold everything and stopped. ':'')+(R.holding?'The bot was still holding at the end, so that part is valued at the last price. ':'')+(r.type==='grid'?'If you picked this range by looking at recent prices, the test already knew where the price would go, so expect worse from now on. ':'')+(r.type==='predict'?'Predictions need earlier days to learn from, so the test covers '+days+' days. ':'')+'This uses one price an hour, so it misses quick moves in between. How a rule did in the past doesn\u2019t tell you how it will do next.';
  $('bt-out').hidden=false;btm('');drawBT(true);
 }catch(e){btm(e?.code==='busy'?'CoinGecko is busy right now. Wait a minute, then try again.':e?.code==='nocoin'?'CoinGecko has no past prices for '+m.name+'. Check the coin id.':"Couldn't get past prices. Try again in a moment.",1)}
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

// A rule that was off starts watching afresh, but keeps the coins it bought and what it has spent.
function wake(r){return r.type==='schedule'?{...r,short:false}:r.type==='grid'?{...r,last:null,short:false,stopped:false}:r.qty>0?r:Core.freshRule(r)}
function botClick(b){
 if(b.dataset.bt){$('bt-rule').value=b.dataset.bt;$('h-bt').closest('.card').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});runBT();return true}
 if(b.dataset.bpause){const id=b.dataset.bpause,B=S.profile.bot;B.rules=B.rules.map(r=>r.id===id?{...(r.off?wake(r):r),off:!r.off,short:false}:r);save();render();return true}
 if(b.dataset.brm){const id=b.dataset.brm,B=S.profile.bot;if(pendingBrm!==id){pendingBrm=id;b.textContent='Tap again to remove';setTimeout(()=>{if(pendingBrm===id){pendingBrm=null;render()}},4000);return true}
  pendingBrm=null;const had=Core.rulePos(B.rules.find(r=>r.id===id)||{})>0;B.rules=B.rules.filter(r=>r.id!==id);save();render();bmsg(had?'Rule removed. Coins it bought stay in your holdings.':'Rule removed.');schedule();return true}
 switch(b.id){
  case 'b-power':{const B=S.profile.bot||{on:false,rules:[]},rs=B.rules||[],on=!B.on;if(on&&!rs.length){bmsg('Add a rule first, then switch the bot on.',1);return true}
   S.profile.bot={...B,on,rules:on?rs.map(wake):rs};save();render();bmsg(on?'Bot on. It checks your rules at the next price update.':'Bot off. Coins it bought stay in your holdings.');if(on){botTick();schedule()}return true}
  case 'b-add':{const v=id=>num($(id).value),type=$('b-type').value;
   const r=Core.freshRule({id:newId(),type,coin:$('b-coin').value,amt:v('b-amt'),drop:v('b-drop'),rise:v('b-rise'),fast:v('b-fast'),slow:v('b-slow'),every:$('b-every').value,limit:v('b-limit'),lo:v('b-lo'),top:v('b-top'),steps:v('b-steps'),conf:v('b-conf'),stop:v('b-stop')??0});
   const bad=Core.ruleError(r);if(bad){bmsg(bad,1);return true}
   const cost=Core.roundTrip(Core.feesOf(S.profile))*100;
   if(type==='grid'&&Core.gridGap(r)<=cost){bmsg('Each step is only '+pc(Core.gridGap(r))+' wide, but a buy and a sell cost '+pc(cost)+', so every trade would lose. Use fewer steps or a wider range.',1);return true}
   const B=S.profile.bot||{on:false,rules:[]};if((B.rules||[]).length>=50){bmsg('You have 50 rules, the most allowed. Remove one first.',1);return true}
   S.profile.bot={...B,rules:[...(B.rules||[]),r]};save();render();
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
// Works out a trade after costs. Pesos on a buy are the most you spend, fee included.
function fill(amt,sell,p){const f=Core.feesOf(S.profile),php=$('t-unit').value==='php';return sell?Core.sellQty(php?amt/p:amt,p,f):php?Core.buySpend(amt,p,f):Core.buyQty(amt,p,f)}
function place(){
 if(!ready)return tmsg('Still loading your saved account.',1);
 const id=$('t-coin').value,sell=$('t-sell').checked,pr=priceOf(id);
 if(!id)return tmsg('Add a coin to your watchlist first.',1);
 if(!(pr.v>0))return tmsg('No price for this coin yet. Type one above to practise with.',1);
 const amt=num($('t-amt').value);if(!(amt>0))return tmsg('Enter how much to '+(sell?'sell.':'buy.'),1);
 const f=fill(amt,sell,pr.v),{qty,total}=f,L=ledger(),h=L.pos[id]?.qty||0;
 if(!sell&&total>L.cash+1e-6)return tmsg('Not enough practice cash. You have '+php(L.cash)+'.',1);
 if(sell&&qty>h*(1+1e-9)+1e-12)return tmsg('You only hold '+fq(h)+'.',1);
 const m=meta(id),x=sell?Core.sellQty(Math.min(qty,h),pr.v,Core.feesOf(S.profile)):f;
 const t={id:newId(),coin:id,name:m.name,side:sell?'sell':'buy',qty:x.qty,price:x.price,total:x.total,...(x.fee>0?{fee:x.fee}:{}),at:Date.now(),why:$('t-why').value.trim().slice(0,2000),outcome:'',src:pr.live?'live':'manual'};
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
 const L=ledger(),rows=[['Date','Side','By','Coin','Amount','Price (PHP)','Total (PHP)','Fee (PHP)','Profit or loss (PHP)','Why','What happened']];
 for(const t of [...S.trades].sort((a,b)=>a.at-b.at))rows.push([new Date(t.at).toLocaleString('en-PH'),t.side,t.bot?'Bot':'You',meta(t.coin).name,t.qty,csvPrice(t.price),t.total.toFixed(2),(t.fee||0).toFixed(2),L.real[t.id]!=null?L.real[t.id].toFixed(2):'',t.why||'',t.outcome||'']);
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
 const trades=cleanTrades(d.trades),skipped=d.trades.length-trades.length;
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
 if(PC.down&&b.getAttribute('role')!=='tab'&&!['b-export','b-csv'].includes(b.id)&&pcBlocked())return;
 if(botClick(b))return;
 if(b.dataset.trade){$('t-coin').value=b.dataset.trade;ticket();render();if(matchMedia('(max-width:959px)').matches)$('ticket').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});$('t-amt').focus({preventScroll:true});return}
 if(b.getAttribute('role')==='tab'){showTab(b.getAttribute('aria-controls'),true);return}
 if(b.dataset.rm){const nm=meta(b.dataset.rm).name;S.profile.watchlist=S.profile.watchlist.filter(x=>x!==b.dataset.rm);if(!S.profile.watchlist.length)editWL=false;save();render();schedule();$('w-msg').className='msg';$('w-msg').textContent='Removed '+nm+'.';return}
 if(b.dataset.q){$('t-unit').value='php';$('t-amt').value=b.dataset.q;ticket();return}
 if(b.dataset.save){const id=b.dataset.save,i=S.trades.findIndex(x=>x.id===id),ta=$('o-'+id);if(i<0||!ta)return;S.trades[i]={...S.trades[i],outcome:ta.value.slice(0,4000)};delete ta.dataset.dirty;save();render();const s=$('n-'+id);if(s)s.textContent='Saved';return}
 if(b.dataset.del){const id=b.dataset.del,t=S.trades.find(x=>x.id===id);if(t&&Core.neededBySell(S,t)){pendingDel=null;b.textContent='Delete trade';const s=$('n-'+id);if(s)s.textContent='You already sold coins from this buy. Delete the later sell first.';return}if(pendingDel!==id){pendingDel=id;b.textContent='Tap again to delete';setTimeout(()=>{if(pendingDel===id){pendingDel=null;b.textContent='Delete trade'}},4000);return}pendingDel=null;S.trades=S.trades.filter(x=>x.id!==id);save();render();schedule();return}
 switch(b.id){
  case 't-go':place();break;
  case 't-all':{const h=ledger().pos[$('t-coin').value]?.qty||0;$('t-unit').value='coin';$('t-amt').value=h?String(+h.toFixed(10)):'';ticket();break}
  case 'w-edit':editWL=!editWL;render();break;
  case 'p-refresh':fetchPrices(true);break;
  case 's-save':{const v=num($('s-start').value);if(!(v>=0)){$('s-msg').className='msg bad';$('s-msg').textContent='Enter a starting balance in pesos.';break}S.profile.startBalance=v;save();render();$('s-msg').className='msg ok';$('s-msg').textContent='Starting balance saved.';break}
  case 'f-save':{const fee=num($('f-fee').value),slip=num($('f-slip').value),ok=v=>v!=null&&v>=0&&v<=10;if(!ok(fee)||!ok(slip)){$('f-msg').className='msg bad';$('f-msg').textContent='Enter numbers from 0 to 10%.';break}S.profile.fees={fee,slip};save();render();$('f-msg').className='msg ok';$('f-msg').textContent='Saved. A buy and a sell together now cost about '+pc(Core.roundTrip(S.profile.fees)*100)+'.';break}
  case 's-reset':{if(!pendingReset){pendingReset=true;b.textContent='Tap again to delete all trades';$('r-msg').className='msg';$('r-msg').textContent=S.trades.length?'This deletes '+S.trades.length+' trade'+(S.trades.length===1?'':'s')+'. Save a backup file first if you want to keep them.':'There are no trades to delete yet.';setTimeout(()=>{pendingReset=false;b.textContent='Start over'},5000);break}
   pendingReset=false;b.textContent='Start over';S.trades=[];S.profile.bot.rules=S.profile.bot.rules.map(Core.freshRule);openNotes.clear();save();render();$('r-msg').className='msg ok';$('r-msg').textContent='Practice account reset. Your cash is back to '+php(num(S.profile.startBalance)??0)+'.';schedule();break}
  case 'b-export':exportJSON();break;
  case 'b-csv':exportCSV();break;
  case 'b-confirm':if(pendingImport){S.profile=pendingImport.profile;S.trades=pendingImport.trades;pendingImport=null;save();render();$('b-msg').textContent='Backup loaded.';$('b-file').value='';schedule()}break;
  case 'b-cancel':pendingImport=null;$('b-msg').textContent='';$('b-file').value='';break;
 }
});
document.addEventListener('input',e=>{const t=e.target;if(t.dataset?.out)t.dataset.dirty=1;if(['t-amt','t-unit','t-buy','t-sell','t-coin'].includes(t.id))ticket()});
document.addEventListener('change',e=>{const t=e.target;if(t.id==='t-coin')render();else if(t.id==='b-type'||t.id==='b-coin')ruleForm();else if(['t-buy','t-sell','t-unit'].includes(t.id))ticket();
 if(t.id==='t-manual'&&!pcBlocked()){const id=$('t-coin').value,v=num(t.value);if(!id)return;S.profile.manual={...(S.profile.manual||{})};if(v>0)S.profile.manual[id]=v;else delete S.profile.manual[id];save();render()}
 if(t.id==='b-file')readImport(t.files?.[0]);
});
$('w-form').addEventListener('submit',e=>{e.preventDefault();if(!pcBlocked()&&addCoin($('w-id').value,$('w-msg')))$('w-id').value=''});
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
addEventListener('storage',e=>{if(e.key===LS&&!PC.on){load();render()}});

/* ---------- start ---------- */
setTheme(document.documentElement.dataset.theme,false);
showTab(tabFromHash());if(location.hash)scrollTo(0,0);
pcFind().then(()=>{
 if(!PC.on)load();ready=true;render();
 if(PC.on){for(const e of document.querySelectorAll('[data-web]'))e.hidden=true;for(const e of document.querySelectorAll('[data-pc]'))e.hidden=false;return}
 if(pricesAt)setP('', 'Showing prices from '+hm(pricesAt)+'. Updating…');
 fetchPrices(false);
});
})();
