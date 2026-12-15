// Virgin Mobile Kuwait reader.
//
// Source (official): the join page https://www.virginmobile.com.kw/join/#/plan is an app that loads its
// catalogue from webapp.virginmobile.com.kw:4443 (all requests carry the anonymous session the page
// creates with /securitymanagement/login_by_device_id):
//   /products/available?productAttribute=commitment   commitment products: code 1 = 1 month, 37/38/39 = 3/6/12
//                                                      months paid upfront (with their discount %)
//   /products/predefined_bundles?product_codes=…        every plan tier for each commitment product: price,
//                                                      regular price, allowances (bytes / milliseconds, 30-day cycle)
//   /store_front/categories                            the plan cards shown on the page (which tiers are on sale,
//                                                      and the Aman sub-category text)
//   /translations/lokalize_by_project_id                plan names as shown (general_plan_name_<plan code>)
// The page asks for predefined_bundles only after a plan card is tapped, so the reader requests it itself
// with the page's own session headers (and falls back to tapping a card).
//
// Conventions: one offer per bundle (plan tier × commitment length). key = bundle:<Virgin bundle ID>.
// price = amount paid (KWD, Kuwait has no VAT); regular_price = price before the commitment discount.
// Allowances are per 30-day cycle (they renew every 30 days during a 3/6/12-month commitment).
import {UA} from '../lib/browser.mjs';

const JOIN='https://www.virginmobile.com.kw/join/#/plan';
const API='https://webapp.virginmobile.com.kw:4443';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Minimum offers per section; fewer means the read is not trusted.
const MIN_PER_SECTION=3;

const r3=x=>Math.round(Number(x)*1000)/1000;
const prune=o=>{for(const k of Object.keys(o))if(o[k]===undefined||o[k]===null||o[k]===''||(Array.isArray(o[k])&&!o[k].length))delete o[k];return o};

// Load the join page, keep the JSON it loads, and return the session headers its API calls use.
async function openJoin(ctx,log){
  const page=await ctx.newPage();const bodies={};let headers=null;
  page.on('request',r=>{const u=r.url();if(!headers&&u.startsWith(API)){const h=r.headers();if(h['session-id'])headers=Object.fromEntries(Object.entries(h).filter(([k])=>/^(channel-id|channelid|virgin-|session-id|accept$)/.test(k)))}});
  page.on('response',async r=>{const u=r.url();if(!u.startsWith(API)||r.status()>=400)return;try{bodies[new URL(u).pathname]=await r.json()}catch{}});
  await page.goto(JOIN,{waitUntil:'domcontentloaded',timeout:90000});
  const need=['/store_front/categories','/translations/lokalize_by_project_id'];
  for(let t=0;t<60&&!(need.every(p=>bodies[p])&&headers);t++)await sleep(1000);
  await sleep(2000);
  log(`join page loaded: ${Object.keys(bodies).length} API responses, session ${headers?'ok':'missing'}`);
  return {page,bodies,headers};
}
async function apiGet(page,headers,path){
  return page.evaluate(async([url,h])=>{const r=await fetch(url,{headers:{...h,'cache-control':'no-cache'}});if(!r.ok)throw new Error(`HTTP ${r.status} for ${url}`);return r.json()},[API+path,headers]);
}

function translations(t){
  const m=new Map();
  for(const k of t?.keys||[]){const name=k.key_name?.web||k.key_name?.other;if(!name)continue;
    const tr=(k.translations||[]).find(x=>/^en/i.test(x.language_iso||''))||(k.translations||[])[0];
    if(tr&&typeof tr.translation==='string'&&tr.translation.trim())m.set(name,tr.translation.replace(/\s+/g,' ').trim())}
  return m;
}
function planName(tr,code){
  const c=String(code||'').toLowerCase();
  for(const k of [c,c.replace(/-/g,'_'),c.replace(/[-.]/g,'_')]){const v=tr.get('general_plan_name_'+k);if(v)return v}
  return null;
}
// Plan family = the allowance plan IDs (the same tier keeps its data/voice plan IDs across commitments);
// used only to attach the store-front sub-category text (e.g. Aman) to the 3/6/12-month bundles.
const allowanceSig=b=>(b.Plan||[]).filter(p=>p.Type!=='VOICE-INT').map(p=>`${p.Type}:${p.Value}`).sort().join('|');

