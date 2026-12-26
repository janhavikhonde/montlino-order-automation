'use strict';
const crypto=require('node:crypto'), F=require('./engine.cjs'), {pdfBytes}=require('./invoice.cjs');
const err=(status,message)=>Object.assign(Error(message),{status});
const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
const clean=(value,label,max=100)=>{if(typeof value!=='string'||!value.trim()||value.length>max)throw err(400,'Invalid '+label);return value;};
const newSession=()=>({id:crypto.randomUUID(),revision:0,state:F.init(),processed:{},expires:Date.now()+7*86400000});
function makeSealedStore(secret){
 if(typeof secret!=='string'||secret.length<32)throw err(503,'Server session key not configured.');
 const key=crypto.createHash('sha256').update(secret).digest();
 return {mode:'sealed-server-session',
  async load(token){if(!token)return newSession();try{
   if(typeof token!=='string'||token.length>900000)throw Error();
   const [iv,tag,body]=token.split('.').map(x=>Buffer.from(x,'base64url'));
   const decipher=crypto.createDecipheriv('aes-256-gcm',key,iv);decipher.setAuthTag(tag);
   const session=JSON.parse(Buffer.concat([decipher.update(body),decipher.final()]));
   if(session.expires<Date.now())throw Error();return session;
  }catch{throw err(401,'Session expired or invalid. Reset the demo workspace.');}},
  async save(session){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);const encrypted=Buffer.concat([c.update(JSON.stringify(session)),c.final()]);return [iv,c.getAuthTag(),encrypted].map(x=>x.toString('base64url')).join('.');}
 };
}
function makeSQLiteStore(dbPath){
 const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(dbPath);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS demo_sessions (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL, expires INTEGER NOT NULL)');
 return {mode:'sqlite-persistent',
 async load(token){if(!token)return newSession();if(typeof token!=='string'||!/^[-a-f0-9]{36}$/.test(token))throw err(401,'Invalid session.');const row=db.prepare('SELECT body,expires FROM demo_sessions WHERE id=?').get(token);if(!row||row.expires<Date.now())throw err(401,'Session expired or invalid. Reset the demo workspace.');return JSON.parse(row.body)},
 async save(s,expected){const body=JSON.stringify(s);if(expected===null){db.prepare('INSERT INTO demo_sessions VALUES(?,?,?,?)').run(s.id,s.revision,body,s.expires)}else{const r=db.prepare('UPDATE demo_sessions SET revision=?,body=?,expires=? WHERE id=? AND revision=?').run(s.revision,body,s.expires,s.id,expected);if(!r.changes)throw err(409,'Workspace changed in another tab. Refresh and retry.');}return s.id},
 async dispose(){db.close()}
 };
}
function action(s,operation,b){
 switch(operation){
 case 'ingest': return F.ingest(s,{eventId:clean(b.eventId,'event ID'),customer:clean(b.customer,'customer'),message:clean(b.message,'message',4000)});
 case 'payment': return F.paymentMessage(s,clean(b.id,'order'),{eventId:clean(b.eventId,'payment event'),message:clean(b.message,'payment message',4000),customer:clean(b.customer,'customer')});
 case 'stockedit': if(typeof b.quantity!=='number'||!Number.isFinite(b.quantity)||b.quantity>1000000)throw err(400,'Invalid quantity');F.updateStock(s,clean(b.code,'code'),b.quantity);return {};
 case 'repeat': return F.approveRepeat(s,clean(b.id,'order'));
 case 'recheck': return F.recheck(s,clean(b.id,'order'));
 case 'cancel': return F.cancel(s,clean(b.id,'order'));
 case 'verify': if(!b.confirmed)throw err(400,'Accounts bank-check confirmation required.');return F.verify(s,clean(b.id,'order'));
 case 'correct': return F.correctPayment(s,clean(b.id,'order'));
 case 'finish': if(!b.confirmed)throw err(400,'Cutting completion confirmation required.');return F.finish(s,clean(b.id,'order'));
 case 'retry': {const n=s.outbox.find(n=>n.key===b.id);if(!n)throw err(404,'Notification not found.');if(n.attempts>=5&&n.status==='failed')throw err(409,'Retry limit reached.');return F.retry(s,n.key);}
 case 'arm': if(!['Customer','Accounts','Cutting','any',null].includes(b.channel))throw err(400,'Invalid channel.');s.failNext=b.channel;return {};
 case 'import': F.importStock(s,clean(b.csv,'CSV',60000));return {};
 default:throw err(400,'Unknown operation.');
 }
}
async function handle(store,request){
 if(!request||typeof request!=='object'||Array.isArray(request))throw err(400,'JSON object required.');
 const {operation,token,payload={},requestId}=request;
 if(typeof operation!=='string'||!payload||typeof payload!=='object'||Array.isArray(payload))throw err(400,'Invalid request.');
 if(operation==='reset'){const x=newSession();return {ok:true,mode:store.mode,token:await store.save(x,null),revision:x.revision,state:x.state};}
 const session=await store.load(token), expected=token?session.revision:null;
 if(operation==='load')return {ok:true,mode:store.mode,token:token||await store.save(session,null),revision:session.revision,state:session.state};
 if(!token)throw err(401,'Initialize a session first.');
 if(operation==='pdf'){
  const o=F.order(session.state,clean(payload.id,'order')),k=payload.kind;
  if(!['pi','final'].includes(k))throw err(400,'Invalid document.');
  const d=k==='final'?o.final:o.pi;if(!d)throw err(404,'Document not available.');
  return {ok:true,mode:store.mode,revision:session.revision,pdf:pdfBytes(o,k).toString('base64'),filename:d.number+'.pdf'};
 }
 clean(requestId,'request ID');
 const fp=digest(JSON.stringify([operation,payload])),old=session.processed['req:'+requestId];
 if(old){if(old.fp!==fp)throw err(409,'Request ID reused with different data.');return {ok:true,mode:store.mode,token,revision:session.revision,state:session.state,result:old.result,replayed:true};}
 if(Object.keys(session.processed).length>=150||session.state.orders.length>=50&&operation==='ingest')throw err(409,'Sample session limit reached; reset workspace.');
 const result=action(session.state,operation,payload);
 session.revision++;session.processed['req:'+requestId]={fp,result:F.copy(result)};
 if(JSON.stringify(session).length>350000)throw err(413,'Sample workspace storage limit reached.');
 return {ok:true,mode:store.mode,token:await store.save(session,expected),revision:session.revision,state:session.state,result};
}
module.exports={makeSealedStore,makeSQLiteStore,handle,err};
