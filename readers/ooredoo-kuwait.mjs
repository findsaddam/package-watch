// Ooredoo Kuwait reader.
//
// Sources (all official):
//  - www.ooredoo.com.kw is a Liferay site; every plan page draws its cards from public catalogue
//    objects, which we fetch directly as JSON (no browser needed):
//      /o/c/perioditems   plans (prepaid ANA/AURA, postpaid Shamel, Shababi, Shamel Internet,
//                         5G home internet, home fiber); each plan has `types` = the page lists it
//                         appears on (e.g. PrepaidMobile3Months on /en/prepaid-mobile)
//      /o/c/addons        prepaid and postpaid add-ons (planType = page list)
//      /o/c/packitems     roaming packs (+ /o/c/packs = pack groups: Global, Regional, Single Country…)
//  - /portal/en/ft_proping_fiber: ProPing FASTtelco fiber plan selector (radio inputs in the raw HTML).
//  - store.ooredoo.com.kw/mobile-plans/prepaid-plans.html: online-store prepaid cards that are not
//    in the catalogue (store-only SIM offers). The store does not answer from every network; when
//    it cannot be read the section reports ok:false and nothing changes for it.
//
// Conventions: price = KWD as shown (Kuwait has no VAT). Keys are Ooredoo's own object ids
// (plan:<perioditem id>, addon:<id>, roam:<packitem id>, ft:<plan value>, store:<product id>).
import {num} from '../lib/browser.mjs';

const W='https://www.ooredoo.com.kw';
const STORE='https://store.ooredoo.com.kw';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// Plan sections: catalogue list keys (perioditem `types`) -> section. An item listed under several
// keys belongs to the first section that names one of them.
const PLAN_SECTIONS=[
  {name:'prepaid-monthly',types:['PrepaidMobileMonthly'],plan_type:'prepaid',category:'combo',page:'/en/prepaid-mobile',min:6},
  {name:'prepaid-3-months',types:['PrepaidMobile3Months'],plan_type:'prepaid',category:'combo',page:'/en/prepaid-mobile',min:5},
  {name:'prepaid-6-months',types:['PrepaidMobile6Months'],plan_type:'prepaid',category:'combo',page:'/en/prepaid-mobile',min:5},
  {name:'prepaid-1-year',types:['PrepaidMobile1Year'],plan_type:'prepaid',category:'combo',page:'/en/prepaid-mobile',min:5},
  {name:'prepaid-aura',types:['AURAMONTHLYPLANS','AURAYEARLYPLANS'],plan_type:'prepaid',category:'combo',page:'/en/prepaid-mobile',min:2},
  {name:'postpaid-mobile',types:['postpaidMobile'],plan_type:'postpaid',category:'combo',page:'/en/postpaid-mobile',min:4},
  {name:'shababi',types:['shababi'],plan_type:'postpaid',category:'combo',page:'/en/shababi',min:2},
  {name:'postpaid-internet',types:['postpaidInternet','55GShamelInternet','postpaidInternetProPing','ProPingTurbo'],plan_type:'postpaid',category:'data',page:'/en/postpaid-internet',min:4},
  {name:'home-5g',types:['HomeInternet5gMesh','HomeInternet5gFiber','HomeInternet5gProping'],plan_type:'postpaid',category:'home-internet',page:'/en/homeinternet-5g',min:3},
  {name:'home-fiber',types:['HomeInternetFiber'],plan_type:'postpaid',category:'fiber',page:'/en/homeinternet-5g',min:3,suffix:' (Fiber)'},
];
// List keys that only regroup plans already read above (home page carousels, "recommended" rows…).
const REGROUP=new Set(['PrepaidRecommended','PrepaidMostPopular','PrepaidMobileLongerValidity','ShamelMobileMostPopular','ShamelInternetMostPopular',
  '55GShamelPro','55GPrepaidMobile','prepaidMobile','HomeInternet5g']);