function bundleOffer(b,prod,{tr,family,months}){
  const name=planName(tr,b.PlanCode);
  const price=r3(b.DiscountedPrice??b.PlanCardDiscountedPrice);const regular=r3(b.OriginalPrice);
  const items=b.Plan||[];
  const data=items.find(p=>p.Type==='DATA');const voice=items.find(p=>p.Type==='VOICE-LCL');
  const socials=items.filter(p=>p.Type==='DATA-SOCIAL');
  const cyc=[...new Set(items.filter(p=>p.Validity>0).map(p=>p.Validity))];
  const o={key:`bundle:${b.ID}`,section:`plans-${months}m`,name:name?(months>1?`${name} — ${months} Months`:name):null,url:JOIN,
    category:'combo',plan_type:'prepaid',price};
  if(regular&&price&&regular-price>=0.0005)o.regular_price=regular;
  if(cyc.length===1){o.validity_days=cyc[0]*months;o.validity_label=months>1?`${months} months`:`${cyc[0]} days`}
  if(months>1)o.contract_months=months;
  if(data&&data.Unit==='bytes'){o.data_gb=data.Value<0?'unl':Math.round(data.Value/1024**3*1000)/1000}
  if(voice&&voice.Unit==='milliseconds'){o.minutes=voice.Value<0?'unl':Math.round(voice.Value/60000)}
  const social=socials.find(p=>/social/i.test(p.Name||''));const night=socials.find(p=>/night/i.test(p.Name||''));
  if(social&&social.Unit==='bytes')o.social_gb=social.Value<0?'unl':Math.round(social.Value/1024**3*1000)/1000;
  const fmt=v=>v==='unl'?'Unlimited':v;
  const ben=[];
  if(o.data_gb!=null)ben.push(`${fmt(o.data_gb)}${o.data_gb==='unl'?' data':' GB data'}${cyc.length===1?` every ${cyc[0]} days`:''}`);
  if(o.minutes!=null)ben.push(`${fmt(o.minutes)} local minutes${cyc.length===1?` every ${cyc[0]} days`:''}`);
  if(social)ben.push(social.Value<0?'Unlimited social media data':`${o.social_gb} GB social media data`);
  if(night)ben.push(night.Value<0?'Unlimited night data':'Night data');
  if(items.some(p=>p.Type==='VOICE-INT'&&p.ChargingType==='PAYG'))ben.push('International calls pay-as-you-go');
  o.benefits=ben;
  const terms=[];
  if(family?.description)terms.push(`${family.name}: ${family.description}`);
  if(months>1){
    const pct=(b.Promotions||[]).find(p=>p.Type==='PercentDiscount')?.Value??prod?.CommitmentDiscountPercent;
    terms.push(`${months}-month commitment paid in advance: KD ${price} instead of KD ${regular}${pct?` (${pct}% commitment discount)`:''}.`);
    if(cyc.length===1)terms.push(`Data and minutes renew every ${cyc[0]} days during the ${months} months.`);
  }
  terms.push(`Official plan code ${b.PlanCode} (bundle ID ${b.ID}).`);
  o.terms=terms;
  return prune(o);
}

