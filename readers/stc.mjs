// STC (Saudi Arabia) reader. Output format: see SCHEMA.md.
//
// Sources (all official STC):
//  - Store catalogue  /bin/public/subscriptionoptions?type=new&lang=en (fetched from inside an STC page; Akamai blocks direct calls)
//      -> Sawa / Sawa Flex / single-country Flex (prepaidVoice*), Mofawtar + Mofawtar Pro (postpaidVoice*),
//         Quicknet postpaid plans (postpaidData*), Quicknet prepaid ids (prepaidData*), Sawa Visitor ids (prepaidZiyara*).
//  - prepaid.html            add-on table, local-minutes table, activation-code table
//  - sawa-ziyara.html        Sawa Visitor cards (price, code, validity)
//  - quicknet-prepaid.html   activation table (codes), Quicknet-with-device table, travel SIM cards
//  - quicknet-postpaid.html  plan cards, MyFi / device bundle table, 1-week add-on table
//  - baity-bundles(.html|-plus.html) cards + store content /bin/public/content?contentName=baityPackages
//  - roaming-packages.html   package tables per tab
// Not read on purpose (not tracked by the website): Jawwy (separate brand), store device bundles
// (prepaidDataBundles = iPad/Galaxy Tab "MAX" bundles, postpaidDataBundles = store versions of Quicknet
// device/router bundles), landline (Home Phone Plus), business products.
import {pool,num} from '../lib/browser.mjs';

