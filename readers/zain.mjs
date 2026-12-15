// Zain Saudi Arabia reader.
//
// Sources (all official):
//  - shop.sa.zain.com: every plan page is server-rendered with its full catalogue data in
//    `window.portal.initialState.showcase|product = {...}`. We read that JSON from the raw
//    document (no scripts run, so trackers are not loaded) instead of scraping the screen text.
//      postpaid voice  /en/mobile-plans/voice/postpaid-voice-plans/postpaid   (showcase)
//      postpaid data   /en/mobile-plans/data/postpaid-data-plans              (showcase)
//      prepaid voice   /en/mobile-plans/voice/prepaid-voice-digital-plans     (showcase of bundle products:
//                        Shabab = presets of /product/prepaid-voice-shabab-digital,
//                        Zain Line (Flex) = packages of /product/zain-line)
//      prepaid data    /en/product/prepaid-data                               (packages)
//      5G+ home        /en/home-plans/5g/postpaid-5g-home-plans               (showcase)
//      fiber           /en/home-plans/fiber/postpaid-ftth, .../prepaid-ftth   (showcases)
//    "Online Exclusive" fiber prices are only priced in the browser (POST /api/qualification/qualify),
//    so those few detail pages are fully rendered to read that response.
//  - sa.zain.com/en/roaming/gcc and /global: package tables in the page HTML (rendered; the site
//    sits behind an F5 firewall that sometimes rejects requests for a while — then the roaming
//    sections are reported ok:false and retried once at the end of the run).
//  - shop sitemap: only used to warn about plan-like product URLs the catalogue walk did not see.
//
// Conventions: price = the price the operator shows incl. 15% VAT (for prepaid packages this is
// the first-purchase price; the lower renewal price excl. VAT is kept in `terms`). promo_price =
// discounted monthly price while an offer runs. data in GB, "unl" = unlimited.
import {pool,num,UA} from '../lib/browser.mjs';

const SHOP='https://shop.sa.zain.com';
const SITE='https://sa.zain.com';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// Minimum number of offers per section; fewer means the read is not trusted (section ok:false).
const MIN={'prepaid-shabab':5,'prepaid-flex':4,'prepaid-data':7,'postpaid-voice':5,'postpaid-data':3,
  '5g-home':3,'fiber-postpaid':4,'fiber-prepaid':1,'roaming-gcc':5,'roaming-global':11};

// ---------------------------------------------------------------- generic helpers
const decode=s=>String(s??'').replace(/&nbsp;/g,' ').replace(/&quot;/g,'"').replace(/&#0?39;|&rsquo;|&lsquo;/g,"'")
  .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#(\d+);/g,(m,d)=>String.fromCharCode(+d)).replace(/&amp;/g,'&');
const clean=s=>decode(s).replace(/\s+/g,' ').trim();
// HTML fragment -> list of text lines (list items, paragraphs, headers)
function htmlLines(h){
  const t=String(h||'').replace(/<style[\s\S]*?<\/style>/gi,'').replace(/<script[\s\S]*?<\/script>/gi,'')
    .replace(/<(li|p|br|div|tr|h\d|zain-accordion-header|zain-accordion-content|ul)\b[^>]*>/gi,'\n')
    .replace(/<\/(li|p|div|tr|h\d|zain-accordion-header|ul)>/gi,'\n').replace(/<[^>]+>/g,' ');
  return decode(t).split('\n').map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
}
const SKIP_LINE=/^(overview|package details|notes?:?|product card( here)?|additional information|terms and conditions)$/i;
const termLines=h=>htmlLines(h).filter(l=>!SKIP_LINE.test(l)&&!/^product card\b/i.test(l)).slice(0,30);

// Read `window.portal.initialState.<key> = {...}` from raw HTML (balanced-brace scan, string aware).
function stateJson(html,key){
  const m=new RegExp('window\\.portal\\.initialState\\.'+key+'\\s*=\\s*').exec(html);if(!m)return null;
  let i=m.index+m[0].length;const st=i;let d=0,s=false,e=false;
  for(;i<html.length;i++){const c=html[i];
    if(s){if(e)e=false;else if(c==='\\')e=true;else if(c==='"')s=false;continue}
    if(c==='"')s=true;else if(c==='{'||c==='[')d++;else if(c==='}'||c===']'){d--;if(d===0){i++;break}}}
  try{return JSON.parse(html.slice(st,i))}catch{return null}
}

// Load only the HTML document of a shop page (sub-resources blocked) and return its state JSON.
async function ssr(ctx,url,key,{tries=3}={}){
  let last='';
  for(let i=1;i<=tries;i++){
    const page=await ctx.newPage();
    try{
      await page.route('**/*',r=>r.request().resourceType()==='document'?r.continue():r.abort());
      const resp=await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});
      const st=resp?.status()??0;const html=resp?await resp.text():'';
      if(st===404||st===410)return {notFound:true,status:st};
      const data=stateJson(html,key);
      if(st&&st<400&&data)return {data,status:st,url:page.url()};
      last=`HTTP ${st}, no ${key} data (${html.length} bytes)`;
    }catch(e){last=String(e.message||e).split('\n')[0]}
    finally{await page.close().catch(()=>{})}
    if(i<tries)await sleep(4000*i);
  }
  throw new Error(`${url}: ${last}`);
}

