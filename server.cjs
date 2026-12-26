'use strict';
// Single-instance persistent assessment backend. No actual payment or messaging.
const http=require('node:http'), fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const {DatabaseSync,backup}=require('node:sqlite');
const F=require('./engine.cjs');
const {pdfBytes}=require('./invoice.cjs');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const equal=(a,b)=>{let x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y)};
const error=(status,message)=>Object.assign(Error(message),{status});
const allowedRoles=new Set(['admin','sales','accounts','cutting','inventory']);
function createServer({dbPath,users,webhookSecret,rateLimit=120,mode='simulation'}){
 if(mode!=='simulation')throw Error('Live mode is deliberately disabled: approved adapters and finance configuration are required.');
 if(typeof webhookSecret!=='string'||webhookSecret.length<32)throw Error('Use a webhook secret of at least 32 characters.');
 if(!users||!Object.keys(users).length)throw Error('Configure role credentials.');
 const credentials=Object.entries(users).map(([actor,u])=>{if(!/^[\w.-]{1,60}$/.test(actor)||!allowedRoles.has(u.role)||typeof u.token!=='string'||u.token.length<32)throw Error('Invalid credentials configuration');return {actor,role:u.role,digest:sha(u.token)}});
 if(new Set(credentials.map(c=>c.digest)).size!==credentials.length)throw Error('Tokens must be unique.');
 const db=new DatabaseSync(dbPath);
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS actions(actor TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, response TEXT NOT NULL, PRIMARY KEY(actor,id));
 CREATE TABLE IF NOT EXISTS ledger(seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, revision INTEGER NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL);
 `);
 db.prepare('INSERT OR IGNORE INTO state VALUES(1,0,?)').run(JSON.stringify(F.init()));
 const read=()=>{const r=db.prepare('SELECT revision,body FROM state WHERE id=1').get();return {revision:r.revision,state:JSON.parse(r.body)}};
 function transact(actor,action,key,fingerprint,mutate){
  db.exec('BEGIN IMMEDIATE');
  try{
   if(key){const old=db.prepare('SELECT fingerprint,response FROM actions WHERE actor=? AND id=?').get(actor,key);if(old){if(old.fingerprint!==fingerprint)throw error(409,'Idempotency key reused for different request.');db.exec('COMMIT');return {...JSON.parse(old.response),replayed:true}}}
   const r=read(),state=r.state,result=mutate(state),revision=r.revision+1;
   // All workflow effects, stock and audit persist in the same transaction.
   const prev=db.prepare('SELECT hash FROM ledger ORDER BY seq DESC LIMIT 1').get()?.hash||'GENESIS';
   const at=new Date().toISOString(),hash=sha(JSON.stringify([at,actor,action,revision,prev]));
   db.prepare('UPDATE state SET revision=?,body=? WHERE id=1').run(revision,JSON.stringify(state));
   db.prepare('INSERT INTO ledger(at,actor,action,revision,prev,hash) VALUES(?,?,?,?,?,?)').run(at,actor,action,revision,prev,hash);
   const response={ok:true,revision,result};
   if(key)db.prepare('INSERT INTO actions VALUES(?,?,?,?)').run(actor,key,fingerprint,JSON.stringify(response));
   db.exec('COMMIT');return response;
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 function auth(req){
  const m=(req.headers.authorization||'').match(/^Bearer (\S+)$/i);if(!m)throw error(401,'Bearer credential required.');
  const digest=sha(m[1]),u=credentials.find(c=>equal(c.digest,digest));if(!u)throw error(401,'Invalid credential.');return u;
 }
 const assertRole=(u,roles)=>{if(!roles.includes(u.role))throw error(403,'Your role cannot perform this operation.');};
 const rates=new Map();
 function limit(id){let r=rates.get(id),now=Date.now();if(!r||now-r.at>60000)r={at:now,count:0};r.count++;rates.set(id,r);if(rates.size>10000)for(const [k,v] of rates)if(now-v.at>60000)rates.delete(k);if(r.count>rateLimit)throw error(429,'Rate limit exceeded.');}
 function body(req){return new Promise((resolve,reject)=>{let chunks=[],size=0,tooLarge=false;req.on('data',c=>{size+=c.length;if(size>65536){tooLarge=true;chunks=[];}else if(!tooLarge)chunks.push(c)});req.on('end',()=>tooLarge?reject(error(413,'Request exceeds 64 KiB.')):resolve(Buffer.concat(chunks)));req.on('error',reject);})}
 function json(raw){try{const x=JSON.parse(raw);if(!x||typeof x!=='object'||Array.isArray(x))throw Error();return x}catch{throw error(400,'Expected JSON object.');}}
 function str(x,name,max=100){if(typeof x!=='string'||!x.trim()||x.length>max)throw error(400,'Invalid '+name);return x;}
 function hook(req,raw){
  const t=req.headers['x-webhook-timestamp'],sig=req.headers['x-webhook-signature'];
  if(typeof t!=='string'||!/^\d{10}$/.test(t)||Math.abs(Date.now()/1000-Number(t))>300||typeof sig!=='string')throw error(401,'Missing or expired signature.');
  const expected=crypto.createHmac('sha256',webhookSecret).update(t+'.').update(raw).digest('hex');if(!equal(sig,expected))throw error(401,'Invalid webhook signature.');
 }
 function restrict(o,role){
  if(role==='admin'||role==='accounts')return o;
  const {payment,paymentHistory,message,eventId,fingerprint,...safe}=o;
  if(role==='cutting')return {id:o.id,customer:o.customer,lines:o.lines.map(({code,name,qty})=>({code,name,qty})),pi:o.pi?{number:o.pi.number}:null,cuttingDone:o.cuttingDone,final:!!o.final};
  return {...safe,payment:payment?{verified:payment.verified,mismatch:payment.mismatch}:null};
 }
 function send(res,status,value){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-frame-options':'DENY','content-security-policy':"default-src 'none'"});res.end(JSON.stringify(value));}
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://localhost'),p=url.pathname,m=req.method;
   limit('ip:'+req.socket.remoteAddress);
   if(m==='GET'&&p==='/health'){return send(res,200,{ok:true,mode:'simulation',database:read().revision>=0?'ready':'unavailable'});}
   if(m==='POST'&&p==='/webhooks/inbound'){
    const raw=await body(req);hook(req,raw);const b=json(raw);
    str(b.eventId,'eventId');str(b.customer,'customer');str(b.message,'message',4000);
    if(!['order','payment'].includes(b.type))throw error(400,'Unsupported event type.');
    const result=transact('signed-webhook',b.type,'hook:'+b.type+':'+b.eventId,sha(raw),s=>{
     if(b.type==='order')return F.ingest(s,b);
     return F.paymentMessage(s,str(b.orderId,'orderId'),b);
    });
    return send(res,200,result);
   }
   const u=auth(req);limit('actor:'+u.actor);
   if(m==='GET'&&p==='/api/orders'){
    const {state,revision}=read();let orders=state.orders;
    if(u.role==='cutting')orders=orders.filter(o=>o.payment?.verified&&F.delivered(state,o.id,'cutting'));
    if(u.role==='accounts')orders=orders.filter(o=>o.payment);
    if(u.role==='inventory')orders=[];
    return send(res,200,{revision,orders:orders.map(o=>({...restrict(o,u.role),status:F.status(o,state)}))});
   }
   if(m==='GET'&&/^\/api\/orders\/ORD-\d+\/(pi|final)\.pdf$/.test(p)){
    const [, , , id, file]=p.split('/'),kind=file.split('.')[0],{state}=read();
    assertRole(u,['admin','sales','accounts','cutting']);const o=F.order(state,id);
    if(u.role==='cutting'&&(kind!=='pi'||!o.payment?.verified||!F.delivered(state,id,'cutting')))throw error(403,'Document not authorized.');
    if(u.role==='accounts'&&!o.payment)throw error(403,'No payment to review.');
    if(!o[kind==='final'?'final':'pi'])throw error(404,'Document not yet available.');
    const bytes=pdfBytes(o,kind);
    res.writeHead(200,{'content-type':'application/pdf','content-disposition':'attachment; filename="'+o[kind==='final'?'final':'pi'].number+'.pdf"','cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'"});return res.end(bytes);
   }
   if(m==='GET'&&p==='/api/stock'){assertRole(u,['admin','sales','inventory']);const {state,revision}=read();return send(res,200,{revision,stock:state.stock.map(r=>({...r,reserved:F.reserved(state,r.code),available:F.available(state,r.code)}))});}
   if(m==='GET'&&p==='/api/audit'){assertRole(u,['admin']);return send(res,200,{ledger:db.prepare('SELECT * FROM ledger ORDER BY seq').all(),workflow:read().state.audit});}
   if(m==='GET'&&p==='/api/outbox'){assertRole(u,['admin']);return send(res,200,{outbox:read().state.outbox});}
   if(m==='POST'&&p==='/api/action'){
    const raw=await body(req),b=json(raw),key=str(req.headers['idempotency-key'],'Idempotency-Key');
    const actions={
      repeat:['sales',s=>F.approveRepeat(s,str(b.orderId,'orderId'))],
      recheck:['sales',s=>F.recheck(s,str(b.orderId,'orderId'))],
      cancel:['sales',s=>F.cancel(s,str(b.orderId,'orderId'))],
      stock:['inventory',s=>{if(typeof b.quantity!=='number'||!Number.isFinite(b.quantity))throw error(400,'Numeric quantity required.');F.updateStock(s,str(b.code,'code'),b.quantity);return {code:b.code};}],
      importStock:['inventory',s=>{F.importStock(s,str(b.csv,'csv',60000));return {count:s.stock.length};}],
      verify:['accounts',s=>{if(b.confirmedBankCheck!==true)throw error(400,'Explicit simulated bank-check confirmation required.');return F.verify(s,str(b.orderId,'orderId'));}],
      correct:['accounts',s=>F.correctPayment(s,str(b.orderId,'orderId'))],
      finish:['cutting',s=>{if(b.confirmedCutting!==true)throw error(400,'Explicit cutting confirmation required.');return F.finish(s,str(b.orderId,'orderId'));}],
      retry:['admin',s=>{const n=s.outbox.find(n=>n.key===b.key);if(!n)throw error(404,'Notification not found.');if(n.attempts>=5&&n.status==='failed')throw error(409,'Retry limit reached. Manual review required.');return F.retry(s,n.key);}],
      simulateFailure:['admin',s=>{if(!['Customer','Accounts','Cutting','any',null].includes(b.channel))throw error(400,'Invalid channel.');s.failNext=b.channel;return {channel:b.channel};}]
    };
    const a=Object.hasOwn(actions,b.action)?actions[b.action]:null;if(!a)throw error(400,'Unknown action.');
    assertRole(u,['admin',a[0]]);
    const r=transact(u.actor,b.action,key,sha(raw),s=>{const value=a[1](s);return value?.id?restrict(value,u.role):value;});
    return send(res,200,r);
   }
   throw error(404,'Not found.');
  }catch(e){const status=e.status||(/SQLITE|database/i.test(e.message)?503:409);if(status>=500)console.error('Request failed:',status);send(res,status,{ok:false,error:status>=500?'Service temporarily unavailable.':e.message});}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=5000;
 return {server,db,read,async backup(destination){await backup(db,destination)},close(){db.close()}};
}
if(require.main===module){
 const users=JSON.parse(process.env.MONTLINO_USERS_JSON||'{}');
 const app=createServer({dbPath:process.env.DB_PATH||'montlino.sqlite',users,webhookSecret:process.env.WEBHOOK_SECRET,mode:process.env.MODE||'simulation'});
 app.server.listen(Number(process.env.PORT||8080),process.env.HOST||'127.0.0.1',()=>console.log('MONTLINO persistent sandbox listening'));
}
module.exports={createServer};
