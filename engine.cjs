/* FabricFlow assessment engine: deterministic, simulated adapters, no external calls. */
(function(root,factory){const api=factory();if(typeof module!=="undefined")module.exports=api;else root.FabricFlow=api;})(globalThis,()=>{
const SAMPLE=[
 {code:"WLS-27",name:"Forest Green Hopsack Checks (sample rate)",onHand:80,price:1450},
 {code:"CTN-14",name:"Cotton twill / sand",onHand:120,price:650},
 {code:"LIN-08",name:"Linen / natural",onHand:42,price:950},
 {code:"VSC-12",name:"Viscose / navy",onHand:9,price:510},
 {code:"SLK-05",name:"Silk blend / ivory",onHand:0,price:1850},
 {code:"WLS-31",name:"Wool blend / midnight",onHand:65,price:1520}
];
const copy=x=>JSON.parse(JSON.stringify(x)), time=()=>new Date().toISOString(), round=n=>Math.round((n+Number.EPSILON)*100)/100;
const currency=n=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:2}).format(n);
function init(){return {stock:copy(SAMPLE),orders:[],events:{},outbox:[],audit:[],counter:0,failNext:null,version:1}}
function log(s,type,detail,orderId=null){s.audit.unshift({at:time(),type,detail,orderId});}
function order(s,id){const o=s.orders.find(a=>a.id===id);if(!o)throw Error("Order not found");return o}
function reserved(s,code){return round(s.orders.filter(o=>o.reserved&&!o.final).flatMap(o=>o.lines).filter(l=>l.code===code).reduce((a,l)=>a+l.qty,0))}
function available(s,code){const row=s.stock.find(r=>r.code===code);return row?round(row.onHand-reserved(s,code)):0}
function parseOrder(message){
 const cleaned=message.trim().replace(/^(?:hi|hello|good morning)[,! ]*\s*/i,"").replace(/^(?:please\s+)?(?:send|order|need|required)\s*:?\s*/i,"").replace(/\s+(?:please|thanks|thank you)[.!]?$/i,"");
 const lines=cleaned.split(/\n|;|,(?!\d)|\s+and\s+/i).map(x=>x.trim()).filter(Boolean).filter(x=>!/^order\s*:?$/i.test(x));
 if(!lines.length)throw Error("No order lines found. Use CODE 12 m, one per line.");
 if(lines.length>20)throw Error("Maximum 20 line items per order.");
 const found=new Map();
 for(const l of lines){
   const forward=l.match(/^(?:please\s+)?([A-Z][A-Z0-9]{1,11}-[A-Z0-9]{1,12})\s*(?:[:=x×-]\s*)?(\d+(?:\.\d{1,2})?)\s*(?:m|metres?|meters?)?$/i);
   const reverse=l.match(/^(\d+(?:\.\d{1,2})?)\s*(?:m|metres?|meters?)\s*(?:of\s+)?([A-Z][A-Z0-9]{1,11}-[A-Z0-9]{1,12})$/i);
   const m=forward||(reverse?[reverse[0],reverse[2],reverse[1]]:null);
   if(!m)throw Error("Unclear order line: "+l+". Expected format WLS-27 12 m.");
   const code=m[1].toUpperCase(), qty=Number(m[2]);
   if(!Number.isFinite(qty)||qty<=0||qty>10000)throw Error("Quantity must be positive and at most 10,000 metres.");
   found.set(code,round((found.get(code)||0)+qty));if(found.get(code)>10000)throw Error("Combined quantity exceeds 10,000 metres.");
 }
 return [...found].map(([code,qty])=>({code,qty})).sort((a,b)=>a.code.localeCompare(b.code))
}
function status(o,s){
 if(o.cancelled)return "Cancelled";
 if(o.final)return delivered(s,o.id,"customer-final")?"Invoiced":"Invoice delivery failed";
 if(o.duplicateOf&&!o.repeatApproved)return "Duplicate review";
 if(o.issues.length)return "Stock exception";
 if(!o.pi)return "Received";
 if(!delivered(s,o.id,"customer-pi"))return "PI delivery failed";
 if(!o.payment)return "Awaiting payment";
 if(!o.payment.verified)return delivered(s,o.id,"accounts")?"Accounts review":"Accounts delivery failed";
 if(!delivered(s,o.id,"cutting"))return "Cutting delivery failed";
 return "Cutting in progress";
}
function delivered(s,id,kind){return s.outbox.some(n=>n.orderId===id&&n.kind===kind&&n.status==="delivered")}
function attempt(s,n){
 n.attempts++;n.updatedAt=time();
 if(s.failNext===n.channel || s.failNext==="any"){s.failNext=null;n.status="failed";n.error="Simulated transport failure";log(s,"Failure",n.channel+": "+n.error,n.orderId)}
 else {n.status="delivered";n.error=null;log(s,"Notification",n.channel+" delivery simulated",n.orderId)}
}
function notify(s,o,kind,channel,text,document=null){
 let n=s.outbox.find(m=>m.orderId===o.id&&m.kind===kind&&m.status!=="superseded");
 if(n)return n;
 const base=o.id+":"+kind;const versions=s.outbox.filter(m=>m.orderId===o.id&&m.kind===kind).length;
 n={key:base+(versions?":"+(versions+1):""),orderId:o.id,kind,channel,body:text,document,status:"queued",attempts:0,createdAt:time()};s.outbox.unshift(n);attempt(s,n);return n;
}
function retry(s,key){let n=s.outbox.find(n=>n.key===key);if(!n)throw Error("Notification not found");if(n.status!=="failed")return n;attempt(s,n);return n}
function assess(s,o){
 if(o.reserved||o.cancelled||o.final)return o;
 o.issues=[];
 for(const l of o.lines){
  const row=s.stock.find(x=>x.code===l.code);
  if(!row)o.issues.push(l.code+" is not in the stock sheet.");
  else if(available(s,l.code)<l.qty)o.issues.push(l.code+": requested "+l.qty+" m; available "+available(s,l.code)+" m.");
 }
 if(o.issues.length){log(s,"Exception",o.issues.join(" | "),o.id);return o}
 o.lines=o.lines.map(l=>{const r=s.stock.find(x=>x.code===l.code);return {...l,name:r.name,rate:r.price,amount:round(l.qty*r.price)}});
 o.reserved=true;
 const subtotal=round(o.lines.reduce((a,l)=>a+l.amount,0));
 // Illustrative 5% tax, not a tax determination.
 const tax=round(subtotal*0.05);
 o.pi={number:"PI-"+o.id.slice(4),date:time(),subtotal,tax,total:round(subtotal+tax)};
 log(s,"Stock","All items available; stock reserved",o.id);log(s,"Document",o.pi.number+" generated",o.id);
 notify(s,o,"customer-pi","Customer",o.customer+": "+o.pi.number+" | total "+currency(o.pi.total)+". Please share payment reference and amount.","pi");
 return o
}
function ingest(s,{eventId,customer,message}){
 eventId=String(eventId||"").trim();customer=String(customer||"").trim();message=String(message||"");
 if(!eventId||eventId.length>100||!customer||customer.length>100)throw Error("Customer and valid message ID are required.");
 const key="evt:"+eventId;
 if(Object.hasOwn(s.events,key)){const existing=s.events[key];if(existing.customer!==customer||existing.message!==message)throw Error("Message ID already used for different content. Check the source.");
  log(s,"Duplicate","Ignored replay "+eventId,existing.orderId);return {duplicate:true,order:existing.orderId?order(s,existing.orderId):null,error:existing.error||null}}
 let lines;
 try{lines=parseOrder(message)}catch(e){s.events[key]={customer,message,error:e.message};log(s,"Rejected",e.message);return {error:e.message}}
 const fingerprint=JSON.stringify([customer.toLowerCase(),lines]);const previous=s.orders.find(o=>o.fingerprint===fingerprint&&!o.cancelled);
 const id="ORD-"+String(++s.counter).padStart(4,"0");
 const o={id,customer,eventId,message,fingerprint,lines,issues:[],reserved:false,pi:null,payment:null,paymentHistory:[],cuttingDone:false,final:null,cancelled:false,duplicateOf:previous?.id||null,repeatApproved:false,createdAt:time()};
 s.orders.unshift(o);s.events[key]={customer,message,orderId:id};log(s,"Received","Webhook "+eventId+" parsed: "+lines.map(l=>l.code+" "+l.qty+"m").join(", "),id);
 if(previous){log(s,"Duplicate","Similar order "+previous.id+" held for employee review",id);return {order:o,review:true}}
 assess(s,o);return {order:o}
}
function approveRepeat(s,id){const o=order(s,id);if(!o.duplicateOf||o.repeatApproved||o.cancelled)throw Error("No repeat order pending");o.repeatApproved=true;log(s,"Approval","Employee confirmed intentional repeat",id);return assess(s,o)}
function recheck(s,id){const o=order(s,id);if(o.duplicateOf&&!o.repeatApproved)throw Error("Review repeat order first");if(o.cancelled||o.pi)throw Error("Order cannot be rechecked");return assess(s,o)}
function capture(s,id,reference,amount){
 const o=order(s,id);reference=String(reference||"").trim().toUpperCase();amount=Number(amount);
 if(o.cancelled||o.final||!o.pi||!delivered(s,id,"customer-pi"))throw Error("PI must be delivered before payment is recorded.");
 if(o.payment)throw Error("Payment already recorded for this PI.");
 if(!/^[A-Z0-9][A-Z0-9-]{5,39}$/.test(reference)||!Number.isFinite(amount)||amount<=0)throw Error("Enter a valid payment reference (6–40 characters) and positive amount.");
 if(s.orders.some(x=>x.id!==id&&(x.payment?.reference===reference||(x.paymentHistory||[]).some(p=>p.reference===reference))))throw Error("Payment reference already used for another order.");
 o.payment={reference,amount:round(amount),verified:false,capturedAt:time(),mismatch:round(amount)!==o.pi.total};
 log(s,"Payment","Reference captured; employee verification required"+(o.payment.mismatch?" (amount mismatch)":""),id);
 notify(s,o,"accounts","Accounts","Verify "+o.customer+" | "+o.pi.number+" | Ref "+reference+" | reported "+currency(amount)+" / due "+currency(o.pi.total),"pi");
 return o
}
function paymentMessage(s,id,{eventId,message,customer}){
 const o=order(s,id); const key="pay:"+String(eventId||"").trim();
 if(!eventId||!message||!customer)throw Error("Payment webhook ID, customer and message are required.");
 if(customer!==o.customer)throw Error("Payment sender does not match the customer on this PI.");
 if(Object.hasOwn(s.events,key)){
 const e=s.events[key];if(e.orderId!==id||e.message!==message)throw Error("Payment event ID reused with different content.");
 log(s,"Duplicate","Ignored payment webhook replay "+eventId,id);return {duplicate:true,order:o};}
 const refs=[...message.matchAll(/(?:UTR|transaction(?:\s+id)?|reference|ref)\s*(?:[:#=-]\s*|\s+)([A-Z0-9][A-Z0-9-]{5,39})\b/gi)];
 const amounts=[...message.matchAll(/(?:amount\s*[:=]?\s*(?:INR|Rs\.?|₹)?\s*|(?:INR|Rs\.?|₹)\s*)([0-9]+(?:,[0-9]{2,3})*(?:\.[0-9]{1,2})?)\b/gi)];
 const pis=[...message.matchAll(/\bPI-\d+\b/gi)];
 if(refs.length!==1||amounts.length!==1||pis.length!==1)throw Error("Ambiguous payment. Include exactly one PI number, amount and UTR/reference.");
 if(pis[0][0].toUpperCase()!==o.pi?.number)throw Error("Payment PI number does not match selected order.");
 capture(s,id,refs[0][1],Number(amounts[0][1].replace(/,/g,"")));
 s.events[key]={orderId:id,customer,message};o.payment.sourceMessage=message;o.payment.eventId=eventId;
 return {order:o,duplicate:false};
}
function updateStock(s,code,onHand){
 const r=s.stock.find(x=>x.code===code);onHand=Number(onHand);
 if(!r||!Number.isFinite(onHand)||onHand<0||onHand<reserved(s,code))throw Error("Stock must be nonnegative and at least the reserved quantity.");
 const old=r.onHand;r.onHand=round(onHand);log(s,"Stock",code+" sample sheet updated: "+old+" → "+r.onHand+" m");
}
function verify(s,id){
 const o=order(s,id);
 if(!o.payment||o.payment.verified||o.cancelled||o.final)throw Error("No unverified payment.");
 if(o.payment.mismatch)throw Error("Reported amount differs from PI. Reconcile before approval.");
 if(!delivered(s,id,"accounts"))throw Error("Accounts notification failed. Retry before verification.");
 o.payment.verified=true;o.payment.verifiedAt=time();log(s,"Approval","Accounts confirmed receipt against bank record (simulated)",id);
 notify(s,o,"cutting","Cutting","Release "+o.pi.number+" | "+o.customer+" | "+o.lines.map(l=>l.code+" "+l.qty+" m").join(", "),"pi");return o
}
function correctPayment(s,id){
 const o=order(s,id);if(!o.payment||o.payment.verified||o.final||o.cancelled)throw Error("Only unverified payments may be corrected.");
 // Keep previous reference reserved in audit; remove current notification, a new attempt is a new version.
 log(s,"Correction","Accounts rejected prior reference "+o.payment.reference,id);
 o.paymentHistory=o.paymentHistory||[];o.paymentHistory.push({...o.payment,rejectedAt:time()});
 for(const n of s.outbox.filter(n=>n.orderId===id&&n.kind==="accounts"&&n.status!=="superseded")){n.status="superseded";n.updatedAt=time();}
 o.payment=null;return o
}
function finish(s,id){
 const o=order(s,id);
 if(o.final)return o;
 if(o.cancelled||!o.payment?.verified||!delivered(s,id,"cutting")||!o.reserved)throw Error("Accounts approval and cutting delivery are required.");
 for(const l of o.lines){const row=s.stock.find(x=>x.code===l.code);if(!row||row.onHand<l.qty)throw Error("Stock reconciliation error.");}
 o.cuttingDone=true;log(s,"Approval","Cutting team confirmed processing complete",id);
 for(const l of o.lines){const row=s.stock.find(x=>x.code===l.code);row.onHand=round(row.onHand-l.qty);}
 o.reserved=false;o.final={...o.pi,number:"INV-"+id.slice(4),date:time(),sourcePI:o.pi.number};
 log(s,"Document",o.final.number+" automatically generated; reserved stock consumed",id);
 notify(s,o,"customer-final","Customer",o.customer+": final commercial invoice "+o.final.number+" | "+currency(o.final.total),"final");return o
}
function cancel(s,id){const o=order(s,id);if(o.payment||o.final||o.cancelled)throw Error("Cannot cancel after payment capture; manual reconciliation required.");o.cancelled=true;o.reserved=false;log(s,"Approval","Employee cancelled order; reservation released",id);return o}
function importStock(s,csv){
 const rows=csv.trim().split(/\r?\n/);if(rows.length>200)throw Error("Maximum 199 stock rows for demo.");
 if(rows.shift()?.trim().toLowerCase()!=="code,name,onhand,price")throw Error("CSV header must be code,name,onHand,price.");
 const next=[],seen=new Set();
 for(const line of rows){if(!line.trim())continue;const cells=line.split(",").map(x=>x.trim());if(cells.length!==4)throw Error("Expected four comma-separated columns (names without commas).");let [code,name,onHand,price]=cells;code=code.toUpperCase();if(!/^[A-Z][A-Z0-9]{1,11}-[A-Z0-9]{1,12}$/.test(code)||!name||seen.has(code)||onHand===""||price===""||!Number.isFinite(+onHand)||+onHand<0||!Number.isFinite(+price)||+price<=0||+price>1000000)throw Error("Invalid stock row: "+line);if(+onHand<reserved(s,code))throw Error(code+" has existing reservations larger than new on-hand stock.");seen.add(code);next.push({code,name,onHand:round(+onHand),price:round(+price)});}
 if(!next.length)throw Error("Stock sheet requires at least one row.");
 for(const r of s.stock){if(reserved(s,r.code)>0&&!seen.has(r.code))throw Error("Cannot remove reserved fabric "+r.code);}
 s.stock=next;log(s,"Stock","Sample Google Sheets CSV imported ("+next.length+" rows)");
}
function exportStock(s){return ["code,name,onHand,price",...s.stock.map(r=>[r.code,r.name,r.onHand,r.price].join(","))].join("\n")}
return {init,copy,currency,parseOrder,paymentMessage,updateStock,ingest,approveRepeat,recheck,capture,verify,correctPayment,finish,cancel,importStock,exportStock,retry,reserved,available,status,delivered,order,log};
});