const HOST='https://www.stc.com.sa';
const AEM=p=>`${HOST}/content/stc/sa/en/personal${p}`;      // address we load
const PUB=p=>`${HOST}/en/personal${p}`;                       // address we publish as offer url
const STORE_BAITY=`${HOST}/content/stc-public-store/sa/en/public-store-landing-page/baity-packages.html`;
const PLAN=pid=>`${HOST}/content/stc-public-store/sa/en/public-store-landing-page/postpaid-landing-page/plan-detail.html?productId=${encodeURIComponent(pid)}&type=new`;
const PAGES={
  prepaid:{load:AEM('/mobile/packages/prepaid.html'),url:PUB('/mobile/packages/prepaid.html')},
  ziyara:{load:AEM('/mobile/packages/sawa-ziyara.html'),url:PUB('/mobile/packages/sawa-ziyara.html')},
  qnPre:{load:AEM('/mobile/quicknet/quicknet-prepaid.html'),url:PUB('/mobile/quicknet/quicknet-prepaid.html')},
  qnPost:{load:AEM('/mobile/quicknet/quicknet-postpaid.html'),url:PUB('/mobile/quicknet/quicknet-postpaid.html')},
  baity:{load:AEM('/homepackages/baity-bundles.html'),url:PUB('/homepackages/baity-bundles.html')},
  baityPlus:{load:AEM('/homepackages/baity-bundles-plus.html'),url:PUB('/homepackages/baity-bundles-plus.html')},
  roaming:{load:AEM('/mobile/roaming/roaming-packages.html'),url:PUB('/mobile/roaming/roaming-packages.html')},
};
// Fewer offers than this in a section = something went wrong, report the section as not read.
// (Counts on 14 Dec 2026: sawa 50, sawa-addons 12, sawa-visitor 6, mofawtar 14, quicknet-prepaid 17,
//  quicknet-postpaid 14, baity 25, roaming 22.)
const MIN={'sawa':40,'sawa-addons':9,'sawa-visitor':5,'mofawtar':11,'quicknet-prepaid':13,'quicknet-postpaid':10,'baity':19,'roaming':17};

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const clean=s=>String(s??'').replace(/[​-‏ً-ٟ]/g,'').replace(/\s+/g,' ').trim();
const key=s=>clean(s).toLowerCase().replace(/[^a-z0-9]+/g,'');
const slug=s=>clean(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const r2=x=>Math.round(x*100)/100;
const isUnl=s=>/\bunlimited\b|^\s*ul\b|^\s*max\b/i.test(String(s||''));
// First data amount in a text, in GB. 'unl' for unlimited.
function gb(s){s=String(s??'');if(/^\s*unlimited/i.test(s))return 'unl';const m=/([\d.,]+)\s*(tb|gb|mb)\b/i.exec(s);
  if(m){const v=Number(m[1].replace(/,/g,''));const u=m[2].toLowerCase();return r2(u==='tb'?v*1024:u==='mb'?v/1024:v)}
  if(isUnl(s))return 'unl';return undefined}
function mins(s){s=String(s??'');if(/not available|^\s*-\s*$/i.test(s))return undefined;if(/unlimited/i.test(s))return 'unl';const n=num(s);return Number.isFinite(n)?n:undefined}
function money(s){const n=num(String(s??'').replace(/§/g,' '));return Number.isFinite(n)?n:undefined}
// "4 WEEKS" -> {days:28,label:'4 weeks'}; "12 Months with Extra 2 Months" -> 420 days; "12 hours" -> label only
function validity(s){const t=clean(s).toLowerCase();if(!t)return {};let m;const label=t;
  if((m=/(\d+)\s*hours?/.exec(t)))return {label};
  if((m=/(\d+)\s*months?(?:[^\d]*extra\s*(\d+)\s*months?)?/.exec(t)))return {days:(+m[1]+(+m[2]||0))*30,label};
  if((m=/(\d+)\s*weeks?/.exec(t)))return {days:7*m[1],label};
  if((m=/(\d+)\s*days?/.exec(t)))return {days:+m[1],label};
  if(/\bone day\b|^daily|^1 day/.test(t))return {days:1,label};
  if(/\bone week\b/.test(t))return {days:7,label};
  if(/\bone month\b|^monthly$/.test(t))return {days:30,label};
  return {label}}
const codeOf=s=>{const m=/send\s*([a-z]?\d+)\s*to\s*(\d+)/i.exec(String(s||''));return m?`${m[1]} to ${m[2]}`:undefined};
const textLines=(...parts)=>{const seen=new Set();const out=[];
  for(const p of parts)for(let l of String(p||'').replace(/\\\//g,'/').split(/\n|•/)){l=clean(l.replace(/^[-*•·\s]+/,''));if(l.length<4||seen.has(l))continue;seen.add(l);out.push(l)}
  return out.slice(0,40)};
// card text without its one-word headings ("speed", "features", "Internet" ...)
const cardLines=t=>String(t||'').split('\n').map(clean).filter(l=>l&&!/^(speed|features?|internet|data|social( media)?|free device|calls fees|free|package validity)$/i.test(l));
const drop=o=>{for(const k of Object.keys(o))if(o[k]===undefined||o[k]===null||o[k]===''||(Array.isArray(o[k])&&!o[k].length))delete o[k];return o};

// ---------------------------------------------------------------- page loading
// Runs inside the page: product cards (by attributes, so hidden carousel/tab cards are included),
// tables with the tab they sit in and the text just before them.
function extract(){
  const norm=s=>(s||'').replace(/[​-‏ً-ٟ]/g,'').replace(/[ \t ]+/g,' ').replace(/ *\n[ \n]*/g,'\n').trim();
  const panelOf=el=>el.closest('[role="tabpanel"]');
  const tabOf=el=>{const p=panelOf(el);if(!p||!p.id)return '';const t=document.querySelector(`[aria-controls="${CSS.escape(p.id)}"]`);return t?norm(t.textContent):''};
  const tables=[...document.querySelectorAll('table')];
  const before=t=>{try{const p=panelOf(t)||document.body;const i=tables.indexOf(t);let prev=null;
    for(let k=i-1;k>=0;k--)if(p.contains(tables[k])){prev=tables[k];break}
    const r=document.createRange();if(prev)r.setStartAfter(prev);else r.setStart(p,0);r.setEndBefore(t);return norm(r.toString()).slice(-200)}catch{return ''}};
  return {
    cards:[...document.querySelectorAll('[data-product-name]')].map(e=>({id:(e.getAttribute('data-product-id')||'').trim(),name:norm(e.getAttribute('data-product-name')),
      price:e.getAttribute('data-product-price')||'',link:e.getAttribute('data-link')||e.querySelector('a[href]')?.getAttribute('href')||'',text:norm(e.innerText),tab:tabOf(e)})),
    tables:tables.map(t=>({tab:tabOf(t),before:before(t),rows:[...t.rows].map(r=>[...r.cells].map(c=>norm(c.innerText||c.textContent)))})),
  };
}
// A page whose own scripts hang (e.g. retrying a failing API in a loop) must not stall the whole run.
const withTimeout=(p,ms,what)=>Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej(new Error(`timeout after ${ms/1000}s: ${what}`)),ms))]);
async function load(ctx,log,url,{after,wait=5000}={}){
  let last='';
  for(let i=1;i<=2;i++){
    const page=await ctx.newPage();
    const attempt=async()=>{
      const resp=await page.goto(url,{waitUntil:'domcontentloaded',timeout:70000});
      const st=resp?.status();if(st&&st>=400)throw new Error('HTTP '+st);
      await page.waitForTimeout(wait);
      await page.waitForFunction(()=>document.querySelectorAll('table,[data-product-name]').length>0,null,{timeout:20000}).catch(()=>{});
      const data=await page.evaluate(extract);
      if(after)data.extra=await after(page);
      return data};
    try{const data=await withTimeout(attempt(),120000,url);page.close().catch(()=>{});return data}
    catch(e){last=String(e?.message||e).split('\n')[0].slice(0,200);page.close().catch(()=>{});log('retry',url,last);await sleep(4000*i)}
  }
  throw new Error(`${url}: ${last}`);
}
// JSON fetched from inside the page (same origin, Akamai cookies).
const inPageJson=(path,check)=>async page=>{
  for(let i=0;i<3;i++){
    const r=await page.evaluate(async p=>{try{const x=await fetch(p,{headers:{accept:'application/json'}});return {s:x.status,t:await x.text()}}catch(e){return {s:0,t:String(e)}}},path).catch(e=>({s:0,t:String(e)}));
    if(r.s===200){try{const j=JSON.parse(r.t);if(!check||check(j))return j}catch{}}
    await page.waitForTimeout(4000);
  }
  return null};

