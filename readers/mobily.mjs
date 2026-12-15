// Mobily (Saudi Arabia) reader. Output format: see SCHEMA.md.
//
// Sources (all official mobily.com.sa):
//  - 7 catalogue listing pages (prepaid voice, Flex Plus, visitors, prepaid data, postpaid data, fiber postpaid, fiber prepaid).
//    The listing gives the offer set, price, validity and headline allowances; each card's detail URL is in the page's
//    own click handler (item_name ... location.href), with the site navigation menu as fallback.
//  - every detail page (codes, terms, offer text, social apps, fiber/Home 5G specifics). Terms live in hidden modals,
//    so they are read from the HTML, not from innerText.
//  - postpaid voice plans (udxp) and Home 5G: the set comes from the navigation menu embedded in the mobile listing pages;
//    udxp plans are read from their JSON API, Home 5G from the detail pages.
//  - roaming: the Algolia catalogue response loaded by /wps/portal/web/personal/roaming-bundle.
//
// Listing URLs need the trailing slash (without it Mobily redirects to port 8080 and fails).
import {render,pool,num,lines} from '../lib/browser.mjs';

const B='https://www.mobily.com.sa';
const UDXP_API=id=>`https://mobily.com.sa/consumer/udxp/api/v1/web_app/all/${encodeURIComponent(id)}/light?_format=json`;
const UDXP_PAGE=id=>`${B}/consumer/udxp/plans/details?planId=${id}&lang=en`;
const ROAMING=`${B}/wps/portal/web/personal/roaming-bundle`;

// base = number of offers seen on 14 Dec 2026; a section returning fewer than half of that is treated as unreadable.
const LISTINGS=[
  {section:'prepaid-voice',path:'/web/en/personal/mobile/prepaid/voice-prepaid-plans/',kind:'mobile',category:'combo',plan_type:'prepaid',base:13},
  {section:'flex-plus',path:'/web/en/personal/mobile/flexplus/flex-plus-plans/',kind:'mobile',category:'combo',plan_type:'prepaid',base:7},
  {section:'visitor',path:'/web/en/personal/mobile/visitor/vistor-plans/',kind:'mobile',category:'combo',plan_type:'prepaid',base:6},
  {section:'prepaid-data',path:'/web/en/personal/mobile/prepaid/data-prepaid-plans/',kind:'mobile',category:'data',plan_type:'prepaid',base:11},
  {section:'postpaid-data',path:'/web/en/personal/mobile/postpaid/data-postpaid-plans/',kind:'mobile',category:'data',plan_type:'postpaid',base:2},
  {section:'fiber-postpaid',path:'/web/en/personal/home/fiber-postpaid/',kind:'fiber',category:'fiber',plan_type:'postpaid',base:9},
  {section:'fiber-prepaid',path:'/web/en/personal/home/fiber-prepaid/',kind:'fiber',category:'fiber',plan_type:'prepaid',base:4},
];
const BASE={'postpaid-voice':10,'home-5g':4,'roaming':19};

