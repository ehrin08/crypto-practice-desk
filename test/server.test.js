'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createDesk}=require('../bot/server.js'),C=require('../core.js');
const answer=(o,status=200)=>({ok:status<400,status,headers:{get:()=>null},json:async()=>o});
async function setup(t,o={}){
 const dir=o.dir||fs.mkdtempSync(path.join(os.tmpdir(),'desk-')),W={price:o.price||100,at:1700000000000,status:200,calls:[],missing:false,logs:[]};
 const fetch=async u=>{W.calls.push(u);if(W.status!==200)return answer({},W.status);if(u.includes('market_chart'))return answer({prices:Array.from({length:2160},(_,i)=>[W.at-(2159-i)*C.HOUR,W.price+i%7]),total_volumes:[]});
  return answer(W.missing?[]:[{id:'bitcoin',symbol:'btc',name:'Bitcoin',current_price:W.price}])};
 const desk=createDesk({dataDir:dir,fetch,now:()=>W.at,log:x=>W.logs.push(x)}),port=await desk.listen(0);await desk.refresh();
 t.after(()=>desk.close());
 const call=(method,p,body,headers={})=>new Promise((ok,no)=>{const r=http.request({host:'127.0.0.1',port,path:p,method,headers:{host:'localhost:'+port,...(body?{'content-type':'application/json'}:{}),...headers}},s=>{let d='';s.on('data',x=>d+=x);s.on('end',()=>{let j=null;try{j=JSON.parse(d)}catch(e){}ok({status:s.statusCode,body:j,text:d})})});r.on('error',no);r.end(body?JSON.stringify(body):undefined)});
 const step=async price=>{W.price=price;W.at+=C.REFRESH;await desk.refresh()};
 return{W,dir,desk,call,step,port};
}
const dip={id:'r1',type:'dip',coin:'bitcoin',amt:1000,drop:5,rise:5,stop:0};
const withRule=(s,r=dip)=>({rev:s.rev,profile:{...s.profile,watchlist:['bitcoin'],bot:{on:true,rules:[r]}},trades:s.trades});

test('trades with no page open, and picks up where it left off after a restart',async t=>{
 const a=await setup(t),s=(await a.call('GET','/api/state')).body;
 assert.equal((await a.call('PUT','/api/state',withRule(s))).status,200);
 await a.step(100);await a.step(94);assert.equal(a.desk.account.trades.length,1);
 await a.desk.close();
 const b=await setup(t,{dir:a.dir,price:94});assert.equal(b.desk.account.trades.length,1);assert.ok(b.desk.account.profile.bot.rules[0].qty>0);
 await b.step(120);assert.deepEqual(b.desk.account.trades.map(x=>x.side),['buy','sell']);
});
test('a save based on an old copy is refused and the bot’s trade is kept',async t=>{
 const a=await setup(t),s=(await a.call('GET','/api/state')).body;await a.call('PUT','/api/state',withRule(s));
 const old=(await a.call('GET','/api/state')).body;await a.step(94);
 const r=await a.call('PUT','/api/state',{rev:old.rev,profile:old.profile,trades:[]});
 assert.equal(r.status,409);assert.equal(a.desk.account.trades.length,1);
});
test('a damaged account file falls back to the previous copy and is kept',async t=>{
 const a=await setup(t),s=(await a.call('GET','/api/state')).body;await a.call('PUT','/api/state',withRule(s));await a.step(94);await a.desk.close();
 fs.writeFileSync(path.join(a.dir,'account.json'),'{"rev":3,"prof');
 const b=await setup(t,{dir:a.dir});assert.equal(b.desk.account.profile.bot.rules.length,1);assert.ok(fs.readdirSync(a.dir).some(f=>f.includes('damaged')));
});
test('a failed save changes nothing',async t=>{
 const a=await setup(t),s=(await a.call('GET','/api/state')).body;await a.call('PUT','/api/state',withRule(s));
 const open=fs.openSync;fs.openSync=()=>{throw new Error('disk full')};
 try{await a.step(94);assert.equal(a.desk.account.trades.length,0);const n=(await a.call('GET','/api/state')).body;assert.match(n.status.text,/could not save/);assert.equal((await a.call('PUT','/api/state',withRule(n))).status,500)}finally{fs.openSync=open}
 await a.step(94);assert.equal(a.desk.account.trades.length,1);
});
test('other sites and devices are refused, and only site files are served',async t=>{
 const a=await setup(t),s=(await a.call('GET','/api/state')).body,b=withRule(s);
 assert.equal((await a.call('GET','/api/state',null,{host:'evil.example:'+a.port})).status,403);
 assert.equal((await a.call('PUT','/api/state',b,{origin:'https://evil.example'})).status,403);
 assert.equal((await a.call('PUT','/api/state',b,{'content-type':'text/plain'})).status,415);
 assert.equal((await a.call('PUT','/api/state',{rev:s.rev})).status,400);
 for(const p of ['/data/account.json','/bot/server.js','/../README.md','/.git/config'])assert.equal((await a.call('GET',p)).status,404);
 assert.match((await a.call('GET','/')).text,/Crypto practice desk/);assert.equal(a.desk.server.address().address,'127.0.0.1');assert.equal(a.desk.account.rev,s.rev);
});
test('no trades on missing or old prices, and it backs off when CoinGecko is busy',async t=>{
 const a=await setup(t),s=(await a.call('GET','/api/state')).body;await a.call('PUT','/api/state',withRule(s));
 a.W.missing=true;await a.step(50);assert.equal(a.desk.account.trades.length,0);a.W.missing=false;
 a.W.status=429;await a.step(50);const n=a.W.calls.length;await a.desk.refresh();assert.equal(a.W.calls.length,n);
 assert.equal((await a.call('GET','/api/history?coin=bitcoin')).body.error,'busy');
 a.W.at+=C.STALE+1;assert.equal(a.desk.tick().length,0);
});
test('hourly history is fetched once an hour for rules that need it',async t=>{
 const a=await setup(t),s=(await a.call('GET','/api/state')).body;await a.call('PUT','/api/state',withRule(s,{id:'p',type:'predict',coin:'bitcoin',amt:100,conf:60,stop:0}));
 await a.step(100);await a.step(100);assert.equal(a.W.calls.filter(u=>u.includes('market_chart')).length,1);
 const g=(await a.call('GET','/api/state')).body.sigs.p;assert.ok(g.prob>=0&&g.prob<=1);
 a.W.at+=C.HOUR;await a.desk.refresh();assert.equal(a.W.calls.filter(u=>u.includes('market_chart')).length,2);
});