const gbOf=s=>{s=String(s||'');if(/unlimited|\bUL\b/i.test(s))return 'unl';
  let m=s.match(/([\d.,]+)\s*TB/i);if(m)return num(m[1])*1024;
  m=s.match(/([\d.,]+)\s*GB/i);if(m)return num(m[1]);
  m=s.match(/([\d.,]+)\s*MB/i);if(m)return Math.round(num(m[1])/1024*1000)/1000;return undefined};
const mbpsOf=s=>{s=String(s||'');let m=s.match(/([\d.]+)\s*Gbps/i);if(m)return num(m[1])*1000;m=s.match(/([\d.]+)\s*Mbps/i);return m?num(m[1]):undefined};
const minutesOf=s=>{s=String(s||'');if(/unlimited|\bUL\b/i.test(s))return 'unl';return num(s)};
function validityDays(label){
  const s=String(label||'').trim();let m;
  if(/^daily$/i.test(s))return 1;
  if((m=s.match(/(\d+)\s*hours?/i)))return +m[1]%24===0?+m[1]/24:undefined;
  if((m=s.match(/(\d+)\s*days?/i)))return +m[1];
  if((m=s.match(/(\d+)\s*weeks?/i)))return +m[1]*7;
  if((m=s.match(/(\d+)\s*months?/i)))return {1:30,2:60,3:90,6:180,12:365}[+m[1]]??+m[1]*30;
  if((m=s.match(/(\d+)\s*years?/i)))return +m[1]*365;
  return undefined;
}
const feats=p=>(p.features||[]).map(f=>({name:clean(f.name),desc:clean(f.description)})).filter(f=>f.name||f.desc);
const benefitsOf=fs=>fs.map(f=>f.desc?`${f.name} – ${f.desc}`:f.name);
const featBy=(fs,re)=>fs.find(f=>re.test(f.desc));
// "send SHB49 to 959" / "send the code 105 to 959" -> "SHB49 to 959"
function codeFrom(lines){for(const l of lines){const m=l.match(/\bsend(?:\s+the)?(?:\s+code)?\s+([A-Za-z0-9]{2,12})\s+to\s+(\d{3,6})/i);if(m&&!/^BC$/i.test(m[1]))return `${m[1]} to ${m[2]}`}}
const contractFrom=lines=>{for(const l of lines){const m=l.match(/commitment[^.]*?(\d{1,2})[- ]months?/i)||l.match(/(\d{1,2})[- ]months?\s+commitment/i);if(m)return +m[1]}};
const OFFER_LINE=/(offer|discount)[^.]*\b(valid|available)\b[^.]*\buntil\b|limited[- ]time offer|benefit from the offer for|permanent discount/i;
function promoOf(p,lines,{discount}={}){
  const parts=[];const label=clean(p.promotionLabel?.text);
  if(label)parts.push(label);
  for(const l of lines)if(OFFER_LINE.test(l))parts.push(l);
  if(!parts.length&&!discount)return undefined;
  return [...new Set(parts)].join(' ').trim()||undefined;
}
const priceNum=v=>{const n=num(v);return n!=null&&n>0?Math.round(n*100)/100:undefined};
const prune=o=>{for(const k of Object.keys(o))if(o[k]===undefined||o[k]===null||o[k]===''||(Array.isArray(o[k])&&!o[k].length))delete o[k];return o};