export async function read({ctx,log:log0=console.log}){
  const T0=Date.now();const log=(...a)=>log0(`+${Math.round((Date.now()-T0)/1000)}s`,...a);
  const sections=[];const offers=[];const warnings=[];
  let page=null;
  try{
    let j=await openJoin(ctx,log);
    if(!j.headers||!j.bodies['/store_front/categories']){await j.page.close().catch(()=>{});await sleep(5000);j=await openJoin(ctx,log)}
    page=j.page;const {bodies,headers}=j;
    if(!headers)throw new Error('the join page did not start an API session');
    const tr=translations(bodies['/translations/lokalize_by_project_id']);
    if(!tr.size)warnings.push('Plan name translations not loaded');

    // Commitment products (1 month, 3/6/12 months).
    let products=[];
    try{products=(await apiGet(page,headers,'/products/available?productAttribute=commitment')).ListProduct||[]}catch(e){warnings.push('Commitment product list not readable: '+e.message)}
    products=products.filter(p=>/active/i.test(p.StatusDesc||'Active')&&p.ProductCode!=null);
    if(!products.length)products=[{ProductCode:1,CommitmentDuration:1},{ProductCode:37,CommitmentDuration:3},{ProductCode:38,CommitmentDuration:6},{ProductCode:39,CommitmentDuration:12}].map(p=>({...p,fallback:true}));
    if(products.some(p=>p.fallback))warnings.push('Used the known commitment product codes 1, 37, 38, 39');
    const byCode=new Map(products.map(p=>[String(p.ProductCode),p]));
    const codes=[...byCode.keys()].join(',');

    // Every bundle for those products.
    let groups=null;
    try{groups=(await apiGet(page,headers,`/products/predefined_bundles?include_optional_promotions=true&product_codes=${codes}`)).PreDefinedBundles}
    catch(e){
      warnings.push('Direct bundle request failed ('+e.message+'); tapping a plan card instead');
      const names=[...tr.values()].filter(v=>/plan|aman/i.test(v));
      const card=page.locator('text=/\\d+(\\.\\d+)? KD/').first();
      try{await card.click({timeout:10000})}catch{try{await page.getByText(names[0]||'Basic Plan',{exact:true}).first().click({timeout:10000})}catch{}}
      for(let t=0;t<30&&!bodies['/products/predefined_bundles'];t++)await sleep(1000);
      groups=bodies['/products/predefined_bundles']?.PreDefinedBundles;
    }
    if(!Array.isArray(groups))throw new Error('the bundle catalogue (predefined_bundles) was not readable');

    // Store-front plan cards: which 1-month tiers are on sale, and their sub-category (e.g. Aman) text.
    const families=new Map();const onSale=new Set();
    for(const m of bodies['/store_front/categories']?.MainCategoryList||[])for(const s of m.SubCategoryList||[])for(const c of s.Cards||[])for(const cl of c.CardList||[]){
      if(cl.Type!=='PlanInformationBanner')continue;let x=null;try{x=JSON.parse(cl.ExtraDetails||'null')}catch{}
      if(!x)continue;onSale.add(String(x.ID));
      const name=tr.get(s.NameKey)||s.Name;const description=tr.get(s.DescriptionKey)||s.Description;
      if(/aman/i.test(name||'')&&description)families.set(allowanceSig(x),{name,description});
    }
    if(!onSale.size)warnings.push('No plan cards found on the join page');

    const per={};
    for(const g of groups){
      const prod=byCode.get(String(g.ProductCode));
      if(!prod){warnings.push(`Bundles for unknown product code ${g.ProductCode} (not read)`);continue}
      const months=Number(prod.CommitmentDuration)||1;const sec=`plans-${months}m`;
      per[sec]??=[];
      for(const b of g.PreDefinedBundle||[]){
        const o=bundleOffer(b,prod,{tr,family:families.get(allowanceSig(b)),months});
        if(!o.name){warnings.push(`No official name for plan code ${b.PlanCode} (bundle ${b.ID}); skipped`);continue}
        if(!(o.price>0)){warnings.push(`No price for bundle ${b.ID}; skipped`);continue}
        per[sec].push(o);
      }
    }
    // A 1-month tier that is not on the store front is not on sale on its own: warn (still listed by the API).
    for(const o of per['plans-1m']||[])if(onSale.size&&!onSale.has(o.key.slice(7)))warnings.push(`Bundle ${o.key} (${o.name}) is in the catalogue but has no plan card on the join page`);
    for(const p of products){const sec=`plans-${Number(p.CommitmentDuration)||1}m`;const list=per[sec]||[];
      const error=list.length<MIN_PER_SECTION?`only ${list.length} offers (expected at least ${MIN_PER_SECTION})`:null;
      sections.push({name:sec,ok:!error,count:list.length,error});if(!error)offers.push(...list);else log(`section ${sec} failed: ${error}`)}
  }catch(e){
    const msg=String(e.message||e).slice(0,300);log('failed: '+msg);
    for(const s of ['plans-1m','plans-3m','plans-6m','plans-12m'])if(!sections.find(x=>x.name===s))sections.push({name:s,ok:false,count:0,error:msg});
  }finally{if(page)await page.close().catch(()=>{})}

  const dup=offers.map(o=>o.key).filter((k,i,a)=>a.indexOf(k)!==i);
  if(dup.length)warnings.push('Duplicate keys: '+[...new Set(dup)].join(', '));
  for(const w of warnings)log('warning: '+w);
  return {operator:'virgin-mobile-kuwait',country:'kw',read_at:new Date().toISOString(),sections,offers,warnings};
}
export const _internals={bundleOffer,planName,translations};