// ---------------------------------------------------------------- store catalogue
function storeIndex(json){
  const map=new Map();
  const walk=o=>{if(Array.isArray(o))return o.forEach(walk);if(!o||typeof o!=='object')return;
    if(o.productId&&o.name&&(o.productPrice||o.basePrice!==undefined)){const pid=String(o.productId).trim();let e=map.get(pid);if(!e)map.set(pid,e={pid,recs:[]});if(!e.recs.some(r=>r.category===o.category))e.recs.push(o);return}
    for(const v of Object.values(o))if(v&&typeof v==='object')walk(v)};
  walk(json);
  const rank=c=>/MySIMs$/.test(c)?2:/ESIMs$/.test(c)?1:0;
  for(const e of map.values()){
    e.recs.sort((a,b)=>rank(a.category)-rank(b.category));e.rec=e.recs[0];e.cats=e.recs.map(r=>r.category);
    // Same product can carry different names per SIM type (e.g. 1-GQEH5RI "Mofawtar 2 Extra"/"Mofawtar 2 Lite"): majority wins.
    const votes=new Map();for(const r of e.recs){const n=clean(r.name);votes.set(n,(votes.get(n)||0)+1)}
    e.name=[...votes.entries()].sort((a,b)=>b[1]-a[1])[0][0];
    const pr=e.rec.productPrice||{};const p=money(pr.price),o=money(pr.origPrice);
    e.price=o&&p&&o>p?o:p;if(o&&p&&o>p){e.promo_price=p;e.promo=clean(e.rec.headerContent)||undefined}
    e.rows=storeRows(e.rec);
  }
  return map;
}
function storeRows(rec){const out=[];
  for(const t of rec.table||[]){if(/countr/i.test(t.header||''))continue;
    for(const r of t.rows||[]){const it=r.item||[];if(it.length<2||!clean(it[0])||/^tariff/i.test(r.id||''))continue;out.push({id:r.id||'',label:clean(it[0]).replace(/\s*\*+$/,''),value:clean(it[1]).replace(/\s*\*+$/,''),detail:r.detail||''})}}
  return out}
const storeTerms=rec=>textLines(rec.detail,rec.detailBTL,rec.footer,...(rec.moreInformation||[]).map(m=>m.details));
// Allowances from "label: value" rows (store tables, baity content).
function allowances(rows){
  const o={benefits:[]};const calls={},sms={};
  for(const {label,value} of rows){
    const L=label.toLowerCase();o.benefits.push(`${label}: ${value}`);
    if(/validity/.test(L)){o.validity=value;continue}
    if(/local data|^internet( data)?$|^data( limit| allowance)?$|monthly (data|internet)/.test(L)){if(o.data===undefined)o.data=gb(value)??(isUnl(value)?'unl':undefined);continue}
    if(/roaming|device|rollover|sharing|multi|family|tv|tamayouz|vanity|discount|credit/.test(L))continue;
    if(/social|whatsapp|google maps/.test(L)){o.social=gb(value);continue}
    const isCall=/call|minute/.test(L),isSms=/sms/.test(L);
    if(!isCall&&!isSms)continue;
    if(/^international/.test(L)&&!/local/.test(L))continue;
    const both=/(within stc|on-?net)/.test(L)&&/(other|off-?net)/.test(L);
    const scope=both||/\ball\b|local networks? & international|flex/.test(L)?'all':/other|off-?net/.test(L)?'off':/within stc|on-?net/.test(L)?'on':'all';
    const v=mins(value);if(v===undefined)continue;
    if(isCall)calls[scope]=v;if(isSms)sms[scope]=v;
  }
  o.minutes=calls.all??calls.off??(typeof calls.on==='number'?calls.on:undefined);
  o.sms=sms.all??sms.off??(typeof sms.on==='number'?sms.on:undefined);
  return o}
function contractMonths(rows){for(const r of rows){const m=/commitment[^.]*?(\d+)\s*months/i.exec(r.detail||'')||/contract[^:]*:\s*(\d+)\s*months/i.exec(`${r.label}: ${r.value}`);if(m)return +m[1]}}

function storeOffer(e,section,{category,plan_type,url}){
  const a=allowances(e.rows);const v=validity(a.validity);
  return drop({key:`pid:${e.pid}`,section,name:e.name,url:url||PLAN(e.pid),category,plan_type,price:e.price,promo_price:e.promo_price,promo:e.promo,
    validity_days:plan_type==='postpaid'?undefined:v.days,validity_label:plan_type==='postpaid'?undefined:v.label,
    data_gb:a.data,social_gb:a.social,minutes:a.minutes,sms:a.sms,contract_months:contractMonths(e.rows),benefits:a.benefits,terms:storeTerms(e.rec)})}

// ---------------------------------------------------------------- table helpers
const header=t=>t.rows[0]||[];
const col=(t,re)=>header(t).findIndex(h=>re.test(h));
const hasHead=(t,re)=>header(t).some(h=>re.test(h));