// ---------------------------------------------------------------- shop offers
function planOffer(p,section,{category,plan_type,extraName=''}){
  const fs=feats(p);const lines=termLines(p.additionalInformation||p.fullDescription);
  const price=priceNum(p.price);const disc=priceNum(p.discountedPrice);
  const o={key:`url:/en/product/${p.offerSlug}`,section,name:clean(p.name)+extraName,url:`${SHOP}/en/product/${p.offerSlug}`,category,plan_type,price};
  if(disc&&price&&disc<price)o.promo_price=disc;
  o.promo=promoOf(p,lines,{discount:!!o.promo_price});
  for(const f of fs)if(/^(internet|data quota)$/i.test(f.desc)){const g=gbOf(f.name);if(g!==undefined){o.data_gb=g;break}}
  const soc=featBy(fs,/^social media$/i);if(soc){const g=gbOf(soc.name);if(g!==undefined)o.social_gb=g}
  const min=featBy(fs,/^local calls$/i);if(min){const m=minutesOf(min.name);if(m!==undefined)o.minutes=m}
  const dn=featBy(fs,/download speed/i);if(dn&&!/download & upload/i.test(dn.desc))o.down_mbps=mbpsOf(dn.name);
  const up=featBy(fs,/^upload speed/i);if(up)o.up_mbps=mbpsOf(up.name);
  const setup=fs.find(f=>/set-?up fee/i.test(f.name));if(setup)o.setup_fee=num(setup.desc);
  if(plan_type==='postpaid'){o.validity_label='Monthly';
    // contract only for home plans (mobile plans mention a device-instalment commitment, not a plan contract)
    if(category==='fiber'||category==='home-internet'){const c=(p.commitmentPeriod?.options||[])[0]?.value||contractFrom(lines);if(c)o.contract_months=c}}
  else if(p.validity){o.validity_label=clean(p.validity);o.validity_days=validityDays(p.validity)}
  o.code=codeFrom(lines);
  o.benefits=benefitsOf(fs);o.terms=lines;
  return prune(o);
}

// Zain Line (Flex) packages and prepaid data packages: product.packages.options.entities
function packageOffers(prod,section,{category}){
  const ent=prod.packages?.options?.entities||{};const ids=prod.packages?.options?.ids||Object.keys(ent);
  return ids.map(id=>ent[id]).filter(Boolean).map(e=>{
    const fs=feats(e);const lines=termLines(e.fullDescription);const vl=clean(e.validity);
    const o={key:`url:/en/product/${prod.offerSlug}/${e.offerSlug}`,section,
      name:section==='prepaid-data'?`${clean(e.name)} (${vl})`:clean(e.name),
      url:`${SHOP}/en/product/${prod.offerSlug}/${e.offerSlug}`,category,plan_type:'prepaid',price:priceNum(e.price),
      validity_label:vl,validity_days:validityDays(vl)};
    const data=featBy(fs,/^internet$/i);if(data)o.data_gb=gbOf(data.name);
    const soc=featBy(fs,/^social media$/i);if(soc)o.social_gb=gbOf(soc.name);
    const flex=featBy(fs,/flex minutes/i);if(flex)o.minutes=minutesOf(flex.name);
    o.code=codeFrom(lines);
    const label=clean(e.promotionLabel?.text);
    o.benefits=[...benefitsOf(fs),...(label?[label]:[])];o.terms=lines;
    if(category!=='combo'){const pr=promoOf(e,lines);if(pr)o.promo=pr}
    else{const pr=lines.filter(l=>OFFER_LINE.test(l)).join(' ');if(pr)o.promo=pr}
    return prune(o);
  });
}

