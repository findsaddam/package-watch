// node run.mjs <operator...>          read and save out/<operator>.json
// node run.mjs --post <operator...>   also send each report to the website (needs WATCH_URL and WATCH_TOKEN)
import fs from 'node:fs';
import {openBrowser} from './lib/browser.mjs';
const args=process.argv.slice(2);const post=args.includes('--post');const mode=(args.find(a=>a.startsWith('--mode='))||'').slice(7)||'apply';
const ops=args.filter(a=>!a.startsWith('--'));
if(!ops.length){console.error('usage: node run.mjs [--post] [--mode=apply|dry|baseline] stc mobily zain stc-kuwait ooredoo-kuwait virgin-mobile-kuwait zain-kuwait');process.exit(2)}
fs.mkdirSync('out',{recursive:true});
let failed=0;
for(const op of ops){
  const t0=Date.now();const {browser,ctx}=await openBrowser();
  let report;
  try{const {read}=await import(`./readers/${op}.mjs`);report=await read({ctx,log:(...a)=>console.log(`[${op}]`,...a)})}
  catch(e){report={operator:op,country:op.endsWith('-kuwait')?'kw':'sa',read_at:new Date().toISOString(),sections:[{name:'all',ok:false,count:0,error:String(e?.stack||e).slice(0,500)}],offers:[]}}
  finally{await browser.close().catch(()=>{})}
  // Baseline: link offers to existing packages (seed/<op>-links.json) and record only those, so every offer
  // without a package is treated as new (and added) by the first real run.
  if(mode==='baseline'&&fs.existsSync(`seed/${op}-links.json`)){
    report.links=JSON.parse(fs.readFileSync(`seed/${op}-links.json`,'utf8'));
    const before=report.offers.length;report.offers=report.offers.filter(o=>report.links[o.key]);
    console.log(`[${op}] baseline: ${report.offers.length} of ${before} offers are linked to existing packages`);
  }
  report.read_at=report.read_at||new Date().toISOString();report.seconds=Math.round((Date.now()-t0)/1000);
  fs.writeFileSync(`out/${op}.json`,JSON.stringify(report,null,1));
  const bad=report.sections.filter(s=>!s.ok);
  console.log(`[${op}] ${report.offers.length} offers in ${report.seconds}s; sections ${report.sections.length-bad.length}/${report.sections.length} ok`+(bad.length?' — failed: '+bad.map(s=>s.name).join(', '):''));
  if(post){
    const r=await fetch(process.env.WATCH_URL,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+process.env.WATCH_TOKEN},body:JSON.stringify({mode,report})});
    const body=await r.text();fs.writeFileSync(`out/${op}.result.json`,body);console.log(`[${op}] website: HTTP ${r.status} ${body.slice(0,1500)}`);if(!r.ok)failed++;
  }
}
process.exit(failed?1:0);