// ---------------------------------------------------------------- sections
function readSawa(store,prepaid){
  const out={sawa:[],addons:[]};const err={};
  const sawaProducts=[...store.values()].filter(e=>e.cats.some(c=>/^prepaidVoice(SIMs|ESIMs|MySIMs)$/.test(c)));
  // activation-code table: name -> code
  const codeTable=prepaid?.tables.find(t=>hasHead(t,/activation code/i)&&hasHead(t,/sawa package/i));
  const nameCode=new Map(),codeName=new Map();
  for(const r of codeTable?.rows.slice(1)||[]){const c=clean(r[1]).match(/^\d+$/)?.[0];if(c&&r[0]){nameCode.set(key(r[0]),c);codeName.set(c,clean(r[0]))}}
  // add-on tables
  const consumed=new Set();
  if(!prepaid)err.addons='prepaid.html not read';
  else{
    const tabs=prepaid.tables.filter(t=>hasHead(t,/price including vat/i)&&hasHead(t,/subscribe/i));
    if(!tabs.length)err.addons='add-on table not found on prepaid.html';
    for(const t of tabs){
      const ci={price:col(t,/price/i),calls:col(t,/^calls$|benefits/i),social:col(t,/social/i),data:col(t,/^data/i),val:col(t,/validity/i),code:col(t,/subscribe/i)};
      const minutesTable=ci.data<0;
      for(const r of t.rows.slice(1)){
        const cell=i=>i>=0?clean(r[i]):'';
        const price=money(cell(ci.price));const code=codeOf(cell(ci.code));if(!price||!code)continue;
        const digits=code.split(' ')[0];const v=validity(cell(ci.val));const calls=cell(ci.calls);
        const row={price,code,v,data:gb(cell(ci.data)),social:ci.social>=0&&!/^-?$/.test(cell(ci.social))?gb(cell(ci.social)):undefined,
          minutes:/unlimited/i.test(calls)?undefined:mins(calls),calls,name:codeName.get(digits)||cell(0)};
        // same package in the store? (by name from the code table, else by validity + data + price incl./excl. VAT)
        let m=row.name&&sawaProducts.find(e=>!/esim/i.test(e.name)&&key(e.name)===key(row.name));
        if(!m&&!minutesTable)m=sawaProducts.find(e=>{const a=allowances(e.rows);const ev=validity(a.validity);
          return !/esim/i.test(e.name)&&ev.days===v.days&&a.data===row.data&&(Math.abs(e.price-price)<0.011||Math.abs(e.price*1.15-price)<0.011)});
        const benefits=[];for(const [h,i] of [['calls',ci.calls],['social',ci.social],['data',ci.data],['validity',ci.val]])if(i>=0&&cell(i)&&cell(i)!=='-')benefits.push(`${header(t)[i]}: ${cell(i)}`);
        if(m){
          consumed.add(m.pid);const o=storeOffer(m,'sawa-addons',{category:'combo',plan_type:'prepaid',url:PAGES.prepaid.url});
          // the page table is the official price list for add-ons (the store record of Sawa Star shows the ex-VAT 220)
          o.price=price;if(o.promo_price>=price){delete o.promo_price;delete o.promo}
          o.code=code;o.benefits=[...benefits,...(o.benefits||[])];if(!o.validity_days&&v.days)o.validity_days=v.days;
          out.addons.push(o);
        }else{
          const name=codeName.get(digits)||(minutesTable?`sawa local minutes add-on ${cell(0)||calls}`:row.name?clean(row.name):null)||`sawa add-on ${cell(ci.data)} data + ${calls}, ${v.label}`;
          out.addons.push(drop({key:`addon:${digits}`,section:'sawa-addons',name,url:PAGES.prepaid.url,category:row.data===undefined?'calls':'combo',plan_type:'prepaid',price,
            validity_days:v.days,validity_label:v.label,data_gb:row.data,social_gb:row.social,minutes:row.minutes,code,benefits}));
        }
      }
    }
  }
  // store add-on records whose table row is missing must not show up as main packages
  const addonLike=e=>/^sawa (star|post|share|like)$/i.test(e.name)||/for \d+ months?$/i.test(e.name);
  for(const e of sawaProducts){
    if(consumed.has(e.pid)||addonLike(e))continue;
    const o=storeOffer(e,'sawa',{category:'combo',plan_type:'prepaid'});
    const regular=e.cats.some(c=>!/ESIMs$/.test(c))&&!/esim/i.test(e.name);
    const c=regular&&nameCode.get(key(e.name));if(c)o.code=c;
    out.sawa.push(o);
  }
  return {out,err}}

function readVisitor(store,page){
  if(!page)return {offers:[],err:'sawa-ziyara.html not read'};
  const vis=[...store.values()].filter(e=>e.cats.some(c=>/Ziyara/i.test(c)));
  const offers=[];
  for(const c of page.cards){
    if(!/visitor/i.test(c.name))continue;
    const e=(c.id&&vis.find(x=>x.pid===c.id))||vis.find(x=>key(x.name)===key(c.name));
    if(!e)return {offers:[],err:`visitor card "${c.name}" has no store product`};
    const o=storeOffer(e,'sawa-visitor',{category:'combo',plan_type:'prepaid',url:PAGES.ziyara.url});
    const cardPrice=money(c.price);if(cardPrice&&!e.promo_price)o.price=cardPrice;   // the page price is the published one (store shows 149.99 for Visitor 130)
    const t=c.text;const code=/activation code:?\s*(\d+)/i.exec(t)?.[1];if(code)o.code=code;
    const v=validity(/package validity:?\s*([^\n]+)/i.exec(t)?.[1]);if(v.days){o.validity_days=v.days;o.validity_label=v.label}
    const d=gb(/^([\d.]+\s*GB)/im.exec(t)?.[1]);if(d!==undefined)o.data_gb=d;
    o.name=c.name;o.benefits=[...cardLines(t).slice(1,-1),...(o.benefits||[])];
    offers.push(o);
  }
  return {offers}}

function readMofawtar(store){
  return [...store.values()].filter(e=>e.cats.some(c=>/^postpaidVoice/.test(c))).map(e=>storeOffer(e,'mofawtar',{category:'combo',plan_type:'postpaid'}))}

