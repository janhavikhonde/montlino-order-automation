'use strict';
const {makeSealedStore,handle}=require('../demo-api.cjs');
module.exports=async (req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method!=='POST'){res.statusCode=405;return res.end(JSON.stringify({ok:false,error:'POST required'}));}
 res.setHeader('Content-Type','application/json; charset=utf-8');
 try{
  let b=req.body;if(typeof b==='string')b=JSON.parse(b);
  if(!b||JSON.stringify(b).length>1000000)throw Object.assign(Error('Invalid or oversized request'),{status:413});
  const r=await handle(makeSealedStore(process.env.MONTLINO_DEMO_SESSION_KEY),b);
  res.statusCode=200;res.end(JSON.stringify(r));
 }catch(e){res.statusCode=e.status||409;res.end(JSON.stringify({ok:false,error:res.statusCode>=500?'Backend configuration unavailable.':e.message}));}
};