// ---------- small helpers ----------
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const lc=s=>String(s||'').replace(/\s+/g,' ').trim().toLowerCase();
const ENT={nbsp:' ',amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',rsquo:'’',lsquo:'‘',ldquo:'“',rdquo:'”',ndash:'–',mdash:'—',bull:'•'};
const decode=s=>s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi,(m,e)=>e[0]==='#'?String.fromCodePoint(e[1].toLowerCase()==='x'?parseInt(e.slice(2),16):+e.slice(1)):(ENT[e.toLowerCase()]??m));
// HTML -> text lines, hidden elements (modals) included.
function htmlLines(html){
  const h=String(html||'').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/<style[\s\S]*?<\/style>/gi,'').replace(/<!--[\s\S]*?-->/g,'')
    .replace(/<(br|\/p|\/li|\/div|\/h\d|li|tr|\/td|\/th|\/ul|\/ol)\b[^>]*>/gi,'\n').replace(/<[^>]+>/g,' ');
  return lines(decode(h));
}
// lines after every line matching `from` up to the next line matching `to`
function allBetween(L,from,to){const out=[];for(let i=0;i<L.length;i++)if(from.test(L[i]))for(i++;i<L.length&&!to.test(L[i])&&!from.test(L[i]);i++)out.push(L[i]);return out}
// lines after the first line matching `from` (exact line) up to the next line matching `to`
function between(L,from,to,start=0){
  const a=L.findIndex((l,i)=>i>=start&&from.test(l));if(a<0)return [];
  const out=[];for(let i=a+1;i<L.length&&!to.test(L[i]);i++)out.push(L[i]);return out;
}
const SAR=s=>String(s).replace(/\{currency\}\s*/g,'SAR ').replace(/Φ\s*/g,'SAR ').replace(/\s+/g,' ').trim();
const uniq=a=>[...new Set(a.filter(Boolean))];
// "25+15GB" -> {gb:25,bonus:15}; "Unlimited" -> {gb:'unl'}; "500 MB" -> {gb:0.49}
function gb(v){
  const s=String(v||'').replace(/,/g,'');
  if(/unlimited/i.test(s))return {gb:'unl'};
  const r=x=>Math.round(x*1000)/1000;
  let m=s.match(/([\d.]+)\s*(GB|MB)?\s*\+\s*([\d.]+)\s*(GB|MB)/i);
  if(m){const u1=(m[2]||m[4]).toUpperCase(),f=u=>u==='MB'?1/1024:1;return {gb:r(+m[1]*f(u1)),bonus:r(+m[3]*f(m[4].toUpperCase()))}}
  m=s.match(/([\d.]+)\s*(GB|MB)/i);if(m)return {gb:r(+m[1]*(m[2].toUpperCase()==='MB'?1/1024:1))};
  return {};
}
function count(v){const s=String(v||'');if(/unlimited/i.test(s))return 'unl';if(/SAR|Φ|\d\.\d/.test(s))return undefined;return num(s)}
// "4 weeks" -> {days:28,label:'4 weeks'}; "month" -> {label:'Monthly'}; "12 HOURS" -> {label:'12 hours'}
function validity(s){
  const t=lc(s);if(!t||t==='0')return {};
  if(/^(\/\s*)?(month|monthly|mo\.?)$/.test(t))return {label:'Monthly'};
  const m=t.match(/^(\d+)\s*(hour|day|week|month)s?$/);if(!m)return {label:t};
  const n=+m[1],u=m[2],label=`${n} ${u}${n>1?'s':''}`;
  return {label,days:u==='day'?n:u==='week'?n*7:undefined};
}
const speed=s=>{const m=String(s||'').match(/([\d.]+)\s*(G|M)/i);return m?(m[2].toUpperCase()==='G'?+m[1]*1000:+m[1]):undefined};
function clean(o){for(const k of Object.keys(o)){const v=o[k];if(v===undefined||v===null||v===''||(Array.isArray(v)&&!v.length)||(typeof v==='number'&&Number.isNaN(v)))delete o[k]}return o}
const keyOf=url=>{const u=new URL(url,B);return 'url:'+u.pathname+(u.searchParams.get('planId')?`?planId=${u.searchParams.get('planId')}`:'')};

