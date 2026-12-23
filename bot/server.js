/* Crypto practice desk — the bot that runs on your PC.
   Serves the desk at http://localhost:8787, fetches prices and trades PRETEND pesos.
   It has no exchange connection, and only this computer can reach it. */
'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const Core=require('../core.js');
const ROOT=path.join(__dirname,'..'),APP='crypto-practice-desk';
const FILES={'/':['index.html','text/html'],'/index.html':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/core.js':['core.js','text/javascript'],'/style.css':['style.css','text/css']};
const MAX_BODY=12e6;
const hm=t=>new Date(t).toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit'});

/* ---------- account file ---------- */
function openStore(dir,log){
 const file=path.join(dir,'account.json'),prev=file+'.prev',tmp=file+'.tmp';
 const read=f=>{const d=JSON.parse(fs.readFileSync(f,'utf8'));if(!d||typeof d!=='object'||!d.profile||!Array.isArray(d.trades))throw new Error('not an account file');return{rev:Core.num(d.rev)>0?Math.floor(d.rev):1,profile:Core.cleanProfile(d.profile),trades:Core.cleanTrades(d.trades)}};
 return{
  load(){
   fs.mkdirSync(dir,{recursive:true});let damaged=false;
   for(const f of [file,prev]){
    if(!fs.existsSync(f))continue;
    let d;try{d=read(f)}catch(e){
     if(!(e instanceof SyntaxError)&&e.code)throw e; // locked or unreadable, not damaged: don't start with an empty account
     const keep=f+'.damaged-'+Date.now();fs.renameSync(f,keep);damaged=true;log('The account file was damaged. It was kept as '+keep);continue}
    if(damaged||f===prev)log('Using the previous copy of your account.');
    return d;
   }
   if(damaged)log('No good copy was found, so this starts a new account. Load a backup file if you have one.');
   return{rev:1,profile:Core.cleanProfile(null),trades:[]};
  },
  // Write a new file first, then swap it in, so a crash can't leave half an account.
  save(d){
   const h=fs.openSync(tmp,'w');try{fs.writeSync(h,JSON.stringify(d));fs.fsyncSync(h)}finally{fs.closeSync(h)}
   if(fs.existsSync(file))fs.copyFileSync(file,prev);
   fs.renameSync(tmp,file);
  }
 };
}

function createDesk({dataDir=path.join(ROOT,'data'),fetch:get=globalThis.fetch,now=Date.now,log=()=>{}}={}){
 const store=openStore(dataDir,log);let acct=store.load();
 const S=()=>({profile:acct.profile,trades:acct.trades,prices});
 let prices={},pricesAt=0,nextAllowed=0,backoff=0,wantIds='',inflight=null,timer=null,closed=false,last='',status={state:'',text:'Loading live prices…'};
 const hist={},histAt={},histBusy={},models=new Map();

 // Saves first and only then uses the new account, so what you see is always what is on disk.
 function commit(profile,trades){const next={rev:acct.rev+1,profile,trades};store.save(next);acct=next}

 function tick(){
  if(!pricesAt||now()-pricesAt>Core.STALE)return[];
  const W={profile:Core.clone(acct.profile),trades:acct.trades,prices};
  const {made,changed}=Core.runTick(W,{now:now(),sigs:Core.usable(Core.signals(W.profile,hist,now(),models))});
  if(!changed)return[];
  try{commit(W.profile,W.trades)}catch(e){status={state:'bad',text:'The bot could not save your account, so it did not trade. Check your disk space.'};log('Could not save: '+e.message);return[]}
  for(const t of made){const m=Core.meta(t.coin,prices);last='Last bot trade: '+(t.side==='buy'?'bought ':'sold ')+Core.fq(t.qty)+' '+(m.sym||m.name)+' for '+Core.php(t.total)+' at '+hm(t.at)+'.';log((t.side==='buy'?'BUY  ':'SELL ')+Core.fq(t.qty)+' '+(m.sym||m.name)+' for '+Core.php(t.total)+' (practice). '+t.why)}
  return made;
 }

 /* ---------- CoinGecko ---------- */
 function slowDown(r){backoff=Math.min(backoff?backoff*2:(pricesAt?120000:30000),900000);const ra=Core.num(r?.headers?.get?.('retry-after'));nextAllowed=now()+Math.max(backoff,ra>0?ra*1000:0)}
 const ask=async(url,ms)=>get(url,{signal:AbortSignal.timeout(ms),headers:{accept:'application/json'}});
 function schedule(){
  clearTimeout(timer);if(closed)return;const t=now(),changed=Core.wanted(S()).join(',')!==wantIds;
  timer=setTimeout(()=>refresh(),Math.max(changed?t:pricesAt+Core.REFRESH,nextAllowed,t+1000)-t);
 }
 function refresh(){
  if(inflight)return inflight;const ids=Core.wanted(S());
  if(!ids.length){status={state:'',text:'Add a coin to see prices.'};wantIds='';return Promise.resolve()}
  if(now()<nextAllowed){schedule();return Promise.resolve()}
  inflight=(async()=>{
   try{
    const r=await ask(Core.pricesUrl(ids),15000);
    if(r.status===429){slowDown(r);status={state:'bad',text:'CoinGecko is busy right now. '+(pricesAt?'Showing prices from '+hm(pricesAt)+'. ':'')+'Trying again at '+hm(nextAllowed)+'.'};return}
    if(!r.ok)throw new Error('HTTP '+r.status);
    const got=Core.readPrices(await r.json());
    prices={...prices,...got};backoff=0;pricesAt=now();nextAllowed=pricesAt+Core.MINGAP;wantIds=ids.join(',');
    const miss=ids.filter(id=>!got[id]);
    status={state:'live',text:'Live from CoinGecko, updated '+hm(pricesAt)+'.'+(miss.length?' No price found for: '+miss.join(', ')+'. Check the coin id, or type a price on the ticket.':'')};
    // A coin missing from this answer has an old price, so don't let the bot trade on it.
    for(const id of miss)delete prices[id];
    tick();
    const coin=Core.needHistory(acct.profile,hist,now())[0]; // one coin per round, to stay within CoinGecko's limit
    if(coin)try{await history(coin);tick()}catch(e){}
   }catch(e){
    backoff=Math.min(backoff?backoff*2:60000,600000);nextAllowed=now()+backoff;
    status={state:'bad',text:(pricesAt?'Prices may be out of date (last update '+hm(pricesAt)+'). ':'')+"Couldn't reach CoinGecko. Trying again at "+hm(nextAllowed)+'.'};
   }finally{inflight=null;schedule()}
  })();
  return inflight;
 }
 function history(coin){
  const b=hist[coin],hour=Math.floor(now()/Core.HOUR)*Core.HOUR;
  if(b?.ts.length&&(b.ts[b.ts.length-1]>=hour||now()-histAt[coin]<600000))return Promise.resolve(b);
  return histBusy[coin]??=(async()=>{
   try{
    if(backoff&&now()<nextAllowed)throw{code:'busy'};
    let r;try{r=await ask(Core.historyUrl(coin),20000)}catch(e){throw{code:'net'}}
    if(r.status===429){slowDown(r);throw{code:'busy'}}
    if(r.status===404)throw{code:'nocoin'};
    if(!r.ok)throw{code:'net'};
    let d;try{d=await r.json()}catch(e){throw{code:'net'}}
    histAt[coin]=now();return hist[coin]=Core.toBars(d?.prices,d?.total_volumes);
   }finally{delete histBusy[coin]}
  })();
 }

 /* ---------- web server, for this computer only ---------- */
 function body(req){return new Promise((ok,no)=>{let n=0;const a=[];req.on('data',c=>{n+=c.length;if(n>MAX_BODY){no({http:413});req.destroy();return}a.push(c)});req.on('end',()=>{try{ok(JSON.parse(Buffer.concat(a).toString('utf8')))}catch(e){no({http:400})}});req.on('error',no)})}
 async function handle(req,res){
  const head={'cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'no-referrer'};
  const send=(code,o)=>{res.writeHead(code,{...head,'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(o))};
  // Other websites could try to reach this address through your browser. Only this desk's own page may.
  const port=server.address()?.port,hosts=['localhost:'+port,'127.0.0.1:'+port],host=req.headers.host,origin=req.headers.origin;
  if(!hosts.includes(host))return send(403,{error:'host'});
  if(origin&&origin!=='http://'+host)return send(403,{error:'origin'});
  const u=new URL(req.url,'http://'+host),write=req.method!=='GET';
  if(write&&!/^application\/json\b/.test(req.headers['content-type']||''))return send(415,{error:'type'});
  if(!write&&FILES[u.pathname]){const [f,type]=FILES[u.pathname],buf=await fs.promises.readFile(path.join(ROOT,f));res.writeHead(200,{...head,'content-type':type+'; charset=utf-8'});return res.end(buf)}
  if(u.pathname==='/api/state'&&req.method==='GET'){
   const o={app:APP,rev:acct.rev,pricesAt,status,last,sigs:Core.signals(acct.profile,hist,now(),models)};
   if(u.searchParams.get('rev')!==String(acct.rev))Object.assign(o,{profile:acct.profile,trades:acct.trades});
   if(u.searchParams.get('at')!==String(pricesAt))o.prices=prices;
   return send(200,o);
  }
  if(u.pathname==='/api/state'&&req.method==='PUT'){
   const d=await body(req);if(!d?.profile||!Array.isArray(d.trades))return send(400,{error:'account'});
   if(d.rev!==acct.rev)return send(409,{rev:acct.rev});
   try{commit(Core.cleanProfile(d.profile),Core.cleanTrades(d.trades))}catch(e){log('Could not save: '+e.message);return send(500,{error:'save'})}
   send(200,{rev:acct.rev});tick();schedule();return;
  }
  if(u.pathname==='/api/refresh'&&req.method==='POST'){await refresh();return send(200,{nextAllowed})}
  if(u.pathname==='/api/history'&&req.method==='GET'){
   const c=u.searchParams.get('coin')||'';if(!Core.ID_RE.test(c))return send(400,{error:'nocoin'});
   try{return send(200,await history(c))}catch(e){return send(e?.code==='nocoin'?404:503,{error:e?.code||'net'})}
  }
  send(404,{error:'missing'});
 }
 const server=http.createServer((req,res)=>{handle(req,res).catch(e=>{if(!e?.http)log('Error: '+(e?.message||e));if(!res.headersSent)res.writeHead(e?.http||500);res.end()})});
 return{
  server,tick,refresh,history,get account(){return acct},
  listen(port){return new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',()=>{server.off('error',no);refresh();ok(server.address().port)})})},
  close(){closed=true;clearTimeout(timer);server.closeAllConnections();return new Promise(ok=>server.close(ok))}
 };
}

/* ---------- start ---------- */
function openBrowser(url){if(process.argv.includes('--no-open'))return;const [c,...a]=process.platform==='win32'?['cmd','/c','start','',url]:[process.platform==='darwin'?'open':'xdg-open',url];spawn(c,a,{stdio:'ignore',detached:true,windowsHide:true}).on('error',()=>{}).unref()}
async function main(){
 const port=Core.num(process.env.PORT)||8787,url='http://localhost:'+port,log=t=>console.log('['+hm(Date.now())+'] '+t);
 // Only one bot may use the account file, so look for a running one before opening it.
 const running=async()=>{try{const r=await fetch('http://127.0.0.1:'+port+'/api/state',{signal:AbortSignal.timeout(3000)});return(await r.json()).app===APP}catch(e){return false}};
 if(await running()){console.log('The bot is already running. Opening '+url);openBrowser(url);return}
 const desk=createDesk({log});
 try{await desk.listen(port)}catch(e){
  if(e.code==='EADDRINUSE')console.error('Another program is using port '+port+'. Close it, then start the bot again.');else console.error('The bot could not start: '+e.message);
  process.exitCode=1;return;
 }
 console.log('\n  Crypto practice desk is running at '+url+'\n  Pretend pesos only. No real money.\n\n  Keep this window open. Close it to stop the bot.\n');
 const B=desk.account.profile.bot;log(B.on?'The bot is on with '+B.rules.length+' rule'+(B.rules.length===1?'':'s')+'.':'The bot is off. Switch it on in the Bot tab.');
 openBrowser(url);
}
if(require.main===module)main().catch(e=>{console.error('The bot could not start: '+e.message);process.exitCode=1});
module.exports={createDesk};