function qnStoreInfo(e){const r=e.rec;const a=allowances(e.rows);
  const roam=e.rows.find(x=>/roaming internet/i.test(x.label));
  // the quota field is unreliable (MB on some products, -1 on 20 GB plans): name first, then table
  let data=gb(e.name.replace(/^\s*unlimited/i,''));if(typeof data!=='number')data=roam?gb(roam.value):a.data;
  if(data===undefined&&(/\bmax\b|unlimited/i.test(e.name)||Number(r.quota)===-1))data='unl';
  let days=validity(a.validity).days;if(!days&&Number(r.period))days=Number(r.period);if(!days)days=validity(r.headerContent).days||validity(e.name).days;
  return {data,days,roaming:/roaming|travel/i.test(e.name+' '+(r.section||'')+' '+(r.sectionName||''))}}

function readQuicknetPrepaid(store,page){
  if(!page)return {offers:[],err:'quicknet-prepaid.html not read'};
  const act=page.tables.find(t=>hasHead(t,/activation/i)&&hasHead(t,/data/i));
  if(!act)return {offers:[],err:'activation table not found on quicknet-prepaid.html'};
  // store products grouped by (price, data): the same plan exists as a SIM product and an eSIM product
  const rank=e=>e.cats.some(c=>/ESIMs$/.test(c))?0:e.cats.some(c=>/MySIMs$/.test(c))?1:2;
  const prods=[...store.values()].filter(e=>e.cats.some(c=>/^prepaidData(SIMs|ESIMs|MySIMs)$/.test(c))).map(e=>({e,...qnStoreInfo(e)}))
    .sort((a,b)=>rank(a.e)-rank(b.e)||a.e.pid.localeCompare(b.e.pid));
  const groups=[];for(const p of prods){const g=groups.find(g=>g.price===p.e.price&&g.data===p.data&&g.roaming===p.roaming);if(g)g.members.push(p);else groups.push({price:p.e.price,data:p.data,roaming:p.roaming,members:[p],used:false})}
  const take=(price,data,roaming)=>{const g=groups.find(g=>!g.used&&g.price===price&&g.roaming===roaming&&(data===undefined||g.data===data));if(g)g.used=true;return g};
  const offers=[];const url=PAGES.qnPre.url;
  const ci={name:0,data:col(act,/data/i),val:col(act,/validity/i),price:col(act,/price/i),code:col(act,/activation/i)};
  for(const r of act.rows.slice(1)){
    const price=money(r[ci.price]);if(!price)continue;
    const data=gb(r[ci.data]);const v=validity(r[ci.val]);const c=clean(r[ci.code]);const code=/^\d+$/.test(c)?`${c} to 900`:undefined;
    const g=take(price,data,false);const rep=g?.members[0];
    const o=drop({key:rep?`pid:${rep.e.pid}`:code?`qn:${c}`:`qn:${slug(r[0])}`,section:'quicknet-prepaid',name:clean(r[0]),url,category:'data',plan_type:'prepaid',price,
      validity_days:rep?.days||v.days,validity_label:v.label,data_gb:data,code,
      benefits:[`${header(act)[ci.data]}: ${clean(r[ci.data])}`,`${header(act)[ci.val]}: ${clean(r[ci.val])}`,...(code?[]:[`${header(act)[ci.code]}: ${c}`])],terms:rep?storeTerms(rep.e.rec):undefined});
    offers.push(o);
  }
  // Quicknet + device table
  for(const t of page.tables.filter(t=>hasHead(t,/device/i))){
    const ci={pkg:col(t,/package/i),dev:col(t,/device/i),price:col(t,/price/i),val:col(t,/validity/i)};
    for(const r of t.rows.slice(1)){const price=money(r[ci.price]);if(!price)continue;const v=validity(clean(r[ci.val]).replace(/(\d)\s*(months?)/i,'$1 $2'));
      const mo=/(\d+)\s*months?/i.exec(r[ci.val])?.[1];
      // same data + months as a store plan (e.g. Smart 30 GB 12 months = 365 days in the store): use the store's day count
      const twin=prods.find(p=>p.data===gb(r[ci.pkg])&&mo&&p.days&&Math.round(p.days/30)===+mo);if(twin)v.days=twin.days;
      offers.push(drop({key:`qn:dev:${slug(r[ci.pkg])}:${slug(r[ci.dev])}:${mo||slug(r[ci.val])}m`,section:'quicknet-prepaid',name:`${clean(r[ci.pkg])} + ${clean(r[ci.dev])}`,url,category:'data',plan_type:'prepaid',price,
        validity_days:v.days,validity_label:v.label,data_gb:gb(r[ci.pkg]),benefits:[`device: ${clean(r[ci.dev])}`,`validity: ${clean(r[ci.val])}`]}))}
  }
  // Travel SIM (roaming) cards
  for(const c of page.cards.filter(c=>/roaming/i.test(c.name))){
    const price=money(c.price);const data=gb(c.name);const g=take(price,data,true);const rep=g?.members[0];
    if(!rep)return {offers:[],err:`travel card "${c.name}" has no store product`};
    const v=validity(c.text.split('\n')[1]);
    offers.push(drop({key:`pid:${rep.e.pid}`,section:'quicknet-prepaid',name:rep.e.name,url,category:'roaming',plan_type:'prepaid',price,
      validity_days:rep.days||v.days,validity_label:v.label,data_gb:data,benefits:cardLines(c.text),terms:storeTerms(rep.e.rec)}));
  }
  // store plans that are not on the page yet (new products)
  for(const g of groups.filter(g=>!g.used)){const rep=g.members[0];
    offers.push(drop({key:`pid:${rep.e.pid}`,section:'quicknet-prepaid',name:rep.e.name,url:PLAN(rep.e.pid),category:g.roaming?'roaming':'data',plan_type:'prepaid',price:g.price,
      promo_price:rep.e.promo_price,promo:rep.e.promo,validity_days:rep.days,data_gb:g.data,benefits:rep.e.rows.map(x=>`${x.label}: ${x.value}`),terms:storeTerms(rep.e.rec)}))}
  return {offers}}

