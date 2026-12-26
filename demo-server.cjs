'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{makeSQLiteStore,handle}=require('./demo-api.cjs');
function createDemoServer(dbPath){
 const store=makeSQLiteStore(dbPath);
 const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  const route=new URL(req.url,'http://localhost').pathname;
  if(req.method==='GET'&&['/','/index.html','/readiness.html','/sample-stock.csv','/test-results.txt'].includes(route)){
   const name=route==='/'?'index.html':route.slice(1);res.setHeader('Content-Type',name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.csv')?'text/csv':'text/plain');return res.end(fs.readFileSync(path.join(__dirname,name)));
  }
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST'||route!=='/api/demo'){res.statusCode=404;return res.end(JSON.stringify({ok:false,error:'Not found'}));}
  try{let body='',size=0;for await(const chunk of req){size+=chunk.length;if(size<=1000000)body+=chunk;}if(size>1000000)throw Object.assign(Error('Request too large'),{status:413});
   const r=await handle(store,JSON.parse(body));res.end(JSON.stringify(r));
  }catch(e){res.statusCode=e.status||409;res.end(JSON.stringify({ok:false,error:e.message}));}
 });
 return {server,store};
}
if(require.main===module){const {server}=createDemoServer(process.env.DEMO_DB_PATH||'montlino-demo.sqlite');server.listen(Number(process.env.PORT||8080),'127.0.0.1',()=>console.log('Connected MONTLINO SQLite demo listening on http://127.0.0.1:'+ (process.env.PORT||8080)));}
module.exports={createDemoServer};
