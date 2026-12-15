// stc Kuwait reader.
//
// Sources (all official, www.stc.com.kw; direct requests are refused by the CDN, so every page is
// loaded in the headless browser):
//  - prepaid-plans: go plans from the page's own catalogue call
//      digitalapi-gateway.stc.com.kw/b2c_cms/v1?contentType=pagePlanList&pageKey=prepaid-plans
//    (30-day, 4-week and multi-month go plans, each with stc's equipId), and the prepaid add-on
//    cards (international minutes, local minutes, internet) from the rendered page.
//  - postpaid-plans, youth-postpaid-plans, vip-postpaid-plans, postpaid-internet-plans,
//    home-internet-5G-plans, baity-5g-aman: plan cards (`StcPlanCard` objects with stc's offer or
//    equipment id) embedded in the server-rendered document (Next.js flight data).
//    postpaid-plans also carries the postpaid add-on cards (codes "send N to 567"), read from the
//    rendered page; each add-on card links to stc's service id, which is the key.
//  - roaming-bundles, roaming-bundles-global, roaming-bundles-turkey, home-internet-Fiber-plans:
//    page content from cws.stc.com.kw/stc_satellite/b2c/cws/page?pageUrl=<page> (roaming plans with
//    bundle ids, fiber plan options).
//  - The site header menu (cws header) is used to warn about plan pages this reader does not read.
//
// Conventions: prices in KWD as shown (Kuwait has no VAT). Multi-month go plans: price = what is
// paid for the whole term (the discounted "renewal price" stc shows), regular_price = the price
// before the multi-month discount. Roaming bundles that stc lists identically for prepaid and
// postpaid customers are one offer (as on the website); if the two ever differ they are split.
// Not read on purpose: prepaid validity-extension and recharge cards (not packages), the traveler
// eSIM page (the same roaming bundles sold as an eSIM) and the get-new-line flow (same go plans).
import {pool,num} from '../lib/browser.mjs';

const SITE='https://www.stc.com.kw';
const U=p=>`${SITE}/en/${p}`;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// Minimum number of offers per section; fewer means the read is not trusted (section ok:false).
const MIN={'prepaid-go':20,'prepaid-addons':6,'postpaid-plans':4,'postpaid-youth':2,'postpaid-vip':1,'postpaid-internet':3,
  'postpaid-addons':10,'home-5g':2,'home-5g-aman':2,'fiber':2,'roaming-gcc':2,'roaming-global':3,'roaming-turkey':1};

