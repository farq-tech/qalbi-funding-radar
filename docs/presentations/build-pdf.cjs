// يُنشئ الـPDF من ملف HTML المجاور:  node build-pdf.cjs
const {chromium}=require('playwright');const path=require('path');
const SRC=path.join(__dirname,'عرض-المدير-التنفيذي-15-ديسمبر.html');
const OUT=path.join(__dirname,'عرض-المدير-التنفيذي-15-ديسمبر.pdf');
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
await p.goto('file://'+SRC,{waitUntil:'networkidle'});await p.evaluate(()=>document.fonts.ready);
const over=await p.evaluate(()=>[...document.querySelectorAll('section')].map((s,i)=>{const sr=s.getBoundingClientRect();let m=0;
 s.querySelectorAll('*').forEach(e=>{if(e.closest('.foot'))return;const r=e.getBoundingClientRect();m=Math.max(m,r.bottom-sr.top)});return [i+1,Math.round(m)]}));
console.log(JSON.stringify(over));
await p.pdf({path:OUT,width:'1920px',height:'1080px',printBackground:true,preferCSSPageSize:true});
await b.close();console.log('PDF:',OUT);})();