function readQuicknetPostpaid(store,page){
  if(!page)return {offers:[],err:'quicknet-postpaid.html not read'};
  const url=PAGES.qnPost.url;const offers=[];
  const plans=[...store.values()].filter(e=>e.cats.some(c=>/^postpaidData(SIMs|ESIMs|MySIMs)$/.test(c)));
  for(const e of plans){const q=Number(e.rec.quota);const data=q<0?'unl':gb(e.name)??(/unlimited/i.test(e.name)?'unl':undefined);
    offers.push(drop({key:`pid:${e.pid}`,section:'quicknet-postpaid',name:e.name,url:PLAN(e.pid),category:'data',plan_type:'postpaid',price:e.price,promo_price:e.promo_price,promo:e.promo,
      data_gb:data,benefits:[clean(e.rec.headerContent),...e.rows.map(x=>`${x.label}: ${x.value}`)],terms:storeTerms(e.rec)}))}
  const bundles=page.tables.find(t=>hasHead(t,/contract/i)&&hasHead(t,/description/i));
  if(!bundles)return {offers:[],err:'device/router bundle table not found on quicknet-postpaid.html'};
  const ci={price:col(bundles,/price/i),desc:col(bundles,/description/i),con:col(bundles,/contract/i)};
  for(const r of bundles.rows.slice(1)){
    const price=money(r[ci.price]);if(!price)continue;const desc=clean(r[ci.desc]);const months=+(/(\d+)\s*months?/i.exec(r[ci.con])?.[1])||undefined;
    const data=/unlimited/i.test(desc)?'unl':gb(desc);
    // stable id: data + device words (without price, "with", "free", "package", "E-sim24" typos)
    const dev=slug(desc.replace(/q\w*icknet/i,'').replace(/\b\d+\s*gb\b|\bunlimited\b/i,'').replace(/\b(with|free|package|e-?sim\d*)\b|[+&()]/gi,' '));
    offers.push(drop({key:`qn:dev:${data==='unl'?'unl':`${data}gb`}:${dev}:${months||'x'}m`,section:'quicknet-postpaid',name:desc,url,category:'data',plan_type:'postpaid',price,
      data_gb:data,contract_months:months,benefits:[desc,`contract: ${clean(r[ci.con])}`]}))}
  for(const t of page.tables.filter(t=>hasHead(t,/data allowance/i)&&hasHead(t,/activation/i))){
    const ci={data:col(t,/data/i),price:col(t,/price/i),val:col(t,/validity/i),act:col(t,/activation/i)};
    for(const r of t.rows.slice(1)){const price=money(r[ci.price]);const code=codeOf(r[ci.act]);if(!price||!code)continue;const v=validity(r[ci.val]);
      offers.push(drop({key:`qn:${code.split(' ')[0]}`,section:'quicknet-postpaid',name:`quicknet postpaid add-on ${clean(r[ci.data]).replace(/\*+$/,'')} ${clean(r[ci.val])}`,url,category:'data',plan_type:'postpaid',price,
        validity_days:v.days,validity_label:v.label,data_gb:gb(r[ci.data]),code,benefits:r.map(clean).filter(Boolean)}))}
  }
  return {offers}}