// ---------------------------------------------------------------- generic helpers
const decode=s=>String(s??'').replace(/&nbsp;/g,' ').replace(/&quot;/g,'"').replace(/&#0?39;|&rsquo;|&lsquo;/g,"'")
  .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#(\d+);/g,(m,d)=>String.fromCharCode(+d)).replace(/&amp;/g,'&');
const clean=s=>decode(s).replace(/[​‌‍﻿]/g,'').replace(/\s+/g,' ').trim();
const htmlLines=h=>decode(String(h||'').replace(/<(li|p|br|div|tr|h\d|ul)\b[^>]*>/gi,'\n').replace(/<[^>]+>/g,' '))
  .split('\n').map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
const prune=o=>{for(const k of Object.keys(o))if(o[k]===undefined||o[k]===null||o[k]===''||(Array.isArray(o[k])&&!o[k].length))delete o[k];return o};
const price3=v=>{const n=num(v);return n!=null&&n>0?Math.round(n*1000)/1000:undefined};
const slug=s=>clean(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
const isUnl=s=>/unlimited/i.test(String(s));
// "60GB" / "1.2TB" / "500 MB" / "Unlimited*" -> GB or 'unl'; per-day allowances are not totals -> undefined
function gbOf(s){s=clean(s);if(/per day|daily/i.test(s))return undefined;if(isUnl(s))return 'unl';
  let m=s.match(/([\d.,]+)\s*TB/i);if(m)return Math.round(num(m[1])*1024*1000)/1000;
  m=s.match(/([\d.,]+)\s*GB/i);if(m)return num(m[1]);
  m=s.match(/([\d.,]+)\s*MB/i);if(m)return Math.round(num(m[1])/1024*1000)/1000;return undefined}
const countOf=s=>{s=clean(s);if(isUnl(s))return 'unl';if(/KD|credit|per day/i.test(s))return undefined;return /^\d[\d,]*\b/.test(s)?num(s):undefined};
function validity(label){
  const s=clean(label);let m;if(!s)return {};
  if((m=s.match(/^(\d+)\s*days?$/i)))return {validity_label:`${+m[1]} day${+m[1]>1?'s':''}`,validity_days:+m[1]};
  if((m=s.match(/^(\d+)\s*weeks?$/i)))return {validity_label:`${+m[1]} week${+m[1]>1?'s':''}`,validity_days:+m[1]*7};
  if(/^1\s*month$/i.test(s))return {validity_label:'1 month',validity_days:30};
  if((m=s.match(/^(\d+)\s*months?$/i)))return {validity_label:`${+m[1]} months`};// multi-month: no day count is shown
  return {validity_label:s};
}
const pv=(label,value)=>`${clean(label)}: ${clean(value)}`;

// ---------------------------------------------------------------- page loading
// Load a page in the browser, keep the raw document and the JSON responses matching `want`.
async function load(ctx,url,{want=null,wait=8000,extract=null,docOnly=false,tries=3}={}){
  let last='';
  for(let i=1;i<=tries;i++){
    const page=await ctx.newPage();const json=[];
    try{
      if(docOnly)await page.route('**/*',r=>r.request().resourceType()==='document'?r.continue():r.abort());
      if(want)page.on('response',async r=>{if(!want.test(r.url())||r.status()>=400)return;try{json.push({url:r.url(),body:await r.json()})}catch{}});
      const resp=await page.goto(url,{waitUntil:'domcontentloaded',timeout:70000});
      const st=resp?.status()??0;const html=resp?await resp.text().catch(()=> ''):'';
      if(st===404||st===410)return {notFound:true,status:st};
      if(!docOnly)await page.waitForTimeout(wait);
      const dom=extract?await page.evaluate(extract).catch(()=>null):null;
      if(st&&st<400&&html.length>5000)return {status:st,html,json,dom};
      last=`HTTP ${st}, ${html.length} bytes`;
    }catch(e){last=String(e.message||e).split('\n')[0]}
    finally{await page.close().catch(()=>{})}
    if(i<tries)await sleep(4000*i);
  }
  throw new Error(`${url}: ${last}`);
}

// Next.js flight data: the self.__next_f.push([1,"..."]) strings, concatenated.
function flight(html){let out='';const re=/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;let m;while((m=re.exec(html))){try{out+=JSON.parse(m[1])}catch{}}return out}
function objAt(s,i){let d=0,str=false,e=false;const st=i;for(;i<s.length;i++){const c=s[i];
  if(str){if(e)e=false;else if(c==='\\')e=true;else if(c==='"')str=false;continue}
  if(c==='"')str=true;else if(c==='{'||c==='[')d++;else if(c==='}'||c===']'){d--;if(d===0)return s.slice(st,i+1)}}return null}
function objectsOfType(s,type){const out=[];const tok=`{"type":"${type}"`;let i=0;while((i=s.indexOf(tok,i))>=0){try{out.push(JSON.parse(objAt(s,i)))}catch{}i+=tok.length}return out}
function findType(o,t,out=[]){if(Array.isArray(o)){o.forEach(x=>findType(x,t,out));return out}if(!o||typeof o!=='object')return out;if(o.type===t)out.push(o);for(const k in o)findType(o[k],t,out);return out}

// Add-on cards on the rendered prepaid and postpaid pages (runs in the browser).
const ADDON_CARDS=()=>{
  const T=e=>(e?.textContent||'').replace(/\s+/g,' ').trim();
  const cards=[...document.querySelectorAll('[class]')].filter(e=>[...e.classList].some(c=>/-card$/.test(c))&&e.querySelector('[class*="-amount"]'));
  return cards.map(c=>{
    const q=s=>c.querySelector(`[class*="${s}"]`);
    const amt=q('-amount');const cur=amt?.querySelector('[class*="-currency"]');
    return {panel:c.closest('[id*="panel"]')?.id||'',title:T(q('-card-title')),
      rows:[...c.querySelectorAll('[class*="-feature-row"]')].map(r=>{const k=[...r.children].map(T).filter(Boolean);return k.length?k:(T(r)?[T(r)]:[])}).filter(r=>r.length),
      amount:T(amt).replace(T(cur),'').trim(),currency:T(cur),
      act:[...c.querySelectorAll('[class*="-activation"]')].map(T).join(' '),links:[...c.querySelectorAll('a')].map(a=>a.href)};
  });
};

// ---------------------------------------------------------------- prepaid go plans
function goOffers(list,warnings){
  const offers=[];const top=new Set(list.map(x=>x?.data?.equipId));
  for(const x of list){
    const d=x.data||{};const id=clean(d.equipId);if(!id||!d.title)continue;
    for(const u of x.upselling||[])if(u.equipId&&!top.has(u.equipId))warnings.push(`Multi-month go plan ${u.equipId} (${clean(u.title)} ${clean(u.validity?.label)}) is only listed as an upgrade, not read`);
    const det=[...(x.details||[]),...(x.benefits||[])];const seen=new Set();const rows=[];
    for(const b of det){const k=clean(b.name).toLowerCase();if(seen.has(k))continue;seen.add(k);rows.push({name:clean(b.name),value:clean(b.value),old:clean(b.oldValue)})}
    const get=re=>rows.find(r=>re.test(r.name));
    const sub=clean(d.subTitle);const months=x.validity?.unit==='MONTH'?+x.validity.value:null;
    const val=sub.match(/valid for (.+)$/i)?.[1]||get(/^validity$/i)?.value;
    const sell=price3(x.amount?.sellingPrice);const disc=num(x.amount?.discountPercentage);
    const renew=price3(get(/renewal price/i)?.value);
    const o={key:`pid:${id}`,section:'prepaid-go',url:U('prepaid-plans'),category:'combo',plan_type:'prepaid',...validity(val)};
    if(disc&&months>1){
      o.price=renew;o.regular_price=sell;
      const calc=Math.round(sell*(1-disc/100)*1000)/1000;
      if(!renew){o.price=calc}else if(Math.abs(calc-renew)>0.01)warnings.push(`go plan ${id}: renewal price KD ${renew} differs from KD ${sell} less ${disc}% (KD ${calc})`);
    }else{o.price=sell;if(renew&&sell&&Math.abs(renew-sell)>0.001)o.renewal_price=renew}
    o.name=months>1?`${clean(d.title)} – ${months} months`:/week/i.test(val||'')?`${clean(d.title)} (${clean(val)})`:clean(d.title);
    const net=get(/^internet/i);if(net){o.data_gb=gbOf(net.value)}
    const mins=get(/^local mins?/i);if(mins)o.minutes=countOf(mins.value);
    const soc=get(/^social media/i);if(soc&&!/^-$/.test(soc.value)){const g=gbOf(soc.value);if(g!==undefined)o.social_gb=g}
    o.benefits=rows.filter(r=>r.value&&r.value!=='-').map(r=>pv(r.name,r.value+(r.old?` (was ${r.old})`:'')));
    if(disc&&months>1)o.benefits.push(`${disc}% off the ${months}-month plan (regular price KD ${sell})`);
    offers.push(prune(o));
  }
  return offers;
}

// ---------------------------------------------------------------- add-on cards
function addonOffers(cards,plan_type,section,url,warnings){
  const offers=[];const P=plan_type==='prepaid'?'Prepaid':'Postpaid';
  for(const c of cards){
    const kind=/-intl$/.test(c.panel)?'intl':/-local$/.test(c.panel)?'local':/-internet$/.test(c.panel)?'internet':null;
    if(!kind)continue;// validity, recharge and roaming panels (roaming comes from the roaming pages)
    const link=c.links.find(l=>/service\?id=/.test(l));const id=link&&new URL(link).searchParams.get('id');
    if(!id){warnings.push(`${P} add-on card without a service id: ${c.title} ${c.rows.map(r=>r.join(' ')).join(' | ')}`);continue}
    const price=price3(c.amount);
    const o={key:`svc:${id}`,section,url,plan_type,price,category:kind==='internet'?'data':'calls',benefits:[]};
    let what='',region='';
    for(const r of c.rows){
      const [v,l='',...rest]=r;const lab=l.toLowerCase();
      if(/^validity$/.test(lab))Object.assign(o,validity(v));
      else if(/international mins|mins to/.test(lab)){what=`${num(v)} ${/gcc/.test(lab)?'GCC':'International'} Minutes`;o.benefits.push(`${v} ${l}`)}
      else if(/stc-to-stc/.test(lab)){what='Unlimited stc-to-stc Minutes';o.benefits.push(`${v.replace(/\*$/,'')} ${l}`)}
      else if(/^local mins?/.test(lab)){o.minutes=countOf(v);what=`${isUnl(v)?'Unlimited':num(v)} Local Minutes`;o.benefits.push(`${v} ${l}`)}
      else if(/^internet$/.test(lab)){o.data_gb=gbOf(v);what=`${clean(v)} Internet`;o.benefits.push(`${v} ${l}`)}
      else if(/social media/.test(lab)){o.social_gb=gbOf(v);what=`${clean(v)} Social Media`;o.benefits.push(`${v} ${l}`)}
      else if(/countries/.test(lab)){region=rest[0]&&!/available countries/i.test(rest[0])?`${v} countries: ${rest[0]}`:`${v} countries`;o.benefits.push(region)}
      else if(r.length===1){region=r[0];o.benefits.push(r[0])}
      else o.benefits.push(r.join(' '));
    }
    if(!what){warnings.push(`${P} add-on ${id} not understood: ${c.rows.map(r=>r.join(' ')).join(' | ')}`);continue}
    const regionTxt=kind==='intl'&&region?` (${/^\d+ countries$/.test(region)?region:region.replace(/^\d+ countries: /,'')})`:'';
    o.name=`${P} ${what}${regionTxt} Add-on`.replace(/\s+/g,' ');
    if(!o.validity_label&&plan_type==='postpaid')o.validity_label='Monthly bill cycle';
    const code=clean(c.act).match(/send\s+([A-Za-z0-9]{1,12})\s+to\s+(\d{3,6})/i);if(code)o.code=`${code[1]} to ${code[2]}`;
    offers.push(prune(o));
  }
  return offers;
}

// ---------------------------------------------------------------- plan cards (server-rendered pages)
function cardOffers(html,section,url,{category,namePrefix=''},warnings){
  const s=flight(html);const byId=new Map();
  for(const c of objectsOfType(s,'StcPlanCard')){const id=clean(c.offerId)||clean(c.equipId);if(!id)continue;
    const prev=byId.get(id);if(prev&&JSON.stringify(prev.planDetails)!==JSON.stringify(c.planDetails))warnings.push(`${url}: card ${id} appears twice with different details`);
    if(!prev)byId.set(id,c)}
  const offers=[];
  for(const [id,c] of byId){
    const o={key:`pid:${id}`,section,url,category,plan_type:'postpaid',name:clean(`${namePrefix}${clean(c.title)}`),price:price3(c.startingPriceValue),validity_label:'Monthly',benefits:[]};
    for(const d of c.planDetails||[]){
      const l=clean(d.label),v=clean(d.value);if(!v||v==='-'||/^n\/a$/i.test(v))continue;
      if(/^local mins?|^local minutes/i.test(l)){const m=countOf(v);if(m!==undefined)o.minutes=m}
      else if(/^internet/i.test(l)&&!/^internet.*(roaming)/i.test(l)){const g=gbOf(v);if(g!==undefined)o.data_gb=g}
      else if(/^local sms/i.test(l)){const n=countOf(v);if(n!==undefined)o.sms=n}
      else if(/^social media$/i.test(l)){const g=gbOf(v);if(g!==undefined)o.social_gb=g}
      else if(/^commitment$/i.test(l)){const m=v.match(/(\d+)\s*months?/i);if(m)o.contract_months=+m[1]}
      else if(/^price$/i.test(l)){const p=price3(v);if(p&&o.price&&Math.abs(p-o.price)>0.001)warnings.push(`${url}: ${o.name} card price KD ${o.price} but details say ${v}`)}
      o.benefits.push(pv(l,v.replace(/\*+$/,'')));
    }
    const ben=(c.benefits||[]).filter(b=>clean(b.value)&&clean(b.value)!=='-');
    if(ben.length)o.benefits.push(`${clean(c.benefitsTitle)||'Benefits'}: ${ben.map(b=>pv(b.label,b.value.replace(/\*+$/,''))).join('; ')}`);
    const ent=(c.iconUrl||[]).map(i=>clean(i.text)).filter(Boolean);if(ent.length)o.benefits.push(`Entertainment apps: ${ent.join(', ')}`);
    offers.push(prune(o));
  }
  return offers;
}

// ---------------------------------------------------------------- cws pages: roaming and fiber
function roamingOffers(page,region,warnings){
  const plans=findType(page,'StcCwsSearchRoamingPlans').flatMap(x=>x.content?.roamingPlans||[]);
  const groups=new Map();for(const p of plans){const k=slug(p.title);if(!k)continue;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(p)}
  const offers=[];const url=U(region==='gcc'?'roaming-bundles':`roaming-bundles-${region}`);
  for(const [k,ps] of groups){
    const types=[...new Set(ps.map(p=>clean(p.serviceType).toLowerCase()))];
    const sig=p=>JSON.stringify([price3(p.value),(p.benifits||[]).filter(b=>!/auto renewal/i.test(b.label)).map(b=>[clean(b.label),clean(b.value)])]);
    const same=new Set(ps.map(sig)).size===1;
    const variants=same?[ps.find(p=>/postpaid/i.test(p.serviceType))||ps[0]]:ps;
    for(const p of variants){
      const st=clean(p.serviceType).toLowerCase();
      const o={key:`roam:${k}${!same&&st==='prepaid'&&types.includes('postpaid')?':prepaid':''}`,section:`roaming-${region}`,url,category:'roaming',
        plan_type:st==='prepaid'?'prepaid':'postpaid',name:clean(p.title),price:price3(p.value),benefits:[],terms:[]};
      for(const b of p.benifits||[]){
        const l=clean(b.label),v=clean(b.value);if(!v)continue;
        if(/^price$/i.test(l)){const pr=price3(v);if(pr&&o.price&&Math.abs(pr-o.price)>0.001)warnings.push(`Roaming ${o.name}: price ${o.price} vs "${v}"`);continue}
        if(/^validity$/i.test(l))Object.assign(o,validity(v));
        else if(/^internet/i.test(l)){const g=gbOf(v);if(g!==undefined&&o.data_gb===undefined)o.data_gb=g}
        else if(/^local mins?/i.test(l)){const m=countOf(v.replace(/mins?/i,''));if(m!==undefined)o.minutes=m}
        else if(/roaming sms/i.test(l)){const n=countOf(v.replace(/sms/i,''));if(n!==undefined)o.sms=n}
        o.benefits.push(pv(l,v));
      }
      o.benefits.push(same&&types.length>1?'Available for prepaid and postpaid customers':`Available for ${o.plan_type} customers`);
      o.terms=[...new Set((same?ps:[p]).flatMap(x=>htmlLines(x.seeMoreText)))].slice(0,12);
      offers.push(prune(o));
    }
  }
  if(!plans.length)warnings.push(`${url}: no roaming plans in the page content`);
  return offers;
}
function fiberOffers(page){
  const items=findType(page,'StcCwsCarouselPlanOptions').flatMap(x=>x.content?.items||[]);
  return items.filter(it=>it.id&&it.price?.value).map(it=>{
    const props=(it.properties||[]).flatMap(p=>p.propertyItems||[]);
    const o={key:`pid:${clean(it.id)}`,section:'fiber',url:U('home-internet-Fiber-plans'),category:'fiber',plan_type:'postpaid',
      name:clean(it.title),price:price3(it.price.value),validity_label:'Monthly',benefits:[]};
    for(const p of props){const l=clean(p.name),v=clean(p.value);if(!v||v==='-')continue;
      if(/^speed$/i.test(l)){const m=v.match(/([\d.]+)\s*(G|M)bps/i);if(m)o.down_mbps=m[2].toUpperCase()==='G'?num(m[1])*1000:num(m[1])}
      else if(/^commitment$/i.test(l)){const m=v.match(/(\d+)\s*months?/i);if(m)o.contract_months=+m[1]}
      o.benefits.push(pv(l,v))}
    return prune(o);
  });
}

// ---------------------------------------------------------------- main
export async function read({ctx,log:log0=console.log}){
  const T0=Date.now();const log=(...a)=>log0(`+${Math.round((Date.now()-T0)/1000)}s`,...a);
  const sections=[];const offers=[];const warnings=[];
  const sec=(name,list,error=null)=>{const n=list?list.length:0;const min=MIN[name]??1;
    if(!error&&n<min)error=`only ${n} offers (expected at least ${min})`;
    sections.push({name,ok:!error,count:n,error});if(!error)offers.push(...list);else log(`section ${name} failed: ${error}`)};
  const tryRead=async fn=>{try{return {list:await fn()}}catch(e){return {error:String(e.message||e).slice(0,300)}}};

  // Prepaid page: go plan catalogue (JSON) + add-on cards (rendered).
  const pre=await tryRead(async()=>{
    const r=await load(ctx,U('prepaid-plans'),{want:/b2c_cms\/v1\?contentType=pagePlanList/i,extract:ADDON_CARDS,wait:10000});
    const cat=r.json.find(j=>/pageKey=prepaid-plans/i.test(j.url))?.body;
    return {go:Array.isArray(cat?.data)?goOffers(cat.data,warnings):null,cards:r.dom||[]};
  });
  log('prepaid page read');
  sec('prepaid-go',pre.list?.go,pre.error||(pre.list&&!pre.list.go?'prepaid plan catalogue (pagePlanList) not loaded':null));
  sec('prepaid-addons',pre.list?addonOffers(pre.list.cards,'prepaid','prepaid-addons',U('prepaid-plans'),warnings):null,pre.error);

  // Postpaid page: plan cards (document) + add-on cards (rendered).
  const post=await tryRead(()=>load(ctx,U('postpaid-plans'),{extract:ADDON_CARDS,wait:9000}));
  log('postpaid page read');
  sec('postpaid-plans',post.list?cardOffers(post.list.html,'postpaid-plans',U('postpaid-plans'),{category:'combo'},warnings):null,post.error);
  sec('postpaid-addons',post.list?addonOffers(post.list.dom||[],'postpaid','postpaid-addons',U('postpaid-plans'),warnings):null,post.error);

  // Other server-rendered plan pages (document only).
  const docPages=[['postpaid-youth','youth-postpaid-plans',{category:'combo'}],['postpaid-vip','vip-postpaid-plans',{category:'combo'}],
    ['postpaid-internet','postpaid-internet-plans',{category:'home-internet'}],['home-5g','home-internet-5G-plans',{category:'home-internet',namePrefix:'baity 5G '}],
    ['home-5g-aman','baity-5g-aman',{category:'home-internet',namePrefix:'baity 5G aman '}]];
  const docs={};
  await pool(docPages,3,async([n,pg])=>{docs[n]=await tryRead(()=>load(ctx,U(pg),{docOnly:true}))});
  for(const [n,pg,opt] of docPages)sec(n,docs[n].list?cardOffers(docs[n].list.html,n,U(pg),opt,warnings):null,docs[n].error);
  log('plan pages read');

  // cws pages: roaming (3) and fiber; the header menu comes with them.
  const cwsPages=[['roaming-gcc','roaming-bundles','gcc'],['roaming-global','roaming-bundles-global','global'],['roaming-turkey','roaming-bundles-turkey','turkey'],['fiber','home-internet-Fiber-plans',null]];
  const cws={};let header=null;
  await pool(cwsPages,2,async([n,pg])=>{cws[n]=await tryRead(async()=>{
    const r=await load(ctx,U(pg),{want:/cws\.stc\.com\.kw\/stc_satellite\/(b2c\/cws\/page|cms\/b2c\/header)/i,wait:9000});
    const body=r.json.find(j=>j.url.includes(`pageUrl=${pg}&`)||j.url.endsWith(`pageUrl=${pg}`))?.body;
    header??=r.json.find(j=>/cms\/b2c\/header/.test(j.url))?.body||null;
    if(!body)throw new Error(`${U(pg)}: page content (cws) not loaded`);return body;})});
  for(const [n,,region] of cwsPages)sec(n,cws[n].list?(region?roamingOffers(cws[n].list,region,warnings):fiberOffers(cws[n].list)):null,cws[n].error);
  log('roaming and fiber read');

  // Discovery: plan pages in the site menu that this reader does not read.
  const known=new Set(['prepaid-plans','postpaid-plans','youth-postpaid-plans','postpaid-internet-plans','vip-postpaid-plans','roaming-bundles',
    'home-internet-fiber-plans','home-internet-5g-plans','baity-5g-aman','compare-internet-solution']);
  if(header){const hrefs=new Set();(function w(o){if(Array.isArray(o))return o.forEach(w);if(!o||typeof o!=='object')return;for(const k in o){if(typeof o[k]==='string'&&/^(href|url)$/i.test(k))hrefs.add(o[k]);else w(o[k])}})(header);
    for(const h of hrefs){const p=String(h).replace(/^https?:\/\/www\.stc\.com\.kw/,'').replace(/^\/en\//,'').replace(/[?#].*$/,'').replace(/\/$/,'').toLowerCase();
      if(/(plans?|bundles?|baity|home-internet|roaming)$/.test(p)&&!p.includes('/')&&!known.has(p))warnings.push(`Site menu lists ${SITE}/en/${p}, which the stc Kuwait reader does not read`)}}
  else warnings.push('Site header menu not loaded (menu check skipped)');

  const dup=offers.map(o=>o.key).filter((k,i,a)=>a.indexOf(k)!==i);
  if(dup.length)warnings.push('Duplicate keys: '+[...new Set(dup)].join(', '));
  for(const w of warnings)log('warning: '+w);
  return {operator:'stc-kuwait',country:'kw',read_at:new Date().toISOString(),sections,offers,warnings};
}
export const _internals={goOffers,addonOffers,cardOffers,roamingOffers,fiberOffers,flight,objectsOfType,gbOf,validity};
