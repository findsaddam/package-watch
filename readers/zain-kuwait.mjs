// Zain Kuwait reader.
//
// Sources (all official, www.kw.zain.com — reachable only from Gulf connections; from elsewhere every
// page times out and all sections are reported ok:false, so nothing changes on the website):
//   /en/shop/eezee-plans        eeZee ready-made prepaid plans (z-plans-card carousel) and the eeZee
//                               add-on carousel (z-addon-carousel-pane: intl-minutes, internet,
//                               local-minutes, social-media, roaming; streaming and validity panes are
//                               not packages on the website and are only counted in a warning).
//                               Older hidden add-on cards (display:none web-content articles) are ignored.
//   /en/shop/wiyana             Wiyana postpaid plans (z-plans-card)
//   /en/shop/alshabab           Shabab postpaid plans for ages 21-24 (z-shabab-plan-card)
//   /en/shop/5g-internet-plans  5G internet plans (plan-detail-wrapper with Zain's data-id)
//   /en/shop/max                Max home internet plans (z-plan-card)
// Pages are rendered in the browser and parsed from the HTML (no catalogue JSON is exposed).
// Parsing is pure (exported in _internals) so it can be tested on saved pages.
//
// Conventions: price in KD exactly as shown (Kuwait has no VAT). Postpaid plans: validity_label
// 'Monthly'. Values the page does not show are left out (e.g. add-on validity, roaming bundle length).
import {pool} from '../lib/browser.mjs';

const SITE='https://www.kw.zain.com';
const U=p=>`${SITE}/en/shop/${p}`;
const PAGES={eezee:U('eezee-plans'),wiyana:U('wiyana'),shabab:U('alshabab'),g5:U('5g-internet-plans'),max:U('max')};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// Minimum offers per section; fewer means the reading is not trusted (ok:false).
const MIN={'eezee-plans':5,'eezee-intl':2,'eezee-internet':2,'eezee-local':2,'eezee-social':2,'eezee-roaming':2,
  'wiyana':3,'shabab':1,'5g-internet':2,'max':2};