function readBaity(content,pages){
  const items=(content?.content||[]).filter(c=>c?.message&&(c.status||'A')==='A').map(c=>({k:clean(c.key||c.message.productId),m:c.message}))
    .filter(x=>!/^LL$/i.test(x.m.productType||'')&&!/landline|phone/i.test(`${x.m.section} ${x.m.name}`));
  const cards=[];for(const [p,pg] of pages)for(const c of pg?.cards||[])if(!/phone/i.test(c.name))cards.push({...c,page:p});
  const offers=[];const used=new Set();
  const bkey=s=>key(String(s).replace(/fiber|\(|\)/gi,''));
  const speed=(txt,re)=>{const m=re.exec(txt);if(!m)return undefined;const v=Number(m[1]);return /g/i.test(m[2])?v*1000:v};
  const DOWN=/d\w*n\w*\s*(?:speed)?[^&\n:]*?[:\s]\s*(?:up to\s*)?([\d.]+)\s*(m|g)bps/i,UP=/upload\s*(?:speed)?[^&\n:]*?[:\s]\s*(?:up to\s*)?([\d.]+)\s*(m|g)bps/i;
  const build=(k,m,card)=>{
    const rows=(m?.table||[]).flatMap(t=>t.rows||[]).map(r=>({label:clean(r.item?.[0]).replace(/:$/,''),value:clean(r.item?.[1])}));
    const all=rows.map(r=>`${r.label}: ${r.value}`).join('\n')+'\n'+(card?.text||'');
    const type=String(m?.productType||'');const name=m?clean(m.name):card.name;
    const prepaid=m?/prepaid/i.test(m.subscriptionType||''):/prepaid/i.test(card.tab||card.name);
    const pr=m?.productPrice||{};const p=money(pr.price),o=money(pr.origPrice);
    let price=o&&p&&o>p?o:p,promo_price=o&&p&&o>p?p:undefined;
    if(card&&!promo_price&&money(card.price))price=money(card.price);
    let down=speed(all,DOWN)??speed(all,/speed limit:\s*([\d.]+)\s*(m|g)bps/i)??speed(all,/speed:\s*([\d.]+)\s*(m|g)bps/i)??speed(all,/([\d.]+)\s*(m|g)bps download/i);
    const up=speed(all,UP);
    const vrow=rows.find(r=>/validity/i.test(r.label));const v=prepaid&&vrow?validity(vrow.value):{};
    const fee=rows.find(r=>/installation fee/i.test(r.label));const setup=fee&&!/free/i.test(fee.value)?money(fee.value):undefined;
    const contract=Number(m?.commitment)||+(/contract period:\s*(\d+)/i.exec(all)?.[1])||undefined;
    const cat=type?(/ftth/i.test(type)?'fiber':'home-internet'):(/fiber/i.test(name)?'fiber':'home-internet');
    return drop({key:k,section:'baity',name,url:card?(card.page==='plus'?PAGES.baityPlus.url:PAGES.baity.url):STORE_BAITY,category:cat,plan_type:prepaid?'prepaid':'postpaid',price,promo_price,
      promo:promo_price?clean(m?.headerContent||pr.priceFooter):undefined,validity_days:v.days,validity_label:v.label||(/day/i.test(pr.currency||'')?'per day':undefined),
      data_gb:/unlimited\s*(data|internet|usage)|data[^:\n]*:\s*unlimited|internet usage:\s*unlimited/i.test(all)?'unl':undefined,down_mbps:down,up_mbps:up,contract_months:prepaid?undefined:contract,setup_fee:setup,
      benefits:[...rows.map(r=>(r.value?`${r.label}: ${r.value}`:r.label).replace(/\n/g,'; ')),...(card?cardLines(card.text).slice(1,-1):[]),...(pr.priceFooter?[clean(pr.priceFooter)]:[])],
      terms:textLines(m?.detail)})};
  for(const c of cards){
    const kn=/keyName=([^&]+)/.exec(c.link||'')?.[1];
    let it=kn&&items.find(x=>x.k===decodeURIComponent(kn));
    if(!it)it=items.find(x=>bkey(x.m.name)===bkey(c.name));
    const k=it?`pid:${it.k}`:kn?`pid:${decodeURIComponent(kn)}`:`baity:${slug(c.name)}`;
    if(used.has(k))continue;used.add(k);offers.push(build(k,it?.m,c));
  }
  for(const it of items){const k=`pid:${it.k}`;if(used.has(k))continue;used.add(k);offers.push(build(k,it.m,null))}
  return offers}

function readRoaming(page){
  if(!page)return {offers:[],err:'roaming-packages.html not read'};
  const offers=[];const url=PAGES.roaming.url;
  for(const t of page.tables){
    const H=header(t).map(h=>h.toLowerCase());
    const fee=H.findIndex(h=>/subscription fees|^price$/.test(h));if(fee<0)continue;
    const tab=t.tab||'roaming';const heading=(/([a-z][a-z ]{2,40}package)\s*(\*[^*]*\*)?\s*$/i.exec(t.before)||[])[1];
    if(H.some(h=>/how to activate/.test(h))){
      // call receiving: one price row, codes in the next cell ("send 4141 to 900", "send u4149 to 900")
      const all=t.rows.slice(1).flat().join('\n');const price=money(t.rows[1]?.[0]);const code=codeOf(/activation[^\n]*/i.exec(all)?.[0]);const stop=codeOf(/cancel[^\n]*/i.exec(all)?.[0]);
      if(!price||!code)continue;const per=/month/i.test(t.rows[1][0])?{days:30,label:'monthly'}:/day/i.test(t.rows[1][0])?{days:1,label:'daily'}:{};
      offers.push(drop({key:`roam:${code.split(' ')[0]}`,section:'roaming',name:`${tab} ${clean(t.rows[1][0])}`,url,category:'roaming',plan_type:'postpaid',price,validity_days:per.days,validity_label:per.label,
        code,stop_code:stop,benefits:[clean(t.before)].filter(Boolean)}));continue}
    const ci={val:H.findIndex(h=>/validity/.test(h)),net:H.findIndex(h=>/internet/.test(h)),calls:H.findIndex(h=>/local and ksa|local calls/.test(h)),ksa:H.findIndex(h=>/calls to ksa/.test(h)),recv:H.findIndex(h=>/receiv/.test(h)),code:H.findIndex(h=>/activation code/.test(h))};
    for(const r of t.rows.slice(1)){
      const price=money(r[fee]);if(!price)continue;const v=validity(r[ci.val]);const c=clean(r[ci.code]).match(/^\d+$/)?.[0];
      const callsTxt=ci.calls>=0?clean(r[ci.calls]):'';const m=/per minute/i.test(callsTxt)?undefined:mins(callsTxt);
      const name=`${heading&&!new RegExp(heading.split(' ')[0],'i').test(tab)?heading:tab} ${v.label||''}`.trim();
      offers.push(drop({key:c?`roam:${c}`:`roam:${slug(tab)}`+(t.rows.length>2?`:${slug(r[ci.val])}`:''),section:'roaming',name,url,category:'roaming',plan_type:'postpaid',price,
        validity_days:v.days,validity_label:v.label,data_gb:ci.net>=0?gb(r[ci.net]):undefined,minutes:m,code:c,
        benefits:H.map((h,i)=>i===fee||!clean(r[i])?null:`${h}: ${clean(r[i])}`).filter(Boolean)}));
    }
  }
  return {offers}}

