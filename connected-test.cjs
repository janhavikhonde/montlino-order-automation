'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),http=require('node:http');
const {createDemoServer}=require('./demo-server.cjs'),{makeSealedStore,handle}=require('./demo-api.cjs');
let count=0;async function check(label,fn){await fn();console.log('PASS',label);count++}
const db=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'montlino-connected-')),'demo.sqlite');
let srv,url,store,mode;
async function start(local){mode=local?'SQLite':'sealed';if(local){const app=createDemoServer(db);srv=app.server;store=app.store;}else{const key=crypto.randomBytes(32).toString('hex');store=null;srv=http.createServer(async(req,res)=>{try{let b='';for await(const c of req)b+=c;res.end(JSON.stringify(await handle(makeSealedStore(key),JSON.parse(b))));}catch(e){res.statusCode=e.status||409;res.end(JSON.stringify({ok:false,error:e.message}));}});}
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));url='http://127.0.0.1:'+srv.address().port;}
async function stop(){await new Promise(r=>srv.close(r));if(store)await store.dispose();}
async function flow(local){
 await start(local);let token='',rev=0,state,requestId;
 const send=async(op,payload={},override={})=>{let r=await fetch(url+'/api/demo',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operation:op,payload,token,requestId:crypto.randomUUID(),...override})});let j=await r.json();if(j.ok){if(j.token)token=j.token;if(j.state)state=j.state;rev=j.revision;}return {status:r.status,...j};};
 try{
 await check(mode+' — connect and initialize',async()=>{let r=await send('load');assert(r.ok);assert.equal(state.orders.length,0);assert(token);});
 const incoming={eventId:'demo-e1',customer:'Atlas Tailoring',message:'WLS-27 12 m and 5 m of CTN-14'};
 let o;await check(mode+' — server extracts order and reserves stock',async()=>{let r=await send('ingest',incoming);assert(r.ok);o=r.result.order;assert.equal(o.pi.total,21682.5);assert(o.reserved);assert.equal(rev,1)});
 await check(mode+' — server PDF generated',async()=>{let r=await send('pdf',{id:o.id,kind:'pi'});assert(Buffer.from(r.pdf,'base64').toString().startsWith('%PDF-1.4'));assert.equal(r.filename,'PI-0001.pdf')});
 await check(mode+' — repeated webhook does not duplicate',async()=>{let r=await send('ingest',incoming);assert(r.result.duplicate);assert.equal(state.orders.length,1)});
 await check(mode+' — final invoice blocked before payment',async()=>assert.equal((await send('finish',{id:o.id,confirmed:true})).status,409));
 const payment={id:o.id,eventId:'demo-p1',customer:o.customer,message:o.pi.number+' paid INR '+o.pi.total+'. UTR: DEMO-345678'};
 await check(mode+' — payment capture and Accounts notification',async()=>{let r=await send('payment',payment);assert(r.result.order.payment);assert(state.outbox.some(n=>n.kind==='accounts'&&n.status==='delivered'));assert(!state.orders[0].payment.verified)});
 await check(mode+' — approval requires confirmation',async()=>assert.equal((await send('verify',{id:o.id})).status,400));
 await check(mode+' — verified Accounts releases Cutting',async()=>{assert((await send('verify',{id:o.id,confirmed:true})).ok);assert(state.outbox.some(n=>n.kind==='cutting'&&n.status==='delivered'))});
 await check(mode+' — Cutting completes and stock consumed',async()=>{assert((await send('finish',{id:o.id,confirmed:true})).ok);assert.equal(state.orders[0].final.number,'INV-0001');assert.equal(state.stock.find(x=>x.code==='WLS-27').onHand,68)});
 await check(mode+' — final PDF download',async()=>{let r=await send('pdf',{id:o.id,kind:'final'});assert.equal(r.filename,'INV-0001.pdf');assert(Buffer.from(r.pdf,'base64').toString().includes('INV-0001'))});
 await check(mode+' — state survives reload',async()=>{assert((await send('load')).ok);assert.equal(state.orders[0].final.number,'INV-0001')});
 await check(mode+' — insufficient stock blocks PI',async()=>{let r=await send('ingest',{eventId:'e2',customer:'Harbor Textiles',message:'VSC-12 25 m'});assert(!r.result.order.pi);assert(r.result.order.issues.length)});
 await check(mode+' — notification failure and retry',async()=>{assert((await send('arm',{channel:'Customer'})).ok);let r=await send('ingest',{eventId:'e3',customer:'Studio Mercer',message:'CTN-14 2 m'});let n=state.outbox.find(n=>n.orderId===r.result.order.id);assert.equal(n.status,'failed');assert.equal((await send('retry',{id:n.key})).result.status,'delivered')});
 await check(mode+' — new session isolated',async()=>{const old=token;let r=await send('load',{}, {token:''});assert.equal(r.state.orders.length,0);token=old;await send('load');assert.equal(state.orders.length,3)});
 await check(mode+' — tampered session rejected',async()=>{const prev=token;let altered=token.slice(0,10)+(token[10]==='a'?'b':'a')+token.slice(11);assert.equal((await send('load',{}, {token:altered})).status,401);token=prev});
 if(local){await check('SQLite — backend restart preserves final invoice',async()=>{await stop();await start(true);assert((await send('load')).ok);assert(state.orders.some(x=>x.final?.number==='INV-0001'))});}
 await check(mode+' — reset creates clean isolated workspace',async()=>{assert((await send('reset')).ok);assert.equal(state.orders.length,0)});
 }finally{await stop()}}
(async()=>{await flow(true);await flow(false);console.log(count+' connected API tests passed');})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(path.dirname(db),{recursive:true,force:true}));
