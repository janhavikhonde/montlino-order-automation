'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createServer}=require('./server.cjs');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'montlino-')),dbPath=path.join(dir,'test.sqlite');
const users=Object.fromEntries(['admin','sales','accounts','cutting','inventory'].map(role=>[role,{role,token:crypto.randomBytes(32).toString('hex')}]));
const webhookSecret=crypto.randomBytes(32).toString('hex');
let app,url,passed=0,seq=0;
async function start(){app=createServer({dbPath,users,webhookSecret,rateLimit:1000});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));url='http://127.0.0.1:'+app.server.address().port;}
async function stop(){await new Promise(r=>app.server.close(r));app.close();}
async function request(p,{role,method='GET',data,headers={}}={}){const raw=data===undefined?undefined:JSON.stringify(data);const r=await fetch(url+p,{method,headers:{...(role?{authorization:'Bearer '+users[role].token}:{}),...(raw?{'content-type':'application/json'}:{}),...headers},body:raw});return {status:r.status,body:await r.json()};}
function sign(data,t=String(Math.floor(Date.now()/1000))){return {'x-webhook-timestamp':t,'x-webhook-signature':crypto.createHmac('sha256',webhookSecret).update(t+'.').update(JSON.stringify(data)).digest('hex')};}
const hook=(data,headers=sign(data))=>request('/webhooks/inbound',{method:'POST',data,headers});
const action=(role,data,key='action-'+(++seq))=>request('/api/action',{role,method:'POST',data,headers:{'idempotency-key':key}});
const ord=(eventId,customer,message)=>({type:'order',eventId,customer,message});
const test=async(name,fn)=>{await fn();console.log('PASS',name);passed++};
(async()=>{try{
 await start();
 await test('health and persistent DB ready',async()=>assert.equal((await request('/health')).body.database,'ready'));
 await test('anonymous order list denied',async()=>assert.equal((await request('/api/orders')).status,401));
 await test('invalid credential denied',async()=>assert.equal((await request('/api/orders',{headers:{authorization:'Bearer invalid'}})).status,401));
 const event=ord('evt1','Atlas','WLS-27 60 m');
 await test('unsigned webhook rejected',async()=>assert.equal((await hook(event,{})).status,401));
 await test('bad signature rejected',async()=>assert.equal((await hook(event,{'x-webhook-timestamp':String(Math.floor(Date.now()/1000)),'x-webhook-signature':'bad'})).status,401));
 await test('expired HMAC timestamp rejected',async()=>assert.equal((await hook(event,sign(event,String(Math.floor(Date.now()/1000)-600)))).status,401));
 let order;
 await test('signed order creates PI and reserves stock',async()=>{let r=await hook(event);assert.equal(r.status,200);order=r.body.result.order;assert(order.pi);assert.equal((await request('/api/stock',{role:'inventory'})).body.stock[0].available,20)});
 await test('replayed webhook remains idempotent',async()=>{assert((await hook(event)).body.replayed);assert.equal((await request('/api/orders',{role:'admin'})).body.orders.length,1)});
 await test('same event ID different content rejected',async()=>assert.equal((await hook({...event,message:'WLS-27 4 m'})).status,409));
 await test('concurrent incoming orders cannot oversell',async()=>{const results=await Promise.all([hook(ord('evt2','Harbor','WLS-27 15 m')),hook(ord('evt3','Mercer','WLS-27 15 m'))]);assert.equal(results.filter(x=>x.body.result.order.pi).length,1);assert.equal((await request('/api/stock',{role:'inventory'})).body.stock[0].available,5)});
 await test('sales cannot approve payment',async()=>assert.equal((await action('sales',{action:'verify',orderId:order.id,confirmedBankCheck:true})).status,403));
 await test('cutting cannot finalize before payment',async()=>assert.equal((await action('cutting',{action:'finish',orderId:order.id,confirmedCutting:true})).status,409));
 const payment={type:'payment',eventId:'pay1',orderId:order.id,customer:order.customer,message:order.pi.number+' paid INR '+order.pi.total+'. UTR: BANK-123456'};
 await test('signed payment captures reference without verification',async()=>{let r=await hook(payment);assert.equal(r.status,200);assert.equal(r.body.result.order.payment.verified,false)});
 await test('cutting sees only approved work',async()=>assert.equal((await request('/api/orders',{role:'cutting'})).body.orders.length,0));
 await test('explicit bank check required',async()=>assert.equal((await action('accounts',{action:'verify',orderId:order.id})).status,400));
 await test('Accounts approves and releases cutting',async()=>{assert.equal((await action('accounts',{action:'verify',orderId:order.id,confirmedBankCheck:true})).status,200);let rows=(await request('/api/orders',{role:'cutting'})).body.orders;assert.equal(rows.length,1);assert(!Object.hasOwn(rows[0],'payment'));});
 await test('explicit cutting confirmation required',async()=>assert.equal((await action('cutting',{action:'finish',orderId:order.id})).status,400));
 const finish={action:'finish',orderId:order.id,confirmedCutting:true};
 await test('final invoice generated only once',async()=>{assert.equal((await action('cutting',finish,'finish-1')).status,200);assert((await action('cutting',finish,'finish-1')).body.replayed);assert.equal((await request('/api/orders',{role:'admin'})).body.orders.find(o=>o.id===order.id).final.number,'INV-0001');assert.equal((await request('/api/stock',{role:'inventory'})).body.stock[0].onHand,20)});
 await test('conflicting action idempotency key blocked',async()=>assert.equal((await action('cutting',{...finish,confirmedCutting:false},'finish-1')).status,409));
 await test('unauthorized inventory edit denied',async()=>assert.equal((await action('sales',{action:'stock',code:'WLS-27',quantity:100})).status,403));
 await test('stock cannot drop below reservations; rollback preserved',async()=>{const before=app.read().revision;assert.equal((await action('inventory',{action:'stock',code:'WLS-27',quantity:0})).status,409);assert.equal(app.read().revision,before)});
 await test('outbox failure persists and retries safely',async()=>{assert.equal((await action('admin',{action:'simulateFailure',channel:'Customer'})).status,200);let o=(await hook(ord('evt4','Harbor','CTN-14 2 m'))).body.result.order;let n=(await request('/api/outbox',{role:'admin'})).body.outbox.find(x=>x.orderId===o.id);assert.equal(n.status,'failed');assert.equal((await action('admin',{action:'retry',key:n.key})).body.result.status,'delivered');});
 await test('accounts cannot read admin audit',async()=>assert.equal((await request('/api/audit',{role:'accounts'})).status,403));
 await test('audit hash chain verifies',async()=>{const {ledger}= (await request('/api/audit',{role:'admin'})).body;let prev='GENESIS';for(const a of ledger){assert.equal(a.prev,prev);assert.equal(a.hash,crypto.createHash('sha256').update(JSON.stringify([a.at,a.actor,a.action,a.revision,a.prev])).digest('hex'));prev=a.hash;}assert(ledger.length>0);});
 await test('backup is readable and includes orders',async()=>{const dest=path.join(dir,'backup.sqlite');await app.backup(dest);const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(dest,{readOnly:true});assert(JSON.parse(db.prepare('SELECT body FROM state WHERE id=1').get().body).orders.length>=4);db.close()});
 await test('restart preserves invoice, stock and idempotency',async()=>{await stop();await start();let rows=(await request('/api/orders',{role:'admin'})).body.orders;assert.equal(rows.find(o=>o.id===order.id).final.number,'INV-0001');assert((await hook(event)).body.replayed);assert.equal((await request('/api/stock',{role:'inventory'})).body.stock[0].onHand,20)});
 await test('authenticated PI and invoice PDFs are downloadable',async()=>{for(const kind of ['pi','final']){const r=await fetch(url+'/api/orders/'+order.id+'/'+kind+'.pdf',{headers:{authorization:'Bearer '+users.admin.token}});assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'application/pdf');assert(Buffer.from(await r.arrayBuffer()).subarray(0,8).toString().startsWith('%PDF-1.4'))}});
 await test('cutting denied final invoice PDF',async()=>{const r=await fetch(url+'/api/orders/'+order.id+'/final.pdf',{headers:{authorization:'Bearer '+users.cutting.token}});assert.equal(r.status,403)});
 await test('real mode fails closed' ,async()=>assert.throws(()=>createServer({dbPath,users,webhookSecret,mode:'live'})));
 console.log(passed+' persistent backend tests passed');
 }finally{if(app?.server.listening)await stop();fs.rmSync(dir,{recursive:true,force:true})}})().catch(e=>{console.error(e);process.exitCode=1});