// ---------------------------------------------------------------- HTML helpers
const decode=s=>String(s??'').replace(/&nbsp;/g,' ').replace(/&quot;/g,'"').replace(/&#0?39;|&rsquo;|&lsquo;/g,"'")
  .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#(\d+);/g,(m,d)=>String.fromCharCode(+d)).replace(/&amp;/g,'&');
const text=h=>decode(String(h||'').replace(/<style[\s\S]*?<\/style>/gi,'').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim();
const cleanHtml=h=>String(h||'').replace(/<style[\s\S]*?<\/style>/gi,'').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/<!--[\s\S]*?-->/g,'');
// Every <tag> element whose class list contains `cls`, with its inner HTML (balanced scan per tag name).
function byClass(html,cls,tag='div'){
  const out=[];const open=new RegExp(`<${tag}\\b[^>]*\\bclass="([^"]*)"[^>]*>`,'gi');let m;
  while((m=open.exec(html))){
    if(!m[1].split(/\s+/).includes(cls))continue;
    const start=m.index+m[0].length;const re=new RegExp(`<(/?)${tag}\\b[^>]*>`,'gi');re.lastIndex=start;let d=1,x;
    while((x=re.exec(html))){if(x[0].endsWith('/>'))continue;d+=x[1]?-1:1;if(d===0)break}
    const end=x?x.index:html.length;
    out.push({attrs:m[0],inner:html.slice(start,end),start:m.index});
    open.lastIndex=start;
  }
  return out;
}
const first=(html,cls,tag)=>byClass(html,cls,tag)[0]?.inner;
const attr=(tagHtml,name)=>{const m=String(tagHtml).match(new RegExp(`\\b${name}="([^"]*)"`,'i'));return m?decode(m[1]):undefined};

// ---------------------------------------------------------------- value helpers
const kd=s=>{const m=String(s||'').replace(/,/g,'').match(/KD\s*([\d.]+)/i)||String(s||'').match(/^\s*([\d.]+)\s*$/);return m?Math.round(+m[1]*1000)/1000:undefined};
const gbOf=s=>{s=String(s||'');if(/unlimited/i.test(s))return 'unl';let m=s.match(/([\d.,]+)\s*TB/i);if(m)return +m[1].replace(/,/g,'')*1024;
  m=s.match(/([\d.,]+)\s*GB/i);if(m)return +m[1].replace(/,/g,'');m=s.match(/([\d.,]+)\s*MB/i);if(m)return Math.round(+m[1].replace(/,/g,'')/1024*1000)/1000;return undefined};
const countOf=s=>{s=String(s||'');if(/unlimited/i.test(s))return 'unl';const m=s.replace(/,/g,'').match(/\d+/);return m?+m[0]:undefined};
function validityDays(label){const s=String(label||'');let m;
  if((m=s.match(/(\d+)\s*days?/i)))return +m[1];if((m=s.match(/(\d+)\s*weeks?/i)))return +m[1]*7;
  if((m=s.match(/(\d+)\s*months?/i)))return {1:30,3:90,6:180,12:365}[+m[1]]??+m[1]*30;return undefined}
const prune=o=>{for(const k of Object.keys(o))if(o[k]===undefined||o[k]===null||o[k]===''||(Array.isArray(o[k])&&!o[k].length))delete o[k];return o};
// "Or send <span>51</span> to 999" / "To Activate send D2 to 999" / "Or SMS R9 to 99990"
const codeOf=h=>{const m=text(h).match(/\b(?:send|sms)\s+([A-Za-z0-9-]{1,12})\s+to\s+(\d{3,6})/i);return m?`${m[1]} to ${m[2]}`:undefined};

// ---------------------------------------------------------------- parsers (pure)
// Features of a z-plans-card: [{value:'100GB', label:'Internet', note, cls}]
function planFeatures(card){
  return byClass(card,'z-plans-card-feature','li').map(li=>{
    const note=text(first(li.inner,'z-plans-card-feature-note-tooltip','span'));
    const inner=li.inner.replace(/<span\b[^>]*z-plans-card-feature-note[\s\S]*$/i,'');
    const value=text((inner.match(/<strong>([\s\S]*?)<\/strong>/i)||[])[1]);
    const label=text(inner.replace(/<strong>[\s\S]*?<\/strong>/i,''));
    return {value,label,note,cls:attr(li.attrs,'class')||''};
  });
}
// eeZee ready-made plans and Wiyana plans share the z-plans-card design.
function parsePlanCards(html,{section,family,url,plan_type}){
  return byClass(cleanHtml(html),'z-plans-card').map(({inner:card})=>{
    const title=text(first(card,'z-plans-card-title','h3'));
    const priceTxt=text(first(card,'z-plans-card-price-value','span'));
    const period=text(first(card,'z-plans-card-price-period','span')).replace(/^\//,'');
    const f=planFeatures(card);
    const o={section,name:title,url,category:'combo',plan_type,price:kd(priceTxt)};
    const benefits=[];
    for(const x of f){
      const L=x.label.toLowerCase();
      if(L==='internet'&&/\d|unlimited/i.test(x.value)&&o.data_gb===undefined)o.data_gb=gbOf(x.value);
      else if(L==='social media')o.social_gb=gbOf(x.value)??(/unlimited/i.test(x.value)?'unl':undefined);
      else if(/^local minutes$/.test(L))o.minutes=countOf(x.value);
      else if(/^sms/.test(L))o.sms=countOf(x.value);
      else if(L==='validity'){o.validity_label=x.value;o.validity_days=validityDays(x.value)}
      benefits.push(`${x.value?x.value+' ':''}${x.label}${x.note?` (${x.note})`:''}`.trim());
    }
    const perks=byClass(card,'z-plans-card-perk','span').map(p=>{const logo=(p.inner.match(/z-plans-card-perk-logo--([a-z0-9-]+)/)||[])[1];return logo?`${logo.replace(/-/g,' ')}: ${text(p.inner)}`:text(p.inner)}).filter(Boolean);
    if(perks.length)benefits.push(`Entertainment: ${perks.join(', ')}`);
    if(plan_type==='postpaid')o.validity_label='Monthly';
    else if(!o.validity_label&&period){o.validity_label=period;o.validity_days=validityDays(period)}
    o.code=codeOf(first(card,'z-plans-card-activate-sms','p')||'');
    const num=text(first(card,'z-plans-card-title-number','span'))||(title.match(/(\d+(?:\.\d+)?)\s*$/)||[])[1];
    o.key=o.code&&family==='eezee'?`eezee:${o.code.split(' ')[0]}`:`${family}:${num||title.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`;
    o.benefits=benefits;
    return prune(o);
  }).filter(o=>o.name&&o.price);
}

const PANES={'intl-minutes':'eezee-intl','internet':'eezee-internet','local-minutes':'eezee-local','social-media':'eezee-social','roaming':'eezee-roaming'};
// eeZee add-on carousel: one pane per add-on type, cards without ids -> keyed by Zain's SMS code.
function parseAddons(html,url=PAGES.eezee){
  const h=cleanHtml(html);const out={};const skipped={};
  for(const pane of byClass(h,'z-addon-carousel-pane')){
    const id=attr(pane.attrs,'id');const section=PANES[id];
    const cards=byClass(pane.inner,'z-addon-card');
    if(!section){skipped[id||'?']=cards.length;continue}
    out[section]=cards.map(({inner:c})=>{
      const title=text(first(c,'z-addon-card-title','h3'));
      const logo=(c.match(/z-addon-logo--([a-z0-9-]+)/)||[])[1];
      const price=kd(text(first(c,'z-addon-price-value','span')));
      const feats=byClass(c,'z-addon-feature','li').map(li=>({value:text((li.inner.match(/<strong>([\s\S]*?)<\/strong>/i)||[])[1]),label:text(li.inner.replace(/<strong>[\s\S]*?<\/strong>/i,'')),cls:attr(li.attrs,'class')||''}));
      const code=codeOf(first(c,'z-addon-ussd','p')||'');
      const o={section,url,plan_type:'prepaid',price,code};
      const fv=re=>feats.find(f=>re.test(f.cls+' '+f.label));
      const val=fv(/validity/i);if(val){o.validity_label=val.value;o.validity_days=validityDays(val.value)}
      if(section==='eezee-intl'){const m=fv(/intl|international/i);o.category='calls';o.name=`eeZee International ${m?.value||''} Minutes`;o.intl=countOf(m?.value)}
      else if(section==='eezee-internet'){const d=fv(/internet/i);o.category='data';o.data_gb=gbOf(d?.value);o.name=`eeZee Internet Add-on ${d?.value||''}`}
      else if(section==='eezee-local'){
        const z=fv(/feature--zain|within zain|zain to zain/i);const l=fv(/feature--local|local minutes/i);o.category='calls';
        if(z&&!l)o.name='eeZee Unlimited Zain-to-Zain Calls Add-on';else{o.minutes=countOf(l?.value);o.name=`eeZee Local ${l?.value||''} Minutes Add-on`}
      }
      else if(section==='eezee-social'){
        const s=fv(/social|youtube|whatsapp/i);const app=s?.label||logo||'';o.category='data';
        const what=/social/i.test(app)||/social-general/.test(logo||'')?'Social Media':app;
        o.name=`eeZee ${s?.value||'Unlimited'} ${what} Add-on`;if(/social media/i.test(what)&&/unlimited/i.test(s?.value||''))o.social_gb='unl';
      }
      else if(section==='eezee-roaming'){
        const d=fv(/feature--roaming|per day/i);const l=fv(/feature--local|local minutes/i);const out2=fv(/outgoing/i);o.category='roaming';
        o.name=`eeZee ${title||'Roaming'}`;if(l)o.minutes=countOf(l.value);
        o.daily=d?`${d.value} ${d.label}`:undefined;
        if(out2)o.out=`${out2.value} ${out2.label}`;
      }
      o.name=o.name.replace(/\s+/g,' ').trim();
      o.key=code?`addon:${code.split(' ')[0]}`:`addon:${section}:${o.name.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`;
      o.benefits=feats.map(f=>`${f.value} ${f.label}`.trim());
      delete o.intl;delete o.daily;delete o.out;
      return prune(o);
    }).filter(o=>o.price);
  }
  return {sections:out,skipped};
}

// Shabab plans (z-shabab-plan-card)
function parseShabab(html,url=PAGES.shabab){
  return byClass(cleanHtml(html),'z-shabab-plan-card').map(({inner:c})=>{
    const title=text(first(c,'z-plan-title','h3'));const num=text(first(c,'z-shabab-plan-title-number','span'));
    const o={key:`shabab:${num||title.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`,section:'shabab',name:title,url,category:'combo',plan_type:'postpaid',
      price:kd(text(first(c,'z-shabab-plan-price-value','span'))),validity_label:'Monthly'};
    const feats=byClass(c,'z-feature','p').map(p=>text(p.inner));
    for(const f of feats){
      if(/social media/i.test(f))o.social_gb=/unlimited/i.test(f)?'unl':gbOf(f);
      else if(/internet/i.test(f))o.data_gb=gbOf(f);
      else if(/local minutes/i.test(f))o.minutes=countOf(f);
      else if(/sms/i.test(f))o.sms=countOf(f);
    }
    const note=text(first(c,'z-shabab-plan-note','span'));
    o.benefits=[...feats,note].filter(Boolean);
    return prune(o);
  }).filter(o=>o.name&&o.price);
}

// 5G internet plans: <div data-type data-id data-name class="plan-detail-wrapper ...">
function parse5g(html,url=PAGES.g5){
  const h=cleanHtml(html);const out=[];
  for(const w of byClass(h,'plan-detail-wrapper')){
    const id=attr(w.attrs,'data-id');const name=attr(w.attrs,'data-name')||text(first(w.inner,'heading_sec_wiyana'));
    const heads=[...w.inner.matchAll(/<span[^>]*class="loc-toggle-head"[^>]*>([\s\S]*?)<\/span>/gi)].map(m=>text(m[1])).filter(Boolean);
    const benefits=heads.length?heads:byClass(w.inner,'benefits_menu','li').map(li=>text(li.inner)).filter(Boolean);
    const priceTxt=(text(w.inner).match(/KD\s*[\d.]+(?=\s*\/\s*mo)/i)||[])[0];
    const o={key:`5g:${id}`,section:'5g-internet',name,url,category:'data',plan_type:(attr(w.attrs,'data-type')||'postpaid').toLowerCase(),price:kd(priceTxt),validity_label:'Monthly'};
    const d=benefits.find(b=>/\d\s*(GB|TB)\b.*internet|unlimited.*internet/i.test(b));if(d)o.data_gb=gbOf(d);
    o.benefits=benefits.filter(b=>!/^vacant$/i.test(b));
    if(id&&o.price)out.push(prune(o));
  }
  return out;
}

// Max home internet plans (z-plan-card)
function parseMax(html,url=PAGES.max){
  return byClass(cleanHtml(html),'z-plan-card').map(({inner:c})=>{
    const title=text(first(c,'z-plan-title','h4'));
    const prices=[...c.matchAll(/<h5[^>]*class="z-plan-price"[^>]*>([\s\S]*?)<\/h5>/gi)].map(m=>text(m[1]));
    const feats=[...c.matchAll(/<h5[^>]*class="z-feature"[^>]*>([\s\S]*?)<\/h5>/gi)].map(m=>text(m[1])).filter(Boolean);
    const num=(title.match(/(\d+)\s*$/)||[])[1];
    const o={key:`max:${num||title.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`,section:'max',name:title,url,category:'home-internet',plan_type:'postpaid',
      price:kd(prices.find(p=>/KD/i.test(p))),validity_label:'Monthly'};
    const d=feats.find(f=>/internet/i.test(f)&&/(GB|TB|unlimited)/i.test(f)&&!/optimum|even more/i.test(f));if(d)o.data_gb=gbOf(d);
    o.benefits=feats;
    return prune(o);
  }).filter(o=>/^max\b/i.test(o.name)&&o.price);
}

// Plan-like shop pages linked from the site menu that this reader does not read.
const KNOWN=new Set(['eezee-plans','wiyana','alshabab','5g-internet-plans','max',
  // not package catalogues (builder, country rates, information, sub-brand, empty pages)
  'eezee-5g','5g-advanced','max-fixed-router','postpaid-roaming','redbullmobile','internet-plans','home-fixed-internet-plans',
  'fair-usage-policy','terms-conditions','plans','plans-2','postpaid','prepaid','max-partners','internet-devices']);
function discover(html){
  const slugs=new Set([...String(html).matchAll(/href="(?:https:\/\/www\.kw\.zain\.com)?\/en\/shop\/([a-z0-9-]+)"/g)].map(m=>m[1]));
  return [...slugs].filter(s=>/(plan|prepaid|postpaid|roaming|internet|5g|eezee|wiyana|shabab|max|bundle)/.test(s)&&!KNOWN.has(s)).map(s=>U(s));
}

// ---------------------------------------------------------------- fetching
async function fetchPage(ctx,url,{tries=2,need}={}){
  let last='';
  for(let i=1;i<=tries;i++){
    const page=await ctx.newPage();
    // The site is only reachable over a Kuwaiti connection, often a slow VPN (about 10 KB/s on 16 Dec 2026).
    // Load only Zain's own page and scripts (they build the plan cards); skip images, fonts, styles and trackers,
    // and wait long enough. The scripts are cached, so later pages load faster.
    await page.route('**/*',r=>{const q=r.request();let h='';try{h=new URL(q.url()).hostname}catch{}
      return !h.endsWith('kw.zain.com')||['image','font','media','stylesheet'].includes(q.resourceType())?r.abort():r.continue()});
    try{
      const resp=await page.goto(url,{waitUntil:'domcontentloaded',timeout:300000});
      const st=resp?.status()??0;
      if(need)await page.waitForSelector(need,{state:'attached',timeout:300000}).catch(()=>{});
      await page.waitForTimeout(3000);
      const html=await page.content();
      if(st===404||st===410)return {notFound:true,status:st,html};
      if(st&&st<400&&(!need||html.includes(need.replace(/^\./,''))))return {html,status:st};
      last=`HTTP ${st}${need?`, no ${need}`:''} (${html.length} bytes)`;
    }catch(e){last=String(e.message||e).split('\n')[0]}
    finally{await page.close().catch(()=>{})}
    if(i<tries)await sleep(5000*i);
  }
  throw new Error(`${url}: ${last}`);
}

// ---------------------------------------------------------------- main
export async function read({ctx,log=console.log}){
  const sections=[];const offers=[];const warnings=[];
  const sec=(name,list,error=null)=>{const n=list?list.length:0;const min=MIN[name]??1;
    if(!error&&n<min)error=`only ${n} offers (expected at least ${min})`;
    sections.push({name,ok:!error,count:n,error});if(!error)offers.push(...list);else log(`section ${name} failed: ${error}`)};
  const need={eezee:'.z-plans-card',wiyana:'.z-plans-card',shabab:'.z-shabab-plan-card',g5:'.plan-detail-wrapper',max:'.z-plan-card'};
  const got={};
  await pool(Object.keys(PAGES),1,async k=>{try{got[k]=await fetchPage(ctx,PAGES[k],{need:need[k]})}catch(e){got[k]={error:String(e.message||e).slice(0,300)}}});
  const err=k=>got[k].error||(got[k].notFound?`${PAGES[k]}: page not found (HTTP ${got[k].status})`:null);

  if(err('eezee')){for(const s of ['eezee-plans',...Object.values(PANES)])sec(s,[],err('eezee'))}
  else{
    sec('eezee-plans',parsePlanCards(got.eezee.html,{section:'eezee-plans',family:'eezee',url:PAGES.eezee,plan_type:'prepaid'}));
    const a=parseAddons(got.eezee.html);
    for(const s of Object.values(PANES))sec(s,a.sections[s]||[],a.sections[s]?null:'add-on pane not found');
    const skipped=Object.entries(a.skipped).filter(([,n])=>n);
    if(skipped.length)warnings.push(`eeZee add-on panes not read (not packages on the website): ${skipped.map(([k,n])=>`${k} ${n}`).join(', ')}`);
    for(const u of discover(got.eezee.html))warnings.push(`Shop page not read by the Zain Kuwait reader: ${u}`);
  }
  sec('wiyana',err('wiyana')?[]:parsePlanCards(got.wiyana.html,{section:'wiyana',family:'wiyana',url:PAGES.wiyana,plan_type:'postpaid'}),err('wiyana'));
  sec('shabab',err('shabab')?[]:parseShabab(got.shabab.html),err('shabab'));
  sec('5g-internet',err('g5')?[]:parse5g(got.g5.html),err('g5'));
  sec('max',err('max')?[]:parseMax(got.max.html),err('max'));

  const dup=offers.map(o=>o.key).filter((k,i,a)=>a.indexOf(k)!==i);
  if(dup.length)warnings.push('Duplicate keys: '+[...new Set(dup)].join(', '));
  for(const w of warnings)log('warning: '+w);
  return {operator:'zain-kuwait',country:'kw',read_at:new Date().toISOString(),sections,offers,warnings};
}
export const _internals={byClass,parsePlanCards,parseAddons,parseShabab,parse5g,parseMax,discover,PAGES,PANES,MIN};