// Shabab presets: product.allowances.presets.options (+ allowance values + pricing matrix)
function shababOffers(prod,section){
  const A=prod.allowances||{};const cats=A.categories||{};const al=A.allowances?.entities||{};
  const catIds=cats.ids||Object.keys(cats.entities||{});const catName=id=>clean(cats.entities?.[id]?.name);
  const pm=prod.pricingMatrix||{};const sim=pm[prod.simType?.defaultValue]||pm[Object.keys(pm)[0]];
  const vl=clean(prod.validity)||undefined;
  return (A.presets?.options||[]).filter(x=>!x.custom).map(x=>{
    const val=id=>al[x.values?.[id]];
    let node=sim;for(const c of catIds)node=node?.children?.[x.values?.[c]];
    const mp=node?.children?.['1']?.price;
    const price=priceNum(mp?.priceWithoutDiscountWithTax)??priceNum(x.defaultPrice);
    const disc=priceNum(mp?.priceWithDiscountWithTax);
    const lines=termLines(x.fullDescription);
    const o={key:`url:/en/product/${prod.offerSlug}/${x.slug}`,section,name:clean(x.name),
      url:`${SHOP}/en/product/${prod.offerSlug}/${x.slug}`,category:'combo',plan_type:'prepaid',price,
      validity_label:vl,validity_days:validityDays(vl)};
    if(disc&&price&&price-disc>=0.5)o.promo_price=disc;
    const ben=[];
    for(const c of catIds){const a=val(c);if(!a)continue;const n=catName(c);const v=clean(a.value);
      if(/internet/i.test(n)){o.data_gb=/unlimited/i.test(v)?'unl':num(v)}
      else if(/social/i.test(n)){o.social_gb=/unlimited/i.test(v)?'unl':num(v)}
      else if(/call|minute/i.test(n)){o.minutes=/unlimited/i.test(v)?'unl':num(v)}
      const unit=/unlimited/i.test(v)?'':' '+clean(cats.entities?.[c]?.units);
      ben.push(a.extraBenefitValue?`${n}: ${clean(a.originalOfferValue)} + ${clean(a.extraBenefitValue)} free${unit}`:`${n}: ${v}${unit}`);
    }
    o.code=codeFrom(lines);
    o.promo=lines.filter(l=>OFFER_LINE.test(l)).join(' ')||undefined;
    o.benefits=ben;o.terms=lines;
    return prune(o);
  });
}

// Fully render a product page and read the browser-side price (POST /api/qualification/qualify,
// which the page sends some 5-15 s after loading).
async function onlinePrice(ctx,slug,id,tries=2){
  for(let i=1;i<=tries;i++){
    const page=await ctx.newPage();
    try{
      const wait=page.waitForResponse(r=>/\/api\/qualification\/qualify/.test(r.url())&&r.request().method()==='POST',{timeout:45000});
      await page.goto(`${SHOP}/en/product/${slug}`,{waitUntil:'domcontentloaded',timeout:60000});
      const body=await (await wait).json();
      for(const q of [].concat(body||[]))for(const it of q.items||[]){
        if(id&&it.offering?.id&&String(it.offering.id)!==String(id))continue;
        const rp=(it.prices||[]).find(p=>p.priceType==='RECURRENT_TOTAL');
        if(rp)return {price:priceNum(rp.priceWithTax),discounted:priceNum(rp.priceWithTaxDiscounted)};
      }
    }catch{}finally{await page.close().catch(()=>{})}
    if(i<tries)await sleep(5000);
  }
  return null;
}