// ---------------------------------------------------------------- main
export async function read({ctx,log}){
  const t0=Date.now();
  const okStore=j=>j?.page?.sections?.length>0;
  const okBaity=j=>Array.isArray(j?.content)&&j.content.length>0;
  const jobs=[
    ['prepaid',PAGES.prepaid.load,inPageJson('/bin/public/subscriptionoptions?type=new&lang=en',okStore)],
    ['baity',PAGES.baity.load,inPageJson('/bin/public/content?contentName=baityPackages&lang=en',okBaity)],
    ['ziyara',PAGES.ziyara.load],['qnPre',PAGES.qnPre.load],['qnPost',PAGES.qnPost.load],['baityPlus',PAGES.baityPlus.load],['roaming',PAGES.roaming.load]];
  const got={},errors={};
  await pool(jobs,3,async([name,url,after])=>{try{got[name]=await load(ctx,log,url,{after});log('read',name,`${got[name].cards.length} cards, ${got[name].tables.length} tables`)}catch(e){errors[name]=String(e.message||e);log('FAILED',name,errors[name])}});
  let storeJson=got.prepaid?.extra;let baityJson=got.baity?.extra;
  if(!okStore(storeJson)){ // second chance: the store landing page loads the catalogue by itself
    log('store catalogue: retry via prepaid landing page');
    try{const d=await load(ctx,log,`${HOST}/content/stc-public-store/sa/en/public-store-landing-page/prepaid-landing-page.html`,{after:inPageJson('/bin/public/subscriptionoptions?type=new&lang=en',okStore)});storeJson=d.extra}catch(e){}
  }
  if(!okBaity(baityJson)){
    log('baity catalogue: retry via store page');
    try{const d=await load(ctx,log,STORE_BAITY,{after:inPageJson('/bin/public/content?contentName=baityPackages&lang=en',okBaity)});baityJson=d.extra}catch(e){}
  }
  const store=okStore(storeJson)?storeIndex(storeJson):null;
  log('store catalogue',store?`${store.size} products`:'NOT READ','| baity catalogue',okBaity(baityJson)?`${baityJson.content.length} items`:'NOT READ');

  const sections=[];const offers=[];
  const add=(name,list,err)=>{list=list||[];const count=list.length;
    if(!err&&count<MIN[name])err=`only ${count} offers (expected at least ${MIN[name]})`;
    sections.push({name,ok:!err,count,error:err||null});if(!err)offers.push(...list);else log('section',name,'NOT OK:',err)};
  const noStore='store catalogue not read';
  const safe=(fn,...a)=>{try{return fn(...a)}catch(e){return {offers:[],err:'parser error: '+String(e?.stack||e).slice(0,300)}}};

  if(store){
    const s=safe(readSawa,store,got.prepaid);
    if(s.out){add('sawa',s.out.sawa,null);add('sawa-addons',s.out.addons,s.err.addons||(errors.prepaid&&'prepaid.html: '+errors.prepaid))}
    else{add('sawa',[],s.err);add('sawa-addons',[],s.err)}
    const v=safe(readVisitor,store,got.ziyara);add('sawa-visitor',v.offers,v.err||(errors.ziyara&&errors.ziyara));
    const m=safe(()=>({offers:readMofawtar(store)}));add('mofawtar',m.offers,m.err);
    const qp=safe(readQuicknetPrepaid,store,got.qnPre);add('quicknet-prepaid',qp.offers,qp.err);
    const qo=safe(readQuicknetPostpaid,store,got.qnPost);add('quicknet-postpaid',qo.offers,qo.err);
  }else for(const n of ['sawa','sawa-addons','sawa-visitor','mofawtar','quicknet-prepaid','quicknet-postpaid'])add(n,[],noStore);
  {
    const err=!okBaity(baityJson)?'baity store catalogue not read':errors.baity?'baity-bundles.html: '+errors.baity:errors.baityPlus?'baity-bundles-plus.html: '+errors.baityPlus:null;
    const b=err?{offers:[]}:safe(()=>({offers:readBaity(baityJson,[['main',got.baity],['plus',got.baityPlus]])}));
    add('baity',b.offers,err||b.err);
  }
  {const r=safe(readRoaming,got.roaming);add('roaming',r.offers,r.err||(errors.roaming&&errors.roaming));}

  // one offer per key (a product listed in several places is reported once)
  const seen=new Map();const uniq=[];
  for(const o of offers){if(seen.has(o.key)){log('duplicate key dropped',o.key,o.name,'(kept',seen.get(o.key).name+')');continue}seen.set(o.key,o);uniq.push(o)}
  for(const s of sections)if(s.ok)s.count=uniq.filter(o=>o.section===s.name).length;
  log(`done in ${Math.round((Date.now()-t0)/1000)}s: ${uniq.length} offers`);
  return {operator:'stc',country:'sa',read_at:new Date().toISOString(),sections,offers:uniq};
}