// List keys deliberately not read: device instalment plans (Shababi iPhone / Samsung) and campaign
// lists that no plan page shows (checked 15 Dec 2026: back-to-school, device leasing, Shababi JACC).
const NOT_READ=new Set(['ShababiIPhone','ShababiSamsung','shababiJACC','shababiJACCSIM','shababiJACCSIMNew','BTS2026SIM','BTS2026Fiber','bTSFiberOHI','BeviceLeasingProgram']);
const MIN={'addons-prepaid':6,'addons-postpaid':3,'roaming-passport':8,'roaming-single':8,'fasttelco':2,'store-prepaid':1};

// ---------------------------------------------------------------- helpers
const decode=s=>String(s??'').replace(/&nbsp;/g,' ').replace(/&quot;/g,'"').replace(/&#0?39;|&rsquo;|&lsquo;/g,"'")
  .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#(\d+);/g,(m,d)=>String.fromCharCode(+d)).replace(/&amp;/g,'&');
const clean=s=>decode(String(s??'').replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim();
const en=(o,k)=>clean(o?.[k+'_i18n']?.en_US||o?.[k]);
const tidy=s=>clean(s).replace(/\*+/g,'').replace(/\s+([.,])/g,'$1').trim();
const prune=o=>{for(const k of Object.keys(o))if(o[k]===undefined||o[k]===null||o[k]===''||(Array.isArray(o[k])&&!o[k].length))delete o[k];return o};
const priceNum=v=>{const n=num(v);return n!=null&&n>0?Math.round(n*1000)/1000:undefined};
const gbOf=s=>{s=String(s||'');let m=s.match(/([\d.,]+)\s*TB/i);if(m)return num(m[1])*1024;m=s.match(/([\d.,]+)\s*GB/i);if(m)return num(m[1]);
  m=s.match(/([\d.,]+)\s*MB/i);if(m)return Math.round(num(m[1])/1024*1000)/1000;return undefined};
const mbpsOf=s=>{const m=String(s||'').match(/([\d.]+)\s*(G|M)bps/i);return m?num(m[1])*(m[2].toUpperCase()==='G'?1000:1):undefined};
function validity(label){
  const s=String(label||'').trim();let m;
  if(!s)return {};
  if((m=s.match(/(\d+)\s*days?/i)))return {days:+m[1],label:`${+m[1]} days`};
  if((m=s.match(/(\d+)\s*weeks?/i)))return {days:+m[1]*7,label:`${+m[1]} week${+m[1]>1?'s':''}`};
  if((m=s.match(/(\d+)\s*years?/i))||/^year$/i.test(s)){const n=m?+m[1]:1;return {days:n*365,label:n===1?'1 year':`${n} years`}}
  if((m=s.match(/(\d+)\s*months?/i))){const n=+m[1];return {days:{1:30,2:60,3:90,6:180,12:365}[n]??n*30,label:n===12?'1 year':`${n} month${n>1?'s':''}`}}
  return {};
}

async function getText(url,{tries=3,timeout=45000,accept='application/json'}={}){
  let last='';
  for(let i=1;i<=tries;i++){
    try{
      const r=await fetch(url,{headers:{'user-agent':UA,accept,'accept-language':'en-US,en;q=0.9'},signal:AbortSignal.timeout(timeout)});
      const t=await r.text();
      if(r.ok&&t.length)return t;
      last=`HTTP ${r.status}`;
    }catch(e){last=String(e.cause?.code||e.message||e)}
    if(i<tries)await sleep(3000*i);
  }
  throw new Error(`${url}: ${last}`);
}
const getJson=async(url,o)=>{const t=await getText(url,o);try{return JSON.parse(t)}catch{throw new Error(`${url}: not JSON`)}};
async function listAll(path){
  const j=await getJson(`${W}${path}`);
  if(!Array.isArray(j.items))throw new Error(`${path}: no items`);
  if(j.lastPage&&j.lastPage>1)throw new Error(`${path}: ${j.totalCount} items on ${j.lastPage} pages (page size too small)`);
  return j.items;
}

// ---------------------------------------------------------------- plans (perioditems)
const featureLines=it=>[...(it.planItemFeatures||[])].filter(f=>f.active!==false).sort((a,b)=>(a.index??0)-(b.index??0))
  .map(f=>({cat:f.featureCategory?.key||'',text:tidy(f.name_i18n?.en_US||f.name)})).filter(f=>f.text);
/** What sets one plan apart from others with the same name: its data, then shared SIMs or ProPing Turbo. */
function planTag(o){
  const b=(o.benefits||[]).join(' | ');
  const data=o.data_gb==='unl'?'Unlimited':typeof o.data_gb==='number'?(o.data_gb>=1024&&o.data_gb%1024===0?`${o.data_gb/1024}TB`:`${o.data_gb}GB`):'';
  const extra=[];const sim=b.match(/(\d+)\s*Shared SIMs?/i);if(sim)extra.push(`${sim[1]} Shared SIM${+sim[1]>1?'s':''}`);
  if(/proping/i.test(b))extra.push('ProPing Turbo');
  return [data,extra.length?`with ${extra.join(' and ')}`:''].filter(Boolean).join(' ');
}
function planOffer(it,sec){
  const fs=featureLines(it);const id=it.id;
  const o={key:`plan:${id}`,section:sec.name,name:tidy(en(it,'name'))+(sec.suffix||''),url:W+sec.page,category:sec.category,plan_type:sec.plan_type,price:priceNum(it.price)};
  if(sec.name==='home-5g'){const pt=en(it,'planType');if(pt&&!o.name.toLowerCase().startsWith(pt.toLowerCase()))o.name=`${pt} ${o.name}`}
  // data: the first internet line with an allowance (fiber: the fiber line; later "50GB 5G Internet" lines are extras)
  for(const f of fs){
    if(f.cat&&f.cat!=='Internet')continue;
    if(/night|roaming|mesh|router|cpe|installation|delivery|sim|subscription|route|latency/i.test(f.text))continue;
    if(/unlimited/i.test(f.text)&&/internet|5g/i.test(f.text)){o.data_gb='unl';const sp=mbpsOf(f.text);if(sp)o.down_mbps=sp;break}
    const g=gbOf(f.text);if(g!==undefined&&/internet|data/i.test(f.text)){o.data_gb=g;break}
  }
  const soc=fs.find(f=>f.cat==='SocialMediaInternet');if(soc&&/unlimited/i.test(soc.text))o.social_gb='unl';else if(soc){const g=gbOf(soc.text);if(g!==undefined)o.social_gb=g}
  const lm=fs.find(f=>f.cat==='LocalMinutes');if(lm){if(/unlimited/i.test(lm.text))o.minutes='unl';else{const n=num(lm.text);if(n!=null)o.minutes=n}}
  const sms=fs.find(f=>f.cat==='SMS');if(sms){if(/unlimited/i.test(sms.text))o.sms='unl';else{const n=num(sms.text);if(n!=null)o.sms=n}}
  const val=fs.find(f=>f.cat==='Validity');
  const cm=val&&val.text.match(/(\d+)\s*months?\s*commitment/i);
  if(cm)o.contract_months=+cm[1];
  if(sec.plan_type==='postpaid')o.validity_label='Monthly';
  else{const v=validity(val&&!cm?val.text.replace(/^valid for\s*/i,''):'')||{};const v2=v.days?v:validity(en(it,'paymentFrequency'));if(v2.days){o.validity_days=v2.days;o.validity_label=v2.label}}
  if(/limited time offer/i.test(en(it,'badgeLabel')))o.promo=en(it,'badgeLabel');
  o.benefits=[...fs.map(f=>f.text),...((it.planItemServices||[]).length?[`Services: ${(it.planItemServices).map(s=>tidy(s.name_i18n?.en_US||s.name)).join(', ')}`]:[])];
  const desc=tidy(en(it,'description'));o.terms=desc&&!o.benefits.includes(desc)?[desc]:[];
  return prune(o);
}

// ---------------------------------------------------------------- add-ons
const ADDON_CAT={Voice:'calls',International:'calls',Internet:'data'};
const ADDON_SKIP=new Set(['AdditionalValidity','5GAdvanced','Proping']);// validity top-ups and speed upgrades: not allowance packages
function addonOffer(it,section,warnings){
  const cat=(it.category||[]).map(c=>c.key)[0]||'';
  if(ADDON_SKIP.has(cat))return null;
  const category=ADDON_CAT[cat];
  if(!category){warnings.push(`Unknown add-on category "${cat}" for "${en(it,'name')}" (not read)`);return null}
  const pre=section==='addons-prepaid';const nm=tidy(en(it,'name')).replace(/\s+Data$/i,'').replace(/\binternet\b/,'Internet').replace(/\blocal minutes\b/,'Local Minutes').replace(/\bminutes\b/,'Minutes');
  const o={key:`addon:${it.id}`,section,name:`${pre?'':'Postpaid '}${nm} Add-on`,url:`${W}/en/${pre?'prepaid':'postpaid'}-mobile`,category,plan_type:pre?'prepaid':'postpaid',price:priceNum(it.price)};
  const disc=priceNum(it.discountedPrice);if(disc&&o.price&&disc<o.price)o.promo_price=disc;
  if(category==='data'){const g=gbOf(nm);if(g!==undefined)o.data_gb=g}
  if(cat==='Voice'&&/local/i.test(nm)){const n=num(nm);if(n!=null)o.minutes=n}
  const v=validity(en(it,'paymentFrequency'));if(pre&&v.days){o.validity_days=v.days;o.validity_label=v.label}
  o.benefits=[tidy(en(it,'benefit'))].filter(Boolean);
  return prune(o);
}

// ---------------------------------------------------------------- roaming packs
const DASH=/\s+[–-]\s+|\s{2,}/;
function roamName(it,kind){
  const raw=tidy(en(it,'name'));const fs=(it.packItemFeatures||[]).filter(f=>f.active!==false).sort((a,b)=>(a.index??0)-(b.index??0)).map(f=>tidy(f.name_i18n?.en_US||f.name));
  const first=fs[0]||tidy(en(it,'description'));
  const data=/unlimited internet/i.test(first)?'Unlimited Internet':(gbOf(first)!=null?(first.match(/[\d.,]+\s*(GB|TB)/i)||[''])[0].replace(/\s+/,''):'');
  const v=validity(en(it,'paymentFrequency'));const vl=v.days?(v.days===365?'1 Year':`${v.days} Days`):'';
  if(kind!=='Single Country')return {name:raw,fs,first,v};
  const [country,op]=raw.split(DASH).map(s=>s.trim()).filter(Boolean);
  const base=/passport/i.test(country)?country:`${country}${op?` (${op})`:''} Roaming Pack`;
  return {name:[base,data,vl].filter(Boolean).join(' '),fs,first,v,country,op};
}
function roamOffer(it,kind,section){
  const {name,fs,first,v}=roamName(it,kind);
  const o={key:`roam:${it.id}`,section,name,url:`${W}/en/roaming`,category:'roaming',plan_type:'prepaid',price:priceNum(it.price)};
  if(v.days){o.validity_days=v.days;o.validity_label=v.label}
  const all=[...fs,tidy(en(it,'description'))].join(' ; ');
  if(/unlimited internet/i.test(first))o.data_gb='unl';else{const g=gbOf(first.match(/[\d.,]+\s*(GB|TB|MB)/i)?.[0]);if(g!==undefined)o.data_gb=g}
  const m=all.match(/(\d[\d,]*)\s*minutes\s*\(receiving/i);if(m)o.minutes=num(m[1]);
  o.benefits=fs;const d=tidy(en(it,'description'));if(d&&!fs.includes(d))o.terms=[d];
  return prune(o);
}
// The 15-day single-country packs are one product sold for many countries: read them as one offer.
function groupOffer(items,section,warnings){
  const prices=[...new Set(items.map(i=>priceNum(i.price)))];
  if(prices.length>1)warnings.push(`15-day single-country packs have different prices (${prices.join(', ')}); the lowest is used`);
  const first=roamName(items[0],'Single Country');
  const datas=[...new Set(items.map(i=>roamName(i,'Single Country').first))];
  if(datas.length>1)warnings.push(`15-day single-country packs differ in allowance (${datas.join(' / ')})`);
  const countries=items.map(i=>{const r=roamName(i,'Single Country');return r.op?`${r.country} (${r.op})`:r.country});
  const o={key:'roam:single-country-15-days',section,name:`Single Country Roaming ${(first.first.match(/[\d.,]+\s*(GB|TB)/i)||['Unlimited Internet'])[0].replace(/\s+/,'')} 15 Days`,
    url:`${W}/en/roaming`,category:'roaming',plan_type:'prepaid',price:Math.min(...prices),validity_days:15,validity_label:'15 days'};
  const g=gbOf(first.first);if(/unlimited internet/i.test(first.first))o.data_gb='unl';else if(g!==undefined)o.data_gb=g;
  o.benefits=[first.first,'Travel eSIM for one country'];o.terms=[`Available for: ${countries.join(', ')}.`];
  return prune(o);
}

// Single-country packs that have their own page on alldatapackages.com (weekly eSIM packs for 8 countries,
// Turkey 100GB weekly, USA and Turkey 500GB monthly). Every other single-country pack is one product sold
// per country, so it is read as one combined offer per allowance (like the 15-day packs) instead of
// one near-identical page per country.
const OWN_PAGE=new Set(['511169','511173','511177','511181','511185','511189','511193','511197','511201','197542','200648']);
function comboOffer(offs,key,name,section,warnings){
  const prices=[...new Set(offs.map(o=>o.price))];
  if(prices.length>1)warnings.push(`${name}: country packs have different prices (${prices.join(', ')}); the lowest is used`);
  const days=offs.map(o=>o.validity_days).filter(Boolean);const vd=days.length?[...new Set(days)]:[];
  if(vd.length>1)warnings.push(`${name}: country packs differ in validity (${vd.join(', ')} days)`);
  const countries=offs.map(o=>o.name.replace(/\s+Roaming Pack\b.*$/,'')).filter(c=>!/^single country$/i.test(c)).sort();
  const o={key,section,name,url:`${W}/en/roaming`,category:'roaming',plan_type:'prepaid',price:Math.min(...prices)};
  if(vd.length===1){o.validity_days=vd[0];o.validity_label=`${vd[0]} days`}
  if(o.validity_days&&!new RegExp(`${o.validity_days} Days$`,'i').test(name))o.name=`${name} ${o.validity_days} Days`;
  const d=[...new Set(offs.map(x=>JSON.stringify(x.data_gb)))];if(d.length===1&&offs[0].data_gb!==undefined)o.data_gb=offs[0].data_gb;
  const m=[...new Set(offs.map(x=>x.minutes))];if(m.length===1&&m[0]!==undefined)o.minutes=m[0];
  o.benefits=[...new Set(offs.flatMap(x=>x.benefits||[]))].slice(0,6);
  o.terms=[`One pack per country. Available for ${countries.length} countries: ${countries.join(', ')}.`];
  return prune(o);
}

// ---------------------------------------------------------------- ProPing FASTtelco fiber
function fastTelcoOffers(html){
  const out=[];const re=/<input[^>]*name="plantype"[^>]*>[\s\S]*?<\/label>/gi;let m;
  while((m=re.exec(html))){
    const blk=m[0];const value=clean(blk.match(/value="([^"]+)"/i)?.[1]);
    const ps=[...blk.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map(x=>clean(x[1])).filter(Boolean);
    const term=ps.find(p=>!/KD/i.test(p))||'';const priceTxt=ps.find(p=>/KD/i.test(p))||'';
    const price=priceNum(priceTxt);if(!value||!price)continue;
    const pre=/prepaid/i.test(value);const v=validity(term);
    const o={key:`ft:${value.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`,section:'fasttelco',name:`ProPing FASTtelco Fiber ${pre?'Prepaid':'Postpaid'} ${mbpsOf(value)||''} Mbps${pre&&v.label?` (${v.label})`:''}`.replace(/\s+/g,' '),
      url:`${W}/portal/en/ft_proping_fiber`,category:'fiber',plan_type:pre?'prepaid':'postpaid',price,down_mbps:mbpsOf(value)};// speed from the plan value; the selector shows no data allowance
    if(pre){if(v.days){o.validity_days=v.days;o.validity_label=v.label}}
    else{o.validity_label='Monthly';const c=term.match(/(\d+)\s*months?/i);if(c)o.contract_months=+c[1]}
    o.benefits=[term,priceTxt].filter(Boolean);
    out.push(prune(o));
  }
  return out;
}

// ---------------------------------------------------------------- store-only prepaid cards
function storeCards(html){
  const blocks=html.split(/<li[^>]+class="[^"]*\bproduct-item\b[^"]*"/i).slice(1);
  return blocks.map(b0=>{const b=b0.split(/<footer\b|<\/ol>|class="page-footer"/i)[0].slice(0,9000);
    const id=b.match(/data-product-id="(\d+)"/)?.[1]||b.match(/sim-onboarding\?id=(\d+)/)?.[1];
    const name=clean(b.match(/class="prod-image"[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/i)?.[1]||b.match(/class="name_gtm"[^>]*value="([^"]*)"/i)?.[1]);
    const price=priceNum(b.match(/data-price-amount="([\d.]+)"/)?.[1]);
    const term=clean(b.match(/class="months_label"[^>]*>([\s\S]*?)<\/span>/i)?.[1]).replace(/^\//,'');
    let fs=[...(b.match(/product-item-description[^>]*>[\s\S]*?<\/ul>/i)?.[0]||'').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map(x=>tidy(x[1])).filter(Boolean);
    if(!fs.length)fs=[...b.matchAll(/class="feature-item"[\s\S]*?<\/div>\s*<\/div>\s*<div>([\s\S]*?)<\/div>/gi)].map(x=>tidy(x[1])).filter(Boolean);
    const onboard=b.match(/sim-onboarding\?id=(\d+)/)?.[1];
    return {id,onboard,name,price,term,fs};
  }).filter(c=>c.id&&c.name&&c.price);
}
function storeOffer(c){
  const o={key:`store:${c.id}`,section:'store-prepaid',name:c.name.replace(/\.$/,''),url:`${STORE}/mobile-plans/prepaid-plans.html`,plan_type:'prepaid',price:c.price};
  for(const f of c.fs){
    if(o.data_gb===undefined&&/internet/i.test(f)&&!/night|roaming/i.test(f)){if(/unlimited/i.test(f))o.data_gb='unl';else{const g=gbOf(f);if(g!==undefined)o.data_gb=g}}
    if(o.minutes===undefined&&/local minutes/i.test(f)){if(/unlimited/i.test(f))o.minutes='unl';else{const n=num(f);if(n!=null)o.minutes=n}}
    if(o.validity_days===undefined&&/valid/i.test(f)){const v=validity(f);if(v.days){o.validity_days=v.days;o.validity_label=v.label}}
  }
  if(o.validity_days===undefined){const v=validity(c.term);if(v.days){o.validity_days=v.days;o.validity_label=v.label}}
  o.category=o.minutes!==undefined?'combo':'data';
  o.benefits=c.fs;
  return prune(o);
}

// ---------------------------------------------------------------- main
export async function read({ctx,log:log0=console.log}){
  const T0=Date.now();const log=(...a)=>log0(`+${Math.round((Date.now()-T0)/1000)}s`,...a);
  const sections=[];const offers=[];const warnings=[];
  const sec=(name,list,error=null,min=MIN[name]??1)=>{const n=list?list.length:0;
    if(!error&&n<min)error=`only ${n} offers (expected at least ${min})`;
    sections.push({name,ok:!error,count:n,error});if(!error)offers.push(...list);else log(`section ${name} failed: ${error}`)};
  const tryRead=async fn=>{try{return {list:await fn()}}catch(e){return {error:String(e.message||e).split('\n')[0].replace(/\u001b\[\d+m/g,'').slice(0,300)}}};

  // Plans
  const plans=await tryRead(()=>listAll('/o/c/perioditems?sort=index&pageSize=500&nestedFields=planItemFeatures,planItemServices&filter=active%20eq%20true'));
  log('plans',plans.error||plans.list.length);
  const planIds=new Set();const planNames=new Set();
  if(plans.error)for(const s of PLAN_SECTIONS)sec(s.name,null,plans.error);
  else{
    const by=Object.fromEntries(PLAN_SECTIONS.map(s=>[s.name,[]]));const unknown=new Set();
    for(const it of plans.list){
      const types=(it.types||[]).map(t=>t.key).filter(Boolean);
      const s=PLAN_SECTIONS.find(s=>s.types.some(t=>types.includes(t)));
      if(s){by[s.name].push(planOffer(it,s));const sid=String(it.planURL||'').match(/sim-onboarding\?id=(\d+)/)?.[1];if(sid)planIds.add(sid);continue}
      for(const t of types)if(!REGROUP.has(t)&&!NOT_READ.has(t))unknown.add(t);
    }
    for(const t of unknown)warnings.push(`Catalogue list "${t}" is not read by the Ooredoo reader (${plans.list.filter(i=>(i.types||[]).some(x=>x.key===t)).map(i=>tidy(en(i,'name'))).join(', ')})`);
    for(const s of PLAN_SECTIONS){
      const list=by[s.name];const seen={};
      for(const o of list){seen[o.name]=(seen[o.name]||0)+1}
      // Plans Ooredoo lists under one name (e.g. four "5G Outdoor Huawei 5G Outdoor Router" plans) get what tells
      // them apart: "… 2TB", "… Unlimited with 1 Shared SIM", "… Unlimited with ProPing Turbo".
      for(const name of Object.keys(seen).filter(n=>seen[n]>1)){
        const grp=list.filter(o=>o.name===name);const tags=grp.map(planTag);
        if(tags.every(Boolean)&&new Set(tags).size===grp.length)grp.forEach((o,i)=>{o.name=`${o.name} ${tags[i]}`});
      }
      for(const k of Object.keys(seen))delete seen[k];
      for(const o of list){seen[o.name]=(seen[o.name]||0)+1}
      for(const o of list)if(seen[o.name]>1){const tag=o.contract_months?`${o.contract_months} Months`:o.validity_label||'';if(tag)o.name=`${o.name} (${tag})`}
      for(const o of list)planNames.add(o.name.toLowerCase());
      sec(s.name,list,null,s.min);
    }
  }

  // Add-ons
  const addons=await tryRead(()=>listAll('/o/c/addons?pageSize=1000&sort=index&filter=(active%20eq%20true)'));
  log('addons',addons.error||addons.list.length);
  if(addons.error){sec('addons-prepaid',null,addons.error);sec('addons-postpaid',null,addons.error)}
  else{
    const pre=[],post=[];
    for(const it of addons.list){
      const pts=(it.planType||[]).map(p=>p.key);
      const section=pts.some(p=>/^prepaid/i.test(p))?'addons-prepaid':pts.includes('postpaidMobile')?'addons-postpaid':null;
      if(!section)continue;// postpaid-internet-only add-ons are speed upgrades (ProPing)
      const o=addonOffer(it,section,warnings);if(o)(section==='addons-prepaid'?pre:post).push(o);
    }
    sec('addons-prepaid',pre);sec('addons-postpaid',post);
  }

  // Roaming
  const roam=await tryRead(async()=>{
    const [items,packs]=await Promise.all([
      listAll('/o/c/packitems?sort=index&nestedFields=packItemFeatures,packItemServices&filter=active%20eq%20true&pageSize=10000'),
      listAll('/o/c/packs?sort=index&pageSize=10000')]);
    return {items,packs:Object.fromEntries(packs.map(p=>[p.id,clean(p.name)]))};
  });
  log('roaming',roam.error||roam.list.items.length);
  if(roam.error){sec('roaming-passport',null,roam.error);sec('roaming-single',null,roam.error)}
  else{
    const passport=[],single=[],group=[],rest=[];
    for(const it of roam.list.items){
      const kind=roam.list.packs[it.r_packPeriodItem_c_packId]||'';
      if(!kind){warnings.push(`Roaming pack "${tidy(en(it,'name'))}" belongs to an unknown pack group ${it.r_packPeriodItem_c_packId} (not read)`);continue}
      if(kind==='Single Country'){if(validity(en(it,'paymentFrequency')).days===15)group.push(it);else if(OWN_PAGE.has(String(it.id)))single.push(roamOffer(it,kind,'roaming-single'));else rest.push(roamOffer(it,kind,'roaming-single'))}
      else passport.push(roamOffer(it,kind,'roaming-passport'));
    }
    if(group.length)single.push(groupOffer(group,'roaming-single',warnings));
    const wk=rest.filter(o=>o.data_gb==='unl'&&o.validity_days===7),mo=rest.filter(o=>o.data_gb===500);
    if(wk.length)single.push(comboOffer(wk,'roam:single-country-unlimited-7-days','Single Country Roaming Unlimited Internet 7 Days','roaming-single',warnings));
    if(mo.length)single.push(comboOffer(mo,'roam:single-country-500gb','Single Country Roaming 500GB','roaming-single',warnings));
    for(const o of rest)if(!wk.includes(o)&&!mo.includes(o)){single.push(o);warnings.push(`Single-country pack read on its own (no combined offer fits): ${o.name}`)}
    const seen={};for(const o of single)seen[o.name]=(seen[o.name]||0)+1;
    for(const o of single)if(seen[o.name]>1)o.name=`${o.name} (${o.key.slice(5)})`;
    sec('roaming-passport',passport);sec('roaming-single',single);
  }

  // ProPing FASTtelco fiber
  const ft=await tryRead(async()=>fastTelcoOffers(await getText(`${W}/portal/en/ft_proping_fiber`,{accept:'text/html'})));
  log('fasttelco',ft.error||ft.list.length);
  sec('fasttelco',ft.list,ft.error);

  // Store-only prepaid cards (store.ooredoo.com.kw)
  const st=await tryRead(async()=>{
    let html='';
    try{html=await getText(`${STORE}/mobile-plans/prepaid-plans.html`,{accept:'text/html',tries:2,timeout:40000})}
    catch(e){
      if(!ctx)throw e;// fall back to a real browser
      const p=await ctx.newPage();
      try{await p.goto(`${STORE}/mobile-plans/prepaid-plans.html`,{waitUntil:'domcontentloaded',timeout:60000});await p.waitForTimeout(5000);html=await p.content()}
      finally{await p.close().catch(()=>{})}
    }
    const cards=storeCards(html);
    if(cards.length<5)throw new Error(`store page shows only ${cards.length} plan cards`);
    if(plans.error)throw new Error('catalogue not read, cannot tell store-only cards apart');
    return cards.filter(c=>!planIds.has(c.onboard||'')&&!planIds.has(c.id)&&!planNames.has(c.name.toLowerCase())).map(storeOffer);
  });
  log('store',st.error||st.list.length);
  sec('store-prepaid',st.list,st.error,st.error?1:0);

  const dup=offers.map(o=>o.key).filter((k,i,a)=>a.indexOf(k)!==i);
  if(dup.length)warnings.push('Duplicate keys: '+[...new Set(dup)].join(', '));
  for(const w of warnings)log('warning: '+w);
  return {operator:'ooredoo-kuwait',country:'kw',read_at:new Date().toISOString(),sections,offers,warnings};
}
export const _internals={planOffer,addonOffer,roamOffer,fastTelcoOffers,storeCards,storeOffer,validity};