// ---------------------------------------------------------------- roaming tables
function tablesOf(html){
  const out=[];const re=/<table[\s\S]*?<\/table>/gi;let m;let prevEnd=0;
  const all=[];while((m=re.exec(html)))all.push({start:m.index,end:m.index+m[0].length,html:m[0]});
  all.forEach((t,ti)=>{
    const grid=[];const span={};// col -> {left, text}
    const trs=t.html.match(/<tr[\s\S]*?<\/tr>/gi)||[];
    trs.forEach((tr,ri)=>{
      const row=[];let col=0;const cells=[...tr.matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t[dh]>/gi)];
      const fill=()=>{while(span[col]&&span[col].left>0){row[col]=span[col].text;span[col].left--;col++}};
      for(const c of cells){fill();const text=clean(c[3].replace(/<br\s*\/?>/gi,' ').replace(/<[^>]+>/g,' '));
        const rs=+(c[2].match(/rowspan\s*=\s*"?(\d+)/i)?.[1]||1),cs=+(c[2].match(/colspan\s*=\s*"?(\d+)/i)?.[1]||1);
        for(let k=0;k<cs;k++){row[col]=text;if(rs>1)span[col]={left:rs-1,text};col++}}
      fill();grid.push(row.map(x=>x??''));
    });
    const before=htmlLines(html.slice(Math.max(prevEnd,t.start-3000),t.start));
    const after=htmlLines(html.slice(t.end,Math.min(all[ti+1]?.start??html.length,t.end+2500)));
    prevEnd=t.end;out.push({rows:grid,before,after});
  });
  return out;
}
const AR={'يوم':'Day','أيام':'Days','ايام':'Days','ساعة':'Hours','ساعات':'Hours','أسبوع':'Week','شهر':'Month'};
const enLabel=s=>clean(String(s).replace(/[\u0600-\u06FF]+/g,w=>AR[w]??w));
function colMap(head){
  const c={};head.forEach((h,i)=>{const s=h.toLowerCase();
    if(/deactivation|رمز الإلغاء/.test(s))c.stop??=i;
    else if(/activation|رمز التفعيل/.test(s))c.act??=i;
    else if(/^subscription$/.test(s))c.act??=i;
    else if(/send to|ترسل/.test(s))c.to??=i;
    else if(/^code$/.test(s))c.codeCol??=i;
    else if(/price|السعر/.test(s))c.price??=i;
    else if(/validity check|balance|التحقق/.test(s))c.check??=i;
    else if(/validity|duration|مدة/.test(s))c.val??=i;
    else if(/voice minutes/.test(s))c.min??=i;
    else if(/data volume/.test(s))c.data??=i;
    else if(/^(offer|bundle)$/.test(s))c.offer??=i;});
  if(c.codeCol!=null&&c.to==null)c.to=c.codeCol;// Sky table: Subscription = code, Code = number to send to
  return c;
}
function roamingOffers(html,page){
  const offers=[];const url=`${SITE}/en/roaming/${page}`;const section=`roaming-${page}`;
  const NOTE=/VAT|fair usage|includes|incoming|available|recharg|appl(y|ies|ied)|valid|speed/i;
  const notesOf=t=>t?t.after.filter(l=>NOTE.test(l)&&(l.length>30||/[.)]$/.test(l))&&!/^with zain/i.test(l)&&l.length<400).slice(0,6):[];
  const tabs=tablesOf(html);
  tabs.forEach((t,ti)=>{
    const [head,...rows]=t.rows;if(!head)return;const c=colMap(head);
    if(c.price==null||c.act==null)return;// not a package table
    const ctxText=t.before.slice(-3).join(' ');
    const plan=/prepaid/i.test(t.before.slice(-1)[0]||'')?'prepaid':/postpaid/i.test(t.before.slice(-1)[0]||'')?'postpaid':/prepaid packages/i.test(ctxText)?'prepaid':/postpaid packages/i.test(ctxText)?'postpaid':null;
    let notes=notesOf(t);if(!notes.length)notes=notesOf(tabs[ti+1]);
    let kind;
    if(page==='gcc')kind=`gcc-${plan||'postpaid'}`;
    else if(c.min!=null&&c.data!=null)kind=`global-dv-${plan||'postpaid'}`;
    else if(c.data!=null)kind='global-data';
    else if(c.min!=null)kind='global-voice';
    else if(/sky/i.test(t.before.join(' ').slice(-300))||rows.some(r=>/^sky$/i.test(r[c.act]||'')))kind='sky';
    else kind='global-other';
    for(const r of rows){
      const act=clean(r[c.act]);const price=priceNum(r[c.price]);if(!act||!price||!/^[A-Za-z0-9]{2,12}$/.test(act))continue;
      const to=c.to!=null?num(r[c.to]):undefined;const stop=c.stop!=null?clean(r[c.stop]):'';
      const vl=c.val!=null?enLabel(r[c.val]):undefined;
      const offerTxt=c.offer!=null?clean(r[c.offer]):'';
      const o={key:`roam:${kind}:${act}`,section,url,category:'roaming',plan_type:plan||'postpaid',price,
        validity_label:vl,validity_days:validityDays(vl)};
      if(c.data!=null)o.data_gb=gbOf(r[c.data]);
      if(c.min!=null)o.minutes=minutesOf(r[c.min]);
      if(offerTxt){
        if(/data/i.test(offerTxt)&&/\b(UL|unlimited)\b/i.test(offerTxt))o.data_gb??='unl';else{const g=gbOf(offerTxt.replace(/minutes?/ig,''));if(g!==undefined&&/GB|MB/i.test(offerTxt))o.data_gb??=g}
        const mm=offerTxt.match(/(\d+)\s*Minutes/i);if(mm)o.minutes??=+mm[1];else if(/\bUL Minutes\b|unlimited voice/i.test(offerTxt))o.minutes??='unl';
        if(/unlimited voice, sms and data/i.test(offerTxt)){o.data_gb??='unl';o.sms='unl'}
      }
      const what=offerTxt||[o.minutes!=null?`${o.minutes==='unl'?'Unlimited':o.minutes} Minutes`:'',o.data_gb!=null?(o.data_gb==='unl'?'Unlimited data':`${clean(r[c.data])}`):''].filter(Boolean).join(' + ');
      const title={'gcc-postpaid':'GCC Unlimited Roaming (Postpaid)','gcc-prepaid':'GCC Roaming (Prepaid)','global-data':'Roaming Data',
        'global-dv-postpaid':'Roaming Data & Voice (Postpaid)','global-dv-prepaid':'Roaming Data & Voice (Prepaid)','global-voice':'Roaming Voice','sky':'Sky Zain In-Flight Bundle'}[kind]||'Roaming bundle';
      o.name=`${title} – ${what}${vl?` – ${vl}`:''}`;
      if(to)o.code=`${act} to ${to}`;if(stop&&to&&/^[A-Za-z0-9]{2,12}$/.test(stop))o.stop_code=`${stop} to ${to}`;
      o.benefits=[what,vl&&`Validity: ${vl}`].filter(Boolean);o.terms=notes;
      offers.push(prune(o));
    }
  });
  return offers;
}
async function readRoaming(ctx,page,log){
  const url=`${SITE}/en/roaming/${page}`;
  const p=await ctx.newPage();
  try{
    const resp=await p.goto(url,{waitUntil:'domcontentloaded',timeout:70000});
    const st=resp?.status()??0;
    await p.waitForSelector('table',{state:'attached',timeout:20000}).catch(()=>{});
    await p.waitForTimeout(1500);
    const html=await p.content();const title=await p.title().catch(()=> '');
    if(/request rejected/i.test(title)||/requested URL was rejected/i.test(html))throw new Error(`${url}: rejected by the site firewall (HTTP ${st})`);
    const offers=roamingOffers(html,page);
    if(!offers.length)throw new Error(`${url}: no package tables found (HTTP ${st}, ${html.length} bytes)`);
    return offers;
  }finally{await p.close().catch(()=>{})}
}