// ---------- listing pages ----------
// card name -> detail URL, from the card click handlers (preferring URLs under the section path), then from the nav menu
function cardLinks(html,path){
  const map={},re=/["']item_name["']\s*:\s*["']([^"']+)["'][\s\S]{0,3000}?location\.href\s*=\s*["']([^"']+)["']/g;let m;
  while((m=re.exec(html))){const k=norm(m[1]),u=m[2];if(!u.startsWith('/'))continue;if(!map[k]||(!map[k].startsWith(path.replace(/\/$/,''))&&u.startsWith(path.replace(/\/$/,''))))map[k]=u}
  return map;
}
function navMenu(html){const out=[],re=/\{\s*label:\s*'([^']+)',\s*url:\s*'([^']+)'\s*\}/g;let m;while((m=re.exec(html)))if(m[2].startsWith('/'))out.push({label:decode(m[1]),url:m[2]});return out}

// Mobile cards: Name | Φ 126.5 / 4 weeks VAT Incl. | value | label | ... | Plan Details
function mobileCards(text){
  const L=lines(text),cards=[];
  for(let i=0;i<L.length;i++){
    const pm=L[i].match(/^Φ\s*([\d,.]+)\s*\/\s*(.*?)\s*VAT Incl\.?$/i);if(!pm)continue;
    let j=i-1;while(j>=0&&/^(special offer|new|best seller|promo)$/i.test(L[j]))j--;
    const name=L[j],body=[];for(let k=i+1;k<L.length&&!/^plan details$/i.test(L[k])&&!/^Φ/.test(L[k]);k++)body.push(L[k]);
    const pairs=[];for(let k=0;k+1<body.length;k+=2)pairs.push([body[k+1],body[k]]); // [label,value]
    cards.push({name,price:num(pm[1]),per:pm[2],pairs,badge:/^special offer$/i.test(L[i-2]||'')||/^special offer$/i.test(L[j-1]||'')});
  }
  return cards;
}
// Fiber cards: Name | Download speed | Up to 300 Mbps | Upload speed | Up to 100 Mbps | ... | Starting from | Φ287.5 | /month
function fiberCards(text){
  const L=lines(text),cards=[];
  for(let i=1;i<L.length;i++){
    if(!/^download speed$/i.test(L[i]))continue;
    const c={name:L[i-1],down:speed(L[i+1])};
    for(let k=i+2;k<Math.min(L.length,i+14);k++){
      if(/^upload speed$/i.test(L[k]))c.up=speed(L[k+1]);
      if(/^starting from$/i.test(L[k])){c.price=num(L[k+1]);break}
    }
    cards.push(c);
  }
  return cards;
}

// ---------- detail pages ----------
function headerOf(text,priced){
  const L=lines(text);
  if(priced){const p=L.findIndex(l=>/^Φ\s*[\d,.]+\s*\//.test(l));if(p>0)return [L[p-1],L[p]]}
  const i=L.findIndex(l=>/^back$/i.test(l));return i>=0?L.slice(i+1,i+4):[];
}
function codes(textLines){
  const t=textLines.join('\n'),o={};
  let m=t.match(/subscribe[^\n.]*?send\s+([A-Za-z0-9]+)\s+(?:by SMS\s+)?to\s+(\d{3,5})/i);if(m)o.code=`${m[1]} to ${m[2]}`;
  m=t.match(/stop auto-?renewal[^\n.]*?send\s+([A-Za-z0-9]+)\s+(?:by SMS\s+)?to\s+(\d{3,5})/i)||t.match(/unsubscribe[^\n]*?send\s+([A-Za-z0-9]+)\s+by SMS\s+to\s+(\d{3,5})/i);if(m)o.stop_code=`${m[1]} to ${m[2]}`;
  return o;
}
function socialApps(html){
  const i=html.indexOf('id="social-media-data"');if(i<0)return [];
  const e=html.indexOf('modal-overlay',i+30),seg=html.slice(i,e>0?e:i+20000);
  return uniq([...seg.matchAll(/class="app-item"[^>]*>(?:(?!class="app-item")[\s\S]){0,800}?class="title">\s*([^<]+?)\s*</g)].map(m=>decode(m[1]).trim()));
}
function mobileDetail(r){
  const H=htmlLines(r.html),END=/^(Plan Card|Included Countries( List)?|All prices are VAT inclusive|Services)$/i;
  // the detailed terms are in the hidden "Terms and Condition" modal; the visible accordion is a generic fallback
  let tnc=allBetween(H,/^Terms and Condition$/i,END);
  if(!tnc.length)tnc=between(H,/^Terms and Conditions$/i,END);
  const split=uniq(tnc.flatMap(l=>l.split(/\s*(?=•)|\s*(?=To (?:subscribe|stop auto-renewal) send)/)).map(s=>s.replace(/^[•\-–]\s*/,'').trim()));
  const promo=split.filter(l=>/^Offer\b|offer (launch|expiry|start|end) date|^Extra resources expire/i.test(l));
  const hdr=headerOf(r.text,true),pm=(hdr[1]||'').match(/^Φ\s*([\d,.]+)/);
  return {name:hdr[0],price:pm?num(pm[1]):undefined,terms:split,promo,apps:socialApps(r.html),...codes(split)};
}
function fiberDetail(r){
  const T=lines(r.text),H=htmlLines(r.html),d={warn:[]};
  d.name=headerOf(r.text)[0];
  const i=T.findIndex(l=>/^download speed$/i.test(l));if(i>=0){d.down=speed(T[i+1]);const u=T.findIndex((l,k)=>k>i&&/^upload speed$/i.test(l));if(u>0)d.up=speed(T[u+1])}
  const s=T.findIndex(l=>/^starting from$/i.test(l));if(s>=0)d.shown=num(T[s+1]);
  d.includes=between(T,/^Includes:?$/i,/^(More to know|Frequently asked|Learn More|What does it include|Terms and Conditions|How to|Renewal Price)$/i).map(l=>l.replace(/^•\s*/,''));
  d.terms=between(T,/^Terms and conditions$/i,/^(How to|Frequently asked|Book for Installation|Learn More|More to know|Introduction:|Renewal Price)$/i).slice(0,25);
  const faq=T.findIndex(l=>/^What is the service commitment\?$/i.test(l));if(faq>=0)d.terms.push(...T.slice(faq+1,faq+3));
  const all=T.join('\n');
  let m=all.match(/Contract duration is (\d+)[ -]billing cycles?/i)||all.match(/A (\d+)-billing cycle/i);if(m)d.contract=+m[1];
  // promo: "Limited-Time Offer ... discounted price of Φ 172.5 ... instead of Φ 287.5 ... valid until ..."
  const promo=between(T,/Limited[- ]Time Offer/i,/^(Includes:|National benefits|More to know)$/i);
  const hasOffer=/SPECIAL OFFER|Limited[- ]Time Offer/i.test(all);
  if(hasOffer&&promo.length){
    const p=promo.join(' ');d.promo=SAR(promo.join(' '));
    const reg=p.match(/instead of\s*Φ\s*([\d,.]+)/i)||p.match(/standard monthly price of\s*Φ\s*([\d,.]+)/i)||p.match(/price will be\s*Φ\s*([\d,.]+)/i);
    const pro=p.match(/price of\s*Φ\s*([\d,.]+)/i);
    if(reg){d.price=num(reg[1]);d.promo_price=pro?num(pro[1]):d.shown;if(d.promo_price===d.price)delete d.promo_price}
    else d.warn.push('offer shown but regular price not found');
  }else d.price=d.shown;
  // prepaid fiber price table
  for(const [head,label] of [[/^Renewal Price$/i,'Renewal'],[/^New Activation Prices$/i,'New activation']]){
    const seg=between(T,head,/^(New Activation Prices|How to|Book for Installation)$/i);
    const heads=seg.filter(l=>/^price/i.test(l)).flatMap(l=>l.split(/\s*(?=price)/i)).filter(Boolean),vals=seg.filter(l=>/^Φ\s*[\d,.]+/.test(l)).flatMap(l=>l.split(/\s*(?=Φ)/)).filter(Boolean).map(num);
    if(heads.length&&heads.length===vals.length)d.includes.push(`${label}: `+heads.map((h,k)=>`${h.replace(/^price\s*\/?\s*/i,'').toLowerCase()} SAR ${vals[k]}`).join('; '));
  }
  return d;
}
function home5gDetail(r){
  const T=lines(r.text),all=T.join('\n'),d={warn:[]};
  d.name=headerOf(r.text)[0];
  const at=re=>{const k=T.findIndex(l=>re.test(l));return k>=0?T[k+1]:undefined};
  d.shown=num(at(/^Subscription$/i));d.setup=num(at(/^Setup Fee$/i));
  const vol=at(/^Data Volume$/i);if(vol)d.data=gb(vol).gb;
  const cp=at(/^Commitment Period$/i);if(cp&&/(\d+)\s*bill/i.test(cp))d.contract=+cp.match(/(\d+)/)[1];
  const m=d.name&&d.name.match(/(\d+)\s*Mb/i);if(m)d.down=+m[1];
  const promo=between(T,/^Limited Time Offer:?$/i,/^(Features:|More to know|Package details)$/i);
  if(promo.length){d.promo=SAR(promo.join(' '));const reg=promo.join(' ').match(/price will be\s*Φ\s*([\d,.]+)/i);
    if(reg){d.price=num(reg[1]);if(d.shown!==d.price)d.promo_price=d.shown}else d.warn.push('offer shown but regular price not found')}
  else d.price=d.shown;
  const STOP=/^(More to know|Package details|Terms & Conditions|Package Card|This website uses cookies|Get Mobily App|Services)\b/i;
  d.includes=[...between(T,/^Features:$/i,STOP),...between(T,/^Package details$/i,STOP)];
  if(!d.includes.length)d.includes=between(T,/^Router details$/i,/^What is 5G\?$/i);
  d.terms=between(T,/^Terms & Conditions$/i,/^(Package Card|More Info|This website uses cookies)\b/i).slice(0,20);
  return d;
}

// ---------- udxp postpaid plans ----------
async function udxpPlan(ctx,id){
  let body=null;
  try{const res=await ctx.request.get(UDXP_API(id),{timeout:45000});if(res.ok())body=await res.json();else if(res.status()===404)return {notFound:true}}catch{}
  if(!body){ // fallback: let the plan page load it
    const r=await render(ctx,UDXP_PAGE(id),{wait:10000,captureJson:true,minText:100,tries:2});
    body=r.json.find(j=>j.url.includes(`/web_app/all/${id}/light`))?.body;if(!body&&r.notFound)return {notFound:true};
  }
  return body&&body.slug===id?{body}:{};
}
function udxpOffer(id,b){
  const o={key:keyOf(UDXP_PAGE(id)),section:'postpaid-voice',name:b.name?.en,url:UDXP_PAGE(id),category:'combo',plan_type:'postpaid',
    price:b.price?.amount,validity_label:'Monthly',setup_fee:b.price?.setupFee?.amount,benefits:[],terms:[]};
  for(const be of b.benefits||[]){
    const cat=SAR(be.card?.category?.en||''),title=SAR(be.card?.title?.en||''),sub=be.card?.subtitle?.en;
    const [k,v]=cat.length>60?[title,cat]:[cat,title]; // e.g. Device Installments: <eligibility sentence>
    o.benefits.push(`${k}: ${v}${sub?` (${sub})`:''}`);
    if(be.id==='local-data'){const g=gb(title);if(g.gb!==undefined){o.data_gb=g.gb;if(g.bonus)o.data_bonus_gb=g.bonus}}
    // "Favorite Apps Data" (7 apps of the customer's choice) stays a benefit line; only "Social Media" counts as social data
    else if(be.id==='social-media-data'&&/social/i.test(cat)){const g=gb(title);if(g.gb!==undefined)o.social_gb=g.gb}
    else if(be.id==='local-calls-sms'||be.id==='local-minutes')o.minutes=count(title);
    else if(be.id==='local-sms')o.sms=count(title);
  }
  for(const mi of b.moreInfo||[])if(mi.id==='terms')for(const bl of mi.detail?.blocks||[])for(const it of bl.items||[])
    o.terms.push(SAR([it.heading_en,it.text?.en].filter(Boolean).join(' ')));
  return clean(o);
}

// ---------- roaming ----------
function roamingOffers(r){
  const hits=new Map();
  for(const j of r.json)for(const res of j.body?.results||[])for(const h of res.hits||[])
    if(h?.objectID&&h.category?.type?.code==='Roaming')hits.set(h.objectID,h);
  const T=lines(r.text),terms=between(T,/^Roaming bundle terms$/i,/^Ways to subscribe$/i);
  const smsTo=/SMS to 1100|activation code to 1100/i.test(r.text);
  const out=[];
  for(const h of hits.values()){
    const sc=Object.fromEntries((h.specCharacteristics||[]).map(s=>[s.code,s.valueEn]));
    const price=(h.oneTimePrice||h.recurringPrice||[])[0]?.price,v=validity(sc.activePeriodLength);
    const o={key:`roam:${h.objectID}`,section:'roaming',name:h.name?.valueEn,url:ROAMING,category:'roaming',plan_type:'prepaid',price,
      validity_days:v.days,validity_label:v.label,benefits:[],terms};
    if(h.category?.subType?.valueEn)o.benefits.push(`Type: ${h.category.subType.valueEn}`);
    for(const b of h.addonBenefits||[]){
      o.benefits.push(b.valueEn?`${b.benefitNameEn}: ${b.valueEn}`:b.benefitNameEn);
      if(/data/i.test(b.benefitNameEn)){const g=gb(b.valueEn);if(g.gb!==undefined)o.data_gb=g.gb}
      else if(/outgoing minutes/i.test(b.benefitNameEn))o.minutes=count(b.valueEn);
    }
    if(h.supportedCountryOperator?.length)o.benefits.push(`Coverage: ${h.supportedCountryOperator.length} countries`);
    if(sc.subscriptionCommand_BM&&smsTo)o.code=`${sc.subscriptionCommand_BM} to 1100`;
    out.push(clean(o));
  }
  return out;
}

// ---------- main ----------
export async function read({ctx,log=()=>{}}){
  const sections=[],offers=[];
  const sec=(name,ok,cnt,error,warnings)=>sections.push({...clean({name,ok,count:cnt,warnings}),error:error||null});
  const enough=(name,n)=>n>=Math.ceil((BASE[name]??LISTINGS.find(l=>l.section===name).base)/2);

  // Phase 1: listing pages + roaming catalogue (3 at a time)
  const jobs=[...LISTINGS.map(l=>({l,url:B+l.path})),{roaming:true,url:ROAMING}];
  const got=await pool(jobs,3,async j=>{const r=await render(ctx,j.url,j.roaming?{wait:9000,captureJson:true}:{wait:7000});log(`${r.ok?'ok ':'ERR'} ${j.url} ${r.text.length}`);return r});
  let nav=[];for(const r of got)if(r.ok){const n=navMenu(r.html);if(n.length>nav.length)nav=n}
  const navMap=Object.fromEntries(nav.map(n=>[norm(n.label),n.url]));

  // build listing offers; collect detail pages to read
  const plan=[]; // {sec, offer, url, kind}
  const secState={};
  for(const [i,l] of LISTINGS.entries()){
    const r=got[i],st=secState[l.section]={offers:[],errors:[],warn:[]};
    if(!r.ok){st.errors.push(`listing failed: ${r.error||r.status}`);continue}
    const links=cardLinks(r.html,l.path);
    const cards=l.kind==='fiber'?fiberCards(r.text):mobileCards(r.text).filter(c=>!(c.price===0&&!c.pairs.length));
    for(const c of cards){
      const path=links[norm(c.name)]||navMap[norm(c.name)];
      if(!path){st.errors.push(`no detail URL for card "${c.name}"`);continue}
      const url=B+path,o={key:keyOf(url),section:l.section,name:c.name,url,category:l.category,plan_type:l.plan_type,price:c.price,benefits:[]};
      if(l.kind==='mobile'){
        const v=validity(c.per);o.validity_days=v.days;o.validity_label=v.label;
        for(const [label,val] of c.pairs){
          o.benefits.push(`${label}: ${val}`);const L=lc(label);
          if(L==='data'){const g=gb(val);o.data_gb=g.gb;if(g.bonus)o.data_bonus_gb=g.bonus}
          else if(L.startsWith('social media')){const g=gb(val);o.social_gb=g.gb;if(g.bonus)o.social_bonus_gb=g.bonus}
          else if(/minutes$/.test(L))o.minutes=count(val);
          else if(L==='sms')o.sms=count(val);
          else st.warn.push(`${c.name}: unknown benefit label "${label}"`);
        }
      }else{o.down_mbps=c.down;o.up_mbps=c.up}
      st.offers.push(o);plan.push({st,o,url,kind:l.kind});
    }
  }
  // Home 5G and postpaid voice sets come from the navigation menu
  const h5=nav.filter(n=>n.url.includes('/mobily-air-fiber/details/'));
  const h5st=secState['home-5g']={offers:[],errors:nav.length?[]:['navigation menu not found'],warn:[]};
  for(const n of h5){const url=B+n.url,o={key:keyOf(url),section:'home-5g',name:n.label,url,category:'home-internet',plan_type:'postpaid',validity_label:'Monthly'};h5st.offers.push(o);plan.push({st:h5st,o,url,kind:'home5g'})}
  const ud=uniq(nav.filter(n=>n.url.includes('/consumer/udxp/plans/details')).map(n=>new URL(n.url,B).searchParams.get('planId')));

  // Phase 2: detail pages (3 at a time)
  const t2=Date.now();
  await pool(plan,3,async p=>{
    const r=await render(ctx,p.url,{wait:p.kind==='mobile'?4500:6000,minText:300});
    const {st,o}=p;
    if(!r.ok){st.errors.push(`detail failed: ${p.url} (${r.notFound?'404':r.error||r.status})`);return}
    if(p.kind==='mobile'){
      const d=mobileDetail(r);
      if(d.price!==undefined&&d.price!==o.price)st.warn.push(`${o.name}: listing price ${o.price} vs detail ${d.price}`);
      if(d.name&&norm(d.name)!==norm(o.name))st.warn.push(`${o.name}: detail page title "${d.name}"`);
      Object.assign(o,clean({code:d.code,stop_code:d.stop_code,promo:d.promo.join(' '),terms:d.terms.map(SAR)}));
      if(d.apps.length)o.benefits.push(`Social media apps: ${d.apps.join(', ')}`);
      if(o.plan_type==='postpaid'){const m=d.terms.join(' ').match(/setup fees? for new postpaid packages? is\s*(?:SAR|SR|Φ)\s*([\d.]+)/i);if(m)o.setup_fee=+m[1]}
    }else if(p.kind==='fiber'){
      const d=fiberDetail(r);
      if(d.price===undefined){st.errors.push(`${o.name}: price not readable on detail page`);return}
      if(o.price!==undefined&&d.shown!==o.price)st.warn.push(`${o.name}: listing price ${o.price} vs detail ${d.shown}`);
      st.warn.push(...d.warn.map(w=>`${o.name}: ${w}`));if(d.warn.length)st.errors.push(`${o.name}: ${d.warn[0]}`);
      Object.assign(o,clean({price:d.price,promo_price:d.promo_price,promo:d.promo,down_mbps:d.down??o.down_mbps,up_mbps:d.up??o.up_mbps,
        contract_months:d.contract,validity_label:o.plan_type==='postpaid'?'Monthly':'1 month',benefits:d.includes,terms:d.terms.map(SAR)}));
    }else{
      const d=home5gDetail(r);
      if(d.price===undefined){st.errors.push(`${o.name}: price not readable on detail page`);return}
      if(d.warn.length)st.errors.push(`${o.name}: ${d.warn[0]}`);
      if(d.name)o.name=d.name;
      Object.assign(o,clean({price:d.price,promo_price:d.promo_price,promo:d.promo,data_gb:d.data,down_mbps:d.down,contract_months:d.contract,setup_fee:d.setup,benefits:d.includes,terms:d.terms.map(SAR)}));
    }
  });
  log(`detail pages: ${plan.length} in ${Math.round((Date.now()-t2)/1000)}s`);

  // udxp postpaid voice plans (JSON API, 3 at a time)
  const udst=secState['postpaid-voice']={offers:[],errors:nav.length?[]:['navigation menu not found'],warn:[]};
  await pool(ud,3,async id=>{
    const x=await udxpPlan(ctx,id);
    if(x.notFound){udst.errors.push(`plan ${id} is in the menu but its data returns 404`);return}
    if(!x.body){udst.errors.push(`plan ${id} could not be read`);return}
    if(x.body.status&&x.body.status!=='active'){udst.warn.push(`plan ${id} status ${x.body.status}; skipped`);return}
    const o=udxpOffer(id,x.body);if(typeof o.price!=='number'){udst.errors.push(`plan ${id}: no price`);return}
    udst.offers.push(o);
  });
  log(`udxp plans: ${udst.offers.length}/${ud.length}`);

  // roaming
  const rr=got[LISTINGS.length],rst=secState['roaming']={offers:[],errors:[],warn:[]};
  if(!rr.ok)rst.errors.push(`page failed: ${rr.error||rr.status}`);
  else{rst.offers=roamingOffers(rr);
    for(const j of rr.json)for(const res of j.body?.results||[])if(res.nbHits>(res.hits||[]).length)rst.errors.push(`catalogue paged: ${res.hits.length} of ${res.nbHits}`);}

  // finish sections
  for(const name of [...LISTINGS.map(l=>l.section),'postpaid-voice','home-5g','roaming']){
    const st=secState[name],seen=new Set(),list=[];
    for(const o of st.offers){if(typeof o.price!=='number'){st.errors.push(`${o.name}: no price`);continue}if(seen.has(o.key)){st.errors.push(`duplicate key ${o.key}`);continue}seen.add(o.key);list.push(clean(o))}
    if(!enough(name,list.length))st.errors.push(`only ${list.length} offers (expected about ${BASE[name]??LISTINGS.find(l=>l.section===name).base})`);
    const ok=!st.errors.length;
    sec(name,ok,list.length,st.errors.join('; ').slice(0,1000),uniq(st.warn));
    offers.push(...list);
    log(`${ok?'ok ':'BAD'} ${name}: ${list.length}${st.errors.length?' — '+st.errors.join('; '):''}`);
  }
  return {operator:'mobily',country:'sa',read_at:new Date().toISOString(),sections,offers};
}
// parsing functions, exported for offline checks against saved pages
export const _parse={mobileCards,fiberCards,cardLinks,navMenu,mobileDetail,fiberDetail,home5gDetail,udxpOffer,roamingOffers,gb,validity};
