'use strict';
function pdfBytes(o,k){
 const d=k==="final"?o.final:o.pi;if(!d)throw Error("Document unavailable");
 // Minimal standard PDF with ASCII-only strings; line table and totals fit a page for up to 20 parsed items.
 const pEsc=t=>String(t).replace(/[^\x20-\x7e]/g,"?").replace(/[\\()]/g,"\\$&");
 const T=(x,y,str,size=11,font="F1")=>"BT /"+font+" "+size+" Tf "+x+" "+y+" Td ("+pEsc(str)+") Tj ET\n";
 const R=(x,y,w,h,fill)=>fill+" rg "+x+" "+y+" "+w+" "+h+" re f\n";
 const money=n=>"INR "+Number(n).toFixed(2);
 let c=R(0,755,595,87,"0.10 0.23 0.18")+"1 1 1 rg\n"+T(38,800,"MONTLINO",22,"F2")+T(38,779,"ASSESSMENT DEMO",10)+T(320,800,k==="final"?"COMMERCIAL INVOICE":"PROFORMA INVOICE",15,"F2")+T(320,777,d.number+"  |  "+new Date(d.date).toLocaleDateString("en-GB",{timeZone:"Asia/Kolkata"}),10);
 c+="0.10 0.19 0.15 rg\n"+T(38,730,"Bill to: "+o.customer.slice(0,65),13,"F2")+T(38,712,"Order: "+o.id+(d.sourcePI?"  |  Source PI: "+d.sourcePI:""),10);
 c+=R(38,676,519,22,"0.91 0.94 0.91")+"0.1 0.2 0.15 rg\n"+T(45,683,"Fabric / description",10,"F2")+T(305,683,"Qty (m)",10,"F2")+T(375,683,"Rate / m",10,"F2")+T(477,683,"Amount",10,"F2");
 let y=661;for(const l of o.lines){c+=T(45,y,(l.code+" / "+l.name).slice(0,42),9)+T(305,y,String(l.qty),9)+T(375,y,money(l.rate),9)+T(477,y,money(l.amount),9);y-=19;}
 y-=10;c+=T(350,y,"Subtotal: "+money(d.subtotal),11);y-=18;c+=T(350,y,"Sample tax (5%): "+money(d.tax),11);y-=27;c+=R(317,y-7,240,25,"0.10 0.23 0.18")+"1 1 1 rg\n"+T(329,y+1,"Total "+money(d.total),13,"F2");y-=28;c+="0.10 0.19 0.15 rg\n"+T(38,y,k==="final"?"Payment verified (simulated) / Ref: "+o.payment.reference:"Draft PI: subject to payment verification.",9);c+=T(38,48,"SAMPLE DOCUMENT - NOT TAX VALID - No actual commercial transaction",10,"F2");
 const objs=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>","<< /Length "+c.length+" >>\nstream\n"+c+"endstream"];
 let out="%PDF-1.4\n",offsets=[0];objs.forEach((x,i)=>{offsets.push(out.length);out+=(i+1)+" 0 obj\n"+x+"\nendobj\n"});const start=out.length;out+="xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(x=>String(x).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+start+"\n%%EOF"; return Buffer.from(out,"ascii");
}
module.exports={pdfBytes};