// ---------------------------------------------------------------- main
export async function read({ctx,log:log0=console.log}){
  const T0=Date.now();const log=(...a)=>log0(`+${Math.round((Date.now()-T0)/1000)}s`,...a);
  const sections=[];const offers=[];const warnings=[];
  const sec=(name,list,error=null)=>{const n=list?list.length:0;const min=MIN[name]??1;
    if(!error&&n<min)error=`only ${n} offers (expected at least ${min})`;
    sections.push({name,ok:!error,count:n,error});if(!error)offers.push(...list);else log(`section ${name} failed: ${error}`)};
  const tryRead=async(name,fn)=>{try{return {list:await fn()}}catch(e){return {error:String(e.message||e).slice(0,300)}}};

  // Roaming first (separate site); a firewall rejection is retried once at the end.
  const roam={};
  for(const pg of ['gcc','global']){roam[pg]=await tryRead(pg,()=>readRoaming(ctx,pg,log));if(roam[pg].error)log(roam[pg].error);if(pg==='gcc')await sleep(15000)}
  const roamFailedAt=Date.now();log('roaming pages done');

  // Shop showcases (catalogue listing pages with full product data).
  const S=`${SHOP}/en`;
  const showcases={
    'postpaid-voice':`${S}/mobile-plans/voice/postpaid-voice-plans/postpaid`,
    'postpaid-data':`${S}/mobile-plans/data/postpaid-data-plans`,
    '5g-home':`${S}/home-plans/5g/postpaid-5g-home-plans`,
    'fiber-postpaid':`${S}/home-plans/fiber/postpaid-ftth`,
    'fiber-prepaid':`${S}/home-plans/fiber/prepaid-ftth`,
    'prepaid-voice':`${S}/mobile-plans/voice/prepaid-voice-digital-plans`,
  };
  const names=Object.keys(showcases);
  const sc={};
  await pool(names,3,async n=>{sc[n]=await tryRead(n,async()=>(await ssr(ctx,showcases[n],'showcase')).data)});
  const prods=n=>sc[n]?.list?.products||[];log('showcases read');

  // Discovery: walk the plan trees and warn about showcases this reader does not read.
  const known=new Set(['mobile-plans','mobile-plans/voice','mobile-plans/data','home-plans','home-plans/5g','home-plans/fiber',
    'mobile-plans/voice/postpaid-voice-plans','mobile-plans/data/prepaid-data-plans',...Object.values(showcases).map(u=>u.slice(S.length+1))]);
  for(const root of ['mobile-plans','home-plans']){
    try{const {data}=await ssr(ctx,`${S}/${root}`,'showcase',{tries:2});const kids=new Set();
      (function w(o){if(Array.isArray(o))return o.forEach(w);if(!o||typeof o!=='object')return;if(typeof o.showcasePath==='string')kids.add(o.showcasePath.replace(/^\//,''));for(const k in o)if(o[k]&&typeof o[k]==='object'&&k!=='products')w(o[k])})([data.frames,data.relatedShowcases]);
      for(const k of kids)if(!known.has(k))warnings.push(`New shop showcase not read by the Zain reader: ${S}/${k}`);
    }catch(e){warnings.push(`Discovery of ${root} failed: ${e.message}`)}
  }

  log('discovery done');
  // Simple showcases -> offers
  const simple=[['postpaid-voice','combo','postpaid'],['postpaid-data','data','postpaid'],['5g-home','home-internet','postpaid'],['fiber-postpaid','fiber','postpaid'],['fiber-prepaid','fiber','prepaid']];
  const built={};
  for(const [n,category,plan_type] of simple){
    if(sc[n].error){built[n]={error:sc[n].error};continue}
    built[n]={list:prods(n).map(p=>planOffer(p,n,{category,plan_type,extraName:n==='fiber-prepaid'?` (Prepaid${p.validity?', '+clean(p.validity):''})`:''}))};
  }

  // Fiber "Online Exclusive Offer" prices are calculated in the browser: render those pages.
  if(built['fiber-postpaid'].list){
    const need=prods('fiber-postpaid').filter(p=>p.promotionLabel?.text&&!priceNum(p.discountedPrice));
    const miss=[];
    await pool(need,3,async p=>{
      let q=null;try{q=await onlinePrice(ctx,p.offerSlug,p.id)}catch(e){}
      const o=built['fiber-postpaid'].list.find(x=>x.key===`url:/en/product/${p.offerSlug}`);
      if(!q){miss.push(p.offerSlug);return}
      if(q.discounted&&o.price&&q.discounted<o.price)o.promo_price=q.discounted;
    });
    if(miss.length)built['fiber-postpaid']={error:`online price not readable for ${miss.join(', ')}`};
  }

  log('fiber online prices done');
  // Prepaid voice bundles (Shabab presets, Zain Line Flex packages) and prepaid data packages.
  let bundleSlugs=prods('prepaid-voice').map(p=>p.offerSlug).filter(Boolean);
  if(!bundleSlugs.length)bundleSlugs=['prepaid-voice-shabab-digital','zain-line'];
  const bundles={};
  await pool([...bundleSlugs,'prepaid-data'],3,async slug=>{bundles[slug]=await tryRead(slug,async()=>(await ssr(ctx,`${S}/product/${slug}`,'product')).data)});
  const pv={'prepaid-shabab':{list:[]},'prepaid-flex':{list:[]}};
  if(sc['prepaid-voice'].error)warnings.push(`Prepaid voice showcase not read (${sc['prepaid-voice'].error}); used the known bundle products`);
  for(const slug of bundleSlugs){
    const b=bundles[slug];
    const target=/shabab/i.test(slug)?'prepaid-shabab':slug==='zain-line'||/flex/i.test(slug)?'prepaid-flex':null;
    if(!target){warnings.push(`Unknown prepaid voice product ${S}/product/${slug} (not read)`);continue}
    if(b.error){pv[target]={error:b.error};continue}
    const p=b.list;
    const list=p.allowances?.presets?.options?.length?shababOffers(p,target):p.packages?.options?packageOffers(p,target,{category:'combo'}):[];
    if(!pv[target].error)pv[target].list.push(...list);
  }
  for(const t of ['prepaid-shabab','prepaid-flex'])if(!bundleSlugs.some(s=>(t==='prepaid-shabab'?/shabab/i:/zain-line|flex/i).test(s)))pv[t]={error:'product not listed in the prepaid voice showcase'};
  const pd=bundles['prepaid-data'].error?{error:bundles['prepaid-data'].error}:{list:packageOffers(bundles['prepaid-data'].list,'prepaid-data',{category:'data'})};

  log('bundles read');
  // Sitemap check: plan-like product URLs that the catalogue walk did not produce.
  try{
    const page=await ctx.newPage();let xml='';
    try{await page.route('**/*',r=>r.request().resourceType()==='document'?r.continue():r.abort());const r=await page.goto(`${SHOP}/sitemap.xml`,{timeout:45000});xml=r?await r.text():''}finally{await page.close().catch(()=>{})}
    const urls=[...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m=>m[1]).filter(u=>/\/en\/product\//.test(u));
    const seen=new Set([...Object.values(built),pv['prepaid-shabab'],pv['prepaid-flex'],pd].flatMap(x=>x.list||[]).map(o=>o.url));
    const parents=new Set([...bundleSlugs,'prepaid-data'].map(s=>`${S}/product/${s}`));
    const planLike=/\/product\/(postpaid|prepaid|shabab|flex|zain-line|fiber|5g|black$|unlimited-data|\d+gb)/i;
    if(urls.length)for(const u of urls){const v=u.replace(/\/$/,'');if(planLike.test(v)&&!seen.has(v)&&!parents.has(v)&&!/build-your-own/.test(v))warnings.push(`Sitemap lists ${v} but it is not in the current catalogue`)}
    else warnings.push('Shop sitemap not readable');
  }catch(e){warnings.push(`Shop sitemap check failed: ${e.message}`)}

  log('sitemap checked');
  // Retry rejected roaming pages once, at least 60 s after the first attempt.
  // The retry uses a new browser session (the firewall sometimes rejects a session after its first page).
  if(roam.gcc.error||roam.global.error){
    const wait=120000-(Date.now()-roamFailedAt);if(wait>0){log(`waiting ${Math.round(wait/1000)} s before retrying roaming`);await sleep(wait)}
    const browser=ctx.browser?.();
    for(const pg of ['gcc','global'])if(roam[pg].error){
      let c2=null;try{c2=browser?await browser.newContext({locale:'en-US',userAgent:UA,viewport:{width:1400,height:2200}}):null}catch{}
      try{roam[pg]=await tryRead(pg,()=>readRoaming(c2||ctx,pg,log))}finally{if(c2)await c2.close().catch(()=>{})}
      if(roam[pg].error)log('retry: '+roam[pg].error);else log(`retry of roaming ${pg} succeeded`);
      await sleep(15000);
    }
  }

  for(const n of ['prepaid-shabab','prepaid-flex'])sec(n,pv[n].list,pv[n].error);
  sec('prepaid-data',pd.list,pd.error);
  for(const [n] of simple)sec(n,built[n].list,built[n].error);
  sec('roaming-gcc',roam.gcc.list,roam.gcc.error);
  sec('roaming-global',roam.global.list,roam.global.error);

  // Keys must be unique.
  const dup=offers.map(o=>o.key).filter((k,i,a)=>a.indexOf(k)!==i);
  if(dup.length)warnings.push('Duplicate keys: '+[...new Set(dup)].join(', '));
  for(const w of warnings)log('warning: '+w);
  return {operator:'zain',country:'sa',read_at:new Date().toISOString(),sections,offers,warnings};
}
export const _internals={roamingOffers,tablesOf,stateJson,shababOffers,packageOffers,planOffer};
