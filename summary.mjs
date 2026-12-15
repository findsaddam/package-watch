// Prints a Markdown summary of the last run (out/<op>.json and out/<op>.result.json) for the GitHub job page.
import fs from 'node:fs';
const ops=fs.existsSync('out')?fs.readdirSync('out').filter(f=>/^[a-z-]+\.json$/.test(f)).map(f=>f.slice(0,-5)):[];
console.log('# Daily package check\n');
for(const op of ops){
  const rep=JSON.parse(fs.readFileSync(`out/${op}.json`,'utf8'));
  const res=fs.existsSync(`out/${op}.result.json`)?(()=>{try{return JSON.parse(fs.readFileSync(`out/${op}.result.json`,'utf8'))}catch{return null}})():null;
  const bad=rep.sections.filter(s=>!s.ok);
  console.log(`## ${op.toUpperCase()} — ${rep.offers.length} packages read in ${rep.seconds}s${bad.length?` — could not read: ${bad.map(s=>s.name).join(', ')}`:''}\n`);
  if(!res){console.log('_Not sent to the website._\n');continue}
  if(res.error){console.log(`**Website error:** ${res.error}\n`);continue}
  const s=res.summary||{};
  console.log(`Updated ${s.updated||0} · Added ${s.added||0} · Archived ${s.archived||0} · Restored ${s.restored||0} · Held ${s.held||0} · Unchanged ${s.unchanged||0}\n`);
  for(const l of res.log||[])if(l.type!=='link')console.log(`- **${l.type}** ${l.name||l.slug||l.key}${l.changes?': '+l.changes.join('; '):''}${l.reason?` (${l.reason})`:''}`);
  console.log('');
}
